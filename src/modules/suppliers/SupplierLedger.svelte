<script lang="ts">
  import RecordPager from '../shared/RecordPager.svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';
  import { allocateSupplierPayment } from './supplierPaymentAllocation.mjs';

  type Supplier={id:string;name:string;supplierCode:string;mobile:string;gstin:string;type:string;state:string;stateCode:string;paymentTermsDays:number;openingBalance:number;openingBalanceDate:string;status:string};
  type Product={id:string;name:string;sku:string;hsn:string;unit:string;purchaseCost:number;gstRate:number};
  type PurchaseLine={productId:string;productName:string;sku:string;hsn:string;unit:string;quantity:number;unitCost:number;gstRate:number};
  type PurchaseInvoice={id:string;purchaseNo:string;supplierInvoiceNo:string;supplierId:string;supplierName:string;invoiceDate:string;dueDate:string;status:string;paymentStatus:string;totalAmount:number;paidAmount:number;balanceDue:number;purchaseReturnAmount:number;netBalanceDue:number;taxableTotal:number;cgstTotal:number;sgstTotal:number;igstTotal:number;items:PurchaseLine[];taxType:string;notes:string;lastPaymentId:string};
  type SupplierDebitNote={id:string;debitNoteNo:string;purchaseReturnId:string;purchaseInvoiceId:string;supplierId:string;supplierName:string;purchaseNo:string;supplierInvoiceNo:string;totalAmount:number;returnDate:string;productName:string;quantity:number};
  type SupplierPayment={id:string;paymentNo:string;supplierId:string;supplierName:string;purchaseInvoiceId:string;purchaseNo:string;supplierInvoiceNo:string;amount:number;paymentMode:string;referenceNo:string;paymentDate:string;batchId?:string;voucherTotal?:number;allocations?:SupplierPayment[]};
  type Row={id:string;date:string;type:string;reference:string;description:string;debit:number;credit:number;balance:number};
  type ReconciliationLine={id:string;date:string;type:string;reference:string;amount:number;ledgerAmount:number|null;difference:number|null;description:string;result:'matched'|'amountMismatch'|'unmatched'|'duplicate'};
  const emptyLine=():PurchaseLine=>({productId:'',productName:'',sku:'',hsn:'',unit:'pcs',quantity:1,unitCost:0,gstRate:0});
  let suppliers=$state<Supplier[]>([]);let products=$state<Product[]>([]);let invoices=$state<PurchaseInvoice[]>([]);let payments=$state<SupplierPayment[]>([]);let debitNotes=$state<SupplierDebitNote[]>([]);
  let selectedSupplierId=$state('');let activeLedgerSection=$state('payments');let searchText=$state('');let showInvoice=$state(false);let selectedInvoiceId=$state('');let paymentAmount=$state('');let paymentDate=$state(new Date().toISOString().slice(0,10));let allocationAmounts=$state<Record<string,string>>({});let paymentPlanBudget=$state('');let paymentPlanStrategy=$state('dueFirst');let paymentMode=$state('Bank transfer');let paymentReference=$state('');let invoiceNo=$state('');let invoiceDate=$state(new Date().toISOString().slice(0,10));let dueDate=$state('');let taxType=$state('same');let notes=$state('');let lines=$state<PurchaseLine[]>([emptyLine()]);let loading=$state(true);let saving=$state(false);let authorized=$state(false);let error=$state('');let notice=$state('');let dateFrom=$state('');let dateTo=$state('');let reconciliationLines=$state<ReconciliationLine[]>([]);let reconciliationFile=$state('');let reconciliationError=$state('');let reconciliationFilter=$state('all');let reconciliationSearch=$state('');let reconciliationDateFrom=$state('');let reconciliationDateTo=$state('');let agingFilter=$state('all');let priorityFilter=$state('all');
  const selectedSupplier=$derived(suppliers.find(s=>s.id===selectedSupplierId)??null);
  const pageSize=20;
  let paymentPage=$state(1),statementPage=$state(1),invoicePage=$state(1);
  function resetLedgerPages(){paymentPage=1;statementPage=1;invoicePage=1;}
  const filteredSuppliers=$derived(suppliers.filter(s=>`${s.name} ${s.mobile} ${s.gstin} ${s.supplierCode}`.toLowerCase().includes(searchText.trim().toLowerCase())));
  const supplierInvoices=$derived(selectedSupplier?invoices.filter(i=>i.supplierId===selectedSupplier.id):[]);
  const openInvoices=$derived(supplierInvoices.filter(i=>i.status==='active'&&i.netBalanceDue>0.009).sort((a,b)=>a.invoiceDate.localeCompare(b.invoiceDate)));
  const selectedInvoice=$derived(openInvoices.find(i=>i.id===selectedInvoiceId)??null);
  const paymentAllocationPlan=$derived(allocateSupplierPayment(openInvoices,Number(paymentAmount)||0));
  const paymentAllocationTotal=$derived(paymentAllocationPlan.allocatedAmount);
  const paymentAllocations=$derived(paymentAllocationPlan.allocations);
  const paymentPlanRemaining=$derived(paymentAllocationPlan.remainingAmount);
  const paymentPlanOverAllocated=$derived(paymentPlanRemaining>0.009);
  const totalPayable=$derived(Math.max(0,supplierInvoices.reduce((n,i)=>n+i.netBalanceDue,0)+(selectedSupplier?.openingBalance??0)));
  const supplierCredit=$derived(Math.max(0,-(supplierInvoices.reduce((n,i)=>n+i.netBalanceDue,0)+(selectedSupplier?.openingBalance??0))));
  const supplierDebitNotes=$derived(selectedSupplier?debitNotes.filter(d=>d.supplierId===selectedSupplier.id):[]);
  const totalPurchases=$derived(supplierInvoices.reduce((n,i)=>n+i.totalAmount,0));
  const supplierPayments=$derived(selectedSupplier?payments.filter(p=>p.supplierId===selectedSupplier.id):[]);
  const supplierPaymentVouchers=$derived([...new Map(supplierPayments.map(p=>[p.paymentNo,p])).values()].map(p=>({...p,amount:supplierPayments.filter(x=>x.paymentNo===p.paymentNo).reduce((n,x)=>n+x.amount,0),allocations:supplierPayments.filter(x=>x.paymentNo===p.paymentNo)})).sort((a,b)=>b.paymentDate.localeCompare(a.paymentDate)));
  const overallPayable=$derived(suppliers.reduce((n,s)=>n+Math.max(0,invoices.filter(i=>i.supplierId===s.id&&i.status==='active').reduce((a,i)=>a+i.netBalanceDue,0)+s.openingBalance),0));
  const overallSupplierCredit=$derived(suppliers.reduce((n,s)=>n+Math.max(0,-(invoices.filter(i=>i.supplierId===s.id&&i.status==='active').reduce((a,i)=>a+i.netBalanceDue,0)+s.openingBalance)),0));
  const suppliersDue=$derived(suppliers.filter(s=>invoices.filter(i=>i.supplierId===s.id&&i.status==='active').reduce((a,i)=>a+i.netBalanceDue,0)+s.openingBalance>0.009).length);
  const today=new Date().toISOString().slice(0,10);
  const daysOverdue=(i:PurchaseInvoice)=>{const due=i.dueDate||i.invoiceDate;if(!due)return 0;const d=new Date(`${due}T00:00:00`);const t=new Date(`${today}T00:00:00`);return Math.max(0,Math.floor((t.getTime()-d.getTime())/86400000));};
  const agingInvoices=$derived(invoices.filter(i=>i.status==='active'&&i.netBalanceDue>0.009));
  const agingSummary=$derived(agingInvoices.reduce((a,i)=>{const d=daysOverdue(i),v=Math.max(0,i.netBalanceDue);if(d===0)a.current+=v;else if(d<=30)a.d1_30+=v;else if(d<=60)a.d31_60+=v;else if(d<=90)a.d61_90+=v;else a.d90+=v;return a;},{current:0,d1_30:0,d31_60:0,d61_90:0,d90:0}));
  const supplierAging=$derived(supplierInvoices.filter(i=>i.status==='active'&&i.netBalanceDue>0.009).map(i=>({...i,overdueDays:daysOverdue(i)})).sort((a,b)=>b.overdueDays-a.overdueDays));
  const daysUntilDue=(i:PurchaseInvoice)=>{const due=i.dueDate||i.invoiceDate;if(!due)return 0;const d=new Date(`${due}T00:00:00`);const t=new Date(`${today}T00:00:00`);return Math.ceil((d.getTime()-t.getTime())/86400000);};
  const paymentPriority=(overdueDays:number,daysUntil:number)=>overdueDays>90?'Critical':overdueDays>30?'High':overdueDays>0?'Medium':daysUntil<=0?'Due today':daysUntil<=7?'Due soon':'Scheduled';
  const priorityRank=(priority:string)=>({Critical:0,High:1,Medium:2,'Due today':3,'Due soon':4,Scheduled:5}[priority]??6);
  const allSupplierAging=$derived(invoices.filter(i=>i.status==='active'&&i.netBalanceDue>0.009).map(i=>{const overdueDays=daysOverdue(i);const untilDue=daysUntilDue(i);const bucket=overdueDays===0?'current':overdueDays<=30?'1-30':overdueDays<=60?'31-60':overdueDays<=90?'61-90':'90+';const priority=paymentPriority(overdueDays,untilDue);return {...i,overdueDays,untilDue,bucket,priority};}).sort((a,b)=>priorityRank(a.priority)-priorityRank(b.priority)||a.dueDate.localeCompare(b.dueDate)||a.supplierName.localeCompare(b.supplierName)));
  const filteredAllSupplierAging=$derived(allSupplierAging.filter(i=>(agingFilter==='all'||i.bucket===agingFilter)&&(priorityFilter==='all'||i.priority===priorityFilter)));
  const overdueCashRequirement=$derived(allSupplierAging.filter(i=>i.untilDue<0).reduce((n,i)=>n+i.netBalanceDue,0));
  const dueTodayCashRequirement=$derived(allSupplierAging.filter(i=>i.untilDue===0).reduce((n,i)=>n+i.netBalanceDue,0));
  const next7DayCashRequirement=$derived(allSupplierAging.filter(i=>i.untilDue>=1&&i.untilDue<=7).reduce((n,i)=>n+i.netBalanceDue,0));
  const next30DayCashRequirement=$derived(allSupplierAging.filter(i=>i.untilDue>=1&&i.untilDue<=30).reduce((n,i)=>n+i.netBalanceDue,0));
  const upcomingDueInvoices=$derived(allSupplierAging.filter(i=>i.untilDue>=0&&i.untilDue<=30).sort((a,b)=>(a.dueDate||a.invoiceDate).localeCompare(b.dueDate||b.invoiceDate)||a.supplierName.localeCompare(b.supplierName)));
  const dueCalendarGroups=$derived([...new Map(upcomingDueInvoices.map(i=>[i.dueDate||i.invoiceDate,i.dueDate||i.invoiceDate])).values()].map(date=>({date,items:upcomingDueInvoices.filter(i=>(i.dueDate||i.invoiceDate)===date),total:upcomingDueInvoices.filter(i=>(i.dueDate||i.invoiceDate)===date).reduce((n,i)=>n+i.netBalanceDue,0)})));
  const filteredAgingTotal=$derived(filteredAllSupplierAging.reduce((n,i)=>n+i.netBalanceDue,0));
  const thisMonth=new Date().toISOString().slice(0,7);
  const purchasesThisMonth=$derived(invoices.filter(i=>i.invoiceDate.startsWith(thisMonth)).reduce((n,i)=>n+i.totalAmount,0));
  const paymentsThisMonth=$derived(payments.filter(p=>p.paymentDate.startsWith(thisMonth)).reduce((n,p)=>n+p.amount,0));
  const supplierInsights=$derived(suppliers.map(s=>{
    const si=invoices.filter(i=>i.supplierId===s.id&&i.status==='active');
    const sp=payments.filter(p=>p.supplierId===s.id);
    const sd=debitNotes.filter(d=>d.supplierId===s.id);
    return {id:s.id,name:s.name,invoiceCount:si.length,purchases:si.reduce((n,i)=>n+i.totalAmount,0),paid:sp.reduce((n,p)=>n+p.amount,0),returns:sd.reduce((n,d)=>n+d.totalAmount,0),outstanding:Math.max(0,si.reduce((n,i)=>n+i.netBalanceDue,0)+s.openingBalance),openingBalance:s.openingBalance};
  }).filter(x=>x.invoiceCount>0||x.paid>0||x.returns>0||x.openingBalance!==0).sort((a,b)=>b.purchases-a.purchases));
  const supplierTopFive=$derived(supplierInsights.slice(0,5));
  const supplierAnalyticsTotals=$derived(supplierInsights.reduce((a,s)=>({purchases:a.purchases+s.purchases,paid:a.paid+s.paid,returns:a.returns+s.returns,outstanding:a.outstanding+s.outstanding}),{purchases:0,paid:0,returns:0,outstanding:0}));
  const monthlySupplierTrend=$derived(Array.from({length:6},(_,idx)=>{
    const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-(5-idx));
    const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
    const label=d.toLocaleDateString('en-IN',{month:'short',year:'2-digit'});
    return {key,label,purchases:invoices.filter(i=>i.invoiceDate.startsWith(key)).reduce((n,i)=>n+i.totalAmount,0),payments:payments.filter(p=>p.paymentDate.startsWith(key)).reduce((n,p)=>n+p.amount,0)};
  }));
  const monthlySupplierMax=$derived(Math.max(1,...monthlySupplierTrend.flatMap(m=>[m.purchases,m.payments])));

  const taxableTotal=$derived(Math.round(lines.reduce((n,l)=>n+Math.round((Math.max(0,Number(l.quantity)||0)*Math.max(0,Number(l.unitCost)||0))*100)/100,0)*100)/100);
  const taxTotal=$derived(Math.round(lines.reduce((n,l)=>n+Math.round((Math.max(0,Number(l.quantity)||0)*Math.max(0,Number(l.unitCost)||0)*Math.max(0,Number(l.gstRate)||0)/100)*100)/100,0)*100)/100);
  const cgstTotal=$derived(taxType==='same'?Math.round(taxTotal/2*100)/100:0);const sgstTotal=$derived(taxType==='same'?Math.round((taxTotal-cgstTotal)*100)/100:0);const igstTotal=$derived(taxType==='inter'?taxTotal:0);const invoiceTotal=$derived(Math.round((taxableTotal+taxTotal)*100)/100);
  const fmt=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number.isFinite(n)?n:0);
  function rowsForStatement(applyDates=true):Row[]{
    if(!selectedSupplier)return [];
    const out:Row[]=[];
    if(selectedSupplier.openingBalance!==0){const ob=selectedSupplier.openingBalance;out.push({id:`opening-${selectedSupplier.id}`,date:selectedSupplier.openingBalanceDate||'0001-01-01',type:'Opening balance',reference:'OPENING',description:'Supplier account opening balance',debit:ob<0?Math.abs(ob):0,credit:ob>0?ob:0,balance:0});}
    for(const i of supplierInvoices){out.push({id:`inv-${i.id}`,date:i.invoiceDate,type:'Purchase invoice',reference:i.supplierInvoiceNo||i.purchaseNo,description:`Purchase bill · ${i.purchaseNo}`,debit:0,credit:i.totalAmount,balance:0});}
    for(const p of supplierPayments){out.push({id:`pay-${p.id}`,date:p.paymentDate,type:'Payment',reference:p.paymentNo,description:`Payment against ${p.supplierInvoiceNo||p.purchaseNo} · ${p.paymentMode}${p.referenceNo?` · ${p.referenceNo}`:''}`,debit:p.amount,credit:0,balance:0});}
    for(const d of supplierDebitNotes){out.push({id:`dn-${d.id}`,date:d.returnDate,type:'Purchase return / Debit note',reference:d.debitNoteNo,description:`Returned ${d.quantity} × ${d.productName} · ${d.supplierInvoiceNo||d.purchaseNo}`,debit:d.totalAmount,credit:0,balance:0});}
    out.sort((a,b)=>a.date.localeCompare(b.date)||a.reference.localeCompare(b.reference)||(a.type==='Purchase invoice'?-1:1));let running=0;
    for(const r of out){running+=r.credit-r.debit;r.balance=running;}
    return (applyDates?out.filter(r=>(!dateFrom||r.date>=dateFrom)&&(!dateTo||r.date<=dateTo)):out).reverse();
  }
  const statementRows=$derived(rowsForStatement());
  const allStatementRows=$derived(rowsForStatement(false));
  const statementOpeningBalance=$derived(dateFrom?allStatementRows.filter(r=>r.date<dateFrom).reduce((n,r)=>n+r.credit-r.debit,0):0);
  const statementPeriodMovement=$derived(statementRows.reduce((n,r)=>n+r.credit-r.debit,0));
  const statementClosingBalance=$derived(statementOpeningBalance+statementPeriodMovement);
  const currentPaymentPage=$derived(Math.min(paymentPage,Math.max(1,Math.ceil(supplierPaymentVouchers.length/pageSize))));
  const currentStatementPage=$derived(Math.min(statementPage,Math.max(1,Math.ceil(statementRows.length/pageSize))));
  const currentInvoicePage=$derived(Math.min(invoicePage,Math.max(1,Math.ceil(supplierInvoices.length/pageSize))));
  const visiblePayments=$derived(supplierPaymentVouchers.slice((currentPaymentPage-1)*pageSize,currentPaymentPage*pageSize));
  const visibleStatement=$derived(statementRows.slice((currentStatementPage-1)*pageSize,currentStatementPage*pageSize));
  const visibleInvoices=$derived(supplierInvoices.slice((currentInvoicePage-1)*pageSize,currentInvoicePage*pageSize));
  function chooseSupplier(id:string){if(pendingPayment||pendingInvoice||saving)return;resetLedgerPages();selectedSupplierId=id;selectedInvoiceId='';paymentAmount='';paymentDate=today;allocationAmounts={};paymentPlanBudget='';paymentPlanStrategy='dueFirst';paymentReference='';dateFrom='';dateTo='';showInvoice=false;}
  function chooseInvoice(id:string){selectedInvoiceId=id;const inv=openInvoices.find(i=>i.id===id);paymentAmount=inv?inv.netBalanceDue.toFixed(2):'';}
  function setAllocation(invoiceId:string,value:string){allocationAmounts={...allocationAmounts,[invoiceId]:value};}
  function applySupplierPaymentPlan(){
    error='';notice='';
    const budget=Math.round((Number(paymentPlanBudget)||0)*100)/100;
    if(!Number.isFinite(budget)||budget<=0){error='Enter a payment budget greater than zero.';return;}
    const ordered=[...openInvoices].sort((a,b)=>{
      if(paymentPlanStrategy==='oldest')return a.invoiceDate.localeCompare(b.invoiceDate)||a.dueDate.localeCompare(b.dueDate);
      return (a.dueDate||a.invoiceDate).localeCompare(b.dueDate||b.invoiceDate)||a.invoiceDate.localeCompare(b.invoiceDate);
    });
    let remaining=budget;const next:Record<string,string>={};
    for(const invoice of ordered){if(remaining<=0.009)break;const due=Math.max(0,Math.round(invoice.netBalanceDue*100)/100);const allocation=Math.min(due,remaining);if(allocation>0){next[invoice.id]=allocation.toFixed(2);remaining=Math.round((remaining-allocation)*100)/100;}}
    allocationAmounts=next;
    if(Object.keys(next).length===0)notice='No eligible outstanding invoice was available for this payment plan.';
  }
  function clearSupplierPaymentPlan(){allocationAmounts={};paymentPlanBudget='';}
  function addLine(){lines=[...lines,emptyLine()];}
  function removeLine(index:number){if(lines.length>1)lines=lines.filter((_,i)=>i!==index);}
  function updateProduct(index:number,id:string){const p=products.find(x=>x.id===id);lines=lines.map((l,i)=>i===index?{...l,productId:id,productName:p?.name??'',sku:p?.sku??'',hsn:p?.hsn??'',unit:p?.unit??'pcs',unitCost:p?.purchaseCost??0,gstRate:p?.gstRate??0}:l);}
  function startInvoice(){if(pendingInvoice||pendingPayment||saving||recoveryBlocked)return;activeLedgerSection='invoices';if(!selectedSupplier){error='Select a supplier first.';return;}error='';notice='';invoiceNo='';invoiceDate=today;dueDate=selectedSupplier.paymentTermsDays?new Date(Date.now()+selectedSupplier.paymentTermsDays*86400000).toISOString().slice(0,10):today;taxType=selectedSupplier.stateCode==='29'?'same':'inter';notes='';lines=[emptyLine()];showInvoice=true;}
  async function load(){loading=true;error='';if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to this module.';return;}
    try{const profile=await getDoc(doc(db!,'users',auth!.currentUser!.uid));if(!profile.exists()||!canAccessModule(profile.data().role, 'supplierLedger')||profile.data().status!=='active')throw new Error('Your assigned role does not have access to this module.');authorized=true;
      const [ss,ps,is,rs,ds]=await Promise.all([getDocs(collection(db!,'suppliers')),getDocs(collection(db!,'products')),getDocs(collection(db!,'purchaseInvoices')),getDocs(collection(db!,'supplierPayments')),getDocs(collection(db!,'supplierDebitNotes'))]);
      suppliers=ss.docs.map(d=>{const v=d.data();return{id:d.id,name:String(v.name??''),supplierCode:String(v.supplierCode??''),mobile:String(v.mobile??''),gstin:String(v.gstin??''),type:String(v.type??''),state:String(v.state??''),stateCode:String(v.stateCode??''),paymentTermsDays:Number(v.paymentTermsDays??30),openingBalance:Number(v.openingBalance??0),openingBalanceDate:String(v.openingBalanceDate??''),status:String(v.status??'active')};}).filter(s=>s.status==='active').sort((a,b)=>a.name.localeCompare(b.name));
      products=ps.docs.map(d=>{const v=d.data();return{id:d.id,name:String(v.name??''),sku:String(v.sku??''),hsn:String(v.hsnCode??v.hsn??''),unit:String(v.unit??'pcs'),purchaseCost:Number(v.purchaseCost??0),gstRate:Number(v.gstRate??0)};}).filter(p=>p.name);
      invoices=is.docs.map(d=>{const v=d.data();return{id:d.id,purchaseNo:String(v.purchaseNo??d.id),supplierInvoiceNo:String(v.supplierInvoiceNo??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),invoiceDate:String(v.invoiceDate??''),dueDate:String(v.dueDate??''),status:String(v.status??'active'),paymentStatus:String(v.paymentStatus??'unpaid'),totalAmount:Number(v.totalAmount??0),paidAmount:Number(v.paidAmount??0),balanceDue:Number(v.balanceDue??0),purchaseReturnAmount:Number(v.purchaseReturnAmount??0),netBalanceDue:Number(v.netBalanceDue??(Number(v.balanceDue??0)-Number(v.purchaseReturnAmount??0))),taxableTotal:Number(v.taxableTotal??0),cgstTotal:Number(v.cgstTotal??0),sgstTotal:Number(v.sgstTotal??0),igstTotal:Number(v.igstTotal??0),items:Array.isArray(v.items)?v.items as PurchaseLine[]:[],taxType:String(v.taxType??'same'),notes:String(v.notes??''),lastPaymentId:String(v.lastPaymentId??'')};}).sort((a,b)=>b.invoiceDate.localeCompare(a.invoiceDate));
      payments=rs.docs.map(d=>{const v=d.data();return{id:d.id,paymentNo:String(v.paymentNo??d.id),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),purchaseInvoiceId:String(v.purchaseInvoiceId??''),purchaseNo:String(v.purchaseNo??''),supplierInvoiceNo:String(v.supplierInvoiceNo??''),amount:Number(v.amount??0),paymentMode:String(v.paymentMode??''),referenceNo:String(v.referenceNo??''),paymentDate:String(v.paymentDate??''),batchId:String(v.batchId??''),voucherTotal:Number(v.voucherTotal??v.amount??0)};}).sort((a,b)=>b.paymentDate.localeCompare(a.paymentDate));
      debitNotes=ds.docs.map(d=>{const v=d.data();return{id:d.id,debitNoteNo:String(v.debitNoteNo??d.id),purchaseReturnId:String(v.purchaseReturnId??''),purchaseInvoiceId:String(v.purchaseInvoiceId??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),purchaseNo:String(v.purchaseNo??''),supplierInvoiceNo:String(v.supplierInvoiceNo??''),totalAmount:Number(v.totalAmount??0),returnDate:String(v.returnDate??''),productName:String(v.productName??''),quantity:Number(v.quantity??0)};}).sort((a,b)=>b.returnDate.localeCompare(a.returnDate));
      if(selectedSupplierId&&!suppliers.some(s=>s.id===selectedSupplierId))selectedSupplierId='';if(!selectedSupplierId&&suppliers.length)selectedSupplierId=suppliers[0].id;
      if(auth?.currentUser)restoreRecovery(auth.currentUser.uid);
    }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load supplier ledger.';}finally{loading=false;}}
  type InvoiceRequest={requestId:string;supplierId:string;supplierInvoiceNo:string;invoiceDate:string;dueDate:string;taxType:string;notes:string;items:{productId:string;productName:string;hsn:string;quantity:number;unitCost:number;gstRate:number}[]};
  let pendingInvoice=$state<{uid:string;payload:InvoiceRequest}|null>(null);
  let recoveryBlocked=$state(false);
  const recoveryKey=(uid:string)=>'wellwith.supplierLedger.pending.v1.'+uid;
  function persistRecovery(kind:'invoice'|'payment',attempt:{uid:string;payload:InvoiceRequest|PaymentRequest}){
    try {
      const key=recoveryKey(attempt.uid),encoded=JSON.stringify({kind,...attempt}),old=sessionStorage.getItem(key);
      if(old&&old!==encoded)throw Error('A different record is awaiting confirmation.');
      sessionStorage.setItem(key,encoded);
      if(sessionStorage.getItem(key)!==encoded)throw Error('Recovery storage unavailable.');
      return true;
    }catch{error='Unable to preserve this attempt safely. Refresh or resolve the previous ledger entry before sending.';return false;}
  }
  function clearRecovery(attempt:{uid:string;payload:InvoiceRequest|PaymentRequest}){
    try {
      const key=recoveryKey(attempt.uid),raw=sessionStorage.getItem(key);
      if(raw&&JSON.parse(raw)?.payload?.requestId===attempt.payload.requestId)sessionStorage.removeItem(key);
    }catch{recoveryBlocked=true;}
  }
  function restoreRecovery(uid:string){
    if(pendingInvoice||pendingPayment||!authorized||auth?.currentUser?.uid!==uid)return;
    try {
      const raw=sessionStorage.getItem(recoveryKey(uid));recoveryBlocked=false;if(!raw)return;
      const v=JSON.parse(raw);
      if(v?.uid!==uid||!v.payload||typeof v.payload.supplierId!=='string'||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v.payload.requestId??'')||
        !['invoice','payment'].includes(v.kind)) throw Error('Invalid saved attempt.');
      if(v.kind==='invoice'&&Array.isArray(v.payload.items)) {
        pendingInvoice={uid,payload:v.payload};activeLedgerSection='invoices';showInvoice=true;
      }else if(v.kind==='payment'&&Array.isArray(v.payload.allocations)){
        pendingPayment={uid,payload:v.payload};activeLedgerSection='payments';
      }else throw Error('Invalid saved attempt.');
      selectedSupplierId=v.payload.supplierId;
      error='Recovered an unconfirmed ledger operation. Retry the existing request to establish its outcome.';
    }catch{recoveryBlocked=true;error='Cannot verify saved ledger recovery information. Check the ledger before attempting any new entry.';}
  }
  async function createPurchaseInvoice(){
    if(saving||pendingPayment||recoveryBlocked)return;
    if(pendingInvoice){await submitPendingInvoice();return;}
    error='';notice='';
    if(!functions||!auth?.currentUser||!authorized||!selectedSupplier){error='Select a supplier and sign in with an active Accounts, Owner or Super Admin profile.';return;}
    if(!invoiceNo.trim()||!invoiceDate){error='Enter the supplier invoice number and date.';return;}
    if(!lines.length||lines.some(l=>!l.productName.trim()||!Number.isSafeInteger(Number(l.quantity))||Number(l.quantity)<=0||!Number.isFinite(Number(l.unitCost))||Number(l.unitCost)<0||Math.abs(Number(l.unitCost)*100-Math.round(Number(l.unitCost)*100))>0.00001||!Number.isFinite(Number(l.gstRate))||Number(l.gstRate)<0||Number(l.gstRate)>100)){error='Complete each item line with valid quantity, cost in whole paise and GST rate.';return;}
    if(invoiceTotal<=0){error='Invoice total must be greater than zero.';return;}
    pendingInvoice={uid:auth.currentUser.uid,payload:{requestId:crypto.randomUUID(),supplierId:selectedSupplier.id,supplierInvoiceNo:invoiceNo.trim(),invoiceDate,dueDate:dueDate||invoiceDate,taxType,notes:notes.trim(),items:lines.map(l=>({productId:l.productId,productName:l.productName,hsn:l.hsn,quantity:Number(l.quantity),unitCost:Number(l.unitCost),gstRate:Number(l.gstRate)}))}};
    if(!persistRecovery('invoice',$state.snapshot(pendingInvoice))){pendingInvoice=null;recoveryBlocked=true;return;}
    await submitPendingInvoice();
  }
  async function submitPendingInvoice(){
    if(saving||!pendingInvoice)return;
    if(!functions||!auth?.currentUser||auth.currentUser.uid!==pendingInvoice.uid||!authorized){error='Sign in using the account that started this invoice.';return;}
    const attempt=$state.snapshot(pendingInvoice);
    saving=true;error='';notice='';
    try{
      const submit=httpsCallable<InvoiceRequest,{saved:boolean;id:string;purchaseNo:string;total:number}>(functions,'recordSupplierInvoice');
      const result=(await submit(attempt.payload)).data;
      if(!result?.saved)throw new Error('Invoice confirmation unavailable.');
      clearRecovery(attempt);
      if(auth?.currentUser?.uid!==attempt.uid||pendingInvoice?.payload.requestId!==attempt.payload.requestId)return;
      pendingInvoice=null;showInvoice=false;await load();
      notice=`Purchase invoice ${result.purchaseNo} recorded. Payable created: ${fmt(result.total)}. Record physical stock separately in Inventory.`;
    }catch(e){
      if(auth?.currentUser?.uid!==attempt.uid||pendingInvoice?.payload.requestId!==attempt.payload.requestId)return;
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists'].includes(code??'')){
        clearRecovery(attempt);pendingInvoice=null;error=e instanceof Error?e.message:'Invoice was not recorded. Review the ledger before retrying.';
      }else{error='Invoice outcome not confirmed. Retry the same invoice below; this tab will retain it across refresh.';}
    }finally{saving=false;}
  }
  type PaymentRequest={requestId:string;supplierId:string;paymentDate:string;paymentMode:string;referenceNo:string;allocations:{invoiceId:string;amount:number}[]};
  let pendingPayment=$state<{uid:string;payload:PaymentRequest}|null>(null);
  async function recordPayment(){
    if(saving||pendingInvoice||recoveryBlocked)return;
    if(pendingPayment){await submitPendingPayment();return;}
    error='';notice='';
    if(!db||!auth?.currentUser||!authorized||!selectedSupplier){error='Select a supplier and sign in with an active Accounts, Owner or Super Admin profile.';return;}
    const allocations=paymentAllocations;
    if(!paymentDate){error='Select the date the payment was sent.';return;}
    if(!Number.isFinite(Number(paymentAmount))||Number(paymentAmount)<=0){error='Enter a payment amount greater than zero.';return;}
    if(paymentPlanOverAllocated){error='Payment amount exceeds invoice outstanding. Record only the amount currently due.';return;}
    if(!allocations.length){error='There are no outstanding purchase invoices to allocate this payment against.';return;}
    if(allocations.some(x=>paymentDate<x.invoice.invoiceDate)){error='Payment date cannot be earlier than an invoice receiving the allocation.';return;}
    if(allocations.some(x=>!Number.isFinite(x.amount)||x.amount<=0||x.amount>x.invoice.netBalanceDue+0.009)){error='Each allocation must be positive and cannot exceed that invoice’s adjusted outstanding balance.';return;}
    const total=Math.round(allocations.reduce((n,x)=>n+x.amount,0)*100)/100;
    if(total<=0){error='Payment total must be greater than zero.';return;}
    const normalizedReference=paymentReference.trim().toUpperCase().replace(/\s+/g,'');
    const referenceRequired=paymentMode!=='Cash';
    if(referenceRequired&&!normalizedReference){error=`Enter the ${paymentMode} transaction reference before recording this payment.`;return;}
    if(normalizedReference.length>100){error='Payment reference must be 100 characters or fewer.';return;}
    const duplicateLoaded=normalizedReference&&payments.some(p=>p.paymentMode===paymentMode&&p.referenceNo.trim().toUpperCase().replace(/\s+/g,'')===normalizedReference);
    if(duplicateLoaded){error='This payment reference is already recorded. Check the supplier payment history before retrying.';return;}
    if(!functions){error='Cloud Functions is unavailable.';return;}
    if(Math.abs(Number(paymentAmount)*100-Math.round(Number(paymentAmount)*100))>0.00001||Math.round(Number(paymentAmount)*100)!==Math.round(total*100)){error='Enter a payment amount in whole paise and check allocations.';return;}
    pendingPayment={uid:auth!.currentUser!.uid,payload:{requestId:crypto.randomUUID(),supplierId:selectedSupplier.id,paymentDate,paymentMode,referenceNo:paymentReference.trim(),allocations:allocations.map(x=>({invoiceId:x.invoice.id,amount:x.amount}))}};
    if(!persistRecovery('payment',$state.snapshot(pendingPayment))){pendingPayment=null;recoveryBlocked=true;return;}
    await submitPendingPayment();
  }
  async function submitPendingPayment(){
    if(saving||!pendingPayment)return;
    if(!functions||!auth?.currentUser||auth.currentUser.uid!==pendingPayment.uid||!authorized){error='Sign in using the account that started this payment.';return;}
    const attempt=$state.snapshot(pendingPayment);
    saving=true;error='';notice='';
    try{
      const submit=httpsCallable<PaymentRequest,{saved:boolean;paymentNo:string;total:number;allocationCount:number}>(functions,'recordSupplierPayment');
      const result=(await submit(attempt.payload)).data;
      if(!result?.saved)throw new Error('Payment confirmation unavailable.');
      clearRecovery(attempt);
      if(auth?.currentUser?.uid!==attempt.uid||pendingPayment?.payload.requestId!==attempt.payload.requestId)return;
      pendingPayment=null;selectedInvoiceId='';paymentAmount='';paymentDate=today;allocationAmounts={};paymentPlanBudget='';paymentReference='';
      await load();
      notice=`Payment voucher ${result.paymentNo} recorded for ${fmt(result.total)} across ${result.allocationCount} invoice(s).`;
    }catch(e){
      if(auth?.currentUser?.uid!==attempt.uid||pendingPayment?.payload.requestId!==attempt.payload.requestId)return;
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists'].includes(code??'')){
        clearRecovery(attempt);pendingPayment=null;error=e instanceof Error?e.message:'Payment was not recorded. Review the ledger before retrying.';
      }else{
        error='Payment outcome not confirmed. Do not create a second payment. Retry the same voucher below; this tab retains it across refresh.';
      }
    }finally{saving=false;}
  }
  function printPaymentVoucher(payment:SupplierPayment){
    if(typeof window==='undefined')return;
    const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]??ch));
    const html=`<!doctype html><html><head><meta charset="utf-8"><title>Supplier Payment Voucher ${esc(payment.paymentNo)}</title><style>
      body{font-family:Arial,sans-serif;color:#17251c;margin:32px;font-size:13px}.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #315d45;padding-bottom:14px}h1{font-size:20px;margin:0 0 5px}.muted{color:#66736a;font-size:11px}.tag{border:1px solid #315d45;color:#315d45;padding:7px 12px;font-weight:bold;border-radius:5px}.meta{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:22px 0}.cell{border:1px solid #dce5dc;padding:12px;border-radius:6px}.label{font-size:10px;color:#66736a;text-transform:uppercase;margin-bottom:5px}.amount{font-size:24px;font-weight:bold;color:#315d45;margin:18px 0}table{width:100%;border-collapse:collapse;margin-top:12px}td{border:1px solid #dce5dc;padding:10px}td:first-child{width:35%;background:#f5f8f4;font-weight:bold}.foot{margin-top:42px;display:flex;justify-content:space-between}.sign{border-top:1px solid #66736a;padding-top:8px;width:190px;text-align:center;font-size:11px}@media print{button{display:none}}
    .recon-visible-summary{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;margin:12px 0;padding:10px 12px;border:1px solid var(--line,#dce5dc);border-radius:10px;background:var(--surface-soft,#f7faf7);font-size:12px;color:var(--muted,#68776d)}.recon-visible-summary b{color:var(--text,#243329)}.recon-visible-summary span{white-space:nowrap}
</style></head><body><div class="head"><div><h1>WELLWITH OS</h1><div class="muted">Supplier Payment Voucher · Internal accounting record</div></div><div class="tag">PAYMENT RECORDED</div></div>
    <div class="meta"><div class="cell"><div class="label">Voucher number</div><b>${esc(payment.paymentNo)}</b></div><div class="cell"><div class="label">Payment date</div><b>${esc(payment.paymentDate||'—')}</b></div><div class="cell"><div class="label">Paid to supplier</div><b>${esc(payment.supplierName)}</b></div><div class="cell"><div class="label">Invoice allocation</div><b>${payment.allocations?.length?`${payment.allocations.length} invoices`:esc(payment.supplierInvoiceNo||payment.purchaseNo||'—')}</b><div class="muted">${payment.allocations?.map(a=>`${esc(a.supplierInvoiceNo||a.purchaseNo)} · ${esc(fmt(a.amount))}`).join('<br>')||esc(payment.purchaseNo||'')}</div></div></div>
    <div class="amount">${esc(fmt(payment.amount))}</div><table><tr><td>Payment mode</td><td>${esc(payment.paymentMode||'—')}</td></tr><tr><td>UTR / cheque / reference</td><td>${esc(payment.referenceNo||'—')}</td></tr><tr><td>Amount paid</td><td><b>${esc(fmt(payment.amount))}</b></td></tr></table><div class="foot"><div class="sign">Prepared / recorded by</div><div class="sign">Authorised signature</div></div><p class="muted" style="margin-top:28px">This voucher records a payment entry in WELLWITH OS. Retain the bank / UPI / cash proof separately.</p></body></html>`;
    const win=window.open('','_blank','width=820,height=700');if(!win){error='Allow pop-ups to print the supplier payment voucher.';return;}win.onload=()=>win.print();win.document.open();win.document.write(html);win.document.close();
  }
  function normalizeStatementDate(raw:string):string{
    const value=raw.trim();
    if(/^\d{4}-\d{1,2}-\d{1,2}$/.test(value)){
      const [year,month,day]=value.split('-').map(Number);
      const date=new Date(Date.UTC(year,month-1,day));
      if(date.getUTCFullYear()===year&&date.getUTCMonth()===month-1&&date.getUTCDate()===day)return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
      return '';
    }
    const parts=value.split(/[\/.-]/);
    if(parts.length!==3||parts.some(part=>!/^\d+$/.test(part)))return '';
    let day=0,month=0,year=0;
    if(parts[0].length===4){year=Number(parts[0]);month=Number(parts[1]);day=Number(parts[2]);}
    else{day=Number(parts[0]);month=Number(parts[1]);year=Number(parts[2]);if(year<100)year+=year>=50?1900:2000;}
    const date=new Date(Date.UTC(year,month-1,day));
    if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return '';
    return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  }
  function parseStatementCsv(input:string):string[][]{
    const result:string[][]=[];let row:string[]=[];let value='';let quoted=false;
    for(let i=0;i<input.length;i++){const ch=input[i];if(ch==='"'){if(quoted&&input[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}else if(ch===','&&!quoted){row.push(value.trim());value='';}else if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&input[i+1]==='\n')i++;row.push(value.trim());if(row.some(x=>x!==''))result.push(row);row=[];value='';}else value+=ch;}
    row.push(value.trim());if(row.some(x=>x!==''))result.push(row);return result;
  }
  async function importSupplierStatement(event:Event){
    reconciliationError='';reconciliationLines=[];reconciliationFile='';
    const file=(event.currentTarget as HTMLInputElement).files?.[0];if(!file)return;
    if(file.size>2*1024*1024){reconciliationError='CSV must be smaller than 2 MB.';return;}
    try{
      const rows=parseStatementCsv(await file.text());if(rows.length<2)throw new Error('No transaction rows found.');
      const headers=rows[0].map(x=>x.toLowerCase().replace(/[^a-z0-9]/g,''));
      const find=(names:string[])=>headers.findIndex(x=>names.includes(x));
      const dateCol=find(['date','transactiondate','invoicedate','paymentdate']);
      const typeCol=find(['type','transactiontype','entrytype']);
      const refCol=find(['reference','referenceno','invoiceno','billno','voucherno']);
      const amountCol=find(['amount','total','transactionamount']);
      const descCol=find(['description','details','narration','particulars']);
      if([dateCol,typeCol,refCol,amountCol].some(x=>x<0))throw new Error('Required columns: Date, Type, Reference, Amount. Description is optional.');
      const ledger=rowsForStatement(false);
      const seenStatementRows=new Set<string>();
      const parsed=rows.slice(1).map((cells,index)=>{
        const get=(n:number)=>n<0?'':(cells[n]??'');
        const normalizedDate=normalizeStatementDate(get(dateCol));if(!normalizedDate)throw new Error(`Invalid or unsupported date at CSV row ${index+2}. Use YYYY-MM-DD or DD/MM/YYYY.`);
        const rawType=get(typeCol).toLowerCase();
        const type=rawType.includes('invoice')||rawType.includes('purchase')?'invoice':rawType.includes('return')||rawType.includes('debit')?'return':rawType.includes('payment')||rawType.includes('receipt')?'payment':'other';
        const amount=Number(get(amountCol).replace(/[₹,\s]/g,''));if(!Number.isFinite(amount)||amount<0)throw new Error(`Invalid amount at CSV row ${index+2}.`);
        const reference=get(refCol).trim();
        const duplicateKey=[normalizedDate,type,reference.toLowerCase(),amount.toFixed(2),get(descCol).toLowerCase()].join('|');
        const duplicate=seenStatementRows.has(duplicateKey);seenStatementRows.add(duplicateKey);
        const validType=(r:Row)=>type==='invoice'?r.type==='Purchase invoice':type==='payment'?r.type==='Payment':type==='return'?r.type==='Purchase return / Debit note':false;
        // A blank reference is never safe evidence for a ledger match.
        const exact=reference?ledger.find(r=>validType(r)&&r.reference.trim().toLowerCase()===reference.toLowerCase()):undefined;
        const match=duplicate?'duplicate':exact&&Math.abs((exact.credit||exact.debit)-amount)<0.01?'matched':exact?'amountMismatch':'unmatched';
        const ledgerAmount=exact?(exact.credit||exact.debit):null;
        return {id:`line-${index}`,date:normalizedDate,type,reference,amount,ledgerAmount,difference:ledgerAmount===null?null:Math.round((ledgerAmount-amount)*100)/100,description:get(descCol),result:match as ReconciliationLine['result']};
      });
      reconciliationLines=parsed;reconciliationFile=file.name;
    }catch(e){reconciliationError=e instanceof Error?e.message:'Unable to read this CSV.';}
  }
  const reconciliationCounts=$derived(reconciliationLines.reduce((a,r)=>{a[r.result]++;return a;},{matched:0,amountMismatch:0,unmatched:0,duplicate:0}));
  const filteredReconciliationLines=$derived(reconciliationLines.filter(r=>(reconciliationFilter==='all'||r.result===reconciliationFilter)&&(!reconciliationSearch.trim()||[r.date,r.type,r.reference,r.description].some(v=>v.toLowerCase().includes(reconciliationSearch.trim().toLowerCase())))&&(!reconciliationDateFrom||r.date>=reconciliationDateFrom)&&(!reconciliationDateTo||r.date<=reconciliationDateTo)));
  const reconciliationExceptionValue=$derived(reconciliationLines.filter(r=>r.result==='amountMismatch'||r.result==='unmatched').reduce((n,r)=>n+r.amount,0));
  const visibleReconciliationCounts=$derived(filteredReconciliationLines.reduce((a,r)=>{a[r.result]++;return a;},{matched:0,amountMismatch:0,unmatched:0,duplicate:0}));
  const visibleReconciliationExceptionValue=$derived(filteredReconciliationLines.filter(r=>r.result==='amountMismatch'||r.result==='unmatched').reduce((n,r)=>n+r.amount,0));
  function clearSupplierReconciliation(){reconciliationLines=[];reconciliationFile='';reconciliationError='';reconciliationFilter='all';reconciliationSearch='';reconciliationDateFrom='';reconciliationDateTo='';}
  function exportFullSupplierReconciliation(){
    if(!selectedSupplier||!reconciliationLines.length)return;
    const header=['Supplier','Source file','Date','Type','Reference','Description','Statement amount','Ledger amount','Difference (ledger - statement)','Result'];
    const label=(result:ReconciliationLine['result'])=>result==='matched'?'Matched':result==='amountMismatch'?'Amount mismatch':result==='duplicate'?'Duplicate statement row':'Unmatched';
    const data=reconciliationLines.map(r=>[selectedSupplier.name,reconciliationFile,r.date,r.type,r.reference,r.description,r.amount.toFixed(2),r.ledgerAmount===null?'':r.ledgerAmount.toFixed(2),r.difference===null?'':r.difference.toFixed(2),label(r.result)]);
    const csv=[header,...data].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));
    const a=document.createElement('a');a.href=url;a.download=`${selectedSupplier.name.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}-full-reconciliation.csv`;a.click();URL.revokeObjectURL(url);
  }
  function exportSupplierReconciliationExceptions(){
    if(!selectedSupplier)return;
    const exceptions=reconciliationLines.filter(r=>r.result!=='matched');
    if(!exceptions.length){reconciliationError='There are no reconciliation exceptions to export.';return;}
    const header=['Supplier','Source file','Date','Type','Reference','Description','Statement amount','Ledger amount','Difference (ledger - statement)','Result'];
    const data=exceptions.map(r=>[selectedSupplier.name,reconciliationFile,r.date,r.type,r.reference,r.description,r.amount.toFixed(2),r.ledgerAmount===null?'':r.ledgerAmount.toFixed(2),r.difference===null?'':r.difference.toFixed(2),r.result==='amountMismatch'?'Amount mismatch':r.result==='duplicate'?'Duplicate statement row':'Unmatched']);
    const csv=[header,...data].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));
    const a=document.createElement('a');a.href=url;a.download=`${selectedSupplier.name.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}-reconciliation-exceptions.csv`;a.click();URL.revokeObjectURL(url);
  }
  function exportAllSupplierAging(){
    const header=['Supplier','Purchase number','Supplier invoice number','Invoice date','Due date','Days overdue','Ageing bucket','Payment priority','Days until due','Invoice total','Paid amount','Purchase returns','Outstanding'];
    const data=allSupplierAging.map(i=>[i.supplierName,i.purchaseNo,i.supplierInvoiceNo,i.invoiceDate,i.dueDate||i.invoiceDate,i.overdueDays,i.overdueDays===0?'Not overdue':i.overdueDays<=30?'1-30 days':i.overdueDays<=60?'31-60 days':i.overdueDays<=90?'61-90 days':'Over 90 days',i.priority,i.untilDue,i.totalAmount.toFixed(2),i.paidAmount.toFixed(2),i.purchaseReturnAmount.toFixed(2),i.netBalanceDue.toFixed(2)]);
    const csv=[header,...data].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=`wellwith-all-supplier-outstanding-ageing-${today}.csv`;a.click();URL.revokeObjectURL(url);
  }
  function exportStatement(){if(!selectedSupplier)return;const header=['Date','Type','Reference','Description','Debit / Payment','Credit / Purchase','Balance payable'];const data=statementRows.map(r=>[r.date,r.type,r.reference,r.description,r.debit.toFixed(2),r.credit.toFixed(2),r.balance.toFixed(2)]);const csv=[header,...data].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=`${selectedSupplier.name.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}-supplier-ledger.csv`;a.click();URL.revokeObjectURL(url);}
  function printStatement(){
    if(!selectedSupplier)return;
    const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]??c));
    const period=`${dateFrom||'Beginning'} to ${dateTo||'Present'}`;
    const rows=statementRows.map(r=>`<tr><td>${esc(r.date)}</td><td>${esc(r.type)}</td><td>${esc(r.reference)}</td><td>${esc(r.description)}</td><td class="num">${r.debit?esc(fmt(r.debit)):'—'}</td><td class="num">${r.credit?esc(fmt(r.credit)):'—'}</td><td class="num">${esc(fmt(r.balance))}</td></tr>`).join('');
    const html=`<!doctype html><html><head><meta charset="utf-8"><title>Supplier Statement - ${esc(selectedSupplier.name)}</title><style>body{font-family:Arial,sans-serif;color:#243329;margin:28px;font-size:11px}h1{font-size:20px;margin:0 0 5px}.muted{color:#68776d}.meta{display:flex;justify-content:space-between;margin:18px 0}.summary{display:flex;gap:10px;margin:14px 0}.summary div{border:1px solid #dce5dc;padding:10px;flex:1}.summary b{display:block;margin-top:5px;font-size:14px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #dce5dc;padding:7px;text-align:left}th{background:#f1f5f0}.num{text-align:right}.foot{margin-top:20px;text-align:right;font-weight:bold}@media print{body{margin:12mm}}</style></head><body><h1>WELLWITH OS</h1><div class="muted">Supplier Account Statement</div><div class="meta"><div><b>${esc(selectedSupplier.name)}</b><br>${esc(selectedSupplier.supplierCode)} · ${esc(selectedSupplier.gstin||'GSTIN not provided')}</div><div>Period: ${esc(period)}<br>Generated: ${esc(today)}</div></div><div class="summary"><div>Opening balance<b>${esc(fmt(statementOpeningBalance))}</b></div><div>Period movement<b>${esc(fmt(statementPeriodMovement))}</b></div><div>Closing balance<b>${esc(fmt(statementClosingBalance))}</b></div></div><table><thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>Description</th><th>Payments</th><th>Purchases</th><th>Balance</th></tr></thead><tbody>${rows||'<tr><td colspan="7">No transactions in this period.</td></tr>'}</tbody></table><div class="foot">Closing payable balance: ${esc(fmt(statementClosingBalance))}</div><p class="muted">This statement is generated from transactions recorded in WELLWITH OS and should be reconciled with supplier statements and bank records.</p></body></html>`;
    const win=window.open('','_blank','width=1100,height=800');if(!win){error='Allow pop-ups to print the supplier statement.';return;}win.onload=()=>win.print();win.document.open();win.document.write(html);win.document.close();
  }
  if(auth)observeComponentAuth(auth,()=>{if(pendingPayment&&auth?.currentUser?.uid!==pendingPayment.uid)pendingPayment=null;if(pendingInvoice&&auth?.currentUser?.uid!==pendingInvoice.uid)pendingInvoice=null;void load();});else{loading=false;error='Firebase Authentication is not configured.';}
  import './SupplierLedger.css';
