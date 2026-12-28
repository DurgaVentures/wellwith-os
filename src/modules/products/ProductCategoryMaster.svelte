<script lang="ts">
  import RecordPager from '../shared/RecordPager.svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';

  type Category = { id: string; name: string; productCount: number; productIds:string[]; stored:boolean };
  let {onEditorLock = (_locked:boolean)=>{}}:{onEditorLock?:(locked:boolean)=>void}=$props();
  let categories = $state<Category[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let name = $state('');
  let editingId = $state<string | null>(null);
  let search = $state('');
  let categoryFilter = $state<'all'|'used'|'unused'>('all');
  let page = $state(1);
  const pageSize = 12;
  let showEditor = $state(false);
  type RenamePayload={requestId:string;categoryId:string;stored:boolean;expectedName:string;expectedProductIds:string[];name:string};
  let editSnapshot=$state<Category|null>(null);
  let pendingRename=$state<{uid:string;payload:RenamePayload}|null>(null);

  type DeletePayload={action:'delete';categoryId:string;expectedName:string;version:string;requestId:string;confirmed:true};
  let pendingDelete=$state<{uid:string;payload:DeletePayload}|null>(null);
  let deleteRecoveryBlocked=$state(false);
  const deleteKey=(uid:string)=>'wellwith-category-delete-v1:'+uid;
  function restoreDelete(uid:string){
    pendingDelete=null;deleteRecoveryBlocked=false;
    try{const raw=sessionStorage.getItem(deleteKey(uid));if(!raw)return;
      const p=JSON.parse(raw) as {uid:string;payload:DeletePayload};const d=p?.payload;
      if(p?.uid!==uid||!d||d.action!=='delete'||d.confirmed!==true||typeof d.categoryId!=='string'||typeof d.expectedName!=='string'||!/^[a-f0-9]{64}$/.test(d.version)||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(d.requestId))throw new Error('Invalid deletion recovery marker');
      pendingDelete=p;
    }catch{deleteRecoveryBlocked=true;}
  }
  let renameRecoveryBlocked=$state(false);
  const renameKey=(uid:string)=>'wellwith-category-rename-v1:'+uid;
  function restoreRename(uid:string){
    pendingRename=null;renameRecoveryBlocked=false;editingId=null;editSnapshot=null;name='';
    try{const raw=sessionStorage.getItem(renameKey(uid));if(!raw)return;
      const p=JSON.parse(raw) as {uid:string;payload:RenamePayload};const d=p?.payload;
      if(p?.uid!==uid||!d||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||typeof d.categoryId!=='string'||typeof d.stored!=='boolean'||typeof d.expectedName!=='string'||typeof d.name!=='string'||!Array.isArray(d.expectedProductIds)||d.expectedProductIds.length>400||d.expectedProductIds.some(x=>typeof x!=='string'))throw new Error('Invalid recovery marker');
      pendingRename=p;editingId=d.categoryId;name=d.name;
    }catch{renameRecoveryBlocked=true;}
  }
  async function load() {
    loading = true; error = '';
    if (!db || !auth?.currentUser) { authorized=false; loading = false; error = 'Sign in to manage product categories.'; return; }
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      authorized = profile.exists() && profile.data().status === 'active' && canAccessModule(profile.data().role, 'productCategories');
      if (!authorized) throw new Error('Your role does not have permission to manage product categories.');
      const [catSnap, productSnap] = await Promise.all([getDocs(collection(db, 'productCategories')), getDocs(collection(db, 'products'))]);
      const counts = new Map<string, {name:string,count:number,ids:string[]}>();
      productSnap.docs.forEach(d => { const n = String(d.data().category ?? '').trim(); if (n) { const key=n.toLowerCase(); const item=counts.get(key) ?? {name:n,count:0,ids:[]}; item.count++;item.ids.push(d.id); counts.set(key,item); } });
      const stored = catSnap.docs.map(d => ({ id:d.id, name:String(d.data().name ?? ''), productCount:counts.get(String(d.data().name ?? '').trim().toLowerCase())?.count ?? 0,productIds:counts.get(String(d.data().name??'').trim().toLowerCase())?.ids??[],stored:true }));
      const known = new Set(stored.map(c => c.name.trim().toLowerCase()));
      const legacy = [...counts.entries()].filter(([key]) => !known.has(key)).map(([key,v]) => ({id:key.replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''),name:v.name,productCount:v.count,productIds:v.ids,stored:false}));
      categories = [...stored,...legacy].sort((a,b)=>a.name.localeCompare(b.name));
    } catch(e) { error = e instanceof Error ? e.message : 'Unable to load categories.'; }
    finally { loading = false; }
  }
  function reset() { if(pendingRename||renameRecoveryBlocked||pendingDelete||deleteRecoveryBlocked)return; name=''; editingId=null;editSnapshot=null; error='';showEditor=false; }
  function edit(c:Category) { if(saving||pendingRename||renameRecoveryBlocked||pendingDelete||deleteRecoveryBlocked)return;showEditor=true;editSnapshot=$state.snapshot(c); editingId=c.id; name=c.name; error=''; notice=''; }
  async function save() {
    if (!db || !functions || !auth?.currentUser || !authorized || saving || renameRecoveryBlocked || pendingDelete || deleteRecoveryBlocked) return;
    if(pendingRename){await submitRename();return;}
    const clean=name.trim();
    if (!clean) { error='Enter a category name.'; return; }
    if (categories.some(c=>c.name.toLowerCase()===clean.toLowerCase()&&c.id!==editingId)) { error='A category with this name already exists.'; return; }
    saving=true; error=''; notice='';
    const actorUid = auth.currentUser.uid;
    try {
      if(editingId){
        const old=editSnapshot;
        if(!old||old.id!==editingId||!old.id||old.productIds.length>400)throw new Error('Refresh and review a category with at most 400 products.');
        const p={uid:actorUid,payload:{requestId:crypto.randomUUID(),categoryId:old.id,stored:old.stored,expectedName:old.name,expectedProductIds:[...old.productIds],name:clean}};
        try{sessionStorage.setItem(renameKey(actorUid),JSON.stringify(p));}catch{renameRecoveryBlocked=true;throw new Error('Rename not sent: browser recovery storage unavailable.');}pendingRename=p;
        await submitRename();return;
      } else {
        const result=await httpsCallable<{name:string},{id:string;created:boolean}>(functions,'createProductCategory')({name:clean});
        if(!result.data.id)throw new Error('Category creation could not be confirmed.');
        notice=result.data.created?'Category added.':'Category already exists; no duplicate was created.';
      }
      reset(); await load();
    } catch(e) { error=e instanceof Error?e.message:'Could not save category.'; }
    finally { saving=false; }
  }
  async function submitRename(){
    if(!functions||!authorized||!pendingRename||pendingDelete||deleteRecoveryBlocked||pendingRename.uid!==auth?.currentUser?.uid){error='Sign in with the account that reviewed this rename.';return;}
    const pending=$state.snapshot(pendingRename);saving=true;error='';notice='';
    try{
      const r=(await httpsCallable<RenamePayload,{id:string;count:number}>(functions,'renameProductCategory')(pending.payload)).data;
      if(!r?.id||r.count!==pending.payload.expectedProductIds.length)throw new Error('Category rename confirmation unavailable.');
      const label=pending.payload.name,stored=pending.payload.stored;sessionStorage.removeItem(renameKey(pending.uid));if(auth?.currentUser?.uid!==pending.uid)return;pendingRename=null;reset();await load();notice=`Category renamed to ${label}. ${r.count} products updated; ${stored?'existing category ID preserved':'legacy category master created'}.`;
    }catch(e){
      const code=(e as {code?:string})?.code;
      if(auth?.currentUser?.uid!==pending.uid)return;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists','functions/resource-exhausted'].includes(code??'')){try{sessionStorage.removeItem(renameKey(pending.uid));pendingRename=null;error=e instanceof Error?e.message:'Rename not applied. Refresh and review.';}catch{error='Unable to clear the recovery marker. Retry the same unchanged request.';}}
      else error='Rename outcome not confirmed. Retry the same unchanged request.';
    }finally{saving=false;}
  }
  async function remove(c:Category) {
    if (!db||!functions||!auth?.currentUser||!authorized||saving||loading||pendingRename||renameRecoveryBlocked||pendingDelete||deleteRecoveryBlocked) return;
    if(!c.stored||c.productCount>0){error='Cannot delete an assigned or legacy category. Reassign products first.';return;}
    const uid=auth.currentUser.uid;saving=true;error='';notice='';
    try{
      const r=(await httpsCallable(functions,'deleteUnusedProductCategory')({action:'preview',categoryId:c.id,expectedName:c.name})).data as {categoryId:string;name:string;version:string;unused:boolean};
      if(auth?.currentUser?.uid!==uid||r.categoryId!==c.id||r.name!==c.name.trim()||r.unused!==true||!r.version)throw Error('Category review unavailable. Refresh.');
      if(!confirm(`Delete unused category “${r.name}”? This cannot be undone.`))return;
      const payload:DeletePayload={action:'delete',categoryId:c.id,expectedName:r.name,version:r.version,requestId:crypto.randomUUID(),confirmed:true};
      try{sessionStorage.setItem(deleteKey(uid),JSON.stringify({uid,payload}));}catch{deleteRecoveryBlocked=true;throw Error('Deletion not sent: browser recovery storage unavailable.');}
      pendingDelete={uid,payload};await submitDelete();
    }catch(e){if(auth?.currentUser?.uid===uid)error=e instanceof Error?e.message:'Could not review category.';}
    finally{saving=false;}
  }
  async function submitDelete(){
    if(!functions||!authorized||!pendingDelete||pendingRename||renameRecoveryBlocked||pendingDelete.uid!==auth?.currentUser?.uid)return;
    const p=$state.snapshot(pendingDelete);saving=true;error='';notice='';
    try{
      const r=(await httpsCallable<DeletePayload,{deleted:boolean;categoryId:string;replayed:boolean}>(functions,'deleteUnusedProductCategory')(p.payload)).data;
      if(!r.deleted||r.categoryId!==p.payload.categoryId)throw Error('Deletion outcome not confirmed.');
      sessionStorage.removeItem(deleteKey(p.uid));if(auth?.currentUser?.uid!==p.uid)return;pendingDelete=null;reset();await load();
      notice=r.replayed?'Previous category deletion confirmed; current catalogue refreshed.':`${p.payload.expectedName} deleted.`;
    }catch(e){
      if(auth?.currentUser?.uid!==p.uid)return;
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists','functions/resource-exhausted'].includes(code??'')){
        try{sessionStorage.removeItem(deleteKey(p.uid));pendingDelete=null;error=e instanceof Error?e.message:'Deletion not applied. Refresh and review.';}catch{error='Unable to clear the recovery marker. Retry the same request.';}
      }else error='Deletion outcome not confirmed. Retry the same saved request.';
    }finally{saving=false;}
  }
  $effect(()=>onEditorLock(showEditor||saving||!!pendingRename||!!pendingDelete));
  const busyRecovery = $derived(!!pendingRename || renameRecoveryBlocked || !!pendingDelete || deleteRecoveryBlocked);
  const filtered=$derived(categories.filter(c=>c.name.toLowerCase().includes(search.trim().toLowerCase())&&(categoryFilter==='all'||(categoryFilter==='used'&&c.productCount>0)||(categoryFilter==='unused'&&c.productCount===0))));
  const currentPage=$derived(Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize))));
  const visibleCategories=$derived(filtered.slice((currentPage-1)*pageSize,currentPage*pageSize));
  const usedCount=$derived(categories.filter(c=>c.productCount>0).length);
  const unusedCount=$derived(categories.length-usedCount);
  function filterCategories(next:typeof categoryFilter){categoryFilter=next;page=1;}
  function openNew(){reset();showEditor=true;}
  if(auth) observeComponentAuth(auth,()=>{const uid=auth?.currentUser?.uid;if(uid){restoreRename(uid);restoreDelete(uid);}else{pendingRename=null;renameRecoveryBlocked=false;pendingDelete=null;deleteRecoveryBlocked=false;editingId=null;editSnapshot=null;name='';}void load();}); else {loading=false;error='Firebase Authentication is not configured.';}
