<script lang="ts">
  import { tick,onDestroy } from 'svelte';
  import { collection,doc,getDocFromServer,getDocsFromServer,query,where,limit } from 'firebase/firestore';
  import { canAccessModule } from '../../permissions/rbac';
  import { mergeOnlineOrderRows,type AppProjection,type InvoiceProjection,type OnlineSale,type OnlineDispatch } from './onlineOrderProjection';
  import { httpsCallable } from 'firebase/functions';
  import {readStaffOrderPush,enableStaffOrderPush,disableStaffOrderPush} from './staffOrderPush';
  import { auth, db, functions } from '../../services/firebase/client';
  import Fulfilment from '../fulfilment/Fulfilment.svelte';
  let fulfilmentAllowed=$state(false);

  type Item = { productId:string; sku:string; name:string; hsn?:string; gstRate?:number; quantity:number; unitPrice:number; lineTotal:number };
  type AppOrder = {
    id:string; customerId:string; customerName:string; customerMobile:string; deliveryCallingMobile?:string; orderTrackingWhatsAppMobile?:string; orderContactState?:'declared'|'review_required'; items:Item[];
    total:number; deliveryAddress:string; deliveryName?:string; status:string; paymentStatus:string; paymentMethod?:string;
    invoiceNo?:string; saleId?:string; courier?:string; trackingNumber?:string; createdAt:string; staffNote:string; orderType:string; codCollectionState?:'awaiting_collection'|'verified_receipt'|'collection_review'|'reversal_review'; codCollectible?:number; codReceived?:number; codReceiptNo?:string; procurementStatus?:string; procurementShortfalls?:{productId:string;productName:string;sku:string;orderedQuantity:number;allocatedQuantity:number;pendingQuantity:number}[];
  };
  type OrderRow=AppProjection<AppOrder>|InvoiceProjection;
  type Stage = 'all'|'new'|'prebookings'|'to_pack'|'packed'|'dispatched'|'delivered'|'returned'|'cancelled'|'rejected'|'unavailable';
  const stages: {key:Stage;label:string}[] = [
    {key:'new',label:'New'},{key:'to_pack',label:'To pack'},{key:'packed',label:'Packed'},
    {key:'dispatched',label:'Dispatched'},{key:'delivered',label:'Delivered'},{key:'returned',label:'RTO'},
    {key:'all',label:'All orders'},{key:'prebookings',label:'Pre-bookings'},{key:'cancelled',label:'Cancelled'},{key:'rejected',label:'Rejected'},{key:'unavailable',label:'Status unavailable'}
  ];
  const labels: Record<string,string> = {
    paid_pending_stock_check:'New · Awaiting stock check', cod_pending_stock_check:'COD · Awaiting stock check', rto:'RTO · Review required', contact_customer:'Customer contact needed',
    accepted:'Accepted', ready_to_pack:'Ready to pack', packed:'Packed',
    dispatched:'Dispatched', in_transit:'In transit', delivered:'Delivered', returned:'Returned', cancelled:'Cancelled', rejected:'Rejected', pending:'Pending dispatch · Prepare',dispatch_unavailable:'Dispatch status unavailable'
  };
  let orders = $state<OrderRow[]>([]);
  let projectionNotice=$state('');let loadGeneration=0;
  let sourceFilter=$state<'all'|'app'|'pos'>('all');
  const sourceLabel=(o:OrderRow)=>o.source==='app'?'App':o.source==='pos'?'POS':o.source==='unmatched_app_sale'?'App · invoice only':'Invoice · link review';
  const appRow=(o:OrderRow):o is AppProjection<AppOrder>=>o.source==='app';
  type ScanReceipt={saleId:string;trackingNumber:string;status:'dispatched'};
  let committedScans=$state<Record<string,ScanReceipt&{uid:string}>>({});
  const localCommit=(o:OrderRow)=>{const saleId=appRow(o)?o.saleId:o.labelSaleId;const receipt=saleId?committedScans[saleId]:undefined;return !o.linkReviewRequired&&receipt?.uid===auth?.currentUser?.uid&&receipt?.saleId===saleId?receipt:undefined;};
  // An exact canonical dispatch document can advance first; do not submit
  // a duplicate dispatch while the existing app status mirror catches up.
  const linkedDispatchAhead=(o:OrderRow)=>appRow(o)&&!o.linkReviewRequired&&o.status==='packed'&&!!o.saleId&&o.sale?.id===o.saleId&&o.sale.invoiceNo===o.invoiceNo&&o.dispatch?.id===o.saleId&&o.dispatch.invoiceNo===o.invoiceNo&&['dispatched','in_transit','delivered','returned','cancelled'].includes(o.dispatch.status??'');
  const dispatchSyncPending=(o:OrderRow)=>linkedDispatchAhead(o)||(['packed','dispatch_unavailable'].includes(o.status)&&!!localCommit(o));
  const displayStatus=(o:OrderRow)=>linkedDispatchAhead(o)?o.dispatch!.status!:dispatchSyncPending(o)?'dispatched':o.status;
  const stageMatch=(o:OrderRow,stage:Stage)=>stage==='all'||(stage==='new'?appRow(o)&&['paid_pending_stock_check','cod_pending_stock_check','contact_customer'].includes(displayStatus(o)):stage==='to_pack'?['accepted','ready_to_pack','pending'].includes(displayStatus(o)):stage==='prebookings'?appRow(o)&&o.procurementStatus==='pending':stage==='dispatched'?['dispatched','in_transit'].includes(displayStatus(o)):stage==='returned'?['returned','rto'].includes(displayStatus(o)):stage==='unavailable'?displayStatus(o)==='dispatch_unavailable':displayStatus(o)===stage);
  const sourceMatch=(o:OrderRow)=>sourceFilter==='all'||(sourceFilter==='app'?(o.source==='app'||o.source==='unmatched_app_sale'):o.source==='pos');
  let activeStage = $state<Stage>('new');
  let selectedId = $state('');
  let mobileDetail = $state(false);
  let listElement: HTMLElement;
  let detailElement: HTMLElement;
  let search = $state('');
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let staffNote = $state('');
  const isCod=(o:OrderRow)=>appRow(o)?o.orderType==='unpaid_cod_online_order':o.paymentMethod.toLowerCase()==='cod';
  const codHeld=(o:OrderRow)=>appRow(o)&&isCod(o)&&['collection_review','reversal_review'].includes(o.codCollectionState??'');
  const selected = $derived(orders.find(o=>o.id===selectedId) ?? null);
  const filtered = $derived(orders.filter(o => {
    const matchesStage=stageMatch(o,activeStage);
    const q=search.trim().toLowerCase();
    const text=[o.id,o.invoiceNo,o.saleId,sourceLabel(o),o.customerName,o.customerMobile,o.deliveryCallingMobile,o.orderTrackingWhatsAppMobile,o.deliveryAddress,...o.items.map(i=>i.name+' '+i.sku)].join(' ').toLowerCase();
    return matchesStage && sourceMatch(o) && (!q || text.includes(q));
  }));
  const money=(v:number|null|undefined)=>typeof v==='number'&&Number.isFinite(v)?new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(v):'Unavailable';
  const date=(v:string)=>v?new Date(v).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'Time unavailable';
  const stageCounts=$derived(Object.fromEntries(stages.map(stage=>[stage.key,orders.filter(o=>sourceMatch(o)&&stageMatch(o,stage.key)).length])));
  const stageLabel=$derived(stages.find(s=>s.key===activeStage)?.label??'All orders');
  const nextAction=(status:string) => status==='paid_pending_stock_check'||status==='cod_pending_stock_check'||status==='contact_customer'?'Accept order'
    :status==='accepted'?'Move to Ready to Pack':status==='ready_to_pack'?'Mark Packed'
    :status==='packed'?'Scan & dispatch':status==='dispatched'?'Mark Delivered':'';
  const nextStatus=(status:string) => status==='paid_pending_stock_check'||status==='cod_pending_stock_check'||status==='contact_customer'?'accepted'
    :status==='accepted'?'ready_to_pack':status==='ready_to_pack'?'packed'
    :status==='dispatched'?'delivered':'';

  async function load() {
    const generation=++loadGeneration,uid=auth?.currentUser?.uid;
    const current=()=>generation===loadGeneration&&auth?.currentUser?.uid===uid;
    loading=true;error='';projectionNotice='';orders=[];fulfilmentAllowed=false;
    try {
      if(!functions) throw new Error('Cloud Functions are not configured.');
      const call=httpsCallable(functions,'manageOnlineOrders');
      const result=await call({action:'list'});
      if(!current())return;
      const data=result.data as {orders:AppOrder[]};
      const app=(data.orders??[]).filter(o=>(o.orderType==='paid_online_order' && o.paymentStatus==='captured')||(o.orderType==='unpaid_cod_online_order'&&o.paymentStatus==='awaiting_collection'&&!!o.codCollectionState));
      let sales:OnlineSale[]=[],dispatches:OnlineDispatch[]=[],salesComplete=false,dispatchComplete=false;
      // App callable remains the authoritative gate. Direct projection reads use the
      // existing role-approved invoice/dispatch rules, never new access or writes.
      if(db&&uid){
        try{
          const profile=await getDocFromServer(doc(db,'users',uid));
          if(!current())return;
          if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'appOrders')||!canAccessModule(profile.data().role,'fulfilment'))throw Error('Online invoice access not verified.');
          fulfilmentAllowed=true;
          const [s,d]=await Promise.allSettled([
            getDocsFromServer(query(collection(db,'sales'),where('channel','==','online'),limit(501))),
            getDocsFromServer(query(collection(db,'dispatchOrders'),limit(501)))
          ]);
          if(!current())return;
          if(s.status==='fulfilled'){salesComplete=s.value.size<=500;sales=s.value.docs.slice(0,500).map(x=>({...x.data(),id:x.id} as OnlineSale));}
          if(d.status==='fulfilled'){dispatchComplete=d.value.size<=500;dispatches=d.value.docs.slice(0,500).map(x=>({...x.data(),id:x.id} as OnlineDispatch));}
        }catch{if(!current())return;}
      }
      const merged=mergeOnlineOrderRows(app,sales,dispatches,{salesComplete,dispatchComplete});
      if(!current())return;
      orders=merged.rows;
      const messages:string[]=[];
      if(!salesComplete||!dispatchComplete)messages.push('Online invoice or dispatch results are incomplete. Counts cover loaded records only; unavailable statuses are not guessed.');
      if(app.length>=100)messages.push('App order results are bounded; additional historical orders may not be in this view.');
      if(merged.warnings.length)messages.push('Some linked invoice, dispatch or payment records need review. Existing records are unchanged.');
      projectionNotice=messages.join(' ');
      if(!orders.some(o=>o.id===selectedId)) {selectedId=filtered[0]?.id??'';staffNote=filtered[0]?.staffNote??'';mobileDetail=false;}
    }catch(e){if(current()){orders=[];error=e instanceof Error?e.message:'Unable to load online orders.';}}
    finally{if(current())loading=false;}
  }
  onDestroy(()=>{loadGeneration++;});
  async function accept(order:AppProjection<AppOrder>) {
    if(!functions||saving||!appRow(order)||order.linkReviewRequired) return;
    saving=true;error='';notice='';
    try {
      const call=httpsCallable(functions,'acceptPaidOnlineOrder');
      const result=await call({orderId:order.id,staffNote});
      const data=result.data as {invoiceNo?:string;alreadyAccepted?:boolean};
      notice=data.alreadyAccepted ? 'This order was already accepted. Invoice '+String(data.invoiceNo??order.invoiceNo??'')+' is unchanged.' : 'Order accepted. ONL invoice '+String(data.invoiceNo??'')+' generated and stock deducted.';
      await load(); selectedId=order.id; staffNote='';
    } catch(e) { error=e instanceof Error?e.message:'Unable to accept and invoice this online order.'; }
    finally { saving=false; }
  }
  async function allocateProcurement(order:AppProjection<AppOrder>) {
    if(!functions||saving||!appRow(order)||order.linkReviewRequired) return; saving=true;error='';notice='';
    try { const call=httpsCallable(functions,'manageOnlineOrders'); const result=await call({action:'allocateProcurementStock',orderId:order.id}); const data=result.data as {allocatedQuantity?:number;procurementStatus?:string};
      notice=Number(data.allocatedQuantity??0)>0 ? 'Allocated '+data.allocatedQuantity+' newly received unit(s) to '+(order.customerName||'the customer')+' order. '+(data.procurementStatus==='fulfilled'?'Pre-booking fulfilled; ready for packing.':'Some quantity is still pending procurement.') : 'No matching received stock is available yet. Receive the goods through GRN, then retry.';
      await load();selectedId=order.id;
    } catch(e) { error=e instanceof Error?e.message:'Unable to allocate received procurement stock.'; } finally { saving=false; }
  }
  async function move(order:AppProjection<AppOrder>,status:string,manualStockOverride=false) {
    if(!functions||saving||!appRow(order)||order.linkReviewRequired||status==='dispatched') return;
    if(manualStockOverride && !staffNote.trim()) { error='Enter an internal note explaining where the stock was sourced before proceeding.'; return; }
    if(manualStockOverride && !window.confirm('Proceed without allocating the pending warehouse stock? Confirm that the full order quantity is physically available from another source. The stock shortfall will remain flagged for reconciliation.')) return;
    saving=true;error='';notice='';
    try {
      const call=httpsCallable(functions,'manageOnlineOrders');
      await call({action:'updateStatus',orderId:order.id,status,staffNote,manualStockOverride});
      notice=manualStockOverride ? `Order moved to ${labels[status]??status} using manually sourced stock. Inventory reconciliation remains pending.` : `Order moved to ${labels[status]??status}.`;
      await load();
      selectedId=order.id;
      staffNote='';
    } catch(e) { error=e instanceof Error?e.message:'Unable to update app order.'; }
    finally { saving=false; }
  }
  let fulfilmentView=$state<{saleId:string;uid:string;mode:'details'|'scan'|'bulk';expectedInvoiceNo?:string;orderSource?:'app'|'pos'}|null>(null);
  function openFulfilment(order:OrderRow,mode:'details'|'scan'='details') {
    const uid=auth?.currentUser?.uid,id=appRow(order)?order.saleId:order.labelSaleId;
    if(!uid||!id||order.linkReviewRequired||!fulfilmentAllowed){error='A confirmed linked invoice and dispatch access are required.';return;}
    if(mode==='scan'&&(displayStatus(order)!=='packed'||!order.invoiceNo)){error='Only a packed order can be dispatched.';return;}
    fulfilmentView={saleId:id,uid,mode,expectedInvoiceNo:order.invoiceNo,orderSource:appRow(order)&&order.sale?.id===id&&!order.linkReviewRequired?'app':order.source==='pos'?'pos':undefined};
  }
  // Reuse the existing stage action from inside the shipment sheet. It is
  // available only when that exact order is currently allowed to scan.
  const canScanFromShipment=$derived(!!selected&&!!fulfilmentView&&fulfilmentView.mode==='details'&&fulfilmentView.uid===auth?.currentUser?.uid&&fulfilmentAllowed&&!saving&&!loading&&!selected.linkReviewRequired&&!dispatchSyncPending(selected)&&!codHeld(selected)&&displayStatus(selected)==='packed'&&!!selected.invoiceNo&&selected.invoiceNo===fulfilmentView.expectedInvoiceNo&&((appRow(selected)?selected.saleId:selected.labelSaleId)===fulfilmentView.saleId));
  function scanFromShipment(){if(canScanFromShipment&&selected)openFulfilment(selected,'scan');}
  function openBulkLabels(){const uid=auth?.currentUser?.uid;if(!uid||!fulfilmentAllowed||saving||loading)return;fulfilmentView={saleId:'',uid,mode:'bulk'};}
  function closeFulfilment(){fulfilmentView=null;}
  async function fulfilmentChanged(receipt?:ScanReceipt){
    const view=fulfilmentView;
    if(view?.mode==='scan'&&view.uid===auth?.currentUser?.uid&&receipt?.saleId===view.saleId&&receipt.status==='dispatched'&&typeof receipt.trackingNumber==='string'&&receipt.trackingNumber.trim()){
      committedScans={...committedScans,[view.saleId]:{...receipt,uid:view.uid}};
    }
    await load();
  }
  function changeStage(stage:Stage){if(saving)return;activeStage=stage;selectedId='';staffNote='';mobileDetail=false;}
  function clearSelection(){if(saving)return;selectedId='';staffNote='';mobileDetail=false;}
  async function choose(order:OrderRow) { if(saving)return; selectedId=order.id; staffNote=order.staffNote??''; mobileDetail=true; await tick(); if(window.matchMedia('(max-width:1000px)').matches){detailElement?.scrollIntoView({block:'start'});detailElement?.querySelector<HTMLElement>('.back-order')?.focus({preventScroll:true});} }
  async function backToOrders(){mobileDetail=false;await tick();listElement?.scrollIntoView({block:'start'});const row=Array.from(listElement?.querySelectorAll<HTMLElement>('.order')??[]).find(el=>el.dataset.orderId===selectedId);row?.focus({preventScroll:true});}
  let alertsEnabled=$state(false),alertsBusy=$state(false),alertsChecking=$state(true),alertsMessage=$state('');
  async function refreshAlerts(){try{alertsEnabled=await readStaffOrderPush();}catch(e){alertsEnabled=false;alertsMessage=e instanceof Error?e.message:'Unable to check order alerts.';}finally{alertsChecking=false;}}
  async function toggleAlerts(){if(alertsBusy||alertsChecking)return;alertsBusy=true;alertsMessage='';try{if(alertsEnabled){await disableStaffOrderPush();alertsEnabled=false;}else{alertsEnabled=await enableStaffOrderPush();}}catch(e){alertsEnabled=false;alertsMessage=e instanceof Error?e.message:'Unable to change alerts.';}finally{alertsBusy=false;}}
  void load();void refreshAlerts();
