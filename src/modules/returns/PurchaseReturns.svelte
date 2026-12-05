<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, runTransaction, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type PurchaseLine = { productId?:string; productName?:string; sku?:string; hsn?:string; unit?:string; quantity?:number; unitCost?:number; gstRate?:number };
  type PurchaseInvoice = { id:string; purchaseNo:string; supplierInvoiceNo:string; supplierId:string; supplierName:string; status:string; balanceDue:number; purchaseReturnAmount:number; items:PurchaseLine[]; taxType:string; netBalanceDue:number };
  type Batch = { id:string; productId:string; productName:string; sku:string; batchNo:string; remainingQty:number; unitCost:number; supplierId:string; supplierName:string; purchaseInvoiceId:string; purchaseNo:string; supplierInvoiceNo:string; goodsReceiptId:string; expiryDate:string; status:string };
  type GoodsReceipt = { id:string; lineIndex:number; purchaseInvoiceId:string; productId:string; quantity:number };
  type ReturnRecord = { id:string; returnNo:string; debitNoteNo:string; supplierName:string; supplierInvoiceNo:string; purchaseNo:string; productName:string; sku:string; hsn:string; batchNo:string; quantity:number; unit:string; unitCost:number; gstRate:number; taxableAmount:number; taxAmount:number; totalAmount:number; taxType:string; returnDate:string; reason:string; supplierReference:string; note:string };
  const today=new Date().toISOString().slice(0,10);
  let invoices=$state<PurchaseInvoice[]>([]);let batches=$state<Batch[]>([]);let receipts=$state<GoodsReceipt[]>([]);let returns=$state<ReturnRecord[]>([]);
  let loading=$state(true);let authorized=$state(false);let canRecordReturn=$state(false);let saving=$state(false);let error=$state('');let notice=$state('');let search=$state('');let selectedBatchId=$state('');
  let draft=$state({quantity:1,returnDate:today,reason:'Damaged in transit',supplierReference:'',note:''});
  const selectedBatch=$derived(batches.find(b=>b.id===selectedBatchId)??null);
  const selectedInvoice=$derived(selectedBatch?invoices.find(i=>i.id===selectedBatch.purchaseInvoiceId)??null:null);
  const selectedReceipt=$derived(selectedBatch?receipts.find(r=>r.id===selectedBatch.goodsReceiptId)??null:null);
  const selectedLine=$derived(selectedInvoice&&selectedReceipt?selectedInvoice.items[selectedReceipt.lineIndex]??null:null);
  const taxableAmount=$derived(selectedBatch?Math.round(Number(draft.quantity||0)*selectedBatch.unitCost*100)/100:0);
  const gstRate=$derived(Number(selectedLine?.gstRate??0));
  const taxAmount=$derived(Math.round(taxableAmount*gstRate)/100);
  const totalAmount=$derived(Math.round((taxableAmount+taxAmount)*100)/100);
  const filteredBatches=$derived(batches.filter(b=>b.remainingQty>0&&(!search.trim()||`${b.productName} ${b.sku} ${b.batchNo} ${b.supplierName} ${b.purchaseNo}`.toLowerCase().includes(search.trim().toLowerCase()))));
  const totalReturned=$derived(returns.reduce((n,r)=>n+r.totalAmount,0));
  const returnedUnits=$derived(returns.reduce((n,r)=>n+r.quantity,0));
  const fmt=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number.isFinite(n)?n:0);

  function openReturn(batch:Batch){if(!canRecordReturn){error='Your Accounts role is read-only for physical supplier returns. Ask Inventory Manager or Owner to record the return.';return;}selectedBatchId=batch.id;draft={quantity:Math.min(1,batch.remainingQty),returnDate:today,reason:'Damaged in transit',supplierReference:'',note:''};error='';notice='';}
  function closeReturn(){selectedBatchId='';}
  function escapeHtml(value:unknown){return String(value??'').replace(/[&<>\"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]??ch));}
  function printDebitNote(r:ReturnRecord){
    const taxLabel=r.taxType==='inter'?'IGST': 'CGST + SGST';
    const half=Math.round(r.taxAmount/2*100)/100;
    const taxRows=r.taxType==='inter'?`<tr><td>IGST (${r.gstRate}%)</td><td class="num">${fmt(r.taxAmount)}</td></tr>`:`<tr><td>CGST (${r.gstRate/2}%)</td><td class="num">${fmt(half)}</td></tr><tr><td>SGST (${r.gstRate/2}%)</td><td class="num">${fmt(Math.round((r.taxAmount-half)*100)/100)}</td></tr>`;
    const w=window.open('','_blank','width=900,height=700');if(!w){error='Allow pop-ups to print the debit note.';return;}
    w.document.write(`<!doctype html><html><head><title>${escapeHtml(r.debitNoteNo)}</title><style>body{font:13px Arial,sans-serif;color:#222;margin:32px}h1{font-size:22px;margin:0 0 4px}.muted{color:#666;font-size:11px}.top{display:flex;justify-content:space-between;border-bottom:2px solid #315d45;padding-bottom:14px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin:22px 0}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{padding:10px;border:1px solid #ddd;text-align:left}.num{text-align:right}.total{font-weight:bold;font-size:16px}.note{margin-top:22px;padding:12px;background:#f5f7f4}.disclaimer{margin-top:24px;border-top:1px solid #ddd;padding-top:10px;font-size:10px;color:#666}@media print{button{display:none}}</style></head><body><div class="top"><div><h1>SUPPLIER DEBIT NOTE</h1><div class="muted">WELLWITH · Internal purchase return record</div></div><div><b>${escapeHtml(r.debitNoteNo)}</b><div class="muted">Date: ${escapeHtml(r.returnDate)}</div></div></div><div class="grid"><div><b>Supplier</b><br>${escapeHtml(r.supplierName)}<br><span class="muted">Reference: ${escapeHtml(r.supplierReference||'—')}</span></div><div><b>Original purchase</b><br>${escapeHtml(r.purchaseNo)}<br>Supplier invoice: ${escapeHtml(r.supplierInvoiceNo)}</div></div><table><thead><tr><th>Product</th><th>HSN</th><th>Batch</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Taxable value</th></tr></thead><tbody><tr><td>${escapeHtml(r.productName)}<br><span class="muted">${escapeHtml(r.sku)}</span></td><td>${escapeHtml(r.hsn||'—')}</td><td>${escapeHtml(r.batchNo)}</td><td class="num">${r.quantity} ${escapeHtml(r.unit)}</td><td class="num">${fmt(r.unitCost)}</td><td class="num">${fmt(r.taxableAmount)}</td></tr></tbody></table><table><tbody>${taxRows}<tr class="total"><td>Debit note total · ${taxLabel}</td><td class="num">${fmt(r.totalAmount)}</td></tr></tbody></table><div class="note"><b>Reason:</b> ${escapeHtml(r.reason)}<br><b>Notes:</b> ${escapeHtml(r.note||'—')}</div><div class="disclaimer">This is an internal buyer-side purchase return and debit note record. It is not a supplier-issued statutory GST credit note.</div><script>window.onload=()=>window.print()<\/script></body></html>`);w.document.close();
  }

  async function load(){
    loading=true;error='';
    if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to this module.';return;}
    try{
      const profile=await getDoc(doc(db!,'users',auth!.currentUser!.uid));
      if(!profile.exists()||!canAccessModule(profile.data().role, 'returns')||profile.data().status!=='active')throw new Error('Your assigned role does not have access to this module.');
      authorized=true;
      canRecordReturn=['super_admin','owner','manager','inventory_manager'].includes(String(profile.data().role));
      if(!canRecordReturn)selectedBatchId='';
      const [is,bs,rs,pr,ds]=await Promise.all([
        getDocs(collection(db!,'purchaseInvoices')),
        getDocs(collection(db!,'inventoryBatches')),
        getDocs(collection(db!,'purchaseGoodsReceipts')),
        getDocs(collection(db!,'purchaseReturns')),
        getDocs(collection(db!,'supplierDebitNotes'))
      ]);
      invoices=is.docs.map(d=>{const v=d.data();const returned=Number(v.purchaseReturnAmount??0);const balance=Number(v.balanceDue??0);return{id:d.id,purchaseNo:String(v.purchaseNo??d.id),supplierInvoiceNo:String(v.supplierInvoiceNo??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),status:String(v.status??'active'),balanceDue:balance,purchaseReturnAmount:returned,netBalanceDue:Number(v.netBalanceDue??(balance-returned)),items:Array.isArray(v.items)?v.items as PurchaseLine[]:[],taxType:String(v.taxType??'same')};}).filter(i=>i.status==='active');
      batches=bs.docs.map(d=>{const v=d.data();return{id:d.id,productId:String(v.productId??''),productName:String(v.productName??''),sku:String(v.sku??''),batchNo:String(v.batchNo??''),remainingQty:Number(v.remainingQty??0),unitCost:Number(v.unitCost??0),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??v.supplier??''),purchaseInvoiceId:String(v.purchaseInvoiceId??''),purchaseNo:String(v.purchaseNo??''),supplierInvoiceNo:String(v.supplierInvoiceNo??''),goodsReceiptId:String(v.goodsReceiptId??''),expiryDate:String(v.expiryDate??''),status:String(v.status??'active')};}).filter(b=>b.purchaseInvoiceId&&b.supplierId);
      receipts=rs.docs.map(d=>{const v=d.data();return{id:d.id,lineIndex:Number(v.lineIndex??0),purchaseInvoiceId:String(v.purchaseInvoiceId??''),productId:String(v.productId??''),quantity:Number(v.quantity??0)};});
      returns=pr.docs.map(d=>{const v=d.data();return{id:d.id,returnNo:String(v.returnNo??d.id),debitNoteNo:String(v.debitNoteNo??''),supplierName:String(v.supplierName??''),supplierInvoiceNo:String(v.supplierInvoiceNo??''),purchaseNo:String(v.purchaseNo??''),productName:String(v.productName??''),sku:String(v.sku??''),hsn:String(v.hsn??''),batchNo:String(v.batchNo??''),quantity:Number(v.quantity??0),unit:String(v.unit??'pcs'),unitCost:Number(v.unitCost??0),gstRate:Number(v.gstRate??0),taxableAmount:Number(v.taxableAmount??0),taxAmount:Number(v.taxAmount??0),totalAmount:Number(v.totalAmount??0),taxType:String(v.taxType??'same'),returnDate:String(v.returnDate??''),reason:String(v.reason??''),supplierReference:String(v.supplierReference??''),note:String(v.note??'')};}).sort((a,b)=>b.returnDate.localeCompare(a.returnDate)).slice(0,100);
      if(selectedBatchId&&!batches.some(b=>b.id===selectedBatchId&&b.remainingQty>0))selectedBatchId='';
      // Keep debit-note collection read in the workflow: each return record has a separately auditable supplier debit note.
      void ds;
    }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load purchase returns.';}
    finally{loading=false;}
  }

  async function confirmReturn(){
    error='';notice='';
    if(!canRecordReturn){error='Your role can review purchase returns but cannot record a physical supplier return.';return;}
    const batch=selectedBatch;const invoice=selectedInvoice;const goodsReceipt=selectedReceipt;const line=selectedLine;
    if(!db||!auth?.currentUser||!authorized||!batch||!invoice||!goodsReceipt||!line){error='Select a batch linked to a purchase invoice and goods receipt.';return;}
    const qty=Number(draft.quantity);
    if(!Number.isInteger(qty)||qty<=0){error='Return quantity must be a whole number greater than zero.';return;}
    if(qty>batch.remainingQty){error=`Only ${batch.remainingQty} units remain in this batch. Stock already sold or issued cannot be returned through this screen.`;return;}
    if(!draft.returnDate){error='Return date is required.';return;}
    if(totalAmount<=0){error='Return value must be greater than zero.';return;}
    saving=true;
    try{
      const uid=auth!.currentUser!.uid;
      const batchRef=doc(db!,'inventoryBatches',batch.id);
      const invoiceRef=doc(db!,'purchaseInvoices',invoice.id);
      const goodsReceiptRef=doc(db!,'purchaseGoodsReceipts',goodsReceipt.id);
      const returnRef=doc(collection(db!,'purchaseReturns'));
      const debitNoteRef=doc(collection(db!,'supplierDebitNotes'));
      const movementRef=doc(collection(db!,'inventoryMovements'));
      const returnNo=`PR-${today.replace(/-/g,'')}-${returnRef.id.slice(0,6).toUpperCase()}`;
      const debitNoteNo=`DN-${today.replace(/-/g,'')}-${debitNoteRef.id.slice(0,6).toUpperCase()}`;
      const initialQty=qty;
      await runTransaction(db!,async tx=>{
        const [batchSnap,invoiceSnap,receiptSnap]=await Promise.all([tx.get(batchRef),tx.get(invoiceRef),tx.get(goodsReceiptRef)]);
        if(!batchSnap.exists()||!invoiceSnap.exists()||!receiptSnap.exists())throw new Error('The selected batch, purchase invoice or goods receipt no longer exists. Refresh and retry.');
        const b=batchSnap.data();const inv=invoiceSnap.data();const grn=receiptSnap.data();
        if(String(inv.status??'active')!=='active')throw new Error('The source supplier invoice is not active.');
        if(String(b.status??'active')==='depleted')throw new Error('This batch is already depleted.');
        if(String(b.purchaseInvoiceId??'')!==invoiceRef.id||String(b.supplierId??'')!==String(inv.supplierId??''))throw new Error('Batch supplier or purchase invoice link does not match.');
        if(String(grn.purchaseInvoiceId??'')!==invoiceRef.id||Number(grn.lineIndex??-1)!==goodsReceipt.lineIndex)throw new Error('Goods receipt does not match the selected purchase invoice line.');
        if(String(grn.productId??'')!==String(b.productId??''))throw new Error('Goods receipt product does not match the selected inventory batch. Return blocked to protect stock traceability.');
        if(!Number.isInteger(Number(grn.quantity??0))||Number(grn.quantity??0)<=0)throw new Error('The original goods receipt quantity is missing or invalid. Correct the receipt record before returning stock.');
        const remaining=Number(b.remainingQty??0);
        if(!Number.isInteger(remaining)||qty>remaining)throw new Error(`Stock changed. Current batch balance is ${remaining}. Refresh and retry.`);
        const items=Array.isArray(inv.items)?inv.items as PurchaseLine[]:[];
        const sourceLine=items[Number(grn.lineIndex??0)];
        if(!sourceLine||String(sourceLine.productId??'')!==String(b.productId??''))throw new Error('Original purchase invoice line could not be verified.');
        const cost=Number(b.unitCost??sourceLine.unitCost??0);const rate=Number(sourceLine.gstRate??0);
        const taxable=Math.round(qty*cost*100)/100;const tax=Math.round(taxable*rate)/100;const gross=Math.round((taxable+tax)*100)/100;
        if(cost<=0||gross<=0)throw new Error('Original purchase cost is missing. Resolve the supplier invoice before recording a debit note.');
        const priorReturn=Number(inv.purchaseReturnAmount??0);const rawBalance=Number(inv.balanceDue??0);const newReturnTotal=Math.round((priorReturn+gross)*100)/100;const newNetBalance=Math.round((rawBalance-newReturnTotal)*100)/100;
        const nextQty=remaining-qty;
        tx.update(batchRef,{remainingQty:nextQty,status:nextQty<=0?'depleted':'active',lastMovementId:movementRef.id,lastPurchaseReturnId:returnRef.id,updatedAt:serverTimestamp(),updatedBy:uid});
        tx.set(doc(db!,'posStockBatches',batchRef.id),{productId:String(b.productId??''),productName:String(b.productName??''),sku:String(b.sku??''),batchNo:String(b.batchNo??''),expiryDate:String(b.expiryDate??''),receivedDate:String(b.receivedDate??''),remainingQty:nextQty,status:nextQty<=0?'depleted':'active',lastMovementId:movementRef.id,updatedAt:serverTimestamp()},{merge:true});
        tx.update(invoiceRef,{purchaseReturnAmount:newReturnTotal,netBalanceDue:newNetBalance,lastDebitNoteId:debitNoteRef.id,lastPurchaseReturnId:returnRef.id,updatedAt:serverTimestamp(),updatedBy:uid});
        tx.set(movementRef,{type:'supplier_return',batchId:batchRef.id,productId:String(b.productId??''),productName:String(b.productName??sourceLine.productName??''),sku:String(b.sku??sourceLine.sku??''),batchNo:String(b.batchNo??''),quantity:initialQty,unitCost:cost,supplierId:String(inv.supplierId??''),supplier:String(inv.supplierName??''),supplierName:String(inv.supplierName??''),purchaseInvoiceId:invoiceRef.id,purchaseNo:String(inv.purchaseNo??''),supplierInvoiceNo:String(inv.supplierInvoiceNo??''),purchaseReturnId:returnRef.id,debitNoteId:debitNoteRef.id,sourceType:'purchase_return',sourceId:returnRef.id,sourceDocumentNo:returnNo,referenceNo:draft.supplierReference.trim(),movementDate:draft.returnDate,note:`Returned to supplier · ${draft.reason}${draft.note.trim()?` · ${draft.note.trim()}`:''}`,createdAt:serverTimestamp(),createdBy:uid});
        const notePayload={debitNoteNo,returnNo,purchaseReturnId:returnRef.id,inventoryMovementId:movementRef.id,purchaseInvoiceId:invoiceRef.id,purchaseNo:String(inv.purchaseNo??''),supplierInvoiceNo:String(inv.supplierInvoiceNo??''),supplierId:String(inv.supplierId??''),supplierName:String(inv.supplierName??''),batchId:batchRef.id,batchNo:String(b.batchNo??''),productId:String(b.productId??''),productName:String(b.productName??sourceLine.productName??''),sku:String(b.sku??sourceLine.sku??''),hsn:String(sourceLine.hsn??''),quantity:initialQty,unit:String(sourceLine.unit??'pcs'),unitCost:cost,gstRate:rate,taxableAmount:taxable,taxAmount:tax,totalAmount:gross,taxType:String(inv.taxType??'same'),reason:draft.reason,supplierReference:draft.supplierReference.trim(),returnDate:draft.returnDate,note:draft.note.trim(),createdAt:serverTimestamp(),createdBy:uid};
        tx.set(debitNoteRef,notePayload);
        tx.set(returnRef,{...notePayload,returnNo,debitNoteId:debitNoteRef.id,receiptId:goodsReceiptRef.id,createdAt:serverTimestamp(),createdBy:uid});
      });
      selectedBatchId='';notice=`Purchase return ${returnNo} and supplier debit note ${debitNoteNo} recorded. ${qty} units removed from batch ${batch.batchNo}.`;
      await load();
    }catch(e){error=e instanceof Error?e.message:'Unable to record purchase return.';}
    finally{saving=false;}
  }

  if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>

<svelte:head><title>Purchase Returns & Debit Notes · WELLWITH OS</title></svelte:head>
<div class="page-heading"><div><p class="eyebrow">INVENTORY & SUPPLY</p><h1>Purchase Returns & Debit Notes</h1><p class="muted">Return available stock to suppliers and issue an auditable debit note.</p></div><button class="secondary" onclick={load} disabled={loading}>↻ Refresh</button></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<section class="panel empty">Loading supplier batches and debit notes…</section>{:else if !authorized}<section class="panel empty">Access unavailable. Check your assigned role and Firestore rules.</section>{:else}
<div class="stats"><div class="stat"><span>Eligible batch lines</span><strong>{batches.filter(b=>b.remainingQty>0).length}</strong></div><div class="stat"><span>Available units for return</span><strong>{batches.reduce((n,b)=>n+Math.max(0,b.remainingQty),0).toLocaleString('en-IN')}</strong></div><div class="stat"><span>Recorded return units</span><strong>{returnedUnits.toLocaleString('en-IN')}</strong></div><div class="stat"><span>Debit note value recorded</span><strong>{fmt(totalReturned)}</strong></div></div>
{#if canRecordReturn&&selectedBatch&&selectedInvoice&&selectedReceipt&&selectedLine}
<section class="panel form-panel"><div class="section-head"><div><p class="eyebrow">PURCHASE RETURN</p><h2>{selectedBatch.productName}</h2><p class="muted">{selectedBatch.purchaseNo} · Supplier invoice {selectedBatch.supplierInvoiceNo}</p></div><button class="text-button" onclick={closeReturn}>Close</button></div>
<div class="summary"><div><span>Supplier</span><b>{selectedBatch.supplierName}</b></div><div><span>Batch number</span><b>{selectedBatch.batchNo}</b></div><div><span>Available batch quantity</span><b>{selectedBatch.remainingQty} {selectedLine.unit||'units'}</b></div><div><span>Unit cost before GST</span><b>{fmt(selectedBatch.unitCost)}</b></div><div><span>GST rate</span><b>{gstRate}%</b></div></div>
<div class="form-grid"><label>Quantity to return *<input type="number" min="1" max={selectedBatch.remainingQty} step="1" bind:value={draft.quantity}/></label><label>Return date *<input type="date" bind:value={draft.returnDate}/></label><label>Return reason *<select bind:value={draft.reason}><option>Damaged in transit</option><option>Expired stock</option><option>Near-expiry stock</option><option>Quality rejection</option><option>Wrong product supplied</option><option>Excess quantity supplied</option><option>Packaging defect</option><option>Other</option></select></label><label>Supplier RMA / reference<input bind:value={draft.supplierReference} placeholder="Supplier return authorisation / reference"/></label><label class="wide">Notes<textarea bind:value={draft.note} placeholder="Condition, photos/reference, collection details…"></textarea></label></div>
<div class="return-total"><div><span>Taxable return value</span><b>{fmt(taxableAmount)}</b></div><div><span>GST · {gstRate}%</span><b>{fmt(taxAmount)}</b></div><div class="grand"><span>Debit note total</span><b>{fmt(totalAmount)}</b></div></div>
<p class="hint">Confirm only stock physically returned or handed over to the supplier. This screen cannot return stock already sold or issued. The return, debit note, batch deduction and inventory movement are recorded in one Firestore transaction.</p>
<div class="actions"><button class="secondary" onclick={closeReturn}>Cancel</button><button class="primary" onclick={confirmReturn} disabled={saving}>{saving?'Recording…':'Confirm return & issue debit note'}</button></div></section>
{:else if selectedBatch}
<section class="panel"><p class="message error">The selected batch is missing its linked purchase invoice or goods receipt line. It cannot be returned through this workflow until the source link is corrected.</p><button class="secondary" onclick={closeReturn}>Close</button></section>
{/if}
<section class="panel"><div class="section-head"><div><h2>Eligible supplier batches</h2><p class="muted">Only remaining physical stock can be returned through this workflow.</p></div></div><div class="toolbar"><input bind:value={search} placeholder="Search product, SKU, batch, supplier, purchase number"/></div><div class="table-wrap"><table><thead><tr><th>Product / SKU</th><th>Batch</th><th>Supplier</th><th>Purchase invoice</th><th>Expiry</th><th>Available</th><th></th></tr></thead><tbody>
{#each filteredBatches as batch (batch.id)}<tr><td><b>{batch.productName}</b><small>{batch.sku}</small></td><td>{batch.batchNo}</td><td>{batch.supplierName}</td><td><b>{batch.purchaseNo}</b><small>{batch.supplierInvoiceNo}</small></td><td>{batch.expiryDate||'—'}</td><td><b>{batch.remainingQty}</b></td><td>{#if canRecordReturn}<button class="text-action" onclick={()=>openReturn(batch)}>Return</button>{:else}<span class="hint">View only</span>{/if}</td></tr>{/each}
{#if filteredBatches.length===0}<tr><td colspan="7" class="empty-cell">No eligible supplier-linked batches with remaining quantity.</td></tr>{/if}
</tbody></table></div><p class="footer-note">Returns do not delete the original goods receipt. They create a separate debit note and supplier_return movement, preserving the full audit trail. Debit notes are internal buyer-side records, not supplier-issued statutory GST credit notes.</p></section>
<section class="panel"><div class="section-head"><div><h2>Recent purchase returns</h2><p class="muted">Latest 100 return records.</p></div></div><div class="table-wrap"><table><thead><tr><th>Return / Debit note</th><th>Date</th><th>Supplier</th><th>Purchase invoice</th><th>Product</th><th>Batch</th><th>Qty</th><th>Debit note value</th><th>Reason</th><th></th></tr></thead><tbody>{#each returns as r (r.id)}<tr><td><b>{r.returnNo}</b><small>{r.debitNoteNo}</small></td><td>{r.returnDate}</td><td>{r.supplierName}</td><td>{r.supplierInvoiceNo}</td><td><b>{r.productName}</b><small>{r.sku}</small></td><td>{r.batchNo}</td><td>{r.quantity}</td><td>{fmt(r.totalAmount)}</td><td>{r.reason}</td><td><button class="text-action" onclick={()=>printDebitNote(r)}>Print debit note</button></td></tr>{/each}{#if returns.length===0}<tr><td colspan="10" class="empty-cell">No purchase returns recorded.</td></tr>{/if}</tbody></table></div></section>
{/if}
<style>
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:14px}.stat,.panel{background:#fff;border:1px solid #e5ebe5;border-radius:11px;padding:14px}.stat span{display:block;color:#78857b;font-size:10px}.stat strong{display:block;font-size:18px;color:#26392e;margin-top:6px}.panel{margin-bottom:14px}.section-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.section-head h2{font-size:15px;margin:4px 0}.eyebrow{font-size:9px;letter-spacing:1px;color:#718075;font-weight:800;margin:0}.muted{font-size:10px;color:#78857b;margin:4px 0 0}.text-button{border:0;background:none;color:#315d45;cursor:pointer;font-size:10px}.summary{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:14px 0}.summary>div{background:#f4f7f3;border:1px solid #e9efe8;padding:10px;border-radius:8px}.summary span,.summary b{display:block}.summary span{font-size:9px;color:#78857b}.summary b{font-size:11px;margin-top:5px}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.form-grid label{display:grid;gap:5px;font-size:10px;color:#647168}.form-grid input,.form-grid select,.form-grid textarea,.toolbar input{box-sizing:border-box;width:100%;border:1px solid #dfe6df;border-radius:7px;padding:9px;background:#fff;font:inherit;font-size:11px;color:#26352b}.form-grid textarea{min-height:58px;resize:vertical}.form-grid .wide{grid-column:1/-1}.return-total{width:min(320px,100%);margin:14px 0 14px auto;padding-top:8px;border-top:1px solid #e5ebe5}.return-total div{display:flex;justify-content:space-between;padding:5px 0;font-size:10px}.return-total .grand{border-top:1px solid #cbd7cb;margin-top:4px;padding-top:9px;font-weight:800;font-size:13px}.hint,.footer-note{font-size:9px;color:#7b887e;line-height:1.5}.actions{display:flex;justify-content:flex-end;gap:8px}.primary,.secondary,.text-action{border:1px solid #dce5dc;border-radius:7px;padding:9px 12px;font-size:10px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:#fff;border-color:#315d45}.secondary{background:#fff;color:#315d45}.primary:disabled{opacity:.5;cursor:not-allowed}.toolbar{margin:12px 0}.table-wrap{overflow:auto;border:1px solid #e9eee8;border-radius:8px}table{width:100%;border-collapse:collapse;font-size:10px;white-space:nowrap}th{text-align:left;background:#f5f7f4;padding:10px 8px;color:#657269;font-size:9px}td{padding:10px 8px;border-top:1px solid #edf1ec;color:#3b4a40}td b,td small{display:block}td small{margin-top:3px;color:#849087;font-size:9px}.text-action{background:#edf4ee;color:#315d45;border:0}.empty-cell{text-align:center;color:#879289;padding:22px}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{padding:28px;color:#7b887e}
@media(max-width:1100px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.summary{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:720px){.form-grid{grid-template-columns:1fr}.summary{grid-template-columns:1fr 1fr}.form-grid .wide{grid-column:auto}}@media(max-width:520px){.stats{grid-template-columns:1fr 1fr}}
</style>