</script>

<div class="category-page">
  <header class="category-header"><div><p class="eyebrow">INVENTORY & SUPPLY</p><h1>Product Category Master</h1><p class="muted">Catalogue categories used in POS and sales reports.</p></div><div class="header-actions"><button type="button" class="secondary-action" onclick={load} disabled={saving||loading||busyRecovery} aria-label="Refresh categories">↻</button><button type="button" class="primary-action" onclick={openNew} disabled={!authorized||loading||saving||busyRecovery}>＋ Add category</button></div></header>
  {#if error}<div class="message error-message" role="alert">{error}</div>{/if}
  {#if renameRecoveryBlocked}<div class="message error-message" role="alert">Saved rename recovery is unavailable. No category changes can be sent from this tab.</div>{/if}
  {#if pendingRename}<div class="message error-message" role="status">Rename awaiting confirmation. Retry the same saved request.</div>{/if}
  {#if pendingDelete}<div class="message error-message" role="status">Category deletion awaiting confirmation. <button type="button" class="secondary-action" onclick={submitDelete} disabled={saving||loading||!authorized||!!pendingRename||renameRecoveryBlocked}>Retry same deletion</button></div>{/if}
  {#if deleteRecoveryBlocked}<div class="message error-message" role="alert">Saved deletion recovery is unavailable. No category changes can be sent from this tab.</div>{/if}
  {#if notice}<div class="message success-message" role="status">{notice}</div>{/if}
  <div class="category-kpis" aria-label="Category filters"><button type="button" class:chosen={categoryFilter==='all'} aria-pressed={categoryFilter==='all'} onclick={()=>filterCategories('all')}><span>All categories</span><b>{categories.length}</b></button><button type="button" class:chosen={categoryFilter==='used'} aria-pressed={categoryFilter==='used'} onclick={()=>filterCategories('used')}><span>Assigned</span><b>{usedCount}</b></button><button type="button" class:chosen={categoryFilter==='unused'} aria-pressed={categoryFilter==='unused'} onclick={()=>filterCategories('unused')}><span>Unassigned</span><b>{unusedCount}</b></button></div>
  <div class="category-layout" class:has-editor={showEditor||!!pendingRename}>
    {#if showEditor||pendingRename}<section class="panel category-editor">
      <div class="section-heading"><span class="section-icon">◇</span><div><h2>{editingId?'Edit category':'Add category'}</h2><p>{editingId?'Renaming updates products assigned to this category.':'Create a reusable product category.'}</p></div></div>
      <label for="category-name">Category name</label><input id="category-name" bind:value={name} disabled={saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked} maxlength="60" placeholder="e.g. Hair Care" onkeydown={e=>{if(e.key==='Enter')save();}} />
      <div class="editor-actions"><button class="secondary-action" onclick={reset} disabled={saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked}>Cancel</button><button class="primary-action" onclick={save} disabled={saving||loading||!authorized||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked}>{saving?'Saving…':pendingRename?'Retry same rename':editingId?'Save changes':'＋ Add category'}</button></div>
      <div class="editor-note"><strong>Safe category deletion</strong><span>A category assigned to products cannot be deleted. Reassign products first to protect your catalogue and reports.</span></div>
    </section>{/if}
    <section class="panel category-list">
      <div class="list-heading"><div><h2>Categories</h2><p>{filtered.length} matching · {categories.length} loaded</p></div></div>
      <input class="category-search" bind:value={search} oninput={()=>page=1} placeholder="Search categories…" aria-label="Search categories" />
      {#if loading}<div class="empty-state">Loading categories…</div>{:else if filtered.length===0}<div class="empty-state">No categories found.</div>{:else}
        <RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={(next)=>page=next} label="categories"/><div class="category-items">{#each visibleCategories as c (c.stored?'stored:'+c.id:'legacy:'+c.name.toLowerCase())}<article class="category-item"><div class="category-symbol">◇</div><div class="category-info"><strong>{c.name}</strong><span>{c.productCount} product{c.productCount===1?'':'s'} assigned</span></div><div class="category-actions"><button onclick={()=>edit(c)} aria-label={`Edit ${c.name}`} disabled={!authorized||saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked}>Edit</button><button class="delete-action" aria-label={`Delete ${c.name}`} onclick={()=>remove(c)} disabled={!authorized||!c.stored||c.productCount>0||saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked} title={c.productCount>0?'Reassign products before deleting':'Delete category'}>Delete</button></div></article>{/each}</div><RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={(next)=>page=next} label="categories"/>
      {/if}
    </section>
  </div>
</div>

<style>
.category-page{max-width:1100px;margin:0 auto;min-width:0}.category-header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:12px}.category-header h1{font:800 27px Manrope,sans-serif;letter-spacing:-.04em;margin:0;color:#20382a}.category-header .muted{margin-top:3px;font-size:11px}.header-actions{display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end;flex:0 0 auto}.category-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin-bottom:12px}.category-kpis button{display:grid;text-align:left;gap:4px;padding:12px;border:1px solid #e0e9e0;background:#fff;border-radius:14px;color:#617268;min-width:0;font-size:11px}.category-kpis button b{font-size:22px;color:#274d36;font-variant-numeric:tabular-nums}.category-kpis button.chosen{border-color:#497b5d;background:#edf5ee}.category-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start}.category-layout.has-editor{grid-template-columns:minmax(250px,.8fr) minmax(0,1.4fr)}.category-editor,.category-list{padding:16px;border-radius:14px;min-width:0}.section-heading,.list-heading{display:flex;align-items:center;gap:10px}.section-heading{margin-bottom:12px}.section-icon,.category-symbol{display:grid;place-items:center;width:34px;height:34px;border-radius:10px;background:#edf4ef;color:#315d45;font-size:19px;flex:0 0 34px}.section-heading h2,.list-heading h2{margin:0;color:#203027;font-size:16px}.section-heading p,.list-heading p{margin:4px 0 0;color:#617268;font-size:11px;line-height:1.45}.category-editor label{display:block;margin-bottom:7px;color:#52645a;font-size:12px;font-weight:700}.category-editor input,.category-search{box-sizing:border-box;width:100%;min-width:0;border:1px solid #dfe7df;border-radius:10px;padding:11px;background:#fff;color:#203027;font:inherit;font-size:14px;min-height:44px}.editor-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px;flex-wrap:wrap}.primary-action,.secondary-action{border:0;border-radius:10px;padding:10px 13px;font-size:12px;font-weight:700;cursor:pointer;min-height:40px;white-space:nowrap}.primary-action{background:#315d45;color:#fff}.secondary-action{background:#eef3ef;color:#315d45}.primary-action:disabled,.secondary-action:disabled,.category-actions button:disabled{opacity:.45;cursor:not-allowed}.editor-note{display:grid;gap:4px;margin-top:14px;padding:10px;border-radius:10px;background:#f5f7f4;color:#65746b;font-size:11px;line-height:1.45}.editor-note strong{color:#315d45}.list-heading{justify-content:space-between;margin-bottom:10px}.category-items{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.has-editor .category-items{grid-template-columns:1fr}.category-item{display:flex;align-items:center;gap:9px;padding:10px;border:1px solid #e5ebe5;border-radius:12px;min-width:0}.category-info{display:grid;gap:4px;min-width:0;flex:1}.category-info strong{color:#203027;font-size:13px;overflow-wrap:anywhere}.category-info span{color:#617268;font-size:11px}.category-actions{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}.category-actions button{border:1px solid #dfe7df;border-radius:8px;padding:7px 9px;background:#fff;color:#315d45;font-size:11px;font-weight:700;min-height:38px}.category-actions .delete-action{color:#a43e2e}.empty-state{padding:30px 10px;text-align:center;color:#617268;font-size:12px}.message{margin:12px 0;padding:11px 13px;border-radius:9px;font-size:12px}.error-message{background:#fff0ed;color:#a43e2e}.success-message{background:#eaf5ee;color:#23633e}
@media(max-width:900px){.category-layout.has-editor{grid-template-columns:minmax(0,1fr)}.category-items{grid-template-columns:minmax(0,1fr)}}
@media(max-width:650px){.category-header{align-items:center;flex-wrap:wrap}.category-header h1{font-size:21px}.category-header .muted{font-size:10px}.category-kpis{gap:6px}.category-kpis button{padding:9px 7px;font-size:10px}.category-kpis button b{font-size:19px}.category-editor,.category-list{padding:11px}.category-kpis button,.category-actions button{min-height:40px}.category-item{padding:8px 6px;gap:8px}.category-actions button{padding:7px}.category-symbol{width:30px;height:30px;flex-basis:30px}}
</style>

