<script lang="ts">
  import WorkspaceIcon from "../../components/WorkspaceIcon.svelte";
  import {untrack,onMount,onDestroy} from 'svelte';
  import type {StaffSessionReader,VerifiedStaffSession} from '../../services/firebase/verifiedStaffSession';
  import {permissionDenied} from '../../services/firebase/verifiedStaffSession';
  import {customerWorkspaceReadCache as customerCache,sameCustomerActor,shouldQuietlyRefresh,customerCheckedLabel,CUSTOMER_CACHE_TTL_MS} from '../../services/firebase/customerWorkspaceReadCache';
  import {projectCustomerDirectory,type CustomerDirectoryRecord} from './customerDirectoryProjection';
  import {belongsToCustomer,paidAmount,balanceDue,customerCredit,hasOutstanding,customerOutstandingIndex,filterLedgerCustomers} from './customerLedgerBalances';
  import RecordPager from '../shared/RecordPager.svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import {
    collection, doc, getDoc, getDocs, getDocFromServer, getDocsFromServer,
    query, orderBy, limit
  } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';

  type Customer = { id:string; name:string; mobile:string; mobileNormalized:string; type:string; gstin:string; status:string; city:string; state:string };
  type Sale = { id:string; invoiceNo:string; customerId:string; customerName:string; customerMobile:string; channel:string; status:string; paymentMode:string; paymentStatus:string; total:number; paidAmount:number; balanceDue:number; creditNoteAmount:number; customerCreditBalance:number; dueDate:string; saleDate:string; createdAt?:unknown };
  type Receipt = { id:string; receiptNo:string; customerId:string; customerName:string; saleId:string; invoiceNo:string; amount:number; paymentMode:string; referenceNo:string; receiptDate:string; createdAt?:unknown };
  type CreditNote = { id:string; creditNoteNo:string; customerId:string; customerName:string; saleId:string; invoiceNo:string; totalAmount:number; returnDate:string; productName:string; quantity:number; createdAt?:unknown };
  type StatementRow = { id:string; date:string; sortAt:number; priority:number; type:'Invoice'|'Receipt'|'Credit Note'; reference:string; description:string; debit:number; credit:number; balance:number; paymentMode:string };

  let {initialDuesOnly=false,readStaffSession}:{initialDuesOnly?:boolean;readStaffSession?:StaffSessionReader}=$props();
  let duesOnly=$state(untrack(()=>initialDuesOnly));
  let customers = $state<Customer[]>([]);
  let sales = $state<Sale[]>([]);
  let receipts = $state<Receipt[]>([]);
  let creditNotes = $state<CreditNote[]>([]);
  let selectedCustomerId = $state('');
  let selectedInvoiceId = $state('');
  let receiptAmount = $state('');
  let receiptMode = $state('UPI');
  let receiptReference = $state('');
  let searchText = $state('');
  let customerPage=$state(1);let statementPage=$state(1);let mobileDetail=$state(false);
  const pageSize=12;
  const statementPageSize=20;
  let dateFrom = $state('');
  let dateTo = $state('');
  let loading = $state(true);
  let refreshing=$state(false),checkedAt=$state(0),checkingBalance=$state(false);
  let ledgerGeneration=0,actorSession:VerifiedStaffSession|null=null;
  let saving = $state(false);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');

  const selectedCustomer = $derived(customers.find(c=>c.id===selectedCustomerId) ?? null);
  const outstandingByCustomer=$derived(customerOutstandingIndex(customers,sales));
  const dueCustomers=$derived(customers.filter(c=>hasOutstanding(outstandingByCustomer.get(c.id)??0)));
  const filteredCustomers=$derived(filterLedgerCustomers(customers,outstandingByCustomer,duesOnly,searchText));
  const currentCustomerPage=$derived(Math.min(customerPage,Math.max(1,Math.ceil(filteredCustomers.length/pageSize))));
  const visibleCustomers=$derived(filteredCustomers.slice((currentCustomerPage-1)*pageSize,currentCustomerPage*pageSize));
  const customerSales = $derived(selectedCustomer ? sales.filter(s=>belongsToCustomer(s,selectedCustomer)) : []);
  const openInvoices = $derived(customerSales.filter(s=>s.status.toLowerCase()==='completed' && balanceDue(s)>0.009).sort((a,b)=>a.saleDate.localeCompare(b.saleDate)));
  const selectedInvoice = $derived(openInvoices.find(s=>s.id===selectedInvoiceId) ?? null);
  const customerReceipts = $derived(selectedCustomer ? receipts.filter(r=>r.customerId===selectedCustomer.id) : []);
  const customerCreditNotes = $derived(selectedCustomer ? creditNotes.filter(c=>c.customerId===selectedCustomer.id) : []);
  // Keep invoice receivables and customer-held credits separate. A credit note
  // against an already-paid invoice creates a customer credit, not a negative invoice due.
  const totalBilled = $derived(customerSales.filter(s=>s.status.toLowerCase()==='completed').reduce((n,s)=>n+s.total,0));
  const totalPaid = $derived(customerSales.filter(s=>s.status.toLowerCase()==='completed').reduce((n,s)=>n+paidAmount(s),0));
  const totalCreditNotes = $derived(customerCreditNotes.reduce((n,c)=>n+c.totalAmount,0));
  const totalOutstanding = $derived(customerSales.filter(s=>s.status.toLowerCase()==='completed').reduce((n,s)=>n+balanceDue(s),0));
  const totalCustomerCredit = $derived(customerSales.filter(s=>s.status.toLowerCase()==='completed').reduce((n,s)=>n+customerCredit(s),0));
  const netAccountPosition = $derived(totalOutstanding-totalCustomerCredit);
  const overallOutstanding = $derived(sales.filter(s=>s.status.toLowerCase()==='completed').reduce((n,s)=>n+balanceDue(s),0));
  const overallCustomerCredit = $derived(sales.filter(s=>s.status.toLowerCase()==='completed').reduce((n,s)=>n+customerCredit(s),0));
  const overallDueCustomers = $derived(new Set(sales.filter(s=>s.status.toLowerCase()==='completed'&&balanceDue(s)>0.009).map(s=>s.customerId).filter(Boolean)).size);
  const currentMonth = new Date().toISOString().slice(0,7);
  // POS tender is recorded on its sale; later account receipts are separate receipt docs.
  const monthReceipts = $derived(
    sales.filter(s=>s.status.toLowerCase()==='completed' && s.paymentMode.toLowerCase()!=='credit' && s.saleDate.startsWith(currentMonth)).reduce((n,s)=>n+paidAmount(s),0)
    + receipts.filter(r=>r.receiptDate.startsWith(currentMonth)).reduce((n,r)=>n+r.amount,0)
  );
  const statementRows = $derived.by(()=>buildStatement());
  const currentStatementPage=$derived(Math.min(statementPage,Math.max(1,Math.ceil(statementRows.length/statementPageSize))));
  const visibleStatement=$derived(statementRows.slice((currentStatementPage-1)*statementPageSize,currentStatementPage*statementPageSize));
  const fmt = (n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number.isFinite(n)?n:0);
  const today = new Date().toISOString().slice(0,10);
  function timestampMillis(value:unknown, date:string){
    if(value && typeof value==='object'){
      const ts=value as {millis?:number;toMillis?:()=>number;seconds?:number};
      if(typeof ts.millis==='number')return ts.millis;
      if(typeof ts.toMillis==='function')return ts.toMillis();
      if(typeof ts.seconds==='number')return ts.seconds*1000;
    }
    const parsed=Date.parse(date);
    return Number.isFinite(parsed)?parsed:0;
  }
  function buildStatement():StatementRow[]{
    if(!selectedCustomer)return [];
    const rows:StatementRow[]=[];
    for(const sale of customerSales.filter(s=>s.status.toLowerCase()==='completed')){
      const at=timestampMillis(sale.createdAt,sale.saleDate||'');
      rows.push({id:`sale-${sale.id}`,date:sale.saleDate||'',sortAt:at,priority:0,type:'Invoice',reference:sale.invoiceNo,description:`Sales invoice · ${sale.channel.toUpperCase()}`,debit:sale.total,credit:0,balance:0,paymentMode:sale.paymentMode});
      // POS tender is represented once, against its original invoice. A separate
      // customerReceipts record is only added for later collections on credit sales.
      if(sale.paymentMode.toLowerCase()!=='credit' && paidAmount(sale)>0){
        rows.push({id:`paid-${sale.id}`,date:sale.saleDate||'',sortAt:at,priority:1,type:'Receipt',reference:sale.invoiceNo,description:`Received at POS · ${sale.paymentMode}`,debit:0,credit:paidAmount(sale),balance:0,paymentMode:sale.paymentMode});
      }
    }
    for(const receipt of customerReceipts){
      rows.push({id:`receipt-${receipt.id}`,date:receipt.receiptDate||'',sortAt:timestampMillis(receipt.createdAt,receipt.receiptDate||''),priority:2,type:'Receipt',reference:receipt.receiptNo,description:`Against ${receipt.invoiceNo}${receipt.referenceNo?` · Ref ${receipt.referenceNo}`:''}`,debit:0,credit:receipt.amount,balance:0,paymentMode:receipt.paymentMode});
    }
    for(const note of customerCreditNotes){
      rows.push({id:`credit-${note.id}`,date:note.returnDate||'',sortAt:timestampMillis(note.createdAt,note.returnDate||''),priority:3,type:'Credit Note',reference:note.creditNoteNo||note.id,description:`Sales return · ${note.invoiceNo} · ${note.productName} (${note.quantity})`,debit:0,credit:note.totalAmount,balance:0,paymentMode:'Credit note'});
    }
    rows.sort((a,b)=>a.sortAt-b.sortAt||a.date.localeCompare(b.date)||a.priority-b.priority||a.reference.localeCompare(b.reference));
    let running=0;
    for(const row of rows){running=Math.round((running+row.debit-row.credit)*100)/100;row.balance=running;}
    // Keep the statement in chronological order so each running balance matches the row shown.
    return rows.filter(r=>(!dateFrom||r.date>=dateFrom)&&(!dateTo||r.date<=dateTo));
  }
  type LedgerRead={sales:Sale[];receipts:Receipt[];creditNotes:CreditNote[]};
  // Convert Firestore Timestamp values to plain display data before caching.
  const stamp=(value:unknown)=>{if(!value||typeof value!=='object')return undefined;const ts=value as {toMillis?:()=>number;seconds?:number};if(typeof ts.toMillis==='function')return{millis:ts.toMillis()};if(typeof ts.seconds==='number')return{seconds:ts.seconds};return undefined;};
  function projectSale(id:string,v:Record<string,unknown>):Sale{return{id,invoiceNo:String(v.invoiceNo??id),customerId:String(v.customerId??''),customerName:String(v.customerName??''),customerMobile:String(v.customerMobile??''),channel:String(v.channel??'store'),status:String(v.status??'unknown'),paymentMode:String(v.paymentMode??''),paymentStatus:String(v.paymentStatus??''),total:Number(v.total??0),creditNoteAmount:Number(v.creditNoteAmount??0),customerCreditBalance:Number.isFinite(v.customerCreditBalance)?Number(v.customerCreditBalance):NaN,paidAmount:Number.isFinite(v.paidAmount)?Number(v.paidAmount):NaN,balanceDue:Number.isFinite(v.balanceDue)?Number(v.balanceDue):NaN,dueDate:String(v.dueDate??''),saleDate:String(v.saleDate??''),createdAt:stamp(v.createdAt)};}
  function applyLedger(directory:CustomerDirectoryRecord[],data:LedgerRead){
    customers=directory.filter(c=>c.status==='active').map(c=>({id:c.id,name:c.name,mobile:c.mobile,mobileNormalized:c.mobileNormalized,type:c.type,gstin:c.gstin,status:c.status,city:c.city,state:c.state})).sort((a,b)=>a.name.localeCompare(b.name));
    sales=data.sales;receipts=data.receipts;creditNotes=data.creditNotes;
    if(!pendingReceipt&&!receiptMarker)syncSelection();
  }
  function clearLedgerRead(){
    ledgerGeneration++;customers=[];sales=[];receipts=[];creditNotes=[];selectedCustomerId='';selectedInvoiceId='';receiptAmount='';receiptReference='';checkedAt=0;refreshing=false;authorized=false;mobileDetail=false;searchText='';customerPage=1;statementPage=1;dateFrom='';dateTo='';receiptMode='UPI';notice='';duesOnly=initialDuesOnly;
  }
  async function load(force=false){
    const uid=auth?.currentUser?.uid,session=readStaffSession?.()??null,generation=++ledgerGeneration;
    const current=()=>generation===ledgerGeneration&&auth?.currentUser?.uid===uid&&(!readStaffSession||sameCustomerActor(session,readStaffSession()));
    loading=customers.length===0;refreshing=!loading;error='';
    if(!db||!uid||readStaffSession&&!session){clearLedgerRead();authorized=false;loading=false;refreshing=false;error='Sign in online with an active WELLWITH OS account assigned to this module.';return;}
    try{
      let role:string;
      if(session)role=session.role;
      else {const profile=await getDoc(doc(db!,'users',uid));if(!profile.exists()||profile.data().status!=='active')throw Error('Your assigned role does not have access to this module.');role=String(profile.data().role??'');}
      if(!current())return;
      if(!canAccessModule(role,'customerLedger'))throw Error('Your assigned role does not have access to this module.');
      authorized=true;restoreReceiptMarker(uid);
      const cachedDirectory=session?customerCache.peek<CustomerDirectoryRecord[]>(session,'directory'):null;
      const cachedLedger=session?customerCache.peek<LedgerRead>(session,'ledger'):null;
      if(cachedDirectory&&cachedLedger){applyLedger(cachedDirectory.value,cachedLedger.value);checkedAt=Math.min(cachedDirectory.checkedAt,cachedLedger.checkedAt);loading=false;refreshing=force||shouldQuietlyRefresh(checkedAt);}
      if(cachedDirectory&&cachedLedger&&!force&&!refreshing)return;
      const readDirectory=async()=>{const snap=await (session?getDocsFromServer(collection(db!,'customers')):getDocs(collection(db!,'customers')));return snap.docs.map(d=>projectCustomerDirectory(d.id,d.data())).sort((a,b)=>a.name.localeCompare(b.name));};
      const readLedger=async():Promise<LedgerRead>=>{
        const read=session?getDocsFromServer:getDocs;
        const [saleSnap,receiptSnap,creditSnap]=await Promise.all([
          read(query(collection(db!,'sales'),orderBy('createdAt','desc'),limit(1000))),
          read(query(collection(db!,'customerReceipts'),orderBy('createdAt','desc'),limit(2000))),
          read(query(collection(db!,'customerCreditNotes'),orderBy('createdAt','desc'),limit(2000)))
        ]);
        return {sales:saleSnap.docs.map(d=>projectSale(d.id,d.data())),receipts:receiptSnap.docs.map(d=>{const v=d.data();return{id:d.id,receiptNo:String(v.receiptNo??d.id),customerId:String(v.customerId??''),customerName:String(v.customerName??''),saleId:String(v.saleId??''),invoiceNo:String(v.invoiceNo??''),amount:Number(v.amount??0),paymentMode:String(v.paymentMode??''),referenceNo:String(v.referenceNo??''),receiptDate:String(v.receiptDate??''),createdAt:stamp(v.createdAt)};}),creditNotes:creditSnap.docs.map(d=>{const v=d.data();return{id:d.id,creditNoteNo:String(v.creditNoteNo??d.id),customerId:String(v.customerId??''),customerName:String(v.customerName??''),saleId:String(v.saleId??''),invoiceNo:String(v.invoiceNo??''),totalAmount:Number(v.totalAmount??0),returnDate:String(v.returnDate??''),productName:String(v.productName??''),quantity:Number(v.quantity??0),createdAt:stamp(v.createdAt)};})};
      };
      const [directory,ledger]=session?await Promise.all([
        customerCache.load(session,'directory',readDirectory,force||!!cachedDirectory&&shouldQuietlyRefresh(cachedDirectory.checkedAt)),
        customerCache.load(session,'ledger',readLedger,force||!!cachedLedger&&shouldQuietlyRefresh(cachedLedger.checkedAt))
      ]):await Promise.all([readDirectory().then(value=>({value,checkedAt:Date.now()})),readLedger().then(value=>({value,checkedAt:Date.now()}))]);
      if(!current())return;
      applyLedger(directory.value,ledger.value);checkedAt=Math.min(directory.checkedAt,ledger.checkedAt);
    }catch(e){
      if(!current())return;
      if(permissionDenied(e)||!checkedAt||Date.now()-checkedAt>=CUSTOMER_CACHE_TTL_MS){customerCache.invalidate();clearLedgerRead();loading=false;}
      error=e instanceof Error?e.message:'Unable to load customer ledger.';
    }finally{if(current()){loading=false;refreshing=false;}}
  }
  function invalidateAndReload(){customerCache.invalidate();return load(true);}
  function syncSelection(){
    if(pendingReceipt||receiptMarker)return;
    const candidates=duesOnly?filterLedgerCustomers(customers,outstandingByCustomer,true,''):customers;
    if(candidates.some(c=>c.id===selectedCustomerId))return;
    selectedCustomerId=candidates[0]?.id??'';selectedInvoiceId='';receiptAmount='';receiptReference='';dateFrom='';dateTo='';statementPage=1;mobileDetail=false;
  }
  function setDuesOnly(next:boolean){
    if(saving||checkingBalance||pendingReceipt||receiptMarker)return;
    duesOnly=next;customerPage=1;mobileDetail=false;syncSelection();
  }
  function chooseCustomer(id:string){if(pendingReceipt||receiptMarker||saving||checkingBalance)return;selectedCustomerId=id;selectedInvoiceId='';receiptAmount='';receiptReference='';dateFrom='';dateTo='';statementPage=1;mobileDetail=true;}
  function chooseInvoice(id:string){if(pendingReceipt||receiptMarker||saving||checkingBalance)return;selectedInvoiceId=id;const invoice=openInvoices.find(s=>s.id===id);receiptAmount=invoice?balanceDue(invoice).toFixed(2):'';}
  type ReceiptRequest={requestId:string;customerId:string;saleId:string;amount:number;paymentMode:string;referenceNo:string};
  let pendingReceipt=$state<{uid:string;payload:ReceiptRequest}|null>(null);
  // Same-account tab recovery retains the opaque ID and exact pending request until confirmation.
  let receiptMarker=$state<{uid:string;requestId:string}|null>(null);
  let markerStorageError=$state(false);
  let unknownReceiptOutcome=$state(false);
  const markerKey=(uid:string)=>'wellwith:customer-receipt-pending:'+uid;
  const validRequestId=(id:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
  function restoreReceiptMarker(uid:string){
    try{
      const raw=sessionStorage.getItem(markerKey(uid));
      if(raw){
        // Older opaque markers remain checkable; current attempts also retain the exact request for retry.
        const saved=validRequestId(raw)?{requestId:raw,payload:null}:JSON.parse(raw);
        const id=saved?.requestId,request=saved?.payload;
        if(typeof id!=='string'||!validRequestId(id))throw Error('Invalid recovery marker');
        if(request!==null&&(saved.uid!==uid||request?.requestId!==id||typeof request.customerId!=='string'||
          typeof request.saleId!=='string'||typeof request.amount!=='number'||!Number.isFinite(request.amount)||
          typeof request.paymentMode!=='string'||typeof request.referenceNo!=='string'))throw Error('Invalid recovery request');
        receiptMarker={uid,requestId:id};
        if(!pendingReceipt){unknownReceiptOutcome=true;if(request){pendingReceipt={uid,payload:request};selectedCustomerId=request.customerId;selectedInvoiceId=request.saleId;}}
      }else if(receiptMarker?.uid!==uid||!pendingReceipt)receiptMarker=null;
      markerStorageError=false;
    }catch{markerStorageError=true;error='Receipt recovery storage unavailable. New receipts are blocked until it is restored.';}
  }
  function clearReceiptMarker(uid:string){
    sessionStorage.removeItem(markerKey(uid));
    receiptMarker=null;pendingReceipt=null;unknownReceiptOutcome=false;
  }
  async function checkReceiptConfirmation(){
    if(saving||!receiptMarker||!functions||!authorized||auth?.currentUser?.uid!==receiptMarker.uid)return;
    const p=$state.snapshot(receiptMarker);saving=true;error='';notice='';
    try{
      const r=(await httpsCallable<{kind:'customerReceipt';requestId:string},{status:'committed'|'unconfirmed';reference?:string}>(functions,'lookupFinancialWriteReceipt')({kind:'customerReceipt',requestId:p.requestId})).data;
      if(auth?.currentUser?.uid!==p.uid)return;
      if(r.status==='committed'&&r.reference){
        clearReceiptMarker(p.uid);selectedInvoiceId='';receiptAmount='';receiptReference='';await invalidateAndReload();
        notice='Receipt '+r.reference+' confirmed. Do not record it again.';
      }else error='No confirmation yet. Do not create a second receipt. '+(pendingReceipt?'Retry the same request or check again.':'Ask Accounts to review this pending request before recording another.');
    }catch{if(auth?.currentUser?.uid===p.uid)error='Receipt confirmation unavailable. The original request is still locked.';}
    finally{saving=false;}
  }

  async function recordReceipt(){
    if(saving||checkingBalance)return;
    if(pendingReceipt){await submitPendingReceipt();return;}
    if(receiptMarker||markerStorageError){error="Resolve the pending receipt first.";return;}
    error='';notice='';
    if(!functions||!auth?.currentUser||!authorized||!selectedCustomer||!selectedInvoice){error='Select a customer and an outstanding invoice.';return;}
    const amount=Number(receiptAmount);
    if(!Number.isFinite(amount)||amount<=0||Math.abs(amount*100-Math.round(amount*100))>0.00001){error='Enter a positive receipt amount in whole paise.';return;}
    if(amount>balanceDue(selectedInvoice)+0.009){error='Receipt cannot exceed the invoice outstanding balance.';return;}
    const normalizedReference=receiptReference.trim().replace(/\s+/g,'').toUpperCase();
    if(receiptMode!=='Cash'&&!normalizedReference){error='Enter the UTR, transaction reference, card slip number or cheque number for this payment.';return;}
    if(normalizedReference.length>120){error='Payment reference must be 120 characters or fewer.';return;}
    const uid=auth.currentUser.uid,invoice=selectedInvoice,customer=selectedCustomer,mode=receiptMode,reference=receiptReference.trim(),session=readStaffSession?.()??null;
    checkingBalance=true;
    try{
      if(!db||readStaffSession&&!session)throw Error('Sign in online to verify the invoice balance.');
      const fresh=await getDocFromServer(doc(db,'sales',invoice.id));
      if(auth.currentUser?.uid!==uid||readStaffSession&&!sameCustomerActor(session,readStaffSession())||!authorized||selectedCustomerId!==customer.id||selectedInvoiceId!==invoice.id||Number(receiptAmount)!==amount||receiptMode!==mode||receiptReference.trim()!==reference)throw Error('Customer or receipt details changed. Review before recording.');
      const currentSale=fresh.exists()?projectSale(invoice.id,fresh.data()):null;
      if(!currentSale||currentSale.status.toLowerCase()!=='completed'||!belongsToCustomer(currentSale,customer)||Math.abs(balanceDue(currentSale)-balanceDue(invoice))>0.009||amount>balanceDue(currentSale)+0.009){
        await invalidateAndReload();throw Error('The invoice balance or customer changed. Review the current balance before recording.');
      }
    }catch(e){if(auth?.currentUser?.uid===uid&&(!readStaffSession||sameCustomerActor(session,readStaffSession()))){error=e instanceof Error?e.message:'Unable to verify the current invoice balance.';if(permissionDenied(e)){customerCache.invalidate();clearLedgerRead();}}return;}
    finally{checkingBalance=false;}
    const p={uid,payload:{requestId:crypto.randomUUID(),customerId:customer.id,saleId:invoice.id,amount,paymentMode:mode,referenceNo:reference}};
    try{
      if(sessionStorage.getItem(markerKey(p.uid))!==null){restoreReceiptMarker(p.uid);error='Resolve the existing receipt first.';return;}
      const saved=JSON.stringify({uid:p.uid,requestId:p.payload.requestId,payload:p.payload});
      sessionStorage.setItem(markerKey(p.uid),saved);
      if(sessionStorage.getItem(markerKey(p.uid))!==saved)throw Error('Recovery storage verification failed.');
      receiptMarker={uid:p.uid,requestId:p.payload.requestId};
      pendingReceipt=p;unknownReceiptOutcome=false;
    }catch{markerStorageError=true;error='Unable to retain a safe recovery reference. Receipt was not sent.';return;}
    await submitPendingReceipt();
  }
  async function submitPendingReceipt(){
    if(saving||!pendingReceipt)return;
    if(!functions||!auth?.currentUser||auth.currentUser.uid!==pendingReceipt.uid||!authorized){error='Sign in using the account that started this receipt.';return;}
    const p=$state.snapshot(pendingReceipt);
    const previouslyUnknown=unknownReceiptOutcome;
    customerCache.invalidate();saving=true;error='';notice='';
    try{
      const submit=httpsCallable<ReceiptRequest,{saved:boolean;receiptNo:string;invoiceNo:string}>(functions,'recordCustomerReceipt');
      const result=(await submit(p.payload)).data;
      if(!result?.saved||!result.receiptNo||!result.invoiceNo)throw new Error('Receipt confirmation unavailable.');
      if(auth?.currentUser?.uid!==p.uid)return;
      clearReceiptMarker(p.uid);selectedInvoiceId='';receiptAmount='';receiptReference='';await invalidateAndReload();
      notice=`Receipt ${result.receiptNo} recorded against ${result.invoiceNo}.`;
    }catch(e){
      if(auth?.currentUser?.uid!==p.uid)return;
      customerCache.invalidate();const code=(e as {code?:string})?.code;
      if(!previouslyUnknown&&['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/permission-denied','functions/unauthenticated'].includes(code??'')){
        try{clearReceiptMarker(p.uid);error=e instanceof Error?e.message:'Receipt was not recorded. Review the ledger before retrying.';}catch{unknownReceiptOutcome=true;error='Receipt recovery storage unavailable; further submissions blocked.';}
      }else{unknownReceiptOutcome=true;error='Receipt outcome not confirmed. Do not create a second receipt. Retry the same request or check confirmation.';}
    }finally{saving=false;}
  }
  function exportStatement(){
    if(!selectedCustomer)return;
    const head=['Date','Type','Reference','Description','Debit','Credit','Balance','Payment mode'];
    const data=statementRows.map(r=>[r.date,r.type,r.reference,r.description,r.debit.toFixed(2),r.credit.toFixed(2),r.balance.toFixed(2),r.paymentMode]);
    const csv=[head,...data].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=`${selectedCustomer.name.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}-ledger.csv`;a.click();URL.revokeObjectURL(url);
  }
  if(untrack(()=>!!readStaffSession)){
    $effect(()=>{const session=readStaffSession?.()??null;untrack(()=>{
      if(sameCustomerActor(actorSession,session))return;
      actorSession=session;clearLedgerRead();pendingReceipt=null;receiptMarker=null;unknownReceiptOutcome=false;markerStorageError=false;
      if(session)void load();else{loading=false;error='Sign in online to view customer balances.';}
    });});
  }else if(auth)observeComponentAuth(auth,()=>{clearLedgerRead();if(pendingReceipt&&auth?.currentUser?.uid!==pendingReceipt.uid)pendingReceipt=null;if(receiptMarker&&auth?.currentUser?.uid!==receiptMarker.uid){receiptMarker=null;unknownReceiptOutcome=false;}void load();});else{loading=false;error='Firebase Authentication is not configured.';}
  onMount(()=>{const refreshOnFocus=()=>{if(!document.hidden&&!loading&&!refreshing&&!saving&&!checkingBalance&&!pendingReceipt&&!receiptMarker&&checkedAt&&Date.now()-checkedAt>=CUSTOMER_CACHE_TTL_MS)void load(true);};window.addEventListener('focus',refreshOnFocus);document.addEventListener('visibilitychange',refreshOnFocus);return()=>{window.removeEventListener('focus',refreshOnFocus);document.removeEventListener('visibilitychange',refreshOnFocus);};});
  onDestroy(()=>{ledgerGeneration++;});
</script>

<svelte:head><title>Customer Ledger · WELLWITH OS</title></svelte:head>
<div class="ledger-workspace"><header class="ledger-header"><div><h1>Customer ledger</h1><p class="muted">Invoice balances &amp; receipts {#if checkedAt}· {customerCheckedLabel(checkedAt)}{/if}{#if refreshing} · Updating…{/if}</p></div><button class="secondary" aria-label="Refresh ledger" title="Refresh ledger" onclick={()=>load(true)} disabled={loading||refreshing||saving||checkingBalance||!!pendingReceipt||!!receiptMarker}><WorkspaceIcon name="refresh" size={19}/></button></header>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if receiptMarker&&authorized}<div class="message error" role="status">Receipt awaiting confirmation. Do not record a second receipt. <button class="secondary" onclick={checkReceiptConfirmation} disabled={saving}>Check receipt confirmation</button>{#if pendingReceipt&&!selectedCustomer}<button class="primary" onclick={submitPendingReceipt} disabled={saving}>Retry same receipt</button>{/if}</div>{/if}
{#if loading}<div class="panel empty">Loading customer ledger…</div>{:else if !authorized}<div class="panel empty">Ledger access unavailable. Check Super Admin login and Firestore rules.</div>{:else}
<div class="stats"><div class="stat"><span>Invoice receivables</span><strong>{fmt(overallOutstanding)}</strong></div><div class="stat"><span>Customer credit balances</span><strong>{fmt(overallCustomerCredit)}</strong></div><div class="stat"><span>Customers with dues</span><strong>{overallDueCustomers}</strong></div></div><details class="ledger-more-totals"><summary>More totals</summary><div class="stats secondary-totals"><div class="stat"><span>Receipts this month</span><strong>{fmt(monthReceipts)}</strong></div><div class="stat"><span>Open invoices · selected</span><strong>{openInvoices.length}</strong></div></div></details>
<div class="ledger-layout" class:detail-active={(mobileDetail||!!pendingReceipt||!!receiptMarker)&&!!selectedCustomer}>
 <section class="panel customer-panel"><div class="panel-title compact-ledger-list-title"><h2>{duesOnly?'Customers with dues':'All customer balances'}</h2><span>{filteredCustomers.length}</span></div>
 <div class="ledger-filters" role="group" aria-label="Customer ledger filter"><button type="button" aria-pressed={duesOnly} disabled={saving||checkingBalance||!!pendingReceipt||!!receiptMarker} onclick={()=>setDuesOnly(true)}>Dues only <b>{dueCustomers.length}</b></button><button type="button" aria-pressed={!duesOnly} disabled={saving||checkingBalance||!!pendingReceipt||!!receiptMarker} onclick={()=>setDuesOnly(false)}>All customers <b>{customers.length}</b></button></div>
 {#if duesOnly}<p class="list-hint">Highest outstanding first. {#if sales.length>=1000}Latest 1,000 invoices only; older balances may not appear.{/if}</p>{/if}<input class="search" aria-label="Search ledger customers" bind:value={searchText} oninput={()=>customerPage=1} placeholder="Search customer / mobile / GSTIN"/>
 <RecordPager page={currentCustomerPage} {pageSize} total={filteredCustomers.length} onPage={(next)=>customerPage=next} label="customers"/>
  <div class="customer-list">{#each visibleCustomers as c (c.id)}<button class="customer-item" class:active={selectedCustomerId===c.id} onclick={()=>chooseCustomer(c.id)} disabled={saving||checkingBalance||!!pendingReceipt||!!receiptMarker}><span class="avatar">{c.name.slice(0,1).toUpperCase()}</span><span class="customer-copy"><b>{c.name}</b><small>{c.mobile} · {c.type.toUpperCase()}</small></span><span class="due-tag">{fmt(outstandingByCustomer.get(c.id)??0)}</span></button>{/each}{#if filteredCustomers.length===0}<p class="empty-note">{duesOnly?'No customers with outstanding invoices match this view.':'No customer records found.'}</p>{/if}</div>
 </section>
 <section class="panel detail-panel">
  <button type="button" class="ledger-back" onclick={()=>mobileDetail=false} disabled={saving||checkingBalance||!!pendingReceipt||!!receiptMarker}>‹ Back to customers</button>
  {#if selectedCustomer}
   <div class="customer-head"><div><p class="eyebrow">CUSTOMER ACCOUNT</p><h2>{selectedCustomer.name}</h2><p class="muted">{selectedCustomer.mobile} · {selectedCustomer.type.toUpperCase()}{selectedCustomer.gstin?` · GSTIN ${selectedCustomer.gstin}`:''}</p></div><span class="balance-pill">Due {fmt(totalOutstanding)}</span></div>
   <div class="account-stats"><div><span>Gross invoices</span><b>{fmt(totalBilled)}</b></div><div><span>Payments received</span><b>{fmt(totalPaid)}</b></div><div><span>Credit notes issued</span><b>{fmt(totalCreditNotes)}</b></div><div><span>Open invoice dues</span><b class="due-value">{fmt(totalOutstanding)}</b></div><div><span>Customer credit balance</span><b>{fmt(totalCustomerCredit)}</b></div><div><span>Net account position</span><b class="net-value">{fmt(netAccountPosition)}</b></div></div>
   <section class="receipt-box"><div><h3>Record customer receipt</h3><p>Apply a payment to one outstanding invoice. Receipt and invoice balance update together.</p></div>
    {#if pendingReceipt}<p>Receipt awaiting confirmation. Retry the same request; this tab retains the attempt across refresh.</p><button class="primary" onclick={submitPendingReceipt} disabled={saving}>{saving?'Recording…':'Retry same receipt'}</button>{:else if receiptMarker||markerStorageError}<div class="empty-note">New receipts are blocked until the pending request is resolved.</div>{:else if openInvoices.length===0}<div class="empty-note">No outstanding invoices for this customer.</div>{:else}
    <div class="receipt-fields"><label>Outstanding invoice<select value={selectedInvoiceId} onchange={e=>chooseInvoice(e.currentTarget.value)}><option value="">Select invoice</option>{#each openInvoices as s}<option value={s.id}>{s.invoiceNo} · Due {fmt(balanceDue(s))}{s.dueDate?` · Due date ${s.dueDate}`:''}</option>{/each}</select></label><label>Receipt amount (₹)<input type="number" min="0.01" step="0.01" bind:value={receiptAmount} disabled={!selectedInvoiceId}/></label><label>Payment mode<select bind:value={receiptMode}><option>UPI</option><option>Cash</option><option>Card</option><option>Bank transfer</option><option>Cheque</option></select></label><label>Reference / UTR / cheque no.<input bind:value={receiptReference} placeholder="Required for digital / bank payments" maxlength="120"/></label></div>
    <button class="primary" onclick={recordReceipt} disabled={saving||checkingBalance||!selectedInvoiceId}>{checkingBalance?'Checking invoice…':saving?'Recording…':'＋ Record receipt'}</button>
    {/if}
   </section>
   <div class="statement-head"><div><h3>Account statement</h3><p class="muted">Invoices are debits; receipts and credit notes are credits.</p></div><button class="secondary" onclick={exportStatement}>Export CSV</button></div>
   <div class="date-filters"><label>From<input type="date" bind:value={dateFrom} oninput={()=>statementPage=1}/></label><label>To<input type="date" bind:value={dateTo} oninput={()=>statementPage=1}/></label><button class="text-button" onclick={()=>{dateFrom='';dateTo='';statementPage=1;}}>Clear dates</button></div>
   <RecordPager page={currentStatementPage} pageSize={statementPageSize} total={statementRows.length} onPage={(next)=>statementPage=next} label="transactions"/><div class="table-wrap"><table><thead><tr><th>Date</th><th>Type / Reference</th><th>Description</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>{#each visibleStatement as row (row.id)}<tr><td data-label="Date">{row.date||'—'}</td><td data-label="Reference"><b>{row.type}</b><small>{row.reference}</small></td><td data-label="Description">{row.description}<small>{row.paymentMode}</small></td><td class="num" data-label="Debit">{row.debit?fmt(row.debit):'—'}</td><td class="num" data-label="Credit">{row.credit?fmt(row.credit):'—'}</td><td class="num balance" data-label="Balance">{fmt(row.balance)}</td></tr>{/each}{#if statementRows.length===0}<tr><td colspan="6" class="empty-cell">No ledger transactions for this customer and date range.</td></tr>{/if}</tbody></table></div><RecordPager page={currentStatementPage} pageSize={statementPageSize} total={statementRows.length} onPage={(next)=>statementPage=next} label="transactions"/>
   <p class="footnote">For existing POS invoices without payment-status fields, non-credit payment modes are treated as paid in full. New Credit sales carry an outstanding balance until receipts are recorded.</p>
  {:else}<div class="empty-state"><h2>Select a customer</h2><p>Choose a customer from the list to view invoices, balances and the statement.</p></div>{/if}
 </section>
</div>
{/if}
</div>

<style>
 .stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-bottom:14px}.stat{background:#fff;border:1px solid #e5ebe5;border-radius:10px;padding:13px}.stat span,.account-stats span{display:block;color:#78857b;font-size:10px}.stat strong{display:block;font-size:18px;color:#26392e;margin-top:6px}.ledger-layout{display:grid;grid-template-columns:300px minmax(0,1fr);gap:14px;align-items:start}.panel{background:white;border:1px solid #e5ebe5;border-radius:11px;padding:15px}.customer-panel{position:sticky;top:12px}.panel-title,.customer-head,.statement-head{display:flex;justify-content:space-between;align-items:center;gap:12px}.panel h2,.panel h3{margin:0;font-size:14px}.panel-title span{font-size:11px;color:#758177}.search{box-sizing:border-box;width:100%;margin:12px 0;border:1px solid #dfe6df;border-radius:7px;padding:10px;font:inherit;font-size:11px}.customer-list{display:grid;max-height:650px;overflow:auto}.customer-item{display:flex;align-items:center;gap:9px;border:0;border-top:1px solid #edf1ed;background:white;padding:10px 4px;text-align:left;cursor:pointer}.customer-item.active{background:#eef5ef;border-radius:7px}.avatar{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;flex:0 0 32px;background:#eaf1e9;color:#315d45;font-weight:800}.customer-copy{display:grid;gap:4px;min-width:0;flex:1}.customer-copy b{font-size:11px;color:#273b2e}.customer-copy small,.customer-item small{font-size:9px;color:#7d897f}.due-tag{font-size:9px;font-weight:700;color:#9b5633;white-space:nowrap}.customer-head h2{margin:2px 0 4px;font-size:18px}.eyebrow{font-size:9px;letter-spacing:1px;color:#718075;font-weight:800;margin:0}.muted{color:#78857b;font-size:10px;margin:4px 0 0}.balance-pill{padding:7px 10px;background:#fff2ea;color:#934b29;border-radius:8px;font-size:11px;font-weight:800;white-space:nowrap}.account-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin:15px 0}.account-stats>div{background:#f7f9f6;border:1px solid #edf1ec;border-radius:8px;padding:11px}.account-stats b{display:block;font-size:13px;margin-top:5px;color:#293c30}.account-stats .due-value{color:#a24b2d}.account-stats .net-value{color:#315d45}.receipt-box{background:#f7faf6;border:1px solid #e2ebe1;border-radius:9px;padding:13px;margin:12px 0 18px}.receipt-box h3,.statement-head h3{font-size:12px;margin:0}.receipt-box p,.statement-head p{font-size:10px;color:#78857b;margin:5px 0 0}.receipt-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:12px 0}.receipt-fields label,.date-filters label{display:grid;gap:5px;color:#647168;font-size:10px}.receipt-fields input,.receipt-fields select,.date-filters input{box-sizing:border-box;width:100%;padding:9px;border:1px solid #dfe6df;border-radius:7px;background:white;color:#26352b;font:inherit;font-size:11px}.primary,.secondary{border:1px solid #dce5dc;background:white;color:#315d45;border-radius:7px;padding:9px 12px;font-size:10px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:white;border-color:#315d45}.primary:disabled{opacity:.5;cursor:not-allowed}.statement-head{margin:12px 0}.date-filters{display:flex;align-items:end;gap:10px;margin:8px 0 10px}.date-filters label{width:155px}.text-button{border:0;background:none;color:#315d45;font-size:10px;padding:9px;cursor:pointer}.table-wrap{overflow:auto;border:1px solid #e9eee8;border-radius:8px}table{width:100%;border-collapse:collapse;font-size:10px;white-space:nowrap}th{text-align:left;background:#f5f7f4;padding:10px 8px;color:#657269;font-size:9px}td{padding:10px 8px;border-top:1px solid #edf1ec;color:#3b4a40}td small{display:block;margin-top:3px;color:#849087;font-size:9px}.num{text-align:right}.balance{font-weight:800}.empty-cell{text-align:center;color:#879289;padding:25px}.empty-note{font-size:10px;color:#7d897f;padding:12px 3px}.empty-state{text-align:center;padding:65px 15px;color:#748176}.empty-state h2{font-size:15px;color:#34473a}.empty-state p,.footnote{font-size:10px;line-height:1.5}.footnote{color:#8a958c;margin-top:12px}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{padding:35px;text-align:center;color:#77847a;font-size:12px}
 @media(max-width:1050px){.ledger-layout{grid-template-columns:260px minmax(0,1fr)}}@media(max-width:800px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.ledger-layout{grid-template-columns:1fr}.customer-panel{position:static}.customer-list{max-height:240px}.receipt-fields{grid-template-columns:1fr 1fr}}@media(max-width:520px){.account-stats{grid-template-columns:1fr}.receipt-fields{grid-template-columns:1fr}.date-filters{flex-wrap:wrap}}

/* v6.6.8 compact mobile customer ledger */
@media(max-width:650px){.stats{gap:6px;margin-bottom:8px}.stat{padding:8px;border-radius:8px}.stat span,.account-stats span{font-size:9px}.stat strong{font-size:15px;margin-top:3px}.panel{padding:10px}.customer-head{align-items:flex-start;gap:7px}.customer-head h2{font-size:15px}.balance-pill{font-size:10px;padding:6px 8px}.account-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:9px 0}.account-stats>div{padding:8px}.section-head{gap:7px}.section-head h3,.panel h3{font-size:12px}.customer-list{max-height:190px}.customer-item{padding:7px 3px}.avatar{width:28px;height:28px;flex-basis:28px}.customer-copy b{font-size:10px}.customer-copy small,.due-tag{font-size:8px}.statement-summary{gap:6px}.statement-summary>div{padding:8px}.table-wrap{max-width:100%;overscroll-behavior-x:contain}th,td{padding:7px 6px;font-size:9px}}
.ledger-workspace{min-width:0}.ledger-header{display:flex;align-items:center;justify-content:space-between;gap:9px;margin-bottom:12px}.ledger-header h1{font:800 27px Manrope,sans-serif;margin:0;letter-spacing:-.04em;color:#26392e}.ledger-header .muted{margin-top:4px}.ledger-header button{white-space:nowrap;min-height:42px;font-size:12px}.stats{margin-bottom:12px;gap:8px}.stat{min-width:0;border-radius:13px;padding:10px}.stat strong{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.panel{border-radius:14px;min-width:0}.customer-panel{top:72px}.customer-list{max-height:none;overflow:visible;gap:5px}.customer-item{min-width:0;border:1px solid #e5ebe5;border-radius:10px;padding:9px 7px}.customer-copy b,.customer-copy small{overflow-wrap:anywhere}.customer-copy b{font-size:12px}.customer-copy small,.due-tag{font-size:10px}.due-tag{white-space:normal;text-align:right}.customer-panel .search{margin:0 0 5px;border-radius:9px;min-height:44px;font-size:14px}.customer-head{flex-wrap:wrap}.customer-head>div{min-width:0}.balance-pill{white-space:normal;max-width:100%;overflow-wrap:anywhere}.account-stats>div{min-width:0}.account-stats b{overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.ledger-back{display:none}.section-head h3,.panel h3{font-size:14px}.table-wrap th,.table-wrap td{font-size:11px}.table-wrap tbody tr:nth-child(even){background:#f8faf8}.date-filters{flex-wrap:wrap}.receipt-fields select,.receipt-fields input{min-height:44px}.receipt-box .primary,.statement-head .secondary{min-height:42px;font-size:12px}
@media(max-width:950px){.ledger-layout{grid-template-columns:minmax(0,1fr)}.ledger-layout.detail-active .customer-panel,.ledger-layout:not(.detail-active) .detail-panel{display:none}.customer-panel{position:static}.ledger-back{display:inline-flex;align-items:center;border:1px solid #dce7df;background:#edf5ee;color:#315d45;padding:8px 11px;border-radius:9px;font-weight:700;font-size:12px;min-height:42px;margin-bottom:10px}.ledger-back:disabled{opacity:.5}.stats{grid-template-columns:repeat(3,minmax(0,1fr))}.ledger-header h1{font-size:22px}.account-stats{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:650px){.stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.stat{padding:8px}.stat strong{font-size:17px}.ledger-header h1{font-size:21px}.ledger-header{flex-wrap:wrap}.account-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.receipt-fields{grid-template-columns:minmax(0,1fr)}.receipt-fields select,.receipt-fields input,.customer-panel .search{font-size:16px}.date-filters label{width:calc(50% - 6px);min-width:0}.date-filters input{font-size:16px}.table-wrap{border:0;overflow:visible}.table-wrap table{display:block;width:100%;min-width:0;max-width:100%;white-space:normal}.table-wrap thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}.table-wrap tbody{display:grid;gap:7px;width:100%}.table-wrap tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;border:1px solid #dfe7df;border-radius:10px;padding:8px;gap:4px;background:#fff}.table-wrap td{display:grid;gap:2px;min-width:0;padding:5px;text-align:left;border:0;overflow-wrap:anywhere}.table-wrap td[data-label]::before{content:attr(data-label);font-size:10px;color:#617268;font-weight:600}.table-wrap td.empty-cell{grid-column:1/-1;text-align:center}.table-wrap td[data-label="Description"]{grid-column:1/-1}}
.ledger-filters{display:flex;gap:6px;margin:9px 0 7px}.ledger-filters button{flex:1;min-width:0;min-height:40px;padding:6px;border:1px solid #e5e0da;background:#fff;color:#59483e;border-radius:8px;font:inherit;font-size:11px;font-weight:700;cursor:pointer}.ledger-filters button[aria-pressed=true]{background:#fff1e8;border-color:#e5a27d;color:#943b18}.ledger-filters button:disabled{opacity:.5;cursor:not-allowed}.ledger-filters b{font-variant-numeric:tabular-nums;margin-left:2px}.list-hint{font-size:11px;color:#776358;margin:0 0 8px;line-height:1.4}
.ledger-workspace>.stats{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-bottom:5px}.ledger-more-totals{margin:0 0 10px;color:#315d45;font-size:11px}.ledger-more-totals summary{cursor:pointer;padding:5px 2px;min-height:30px}.secondary-totals{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:0}.ledger-workspace .ledger-header{margin-bottom:8px}.ledger-filters button{min-height:42px}
 @media(max-width:650px){.ledger-workspace>.stats .stat{padding:7px 6px}.ledger-workspace>.stats .stat span{font-size:10px;line-height:1.2}.ledger-workspace>.stats .stat strong{font-size:14px}.ledger-more-totals{margin-bottom:6px}}

.ledger-workspace .ledger-header{align-items:center;flex-wrap:wrap;gap:5px;margin:0 0 4px}.ledger-header>div{min-width:0;flex:1 1 8rem}.ledger-header h1{font-size:1.2rem;line-height:1.12}.ledger-header .muted{font-size:.69rem;line-height:1.2;margin:3px 0 0;overflow-wrap:anywhere}.ledger-header button{display:inline-grid;place-items:center;min-width:44px;min-height:44px;padding:4px;flex:none}
.ledger-workspace>.stats{grid-template-columns:repeat(auto-fit,minmax(min(100%,4.1rem),1fr));gap:4px;margin:0 0 3px}.ledger-workspace>.stats .stat{padding:5px 6px;line-height:1.15}.ledger-workspace>.stats .stat span{font-size:.69rem;overflow-wrap:anywhere}.ledger-workspace>.stats .stat strong{font-size:1rem;line-height:1.1;margin:3px 0 0}
.ledger-workspace .ledger-more-totals{margin:0 0 3px}.ledger-more-totals summary{padding:5px 2px;min-height:44px;display:flex;align-items:center;gap:5px}.ledger-more-totals summary::before{content:"›";font-size:1.05rem;line-height:1}.ledger-more-totals[open] summary::before{transform:rotate(90deg)}.ledger-workspace .customer-panel{padding:6px;border:0;background:transparent}
.compact-ledger-list-title{margin:0 0 3px;gap:3px}.compact-ledger-list-title h2{font-size:.8rem}.ledger-workspace .ledger-filters{gap:4px;margin:0 0 3px}.ledger-workspace .ledger-filters button{min-height:44px;padding:5px 6px;line-height:1.15}.ledger-workspace .list-hint{margin:0 0 3px;font-size:.69rem}.ledger-workspace .customer-panel .search{margin:0;min-height:44px;padding:7px 9px}
.ledger-workspace .customer-panel :global(.ww2-pager){padding:0;margin:0;gap:3px;font-size:.69rem}.ledger-workspace .customer-panel :global(.ww2-pager-range){flex:1;min-width:0}.ledger-workspace .customer-panel :global(.ww2-pager-controls){gap:3px}

</style>
