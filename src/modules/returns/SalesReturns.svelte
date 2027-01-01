<script lang="ts">
  import RecordPager from '../shared/RecordPager.svelte';
  import { tick } from 'svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, limit, orderBy, query, runTransaction, serverTimestamp, where, type DocumentReference } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';

  type SaleLine = { productId?:string; productName?:string; sku?:string; hsn?:string; unit?:string; quantity?:number; unitPrice?:number; lineTotal?:number; gstRate?:number };
  type Sale = { exhibitionId?:string;exhibitionName?:string;corrected:boolean; shortage:boolean; id:string; invoiceNo:string; customerId:string; customerName:string; customerMobile:string; customerGstin:string; customerStateCode:string; channel:string; status:string; paymentMode:string; total:number; paidAmount:number; balanceDue:number; items:SaleLine[]; saleDate:string };
  type Movement = { returned?:number; productReturned?:number; id:string; type:string; referenceNo:string; sourceId:string; batchId:string; batchNo:string; productId:string; productName:string; sku:string; quantity:number };
  type Batch = {exhibitionId?:string;exhibitionName?:string;id:string; productId:string; batchNo:string; remainingQty:number; expiryDate:string; status:string; unitCost:number };
  type PriorReturn = { id:string; returnNo:string; creditNoteNo:string; saleId:string; invoiceNo:string; customerId:string; customerName:string; sourceMovementId:string; batchId:string; batchNo:string; productId:string; productName:string; sku:string; quantity:number; totalAmount:number; returnDate:string; restockStatus:string };
  type Allocation = { movement:Movement; batch:Batch|null; line:SaleLine; returnedQty:number; returnableQty:number };

  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let sales=$state<Sale[]>([]);
  let reviewedVersion='';
  let movements=$state<Movement[]>([]);
  let batches=$state<Batch[]>([]);
  let priorReturns=$state<PriorReturn[]>([]);
  let selectedSaleId=$state('');
  let selectedMovementId=$state('');
  let loading=$state(true);
  let saving=$state(false);
  let authorized=$state(false);
  let canRestock=$state(false);
  let error=$state('');
  let notice=$state('');
  let search=$state('');
  let statusFilter=$state('all');
  let invoicePage=$state(1);
  let historySearch=$state(''),historyPage=$state(1);const historyPageSize=12;
  const recentReturns=$derived(priorReturns.slice(0,100));
  const filteredReturns=$derived(recentReturns.filter(r=>!historySearch.trim()||[r.returnNo,r.creditNoteNo,r.invoiceNo,r.customerName,r.productName,r.sku,r.batchNo,r.restockStatus].join(' ').toLowerCase().includes(historySearch.trim().toLowerCase())));
  const currentHistoryPage=$derived(Math.min(historyPage,Math.max(1,Math.ceil(filteredReturns.length/historyPageSize))));
  const visibleReturns=$derived(filteredReturns.slice((currentHistoryPage-1)*historyPageSize,currentHistoryPage*historyPageSize));
  const invoicePageSize=10;
  let invoiceMenuOpen=$state(true);
  let selectedSaleMenuOpen=$state(true);
  let returnFormMenuOpen=$state(true);
  let historyMenuOpen=$state(false);
  let draft=$state({quantity:1,returnDate:today,reason:'Customer changed mind',disposition:'restock',note:''});

  const selectedSale=$derived(sales.find(s=>s.id===selectedSaleId)??null);
  const allocations=$derived.by(()=>{
    if(!selectedSale)return [] as Allocation[];
    return movements.filter(m=>m.type==='sales_out'&&m.referenceNo===selectedSale.invoiceNo&&m.sourceId===selectedSale.id).map(m=>{
      const batch=batches.find(b=>b.id===m.batchId)??null;
      const line=selectedSale.items.find(i=>String(i.productId??'')===m.productId)??{};
      const returned=m.returned??priorReturns.filter(r=>r.saleId===selectedSale.id&&r.sourceMovementId===m.id).reduce((n,r)=>n+r.quantity,0);
      const original=Math.max(0,Math.floor(Number(m.quantity||0)));
      return {movement:m,batch,line,returnedQty:returned,returnableQty:Math.max(0,original-returned)};
    }).filter(a=>a.returnableQty>0);
  });
  const selectedAllocation=$derived(allocations.find(a=>a.movement.id===selectedMovementId)??null);
  const filteredSales=$derived(sales.filter(s=>(!search.trim()||`${s.invoiceNo} ${s.customerName} ${s.customerMobile} ${s.customerGstin}`.toLowerCase().includes(search.trim().toLowerCase()))&&(statusFilter==='all'||s.paymentMode.toLowerCase()===statusFilter)));
  const invoicePageCount=$derived(Math.max(1,Math.ceil(filteredSales.length/invoicePageSize)));
  const pagedSales=$derived(filteredSales.slice((invoicePage-1)*invoicePageSize,invoicePage*invoicePageSize));
  const invoiceFirst=$derived(filteredSales.length===0?0:(invoicePage-1)*invoicePageSize+1);
  const invoiceLast=$derived(Math.min(invoicePage*invoicePageSize,filteredSales.length));
  const selectedLine=$derived(selectedAllocation?.line??null);
  const unitPrice=$derived(Number(selectedLine?.unitPrice??0));
  const gstRate=$derived(Number(selectedLine?.gstRate??0));
  const grossAmount=$derived(Math.round(Number(draft.quantity||0)*unitPrice*100)/100);
  const taxableAmount=$derived.by(()=>{
    const prior=selectedAllocation?.movement.productReturned??0;
    const taxable=(qty:number)=>Math.round(Math.round(unitPrice*100)*qty*100/(100+gstRate));
    return (taxable(prior+Number(draft.quantity||0))-taxable(prior))/100;
  });
  const taxAmount=$derived(Math.round((grossAmount-taxableAmount)*100)/100);
  const sameState=$derived((selectedSale?.customerStateCode||'29')==='29');
  const fmt=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number.isFinite(n)?n:0);

  async function load(){
    loading=true;error='';
    if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to this module.';return;}
    try{
      const profile=await getDoc(doc(db!,'users',auth!.currentUser!.uid));
      if(!profile.exists()||!canAccessModule(profile.data().role, 'salesReturns')||profile.data().status!=='active')throw new Error('Your assigned role does not have access to this module.');
      authorized=true;
      canRestock=['super_admin','owner','manager'].includes(String(profile.data().role));
      const [saleSnap,batchSnap,returnSnap]=await Promise.all([
        getDocs(query(collection(db!,'sales'),orderBy('createdAt','desc'),limit(500))),
        getDocs(collection(db!,'inventoryBatches')),
        getDocs(query(collection(db!,'salesReturns'),orderBy('createdAt','desc'),limit(2000)))
      ]);
      sales=saleSnap.docs.map(d=>{const v=d.data();return{exhibitionId:String(v.exhibitionId??''),exhibitionName:String(v.exhibitionName??''),corrected:!!v.adjustedStock,shortage:!!(v.stockShortageLines?.length||v.stockDeficitId||v.stockFulfilmentStatus==='shortage_pending'||v.items?.some((i:any)=>i.stockFulfilment?.pendingQuantity)),id:d.id,invoiceNo:String(v.invoiceNo??d.id),customerId:String(v.customerId??''),customerName:String(v.customerName??''),customerMobile:String(v.customerMobile??''),customerGstin:String(v.customerGstin??''),customerStateCode:String(v.customerStateCode??''),channel:String(v.channel??'store'),status:String(v.status??''),paymentMode:String(v.paymentMode??''),total:Number(v.total??0),paidAmount:Number(v.paidAmount??0),balanceDue:Number(v.balanceDue??0),items:Array.isArray(v.items)?v.items as SaleLine[]:[],saleDate:String(v.saleDate??'')};}).filter(s=>s.status.toLowerCase()==='completed');
      batches=batchSnap.docs.map(d=>{const v=d.data();return{exhibitionId:String(v.exhibitionId??''),exhibitionName:String(v.exhibitionName??''),id:d.id,productId:String(v.productId??''),batchNo:String(v.batchNo??''),remainingQty:Number(v.remainingQty??0),expiryDate:String(v.expiryDate??''),status:String(v.status??'active'),unitCost:Number(v.unitCost??0)};});
      priorReturns=returnSnap.docs.map(d=>{const v=d.data();return{id:d.id,returnNo:String(v.returnNo??d.id),creditNoteNo:String(v.creditNoteNo??''),saleId:String(v.saleId??''),invoiceNo:String(v.invoiceNo??''),customerId:String(v.customerId??''),customerName:String(v.customerName??''),sourceMovementId:String(v.sourceMovementId??''),batchId:String(v.batchId??''),batchNo:String(v.batchNo??''),productId:String(v.productId??''),productName:String(v.productName??''),sku:String(v.sku??''),quantity:Number(v.quantity??0),totalAmount:Number(v.totalAmount??0),returnDate:String(v.returnDate??''),restockStatus:String(v.restockStatus??'quarantine')};});
      if(selectedSaleId&&!sales.some(s=>s.id===selectedSaleId)){selectedSaleId='';movements=[];}
      if(selectedSaleId)await loadMovements(selectedSaleId);
    }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load sales returns.';}
    finally{loading=false;}
  }

  async function loadMovements(saleId:string){
    if(!db)return;
    const sale=sales.find(s=>s.id===saleId);if(!sale){movements=[];return;}
    reviewedVersion=''; movements=[];
    if(sale.shortage){error='Resolve the stock deficit before accepting a return.';return;}
    if(sale.corrected){
      try{
        if(!functions)throw new Error('Return service unavailable.');
        const {data}=await httpsCallable<unknown,{version:string;rows:Pick<Movement,'id'|'batchId'|'productId'|'quantity'|'returned'|'productReturned'>[]}>(functions,'returnCorrectedInvoice')({action:'review',saleId,invoiceNo:sale.invoiceNo});
        if(selectedSaleId!==saleId)return;
        reviewedVersion=data.version;
        movements=data.rows.map(row=>{
          const line=sale.items.find(i=>i.productId===row.productId);
          return {...row,type:'sales_out',referenceNo:sale.invoiceNo,sourceId:sale.id,batchNo:batches.find(b=>b.id===row.batchId)?.batchNo??'',productName:line?.productName??'',sku:line?.sku??''};
        });
      }catch(e){if(selectedSaleId===saleId)error=e instanceof Error?e.message:'Review unavailable.';}
      return;
    }
    const snap=await getDocs(query(collection(db!,'inventoryMovements'),where('sourceId','==',sale.id)));
    if(selectedSaleId!==saleId)return;
    movements=snap.docs.map(d=>{const v=d.data();return{id:d.id,type:String(v.type??''),referenceNo:String(v.referenceNo??''),sourceId:String(v.sourceId??''),batchId:String(v.batchId??''),batchNo:String(v.batchNo??''),productId:String(v.productId??''),productName:String(v.productName??''),sku:String(v.sku??''),quantity:Number(v.quantity??0)};});
    selectedMovementId='';
  }
  async function chooseSale(id:string){if(saving)return;selectedSaleId=id;selectedMovementId='';error='';notice='';selectedSaleMenuOpen=true;await loadMovements(id);if(selectedSaleId===id){invoiceMenuOpen=false;await tick();document.querySelector('.returns-page .selected-card')?.scrollIntoView({block:'start'});}}
  function openAllocation(id:string){if(saving)return;selectedMovementId=id;draft={quantity:1,returnDate:today,reason:'Customer changed mind',disposition:canRestock?'restock':'quarantine',note:''};error='';notice='';}
  function closeForm(){selectedMovementId='';}

  async function confirmReturn(){
    if(saving)return;
    error='';notice='';
    if(!db||!auth?.currentUser||!authorized||!selectedSale||!selectedAllocation){error='Select a sale line with its original batch allocation.';return;}
    const allocation=selectedAllocation;
    const batch=allocation.batch;
    if(!batch){error='The original inventory batch for this sale allocation could not be found.';return;}
    const qty=Number(draft.quantity);
    if(!Number.isInteger(qty)||qty<=0){error='Return quantity must be a whole number greater than zero.';return;}
    if(qty>allocation.returnableQty){error=`Only ${allocation.returnableQty} units from this original batch allocation remain eligible for return.`;return;}
    if(!draft.returnDate){error='Return date is required.';return;}
    if(grossAmount<=0||grossAmount>Number(selectedLine?.lineTotal??(Number(selectedLine?.quantity??0)*unitPrice))){error='Return value is invalid.';return;}
    let disposition=draft.disposition;
    if(!canRestock)disposition='quarantine';
    if(batch.expiryDate&&batch.expiryDate<today)disposition='quarantine';
    if(disposition==='restock'&&batch.status==='expired'){error='Expired batch cannot be returned to saleable inventory. Use quarantine.';return;}
    saving=true;
    try{
      if(selectedSale.corrected){
        if(!functions||!reviewedVersion)throw new Error('Review the corrected invoice again.');
        const {data}=await httpsCallable<unknown,{returnNo:string;creditNoteNo:string}>(functions,'returnCorrectedInvoice')({
          action:'save',saleId:selectedSale.id,invoiceNo:selectedSale.invoiceNo,version:reviewedVersion,
          batchId:batch.id,quantity:qty,disposition,reason:draft.reason,note:draft.note.trim(),returnDate:draft.returnDate
        });
        notice='Recorded '+data.returnNo+' and '+data.creditNoteNo+'.';
        selectedMovementId='';await load();return;
      }
      const uid=auth!.currentUser!.uid;
      const saleRef=doc(db!,'sales',selectedSale.id);
      const batchRef=doc(db!,'inventoryBatches',batch.id);
      const sourceMovementRef=doc(db!,'inventoryMovements',allocation.movement.id);
      const priorRefs=priorReturns.filter(r=>r.saleId===selectedSale.id&&r.sourceMovementId===allocation.movement.id).map(r=>doc(db!,'salesReturns',r.id));
      const returnRef=doc(collection(db!,'salesReturns'));
      const progressRef=doc(db!,'salesReturnProgress',allocation.movement.id);
      const creditRef=doc(collection(db!,'customerCreditNotes'));
      const movementRef=doc(collection(db!,'inventoryMovements'));
      const returnNo=`SR-${today.replace(/-/g,'')}-${returnRef.id.slice(0,6).toUpperCase()}`;
      const creditNoteNo=`CN-${today.replace(/-/g,'')}-${creditRef.id.slice(0,6).toUpperCase()}`;
      // Query legacy return rows before the transaction: Firestore transaction
      // get() accepts document references only. New returns also maintain a
      // per-product aggregate on the sale document, which is transaction-safe.
      const legacyReturnsSnap=await getDocs(query(collection(db!,'salesReturns'),where('saleId','==',selectedSale.id)));
      const legacyByProduct:Record<string,number>={};
      for(const returnDoc of legacyReturnsSnap.docs){const d=returnDoc.data();const key=String(d.productId??'');legacyByProduct[key]=(legacyByProduct[key]??0)+Number(d.totalAmount??0);}
      await runTransaction(db!,async tx=>{
        const refs=[saleRef,batchRef,sourceMovementRef,progressRef,...priorRefs];
        const snapshots=await Promise.all(refs.map(ref=>tx.get(ref)));
        const saleSnap=snapshots[0];const batchSnap=snapshots[1];const sourceSnap=snapshots[2];const progressSnap=snapshots[3];
        if(!saleSnap.exists()||!batchSnap.exists()||!sourceSnap.exists())throw new Error('Original sale, batch or stock movement no longer exists. Refresh and retry.');
        const sale=saleSnap.data();if(sale.adjustedStock||sale.stockShortageLines?.length||sale.stockDeficitId||sale.stockFulfilmentStatus==='shortage_pending')throw new Error('Allocation changed. Refresh the register.');const b=batchSnap.data();const source=sourceSnap.data();
        if(String(sale.invoiceNo??'')!==selectedSale.invoiceNo||String(sale.status??'').toLowerCase()!=='completed')throw new Error('Only the original completed invoice can be returned.');
        if(String(source.type??'')!=='sales_out'||String(source.referenceNo??'')!==selectedSale.invoiceNo||String(source.batchId??'')!==batch.id||String(source.sourceId??'')!==saleRef.id)throw new Error('Original stock allocation could not be verified.');
        const legacyReturned=snapshots.slice(4).reduce((n,s)=>n+(s.exists()?Number(s.data().quantity??0):0),0);
        const alreadyReturned=progressSnap.exists()?Number(progressSnap.data().returnedQty??0):legacyReturned;
        const originalQty=Number(source.quantity??0);
        if(alreadyReturned+qty>originalQty)throw new Error(`Only ${Math.max(0,originalQty-alreadyReturned)} units remain returnable from this batch allocation.`);
        if(String(b.productId??'')!==String(source.productId??''))throw new Error('Selected inventory batch does not match the original sale item.');
        const saleEvent=String(sale.exhibitionId??''),sourceEvent=String(source.exhibitionId??''),batchEvent=String(b.exhibitionId??'');
        const eventLinked=!!sourceEvent||!!batchEvent;
        if(eventLinked&&(sale.channel!=='exhibition'||!saleEvent||saleEvent!==sourceEvent||saleEvent!==batchEvent||b.warehouseId!=='exhibition'||source.warehouseId!=='exhibition'))throw new Error('Original invoice, movement and batch do not share one exhibition location. Ask Inventory to reconcile the original allocation.');
        const event= sale.channel==='exhibition'&&saleEvent?(await tx.get(doc(db!,'exhibitionEvents',saleEvent))).data():undefined;
        const scoped=event?.stockScopeVersion===1;
        const eventActive=!!event&&event.status==='active'&&event.closedAt===undefined&&typeof event.startDate==='string'&&typeof event.endDate==='string'&&event.startDate<=today&&event.endDate>=today;
        if(disposition==='restock'&&sale.channel==='exhibition'&&((saleEvent&&!eventActive)||(eventLinked&&!scoped)||(scoped&&!eventLinked)))throw new Error('The original exhibition is closed, missing or its stock scope changed. Choose quarantine or ask Inventory to review the return location; no stock has been posted.');
        const eventScope=eventLinked?{exhibitionId:saleEvent,exhibitionName:String(sale.exhibitionName??b.exhibitionName??''),warehouseId:'exhibition',warehouseType:'exhibition'}:{};
        const nowQty=Number(b.remainingQty??0);
        if(disposition==='restock'){const mirror=(await tx.get(doc(db!,'posStockBatches',batchRef.id))).data();if(!mirror||String(mirror.exhibitionId??'')!==batchEvent||(eventLinked&&(mirror.warehouseId!=='exhibition'||mirror.warehouseType!=='exhibition'))||'openingStockClosedId' in b||'openingStockClosedId' in mirror)throw new Error('Original stock was closed during opening-stock cutover. Choose quarantine or ask Inventory to review a new receiving batch. Nothing has been posted.');}
        if(disposition==='restock'&&b.expiryDate&&String(b.expiryDate)<today)throw new Error('This batch is now expired. It cannot be restocked for sale.');
        const productId=String(source.productId??'');
        const originalProductValue=Math.round(sale.items
          .filter((item:SaleLine)=>String(item.productId??'')===productId)
          .reduce((sum:number,item:SaleLine)=>sum+Number(item.lineTotal??(Number(item.quantity??0)*Number(item.unitPrice??0))),0)*100)/100;
        const creditedMap=(sale.creditNoteByProduct&&typeof sale.creditNoteByProduct==='object')?sale.creditNoteByProduct as Record<string,number>:legacyByProduct;
        const previouslyCreditedProduct=Math.round(Number(creditedMap[productId]??0)*100)/100;
        if(originalProductValue<=0||previouslyCreditedProduct+grossAmount>originalProductValue+0.01)
          throw new Error(`Credit note would exceed the original value for ${String(source.productName??'this product')}. Remaining creditable value: ${fmt(Math.max(0,originalProductValue-previouslyCreditedProduct))}.`);
        const total=Number(sale.total??0);const priorCredit=Number(sale.creditNoteAmount??0);const paid=Number.isFinite(sale.paidAmount)?Number(sale.paidAmount):(String(sale.paymentMode??'').toLowerCase()==='credit'?0:total);
        const newCredit=Math.round((priorCredit+grossAmount)*100)/100;
        if(newCredit>total+0.01)throw new Error('Total credit notes cannot exceed the original invoice value.');
        const revisedNetTotal=Math.max(0,Math.round((total-newCredit)*100)/100);
        const revisedDue=Math.max(0,Math.round((revisedNetTotal-paid)*100)/100);
        const customerCredit=Math.max(0,Math.round((paid-revisedNetTotal)*100)/100);
        const paymentStatus=revisedDue<=0.009?'paid':paid>0?'partial':'unpaid';
        const notePayload={...eventScope,creditNoteNo,returnNo,saleReturnId:returnRef.id,saleId:selectedSale.id,invoiceNo:selectedSale.invoiceNo,customerId:String(sale.customerId??''),customerName:String(sale.customerName??''),customerMobile:String(sale.customerMobile??''),productId:allocation.movement.productId,productName:allocation.movement.productName,sku:allocation.movement.sku,hsn:String(selectedLine?.hsn??''),batchId:batch.id,batchNo:String(b.batchNo??''),sourceMovementId:allocation.movement.id,quantity:qty,unit:String(selectedLine?.unit??'pcs'),unitPrice,gstRate,taxableAmount,taxAmount,totalAmount:grossAmount,taxType:String(sale.customerStateCode??'29')==='29'?'intra':'inter',reason:draft.reason,disposition,returnDate:draft.returnDate,note:draft.note.trim(),createdAt:serverTimestamp(),createdBy:uid};
        const returnPayload={...notePayload,returnNo,creditNoteId:creditRef.id,creditNoteNo,restockStatus:disposition==='restock'?'restocked':'quarantined',inventoryMovementId:movementRef.id,progressId:allocation.movement.id};
        if(disposition==='restock')tx.update(batchRef,{remainingQty:nowQty+qty,status:'active',lastSalesReturnId:returnRef.id,lastMovementId:movementRef.id,updatedAt:serverTimestamp(),updatedBy:uid});
        if(disposition==='restock')tx.set(doc(db!,'posStockBatches',batchRef.id),{productId:String(b.productId??''),productName:String(b.productName??''),sku:String(b.sku??''),batchNo:String(b.batchNo??''),expiryDate:String(b.expiryDate??''),receivedDate:String(b.receivedDate??''),remainingQty:nowQty+qty,status:'active',lastMovementId:movementRef.id,updatedAt:serverTimestamp()},{merge:true});
        if(progressSnap.exists()) {
          // Preserve immutable creation metadata on subsequent partial returns.
          tx.update(progressRef,{
            returnedQty:alreadyReturned+qty,
            lastReturnId:returnRef.id,
            lastReturnQty:qty,
            updatedAt:serverTimestamp(),
            updatedBy:uid
          });
        } else {
          tx.set(progressRef,{
            saleId:selectedSale.id,
            invoiceNo:selectedSale.invoiceNo,
            originalMovementId:allocation.movement.id,
            sourceQuantity:originalQty,
            batchId:batch.id,
            productId:allocation.movement.productId,
            returnedQty:alreadyReturned+qty,
            lastReturnId:returnRef.id,
            lastReturnQty:qty,
            createdAt:serverTimestamp(),
            createdBy:uid,
            updatedAt:serverTimestamp(),
            updatedBy:uid
          });
        }
        tx.update(saleRef,{creditNoteByProduct:{...creditedMap,[productId]:Math.round((previouslyCreditedProduct+grossAmount)*100)/100},creditNoteAmount:newCredit,balanceDue:revisedDue,netBalanceDue:revisedDue,customerCreditBalance:customerCredit,paymentStatus,lastCreditNoteId:creditRef.id,updatedAt:serverTimestamp(),updatedBy:uid});
        tx.set(movementRef,{...eventScope,type:disposition==='restock'?'customer_return_in':'customer_return_quarantine',batchId:batch.id,batchNo:String(b.batchNo??''),productId:allocation.movement.productId,productName:allocation.movement.productName,sku:allocation.movement.sku,quantity:qty,availableStockEffect:disposition==='restock',referenceNo:creditNoteNo,originalInvoiceNo:selectedSale.invoiceNo,saleReturnId:returnRef.id,creditNoteId:creditRef.id,sourceType:'sales_return',sourceId:returnRef.id,sourceDocumentNo:returnNo,movementDate:draft.returnDate,note:`Customer return · ${draft.reason}${draft.note.trim()?` · ${draft.note.trim()}`:''}`,createdAt:serverTimestamp(),createdBy:uid});
        tx.set(creditRef,returnPayload);
        tx.set(returnRef,returnPayload);
      });
      notice=`Sales return ${returnNo} and credit note ${creditNoteNo} recorded. ${qty} units ${disposition==='restock'?'returned to available stock':'placed in quarantine'}.`;
      selectedMovementId='';await load();if(selectedSaleId)await loadMovements(selectedSaleId);
    }catch(e){error=e instanceof Error?e.message:'Unable to record sales return.';}
    finally{saving=false;}
  }

  if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>

