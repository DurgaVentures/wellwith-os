<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, runTransaction, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { hasExistingBatchRecord } from './goodsReceiptValidation';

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
    if(!canCreateInvoice){error='Only Owner, Manager or Inventory Manager can create supplier invoices.';return;}
    showManualInvoiceForm=true;manualSupplierId='';manualSupplierInvoiceNo='';manualInvoiceDate=today;manualDueDate=today;manualTaxType='same';manualNotes='';manualLines=[{productId:'',productName:'',sku:'',hsn:'',unit:'pcs',quantity:1,unitCost:0,gstRate:0}];error='';notice='';
  }
  function closeManualInvoice(){showManualInvoiceForm=false;manualLines=[];}
  function addManualInvoiceLine(){manualLines=[...manualLines,{productId:'',productName:'',sku:'',hsn:'',unit:'pcs',quantity:1,unitCost:0,gstRate:0}];}
  function chooseManualProduct(index:number,productId:string){const product=products.find((p:Product)=>p.id===productId);if(!product)return;manualLines=manualLines.map((line,i)=>i===index?{...line,productId:product.id,productName:product.name,sku:product.sku,hsn:'',unit:product.unit,unitCost:product.purchaseCost}:line);}
  function updateManualLine(index:number,key:'quantity'|'unitCost'|'gstRate',value:string){const number=Number(value);manualLines=manualLines.map((line,i)=>i===index?{...line,[key]:Number.isFinite(number)?number:0}:line);}
  function normalizeSupplierInvoiceNo(invoiceNo:string){return invoiceNo.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');}
  function manualInvoiceKey(supplierId:string,invoiceNo:string){let hash=2166136261;for(const ch of `${supplierId}|${normalizeSupplierInvoiceNo(invoiceNo)}`){hash^=ch.charCodeAt(0);hash=Math.imul(hash,16777619);}return `MAN-${(hash>>>0).toString(16).toUpperCase()}`;}
  async function saveManualInvoice(){
    if(!db||!auth?.currentUser||!canCreateInvoice)return;
    const supplier=manualSupplier;const invoiceNo=manualSupplierInvoiceNo.trim();
    if(!supplier){error='Select a supplier.';return;}
    if(!invoiceNo){error='Enter the supplier invoice number exactly as printed.';return;}
    if(!manualInvoiceDate){error='Invoice date is required.';return;}
    if(manualDueDate&&manualDueDate<manualInvoiceDate){error='Due date cannot be earlier than invoice date.';return;}
    if(!manualLines.length||manualLines.some(l=>!l.productId||!Number.isInteger(Number(l.quantity))||Number(l.quantity)<=0||!Number.isFinite(Number(l.unitCost))||Number(l.unitCost)<0||!Number.isFinite(Number(l.gstRate))||Number(l.gstRate)<0||Number(l.gstRate)>100)){error='Choose a product and enter a whole-number quantity, non-negative cost and GST rate from 0% to 100% on every line.';return;}
    const normalized=normalizeSupplierInvoiceNo(invoiceNo);
    if(!normalized){error='Enter a valid supplier invoice number containing letters or numbers.';return;}
    if(invoices.some(i=>i.supplierId===supplier.id&&normalizeSupplierInvoiceNo(i.supplierInvoiceNo)===normalized)){error='Possible duplicate: this supplier invoice number is already recorded for this supplier. Formatting differences such as spaces, slashes and hyphens are ignored.';return;}
    if(manualGrandTotal<=0){error='Invoice total must be greater than zero.';return;}
    const key=manualInvoiceKey(supplier.id,invoiceNo);const invoiceRef=doc(db!,'purchaseInvoices',key);const uid=auth!.currentUser!.uid;
    const cleanLines=manualLines.map(l=>{const quantity=Number(l.quantity),unitCost=Number(l.unitCost),gstRate=Number(l.gstRate),taxableValue=Math.round(quantity*unitCost*100)/100,taxAmount=Math.round((taxableValue*gstRate/100)*100)/100;return{productId:l.productId,productName:l.productName,sku:l.sku,hsn:l.hsn,unit:l.unit,quantity,unitCost,gstRate,taxableValue,taxAmount,lineTotal:Math.round((taxableValue+taxAmount)*100)/100};});
    const taxableTotal=Math.round(cleanLines.reduce((n,l)=>n+l.taxableValue,0)*100)/100;const taxTotal=Math.round(cleanLines.reduce((n,l)=>n+l.taxAmount,0)*100)/100;const cgstTotal=manualTaxType==='same'?Math.round(taxTotal/2*100)/100:0;const sgstTotal=manualTaxType==='same'?Math.round((taxTotal-cgstTotal)*100)/100:0;const igstTotal=manualTaxType==='inter'?taxTotal:0;const totalAmount=Math.round((taxableTotal+taxTotal)*100)/100;const purchaseNo=`PUR-${manualInvoiceDate.replace(/-/g,'')}-${key.slice(-6)}`;
    saving=true;error='';notice='';let invoiceCreated=false;
    try{
      await runTransaction(db!,async tx=>{const existing=await tx.get(invoiceRef);if(existing.exists())throw new Error('This supplier invoice number is already recorded. Refresh the register before retrying.');tx.set(invoiceRef,{purchaseNo,supplierInvoiceNo:invoiceNo,supplierId:supplier.id,supplierName:supplier.name,supplierGstin:supplier.gstin,invoiceDate:manualInvoiceDate,dueDate:manualDueDate||manualInvoiceDate,status:'active',paymentStatus:'unpaid',totalAmount,taxableTotal,taxType:manualTaxType,cgstTotal,sgstTotal,igstTotal,items:cleanLines,paidAmount:0,balanceDue:totalAmount,purchaseReturnAmount:0,netBalanceDue:totalAmount,notes:manualNotes.trim(),purchaseOrderId:'',invoiceSource:'manual',attachments:[],createdAt:serverTimestamp(),createdBy:uid,updatedAt:serverTimestamp(),updatedBy:uid});});invoiceCreated=true;
      notice=`Supplier invoice ${purchaseNo} recorded for ${supplier.name}. Payable created; stock remains pending Goods Receipt.`;closeManualInvoice();await load();
    }catch(e){const reason=e instanceof Error?e.message:'Unable to save supplier invoice.';if(invoiceCreated)closeManualInvoice();error=invoiceCreated?`Invoice ${purchaseNo} was saved, but a follow-up operation failed: ${reason}`:reason;if(invoiceCreated)await load();}finally{saving=false;}
  }

  function receivedFor(invoiceId:string,lineIndex:number){return progressMap.get(`${invoiceId}|${lineIndex}`)?.receivedQty??0;}
  function statusFor(row:LineRow){return row.pending<=0?'Received':row.received>0?'Part received':'Pending';}
  function openReceipt(row:LineRow){
    if(!canReceiveStock){error='Only Owner, Manager or Inventory Manager can record physical goods receipts.';return;}
    error='';notice='';selectedKey=row.key;
    receiptDraft={batchNo:'',mfgDate:'',expiryDate:'',receivedDate:today,quantity:Math.max(1,row.poId?Math.min(row.pending,row.deliveryPending):row.pending),note:'',warehouseId:'store'};
  }
  function closeReceipt(){selectedKey='';}
  function openInvoice(invoice:PurchaseInvoice){selectedInvoiceId=invoice.id;selectedKey='';error='';notice='';}
  function closeInvoice(){selectedInvoiceId='';invoiceEditOpen=false;}
  function startInvoiceEdit(){if(!selectedInvoice||!canMaintainInvoice)return;invoiceEditDraft={supplierInvoiceNo:selectedInvoice.supplierInvoiceNo,invoiceDate:selectedInvoice.invoiceDate||today,dueDate:selectedInvoice.dueDate||today,notes:selectedInvoice.notes||'',reason:''};invoiceEditOpen=true;}
  async function saveInvoiceEdit(){
    if(!selectedInvoice||!db||!auth?.currentUser)return;
    const uid=auth!.currentUser!.uid;
    const supplierInvoiceNo=invoiceEditDraft.supplierInvoiceNo.trim();
    const invoiceDate=invoiceEditDraft.invoiceDate;
    const dueDate=invoiceEditDraft.dueDate;
    const notes=invoiceEditDraft.notes.trim();
    const reason=invoiceEditDraft.reason.trim();
    if(!supplierInvoiceNo||supplierInvoiceNo.length>120){error='Enter a supplier invoice number (maximum 120 characters).';return;}
    const normalizedInvoiceNo=normalizeSupplierInvoiceNo(supplierInvoiceNo);
    if(!normalizedInvoiceNo){error='Enter a valid supplier invoice number containing letters or numbers.';return;}
    if(invoices.some(inv=>inv.id!==selectedInvoice.id&&inv.supplierId===selectedInvoice.supplierId&&normalizeSupplierInvoiceNo(inv.supplierInvoiceNo)===normalizedInvoiceNo)){error='Duplicate supplier invoice number: this supplier already has another invoice with the same number. Formatting differences such as spaces, slashes and hyphens are ignored.';return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)||!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)){error='Enter valid invoice and due dates.';return;}
    if(reason.length<5||reason.length>500){error='Enter a correction reason between 5 and 500 characters.';return;}
    if(notes.length>2000){error='Notes cannot exceed 2,000 characters.';return;}
    invoiceActionSaving=true;error='';notice='';
    try{
      const invoiceRef=doc(db!,'purchaseInvoices',selectedInvoice.id);
      const auditRef=doc(collection(db!,'purchaseInvoiceAudit'));
      const batch=writeBatch(db);
      const before={supplierInvoiceNo:selectedInvoice.supplierInvoiceNo,invoiceDate:selectedInvoice.invoiceDate,dueDate:selectedInvoice.dueDate,notes:selectedInvoice.notes};
      const after={supplierInvoiceNo,invoiceDate,dueDate,notes};
      batch.update(invoiceRef,{...after,lastEditAuditId:auditRef.id,lastEditReason:reason,lastEditedAt:serverTimestamp(),lastEditedBy:uid,updatedAt:serverTimestamp(),updatedBy:uid});
      batch.set(auditRef,{purchaseInvoiceId:selectedInvoice.id,purchaseNo:selectedInvoice.purchaseNo,action:'metadata_edit',before,after,reason,changedBy:uid,changedAt:serverTimestamp()});
      await batch.commit();
      notice=`Supplier invoice ${selectedInvoice.purchaseNo} details updated. Financial values and line items were not changed.`;
      invoiceEditOpen=false;await load();
    }catch(e){error=e instanceof Error?e.message:'Unable to update supplier invoice. Check Firestore rules and retry.';}
    finally{invoiceActionSaving=false;}
  }
  function cancelSupplierInvoice(){error='Supplier invoice cancellation is unavailable in the Firebase Spark-compatible release. It remains protected until a trusted backend or equivalent secure workflow is available.';}

  function auditTimestamp(value:any){try{if(value&&typeof value.toDate==='function')return value.toDate().toLocaleString();if(value instanceof Date)return value.toLocaleString();if(typeof value==='string')return new Date(value).toLocaleString();}catch{}return 'Timestamp unavailable';}
  function auditValue(value:any){if(value===null||value===undefined||value==='')return '—';return String(value);}
  const selectedInvoiceAudit = $derived(purchaseInvoiceAuditRows.filter((row:any)=>row.purchaseInvoiceId===selectedInvoiceId).sort((a:any,b:any)=>{const at=a.changedAt?.toMillis?.()??new Date(a.changedAt??0).getTime();const bt=b.changedAt?.toMillis?.()??new Date(b.changedAt??0).getTime();return bt-at;}));

  async function load(){
    loading=true;error='';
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

  async function receiveGoods(){
    if(!canReceiveStock){error='Your role cannot record physical goods receipts.';return;}
    error='';notice='';
    if(!db||!auth?.currentUser||!authorized||!selectedLine){error='Select a valid purchase invoice line.';return;}
    const qty=Number(receiptDraft.quantity);
    const batchNo=receiptDraft.batchNo.trim();
    if(!batchNo){error='Manufacturer batch number is required.';return;}
    if(!Number.isInteger(qty)||qty<=0){error='Receipt quantity must be a whole number greater than zero.';return;}
    if(qty>selectedLine.pending){error=`Only ${selectedLine.pending} units remain pending on this purchase invoice line.`;return;}
    if(selectedLine.poId&&qty>selectedLine.deliveryPending){error=`Only ${selectedLine.deliveryPending} delivered units are available for Goods Receipt. Record supplier delivery in Purchase Orders first.`;return;}
    if(selectedLine.product?.expiryTracking&&!receiptDraft.expiryDate){error='Expiry date is required for this product.';return;}
    if(receiptDraft.mfgDate&&receiptDraft.expiryDate&&receiptDraft.expiryDate<receiptDraft.mfgDate){error='Expiry date cannot be earlier than manufacturing date.';return;}
    if(receiptDraft.expiryDate&&receiptDraft.expiryDate<today){error='This batch is already expired and cannot be received into saleable stock.';return;}
    if(batches.some(b=>b.productId===selectedLine.item.productId&&b.batchNo.toLowerCase()===batchNo.toLowerCase())){error='This product batch number is already recorded. Use a distinct physical batch number or resolve the existing batch first.';return;}
    saving=true;
    try{
      const uid=auth!.currentUser!.uid;
      const invoiceRef=doc(db!,'purchaseInvoices',selectedLine.invoice.id);
      const productRef=doc(db!,'products',String(selectedLine.item.productId));
      const progressRef=doc(db!,'purchaseReceiptProgress',progressId(selectedLine.invoice.id,selectedLine.lineIndex));
      const poProgressRef=selectedLine.poId?doc(db!,'purchaseOrderLineProgress',`${selectedLine.poId}_${selectedLine.poLineIndex}`):null;
      const poGoodsProgressRef=selectedLine.poId?doc(db!,'purchaseOrderGoodsReceiptProgress',`${selectedLine.poId}_${selectedLine.poLineIndex}`):null;
      const normalizedBatchNo=batchNo.toLowerCase();
      const batchRef=doc(db!,'inventoryBatches',batchIdentity(String(selectedLine.item.productId),batchNo));
      const posBatchRef=doc(db!,'posStockBatches',batchRef.id);
      const movementRef=doc(collection(db!,'inventoryMovements'));
      const receiptRef=doc(collection(db!,'purchaseGoodsReceipts'));
      const receiptNo=`GRN-${today.replace(/-/g,'')}-${receiptRef.id.slice(0,6).toUpperCase()}`;
      await runTransaction(db!,async tx=>{
        const invoiceSnap=await tx.get(invoiceRef);
        const productSnap=await tx.get(productRef);
        const progressSnap=await tx.get(progressRef);
        const poProgressSnap=poProgressRef?await tx.get(poProgressRef):null;
        const poGoodsSnap=poGoodsProgressRef?await tx.get(poGoodsProgressRef):null;
        const existingBatchSnap=await tx.get(batchRef);
        const existingPosBatchSnap=await tx.get(posBatchRef);
        if(!invoiceSnap.exists())throw new Error('Purchase invoice no longer exists. Refresh and retry.');
        if(!productSnap.exists())throw new Error('The selected product no longer exists in Product Master.');
        if(hasExistingBatchRecord(existingBatchSnap.exists(),existingPosBatchSnap.exists()))throw new Error('This batch already exists in Inventory or POS stock records. No stock was changed. Reconcile the existing batch records before retrying.');
        const invoice=invoiceSnap.data();
        const product=productSnap.data();
        if(String(invoice.status??'active')!=='active')throw new Error('Only active purchase invoices can receive goods.');
        const items=Array.isArray(invoice.items)?invoice.items as PurchaseLine[]:[];
        const line=items[selectedLine.lineIndex];
        if(selectedLine.poId&&String(invoice.purchaseOrderId??'')!==selectedLine.poId)throw new Error('Purchase Order link changed. Refresh and retry.');
        if(selectedLine.poId&&line&&line.purchaseOrderId&&String(line.purchaseOrderId)!==selectedLine.poId)throw new Error('Purchase Order line link changed. Refresh and retry.');
        if(!line||String(line.productId??'')!==String(selectedLine.item.productId))throw new Error('The purchase invoice line changed. Refresh and retry.');
        if(product.status==='inactive')throw new Error('This product is inactive in Product Master.');
        const ordered=Math.max(0,Number(line.quantity??0));
        const prior=progressSnap.exists()?Number(progressSnap.data().receivedQty??0):0;
        const pending=Math.max(0,ordered-prior);
        if(qty>pending)throw new Error(`Only ${pending} units remain to be received. Refresh and retry.`);
        if(selectedLine.poId){
          if(!poProgressSnap?.exists())throw new Error('No supplier delivery has been recorded for this PO line. Record delivery in Purchase Orders first.');
          const delivered=Number(poProgressSnap.data().receivedQty??0);
          const alreadyPosted=poGoodsSnap?.exists()?Number(poGoodsSnap.data().receivedQty??0):prior;
          const available=Math.max(0,delivered-alreadyPosted);
          if(delivered>ordered)throw new Error('Recorded supplier delivery exceeds the linked invoice quantity. Resolve the invoice discrepancy before receiving stock.');
          if(qty>available)throw new Error(`Only ${available} delivered units remain available for Goods Receipt. Refresh and retry.`);
        }
        if(product.expiryTracking===true&&!receiptDraft.expiryDate)throw new Error('Expiry date is required for this product.');
        const productName=String(product.name??line.productName??'');
        const sku=String(product.sku??line.sku??'');
        const unit=String(product.unit??line.unit??'pcs');
        const unitCost=Number(line.unitCost??product.purchaseCost??0);
        const supplierId=String(invoice.supplierId??'');
        const supplierName=String(invoice.supplierName??'');
        const purchaseNo=String(invoice.purchaseNo??selectedLine.invoice.purchaseNo);
        const supplierInvoiceNo=String(invoice.supplierInvoiceNo??selectedLine.invoice.supplierInvoiceNo);
        const totalReceived=prior+qty;
        const selectedExhibition=exhibitions.find(e=>`exhibition:${e.id}`===receiptDraft.warehouseId);
        const warehouseType=selectedExhibition?'exhibition':receiptDraft.warehouseId;
        const warehouseId=selectedExhibition?selectedExhibition.id:receiptDraft.warehouseId;
        const warehouseName=selectedExhibition?`${selectedExhibition.eventName} · ${selectedExhibition.city}`:warehouseType==='store'?'Store Warehouse':'Online Warehouse';
        const receiptPayload={receiptNo,purchaseOrderId:selectedLine.poId||'',purchaseOrderLineIndex:selectedLine.poLineIndex,purchaseInvoiceId:selectedLine.invoice.id,purchaseNo,supplierInvoiceNo,supplierId,supplierName,progressId:progressRef.id,lineIndex:selectedLine.lineIndex,productId:selectedLine.item.productId,productName,sku,batchId:batchRef.id,batchNo,mfgDate:receiptDraft.mfgDate,expiryDate:receiptDraft.expiryDate,receivedDate:receiptDraft.receivedDate,quantity:qty,unit,unitCost,note:receiptDraft.note.trim(),warehouseId,warehouseType,warehouseName,...(selectedExhibition?{exhibitionId:selectedExhibition.id,exhibitionName:selectedExhibition.eventName,exhibitionCity:selectedExhibition.city}:{}),createdAt:serverTimestamp(),createdBy:uid};
        tx.set(batchRef,{productId:selectedLine.item.productId,productName,sku,initialMovementId:movementRef.id,batchNo,normalizedBatchNo,mfgDate:receiptDraft.mfgDate,expiryDate:receiptDraft.expiryDate,receivedDate:receiptDraft.receivedDate,supplier:supplierName,supplierId,referenceNo:supplierInvoiceNo,quantityReceived:qty,remainingQty:qty,unitCost,status:'active',purchaseInvoiceId:selectedLine.invoice.id,purchaseNo,supplierInvoiceNo,goodsReceiptId:receiptRef.id,warehouseId,warehouseType,warehouseName,...(selectedExhibition?{exhibitionId:selectedExhibition.id,exhibitionName:selectedExhibition.eventName}:{}),createdAt:serverTimestamp(),createdBy:uid,updatedAt:serverTimestamp(),updatedBy:uid});
        tx.set(posBatchRef,{productId:selectedLine.item.productId,productName,sku,batchNo,normalizedBatchNo,expiryDate:receiptDraft.expiryDate,receivedDate:receiptDraft.receivedDate,remainingQty:qty,status:'active',warehouseId,warehouseType,warehouseName,...(selectedExhibition?{exhibitionId:selectedExhibition.id,exhibitionName:selectedExhibition.eventName}:{}),lastMovementId:movementRef.id,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
        tx.set(movementRef,{type:'purchase_inward',batchId:batchRef.id,productId:selectedLine.item.productId,productName,sku,batchNo,quantity:qty,unitCost,supplier:supplierName,supplierId,referenceNo:supplierInvoiceNo,purchaseInvoiceId:selectedLine.invoice.id,purchaseNo,goodsReceiptId:receiptRef.id,receiptNo,sourceType:'goods_receipt',sourceId:receiptRef.id,sourceDocumentNo:receiptNo,movementDate:receiptDraft.receivedDate,note:`Goods received against ${supplierInvoiceNo||purchaseNo}`,warehouseId,warehouseType,warehouseName,...(selectedExhibition?{exhibitionId:selectedExhibition.id,exhibitionName:selectedExhibition.eventName}:{}),createdAt:serverTimestamp(),createdBy:uid});
        tx.set(receiptRef,receiptPayload);
        tx.set(progressRef,{purchaseInvoiceId:selectedLine.invoice.id,purchaseNo,supplierId,supplierName,lineIndex:selectedLine.lineIndex,productId:selectedLine.item.productId,orderedQty:ordered,receivedQty:totalReceived,lastReceiptId:receiptRef.id,lastReceiptQty:qty,lastReceiptDate:receiptDraft.receivedDate,updatedAt:serverTimestamp(),updatedBy:uid,...(!progressSnap.exists()?{createdAt:serverTimestamp(),createdBy:uid}:{})},{merge:true});
        if(selectedLine.poId&&poGoodsProgressRef){const poAlready=poGoodsSnap?.exists()?Number(poGoodsSnap.data().receivedQty??0):prior;tx.set(poGoodsProgressRef,{purchaseOrderId:selectedLine.poId,lineIndex:selectedLine.poLineIndex,poNo:String(invoice.purchaseNo??''),purchaseInvoiceId:selectedLine.invoice.id,productId:selectedLine.item.productId,receivedQty:poAlready+qty,lastReceiptId:receiptRef.id,lastReceiptQty:qty,updatedAt:serverTimestamp(),updatedBy:uid,...(!poGoodsSnap?.exists()?{createdAt:serverTimestamp(),createdBy:uid}:{})},{merge:true});}
      });
      notice=`Goods receipt ${receiptNo} recorded. ${qty} ${selectedLine.item.unit||'units'} received into ${warehouseName}.`;
      selectedKey='';
      await load();
    }catch(e){error=e instanceof Error?e.message:'Unable to record goods receipt.';}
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
   <label>Supplier *<select bind:value={manualSupplierId}><option value="">Select supplier</option>{#each suppliers as supplier}<option value={supplier.id}>{supplier.name}{supplier.gstin?` · ${supplier.gstin}`:''}</option>{/each}</select></label>
   <label>Supplier invoice number *<input bind:value={manualSupplierInvoiceNo} placeholder="As printed on supplier invoice"/></label>
   <label>Invoice date *<input type="date" bind:value={manualInvoiceDate}/></label>
   <label>Due date<input type="date" bind:value={manualDueDate}/></label>
   <label>Tax treatment<select bind:value={manualTaxType}><option value="same">Intra-state — CGST + SGST</option><option value="inter">Inter-state — IGST</option></select></label>
   <label class="wide">Notes<textarea bind:value={manualNotes} placeholder="Optional invoice notes"></textarea></label>
  </div>
  <div class="manual-lines-head"><h4>Invoice items</h4><button class="secondary" onclick={addManualInvoiceLine}>＋ Add line</button></div>
  <div class="manual-lines">{#each manualLines as line,i}<div class="manual-line" >
   <label class="product-field">Product *<select value={line.productId} onchange={(e:Event)=>chooseManualProduct(i,(e.currentTarget as HTMLSelectElement).value)}><option value="">Select product</option>{#each products as product}<option value={product.id}>{product.name}{product.sku?` · ${product.sku}`:''}</option>{/each}</select></label>
   <label>Qty<input type="number" min="1" step="1" value={line.quantity} oninput={(e:Event)=>updateManualLine(i,'quantity',(e.currentTarget as HTMLInputElement).value)}/></label>
   <label>Rate (₹)<input type="number" min="0" step="0.01" value={line.unitCost} oninput={(e:Event)=>updateManualLine(i,'unitCost',(e.currentTarget as HTMLInputElement).value)}/></label>
   <label>GST %<input type="number" min="0" max="100" step="0.01" value={line.gstRate} oninput={(e:Event)=>updateManualLine(i,'gstRate',(e.currentTarget as HTMLInputElement).value)}/></label>
   <div class="line-total"><span>Line total</span><b>{fmt(Number(line.quantity||0)*Number(line.unitCost||0)*(1+Number(line.gstRate||0)/100))}</b></div>
   <button class="remove-line" onclick={()=>manualLines=manualLines.filter((_,j)=>j!==i)} disabled={manualLines.length===1}>Remove</button>
  </div>{/each}</div>
  <div class="manual-total"><div><span>Taxable value</span><b>{fmt(manualTaxableTotal)}</b></div><div><span>GST</span><b>{fmt(manualTaxTotal)}</b></div><div><span>Invoice total</span><strong>{fmt(manualGrandTotal)}</strong></div></div>
  <div class="form-actions"><button class="secondary" onclick={closeManualInvoice}>Cancel</button><button class="primary" onclick={saveManualInvoice} disabled={saving}>{saving?'Saving…':'Save supplier invoice'}</button></div>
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
   <div class="manual-invoice-form"><h3>Edit supplier invoice metadata</h3><p class="hint">Only reference number, dates and notes can be edited. Invoice lines, tax, totals, payments and stock history remain unchanged.</p><div class="manual-invoice-grid"><label>Supplier invoice number<input bind:value={invoiceEditDraft.supplierInvoiceNo}/></label><label>Invoice date<input type="date" bind:value={invoiceEditDraft.invoiceDate}/></label><label>Due date<input type="date" bind:value={invoiceEditDraft.dueDate}/></label><label class="wide">Notes<textarea bind:value={invoiceEditDraft.notes}></textarea></label><label class="wide">Correction reason<input bind:value={invoiceEditDraft.reason} placeholder="Why are these details being corrected?"/></label></div><div class="form-actions"><button class="secondary" onclick={()=>invoiceEditOpen=false}>Discard</button><button class="primary" onclick={saveInvoiceEdit} disabled={invoiceActionSaving || invoiceEditDraft.reason.trim().length<5 || !invoiceEditDraft.supplierInvoiceNo.trim()}>Save correction</button></div></div>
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
{#if selectedLine}
<section class="panel receipt-form"><div class="section-head"><div><p class="eyebrow">GOODS RECEIPT</p><h2>{selectedLine.item.productName}</h2><p class="muted">{selectedLine.invoice.purchaseNo} · Supplier invoice {selectedLine.invoice.supplierInvoiceNo}</p></div><button class="text-button" onclick={closeReceipt}>Close</button></div>
<div class="receipt-summary"><div><span>Supplier</span><b>{selectedLine.invoice.supplierName}</b></div><div><span>Ordered</span><b>{selectedLine.ordered} {selectedLine.item.unit||'units'}</b></div><div><span>Already in stock</span><b>{selectedLine.received}</b></div><div><span>Delivered by supplier</span><b>{selectedLine.poId?selectedLine.delivered:'Not PO-linked'}</b></div><div><span>Available for receipt</span><b class="pending">{selectedLine.poId?selectedLine.deliveryPending:selectedLine.pending}</b></div><div><span>Unit cost (before GST)</span><b>{fmt(selectedLine.unitCost)}</b></div></div>
<div class="form-grid"><label>Manufacturer batch number *<input bind:value={receiptDraft.batchNo} placeholder="Batch number from product pack"/></label><label>Quantity received *<input type="number" min="1" max={selectedLine.poId?Math.min(selectedLine.pending,selectedLine.deliveryPending):selectedLine.pending} step="1" bind:value={receiptDraft.quantity}/></label><label>Manufacturing date<input type="date" bind:value={receiptDraft.mfgDate}/></label><label>Expiry date{selectedLine.product?.expiryTracking?' *':''}<input type="date" bind:value={receiptDraft.expiryDate}/></label><label>Received date *<input type="date" bind:value={receiptDraft.receivedDate}/></label><label>Destination warehouse *<select bind:value={receiptDraft.warehouseId}><option value="store">Store Warehouse</option><option value="online">Online Warehouse</option>{#each exhibitions as event (event.id)}<option value={`exhibition:${event.id}`}>Exhibition · {event.eventName} · {event.city}</option>{/each}</select></label><label>Receipt note<input bind:value={receiptDraft.note} placeholder="Optional condition / remarks"/></label></div>
<p class="hint">Select one destination for this Goods Receipt. Every item received under this GRN is posted to that warehouse. Use separate GRNs if one supplier bill is split across warehouses. Batch, inward movement and receipt audit all retain the warehouse. For PO-linked invoices, only supplier-delivered quantities can be received. Goods Receipt posts stock once and reconciles the PO delivery record.</p>
<div class="actions"><button class="secondary" onclick={closeReceipt}>Cancel</button><button class="primary" onclick={receiveGoods} disabled={saving||selectedLine.pending<=0||(Boolean(selectedLine.poId)&&selectedLine.deliveryPending<=0)}>{saving?'Recording…':'Confirm goods receipt'}</button></div></section>
{/if}
<section class="panel"><div class="toolbar"><input bind:value={search} placeholder="Search purchase no., supplier, product, SKU…"/><select bind:value={statusFilter}><option value="all">All receipt statuses</option><option value="pending">Pending</option><option value="partial">Part received</option><option value="received">Received</option></select></div>
<div class="table-wrap"><table><thead><tr><th>Purchase / Supplier invoice</th><th>Supplier</th><th>Product</th><th>Ordered</th><th>In stock / delivered</th><th>Available to receive</th><th>Unit cost</th><th>Status</th><th></th></tr></thead><tbody>
{#each searchFiltered as row (row.key)}<tr><td><button class="invoice-link" onclick={()=>openInvoice(row.invoice)} title="Open purchase invoice details">{row.invoice.purchaseNo}</button><small>{row.invoice.supplierInvoiceNo} · {row.invoice.invoiceDate}</small></td><td>{row.invoice.supplierName}</td><td><b>{row.item.productName||'Unmapped invoice line'}</b><small>{row.item.sku||'No SKU'}</small></td><td>{row.ordered}</td><td>{row.received}<small>{row.poId?`${row.delivered} delivered`:'Invoice-only'}</small></td><td><b class:pending={row.pending>0}>{row.poId?row.deliveryPending:row.pending}</b></td><td>{fmt(row.unitCost)}</td><td><span class="status" class:done={row.pending<=0} class:partial={row.received>0&&row.pending>0}>{statusFor(row)}</span></td><td>{#if row.pending>0&&row.product&&canReceiveStock}<button class="text-action" onclick={()=>openReceipt(row)}>Receive</button>{:else if row.pending>0&&row.product}<span class="hint">Inventory team receives</span>{:else if !row.product}<span class="hint">No product link</span>{:else}<span class="hint">Complete</span>{/if}</td></tr>{/each}
{#if searchFiltered.length===0}<tr><td colspan="9" class="empty-cell">No purchase invoice lines match the selected filter.</td></tr>{/if}
</tbody></table></div><p class="footer-note">For PO-linked invoices, supplier delivery is recorded once in Purchase Orders and reused here. Goods Receipt is the only step that posts stock; each receipt creates an Inventory batch and purchase_inward movement. Supplier payable is not changed by physical stock receipt.</p></section>
<section class="panel"><div class="section-head"><div><h2>Recent goods receipts</h2><p class="muted">Latest 100 receipts across suppliers.</p></div></div><div class="table-wrap"><table><thead><tr><th>Receipt no.</th><th>Date</th><th>Purchase no.</th><th>Supplier</th><th>Product / SKU</th><th>Batch</th><th>Qty</th></tr></thead><tbody>{#each receipts as r (r.id)}<tr><td><b>{r.receiptNo}</b></td><td>{r.receivedDate}</td><td>{r.purchaseNo}</td><td>{r.supplierName}</td><td>{r.productName}<small>{r.sku}</small></td><td>{r.batchNo}</td><td>{r.quantity}</td></tr>{/each}{#if receipts.length===0}<tr><td colspan="7" class="empty-cell">No goods receipts recorded yet.</td></tr>{/if}</tbody></table></div></section>
{/if}
</div>
