<script lang="ts">
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';

  type Item = { productId:string; sku:string; name:string; hsn?:string; gstRate?:number; quantity:number; unitPrice:number; lineTotal:number };
  type AppOrder = {
    id:string; customerId:string; customerName:string; customerMobile:string; items:Item[];
    total:number; deliveryAddress:string; deliveryName?:string; status:string; paymentStatus:string; paymentMethod?:string;
    invoiceNo?:string; saleId?:string; courier?:string; trackingNumber?:string; createdAt:string; staffNote:string; orderType:string; procurementStatus?:string; procurementShortfalls?:{productId:string;productName:string;sku:string;orderedQuantity:number;allocatedQuantity:number;pendingQuantity:number}[];
  };
  type Stage = 'all'|'new'|'prebookings'|'accepted'|'ready_to_pack'|'packed'|'dispatched'|'in_transit'|'delivered'|'returned'|'cancelled'|'rejected';
  const stages: {key:Stage;label:string}[] = [
    {key:'all',label:'All orders'},{key:'new',label:'New'},{key:'prebookings',label:'Pre-bookings'},{key:'accepted',label:'Accepted'},
    {key:'ready_to_pack',label:'Ready to pack'},{key:'packed',label:'Packed'},
    {key:'dispatched',label:'Dispatched'},{key:'in_transit',label:'In transit'},{key:'delivered',label:'Delivered'},{key:'returned',label:'Returned'},{key:'cancelled',label:'Cancelled'},{key:'rejected',label:'Rejected'}
  ];
  const labels: Record<string,string> = {
    paid_pending_stock_check:'New · Awaiting stock check', contact_customer:'Customer contact needed',
    accepted:'Accepted', ready_to_pack:'Ready to pack', packed:'Packed',
    dispatched:'Dispatched', in_transit:'In transit', delivered:'Delivered', returned:'Returned', cancelled:'Cancelled', rejected:'Rejected'
  };
  let orders = $state<AppOrder[]>([]);
  let activeStage = $state<Stage>('new');
  let selectedId = $state('');
  let search = $state('');
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let staffNote = $state('');
  const selected = $derived(orders.find(o=>o.id===selectedId) ?? null);
  const filtered = $derived(orders.filter(o => {
    const stageMatch = activeStage==='all' || (activeStage==='new' ? ['paid_pending_stock_check','contact_customer'].includes(o.status) : activeStage==='prebookings' ? o.procurementStatus==='pending' : o.status===activeStage);
    const q=search.trim().toLowerCase();
    const text=[o.id,o.customerName,o.customerMobile,o.deliveryAddress,...o.items.map(i=>i.name+' '+i.sku)].join(' ').toLowerCase();
    return stageMatch && (!q || text.includes(q));
  }));
  const money=(v:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(v||0);
  const date=(v:string)=>v?new Date(v).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'Time unavailable';
  const count=(status:string)=>status==='prebookings'?orders.filter(o=>o.procurementStatus==='pending').length:orders.filter(o=>o.status===status).length;
  const nextAction=(status:string) => status==='paid_pending_stock_check'||status==='contact_customer'?'Accept order'
    :status==='accepted'?'Move to Ready to Pack':status==='ready_to_pack'?'Mark Packed'
    :status==='packed'?'Mark Dispatched':status==='dispatched'?'Mark Delivered':'';
  const nextStatus=(status:string) => status==='paid_pending_stock_check'||status==='contact_customer'?'accepted'
    :status==='accepted'?'ready_to_pack':status==='ready_to_pack'?'packed'
    :status==='packed'?'dispatched':status==='dispatched'?'delivered':'';

  async function load() {
    loading=true; error='';
    try {
      if(!functions) throw new Error('Cloud Functions are not configured.');
      const call=httpsCallable(functions,'manageOnlineOrders');
      const result=await call({action:'list'});
      const data=result.data as {orders:AppOrder[]};
      orders=(data.orders??[]).filter(o=>o.orderType==='paid_online_order' && o.paymentStatus==='captured');
      if(!orders.some(o=>o.id===selectedId)) selectedId=filtered[0]?.id??orders[0]?.id??'';
    } catch(e) { error=e instanceof Error?e.message:'Unable to load app orders.'; }
    finally { loading=false; }
  }
  async function accept(order:AppOrder) {
    if(!functions||saving) return;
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
  async function allocateProcurement(order:AppOrder) {
    if(!functions||saving) return; saving=true;error='';notice='';
    try { const call=httpsCallable(functions,'manageOnlineOrders'); const result=await call({action:'allocateProcurementStock',orderId:order.id}); const data=result.data as {allocatedQuantity?:number;procurementStatus?:string};
      notice=Number(data.allocatedQuantity??0)>0 ? 'Allocated '+data.allocatedQuantity+' newly received unit(s) to '+(order.customerName||'the customer')+' order. '+(data.procurementStatus==='fulfilled'?'Pre-booking fulfilled; ready for packing.':'Some quantity is still pending procurement.') : 'No matching received stock is available yet. Receive the goods through GRN, then retry.';
      await load();selectedId=order.id;
    } catch(e) { error=e instanceof Error?e.message:'Unable to allocate received procurement stock.'; } finally { saving=false; }
  }
  async function move(order:AppOrder,status:string,manualStockOverride=false) {
    if(!functions||saving) return;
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
  function labelEscape(value:string) { return String(value??'').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]??char)); }
  function pdfText(value:string) { return String(value??'').normalize('NFKD').replace(/[^\\x20-\\x7E]/g,' ').replace(/\\s+/g,' ').trim(); }
  function pdfEscape(value:string) { return pdfText(value).split('').map(char => char==='\\\\' ? '\\\\\\\\' : char==='(' || char===')' ? '\\\\'+char : char).join(''); }
  async function downloadIndiaPostPdf(order:AppOrder) {
    const W=419.53,H=595.28; const ops:string[]=[];
    const rect=(x:number,y:number,w:number,h:number)=>ops.push(`${x} ${H-y-h} ${w} ${h} re S`);
    const txt=(value:string,x:number,y:number,size=10,bold=false)=>ops.push(`BT /${bold?'F2':'F1'} ${size} Tf 1 0 0 1 ${x} ${H-y-size} Tm (${pdfEscape(value)}) Tj ET`);
    const wrap=(value:string,max=43)=>{const words=pdfText(value).split(' ');const lines:string[]=[];let line='';for(const word of words){if((line+' '+word).trim().length>max&&line){lines.push(line);line=word;}else line=(line+' '+word).trim();}if(line)lines.push(line);return lines;};
    ops.push('0 G 0.8 w'); rect(18,18,W-36,H-36);
    rect(28,28,W-56,78); txt('INDIA POST CUSTOMER ID',40,38,9,true); txt('13090751',40,56,20,true);
    ops.push(`220 ${H-106} m 220 ${H-28} l S`); txt('BOOKING PAYMENT METHOD',232,38,9,true); txt('PREPAID',232,60,18,true);
    txt('INDIA POST - SPEED POST',30,124,15,true); txt('DOMESTIC CONSIGNMENT',260,128,8,true); ops.push(`28 ${H-151} m ${W-28} ${H-151} l S`);
    txt('FROM / SENDER',30,168,9,true); txt('DURGA VENTURES',30,188,13,true); ['Shop No. 6, Upper Ground Floor','Kadri Mallikatte Market Complex','Mangaluru, Karnataka - 575002','Mobile: 8618486377'].forEach((v,i)=>txt(v,30,211+i*17,9));
    txt('TO / RECIPIENT',220,168,9,true); txt(pdfText(order.deliveryName||order.customerName||'Customer'),220,188,12,true); txt('Mobile: '+pdfText(order.customerMobile||''),220,211,9); wrap(order.deliveryAddress||'',27).slice(0,8).forEach((v,i)=>txt(v,220,230+i*15,9));
    ops.push(`28 ${H-405} m ${W-28} ${H-405} l S`); txt('ORDER / INVOICE',30,425,9,true); txt(order.invoiceNo||order.id,30,443,11,true); txt('CONSIGNMENT NUMBER',30,480,9,true); txt(order.trackingNumber||'TO BE ENTERED AFTER BOOKING',30,500,12,true); txt('Durga Ventures | Mangaluru 575002',30,548,8);
    const stream=ops.join('\\n');
    const objects=[
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
      `<< /Length ${stream.length} >>\\nstream\\n${stream}\\nendstream`
    ];
    let pdf='%PDF-1.4\\n'; const offsets=[0];
    objects.forEach((obj,index)=>{offsets.push(pdf.length);pdf+=`${index+1} 0 obj\\n${obj}\\nendobj\\n`;});
    const xref=pdf.length;
    pdf+=`xref\\n0 ${objects.length+1}\\n0000000000 65535 f \\n`+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \\n').join('');
    pdf+=`trailer\\n<< /Size ${objects.length+1} /Root 1 0 R >>\\nstartxref\\n${xref}\\n%%EOF`;
    const blob=new Blob([pdf],{type:'application/pdf'});
    const filename=`India-Post-${pdfText(order.invoiceNo||order.id).replace(/\\s+/g,'-')}.pdf`;
    try {
      const file=new File([blob],filename,{type:'application/pdf'});
      if(navigator.share && navigator.canShare?.({files:[file]})) {
        await navigator.share({files:[file],title:'India Post A5 label'});
        notice='PDF ready. Use Save to Files in the iPhone share sheet to store the label.';
        return;
      }
    } catch(e) {
      if(e instanceof Error && e.name==='AbortError') return;
    }
    const url=URL.createObjectURL(blob); const link=document.createElement('a');
    link.href=url; link.download=filename; link.style.display='none'; document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    notice='PDF generated. If it opens in preview, use Share → Save to Files.';
  }
  function choose(order:AppOrder) { selectedId=order.id; staffNote=order.staffNote??''; }
  void load();
