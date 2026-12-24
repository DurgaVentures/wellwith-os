<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';

  type Category = { id: string; name: string; productCount: number; productIds:string[]; stored:boolean };
  let categories = $state<Category[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let name = $state('');
  let editingId = $state<string | null>(null);
  let search = $state('');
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
  function reset() { if(pendingRename||renameRecoveryBlocked||pendingDelete||deleteRecoveryBlocked)return; name=''; editingId=null;editSnapshot=null; error=''; }
  function edit(c:Category) { if(saving||pendingRename||renameRecoveryBlocked||pendingDelete||deleteRecoveryBlocked)return;editSnapshot=$state.snapshot(c); editingId=c.id; name=c.name; error=''; notice=''; }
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
  const filtered=$derived(categories.filter(c=>c.name.toLowerCase().includes(search.trim().toLowerCase())));
  if(auth) observeComponentAuth(auth,()=>{const uid=auth?.currentUser?.uid;if(uid){restoreRename(uid);restoreDelete(uid);}else{pendingRename=null;renameRecoveryBlocked=false;pendingDelete=null;deleteRecoveryBlocked=false;editingId=null;editSnapshot=null;name='';}void load();}); else {loading=false;error='Firebase Authentication is not configured.';}
</script>

<div class="category-page">
  <div class="page-heading"><div><p class="eyebrow">INVENTORY & SUPPLY</p><h1>Product Category Master</h1><p class="muted">Manage the categories used across Product Master, POS and sales reports.</p></div></div>
  {#if error}<div class="message error-message" role="alert">{error}</div>{/if}
  {#if renameRecoveryBlocked}<div class="message error-message" role="alert">Saved rename recovery is unavailable. No category changes can be sent from this tab.</div>{/if}
  {#if pendingRename}<div class="message error-message" role="status">Rename awaiting confirmation. Retry the same saved request.</div>{/if}
  {#if pendingDelete}<div class="message error-message" role="status">Category deletion awaiting confirmation. <button type="button" class="secondary-action" onclick={submitDelete} disabled={saving||loading||!authorized||!!pendingRename||renameRecoveryBlocked}>Retry same deletion</button></div>{/if}
  {#if deleteRecoveryBlocked}<div class="message error-message" role="alert">Saved deletion recovery is unavailable. No category changes can be sent from this tab.</div>{/if}
  {#if notice}<div class="message success-message" role="status">{notice}</div>{/if}
  <div class="category-layout">
    <section class="panel category-editor">
      <div class="section-heading"><span class="section-icon">◇</span><div><h2>{editingId?'Edit category':'Add category'}</h2><p>{editingId?'Renaming updates products assigned to this category.':'Create a reusable product category.'}</p></div></div>
      <label for="category-name">Category name</label><input id="category-name" bind:value={name} disabled={saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked} maxlength="60" placeholder="e.g. Hair Care" onkeydown={e=>{if(e.key==='Enter')save();}} />
      <div class="editor-actions">{#if editingId}<button class="secondary-action" onclick={reset} disabled={saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked}>Cancel</button>{/if}<button class="primary-action" onclick={save} disabled={saving||loading||!authorized||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked}>{saving?'Saving…':pendingRename?'Retry same rename':editingId?'Save changes':'＋ Add category'}</button></div>
      <div class="editor-note"><strong>Safe category deletion</strong><span>A category assigned to products cannot be deleted. Reassign products first to protect your catalogue and reports.</span></div>
    </section>
    <section class="panel category-list">
      <div class="list-heading"><div><h2>Categories</h2><p>{categories.length} categories in your catalogue</p></div><button class="secondary-action" onclick={load} disabled={saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked}>Refresh</button></div>
      <input class="category-search" bind:value={search} placeholder="Search categories…" />
      {#if loading}<div class="empty-state">Loading categories…</div>{:else if filtered.length===0}<div class="empty-state">No categories found.</div>{:else}
        <div class="category-items">{#each filtered as c (c.stored?'stored:'+c.id:'legacy:'+c.name.toLowerCase())}<article class="category-item"><div class="category-symbol">◇</div><div class="category-info"><strong>{c.name}</strong><span>{c.productCount} product{c.productCount===1?'':'s'} assigned</span></div><div class="category-actions"><button onclick={()=>edit(c)} disabled={saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked}>Edit</button><button class="delete-action" onclick={()=>remove(c)} disabled={!c.stored||c.productCount>0||saving||!!pendingRename||renameRecoveryBlocked||!!pendingDelete||deleteRecoveryBlocked} title={c.productCount>0?'Reassign products before deleting':'Delete category'}>Delete</button></div></article>{/each}</div>
      {/if}
    </section>
  </div>
</div>

<style>
.category-page{max-width:1100px;margin:0 auto}.category-layout{display:grid;grid-template-columns:minmax(260px,.8fr) minmax(0,1.5fr);gap:16px;align-items:start}.category-editor,.category-list{padding:20px}.section-heading,.list-heading{display:flex;align-items:center;gap:12px}.section-heading{margin-bottom:20px}.section-icon,.category-symbol{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;background:#edf4ef;color:#315d45;font-size:20px;flex:0 0 40px}.section-heading h2,.list-heading h2{margin:0;color:#203027;font-size:16px}.section-heading p,.list-heading p{margin:4px 0 0;color:var(--muted);font-size:11px;line-height:1.5}.category-editor label{display:block;margin-bottom:7px;color:#52645a;font-size:12px;font-weight:700}.category-editor input,.category-search{box-sizing:border-box;width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;padding:12px;background:#fff;color:#203027;font:inherit;font-size:13px}.editor-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}.primary-action,.secondary-action{border:0;border-radius:9px;padding:11px 15px;font-size:12px;font-weight:700;cursor:pointer}.primary-action{background:#315d45;color:#fff}.secondary-action{background:#eef3ef;color:#315d45}.primary-action:disabled,.category-actions button:disabled{opacity:.45;cursor:not-allowed}.editor-note{display:grid;gap:5px;margin-top:22px;padding:13px;border-radius:10px;background:#f5f7f4;color:#65746b;font-size:11px;line-height:1.5}.editor-note strong{color:#315d45}.list-heading{justify-content:space-between;margin-bottom:14px}.category-search{margin-bottom:12px}.category-items{display:grid}.category-item{display:flex;align-items:center;gap:11px;padding:13px 0;border-bottom:1px solid #edf0ed}.category-item:last-child{border-bottom:0}.category-info{display:grid;gap:4px;min-width:0;flex:1}.category-info strong{color:#203027;font-size:13px;overflow-wrap:anywhere}.category-info span{color:var(--muted);font-size:11px}.category-actions{display:flex;gap:8px}.category-actions button{border:1px solid var(--line);border-radius:8px;padding:8px 10px;background:#fff;color:#315d45;font-size:11px;font-weight:700}.category-actions .delete-action{color:#a43e2e}.empty-state{padding:30px 10px;text-align:center;color:var(--muted);font-size:12px}.message{margin:12px 0;padding:11px 13px;border-radius:9px;font-size:12px}.error-message{background:#fff0ed;color:#a43e2e}.success-message{background:#eaf5ee;color:#23633e}
@media(max-width:700px){.category-layout{grid-template-columns:1fr;gap:12px}.category-editor,.category-list{padding:15px}.category-item{gap:9px}.category-actions{gap:5px}.category-actions button{padding:8px}.category-editor .primary-action{min-height:42px}}
</style>