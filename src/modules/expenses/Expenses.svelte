<script lang="ts">
import { httpsCallable } from 'firebase/functions';
import { legacyExpenseReviewSnapshot, isLegacyExpenseReviewDigest } from '../../../functions/src/expenses/legacyExpenseReviewSnapshot';
import { canAccessModule } from '../../permissions/rbac';
import { observeComponentAuth } from '../../services/firebase/componentAuth';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { auth, db, functions } from '../../services/firebase/client';
type Unit='store'|'online'|'exhibition'|'administration'|'general';
type Cat={id:string;businessUnit:Unit;category:string;subcategories:string[]};
type EventOption={id:string;eventName:string;venue:string;city:string;startDate:string;endDate:string;status:string};
type Entry={id:string;expenseNo:string;expenseDate:string;businessUnit:string;category:string;subcategory:string;description:string;totalAmount:number;exhibitionId:string;exhibitionName:string;reviewStatus:string;reviewNote:string;supplierInvoiceNo:string;paymentReference:string;attachmentUrl:string;vendorName:string;createdByName:string;reviewVersion:ReviewVersion|null;reviewLegacySnapshot:string|null};
type ReviewEvent={id:string;action:string;reason:string;previousStatus:string;newStatus:string;createdByName:string;createdAt:any};
const units:{value:Unit;label:string}[]=[{value:'store',label:'Store'},{value:'online',label:'Online'},{value:'exhibition',label:'Exhibition'},{value:'administration',label:'Administration'},{value:'general',label:'General / shared'}];
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const money=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n||0);
let cats=$state<Cat[]>([]),entries=$state<Entry[]>([]),events=$state<EventOption[]>([]),loading=$state(true),authorized=$state(false),canManage=$state(false),saving=$state(false),showForm=$state(false),editingId=$state(''),error=$state(''),notice=$state(''),search=$state(''),dateFrom=$state(''),dateTo=$state(''),filterUnit=$state(''),filterCategory=$state(''),filterExhibition=$state(''),selectedEntry=$state<Entry|null>(null),reviewHistory=$state<ReviewEvent[]>([]),reviewNote=$state(''),reviewing=$state(false),canReview=$state(false);
let form=$state({date:today(),unit:'general' as Unit,categoryId:'',subcategory:'',exhibitionId:'',description:'',amount:'',supplierInvoiceNo:'',paymentReference:''});
const options=$derived(cats.filter(c=>c.businessUnit===form.unit).sort((a,b)=>a.category.localeCompare(b.category)));
const chosen=$derived(cats.find(c=>c.id===form.categoryId));
const registerCategories=$derived([...new Set(entries.map(e=>e.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b)));
const registerExhibitions=$derived([...new Set(entries.filter(e=>e.exhibitionId||e.exhibitionName).map(e=>JSON.stringify({id:e.exhibitionId||e.exhibitionName,name:e.exhibitionName||e.exhibitionId})))].map(v=>JSON.parse(v) as {id:string;name:string}).sort((a,b)=>a.name.localeCompare(b.name)));
const activeFilters=$derived(Boolean(search.trim()||dateFrom||dateTo||filterUnit||filterCategory||filterExhibition));
const filtered=$derived(entries.filter(e=>{
 const q=search.trim().toLowerCase();
 return (!q||`${e.expenseNo} ${e.category} ${e.subcategory} ${e.description} ${e.exhibitionName}`.toLowerCase().includes(q))
 &&(!dateFrom||e.expenseDate>=dateFrom)&&(!dateTo||e.expenseDate<=dateTo)
 &&(!filterUnit||e.businessUnit===filterUnit)&&(!filterCategory||e.category===filterCategory)
 &&(!filterExhibition||(e.exhibitionId||e.exhibitionName)===filterExhibition);
}));
function clearRegisterFilters(){search='';dateFrom='';dateTo='';filterUnit='';filterCategory='';filterExhibition='';}
const pendingReviews=$derived(entries.filter(e=>['pending_review','awaiting_document','legacy_unreviewed'].includes(e.reviewStatus)));
const pendingReviewTotal=$derived(pendingReviews.reduce((sum,e)=>sum+e.totalAmount,0));
async function openExpenseDetail(entry:Entry){
 if(mutationBlocked())return;
 selectedEntry=entry;reviewNote='';reviewHistory=[];error='';
 if(!db||!canReview)return;
 try{
  const history=await getDocs(query(collection(db,'expenseReviewHistory'),where('expenseId','==',entry.id),limit(30)));
  reviewHistory=history.docs.map(d=>({id:d.id,...d.data()} as ReviewEvent)).sort((a,b)=>{const at=a.createdAt?.toMillis?.()??0,bt=b.createdAt?.toMillis?.()??0;return bt-at;});
 }catch(e){error=e instanceof Error?e.message:'Unable to load review history.';}
}
type ReviewVersion={seconds:number;nanoseconds:number};
const versionOf=(v:any):ReviewVersion|null=>v&&Number.isSafeInteger(v.seconds)&&Number.isInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1000000000?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
type ExpenseCreateRequest={requestId:string;mode:'create';expenseId:'';expected:null;form:{date:string;unit:Unit;categoryId:string;subcategory:string;exhibitionId:string;description:string;amount:number;supplierInvoiceNo:string;paymentReference:string}};
type ExpenseMetadataRequest={expenseId:string;requestId:string;expectedVersion:ReviewVersion;form:ExpenseCreateRequest['form']};
type ExpenseReviewRequest={expenseId:string;requestId:string;action:'approved'|'rejected';reason:string;expectedVersion:ReviewVersion|string};
type ExpenseRecovery={kind:'create';uid:string;payload:ExpenseCreateRequest}|{kind:'review';uid:string;payload:ExpenseReviewRequest}|{kind:'metadata';uid:string;payload:ExpenseMetadataRequest};
let pendingExpense=$state<ExpenseRecovery|null>(null),expenseRecoveryBlocked=$state(false);
const expenseKey=(uid:string)=>'wellwith-expense-recovery-v1:'+uid;
function restoreExpense(uid:string){pendingExpense=null;expenseRecoveryBlocked=false;selectedEntry=null;showForm=false;editingId='';
 try{const raw=sessionStorage.getItem(expenseKey(uid));if(!raw)return;const p=JSON.parse(raw) as ExpenseRecovery;
  if(p?.uid!==uid||!p.payload||typeof p.payload.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.payload.requestId))throw new Error('Invalid recovery marker');
  if(p.kind==='create'&&p.payload.mode==='create'&&p.payload.form&&typeof p.payload.form.amount==='number'||p.kind==='review'&&typeof p.payload.expenseId==='string'&&['approved','rejected'].includes(p.payload.action)&&(!!versionOf(p.payload.expectedVersion)||isLegacyExpenseReviewDigest(p.payload.expectedVersion))||p.kind==='metadata'&&typeof p.payload.expenseId==='string'&&!!versionOf(p.payload.expectedVersion)&&p.payload.form&&typeof p.payload.form.amount==='number')pendingExpense=p;else throw new Error('Invalid recovery payload');
 }catch{expenseRecoveryBlocked=true;}
}
const mutationBlocked=()=>!!pendingExpense||expenseRecoveryBlocked||saving||reviewing;
async function beginExpense(p:ExpenseRecovery){
 try{sessionStorage.setItem(expenseKey(p.uid),JSON.stringify(p));}
 catch{expenseRecoveryBlocked=true;error='Expense action not sent: recovery storage unavailable.';return;}
 pendingExpense=p;selectedEntry=null;showForm=false;await submitExpense();
}
async function submitExpense(){
 if(!functions||!authorized||!pendingExpense||auth?.currentUser?.uid!==pendingExpense.uid||saving||reviewing||loading)return;
 const p=$state.snapshot(pendingExpense);saving=p.kind!=='review';reviewing=p.kind==='review';error='';notice='';
 try{
  if(p.kind==='create'){const r=await httpsCallable<ExpenseCreateRequest,{id:string;expenseNo:string}>(functions,'saveExpenseEntry')(p.payload);if(!r.data.id||!r.data.expenseNo)throw new Error('Expense creation not confirmed.');notice='Expense '+r.data.expenseNo+' recorded.';}
  else if(p.kind==='metadata'){const r=await httpsCallable<ExpenseMetadataRequest,{id:string;expenseNo:string;saved:boolean}>(functions,'saveExpenseMetadata')(p.payload);if(!r.data.saved||r.data.id!==p.payload.expenseId)throw new Error('Expense metadata save not confirmed.');notice='Expense '+r.data.expenseNo+' updated.';}
  else{const r=await httpsCallable<ExpenseReviewRequest,{reviewed:boolean;status:string}>(functions,'reviewExpense')(p.payload);if(!r.data.reviewed||r.data.status!==p.payload.action)throw new Error('Expense review not confirmed.');notice='Expense '+p.payload.action+'.';}
  sessionStorage.removeItem(expenseKey(p.uid));if(auth?.currentUser?.uid!==p.uid)return;pendingExpense=null;reset();selectedEntry=null;await load();
 }catch(e){if(auth?.currentUser?.uid!==p.uid)return;const c=(e as {code?:string})?.code;
  if(['functions/invalid-argument','functions/failed-precondition','functions/already-exists','functions/not-found'].includes(c??'')){try{sessionStorage.removeItem(expenseKey(p.uid));pendingExpense=null;await load();error=e instanceof Error?e.message:'Expense action not applied.';}catch{error='Unable to clear saved expense request. Retry unchanged.';}}
  else error='Expense action outcome not confirmed. Retry the same saved request.';
 }finally{saving=false;reviewing=false;}
}
async function reviewExpense(action:'approved'|'rejected'){
 const entry=selectedEntry;
 if(!entry||!db||!auth?.currentUser||!canReview||mutationBlocked())return;
 const reason=reviewNote.trim();
 if(action==='rejected'&&reason.length<5){error='Enter a rejection reason (at least 5 characters).';return;}
 if(action==='approved'&&!([entry.attachmentUrl,entry.supplierInvoiceNo,entry.paymentReference].some(v=>String(v??'').trim()))){error='Approval requires an attachment, supplier invoice number, or payment reference. Add supporting proof before approval.';return;}
 if(!['pending_review','awaiting_document','legacy_unreviewed'].includes(entry.reviewStatus)){error='This expense has already been reviewed. Refresh the register.';return;}
 let exactReviewVersion:ReviewVersion|string|null=entry.reviewVersion;
 if(!exactReviewVersion&&entry.reviewLegacySnapshot){
  if(!functions||!auth?.currentUser)return;const uid=auth.currentUser.uid;reviewing=true;
  try{const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(entry.reviewLegacySnapshot));exactReviewVersion='legacy-sha256:'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');}
  catch{error='Unable to securely identify the legacy expense. No review was sent.';return;}
  finally{reviewing=false;}
  if(auth?.currentUser?.uid!==uid||selectedEntry?.id!==entry.id)return;
 }
 if(exactReviewVersion){if(!functions)return;await beginExpense({kind:'review',uid:auth.currentUser.uid,payload:{expenseId:entry.id,requestId:crypto.randomUUID(),action,reason:action==='rejected'?reason:'',expectedVersion:exactReviewVersion}});return;}
 // Malformed older records without a safe review snapshot retain their existing path;
 // never fall back after an attempted callable.
 reviewing=true;error='';notice='';
 try{
  const batch=writeBatch(db),historyRef=doc(collection(db,'expenseReviewHistory')),expenseRef=doc(db,'expenses',entry.id);
  const nextStatus=action;
  batch.update(expenseRef,{reviewStatus:nextStatus,reviewNote:action==='rejected'?reason:'',reviewedAt:serverTimestamp(),reviewedBy:auth.currentUser.uid,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
  batch.set(historyRef,{expenseId:entry.id,action,reason:action==='rejected'?reason:'Approved',createdAt:serverTimestamp(),createdBy:auth.currentUser.uid,createdByName:auth.currentUser.displayName??''});
  await batch.commit();
  notice=`Expense ${entry.expenseNo} ${action}.`;
  selectedEntry=null;await load();
 }catch(e){error=e instanceof Error?e.message:'Unable to update expense review.';}finally{reviewing=false;}
}

const monthTotal=$derived(entries.filter(e=>e.expenseDate.slice(0,7)===today().slice(0,7)).reduce((s,e)=>s+e.totalAmount,0));
const allTotal=$derived(entries.reduce((s,e)=>s+e.totalAmount,0));
function reset(){form={date:today(),unit:'general',categoryId:'',subcategory:'',exhibitionId:'',description:'',amount:'',supplierInvoiceNo:'',paymentReference:''};showForm=false;editingId='';}
function editEntry(entry:Entry){if(!canManage||mutationBlocked())return;let category=cats.find(c=>c.businessUnit===entry.businessUnit&&c.category===entry.category);if(!category){category={id:`legacy_${entry.id}`,businessUnit:(entry.businessUnit as Unit)||'general',category:entry.category,subcategories:entry.subcategory?[entry.subcategory]:[]};cats=[...cats,category];}form={date:entry.expenseDate||today(),unit:(entry.businessUnit as Unit)||'general',categoryId:category.id,subcategory:entry.subcategory||'',exhibitionId:entry.exhibitionId||'',description:entry.description||'',amount:String(entry.totalAmount??''),supplierInvoiceNo:entry.supplierInvoiceNo||'',paymentReference:entry.paymentReference||''};editingId=entry.id;showForm=true;error='';notice='';}
async function deleteEntry(entry:Entry){if(!canManage||!db||!auth?.currentUser||mutationBlocked())return;const confirmed=window.confirm(`Delete ${entry.expenseNo} — ${entry.description} (${money(entry.totalAmount)})? This cannot be undone.`);if(!confirmed)return;error='';notice='';try{await deleteDoc(doc(db,'expenses',entry.id));entries=entries.filter(x=>x.id!==entry.id);notice=`Expense ${entry.expenseNo} deleted.`;}catch(e){error=e instanceof Error?e.message:'Unable to delete expense.';}}
async function load(){
 loading=true;error='';
 if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account.';return;}
 try{
  const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
  if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'expenses'))throw new Error('Your role does not have Expenses access.');
  authorized=true;canManage=canAccessModule(profile.data().role,'expensesMaster');canReview=['accounts','manager','owner','super_admin'].includes(String(profile.data().role));
  const [cs,es,ev,settings]=await Promise.all([getDocs(collection(db,'expenseCategories')),getDocs(query(collection(db,'expenses'),orderBy('expenseDate','desc'),limit(1000))),getDocs(collection(db,'exhibitionEvents')),getDoc(doc(db,'businessSettings','invoice'))]);
  events=ev.docs.map(d=>({id:d.id,...d.data()} as EventOption));
  const active= settings.exists()?settings.data().activeExhibition as Record<string,any>|undefined:undefined;
  if(active?.enabled===true&&String(active.name??'').trim()&&String(active.startDate??'')&&String(active.endDate??'')){
   const posEvent:EventOption={id:'__pos_active_exhibition__',eventName:String(active.name).trim(),venue:String(active.venue??''),city:String(active.city??''),startDate:String(active.startDate),endDate:String(active.endDate),status:'active'};
   if(!events.some(v=>v.eventName.trim().toLowerCase()===posEvent.eventName.toLowerCase()&&v.startDate===posEvent.startDate&&v.endDate===posEvent.endDate))events.push(posEvent);
  }
  events=events.sort((a,b)=>b.startDate.localeCompare(a.startDate));
  cats=cs.docs.map(d=>({id:d.id,businessUnit:String(d.data().businessUnit??'general') as Unit,category:String(d.data().category??''),subcategories:Array.isArray(d.data().subcategories)?d.data().subcategories.map(String):[]})).filter(c=>c.category);
  entries=es.docs.map(d=>{const v=d.data();return{id:d.id,expenseNo:String(v.expenseNo??d.id),expenseDate:String(v.expenseDate??''),businessUnit:String(v.businessUnit??'general'),category:String(v.category??'Legacy'),subcategory:String(v.subcategory??''),description:String(v.description??''),totalAmount:Number(v.totalAmount??0),exhibitionId:String(v.exhibitionId??''),exhibitionName:String(v.exhibitionName??''),reviewStatus:String(v.reviewStatus??'legacy_unreviewed'),reviewNote:String(v.reviewNote??''),supplierInvoiceNo:String(v.supplierInvoiceNo??''),paymentReference:String(v.paymentReference??''),attachmentUrl:String(v.attachmentUrl??''),vendorName:String(v.vendorName??''),createdByName:String(v.createdByName??''),reviewVersion:versionOf(v.updatedAt??v.createdAt),reviewLegacySnapshot:legacyExpenseReviewSnapshot(v)};});
 }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load expenses.';}finally{loading=false;}
}
async function save(){
 error='';notice='';
 if(!db||!auth?.currentUser||!authorized||mutationBlocked())return;
 const amount=Number(form.amount);
 if(!form.date){error='Select the expense date.';return;}
 if(!chosen){error='Select a category. Add categories in Expense Master first.';return;}
 const selectedExhibition=events.find(v=>v.id===form.exhibitionId);
 if(form.unit==='exhibition'&&!selectedExhibition){error='Select the exhibition this expense belongs to.';return;}
 if(!form.description.trim()){error='Enter an expense description.';return;}
 if(!Number.isFinite(amount)||amount<=0){error='Enter an amount greater than zero.';return;}
 if(form.subcategory&&!chosen.subcategories.includes(form.subcategory)){error='Select a valid subcategory.';return;}
 if(!editingId){if(!functions)return;await beginExpense({kind:'create',uid:auth.currentUser.uid,payload:{requestId:crypto.randomUUID(),mode:'create',expenseId:'',expected:null,form:{...$state.snapshot(form),exhibitionId:form.unit==='exhibition'?form.exhibitionId:'',amount:Math.round(amount*100)/100}}});return;}
 // Versioned same-total canonical metadata edits use the callable. Existing
 // amount/tax/legacy category and reviewed-proof correction workflows remain separate.
 const editing=entries.find(x=>x.id===editingId);
 const sameAmount=editing&&Math.abs(amount-editing.totalAmount)<0.000001;
 const proofUnchanged=editing&&form.supplierInvoiceNo.trim()===editing.supplierInvoiceNo.trim()&&form.paymentReference.trim()===editing.paymentReference.trim();
 const permittedProof=editing&&(['pending_review','awaiting_document','legacy_unreviewed'].includes(editing.reviewStatus)||proofUnchanged);
 if(editing?.reviewVersion&&sameAmount&&permittedProof&&!chosen.id.startsWith('legacy_')){
  if(!functions)return;
  await beginExpense({kind:'metadata',uid:auth.currentUser.uid,payload:{expenseId:editing.id,requestId:crypto.randomUUID(),expectedVersion:editing.reviewVersion,form:{...$state.snapshot(form),exhibitionId:form.unit==='exhibition'?form.exhibitionId:'',amount:Math.round(amount*100)/100}}});return;
 }

 saving=true;
 try{
  if(editingId){
   const current=entries.find(x=>x.id===editingId);if(!current)throw new Error('This expense could not be found. Refresh and try again.');
   const existing=await getDoc(doc(db,'expenses',editingId));if(!existing.exists())throw new Error('This expense no longer exists. Refresh the register.');
   const old=existing.data();const paid=String(old.paymentStatus??'paid')==='paid';const paidAmount=Number(old.paidAmount??(paid?old.totalAmount:0));if(amount<paidAmount)throw new Error('Amount cannot be lower than the amount already paid.');
   await updateDoc(doc(db,'expenses',editingId),{expenseDate:form.date,businessUnit:form.unit,exhibitionId:form.unit==='exhibition'?selectedExhibition!.id:'',exhibitionName:form.unit==='exhibition'?selectedExhibition!.eventName:'',category:chosen.category,categoryId:chosen.id,subcategory:form.subcategory,allocationType:form.unit==='general'?'shared':'direct',description:form.description.trim(),amountEntered:amount,taxableAmount:amount,totalAmount:amount,paidAmount:paidAmount,outstandingAmount:Math.max(0,amount-paidAmount),supplierInvoiceNo:form.supplierInvoiceNo.trim(),paymentReference:form.paymentReference.trim(),updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
   notice=`Expense ${current.expenseNo} updated.`;
  }
  reset();await load();
 }catch(e){error=e instanceof Error?e.message:'Unable to save expense.';}finally{saving=false;}
}
if(auth)observeComponentAuth(auth,()=>{const uid=auth?.currentUser?.uid;if(uid)restoreExpense(uid);else{pendingExpense=null;expenseRecoveryBlocked=false;}void load();});else{loading=false;error='Firebase Authentication is not configured.';}
</script>
<svelte:head><title>Expenses · WELLWITH OS</title></svelte:head>
<div class="page-heading"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>Expenses</h1><p class="muted">Quick expense recording. Categories are maintained separately in Expense Master.</p></div><button class="primary" onclick={()=>{if(mutationBlocked())return;error='';notice='';showForm=true;}} disabled={!!pendingExpense||expenseRecoveryBlocked||saving||reviewing}>＋ Record expense</button></div>
{#if pendingExpense}<div class="message error">Expense action awaiting confirmation. <button class="primary" onclick={submitExpense} disabled={saving||reviewing||loading||!authorized}>Retry same expense action</button></div>{/if}
{#if expenseRecoveryBlocked}<div class="message error">Expense recovery storage unavailable. No changes can be sent from this tab.</div>{/if}
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading expenses…</div>{:else if !authorized}<div class="panel empty">Expense access unavailable.</div>{:else}
<div class="stats"><div class="stat"><span>Pending review</span><strong>{pendingReviews.length} · {money(pendingReviewTotal)}</strong></div><div class="stat"><span>This month</span><strong>{money(monthTotal)}</strong></div><div class="stat"><span>Total recorded</span><strong>{money(allTotal)}</strong></div><div class="stat"><span>Entries</span><strong>{entries.length}</strong></div></div>
{#if showForm}
<section class="panel form-panel" aria-label={editingId?'Edit expense':'Record expense'}>
  <div class="expense-form-header">
    <div class="expense-form-icon" aria-hidden="true">₹</div>
    <div class="expense-form-heading"><p class="expense-step">EXPENSE ENTRY</p><h2>{editingId?'Edit expense':'Record an expense'}</h2><p>{editingId?'Review and update the existing record.':'Add the expense details to your finance register.'}</p></div>
    <button type="button" class="expense-close" onclick={reset} aria-label="Close expense form">×</button>
  </div>
  <div class="expense-form-body">
    <div class="expense-section-title"><span class="expense-section-number">01</span><div><h3>Expense details</h3><p>When and where the cost was incurred</p></div></div>
    <div class="form-grid">
      <label>Date <span class="required">*</span><input type="date" bind:value={form.date}/></label>
      <label>Business activity <span class="required">*</span><select value={form.unit} onchange={e=>{form.unit=e.currentTarget.value as Unit;form.categoryId='';form.subcategory='';}}>{#each units as u}<option value={u.value}>{u.label}</option>{/each}</select></label>
      {#if form.unit==='exhibition'}<label class="wide">Exhibition <span class="required">*</span><select bind:value={form.exhibitionId}><option value="">Select exhibition</option>{#each events as event (event.id)}<option value={event.id}>{event.eventName} · {event.city} ({event.startDate} – {event.endDate})</option>{/each}</select>{#if !events.length}<small>No exhibitions configured. Create one in Exhibition Desk or activate one in POS Billing Settings.</small>{/if}</label>{/if}
      <label>Category <span class="required">*</span><select value={form.categoryId} onchange={e=>{form.categoryId=e.currentTarget.value;form.subcategory='';}}><option value="">Select category</option>{#each options as c}<option value={c.id}>{c.category}</option>{/each}</select>{#if !options.length}<small>No categories. Add them in Expense Master.</small>{/if}</label>
      <label>Subcategory <span class="optional">Optional</span><select bind:value={form.subcategory} disabled={!chosen?.subcategories.length}><option value="">Select subcategory</option>{#each (chosen?.subcategories ?? []) as sub}<option value={sub}>{sub}</option>{/each}</select></label>
    </div>
    <div class="expense-section-title expense-section-divider"><span class="expense-section-number">02</span><div><h3>Description & amount</h3><p>What was purchased and how much it cost</p></div></div>
    <div class="form-grid">
      <label class="wide">Description <span class="required">*</span><input bind:value={form.description} maxlength="180" placeholder="e.g. Store electricity bill for December"/></label>
      <label class="wide expense-amount-field">Amount (₹) <span class="required">*</span><input type="number" min="0" step="0.01" bind:value={form.amount} placeholder="0.00" inputmode="decimal"/></label>
      <label>Supplier invoice number <span class="optional">Optional · proof for approval</span><input bind:value={form.supplierInvoiceNo} maxlength="80" placeholder="Invoice / bill number"/></label>
      <label>Payment reference <span class="optional">Optional · proof for approval</span><input bind:value={form.paymentReference} maxlength="100" placeholder="UPI / transaction reference"/></label>

    </div>
    <p class="expense-form-hint">Required fields are marked *. The expense will be saved using the existing accounting workflow.</p>
  </div>
  <div class="expense-form-footer"><button type="button" class="secondary" onclick={reset}>Cancel</button><button type="button" class="primary" onclick={save} disabled={saving||!!pendingExpense||expenseRecoveryBlocked||reviewing}>{saving?'Saving…':editingId?'Update expense':'Save expense'}</button></div>
</section>
{/if}
<section class="panel register"><div class="panel-title"><div><h2>Expense register</h2><p>Recent expense entries.</p></div><span class="muted">{filtered.length} of {entries.length} records</span></div><div class="expense-register-filters"><label class="expense-search-label">Search<input class="search" bind:value={search} placeholder="Expense no., category, description…"/></label><label>From date<input type="date" bind:value={dateFrom}/></label><label>To date<input type="date" bind:value={dateTo}/></label><label>Business activity<select bind:value={filterUnit}><option value="">All activities</option>{#each units as u}<option value={u.value}>{u.label}</option>{/each}</select></label><label>Category<select bind:value={filterCategory}><option value="">All categories</option>{#each registerCategories as category}<option value={category}>{category}</option>{/each}</select></label><label>Exhibition<select bind:value={filterExhibition}><option value="">All exhibitions</option>{#each registerExhibitions as event}<option value={event.id}>{event.name}</option>{/each}</select></label>{#if activeFilters}<button type="button" class="clear-filters" onclick={clearRegisterFilters}>Clear filters ×</button>{/if}</div>
<div class="table-wrap"><table><thead><tr><th>Date</th><th>Activity</th><th>Exhibition</th><th>Category</th><th>Subcategory</th><th>Description</th><th class="right">Amount</th><th>Actions</th></tr></thead><tbody>{#each filtered as e (e.id)}<tr><td>{e.expenseDate}</td><td>{units.find(u=>u.value===e.businessUnit)?.label??e.businessUnit}</td><td>{e.exhibitionName||'—'}</td><td>{e.category}</td><td>{e.subcategory||'—'}</td><td>{e.description}<small>{e.expenseNo}</small></td><td class="right amount">{money(e.totalAmount)}</td><td class="row-actions"><button class="view-button" onclick={()=>void openExpenseDetail(e)}>View</button>{#if canManage}<button class="edit-button" onclick={()=>editEntry(e)}>Edit</button><button class="delete-button" onclick={()=>void deleteEntry(e)}>Delete</button>{/if}</td></tr>{:else}<tr><td colspan={8} class="empty">No expense records found.</td></tr>{/each}</tbody></table></div></section>
{/if}

{#if selectedEntry}
 {@const detail = selectedEntry}
<div class="expense-detail-backdrop" role="presentation" onclick={(event)=>{if(event.target===event.currentTarget)selectedEntry=null;}}>
 <section class="expense-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="expense-detail-title">
  <header class="expense-detail-header"><div><p>EXPENSE RECORD</p><h2 id="expense-detail-title">{detail.expenseNo}</h2><span>{detail.expenseDate}</span></div><button type="button" class="expense-detail-close" onclick={()=>selectedEntry=null} aria-label="Close expense details">×</button></header>
  <div class="expense-detail-grid">
   <div><span>Amount</span><strong class="detail-amount">{money(detail.totalAmount)}</strong></div>
   <div><span>Business activity</span><strong>{units.find(u=>u.value===detail.businessUnit)?.label??detail.businessUnit}</strong></div>
   <div><span>Exhibition</span><strong>{detail.exhibitionName||'—'}</strong></div>
   <div><span>Category</span><strong>{detail.category}</strong></div>
   <div><span>Subcategory</span><strong>{detail.subcategory||'—'}</strong></div>
   <div class="detail-description"><span>Description</span><strong>{detail.description||'—'}</strong></div>
   <div><span>Review status</span><strong class="review-status status-{detail.reviewStatus}">{detail.reviewStatus.replaceAll('_',' ')}</strong></div>
   <div><span>Vendor</span><strong>{detail.vendorName||'—'}</strong></div>
   <div><span>Supplier invoice</span><strong>{detail.supplierInvoiceNo||'—'}</strong></div>
   <div><span>Payment reference</span><strong>{detail.paymentReference||'—'}</strong></div>
   <div class="detail-description"><span>Supporting attachment</span><strong>{#if detail.attachmentUrl}<a href={detail.attachmentUrl} target="_blank" rel="noreferrer">Open attachment</a>{:else}Not attached{/if}</strong></div>
   {#if detail.reviewNote}<div class="detail-description"><span>Review note</span><strong>{detail.reviewNote}</strong></div>{/if}
  </div>
  {#if canReview}
   <section class="expense-review-panel">
    <div class="review-panel-heading"><div><h3>Review & approval</h3><p>Approval is available only when supporting proof is recorded.</p></div><span class="review-proof">{[detail.attachmentUrl,detail.supplierInvoiceNo,detail.paymentReference].some(v=>String(v??'').trim())?'Proof available':'Proof required'}</span></div>
    {#if ['pending_review','awaiting_document','legacy_unreviewed'].includes(detail.reviewStatus)}
     <label class="review-note-label">Review note / rejection reason<textarea bind:value={reviewNote} rows="2" maxlength="500" placeholder="Required when rejecting this expense"></textarea></label>
     <div class="review-actions"><button type="button" class="secondary reject-action" onclick={()=>void reviewExpense('rejected')} disabled={reviewing||reviewNote.trim().length<5}>{reviewing?'Saving…':'Reject expense'}</button><button type="button" class="primary approve-action" onclick={()=>void reviewExpense('approved')} disabled={reviewing||![detail.attachmentUrl,detail.supplierInvoiceNo,detail.paymentReference].some(v=>String(v??'').trim())}>{reviewing?'Saving…':'Approve expense'}</button></div>
    {:else}<p class="review-complete">This expense has already been reviewed.</p>{/if}
    <div class="review-history"><h4>Review history</h4>{#each reviewHistory as item (item.id)}<div class="review-history-item"><div><strong>{item.action}</strong><span>{item.createdByName||'Authorised reviewer'}</span></div><small>{item.reason}</small></div>{:else}<p>No review history yet.</p>{/each}</div>
   </section>
  {/if}
  <footer class="expense-detail-footer">{#if canManage}<button type="button" class="secondary" onclick={()=>{const entry=detail;selectedEntry=null;editEntry(entry);}}>Edit expense</button>{/if}<button type="button" class="primary" onclick={()=>selectedEntry=null}>Close</button></footer>
 </section>
</div>
{/if}

<style>
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:14px}.stat,.panel{background:#fff;border:1px solid #e5ebe5;border-radius:10px}.stat{padding:13px}.stat span{display:block;color:#78857b;font-size:10px}.stat strong{display:block;font-size:18px;margin-top:5px;color:#26392e}.panel{padding:16px}.form-panel{margin-bottom:14px}.panel-title{display:flex;align-items:center;justify-content:space-between;gap:12px}.panel h2{font-size:14px;margin:0}.panel-title p{font-size:10px;color:#7b887e;margin:5px 0 0}.primary,.secondary{border:1px solid #dce5dc;background:#fff;color:#315d45;border-radius:7px;padding:10px 13px;font-size:11px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:#fff;border-color:#315d45}.primary:disabled{opacity:.5}.text-button{border:0;background:none;color:#315d45;font-size:11px;cursor:pointer}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:18px 0}.form-grid label{display:grid;gap:6px;font-size:11px;color:#59685e}.form-grid input,.form-grid select,.search{box-sizing:border-box;width:100%;padding:11px;border:1px solid #dfe6df;border-radius:7px;background:#fff;color:#26352b;font:inherit;font-size:12px}.form-grid .wide{grid-column:1/-1}.form-grid small{font-size:10px;color:#9a6b2d}.actions{display:flex;justify-content:flex-end;gap:8px}.register{margin-top:14px}.search{margin:14px 0}.table-wrap{overflow:auto}.table-wrap table{width:100%;border-collapse:collapse;min-width:650px;font-size:11px}.table-wrap th{text-align:left;background:#f5f8f5;color:#6d7a70;padding:10px 8px}.table-wrap td{padding:11px 8px;border-bottom:1px solid #edf1ed;vertical-align:top}.table-wrap small{display:block;color:#849087;font-size:9px;margin-top:4px}.right{text-align:right}.amount{font-weight:700;white-space:nowrap}.row-actions{white-space:nowrap}.row-actions button{border:0;background:transparent;font:inherit;font-size:10px;font-weight:700;cursor:pointer;padding:5px 7px}.edit-button{color:#315d45}.delete-button{color:#b34335}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{text-align:center;padding:28px;color:#7c887f;font-size:11px}
@media(max-width:650px){.stats{gap:6px}.stat{padding:9px}.stat strong{font-size:15px}.panel{padding:11px}.form-grid{grid-template-columns:1fr;gap:9px}.form-grid .wide{grid-column:auto}}

/* Expenses workspace visual refresh — presentation only */
.page-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;margin:0 0 20px;padding:22px 24px;border:1px solid #e2ebe2;border-radius:16px;background:linear-gradient(120deg,#f3f8f2 0%,#fff 72%);box-shadow:0 5px 18px rgba(35,72,48,.045)}
.page-heading .eyebrow{margin:0 0 7px;color:#64806a;font-size:10px;font-weight:800;letter-spacing:.13em}
.page-heading h1{margin:0;color:#20392b;font-size:clamp(23px,3vw,30px);letter-spacing:-.035em}
.page-heading .muted{margin:7px 0 0;color:#718076;font-size:12px;line-height:1.5}
.stats{grid-template-columns:repeat(4,minmax(0,1fr));gap:13px;margin:0 0 18px}
.stat{position:relative;overflow:hidden;padding:17px 18px;border:1px solid #e7eee7;border-radius:13px;box-shadow:0 4px 14px rgba(29,58,39,.035);transition:transform .18s ease,border-color .18s ease}
.stat:before{content:"";position:absolute;inset:0 auto 0 0;width:3px;background:#73967a}
.stat:nth-child(2):before{background:#8d9b6d}.stat:nth-child(3):before{background:#7795a0}
.stat span{font-size:10px;font-weight:700;letter-spacing:.045em;text-transform:uppercase;color:#77857a}
.stat strong{font-size:clamp(18px,2vw,23px);letter-spacing:-.035em;color:#263e30;margin-top:8px;font-variant-numeric:tabular-nums}
.panel{border-color:#e6ece6;border-radius:14px;box-shadow:0 5px 18px rgba(29,58,39,.035)}
.panel-title{margin-bottom:4px}
.panel h2{font-size:15px;font-weight:750;letter-spacing:-.02em;color:#2b4032}
.panel-title p{font-size:11px;line-height:1.45}
.primary,.secondary{min-height:38px;padding:10px 15px;border-radius:9px;font-size:11px;transition:transform .15s ease,box-shadow .15s ease,background .15s ease}
.primary{box-shadow:0 3px 8px rgba(49,93,69,.13)}
.primary:hover{background:#264d37;box-shadow:0 5px 12px rgba(49,93,69,.18);transform:translateY(-1px)}
.secondary:hover{background:#f4f8f4}
.form-panel{margin-bottom:18px;padding:19px}
.form-grid{gap:15px;margin:20px 0}
.form-grid label{font-weight:650;color:#536459}
.form-grid input,.form-grid select,.search{min-height:40px;border-color:#dce6dd;border-radius:9px;padding:10px 12px;outline:none;transition:border-color .15s ease,box-shadow .15s ease}
.form-grid input:focus,.form-grid select:focus,.search:focus{border-color:#71977a;box-shadow:0 0 0 3px rgba(113,151,122,.13)}
.actions{padding-top:4px}
.register{margin-top:18px;padding:19px}
.search{max-width:440px;margin:15px 0}
.table-wrap{border:1px solid #edf1ed;border-radius:11px}
.table-wrap table{min-width:760px;font-size:11px}
.table-wrap th{position:sticky;top:0;background:#f5f8f5;padding:12px 11px;font-size:9px;font-weight:800;letter-spacing:.055em;text-transform:uppercase;white-space:nowrap}
.table-wrap td{padding:13px 11px;border-bottom:1px solid #edf1ed;color:#46564b;line-height:1.45}
.table-wrap tbody tr:hover{background:#fafcf9}
.table-wrap tbody tr:last-child td{border-bottom:0}
.table-wrap small{font-size:9px;letter-spacing:.025em}
.row-actions button{border-radius:6px;padding:6px 8px}
.row-actions button:hover{background:#f0f5f0}
.message{border:1px solid transparent;border-radius:10px;padding:12px 14px}
.message.error{border-color:#f3d7d1}.message.success{border-color:#d6e9db}
.empty{padding:38px 18px}
@media(max-width:650px){
 .stats{grid-template-columns:repeat(2,minmax(0,1fr))}
 .page-heading{align-items:stretch;flex-direction:column;gap:14px;padding:17px;border-radius:13px;margin-bottom:14px}
 .page-heading .primary{width:100%}
 .stats{gap:7px;margin-bottom:13px}
 .stat{padding:12px 10px;border-radius:10px}
 .stat span{font-size:9px;line-height:1.35;min-height:24px}
 .stat strong{font-size:15px;overflow-wrap:anywhere}
 .panel{border-radius:12px}
 .form-panel,.register{padding:13px}
 .panel-title{align-items:flex-start}
 .panel h2{font-size:14px}
 .search{max-width:none}
 .table-wrap{margin:0 -1px}
}
@media(prefers-reduced-motion:reduce){.stat,.primary,.secondary,.form-grid input,.form-grid select,.search{transition:none}}


/* Stage 2 — structured expense entry */
.form-panel{padding:0;overflow:hidden}
.expense-form-header{display:flex;align-items:center;gap:13px;padding:19px 21px;background:linear-gradient(110deg,#f3f8f3,#fff);border-bottom:1px solid #e8eee8}
.expense-form-icon{display:grid;place-items:center;flex:0 0 42px;height:42px;border-radius:12px;background:#e0ede2;color:#2f6848;font-size:23px;font-weight:700}
.expense-form-heading{flex:1;min-width:0}.expense-form-heading h2{margin:3px 0 4px;font-size:18px;letter-spacing:-.025em;color:#263c2c}.expense-form-heading p{margin:0;font-size:11px;color:#718175;line-height:1.45}
.expense-form-heading .expense-step{font-size:9px;font-weight:800;letter-spacing:.12em;color:#578063}
.expense-close{align-self:flex-start;display:grid;place-items:center;width:32px;height:32px;border:1px solid #e1e9e1;border-radius:9px;background:#fff;color:#617467;font-size:21px;cursor:pointer}
.expense-close:hover{background:#edf5ee}
.expense-form-body{padding:21px 23px 7px}
.expense-section-title{display:flex;align-items:center;gap:10px}
.expense-section-number{display:grid;place-items:center;flex:0 0 27px;height:27px;border-radius:9px;background:#e9f2ea;color:#356449;font-size:10px;font-weight:800}
.expense-section-title h3{margin:0;font-size:13px;color:#2b4031}.expense-section-title p{margin:3px 0 0;font-size:10px;color:#839085}
.expense-section-divider{padding-top:19px;border-top:1px solid #eef2ee}
.expense-form-body .form-grid{margin:16px 0 20px}
.expense-form-body .form-grid label{position:relative;align-content:start;gap:7px;font-size:11px}
.expense-form-body .form-grid input,.expense-form-body .form-grid select{min-height:43px;background:#fff}
.expense-form-body .form-grid select:disabled{background:#f5f7f5;color:#8c998e}
.expense-form-body .form-grid input::placeholder{color:#a1aaa2}
.required{color:#bd6252}.optional{font-size:9px;font-weight:500;color:#9ca79e}
.expense-amount-field input{max-width:310px;font-size:18px!important;font-weight:750;font-variant-numeric:tabular-nums}
.expense-form-hint{margin:0 0 17px;color:#829084;font-size:10px;line-height:1.5}
.expense-form-footer{display:flex;justify-content:flex-end;gap:10px;padding:14px 22px;border-top:1px solid #e9eee9;background:#fbfcfb}
.expense-form-footer button{min-width:112px}
@media(max-width:650px){.expense-form-header{padding:15px;gap:10px}.expense-form-icon{flex-basis:36px;height:36px;font-size:20px}.expense-form-heading h2{font-size:16px}.expense-form-body{padding:16px 15px 2px}.expense-section-divider{padding-top:16px}.expense-amount-field input{max-width:none}.expense-form-footer{padding:12px 15px}.expense-form-footer button{flex:1;min-width:0}}


/* Stage 3 — searchable, filterable expense register */
.expense-register-filters{display:grid;grid-template-columns:minmax(210px,2fr) repeat(5,minmax(125px,1fr));align-items:end;gap:10px;margin:15px 0 13px;padding:13px;border:1px solid #edf1ed;border-radius:11px;background:#fafcf9}
.expense-register-filters label{display:grid;gap:6px;min-width:0;color:#657368;font-size:10px;font-weight:700}
.expense-register-filters input,.expense-register-filters select{box-sizing:border-box;width:100%;min-width:0;min-height:38px;padding:9px 10px;border:1px solid #dfe7df;border-radius:8px;background:#fff;color:#34483a;font:inherit;font-size:11px;outline:none}
.expense-register-filters input:focus,.expense-register-filters select:focus{border-color:#71977a;box-shadow:0 0 0 3px rgba(113,151,122,.12)}
.expense-register-filters .search{max-width:none;margin:0}
.clear-filters{justify-self:start;min-height:34px;padding:7px 10px;border:1px solid #dce7dd;border-radius:8px;background:#fff;color:#426b4e;font-size:10px;font-weight:700;cursor:pointer}
.clear-filters:hover{background:#eef5ef}
@media(max-width:1050px){.expense-register-filters{grid-template-columns:repeat(3,minmax(0,1fr))}.expense-search-label{grid-column:span 2}}
@media(max-width:650px){.expense-register-filters{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;padding:10px}.expense-search-label{grid-column:1/-1}.expense-register-filters label{font-size:9px}.expense-register-filters input,.expense-register-filters select{font-size:10px}.clear-filters{grid-column:1/-1}}


/* Stage 4 — expense record detail view */
.view-button{border:1px solid #dce7dd!important;border-radius:6px!important;color:#315d45!important;background:#f8fbf8!important;font-weight:750!important}
.view-button:hover{background:#eaf3eb!important}
.expense-detail-backdrop{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:18px;background:rgba(20,34,25,.42);backdrop-filter:blur(3px)}
.expense-detail-dialog{width:min(560px,100%);max-height:min(85vh,720px);overflow:auto;border:1px solid #e4ebe4;border-radius:16px;background:#fff;box-shadow:0 22px 70px rgba(14,34,20,.22)}
.expense-detail-header{display:flex;justify-content:space-between;gap:14px;padding:20px 22px;background:linear-gradient(115deg,#f1f7f1,#fff);border-bottom:1px solid #e8eee8}
.expense-detail-header p{margin:0 0 6px;color:#64806a;font-size:9px;font-weight:800;letter-spacing:.13em}
.expense-detail-header h2{margin:0;color:#263d2e;font-size:19px;letter-spacing:-.025em}
.expense-detail-header span{display:block;margin-top:5px;color:#7d8b80;font-size:11px}
.expense-detail-close{width:32px;height:32px;border:1px solid #e1e9e1;border-radius:9px;background:#fff;color:#617467;font-size:21px;cursor:pointer}
.expense-detail-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0;padding:8px 22px}
.expense-detail-grid>div{display:grid;align-content:start;gap:6px;padding:14px 10px 14px 0;border-bottom:1px solid #eef2ee}
.expense-detail-grid span{color:#879388;font-size:10px}
.expense-detail-grid strong{color:#34483a;font-size:12px;font-weight:700;overflow-wrap:anywhere}
.expense-detail-grid .detail-amount{color:#2d6944;font-size:21px;font-variant-numeric:tabular-nums}
.expense-detail-grid .detail-description{grid-column:1/-1}
.expense-detail-footer{display:flex;justify-content:flex-end;gap:9px;padding:14px 22px;border-top:1px solid #e9eee9;background:#fbfcfb}
@media(max-width:520px){.expense-detail-backdrop{padding:10px}.expense-detail-header{padding:16px}.expense-detail-grid{padding:6px 16px}.expense-detail-footer{padding:12px 16px}}


/* Stage 5 — expense review and approval */
.review-status{display:inline-flex;width:max-content;padding:5px 8px;border-radius:20px;background:#fff4df;color:#94621b;font-size:10px!important;text-transform:capitalize}
.status-approved{background:#e8f5eb;color:#2d7045}.status-rejected{background:#fff0ed;color:#a43e2e}
.expense-review-panel{margin:0 22px 16px;padding:15px;border:1px solid #e4ece4;border-radius:12px;background:#fafcf9}
.review-panel-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.review-panel-heading h3{margin:0;color:#2d4333;font-size:13px}.review-panel-heading p{margin:4px 0 0;color:#7b897e;font-size:10px;line-height:1.4}
.review-proof{padding:5px 8px;border-radius:20px;background:#fff3df;color:#94621b;font-size:9px;font-weight:750;white-space:nowrap}
.review-note-label{display:grid;gap:6px;margin-top:13px;color:#627166;font-size:10px;font-weight:700}
.review-note-label textarea{box-sizing:border-box;width:100%;padding:10px;border:1px solid #dce6dd;border-radius:8px;background:#fff;color:#34483a;font:inherit;font-size:11px;resize:vertical}
.review-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:10px}
.reject-action{color:#a43e2e;border-color:#efd9d4}.approve-action{background:#2f6845;border-color:#2f6845}
.review-complete{margin:12px 0 0;color:#64766a;font-size:11px}
.review-history{margin-top:15px;padding-top:12px;border-top:1px solid #e8eee8}
.review-history h4{margin:0 0 8px;color:#4a5e4f;font-size:11px}
.review-history>p{margin:0;color:#879388;font-size:10px}
.review-history-item{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid #edf1ed;font-size:10px}
.review-history-item div{display:grid;gap:3px}.review-history-item strong{text-transform:capitalize;color:#365a40}.review-history-item span,.review-history-item small{color:#829086}
@media(max-width:520px){.expense-review-panel{margin:0 15px 14px;padding:12px}.review-panel-heading{flex-direction:column}.review-actions button{flex:1}.review-history-item{flex-direction:column;gap:4px}}

</style>