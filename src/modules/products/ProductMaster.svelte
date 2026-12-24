<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import {
    collection, getDoc, getDocs, doc
  } from 'firebase/firestore';
  import { auth, db, hasConfig, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';

  type Product = {
    id: string;
    sku: string;
    name: string;
    category: string;
    subcategory: string;
    hsnCode: string;
    barcode: string;
    description: string;
    imageUrl: string;
    gstRate: number;
    unit: string;
    retailPrice: number;
    b2bPrice: number;
    onlinePrice: number;
    minimumOnlinePrice: number;
    isFeatured: boolean;
    purchaseCost: number;
    batchTracking: boolean;
    expiryTracking: boolean;
    reorderLevel: number;
    piecesPerPack: number;
    piecePrice: number;
    status: 'active' | 'inactive';
    healthConcernTags: string[];
    updatedAtVersion:string|null;
  };

  let products = $state<Product[]>([]);
  let managedCategories = $state<string[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let search = $state('');
  let categoryFilter = $state('all');
  let showForm = $state(false);
  let editingId = $state<string | null>(null);
  let editExpectedVersion=$state<string|null>(null);
  type ProductSave={uid:string;payload:{productId:string|null;expectedVersion:string|null;requestId:string;product:Record<string,unknown>}};
  let pendingProduct=$state<ProductSave|null>(null);
  let recoveryBlocked=$state(false);
  const productKey=(uid:string)=>'wellwith-product-save-v1:'+uid;
  function restoreProduct(uid:string){pendingProduct=null;recoveryBlocked=false;showForm=false;
    try{const raw=sessionStorage.getItem(productKey(uid));if(!raw)return;const p=JSON.parse(raw) as ProductSave;
      if(p?.uid!==uid||!p.payload||typeof p.payload.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.payload.requestId)||(p.payload.productId!==null&&typeof p.payload.productId!=='string')||(p.payload.expectedVersion!==null&&typeof p.payload.expectedVersion!=='string')||!p.payload.product||typeof p.payload.product!=='object'||typeof p.payload.product.sku!=='string'||typeof p.payload.product.name!=='string')throw new Error('Unrecognized product recovery marker');
      pendingProduct=p;
    }catch{recoveryBlocked=true;}
  }
  function clearProduct(uid:string){sessionStorage.removeItem(productKey(uid));pendingProduct=null;}
  let authorized = $state(false);
  let statusSaving=$state<string|null>(null);
  let customCategory = $state('');
  let useCustomCategory = $state(false);
  const standardCategories = ['Juice & Pulp', 'Oils', 'Capsules', 'Gummies', 'Tea & Infusions', 'Foods & Spreads', 'Dried Fruits & Berries', 'Powders', 'Grains & Rice', 'Other'];

  const blank = () => ({
    sku: '', name: '', category: 'Juice & Pulp', subcategory: '', hsnCode: '', barcode: '', description: '', imageUrl: '', healthConcernTags: [] as string[],
    gstRate: 5, unit: 'pcs', purchaseCost: 0, retailPrice: 0, b2bPrice: 0, onlinePrice: 0, minimumOnlinePrice: 0, isFeatured: false,
    batchTracking: true, expiryTracking: false, reorderLevel: 0, piecesPerPack: 0, piecePrice: 0
  });
  let form = $state(blank());

  const categories = $derived(
    [...new Set([...standardCategories, ...managedCategories, ...products.map((p) => p.category).filter(Boolean)])].sort()
  );
  const filtered = $derived(products.filter((p) => {
    const term = search.trim().toLowerCase();
    const matches = !term || [p.name, p.sku, p.category, p.hsnCode].some(v => v.toLowerCase().includes(term));
    return matches && (categoryFilter === 'all' || p.category === categoryFilter);
  }));

  async function loadProducts() {
    error = '';
    if(pendingProduct&&pendingProduct.uid!==auth?.currentUser?.uid)pendingProduct=null;
    if (!db || !auth?.currentUser) {
      loading = false;
      error = 'Sign in with an active Owner, Manager or Inventory Manager account to load products.';
      return;
    }
    try {
      const own = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (!own.exists() || !canAccessModule(own.data().role, 'products') || own.data().status !== 'active') {
        authorized = false;
        throw new Error('Your assigned role does not have access to Product Master.');
      }
      authorized = true;
      const [snapshot, categorySnapshot] = await Promise.all([getDocs(collection(db, 'products')), getDocs(collection(db, 'productCategories'))]);
      managedCategories = categorySnapshot.docs.map(d => String(d.data().name ?? '')).filter(Boolean);
      products = snapshot.docs.map(d => {
        const v = d.data();
        return {
          id: d.id,
          sku: String(v.sku ?? ''),
          name: String(v.name ?? ''),
          category: String(v.category ?? 'General'),
          subcategory: String(v.subcategory ?? ''),
          hsnCode: String(v.hsnCode ?? ''),
          barcode: String(v.barcode ?? ''),
          description: String(v.description ?? ''),
          imageUrl: String(v.imageUrl ?? ''),
          gstRate: Number(v.gstRate ?? 0),
          unit: String(v.unit ?? 'pcs'),
          retailPrice: Number(v.retailPrice ?? 0),
          b2bPrice: Number(v.b2bPrice ?? 0),
          onlinePrice: Number(v.onlinePrice ?? 0),
          minimumOnlinePrice: Number(v.minimumOnlinePrice ?? 0),
          isFeatured: v.isFeatured === true,
          piecesPerPack: Number(v.piecesPerPack ?? 0), piecePrice: Number(v.piecePrice ?? 0),
          purchaseCost: Number(v.purchaseCost ?? 0),
          batchTracking: v.batchTracking !== false,
          expiryTracking: v.expiryTracking === true,
          reorderLevel: Number(v.reorderLevel ?? 0),
          status: v.status === 'inactive' ? 'inactive' : 'active',
          healthConcernTags: Array.isArray(v.healthConcernTags) ? v.healthConcernTags.map(String) : [],updatedAtVersion:v.updatedAt==null?null:Number.isSafeInteger(v.updatedAt.seconds)&&Number.isInteger(v.updatedAt.nanoseconds)?String(v.updatedAt.seconds)+':'+String(v.updatedAt.nanoseconds):'invalid'
        } satisfies Product;
      }).sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to load products.';
    } finally {
      loading = false;
    }
  }

  function openCreate() {
    if(pendingProduct||recoveryBlocked){error='Retry or review the previous unconfirmed product save first.';return;}
    editingId = null;editExpectedVersion=null;
    form = blank();
    customCategory = '';
    useCustomCategory = false;
    notice = '';
    error = '';
    showForm = true;
  }

  function openEdit(product: Product) {
    if(pendingProduct||recoveryBlocked){error='Retry or review the previous unconfirmed product save first.';return;}
    editingId = product.id;editExpectedVersion=product.updatedAtVersion;
    form = {
      sku: product.sku, name: product.name, category: product.category, subcategory: product.subcategory,
      hsnCode: product.hsnCode, barcode: product.barcode, description: product.description, imageUrl: product.imageUrl,
      gstRate: product.gstRate, unit: product.unit, purchaseCost: product.purchaseCost,
      retailPrice: product.retailPrice, b2bPrice: product.b2bPrice,
      onlinePrice: product.onlinePrice, minimumOnlinePrice: product.minimumOnlinePrice ?? 0, isFeatured: product.isFeatured, batchTracking: product.batchTracking,
      expiryTracking: product.expiryTracking, reorderLevel: product.reorderLevel,
      piecesPerPack: product.piecesPerPack ?? 0, piecePrice: product.piecePrice ?? 0, healthConcernTags: product.healthConcernTags ?? []
    };
    customCategory = '';
    useCustomCategory = false;
    notice = '';
    error = '';
    showForm = true;
  }

  async function saveProduct(){
    error='';notice='';
    if(!functions||!auth?.currentUser||!authorized||saving||recoveryBlocked)return;
    if(pendingProduct){await submitPendingProduct();return;}
    const selectedCategory=useCustomCategory?customCategory.trim():form.category.trim(),operator=auth.currentUser.uid;
    if(!form.sku.trim()||!form.name.trim()||!selectedCategory){error='SKU, product name and category are required.';return;}
    if([form.gstRate,form.purchaseCost,form.retailPrice,form.b2bPrice,form.onlinePrice,form.minimumOnlinePrice,form.reorderLevel,form.piecesPerPack,form.piecePrice].some(v=>!Number.isFinite(v)||v<0)){error='Tax rate and prices must be valid non-negative numbers.';return;}
    if((Number(form.piecesPerPack)>0&&(!Number.isInteger(Number(form.piecesPerPack))||Number(form.piecePrice)<=0))||(Number(form.piecesPerPack)===0&&Number(form.piecePrice)>0)){error='Set a whole-number pieces-per-pack value and a positive piece price, or leave both as zero.';return;}
    if(products.some(p=>p.sku.toLowerCase()===form.sku.trim().toLowerCase()&&p.id!==editingId)){error='This SKU already exists. Use a unique SKU.';return;}
    const product={sku:form.sku.trim(),name:form.name.trim(),category:selectedCategory,subcategory:form.subcategory.trim(),hsnCode:form.hsnCode.trim(),barcode:form.barcode.trim(),description:form.description.trim(),imageUrl:form.imageUrl.trim(),gstRate:Number(form.gstRate),unit:form.unit.trim()||'pcs',retailPrice:Number(form.retailPrice),b2bPrice:Number(form.b2bPrice),onlinePrice:Number(form.onlinePrice),minimumOnlinePrice:Number(form.minimumOnlinePrice),isFeatured:Boolean(form.isFeatured),piecesPerPack:Number(form.piecesPerPack),piecePrice:Number(form.piecePrice),purchaseCost:Number(form.purchaseCost),batchTracking:Boolean(form.batchTracking),expiryTracking:Boolean(form.expiryTracking),reorderLevel:Number(form.reorderLevel),healthConcernTags:Array.isArray(form.healthConcernTags)?form.healthConcernTags:[]};
    const p:ProductSave={uid:operator,payload:{productId:editingId,expectedVersion:editExpectedVersion,requestId:crypto.randomUUID(),product}};
    try{sessionStorage.setItem(productKey(p.uid),JSON.stringify(p));pendingProduct=p;}catch{recoveryBlocked=true;error='Product save not sent: browser recovery storage is unavailable.';return;}
    await submitPendingProduct();
  }
  async function submitPendingProduct(){
    const p=pendingProduct;
    if(!p||saving||!functions||!auth?.currentUser||auth.currentUser.uid!==p.uid||!authorized)return;
    saving=true;error='';notice='';
    try{
      const result=await httpsCallable<ProductSave['payload'],{saved:boolean;id:string}>(functions,'saveProductMaster')($state.snapshot(p.payload));
      if(!result.data.saved||!result.data.id)throw new Error('Product save not confirmed.');
      clearProduct(p.uid);if(auth?.currentUser?.uid!==p.uid)return;
      notice=p.payload.productId?'Product updated.':'Product created.';showForm=false;await loadProducts();
    }catch(e){
      const code=String((e as {code?:string})?.code??'');
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found'].includes(code)&&pendingProduct){
        try{clearProduct(p.uid);error=e instanceof Error?e.message:'Product save rejected. Refresh and review.';}catch{error='Unable to clear recovery marker. Retry the same save.';}
      }else{error='Product save outcome not confirmed. Retry the exact saved request, including after reloading this tab.';}
    }finally{saving=false;}
  }

  async function toggleStatus(product: Product) {
    if(!functions||!auth?.currentUser||!authorized||statusSaving||pendingProduct||recoveryBlocked)return;
    const status=product.status==='active'?'inactive':'active';
    statusSaving=product.id;error='';notice='';
    try{
      const result=await httpsCallable<{productId:string;status:'active'|'inactive'},{saved:boolean}>(functions,'setProductStatus')({productId:product.id,status});
      if(!result.data.saved)throw new Error('Product status update not confirmed.');
      await loadProducts();notice=product.name+' marked '+status+'.';
    }catch(e){error=e instanceof Error?e.message:'Could not update product status.';}
    finally{statusSaving=null;}
  }

  if (auth) {
    observeComponentAuth(auth, () => {
      const uid=auth?.currentUser?.uid;if(uid)restoreProduct(uid);else{pendingProduct=null;recoveryBlocked=false;showForm=false;}
      loading = true;
      void loadProducts();
    });
  } else {
    loading = false;
    error = 'Firebase Authentication is not configured.';
  }
