<script lang="ts">
import { canAccessModule } from '../../permissions/rbac';
import { observeComponentAuth } from '../../services/firebase/componentAuth';
import { addDoc, collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../../services/firebase/client';
type Unit='store'|'online'|'exhibition'|'administration'|'general';
type Cat={id:string;businessUnit:Unit;category:string;subcategories:string[]};
type Entry={id:string;expenseNo:string;expenseDate:string;businessUnit:string;category:string;subcategory:string;description:string;totalAmount:number};
const units:{value:Unit;label:string}[]=[{value:'store',label:'Store'},{value:'online',label:'Online'},{value:'exhibition',label:'Exhibition'},{value:'administration',label:'Administration'},{value:'general',label:'General / shared'}];
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const money=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n||0);
let cats=$state<Cat[]>([]),entries=$state<Entry[]>([]),loading=$state(true),authorized=$state(false),saving=$state(false),showForm=$state(false),error=$state(''),notice=$state(''),search=$state('');
let form=$state({date:today(),unit:'general' as Unit,categoryId:'',subcategory:'',description:'',amount:''});
const options=$derived(cats.filter(c=>c.businessUnit===form.unit).sort((a,b)=>a.category.localeCompare(b.category)));
const chosen=$derived(cats.find(c=>c.id===form.categoryId));
const filtered=$derived(entries.filter(e=>!search.trim()||`${e.expenseNo} ${e.category} ${e.subcategory} ${e.description}`.toLowerCase().includes(search.trim().toLowerCase())));
const monthTotal=$derived(entries.filter(e=>e.expenseDate.slice(0,7)===today().slice(0,7)).reduce((s,e)=>s+e.totalAmount,0));
const allTotal=$derived(entries.reduce((s,e)=>s+e.totalAmount,0));
function reset(){form={date:today(),unit:'general',categoryId:'',subcategory:'',description:'',amount:''};showForm=false;}
async function load(){
 loading=true;error='';
 if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account.';return;}
 try{
  const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
  if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'expenses'))throw new Error('Your role does not have Expenses access.');
  authorized=true;
  const [cs,es]=await Promise.all([getDocs(collection(db,'expenseCategories')),getDocs(query(collection(db,'expenses'),orderBy('expenseDate','desc'),limit(1000)))]);
  cats=cs.docs.map(d=>({id:d.id,businessUnit:String(d.data().businessUnit??'general') as Unit,category:String(d.data().category??''),subcategories:Array.isArray(d.data().subcategories)?d.data().subcategories.map(String):[]})).filter(c=>c.category);
  entries=es.docs.map(d=>{const v=d.data();return{id:d.id,expenseNo:String(v.expenseNo??d.id),expenseDate:String(v.expenseDate??''),businessUnit:String(v.businessUnit??'general'),category:String(v.category??'Legacy'),subcategory:String(v.subcategory??''),description:String(v.description??''),totalAmount:Number(v.totalAmount??0)};});
 }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load expenses.';}finally{loading=false;}
}
async function save(){
 error='';notice='';
 if(!db||!auth?.currentUser||!authorized)return;
 const amount=Number(form.amount);
 if(!form.date){error='Select the expense date.';return;}
 if(!chosen){error='Select a category. Add categories in Expense Master first.';return;}
 if(!form.description.trim()){error='Enter an expense description.';return;}
 if(!Number.isFinite(amount)||amount<=0){error='Enter an amount greater than zero.';return;}
 if(form.subcategory&&!chosen.subcategories.includes(form.subcategory)){error='Select a valid subcategory.';return;}
 saving=true;
 try{
  const expenseNo=`EXP-${form.date.replace(/-/g,'')}-${Math.random().toString(36).slice(2,7).toUpperCase()}`;
  await addDoc(collection(db,'expenses'),{expenseNo,expenseDate:form.date,businessUnit:form.unit,category:chosen.category,categoryId:chosen.id,subcategory:form.subcategory,allocationType:form.unit==='general'?'shared':'direct',description:form.description.trim(),amountEntered:amount,amountIncludesGst:true,taxableAmount:amount,gstRate:0,gstAmount:0,cgstAmount:0,sgstAmount:0,igstAmount:0,itcEligible:false,itcAmount:0,totalAmount:amount,paymentMode:'UPI',paymentReference:'',vendorName:'',vendorGstin:'',vendorStateCode:'',supplierInvoiceNo:'',attachmentUrl:'',attachments:[],paymentStatus:'paid',paidAmount:amount,outstandingAmount:0,expenseNature:'operating',ledgerAccountCode:'',reviewStatus:'pending_review',reviewNote:'',notes:'',status:'paid',createdAt:serverTimestamp(),createdBy:auth.currentUser.uid});
  notice=`Expense ${expenseNo} recorded.`;reset();await load();
 }catch(e){error=e instanceof Error?e.message:'Unable to save expense.';}finally{saving=false;}
}
if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>
<svelte:head><title>Expenses · WELLWITH OS</title></svelte:head>
<div class="page-heading"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>Expenses</h1><p class="muted">Quick expense recording. Categories are maintained separately in Expense Master.</p></div><button class="primary" onclick={()=>{error='';notice='';showForm=true;}}>＋ Record expense</button></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading expenses…</div>{:else if !authorized}<div class="panel empty">Expense access unavailable.</div>{:else}
<div class="stats"><div class="stat"><span>This month</span><strong>{money(monthTotal)}</strong></div><div class="stat"><span>Total recorded</span><strong>{money(allTotal)}</strong></div><div class="stat"><span>Entries</span><strong>{entries.length}</strong></div></div>
{#if showForm}<section class="panel form-panel"><div class="panel-title"><div><h2>Record an expense</h2><p>Enter the essential details below.</p></div><button class="text-button" onclick={reset}>Close</button></div>
<div class="form-grid">
<label>Date *<input type="date" bind:value={form.date}/></label>
<label>Business activity *<select value={form.unit} onchange={e=>{form.unit=e.currentTarget.value as Unit;form.categoryId='';form.subcategory='';}}>{#each units as u}<option value={u.value}>{u.label}</option>{/each}</select></label>
<label>Category *<select value={form.categoryId} onchange={e=>{form.categoryId=e.currentTarget.value;form.subcategory='';}}><option value="">Select category</option>{#each options as c}<option value={c.id}>{c.category}</option>{/each}</select>{#if !options.length}<small>No categories. Add them in Expense Master.</small>{/if}</label>
<label>Subcategory<select bind:value={form.subcategory} disabled={!chosen?.subcategories.length}><option value="">Select subcategory (optional)</option>{#each (chosen?.subcategories ?? []) as s}<option value={s}>{s}</option>{/each}</select></label>
<label class="wide">Description *<input bind:value={form.description} maxlength="180" placeholder="What was this expense for?"/></label>
<label>Amount (₹) *<input type="number" min="0" step="0.01" bind:value={form.amount} placeholder="Enter amount"/></label>
</div><div class="actions"><button class="secondary" onclick={reset}>Cancel</button><button class="primary" onclick={save} disabled={saving}>{saving?'Saving…':'Save expense'}</button></div></section>{/if}
<section class="panel register"><div class="panel-title"><div><h2>Expense register</h2><p>Recent expense entries.</p></div><span class="muted">{filtered.length} records</span></div><input class="search" bind:value={search} placeholder="Search category or description…"/>
<div class="table-wrap"><table><thead><tr><th>Date</th><th>Activity</th><th>Category</th><th>Subcategory</th><th>Description</th><th class="right">Amount</th></tr></thead><tbody>{#each filtered as e (e.id)}<tr><td>{e.expenseDate}</td><td>{units.find(u=>u.value===e.businessUnit)?.label??e.businessUnit}</td><td>{e.category}</td><td>{e.subcategory||'—'}</td><td>{e.description}<small>{e.expenseNo}</small></td><td class="right amount">{money(e.totalAmount)}</td></tr>{:else}<tr><td colspan="6" class="empty">No expense records found.</td></tr>{/each}</tbody></table></div></section>
{/if}
<style>
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:14px}.stat,.panel{background:#fff;border:1px solid #e5ebe5;border-radius:10px}.stat{padding:13px}.stat span{display:block;color:#78857b;font-size:10px}.stat strong{display:block;font-size:18px;margin-top:5px;color:#26392e}.panel{padding:16px}.form-panel{margin-bottom:14px}.panel-title{display:flex;align-items:center;justify-content:space-between;gap:12px}.panel h2{font-size:14px;margin:0}.panel-title p{font-size:10px;color:#7b887e;margin:5px 0 0}.primary,.secondary{border:1px solid #dce5dc;background:#fff;color:#315d45;border-radius:7px;padding:10px 13px;font-size:11px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:#fff;border-color:#315d45}.primary:disabled{opacity:.5}.text-button{border:0;background:none;color:#315d45;font-size:11px;cursor:pointer}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:18px 0}.form-grid label{display:grid;gap:6px;font-size:11px;color:#59685e}.form-grid input,.form-grid select,.search{box-sizing:border-box;width:100%;padding:11px;border:1px solid #dfe6df;border-radius:7px;background:#fff;color:#26352b;font:inherit;font-size:12px}.form-grid .wide{grid-column:1/-1}.form-grid small{font-size:10px;color:#9a6b2d}.actions{display:flex;justify-content:flex-end;gap:8px}.register{margin-top:14px}.search{margin:14px 0}.table-wrap{overflow:auto}.table-wrap table{width:100%;border-collapse:collapse;min-width:650px;font-size:11px}.table-wrap th{text-align:left;background:#f5f8f5;color:#6d7a70;padding:10px 8px}.table-wrap td{padding:11px 8px;border-bottom:1px solid #edf1ed;vertical-align:top}.table-wrap small{display:block;color:#849087;font-size:9px;margin-top:4px}.right{text-align:right}.amount{font-weight:700;white-space:nowrap}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{text-align:center;padding:28px;color:#7c887f;font-size:11px}
@media(max-width:650px){.stats{gap:6px}.stat{padding:9px}.stat strong{font-size:15px}.panel{padding:11px}.form-grid{grid-template-columns:1fr;gap:9px}.form-grid .wide{grid-column:auto}}
</style>