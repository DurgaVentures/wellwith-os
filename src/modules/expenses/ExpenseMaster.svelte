<script lang="ts">
import RecordPager from '../shared/RecordPager.svelte';
import { canAccessModule } from '../../permissions/rbac';
import { observeComponentAuth } from '../../services/firebase/componentAuth';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../../services/firebase/client';
type Unit='store'|'online'|'exhibition'|'administration'|'general';
type Cat={id:string;businessUnit:Unit;category:string;subcategories:string[]};
const units:{value:Unit;label:string}[]=[{value:'store',label:'Store'},{value:'online',label:'Online'},{value:'exhibition',label:'Exhibition'},{value:'administration',label:'Administration'},{value:'general',label:'General / shared'}];
let categories=$state<Cat[]>([]),unit=$state<Unit>('general'),selectedId=$state(''),categoryName=$state(''),subcategoryName=$state(''),loading=$state(true),authorized=$state(false),saving=$state(false),error=$state(''),notice=$state('');
let search=$state(''),page=$state(1),editorMode=$state<'create'|'subcategories'|'none'>('none');const pageSize=12;
const selected=$derived(categories.find(c=>c.id===selectedId&&c.businessUnit===unit));
const unitCategories=$derived(categories.filter(c=>c.businessUnit===unit).sort((a,b)=>a.category.localeCompare(b.category)));
const filteredCategories=$derived(unitCategories.filter(c=>!search.trim()||[c.category,...c.subcategories].join(' ').toLowerCase().includes(search.trim().toLowerCase())));
const currentPage=$derived(Math.min(page,Math.max(1,Math.ceil(filteredCategories.length/pageSize))));
const visibleCategories=$derived(filteredCategories.slice((currentPage-1)*pageSize,currentPage*pageSize));
function chooseUnit(next:Unit){if(saving)return;unit=next;selectedId='';subcategoryName='';categoryName='';search='';page=1;editorMode='none';}
function openCategory(c:Cat){if(saving||c.businessUnit!==unit)return;selectedId=c.id;subcategoryName='';editorMode='subcategories';}
function newCategory(){if(saving)return;selectedId='';categoryName='';editorMode='create';}
function closeEditor(){if(saving)return;editorMode='none';selectedId='';subcategoryName='';categoryName='';}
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
 error='';notice='';const name=categoryName.trim().replace(/\s+/g,' ');
 if(!functions||!auth?.currentUser||!authorized||saving)return;
 if(name.length<2||name.length>60){error='Category name must be 2–60 characters.';return;}
 saving=true;
 try{
  const result=await httpsCallable(functions,'manageExpenseCategories')({action:'addCategory',businessUnit:unit,name});
  const receipt=result.data as {id?:string};if(!receipt.id)throw new Error('Category creation was not confirmed. Refresh to check before retrying.');
  const id=receipt.id;
  categoryName='';selectedId=id;editorMode='subcategories';notice=`Category “${name}” added.`;await load();
 }catch(e){error=e instanceof Error?e.message:'Unable to add category.';}finally{saving=false;}
}
async function addSubcategory(){
 error='';notice='';const name=subcategoryName.trim().replace(/\s+/g,' ');
 if(!functions||!auth?.currentUser||!authorized||!selected||saving)return;
 if(name.length<2||name.length>60){error='Subcategory name must be 2–60 characters.';return;}
 saving=true;
 try{
  await httpsCallable(functions,'manageExpenseCategories')({action:'addSubcategory',categoryId:selected.id,name});
  subcategoryName='';notice=`Subcategory “${name}” added.`;await load();
 }catch(e){error=e instanceof Error?e.message:'Unable to add subcategory.';}finally{saving=false;}
}
if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>
<svelte:head><title>Expense Master · WELLWITH OS</title></svelte:head>
<div class="expense-master"><header class="expense-master-head"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>Expense Master</h1><p class="muted">Organise expense categories by business activity.</p></div><div class="head-actions"><button class="secondary" onclick={load} disabled={saving||loading}>↻ Refresh</button><button class="primary" onclick={newCategory} disabled={!authorized||saving||loading}>＋ Add category</button></div></header>
{#if error}<div class="message error" role="alert">{error}</div>{/if}{#if notice}<div class="message success" role="status">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading Expense Master…</div>{:else if !authorized}<div class="panel empty">Expense Master access unavailable.</div>{:else}
<nav class="unit-rail" aria-label="Expense business activities">{#each units as u}<button class:active={unit===u.value} aria-pressed={unit===u.value} onclick={()=>chooseUnit(u.value)} disabled={saving}><span>{u.label}</span><b>{categories.filter(c=>c.businessUnit===u.value).length}</b></button>{/each}</nav>
<div class="expense-master-grid" class:editor-active={editorMode!=='none'}>
<section class="panel directory-panel"><div class="section-head"><h2>{units.find(u=>u.value===unit)?.label} categories</h2><span>{filteredCategories.length} matching</span></div><input class="category-search" aria-label="Search expense categories" placeholder="Search category or subcategory…" bind:value={search} oninput={()=>page=1}/><RecordPager page={currentPage} {pageSize} total={filteredCategories.length} onPage={(next)=>page=next} label="categories"/><div class="category-list">{#each visibleCategories as c(c.id)}<button type="button" class:chosen={selectedId===c.id} class="category" onclick={()=>openCategory(c)} disabled={saving}><span class="category-icon" aria-hidden="true">◇</span><span class="category-copy"><b>{c.category}</b><small>{c.subcategories.length} subcategories</small></span><span class="chevron" aria-hidden="true">›</span></button>{:else}<div class="empty">No categories match this activity and search.</div>{/each}</div><RecordPager page={currentPage} {pageSize} total={filteredCategories.length} onPage={(next)=>page=next} label="categories"/></section>
{#if editorMode==='create'||editorMode==='subcategories'&&selected}<section class="panel editor-panel"><button class="back" onclick={closeEditor} disabled={saving}>‹ Back to categories</button>{#if editorMode==='create'}<h2>Add category</h2><p class="muted">Business activity: {units.find(u=>u.value===unit)?.label}</p><label>Category name<input bind:value={categoryName} maxlength="60" placeholder="Enter category name" disabled={saving}/></label><div class="editor-actions"><button class="secondary" onclick={closeEditor} disabled={saving}>Cancel</button><button class="primary" onclick={addCategory} disabled={saving}>{saving?'Saving…':'＋ Add category'}</button></div>{:else if selected}<h2>{selected.category}</h2><p class="muted">{units.find(u=>u.value===unit)?.label} · {selected.subcategories.length} subcategories</p><label>Subcategory name<input bind:value={subcategoryName} maxlength="60" placeholder="Enter subcategory" disabled={saving}/></label><div class="editor-actions"><button class="primary" onclick={addSubcategory} disabled={saving}>{saving?'Saving…':'＋ Add subcategory'}</button></div><div class="section-head subhead"><h3>Added subcategories</h3></div><div class="subcategory-grid">{#each selected.subcategories as s}<span class="subcategory">{s}</span>{:else}<div class="empty">No subcategories yet.</div>{/each}</div>{/if}</section>{/if}
</div><p class="footnote">Existing expense records are retained. This master adds categories and subcategories; it does not delete historical data.</p>
{/if}</div>
<style>
.expense-master{min-width:0}.expense-master-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:12px}.expense-master-head h1{font:800 27px Manrope,sans-serif;color:#26392e;letter-spacing:-.04em;margin:0}.head-actions,.editor-actions{display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end}.head-actions button{white-space:nowrap}.primary,.secondary,.back{border:1px solid #dce7df;border-radius:10px;padding:9px 12px;font-size:12px;font-weight:700;min-height:42px;background:#fff;color:#315d45}.primary{background:#315d45;color:#fff;border-color:#315d45}.primary:disabled,.secondary:disabled,.back:disabled,.category:disabled,.unit-rail button:disabled{opacity:.5;cursor:not-allowed}.muted{font-size:11px;color:#617268;margin:4px 0 9px}.unit-rail{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;margin-bottom:12px}.unit-rail button{display:grid;gap:4px;text-align:left;min-width:0;border:1px solid #dfe8df;background:white;border-radius:12px;padding:10px;color:#617268;font-size:11px}.unit-rail button b{font-size:19px;color:#315d45;font-variant-numeric:tabular-nums}.unit-rail button.active{background:#edf5ee;border-color:#7fa98a}.expense-master-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start}.expense-master-grid.editor-active{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}.panel{background:#fff;border:1px solid #e0e9e0;border-radius:14px;padding:12px;min-width:0}.section-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px}.section-head h2,.editor-panel h2{font-size:17px;margin:0;color:#26392e}.section-head span{font-size:11px;color:#617268}.panel label{display:grid;gap:6px;font-size:12px;color:#52665a;margin:10px 0}.panel input{box-sizing:border-box;width:100%;min-width:0;padding:10px;border:1px solid #dfe7df;border-radius:10px;background:#fff;color:#26392e;font:inherit;min-height:44px;font-size:14px}.category-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.editor-active .category-list{grid-template-columns:minmax(0,1fr)}.category{display:flex;align-items:center;gap:8px;text-align:left;padding:9px;border:1px solid #e0e9e0;border-radius:11px;background:#fff;color:#26392e;min-width:0;min-height:50px}.category.chosen{border-color:#7fa98a;background:#edf5ee}.category-icon{display:grid;place-items:center;background:#edf5ee;color:#315d45;border-radius:9px;width:32px;height:32px;flex:0 0 32px;font-size:17px}.category-copy{display:grid;gap:4px;min-width:0;flex:1}.category-copy b{font-size:13px;overflow-wrap:anywhere}.category-copy small{color:#617268;font-size:11px}.chevron{font-size:19px;color:#718075}.subcategory-grid{display:flex;flex-wrap:wrap;gap:6px}.subcategory{border:1px solid #dfe7df;border-radius:9px;padding:7px 10px;font-size:12px;background:#f8faf8;color:#315d45;overflow-wrap:anywhere}.subhead{margin-top:14px;border-top:1px solid #edf1ed;padding-top:11px}.subhead h3{margin:0;font-size:14px}.empty{padding:26px 10px;text-align:center;color:#617268;font-size:12px}.message{padding:11px 13px;border-radius:9px;margin-bottom:12px;font-size:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.footnote{font-size:11px;color:#617268;margin:10px 2px;line-height:1.4}.back{display:none}
@media(max-width:950px){.expense-master-head{flex-wrap:wrap}.expense-master-head h1{font-size:23px}.expense-master-grid.editor-active{grid-template-columns:minmax(0,1fr)}.expense-master-grid.editor-active .directory-panel{display:none}.back{display:inline-flex;align-items:center;background:#edf5ee;margin-bottom:12px}.category-list{grid-template-columns:minmax(0,1fr)}.unit-rail{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:650px){.expense-master-head h1{font-size:21px}.head-actions{justify-content:flex-start}.unit-rail{gap:5px}.unit-rail button{padding:8px;font-size:10px}.unit-rail button b{font-size:17px}.panel{padding:10px}.panel input{font-size:16px}.editor-actions{justify-content:stretch}.editor-actions button{flex:1 1 130px}}
</style>
