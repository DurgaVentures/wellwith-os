<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, runTransaction, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { classifyExistingBatchPair } from './goodsReceiptValidation';

  type ExhibitionOption = { id:string; eventName:string; city:string; status:string };
  type PurchaseLine = { productId?: string; productName?: string; sku?: string; hsn?: string; unit?: string; quantity?: number; unitCost?: number; gstRate?: number; taxableValue?: number; lineTotal?: number; purchaseOrderId?: string; purchaseOrderLineIndex?: number };
  type PurchaseInvoice = { id:string; purchaseOrderId:string; purchaseNo:string; supplierInvoiceNo:string; supplierId:string; supplierName:string; supplierGstin:string; invoiceDate:string; dueDate:string; status:string; paymentStatus:string; totalAmount:number; taxableTotal:number; taxType:string; cgstTotal:number; sgstTotal:number; igstTotal:number; paidAmount:number; balanceDue:number; purchaseReturnAmount:number; netBalanceDue:number; notes:string; items:PurchaseLine[] };
  type Product = { id:string; name:string; sku:string; unit:string; purchaseCost:number; batchTracking:boolean; expiryTracking:boolean; status:string };
  type Supplier = { id:string; name:string; gstin:string; paymentTermsDays:number; stateCode:string };
  type ManualInvoiceLine = { productId:string; productName:string; sku:string; hsn:string; unit:string; quantity:number; unitCost:number; gstRate:number };
  type Progress = { id:string; purchaseInvoiceId:string; purchaseNo:string; supplierId:string; supplierName:string; lineIndex:number; productId:string; orderedQty:number; receivedQty:number; lastReceiptId:string; lastReceiptQty:number };
  type Batch = { id:string; productId:string; batchNo:string };
  type Receipt = { id:string; receiptNo:string; purchaseNo:string; supplierName:string; productName:string; sku:string; batchNo:string; quantity:number; receivedDate:string; createdAt?:unknown };
  type LineRow = { key:string; invoice:PurchaseInvoice; item:PurchaseLine; lineIndex:number; ordered:number; received:number; pending:number; unitCost:number; product:Product|null; poId:string; poLineIndex:number; delivered:number; deliveryPending:number };

  const today = new Date().toISOString().slice(0,10);
  let invoices = $state<PurchaseInvoice[]>([]);
  let products = $state<Product[]>([]);
  let suppliers = $state<Supplier[]>([]);
  let canCreateInvoice = $state(false);
  let showManualInvoiceForm = $state(false);
  type ManualPayload={supplierId:string;supplierInvoiceNo:string;invoiceDate:string;dueDate:string;taxType:string;notes:string;items:{productId:string;quantity:number;unitCost:number;gstRate:number}[]};
  let manualPending=$state<{uid:string;payload:ManualPayload}|null>(null);
  type InvoiceMeta={supplierInvoiceNo:string;invoiceDate:string;dueDate:string;notes:string};
  type EditPayload={invoiceId:string;requestId:string;before:InvoiceMeta;metadata:InvoiceMeta;reason:string};
  let editPending=$state<{uid:string;payload:EditPayload}|null>(null);
  let manualSupplierId = $state('');
  let manualSupplierInvoiceNo = $state('');
  let manualInvoiceDate = $state(today);
  let manualDueDate = $state(today);
  let manualTaxType = $state('same');
  let manualNotes = $state('');
  let manualLines = $state<ManualInvoiceLine[]>([]);
  let progressRows = $state<Progress[]>([]);
  let poDeliveryRows = $state<any[]>([]);
  let poGoodsRows = $state<any[]>([]);
  let batches = $state<Batch[]>([]);
  let receipts = $state<Receipt[]>([]);
  let exhibitions = $state<ExhibitionOption[]>([]);
  let canReceiveStock = $state(false);
  let loading = $state(true);
  let authorized = $state(false);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let search = $state('');
  let statusFilter = $state('all');
  let invoiceSupplierFilter = $state('all');
  let invoicePaymentFilter = $state('all');
  let invoiceDateFrom = $state('');
  let invoiceDateTo = $state('');
  let invoiceSearch = $state('');
  let selectedKey = $state('');
  let selectedInvoiceId = $state('');
  let canMaintainInvoice = $state(false);
  let invoiceEditOpen = $state(false);
  let invoiceEditDraft = $state({ supplierInvoiceNo:'', invoiceDate:today, dueDate:today, notes:'', reason:'' });
  let invoiceCancelReason = $state('');
  let invoiceActionSaving = $state(false);
  let purchaseInvoiceAuditRows = $state<any[]>([]);
  let receiptDraft = $state({ batchNo:'', mfgDate:'', expiryDate:'', receivedDate:today, quantity:1, note:'', warehouseId:'store' });
  let selectedGrnInvoiceId = $state('');
  let grnSelectedKeys = $state<string[]>([]);
  let grnWarehouseId = $state('store');
  let grnReceivedDate = $state(today);
  let grnLineDrafts = $state<Record<string,{batchNo:string;mfgDate:string;expiryDate:string;quantity:number;note:string}>>({});
  const selectedGrnInvoice = $derived(invoices.find((inv:PurchaseInvoice)=>inv.id===selectedGrnInvoiceId)??null);

  const manualSupplier = $derived(suppliers.find((s:Supplier)=>s.id===manualSupplierId)??null);
  const manualTaxableTotal = $derived(manualLines.reduce((n:number,l:ManualInvoiceLine)=>n+Number(l.quantity||0)*Number(l.unitCost||0),0));
  const manualTaxTotal = $derived(manualLines.reduce((n:number,l:ManualInvoiceLine)=>n+Number(l.quantity||0)*Number(l.unitCost||0)*Number(l.gstRate||0)/100,0));
  const manualGrandTotal = $derived(manualTaxableTotal+manualTaxTotal);
  const progressMap = $derived(new Map<string, Progress>(progressRows.map((p:Progress)=>[`${p.purchaseInvoiceId}|${p.lineIndex}`,p] as [string, Progress])));
  const lineRows = $derived(invoices.reduce((rows:LineRow[], invoice:PurchaseInvoice):LineRow[]=>{
    invoice.items.forEach((item:PurchaseLine,lineIndex:number)=>{
      const p=progressMap.get(`${invoice.id}|${lineIndex}`);
      const product=products.find((x:Product)=>x.id===String(item.productId??''))??null;
      const ordered=Math.max(0,Number(item.quantity??0));
      const received=Math.max(0,Number(p?.receivedQty??0));
      const poId=String(item.purchaseOrderId??invoice.purchaseOrderId??'');
      const poLineIndex=Number.isInteger(Number(item.purchaseOrderLineIndex))?Number(item.purchaseOrderLineIndex):lineIndex;
      const delivery=poId?poDeliveryRows.find((x:any)=>x.id===`${poId}_${poLineIndex}`):null;
      const poGoods=poId?poGoodsRows.find((x:any)=>x.id===`${poId}_${poLineIndex}`):null;
      const delivered=poId?Math.max(0,Number(delivery?.receivedQty??0)):ordered;
      const deliveryPending=poId?Math.max(0,delivered-Math.max(received,Number(poGoods?.receivedQty??0))):Math.max(0,ordered-received);
      rows.push({key:`${invoice.id}|${lineIndex}`,invoice,item,lineIndex,ordered,received,pending:Math.max(0,ordered-received),unitCost:Number(item.unitCost??0),product,poId,poLineIndex,delivered,deliveryPending});
    });
    return rows;
  }, [] as LineRow[]));
  const selectedGrnInvoiceLines = $derived(selectedGrnInvoice ? lineRows.filter((r:LineRow)=>r.invoice.id===selectedGrnInvoice.id) : []);
  const selectedGrnLines = $derived(lineRows.filter((row:LineRow)=>grnSelectedKeys.includes(row.key)&&row.invoice.id===selectedGrnInvoiceId));
  const searchFiltered = $derived(lineRows.filter((row:LineRow)=>{
    const text=`${row.invoice.purchaseNo} ${row.invoice.supplierInvoiceNo} ${row.invoice.supplierName} ${row.item.productName??''} ${row.item.sku??''}`.toLowerCase();
    const matches=!search.trim()||text.includes(search.trim().toLowerCase());
    const state=row.pending<=0?'received':row.received>0?'partial':'pending';
    return matches&&(statusFilter==='all'||state===statusFilter);
  }));
  const invoiceSuppliers = $derived([...new Map(invoices.map((inv:PurchaseInvoice)=>[inv.supplierId||inv.supplierName,inv.supplierName])).entries()].map(([id,name])=>({id:String(id),name:String(name)})).sort((a,b)=>a.name.localeCompare(b.name)));
  const invoiceRegisterRows = $derived(invoices.filter((inv:PurchaseInvoice)=>{
    const q=invoiceSearch.trim().toLowerCase();
    const searchable=`${inv.purchaseNo} ${inv.supplierInvoiceNo} ${inv.supplierName} ${inv.supplierGstin}`.toLowerCase();
    const matchesSearch=!q||searchable.includes(q);
    const matchesSupplier=invoiceSupplierFilter==='all'||(inv.supplierId||inv.supplierName)===invoiceSupplierFilter;
    const matchesFrom=!invoiceDateFrom||inv.invoiceDate>=invoiceDateFrom;
    const matchesTo=!invoiceDateTo||inv.invoiceDate<=invoiceDateTo;
    const due=Math.max(0,Number(inv.netBalanceDue??inv.balanceDue??0));
    const payment=due<=0?'paid':Number(inv.paidAmount??0)>0?'partial':(inv.dueDate&&inv.dueDate<today)?'overdue':'unpaid';
    const matchesPayment=invoicePaymentFilter==='all'||payment===invoicePaymentFilter;
    return matchesSearch&&matchesSupplier&&matchesFrom&&matchesTo&&matchesPayment;
  }));
  const invoiceRegisterTotal = $derived(invoiceRegisterRows.reduce((n:number,inv:PurchaseInvoice)=>n+Number(inv.totalAmount??0),0));
  const invoiceRegisterDue = $derived(invoiceRegisterRows.reduce((n:number,inv:PurchaseInvoice)=>n+Math.max(0,Number(inv.netBalanceDue??inv.balanceDue??0)),0));
  function invoicePaymentLabel(inv:PurchaseInvoice){const due=Math.max(0,Number(inv.netBalanceDue??inv.balanceDue??0));return due<=0?'Paid':Number(inv.paidAmount??0)>0?'Part paid':(inv.dueDate&&inv.dueDate<today)?'Overdue':'Unpaid';}
  // Stable per-product batch key: concurrent receipts for the same physical batch contend on one document.
  function batchIdentity(productId:string,batchNo:string){
    const value=`${productId.trim()}|${batchNo.trim().toLowerCase()}`;
    let h1=0x811c9dc5,h2=0x9e3779b9;
    for(let i=0;i<value.length;i++){const c=value.charCodeAt(i);h1=Math.imul(h1^c,0x01000193);h2=Math.imul(h2^c,0x85ebca6b);}
    return `batch_${(h1>>>0).toString(16).padStart(8,'0')}${(h2>>>0).toString(16).padStart(8,'0')}`;
  }
  function csvCell(value:unknown){return `"${String(value??'').replace(/"/g,'""')}"`;}
  function exportInvoiceRegister(){
    const header=['Purchase No.','Supplier Invoice No.','Supplier','Supplier GSTIN','Invoice Date','Due Date','Payment Status','Invoice Value','Paid Amount','Purchase Returns','Outstanding'];
    const rows=invoiceRegisterRows.map((inv:PurchaseInvoice)=>[inv.purchaseNo,inv.supplierInvoiceNo,inv.supplierName,inv.supplierGstin,inv.invoiceDate,inv.dueDate,invoicePaymentLabel(inv),inv.totalAmount,inv.paidAmount,inv.purchaseReturnAmount,Math.max(0,Number(inv.netBalanceDue??inv.balanceDue??0))]);
    const csv=[header,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n');
    const blob=new Blob([`\uFEFF${csv}`],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`wellwith-purchase-invoice-register-${today}.csv`;a.click();URL.revokeObjectURL(url);
  }
  const stockLineRows = $derived(lineRows.filter((r:LineRow)=>Boolean(r.product)));
  const orderedUnits = $derived(stockLineRows.reduce((n:number,r:LineRow)=>n+r.ordered,0));
  const receivedUnits = $derived(stockLineRows.reduce((n:number,r:LineRow)=>n+r.received,0));
  const pendingUnits = $derived(Math.max(0,orderedUnits-receivedUnits));
  const selectedLine = $derived(lineRows.find((r:LineRow)=>r.key===selectedKey)??null);
  const selectedInvoice = $derived(invoices.find((inv:PurchaseInvoice)=>inv.id===selectedInvoiceId)??null);
  const selectedInvoiceLines = $derived(selectedInvoice ? lineRows.filter((r:LineRow)=>r.invoice.id===selectedInvoice.id) : []);
  const poLinkedLines = $derived(lineRows.filter((r:LineRow)=>Boolean(r.poId)));
  const poDeliveryVarianceLines = $derived(poLinkedLines.filter((r:LineRow)=>r.delivered!==r.ordered));
  const goodsReceiptVarianceLines = $derived(poLinkedLines.filter((r:LineRow)=>r.received!==r.delivered));
  const threeWayMatchedLines = $derived(poLinkedLines.filter((r:LineRow)=>r.ordered===r.delivered&&r.delivered===r.received).length);
  const completedInvoices = $derived(invoices.filter((inv:PurchaseInvoice)=>{
    const rows=lineRows.filter((r:LineRow)=>r.invoice.id===inv.id&&r.product);
    return rows.length>0&&rows.every((r:LineRow)=>r.pending<=0);
  }).length);
  const fmt=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number.isFinite(n)?n:0);
  const progressId=(invoiceId:string,lineIndex:number)=>`${invoiceId}_${lineIndex}`;

  function openManualInvoice(){
    if(manualPending){showManualInvoiceForm=true;return;}
    if(!canCreateInvoice){error='Only Owner, Manager or Inventory Manager can create supplier invoices.';return;}
    showManualInvoiceForm=true;manualSupplierId='';manualSupplierInvoiceNo='';manualInvoiceDate=today;manualDueDate=today;manualTaxType='same';manualNotes='';manualLines=[{productId:'',productName:'',sku:'',hsn:'',unit:'pcs',quantity:1,unitCost:0,gstRate:0}];error='';notice='';
  }
  function closeManualInvoice(){if(manualPending){error='Retry the previous unconfirmed invoice before closing.';return;}showManualInvoiceForm=false;manualLines=[];}
  function addManualInvoiceLine(){if(saving||manualPending)return;manualLines=[...manualLines,{productId:'',productName:'',sku:'',hsn:'',unit:'pcs',quantity:1,unitCost:0,gstRate:0}];}
  function chooseManualProduct(index:number,productId:string){if(saving||manualPending)return;const product=products.find((p:Product)=>p.id===productId);if(!product)return;manualLines=manualLines.map((line,i)=>i===index?{...line,productId:product.id,productName:product.name,sku:product.sku,hsn:'',unit:product.unit,unitCost:product.purchaseCost}:line);}
  function updateManualLine(index:number,key:'quantity'|'unitCost'|'gstRate',value:string){if(saving||manualPending)return;const number=Number(value);manualLines=manualLines.map((line,i)=>i===index?{...line,[key]:Number.isFinite(number)?number:0}:line);}
  function normalizeSupplierInvoiceNo(invoiceNo:string){return invoiceNo.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');}
  function manualInvoiceKey(supplierId:string,invoiceNo:string){let hash=2166136261;for(const ch of `${supplierId}|${normalizeSupplierInvoiceNo(invoiceNo)}`){hash^=ch.charCodeAt(0);hash=Math.imul(hash,16777619);}return `MAN-${(hash>>>0).toString(16).toUpperCase()}`;}
  async function saveManualInvoice(){
    if(!functions||!auth?.currentUser||!canCreateInvoice||saving)return;
    const supplier=manualSupplier,invoiceNo=manualSupplierInvoiceNo.trim(),operator=auth.currentUser.uid,prior=manualPending;
    if(prior&&prior.uid!==operator){manualPending=null;return;}
    if(!supplier){error='Select a supplier.';return;}
    if(!invoiceNo||!normalizeSupplierInvoiceNo(invoiceNo)){error='Enter a valid supplier invoice number.';return;}
    if(!manualInvoiceDate||manualDueDate&&manualDueDate<manualInvoiceDate){error='Check invoice and due dates.';return;}
    if(!manualLines.length||manualLines.some(l=>!l.productId||!Number.isInteger(Number(l.quantity))||Number(l.quantity)<=0||!Number.isFinite(Number(l.unitCost))||Number(l.unitCost)<0||!Number.isFinite(Number(l.gstRate))||Number(l.gstRate)<0||Number(l.gstRate)>100)){error='Choose a product and enter a whole-number quantity, non-negative cost and GST rate from 0% to 100% on every line.';return;}
    if(!prior&&invoices.some(i=>i.supplierId===supplier.id&&normalizeSupplierInvoiceNo(i.supplierInvoiceNo)===normalizeSupplierInvoiceNo(invoiceNo))){error='Possible duplicate: this supplier invoice number is already recorded.';return;}
    if(manualGrandTotal<=0){error='Invoice total must be greater than zero.';return;}
    const fresh:ManualPayload={supplierId:supplier.id,supplierInvoiceNo:invoiceNo,invoiceDate:manualInvoiceDate,dueDate:manualDueDate||manualInvoiceDate,taxType:manualTaxType,notes:manualNotes.trim(),items:manualLines.map(l=>({productId:l.productId,quantity:Number(l.quantity),unitCost:Number(l.unitCost),gstRate:Number(l.gstRate)}))};
    if(prior&&JSON.stringify(prior.payload)!==JSON.stringify(fresh)){error='Retry the previous unconfirmed invoice unchanged.';return;}
    const payload=prior?.payload??fresh;manualPending={uid:operator,payload};saving=true;error='';notice='';
    try{
      const result=await httpsCallable<ManualPayload,{saved:boolean;id:string;purchaseNo:string;replayed:boolean}>(functions,'recordManualPurchaseInvoice')(payload);
      if(!result.data.saved||!result.data.id)throw new Error('Invoice creation not confirmed.');
      manualPending=null;if(auth?.currentUser?.uid!==operator)return;
      notice='Supplier invoice '+result.data.purchaseNo+' recorded for '+supplier.name+'. Payable created; stock remains pending Goods Receipt.';
      closeManualInvoice();await load();
    }catch(e){const code=String((e as {code?:string})?.code??'');if(!prior&&/invalid-argument|permission-denied|unauthenticated|failed-precondition|already-exists/.test(code))manualPending=null;error=e instanceof Error?e.message:'Unable to save supplier invoice.';if(manualPending)error+=' Retry unchanged to avoid a duplicate payable.';}finally{saving=false;}
  }

  function receivedFor(invoiceId:string,lineIndex:number){return progressMap.get(`${invoiceId}|${lineIndex}`)?.receivedQty??0;}
  function statusFor(row:LineRow){return row.pending<=0?'Received':row.received>0?'Part received':'Pending';}
  function openGrn(row:LineRow){
    if(!canReceiveStock){error='Only Owner, Manager or Inventory Manager can record physical goods receipts.';return;}
    error='';notice='';selectedKey='';selectedGrnInvoiceId=row.invoice.id;grnWarehouseId='store';grnReceivedDate=today;
    const eligible=lineRows.filter((line:LineRow)=>line.invoice.id===row.invoice.id&&line.product&&(line.poId?line.deliveryPending>0:line.pending>0));
    grnSelectedKeys=eligible.map((line:LineRow)=>line.key);
    grnLineDrafts=Object.fromEntries(eligible.map((line:LineRow)=>[line.key,{batchNo:'',mfgDate:'',expiryDate:'',quantity:Math.max(1,line.poId?Math.min(line.pending,line.deliveryPending):line.pending),note:''}]));
  }
  function closeGrn(){selectedGrnInvoiceId='';grnSelectedKeys=[];grnLineDrafts={};}
  function toggleGrnLine(key:string,checked:boolean){grnSelectedKeys=checked?[...grnSelectedKeys,key]:grnSelectedKeys.filter(k=>k!==key);}
  function updateGrnDraft(key:string,field:'batchNo'|'mfgDate'|'expiryDate'|'quantity'|'note',value:string|number){grnLineDrafts={...grnLineDrafts,[key]:{...grnLineDrafts[key], [field]:value}};}
  function openInvoice(invoice:PurchaseInvoice){if(editPending){error='Retry the previous unconfirmed correction before switching invoice.';return;}selectedInvoiceId=invoice.id;selectedKey='';error='';notice='';}
  function closeInvoice(){if(editPending){error='Retry the previous unconfirmed invoice correction before closing.';return;}selectedInvoiceId='';invoiceEditOpen=false;}
  function startInvoiceEdit(){if(!selectedInvoice||!canMaintainInvoice||editPending)return;invoiceEditDraft={supplierInvoiceNo:selectedInvoice.supplierInvoiceNo,invoiceDate:selectedInvoice.invoiceDate||today,dueDate:selectedInvoice.dueDate||today,notes:selectedInvoice.notes||'',reason:''};invoiceEditOpen=true;}
  async function saveInvoiceEdit(){
    if(!selectedInvoice||!functions||!auth?.currentUser||!canMaintainInvoice||invoiceActionSaving)return;
    const operator=auth.currentUser.uid,invoice=selectedInvoice,prior=editPending;
    if(prior&&prior.uid!==operator){editPending=null;return;}
    const metadata={supplierInvoiceNo:invoiceEditDraft.supplierInvoiceNo.trim(),invoiceDate:invoiceEditDraft.invoiceDate,dueDate:invoiceEditDraft.dueDate,notes:invoiceEditDraft.notes.trim()},reason=invoiceEditDraft.reason.trim();
    if(!normalizeSupplierInvoiceNo(metadata.supplierInvoiceNo)||metadata.supplierInvoiceNo.length>120||!metadata.invoiceDate||!metadata.dueDate||metadata.dueDate<metadata.invoiceDate||metadata.notes.length>2000||reason.length<5||reason.length>500){error='Check invoice number, dates, notes and correction reason.';return;}
    if(prior&&(prior.payload.invoiceId!==invoice.id||JSON.stringify(prior.payload.metadata)!==JSON.stringify(metadata)||prior.payload.reason!==reason)){error='Retry the previous correction unchanged.';return;}
    const payload=prior?.payload??{invoiceId:invoice.id,requestId:crypto.randomUUID(),before:{supplierInvoiceNo:invoice.supplierInvoiceNo,invoiceDate:invoice.invoiceDate,dueDate:invoice.dueDate,notes:invoice.notes},metadata,reason};
    editPending={uid:operator,payload};invoiceActionSaving=true;error='';notice='';
    try{
      const result=await httpsCallable<EditPayload,{saved:boolean;auditId:string}>(functions,'editPurchaseInvoiceMetadata')(payload);
      if(!result.data.saved||!result.data.auditId)throw new Error('Invoice correction not confirmed.');
      editPending=null;if(auth?.currentUser?.uid!==operator)return;
      notice='Supplier invoice '+invoice.purchaseNo+' details updated. Financial values and line items were not changed.';invoiceEditOpen=false;await load();
    }catch(e){const code=String((e as {code?:string})?.code??'');if((!prior&&/invalid-argument|permission-denied|unauthenticated|already-exists/.test(code))||/failed-precondition/.test(code))editPending=null;error=e instanceof Error?e.message:'Unable to update supplier invoice.';if(editPending)error+=' Retry unchanged to prevent duplicate audit records.';}finally{invoiceActionSaving=false;}
  }
  function cancelSupplierInvoice(){error='Supplier invoice cancellation is unavailable in the Firebase Spark-compatible release. It remains protected until a trusted backend or equivalent secure workflow is available.';}

  function auditTimestamp(value:any){try{if(value&&typeof value.toDate==='function')return value.toDate().toLocaleString();if(value instanceof Date)return value.toLocaleString();if(typeof value==='string')return new Date(value).toLocaleString();}catch{}return 'Timestamp unavailable';}
  function auditValue(value:any){if(value===null||value===undefined||value==='')return '—';return String(value);}
  const selectedInvoiceAudit = $derived(purchaseInvoiceAuditRows.filter((row:any)=>row.purchaseInvoiceId===selectedInvoiceId).sort((a:any,b:any)=>{const at=a.changedAt?.toMillis?.()??new Date(a.changedAt??0).getTime();const bt=b.changedAt?.toMillis?.()??new Date(b.changedAt??0).getTime();return bt-at;}));

  async function load(){
    loading=true;error='';
    if(manualPending&&manualPending.uid!==auth?.currentUser?.uid)manualPending=null;
    if(editPending&&editPending.uid!==auth?.currentUser?.uid)editPending=null;
    if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to Purchases.';return;}
    try{
      const profile=await getDoc(doc(db!,'users',auth!.currentUser!.uid));
      if(!profile.exists()||!canAccessModule(profile.data().role, 'purchases')||profile.data().status!=='active')throw new Error('Your assigned role does not have access to this module.');
      authorized=true;
      canReceiveStock = ['super_admin', 'owner', 'manager', 'inventory_manager'].includes(String(profile.data().role));
      canCreateInvoice = canReceiveStock;
      canMaintainInvoice = ['super_admin', 'owner', 'manager', 'accounts'].includes(String(profile.data().role));
      const [invoiceSnap,productSnap,supplierSnap,progressSnap,batchSnap,receiptSnap,poDeliverySnap,poGoodsSnap,auditSnap,eventSnap]=await Promise.all([
        getDocs(collection(db!,'purchaseInvoices')),
        getDocs(collection(db!,'products')),
        getDocs(collection(db!,'suppliers')),
        getDocs(collection(db!,'purchaseReceiptProgress')),
        getDocs(collection(db!,'inventoryBatches')),
        getDocs(collection(db!,'purchaseGoodsReceipts')),
        getDocs(collection(db!,'purchaseOrderLineProgress')),
        getDocs(collection(db!,'purchaseOrderGoodsReceiptProgress')),
        getDocs(collection(db!,'purchaseInvoiceAudit')),
        getDocs(collection(db!,'exhibitionEvents'))
      ]);
      purchaseInvoiceAuditRows=auditSnap.docs.map(d=>({id:d.id,...d.data()}));
      exhibitions=eventSnap.docs.map(d=>({id:d.id,eventName:String(d.data().eventName??''),city:String(d.data().city??''),status:String(d.data().status??'')})).filter(e=>e.id&&e.eventName).sort((a,b)=>b.eventName.localeCompare(a.eventName));
      invoices=invoiceSnap.docs.map(d=>{const v=d.data();return{id:d.id,purchaseOrderId:String(v.purchaseOrderId??''),purchaseNo:String(v.purchaseNo??d.id),supplierInvoiceNo:String(v.supplierInvoiceNo??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),supplierGstin:String(v.supplierGstin??''),invoiceDate:String(v.invoiceDate??''),dueDate:String(v.dueDate??''),status:String(v.status??'active'),paymentStatus:String(v.paymentStatus??'unpaid'),totalAmount:Number(v.totalAmount??0),taxableTotal:Number(v.taxableTotal??0),taxType:String(v.taxType??''),cgstTotal:Number(v.cgstTotal??0),sgstTotal:Number(v.sgstTotal??0),igstTotal:Number(v.igstTotal??0),paidAmount:Number(v.paidAmount??0),balanceDue:Number(v.balanceDue??0),purchaseReturnAmount:Number(v.purchaseReturnAmount??0),netBalanceDue:Number(v.netBalanceDue??0),notes:String(v.notes??''),items:Array.isArray(v.items)?v.items as PurchaseLine[]:[]};}).filter(i=>i.status==='active').sort((a,b)=>b.invoiceDate.localeCompare(a.invoiceDate));
      products=productSnap.docs.map(d=>{const v=d.data();return{id:d.id,name:String(v.name??''),sku:String(v.sku??''),unit:String(v.unit??'pcs'),purchaseCost:Number(v.purchaseCost??0),batchTracking:v.batchTracking!==false,expiryTracking:v.expiryTracking===true,status:String(v.status??'active')};}).filter(p=>p.status==='active');
      suppliers=supplierSnap.docs.map(d=>{const v=d.data();return{id:d.id,name:String(v.name??v.supplierName??''),gstin:String(v.gstin??''),paymentTermsDays:Number(v.paymentTermsDays??0),stateCode:String(v.stateCode??'')};}).filter(s=>s.name&&String(supplierSnap.docs.find(d=>d.id===s.id)?.data().status??'active')==='active').sort((a,b)=>a.name.localeCompare(b.name));
      progressRows=progressSnap.docs.map(d=>{const v=d.data();return{id:d.id,purchaseInvoiceId:String(v.purchaseInvoiceId??''),purchaseNo:String(v.purchaseNo??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),lineIndex:Number(v.lineIndex??0),productId:String(v.productId??''),orderedQty:Number(v.orderedQty??0),receivedQty:Number(v.receivedQty??0),lastReceiptId:String(v.lastReceiptId??''),lastReceiptQty:Number(v.lastReceiptQty??0)};});
      poDeliveryRows=poDeliverySnap.docs.map(d=>({id:d.id,receivedQty:Number(d.data().receivedQty??0),purchaseOrderId:String(d.data().purchaseOrderId??''),lineIndex:Number(d.data().lineIndex??0)}));
      poGoodsRows=poGoodsSnap.docs.map(d=>({id:d.id,receivedQty:Number(d.data().receivedQty??0),purchaseOrderId:String(d.data().purchaseOrderId??''),lineIndex:Number(d.data().lineIndex??0)}));
      batches=batchSnap.docs.map(d=>({id:d.id,productId:String(d.data().productId??''),batchNo:String(d.data().batchNo??'')}));
      receipts=receiptSnap.docs.map(d=>{const v=d.data();return{id:d.id,receiptNo:String(v.receiptNo??d.id),purchaseNo:String(v.purchaseNo??''),supplierName:String(v.supplierName??''),productName:String(v.productName??''),sku:String(v.sku??''),batchNo:String(v.batchNo??''),quantity:Number(v.quantity??0),receivedDate:String(v.receivedDate??''),createdAt:v.createdAt};}).sort((a:Receipt,b:Receipt)=>b.receivedDate.localeCompare(a.receivedDate)).slice(0,100);
      if(selectedKey&&!lineRows.some((r:LineRow)=>r.key===selectedKey))selectedKey='';
    }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load purchases and goods receipts.';}
    finally{loading=false;}
  }

  async function postGrnLine(row:LineRow,draft:{batchNo:string;mfgDate:string;expiryDate:string;quantity:number;note:string},receivedDate:string,warehouseId:string,receiptNo:string,uid:string){
    const qty=Number(draft.quantity),batchNo=draft.batchNo.trim();
    if(!batchNo)throw new Error(`${row.item.productName}: manufacturer batch number is required.`);
    if(!Number.isInteger(qty)||qty<=0)throw new Error(`${row.item.productName}: receipt quantity must be a whole number greater than zero.`);
    if(qty>row.pending)throw new Error(`${row.item.productName}: only ${row.pending} units remain pending.`);
    if(row.poId&&qty>row.deliveryPending)throw new Error(`${row.item.productName}: only ${row.deliveryPending} delivered units are available for receipt.`);
    if(row.product?.expiryTracking&&!draft.expiryDate)throw new Error(`${row.item.productName}: expiry date is required.`);
    if(draft.mfgDate&&draft.expiryDate&&draft.expiryDate<draft.mfgDate)throw new Error(`${row.item.productName}: expiry date cannot be earlier than manufacturing date.`);
    if(draft.expiryDate&&draft.expiryDate<today)throw new Error(`${row.item.productName}: expired batches cannot be received into saleable stock.`);
    const invoiceRef=doc(db!,'purchaseInvoices',row.invoice.id),productRef=doc(db!,'products',String(row.item.productId));
    const progressRef=doc(db!,'purchaseReceiptProgress',progressId(row.invoice.id,row.lineIndex));
    const poProgressRef=row.poId?doc(db!,'purchaseOrderLineProgress',`${row.poId}_${row.poLineIndex}`):null;
    const poGoodsProgressRef=row.poId?doc(db!,'purchaseOrderGoodsReceiptProgress',`${row.poId}_${row.poLineIndex}`):null;
    const normalizedBatchNo=batchNo.toLowerCase(),batchRef=doc(db!,'inventoryBatches',batchIdentity(String(row.item.productId),batchNo));
    const posBatchRef=doc(db!,'posStockBatches',batchRef.id),movementRef=doc(collection(db!,'inventoryMovements')),receiptRef=doc(collection(db!,'purchaseGoodsReceipts'));
    let warehouseName='';
    await runTransaction(db!,async tx=>{
      const invoiceSnap=await tx.get(invoiceRef),productSnap=await tx.get(productRef),progressSnap=await tx.get(progressRef);
      const poProgressSnap=poProgressRef?await tx.get(poProgressRef):null,poGoodsSnap=poGoodsProgressRef?await tx.get(poGoodsProgressRef):null;
      const existingBatchSnap=await tx.get(batchRef),existingPosBatchSnap=await tx.get(posBatchRef);
      if(!invoiceSnap.exists())throw new Error('Purchase invoice no longer exists. Refresh and retry.');
      if(!productSnap.exists())throw new Error('The selected product no longer exists in Product Master.');
      const batchPairState=classifyExistingBatchPair(existingBatchSnap.exists(),existingPosBatchSnap.exists());
      if(batchPairState==='inconsistent')throw new Error(`${row.item.productName}: this batch exists in only one stock ledger (Inventory or POS). Reconcile the batch records before receiving more stock; no stock was changed.`);
      const existingBatch=existingBatchSnap.exists()?existingBatchSnap.data():null;
      const existingPosBatch=existingPosBatchSnap.exists()?existingPosBatchSnap.data():null;
      const invoice=invoiceSnap.data(),product=productSnap.data();
      if(String(invoice.status??'active')!=='active')throw new Error('Only active purchase invoices can receive goods.');
      const items=Array.isArray(invoice.items)?invoice.items as PurchaseLine[]:[];
      const line=items[row.lineIndex];
      if(row.poId&&String(invoice.purchaseOrderId??'')!==row.poId)throw new Error('Purchase Order link changed. Refresh and retry.');
      if(row.poId&&line&&line.purchaseOrderId&&String(line.purchaseOrderId)!==row.poId)throw new Error('Purchase Order line link changed. Refresh and retry.');
      if(!line||String(line.productId??'')!==String(row.item.productId))throw new Error('The purchase invoice line changed. Refresh and retry.');
      if(product.status==='inactive')throw new Error('This product is inactive in Product Master.');
      const ordered=Math.max(0,Number(line.quantity??0)),prior=progressSnap.exists()?Number(progressSnap.data().receivedQty??0):0,pending=Math.max(0,ordered-prior);
      if(qty>pending)throw new Error(`Only ${pending} units remain to be received. Refresh and retry.`);
      if(row.poId){
        if(!poProgressSnap?.exists())throw new Error('No supplier delivery has been recorded for this PO line. Record supplier delivery first.');
        const delivered=Number(poProgressSnap.data().receivedQty??0),alreadyPosted=poGoodsSnap?.exists()?Number(poGoodsSnap.data().receivedQty??0):prior,available=Math.max(0,delivered-alreadyPosted);
        if(delivered>ordered)throw new Error('Recorded supplier delivery exceeds the linked invoice quantity.');
        if(qty>available)throw new Error(`Only ${available} delivered units remain available for Goods Receipt. Refresh and retry.`);
      }
      if(product.expiryTracking===true&&!draft.expiryDate)throw new Error('Expiry date is required for this product.');
      const productName=String(product.name??line.productName??''),sku=String(product.sku??line.sku??''),unit=String(product.unit??line.unit??'pcs'),unitCost=Number(line.unitCost??product.purchaseCost??0);
      const supplierId=String(invoice.supplierId??''),supplierName=String(invoice.supplierName??''),purchaseNo=String(invoice.purchaseNo??row.invoice.purchaseNo),supplierInvoiceNo=String(invoice.supplierInvoiceNo??row.invoice.supplierInvoiceNo),totalReceived=prior+qty;
      if(!['store','online','exhibition'].includes(warehouseId))throw new Error('Select a valid destination warehouse.');
      const warehouseType=warehouseId,warehouseIdValue=warehouseId;
      warehouseName=warehouseType==='store'?'Store Warehouse':warehouseType==='online'?'Online Warehouse':'Exhibition Warehouse';
      const exhibitionFields=warehouseType==='exhibition'?{exhibitionId:'',exhibitionName:'Shared Exhibition Warehouse'}:{};
      const receiptPayload={receiptNo,purchaseOrderId:row.poId||'',purchaseOrderLineIndex:row.poLineIndex,purchaseInvoiceId:row.invoice.id,purchaseNo,supplierInvoiceNo,supplierId,supplierName,progressId:progressRef.id,lineIndex:row.lineIndex,productId:row.item.productId,productName,sku,batchId:batchRef.id,batchNo,mfgDate:draft.mfgDate,expiryDate:draft.expiryDate,receivedDate,quantity:qty,unit,unitCost,note:draft.note.trim(),warehouseId:warehouseIdValue,warehouseType,warehouseName,...exhibitionFields,createdAt:serverTimestamp(),createdBy:uid};
      if(batchPairState==='existing'){
        const existingWarehouseId=String(existingBatch?.warehouseId??existingPosBatch?.warehouseId??'');
        const existingExpiryDate=String(existingBatch?.expiryDate??existingPosBatch?.expiryDate??'');
        const existingMfgDate=String(existingBatch?.mfgDate??'');
        if(String(existingBatch?.productId??existingPosBatch?.productId??'')!==String(row.item.productId)||String(existingBatch?.normalizedBatchNo??existingPosBatch?.normalizedBatchNo??String(existingBatch?.batchNo??existingPosBatch?.batchNo??'').toLowerCase())!==normalizedBatchNo)throw new Error(`${row.item.productName}: existing batch identity does not match the selected product and manufacturer batch number.`);
        if(existingWarehouseId!==warehouseIdValue)throw new Error(`${row.item.productName}: this batch is already assigned to ${existingWarehouseId||'an unspecified warehouse'}. Receive it into the same warehouse or transfer stock separately.`);
        if(existingExpiryDate&&draft.expiryDate&&existingExpiryDate!==draft.expiryDate)throw new Error(`${row.item.productName}: expiry date does not match the existing batch. The existing batch expiry has been preserved.`);
        if(existingMfgDate&&draft.mfgDate&&existingMfgDate!==draft.mfgDate)throw new Error(`${row.item.productName}: manufacturing date does not match the existing batch. The existing batch details have been preserved.`);
        tx.update(batchRef,{quantityReceived:Number(existingBatch?.quantityReceived??existingBatch?.remainingQty??0)+qty,remainingQty:Number(existingBatch?.remainingQty??0)+qty,lastMovementId:movementRef.id,updatedAt:serverTimestamp(),updatedBy:uid});
        tx.update(posBatchRef,{remainingQty:Number(existingPosBatch?.remainingQty??0)+qty,status:'active',lastMovementId:movementRef.id,updatedAt:serverTimestamp()});
      }else{
        tx.set(batchRef,{productId:row.item.productId,productName,sku,initialMovementId:movementRef.id,batchNo,normalizedBatchNo,mfgDate:draft.mfgDate,expiryDate:draft.expiryDate,receivedDate,supplier:supplierName,supplierId,referenceNo:supplierInvoiceNo,quantityReceived:qty,remainingQty:qty,unitCost,status:'active',purchaseInvoiceId:row.invoice.id,purchaseNo,supplierInvoiceNo,goodsReceiptId:receiptRef.id,receiptNo,warehouseId:warehouseIdValue,warehouseType,warehouseName,...exhibitionFields,createdAt:serverTimestamp(),createdBy:uid,updatedAt:serverTimestamp(),updatedBy:uid});
        tx.set(posBatchRef,{productId:row.item.productId,productName,sku,batchNo,normalizedBatchNo,expiryDate:draft.expiryDate,receivedDate,remainingQty:qty,status:'active',warehouseId:warehouseIdValue,warehouseType,warehouseName,...exhibitionFields,lastMovementId:movementRef.id,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
      }
      tx.set(movementRef,{type:'purchase_inward',batchId:batchRef.id,productId:row.item.productId,productName,sku,batchNo,quantity:qty,unitCost,supplier:supplierName,supplierId,referenceNo:supplierInvoiceNo,purchaseInvoiceId:row.invoice.id,purchaseNo,goodsReceiptId:receiptRef.id,receiptNo,sourceType:'goods_receipt',sourceId:receiptRef.id,sourceDocumentNo:receiptNo,movementDate:receivedDate,note:`Goods received against ${supplierInvoiceNo||purchaseNo}`,warehouseId:warehouseIdValue,warehouseType,warehouseName,...exhibitionFields,createdAt:serverTimestamp(),createdBy:uid});
      tx.set(receiptRef,receiptPayload);
      tx.set(progressRef,{purchaseInvoiceId:row.invoice.id,purchaseNo,supplierId,supplierName,lineIndex:row.lineIndex,productId:row.item.productId,orderedQty:ordered,receivedQty:totalReceived,lastReceiptId:receiptRef.id,lastReceiptQty:qty,lastReceiptDate:receivedDate,updatedAt:serverTimestamp(),updatedBy:uid,...(!progressSnap.exists()?{createdAt:serverTimestamp(),createdBy:uid}:{})},{merge:true});
      if(row.poId&&poGoodsProgressRef){const poAlready=poGoodsSnap?.exists()?Number(poGoodsSnap.data().receivedQty??0):prior;tx.set(poGoodsProgressRef,{purchaseOrderId:row.poId,lineIndex:row.poLineIndex,poNo:String(invoice.purchaseNo??''),purchaseInvoiceId:row.invoice.id,productId:row.item.productId,receivedQty:poAlready+qty,lastReceiptId:receiptRef.id,lastReceiptQty:qty,updatedAt:serverTimestamp(),updatedBy:uid,...(!poGoodsSnap?.exists()?{createdAt:serverTimestamp(),createdBy:uid}:{})},{merge:true});}
    });
    return {qty,warehouseName,productName:row.item.productName||row.item.sku||'Product'};
  }
  async function receiveGoods(){
    if(!canReceiveStock){error='Your role cannot record physical goods receipts.';return;}
    error='';notice='';
    if(!db||!auth?.currentUser||!authorized||!selectedGrnInvoice||selectedGrnLines.length===0){error='Select at least one eligible product line for this GRN.';return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(grnReceivedDate)){error='Enter a valid GRN received date.';return;}
    if(selectedGrnLines.length>20){error='A GRN can contain at most 20 product lines. Split the delivery into separate GRNs.';return;}
    const lines=selectedGrnLines.map(row=>({row,draft:grnLineDrafts[row.key]}));
    for(const {row,draft} of lines){
      if(!draft){error=`Missing batch details for ${row.item.productName}.`;return;}
      const qty=Number(draft.quantity),batchNo=draft.batchNo.trim();
      if(!batchNo){error=`${row.item.productName}: manufacturer batch number is required.`;return;}
      if(!Number.isInteger(qty)||qty<=0||qty>row.pending||(row.poId&&qty>row.deliveryPending)){error=`${row.item.productName}: enter a valid quantity within the pending and delivered limits.`;return;}
      if(row.product?.expiryTracking&&!draft.expiryDate){error=`${row.item.productName}: expiry date is required.`;return;}
      if(draft.mfgDate&&draft.expiryDate&&draft.expiryDate<draft.mfgDate){error=`${row.item.productName}: expiry date cannot be earlier than manufacturing date.`;return;}
      if(draft.expiryDate&&draft.expiryDate<today){error=`${row.item.productName}: expired stock cannot be received.`;return;}
    }
    const batchKeys=lines.map(({row,draft})=>`${row.item.productId}| ${draft.batchNo.trim().toLowerCase()}`);
    if(new Set(batchKeys).size!==batchKeys.length){error='The same product batch number is entered more than once in this GRN.';return;}
    saving=true;
    const uid=auth!.currentUser!.uid,grnSeed=doc(collection(db!,'purchaseGoodsReceipts')),receiptNo=`GRN-${grnReceivedDate.replace(/-/g,'')}-${grnSeed.id.slice(0,6).toUpperCase()}`;
    const completed:string[]=[],failures:string[]=[];
    try{
      for(const {row,draft} of lines){
        try{const result=await postGrnLine(row,draft,grnReceivedDate,grnWarehouseId,receiptNo,uid);completed.push(`${result.productName}: ${result.qty}`);}
        catch(e){failures.push(`${row.item.productName}: ${e instanceof Error?e.message:'posting failed'}`);}
      }
      await load();
      if(failures.length){error=`GRN ${receiptNo} partially completed. Successfully posted: ${completed.length}/${lines.length} lines. Failed lines: ${failures.join(' | ')}. Refresh and retry only the outstanding lines; already posted batches are protected from duplicates.`;notice=completed.length?`GRN ${receiptNo}: ${completed.join(', ')} posted successfully.`:'';}
      else{notice=`GRN ${receiptNo} completed successfully. ${completed.length} product lines posted to ${grnWarehouseId==='store'?'Store Warehouse':grnWarehouseId==='online'?'Online Warehouse':'shared Exhibition Warehouse'}: ${completed.join(', ')}.`;closeGrn();}
    }catch(e){error=e instanceof Error?e.message:'Unable to complete Goods Receipt Note.';}
    finally{saving=false;}
  }

  // Start the initial Firestore load when Firebase resolves the signed-in user.
  // Without this subscription, the page remains on its initial loading state forever.
  if (auth) {
    observeComponentAuth(auth, () => {
      void load();
    });
  } else {
    loading = false;
    error = 'Firebase Authentication is not configured.';
  }
  import './Purchases.css';
</script>
<svelte:head><title>Purchases & Goods Receiving · WELLWITH OS</title></svelte:head>
<div class="purchases-module">
<div class="page-heading"><div><p class="eyebrow">INVENTORY & SUPPLY</p><h1>Purchases & Goods Receiving</h1><p class="muted">Match supplier delivery records and post physical stock once against supplier invoices.</p></div><button class="secondary" onclick={load} disabled={loading}>↻ Refresh</button></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<section class="panel empty">Loading purchase invoices and receipts…</section>{:else if !authorized}<section class="panel empty">Purchases access unavailable. Check your role assignment and Firestore permissions.</section>{:else}
<div class="stats"><div class="stat"><span>Supplier invoices</span><strong>{invoices.length}</strong></div><div class="stat"><span>Ordered units</span><strong>{orderedUnits.toLocaleString('en-IN')}</strong></div><div class="stat"><span>Received units</span><strong>{receivedUnits.toLocaleString('en-IN')}</strong></div><div class="stat"><span>Units pending receipt</span><strong>{pendingUnits.toLocaleString('en-IN')}</strong></div><div class="stat"><span>Fully received invoices</span><strong>{completedInvoices}</strong></div></div>
<section class="panel"><div class="section-head"><div><p class="eyebrow">THREE-WAY RECONCILIATION</p><h2>PO · Supplier Delivery · Goods Receipt</h2><p class="muted">Line-level comparison of ordered quantity, supplier-delivered quantity and stock actually received.</p></div></div><div class="stats"><div class="stat"><span>PO-linked lines</span><strong>{poLinkedLines.length}</strong></div><div class="stat"><span>Fully matched lines</span><strong>{threeWayMatchedLines}</strong></div><div class="stat"><span>Delivery vs PO differences</span><strong>{poDeliveryVarianceLines.length}</strong></div><div class="stat"><span>Goods receipt vs delivery differences</span><strong>{goodsReceiptVarianceLines.length}</strong></div></div>{#if poLinkedLines.length===0}<p class="empty-cell">No PO-linked invoice lines are available for three-way matching.</p>{:else}<div class="table-wrap"><table><thead><tr><th>Purchase / Supplier invoice</th><th>Product</th><th>PO qty</th><th>Delivered</th><th>Goods received</th><th>PO ↔ Delivery</th><th>Delivery ↔ GRN</th></tr></thead><tbody>{#each poLinkedLines as row (row.key)}<tr><td><b>{row.invoice.purchaseNo}</b><small>{row.invoice.supplierInvoiceNo}</small></td><td>{row.item.productName}<small>{row.item.sku}</small></td><td>{row.ordered}</td><td>{row.delivered}</td><td>{row.received}</td><td><span class="status" class:done={row.ordered===row.delivered}>{row.ordered===row.delivered?'Matched':row.delivered<row.ordered?'Short delivery':'Over delivery'}</span></td><td><span class="status" class:done={row.delivered===row.received}>{row.delivered===row.received?'Matched':row.received<row.delivered?'GRN pending':'GRN exceeds delivery'}</span></td></tr>{/each}</tbody></table></div>{/if}</section>
<section class="panel invoice-register">
 <div class="section-head"><div><p class="eyebrow">PURCHASES & PAYABLES</p><h2>Supplier Purchase Invoice Register</h2><p class="muted">Invoice-level view of recorded supplier invoices, payment position and outstanding balance.</p></div><div class="register-actions">{#if canCreateInvoice}<button class="primary" onclick={openManualInvoice}>＋ Manual invoice</button>{/if}<button class="secondary" onclick={exportInvoiceRegister} disabled={invoiceRegisterRows.length===0}>Export CSV</button></div></div>
 {#if showManualInvoiceForm}
 <div class="manual-invoice-form">
  <div class="section-head"><div><p class="eyebrow">DIRECT SUPPLIER BILL ENTRY</p><h3>New supplier purchase invoice</h3><p class="muted">For invoices received without a Purchase Order. Saving records the supplier payable only; physical stock must be received separately.</p></div><button class="text-action" onclick={closeManualInvoice}>Close</button></div>
  <div class="manual-invoice-grid">
   <label>Supplier *<select bind:value={manualSupplierId} disabled={saving||!!manualPending}><option value="">Select supplier</option>{#each suppliers as supplier}<option value={supplier.id}>{supplier.name}{supplier.gstin?` · ${supplier.gstin}`:''}</option>{/each}</select></label>
   <label>Supplier invoice number *<input bind:value={manualSupplierInvoiceNo} disabled={saving||!!manualPending} placeholder="As printed on supplier invoice"/></label>
   <label>Invoice date *<input type="date" bind:value={manualInvoiceDate} disabled={saving||!!manualPending}/></label>
   <label>Due date<input type="date" bind:value={manualDueDate} disabled={saving||!!manualPending}/></label>
   <label>Tax treatment<select bind:value={manualTaxType} disabled={saving||!!manualPending}><option value="same">Intra-state — CGST + SGST</option><option value="inter">Inter-state — IGST</option></select></label>
   <label class="wide">Notes<textarea bind:value={manualNotes} disabled={saving||!!manualPending} placeholder="Optional invoice notes"></textarea></label>
  </div>
  <div class="manual-lines-head"><h4>Invoice items</h4><button class="secondary" onclick={addManualInvoiceLine} disabled={saving||!!manualPending}>＋ Add line</button></div>
  <div class="manual-lines">{#each manualLines as line,i}<div class="manual-line" >
   <label class="product-field">Product *<select value={line.productId} disabled={saving||!!manualPending} onchange={(e:Event)=>chooseManualProduct(i,(e.currentTarget as HTMLSelectElement).value)}><option value="">Select product</option>{#each products as product}<option value={product.id}>{product.name}{product.sku?` · ${product.sku}`:''}</option>{/each}</select></label>
   <label>Qty<input type="number" min="1" step="1" value={line.quantity} disabled={saving||!!manualPending} oninput={(e:Event)=>updateManualLine(i,'quantity',(e.currentTarget as HTMLInputElement).value)}/></label>
   <label>Rate (₹)<input type="number" min="0" step="0.01" value={line.unitCost} disabled={saving||!!manualPending} oninput={(e:Event)=>updateManualLine(i,'unitCost',(e.currentTarget as HTMLInputElement).value)}/></label>
   <label>GST %<input type="number" min="0" max="100" step="0.01" value={line.gstRate} disabled={saving||!!manualPending} oninput={(e:Event)=>updateManualLine(i,'gstRate',(e.currentTarget as HTMLInputElement).value)}/></label>
   <div class="line-total"><span>Line total</span><b>{fmt(Number(line.quantity||0)*Number(line.unitCost||0)*(1+Number(line.gstRate||0)/100))}</b></div>
   <button class="remove-line" onclick={()=>manualLines=manualLines.filter((_,j)=>j!==i)} disabled={manualLines.length===1||saving||!!manualPending}>Remove</button>
  </div>{/each}</div>
  <div class="manual-total"><div><span>Taxable value</span><b>{fmt(manualTaxableTotal)}</b></div><div><span>GST</span><b>{fmt(manualTaxTotal)}</b></div><div><span>Invoice total</span><strong>{fmt(manualGrandTotal)}</strong></div></div>
  <div class="form-actions"><button class="secondary" onclick={closeManualInvoice} disabled={saving||!!manualPending}>Cancel</button><button class="primary" onclick={saveManualInvoice} disabled={saving}>{saving?'Saving…':'Save supplier invoice'}</button></div>
 </div>
 {/if}
 <div class="register-filters">
  <input bind:value={invoiceSearch} placeholder="Search purchase no., supplier invoice, supplier, GSTIN…" aria-label="Search purchase invoices" />
  <select bind:value={invoiceSupplierFilter} aria-label="Filter supplier"><option value="all">All suppliers</option>{#each invoiceSuppliers as supplier (supplier.id)}<option value={supplier.id}>{supplier.name}</option>{/each}</select>
  <select bind:value={invoicePaymentFilter} aria-label="Filter payment status"><option value="all">All payment statuses</option><option value="paid">Paid</option><option value="partial">Part paid</option><option value="unpaid">Unpaid</option><option value="overdue">Overdue</option></select>
  <label>Invoice from<input type="date" bind:value={invoiceDateFrom}/></label><label>Invoice to<input type="date" bind:value={invoiceDateTo}/></label>
  <button class="secondary" onclick={()=>{invoiceSearch='';invoiceSupplierFilter='all';invoicePaymentFilter='all';invoiceDateFrom='';invoiceDateTo='';}}>Clear filters</button>
 </div>
 <div class="register-summary"><div><span>Invoices shown</span><b>{invoiceRegisterRows.length} / {invoices.length}</b></div><div><span>Invoice value shown</span><b>{fmt(invoiceRegisterTotal)}</b></div><div><span>Outstanding shown</span><b>{fmt(invoiceRegisterDue)}</b></div></div>
 <div class="table-wrap"><table><thead><tr><th>Purchase / Supplier invoice</th><th>Supplier</th><th>Invoice date</th><th>Due date</th><th>Invoice value</th><th>Paid</th><th>Returns</th><th>Outstanding</th><th>Payment status</th><th></th></tr></thead><tbody>
 {#each invoiceRegisterRows as inv (inv.id)}<tr><td><b>{inv.purchaseNo}</b><small>{inv.supplierInvoiceNo||'Supplier invoice no. not entered'}</small></td><td>{inv.supplierName||'—'}<small>{inv.supplierGstin||'GSTIN not provided'}</small></td><td>{inv.invoiceDate||'—'}</td><td>{inv.dueDate||'—'}</td><td>{fmt(inv.totalAmount)}</td><td>{fmt(inv.paidAmount)}</td><td>{fmt(inv.purchaseReturnAmount)}</td><td><b class:pending={Number(inv.netBalanceDue??inv.balanceDue??0)>0}>{fmt(Math.max(0,Number(inv.netBalanceDue??inv.balanceDue??0)))}</b></td><td><span class="status" class:done={invoicePaymentLabel(inv)==='Paid'} class:partial={invoicePaymentLabel(inv)==='Part paid'} class:overdue={invoicePaymentLabel(inv)==='Overdue'}>{invoicePaymentLabel(inv)}</span></td><td><button class="text-action" onclick={()=>openInvoice(inv)}>Details</button></td></tr>{/each}
 {#if invoiceRegisterRows.length===0}<tr><td colspan="10" class="empty-cell">No supplier invoices match the selected filters.</td></tr>{/if}
 </tbody></table></div>
 <p class="footer-note">Outstanding uses the saved net balance due when available, falling back to balance due. This register is read-only; payment allocation and purchase-return posting remain in their existing workflows.</p>
</section>

{#if selectedInvoice}
 <section class="panel invoice-detail">
  <div class="section-head"><div><p class="eyebrow">PURCHASE INVOICE DETAILS</p><h2>{selectedInvoice.purchaseNo}</h2><p class="muted">Supplier invoice {selectedInvoice.supplierInvoiceNo || '—'} · Recorded {selectedInvoice.invoiceDate || '—'}</p></div><button class="secondary" onclick={closeInvoice}>Close details</button></div>
  {#if canMaintainInvoice && selectedInvoice.status==='active'}
   <div class="register-actions"><button class="secondary" onclick={startInvoiceEdit}>Edit invoice details</button><span class="hint">Cancellation is disabled on the Spark-compatible release to protect payment, return and stock records.</span></div>
  {/if}
  {#if invoiceEditOpen}
   <div class="manual-invoice-form"><h3>Edit supplier invoice metadata</h3><p class="hint">Only reference number, dates and notes can be edited. Invoice lines, tax, totals, payments and stock history remain unchanged.</p><div class="manual-invoice-grid"><label>Supplier invoice number<input bind:value={invoiceEditDraft.supplierInvoiceNo} disabled={invoiceActionSaving||!!editPending}/></label><label>Invoice date<input type="date" bind:value={invoiceEditDraft.invoiceDate} disabled={invoiceActionSaving||!!editPending}/></label><label>Due date<input type="date" bind:value={invoiceEditDraft.dueDate} disabled={invoiceActionSaving||!!editPending}/></label><label class="wide">Notes<textarea bind:value={invoiceEditDraft.notes} disabled={invoiceActionSaving||!!editPending}></textarea></label><label class="wide">Correction reason<input bind:value={invoiceEditDraft.reason} disabled={invoiceActionSaving||!!editPending} placeholder="Why are these details being corrected?"/></label></div><div class="form-actions"><button class="secondary" onclick={()=>invoiceEditOpen=false} disabled={invoiceActionSaving||!!editPending}>Discard</button><button class="primary" onclick={saveInvoiceEdit} disabled={invoiceActionSaving || invoiceEditDraft.reason.trim().length<5 || !invoiceEditDraft.supplierInvoiceNo.trim()}>Save correction</button></div></div>
  {/if}
  <div class="invoice-meta">
   <div><span>Supplier</span><b>{selectedInvoice.supplierName || '—'}</b></div>
   <div><span>Supplier GSTIN</span><b>{selectedInvoice.supplierGstin || 'Not provided'}</b></div>
   <div><span>Invoice date</span><b>{selectedInvoice.invoiceDate || '—'}</b></div>
   <div><span>Due date</span><b>{selectedInvoice.dueDate || '—'}</b></div>
   <div><span>Payment status</span><b class="status" class:done={selectedInvoice.paymentStatus==='paid'}>{selectedInvoice.paymentStatus}</b></div>
   <div><span>Tax type</span><b>{selectedInvoice.taxType || '—'}</b></div>
  </div>
  <h3 class="detail-subtitle">Invoice line items</h3>
  <div class="table-wrap"><table><thead><tr><th>Product / SKU</th><th>HSN</th><th>Qty</th><th>Unit cost</th><th>GST</th><th>Taxable value</th><th>Line total</th><th>Goods received</th></tr></thead><tbody>
   {#each selectedInvoiceLines as line (line.key)}
    <tr><td><b>{line.item.productName || 'Unmapped invoice line'}</b><small>{line.item.sku || 'No SKU'}</small></td><td>{line.item.hsn || '—'}</td><td>{line.ordered} {line.item.unit || 'units'}</td><td>{fmt(line.unitCost)}</td><td>{Number(line.item.gstRate??0)}%</td><td>{fmt(Number(line.item.taxableValue??line.ordered*line.unitCost))}</td><td>{fmt(Number(line.item.lineTotal??0))}</td><td>{line.received} received · {line.pending} pending</td></tr>
   {/each}
  </tbody></table></div>
  <div class="invoice-totals">
   <div><span>Taxable value</span><b>{fmt(selectedInvoice.taxableTotal)}</b></div>
   {#if selectedInvoice.igstTotal>0}<div><span>IGST</span><b>{fmt(selectedInvoice.igstTotal)}</b></div>{:else}<div><span>CGST</span><b>{fmt(selectedInvoice.cgstTotal)}</b></div><div><span>SGST</span><b>{fmt(selectedInvoice.sgstTotal)}</b></div>{/if}
   <div><span>Invoice total</span><b>{fmt(selectedInvoice.totalAmount)}</b></div>
   <div><span>Paid</span><b>{fmt(selectedInvoice.paidAmount)}</b></div>
   <div><span>Balance due</span><b>{fmt(selectedInvoice.balanceDue)}</b></div>
   <div><span>Purchase returns</span><b>{fmt(selectedInvoice.purchaseReturnAmount)}</b></div>
   <div class="net-due"><span>Net payable</span><b>{fmt(selectedInvoice.netBalanceDue)}</b></div>
  </div>
  {#if selectedInvoice.notes}<p class="footer-note"><b>Notes:</b> {selectedInvoice.notes}</p>{/if}
  <p class="hint">Original supplier bills must be retained in your approved external document archive. WELLWITH OS no longer uploads or stores invoice files.</p>
  <div class="invoice-audit-history">
   <div class="section-head"><div><h3 class="detail-subtitle">Invoice change history</h3><p class="muted">Read-only record of supplier invoice metadata corrections.</p></div><span class="status">{selectedInvoiceAudit.length} changes</span></div>
   {#if selectedInvoiceAudit.length===0}
    <p class="empty-cell">No recorded corrections for this invoice.</p>
   {:else}
    {#each selectedInvoiceAudit as entry (entry.id)}
     <article class="audit-entry">
      <div class="audit-entry-head"><b>{entry.action==='metadata_edit'?'Invoice details corrected':String(entry.action??'Invoice update')}</b><small>{auditTimestamp(entry.changedAt)}</small></div>
      <p><b>Reason:</b> {entry.reason||'—'} · <b>Changed by UID:</b> {entry.changedBy||'—'}</p>
      <div class="audit-diff-grid">
       <div><span>Field</span><b>Previous value</b><b>New value</b></div>
       {#each [{label:'Supplier invoice number',key:'supplierInvoiceNo'},{label:'Invoice date',key:'invoiceDate'},{label:'Due date',key:'dueDate'},{label:'Notes',key:'notes'}] as field}
        <div><span>{field.label}</span><small>{auditValue(entry.before?.[field.key])}</small><small>{auditValue(entry.after?.[field.key])}</small></div>
       {/each}
      </div>
     </article>
    {/each}
   {/if}
  </div>
 </section>
{/if}
{#if selectedGrnInvoice}
<section class="panel receipt-form">
 <div class="section-head"><div><p class="eyebrow">GOODS RECEIPT NOTE · MULTI-PRODUCT</p><h2>{selectedGrnInvoice.purchaseNo} · {selectedGrnInvoice.supplierInvoiceNo}</h2><p class="muted">{selectedGrnInvoice.supplierName} · Select product lines and enter batch-wise details.</p></div><button class="text-button" onclick={closeGrn}>Close</button></div>
 <div class="form-grid grn-header">
  <label>GRN received date *<input type="date" bind:value={grnReceivedDate}/></label>
  <label>Destination warehouse *<select bind:value={grnWarehouseId}><option value="store">Store Warehouse</option><option value="online">Online Warehouse</option><option value="exhibition">Exhibition Warehouse (shared across all events)</option></select></label>
  <div class="grn-selected-count"><b>{selectedGrnLines.length}</b><span>product lines selected</span></div>
 </div>
 <div class="table-wrap"><table class="grn-lines"><thead><tr><th>Include</th><th>Product</th><th>Pending / delivered</th><th>Batch number *</th><th>Qty *</th><th>Mfg date</th><th>Expiry date</th><th>Line note</th></tr></thead><tbody>
 {#each selectedGrnInvoiceLines as row (row.key)}
  {@const draft=grnLineDrafts[row.key]}
  <tr><td><input type="checkbox" checked={grnSelectedKeys.includes(row.key)} disabled={saving||(!row.product)||(row.poId?row.deliveryPending<=0:row.pending<=0)} onchange={(e)=>toggleGrnLine(row.key,e.currentTarget.checked)}/></td>
   <td><b>{row.item.productName||'Unmapped product'}</b><small>{row.item.sku||'No SKU'} · {row.product?.expiryTracking?'Expiry tracked':'Standard batch'}</small></td>
   <td>{row.poId?row.deliveryPending:row.pending} / {row.pending}</td>
   <td><input value={draft?.batchNo??''} disabled={!grnSelectedKeys.includes(row.key)||saving} placeholder="Batch no." oninput={(e)=>updateGrnDraft(row.key,'batchNo',e.currentTarget.value)}/></td>
   <td><input type="number" min="1" max={row.poId?Math.min(row.pending,row.deliveryPending):row.pending} step="1" value={draft?.quantity??1} disabled={!grnSelectedKeys.includes(row.key)||saving} oninput={(e)=>updateGrnDraft(row.key,'quantity',Number(e.currentTarget.value))}/></td>
   <td><input type="date" value={draft?.mfgDate??''} disabled={!grnSelectedKeys.includes(row.key)||saving} oninput={(e)=>updateGrnDraft(row.key,'mfgDate',e.currentTarget.value)}/></td>
   <td><input type="date" value={draft?.expiryDate??''} disabled={!grnSelectedKeys.includes(row.key)||saving} oninput={(e)=>updateGrnDraft(row.key,'expiryDate',e.currentTarget.value)}/></td>
   <td><input value={draft?.note??''} disabled={!grnSelectedKeys.includes(row.key)||saving} placeholder="Optional" oninput={(e)=>updateGrnDraft(row.key,'note',e.currentTarget.value)}/></td>
  </tr>
 {/each}
 {#if selectedGrnInvoiceLines.length===0}<tr><td colspan="8" class="empty-cell">No product lines found for this invoice.</td></tr>{/if}
 </tbody></table></div>
 <p class="hint">All selected product lines share one GRN number, received date and destination warehouse. Each product keeps its own batch, expiry and quantity. Stock is committed line-by-line in separate secure transactions; if a line fails, successful lines remain recorded and only outstanding lines can be retried. Maximum 20 lines per GRN.</p>
 <div class="actions"><button class="secondary" onclick={closeGrn} disabled={saving}>Cancel</button><button class="primary" onclick={receiveGoods} disabled={saving||selectedGrnLines.length===0}>{saving?'Posting GRN lines…':`Confirm GRN · ${selectedGrnLines.length} lines`}</button></div>
</section>
{/if}
<section class="panel"><div class="toolbar"><input bind:value={search} placeholder="Search purchase no., supplier, product, SKU…"/><select bind:value={statusFilter}><option value="all">All receipt statuses</option><option value="pending">Pending</option><option value="partial">Part received</option><option value="received">Received</option></select></div>
<div class="table-wrap"><table><thead><tr><th>Purchase / Supplier invoice</th><th>Supplier</th><th>Product</th><th>Ordered</th><th>In stock / delivered</th><th>Available to receive</th><th>Unit cost</th><th>Status</th><th></th></tr></thead><tbody>
{#each searchFiltered as row (row.key)}<tr><td><button class="invoice-link" onclick={()=>openInvoice(row.invoice)} title="Open purchase invoice details">{row.invoice.purchaseNo}</button><small>{row.invoice.supplierInvoiceNo} · {row.invoice.invoiceDate}</small></td><td>{row.invoice.supplierName}</td><td><b>{row.item.productName||'Unmapped invoice line'}</b><small>{row.item.sku||'No SKU'}</small></td><td>{row.ordered}</td><td>{row.received}<small>{row.poId?`${row.delivered} delivered`:'Invoice-only'}</small></td><td><b class:pending={row.pending>0}>{row.poId?row.deliveryPending:row.pending}</b></td><td>{fmt(row.unitCost)}</td><td><span class="status" class:done={row.pending<=0} class:partial={row.received>0&&row.pending>0}>{statusFor(row)}</span></td><td>{#if row.pending>0&&row.product&&canReceiveStock}<button class="text-action" onclick={()=>openGrn(row)}>Create GRN</button>{:else if row.pending>0&&row.product}<span class="hint">Inventory team receives</span>{:else if !row.product}<span class="hint">No product link</span>{:else}<span class="hint">Complete</span>{/if}</td></tr>{/each}
{#if searchFiltered.length===0}<tr><td colspan="9" class="empty-cell">No purchase invoice lines match the selected filter.</td></tr>{/if}
</tbody></table></div><p class="footer-note">For PO-linked invoices, supplier delivery is recorded once in Purchase Orders and reused here. A multi-product GRN groups selected lines under one receipt number and warehouse; each line creates its own Inventory batch and purchase_inward movement. Supplier payable is not changed by physical stock receipt.</p></section>
<section class="panel"><div class="section-head"><div><h2>Recent goods receipts</h2><p class="muted">Latest 100 receipts across suppliers.</p></div></div><div class="table-wrap"><table><thead><tr><th>Receipt no.</th><th>Date</th><th>Purchase no.</th><th>Supplier</th><th>Product / SKU</th><th>Batch</th><th>Qty</th></tr></thead><tbody>{#each receipts as r (r.id)}<tr><td><b>{r.receiptNo}</b></td><td>{r.receivedDate}</td><td>{r.purchaseNo}</td><td>{r.supplierName}</td><td>{r.productName}<small>{r.sku}</small></td><td>{r.batchNo}</td><td>{r.quantity}</td></tr>{/each}{#if receipts.length===0}<tr><td colspan="7" class="empty-cell">No goods receipts recorded yet.</td></tr>{/if}</tbody></table></div></section>
{/if}
</div>
