<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';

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
  let invoicePage=$state(1);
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
      const returned=priorReturns.filter(r=>r.saleId===selectedSale.id&&r.sourceMovementId===m.id).reduce((n,r)=>n+r.quantity,0);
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
  async function chooseSale(id:string){if(pendingReturn||saving||returnRecoveryBlocked)return;selectedSaleId=id;selectedMovementId='';error='';notice='';await loadMovements(id);}
  function openAllocation(id:string){if(pendingReturn||saving||returnRecoveryBlocked)return;selectedMovementId=id;draft={quantity:1,returnDate:today,reason:'Customer changed mind',disposition:canRestock?'restock':'quarantine',note:''};error='';notice='';}
  function closeForm(){if(pendingReturn||saving||returnRecoveryBlocked)return;selectedMovementId='';}

  type ReturnRequest={requestId:string;saleId:string;sourceMovementId:string;quantity:number;returnDate:string;reason:string;disposition:string;note:string;unitPrice:number;gstRate:number};
  type SavedReturn={uid:string;payload:ReturnRequest};
  let pendingReturn=$state<SavedReturn|null>(null);
  let returnRecoveryBlocked=$state(false);
  let returnRecoveryAccount='';
  const returnMarkerKey=(uid:string)=>'wellwith-sales-return-v1:'+uid;
  function restoreReturn(uid:string){
    pendingReturn=null;returnRecoveryBlocked=false;
    try{
      const raw=sessionStorage.getItem(returnMarkerKey(uid));if(!raw)return;
      const m=JSON.parse(raw) as SavedReturn,p=m.payload;
      if(m.uid!==uid||!p||typeof p.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.requestId)||typeof p.saleId!=='string'||!p.saleId||typeof p.sourceMovementId!=='string'||!p.sourceMovementId||!Number.isSafeInteger(p.quantity)||p.quantity<=0||typeof p.returnDate!=='string'||typeof p.reason!=='string'||!['restock','quarantine'].includes(p.disposition)||typeof p.note!=='string'||!Number.isFinite(p.unitPrice)||!Number.isFinite(p.gstRate))throw new Error('Invalid return marker');
      pendingReturn=m;
    }catch{returnRecoveryBlocked=true;}
  }
  function retainReturn(m:SavedReturn){sessionStorage.setItem(returnMarkerKey(m.uid),JSON.stringify(m));pendingReturn=m;}
  function clearReturn(uid:string){sessionStorage.removeItem(returnMarkerKey(uid));pendingReturn=null;}
  async function confirmReturn(){
    if(saving||returnRecoveryBlocked)return;if(pendingReturn){await submitPendingReturn();return;}
    error='';notice='';
    if(!functions||!auth?.currentUser||!authorized||!selectedSale||!selectedAllocation){error='Select a sale line with its original batch allocation.';return;}
    const allocation=selectedAllocation,batch=allocation.batch,qty=Number(draft.quantity);
    if(!batch||!Number.isSafeInteger(qty)||qty<=0||qty>allocation.returnableQty||!draft.returnDate){error='Select valid original batch, return date and returnable whole quantity.';return;}
    if(grossAmount<=0||grossAmount>Number(selectedLine?.lineTotal??(Number(selectedLine?.quantity??0)*unitPrice))){error='Return value is invalid.';return;}
    const disposition=(!canRestock||(batch.expiryDate&&batch.expiryDate<today))?'quarantine':draft.disposition;
    if(disposition==='restock'&&batch.status==='expired'){error='Expired batch cannot be returned to saleable inventory. Use quarantine.';return;}
    try{retainReturn({uid:auth.currentUser.uid,payload:{requestId:crypto.randomUUID(),saleId:selectedSale.id,sourceMovementId:allocation.movement.id,quantity:qty,returnDate:draft.returnDate,reason:draft.reason,disposition,note:draft.note.trim(),unitPrice,gstRate}});}catch{error='Cannot safely retain the return request in this tab. No return was sent.';return;}
    await submitPendingReturn();
  }
  async function submitPendingReturn(){
    if(saving||!pendingReturn||returnRecoveryBlocked)return;
    if(!functions||!auth?.currentUser||auth.currentUser.uid!==pendingReturn.uid||!authorized){error='Sign in using the account that started this return.';return;}
    const saved=$state.snapshot(pendingReturn);
    saving=true;error='';notice='';
    try{
      const submit=httpsCallable<ReturnRequest,{saved:boolean;returnNo:string;creditNoteNo:string;quantity:number;disposition:string}>(functions,'createSalesReturn');
      const r=(await submit(saved.payload)).data;
      if(!r?.saved)throw new Error('Return confirmation unavailable.');
      if(auth?.currentUser?.uid!==saved.uid)return;
      try{clearReturn(saved.uid);}catch{returnRecoveryBlocked=true;error='Return confirmed but recovery marker not cleared. Review return history before retrying.';return;}
      selectedMovementId='';await load();if(auth?.currentUser?.uid!==saved.uid)return;
      notice=`Sales return ${r.returnNo} and credit note ${r.creditNoteNo} recorded. ${r.quantity} units ${r.disposition==='restock'?'returned to available stock':'placed in quarantine'}.`;
    }catch(e){
      if(auth?.currentUser?.uid!==saved.uid)return;
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists'].includes(code??'')){
        try{clearReturn(saved.uid);}catch{returnRecoveryBlocked=true;}error=e instanceof Error?e.message:'Sales return not confirmed. Review original sale and return history.';
      }else{error='Sales return outcome not confirmed. Do not issue another credit note. Retry the exact saved request or reopen this module in the same tab.';}
    }finally{saving=false;}
  }

  if(auth)observeComponentAuth(auth,()=>{const uid=auth?.currentUser?.uid??'';if(uid!==returnRecoveryAccount){selectedSaleId='';selectedMovementId='';sales=[];movements=[];priorReturns=[];notice='';returnRecoveryAccount=uid;}if(uid)restoreReturn(uid);else{pendingReturn=null;returnRecoveryBlocked=false;}void load();});else{loading=false;error='Firebase Authentication is not configured.';}
