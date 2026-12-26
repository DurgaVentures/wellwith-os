<script lang="ts">
  import { onMount, tick } from 'svelte';
  import RecordPager from '../shared/RecordPager.svelte';
  import { collection, getDocs, doc, getDoc } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';
  import { canAccessModule } from '../../permissions/rbac';
  type Supplier={id:string;name:string;gstin:string;address:string;mobile:string;whatsappNumber:string;email:string;contactPerson:string;city:string;state:string;pincode:string};
  type Product={id:string;name:string;sku:string;unit:string;purchaseCost:number;hsn:string;gstRate:number;status:string};
  type Line={productId:string;productName:string;sku:string;hsn:string;unit:string;quantity:number;unitCost:number;gstRate:number;receivedQty?:number};
  type PO={id:string;supplierMobile?:string;supplierWhatsApp?:string;supplierEmail?:string;supplierContactPerson?:string;supplierAddress?:string;revisionHistory?:any[];linkedPurchaseInvoiceId?:string;purchaseNo?:string;poNo:string;supplierId:string;supplierName:string;supplierGstin:string;orderDate:string;expectedDate:string;status:string;notes:string;items:Line[];subtotal:number;taxTotal:number;grandTotal:number;createdAt?:unknown;updatedAt?:{seconds:number;nanoseconds:number};revisionCount?:number};
  let suppliers=$state<Supplier[]>([]), products=$state<Product[]>([]), orders=$state<PO[]>([]), poProgress=$state<Record<string,number>>({});
  let loading=$state(true), allowed=$state(false), canCreate=$state(false), busy=$state(false), error=$state(''), notice=$state(''), search=$state(''), filter=$state('all'), deliveryFilter=$state('all');
  let page=$state(1),expandedId=$state('');
  const pageSize=12;
  function resetBrowse(){page=1;expandedId='';}
  function scrollToAction(kind:string){void tick().then(()=>document.querySelector(`[data-active-purchase-action="${kind}"]`)?.scrollIntoView({block:'start'}));}
  let showForm=$state(false), supplierId=$state(''), orderDate=$state(new Date().toISOString().slice(0,10)), expectedDate=$state(''), notes=$state(''), lines=$state<Line[]>([]);
  let receivingPO=$state<PO|null>(null), receiptQtys=$state<number[]>([]), receiptDate=$state(new Date().toISOString().slice(0,10)), receiptNote=$state('');
  let cancellingPO=$state<PO|null>(null), cancellationReason=$state('');
  let editingPO=$state<PO|null>(null), amendmentReason=$state(''), revisionPO=$state<PO|null>(null);
  let invoicePO=$state<PO|null>(null), invoiceLines=$state<Line[]>([]), supplierInvoiceNo=$state(''), invoiceDate=$state(new Date().toISOString().slice(0,10)), dueDate=$state(new Date().toISOString().slice(0,10)), taxType=$state('same'), acknowledgeVariance=$state(false), varianceReason=$state('');
  const fmt=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2}).format(n||0);
  const supplier=$derived(suppliers.find(s=>s.id===supplierId));
  const subtotal=$derived(lines.reduce((n,l)=>n+l.quantity*l.unitCost,0));
  const taxTotal=$derived(lines.reduce((n,l)=>n+l.quantity*l.unitCost*l.gstRate/100,0));
  const grandTotal=$derived(subtotal+taxTotal);
  const invoiceSubtotal=$derived(invoiceLines.reduce((n,l)=>n+Number(l.quantity||0)*Number(l.unitCost||0),0));
  const invoiceTaxTotal=$derived(invoiceLines.reduce((n,l)=>n+Number(l.quantity||0)*Number(l.unitCost||0)*Number(l.gstRate||0)/100,0));
  const invoiceGrandTotal=$derived(invoiceSubtotal+invoiceTaxTotal);
  const invoiceHasVariance=$derived(Boolean(invoicePO)&&invoiceLines.some((l,i)=>Number(l.unitCost)!==Number(invoicePO!.items[i]?.unitCost)||Number(l.gstRate)!==Number(invoicePO!.items[i]?.gstRate)));
  const invoiceQtyMismatch=$derived(Boolean(invoicePO)&&invoiceLines.some((l,i)=>Number(l.quantity)!==Number(invoicePO!.items[i]?.quantity)));
  function updateInvoiceLine(i:number,key:'quantity'|'unitCost'|'gstRate',value:string){const n=Number(value);invoiceLines=invoiceLines.map((l,j)=>j===i?{...l,[key]:Number.isFinite(n)?n:0}:l);}
  const todayKey=new Date().toISOString().slice(0,10);
  const nextSevenKey=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
  const openOrders=$derived(orders.filter(o=>['issued','partially_received'].includes(o.status)));
  const overdueOrders=$derived(openOrders.filter(o=>o.expectedDate&&o.expectedDate<todayKey));
  const dueSoonOrders=$derived(openOrders.filter(o=>o.expectedDate&&o.expectedDate>=todayKey&&o.expectedDate<=nextSevenKey));
  const pendingDeliveryUnits=$derived(openOrders.reduce((n,o)=>n+o.items.reduce((m,i)=>m+Math.max(0,Number(i.quantity)-Number(i.receivedQty??0)),0),0));
  const filtered=$derived(orders.filter(o=>{
    const statusMatch=filter==='all'||o.status===filter;
    const textMatch=!search.trim()||`${o.poNo} ${o.supplierName} ${o.items.map(i=>i.productName+' '+i.sku).join(' ')}`.toLowerCase().includes(search.toLowerCase());
    const active=['issued','partially_received'].includes(o.status);
    const deliveryMatch=deliveryFilter==='all'||(deliveryFilter==='overdue'&&active&&!!o.expectedDate&&o.expectedDate<todayKey)||(deliveryFilter==='due_soon'&&active&&!!o.expectedDate&&o.expectedDate>=todayKey&&o.expectedDate<=nextSevenKey)||(deliveryFilter==='no_date'&&active&&!o.expectedDate);
    return statusMatch&&textMatch&&deliveryMatch;
  }));
  const currentPage=$derived(Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize))));
  const visibleOrders=$derived(filtered.slice((currentPage-1)*pageSize,currentPage*pageSize));
  async function load(){loading=true;error='';try{if(!db||!auth?.currentUser)throw new Error('Sign in to access Purchase Orders.');const u=await getDoc(doc(db!,'users',auth!.currentUser!.uid));if(!u.exists()||u.data().status!=='active'||!canAccessModule(u.data().role,'purchases'))throw new Error('Your role does not have access to Purchases.');allowed=true;canCreate=['super_admin','owner','manager','inventory_manager'].includes(String(u.data().role));const [ss,ps,os,prs]=await Promise.all([getDocs(collection(db!,'suppliers')),getDocs(collection(db!,'products')),getDocs(collection(db!,'purchaseOrders')),getDocs(collection(db!,'purchaseOrderLineProgress'))]);poProgress=Object.fromEntries(prs.docs.map(d=>[d.id,Number(d.data().receivedQty??0)]));suppliers=ss.docs.map(d=>({id:d.id,name:String(d.data().name??d.data().supplierName??''),gstin:String(d.data().gstin??''),address:String(d.data().address??''),mobile:String(d.data().mobile??''),whatsappNumber:String(d.data().whatsappNumber??''),email:String(d.data().email??''),contactPerson:String(d.data().contactPerson??''),city:String(d.data().city??''),state:String(d.data().state??''),pincode:String(d.data().pincode??'')})).filter(s=>s.name);products=ps.docs.map(d=>({id:d.id,name:String(d.data().name??''),sku:String(d.data().sku??''),unit:String(d.data().unit??'pcs'),purchaseCost:Number(d.data().purchaseCost??0),hsn:String(d.data().hsn??''),gstRate:Number(d.data().gstRate??d.data().taxRate??0),status:String(d.data().status??'active')})).filter(p=>p.status==='active');orders=os.docs.map(d=>{const v=d.data();return{id:d.id,poNo:String(v.poNo??d.id),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),supplierGstin:String(v.supplierGstin??''),supplierMobile:String(v.supplierMobile??''),supplierWhatsApp:String(v.supplierWhatsApp??''),supplierEmail:String(v.supplierEmail??''),supplierContactPerson:String(v.supplierContactPerson??''),supplierAddress:String(v.supplierAddress??''),orderDate:String(v.orderDate??''),expectedDate:String(v.expectedDate??''),status:String(v.status??'draft'),linkedPurchaseInvoiceId:String(v.linkedPurchaseInvoiceId??''),purchaseNo:String(v.purchaseNo??''),notes:String(v.notes??''),items:Array.isArray(v.items)?(v.items as Line[]).map((i,index)=>({...i,receivedQty:Number(poProgress[`${d.id}_${index}`]??0)})):[],subtotal:Number(v.subtotal??0),taxTotal:Number(v.taxTotal??0),grandTotal:Number(v.grandTotal??0),createdAt:v.createdAt,updatedAt:v.updatedAt,revisionCount:Number(v.revisionCount??0),revisionHistory:Array.isArray(v.revisionHistory)?v.revisionHistory:[]};}).sort((a,b)=>b.orderDate.localeCompare(a.orderDate));if(auth?.currentUser&&canCreate)restorePendingAction(auth.currentUser.uid);}catch(e){allowed=false;error=e instanceof Error?e.message:'Unable to load Purchase Orders.';}finally{loading=false;}}
  onMount(load);
  function addLine(){lines=[...lines,{productId:'',productName:'',sku:'',hsn:'',unit:'pcs',quantity:1,unitCost:0,gstRate:0}];}
  function chooseProduct(i:number,id:string){const p=products.find(x=>x.id===id);if(!p)return;lines=lines.map((l,j)=>j===i?{...l,productId:p.id,productName:p.name,sku:p.sku,hsn:p.hsn,unit:p.unit,unitCost:p.purchaseCost,gstRate:p.gstRate}:l);}
  function changeLine(i:number,key:'quantity'|'unitCost'|'gstRate',value:string){const n=Number(value);lines=lines.map((l,j)=>j===i?{...l,[key]:Number.isFinite(n)?n:0}:l);}
  function reset(){if(pendingAction)return;showForm=false;editingPO=null;amendmentReason='';supplierId='';expectedDate='';notes='';lines=[];error='';}
  function openAmendment(po:PO){if(pendingAction||busy||!canCreate||!['draft','issued'].includes(po.status)||po.linkedPurchaseInvoiceId||po.items.some(i=>Number(i.receivedQty??0)>0))return;editingPO=po;showForm=true;supplierId=po.supplierId;orderDate=po.orderDate;expectedDate=po.expectedDate;notes=po.notes;lines=po.items.map(({receivedQty,...line})=>({...line}));amendmentReason='';error='';notice='';}
  function openRevisionHistory(po:PO){revisionPO=po;}
  type PendingAction={uid:string;name:'savePurchaseOrder'|'issuePurchaseOrder'|'recordPurchaseOrderDelivery'|'convertPurchaseOrderInvoice';payload:Record<string,unknown>;action:string;poNo:string};
  let pendingAction=$state<PendingAction|null>(null);
  let recoveryBlocked=$state(false);
  const actionKey=(uid:string)=>'wellwith.purchaseOrder.pending.v1.'+uid;
  function restorePendingAction(uid:string){
    if(pendingAction?.uid===uid)return;
    pendingAction=null;recoveryBlocked=false;
    try{
      const raw=sessionStorage.getItem(actionKey(uid));if(!raw)return;
      const a=JSON.parse(raw);
      if(a?.uid!==uid||!['savePurchaseOrder','issuePurchaseOrder','recordPurchaseOrderDelivery','convertPurchaseOrderInvoice'].includes(a.name)||
         !['create','amend','issue','cancel','delivery','invoice'].includes(a.action)||typeof a.poNo!=='string'||
         !a.payload||typeof a.payload!=='object'||!/^([a-f0-9]{8})(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(a.payload.requestId??''))throw Error('Invalid pending request');
      pendingAction=a;error='Recovered an unconfirmed purchase order action. Retry the existing request to establish its outcome.';
    }catch{recoveryBlocked=true;error='Purchase order recovery storage is unavailable. New actions are blocked until review.';}
  }
  function persistAction(a:PendingAction){
    try{const key=actionKey(a.uid),value=JSON.stringify(a),existing=sessionStorage.getItem(key);
      if(existing&&existing!==value)throw Error('Another action awaits confirmation.');
      sessionStorage.setItem(key,value);if(sessionStorage.getItem(key)!==value)throw Error('Unable to verify recovery.');
      return true;
    }catch{recoveryBlocked=true;error='Unable to preserve a safe retry. No action was sent; refresh and review.';return false;}
  }
  function clearAction(a:PendingAction){
    try{const key=actionKey(a.uid),raw=sessionStorage.getItem(key);if(raw&&JSON.parse(raw)?.payload?.requestId===a.payload.requestId)sessionStorage.removeItem(key);}
    catch{recoveryBlocked=true;}
  }
  function versionOf(po:PO){const t=po.updatedAt;if(!t||!Number.isSafeInteger(t.seconds)||!Number.isSafeInteger(t.nanoseconds)){error='Purchase Order version unavailable. Refresh before continuing.';return null;}return {updatedSeconds:t.seconds,updatedNanos:t.nanoseconds,revisionCount:Number(po.revisionCount??0)};}
  function inputs(ls:Line[]){return ls.map(l=>({productId:l.productId,quantity:Number(l.quantity),unitCost:Number(l.unitCost),gstRate:Number(l.gstRate)}));}
  async function startAction(name:PendingAction['name'],payload:Record<string,unknown>,action:string,poNo=''){
    if(busy||pendingAction||recoveryBlocked||!functions||!auth?.currentUser||!canCreate)return;
    const p={uid:auth.currentUser.uid,name,payload:{...payload,requestId:crypto.randomUUID()},action,poNo};
    if(!persistAction(p))return;pendingAction=p;
    await submitPendingAction();
  }
  async function submitPendingAction(){
    if(busy||!pendingAction)return;
    if(!functions||!auth?.currentUser||auth.currentUser.uid!==pendingAction.uid||!canCreate){error='Sign in using the account that started this purchase order action.';return;}
    const p=$state.snapshot(pendingAction);
    busy=true;error='';notice='';
    try{
      const submit=httpsCallable<Record<string,unknown>,{saved?:boolean;status?:string;poNo?:string;purchaseNo?:string;revisionNo?:number;hasVariance?:boolean}>(functions,p.name);
      const r=(await submit(p.payload)).data;
      if(!r?.saved&&!(p.name==='issuePurchaseOrder'&&r?.status==='issued'))throw new Error('Purchase order action confirmation unavailable.');
      clearAction(p);
      if(auth?.currentUser?.uid!==p.uid||pendingAction?.payload.requestId!==p.payload.requestId)return;
      pendingAction=null;
      let message='';
      if(p.action==='create'){message=r.status==='issued'?'Purchase Order issued successfully.':'Draft Purchase Order saved successfully.';reset();}
      else if(p.action==='amend'){message=`${r.poNo||p.poNo} amended. Revision ${r.revisionNo} has been recorded.`;reset();}
      else if(p.action==='issue'){message=`${p.poNo} issued. No approval is required.`;}
      else if(p.action==='cancel'){message=`${p.poNo} cancelled. The order record has been retained for audit.`;cancellingPO=null;cancellationReason='';}
      else if(p.action==='delivery'){message=`Delivery recorded against ${p.poNo}. This records supplier delivery only; it does not add inventory or create a supplier invoice.`;receivingPO=null;}
      else{message=`Supplier invoice ${r.purchaseNo} created and linked to ${p.poNo}. ${r.hasVariance?'Accepted price/GST variance recorded. ':''}Payable recorded; physical stock still requires Goods Receipt.`;closeInvoiceConversion();}
      await load();notice=message;
    }catch(e){
      if(auth?.currentUser?.uid!==p.uid||pendingAction?.payload.requestId!==p.payload.requestId)return;
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists'].includes(code??'')){
        clearAction(p);pendingAction=null;error=e instanceof Error?e.message:'Purchase Order action not saved. Refresh and review.';
      }else{error='Purchase Order action outcome not confirmed. Retry the same request below; this tab retains it across refresh.';}
    }finally{busy=false;}
  }
  async function save(issue:boolean){
    if(busy||pendingAction||!canCreate)return;error='';notice='';
    if(!supplier){error='Select a supplier.';return;}
    if(!lines.length||lines.some(l=>!l.productId||!l.productName||!Number.isSafeInteger(l.quantity)||l.quantity<=0||!Number.isFinite(l.unitCost)||l.unitCost<0||!Number.isFinite(l.gstRate)||l.gstRate<0)){error='Add valid products, whole-number quantities and non-negative rates.';return;}
    if(grandTotal<=0){error='Purchase Order total must be greater than zero.';return;}
    const base={supplierId:supplier.id,orderDate,expectedDate,notes:notes.trim(),items:inputs(lines)};
    if(editingPO){const v=versionOf(editingPO);if(!v)return;const reason=amendmentReason.trim();if(reason.length<5||supplier.id!==editingPO.supplierId){error='Keep the supplier and enter an amendment reason of at least 5 characters.';return;}await startAction('savePurchaseOrder',{...base,action:'amend',orderId:editingPO.id,version:v,reason},'amend',editingPO.poNo);}
    else await startAction('savePurchaseOrder',{...base,action:'create',issue},'create');
  }
  async function issue(po:PO){if(busy||pendingAction||!canCreate||po.status!=='draft')return;const v=versionOf(po);if(v)await startAction('issuePurchaseOrder',{orderId:po.id,poNo:po.poNo,...v},'issue',po.poNo);}
  function openReceipt(po:PO){if(pendingAction||busy)return;receivingPO=po;receiptQtys=po.items.map(i=>Math.max(0,i.quantity-Number(i.receivedQty??0)));receiptDate=new Date().toISOString().slice(0,10);receiptNote='';error='';notice='';}
  function openCancellation(po:PO){if(pendingAction||busy||!['draft','issued'].includes(po.status)||po.linkedPurchaseInvoiceId||po.items.some(i=>Number(i.receivedQty??0)>0))return;cancellingPO=po;cancellationReason='';error='';notice='';}
  async function cancelPurchaseOrder(){
    if(busy||pendingAction||!canCreate||!cancellingPO)return;
    const po=cancellingPO,reason=cancellationReason.trim(),v=versionOf(po);if(!v)return;
    if(reason.length<5){error='Enter a cancellation reason of at least 5 characters.';return;}
    await startAction('savePurchaseOrder',{action:'cancel',orderId:po.id,version:v,reason},'cancel',po.poNo);
  }
  async function recordReceipt(){
    if(busy||pendingAction||!canCreate||!receivingPO)return;
    const po=receivingPO,qtys=$state.snapshot(receiptQtys),v=versionOf(po);if(!v)return;
    if(!qtys.some(q=>Number.isSafeInteger(q)&&q>0)||qtys.some((q,i)=>!Number.isSafeInteger(q)||q<0||q>po.items[i].quantity-Number(po.items[i].receivedQty??0))){error='Received quantities must be whole positive numbers within pending quantity.';return;}
    await startAction('recordPurchaseOrderDelivery',{orderId:po.id,version:v,receivedDate:receiptDate,quantities:qtys,note:receiptNote.trim()},'delivery',po.poNo);
  }
  function openInvoiceConversion(po:PO){if(pendingAction||busy)return;invoicePO=po;invoiceLines=po.items.map(l=>({...l}));supplierInvoiceNo='';invoiceDate=new Date().toISOString().slice(0,10);dueDate=invoiceDate;taxType='same';acknowledgeVariance=false;varianceReason='';error='';notice='';}
  function closeInvoiceConversion(){if(pendingAction)return;invoicePO=null;invoiceLines=[];acknowledgeVariance=false;varianceReason='';}
  async function convertToInvoice(){
    if(busy||pendingAction||!canCreate||!invoicePO)return;
    const po=invoicePO,v=versionOf(po);if(!v)return;
    if(!supplierInvoiceNo.trim()||!invoiceDate){error='Enter supplier invoice number and date.';return;}
    if(invoiceQtyMismatch){error='Invoice quantities must match the reviewed PO.';return;}
    if(invoiceHasVariance&&(!acknowledgeVariance||varianceReason.trim().length<5)){error='Acknowledge the price/GST variance and enter a reason.';return;}
    await startAction('convertPurchaseOrderInvoice',{orderId:po.id,version:v,supplierInvoiceNo:supplierInvoiceNo.trim(),invoiceDate,dueDate:dueDate||invoiceDate,taxType,items:inputs(invoiceLines),acknowledgeVariance,varianceReason:varianceReason.trim()},'invoice',po.poNo);
  }
  function printRevision(po:PO,revision:any){
    const snapshot=revision?.after;
    if(!snapshot||!Array.isArray(snapshot.items)){error='This revision does not contain a printable saved snapshot.';return;}
    const w=window.open('','_blank','width=900,height=700');
    if(!w){error='Allow pop-ups to print the revised Purchase Order.';return;}
    const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]??ch));
    const money=(value:unknown)=>fmt(Number(value??0));
    const rows=snapshot.items.map((line:any,index:number)=>{const qty=Number(line.quantity??0),rate=Number(line.unitCost??0),gst=Number(line.gstRate??0);return `<tr><td>${index+1}</td><td>${esc(line.productName)}<br><small>${esc(line.sku)}</small></td><td>${esc(line.hsn)}</td><td>${qty} ${esc(line.unit)}</td><td>${money(rate)}</td><td>${gst}%</td><td>${money(qty*rate*(1+gst/100))}</td></tr>`;}).join('');
    const total=Number(snapshot.grandTotal??0);
    w.document.write(`<html><head><title>${esc(po.poNo)}-Revision-${esc(revision.revisionNo)}</title><style>body{font:13px Arial;padding:30px;color:#26352b}h1{font-size:22px}table{width:100%;border-collapse:collapse;margin-top:20px}th,td{border:1px solid #ccc;padding:9px;text-align:left}th{background:#f2f5f1}.total{text-align:right;margin-top:20px}small{color:#68756b}.revision{border:1px solid #b9cbbd;padding:12px;margin:16px 0;background:#f7faf7}.muted{color:#68756b}
/* v6.2.0 mobile purchase order ergonomics */
@media(max-width:650px){
  .head,.section-head{flex-direction:column;align-items:stretch;gap:9px}
  .head h1{font-size:20px}
  .toolbar{grid-template-columns:1fr;gap:8px}
  .toolbar input,.toolbar select{min-height:44px;font-size:14px}
  .form-grid,.receipt-panel .form-grid{grid-template-columns:1fr}
  .form-grid input,.form-grid select,.receipt-panel input,.notes textarea{min-height:44px;font-size:14px}
  .delivery-summary{grid-template-columns:1fr 1fr}
  .revision-grid{grid-template-columns:1fr}
  .table-wrap{max-width:100%;overflow-x:auto;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch}
  .table-wrap table{min-width:720px}
  .table-wrap td select{min-width:180px;min-height:42px}
  .table-wrap td input{min-height:42px}
  .totals{justify-content:space-between;gap:10px}
  .actions{flex-wrap:wrap}
  .actions button,.primary,.secondary,.text-action,.remove{min-height:44px}
}

</style></head><body><h1>WELLWITH STORE</h1><h2>PURCHASE ORDER — REVISED COPY</h2><p><b>${esc(po.poNo)}</b> · Revision ${esc(revision.revisionNo)} · Order date: ${esc(snapshot.orderDate)} · Expected: ${esc(snapshot.expectedDate||'Not specified')}</p><h3>Supplier: ${esc(po.supplierName)}</h3><p>GSTIN: ${esc(po.supplierGstin||'—')}</p><div class="revision"><b>REVISED DOCUMENT</b><p>Revision date: ${esc(revision.revisedAt)}</p><p>Amendment reason: ${esc(revision.reason)}</p></div><table><thead><tr><th>#</th><th>Product</th><th>HSN</th><th>Qty</th><th>Rate</th><th>GST</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table><div class="total"><p>Taxable value: ${money(snapshot.subtotal)}</p><p>GST: ${money(snapshot.taxTotal)}</p><h2>Total: ${money(total)}</h2></div><p>Notes: ${esc(snapshot.notes||'—')}</p><p class="muted"><b>Document control:</b> This printout represents the saved state of Revision ${esc(revision.revisionNo)}. It is not a supplier tax invoice. No stock or supplier payable is recorded by printing this document.</p><script>window.onload=()=>window.print()<\/script></body></html>`);
    w.document.close();
  }
  function purchaseOrderShareText(po:PO){
    const itemLines=po.items.map((line,index)=>`${index+1}. ${line.productName}${line.sku?` (${line.sku})`:''} — ${line.quantity} ${line.unit} × ${fmt(line.unitCost)} + ${line.gstRate}% GST = ${fmt(line.quantity*line.unitCost*(1+line.gstRate/100))}`).join('\n');
    return [`WELLWITH STORE — PURCHASE ORDER`,`PO: ${po.poNo}`,`Supplier: ${po.supplierName}`,`GSTIN: ${po.supplierGstin||'Not provided'}`,`Order date: ${po.orderDate}`,`Expected delivery: ${po.expectedDate||'Not specified'}`,`Status: ${po.status.toUpperCase()}`,'','ORDER ITEMS',itemLines,'',`Taxable value: ${fmt(po.subtotal)}`,`GST: ${fmt(po.taxTotal)}`,`Purchase Order total: ${fmt(po.grandTotal)}`,'',`Notes: ${po.notes||'—'}`,'','This is a Purchase Order, not a supplier tax invoice. Issuing or sharing this document does not record stock or supplier payable.'].join('\n');
  }
  function currentSupplierContact(po:PO){
    const current=suppliers.find(s=>s.id===po.supplierId);
    return {
      whatsapp:current?.whatsappNumber||current?.mobile||po.supplierWhatsApp||po.supplierMobile||'',
      email:current?.email||po.supplierEmail||'',
      contactPerson:current?.contactPerson||po.supplierContactPerson||'',
      address:[current?.address,current?.city,current?.state,current?.pincode].filter(Boolean).join(', ')||po.supplierAddress||''
    };
  }
  function shareWhatsApp(po:PO){
    const contact=currentSupplierContact(po);
    const number=contact.whatsapp.replace(/\D/g,'');
    const international=number.length===10?`91${number}`:number;
    const text=purchaseOrderShareText(po)+`\n\nContact: ${contact.contactPerson||'Supplier'}\nSupplier address: ${contact.address||'Not provided'}\nPlease confirm receipt and expected dispatch date.`;
    window.open(`https://wa.me/${international}?text=${encodeURIComponent(text)}`,'_blank','noopener,noreferrer');
  }
  function shareEmail(po:PO){
    const contact=currentSupplierContact(po);
    const subject=`Wellwith Purchase Order ${po.poNo}`;
    const body=purchaseOrderShareText(po)+`\n\nContact: ${contact.contactPerson||'Supplier'}\nSupplier address: ${contact.address||'Not provided'}\nPlease confirm receipt and expected dispatch date.`;
    window.location.href=`mailto:${encodeURIComponent(contact.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  function print(po:PO){const w=window.open('','_blank','width=900,height=700');if(!w){error='Allow pop-ups to print the Purchase Order.';return;}const rows=po.items.map((l,i)=>`<tr><td>${i+1}</td><td>${l.productName}<br><small>${l.sku}</small></td><td>${l.hsn}</td><td>${l.quantity} ${l.unit}</td><td>₹${l.unitCost.toFixed(2)}</td><td>${l.gstRate}%</td><td>₹${(l.quantity*l.unitCost*(1+l.gstRate/100)).toFixed(2)}</td></tr>`).join('');w.document.write(`<html><head><title>${po.poNo}</title><style>body{font:13px Arial;padding:30px;color:#26352b}h1{font-size:22px}table{width:100%;border-collapse:collapse;margin-top:20px}th,td{border:1px solid #ccc;padding:9px;text-align:left}th{background:#f2f5f1}.total{text-align:right;margin-top:20px}small{color:#68756b}</style></head><body><h1>WELLWITH STORE</h1><h2>PURCHASE ORDER</h2><p><b>${po.poNo}</b> · Order date: ${po.orderDate} · Expected: ${po.expectedDate||'Not specified'}</p><h3>Supplier: ${po.supplierName}</h3><p>GSTIN: ${po.supplierGstin||'—'}</p><table><thead><tr><th>#</th><th>Product</th><th>HSN</th><th>Qty</th><th>Rate</th><th>GST</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table><div class="total"><p>Taxable value: ₹${po.subtotal.toFixed(2)}</p><p>GST: ₹${po.taxTotal.toFixed(2)}</p><h2>Total: ₹${po.grandTotal.toFixed(2)}</h2></div><p>Notes: ${po.notes||'—'}</p><p><b>Terms:</b> This is a purchase order, not a supplier tax invoice. No stock or supplier payable is recorded by issuing this document.</p><script>window.onload=()=>window.print()<\/script></body></html>`);w.document.close();}
  import './PurchaseOrders.css';
</script>
<div class="purchase-orders-module">
{#if loading}<section class="panel">Loading Purchase Orders…</section>{:else if !allowed}<section class="panel error">{error||'Access denied.'}</section>{:else}
<header class="head"><div><p class="eyebrow">INVENTORY & SUPPLY</p><h1>Purchase Orders</h1><p class="muted">Create, issue and track supplier orders. Approval is not required.</p></div>{#if canCreate}<button class="primary" disabled={!!pendingAction||busy} onclick={()=>{showForm=true;error='';notice='';if(!lines.length)addLine();}}>+ Create Purchase Order</button>{/if}</header>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if recoveryBlocked}<div class="message error">New purchase order actions are blocked until saved recovery information can be reviewed.</div>{/if}
{#if pendingAction}<div class="message error">Action awaiting confirmation. Retry the same request; this tab retains it across refresh. <button class="primary" onclick={submitPendingAction} disabled={busy}>{busy?'Saving…':'Retry same action'}</button></div>{/if}
{#if showForm}<section class="panel" data-active-purchase-action="edit"><div class="section-head"><div><h2>{editingPO?`Amend ${editingPO.poNo}`:'New Purchase Order'}</h2><p class="muted">{editingPO?'Changes are saved as a numbered revision. Supplier, receipts and linked invoices are protected.':'Issuing an order does not create inventory or supplier payable.'}</p></div><button class="secondary" onclick={reset} disabled={!!pendingAction||busy}>Close</button></div><div class="form-grid"><label>Supplier *<select bind:value={supplierId}><option value="">Select supplier</option>{#each suppliers as s}<option value={s.id}>{s.name}</option>{/each}</select></label><label>Order date *<input type="date" bind:value={orderDate}/></label><label>Expected delivery<input type="date" bind:value={expectedDate}/></label></div>{#if supplier}<p class="muted">Supplier GSTIN: {supplier.gstin||'Not available'}</p>{/if}<div class="section-head line-head"><h3>Order items</h3><button class="secondary" onclick={addLine}>+ Add item</button></div><div class="table-wrap"><table><thead><tr><th>Product</th><th>Qty</th><th>Unit cost ₹</th><th>GST %</th><th>Line total</th><th></th></tr></thead><tbody>{#each lines as line,i}<tr><td><select value={line.productId} onchange={e=>chooseProduct(i,e.currentTarget.value)}><option value="">Select product</option>{#each products as p}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></td><td><input class="num" type="number" min="1" step="1" value={line.quantity} oninput={e=>changeLine(i,'quantity',e.currentTarget.value)}/></td><td><input class="num" type="number" min="0" step="0.01" value={line.unitCost} oninput={e=>changeLine(i,'unitCost',e.currentTarget.value)}/></td><td><input class="num" type="number" min="0" step="0.01" value={line.gstRate} oninput={e=>changeLine(i,'gstRate',e.currentTarget.value)}/></td><td>{fmt(line.quantity*line.unitCost*(1+line.gstRate/100))}</td><td><button class="remove" onclick={()=>lines=lines.filter((_,j)=>j!==i)}>Remove</button></td></tr>{/each}</tbody></table></div><label class="notes">Notes<textarea rows="2" bind:value={notes} placeholder="Delivery instructions, payment terms, etc."></textarea></label>{#if editingPO}<label class="notes">Reason for amendment *<textarea rows="2" bind:value={amendmentReason} placeholder="Explain what changed and why"></textarea></label>{/if}<div class="totals"><span>Taxable: <b>{fmt(subtotal)}</b></span><span>GST: <b>{fmt(taxTotal)}</b></span><span>Grand total: <b>{fmt(grandTotal)}</b></span></div><div class="actions">{#if editingPO}<button class="primary" onclick={()=>save(false)} disabled={busy||!!pendingAction||amendmentReason.trim().length<5}>{busy?'Saving…':'Save amendment & revision'}</button>{:else}<button class="secondary" onclick={()=>save(false)} disabled={busy||!!pendingAction}>{busy?'Saving…':'Save draft'}</button><button class="primary" onclick={()=>save(true)} disabled={busy||!!pendingAction}>{busy?'Saving…':'Issue Purchase Order'}</button>{/if}</div></section>{/if}
{#if receivingPO}<section class="panel receipt-panel" data-active-purchase-action="receipt"><div class="section-head"><div><h2>Record supplier delivery</h2><p class="muted">{receivingPO.poNo} · {receivingPO.supplierName}</p></div><button class="secondary" onclick={()=>receivingPO=null} disabled={!!pendingAction||busy}>Close</button></div><p class="muted">Enter quantities delivered in this shipment. This is delivery tracking only; stock is added later through Goods Receipt.</p><div class="table-wrap"><table><thead><tr><th>Product</th><th>Ordered</th><th>Previously received</th><th>Pending</th><th>Received now</th></tr></thead><tbody>{#each receivingPO.items as item,i}<tr><td>{item.productName}<small>{item.sku}</small></td><td>{item.quantity}</td><td>{Number(item.receivedQty??0)}</td><td>{item.quantity-Number(item.receivedQty??0)}</td><td><input class="num" type="number" min="0" max={item.quantity-Number(item.receivedQty??0)} step="1" bind:value={receiptQtys[i]}/></td></tr>{/each}</tbody></table></div><div class="form-grid"><label>Delivery date<input type="date" bind:value={receiptDate}/></label><label>Delivery note / LR no.<input bind:value={receiptNote} placeholder="Optional reference"/></label></div><div class="actions"><button class="primary" onclick={recordReceipt} disabled={busy||!!pendingAction}>{busy?'Saving…':'Record delivery'}</button></div></section>{/if}
{#if cancellingPO}<section class="panel receipt-panel cancel-panel" data-active-purchase-action="cancel"><div class="section-head"><div><h2>Cancel Purchase Order</h2><p class="muted">{cancellingPO.poNo} · {cancellingPO.supplierName}</p></div><button class="secondary" onclick={()=>cancellingPO=null} disabled={!!pendingAction||busy}>Keep order</button></div><p class="message error">Cancellation is available only for draft or issued orders with no recorded delivery and no linked supplier invoice. The order will remain in the register for audit.</p><label>Reason for cancellation *<textarea rows="3" bind:value={cancellationReason} placeholder="Enter why this order is being cancelled"></textarea></label><div class="actions"><button class="remove" onclick={cancelPurchaseOrder} disabled={busy||!!pendingAction||cancellationReason.trim().length<5}>{busy?'Cancelling…':'Confirm cancellation'}</button></div></section>{/if}
{#if revisionPO}<section class="panel receipt-panel" data-active-purchase-action="revision"><div class="section-head"><div><h2>Revision history · {revisionPO.poNo}</h2><p class="muted">Audit trail of saved Purchase Order amendments</p></div><button class="secondary" onclick={()=>revisionPO=null}>Close</button></div>{#each [...(revisionPO.revisionHistory??[])].reverse() as revision}<div class="revision-entry"><b>Revision {revision.revisionNo}</b><small>{revision.revisedAt} · User: {revision.revisedBy}</small><p>{revision.reason}</p><div class="actions"><button class="secondary" onclick={()=>printRevision(revisionPO!,revision)}>Print revision / Save PDF</button></div><div class="revision-grid"><div><b>Before</b><span>Expected: {revision.before?.expectedDate||'—'}</span><span>Total: {fmt(Number(revision.before?.grandTotal??0))}</span><span>Items: {revision.before?.items?.length??0}</span></div><div><b>After</b><span>Expected: {revision.after?.expectedDate||'—'}</span><span>Total: {fmt(Number(revision.after?.grandTotal??0))}</span><span>Items: {revision.after?.items?.length??0}</span></div></div></div>{/each}</section>{/if}{#if invoicePO}<section class="panel receipt-panel" data-active-purchase-action="invoice"><div class="section-head"><div><h2>Verify supplier invoice against PO</h2><p class="muted">{invoicePO.poNo} · {invoicePO.supplierName}</p></div><button class="secondary" onclick={closeInvoiceConversion} disabled={!!pendingAction||busy}>Close</button></div><p class="muted">Enter the actual values from the supplier tax invoice. Quantities must match this PO because one supplier invoice is currently linked per PO. Price and GST differences require an explicit reason.</p><div class="form-grid"><label>Supplier invoice number *<input bind:value={supplierInvoiceNo} placeholder="As printed on supplier invoice"/></label><label>Invoice date *<input type="date" bind:value={invoiceDate}/></label><label>Payment due date<input type="date" bind:value={dueDate}/></label><label>Tax treatment<select bind:value={taxType}><option value="same">Intra-state · CGST + SGST</option><option value="inter">Inter-state · IGST</option></select></label></div><div class="table-wrap"><table><thead><tr><th>Product</th><th>PO Qty</th><th>Invoice Qty</th><th>PO Rate</th><th>Invoice Rate</th><th>PO GST</th><th>Invoice GST</th></tr></thead><tbody>{#each invoiceLines as line,i}<tr><td>{line.productName}<small>{line.sku}</small></td><td>{invoicePO.items[i].quantity}</td><td><input class="num" type="number" min="1" step="1" value={line.quantity} oninput={e=>updateInvoiceLine(i,'quantity',e.currentTarget.value)}/></td><td>{fmt(invoicePO.items[i].unitCost)}</td><td><input class="num" type="number" min="0" step="0.01" value={line.unitCost} oninput={e=>updateInvoiceLine(i,'unitCost',e.currentTarget.value)}/></td><td>{invoicePO.items[i].gstRate}%</td><td><input class="num" type="number" min="0" step="0.01" value={line.gstRate} oninput={e=>updateInvoiceLine(i,'gstRate',e.currentTarget.value)}/></td></tr>{/each}</tbody></table></div>{#if invoiceQtyMismatch}<div class="message error">Quantity mismatch: one invoice per PO is supported in this release. Correct the quantities or resolve the PO split before proceeding.</div>{/if}{#if invoiceHasVariance}<div class="variance-box"><b>Price / GST variance detected</b><p class="muted">PO taxable: {fmt(invoicePO.subtotal)} · Invoice taxable: {fmt(invoiceSubtotal)} · PO total: {fmt(invoicePO.grandTotal)} · Invoice total: {fmt(invoiceGrandTotal)}</p><label>Variance reason *<textarea rows="2" bind:value={varianceReason} placeholder="e.g. supplier revised rate / approved price change"/></label><label class="checkline"><input type="checkbox" bind:checked={acknowledgeVariance}/> I checked the supplier invoice and accept these price/GST differences.</label></div>{:else}<p class="message success">No price or GST variance detected.</p>{/if}<div class="totals"><span>Taxable: <b>{fmt(invoiceSubtotal)}</b></span><span>GST: <b>{fmt(invoiceTaxTotal)}</b></span><span>Invoice total: <b>{fmt(invoiceGrandTotal)}</b></span></div><div class="actions"><button class="primary" onclick={convertToInvoice} disabled={busy||!!pendingAction||invoiceQtyMismatch}>{busy?'Creating…':'Confirm & create supplier invoice'}</button></div></section>{/if}
<section class="panel"><div class="delivery-summary"><div><small>Overdue open POs</small><b>{overdueOrders.length}</b><span>{overdueOrders.reduce((n,o)=>n+o.items.reduce((m,i)=>m+Math.max(0,Number(i.quantity)-Number(i.receivedQty??0)),0),0)} units pending</span></div><div><small>Due in next 7 days</small><b>{dueSoonOrders.length}</b><span>{dueSoonOrders.reduce((n,o)=>n+o.items.reduce((m,i)=>m+Math.max(0,Number(i.quantity)-Number(i.receivedQty??0)),0),0)} units pending</span></div><div><small>Open delivery units</small><b>{pendingDeliveryUnits}</b><span>Across issued orders</span></div></div><div class="toolbar"><input aria-label="Search purchase orders" bind:value={search} oninput={resetBrowse} placeholder="Search PO, supplier, product or SKU…"/><select aria-label="Filter PO status" bind:value={filter} onchange={resetBrowse}><option value="all">All statuses</option><option value="draft">Draft</option><option value="issued">Issued</option><option value="partially_received">Delivery tracked</option><option value="received">Delivery complete</option><option value="cancelled">Cancelled</option></select><select aria-label="Filter PO delivery" bind:value={deliveryFilter} onchange={resetBrowse}><option value="all">All delivery dates</option><option value="overdue">Overdue delivery</option><option value="due_soon">Due within 7 days</option><option value="no_date">Expected date not set</option></select></div><RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={(next)=>{page=next;expandedId='';}} label="purchase orders"/><div class="po-card-grid">{#each visibleOrders as po(po.id)}<article class="po-card" class:expanded={expandedId===po.id}><button type="button" class="po-card-summary" aria-expanded={expandedId===po.id} aria-label={`Details for ${po.poNo}`} onclick={()=>expandedId=expandedId===po.id?'':po.id}><div class="po-card-title"><strong>{po.poNo}</strong><small>{po.supplierName}</small><small>{po.orderDate} · {po.items.length} item{po.items.length===1?'':'s'}</small></div><div class="po-card-value"><b>{fmt(po.grandTotal)}</b><span class="status" class:issued={po.status==='issued'} class:received={po.status==='received'}>{po.status==='partially_received'?'delivery tracked':po.status==='received'?'delivery complete':po.status}</span><span class="po-card-chevron" aria-hidden="true">{expandedId===po.id?'−':'+'}</span></div></button><div class="po-delivery"><span>Expected: {po.expectedDate||'—'}{#if po.expectedDate&&['issued','partially_received'].includes(po.status)&&po.expectedDate<todayKey}<b class="late-label"> · Overdue</b>{:else if po.expectedDate&&['issued','partially_received'].includes(po.status)&&po.expectedDate<=nextSevenKey}<b class="soon-label"> · Due soon</b>{/if}</span><span>{po.items.reduce((n,i)=>n+Number(i.receivedQty??0),0)} / {po.items.reduce((n,i)=>n+Number(i.quantity),0)} units tracked</span></div>{#if expandedId===po.id}<div class="po-card-details"><dl><div><dt>GSTIN</dt><dd>{po.supplierGstin||'—'}</dd></div><div><dt>Supplier order notes</dt><dd>{po.notes||'—'}</dd></div></dl><div class="po-lines">{#each po.items as line}<div><span>{line.productName} · {line.sku}</span><strong>{line.quantity} {line.unit}</strong></div>{/each}</div><div class="row-actions">{#if po.status==='draft'&&canCreate}<button class="text-action" onclick={()=>issue(po)} disabled={busy||!!pendingAction}>Issue</button>{/if}{#if ['issued','partially_received'].includes(po.status)&&canCreate}<button class="text-action" onclick={()=>{openReceipt(po);scrollToAction('receipt');}} disabled={busy||!!pendingAction}>Record delivery</button>{/if}{#if ['issued','partially_received','received'].includes(po.status)&&!po.linkedPurchaseInvoiceId&&canCreate}<button class="text-action" onclick={()=>{openInvoiceConversion(po);scrollToAction('invoice');}} disabled={busy||!!pendingAction}>Create invoice</button>{/if}{#if ['draft','issued'].includes(po.status)&&!po.linkedPurchaseInvoiceId&&!po.items.some(i=>Number(i.receivedQty??0)>0)&&canCreate}<button class="text-action danger-action" onclick={()=>{openCancellation(po);scrollToAction('cancel');}} disabled={busy||!!pendingAction}>Cancel</button>{/if}{#if ['draft','issued'].includes(po.status)&&!po.linkedPurchaseInvoiceId&&!po.items.some(i=>Number(i.receivedQty??0)>0)&&canCreate}<button class="text-action" onclick={()=>{openAmendment(po);scrollToAction('edit');}} disabled={busy||!!pendingAction}>Amend</button>{/if}{#if (po.revisionHistory?.length??0)>0}<button class="text-action" onclick={()=>{openRevisionHistory(po);scrollToAction('revision');}}>History ({po.revisionHistory?.length})</button>{/if}{#if po.linkedPurchaseInvoiceId}<small>Invoice linked: {po.purchaseNo||po.linkedPurchaseInvoiceId}</small>{/if}<button class="text-action" title={currentSupplierContact(po).whatsapp?'Send to saved supplier WhatsApp':'No saved WhatsApp number; opens number entry'} onclick={()=>shareWhatsApp(po)}>WhatsApp</button><button class="text-action" title={currentSupplierContact(po).email||'No saved supplier email'} onclick={()=>shareEmail(po)}>Email</button><button class="text-action" onclick={()=>print(po)}>Print</button></div></div>{/if}</article>{/each}</div>{#if !filtered.length}<div class="empty">No Purchase Orders found.</div>{/if}<RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={(next)=>{page=next;expandedId='';}} label="purchase orders"/><p class="footer">Purchase Orders track supplier delivery only. Purchases & Goods Receipt reuses those delivery quantities and is the only workflow that posts physical stock.</p></section>
{/if}
</div>