</script>
<div class="supplier-ledger-module">
  <div class="page-heading">
    <div><p class="eyebrow">ACCOUNTS PAYABLE</p><h1>Supplier Ledger</h1><p class="muted">A clear record of supplier balances and payments sent.</p></div>
    <button class="secondary" onclick={load} disabled={loading}>↻ Refresh</button>
  </div>
  {#if error}<div class="message error">{error}</div>{/if}
  {#if notice}<div class="message success">{notice}</div>{/if}
  {#if loading}
    <div class="panel empty">Loading supplier accounts…</div>
  {:else if !authorized}
    <div class="panel empty">Supplier Ledger access unavailable. Check your assigned role and Firestore rules.</div>
  {:else}
    {#if recoveryBlocked}<div class="message error">New ledger entries are blocked until the saved recovery attempt can be reviewed. Refresh and verify the ledger.</div>{/if}
    {#if !selectedSupplier&&pendingPayment}<section class="panel"><p>An unconfirmed payment belongs to a supplier no longer in the active list.</p><button class="primary" onclick={submitPendingPayment} disabled={saving}>Retry same payment</button></section>{/if}
    {#if !selectedSupplier&&pendingInvoice}<section class="panel"><p>An unconfirmed invoice belongs to a supplier no longer in the active list.</p><button class="primary" onclick={submitPendingInvoice} disabled={saving}>Retry same invoice</button></section>{/if}
    <div class="stats supplier-clean-stats">
      <div class="stat"><span>Total outstanding</span><strong>{fmt(overallPayable)}</strong></div>
      <div class="stat"><span>Paid this month</span><strong>{fmt(paymentsThisMonth)}</strong></div>
      <div class="stat"><span>Purchases this month</span><strong>{fmt(purchasesThisMonth)}</strong></div>
      <div class="stat"><span>Suppliers with dues</span><strong>{suppliersDue}</strong></div>
    </div>
    <section class="panel supplier-picker">
      <div class="section-head"><div><h2>Select supplier</h2><p class="muted">Choose the supplier whose account you want to update.</p></div><span>{suppliers.length} active</span></div>
      <div class="supplier-picker-fields">
        <input class="search" aria-label="Search ledger suppliers" bind:value={searchText} placeholder="Search supplier name, mobile or GSTIN"/>
        <select aria-label="Select ledger supplier" value={selectedSupplierId} disabled={!!pendingPayment||!!pendingInvoice||saving} onchange={e=>chooseSupplier(e.currentTarget.value)}>
          <option value="">Select a supplier</option>
          {#if selectedSupplier&&!filteredSuppliers.some(s=>s.id===selectedSupplierId)}<option value={selectedSupplierId}>{selectedSupplier.name} · current selection</option>{/if}
          {#each filteredSuppliers as s (s.id)}<option value={s.id}>{s.name} · {s.supplierCode}</option>{/each}
        </select>
      </div>
    </section>
    {#if selectedSupplier}
      <section class="panel supplier-account-clean">
        <div class="supplier-account-heading">
          <div><p class="eyebrow">SUPPLIER ACCOUNT</p><h2>{selectedSupplier.name}</h2><p class="muted">{selectedSupplier.supplierCode} · {selectedSupplier.gstin||'GSTIN not provided'} · {selectedSupplier.mobile||'No mobile recorded'}</p></div>
          <div class="supplier-balance"><span>Current payable</span><strong>{fmt(totalPayable)}</strong></div>
        </div>
        <div class="account-stats supplier-clean-account-stats">
          <div><span>Opening balance</span><b>{fmt(selectedSupplier.openingBalance)}</b></div>
          <div><span>Total purchases</span><b>{fmt(totalPurchases)}</b></div>
          <div><span>Total paid</span><b>{fmt(supplierPayments.reduce((n,p)=>n+p.amount,0))}</b></div>
          <div><span>Purchase returns</span><b>{fmt(supplierDebitNotes.reduce((n,d)=>n+d.totalAmount,0))}</b></div>
          <div><span>Outstanding invoices</span><b>{openInvoices.length}</b></div>
        </div>
      </section>
      <nav class="supplier-ledger-nav" aria-label="Supplier ledger sections">
        <button class:active={activeLedgerSection==='payments'} aria-pressed={activeLedgerSection==='payments'} disabled={!!pendingPayment||!!pendingInvoice||saving} onclick={()=>{activeLedgerSection='payments';}}>Payments</button>
        <button class:active={activeLedgerSection==='invoices'} aria-pressed={activeLedgerSection==='invoices'} disabled={!!pendingPayment||!!pendingInvoice||saving} onclick={()=>{activeLedgerSection='invoices';}}>Invoices</button>
        <button class:active={activeLedgerSection==='statement'} aria-pressed={activeLedgerSection==='statement'} disabled={!!pendingPayment||!!pendingInvoice||saving} onclick={()=>{activeLedgerSection='statement';}}>Statement</button>
        <button class:active={activeLedgerSection==='reports'} aria-pressed={activeLedgerSection==='reports'} disabled={!!pendingPayment||!!pendingInvoice||saving} onclick={()=>{activeLedgerSection='reports';}}>Reports</button>
      </nav>
      {#if activeLedgerSection==='payments'}
      <section class="panel payment-box supplier-payment-clean">
        <div class="section-head"><div><h2>Record payment sent</h2><p class="muted">Enter the amount you transferred. WELLWITH OS allocates it to the earliest-due outstanding invoices first.</p></div><span class="payment-icon">₹</span></div>
        {#if pendingPayment}
          <p class="hint">A payment voucher is awaiting confirmation. Retry the same request; do not record a new payment or leave this page.</p>
          <button class="primary" onclick={submitPendingPayment} disabled={saving}>{saving?'Recording…':'Retry same payment'}</button>
        {:else if openInvoices.length===0}
          <p class="hint">There are no outstanding purchase invoices to allocate a payment against. Check the opening balance or purchase invoice register.</p>
        {:else}
          <div class="payment-fields supplier-payment-fields">
            <label>Amount paid (₹)<input type="number" min="0.01" max={openInvoices.reduce((n,i)=>n+i.netBalanceDue,0)} step="0.01" bind:value={paymentAmount} placeholder="Enter amount sent"/></label>
            <label>Payment date<input type="date" bind:value={paymentDate}/></label>
            <label>Payment mode<select bind:value={paymentMode}><option>Bank transfer</option><option>UPI</option><option>Cash</option><option>Cheque</option><option>Card</option></select></label>
            <label>{paymentMode} reference {paymentMode==='Cash'?'(optional)':'(required)'}<input bind:value={paymentReference} maxlength="100" placeholder={paymentMode==='Cash'?'Optional cash note':'Enter UTR / UPI ID / cheque number'}/></label>
          </div>
          {#if Number(paymentAmount)>0}
            <div class="payment-allocation-note">
              <div><span>Payment to record</span><b>{fmt(Number(paymentAmount)||0)}</b></div>
              <div><span>Will be allocated</span><b>{fmt(paymentAllocationTotal)}</b></div>
              <div><span>Invoices covered</span><b>{paymentAllocations.length}</b></div>
              {#if paymentPlanOverAllocated}<p class="plan-warning">Entered amount is higher than the supplier's invoice outstanding by {fmt(paymentPlanRemaining)}. Reduce the amount before recording.</p>{/if}
            </div>
            <details class="allocation-preview">
              <summary>Review invoice allocation</summary>
              <div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Invoice date</th><th class="num">Outstanding</th><th class="num">Payment allocated</th></tr></thead><tbody>
                {#each paymentAllocations as allocation (allocation.invoice.id)}<tr><td><b>{allocation.invoice.supplierInvoiceNo||allocation.invoice.purchaseNo}</b><small>{allocation.invoice.purchaseNo}</small></td><td>{allocation.invoice.invoiceDate||'—'}</td><td class="num">{fmt(allocation.invoice.netBalanceDue)}</td><td class="num">{fmt(allocation.amount)}</td></tr>{/each}
                {#if paymentAllocations.length===0}<tr><td colspan="4" class="empty-cell">Enter a payment amount to preview allocations.</td></tr>{/if}
              </tbody></table></div>
            </details>
          {/if}
          <div class="payment-submit-row"><p class="hint">A single voucher will be created, even when the payment covers multiple invoices. Allocation is committed atomically.</p><button class="primary" onclick={recordPayment} disabled={saving||recoveryBlocked||!paymentAmount||Number(paymentAmount)<=0||paymentPlanOverAllocated||paymentAllocations.length===0}>{saving?'Recording…':'Record payment · '+fmt(paymentAllocationTotal)}</button></div>
        {/if}
      </section>
      <section class="panel clean-history">
        <div class="section-head"><div><h2>Payments recorded</h2><p class="muted">Every payment sent to this supplier, with its voucher and bank reference.</p></div><span>{supplierPaymentVouchers.length} vouchers</span></div>
        <RecordPager page={currentPaymentPage} {pageSize} total={supplierPaymentVouchers.length} onPage={(next)=>paymentPage=next} label="payments"/><div class="table-wrap"><table><thead><tr><th>Date</th><th>Voucher number</th><th>Mode / reference</th><th>Invoices covered</th><th class="num">Amount paid</th><th>Voucher</th></tr></thead><tbody>
          {#each visiblePayments as p (p.paymentNo)}
            <tr><td data-label="Date">{p.paymentDate||'—'}</td><td data-label="Voucher"><b>{p.paymentNo}</b></td><td data-label="Payment">{p.paymentMode||'—'}<small>{p.referenceNo||'No reference entered'}</small></td><td data-label="Invoices covered">{p.allocations.length}<small>{p.allocations.map(a=>a.supplierInvoiceNo||a.purchaseNo).join(', ')}</small></td><td class="num" data-label="Amount"><b>{fmt(p.amount)}</b></td><td data-label="Voucher copy"><button class="secondary" onclick={()=>printPaymentVoucher(p)}>Print</button></td></tr>
          {/each}
          {#if supplierPaymentVouchers.length===0}<tr><td colspan="6" class="empty-cell">No payments recorded yet for this supplier.</td></tr>{/if}
        </tbody></table></div>
      </section>
      {/if}
      {#if activeLedgerSection==='statement'}
      <details class="panel ledger-secondary" open>
        <summary>Supplier account statement <span>View purchases, payments, returns and running balance</span></summary>
        <div class="section-head statement-head"><div><h3>Account statement</h3><p class="muted">Positive balance means payable to supplier; negative balance means supplier credit.</p></div><div class="statement-actions"><button class="secondary" onclick={exportStatement}>Export CSV</button><button class="primary" onclick={printStatement}>Print statement</button></div></div>
        <div class="date-filters"><label>From<input type="date" bind:value={dateFrom} oninput={()=>statementPage=1}/></label><label>To<input type="date" bind:value={dateTo} oninput={()=>statementPage=1}/></label><button class="text-button" onclick={()=>{dateFrom='';dateTo='';statementPage=1;}}>Clear dates</button></div>
        <div class="statement-summary"><div><span>Opening balance</span><b>{fmt(statementOpeningBalance)}</b></div><div><span>Period movement</span><b>{fmt(statementPeriodMovement)}</b></div><div><span>Closing balance</span><b>{fmt(statementClosingBalance)}</b></div></div>
        <RecordPager page={currentStatementPage} {pageSize} total={statementRows.length} onPage={(next)=>statementPage=next} label="transactions"/><div class="table-wrap"><table><thead><tr><th>Date</th><th>Entry / Reference</th><th>Description</th><th class="num">Payments / returns</th><th class="num">Purchases</th><th class="num">Balance payable</th></tr></thead><tbody>
          {#each visibleStatement as r (r.id)}<tr><td data-label="Date">{r.date||'—'}</td><td data-label="Reference"><b>{r.type}</b><small>{r.reference}</small></td><td data-label="Description">{r.description}</td><td class="num" data-label="Payments / returns">{r.debit?fmt(r.debit):'—'}</td><td class="num" data-label="Purchases">{r.credit?fmt(r.credit):'—'}</td><td class="num balance" data-label="Balance payable">{fmt(r.balance)}</td></tr>{/each}
          {#if statementRows.length===0}<tr><td colspan="6" class="empty-cell">No supplier transactions recorded.</td></tr>{/if}
        </tbody></table></div>
      </details>
      {/if}
      {#if activeLedgerSection==='invoices'}
      <details class="panel ledger-secondary" open>
        <summary>Purchase invoices <span>Record supplier bills and review invoice balances</span></summary>
        <div class="section-head"><div><h3>Purchase invoices</h3><p class="muted">Recording a purchase invoice creates a payable; physical stock is received separately in Inventory.</p></div><button class="primary" onclick={startInvoice} disabled={recoveryBlocked||!!pendingInvoice||!!pendingPayment||saving}>＋ Record invoice</button></div>
        {#if showInvoice}
<section class="panel invoice-form"><div class="section-head"><div><h2>Record supplier purchase invoice</h2><p>Creates a supplier payable. Physical stock must be received separately in Inventory.</p></div><button class="text-button" disabled={!!pendingInvoice||saving} onclick={()=>showInvoice=false}>Close</button></div>
{#if pendingInvoice}<p class="hint">An invoice is awaiting confirmation. Retry the same request; do not create a second invoice.</p><button class="primary" onclick={submitPendingInvoice} disabled={saving}>{saving?'Saving…':'Retry same invoice'}</button>{:else}
<div class="form-grid"><label>Supplier *<select bind:value={selectedSupplierId}><option value="">Select supplier</option>{#each suppliers as s}<option value={s.id}>{s.name} · {s.supplierCode}</option>{/each}</select></label><label>Supplier invoice number *<input bind:value={invoiceNo} placeholder="Supplier's invoice no."/></label><label>Invoice date *<input type="date" bind:value={invoiceDate}/></label><label>Payment due date<input type="date" bind:value={dueDate}/></label><label>Tax treatment<select bind:value={taxType}><option value="same">Intra-state · CGST + SGST</option><option value="inter">Inter-state · IGST</option></select></label><label>Notes<input bind:value={notes} placeholder="Optional reference / remarks"/></label></div>
<div class="line-header"><h3>Invoice items</h3><button class="secondary" onclick={addLine}>＋ Add item</button></div>
{#each lines as line,i (i)}<div class="item-line"><label>Product<select value={line.productId} onchange={e=>updateProduct(i,e.currentTarget.value)}><option value="">Select / manual description</option>{#each products as p}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label><label>Description<input bind:value={line.productName} placeholder="Item description"/></label><label>HSN<input bind:value={line.hsn}/></label><label>Qty<input type="number" min="1" step="1" bind:value={line.quantity}/></label><label>Unit cost before GST (₹)<input type="number" min="0" step="0.01" bind:value={line.unitCost}/></label><label>GST %<input type="number" min="0" step="0.01" bind:value={line.gstRate}/></label><button class="remove-line" onclick={()=>removeLine(i)} disabled={lines.length===1}>Remove</button></div>{/each}
<div class="totals"><div><span>Taxable value</span><b>{fmt(taxableTotal)}</b></div>{#if taxType==='same'}<div><span>CGST</span><b>{fmt(cgstTotal)}</b></div><div><span>SGST</span><b>{fmt(sgstTotal)}</b></div>{:else}<div><span>IGST</span><b>{fmt(igstTotal)}</b></div>{/if}<div class="grand"><span>Invoice total</span><b>{fmt(invoiceTotal)}</b></div></div>
<div class="form-actions"><button class="secondary" onclick={()=>showInvoice=false}>Cancel</button><button class="primary" onclick={createPurchaseInvoice} disabled={saving||recoveryBlocked}>{saving?'Saving…':'Save purchase invoice & payable'}</button></div>
{/if}
</section>
{/if}
        <div class="invoice-register"><div class="section-head"><div><h3>Purchase invoice register</h3><p class="muted">Invoices and their remaining balances.</p></div><span>{supplierInvoices.length} invoices</span></div><RecordPager page={currentInvoicePage} {pageSize} total={supplierInvoices.length} onPage={(next)=>invoicePage=next} label="invoices"/><div class="table-wrap"><table><thead><tr><th>Supplier invoice</th><th>Date</th><th>Due date</th><th class="num">Invoice total</th><th class="num">Paid</th><th class="num">Outstanding</th><th>Status</th></tr></thead><tbody>{#each visibleInvoices as i (i.id)}<tr><td><b>{i.supplierInvoiceNo||i.purchaseNo}</b><small>{i.purchaseNo}</small></td><td>{i.invoiceDate||'—'}</td><td>{i.dueDate||'—'}</td><td class="num">{fmt(i.totalAmount)}</td><td class="num">{fmt(i.paidAmount)}</td><td class="num">{fmt(i.netBalanceDue)}</td><td>{i.netBalanceDue< -0.009?'Supplier credit':i.paymentStatus}</td></tr>{/each}{#if supplierInvoices.length===0}<tr><td colspan="7" class="empty-cell">No purchase invoices recorded.</td></tr>{/if}</tbody></table></div></div>
      </details>
      {/if}
      {#if activeLedgerSection==='reports'}
      <details class="panel ledger-secondary" open>
        <summary>Advanced reports & reconciliation <span>Ageing, due forecast and supplier statement matching</span></summary>
        <section class="supplier-analytics">
  <div class="section-head"><div><h2>Supplier spend analytics</h2><p class="muted">Six-month purchase and payment trend, based on recorded supplier invoices and payment allocations.</p></div><span>{supplierInsights.length} suppliers with activity</span></div>
  <div class="analytics-kpis"><div><span>Recorded purchases</span><b>{fmt(supplierAnalyticsTotals.purchases)}</b></div><div><span>Payments allocated</span><b>{fmt(supplierAnalyticsTotals.paid)}</b></div><div><span>Purchase returns</span><b>{fmt(supplierAnalyticsTotals.returns)}</b></div><div><span>Outstanding payable</span><b>{fmt(supplierAnalyticsTotals.outstanding)}</b></div></div>
  <div class="analytics-grid">
    <div class="analytics-card"><h3>Monthly purchases vs payments</h3><div class="trend-legend"><span><i class="purchase-key"></i>Purchases</span><span><i class="payment-key"></i>Payments</span></div>
      <div class="trend-bars">{#each monthlySupplierTrend as m (m.key)}<div class="trend-month"><div class="bar-pair"><span class="trend-bar purchase-bar" style={`height:${Math.max(2,m.purchases/monthlySupplierMax*100)}%`} title={`Purchases ${fmt(m.purchases)}`}></span><span class="trend-bar payment-bar" style={`height:${Math.max(2,m.payments/monthlySupplierMax*100)}%`} title={`Payments ${fmt(m.payments)}`}></span></div><small>{m.label}</small></div>{/each}</div>
    </div>
    <div class="analytics-card"><h3>Top suppliers by purchase value</h3><div class="table-wrap"><table><thead><tr><th>Supplier</th><th class="num">Purchases</th><th class="num">Outstanding</th></tr></thead><tbody>{#each supplierTopFive as item (item.id)}<tr><td>{item.name}</td><td class="num">{fmt(item.purchases)}</td><td class="num">{fmt(item.outstanding)}</td></tr>{/each}{#if supplierTopFive.length===0}<tr><td colspan="3" class="empty-cell">No supplier purchase activity yet.</td></tr>{/if}</tbody></table></div></div>
  </div>
  <p class="analytics-note">Outstanding includes supplier opening balances plus recorded purchase invoices, payments and debit notes. Opening balances are brought forward only; invoice-wise payment allocation remains limited to recorded purchase invoices. Figures are calculated from recorded purchase invoices, supplier payment allocations and debit notes. They are operational summaries, not bank-reconciled cash figures.</p>
</section>
        <section class="aging-panel"><div class="section-head"><div><h2>Outstanding payable ageing</h2><p class="muted">Age is calculated from each invoice due date. Overdue amounts exclude invoices already paid or fully adjusted by returns.</p></div><span>{agingInvoices.length} open invoices</span></div><div class="aging-grid"><div><span>Not overdue</span><b>{fmt(agingSummary.current)}</b></div><div><span>1–30 days overdue</span><b>{fmt(agingSummary.d1_30)}</b></div><div><span>31–60 days overdue</span><b>{fmt(agingSummary.d31_60)}</b></div><div><span>61–90 days overdue</span><b>{fmt(agingSummary.d61_90)}</b></div><div><span>Over 90 days</span><b>{fmt(agingSummary.d90)}</b></div></div>
  <div class="all-aging-register"><div class="section-head"><div><h3>All suppliers · Invoice-wise outstanding</h3><p class="muted">Filter and export open purchase invoices across every supplier. Opening balances are not included in this invoice-level register.</p></div><button class="secondary" onclick={exportAllSupplierAging} disabled={allSupplierAging.length===0}>Export ageing CSV</button></div><div class="aging-tools"><label>Ageing bucket<select bind:value={agingFilter}><option value="all">All open invoices</option><option value="current">Not overdue</option><option value="1-30">1–30 days</option><option value="31-60">31–60 days</option><option value="61-90">61–90 days</option><option value="90+">Over 90 days</option></select></label><label>Payment priority<select bind:value={priorityFilter}><option value="all">All priorities</option><option value="Critical">Critical · over 90 days</option><option value="High">High · 31–90 days</option><option value="Medium">Medium · 1–30 days</option><option value="Due today">Due today</option><option value="Due soon">Due in 1–7 days</option><option value="Scheduled">Scheduled · over 7 days</option></select></label><div><span>{filteredAllSupplierAging.length} invoices shown</span><b>{fmt(filteredAgingTotal)}</b></div></div><div class="table-wrap"><table><thead><tr><th>Supplier</th><th>Supplier invoice</th><th>Invoice date</th><th>Due date</th><th>Days overdue</th><th>Ageing bucket</th><th>Payment priority</th><th class="num">Outstanding</th></tr></thead><tbody>{#each filteredAllSupplierAging as i (i.id)}<tr><td><b>{i.supplierName}</b></td><td>{i.supplierInvoiceNo||i.purchaseNo}<small>{i.purchaseNo}</small></td><td>{i.invoiceDate||'—'}</td><td>{i.dueDate||i.invoiceDate||'—'}</td><td>{i.overdueDays}</td><td>{i.overdueDays===0?'Not overdue':i.overdueDays<=30?'1–30 days':i.overdueDays<=60?'31–60 days':i.overdueDays<=90?'61–90 days':'Over 90 days'}</td><td><b>{i.priority}</b>{#if i.priority==='Due soon'}<small>{i.untilDue} days remaining</small>{:else if i.priority==='Scheduled'}<small>{i.untilDue} days remaining</small>{/if}</td><td class="num">{fmt(i.netBalanceDue)}</td></tr>{/each}{#if filteredAllSupplierAging.length===0}<tr><td colspan="8" class="empty-cell">No open invoices match these filters.</td></tr>{/if}</tbody></table></div></div></section>
        <section class="due-forecast-panel"><div class="section-head"><div><h2>Supplier payment due calendar & cash forecast</h2><p class="muted">Forecast based on open invoice balances and recorded due dates. Overdue amounts are shown separately from future cash requirements.</p></div><span>{upcomingDueInvoices.length} invoices due in 30 days</span></div><div class="forecast-kpis"><div class="forecast-overdue"><span>Overdue · immediate attention</span><b>{fmt(overdueCashRequirement)}</b></div><div><span>Due today</span><b>{fmt(dueTodayCashRequirement)}</b></div><div><span>Next 7 days</span><b>{fmt(next7DayCashRequirement)}</b></div><div><span>Next 30 days</span><b>{fmt(next30DayCashRequirement)}</b></div></div><div class="due-calendar"><h3>Upcoming due dates · next 30 days</h3>{#each dueCalendarGroups as group (group.date)}<div class="due-calendar-day"><div class="due-calendar-date"><b>{group.date}</b><span>{group.items.length} invoice(s) · {fmt(group.total)}</span></div><div class="table-wrap"><table><thead><tr><th>Supplier</th><th>Invoice</th><th>Payment priority</th><th class="num">Outstanding</th></tr></thead><tbody>{#each group.items as i (i.id)}<tr><td>{i.supplierName}</td><td>{i.supplierInvoiceNo||i.purchaseNo}</td><td>{i.priority}</td><td class="num">{fmt(i.netBalanceDue)}</td></tr>{/each}</tbody></table></div></div>{:else}<p class="empty-cell">No supplier invoices are due in the next 30 days.</p>{/each}</div><p class="analytics-note">This is a planning forecast, not a bank cash balance or payment commitment. It excludes opening balances because they have no invoice due date. Actual cash requirements may change when payments, returns or adjustments are recorded.</p></section>
        <section class="reconciliation-panel"><div class="section-head"><div><h3>Supplier statement reconciliation</h3><p class="muted">Import a supplier CSV to compare its transactions with this supplier ledger. Review only — nothing is posted or changed.</p></div></div><div class="reconciliation-upload"><label>Supplier statement CSV<input type="file" accept=".csv,text/csv" onchange={importSupplierStatement}/></label>{#if reconciliationFile}<span class="file-name">{reconciliationFile}</span><label class="recon-filter-label">Show<select bind:value={reconciliationFilter}><option value="all">All results</option><option value="matched">Matched</option><option value="amountMismatch">Amount mismatch</option><option value="unmatched">Unmatched</option><option value="duplicate">Duplicates</option></select></label><label class="recon-filter-label">Search reference / details<input type="search" placeholder="Search date, reference or narration" bind:value={reconciliationSearch}/></label><label class="recon-filter-label">Date from<input type="date" bind:value={reconciliationDateFrom}/></label><label class="recon-filter-label">Date to<input type="date" bind:value={reconciliationDateTo}/></label><button class="text-button" onclick={exportSupplierReconciliationExceptions} disabled={!reconciliationLines.some(line=>line.result!=='matched')}>Export exceptions</button><button class="text-button" onclick={exportFullSupplierReconciliation} disabled={!reconciliationLines.length}>Export full report</button><button class="text-button" onclick={clearSupplierReconciliation}>Clear</button>{/if}</div>{#if reconciliationError}<p class="message error">{reconciliationError}</p>{/if}{#if reconciliationLines.length}<div class="recon-kpis"><div><span>Matched</span><b>{reconciliationCounts.matched}</b></div><div><span>Amount mismatch</span><b>{reconciliationCounts.amountMismatch}</b></div><div><span>Unmatched</span><b>{reconciliationCounts.unmatched}</b></div><div><span>Duplicate rows</span><b>{reconciliationCounts.duplicate}</b></div><div><span>Exception value*</span><b>{fmt(reconciliationExceptionValue)}</b></div></div><div class="recon-visible-summary"><b>Current view</b><span>Showing {filteredReconciliationLines.length} of {reconciliationLines.length} rows</span><span>Matched: {visibleReconciliationCounts.matched}</span><span>Exceptions: {visibleReconciliationCounts.amountMismatch+visibleReconciliationCounts.unmatched+visibleReconciliationCounts.duplicate}</span><span>Visible exception value*: {fmt(visibleReconciliationExceptionValue)}</span></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>Description</th><th class="num">Statement amount</th><th class="num">Ledger amount</th><th class="num">Difference</th><th>Result</th></tr></thead><tbody>{#each filteredReconciliationLines as line (line.id)}<tr><td>{line.date}</td><td>{line.type}</td><td>{line.reference}</td><td>{line.description||'—'}</td><td class="num">{fmt(line.amount)}</td><td class="num">{line.ledgerAmount===null?'—':fmt(line.ledgerAmount)}</td><td class="num">{line.difference===null?'—':fmt(line.difference)}</td><td><span class:matched={line.result==='matched'} class:warning={line.result==='amountMismatch'} class:unmatched={line.result==='unmatched'||line.result==='duplicate'}>{line.result==='matched'?'Matched':line.result==='amountMismatch'?'Amount mismatch':line.result==='duplicate'?'Duplicate statement row':'Unmatched'}</span></td></tr>{/each}{#if filteredReconciliationLines.length===0}<tr><td colspan="8" class="empty-cell">No rows for this filter.</td></tr>{/if}</tbody></table></div><p class="analytics-note">*Exception value totals the statement amounts for amount-mismatch and unmatched rows; duplicates are excluded to avoid double counting. Filters affect the on-screen table only; exception export still includes all exceptions. Matches require the same transaction type and reference. Ledger amount and signed difference (ledger minus statement) are shown when a reference matches. Amount differences and exact duplicate statement rows are flagged. Duplicate detection compares date, type, reference, amount and description; review before taking action.</p>{/if}</section>
        <div class="invoice-register"><h3>Outstanding invoice ageing · {selectedSupplier.name}</h3><div class="table-wrap"><table><thead><tr><th>Supplier invoice</th><th>Due date</th><th>Days overdue</th><th class="num">Outstanding</th></tr></thead><tbody>{#each supplierAging as i (i.id)}<tr><td><b>{i.supplierInvoiceNo||i.purchaseNo}</b><small>{i.purchaseNo}</small></td><td>{i.dueDate||i.invoiceDate||'—'}</td><td>{i.overdueDays}</td><td class="num">{fmt(i.netBalanceDue)}</td></tr>{/each}{#if supplierAging.length===0}<tr><td colspan="4" class="empty-cell">No outstanding invoices for this supplier.</td></tr>{/if}</tbody></table></div></div>
      </details>
      {/if}
    {:else}
      <div class="panel empty-state"><h2>Select a supplier</h2><p>Choose a supplier above to see its outstanding balance and record payments.</p></div>
    {/if}
  {/if}
</div>