</script>

<svelte:head><title>Online Orders · WELLWITH OS</title></svelte:head>
<div class="orders-workspace" class:mobile-detail={mobileDetail&&!!selected}>
<div class="order-overview">
  <div class="heading">
    <div><p class="eyebrow">APP & POS</p><h1>Online Orders</h1></div>
    <div class="heading-actions">
      <button type="button" class="order-alert-control" class:alert-on={alertsEnabled&&!alertsChecking&&!alertsBusy} aria-label={alertsChecking||alertsBusy?'Checking order alerts':alertsEnabled?'Disable order alerts':'Enable order alerts'} aria-pressed={alertsChecking||alertsBusy?'mixed':alertsEnabled} aria-busy={alertsChecking||alertsBusy} disabled={alertsChecking||alertsBusy} onclick={toggleAlerts} title="Order alerts for this device only. WhatsApp changes may require re-enabling.">
        {@render icon('bell')}<span class="alert-copy"><strong>Alerts <span class="alert-state">{alertsChecking||alertsBusy?'…':alertsEnabled?'ON':'OFF'}</span></strong><small>This device</small></span>
      </button>
      <button class="refresh" onclick={()=>void load()} disabled={loading||saving} aria-label="Refresh app orders" title="Refresh app orders">{@render icon('refresh')}</button>
    </div>
  </div>
  {#if alertsMessage}<p class="alert-message" role="status"><span>{alertsMessage}</span><small>WhatsApp changes may require re-enabling alerts.</small></p>{/if}
  <nav class="stage-rail" aria-label="Order stages">
    {#each stages.slice(0,6) as stage (stage.key)}
      <button type="button" class:active={activeStage===stage.key} class:attention={stage.key==='prebookings'&&stageCounts[stage.key]>0} aria-pressed={activeStage===stage.key} aria-label={stage.label+' '+(loading?'':stageCounts[stage.key])} disabled={saving} onclick={()=>changeStage(stage.key)}>
        <span>{stage.label}</span><b>{loading?'–':stageCounts[stage.key]}</b>
      </button>
    {/each}
  </nav>
  <div class="toolbar">
    <label class="order-search">{@render icon('search')}<input aria-label="Search app orders" placeholder="Search customer, mobile or order" bind:value={search} oninput={clearSelection} disabled={saving}/></label>
    <select aria-label="Order source" bind:value={sourceFilter} onchange={clearSelection} disabled={saving}><option value="all">All sources</option><option value="app">App</option><option value="pos">POS</option></select>
    <select aria-label="More order stages" value={stages.slice(6).some(s=>s.key===activeStage)?activeStage:''} onchange={event=>{const v=event.currentTarget.value as Stage;if(v)changeStage(v);}} disabled={saving}><option value="">More</option>{#each stages.slice(6) as stage}<option value={stage.key}>{stage.label} ({stageCounts[stage.key]??0})</option>{/each}</select>
    {#if search}<button class="search-clear" onclick={()=>{search='';clearSelection();}} disabled={saving} aria-label="Clear order search">{@render icon('close')}</button>{/if}
    {#if fulfilmentAllowed}<button class="bulk-label secondary" onclick={openBulkLabels} disabled={loading||saving} aria-label="Bulk labels" title="Bulk labels">{@render icon('printer')}<span>Bulk labels</span></button>{/if}
  </div>
</div>
{#if error}<div class="alert error" role="alert">{error}</div>{/if}
{#if notice}<div class="alert success" role="status">{notice}</div>{/if}
{#if projectionNotice}<p class="projection-note" role="status">{projectionNotice}</p>{/if}
<div class="layout">
  <section class="list" aria-label="App order list" bind:this={listElement}>
    <div class="list-head"><strong>{stageLabel} <span class="list-count">{loading?'–':filtered.length}</span></strong><span class="paid-caption">{@render icon('check')} {orders.some(o=>!appRow(o))?'App & POS':orders.some(isCod)?'Prepaid & COD':'Razorpay captured'}</span></div>
    {#if loading}<div class="empty" role="status">Loading online orders…</div>
    {:else if !filtered.length}<div class="empty">{@render icon('inbox')}<strong>{search?'No matching orders':'No orders in this stage'}</strong><small>{search?'Try another search.':'Select another stage to see its orders.'}</small>{#if activeStage!=='all'}<button class="secondary" onclick={()=>changeStage('all')} disabled={saving}>View all orders</button>{/if}</div>
    {:else}
      {#each filtered as order (order.id)}
        <button type="button" class="order" class:selected={selectedId===order.id} data-order-id={order.id} aria-label={'Open order '+(order.customerName||'Customer')+' '+order.id} disabled={saving} onclick={()=>void choose(order)}>
          <span class="order-avatar" aria-hidden="true">{(order.customerName||'C').slice(0,1).toUpperCase()}</span>
          <span class="order-content"><span class="top"><strong>{order.customerName||'Customer'}</strong><b>{money(order.total)}</b></span>
          <span class="sub"><span>{order.invoiceNo||order.customerMobile||'New order'}</span><small>{date(order.createdAt)}</small></span>
          <span class="chips"><i class="source">{sourceLabel(order)}</i>{#if !appRow(order)}<i class:prebook={isCod(order)||order.paymentReviewRequired}>{order.paymentReviewRequired?'PAYMENT REVIEW':isCod(order)?order.paymentStatus==='paid'&&order.balanceDue===0?'COD · RECORDED PAID':'COD · COLLECT ON DELIVERY':order.paymentStatus==='paid'?'RECORDED PAID':'RECORDED '+(order.paymentStatus||'UNKNOWN').toUpperCase()}</i>{:else if isCod(order)}<i class:paid={order.codCollectionState==='verified_receipt'} class:prebook={order.codCollectionState!=='verified_receipt'}>{order.codCollectionState==='verified_receipt'?'COD RECEIPT VERIFIED':codHeld(order)?'COD · REVIEW':'COD · COLLECT ON DELIVERY'}</i>{:else}<i class="paid">PAID</i>{/if}<i>{labels[displayStatus(order)]??displayStatus(order)}</i>{#if appRow(order)&&order.procurementStatus==='pending'}<i class="prebook">PRE-BOOKING</i>{/if}</span></span>
          <span class="order-chevron" aria-hidden="true">{@render icon('chevron')}</span>
        </button>
      {/each}
    {/if}
  </section>
  <section class="detail" aria-label="Order details" bind:this={detailElement}>
    <button class="back-order" onclick={()=>void backToOrders()} disabled={saving}>{@render icon('back')} Back to orders</button>
    {#if !selected}<div class="empty">Select an online order to view details.</div>
    {:else if !appRow(selected)}
      <div class="detail-head"><div><p class="eyebrow">{sourceLabel(selected)} · EXISTING INVOICE</p><h2>{selected.customerName||'Customer order'}</h2><p class="muted">{selected.customerMobile} · {date(selected.createdAt)}</p></div><span class="status">{labels[displayStatus(selected)]??displayStatus(selected)}</span></div>
      <div class="payment"><strong><span>Invoice generated</span>{selected.invoiceNo||'Unavailable'}</strong><small>Existing online invoice · no new billing</small></div>
      <div class="payment"><strong><span>{selected.paymentReviewRequired?'Recorded invoice total · payment review':isCod(selected)?selected.paymentStatus==='paid'&&selected.balanceDue===0?'COD recorded paid':'Collect on delivery':'Recorded invoice total'}</span>{money(selected.paymentReviewRequired?selected.total:isCod(selected)?selected.paymentStatus==='paid'&&selected.balanceDue===0?selected.paidAmount:selected.codCollectible:selected.total)}</strong><small>{selected.paymentMethod||'Payment method unavailable'} · {selected.paymentStatus||'Status unavailable'}</small></div>
      <p class="muted">Recorded paid {money(selected.paidAmount)} · Outstanding {money(selected.balanceDue)}. Delivery does not confirm payment.</p>
      {#if selected.paymentReviewRequired}<p class="projection-note">Payment evidence needs review. No amount has been assumed received.</p>{/if}
      <h3>Products · {selected.items.length} lines</h3>{#each selected.items as item}<div class="item"><div><strong>{item.name}</strong><small>{item.sku} · {money(item.unitPrice)} × {item.quantity??'Unavailable'}</small></div><b>{money(item.lineTotal)}</b></div>{/each}
      <div class="address"><strong>Delivery address</strong><p>{selected.deliveryAddress||'Unavailable'}</p></div>
      {#if selected.trackingNumber||selected.courier||localCommit(selected)?.trackingNumber}<div class="payment"><strong><span>Courier tracking</span>{selected.trackingNumber||localCommit(selected)?.trackingNumber||'Pending'}</strong><small>{selected.courier||'Not assigned'}</small></div>{/if}
      {#if selected.linkReviewRequired}<p class="projection-note">Invoice link requires review. No app order action is available.</p>{:else if fulfilmentAllowed}<div class="shipment-tools"><button class="secondary" onclick={()=>openFulfilment(selected)} disabled={!selected.labelSaleId||saving}>Label · address · history</button></div><div class="actions sticky-actions">{#if dispatchSyncPending(selected)}<p role="status">Internal dispatch saved; refreshing shipment records. Do not scan again.</p>{:else if displayStatus(selected)==='packed'}<button class="primary" onclick={()=>openFulfilment(selected,'scan')} disabled={!selected.labelSaleId||saving}>Scan &amp; dispatch</button>{:else}<button class="primary" onclick={()=>openFulfilment(selected)} disabled={!selected.labelSaleId||saving}>{selected.status==='pending'?'Prepare / pack order':'Shipment details'}</button>{/if}</div>{/if}
      <p class="footnote">This invoice already exists. Use the linked dispatch workspace to prepare, pack, ship and manage labels; no new stock deduction, invoice or payment is created here.</p>
    {:else}
      <div class="detail-head"><div><p class="eyebrow">APP · ORDER DETAILS</p><h2>{selected.customerName||'Customer order'}</h2><p class="muted">{selected.customerMobile} · {date(selected.createdAt)}</p>{#if selected.orderContactState==='declared'}<p class="muted">Calling: {selected.deliveryCallingMobile}<br/>WhatsApp tracking: {selected.orderTrackingWhatsAppMobile||'Not requested'}</p>{:else if selected.orderContactState==='review_required'}<p class="muted">Order contacts need review.</p>{/if}</div><span class="status">{labels[displayStatus(selected)]??displayStatus(selected)}</span></div>
      {#if isCod(selected)}<div class="payment"><strong><span>{selected.codCollectionState==='verified_receipt'?'COD receipt verified':codHeld(selected)?'COD · Finance review required':'Collect on delivery'}</span>{money(selected.codCollectionState==='verified_receipt'?selected.codReceived??0:selected.codCollectible??selected.total)}</strong><small>{selected.codCollectionState==='verified_receipt'?'Existing receipt '+(selected.codReceiptNo??''):'No advance or online payment. Delivery does not mark this paid.'}</small>{#if selected.codCollectionState==='reversal_review'}<small>RTO / reversal requires linked invoice review. No automatic refund or invoice cancellation.</small>{:else if selected.saleId&&selected.codCollectionState!=='verified_receipt'}<small>Finance: record actual received money against this ONL invoice in Customer Ledger with its unique collection reference, then refresh.</small>{/if}</div>{:else}<div class="payment"><strong><span>Payment captured</span>{money(selected.total)}</strong><small>Razorpay · {selected.paymentStatus}{selected.paymentMethod?' · '+selected.paymentMethod:''}</small></div>{/if}
      <h3>Products · {selected.items.length} lines</h3>
      {#each selected.items as item}
        <div class="item"><div><strong>{item.name}</strong><small>{item.sku} · {money(item.unitPrice)} × {item.quantity} · GST {Number(item.gstRate??0)}%</small></div><b>{money(item.lineTotal)}</b></div>
      {/each}
      <div class="item"><div><strong>GST included in total</strong><small>Based on the saved product GST rates</small></div><b>{money(selected.items.reduce((sum,item)=>sum+(Number(item.gstRate??0)>0?Number(item.lineTotal??0)-Number(item.lineTotal??0)/(1+Number(item.gstRate??0)/100):0),0))}</b></div>
      {#if selected.procurementStatus==='pending' && selected.procurementShortfalls?.length&&(!isCod(selected)||selected.codCollectionState==='awaiting_collection')}
        <section class="procurement"><div class="proc-head"><div><strong>Warehouse pre-booking</strong><small>Procure through Purchase Orders and receive using GRN.</small></div><span>{selected.procurementShortfalls.reduce((n,line)=>n+Number(line.pendingQuantity||0),0)} units pending</span></div>
          {#each selected.procurementShortfalls.filter(line=>Number(line.pendingQuantity)>0) as line}<div class="proc-line"><div><strong>{line.productName}</strong><small>{line.sku||line.productId} · Ordered {line.orderedQuantity} · Allocated {line.allocatedQuantity}</small></div><b>{line.pendingQuantity} pending</b></div>{/each}
          <button class="primary" onclick={()=>void allocateProcurement(selected)} disabled={saving}>{saving?'Checking stock…':'Allocate received stock'}</button>
          <p>After GRN, use this action to allocate received stock. If the goods were sourced outside this purchase flow, enter the source in the internal staff note and use the manual-stock option below. The outstanding shortfall remains flagged for reconciliation; no stock is added or deducted by the override.</p></section>
      {:else if selected.procurementStatus==='fulfilled'}<div class="procurement-done">All pre-booked quantities have been allocated from received stock. Ready for packing.</div>{/if}
      {#if selected.invoiceNo}<div class="payment"><strong><span>Invoice generated</span>{selected.invoiceNo}</strong><small>Online sales register</small></div>{/if}
      {#if selected.dispatch?.trackingNumber||selected.trackingNumber||localCommit(selected)?.trackingNumber||selected.dispatch?.courier||selected.courier}
        <div class="payment"><strong><span>Courier tracking</span>{selected.dispatch?.trackingNumber||selected.trackingNumber||localCommit(selected)?.trackingNumber||'Tracking number pending'}</strong><small>{selected.dispatch?.courier||selected.courier||'Courier not assigned'} · {labels[displayStatus(selected)]??displayStatus(selected)}</small></div>
      {/if}
      <div class="address"><strong>Delivery address</strong><p>{selected.deliveryAddress}</p></div>
      <label>Internal staff note<textarea rows="3" bind:value={staffNote} placeholder="Stock check, packing notes, courier details…"></textarea></label>
      {#if !selected.linkReviewRequired&&selected.saleId&&fulfilmentAllowed}
        <div class="shipment-tools"><button class="secondary" onclick={()=>openFulfilment(selected)} disabled={saving}>Label · address · history</button></div>
      {/if}
      <div class="actions sticky-actions">
        {#if selected.linkReviewRequired}<p role="status">Linked invoice needs review. Existing order actions are held.</p>{:else if dispatchSyncPending(selected)}<p role="status">Internal dispatch saved; app status syncing. Do not scan again. Carrier acceptance is not inferred.</p>{:else if codHeld(selected)}<p role="status">Finance review required. Order and invoice records are preserved.</p>{:else if ['paid_pending_stock_check','cod_pending_stock_check','contact_customer'].includes(selected.status)}
          <button class="secondary" onclick={()=>void move(selected,'rejected')} disabled={saving}>Reject order</button>
          <button class="primary" onclick={()=>void accept(selected)} disabled={saving}>{saving?'Accepting…':'Accept & Generate ONL Invoice'}</button>
          {#if selected.status==='paid_pending_stock_check'}<button class="quiet" onclick={()=>void move(selected,'contact_customer')} disabled={saving}>Need customer contact</button>{/if}
        {:else if selected.status==='packed'&&fulfilmentAllowed}
          <button class="primary" onclick={()=>openFulfilment(selected,'scan')} disabled={!selected.saleId||saving}>Scan &amp; dispatch</button>
        {:else if nextStatus(selected.status)&&(!isCod(selected)||selected.codCollectionState==='awaiting_collection'||(selected.status==='dispatched'&&selected.codCollectionState==='verified_receipt'))}
          {#if selected.status==='accepted' && selected.procurementStatus==='pending'}
            <button class="secondary" onclick={()=>void allocateProcurement(selected)} disabled={saving}>{saving?'Checking stock…':'Allocate received stock'}</button>
            <button class="primary" onclick={()=>void move(selected,'ready_to_pack',true)} disabled={saving || !staffNote.trim()}>{saving?'Saving…':'Use other stock & move to Ready to Pack'}</button>
          {:else}
            <button class="primary" onclick={()=>void move(selected,nextStatus(selected.status))} disabled={saving}>{saving?'Saving…':nextAction(selected.status)}</button>
          {/if}
        {:else}
          <p class="complete">This order has reached its final stage.</p>
        {/if}
      </div>
      <p class="footnote">Accept verifies captured payment and deducts only available FEFO stock, then creates the ONL GST invoice. If remaining units are sourced outside the warehouse flow, staff can proceed with an audited manual-stock override; outstanding inventory reconciliation remains flagged. Packing and dispatch remain separate steps.</p>
    {/if}
  </section>
</div>
</div>
  {#if fulfilmentView}
    <div class="embedded-shipment" role="region" aria-label="Order shipment tools">
      {#key fulfilmentView.saleId+':'+fulfilmentView.mode}
        <Fulfilment embedded={true} saleId={fulfilmentView.saleId} mode={fulfilmentView.mode} expectedInvoiceNo={fulfilmentView.expectedInvoiceNo} orderSource={fulfilmentView.orderSource} onClose={closeFulfilment} onChanged={fulfilmentChanged} onScanRequested={canScanFromShipment?scanFromShipment:undefined}/>
      {/key}
    </div>
  {/if}

{#snippet icon(name:string)}
<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{#if name==='refresh'}<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>{:else if name==='bell'}<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>{:else if name==='search'}<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>{:else if name==='check'}<path d="m5 12 4 4L19 6"/>{:else if name==='printer'}<rect x="6" y="3" width="12" height="6" rx="1"/><rect x="3" y="9" width="18" height="10" rx="2"/><path d="M7 15h10v7H7zM17 12h1"/>{:else if name==='back'}<path d="m10 5-7 7 7 7M3 12h18"/>{:else if name==='close'}<path d="m6 6 12 12M18 6 6 18"/>{:else if name==='chevron'}<path d="m9 5 7 7-7 7"/>{:else}<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 12h5l2 3h4l2-3h5"/>{/if}</svg>
{/snippet}

<style>
  .orders-workspace{min-width:0;color:#23372a}
  .heading{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:0 0 10px}
  .eyebrow{font-size:10px;letter-spacing:.12em;font-weight:700;color:#6a806d;margin:0 0 3px}
  .heading h1{white-space:nowrap;font:800 clamp(21px,2.6vw,28px)/1.2 Manrope,system-ui,sans-serif;letter-spacing:-.035em;margin:0}
  @media(max-width:480px){.heading h1{font-size:18px}.heading{gap:6px}.heading .eyebrow{font-size:9px}}
  .muted{color:#627469;font-size:12px;margin:5px 0;overflow-wrap:anywhere}
  .refresh,.search-clear,.back-order,.secondary,.quiet,.primary{border:1px solid #dce8df;border-radius:10px;padding:10px 13px;font-weight:700;font-size:12px;cursor:pointer;min-height:44px}
  .refresh,.search-clear{display:grid;place-items:center;padding:0;width:44px;flex:0 0 44px;background:#fff;color:#315d45}
  .secondary,.quiet,.back-order{background:#f1f6f1;color:#315d45}
  .primary{background:#315d45;color:#fff;border-color:#315d45}
  button:disabled{opacity:.55;cursor:not-allowed}
  button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #59866c;outline-offset:2px}
  .stage-rail{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));align-items:stretch;gap:5px;padding:6px;border-radius:13px;background:#16382d;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:thin;max-width:100%;margin-bottom:9px}
  .stage-rail button{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:4px;min-width:0;min-height:58px;padding:6px 10px;border:1px solid transparent;border-radius:9px;background:transparent;color:#d9eadd;text-align:left;white-space:nowrap}
  .stage-rail button span{font-size:11px;line-height:1.2;font-weight:650;white-space:normal;overflow-wrap:anywhere}
  .stage-rail button b{font:750 19px/1.05 ui-monospace,SFMono-Regular,Consolas,monospace;color:#b7ffb1;font-variant-numeric:tabular-nums}
  .stage-rail button.attention b{color:#ffd48a}
  .stage-rail button.active{background:#2e5845;border-color:#7ca78b}
  .toolbar{display:flex;gap:6px;align-items:center;margin:0 0 10px;min-width:0}
  .toolbar select{border:1px solid #dce8df;border-radius:10px;background:#fff;color:#315d45;min-height:44px;max-width:105px;padding:6px;font-size:12px}.projection-note{background:#fff5df;color:#87520b;border-radius:8px;padding:8px 10px;font-size:12px}.chips .source{background:#e6edf8;color:#364d76}
  .order-search{width:100%;display:flex;align-items:center;gap:8px;border:1px solid #dce8df;border-radius:11px;padding:0 11px;background:#fff;color:#64806b;min-width:0}
  .order-search input{min-width:0;width:100%;border:0;background:transparent;min-height:44px;padding:8px 0;font-size:14px}
  .order-search:focus-within{outline:2px solid #7da48a}
  .order-search input:focus-visible{outline:0}
  .layout{display:grid;grid-template-columns:minmax(300px,.85fr) minmax(0,1.3fr);gap:14px;align-items:start}
  .list,.detail{background:#fff;border:1px solid #dfe8df;border-radius:13px;padding:13px;min-width:0;scroll-margin-top:76px}
  .list-head{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:13px;color:#314b38;padding:2px 0 8px;border-bottom:1px solid #eef2ed}
  .list-count{font-size:11px;border-radius:12px;padding:3px 6px;background:#e9f2e9;margin-left:3px;color:#426b4c}
  .paid-caption{font-size:10px;color:#56745e;display:flex;gap:3px;align-items:center}
  .paid-caption svg{width:13px;height:13px}
  .order{display:flex;align-items:center;gap:9px;text-align:left;width:100%;background:#fff;border:0;border-bottom:1px solid #e9efe9;padding:11px 4px;color:#26392b;min-width:0;cursor:pointer}
  .order:last-child{border-bottom:0}
  .order.selected{background:#f3f8f2;box-shadow:inset 3px 0 #5e8e69}
  .order-avatar{display:grid;place-items:center;width:32px;height:32px;flex:0 0 32px;border-radius:10px;background:#e9f1e8;color:#416b4d;font-weight:750}
  .order-content{flex:1;min-width:0}
  .top,.sub{display:flex;justify-content:space-between;gap:6px;align-items:flex-start}
  .top strong{font-size:14px;overflow-wrap:anywhere}
  .top b{white-space:nowrap;font-size:14px;font-variant-numeric:tabular-nums}
  .sub{margin-top:5px;align-items:flex-start}
  .sub small,.sub span{font-size:10px;line-height:1.3;color:#627469;overflow-wrap:anywhere}
  .sub small{text-align:right}
  .order-chevron{flex:0 0 15px;color:#65846c;display:flex}
  .order-chevron svg{width:15px;height:15px}
  .chips{display:flex;gap:4px;flex-wrap:wrap;margin-top:6px}
  .chips i,.status{font-style:normal;display:inline-block;background:#eef3ef;color:#4c6653;border-radius:12px;padding:4px 7px;font-size:10px;font-weight:700;overflow-wrap:anywhere}
  .chips .paid{background:#e4f3e5;color:#316b40}.chips .prebook{background:#fff0d8;color:#87520b}
  .detail-head{display:flex;justify-content:space-between;gap:8px;align-items:flex-start;border-bottom:1px solid #edf0e9;padding-bottom:10px}
  .detail-head h2{font-size:19px;line-height:1.2;margin:0;overflow-wrap:anywhere}
  .detail-head>div{min-width:0}.detail-head .status{max-width:45%;text-align:right}
  .payment{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#edf5ed;border:1px solid #dceadd;border-radius:10px;padding:10px;margin:9px 0;color:#315b3b}
  .payment strong{font-size:16px;min-width:0;overflow-wrap:anywhere}.payment strong span,.payment small{display:block;font-size:11px}.payment small{color:#58735e;text-align:right}
  .detail h3{font-size:13px;margin:13px 0 4px}
  .item{display:flex;justify-content:space-between;gap:8px;border-bottom:1px solid #eef2ed;padding:8px 0;font-size:12px}
  .item>div,.proc-line>div{min-width:0;overflow-wrap:anywhere}.item b{white-space:nowrap}
  .item small{display:block;color:#66786b;font-size:11px;margin-top:4px}
  .address{margin:10px 0;background:#f5f8f4;border-radius:10px;padding:10px;font-size:12px}.address p{margin:5px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
  .detail label{display:block;font-size:12px;font-weight:700}.detail textarea{width:100%;margin-top:6px;padding:9px;border:1px solid #dce8df;border-radius:9px;font:inherit;resize:vertical}
  .actions{display:flex;gap:7px;flex-wrap:wrap;margin-top:10px}.actions .primary{flex:1}.sticky-actions{position:sticky;bottom:0;padding:8px 0;background:white;z-index:2;border-top:1px solid #e7e5e4}.shipment-tools{display:flex;gap:6px;flex-wrap:wrap;margin:7px 0}.bulk-label{display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:0 0 auto;margin:0;min-height:44px;padding:6px 9px;white-space:nowrap}.bulk-label span{white-space:nowrap}.embedded-shipment{position:fixed;inset:0;z-index:1000;background:#fafaf9;overflow:auto;padding:12px;display:block}.toolbar select{max-width:94px}
  .footnote{font-size:11px;color:#65776a;line-height:1.5;margin-top:10px}
  .procurement{margin:10px 0;padding:11px;border:1px solid #ead5ad;background:#fffaf0;border-radius:10px}.proc-head{display:flex;justify-content:space-between;gap:7px;align-items:flex-start;font-size:12px}.proc-head>span{font-size:11px;font-weight:800;color:#87520b;text-align:right}.proc-head small,.proc-line small{display:block;color:#7b745f;font-size:11px;margin-top:4px}.proc-line{display:flex;justify-content:space-between;gap:7px;padding:8px 0;border-bottom:1px solid #f0e4cf;font-size:12px}.proc-line b{color:#87520b;white-space:nowrap}.procurement>button{margin-top:9px}.procurement>p{font-size:11px;line-height:1.45;color:#786e5b;margin:7px 0 0}.procurement-done{padding:10px;background:#edf4e9;color:#315b27;border-radius:8px;font-size:12px;margin:10px 0}
  .empty{display:flex;flex-direction:column;align-items:center;gap:5px;padding:24px 8px;text-align:center;color:#627469;font-size:13px}.empty>svg{width:25px;height:25px;color:#728e79}.empty small{font-size:11px}.empty button{margin-top:5px}.complete{font-size:12px;color:#55704d}
  .alert{padding:9px 11px;border-radius:9px;margin:8px 0;font-size:12px;overflow-wrap:anywhere}.error{background:#fcebea;color:#9b302b}.success{background:#edf4e9;color:#385a32}
  .back-order{display:none}
  @media(max-width:1000px){
    .layout{display:block}.list{padding:9px 10px}.detail{display:none;padding:13px}
    .mobile-detail .order-overview,.mobile-detail .list{display:none}.mobile-detail .detail{display:block}
    .back-order{display:inline-flex;align-items:center;gap:7px;margin-bottom:11px}
    .stage-rail button{min-width:0;min-height:45px;padding:5px 6px}.stage-rail button span{font-size:10px}.stage-rail button b{font-size:19px}
    .order-search input{font-size:16px}
    .order.selected{background:#fff;box-shadow:none}
    .actions .primary{flex-basis:100%}
  }
  @media(max-width:380px){.order-avatar{width:27px;height:27px;flex-basis:27px}.order{gap:6px}.top strong,.top b{font-size:13px}.sub small,.sub span{font-size:9px}.list-head{font-size:12px}.paid-caption{font-size:9px}}
  .heading>div:first-child{min-width:0}
  .heading-actions{display:flex;align-items:center;gap:6px;flex-shrink:0}
  .heading-actions .refresh{min-height:44px}
  .heading-actions .order-alert-control{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;min-width:44px;padding:4px 8px;border:1px solid #dce8df;border-radius:12px;background:#fff;color:#315d45;white-space:nowrap;cursor:pointer}
  .order-alert-control svg{width:18px;height:18px;flex-shrink:0}
  .alert-copy{display:flex;flex-direction:column;align-items:flex-start;gap:2px;line-height:1.15;text-align:left}
  .alert-copy strong{font-size:11px;font-weight:750}
  .alert-copy small{font-size:9px;color:#627469}
  .alert-state{margin-left:2px;font-size:10px;border-radius:6px;padding:1px 4px;background:#edf1ed;color:#4c6552}
  .alert-on{background:#e9f6e9;border-color:#a3cfaa}
  .alert-on .alert-state{background:#315d45;color:#fff}
  .alert-message{margin:0 0 8px;padding:7px 10px;border-radius:9px;background:#fff4da;color:#74541b;font-size:12px;overflow-wrap:anywhere}
  .alert-message small{display:block;font-size:11px;margin-top:3px}
  @media(max-width:380px){.heading{gap:6px}.heading-actions{gap:4px}.heading-actions .order-alert-control{gap:4px;padding:4px 6px}}
  @media(max-width:550px){
    .stage-rail{display:flex;grid-template-columns:none;gap:4px;overflow-x:auto;scroll-snap-type:x proximity;padding:4px;margin-bottom:6px;scrollbar-width:none}
    .stage-rail::-webkit-scrollbar{display:none}
    .stage-rail button{flex:0 0 auto;min-width:62px;min-height:44px;scroll-snap-align:start;padding:5px 7px;white-space:nowrap}
    .stage-rail button span{white-space:nowrap;overflow-wrap:normal}
    .toolbar{flex-wrap:nowrap;gap:4px;margin-bottom:6px}
    .order-search{flex:1 1 0;min-width:0;padding:0 6px;gap:4px}
    .order-search svg{width:16px;flex:0 0 16px}
    .toolbar select{flex:0 0 64px;max-width:64px;min-width:0;padding:4px;font-size:11px}
    .toolbar select[aria-label="Order source"]{flex-basis:76px;max-width:76px}
    .bulk-label{flex:0 0 44px;width:44px;padding:0}
    .bulk-label span{display:none}
    .toolbar:has(.search-clear){flex-wrap:wrap}
    .toolbar:has(.search-clear) .order-search{flex:1 1 100%}
    .toolbar:has(.search-clear) select{flex:1 1 0;max-width:none}
  }
</style>