</script>

<svelte:head><title>App Orders · WELLWITH OS</title></svelte:head>
<div class="heading">
  <div><p class="eyebrow">ONLINE STORE OPERATIONS</p><h1>App Orders</h1><p class="muted">Prepaid online orders only. Accept creates the ONL invoice after payment and stock verification.</p></div>
  <button class="refresh" onclick={()=>void load()} disabled={loading}>↻ Refresh</button>
</div>
{#if error}<div class="alert error">{error}</div>{/if}
{#if notice}<div class="alert success">{notice}</div>{/if}
<div class="summary">
  <div><span>New</span><strong>{count('paid_pending_stock_check')+count('contact_customer')}</strong></div>
  <div><span>Pre-bookings</span><strong>{count('prebookings')}</strong></div>
  <div><span>Accepted</span><strong>{count('accepted')}</strong></div>
  <div><span>Ready to pack</span><strong>{count('ready_to_pack')}</strong></div>
  <div><span>Packed</span><strong>{count('packed')}</strong></div>
  <div><span>Dispatched</span><strong>{count('dispatched')}</strong></div>
  <div><span>Delivered</span><strong>{count('delivered')}</strong></div>
</div>
<div class="toolbar">
  <div class="tabs">{#each stages as stage}<button class:active={activeStage===stage.key} onclick={()=>activeStage=stage.key}>{stage.label}{#if stage.key==='new'} <b>{count('paid_pending_stock_check')+count('contact_customer')}</b>{:else if stage.key==='prebookings'} <b>{count('prebookings')}</b>{/if}</button>{/each}</div>
  <input aria-label="Search app orders" placeholder="Search customer, mobile or order…" bind:value={search}/>
</div>
<div class="layout">
  <section class="list">
    <div class="list-head"><strong>{filtered.length} order(s)</strong><span>Prepaid orders · Razorpay captured</span></div>
    {#if loading}<p class="empty">Loading app orders…</p>
    {:else if !filtered.length}<p class="empty">No orders in this stage.</p>
    {:else}
      {#each filtered as order}
        <button class="order" class:selected={selectedId===order.id} onclick={()=>choose(order)}>
          <span class="top"><strong>{order.customerName||'Customer'}</strong><small>{date(order.createdAt)}</small></span>
          <span class="sub"><span>+91 {order.customerMobile}</span><b>{money(order.total)}</b></span>
          <span class="chips"><i class="paid">PAID · RAZORPAY</i><i>{labels[order.status]??order.status}</i>{#if order.procurementStatus==='pending'}<i class="prebook">PRE-BOOKING</i>{/if}</span>
        </button>
      {/each}
    {/if}
  </section>
  <section class="detail">
    {#if !selected}<div class="empty">Select an app order to view details.</div>
    {:else}
      <div class="detail-head"><div><p class="eyebrow">ORDER DETAILS</p><h2>{selected.customerName||'Customer order'}</h2><p class="muted">{selected.customerMobile} · {date(selected.createdAt)}</p></div><span class="status">{labels[selected.status]??selected.status}</span></div>
      <div class="payment"><strong><span>Payment captured</span>{money(selected.total)}</strong><small>Razorpay · {selected.paymentStatus}{selected.paymentMethod?' · '+selected.paymentMethod:''}</small></div>
      <h3>Items</h3>
      {#each selected.items as item}
        <div class="item"><div><strong>{item.name}</strong><small>{item.sku} · {money(item.unitPrice)} × {item.quantity} · GST {Number(item.gstRate??0)}%</small></div><b>{money(item.lineTotal)}</b></div>
      {/each}
      <div class="item"><div><strong>GST included in total</strong><small>Based on the saved product GST rates</small></div><b>{money(selected.items.reduce((sum,item)=>sum+(Number(item.gstRate??0)>0?Number(item.lineTotal??0)-Number(item.lineTotal??0)/(1+Number(item.gstRate??0)/100):0),0))}</b></div>
      {#if selected.procurementStatus==='pending' && selected.procurementShortfalls?.length}
        <section class="procurement"><div class="proc-head"><div><strong>Warehouse pre-booking</strong><small>Procure through Purchase Orders and receive using GRN.</small></div><span>{selected.procurementShortfalls.reduce((n,line)=>n+Number(line.pendingQuantity||0),0)} units pending</span></div>
          {#each selected.procurementShortfalls.filter(line=>Number(line.pendingQuantity)>0) as line}<div class="proc-line"><div><strong>{line.productName}</strong><small>{line.sku||line.productId} · Ordered {line.orderedQuantity} · Allocated {line.allocatedQuantity}</small></div><b>{line.pendingQuantity} pending</b></div>{/each}
          <button class="primary" onclick={()=>void allocateProcurement(selected)} disabled={saving}>{saving?'Checking stock…':'Allocate received stock'}</button>
          <p>After GRN, use this action to allocate received stock. If the goods were sourced outside this purchase flow, enter the source in the internal staff note and use the manual-stock option below. The outstanding shortfall remains flagged for reconciliation; no stock is added or deducted by the override.</p></section>
      {:else if selected.procurementStatus==='fulfilled'}<div class="procurement-done">All pre-booked quantities have been allocated from received stock. Ready for packing.</div>{/if}
      {#if selected.invoiceNo}<div class="payment"><strong><span>Invoice generated</span>{selected.invoiceNo}</strong><small>Online sales register</small></div>{/if}
      {#if selected.trackingNumber || selected.courier}
        <div class="payment"><strong><span>Courier tracking</span>{selected.trackingNumber || 'Tracking number pending'}</strong><small>{selected.courier || 'Courier not assigned'} · {labels[selected.status]??selected.status}</small></div>
      {/if}
      <div class="address"><strong>Delivery address</strong><p>{selected.deliveryAddress}</p></div>
      <label>Internal staff note<textarea rows="3" bind:value={staffNote} placeholder="Stock check, packing notes, courier details…"></textarea></label>
      {#if ['ready_to_pack','packed','dispatched','in_transit','delivered'].includes(selected.status)}
        <button class="secondary" onclick={()=>downloadIndiaPostPdf(selected)}>Download A5 India Post PDF</button>
      {/if}
      <div class="actions">
        {#if ['paid_pending_stock_check','contact_customer'].includes(selected.status)}
          <button class="secondary" onclick={()=>void move(selected,'rejected')} disabled={saving}>Reject order</button>
          <button class="primary" onclick={()=>void accept(selected)} disabled={saving}>{saving?'Accepting…':'Accept & Generate ONL Invoice'}</button>
          {#if selected.status==='paid_pending_stock_check'}<button class="quiet" onclick={()=>void move(selected,'contact_customer')} disabled={saving}>Need customer contact</button>{/if}
        {:else if nextStatus(selected.status)}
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

<style>
  .heading{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.eyebrow{font-size:10px;letter-spacing:2px;font-weight:800;color:#8a865e;margin:0 0 7px}.heading h1{font-size:28px;margin:0}.muted{color:#788071;font-size:13px;margin:6px 0}.refresh,.secondary,.quiet,.primary{border:0;border-radius:8px;padding:10px 14px;font-weight:700;font-size:12px;cursor:pointer}.refresh,.secondary,.quiet{background:#edf0e8;color:#344326}.primary{background:#344326;color:#fff}.summary{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin:18px 0}.summary>div{background:#fff;border:1px solid #e7e9e0;border-radius:10px;padding:12px}.summary span,.summary strong{display:block}.summary span{font-size:11px;color:#788071}.summary strong{font-size:22px;color:#344326;margin-top:5px}.toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:12px 0;flex-wrap:wrap}.tabs{display:flex;gap:5px;flex-wrap:wrap}.tabs button{background:#f1f2ed;border:1px solid #e5e8df;color:#58614f;border-radius:20px;padding:8px 11px;font-size:11px;cursor:pointer}.tabs button.active{background:#344326;color:#fff;border-color:#344326}.tabs b{font-size:10px}.toolbar input{border:1px solid #dfe2d8;border-radius:8px;padding:10px;min-width:230px}.layout{display:grid;grid-template-columns:minmax(290px,.85fr) minmax(0,1.5fr);gap:14px;align-items:start}.list,.detail{background:#fff;border:1px solid #e7e9e0;border-radius:12px;padding:15px;min-width:0}.list-head{display:flex;justify-content:space-between;font-size:12px;color:#65705b;margin-bottom:8px}.list-head span{font-size:10px}.order{display:block;text-align:left;width:100%;background:#fff;border:1px solid #eceee8;border-radius:9px;padding:12px;margin-top:8px;color:#273426;cursor:pointer}.order.selected{border-color:#758765;background:#f7f8f2}.top,.sub{display:flex;justify-content:space-between;gap:8px;align-items:center}.top small,.sub span{font-size:10px;color:#788071}.sub{margin-top:7px;font-size:12px}.chips{display:flex;gap:5px;flex-wrap:wrap;margin-top:9px}.chips i,.status{font-style:normal;display:inline-block;background:#f0f1eb;color:#536049;border-radius:20px;padding:4px 8px;font-size:10px;font-weight:700}.chips .paid{background:#e8f1df;color:#315b27}.chips .prebook{background:#fff0d8;color:#87520b}.procurement{margin:14px 0;padding:13px;border:1px solid #ead5ad;background:#fffaf0;border-radius:10px}.proc-head{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;font-size:13px}.proc-head small,.proc-line small{display:block;color:#7b745f;font-size:11px;margin-top:4px}.proc-head>span{white-space:nowrap;font-size:11px;font-weight:800;color:#87520b}.proc-line{display:flex;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid #f0e4cf;font-size:12px}.proc-line b{color:#87520b;white-space:nowrap}.procurement>button{margin-top:12px}.procurement>p{font-size:11px;line-height:1.45;color:#786e5b;margin:9px 0 0}.procurement-done{padding:12px;background:#edf4e9;color:#315b27;border-radius:8px;font-size:12px;margin:14px 0}.detail-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;border-bottom:1px solid #edf0e9;padding-bottom:12px}.detail-head h2{font-size:20px;margin:0}.payment{display:flex;justify-content:space-between;align-items:center;background:#edf4e9;border:1px solid #d9e7d2;border-radius:9px;padding:12px;margin:14px 0;color:#315b27}.payment strong span,.payment small{display:block;font-size:11px}.payment strong{font-size:18px}.payment small{color:#58734f}.detail h3{font-size:13px;margin:18px 0 8px}.item{display:flex;justify-content:space-between;gap:10px;border-bottom:1px solid #f0f1ed;padding:10px 0;font-size:12px}.item small{display:block;color:#7d8576;font-size:11px;margin-top:4px}.address{margin:15px 0;background:#f7f8f4;border-radius:8px;padding:12px;font-size:12px}.address p{margin:5px 0 0;white-space:pre-wrap}.detail label{display:block;font-size:12px;font-weight:700}.detail textarea{width:100%;margin-top:7px;padding:10px;border:1px solid #dfe2d8;border-radius:8px;font:inherit;resize:vertical}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.footnote{font-size:11px;color:#7d8576;line-height:1.5;margin-top:14px}.empty{padding:28px 10px;text-align:center;color:#818979;font-size:13px}.complete{font-size:12px;color:#55704d}.alert{padding:11px 14px;border-radius:8px;margin:12px 0;font-size:13px}.error{background:#fcebea;color:#9b302b}.success{background:#edf4e9;color:#385a32}@media(max-width:900px){.summary{grid-template-columns:repeat(3,1fr)}.layout{grid-template-columns:1fr}}@media(max-width:520px){.summary{grid-template-columns:repeat(2,1fr)}.heading{flex-direction:column}.toolbar input{width:100%}}
</style>