</script>

<svelte:head><title>Sales Returns & Credit Notes · WELLWITH OS</title></svelte:head>
<div class="returns-page">
  <header class="page-heading">
    <div class="heading-copy">
      <p class="eyebrow">SALES & CUSTOMER ACCOUNTS</p>
      <h1>Sales Returns <span>& Credit Notes</span></h1>
      <p class="muted">Manage customer returns, stock disposition and credit adjustments in one place.</p>
    </div>
    <button class="refresh-button" onclick={load} disabled={loading||saving||!!pendingReturn}><span class="refresh-icon">↻</span> Refresh</button>
  </header>

  {#if error}<div class="message error" role="alert"><span>!</span>{error}</div>{/if}
  {#if notice}<div class="message success" role="status"><span>✓</span>{notice}</div>{/if}
  {#if returnRecoveryBlocked}<div class="message error" role="alert">A saved return request could not be read. Review the return history before recording another.</div>{:else if pendingReturn}<div class="message error">Return awaiting confirmation. <button class="primary" onclick={submitPendingReturn} disabled={saving}>Retry same return</button></div>{/if}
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
            <label class="search-box"><span>⌕</span><input bind:value={search} oninput={()=>invoicePage=1} placeholder="Search invoice, customer, mobile or GSTIN"/></label>
            <select bind:value={statusFilter} onchange={()=>invoicePage=1} aria-label="Filter by payment mode"><option value="all">All payment modes</option><option value="credit">Credit</option><option value="upi">UPI</option><option value="cash">Cash</option><option value="card">Card</option><option value="bank transfer">Bank transfer</option></select>
          </div>
          <div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Channel</th><th>Payment</th><th class="amount-cell">Total</th><th></th></tr></thead><tbody>
            {#each pagedSales as s (s.id)}
              <tr class:chosen-row={selectedSaleId===s.id}><td><b>{s.invoiceNo}</b></td><td>{s.saleDate||'—'}</td><td><b>{s.customerName||'Walk-in customer'}</b><small>{s.customerMobile||'No mobile'}</small></td><td><span class="soft-tag">{s.channel.toUpperCase()}</span></td><td>{s.paymentMode||'—'}</td><td class="amount-cell">{fmt(s.total)}</td><td><button class="text-action" onclick={()=>chooseSale(s.id)} disabled={saving||!!pendingReturn}>{selectedSaleId===s.id?'Selected':'Select invoice'}</button></td></tr>
            {/each}
            {#if filteredSales.length===0}<tr><td colspan="7" class="empty-cell">No completed invoices match your search.</td></tr>{/if}
          </tbody></table></div>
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
              <div class="table-wrap"><table><thead><tr><th>Product / SKU</th><th>Original batch</th><th>Sold</th><th>Returned</th><th>Available</th><th>Expiry</th><th></th></tr></thead><tbody>
                {#each allocations as a (a.movement.id)}
                  <tr class:chosen-row={selectedMovementId===a.movement.id}><td><b>{a.movement.productName}</b><small>{a.movement.sku||'No SKU'}</small></td><td>{a.movement.batchNo||'—'}</td><td>{a.movement.quantity}</td><td>{a.returnedQty}</td><td><span class="quantity-pill">{a.returnableQty}</span></td><td>{a.batch?.expiryDate||'—'}</td><td><button class="text-action" onclick={()=>{openAllocation(a.movement.id);returnFormMenuOpen=true;}}>Create return</button></td></tr>
                {/each}
              </tbody></table></div>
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
            <div class="actions"><button class="secondary" onclick={closeForm} disabled={saving||!!pendingReturn}>Cancel</button><button class="primary" onclick={confirmReturn} disabled={saving||!!pendingReturn||returnRecoveryBlocked}>{saving?'Recording…':'Confirm return & issue credit note'}</button></div>
          </div>
        {/if}
      </section>
    {/if}

    <section class="menu-card history-card">
      <button class="menu-trigger" aria-expanded={historyMenuOpen} onclick={()=>historyMenuOpen=!historyMenuOpen}>
        <span class="menu-step">04</span><span class="menu-title"><b>Return history</b><small>Review previously issued sales returns and credit notes</small></span>
        <span class="menu-meta">{priorReturns.length} records</span><span class:turned={historyMenuOpen} class="chevron">⌄</span>
      </button>
      {#if historyMenuOpen}
        <div class="menu-content">
          <div class="table-wrap"><table><thead><tr><th>Return / Credit note</th><th>Date</th><th>Invoice</th><th>Customer</th><th>Product</th><th>Batch</th><th>Qty</th><th class="amount-cell">Credit</th><th>Status</th></tr></thead><tbody>
            {#each priorReturns.slice(0,100) as r (r.id)}
              <tr><td><b>{r.returnNo}</b><small>{r.creditNoteNo}</small></td><td>{r.returnDate}</td><td>{r.invoiceNo}</td><td>{r.customerName||'Walk-in'}</td><td><b>{r.productName}</b><small>{r.sku}</small></td><td>{r.batchNo}</td><td>{r.quantity}</td><td class="amount-cell">{fmt(r.totalAmount)}</td><td><span class:restocked={r.restockStatus==='restocked'} class="soft-tag">{r.restockStatus}</span></td></tr>
            {/each}
            {#if priorReturns.length===0}<tr><td colspan="9" class="empty-cell">No sales returns recorded yet.</td></tr>{/if}
          </tbody></table></div>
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
</style>