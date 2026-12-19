<script lang="ts">
  import { onMount } from 'svelte';
  import { addDoc, collection, getDocs, serverTimestamp, updateDoc, doc } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type Product = { id:string; sku:string; name:string; status:'active'|'inactive'; retailPrice:number; b2bPrice:number; onlinePrice:number; gstRate:number; unit:string };
  type ComponentLine = { productId:string; quantity:number };
  type Combo = { id:string; sku:string; name:string; description:string; components:ComponentLine[]; retailPrice:number; b2bPrice:number; onlinePrice:number; status:'active'|'inactive' };

  let { products = [], authorized = false }: { products:Product[]; authorized:boolean } = $props();
  let combos = $state<Combo[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let editingId = $state<string|null>(null);
  let showForm = $state(false);
  let search = $state('');
  let form = $state({ sku:'', name:'', description:'', components:[{productId:'',quantity:1}] as ComponentLine[], retailPrice:0, b2bPrice:0, onlinePrice:0 });

  const activeProducts = $derived(products.filter(p => p.status === 'active').sort((a,b)=>a.name.localeCompare(b.name)));
  const filtered = $derived(combos.filter(c => [c.name,c.sku].some(v=>v.toLowerCase().includes(search.trim().toLowerCase()))));
  const componentNames = (combo:Combo) => combo.components.map(line => {
    const p = products.find(item=>item.id===line.productId);
    return (p?.name ?? 'Unavailable product') + ' × ' + line.quantity;
  }).join(' · ');

  async function loadCombos() {
    if (!db || !auth?.currentUser || !authorized) { loading=false; return; }
    loading=true; error='';
    try {
      const snapshot=await getDocs(collection(db,'productCombos'));
      combos=snapshot.docs.map(d=>{
        const v=d.data();
        return { id:d.id, sku:String(v.sku??''), name:String(v.name??''), description:String(v.description??''),
          components:Array.isArray(v.components)?v.components.map((x:any)=>({productId:String(x.productId??''),quantity:Number(x.quantity??0)})):[],
          retailPrice:Number(v.retailPrice??0), b2bPrice:Number(v.b2bPrice??0), onlinePrice:Number(v.onlinePrice??0),
          status:v.status==='inactive'?'inactive':'active' } satisfies Combo;
      }).sort((a,b)=>a.name.localeCompare(b.name));
    } catch(e) { error=e instanceof Error?e.message:'Unable to load combo products.'; }
    finally { loading=false; }
  }

  function resetForm() {
    editingId=null;
    form={sku:'',name:'',description:'',components:[{productId:'',quantity:1}],retailPrice:0,b2bPrice:0,onlinePrice:0};
    showForm=true; error=''; notice='';
  }
  function editCombo(combo:Combo) {
    editingId=combo.id;
    form={sku:combo.sku,name:combo.name,description:combo.description,
      components:combo.components.map(line=>({...line})),retailPrice:combo.retailPrice,b2bPrice:combo.b2bPrice,onlinePrice:combo.onlinePrice};
    showForm=true; error=''; notice='';
  }
  function addComponent() { form.components=[...form.components,{productId:'',quantity:1}]; }
  function removeComponent(index:number) { if(form.components.length>1) form.components=form.components.filter((_,i)=>i!==index); }

  async function saveCombo() {
    error=''; notice='';
    if(!db||!auth?.currentUser||!authorized) { error='An active inventory leadership account is required.'; return; }
    const sku=form.sku.trim().toUpperCase();
    const name=form.name.trim();
    const components=form.components.map(line=>({productId:line.productId,quantity:Number(line.quantity)}));
    if(!sku||!name) { error='Combo SKU and name are required.'; return; }
    if(components.length<2||components.some(line=>!line.productId||!Number.isInteger(line.quantity)||line.quantity<1||line.quantity>999)) { error='Add at least two valid products and enter whole-number quantities.'; return; }
    if(new Set(components.map(line=>line.productId)).size!==components.length) { error='A product can appear only once. Increase its quantity instead.'; return; }
    if(components.some(line=>!activeProducts.some(p=>p.id===line.productId))) { error='All combo components must be active products.'; return; }
    if([form.retailPrice,form.b2bPrice,form.onlinePrice].some(v=>!Number.isFinite(Number(v))||Number(v)<0)) { error='Enter valid non-negative prices.'; return; }
    if(Number(form.retailPrice)<=0) { error='A positive Store / Retail combo price is required.'; return; }
    if(combos.some(c=>c.sku.toLowerCase()===sku.toLowerCase()&&c.id!==editingId)) { error='This combo SKU already exists.'; return; }
    saving=true;
    try {
      const payload={sku,name,description:form.description.trim().slice(0,500),components,
        retailPrice:Number(form.retailPrice),b2bPrice:Number(form.b2bPrice),onlinePrice:Number(form.onlinePrice),
        status:'active',updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid};
      if(editingId) await updateDoc(doc(db,'productCombos',editingId),payload);
      else await addDoc(collection(db,'productCombos'),{...payload,createdAt:serverTimestamp(),createdBy:auth.currentUser.uid});
      showForm=false; notice=editingId?'Combo updated.':'Combo created.';
      await loadCombos();
    } catch(e) { error=e instanceof Error?e.message:'Unable to save combo.'; }
    finally { saving=false; }
  }
  async function toggleStatus(combo:Combo) {
    if(!db||!auth?.currentUser||!authorized)return;
    error='';notice='';
    try {
      await updateDoc(doc(db,'productCombos',combo.id),{status:combo.status==='active'?'inactive':'active',updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
      notice=combo.name+(combo.status==='active'?' deactivated.':' activated.');
      await loadCombos();
    } catch(e) { error=e instanceof Error?e.message:'Unable to update combo.'; }
  }
  onMount(()=>{void loadCombos();});
</script>

<section class="combo-page">
  <div class="combo-heading"><div><p class="eyebrow">PRODUCT CATALOGUE</p><h2>Combo Builder</h2><p>Create priced bundles from existing products. Components remain the inventory source.</p></div><button class="combo-primary" onclick={resetForm} disabled={!authorized}>＋ Create combo</button></div>
  {#if error}<div class="combo-message combo-error">{error}</div>{/if}
  {#if notice}<div class="combo-message combo-success">{notice}</div>{/if}
  <div class="combo-summary"><div><small>Total combos</small><strong>{combos.length}</strong></div><div><small>Active combos</small><strong>{combos.filter(c=>c.status==='active').length}</strong></div><div><small>Available components</small><strong>{activeProducts.length}</strong></div></div>
  {#if showForm}
    <section class="combo-form">
      <div class="combo-form-title"><div><h3>{editingId?'Edit combo':'Create combo'}</h3><p>Choose at least two existing products and set your selling prices.</p></div><button class="combo-link" onclick={()=>showForm=false}>Close</button></div>
      <div class="combo-fields">
        <label>Combo SKU<input bind:value={form.sku} placeholder="e.g. COMBO-001"/></label>
        <label>Combo name<input bind:value={form.name} placeholder="e.g. Hair Care Combo"/></label>
        <label class="wide">Description<input bind:value={form.description} maxlength="500" placeholder="Optional customer-facing description"/></label>
      </div>
      <h4>Products in this combo</h4>
      {#each form.components as line,i}
        <div class="combo-component-row">
          <select bind:value={line.productId}><option value="">Select product</option>{#each activeProducts as product}<option value={product.id}>{product.name} · {product.sku}</option>{/each}</select>
          <label>Qty<input type="number" min="1" max="999" step="1" bind:value={line.quantity}/></label>
          <button class="combo-remove" onclick={()=>removeComponent(i)} disabled={form.components.length<=1}>Remove</button>
        </div>
      {/each}
      <button class="combo-link" onclick={addComponent}>＋ Add another product</button>
      <h4>Combo selling prices</h4>
      <div class="combo-fields combo-prices">
        <label>Store / Retail price (₹) *<input type="number" min="0.01" step="0.01" bind:value={form.retailPrice}/></label>
        <label>B2B price (₹)<input type="number" min="0" step="0.01" bind:value={form.b2bPrice}/></label>
        <label>Online price (₹)<input type="number" min="0" step="0.01" bind:value={form.onlinePrice}/></label>
      </div>
      <div class="combo-actions"><button class="combo-secondary" onclick={()=>showForm=false}>Cancel</button><button class="combo-primary" onclick={saveCombo} disabled={saving}>{saving?'Saving…':editingId?'Save changes':'Create combo'}</button></div>
    </section>
  {/if}
  <div class="combo-toolbar"><input bind:value={search} placeholder="Search combo name or SKU…"/><button class="combo-secondary" onclick={loadCombos}>Refresh</button></div>
  {#if loading}<p class="combo-empty">Loading combos…</p>
  {:else if filtered.length===0}<p class="combo-empty">No combos created yet. Create your first combo above.</p>
  {:else}
    <div class="combo-list">
      {#each filtered as combo (combo.id)}
        <article class="combo-card">
          <div class="combo-card-top"><div><small>{combo.sku}</small><h3>{combo.name}</h3></div><span class:inactive={combo.status==='inactive'} class="combo-status">{combo.status}</span></div>
          <p>{componentNames(combo)}</p>
          <div class="combo-price-row"><span>Store <b>₹{combo.retailPrice.toFixed(2)}</b></span><span>B2B <b>₹{combo.b2bPrice.toFixed(2)}</b></span><span>Online <b>₹{combo.onlinePrice.toFixed(2)}</b></span></div>
          <div class="combo-card-actions"><button onclick={()=>editCombo(combo)}>Edit</button><button onclick={()=>toggleStatus(combo)}>{combo.status==='active'?'Deactivate':'Activate'}</button></div>
        </article>
      {/each}
    </div>
  {/if}
  <p class="combo-inventory-note"><strong>Inventory rule:</strong> A combo has no standalone stock. Its component products must be deducted from the Store warehouse when a combo is sold. Warehouse allocation and checkout enforcement are handled by the sales workflows.</p>
</section>

<style>
  .combo-page{display:grid;gap:16px}.combo-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}.combo-heading h2{margin:2px 0 4px;font-size:22px}.combo-heading p{margin:0;color:var(--muted);font-size:12px}.combo-primary,.combo-secondary{border:0;border-radius:8px;padding:10px 14px;font-size:12px;font-weight:700;cursor:pointer}.combo-primary{background:#315d45;color:white}.combo-primary:disabled{opacity:.45;cursor:not-allowed}.combo-secondary{background:#eef3ef;color:#315d45}.combo-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.combo-summary>div,.combo-card,.combo-form{background:white;border:1px solid var(--line);border-radius:12px;padding:14px}.combo-summary small,.combo-summary strong{display:block}.combo-summary small{color:var(--muted);font-size:11px}.combo-summary strong{font-size:22px;margin-top:4px}.combo-message{padding:10px 12px;border-radius:8px;font-size:12px}.combo-error{background:#fff0ed;color:#a43e2e}.combo-success{background:#eaf5ee;color:#23633e}.combo-form{display:grid;gap:14px}.combo-form-title,.combo-card-top,.combo-actions,.combo-card-actions,.combo-toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px}.combo-form-title h3,.combo-card h3{margin:0;font-size:15px}.combo-form-title p,.combo-card p{margin:4px 0 0;color:var(--muted);font-size:12px}.combo-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.combo-fields label,.combo-component-row label{display:grid;gap:5px;font-size:11px;font-weight:650;color:var(--muted)}.combo-fields input,.combo-component-row input,.combo-component-row select,.combo-toolbar input{width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:7px;padding:10px;background:white;color:var(--ink);font:inherit}.combo-fields .wide{grid-column:1/-1}.combo-form h4{margin:4px 0 -6px;font-size:12px}.combo-component-row{display:grid;grid-template-columns:minmax(0,1fr) 90px 72px;gap:9px;align-items:end}.combo-component-row select{min-width:0;border:1px solid var(--line);border-radius:7px;padding:10px;background:white;color:var(--ink)}.combo-remove,.combo-link,.combo-card-actions button{border:0;background:transparent;color:#315d45;font-size:11px;font-weight:700;cursor:pointer;padding:8px}.combo-remove{color:#a43e2e}.combo-remove:disabled{opacity:.35}.combo-prices{grid-template-columns:repeat(3,minmax(0,1fr))}.combo-toolbar input{max-width:360px}.combo-empty{padding:24px;text-align:center;color:var(--muted);font-size:12px}.combo-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.combo-card-top small{font-size:10px;color:var(--muted)}.combo-card p{min-height:32px}.combo-status{border-radius:20px;background:#eaf5ee;color:#23633e;padding:4px 8px;font-size:10px}.combo-status.inactive{background:#f1f1f1;color:#666}.combo-price-row{display:flex;gap:12px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--line);font-size:11px;color:var(--muted)}.combo-price-row b{display:block;color:var(--ink);font-size:13px;margin-top:3px}.combo-card-actions{justify-content:flex-end;margin-top:8px}.combo-inventory-note{margin:0;padding:12px;border-radius:8px;background:#f7f8f5;color:var(--muted);font-size:11px;line-height:1.5}.combo-inventory-note strong{color:var(--ink)}@media(max-width:700px){.combo-heading{align-items:flex-start;flex-direction:column}.combo-list{grid-template-columns:1fr}.combo-fields,.combo-prices{grid-template-columns:1fr}.combo-component-row{grid-template-columns:minmax(0,1fr) 70px 60px}.combo-summary strong{font-size:18px}}
</style>
