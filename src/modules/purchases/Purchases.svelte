<script lang="ts">
  import {tick,onDestroy,untrack} from 'svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  
  type ExhibitionOption = { id:string; eventName:string; city:string; status:string };
  type PurchaseLine = { productId?: string; productName?: string; sku?: string; hsn?: string; unit?: string; quantity?: number; unitCost?: number; gstRate?: number; taxableValue?: number; lineTotal?: number; purchaseOrderId?: string; purchaseOrderLineIndex?: number };
  type PurchaseInvoice = { id:string; purchaseOrderId:string; purchaseNo:string; supplierInvoiceNo:string; supplierId:string; supplierName:string; supplierGstin:string; invoiceDate:string; dueDate:string; status:string; paymentStatus:string; totalAmount:number; taxableTotal:number; taxType:string; cgstTotal:number; sgstTotal:number; igstTotal:number; paidAmount:number; balanceDue:number; purchaseReturnAmount:number; netBalanceDue:number; notes:string; items:PurchaseLine[] };
  type Product = { id:string; name:string; sku:string; unit:string; purchaseCost:number; batchTracking:boolean; expiryTracking:boolean; status:string };
  type Supplier = { id:string; name:string; gstin:string; paymentTermsDays:number; stateCode:string };
  type ManualInvoiceLine = { productId:string; productName:string; sku:string; hsn:string; unit:string; quantity:number; receivedQty:number; unitCost:number; gstRate:number; batchNo:string; mfgDate:string; expiryDate:string; damagedQty:number; rateIncludesGst?:boolean };
  type Progress = { id:string; purchaseInvoiceId:string; purchaseNo:string; supplierId:string; supplierName:string; lineIndex:number; productId:string; orderedQty:number; receivedQty:number; lastReceiptId:string; lastReceiptQty:number };
  type Batch = { id:string; productId:string; batchNo:string };
  type Receipt = { id:string; receiptNo:string; purchaseNo:string; supplierName:string; productName:string; sku:string; batchNo:string; quantity:number; saleableQty:number; damagedQty:number; damageStatus:string; warehouseId:string; exhibitionId?:string; exhibitionName?:string; receivedDate:string; createdAt?:unknown };
  type LineRow = { key:string; invoice:PurchaseInvoice; item:PurchaseLine; lineIndex:number; ordered:number; received:number; pending:number; unitCost:number; product:Product|null; poId:string; poLineIndex:number; delivered:number; deliveryPending:number };

  const MAX_PURCHASE_LINES=60;
  const today = new Date(Date.now()+19800000).toISOString().slice(0,10);
  let invoices = $state<PurchaseInvoice[]>([]);
  let products = $state<Product[]>([]);
  let suppliers = $state<Supplier[]>([]);
  let canCreateInvoice = $state(false);
  let showManualInvoiceForm = $state(false);
  let tab=$state<'register'|'remaining'|'receipts'|'matching'>('register');
  let manualActive=$state(-1),manualProductSelect:HTMLSelectElement|undefined=$state();
  const draftKey=(uid:string)=>'wellwith-purchases-draft-v2:'+uid;
  const monthDay=(month:string,end=false)=>{if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return '';return end?new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10):month+'-01';};
  type ManualPayload={requestId:string;supplierId:string;supplierInvoiceNo:string;invoiceDate:string;dueDate:string;taxType:string;notes:string;items:{productId:string;quantity:number;unitCost:number;gstRate:number;rateIncludesGst?:boolean}[]};
  type CombinedPayload={invoice:ManualPayload;receipt:{warehouseId:string;exhibitionId?:string;receivedDate:string;lines:GrnLinePayload[]}};
  let manualPending=$state<{uid:string;payload:ManualPayload|CombinedPayload}|null>(null);
  type InvoiceMeta={supplierInvoiceNo:string;invoiceDate:string;dueDate:string;notes:string};
  type EditPayload={invoiceId:string;requestId:string;before:InvoiceMeta;metadata:InvoiceMeta;reason:string};
  let editPending=$state<{uid:string;payload:EditPayload}|null>(null);
  let manualSupplierId = $state('');
  let manualSupplierInvoiceNo = $state('');
  let manualInvoiceDate = $state(today);
  let manualDueDate = $state(today);
  let manualTaxType = $state('same');
  let manualNotes = $state('');
  let manualWarehouseId=$state('store'),manualExhibitionId=$state(''),grnExhibitionId=$state('');
  type ReceiptEvent={id:string;eventName:string;venue:string;city:string};
  let receiptEvents=$state<ReceiptEvent[]>([]),receiptEventsLoading=$state(false),receiptEventsUid=$state(''),receiptEventsError=$state('');
  async function loadReceiptEvents(){
    const uid=auth?.currentUser?.uid;if(!db||!uid||receiptEventsLoading||receiptEventsUid===uid)return;
    receiptEventsLoading=true;receiptEventsError='';receiptEvents=[];
    try{const rows=await getDocs(collection(db,'exhibitionEvents'));if(auth?.currentUser?.uid!==uid)return;receiptEvents=rows.docs.filter(d=>{const v=d.data();return v.stockScopeVersion===1&&['active','draft','planned','upcoming'].includes(v.status)&&v.closedAt===undefined;}).map(d=>{const v=d.data();return{id:d.id,eventName:String(v.eventName??d.id),venue:String(v.venue??''),city:String(v.city??'')};});receiptEventsUid=uid;}
    catch(e){if(auth?.currentUser?.uid===uid)receiptEventsError=e instanceof Error?e.message:'Exhibition locations could not be loaded.';}
    finally{receiptEventsLoading=false;}
  }
  $effect(()=>{if((manualWarehouseId==='exhibition'&&showManualInvoiceForm||grnWarehouseId==='exhibition'&&selectedGrnInvoiceId)&&authorized&&!receiptEventsError)void loadReceiptEvents();});
  const validReceiptEvent=(warehouse:string,eventId:string)=>!eventId||warehouse==='exhibition'&&receiptEventsUid===auth?.currentUser?.uid&&receiptEvents.some(e=>e.id===eventId);
  let manualReceivedDate=$state(today);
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
  let statusFilter = $state('pending');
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
  let displayUid=$state(''),displayRole=$state(''),purchaseLoadEpoch=0,auditAttempt=0,receiptDisplayAttempt=0;
  let auditLoading=$state(false),auditReadyFor=$state(''),auditError=$state('');
  let receiptsLoading=$state(false),receiptsReady=$state(false),receiptsError=$state('');
  function clearPurchaseDisplay(){auditAttempt++;receiptDisplayAttempt++;displayUid='';displayRole='';purchaseInvoiceAuditRows=[];receipts=[];auditLoading=false;auditReadyFor='';auditError='';receiptsLoading=false;receiptsReady=false;receiptsError='';}
  onDestroy(()=>{purchaseLoadEpoch++;clearPurchaseDisplay();});
  let receiptDraft = $state({ batchNo:'', mfgDate:'', expiryDate:'', receivedDate:today, quantity:1, note:'', warehouseId:'store' });
  let selectedGrnInvoiceId = $state('');
  type GrnLinePayload={lineIndex:number;expectedProductId:string;batchNo:string;mfgDate:string;expiryDate:string;quantity:number;note:string;damagedQty?:number};
  type GrnPayload={invoiceId:string;warehouseId:string;exhibitionId?:string;receivedDate:string;requestId:string;lines:GrnLinePayload[]};
  let grnPending=$state<{uid:string;payload:GrnPayload}|null>(null);
  type RecoveryMarker={kind:'combined';uid:string;payload:CombinedPayload}|{kind:'manual';uid:string;payload:ManualPayload}|{kind:'edit';uid:string;payload:EditPayload}|{kind:'grn';uid:string;payload:GrnPayload};
  let recoveryBlocked=$state(false);
  const recoveryKey=(uid:string)=>'wellwith-purchases-v1:'+uid;
  const pendingAny=()=>!!(manualPending||editPending||grnPending);
  const pendingError=()=>{error='Resolve the saved purchase request before starting another change.';};
  function restorePurchase(uid:string){
    manualPending=null;editPending=null;grnPending=null;recoveryBlocked=false;
    showManualInvoiceForm=false;invoiceEditOpen=false;selectedGrnInvoiceId='';
    try{const raw=sessionStorage.getItem(recoveryKey(uid));if(!raw)return;const p=JSON.parse(raw) as RecoveryMarker;
      const requestId=p.kind==='combined'?p.payload?.invoice?.requestId:p.payload?.requestId;
      if(p?.uid!==uid||!p.payload||typeof requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId))throw new Error('Unrecognized purchase recovery marker');
      if(p.kind==='combined'&&p.payload.invoice&&Array.isArray(p.payload.invoice.items)&&Array.isArray(p.payload.receipt?.lines)&&p.payload.receipt.lines.length===p.payload.invoice.items.length)manualPending={uid,payload:p.payload};
      else if(p.kind==='manual'&&typeof p.payload.supplierId==='string'&&typeof p.payload.supplierInvoiceNo==='string'&&Array.isArray(p.payload.items)&&p.payload.items.length>0)manualPending={uid,payload:p.payload};
      else if(p.kind==='edit'&&typeof p.payload.invoiceId==='string'&&p.payload.before&&p.payload.metadata&&typeof p.payload.reason==='string')editPending={uid,payload:p.payload};
      else if(p.kind==='grn'&&typeof p.payload.invoiceId==='string'&&typeof p.payload.warehouseId==='string'&&Array.isArray(p.payload.lines)&&p.payload.lines.length>0)grnPending={uid,payload:p.payload};
      else throw new Error('Invalid purchase recovery marker');
    }catch{recoveryBlocked=true;}
  }
  function persistPurchase(p:RecoveryMarker){try{sessionStorage.setItem(recoveryKey(p.uid),JSON.stringify(p));return true;}catch{recoveryBlocked=true;error='Purchase request not sent: browser recovery storage is unavailable.';return false;}}
  function clearPurchase(uid:string){sessionStorage.removeItem(recoveryKey(uid));manualPending=null;editPending=null;grnPending=null;}
  function rejectPurchase(e:unknown,uid:string,message:string){const code=(e as {code?:string})?.code??'';
    if(['functions/invalid-argument','functions/failed-precondition','functions/not-found'].includes(code)){
      try{clearPurchase(uid);error=e instanceof Error?e.message:message;}catch{error='Unable to clear the purchase recovery marker. Retry the same request.';}
    }else error='Purchase outcome not confirmed. Retry the exact saved request, including after reloading this tab.';
  }
  let grnSelectedKeys = $state<string[]>([]);
  let grnWarehouseId = $state('store');
  let grnReceivedDate = $state(today);
  let grnLineDrafts = $state<Record<string,{batchNo:string;mfgDate:string;expiryDate:string;quantity:number;damagedQty:number;note:string}>>({});
  const selectedGrnInvoice = $derived(invoices.find((inv:PurchaseInvoice)=>inv.id===selectedGrnInvoiceId)??null);

  const manualSupplier = $derived(suppliers.find((s:Supplier)=>s.id===manualSupplierId)??null);
  const enteredPaise=(l:ManualInvoiceLine)=>Math.round(l.quantity*l.unitCost*100);
  const taxablePaise=(l:ManualInvoiceLine)=>l.rateIncludesGst?Math.round(enteredPaise(l)*100/(100+l.gstRate)):enteredPaise(l);
  const taxPaise=(l:ManualInvoiceLine)=>l.rateIncludesGst?enteredPaise(l)-taxablePaise(l):Math.round(taxablePaise(l)*l.gstRate/100);
  const manualTaxableTotal = $derived(manualLines.reduce((n,l)=>n+taxablePaise(l),0)/100);
  const manualTaxTotal = $derived(manualLines.reduce((n,l)=>n+taxPaise(l),0)/100);
  const manualBillQty=$derived(manualLines.reduce((n,l)=>n+(l.productId?l.quantity:0),0));
  const manualReceivedQty=$derived(manualLines.reduce((n,l)=>n+(l.productId?l.receivedQty:0),0));
  const manualDamagedQty=$derived(manualLines.reduce((n,l)=>n+(l.productId?l.damagedQty:0),0));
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
    return matches&&(statusFilter==='all'||state===statusFilter||(statusFilter==='pending'&&state==='partial'));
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

  const blankLine=():ManualInvoiceLine=>({productId:'',productName:'',sku:'',hsn:'',unit:'pcs',quantity:1,receivedQty:1,unitCost:0,gstRate:0,batchNo:'',mfgDate:'',expiryDate:'',damagedQty:0});
  function lineValid(l:ManualInvoiceLine){const product=products.find(p=>p.id===l.productId);return !!product&&Number.isSafeInteger(l.quantity)&&l.quantity>0&&Number.isSafeInteger(l.receivedQty)&&l.receivedQty>=0&&l.receivedQty<=l.quantity&&Number.isSafeInteger(l.damagedQty)&&l.damagedQty>=0&&l.damagedQty<=l.receivedQty&&Number.isFinite(l.unitCost)&&l.unitCost>=0&&Number.isFinite(l.gstRate)&&l.gstRate>=0&&l.gstRate<=100&&(l.receivedQty===0||!!l.batchNo.trim()&&l.batchNo.trim().length<=100&&(!product.expiryTracking||!!l.expiryDate)&&(!l.expiryDate||!!monthDay(l.expiryDate,true)&&monthDay(l.expiryDate,true)>=today)&&(!l.mfgDate||!!monthDay(l.mfgDate)&&monthDay(l.mfgDate)<=manualReceivedDate)&&(!l.mfgDate||!l.expiryDate||l.mfgDate<=l.expiryDate));}
  const activeLine=$derived(manualLines[manualActive]);
  const readyLines=$derived(manualLines.filter(lineValid).length);
  function loadManualDraft(){const uid=auth?.currentUser?.uid;if(!uid)return false;try{const raw=sessionStorage.getItem(draftKey(uid));if(!raw)return false;const d=JSON.parse(raw);if(d.uid!==uid||!Array.isArray(d.lines)||!d.lines.length||d.lines.length>MAX_PURCHASE_LINES||!d.lines.every((l:any)=>['productId','productName','sku','hsn','unit','batchNo','mfgDate','expiryDate'].every(k=>typeof l[k]==='string')&&['quantity','receivedQty','unitCost','gstRate','damagedQty'].every(k=>typeof l[k]==='number'))||!['supplierId','invoiceNo','invoiceDate','dueDate','taxType','notes','warehouseId','receivedDate'].every(k=>typeof d[k]==='string'))throw Error('Invalid draft');
  manualSupplierId=d.supplierId;manualSupplierInvoiceNo=d.invoiceNo;manualInvoiceDate=d.invoiceDate;manualDueDate=d.dueDate;manualTaxType=d.taxType;manualNotes=d.notes;manualWarehouseId=d.warehouseId;manualExhibitionId=typeof d.exhibitionId==='string'&&d.warehouseId==='exhibition'?d.exhibitionId:'';manualReceivedDate=d.receivedDate;manualLines=d.lines;manualActive=manualLines.findIndex(l=>!lineValid(l));return true;}catch{recoveryBlocked=true;error='Purchase draft could not be read. Existing draft retained; do not clear your browser data.';return false;}}
  $effect(()=>{const uid=auth?.currentUser?.uid;if(!uid||!showManualInvoiceForm||saving||manualPending||recoveryBlocked)return;try{sessionStorage.setItem(draftKey(uid),JSON.stringify({uid,supplierId:manualSupplierId,invoiceNo:manualSupplierInvoiceNo,invoiceDate:manualInvoiceDate,dueDate:manualDueDate,taxType:manualTaxType,notes:manualNotes,warehouseId:manualWarehouseId,exhibitionId:manualExhibitionId,receivedDate:manualReceivedDate,lines:manualLines.map(l=>({...l}))}));}catch{recoveryBlocked=true;error='Unable to save purchase draft safely.';}});
  function openManualInvoice(){if(pendingAny()||recoveryBlocked||saving||invoiceActionSaving){pendingError();return;}
    if(!canCreateInvoice){error='Only Owner, Manager or Inventory Manager can create supplier invoices.';return;}
    error='';notice='';selectedInvoiceId='';selectedGrnInvoiceId='';tab='register';
    if(!loadManualDraft()){if(recoveryBlocked)return;manualSupplierId='';manualSupplierInvoiceNo='';manualInvoiceDate=today;manualDueDate=today;manualTaxType='same';manualNotes='';manualWarehouseId='store';manualExhibitionId='';manualReceivedDate=today;manualLines=[blankLine()];manualActive=0;}
    showManualInvoiceForm=true;
  }
  function closeManualInvoice(){if(manualPending){error='Retry the previous unconfirmed invoice before closing.';return;}showManualInvoiceForm=false;manualActive=-1;tab='register';}
  function discardManual(){if(saving||manualPending||!confirm('Discard this unsaved purchase draft?'))return;const uid=auth?.currentUser?.uid;if(uid)sessionStorage.removeItem(draftKey(uid));closeManualInvoice();manualLines=[];}
  async function focusManualProduct(){await tick();manualProductSelect?.focus({preventScroll:true});manualProductSelect?.scrollIntoView({block:'nearest'});}
  function addManualInvoiceLine(){if(saving||manualPending||manualLines.length>=MAX_PURCHASE_LINES)return;const unfinished=manualLines.findIndex(l=>!lineValid(l));if(unfinished>=0){manualActive=unfinished;void focusManualProduct();return;}manualActive=manualLines.length;manualLines=[...manualLines,blankLine()];void focusManualProduct();}
  function saveManualLine(next=false){if(!activeLine||!lineValid(activeLine))return;manualActive=-1;if(next)addManualInvoiceLine();}
  function removeManualLine(i:number){if(saving||manualPending)return;if(manualLines[i]?.productId&&!confirm('Remove this draft item?'))return;manualLines=manualLines.filter((_,j)=>j!==i);manualActive=manualActive===i?-1:manualActive>i?manualActive-1:manualActive;if(!manualLines.length){manualLines=[blankLine()];manualActive=0;}}
  function chooseManualProduct(index:number,productId:string){if(saving||manualPending)return;const product=products.find((p:Product)=>p.id===productId);if(!product)return;manualLines=manualLines.map((line,i)=>i===index?{...line,productId:product.id,productName:product.name,sku:product.sku,hsn:'',unit:product.unit,unitCost:product.purchaseCost,rateIncludesGst:false}:line);}
  function updateManualLine(index:number,key:'quantity'|'receivedQty'|'unitCost'|'gstRate'|'damagedQty',value:string){if(saving||manualPending)return;const number=Number(value);manualLines=manualLines.map((line,i)=>{if(i!==index)return line;const n=Number.isFinite(number)?number:0;const next={...line,[key]:n};if(key==='quantity'&&line.receivedQty===line.quantity)next.receivedQty=n;if(key==='receivedQty'&&n===0){next.damagedQty=0;next.batchNo='';next.mfgDate='';next.expiryDate='';}return next;});}
  function updateRateMode(index:number,mode:string){if(saving||manualPending)return;manualLines=manualLines.map((line,i)=>i===index?{...line,rateIncludesGst:mode==='inclusive'}:line);}
  function updateManualBatch(index:number,key:'batchNo'|'mfgDate'|'expiryDate',value:string){if(saving||manualPending)return;manualLines=manualLines.map((line,i)=>i===index?{...line,[key]:value}:line);}
  function normalizeSupplierInvoiceNo(invoiceNo:string){return invoiceNo.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');}
  async function saveManualInvoice(){
    if(saving||invoiceActionSaving||recoveryBlocked)return;
    if(manualPending){await submitManual();return;}
    if(pendingAny()){pendingError();return;}
    if(!functions||!auth?.currentUser||!canCreateInvoice)return;
    const supplier=manualSupplier,invoiceNo=manualSupplierInvoiceNo.trim(),operator=auth.currentUser.uid;
    if(!supplier){error='Select a supplier.';return;}
    if(!invoiceNo||!normalizeSupplierInvoiceNo(invoiceNo)){error='Enter a valid supplier invoice number.';return;}
    if(!manualInvoiceDate||manualDueDate&&manualDueDate<manualInvoiceDate){error='Check invoice and due dates.';return;}
    if(manualLines.length>1&&manualActive===manualLines.length-1){const l=manualLines[manualActive];if(!l.productId&&!l.batchNo&&!l.mfgDate&&!l.expiryDate&&l.quantity===1&&l.receivedQty===1&&l.unitCost===0&&l.gstRate===0&&l.damagedQty===0){manualLines=manualLines.slice(0,-1);manualActive=-1;}}
    if(!manualLines.length||manualLines.length>MAX_PURCHASE_LINES||manualLines.some(l=>!lineValid(l))){error='Complete each product: billed and received quantities, damage, cost, tax and physical batch details.';manualActive=manualLines.findIndex(l=>!lineValid(l));return;}
    if(invoices.some(i=>i.supplierId===supplier.id&&normalizeSupplierInvoiceNo(i.supplierInvoiceNo)===normalizeSupplierInvoiceNo(invoiceNo))){error='Possible duplicate: this supplier invoice number is already recorded.';return;}
    if(manualGrandTotal<=0){error='Invoice total must be greater than zero.';return;}
    const invoice:ManualPayload={requestId:crypto.randomUUID(),supplierId:supplier.id,supplierInvoiceNo:invoiceNo,invoiceDate:manualInvoiceDate,dueDate:manualDueDate||manualInvoiceDate,taxType:manualTaxType,notes:manualNotes.trim(),items:manualLines.map(l=>({productId:l.productId,quantity:Number(l.quantity),unitCost:Number(l.unitCost),gstRate:Number(l.gstRate),...(l.rateIncludesGst?{rateIncludesGst:true}:{})}))};
    const lines:GrnLinePayload[]=[];
    if(!manualReceivedDate||manualReceivedDate>today){error='Enter a valid receipt date.';return;}
    for(const [lineIndex,l] of manualLines.entries()){
      const received=l.receivedQty;
      lines.push({lineIndex,expectedProductId:l.productId,batchNo:received?l.batchNo.trim():'',mfgDate:received?monthDay(l.mfgDate):'',expiryDate:received?monthDay(l.expiryDate,true):'',quantity:received,damagedQty:l.damagedQty,note:''});}
    if(!validReceiptEvent(manualWarehouseId,manualExhibitionId)){error='Select a currently configured exhibition for this receipt, or choose shared stock.';return;}
    const payload:CombinedPayload={invoice,receipt:{warehouseId:manualWarehouseId,...(manualExhibitionId?{exhibitionId:manualExhibitionId}:{}),receivedDate:manualReceivedDate,lines}};
    if(!persistPurchase({kind:'combined',uid:operator,payload}))return;manualPending={uid:operator,payload};await submitManual();
  }
  async function submitManual(){
    const p=manualPending;if(!p||saving||invoiceActionSaving||!functions||auth?.currentUser?.uid!==p.uid||!authorized||!canCreateInvoice)return;
    saving=true;error='';notice='';
    try{const payload=$state.snapshot(p.payload),combined='invoice' in payload;
      const result=await httpsCallable<ManualPayload|CombinedPayload,{saved:boolean;id:string;purchaseNo:string;replayed:boolean;receiptNo?:string;exhibitionId?:string;lines?:{qty:number;damagedQty:number;saleableQty:number}[]}>(functions,combined?'recordPurchaseInvoiceWithStock':'recordManualPurchaseInvoice')(payload);
      if(!result.data.saved||!result.data.id||('invoice' in payload&&((payload.receipt.lines.some(l=>l.quantity>0)&&(!result.data.receiptNo||result.data.exhibitionId!==payload.receipt.exhibitionId))||result.data.lines?.length!==payload.receipt.lines.length||payload.receipt.lines.some((line,i)=>result.data.lines?.[i]?.qty!==line.quantity||result.data.lines?.[i]?.damagedQty!==(line.damagedQty??0)||result.data.lines?.[i]?.saleableQty!==line.quantity-(line.damagedQty??0)))))throw new Error('Purchase posting not confirmed.');clearPurchase(p.uid);
      if(auth?.currentUser?.uid!==p.uid)return;notice='Supplier invoice '+result.data.purchaseNo+(combined&&payload.receipt.lines.some(l=>l.quantity>0)?' and stock recorded together. Damaged units excluded from saleable inventory.':' recorded; unreceived units remain pending.');sessionStorage.removeItem(draftKey(p.uid));closeManualInvoice();manualLines=[];await load();
    }catch(e){rejectPurchase(e,p.uid,'Supplier invoice not saved.');}finally{saving=false;}
  }

  function receivedFor(invoiceId:string,lineIndex:number){return progressMap.get(`${invoiceId}|${lineIndex}`)?.receivedQty??0;}
  function statusFor(row:LineRow){return row.pending<=0?'Received':row.received>0?'Part received':'Pending';}
  function openGrn(row:LineRow){if(pendingAny()||recoveryBlocked||saving||invoiceActionSaving){pendingError();return;}
    if(grnPending){error='Retry the previous unconfirmed goods receipt before opening another.';return;}
    if(!canReceiveStock){error='Only Owner, Manager or Inventory Manager can record physical goods receipts.';return;}
    error='';notice='';selectedKey='';selectedInvoiceId='';tab='remaining';selectedGrnInvoiceId=row.invoice.id;grnWarehouseId='store';grnExhibitionId='';grnReceivedDate=today;
    const eligible=lineRows.filter((line:LineRow)=>line.invoice.id===row.invoice.id&&line.product&&(line.poId?line.deliveryPending>0:line.pending>0));
    grnSelectedKeys=eligible.map((line:LineRow)=>line.key);
    grnLineDrafts=Object.fromEntries(eligible.map((line:LineRow)=>[line.key,{batchNo:'',mfgDate:'',expiryDate:'',quantity:Math.max(1,line.poId?Math.min(line.pending,line.deliveryPending):line.pending),damagedQty:0,note:''}]));
  }
  function closeGrn(){if(grnPending){error='Confirm the previous goods receipt before closing.';return;}selectedGrnInvoiceId='';grnSelectedKeys=[];grnLineDrafts={};}
  function toggleGrnLine(key:string,checked:boolean){if(grnPending||saving)return;grnSelectedKeys=checked?[...grnSelectedKeys,key]:grnSelectedKeys.filter(k=>k!==key);}
  function updateGrnDraft(key:string,field:'batchNo'|'mfgDate'|'expiryDate'|'quantity'|'damagedQty'|'note',value:string|number){if(grnPending||saving)return;grnLineDrafts={...grnLineDrafts,[key]:{...grnLineDrafts[key], [field]:value}};}
  function openInvoice(invoice:PurchaseInvoice){if(editPending){error='Retry the previous unconfirmed correction before switching invoice.';return;}selectedInvoiceId=invoice.id;tab='register';selectedKey='';error='';notice='';}
  function closeInvoice(){if(editPending){error='Retry the previous unconfirmed invoice correction before closing.';return;}selectedInvoiceId='';invoiceEditOpen=false;}
  function startInvoiceEdit(){if(pendingAny()||recoveryBlocked||saving||invoiceActionSaving){pendingError();return;}if(!selectedInvoice||!canMaintainInvoice||editPending)return;invoiceEditDraft={supplierInvoiceNo:selectedInvoice.supplierInvoiceNo,invoiceDate:selectedInvoice.invoiceDate||today,dueDate:selectedInvoice.dueDate||today,notes:selectedInvoice.notes||'',reason:''};invoiceEditOpen=true;}
  async function saveInvoiceEdit(){
    if(saving||invoiceActionSaving||recoveryBlocked)return;if(editPending){await submitEdit();return;}if(pendingAny()){pendingError();return;}
    if(!selectedInvoice||!functions||!auth?.currentUser||!canMaintainInvoice)return;
    const operator=auth.currentUser.uid,invoice=selectedInvoice;
    const metadata={supplierInvoiceNo:invoiceEditDraft.supplierInvoiceNo.trim(),invoiceDate:invoiceEditDraft.invoiceDate,dueDate:invoiceEditDraft.dueDate,notes:invoiceEditDraft.notes.trim()},reason=invoiceEditDraft.reason.trim();
    if(!normalizeSupplierInvoiceNo(metadata.supplierInvoiceNo)||metadata.supplierInvoiceNo.length>120||!metadata.invoiceDate||!metadata.dueDate||metadata.dueDate<metadata.invoiceDate||metadata.notes.length>2000||reason.length<5||reason.length>500){error='Check invoice number, dates, notes and correction reason.';return;}
    const payload:EditPayload={invoiceId:invoice.id,requestId:crypto.randomUUID(),before:{supplierInvoiceNo:invoice.supplierInvoiceNo,invoiceDate:invoice.invoiceDate,dueDate:invoice.dueDate,notes:invoice.notes},metadata,reason};
    if(!persistPurchase({kind:'edit',uid:operator,payload}))return;editPending={uid:operator,payload};await submitEdit();
  }
  async function submitEdit(){
    const p=editPending;if(!p||saving||invoiceActionSaving||!functions||auth?.currentUser?.uid!==p.uid||!authorized||!canMaintainInvoice)return;
    invoiceActionSaving=true;error='';notice='';
    try{const result=await httpsCallable<EditPayload,{saved:boolean;auditId:string}>(functions,'editPurchaseInvoiceMetadata')($state.snapshot(p.payload));if(!result.data.saved||!result.data.auditId)throw new Error('Invoice correction not confirmed.');clearPurchase(p.uid);if(auth?.currentUser?.uid!==p.uid)return;notice='Supplier invoice details updated. Financial values and line items were not changed.';invoiceEditOpen=false;await load();}
    catch(e){rejectPurchase(e,p.uid,'Invoice correction not saved.');}finally{invoiceActionSaving=false;}
  }

  function cancelSupplierInvoice(){error='Supplier invoice cancellation is unavailable in the Firebase Spark-compatible release. It remains protected until a trusted backend or equivalent secure workflow is available.';}

  function auditTimestamp(value:any){try{if(value&&typeof value.toDate==='function')return value.toDate().toLocaleString();if(value instanceof Date)return value.toLocaleString();if(typeof value==='string')return new Date(value).toLocaleString();}catch{}return 'Timestamp unavailable';}
  function auditValue(value:any){if(value===null||value===undefined||value==='')return '—';return String(value);}
  const selectedInvoiceAudit = $derived(purchaseInvoiceAuditRows.filter((row:any)=>row.purchaseInvoiceId===selectedInvoiceId).sort((a:any,b:any)=>{const at=a.changedAt?.toMillis?.()??new Date(a.changedAt??0).getTime();const bt=b.changedAt?.toMillis?.()??new Date(b.changedAt??0).getTime();return bt-at;}));

  async function load(){
    const epoch=++purchaseLoadEpoch,uid=auth?.currentUser?.uid??'';
    const current=()=>epoch===purchaseLoadEpoch&&auth?.currentUser?.uid===uid;
    clearPurchaseDisplay();loading=true;error='';
    if(manualPending&&manualPending.uid!==auth?.currentUser?.uid)manualPending=null;
    if(editPending&&editPending.uid!==auth?.currentUser?.uid)editPending=null;
    if(grnPending&&grnPending.uid!==auth?.currentUser?.uid)grnPending=null;
    if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to Purchases.';return;}
    try{
      const profile=await getDoc(doc(db!,'users',uid));
      if(!current())return;
      if(!profile.exists()||!canAccessModule(profile.data().role, 'purchases')||profile.data().status!=='active')throw new Error('Your assigned role does not have access to this module.');
      authorized=true;
      canReceiveStock = ['super_admin', 'owner', 'manager', 'inventory_manager'].includes(String(profile.data().role));
      canCreateInvoice = canReceiveStock;
      canMaintainInvoice = ['super_admin', 'owner', 'manager', 'accounts'].includes(String(profile.data().role));
      const [invoiceSnap,productSnap,supplierSnap,progressSnap,batchSnap,poDeliverySnap,poGoodsSnap,eventSnap]=await Promise.all([
        getDocs(collection(db!,'purchaseInvoices')),
        getDocs(collection(db!,'products')),
        getDocs(collection(db!,'suppliers')),
        getDocs(collection(db!,'purchaseReceiptProgress')),
        getDocs(collection(db!,'inventoryBatches')),
        getDocs(collection(db!,'purchaseOrderLineProgress')),
        getDocs(collection(db!,'purchaseOrderGoodsReceiptProgress')),
        getDocs(collection(db!,'exhibitionEvents'))
      ]);
      if(!current())return;displayUid=uid;displayRole=String(profile.data().role);
      exhibitions=eventSnap.docs.map(d=>({id:d.id,eventName:String(d.data().eventName??''),city:String(d.data().city??''),status:String(d.data().status??'')})).filter(e=>e.id&&e.eventName).sort((a,b)=>b.eventName.localeCompare(a.eventName));
      invoices=invoiceSnap.docs.map(d=>{const v=d.data();return{id:d.id,purchaseOrderId:String(v.purchaseOrderId??''),purchaseNo:String(v.purchaseNo??d.id),supplierInvoiceNo:String(v.supplierInvoiceNo??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),supplierGstin:String(v.supplierGstin??''),invoiceDate:String(v.invoiceDate??''),dueDate:String(v.dueDate??''),status:String(v.status??'active'),paymentStatus:String(v.paymentStatus??'unpaid'),totalAmount:Number(v.totalAmount??0),taxableTotal:Number(v.taxableTotal??0),taxType:String(v.taxType??''),cgstTotal:Number(v.cgstTotal??0),sgstTotal:Number(v.sgstTotal??0),igstTotal:Number(v.igstTotal??0),paidAmount:Number(v.paidAmount??0),balanceDue:Number(v.balanceDue??0),purchaseReturnAmount:Number(v.purchaseReturnAmount??0),netBalanceDue:Number(v.netBalanceDue??0),notes:String(v.notes??''),items:Array.isArray(v.items)?v.items as PurchaseLine[]:[]};}).filter(i=>i.status==='active').sort((a,b)=>b.invoiceDate.localeCompare(a.invoiceDate));
      products=productSnap.docs.map(d=>{const v=d.data();return{id:d.id,name:String(v.name??''),sku:String(v.sku??''),unit:String(v.unit??'pcs'),purchaseCost:Number(v.purchaseCost??0),batchTracking:v.batchTracking!==false,expiryTracking:v.expiryTracking===true,status:String(v.status??'active')};}).filter(p=>p.status==='active');
      suppliers=supplierSnap.docs.map(d=>{const v=d.data();return{id:d.id,name:String(v.name??v.supplierName??''),gstin:String(v.gstin??''),paymentTermsDays:Number(v.paymentTermsDays??0),stateCode:String(v.stateCode??'')};}).filter(s=>s.name&&String(supplierSnap.docs.find(d=>d.id===s.id)?.data().status??'active')==='active').sort((a,b)=>a.name.localeCompare(b.name));
      progressRows=progressSnap.docs.map(d=>{const v=d.data();return{id:d.id,purchaseInvoiceId:String(v.purchaseInvoiceId??''),purchaseNo:String(v.purchaseNo??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),lineIndex:Number(v.lineIndex??0),productId:String(v.productId??''),orderedQty:Number(v.orderedQty??0),receivedQty:Number(v.receivedQty??0),lastReceiptId:String(v.lastReceiptId??''),lastReceiptQty:Number(v.lastReceiptQty??0)};});
      poDeliveryRows=poDeliverySnap.docs.map(d=>({id:d.id,receivedQty:Number(d.data().receivedQty??0),purchaseOrderId:String(d.data().purchaseOrderId??''),lineIndex:Number(d.data().lineIndex??0)}));
      poGoodsRows=poGoodsSnap.docs.map(d=>({id:d.id,receivedQty:Number(d.data().receivedQty??0),purchaseOrderId:String(d.data().purchaseOrderId??''),lineIndex:Number(d.data().lineIndex??0)}));
      batches=batchSnap.docs.map(d=>({id:d.id,productId:String(d.data().productId??''),batchNo:String(d.data().batchNo??'')}));

      if(selectedKey&&!lineRows.some((r:LineRow)=>r.key===selectedKey))selectedKey='';
    }catch(e){if(current()){authorized=false;clearPurchaseDisplay();error=e instanceof Error?e.message:'Unable to load purchase invoices.';}}
    finally{if(current())loading=false;}
  }

  async function loadInvoiceAudit(invoiceId:string){
    if(!db||!authorized||loading||!invoiceId||selectedInvoiceId!==invoiceId||tab!=='register'||!displayUid||auth?.currentUser?.uid!==displayUid)return;
    const uid=displayUid,role=displayRole,epoch=purchaseLoadEpoch,attempt=++auditAttempt;
    const current=()=>epoch===purchaseLoadEpoch&&attempt===auditAttempt&&displayUid===uid&&displayRole===role&&auth?.currentUser?.uid===uid&&authorized&&selectedInvoiceId===invoiceId&&tab==='register';
    auditLoading=true;auditReadyFor='';auditError='';purchaseInvoiceAuditRows=[];
    try{
      // The existing selected-invoice history filter only matches exact
      // purchaseInvoiceId. Missing/other IDs were never shown as this invoice.
      const snap=await getDocs(query(collection(db,'purchaseInvoiceAudit'),where('purchaseInvoiceId','==',invoiceId)));
      if(!current())return;
      if(snap.metadata.fromCache||snap.metadata.hasPendingWrites)throw Error('Invoice history requires server confirmation.');
      purchaseInvoiceAuditRows=snap.docs.filter(d=>d.data().purchaseInvoiceId===invoiceId).map(d=>({id:d.id,...d.data()}));auditReadyFor=invoiceId;
    }catch(e){if(current())auditError=e instanceof Error?e.message:'Invoice history unavailable.';}
    finally{if(current())auditLoading=false;}
  }
  $effect(()=>{const id=selectedInvoiceId,show=tab==='register'&&!!id&&authorized&&!loading&&!!displayUid;void displayRole;untrack(()=>{if(show)void loadInvoiceAudit(id);else{auditAttempt++;auditLoading=false;auditReadyFor='';auditError='';purchaseInvoiceAuditRows=[];}});});
  async function loadReceiptDisplay(){
    if(!db||!authorized||loading||tab!=='receipts'||!displayUid||auth?.currentUser?.uid!==displayUid||receiptsReady||receiptsLoading)return;
    const uid=displayUid,role=displayRole,epoch=purchaseLoadEpoch,attempt=++receiptDisplayAttempt;
    const current=()=>epoch===purchaseLoadEpoch&&attempt===receiptDisplayAttempt&&displayUid===uid&&displayRole===role&&auth?.currentUser?.uid===uid&&authorized;
    receiptsLoading=true;receiptsError='';receipts=[];
    try{
      const receiptSnap=await getDocs(collection(db,'purchaseGoodsReceipts'));if(!current())return;
      if(receiptSnap.metadata.fromCache||receiptSnap.metadata.hasPendingWrites)throw Error('Goods receipt history requires server confirmation.');
      receipts=receiptSnap.docs.map(d=>{const v=d.data();return{id:d.id,receiptNo:String(v.receiptNo??d.id),purchaseNo:String(v.purchaseNo??''),supplierName:String(v.supplierName??''),productName:String(v.productName??''),sku:String(v.sku??''),batchNo:String(v.batchNo??''),quantity:Number(v.quantity??0),saleableQty:Number(v.saleableQty??v.quantity??0),damagedQty:Number(v.damagedQty??0),damageStatus:String(v.damageStatus??'none'),warehouseId:String(v.warehouseId??''),exhibitionId:String(v.exhibitionId??''),exhibitionName:String(v.exhibitionName??''),receivedDate:String(v.receivedDate??''),createdAt:v.createdAt};}).sort((a:Receipt,b:Receipt)=>b.receivedDate.localeCompare(a.receivedDate)).slice(0,100);
      receiptsReady=true;
    }catch(e){if(current())receiptsError=e instanceof Error?e.message:'Goods receipts unavailable.';}
    finally{if(current())receiptsLoading=false;}
  }
  $effect(()=>{const show=tab==='receipts'&&authorized&&!loading&&!!displayUid;void displayRole;untrack(()=>{if(show)void loadReceiptDisplay();});});

  async function receiveGoods(){
    if(saving||invoiceActionSaving||recoveryBlocked)return;if(grnPending){await submitGrn();return;}if(pendingAny()){pendingError();return;}
    if(!functions||!auth?.currentUser||!authorized||!canReceiveStock||!selectedGrnInvoice||selectedGrnLines.length===0){error='Select at least one eligible product line for this GRN.';return;}
    const operator=auth.currentUser.uid;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(grnReceivedDate)||selectedGrnLines.length>MAX_PURCHASE_LINES){error='Enter a valid receipt date and at most 60 product lines.';return;}
    const lines:GrnLinePayload[]=[];
    for(const row of selectedGrnLines){
      const draft=grnLineDrafts[row.key];if(!draft){error='Missing batch details for '+row.item.productName;return;}
      const qty=Number(draft.quantity),damagedQty=Number(draft.damagedQty??0),batchNo=draft.batchNo.trim();
      if(!batchNo||!Number.isInteger(qty)||qty<=0||(qty>row.pending||row.poId&&qty>row.deliveryPending)){error='Enter valid batch and pending quantity for '+row.item.productName;return;}
      if(!Number.isSafeInteger(damagedQty)||damagedQty<0||damagedQty>qty){error='Damaged quantity must be a whole number from zero to received quantity for '+row.item.productName;return;}
      if(row.product?.expiryTracking&&!draft.expiryDate){error='Expiry date is required for '+row.item.productName;return;}
      if((draft.mfgDate&&!monthDay(draft.mfgDate))||(draft.expiryDate&&!monthDay(draft.expiryDate,true))||(draft.mfgDate&&draft.expiryDate&&draft.expiryDate<draft.mfgDate)){error='Expiry date cannot precede manufacturing date.';return;}
      if(draft.expiryDate&&monthDay(draft.expiryDate,true)<today){error='Expired stock cannot be received.';return;}
      lines.push({lineIndex:row.lineIndex,expectedProductId:String(row.item.productId),batchNo,mfgDate:monthDay(draft.mfgDate),expiryDate:monthDay(draft.expiryDate,true),quantity:qty,note:draft.note.trim(),...(damagedQty>0?{damagedQty}:{})});
    }
    const batchKeys=lines.map(i=>i.expectedProductId+'|'+i.batchNo.toLowerCase());
    if(new Set(batchKeys).size!==batchKeys.length){error='The same product batch is entered more than once in this GRN.';return;}
    if(!validReceiptEvent(grnWarehouseId,grnExhibitionId)){error='Select a currently configured exhibition for this receipt, or choose shared stock.';return;}
    const payload:GrnPayload={invoiceId:selectedGrnInvoice.id,warehouseId:grnWarehouseId,...(grnExhibitionId?{exhibitionId:grnExhibitionId}:{}),receivedDate:grnReceivedDate,requestId:crypto.randomUUID(),lines};
    if(!persistPurchase({kind:'grn',uid:operator,payload}))return;grnPending={uid:operator,payload};await submitGrn();
  }
  async function submitGrn(){
    const p=grnPending;if(!p||saving||invoiceActionSaving||!functions||auth?.currentUser?.uid!==p.uid||!authorized||!canReceiveStock)return;
    saving=true;error='';notice='';
    try{const result=await httpsCallable<GrnPayload,{recorded:boolean;receiptNo:string;exhibitionId?:string;lines:{qty:number;productName:string;damagedQty?:number;saleableQty?:number}[]}>(functions,'recordPurchaseGoodsReceipt')($state.snapshot(p.payload));if(!result.data.recorded||!result.data.receiptNo||result.data.exhibitionId!==p.payload.exhibitionId||result.data.lines.length!==p.payload.lines.length||p.payload.lines.some((line,i)=>line.damagedQty&& (result.data.lines[i].damagedQty!==line.damagedQty||result.data.lines[i].saleableQty!==line.quantity-line.damagedQty)))throw new Error('Goods receipt not confirmed.');clearPurchase(p.uid);if(auth?.currentUser?.uid!==p.uid)return;notice='GRN '+result.data.receiptNo+' completed atomically. '+result.data.lines.map(l=>l.productName+': '+(l.saleableQty??l.qty)+' saleable'+(l.damagedQty?' · '+l.damagedQty+' damaged':'')).join(', ')+'.';closeGrn();await load();}
    catch(e){rejectPurchase(e,p.uid,'Goods receipt not saved.');}finally{saving=false;}
  }

  // Start the initial Firestore load when Firebase resolves the signed-in user.
  // Without this subscription, the page remains on its initial loading state forever.
  if (auth) {
    observeComponentAuth(auth, () => {
      const uid=auth?.currentUser?.uid;if(uid)restorePurchase(uid);else{manualPending=null;editPending=null;grnPending=null;recoveryBlocked=false;}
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
<header class="purchase-head"><div><p class="eyebrow">INVENTORY</p><h1>Purchases</h1><p class="muted">Supplier bills &amp; physical stock</p></div><div class="purchase-head-actions">{#if canCreateInvoice&&!showManualInvoiceForm}<button class="primary" onclick={openManualInvoice}>＋ New purchase</button>{/if}<button class="secondary" onclick={load} disabled={loading} aria-label="Refresh purchases">↻</button></div></header>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if recoveryBlocked}<div class="message error">Purchase recovery unavailable in this tab. Review the register before starting another purchase change.</div>{/if}
{#if manualPending}<div class="message error">Invoice awaiting confirmation. <button class="primary" onclick={submitManual} disabled={saving||loading||!authorized}>Retry same supplier invoice</button></div>{/if}
{#if editPending}<div class="message error">Correction awaiting confirmation. <button class="primary" onclick={submitEdit} disabled={invoiceActionSaving||loading||!authorized}>Retry same invoice correction</button></div>{/if}
{#if grnPending}<div class="message error">Goods receipt awaiting confirmation. <button class="primary" onclick={submitGrn} disabled={saving||loading||!authorized}>Retry same goods receipt</button></div>{/if}
{#if loading}<section class="panel empty">Loading purchase invoices and receipts…</section>{:else if !authorized}<section class="panel empty">Purchases access unavailable. Check your role assignment and Firestore permissions.</section>{:else}
{#if !showManualInvoiceForm}
<nav class="purchase-tabs" aria-label="Purchases workspace">
 <button class:active={tab==='register'} onclick={()=>{tab='register';selectedGrnInvoiceId='';}}>Bills <b>{invoices.length}</b></button>
 <button class:active={tab==='remaining'} onclick={()=>{tab='remaining';selectedInvoiceId='';}}>Pending stock <b>{pendingUnits}</b></button>
 <button class:active={tab==='receipts'} onclick={()=>{tab='receipts';selectedGrnInvoiceId='';}}>Receipts</button>
 <button class:active={tab==='matching'} onclick={()=>{tab='matching';selectedGrnInvoiceId='';}}>PO matching</button>
</nav>
<div class="purchase-kpis"><div><span>Billed units</span><strong>{orderedUnits.toLocaleString('en-IN')}</strong></div><div><span>Received</span><strong>{receivedUnits.toLocaleString('en-IN')}</strong></div><div><span>Pending</span><strong>{pendingUnits.toLocaleString('en-IN')}</strong></div><div><span>Complete bills</span><strong>{completedInvoices}</strong></div></div>
{/if}
{#if !showManualInvoiceForm&&tab==='matching'}
<section class="panel"><div class="section-head"><div><p class="eyebrow">THREE-WAY RECONCILIATION</p><h2>PO · Supplier Delivery · Goods Receipt</h2><p class="muted">Line-level comparison of ordered quantity, supplier-delivered quantity and stock actually received.</p></div></div><div class="stats"><div class="stat"><span>PO-linked lines</span><strong>{poLinkedLines.length}</strong></div><div class="stat"><span>Fully matched lines</span><strong>{threeWayMatchedLines}</strong></div><div class="stat"><span>Delivery vs PO differences</span><strong>{poDeliveryVarianceLines.length}</strong></div><div class="stat"><span>Goods receipt vs delivery differences</span><strong>{goodsReceiptVarianceLines.length}</strong></div></div>{#if poLinkedLines.length===0}<p class="empty-cell">No PO-linked invoice lines are available for three-way matching.</p>{:else}<div class="table-wrap"><table class="matching-table"><thead><tr><th>Purchase / Supplier invoice</th><th>Product</th><th>PO qty</th><th>Delivered</th><th>Goods received</th><th>PO ↔ Delivery</th><th>Delivery ↔ GRN</th></tr></thead><tbody>{#each poLinkedLines as row (row.key)}<tr><td><b>{row.invoice.purchaseNo}</b><small>{row.invoice.supplierInvoiceNo}</small></td><td>{row.item.productName}<small>{row.item.sku}</small></td><td>{row.ordered}</td><td>{row.delivered}</td><td>{row.received}</td><td><span class="status" class:done={row.ordered===row.delivered}>{row.ordered===row.delivered?'Matched':row.delivered<row.ordered?'Short delivery':'Over delivery'}</span></td><td><span class="status" class:done={row.delivered===row.received}>{row.delivered===row.received?'Matched':row.received<row.delivered?'GRN pending':'GRN exceeds delivery'}</span></td></tr>{/each}</tbody></table></div>{/if}</section>
{/if}
{#if showManualInvoiceForm}
<section class="manual-invoice-form new-purchase">
 <div class="purchase-form-title"><div><p class="eyebrow">NEW BILL</p><h2>Purchase &amp; stock entry</h2><p class="muted">One save. Full bill amount, only good stock in inventory.</p></div><button class="secondary" onclick={closeManualInvoice} disabled={saving||!!manualPending}>← Bills</button></div>
 <div class="purchase-entry-grid">
 <section class="purchase-fields"><h3>1 · Supplier bill</h3>
  <div class="manual-invoice-grid">
   <label class="wide">Supplier *<select aria-label="Supplier *" bind:value={manualSupplierId} disabled={saving||!!manualPending}><option value="">Select supplier</option>{#each suppliers as supplier}<option value={supplier.id}>{supplier.name}{supplier.gstin?' · '+supplier.gstin:''}</option>{/each}</select></label>
   <label class="wide">Supplier invoice number *<input bind:value={manualSupplierInvoiceNo} disabled={saving||!!manualPending} placeholder="As printed on bill"/></label>
   <label>Invoice date *<input type="date" bind:value={manualInvoiceDate} disabled={saving||!!manualPending}/></label>
   <label>Warehouse<select aria-label="Warehouse" bind:value={manualWarehouseId} onchange={()=>manualExhibitionId=""} disabled={saving||!!manualPending}><option value="store">Store</option><option value="exhibition">Exhibition stock</option><option value="online">Online</option></select></label>
  {#if manualWarehouseId==='exhibition'}<label>Exhibition location<select aria-label="Exhibition location" bind:value={manualExhibitionId} disabled={saving||!!manualPending||receiptEventsLoading}>{#if manualExhibitionId&&!receiptEvents.some(e=>e.id===manualExhibitionId)}<option value={manualExhibitionId} disabled>Selected event · unavailable / review required</option>{/if}<option value="">Shared Exhibition stock</option>{#each receiptEvents as event (event.id)}<option value={event.id}>{event.eventName} · {event.venue} · {event.city}</option>{/each}</select>{#if receiptEventsError}<small>{receiptEventsError} <button type="button" onclick={()=>{receiptEventsError='';void loadReceiptEvents();}}>Retry</button></small>{:else if receiptEventsLoading}<small>Loading event locations…</small>{/if}</label>{/if}

   <details class="wide purchase-advanced"><summary>Bill details · due date, tax, receipt date &amp; notes</summary><div class="manual-invoice-grid">
   <label>Due date<input type="date" bind:value={manualDueDate} disabled={saving||!!manualPending}/></label>
   <label>Tax treatment<select bind:value={manualTaxType} disabled={saving||!!manualPending}><option value="same">CGST + SGST</option><option value="inter">IGST</option></select></label>
   <label>Received date<input type="date" bind:value={manualReceivedDate} disabled={saving||!!manualPending}/></label>
   <label class="wide">Notes<textarea bind:value={manualNotes} disabled={saving||!!manualPending} placeholder="Optional invoice notes"></textarea></label>
   </div></details>
  </div>
 </section>
 <section class="purchase-editor"><div class="manual-lines-head"><h3>2 · Products &amp; stock</h3><span class="status done">{readyLines} ready / {manualLines.length}</span></div>
 {#if activeLine}
  {@const line=activeLine}{@const i=manualActive}
  <div class="manual-line">
   <label class="product-field">Product *<select aria-label="Product *" bind:this={manualProductSelect} value={line.productId} disabled={saving||!!manualPending} onchange={(e)=>chooseManualProduct(i,e.currentTarget.value)}><option value="">Select product</option>{#each products as product}<option value={product.id}>{product.name}{product.sku?' · '+product.sku:''}</option>{/each}</select></label>
   <label>Billed qty<input type="number" min="1" step="1" value={line.quantity} disabled={saving||!!manualPending} oninput={(e)=>updateManualLine(i,'quantity',e.currentTarget.value)}/></label>
   <label>Received qty<input type="number" min="0" max={line.quantity} step="1" value={line.receivedQty} disabled={saving||!!manualPending} oninput={(e)=>updateManualLine(i,'receivedQty',e.currentTarget.value)}/></label>
   <label>Damaged<input type="number" min="0" max={line.receivedQty} step="1" value={line.damagedQty} disabled={saving||!!manualPending} oninput={(e)=>updateManualLine(i,'damagedQty',e.currentTarget.value)}/></label>
   <label>Rate type<select aria-label="Rate type" value={line.rateIncludesGst?'inclusive':'exclusive'} disabled={saving||!!manualPending} onchange={e=>updateRateMode(i,e.currentTarget.value)}><option value="exclusive">Without GST (GST extra)</option><option value="inclusive">With GST (GST included)</option></select></label>
   <label>Rate (₹)<input type="number" min="0" step="any" value={line.unitCost} disabled={saving||!!manualPending} oninput={(e)=>updateManualLine(i,'unitCost',e.currentTarget.value)}/></label>
   <label>GST %<input type="number" min="0" max="100" step="0.01" value={line.gstRate} disabled={saving||!!manualPending} oninput={(e)=>updateManualLine(i,'gstRate',e.currentTarget.value)}/></label>
   {#if line.receivedQty>0}
   <label>Batch number *<input value={line.batchNo} disabled={saving||!!manualPending} oninput={e=>updateManualBatch(i,'batchNo',e.currentTarget.value)}/></label>
   <label class="month-field">Manufactured · month/year<input type="month" value={line.mfgDate} disabled={saving||!!manualPending} onchange={e=>updateManualBatch(i,'mfgDate',e.currentTarget.value)}/></label>
   <label class="month-field">Expiry · month/year<input type="month" value={line.expiryDate} disabled={saving||!!manualPending} onchange={e=>updateManualBatch(i,'expiryDate',e.currentTarget.value)}/></label>
   {:else}<p class="pending-line product-field">No goods received for this item; full billed quantity remains pending.</p>{/if}
   {#if line.rateIncludesGst}<small class="product-field" style="color:#455f4e">Taxable per unit: {line.quantity>0?(taxablePaise(line)/(100*line.quantity)).toLocaleString('en-IN',{maximumFractionDigits:6}):'—'} · GST {fmt(taxPaise(line)/100)}</small>{/if}
   <div class="entry-metrics product-field"><div class="line-total"><span>Saleable</span><b>{Math.max(0,line.receivedQty-line.damagedQty)}</b></div><div class="line-total"><span>Not received</span><b>{Math.max(0,line.quantity-line.receivedQty)}</b></div><div class="line-total"><span>Line total</span><b>{fmt((taxablePaise(line)+taxPaise(line))/100)}</b></div></div>
   <div class="line-actions product-field"><button class="secondary" onclick={()=>removeManualLine(i)} disabled={saving||!!manualPending}>Remove</button><button class="secondary" onclick={()=>saveManualLine()} disabled={!lineValid(line)||saving||!!manualPending}>Save item</button><button class="primary" onclick={()=>saveManualLine(true)} disabled={!lineValid(line)||saving||!!manualPending||manualLines.length>=MAX_PURCHASE_LINES}>Save &amp; add next</button></div>
  </div>
 {:else}<button class="primary add-product" onclick={addManualInvoiceLine} disabled={saving||!!manualPending||manualLines.length>=MAX_PURCHASE_LINES}>＋ Add product</button>{/if}
 <div class="saved-products">{#each manualLines as line,i}{#if i!==manualActive}<article class="purchase-item"><div><strong>{line.productName||'Incomplete item'}</strong><small>{line.sku} {line.batchNo?' · '+line.batchNo:''} {line.expiryDate?' · Exp '+line.expiryDate:''}{line.rateIncludesGst?' · GST included':''}</small><div class="item-chips"><span>Billed {line.quantity}</span><span>Received {line.receivedQty}</span><span>Good {Math.max(0,line.receivedQty-line.damagedQty)}</span>{#if line.damagedQty}<span class="warn">Damaged {line.damagedQty}</span>{/if}{#if line.quantity>line.receivedQty}<span class="warn">Pending {line.quantity-line.receivedQty}</span>{/if}</div></div><div class="item-end"><b>{fmt((taxablePaise(line)+taxPaise(line))/100)}</b><button class="text-action" disabled={saving||!!manualPending} onclick={()=>{manualActive=i;void focusManualProduct();}}>Edit</button></div></article>{/if}{/each}</div>
 </section>
 </div>
 <div class="purchase-bottom"><div class="manual-total"><div><span>Billed</span><b>{manualBillQty}</b></div><div><span>Received</span><b>{manualReceivedQty}</b></div><div><span>Damaged</span><b>{manualDamagedQty}</b></div><div><span>Saleable</span><b>{manualReceivedQty-manualDamagedQty}</b></div><div><span>Pending</span><b>{manualBillQty-manualReceivedQty}</b></div><div><span>Taxable value</span><b>{fmt(manualTaxableTotal)}</b></div><div><span>GST</span><b>{fmt(manualTaxTotal)}</b></div><div><span>Invoice total</span><strong>{fmt(manualGrandTotal)}</strong></div></div>
 <div class="form-actions"><small>Draft saved in this tab · up to 60 lines</small><button class="secondary" onclick={discardManual} disabled={saving||!!manualPending}>Discard</button><button class="primary" onclick={saveManualInvoice} disabled={saving}>{saving?'Saving…':'Save purchase & stock'}</button></div></div>
</section>
{:else if tab==='register'}
<section class="panel invoice-register">
 <div class="section-head"><div><h2>Purchase register</h2><p class="muted">Bills, payments and supplier balances</p></div><div class="register-actions"><button class="secondary" onclick={exportInvoiceRegister} disabled={invoiceRegisterRows.length===0}>Export CSV</button></div></div>
 <div class="register-filters">
  <input bind:value={invoiceSearch} placeholder="Search purchase no., supplier invoice, supplier, GSTIN…" aria-label="Search purchase invoices" />
  <select bind:value={invoiceSupplierFilter} aria-label="Filter supplier"><option value="all">All suppliers</option>{#each invoiceSuppliers as supplier (supplier.id)}<option value={supplier.id}>{supplier.name}</option>{/each}</select>
  <select bind:value={invoicePaymentFilter} aria-label="Filter payment status"><option value="all">All payment statuses</option><option value="paid">Paid</option><option value="partial">Part paid</option><option value="unpaid">Unpaid</option><option value="overdue">Overdue</option></select>
  <label>Invoice from<input type="date" bind:value={invoiceDateFrom}/></label><label>Invoice to<input type="date" bind:value={invoiceDateTo}/></label>
  <button class="secondary" onclick={()=>{invoiceSearch='';invoiceSupplierFilter='all';invoicePaymentFilter='all';invoiceDateFrom='';invoiceDateTo='';}}>Clear filters</button>
 </div>
 <div class="register-summary"><div><span>Invoices shown</span><b>{invoiceRegisterRows.length} / {invoices.length}</b></div><div><span>Invoice value shown</span><b>{fmt(invoiceRegisterTotal)}</b></div><div><span>Outstanding shown</span><b>{fmt(invoiceRegisterDue)}</b></div></div>
 <div class="table-wrap"><table class="bills-table"><thead><tr><th>Purchase / Supplier invoice</th><th>Supplier</th><th>Invoice date</th><th>Due date</th><th>Invoice value</th><th>Paid</th><th>Returns</th><th>Outstanding</th><th>Payment status</th><th></th></tr></thead><tbody>
 {#each invoiceRegisterRows as inv (inv.id)}<tr><td><b>{inv.purchaseNo}</b><small>{inv.supplierInvoiceNo||'Supplier invoice no. not entered'}</small></td><td>{inv.supplierName||'—'}<small>{inv.supplierGstin||'GSTIN not provided'}</small></td><td>{inv.invoiceDate||'—'}</td><td>{inv.dueDate||'—'}</td><td>{fmt(inv.totalAmount)}</td><td>{fmt(inv.paidAmount)}</td><td>{fmt(inv.purchaseReturnAmount)}</td><td><b class:pending={Number(inv.netBalanceDue??inv.balanceDue??0)>0}>{fmt(Math.max(0,Number(inv.netBalanceDue??inv.balanceDue??0)))}</b></td><td><span class="status" class:done={invoicePaymentLabel(inv)==='Paid'} class:partial={invoicePaymentLabel(inv)==='Part paid'} class:overdue={invoicePaymentLabel(inv)==='Overdue'}>{invoicePaymentLabel(inv)}</span></td><td><button class="text-action" onclick={()=>openInvoice(inv)}>Details</button></td></tr>{/each}
 {#if invoiceRegisterRows.length===0}<tr><td colspan="10" class="empty-cell">No supplier invoices match the selected filters.</td></tr>{/if}
 </tbody></table></div>
 <p class="footer-note">Outstanding uses the saved net balance due when available, falling back to balance due. This register is read-only; payment allocation and purchase-return posting remain in their existing workflows.</p>
</section>

{#if selectedInvoice&&tab==='register'&&!showManualInvoiceForm}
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
  <div class="table-wrap"><table class="details-table"><thead><tr><th>Product / SKU</th><th>HSN</th><th>Qty</th><th>Unit cost</th><th>GST</th><th>Taxable value</th><th>Line total</th><th>Goods received</th></tr></thead><tbody>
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
   <div class="section-head"><div><h3 class="detail-subtitle">Invoice change history</h3><p class="muted">Read-only record of supplier invoice metadata corrections.</p></div><span class="status">{auditLoading?'Loading…':auditReadyFor===selectedInvoiceId?selectedInvoiceAudit.length+' changes':'Not verified'}</span></div>
   {#if auditLoading}<p role="status">Loading invoice change history…</p>{:else if auditError}<p role="alert">{auditError} <button type="button" onclick={()=>loadInvoiceAudit(selectedInvoiceId)}>Retry history</button></p>{:else if auditReadyFor!==selectedInvoiceId}<p>Invoice history not verified.</p>{:else if selectedInvoiceAudit.length===0}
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
{/if}
{#if !showManualInvoiceForm&&tab==='remaining'}
{#if selectedGrnInvoice}
<section class="panel receipt-form">
 <div class="section-head"><div><p class="eyebrow">REMAINING STOCK · EXISTING PURCHASE</p><h2>{selectedGrnInvoice.purchaseNo} · {selectedGrnInvoice.supplierInvoiceNo}</h2><p class="muted">{selectedGrnInvoice.supplierName} · Select product lines and enter batch-wise details.</p></div><button class="text-button" onclick={closeGrn} disabled={saving||!!grnPending}>Close</button></div>
 <div class="form-grid grn-header">
  <label>Stock received date *<input type="date" bind:value={grnReceivedDate} disabled={saving||!!grnPending}/></label>
  <label>Destination warehouse *<select bind:value={grnWarehouseId} onchange={()=>grnExhibitionId=""} disabled={saving||!!grnPending}><option value="store">Store Warehouse</option><option value="online">Online Warehouse</option><option value="exhibition">Exhibition Warehouse</option></select></label>
  {#if grnWarehouseId==='exhibition'}<label>Exhibition location<select aria-label="Exhibition location" bind:value={grnExhibitionId} disabled={saving||!!grnPending||receiptEventsLoading}>{#if grnExhibitionId&&!receiptEvents.some(e=>e.id===grnExhibitionId)}<option value={grnExhibitionId} disabled>Selected event · unavailable / review required</option>{/if}<option value="">Shared Exhibition stock</option>{#each receiptEvents as event (event.id)}<option value={event.id}>{event.eventName} · {event.venue} · {event.city}</option>{/each}</select>{#if receiptEventsError}<small>{receiptEventsError} <button type="button" onclick={()=>{receiptEventsError='';void loadReceiptEvents();}}>Retry</button></small>{:else if receiptEventsLoading}<small>Loading event locations…</small>{/if}</label>{/if}

  <div class="grn-selected-count"><b>{selectedGrnLines.length}</b><span>product lines selected</span></div>
 </div>
 <div class="table-wrap"><table class="grn-lines"><thead><tr><th>Include</th><th>Product</th><th>Pending / delivered</th><th>Batch number *</th><th>Received *</th><th>Damaged</th><th>Saleable</th><th>Mfg date</th><th>Expiry date</th><th>Line note</th></tr></thead><tbody>
 {#each selectedGrnInvoiceLines as row (row.key)}
  {@const draft=grnLineDrafts[row.key]}
  <tr><td><input type="checkbox" checked={grnSelectedKeys.includes(row.key)} disabled={saving||!!grnPending||(!row.product)||(row.poId?row.deliveryPending<=0:row.pending<=0)} onchange={(e)=>toggleGrnLine(row.key,e.currentTarget.checked)}/></td>
   <td><b>{row.item.productName||'Unmapped product'}</b><small>{row.item.sku||'No SKU'} · {row.product?.expiryTracking?'Expiry tracked':'Standard batch'}</small></td>
   <td>{row.poId?row.deliveryPending:row.pending} / {row.pending}</td>
   <td><input value={draft?.batchNo??''} disabled={!grnSelectedKeys.includes(row.key)||saving||!!grnPending} placeholder="Batch no." oninput={(e)=>updateGrnDraft(row.key,'batchNo',e.currentTarget.value)}/></td>
   <td><input type="number" min="1" max={row.poId?Math.min(row.pending,row.deliveryPending):row.pending} step="1" value={draft?.quantity??1} disabled={!grnSelectedKeys.includes(row.key)||saving||!!grnPending} oninput={(e)=>updateGrnDraft(row.key,'quantity',Number(e.currentTarget.value))}/></td>
   <td><input aria-label={`Damaged quantity for ${row.item.productName}`} type="number" min="0" max={draft?.quantity??1} step="1" value={draft?.damagedQty??0} disabled={!grnSelectedKeys.includes(row.key)||saving||!!grnPending} oninput={(e)=>updateGrnDraft(row.key,'damagedQty',Number(e.currentTarget.value))}/></td>
   <td>{Math.max(0,(draft?.quantity??1)-(draft?.damagedQty??0))}</td>
   <td><input type="month" value={draft?.mfgDate??''} disabled={!grnSelectedKeys.includes(row.key)||saving||!!grnPending} oninput={(e)=>updateGrnDraft(row.key,'mfgDate',e.currentTarget.value)}/></td>
   <td><input type="month" value={draft?.expiryDate??''} disabled={!grnSelectedKeys.includes(row.key)||saving||!!grnPending} oninput={(e)=>updateGrnDraft(row.key,'expiryDate',e.currentTarget.value)}/></td>
   <td><input value={draft?.note??''} disabled={!grnSelectedKeys.includes(row.key)||saving||!!grnPending} placeholder="Optional" oninput={(e)=>updateGrnDraft(row.key,'note',e.currentTarget.value)}/></td>
  </tr>
 {/each}
 {#if selectedGrnInvoiceLines.length===0}<tr><td colspan="10" class="empty-cell">No product lines found for this invoice.</td></tr>{/if}
 </tbody></table></div>
 <p class="hint">All selected product lines share one GRN number, received date and destination warehouse. Each product keeps its own batch, expiry and quantity. All lines commit together. Damaged units count as received but do not enter saleable inventory. The full supplier invoice and payment balance remain unchanged; damage resolution stays pending. Maximum 60 lines per receipt.</p>
 <div class="actions"><button class="secondary" onclick={closeGrn} disabled={saving||!!grnPending}>Cancel</button><button class="primary" onclick={receiveGoods} disabled={saving||selectedGrnLines.length===0}>{saving?'Posting stock…':grnPending?'Retry same stock receipt':`Confirm remaining stock · ${selectedGrnLines.length} lines`}</button></div>
</section>
{/if}
<section class="panel"><div class="toolbar"><input bind:value={search} placeholder="Search purchase no., supplier, product, SKU…"/><select bind:value={statusFilter}><option value="all">All receipt statuses</option><option value="pending">Pending</option><option value="partial">Part received</option><option value="received">Received</option></select></div>
<div class="table-wrap"><table class="pending-table"><thead><tr><th>Purchase / Supplier invoice</th><th>Supplier</th><th>Product</th><th>Ordered</th><th>In stock / delivered</th><th>Available to receive</th><th>Unit cost</th><th>Status</th><th></th></tr></thead><tbody>
{#each searchFiltered as row (row.key)}<tr><td><button class="invoice-link" onclick={()=>openInvoice(row.invoice)} title="Open purchase invoice details">{row.invoice.purchaseNo}</button><small>{row.invoice.supplierInvoiceNo} · {row.invoice.invoiceDate}</small></td><td>{row.invoice.supplierName}</td><td><b>{row.item.productName||'Unmapped invoice line'}</b><small>{row.item.sku||'No SKU'}</small></td><td>{row.ordered}</td><td>{row.received}<small>{row.poId?`${row.delivered} delivered`:'Invoice-only'}</small></td><td><b class:pending={row.pending>0}>{row.poId?row.deliveryPending:row.pending}</b></td><td>{fmt(row.unitCost)}</td><td><span class="status" class:done={row.pending<=0} class:partial={row.received>0&&row.pending>0}>{statusFor(row)}</span></td><td>{#if row.pending>0&&row.product&&canReceiveStock}<button class="text-action" onclick={()=>openGrn(row)}>Receive remaining</button>{:else if row.pending>0&&row.product}<span class="hint">Inventory team receives</span>{:else if !row.product}<span class="hint">No product link</span>{:else}<span class="hint">Complete</span>{/if}</td></tr>{/each}
{#if searchFiltered.length===0}<tr><td colspan="9" class="empty-cell">No purchase invoice lines match the selected filter.</td></tr>{/if}
</tbody></table></div><p class="footer-note">For PO-linked invoices, supplier delivery is recorded once in Purchase Orders and reused here. A multi-product GRN groups selected lines under one receipt number and warehouse; each line creates its own Inventory batch and purchase_inward movement. Supplier payable is not changed by physical stock receipt.</p></section>
{/if}
{#if !showManualInvoiceForm&&tab==='receipts'}<section class="panel"><div class="section-head"><div><h2>Recent goods receipts</h2><p class="muted">Latest 100 receipts across suppliers.</p></div></div><div class="table-wrap"><table class="receipts-table"><thead><tr><th>Receipt no.</th><th>Date</th><th>Purchase no.</th><th>Supplier</th><th>Product / SKU</th><th>Batch</th><th>Warehouse</th><th>Received</th><th>Saleable</th><th>Damaged</th></tr></thead><tbody>{#if receiptsLoading}<tr><td colspan="10">Loading goods receipts…</td></tr>{:else if receiptsError}<tr><td colspan="10" role="alert">{receiptsError} <button type="button" onclick={loadReceiptDisplay}>Retry receipts</button></td></tr>{:else if receiptsReady}{#each receipts as r (r.id)}<tr><td><b>{r.receiptNo}</b></td><td>{r.receivedDate}</td><td>{r.purchaseNo}</td><td>{r.supplierName}</td><td>{r.productName}<small>{r.sku}</small></td><td>{r.batchNo}</td><td>{r.warehouseId||'—'}{#if r.exhibitionId}<small>{r.exhibitionName||r.exhibitionId}</small>{:else if r.warehouseId==='exhibition'}<small>Shared stock</small>{/if}</td><td>{r.quantity}</td><td>{r.saleableQty}</td><td>{r.damagedQty}{#if r.damagedQty>0}<small>Supplier resolution pending</small>{/if}</td></tr>{/each}{#if receipts.length===0}<tr><td colspan="10" class="empty-cell">No goods receipts recorded yet.</td></tr>{/if}{:else}<tr><td colspan="10">Receipt history not verified.</td></tr>{/if}</tbody></table></div></section>
{/if}
{/if}
</div>
