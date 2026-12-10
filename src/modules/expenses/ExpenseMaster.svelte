<script lang="ts">
import { canAccessModule } from '../../permissions/rbac';
import { observeComponentAuth } from '../../services/firebase/componentAuth';
import { collection, doc, getDoc, getDocs, runTransaction, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../../services/firebase/client';
type Unit='store'|'online'|'exhibition'|'administration'|'general';
type Cat={id:string;businessUnit:Unit;category:string;subcategories:string[]};
const units:{value:Unit;label:string}[]=[{value:'store',label:'Store'},{value:'online',label:'Online'},{value:'exhibition',label:'Exhibition'},{value:'administration',label:'Administration'},{value:'general',label:'General / shared'}];
const docId=(unit:string,name:string)=>`${unit}__${name.trim().toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}`;
let categories=$state<Cat[]>([]),unit=$state<Unit>('general'),selectedId=$state(''),categoryName=$state(''),subcategoryName=$state(''),loading=$state(true),authorized=$state(false),saving=$state(false),error=$state(''),notice=$state('');
const selected=$derived(categories.find(c=>c.id===selectedId));
const unitCategories=$derived(categories.filter(c=>c.businessUnit===unit).sort((a,b)=>a.category.localeCompare(b.category)));
async function load(){
 loading=true;error='';
 if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account.';return;}
 try{
  const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
  if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'expensesMaster'))throw new Error('Expense Master is restricted to Owner, Manager, Accounts and Super Admin.');
  authorized=true;
  const snap=await getDocs(collection(db,'expenseCategories'));
  categories=snap.docs.map(d=>({id:d.id,businessUnit:String(d.data().businessUnit??'general') as Unit,category:String(d.data().category??''),subcategories:Array.isArray(d.data().subcategories)?d.data().subcategories.map(String):[]})).filter(c=>c.category);
  if(!categories.some(c=>c.id===selectedId))selectedId='';
 }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load Expense Master.';}finally{loading=false;}
}
async function addCategory(){
 error='';notice='';const name=categoryName.trim().replace(/\\s+/g,' ');
 if(!db||!auth?.currentUser||!authorized)return;
 if(name.length<2||name.length>60){error='Category name must be 2–60 characters.';return;}
 const id=docId(unit,name);if(id.endsWith('__')){error='Enter a valid category name.';return;}
 saving=true;
 try{
  await runTransaction(db,async tx=>{const ref=doc(db!,'expenseCategories',id);const snap=await tx.get(ref);if(snap.exists())throw new Error('This category already exists for this activity.');tx.set(ref,{businessUnit:unit,category:name,subcategories:[],createdAt:serverTimestamp(),createdBy:auth!.currentUser!.uid,updatedAt:serverTimestamp(),updatedBy:auth!.currentUser!.uid});});
  categoryName='';selectedId=id;notice=`Category “${name}” added.`;await load();
 }catch(e){error=e instanceof Error?e.message:'Unable to add category.';}finally{saving=false;}
}
async function addSubcategory(){
 error='';notice='';const name=subcategoryName.trim().replace(/\\s+/g,' ');
 if(!db||!auth?.currentUser||!authorized||!selected)return;
 if(name.length<2||name.length>60){error='Subcategory name must be 2–60 characters.';return;}
 saving=true;
 try{
  const ref=doc(db,'expenseCategories',selected.id);
  await runTransaction(db,async tx=>{const snap=await tx.get(ref);if(!snap.exists())throw new Error('Category no longer exists. Refresh and retry.');const data=snap.data();const old=Array.isArray(data.subcategories)?data.subcategories.map(String):[];if(old.some(v=>v.toLowerCase()===name.toLowerCase()))throw new Error('This subcategory already exists.');if(old.length>=100)throw new Error('Maximum 100 subcategories per category.');tx.update(ref,{subcategories:[...old,name],updatedAt:serverTimestamp(),updatedBy:auth!.currentUser!.uid});});
  subcategoryName='';notice=`Subcategory “${name}” added.`;await load();
 }catch(e){error=e instanceof Error?e.message:'Unable to add subcategory.';}finally{saving=false;}
}
if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>
<svelte:head><title>Expense Master · WELLWITH OS</title></svelte:head>
<div class="page-heading"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>Expense Master</h1><p class="muted">Add and maintain your own expense categories and subcategories.</p></div></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading Expense Master…</div>{:else if !authorized}<div class="panel empty">Expense Master access unavailable.</div>{:else}
<div class="grid">
<section class="panel"><h2>Add category</h2><label>Business activity<select bind:value={unit}>{#each units as u}<option value={u.value}>{u.label}</option>{/each}</select></label><label>Category name<input bind:value={categoryName} maxlength="60" placeholder="Enter category name"/></label><button class="primary" onclick={addCategory} disabled={saving}>＋ Add category</button>
<div class="divider"></div><h2>Categories</h2><p class="muted">{unitCategories.length} categories · {units.find(u=>u.value===unit)?.label}</p><div class="list">{#each unitCategories as c (c.id)}<button class:chosen={selectedId===c.id} class="category" onclick={()=>{selectedId=c.id;subcategoryName='';}}><span><b>{c.category}</b><small>{c.subcategories.length} subcategories</small></span><span>›</span></button>{:else}<div class="empty">No categories created for this activity.</div>{/each}</div></section>
<section class="panel"><h2>Subcategories</h2>{#if selected}<p class="muted">For category: <b>{selected.category}</b></p><label>Subcategory name<input bind:value={subcategoryName} maxlength="60" placeholder="Enter subcategory"/></label><button class="primary" onclick={addSubcategory} disabled={saving}>＋ Add subcategory</button><div class="divider"></div><h3>Added subcategories</h3><div class="list">{#each selected.subcategories as s}<div class="subcategory">{s}</div>{:else}<div class="empty">No subcategories yet.</div>{/each}</div>{:else}<div class="empty-state"><b>Select a category</b><span>Choose a category to view or add its subcategories.</span></div>{/if}</section>
</div><p class="footnote">Existing expense records are retained. This master only adds categories and subcategories; it does not delete historical data.</p>
{/if}
<style>
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.panel{background:#fff;border:1px solid #e5ebe5;border-radius:10px;padding:16px}.panel h2{font-size:14px;margin:0 0 8px}.panel h3{font-size:12px}.panel label{display:grid;gap:6px;font-size:11px;color:#59685e;margin:12px 0}.panel input,.panel select{box-sizing:border-box;width:100%;padding:11px;border:1px solid #dfe6df;border-radius:7px;background:#fff;color:#26352b;font:inherit;font-size:12px}.primary{border:1px solid #315d45;background:#315d45;color:#fff;border-radius:7px;padding:10px 13px;font-size:11px;font-weight:700;cursor:pointer}.primary:disabled{opacity:.5}.muted{font-size:10px;color:#7b887e;margin:5px 0 12px}.divider{height:1px;background:#edf1ed;margin:18px 0}.list{display:grid;gap:6px;max-height:350px;overflow:auto}.category{display:flex;justify-content:space-between;align-items:center;text-align:left;padding:10px;border:1px solid #e5ebe5;border-radius:7px;background:#fff;color:#26352b;cursor:pointer}.category.chosen{border-color:#315d45;background:#f3f8f4}.category b,.category small{display:block}.category b{font-size:11px}.category small{font-size:9px;color:#879188;margin-top:4px}.subcategory{padding:9px 10px;border:1px solid #edf1ed;border-radius:7px;font-size:11px}.empty,.empty-state{padding:24px;text-align:center;color:#879188;font-size:11px}.empty-state{display:grid;gap:8px;align-content:center;min-height:160px}.footnote{font-size:10px;color:#7b887e;margin:12px 2px}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}
@media(max-width:700px){.grid{grid-template-columns:1fr}.panel{padding:12px}}
</style>