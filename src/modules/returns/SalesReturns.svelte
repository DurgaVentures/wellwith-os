<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, limit, orderBy, query, runTransaction, serverTimestamp, where, type DocumentReference } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type SaleLine = { productId?:string; productName?:string; sku?:string; hsn?:string; unit?:string; quantity?:number; unitPrice?:number; lineTotal?:number; gstRate?:number };
  type Sale = { id:string; invoiceNo:string; customerId:string; customerName:string; customerMobile:string; customerGstin:string; customerStateCode:string; channel:string; status:string; paymentMode:string; total:number; paidAmount:number; balanceDue:number; items:SaleLine[]; saleDate:string };
  type Movement = { id:string; type:string; referenceNo:string; sourceId:string; batchId:string; batchNo:string; productId:string; productName:string; sku:string; quantity:number };
  type Batch = { id:string; productId:string; batchNo:string; remainingQty:number; expiryDate:string; status:string; unitCost:number };
  type PriorReturn = { id:string; returnNo:string; creditNoteNo:string; saleId:string; invoiceNo:string; customerId:string; customerName:string; sourceMovementId:string; batchId:string; batchNo:string; productId:string; productName:string; sku:string; quantity:number; totalAmount:number; returnDate:string; restockStatus:string };
  type Allocation = { movement:Movement; batch:Batch|null; line:SaleLine; returnedQty:number; returnableQty:number };

  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let sales=$state<Sale[]>([]);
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
  let draft=$state({quantity:1,returnDate:today,reason:'Customer changed mind',disposition:'restock',note:''});

  const selectedSale=$derived(sales.find(s=>s.id===selectedSaleId)??null);
  const allocations=$derived.by(()=>{
    if(!selectedSale)return [] as Allocation[];
    return movements.filter(m=>m.type==='sales_out'&&m.referenceNo===selectedSale.invoiceNo&&m.sourceId===selectedSale.id).map(m=>{
      const batch=batches.find(b=>b.id===m.batchId)??null;
      const line=selectedSale.items.find(i=>String(i.productId??'')===m.productId)??{};
      const returned=priorReturns.filter(r=>r.saleId===selectedSale.id&&r.sourceMovementId===m.id).reduce((n,r)=>n+r.quantity,0);
      const original=Math.max(0,Math.floor(Number(m.quantity||0)));
      return {movement:m,batch,line,returnedQty:returned,returnableQty:Math.max(0,original-returned)};
    }).filter(a=>a.returnableQty>0);
  });
  const selectedAllocation=$derived(allocations.find(a=>a.movement.id===selectedMovementId)??null);
  const filteredSales=$derived(sales.filter(s=>(!search.trim()||`${s.invoiceNo} ${s.customerName} ${s.customerMobile} ${s.customerGstin}`.toLowerCase().includes(search.trim().toLowerCase()))&&(statusFilter==='all'||s.paymentMode.toLowerCase()===statusFilter)));
  const selectedLine=$derived(selectedAllocation?.line??null);
  const unitPrice=$derived(Number(selectedLine?.unitPrice??0));
  const gstRate=$derived(Number(selectedLine?.gstRate??0));
  const grossAmount=$derived(Math.round(Number(draft.quantity||0)*unitPrice*100)/100);
  const taxableAmount=$derived(gstRate>0?Math.round(grossAmount/(1+gstRate/100)*100)/100:grossAmount);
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
      sales=saleSnap.docs.map(d=>{const v=d.data();return{id:d.id,invoiceNo:String(v.invoiceNo??d.id),customerId:String(v.customerId??''),customerName:String(v.customerName??''),customerMobile:String(v.customerMobile??''),customerGstin:String(v.customerGstin??''),customerStateCode:String(v.customerStateCode??''),channel:String(v.channel??'store'),status:String(v.status??''),paymentMode:String(v.paymentMode??''),total:Number(v.total??0),paidAmount:Number(v.paidAmount??0),balanceDue:Number(v.balanceDue??0),items:Array.isArray(v.items)?v.items as SaleLine[]:[],saleDate:String(v.saleDate??'')};}).filter(s=>s.status.toLowerCase()==='completed');
      batches=batchSnap.docs.map(d=>{const v=d.data();return{id:d.id,productId:String(v.productId??''),batchNo:String(v.batchNo??''),remainingQty:Number(v.remainingQty??0),expiryDate:String(v.expiryDate??''),status:String(v.status??'active'),unitCost:Number(v.unitCost??0)};});
      priorReturns=returnSnap.docs.map(d=>{const v=d.data();return{id:d.id,returnNo:String(v.returnNo??d.id),creditNoteNo:String(v.creditNoteNo??''),saleId:String(v.saleId??''),invoiceNo:String(v.invoiceNo??''),customerId:String(v.customerId??''),customerName:String(v.customerName??''),sourceMovementId:String(v.sourceMovementId??''),batchId:String(v.batchId??''),batchNo:String(v.batchNo??''),productId:String(v.productId??''),productName:String(v.productName??''),sku:String(v.sku??''),quantity:Number(v.quantity??0),totalAmount:Number(v.totalAmount??0),returnDate:String(v.returnDate??''),restockStatus:String(v.restockStatus??'quarantine')};});
      if(selectedSaleId&&!sales.some(s=>s.id===selectedSaleId)){selectedSaleId='';movements=[];}
      if(selectedSaleId)await loadMovements(selectedSaleId);
    }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load sales returns.';}
    finally{loading=false;}
  }

  async function loadMovements(saleId:string){
    if(!db)return;
    const sale=sales.find(s=>s.id===saleId);if(!sale){movements=[];return;}
    const snap=await getDocs(query(collection(db!,'inventoryMovements'),where('sourceId','==',sale.id)));
    movements=snap.docs.map(d=>{const v=d.data();return{id:d.id,type:String(v.type??''),referenceNo:String(v.referenceNo??''),sourceId:String(v.sourceId??''),batchId:String(v.batchId??''),batchNo:String(v.batchNo??''),productId:String(v.productId??''),productName:String(v.productName??''),sku:String(v.sku??''),quantity:Number(v.quantity??0)};});
    selectedMovementId='';
  }
  async function chooseSale(id:string){selectedSaleId=id;selectedMovementId='';error='';notice='';await loadMovements(id);}
  function openAllocation(id:string){selectedMovementId=id;draft={quantity:1,returnDate:today,reason:'Customer changed mind',disposition:canRestock?'restock':'quarantine',note:''};error='';notice='';}
  function closeForm(){selectedMovementId='';}

  async function confirmReturn(){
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
        const sale=saleSnap.data();const b=batchSnap.data();const source=sourceSnap.data();
        if(String(sale.invoiceNo??'')!==selectedSale.invoiceNo||String(sale.status??'').toLowerCase()!=='completed')throw new Error('Only the original completed invoice can be returned.');
        if(String(source.type??'')!=='sales_out'||String(source.referenceNo??'')!==selectedSale.invoiceNo||String(source.batchId??'')!==batch.id)throw new Error('Original stock allocation could not be verified.');
        const legacyReturned=snapshots.slice(4).reduce((n,s)=>n+(s.exists()?Number(s.data().quantity??0):0),0);
        const alreadyReturned=progressSnap.exists()?Number(progressSnap.data().returnedQty??0):legacyReturned;
        const originalQty=Number(source.quantity??0);
        if(alreadyReturned+qty>originalQty)throw new Error(`Only ${Math.max(0,originalQty-alreadyReturned)} units remain returnable from this batch allocation.`);
        if(String(b.productId??'')!==String(source.productId??''))throw new Error('Selected inventory batch does not match the original sale item.');
        const nowQty=Number(b.remainingQty??0);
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
        const notePayload={creditNoteNo,returnNo,saleReturnId:returnRef.id,saleId:selectedSale.id,invoiceNo:selectedSale.invoiceNo,customerId:String(sale.customerId??''),customerName:String(sale.customerName??''),customerMobile:String(sale.customerMobile??''),productId:allocation.movement.productId,productName:allocation.movement.productName,sku:allocation.movement.sku,hsn:String(selectedLine?.hsn??''),batchId:batch.id,batchNo:String(b.batchNo??''),sourceMovementId:allocation.movement.id,quantity:qty,unit:String(selectedLine?.unit??'pcs'),unitPrice,gstRate,taxableAmount,taxAmount,totalAmount:grossAmount,taxType:String(sale.customerStateCode??'29')==='29'?'intra':'inter',reason:draft.reason,disposition,returnDate:draft.returnDate,note:draft.note.trim(),createdAt:serverTimestamp(),createdBy:uid};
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
        tx.set(movementRef,{type:disposition==='restock'?'customer_return_in':'customer_return_quarantine',batchId:batch.id,batchNo:String(b.batchNo??''),productId:allocation.movement.productId,productName:allocation.movement.productName,sku:allocation.movement.sku,quantity:qty,availableStockEffect:disposition==='restock',referenceNo:creditNoteNo,originalInvoiceNo:selectedSale.invoiceNo,saleReturnId:returnRef.id,creditNoteId:creditRef.id,sourceType:'sales_return',sourceId:returnRef.id,sourceDocumentNo:returnNo,movementDate:draft.returnDate,note:`Customer return · ${draft.reason}${draft.note.trim()?` · ${draft.note.trim()}`:''}`,createdAt:serverTimestamp(),createdBy:uid});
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
<div class="page-heading"><div><p class="eyebrow">SALES & CUSTOMER ACCOUNTS</p><h1>Sales Returns & Credit Notes</h1><p class="muted">Return sold products, adjust customer balances and preserve stock history.</p></div><button class="secondary" onclick={load} disabled={loading}>↻ Refresh</button></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<section class="panel empty">Loading completed invoices and return history…</section>{:else if !authorized}<section class="panel empty">Access unavailable. Check your assigned role and Firestore rules.</section>{:else}
<div class="stats"><div class="stat"><span>Completed sales loaded</span><strong>{sales.length}</strong></div><div class="stat"><span>Returnable allocations</span><strong>{allocations.length}</strong></div><div class="stat"><span>Recorded returns</span><strong>{priorReturns.length}</strong></div><div class="stat"><span>Credit note value</span><strong>{fmt(priorReturns.reduce((n,r)=>n+r.totalAmount,0))}</strong></div></div>
<section class="panel"><div class="section-head"><div><h2>Select original sale</h2><p class="muted">Only completed invoices with recorded batch deductions can be returned.</p></div></div><div class="toolbar"><input bind:value={search} placeholder="Search invoice, customer or mobile"/><select bind:value={statusFilter}><option value="all">All payments</option><option value="credit">Credit</option><option value="upi">UPI</option><option value="cash">Cash</option><option value="card">Card</option><option value="bank transfer">Bank transfer</option></select></div><div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Channel</th><th>Payment</th><th>Total</th><th></th></tr></thead><tbody>{#each filteredSales as s (s.id)}<tr><td><b>{s.invoiceNo}</b></td><td>{s.saleDate}</td><td>{s.customerName||'Walk-in customer'}<small>{s.customerMobile}</small></td><td>{s.channel.toUpperCase()}</td><td>{s.paymentMode}</td><td>{fmt(s.total)}</td><td><button class="text-action" onclick={()=>chooseSale(s.id)}>Select</button></td></tr>{/each}{#if filteredSales.length===0}<tr><td colspan="7" class="empty-cell">No completed invoices found.</td></tr>{/if}</tbody></table></div></section>
{#if selectedSale}
<section class="panel"><div class="section-head"><div><p class="eyebrow">ORIGINAL INVOICE</p><h2>{selectedSale.invoiceNo}</h2><p class="muted">{selectedSale.customerName||'Walk-in customer'} · {selectedSale.customerMobile||'No mobile'} · {selectedSale.channel.toUpperCase()}</p></div><strong>{fmt(selectedSale.total)}</strong></div>
{#if allocations.length===0}<p class="empty-cell">No returnable original batch allocations were found for this invoice, or all sold quantities have already been returned.</p>{:else}<div class="table-wrap"><table><thead><tr><th>Product / SKU</th><th>Original batch</th><th>Sold from batch</th><th>Already returned</th><th>Returnable</th><th>Expiry</th><th></th></tr></thead><tbody>{#each allocations as a (a.movement.id)}<tr><td><b>{a.movement.productName}</b><small>{a.movement.sku}</small></td><td>{a.movement.batchNo}</td><td>{a.movement.quantity}</td><td>{a.returnedQty}</td><td><b>{a.returnableQty}</b></td><td>{a.batch?.expiryDate||'—'}</td><td><button class="text-action" onclick={()=>openAllocation(a.movement.id)}>Return</button></td></tr>{/each}</tbody></table></div>{/if}
</section>
{/if}
{#if selectedAllocation&&selectedSale&&selectedAllocation.batch}
<section class="panel form-panel"><div class="section-head"><div><p class="eyebrow">SALES RETURN</p><h2>{selectedAllocation.movement.productName}</h2><p class="muted">Invoice {selectedSale.invoiceNo} · Batch {selectedAllocation.movement.batchNo}</p></div><button class="secondary" onclick={closeForm}>Close</button></div>
<div class="summary"><div><span>Original batch allocation</span><b>{selectedAllocation.movement.quantity}</b></div><div><span>Previously returned</span><b>{selectedAllocation.returnedQty}</b></div><div><span>Available to return</span><b>{selectedAllocation.returnableQty}</b></div><div><span>Original unit price</span><b>{fmt(unitPrice)}</b></div><div><span>GST rate</span><b>{gstRate}%</b></div></div>
<div class="form-grid"><label>Quantity to return *<input type="number" min="1" max={selectedAllocation.returnableQty} step="1" bind:value={draft.quantity}/></label><label>Return date *<input type="date" bind:value={draft.returnDate}/></label><label>Return reason *<select bind:value={draft.reason}><option>Customer changed mind</option><option>Damaged product</option><option>Quality complaint</option><option>Wrong product supplied</option><option>Expired product</option><option>Delivery damage</option><option>Other</option></select></label><label>Returned product condition *<select bind:value={draft.disposition}><option value="quarantine">Damaged / inspect – quarantine</option>{#if canRestock}<option value="restock">Resalable – return to stock</option>{/if}</select></label><label class="wide">Notes<textarea bind:value={draft.note} placeholder="Condition, customer reason, inspection notes…"></textarea></label></div>
<div class="return-total"><div><span>Taxable value</span><b>{fmt(taxableAmount)}</b></div><div><span>GST · {gstRate}%</span><b>{fmt(taxAmount)}</b></div><div class="grand"><span>Credit note total</span><b>{fmt(grossAmount)}</b></div></div>
<p class="hint">The return is limited to units originally issued from this exact invoice and batch, less previous returns. Resalable goods increase stock in the original batch; quarantined goods remain unavailable for sale. A credit note adjusts the invoice balance; it does not itself initiate a cash or UPI refund. The return, credit note, sale balance adjustment and inventory movement are committed in one Firestore transaction.</p>
<div class="actions"><button class="secondary" onclick={closeForm}>Cancel</button><button class="primary" onclick={confirmReturn} disabled={saving}>{saving?'Recording…':'Confirm return & issue credit note'}</button></div></section>
{/if}
<section class="panel"><div class="section-head"><div><h2>Recent sales returns</h2><p class="muted">Latest 100 sales return records.</p></div></div><div class="table-wrap"><table><thead><tr><th>Return / Credit note</th><th>Date</th><th>Invoice</th><th>Customer</th><th>Product</th><th>Batch</th><th>Qty</th><th>Credit amount</th><th>Disposition</th></tr></thead><tbody>{#each priorReturns.slice(0,100) as r (r.id)}<tr><td><b>{r.returnNo}</b><small>{r.creditNoteNo}</small></td><td>{r.returnDate}</td><td>{r.invoiceNo}</td><td>{r.customerName||'Walk-in'}</td><td><b>{r.productName}</b><small>{r.sku}</small></td><td>{r.batchNo}</td><td>{r.quantity}</td><td>{fmt(r.totalAmount)}</td><td>{r.restockStatus}</td></tr>{/each}{#if priorReturns.length===0}<tr><td colspan="9" class="empty-cell">No sales returns recorded.</td></tr>{/if}</tbody></table></div><p class="footer-note">Original sales invoices and stock-out movements remain unchanged. Returns and credit notes are append-only audit records.</p></section>
{/if}
<style>
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:14px}.stat,.panel{background:#fff;border:1px solid #e5ebe5;border-radius:11px;padding:14px}.stat span{display:block;color:#78857b;font-size:10px}.stat strong{display:block;font-size:18px;color:#26392e;margin-top:6px}.panel{margin-bottom:14px}.section-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.section-head h2{font-size:15px;margin:4px 0}.eyebrow{font-size:9px;letter-spacing:1px;color:#718075;font-weight:800;margin:0}.muted{font-size:10px;color:#78857b;margin:4px 0 0}.toolbar{display:grid;grid-template-columns:minmax(0,1fr) 180px;gap:9px;margin:12px 0}.toolbar input,.toolbar select,.form-grid input,.form-grid select,.form-grid textarea{box-sizing:border-box;width:100%;border:1px solid #dfe6df;border-radius:7px;padding:9px;background:#fff;font:inherit;font-size:11px;color:#26352b}.table-wrap{overflow:auto;border:1px solid #e9eee8;border-radius:8px}table{width:100%;border-collapse:collapse;font-size:10px;white-space:nowrap}th{text-align:left;background:#f5f7f4;padding:10px 8px;color:#657269;font-size:9px}td{padding:10px 8px;border-top:1px solid #edf1ec;color:#3b4a40}td b,td small{display:block}td small{margin-top:3px;color:#849087;font-size:9px}.text-action,.primary,.secondary{border:1px solid #dce5dc;border-radius:7px;padding:9px 12px;font-size:10px;font-weight:700;cursor:pointer}.text-action{background:#edf4ee;color:#315d45;border:0}.primary{background:#315d45;color:#fff;border-color:#315d45}.secondary{background:#fff;color:#315d45}.primary:disabled{opacity:.5;cursor:not-allowed}.summary{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:14px 0}.summary>div{background:#f4f7f3;border:1px solid #e9efe8;padding:10px;border-radius:8px}.summary span,.summary b{display:block}.summary span{font-size:9px;color:#78857b}.summary b{font-size:11px;margin-top:5px}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.form-grid label{display:grid;gap:5px;font-size:10px;color:#647168}.form-grid textarea{min-height:58px;resize:vertical}.form-grid .wide{grid-column:1/-1}.return-total{width:min(320px,100%);margin:14px 0 14px auto;padding-top:8px;border-top:1px solid #e5ebe5}.return-total div{display:flex;justify-content:space-between;padding:5px 0;font-size:10px}.return-total .grand{border-top:1px solid #cbd7cb;margin-top:4px;padding-top:9px;font-weight:800;font-size:13px}.hint,.footer-note{font-size:9px;color:#7b887e;line-height:1.5}.actions{display:flex;justify-content:flex-end;gap:8px}.empty-cell{text-align:center;color:#879289;padding:22px}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{padding:28px;text-align:center;color:#7b887e;font-size:12px}
@media(max-width:1100px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.summary{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:720px){.form-grid{grid-template-columns:1fr}.summary{grid-template-columns:1fr 1fr}.form-grid .wide{grid-column:auto}.toolbar{grid-template-columns:1fr}}
</style>
