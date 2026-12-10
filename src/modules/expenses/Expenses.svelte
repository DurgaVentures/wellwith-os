<script lang="ts">
import { canAccessModule } from '../../permissions/rbac';
import { observeComponentAuth } from '../../services/firebase/componentAuth';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, runTransaction, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, db } from '../../services/firebase/client';
type Unit='store'|'online'|'exhibition'|'administration'|'general';
type Cat={id:string;businessUnit:Unit;category:string;subcategories:string[]};
type EventOption={id:string;eventName:string;venue:string;city:string;startDate:string;endDate:string;status:string};
type Entry={id:string;expenseNo:string;expenseDate:string;businessUnit:string;category:string;subcategory:string;description:string;totalAmount:number;exhibitionId:string;exhibitionName:string};
const units:{value:Unit;label:string}[]=[{value:'store',label:'Store'},{value:'online',label:'Online'},{value:'exhibition',label:'Exhibition'},{value:'administration',label:'Administration'},{value:'general',label:'General / shared'}];
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const money=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n||0);
let cats=$state<Cat[]>([]),entries=$state<Entry[]>([]),events=$state<EventOption[]>([]),loading=$state(true),authorized=$state(false),canManage=$state(false),saving=$state(false),showForm=$state(false),editingId=$state(''),error=$state(''),notice=$state(''),search=$state('');
let form=$state({date:today(),unit:'general' as Unit,categoryId:'',subcategory:'',exhibitionId:'',description:'',amount:''});
const options=$derived(cats.filter(c=>c.businessUnit===form.unit).sort((a,b)=>a.category.localeCompare(b.category)));
const chosen=$derived(cats.find(c=>c.id===form.categoryId));
const filtered=$derived(entries.filter(e=>!search.trim()||`${e.expenseNo} ${e.category} ${e.subcategory} ${e.description}`.toLowerCase().includes(search.trim().toLowerCase())));
const monthTotal=$derived(entries.filter(e=>e.expenseDate.slice(0,7)===today().slice(0,7)).reduce((s,e)=>s+e.totalAmount,0));
const allTotal=$derived(entries.reduce((s,e)=>s+e.totalAmount,0));
function reset(){form={date:today(),unit:'general',categoryId:'',subcategory:'',exhibitionId:'',description:'',amount:''};showForm=false;editingId='';}
function editEntry(entry:Entry){if(!canManage)return;let category=cats.find(c=>c.businessUnit===entry.businessUnit&&c.category===entry.category);if(!category){category={id:`legacy_${entry.id}`,businessUnit:(entry.businessUnit as Unit)||'general',category:entry.category,subcategories:entry.subcategory?[entry.subcategory]:[]};cats=[...cats,category];}form={date:entry.expenseDate||today(),unit:(entry.businessUnit as Unit)||'general',categoryId:category.id,subcategory:entry.subcategory||'',exhibitionId:entry.exhibitionId||'',description:entry.description||'',amount:String(entry.totalAmount??'')};editingId=entry.id;showForm=true;error='';notice='';}
async function deleteEntry(entry:Entry){if(!canManage||!db||!auth?.currentUser)return;const confirmed=window.confirm(`Delete ${entry.expenseNo} — ${entry.description} (${money(entry.totalAmount)})? This cannot be undone.`);if(!confirmed)return;error='';notice='';try{await deleteDoc(doc(db,'expenses',entry.id));entries=entries.filter(x=>x.id!==entry.id);notice=`Expense ${entry.expenseNo} deleted.`;}catch(e){error=e instanceof Error?e.message:'Unable to delete expense.';}}
async function load(){
 loading=true;error='';
 if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account.';return;}
 try{
  const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
  if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'expenses'))throw new Error('Your role does not have Expenses access.');
  authorized=true;canManage=canAccessModule(profile.data().role,'expensesMaster');
  const [cs,es,ev,settings]=await Promise.all([getDocs(collection(db,'expenseCategories')),getDocs(query(collection(db,'expenses'),orderBy('expenseDate','desc'),limit(1000))),getDocs(collection(db,'exhibitionEvents')),getDoc(doc(db,'businessSettings','invoice'))]);
  events=ev.docs.map(d=>({id:d.id,...d.data()} as EventOption));
  const active= settings.exists()?settings.data().activeExhibition as Record<string,any>|undefined:undefined;
  if(active?.enabled===true&&String(active.name??'').trim()&&String(active.startDate??'')&&String(active.endDate??'')){
   const posEvent:EventOption={id:'__pos_active_exhibition__',eventName:String(active.name).trim(),venue:String(active.venue??''),city:String(active.city??''),startDate:String(active.startDate),endDate:String(active.endDate),status:'active'};
   if(!events.some(v=>v.eventName.trim().toLowerCase()===posEvent.eventName.toLowerCase()&&v.startDate===posEvent.startDate&&v.endDate===posEvent.endDate))events.push(posEvent);
  }
  events=events.sort((a,b)=>b.startDate.localeCompare(a.startDate));
  cats=cs.docs.map(d=>({id:d.id,businessUnit:String(d.data().businessUnit??'general') as Unit,category:String(d.data().category??''),subcategories:Array.isArray(d.data().subcategories)?d.data().subcategories.map(String):[]})).filter(c=>c.category);
  entries=es.docs.map(d=>{const v=d.data();return{id:d.id,expenseNo:String(v.expenseNo??d.id),expenseDate:String(v.expenseDate??''),businessUnit:String(v.businessUnit??'general'),category:String(v.category??'Legacy'),subcategory:String(v.subcategory??''),description:String(v.description??''),totalAmount:Number(v.totalAmount??0),exhibitionId:String(v.exhibitionId??''),exhibitionName:String(v.exhibitionName??'')};});
 }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load expenses.';}finally{loading=false;}
}
async function save(){
 error='';notice='';
 if(!db||!auth?.currentUser||!authorized)return;
 const amount=Number(form.amount);
 if(!form.date){error='Select the expense date.';return;}
 if(!chosen){error='Select a category. Add categories in Expense Master first.';return;}
 const selectedExhibition=events.find(v=>v.id===form.exhibitionId);
 if(form.unit==='exhibition'&&!selectedExhibition){error='Select the exhibition this expense belongs to.';return;}
 if(!form.description.trim()){error='Enter an expense description.';return;}
 if(!Number.isFinite(amount)||amount<=0){error='Enter an amount greater than zero.';return;}
 if(form.subcategory&&!chosen.subcategories.includes(form.subcategory)){error='Select a valid subcategory.';return;}
 saving=true;
 try{
  if(editingId){
   const current=entries.find(x=>x.id===editingId);if(!current)throw new Error('This expense could not be found. Refresh and try again.');
   const existing=await getDoc(doc(db,'expenses',editingId));if(!existing.exists())throw new Error('This expense no longer exists. Refresh the register.');
   const old=existing.data();const paid=String(old.paymentStatus??'paid')==='paid';const paidAmount=Number(old.paidAmount??(paid?old.totalAmount:0));if(amount<paidAmount)throw new Error('Amount cannot be lower than the amount already paid.');
   await updateDoc(doc(db,'expenses',editingId),{expenseDate:form.date,businessUnit:form.unit,exhibitionId:form.unit==='exhibition'?selectedExhibition!.id:'',exhibitionName:form.unit==='exhibition'?selectedExhibition!.eventName:'',category:chosen.category,categoryId:chosen.id,subcategory:form.subcategory,allocationType:form.unit==='general'?'shared':'direct',description:form.description.trim(),amountEntered:amount,taxableAmount:amount,totalAmount:amount,paidAmount:paidAmount,outstandingAmount:Math.max(0,amount-paidAmount),updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
   notice=`Expense ${current.expenseNo} updated.`;
  }else{
   const userId=auth.currentUser.uid;
   const dateKey=form.date.replace(/-/g,'');
   const sequenceRef=doc(db,'expenseSequences',dateKey);
   const expenseRef=doc(collection(db,'expenses'));
   const expenseNo=await runTransaction(db,async tx=>{
    const sequenceSnap=await tx.get(sequenceRef);
    const nextSequence=Number(sequenceSnap.exists()?sequenceSnap.data().lastSequence??0:0)+1;
    const formattedNo=`EXP-${dateKey}-${String(nextSequence).padStart(4,'0')}`;
    tx.set(sequenceRef,{lastSequence:nextSequence,updatedAt:serverTimestamp(),updatedBy:userId},{merge:true});
    tx.set(expenseRef,{expenseNo:formattedNo,expenseDate:form.date,businessUnit:form.unit,exhibitionId:form.unit==='exhibition'?selectedExhibition!.id:'',exhibitionName:form.unit==='exhibition'?selectedExhibition!.eventName:'',category:chosen.category,categoryId:chosen.id,subcategory:form.subcategory,allocationType:form.unit==='general'?'shared':'direct',description:form.description.trim(),amountEntered:amount,amountIncludesGst:true,taxableAmount:amount,gstRate:0,gstAmount:0,cgstAmount:0,sgstAmount:0,igstAmount:0,itcEligible:false,itcAmount:0,totalAmount:amount,paymentMode:'UPI',paymentReference:'',vendorName:'',vendorGstin:'',vendorStateCode:'',supplierInvoiceNo:'',attachmentUrl:'',attachments:[],paymentStatus:'paid',paidAmount:amount,outstandingAmount:0,expenseNature:'operating',ledgerAccountCode:'',reviewStatus:'pending_review',reviewNote:'',notes:'',status:'paid',createdAt:serverTimestamp(),createdBy:userId});
    return formattedNo;
   });
   notice=`Expense ${expenseNo} recorded.`;
  }
  reset();await load();
 }catch(e){error=e instanceof Error?e.message:'Unable to save expense.';}finally{saving=false;}
}
if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>
<svelte:head><title>Expenses · WELLWITH OS</title></svelte:head>
<div class="page-heading"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>Expenses</h1><p class="muted">Quick expense recording. Categories are maintained separately in Expense Master.</p></div><button class="primary" onclick={()=>{error='';notice='';showForm=true;}}>＋ Record expense</button></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading expenses…</div>{:else if !authorized}<div class="panel empty">Expense access unavailable.</div>{:else}
<div class="stats"><div class="stat"><span>This month</span><strong>{money(monthTotal)}</strong></div><div class="stat"><span>Total recorded</span><strong>{money(allTotal)}</strong></div><div class="stat"><span>Entries</span><strong>{entries.length}</strong></div></div>
{#if showForm}<section class="panel form-panel"><div class="panel-title"><div><h2>{editingId?'Edit expense':'Record an expense'}</h2><p>{editingId?'Update the saved expense details.':'Enter the essential details below.'}</p></div><button class="text-button" onclick={reset}>Close</button></div>
<div class="form-grid">
<label>Date *<input type="date" bind:value={form.date}/></label>
<label>Business activity *<select value={form.unit} onchange={e=>{form.unit=e.currentTarget.value as Unit;form.categoryId='';form.subcategory='';}}>{#each units as u}<option value={u.value}>{u.label}</option>{/each}</select></label>
{#if form.unit==='exhibition'}<label>Exhibition *<select bind:value={form.exhibitionId}><option value="">Select exhibition</option>{#each events as event (event.id)}<option value={event.id}>{event.eventName} · {event.city} ({event.startDate} – {event.endDate})</option>{/each}</select>{#if !events.length}<small>No exhibitions configured. Create one in Exhibition Desk or activate one in POS Billing Settings.</small>{/if}</label>{/if}
<label>Category *<select value={form.categoryId} onchange={e=>{form.categoryId=e.currentTarget.value;form.subcategory='';}}><option value="">Select category</option>{#each options as c}<option value={c.id}>{c.category}</option>{/each}</select>{#if !options.length}<small>No categories. Add them in Expense Master.</small>{/if}</label>
<label>Subcategory<select bind:value={form.subcategory} disabled={!chosen?.subcategories.length}><option value="">Select subcategory (optional)</option>{#each (chosen?.subcategories ?? []) as s}<option value={s}>{s}</option>{/each}</select></label>
<label class="wide">Description *<input bind:value={form.description} maxlength="180" placeholder="What was this expense for?"/></label>
<label>Amount (₹) *<input type="number" min="0" step="0.01" bind:value={form.amount} placeholder="Enter amount"/></label>
</div><div class="actions"><button class="secondary" onclick={reset}>Cancel</button><button class="primary" onclick={save} disabled={saving}>{saving?'Saving…':editingId?'Update expense':'Save expense'}</button></div></section>{/if}
<section class="panel register"><div class="panel-title"><div><h2>Expense register</h2><p>Recent expense entries.</p></div><span class="muted">{filtered.length} records</span></div><input class="search" bind:value={search} placeholder="Search category or description…"/>
<div class="table-wrap"><table><thead><tr><th>Date</th><th>Activity</th><th>Exhibition</th><th>Category</th><th>Subcategory</th><th>Description</th><th class="right">Amount</th>{#if canManage}<th>Actions</th>{/if}</tr></thead><tbody>{#each filtered as e (e.id)}<tr><td>{e.expenseDate}</td><td>{units.find(u=>u.value===e.businessUnit)?.label??e.businessUnit}</td><td>{e.exhibitionName||'—'}</td><td>{e.category}</td><td>{e.subcategory||'—'}</td><td>{e.description}<small>{e.expenseNo}</small></td><td class="right amount">{money(e.totalAmount)}</td>{#if canManage}<td class="row-actions"><button class="edit-button" onclick={()=>editEntry(e)}>Edit</button><button class="delete-button" onclick={()=>void deleteEntry(e)}>Delete</button></td>{/if}</tr>{:else}<tr><td colspan={canManage?8:7} class="empty">No expense records found.</td></tr>{/each}</tbody></table></div></section>
{/if}
<style>
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:14px}.stat,.panel{background:#fff;border:1px solid #e5ebe5;border-radius:10px}.stat{padding:13px}.stat span{display:block;color:#78857b;font-size:10px}.stat strong{display:block;font-size:18px;margin-top:5px;color:#26392e}.panel{padding:16px}.form-panel{margin-bottom:14px}.panel-title{display:flex;align-items:center;justify-content:space-between;gap:12px}.panel h2{font-size:14px;margin:0}.panel-title p{font-size:10px;color:#7b887e;margin:5px 0 0}.primary,.secondary{border:1px solid #dce5dc;background:#fff;color:#315d45;border-radius:7px;padding:10px 13px;font-size:11px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:#fff;border-color:#315d45}.primary:disabled{opacity:.5}.text-button{border:0;background:none;color:#315d45;font-size:11px;cursor:pointer}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:18px 0}.form-grid label{display:grid;gap:6px;font-size:11px;color:#59685e}.form-grid input,.form-grid select,.search{box-sizing:border-box;width:100%;padding:11px;border:1px solid #dfe6df;border-radius:7px;background:#fff;color:#26352b;font:inherit;font-size:12px}.form-grid .wide{grid-column:1/-1}.form-grid small{font-size:10px;color:#9a6b2d}.actions{display:flex;justify-content:flex-end;gap:8px}.register{margin-top:14px}.search{margin:14px 0}.table-wrap{overflow:auto}.table-wrap table{width:100%;border-collapse:collapse;min-width:650px;font-size:11px}.table-wrap th{text-align:left;background:#f5f8f5;color:#6d7a70;padding:10px 8px}.table-wrap td{padding:11px 8px;border-bottom:1px solid #edf1ed;vertical-align:top}.table-wrap small{display:block;color:#849087;font-size:9px;margin-top:4px}.right{text-align:right}.amount{font-weight:700;white-space:nowrap}.row-actions{white-space:nowrap}.row-actions button{border:0;background:transparent;font:inherit;font-size:10px;font-weight:700;cursor:pointer;padding:5px 7px}.edit-button{color:#315d45}.delete-button{color:#b34335}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{text-align:center;padding:28px;color:#7c887f;font-size:11px}
@media(max-width:650px){.stats{gap:6px}.stat{padding:9px}.stat strong{font-size:15px}.panel{padding:11px}.form-grid{grid-template-columns:1fr;gap:9px}.form-grid .wide{grid-column:auto}}
</style>