<svelte:head><title>Sales Returns & Credit Notes · WELLWITH OS</title></svelte:head>
<div class="returns-page">
  <header class="page-heading">
    <div class="heading-copy">
      <p class="eyebrow">SALES & CUSTOMER ACCOUNTS</p>
      <h1>Sales Returns <span>& Credit Notes</span></h1>
      <p class="muted">Manage customer returns, stock disposition and credit adjustments in one place.</p>
    </div>
    <button class="refresh-button" onclick={load} disabled={loading}><span class="refresh-icon">↻</span> Refresh</button>
  </header>

  {#if error}<div class="message error" role="alert"><span>!</span>{error}</div>{/if}
  {#if notice}<div class="message success" role="status"><span>✓</span>{notice}</div>{/if}
  {#if loading}
    <section class="panel loading-panel"><span class="loader"></span><div><b>Loading sales return workspace</b><small>Fetching invoices, batches and return history…</small></div></section>
  {:else if !authorized}
    <section class="panel empty-state"><span class="empty-icon">⌁</span><b>Access unavailable</b><p>Check your assigned role and Firestore rules.</p></section>
  {:else}
    <section class="stats">
      <article class="stat"><span class="stat-icon">▤</span><div><small>Completed invoices</small><strong>{sales.length}</strong></div></article>
      <article class="stat"><span class="stat-icon">↩</span><div><small>Returnable allocations</small><strong>{allocations.length}</strong></div></article>
      <article class="stat"><span class="stat-icon">▣</span><div><small>Recorded returns</small><strong>{priorReturns.length}</strong></div></article>
      <article class="stat"><span class="stat-icon">₹</span><div><small>Credit notes issued</small><strong>{fmt(priorReturns.reduce((n,r)=>n+r.totalAmount,0))}</strong></div></article>
    </section>

    <section class="menu-card">
      <button class="menu-trigger" aria-expanded={invoiceMenuOpen} onclick={()=>invoiceMenuOpen=!invoiceMenuOpen}>
        <span class="menu-step">01</span><span class="menu-title"><b>Find original invoice</b><small>Search and select a completed sale to begin a return</small></span>
        <span class="menu-meta">{filteredSales.length} invoices</span><span class:turned={invoiceMenuOpen} class="chevron">⌄</span>
      </button>
      {#if invoiceMenuOpen}
        <div class="menu-content">
          <div class="toolbar">
            <label class="search-box"><span>⌕</span><input aria-label="Search return invoices" bind:value={search} oninput={()=>invoicePage=1} placeholder="Search invoice, customer, mobile or GSTIN"/></label>
            <select bind:value={statusFilter} onchange={()=>invoicePage=1} aria-label="Filter by payment mode"><option value="all">All payment modes</option><option value="credit">Credit</option><option value="upi">UPI</option><option value="cash">Cash</option><option value="card">Card</option><option value="bank transfer">Bank transfer</option></select>
          </div>
          <div class="return-invoice-grid">{#each pagedSales as s(s.id)}<article class="return-invoice-card" class:selected={selectedSaleId===s.id}><div><strong>{s.invoiceNo}</strong><small>{s.saleDate||'—'} · {s.channel.toUpperCase()}</small><b>{s.customerName||'Walk-in customer'}</b><small>{s.customerMobile||'No mobile'}</small></div><div class="return-invoice-info"><b>{fmt(s.total)}</b><small>{s.paymentMode||'—'}</small><button class="text-action" aria-label={`Select invoice ${s.invoiceNo}`} onclick={()=>chooseSale(s.id)} disabled={saving}>{selectedSaleId===s.id?'Selected':'Select invoice'}</button></div></article>{/each}</div>{#if filteredSales.length===0}<div class="empty-cell">No completed invoices match your search.</div>{/if}
          {#if filteredSales.length>0}
            <div class="pagination" aria-label="Invoice pages">
              <span class="page-count">Showing <b>{invoiceFirst}–{invoiceLast}</b> of <b>{filteredSales.length}</b> invoices</span>
              <div class="page-actions">
                <button class="page-button" onclick={()=>invoicePage=Math.max(1,invoicePage-1)} disabled={invoicePage<=1}>Previous</button>
                <span class="page-number">Page {invoicePage} of {invoicePageCount}</span>
                <button class="page-button" onclick={()=>invoicePage=Math.min(invoicePageCount,invoicePage+1)} disabled={invoicePage>=invoicePageCount}>Next</button>
              </div>
            </div>
          {/if}
        </div>
      {/if}
    </section>

    {#if selectedSale}
      {#if selectedSale.exhibitionId}<p class="muted">Original exhibition: {selectedSale.exhibitionName||selectedSale.exhibitionId}. Return stock only to the original event if it remains open; otherwise use quarantine.</p>{/if}
      <section class="menu-card selected-card">
        <button class="menu-trigger" aria-expanded={selectedSaleMenuOpen} onclick={()=>selectedSaleMenuOpen=!selectedSaleMenuOpen}>
          <span class="menu-step">02</span><span class="menu-title"><b>Invoice items & returnable stock</b><small>{selectedSale.invoiceNo} · {selectedSale.customerName||'Walk-in customer'} · {selectedSale.channel.toUpperCase()}</small></span>
          <span class="invoice-total">{fmt(selectedSale.total)}</span><span class:turned={selectedSaleMenuOpen} class="chevron">⌄</span>
        </button>
        {#if selectedSaleMenuOpen}
          <div class="menu-content">
            {#if allocations.length===0}
              <div class="inline-empty">No returnable stock allocations found. All eligible quantities may already have been returned.</div>
            {:else}
              <div class="return-invoice-grid">{#each allocations as a(a.movement.id)}<article class="return-invoice-card" class:selected={selectedMovementId===a.movement.id}><div><strong>{a.movement.productName}</strong><small>{a.movement.sku||'No SKU'} · Batch {a.movement.batchNo||'—'}</small><small>Sold {a.movement.quantity} · Returned {a.returnedQty}</small><small>Expiry {a.batch?.expiryDate||'—'}</small></div><div class="return-invoice-info"><span class="quantity-pill">{a.returnableQty} available</span><button class="text-action" onclick={()=>{openAllocation(a.movement.id);returnFormMenuOpen=true;}} disabled={saving}>Create return</button></div></article>{/each}</div>
            {/if}
          </div>
        {/if}
      </section>
    {/if}

    {#if selectedAllocation&&selectedSale&&selectedAllocation.batch}
      <section class="menu-card form-card">
        <button class="menu-trigger" aria-expanded={returnFormMenuOpen} onclick={()=>returnFormMenuOpen=!returnFormMenuOpen}>
          <span class="menu-step">03</span><span class="menu-title"><b>Return details</b><small>{selectedAllocation.movement.productName} · Batch {selectedAllocation.movement.batchNo}</small></span>
          <span class="menu-meta">Credit note preview</span><span class:turned={returnFormMenuOpen} class="chevron">⌄</span>
        </button>
        {#if returnFormMenuOpen}
          <div class="menu-content">
            <div class="summary">
              <div><span>Original quantity</span><b>{selectedAllocation.movement.quantity}</b></div>
              <div><span>Already returned</span><b>{selectedAllocation.returnedQty}</b></div>
              <div><span>Can return now</span><b class="green-value">{selectedAllocation.returnableQty}</b></div>
              <div><span>Unit price</span><b>{fmt(unitPrice)}</b></div>
              <div><span>GST rate</span><b>{gstRate}%</b></div>
            </div>
            <div class="form-grid">
              <label>Quantity to return *<input type="number" min="1" max={selectedAllocation.returnableQty} step="1" bind:value={draft.quantity}/><small>Maximum {selectedAllocation.returnableQty} units</small></label>
              <label>Return date *<input type="date" bind:value={draft.returnDate}/></label>
              <label>Return reason *<select bind:value={draft.reason}><option>Customer changed mind</option><option>Damaged product</option><option>Quality complaint</option><option>Wrong product supplied</option><option>Expired product</option><option>Delivery damage</option><option>Other</option></select></label>
              <label>Product condition *<select bind:value={draft.disposition}><option value="quarantine">Damaged / inspect – quarantine</option>{#if canRestock}<option value="restock">Resalable – return to stock</option>{/if}</select><small>Expired batches are automatically quarantined.</small></label>
              <label class="wide">Notes <textarea bind:value={draft.note} placeholder="Add inspection notes or customer comments…"></textarea></label>
            </div>
            <div class="credit-preview">
              <div><span>Taxable value</span><b>{fmt(taxableAmount)}</b></div><div><span>GST · {gstRate}%</span><b>{fmt(taxAmount)}</b></div><div class="credit-grand"><span>Credit note total</span><b>{fmt(grossAmount)}</b></div>
            </div>
            <p class="hint">The return is limited to the original invoice and batch, less previous returns. Resalable goods increase stock in the original batch; quarantined goods remain unavailable for sale. A credit note adjusts the invoice balance but does not itself issue a cash or UPI refund.</p>
            <div class="actions"><button class="secondary" onclick={closeForm}>Cancel</button><button class="primary" onclick={confirmReturn} disabled={saving}>{saving?'Recording…':'Confirm return & issue credit note'}</button></div>
          </div>
        {/if}
      </section>
    {/if}

    <section class="menu-card history-card">
      <button class="menu-trigger" aria-expanded={historyMenuOpen} onclick={()=>historyMenuOpen=!historyMenuOpen}>
        <span class="menu-step">04</span><span class="menu-title"><b>Return history</b><small>Review previously issued sales returns and credit notes</small></span>
        <span class="menu-meta">Latest {recentReturns.length}</span><span class:turned={historyMenuOpen} class="chevron">⌄</span>
      </button>
      {#if historyMenuOpen}
        <div class="menu-content">
          <input class="return-history-search" aria-label="Search sales return history" placeholder="Search credit note, invoice, customer or batch…" bind:value={historySearch} oninput={()=>historyPage=1}/><RecordPager page={currentHistoryPage} pageSize={historyPageSize} total={filteredReturns.length} onPage={(next)=>historyPage=next} label="returns"/><div class="return-invoice-grid">{#each visibleReturns as r(r.id)}<article class="return-invoice-card"><div><strong>{r.returnNo} · {r.creditNoteNo}</strong><small>{r.returnDate} · {r.invoiceNo}</small><b>{r.customerName||'Walk-in'}</b><small>{r.productName} · {r.sku} · Batch {r.batchNo}</small></div><div class="return-invoice-info"><b>{fmt(r.totalAmount)}</b><small>{r.quantity} returned</small><span class:restocked={r.restockStatus==='restocked'} class="soft-tag">{r.restockStatus}</span></div></article>{/each}</div>{#if !filteredReturns.length}<div class="empty-cell">No sales returns match this view.</div>{/if}<RecordPager page={currentHistoryPage} pageSize={historyPageSize} total={filteredReturns.length} onPage={(next)=>historyPage=next} label="returns"/><p class="footer-note">Search covers the latest {recentReturns.length} return records already shown in this register.</p>
          <p class="footer-note">Original sales invoices and stock-out movements remain unchanged. Returns and credit notes are retained as audit records.</p>
        </div>
      {/if}
    </section>
  {/if}
</div>
<style>
.returns-page{--ink:#20352a;--muted:#77847b;--line:#e6ece6;--green:#315d45;--soft:#f3f7f3;color:var(--ink);max-width:1440px;margin:0 auto;padding:clamp(12px,2vw,24px)}
.page-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:20px}.heading-copy h1{font-size:clamp(22px,3vw,30px);letter-spacing:-.7px;margin:5px 0;color:#1f3328}.heading-copy h1 span{font-weight:500;color:#64756a}.eyebrow{font-size:10px;letter-spacing:1.4px;color:#75847a;font-weight:800;margin:0}.muted{font-size:12px;color:var(--muted);margin:5px 0 0;line-height:1.5}
.refresh-button,.primary,.secondary,.text-action{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid #dce6dc;border-radius:9px;padding:10px 14px;font-size:12px;font-weight:700;cursor:pointer;transition:background .16s,border-color .16s,transform .16s}.refresh-button,.secondary{background:#fff;color:var(--green)}.refresh-button:hover,.secondary:hover{background:#f5f8f5;border-color:#c7d6c8}.refresh-button:disabled{opacity:.55;cursor:wait}.refresh-icon{font-size:17px;line-height:10px}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:16px}.stat{display:flex;align-items:center;gap:12px;min-width:0;padding:15px;background:#fff;border:1px solid var(--line);border-radius:13px;box-shadow:0 2px 8px #1d39200a}.stat-icon{display:grid;place-items:center;flex:0 0 38px;width:38px;height:38px;border-radius:11px;background:#edf4ee;color:var(--green);font-size:18px;font-weight:800}.stat small{display:block;color:var(--muted);font-size:11px}.stat strong{display:block;margin-top:4px;font-size:clamp(15px,2vw,20px);letter-spacing:-.3px;overflow-wrap:anywhere}
.menu-card{overflow:hidden;background:#fff;border:1px solid var(--line);border-radius:13px;margin-bottom:13px;box-shadow:0 2px 10px #1d392008}.menu-trigger{width:100%;display:flex;align-items:center;gap:13px;text-align:left;padding:15px 17px;background:#fff;border:0;cursor:pointer;color:inherit}.menu-trigger:hover{background:#fbfdfb}.menu-step{display:grid;place-items:center;flex:0 0 34px;height:34px;border-radius:10px;background:#edf4ee;color:var(--green);font-size:11px;font-weight:800}.menu-title{display:flex;flex:1;min-width:0;flex-direction:column;gap:4px}.menu-title b{font-size:13px;color:#25392d}.menu-title small{font-size:11px;color:var(--muted);font-weight:400;line-height:1.4}.menu-meta{font-size:10px;color:#748177;white-space:nowrap}.chevron{font-size:23px;color:#66766a;transform:rotate(0);transition:transform .2s}.chevron.turned{transform:rotate(180deg)}.menu-content{padding:0 17px 17px;border-top:1px solid #f0f3ef}.toolbar{display:grid;grid-template-columns:minmax(0,1fr) 210px;gap:10px;margin:14px 0}.search-box{display:flex;align-items:center;gap:8px;min-width:0;border:1px solid #dfe7df;border-radius:9px;padding:0 11px;color:#748177}.search-box span{font-size:18px}.search-box input{width:100%;min-width:0;border:0!important;outline:none!important;box-shadow:none!important;padding:10px 0!important}.toolbar select,.search-box,.form-grid input,.form-grid select,.form-grid textarea{box-sizing:border-box;width:100%;border:1px solid #dfe7df;border-radius:9px;background:#fff;color:#2b3e32;font:inherit;font-size:12px}.toolbar select{padding:10px}.table-wrap{width:100%;overflow:auto;border:1px solid #e9eee9;border-radius:10px}.pagination{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 2px 0}.page-count,.page-number{font-size:11px;color:#77847b}.page-count b{color:#304638}.page-actions{display:flex;align-items:center;gap:8px}.page-button{padding:8px 11px;border:1px solid #dce6dc;border-radius:8px;background:#fff;color:#315d45;font-size:11px;font-weight:700;cursor:pointer}.page-button:disabled{opacity:.4;cursor:not-allowed}table{width:100%;border-collapse:collapse;font-size:11px;white-space:nowrap}th{text-align:left;background:#f6f8f5;padding:12px 11px;color:#6e7c72;font-size:10px;font-weight:700}td{padding:12px 11px;border-top:1px solid #eef2ee;color:#425247}td b,td small{display:block}td b{font-weight:700;color:#2a3c30}td small{margin-top:4px;color:#87938a;font-size:10px}.amount-cell{text-align:right;font-variant-numeric:tabular-nums}.text-action{padding:7px 10px;background:#edf4ee;border:0;color:#315d45;font-size:10px;white-space:nowrap}.text-action:hover{background:#dfece1}.chosen-row{background:#f5faf5}.soft-tag,.quantity-pill{display:inline-flex;align-items:center;padding:5px 8px;border-radius:20px;background:#f0f4f0;color:#526458;font-size:9px;font-weight:700}.quantity-pill{background:#e8f3e9;color:#2c6840}.restocked{background:#e8f4ea;color:#27643b}.invoice-total{font-size:13px;font-weight:800;color:var(--green);white-space:nowrap}.summary{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:9px;margin:15px 0}.summary>div{min-width:0;background:#f7f9f6;border:1px solid #edf1ec;padding:11px;border-radius:9px}.summary span,.summary b{display:block}.summary span{font-size:10px;color:#77847b}.summary b{font-size:13px;margin-top:5px}.green-value{color:#28703f}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}.form-grid label{display:grid;align-content:start;gap:6px;font-size:11px;color:#526257;font-weight:700}.form-grid input,.form-grid select,.form-grid textarea{padding:10px 11px;font-weight:400}.form-grid input:focus,.form-grid select:focus,.form-grid textarea:focus,.toolbar select:focus{outline:2px solid #d7e7d9;border-color:#8eaf94}.form-grid label small{font-size:10px;color:#89958c;font-weight:400}.form-grid textarea{min-height:75px;resize:vertical}.form-grid .wide{grid-column:1/-1}.credit-preview{width:min(360px,100%);margin:17px 0 12px auto;padding:10px 13px;background:#f8faf7;border:1px solid #edf1ec;border-radius:10px}.credit-preview div{display:flex;justify-content:space-between;gap:12px;padding:6px 0;font-size:11px;color:#65736a}.credit-preview b{color:#2a3c30;font-variant-numeric:tabular-nums}.credit-preview .credit-grand{border-top:1px solid #dfe7df;margin-top:4px;padding-top:11px;font-size:13px;font-weight:800;color:#26392d}.credit-grand b{color:var(--green);font-size:16px}.hint,.footer-note{font-size:10px;color:#7c897f;line-height:1.6}.actions{display:flex;justify-content:flex-end;gap:9px;margin-top:15px}.primary{background:var(--green);color:#fff;border-color:var(--green)}.primary:hover{background:#254c36}.primary:disabled{opacity:.55;cursor:not-allowed}.empty-cell,.inline-empty{text-align:center;color:#879289;padding:24px 14px}.inline-empty{background:#f8faf7;border-radius:9px;font-size:12px}.message{display:flex;align-items:flex-start;gap:9px;padding:12px 14px;border-radius:10px;font-size:12px;margin-bottom:13px;line-height:1.5}.message>span{font-weight:900}.message.error{background:#fff2ef;color:#a33f30;border:1px solid #f4d8d1}.message.success{background:#edf7ef;color:#28643b;border:1px solid #d8eadb}.loading-panel{display:flex;align-items:center;gap:12px}.loading-panel b,.loading-panel small{display:block}.loading-panel small{margin-top:4px;color:var(--muted);font-size:11px}.loader{width:22px;height:22px;border:2px solid #dce8dd;border-top-color:var(--green);border-radius:50%;animation:spin .8s linear infinite}.empty-state{display:grid;justify-items:center;padding:35px 18px;color:#65736a}.empty-state p{font-size:12px;margin:5px 0}.empty-icon{font-size:26px;color:var(--green)}@keyframes spin{to{transform:rotate(360deg)}}
@media(max-width:900px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.summary{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:640px){.returns-page{padding:12px}.page-heading{gap:10px;align-items:center}.heading-copy h1{font-size:21px}.heading-copy .muted{font-size:11px;max-width:250px}.refresh-button{padding:9px 10px;font-size:11px;white-space:nowrap}.stats{gap:8px}.stat{padding:11px;gap:9px;border-radius:10px}.stat-icon{flex-basis:32px;width:32px;height:32px;font-size:15px}.stat small{font-size:10px}.stat strong{font-size:15px}.menu-trigger{gap:9px;padding:13px 12px}.menu-step{flex-basis:30px;height:30px}.menu-title b{font-size:12px}.menu-title small{font-size:10px}.menu-meta{display:none}.menu-content{padding:0 11px 13px}.toolbar{grid-template-columns:1fr;gap:8px;margin:12px 0}.summary{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.summary>div{padding:9px}.form-grid{grid-template-columns:1fr;gap:11px}.form-grid .wide{grid-column:auto}.invoice-total{font-size:11px}.actions{flex-direction:column-reverse}.actions button{width:100%}.credit-preview{width:auto}.table-wrap{border-radius:8px}table{font-size:10px}th,td{padding:10px 9px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}
.returns-page{min-width:0;padding:0}.returns-page .page-heading{margin-bottom:12px;gap:9px}.returns-page .heading-copy h1{font:800 27px Manrope,sans-serif;letter-spacing:-.04em;margin:0}.returns-page .menu-card,.returns-page .stat{border-radius:14px;min-width:0}.returns-page .stats{gap:8px}.returns-page .selected-card{scroll-margin-top:70px}.returns-page .return-invoice-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.return-invoice-card{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:11px;border:1px solid #e0e9e0;border-radius:12px;background:#fff;min-width:0}.return-invoice-card.selected{border-color:#7ea889;background:#f4f8f4}.return-invoice-card>div{display:grid;gap:5px;min-width:0;overflow-wrap:anywhere}.return-invoice-card strong{font-size:14px;color:#26392e}.return-invoice-card small{font-size:11px;color:#617268}.return-invoice-card b{font-size:12px;color:#26392e}.return-invoice-info{justify-items:end;text-align:right;max-width:44%}.return-invoice-info b{font-variant-numeric:tabular-nums;font-size:14px;color:#315d45}.return-invoice-info .text-action{font-size:12px;padding:8px 10px;min-height:42px;white-space:normal}.return-history-search{border:1px solid #dfe7df;border-radius:10px;padding:11px;min-height:44px;width:100%;font:inherit;font-size:14px}.returns-page .soft-tag{white-space:normal}
@media(max-width:950px){.returns-page .return-invoice-grid{grid-template-columns:minmax(0,1fr)}.returns-page .heading-copy h1{font-size:23px}}@media(max-width:650px){.returns-page .heading-copy h1{font-size:21px}.returns-page .heading-copy .muted{font-size:11px;max-width:none}.return-history-search{font-size:16px}.return-invoice-card{padding:9px;gap:7px}.return-invoice-info b{font-size:13px}.return-invoice-info .text-action{font-size:11px;padding:7px 8px}.returns-page .stat-icon{flex:0 0 29px;width:29px;height:29px}}
</style>