</script>

<div class="page-heading product-heading">
  <div>
    <p class="eyebrow">INVENTORY & SUPPLY</p>
    <h1>Product Master</h1>
    <p class="muted">Maintain product identity, tax, purchase cost, channel pricing and stock controls.</p>
  </div>
  <button class="primary-action" onclick={openCreate} disabled={!authorized && !loading}>＋ Add product</button>
</div>

<div class="product-summary">
  <div><span>Total products</span><strong>{products.length}</strong></div>
  <div><span>Active</span><strong>{products.filter(p => p.status === 'active').length}</strong></div>
  <div><span>Inactive</span><strong>{products.filter(p => p.status === 'inactive').length}</strong></div>
</div>

{#if error}<div class="message error-message">{error}</div>{/if}
{#if notice}<div class="message success-message">{notice}</div>{/if}
{#if recoveryBlocked}<div class="message error-message">Product recovery is unavailable. Review the catalogue before initiating another save.</div>{/if}
{#if pendingProduct}<div class="message error-message">Product save awaiting confirmation: {String(pendingProduct.payload.product.sku)}. <button class="primary-action" onclick={submitPendingProduct} disabled={saving||loading||!authorized}>Retry same product save</button></div>{/if}

{#if showForm}
  <div class="product-form-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget&&!pendingProduct&&!saving) showForm = false; }}>
  <section class="panel product-form-panel" role="dialog" aria-modal="true" aria-labelledby="product-form-title">
    <div class="panel-title"><div><p class="form-kicker">PRODUCT CATALOGUE</p><h2 id="product-form-title">{editingId ? 'Edit product' : 'Add new product'}</h2><p>Update product details, pricing and inventory settings.</p></div><button class="text-button" onclick={() => showForm = false} disabled={saving||!!pendingProduct}>Close</button></div>
    <div class="form-section"><div class="form-section-heading"><span class="section-number">01</span><div><h3>Product details</h3><p>Identity, category and tax information</p></div></div><div class="product-form-grid">
      <label><span>SKU *</span><input bind:value={form.sku} disabled={saving||!!pendingProduct} placeholder="e.g. WWSB300" /></label>
      <label><span>Product name *</span><input bind:value={form.name} disabled={saving||!!pendingProduct} placeholder="Product name" /></label>
      <label><span>Category *</span><select bind:value={form.category} disabled={saving||!!pendingProduct} onchange={() => { useCustomCategory = form.category === '__custom__'; }}><option value="Juice & Pulp">Juice & Pulp</option><option value="Oils">Oils</option><option value="Capsules">Capsules</option><option value="Gummies">Gummies</option><option value="Tea & Infusions">Tea & Infusions</option><option value="Foods & Spreads">Foods & Spreads</option><option value="Dried Fruits & Berries">Dried Fruits & Berries</option><option value="Powders">Powders</option><option value="Grains & Rice">Grains & Rice</option><option value="Other">Other</option>{#each categories.filter(c => !standardCategories.includes(c)) as category}<option value={category}>{category}</option>{/each}<option value="__custom__">＋ Add new category</option></select></label>
      {#if useCustomCategory}<label><span>New category name *</span><input bind:value={customCategory} disabled={saving||!!pendingProduct} placeholder="Enter a consistent category name" /></label>{/if}
      <label><span>Subcategory</span><input bind:value={form.subcategory} disabled={saving||!!pendingProduct} placeholder="e.g. 300 ml bottle, Herbal tea" /></label>
      <label><span>Barcode</span><input bind:value={form.barcode} disabled={saving||!!pendingProduct} placeholder="Barcode / EAN" /></label>
      <label><span>HSN code</span><input bind:value={form.hsnCode} disabled={saving||!!pendingProduct} placeholder="HSN/SAC" /></label>
      <label><span>GST rate (%)</span><input type="number" min="0" step="0.01" bind:value={form.gstRate} disabled={saving||!!pendingProduct} /></label>
      <label><span>Unit</span><input bind:value={form.unit} disabled={saving||!!pendingProduct} placeholder="pcs, bottle, box" /></label>
      <label><span>Product image URL</span><input type="url" bind:value={form.imageUrl} disabled={saving||!!pendingProduct} placeholder="https://…" /></label>
      <label><span>Description</span><input bind:value={form.description} disabled={saving||!!pendingProduct} placeholder="Short product description" /></label>
    </div></div>
    <div class="form-section"><div class="form-section-heading"><span class="section-number">02</span><div><h3>Pricing</h3><p>Purchase cost and channel selling prices</p></div></div>
    <div class="product-form-grid price-grid">
      <label><span>Purchase cost</span><input type="number" min="0" step="0.01" bind:value={form.purchaseCost} disabled={saving||!!pendingProduct} /></label>
      <label><span>Retail / Store</span><input type="number" min="0" step="0.01" bind:value={form.retailPrice} disabled={saving||!!pendingProduct} /></label>
      <label><span>B2B</span><input type="number" min="0" step="0.01" bind:value={form.b2bPrice} disabled={saving||!!pendingProduct} /></label>
      <label><span>Online / D2C selling price</span><input type="number" min="0" step="0.01" bind:value={form.onlinePrice} disabled={saving||!!pendingProduct} /></label>
      <label><span>Minimum online selling price (₹)</span><input type="number" min="0" step="0.01" bind:value={form.minimumOnlinePrice} disabled={saving||!!pendingProduct} /><small>Leave 0 for no minimum. Online orders cannot be priced below this amount.</small></label>
      <label class="toggle-field"><span><input type="checkbox" bind:checked={form.isFeatured} disabled={saving||!!pendingProduct} /> Show in customer store Popular products</span></label>
    </div>
    <h4 class="price-section-title">Individual piece selling (optional)</h4>
    <div class="product-form-grid price-grid">
      <label><span>Pieces in one pack (0 = disabled)</span><input type="number" min="0" step="1" bind:value={form.piecesPerPack} disabled={saving||!!pendingProduct} /></label>
      <label><span>Selling price per piece (₹)</span><input type="number" min="0" step="0.01" bind:value={form.piecePrice} disabled={saving||!!pendingProduct} /></label>
    </div>
    <p class="form-hint">Use this only when a pack can also be sold as individual pieces.</p></div>
    <div class="form-section"><div class="form-section-heading"><span class="section-number">03</span><div><h3>Health concern discovery</h3><p>Optional customer-store filters. Tag only where product-specific evidence and approved wording support relevance.</p></div></div>
    <div class="health-tag-grid">{#each [{id:'blood-sugar',label:'Diabetes / blood sugar'},{id:'heart-health',label:'Cholesterol / heart health'},{id:'digestion',label:'Digestive concerns'},{id:'joint-comfort',label:'Joint discomfort'},{id:'skin-hair',label:'Skin & hair'},{id:'general-nutrition',label:'General nutrition'}] as tag}<label class="health-tag-option"><input type="checkbox" checked={form.healthConcernTags.includes(tag.id)} disabled={saving||!!pendingProduct} onchange={(event)=>{form.healthConcernTags=event.currentTarget.checked?[...form.healthConcernTags,tag.id]:form.healthConcernTags.filter(id=>id!==tag.id);}}/><span>{tag.label}</span></label>{/each}</div>
    <p class="form-hint">These tags only help customers discover products. They do not mean the product treats, cures or prevents a condition. Leave unverified tags unchecked.</p></div>
    <div class="form-section"><div class="form-section-heading"><span class="section-number">04</span><div><h3>Inventory controls</h3><p>Set stock alerts and tracking preferences</p></div></div>
    <div class="product-form-grid price-grid">
      <label><span>Reorder level (units)</span><input type="number" min="0" step="1" bind:value={form.reorderLevel} disabled={saving||!!pendingProduct} /></label>
      <label class="toggle-field"><span><input type="checkbox" bind:checked={form.batchTracking} disabled={saving||!!pendingProduct} /> Track batches</span></label>
      <label class="toggle-field"><span><input type="checkbox" bind:checked={form.expiryTracking} disabled={saving||!!pendingProduct} /> Track expiry dates</span></label>
    </div>
    <p class="form-hint">Batch numbers, expiry dates and stock quantities are managed in Inventory.</p></div>
    <div class="form-actions"><button class="secondary-action" onclick={() => showForm = false} disabled={saving||!!pendingProduct}>Cancel</button><button class="primary-action" onclick={saveProduct} disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create product'}</button></div>
  </section>
  </div>
{/if}

<section class="panel product-list-panel">
  <div class="product-toolbar">
    <input class="product-search" bind:value={search} placeholder="Search product, SKU, category or HSN…" />
    <select bind:value={categoryFilter}><option value="all">All categories</option>{#each categories as category}<option value={category}>{category}</option>{/each}</select>
    <button class="secondary-action" onclick={loadProducts}>Refresh</button>
  </div>

  {#if loading}
    <div class="empty-state">Loading products…</div>
  {:else if filtered.length === 0}
    <div class="empty-state"><strong>{products.length === 0 ? 'No products yet' : 'No matching products'}</strong><span>{products.length === 0 ? 'Add your first product to establish the product catalogue.' : 'Change your search or category filter.'}</span></div>
  {:else}
    <div class="table-scroll desktop-products">
      <table class="products-table">
        <thead><tr><th>Product</th><th>SKU</th><th>Category</th><th>Subcategory</th><th>Purchase</th><th>Retail</th><th>B2B</th><th>Online</th><th>Min. online</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          {#each filtered as product (product.id)}
            <tr>
              <td><strong>{product.name}</strong><small>{product.hsnCode ? `HSN ${product.hsnCode} · GST ${product.gstRate}%` : `GST ${product.gstRate}%`}</small></td>
              <td>{product.sku}</td><td>{product.category}</td><td>{product.subcategory || '—'}</td>
              <td>₹{product.purchaseCost.toFixed(2)}</td><td>₹{product.retailPrice.toFixed(2)}</td><td>₹{product.b2bPrice.toFixed(2)}</td><td>₹{product.onlinePrice.toFixed(2)}</td><td>₹{product.minimumOnlinePrice.toFixed(2)}</td>
              <td><span class:inactive={product.status === 'inactive'} class="status-pill">{product.status}</span></td>
              <td><div class="row-actions"><button onclick={() => openEdit(product)}>Edit</button><button onclick={() => toggleStatus(product)} disabled={!!statusSaving}>{product.status === 'active' ? 'Disable' : 'Activate'}</button></div></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <div class="mobile-products">
      {#each filtered as product (product.id)}
        <article class="product-card">
          <div class="mobile-card-heading">
            <div class="mobile-product-identity"><strong>{product.name}</strong><span>{product.sku}</span></div>
            <span class:inactive={product.status === 'inactive'} class="status-pill">{product.status}</span>
          </div>
          <div class="mobile-category">{product.category}{product.subcategory ? ` · ${product.subcategory}` : ''}</div>
          <div class="mobile-meta">{product.hsnCode ? `HSN ${product.hsnCode} · ` : ''}GST {product.gstRate}%</div>
          <div class="mobile-prices">
            <div><span>Purchase</span><strong>₹{product.purchaseCost.toFixed(2)}</strong></div>
            <div><span>Retail / Store</span><strong>₹{product.retailPrice.toFixed(2)}</strong></div>
            <div><span>B2B</span><strong>₹{product.b2bPrice.toFixed(2)}</strong></div>
            <div><span>Online / D2C</span><strong>₹{product.onlinePrice.toFixed(2)}</strong></div>
            <div><span>Min. online</span><strong>₹{product.minimumOnlinePrice.toFixed(2)}</strong></div>
          </div>
          <div class="mobile-card-actions">
            <button class="mobile-edit" onclick={() => openEdit(product)}>Edit product</button>
            <button class="mobile-status-action" onclick={() => toggleStatus(product)} disabled={!!statusSaving}>{product.status === 'active' ? 'Disable' : 'Activate'}</button>
          </div>
        </article>
      {/each}
    </div>
  {/if}
  <div class="table-footer">Showing {filtered.length} of {products.length} products · Firestore-backed</div>
</section>

<style>
  .product-heading { display:flex; align-items:flex-end; justify-content:space-between; gap:16px; margin-bottom:18px; }
  .primary-action,.secondary-action { border:0; border-radius:8px; padding:11px 15px; font-size:12px; font-weight:700; cursor:pointer; }
  .primary-action { background:#315d45; color:#fff; }
  .primary-action:disabled { opacity:.45; cursor:not-allowed; }
  .secondary-action { background:#eef3ef; color:#315d45; }
  .text-button { border:0; background:transparent; color:#526e5b; cursor:pointer; }
  .product-summary { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin-bottom:14px; }
  .product-summary div { background:#fff; border:1px solid var(--line); border-radius:10px; padding:13px 15px; }
  .product-summary span,.product-summary strong { display:block; }
  .product-summary span { font-size:11px; color:var(--muted); }
  .product-summary strong { font-size:22px; margin-top:5px; }
  .message { padding:11px 13px; border-radius:8px; font-size:12px; margin:10px 0; }
  .error-message { background:#fff0ed; color:#a43e2e; }
  .success-message { background:#eaf5ee; color:#23633e; }
  .product-list-panel { margin-top:14px; }
  .product-form-overlay { position:fixed; inset:0; z-index:3000; display:flex; align-items:center; justify-content:center; padding:24px; background:rgba(18,31,23,.48); backdrop-filter:blur(5px); }
  .product-form-panel { width:min(900px,100%); max-height:min(90vh,900px); overflow:auto; overscroll-behavior:contain; padding:0; border:1px solid rgba(255,255,255,.75); border-radius:20px; box-shadow:0 24px 80px rgba(12,28,18,.24); background:#fbfcfa; }
  .product-form-panel > .panel-title { position:sticky; top:0; z-index:2; display:flex; align-items:center; justify-content:space-between; gap:16px; padding:22px 26px 18px; margin:0; background:rgba(255,255,255,.96); border-bottom:1px solid #e9eee9; backdrop-filter:blur(12px); }
  .product-form-panel > .panel-title h2 { margin:3px 0 5px; color:#203027; font-size:22px; letter-spacing:-.4px; }
  .product-form-panel > .panel-title p { margin:0; color:var(--muted); font-size:12px; }
  .product-form-panel .form-kicker { color:#47745a!important; font-size:9px!important; font-weight:800; letter-spacing:1.3px; }
  .product-form-panel > .panel-title .text-button { min-width:68px; min-height:40px; border:1px solid var(--line); border-radius:9px; background:#fff; font-weight:700; }
  .health-tag-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.health-tag-option{display:flex!important;align-items:center;gap:9px;padding:11px;border:1px solid #e6ebe4;border-radius:9px;background:#fafcf9;color:#26372d!important}.health-tag-option input{width:16px!important;min-height:16px;padding:0!important;accent-color:#315d45}.health-tag-option span{font-size:11px;font-weight:650}
  .form-section { margin:18px 22px; padding:18px; border:1px solid #e8ede8; border-radius:14px; background:#fff; }
  .form-section-heading { display:flex; align-items:center; gap:12px; margin-bottom:14px; }
  .section-number { display:grid; place-items:center; width:34px; height:34px; flex:0 0 34px; border-radius:10px; background:#edf4ef; color:#315d45; font-size:12px; font-weight:800; }
  .form-section-heading h3 { margin:0; color:#203027; font-size:14px; }
  .form-section-heading p { margin:3px 0 0; color:var(--muted); font-size:11px; }
  .form-section .product-form-grid { margin-top:0; }
  .form-section .price-section-title { margin-top:17px; }
  .form-section h4.price-section-title { font-size:12px; }
  .product-form-panel .form-actions { position:sticky; bottom:0; z-index:2; padding:14px 22px; margin:0; border-top:1px solid #e8ede8; background:rgba(255,255,255,.97); backdrop-filter:blur(12px); }
  .product-form-panel .form-actions button { min-width:120px; min-height:44px; border-radius:10px; }
  .product-form-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin-top:14px; }
  .product-form-grid label { display:grid; gap:6px; font-size:11px; color:var(--muted); }
  .product-form-grid input,.product-form-grid select,.product-toolbar input,.product-toolbar select { min-width:0; width:100%; box-sizing:border-box; border:1px solid var(--line); border-radius:8px; padding:10px 11px; background:#fff; color:#203027; font:inherit; font-size:12px; }
  .price-section-title { margin:18px 0 0; font:700 12px Manrope; }
  .toggle-field { align-content:center; }
  .toggle-field span { display:flex; align-items:center; gap:8px; min-height:38px; color:#26372d; }
  .form-hint { color:var(--muted); font-size:11px; margin:12px 0 0; }
  .price-grid { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .form-actions { display:flex; justify-content:flex-end; gap:9px; margin-top:18px; }
  .product-toolbar { display:grid; grid-template-columns:1fr 190px auto; gap:9px; margin-bottom:14px; }
  .empty-state { min-height:150px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:7px; text-align:center; color:var(--muted); font-size:12px; }
  .empty-state strong { color:#26372d; font-size:14px; }
  .table-scroll { overflow:auto; }
  .products-table { width:100%; border-collapse:collapse; white-space:nowrap; font-size:11px; }
  .products-table th { text-align:left; color:var(--muted); font-weight:600; padding:10px 9px; background:#f8faf8; }
  .products-table td { padding:12px 9px; border-top:1px solid #edf0ed; }
  .products-table td strong,.products-table td small { display:block; }
  .products-table td small { color:var(--muted); margin-top:4px; font-size:10px; }
  .status-pill { color:#23633e; background:#eaf5ee; border-radius:20px; padding:4px 8px; }
  .status-pill.inactive { color:#8a5200; background:#fff2dc; }
  .row-actions { display:flex; gap:8px; }
  .row-actions button { border:0; background:transparent; color:#315d45; font-weight:700; cursor:pointer; font-size:11px; }
  .table-footer { color:var(--muted); font-size:10px; padding-top:12px; border-top:1px solid #edf0ed; margin-top:8px; }
  @media(max-width:850px) { .product-form-grid,.price-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } .product-toolbar { grid-template-columns:1fr 150px; } .product-toolbar button { grid-column:1/-1; } }
  .mobile-products { display:none; }
  @media(max-width:560px) {
    .product-form-overlay { inset:0 0 76px; align-items:stretch; padding:0; background:rgba(18,31,23,.42); }
    .product-form-panel { width:100%; max-height:100%; height:100%; border:0; border-radius:0; box-shadow:none; }
    .product-form-panel > .panel-title { padding:16px 17px 14px; }
    .product-form-panel > .panel-title h2 { font-size:19px; }
    .form-section { margin:12px; padding:14px; border-radius:12px; }
    .product-form-panel .form-actions { padding:12px 14px; padding-bottom:calc(12px + env(safe-area-inset-bottom)); gap:9px; }
    .product-form-panel .form-actions button { flex:1; min-width:0; }
    .product-heading { align-items:flex-start; flex-direction:row; flex-wrap:wrap; gap:12px; }
    .product-heading > div { min-width:0; flex:1 1 100%; }
    .product-heading .primary-action { width:100%; min-height:44px; }
    .product-summary { grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
    .product-summary div { padding:10px 12px; }
    .product-summary div:first-child { grid-column:1/-1; }
    .product-summary strong { font-size:20px; }
    .product-form-grid,.price-grid,.product-toolbar { grid-template-columns:1fr; }
    .product-toolbar button { grid-column:auto; min-height:42px; }
    .desktop-products { display:none; }
    .mobile-products { display:grid; gap:11px; }
    .product-card { min-width:0; border:1px solid var(--line); border-radius:12px; padding:13px; background:#fff; }
    .mobile-card-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
    .mobile-product-identity { min-width:0; display:grid; gap:4px; }
    .mobile-product-identity strong { color:#203027; font-size:14px; line-height:1.35; overflow-wrap:anywhere; }
    .mobile-product-identity span,.mobile-meta { color:var(--muted); font-size:11px; }
    .mobile-category { color:#315d45; font-size:12px; font-weight:700; margin-top:10px; overflow-wrap:anywhere; }
    .mobile-meta { margin-top:4px; }
    .mobile-prices { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; margin-top:13px; padding:11px 0; border-top:1px solid #edf0ed; border-bottom:1px solid #edf0ed; }
    .mobile-prices div { min-width:0; display:grid; gap:4px; }
    .mobile-prices span { color:var(--muted); font-size:10px; }
    .mobile-prices strong { color:#203027; font-size:13px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
    .mobile-card-actions { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:11px; }
    .mobile-card-actions button { min-height:40px; border-radius:8px; font-size:12px; font-weight:700; cursor:pointer; }
    .mobile-edit { border:0; background:#315d45; color:#fff; }
    .mobile-status-action { border:1px solid var(--line); background:#fff; color:#315d45; }
    .table-footer { line-height:1.5; }
  }
</style>
