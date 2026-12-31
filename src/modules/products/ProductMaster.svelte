<script lang="ts">
  import { tick } from 'svelte';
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
    mrp?: number;
    retailPrice: number;
    b2bPrice: number;
    onlinePrice: number;
    minimumOnlinePrice: number;
    isFeatured: boolean;
    purchaseCost: number;
    batchTracking: boolean;
    expiryTracking: boolean;
    reorderLevel: number;
    reorderDays?: number|null;
    piecesPerPack: number;
    piecePrice: number;
    status: 'active' | 'inactive';
    healthConcernTags: string[];
    updatedAtVersion:string|null;
  };

  let {onEditorLock = (_locked:boolean)=>{}}:{onEditorLock?:(locked:boolean)=>void}=$props();
  let products = $state<Product[]>([]);
  let managedCategories = $state<string[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let search = $state('');
  let categoryFilter = $state('all');
  let statusFilter = $state<'all'|'active'|'inactive'>('all');
  let page = $state(1);
  let expandedId = $state<string|null>(null);
  const pageSize = 12;
  let showForm = $state(false);
  type EditorSection='details'|'pricing'|'stock'|'online';
  let editorSection=$state<EditorSection>('details');
  let invalidSection=$state<EditorSection|null>(null);
  let editorBody=$state<HTMLDivElement>();
  const editorSections:[EditorSection,string][]=[['details','Details'],['pricing','Pricing & GST'],['stock','Units & stock'],['online','Online']];
  function selectEditorSection(section:EditorSection){editorSection=section;void tick().then(()=>{if(editorBody)editorBody.scrollTop=0;});}
  async function showEditorError(section:EditorSection,field:string,message:string){error=message;invalidSection=section;editorSection=section;await tick();const input=editorBody?.querySelector<HTMLElement>('[data-editor-field="'+field+'"]');input?.focus();input?.scrollIntoView({block:'nearest'});}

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
  $effect(()=>onEditorLock(showForm||saving||!!pendingProduct||!!statusSaving));
  let customCategory = $state('');
  let useCustomCategory = $state(false);
  const standardCategories = ['Juice & Pulp', 'Oils', 'Capsules', 'Gummies', 'Tea & Infusions', 'Foods & Spreads', 'Dried Fruits & Berries', 'Powders', 'Grains & Rice', 'Other'];

  const blank = () => ({
    sku: '', name: '', category: 'Juice & Pulp', subcategory: '', hsnCode: '', barcode: '', description: '', imageUrl: '', healthConcernTags: [] as string[],
    gstRate: 5, unit: 'pcs', purchaseCost: 0, mrp: undefined as number|undefined, retailPrice: 0, b2bPrice: 0, onlinePrice: 0, minimumOnlinePrice: 0, isFeatured: false,
    batchTracking: true, expiryTracking: false, reorderLevel: 0, reorderDays: undefined as number|undefined, piecesPerPack: 0, piecePrice: 0
  });
  let form = $state(blank());
  let reorderDaysTouched=$state(false),reorderDaysWasMissing=$state(false);

  const categories = $derived(
    [...new Set([...standardCategories, ...managedCategories, ...products.map((p) => p.category).filter(Boolean)])].sort()
  );
  const filtered = $derived(products.filter((p) => {
    const term = search.trim().toLowerCase();
    const matches = !term || [p.name, p.sku, p.category, p.subcategory, p.hsnCode, p.barcode].some(v => v.toLowerCase().includes(term));
    return matches && (categoryFilter === 'all' || p.category === categoryFilter) && (statusFilter === 'all' || p.status === statusFilter);
  }));

  const pageCount = $derived(Math.max(1, Math.ceil(filtered.length/pageSize)));
  const currentPage = $derived(Math.min(page, pageCount));
  const visibleProducts = $derived(filtered.slice((currentPage-1)*pageSize,currentPage*pageSize));
  const activeCount = $derived(products.filter(p=>p.status==='active').length);
  function resetPage(){page=1;expandedId=null;}
  function goPage(next:number){page=Math.max(1,Math.min(pageCount,next));expandedId=null;}
  function setStatusFilter(next:'all'|'active'|'inactive'){statusFilter=next;resetPage();}
  function clearFilters(){search='';categoryFilter='all';statusFilter='all';resetPage();}
  const money=(value:number)=>'₹'+value.toFixed(2);
  function initials(name:string){return name.trim().split(/\s+/).filter(Boolean).slice(0,2).map(w=>Array.from(w)[0]??'').join('').toUpperCase()||'P';}

  async function loadProducts() {
    loading = true;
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
          mrp: typeof v.mrp==='number'&&Number.isFinite(v.mrp)&&v.mrp>0?v.mrp:undefined,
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
          reorderDays:Object.hasOwn(v,'reorderDays')?(typeof v.reorderDays==='number'&&Number.isInteger(v.reorderDays)&&v.reorderDays>=1&&v.reorderDays<=365?v.reorderDays:null):undefined,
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
    form = blank();reorderDaysTouched=false;reorderDaysWasMissing=false;
    customCategory = '';
    useCustomCategory = false;
    notice = '';
    error = '';
    editorSection='details';invalidSection=null;
    showForm = true;
  }

  function openEdit(product: Product) {
    if(pendingProduct||recoveryBlocked){error='Retry or review the previous unconfirmed product save first.';return;}
    editingId = product.id;editExpectedVersion=product.updatedAtVersion;reorderDaysTouched=false;reorderDaysWasMissing=product.reorderDays===undefined;
    form = {
      sku: product.sku, name: product.name, category: product.category, subcategory: product.subcategory,
      hsnCode: product.hsnCode, barcode: product.barcode, description: product.description, imageUrl: product.imageUrl,
      gstRate: product.gstRate, unit: product.unit, purchaseCost: product.purchaseCost,
      mrp: product.mrp, retailPrice: product.retailPrice, b2bPrice: product.b2bPrice,
      onlinePrice: product.onlinePrice, minimumOnlinePrice: product.minimumOnlinePrice ?? 0, isFeatured: product.isFeatured, batchTracking: product.batchTracking,
      expiryTracking: product.expiryTracking, reorderLevel: product.reorderLevel,reorderDays:product.reorderDays??undefined,
      piecesPerPack: product.piecesPerPack ?? 0, piecePrice: product.piecePrice ?? 0, healthConcernTags: product.healthConcernTags ?? []
    };
    customCategory = '';
    useCustomCategory = false;
    notice = '';
    error = '';
    editorSection='details';invalidSection=null;
    showForm = true;
  }

  async function saveProduct(){
    error='';notice='';invalidSection=null;
    if(!functions||!auth?.currentUser||!authorized||saving||recoveryBlocked)return;
    if(pendingProduct){await submitPendingProduct();return;}
    const selectedCategory=useCustomCategory?customCategory.trim():form.category.trim(),operator=auth.currentUser.uid;
    if(!form.sku.trim()||!form.name.trim()||!selectedCategory){await showEditorError('details',!form.sku.trim()?'sku':!form.name.trim()?'name':useCustomCategory?'customCategory':'category','SKU, product name and category are required.');return;}
    const numberFields=[['gstRate',form.gstRate,'pricing'],['purchaseCost',form.purchaseCost,'pricing'],['retailPrice',form.retailPrice,'pricing'],['b2bPrice',form.b2bPrice,'pricing'],['onlinePrice',form.onlinePrice,'pricing'],['minimumOnlinePrice',form.minimumOnlinePrice,'pricing'],['reorderLevel',form.reorderLevel,'stock'],['piecesPerPack',form.piecesPerPack,'stock'],['piecePrice',form.piecePrice,'stock']] as const;
    const invalidNumber=numberFields.find(([,v])=>!Number.isFinite(v)||v<0);if(invalidNumber){await showEditorError(invalidNumber[2],invalidNumber[0],'Tax rate and prices must be valid non-negative numbers.');return;}
    if(form.mrp!=null&&(!Number.isFinite(form.mrp)||form.mrp<=0||!Number.isSafeInteger(Math.round(form.mrp*100))||Math.round(form.mrp*100)/100!==form.mrp)){await showEditorError('pricing','mrp','MRP must be a positive amount with up to two decimal places, or leave it blank.');return;}
    if(form.reorderDays!=null&&(!Number.isSafeInteger(form.reorderDays)||form.reorderDays<1||form.reorderDays>365)){await showEditorError('stock','reorderDays','Reorder days must be a whole number from 1 to 365, or blank.');return;}
    if((Number(form.piecesPerPack)>0&&(!Number.isInteger(Number(form.piecesPerPack))||Number(form.piecePrice)<=0))||(Number(form.piecesPerPack)===0&&Number(form.piecePrice)>0)){await showEditorError('stock','piecesPerPack','Set a whole-number pieces-per-pack value and a positive piece price, or leave both as zero.');return;}
    if(products.some(p=>p.sku.toLowerCase()===form.sku.trim().toLowerCase()&&p.id!==editingId)){await showEditorError('details','sku','This SKU already exists. Use a unique SKU.');return;}
    const product={sku:form.sku.trim(),name:form.name.trim(),category:selectedCategory,subcategory:form.subcategory.trim(),hsnCode:form.hsnCode.trim(),barcode:form.barcode.trim(),description:form.description.trim(),imageUrl:form.imageUrl.trim(),gstRate:Number(form.gstRate),unit:form.unit.trim()||'pcs',mrp:form.mrp??null,retailPrice:Number(form.retailPrice),b2bPrice:Number(form.b2bPrice),onlinePrice:Number(form.onlinePrice),minimumOnlinePrice:Number(form.minimumOnlinePrice),isFeatured:Boolean(form.isFeatured),piecesPerPack:Number(form.piecesPerPack),piecePrice:Number(form.piecePrice),purchaseCost:Number(form.purchaseCost),batchTracking:Boolean(form.batchTracking),expiryTracking:Boolean(form.expiryTracking),reorderLevel:Number(form.reorderLevel),...(!editingId||reorderDaysTouched?{reorderDays:form.reorderDays??null}:{}),healthConcernTags:Array.isArray(form.healthConcernTags)?form.healthConcernTags:[]};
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

<div class="catalog-head">
  <div class="catalog-heading"><span class="catalog-kicker">CATALOGUE</span><h1>Product Master</h1></div>
  <button class="primary-action catalog-add" onclick={openCreate} disabled={!authorized||loading||!!pendingProduct||recoveryBlocked}><span aria-hidden="true">＋</span> Add product</button>
</div>
<div class="catalog-summary" aria-label="Filter products by status">
  <button class:chosen={statusFilter==='all'} aria-pressed={statusFilter==='all'} onclick={()=>setStatusFilter('all')}><span>All products</span><strong>{products.length}</strong></button>
  <button class:chosen={statusFilter==='active'} aria-pressed={statusFilter==='active'} onclick={()=>setStatusFilter('active')}><span><i class="summary-dot active-dot"></i>Active</span><strong>{activeCount}</strong></button>
  <button class:chosen={statusFilter==='inactive'} aria-pressed={statusFilter==='inactive'} onclick={()=>setStatusFilter('inactive')}><span><i class="summary-dot inactive-dot"></i>Inactive</span><strong>{products.length-activeCount}</strong></button>
</div>

{#if error}<div class="message error-message">{error}</div>{/if}
{#if notice}<div class="message success-message">{notice}</div>{/if}
{#if recoveryBlocked}<div class="message error-message">Product recovery is unavailable. Review the catalogue before initiating another save.</div>{/if}
{#if pendingProduct}<div class="message error-message">Product save awaiting confirmation: {String(pendingProduct.payload.product.sku)}. <button class="primary-action" onclick={submitPendingProduct} disabled={saving||loading||!authorized}>Retry same product save</button></div>{/if}

{#if showForm}
  <div class="product-form-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget&&!pendingProduct&&!saving) showForm = false; }}>
  <section class="panel product-form-panel" role="dialog" aria-modal="true" aria-labelledby="product-form-title">
    <div class="panel-title"><div><h2 id="product-form-title">{editingId ? 'Edit product' : 'Add new product'}</h2>{#if editingId}<p class="editor-product-name">{form.name}</p>{/if}</div><button class="text-button" onclick={() => showForm = false} disabled={saving||!!pendingProduct}>Close</button></div>
    <nav class="editor-nav" aria-label="Product form sections">{#each editorSections as [key,title]}<button type="button" class:chosen={editorSection===key} aria-pressed={editorSection===key} aria-controls={'product-editor-'+key} onclick={()=>selectEditorSection(key)}>{title}{#if invalidSection===key}<span class="editor-error-dot" aria-label="Contains invalid field">!</span>{/if}</button>{/each}</nav>
    {#if error}<div class="editor-error" role="alert">{error}</div>{/if}
    <div class="editor-body" bind:this={editorBody}>
      <div class="editor-section" hidden={editorSection!=='details'} id="product-editor-details"><h3>Product details</h3><div class="product-form-grid"><label class="editor-wide"><span>Product name *</span><input data-editor-field="name" bind:value={form.name} disabled={saving||!!pendingProduct} placeholder="Product name" /></label>
<label><span>SKU *</span><input data-editor-field="sku" bind:value={form.sku} disabled={saving||!!pendingProduct} placeholder="e.g. WWSB300" /></label>
<label><span>Barcode</span><input data-editor-field="barcode" bind:value={form.barcode} disabled={saving||!!pendingProduct} placeholder="Barcode / EAN" /></label>
<label class="editor-wide"><span>Category *</span><select data-editor-field="category" bind:value={form.category} disabled={saving||!!pendingProduct} onchange={() => { useCustomCategory = form.category === '__custom__'; }}><option value="Juice & Pulp">Juice & Pulp</option><option value="Oils">Oils</option><option value="Capsules">Capsules</option><option value="Gummies">Gummies</option><option value="Tea & Infusions">Tea & Infusions</option><option value="Foods & Spreads">Foods & Spreads</option><option value="Dried Fruits & Berries">Dried Fruits & Berries</option><option value="Powders">Powders</option><option value="Grains & Rice">Grains & Rice</option><option value="Other">Other</option>{#each categories.filter(c => !standardCategories.includes(c)) as category}<option value={category}>{category}</option>{/each}<option value="__custom__">＋ Add new category</option></select></label>
{#if useCustomCategory}<label class="editor-wide"><span>New category name *</span><input data-editor-field="customCategory" bind:value={customCategory} disabled={saving||!!pendingProduct} placeholder="Enter a consistent category name" /></label>{/if}
<label class="editor-wide"><span>Subcategory</span><input data-editor-field="subcategory" bind:value={form.subcategory} disabled={saving||!!pendingProduct} placeholder="e.g. 300 ml bottle, Herbal tea" /></label></div></div>
      <div class="editor-section" hidden={editorSection!=='pricing'} id="product-editor-pricing"><h3>Pricing and tax</h3><div class="product-form-grid"><label><span>MRP (₹)</span><input type="number" min="0.01" step="0.01" placeholder="Not set" data-editor-field="mrp" bind:value={form.mrp} disabled={saving||!!pendingProduct} /><small>Printed maximum retail price. Leave blank if unknown; does not set selling prices.</small></label>
<label><span>Purchase cost</span><input type="number" min="0" step="0.01" data-editor-field="purchaseCost" bind:value={form.purchaseCost} disabled={saving||!!pendingProduct} /></label>
<label><span>Retail / Store</span><input type="number" min="0" step="0.01" data-editor-field="retailPrice" bind:value={form.retailPrice} disabled={saving||!!pendingProduct} /></label>
<label><span>B2B</span><input type="number" min="0" step="0.01" data-editor-field="b2bPrice" bind:value={form.b2bPrice} disabled={saving||!!pendingProduct} /></label>
<label><span>Online / D2C selling price</span><input type="number" min="0" step="0.01" data-editor-field="onlinePrice" bind:value={form.onlinePrice} disabled={saving||!!pendingProduct} /></label>
<label><span>Minimum online selling price (₹)</span><input type="number" min="0" step="0.01" data-editor-field="minimumOnlinePrice" bind:value={form.minimumOnlinePrice} disabled={saving||!!pendingProduct} /><small>Leave 0 for no minimum. Online orders cannot be priced below this amount.</small></label>
<label><span>HSN code</span><input data-editor-field="hsnCode" bind:value={form.hsnCode} disabled={saving||!!pendingProduct} placeholder="HSN/SAC" /></label>
<label><span>GST rate (%)</span><input type="number" min="0" step="0.01" data-editor-field="gstRate" bind:value={form.gstRate} disabled={saving||!!pendingProduct} /></label></div></div>
      <div class="editor-section" hidden={editorSection!=='stock'} id="product-editor-stock"><h3>Units and inventory</h3><div class="product-form-grid"><label><span>Unit</span><input data-editor-field="unit" bind:value={form.unit} disabled={saving||!!pendingProduct} placeholder="pcs, bottle, box" /></label>
<label><span>Reorder level (units)</span><input type="number" min="0" step="1" data-editor-field="reorderLevel" bind:value={form.reorderLevel} disabled={saving||!!pendingProduct} /></label>
<label><span>Reorder days (CRM follow-up)</span><input aria-label="Reorder days (CRM follow-up)" type="number" min="1" max="365" step="1" data-editor-field="reorderDays" bind:value={form.reorderDays} oninput={()=>reorderDaysTouched=true} disabled={saving||!!pendingProduct}/><small>Days after actual delivery. Blank disables this product. Staff reminder only.</small></label>
{#if reorderDaysWasMissing&&!reorderDaysTouched}<small>Not yet configured. A previously selected legacy reminder may still apply.</small>{/if}<button type="button" class="secondary" onclick={()=>{form.reorderDays=undefined;reorderDaysTouched=true;}} disabled={saving||!!pendingProduct}>Disable reorder reminders for this product</button>
<label><span>Pieces in one pack (0 = disabled)</span><input type="number" min="0" step="1" data-editor-field="piecesPerPack" bind:value={form.piecesPerPack} disabled={saving||!!pendingProduct} /></label>
<label><span>Selling price per piece (₹)</span><input type="number" min="0" step="0.01" data-editor-field="piecePrice" bind:value={form.piecePrice} disabled={saving||!!pendingProduct} /></label>
<label class="toggle-field"><span><input type="checkbox" bind:checked={form.batchTracking} disabled={saving||!!pendingProduct} /> Track batches</span></label>
<label class="toggle-field"><span><input type="checkbox" bind:checked={form.expiryTracking} disabled={saving||!!pendingProduct} /> Track expiry dates</span></label></div><p class="form-hint">Use pieces per pack only for individual piece selling. Batch numbers, expiry dates and quantities are managed in Inventory.</p></div>
      <div class="editor-section" hidden={editorSection!=='online'} id="product-editor-online"><h3>Online store</h3><div class="product-form-grid"><label class="editor-wide"><span>Product image URL</span><input type="url" data-editor-field="imageUrl" bind:value={form.imageUrl} disabled={saving||!!pendingProduct} placeholder="https://…" /></label>
<label class="editor-wide"><span>Description</span><input data-editor-field="description" bind:value={form.description} disabled={saving||!!pendingProduct} placeholder="Short product description" /></label>
<label class="toggle-field"><span><input type="checkbox" bind:checked={form.isFeatured} disabled={saving||!!pendingProduct} /> Show in customer store Popular products</span></label></div><h4 class="price-section-title">Health concern discovery (optional)</h4><div class="health-tag-grid">{#each [{id:'blood-sugar',label:'Diabetes / blood sugar'},{id:'heart-health',label:'Cholesterol / heart health'},{id:'digestion',label:'Digestive concerns'},{id:'joint-comfort',label:'Joint discomfort'},{id:'skin-hair',label:'Skin & hair'},{id:'general-nutrition',label:'General nutrition'}] as tag}<label class="health-tag-option"><input type="checkbox" checked={form.healthConcernTags.includes(tag.id)} disabled={saving||!!pendingProduct} onchange={(event)=>{form.healthConcernTags=event.currentTarget.checked?[...form.healthConcernTags,tag.id]:form.healthConcernTags.filter(id=>id!==tag.id);}}/><span>{tag.label}</span></label>{/each}</div><p class="form-hint">These tags only help customers discover products. They do not mean the product treats, cures or prevents a condition. Leave unverified tags unchecked.</p></div>
    </div>
    <div class="form-actions"><button class="secondary-action" onclick={() => showForm = false} disabled={saving||!!pendingProduct}>Cancel</button><button class="primary-action" onclick={saveProduct} disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create product'}</button></div>
  </section>
  </div>
{/if}

<section class="catalog-list" aria-label="Product catalogue">
  <div class="catalog-toolbar">
    <label class="catalog-search"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input aria-label="Search products" bind:value={search} oninput={resetPage} placeholder="Search product, SKU, HSN…" /></label>
    <select aria-label="Filter category" bind:value={categoryFilter} onchange={resetPage}><option value="all">All categories</option>{#each categories as category}<option value={category}>{category}</option>{/each}</select>
    <button class="catalog-refresh" aria-label="Refresh products" title="Refresh products" onclick={loadProducts} disabled={loading}><span aria-hidden="true">↻</span></button>
  </div>
  {#if loading}
    <div class="empty-state" role="status">Loading products…</div>
  {:else if filtered.length === 0}
    <div class="empty-state"><strong>{products.length === 0 ? 'No products yet' : 'No matching products'}</strong><span>{products.length === 0 ? 'Add a product to get started.' : 'Try another search or filter.'}</span>{#if products.length>0}<button class="secondary-action" onclick={clearFilters}>Clear filters</button>{/if}</div>
  {:else}
    <div class="catalog-page-top"><small aria-live="polite">{(currentPage-1)*pageSize+1}–{Math.min(currentPage*pageSize,filtered.length)} of {filtered.length} products</small><span>Page {currentPage} / {pageCount}</span><div class="catalog-pager"><button aria-label="Previous page" disabled={currentPage===1} onclick={()=>goPage(currentPage-1)}>‹</button><button aria-label="Next page" disabled={currentPage===pageCount} onclick={()=>goPage(currentPage+1)}>›</button></div></div>
    <div class="catalog-grid">
      {#each visibleProducts as product (product.id)}
        <article class="catalog-card" class:expanded={expandedId===product.id}>
          <button class="catalog-identity" aria-expanded={expandedId===product.id} aria-label={'Details for '+product.name} onclick={()=>expandedId=expandedId===product.id?null:product.id}>
            <span class="product-monogram" aria-hidden="true">{initials(product.name)}</span>
            <span class="catalog-identity-text"><strong>{product.name}</strong><small>{product.sku || 'No SKU'} · {product.category}</small></span>
            <span class="catalog-status" class:is-inactive={product.status==='inactive'}><i></i>{product.status==='active'?'Active':'Inactive'}</span>
            <span class="catalog-chevron" aria-hidden="true">{expandedId===product.id?'⌃':'⌄'}</span>
          </button>
          <div class="catalog-card-foot">
            <div class="catalog-price"><small>Cost</small><strong>{money(product.purchaseCost)}</strong></div>
            <div class="catalog-price"><small>Retail</small><strong>{money(product.retailPrice)}</strong></div>
            <div class="catalog-price"><small>MRP</small><strong>{product.mrp==null?'Not set':money(product.mrp)}</strong></div>
            <button class="catalog-edit" aria-label={'Edit '+product.name} onclick={()=>openEdit(product)} disabled={!authorized||!!pendingProduct||recoveryBlocked||saving}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m4 16 11-11 4 4-11 11H4v-4Zm9-9 4 4"/></svg><span>Edit</span></button>
          </div>
          {#if expandedId===product.id}
            <div class="catalog-details">
              <h3>{product.name}</h3>
              <div class="catalog-facts"><span>{product.subcategory || 'No subcategory'}</span><span>{product.hsnCode?'HSN '+product.hsnCode:'No HSN'}</span><span>GST {product.gstRate}%</span><span>{product.unit}</span>{#if product.barcode}<span>Barcode {product.barcode}</span>{/if}</div>
              <div class="catalog-extra-prices">
                <div class="catalog-price"><small>B2B</small><strong>{money(product.b2bPrice)}</strong></div>
                <div class="catalog-price"><small>Online</small><strong>{money(product.onlinePrice)}</strong></div>
                <div class="catalog-price"><small>Min. online</small><strong>{money(product.minimumOnlinePrice)}</strong></div>
              </div>
              <button class="catalog-status-action" onclick={()=>toggleStatus(product)} disabled={!authorized||!!statusSaving||!!pendingProduct||recoveryBlocked||saving}>{statusSaving===product.id?'Updating…':product.status==='active'?'Disable product':'Activate product'}</button>
            </div>
          {/if}
        </article>
      {/each}
    </div>
    <div class="catalog-footer"><button class="secondary-action" disabled={currentPage===1} onclick={()=>goPage(currentPage-1)}>‹ Previous</button><span>{currentPage} / {pageCount}</span><button class="secondary-action" disabled={currentPage===pageCount} onclick={()=>goPage(currentPage+1)}>Next ›</button></div>
  {/if}
</section>

<style>
  .primary-action,.secondary-action { border:0; border-radius:8px; padding:11px 15px; font-size:12px; font-weight:700; cursor:pointer; }
  .primary-action { background:#315d45; color:#fff; }
  .primary-action:disabled { opacity:.45; cursor:not-allowed; }
  .secondary-action { background:#eef3ef; color:#315d45; }
  .text-button { border:0; background:transparent; color:#526e5b; cursor:pointer; }
  .message { padding:11px 13px; border-radius:8px; font-size:12px; margin:10px 0; }
  .error-message { background:#fff0ed; color:#a43e2e; }
  .success-message { background:#eaf5ee; color:#23633e; }
  .product-form-overlay { position:fixed; inset:0; z-index:3000; display:flex; align-items:center; justify-content:center; padding:24px; background:rgba(18,31,23,.48); backdrop-filter:blur(5px); }
  .product-form-panel { width:min(900px,100%); max-height:min(90vh,900px); overflow:auto; overscroll-behavior:contain; padding:0; border:1px solid rgba(255,255,255,.75); border-radius:20px; box-shadow:0 24px 80px rgba(12,28,18,.24); background:#fbfcfa; }
  .product-form-panel > .panel-title { position:sticky; top:0; z-index:2; display:flex; align-items:center; justify-content:space-between; gap:16px; padding:22px 26px 18px; margin:0; background:rgba(255,255,255,.96); border-bottom:1px solid #e9eee9; backdrop-filter:blur(12px); }
  .product-form-panel > .panel-title h2 { margin:3px 0 5px; color:#203027; font-size:22px; letter-spacing:-.4px; }
  .product-form-panel > .panel-title p { margin:0; color:var(--muted); font-size:12px; }
  .product-form-panel > .panel-title .text-button { min-width:68px; min-height:40px; border:1px solid var(--line); border-radius:9px; background:#fff; font-weight:700; }
  .health-tag-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.health-tag-option{display:flex!important;align-items:center;gap:9px;padding:11px;border:1px solid #e6ebe4;border-radius:9px;background:#fafcf9;color:#26372d!important}.health-tag-option input{width:16px!important;min-height:16px;padding:0!important;accent-color:#315d45}.health-tag-option span{font-size:11px;font-weight:650}
  .product-form-panel .form-actions { position:sticky; bottom:0; z-index:2; padding:14px 22px; margin:0; border-top:1px solid #e8ede8; background:rgba(255,255,255,.97); backdrop-filter:blur(12px); }
  .product-form-panel .form-actions button { min-width:120px; min-height:44px; border-radius:10px; }
  .product-form-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin-top:14px; }
  .product-form-grid label { display:grid; gap:6px; font-size:11px; color:var(--muted); }
  .product-form-grid input,.product-form-grid select { min-width:0; width:100%; box-sizing:border-box; border:1px solid var(--line); border-radius:8px; padding:10px 11px; background:#fff; color:#203027; font:inherit; font-size:12px; }
  .price-section-title { margin:18px 0 0; font:700 12px Manrope; }
  .toggle-field { align-content:center; }
  .toggle-field span { display:flex; align-items:center; gap:8px; min-height:38px; color:#26372d; }
  .form-hint { color:var(--muted); font-size:11px; margin:12px 0 0; }
  .price-grid { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .form-actions { display:flex; justify-content:flex-end; gap:9px; margin-top:18px; }
  .catalog-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 12px;min-width:0}
  .catalog-heading{min-width:0}.catalog-kicker{font-size:10px;letter-spacing:.1em;color:#647c69;font-weight:800}.catalog-heading h1{font-size:clamp(20px,3vw,28px);line-height:1.15;margin:3px 0 0;letter-spacing:-.65px;color:#20372a}
  .catalog-add{flex:0 0 auto;white-space:nowrap;min-height:44px;display:flex;align-items:center;gap:5px;background:linear-gradient(135deg,#244c36,#397a51);box-shadow:0 4px 12px #315d4522}
  .catalog-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-bottom:12px}.catalog-summary button{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:3px;min-width:0;min-height:57px;padding:8px 11px;border:1px solid #dfe9e0;border-radius:12px;background:#fff;color:#22392a;cursor:pointer;text-align:left}.catalog-summary button.chosen{background:#e7f2e9;border-color:#81ad8d;box-shadow:inset 0 0 0 1px #81ad8d}.catalog-summary span{font-size:11px;font-weight:650;display:flex;align-items:center;gap:5px;white-space:nowrap}.catalog-summary strong{font-size:21px;line-height:1;font-variant-numeric:tabular-nums}.summary-dot,.catalog-status i{display:inline-block;width:7px;height:7px;border-radius:50%;background:#38834e;flex-shrink:0}.summary-dot.inactive-dot{background:#bc7d24}
  .catalog-list{min-width:0;padding:12px;border:1px solid #dfe9e0;border-radius:16px;background:#f7faf7}
  .catalog-toolbar{display:grid;grid-template-columns:minmax(0,1fr) minmax(105px,190px) 44px;gap:8px;align-items:center;min-width:0}.catalog-search{display:flex;min-width:0;align-items:center;gap:8px;border:1px solid #dbe5db;border-radius:10px;padding:0 10px;background:#fff}.catalog-search svg{width:18px;height:18px;flex:0 0 18px;color:#527361}.catalog-search input,.catalog-toolbar select{box-sizing:border-box;width:100%;min-width:0;min-height:44px;color:#20372a;font:inherit;font-size:13px;background:#fff;border:0}.catalog-search input{padding:7px 0;border-radius:0;outline-offset:-2px}.catalog-toolbar select{border:1px solid #dbe5db;border-radius:10px;padding:8px}.catalog-refresh,.catalog-pager button{display:grid;place-items:center;min-width:44px;min-height:44px;border-radius:10px;border:1px solid #dbe5db;background:#fff;color:#315d45;font-size:23px;cursor:pointer}.catalog-refresh:disabled,.catalog-pager button:disabled,.catalog-footer button:disabled,.catalog-edit:disabled,.catalog-status-action:disabled{opacity:.45;cursor:not-allowed}
  .catalog-page-top{display:flex;align-items:center;gap:10px;color:#547063;margin:9px 0;font-size:11px;min-width:0}.catalog-page-top small{flex:1;min-width:0;font-size:11px}.catalog-page-top>span{white-space:nowrap}.catalog-pager{display:flex;gap:5px}.catalog-pager button{font-size:21px}
  .catalog-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:start}
  .catalog-card{min-width:0;overflow:hidden;border:1px solid #e0e9e1;border-radius:12px;background:#fff;box-shadow:0 2px 7px #21462f08}.catalog-card.expanded{border-color:#91b59a}
  .catalog-identity{width:100%;min-width:0;display:flex;align-items:center;gap:8px;min-height:55px;padding:8px 10px;text-align:left;background:none;border:0;color:inherit;cursor:pointer}
  .product-monogram{display:grid;place-items:center;flex:0 0 36px;height:36px;border-radius:10px;background:linear-gradient(145deg,#e7f5e7,#cfe6d4);color:#2b6441;font-weight:800;font-size:13px;letter-spacing:-.25px}
  .catalog-identity-text{flex:1;min-width:0;display:grid;gap:3px}.catalog-identity-text strong{font-size:13px;line-height:1.25;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere;color:#20372a}.catalog-identity-text small{font-size:10px;color:#6c8073;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .catalog-status{display:flex;align-items:center;gap:4px;flex:0 0 auto;font-size:10px;font-weight:700;background:#eaf5ed;color:#23633e;padding:4px 7px;border-radius:999px;white-space:nowrap}.catalog-status.is-inactive{background:#fff1df;color:#8a5200}.catalog-status.is-inactive i{background:#bc7d24}.catalog-chevron{font-size:13px;color:#718678;flex:0 0 auto}
  .catalog-card-foot{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;gap:7px;align-items:center;border-top:1px solid #edf1ed;padding:4px 10px}.catalog-price{min-width:0;display:grid;gap:2px}.catalog-price small{font-size:10px;color:#687c6e}.catalog-price strong{font-size:13px;font-variant-numeric:tabular-nums;color:#274632;overflow-wrap:anywhere}.catalog-edit{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:44px;padding:0 8px;border:0;background:#eef5ef;color:#315d45;border-radius:8px;font-size:12px;font-weight:750;cursor:pointer}.catalog-edit svg{width:15px;height:15px}
  .catalog-details{display:grid;gap:9px;padding:10px 12px 12px;border-top:1px solid #e8efe8;background:#f8fbf8}.catalog-details h3{font-size:13px;margin:0;overflow-wrap:anywhere}.catalog-facts{display:flex;flex-wrap:wrap;gap:5px;font-size:10px}.catalog-facts span{padding:4px 6px;background:white;border:1px solid #dfeae0;border-radius:6px;overflow-wrap:anywhere;min-width:0;max-width:100%}.catalog-extra-prices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}.catalog-status-action{min-height:44px;background:#fff;border:1px solid #dbe5db;border-radius:8px;color:#315d45;font-size:12px;font-weight:700;cursor:pointer}
  .catalog-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;font-size:12px;color:#547063}.catalog-footer button{min-height:44px}
  .empty-state{min-height:150px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;text-align:center;color:var(--muted);font-size:12px}.empty-state strong{color:#26372d;font-size:14px}
  @media(max-width:850px){.product-form-grid,.price-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.catalog-grid{grid-template-columns:1fr}}
  @media(max-width:560px){
    .product-form-overlay{inset:0 0 76px;align-items:stretch;padding:0;background:rgba(18,31,23,.42)}
    .product-form-panel{width:100%;max-height:100%;height:100%;border:0;border-radius:0;box-shadow:none}
    .product-form-panel>.panel-title{padding:16px 17px 14px}.product-form-panel>.panel-title h2{font-size:19px}
    .product-form-panel .form-actions{padding:12px 14px;padding-bottom:calc(12px + env(safe-area-inset-bottom));gap:9px}.product-form-panel .form-actions button{flex:1;min-width:0}
    .product-form-grid,.price-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
    .catalog-head{gap:5px;margin-bottom:8px}.catalog-heading h1{font-size:21px}.catalog-kicker{font-size:9px}.catalog-add{padding:8px 10px;font-size:12px}
    .catalog-summary{gap:5px;margin-bottom:8px}.catalog-summary button{padding:7px;min-height:52px}.catalog-summary strong{font-size:19px}.catalog-summary span{font-size:10px;gap:3px}
    .catalog-list{padding:7px;border-radius:12px}.catalog-toolbar{grid-template-columns:minmax(0,1fr) 44px;gap:5px}.catalog-search{grid-column:1/-1}.catalog-toolbar select{grid-column:1}
    .catalog-page-top{margin:4px 0;gap:5px}.catalog-page-top>span{font-size:10px}
    .catalog-grid{gap:5px}.catalog-card{border-radius:10px}.catalog-identity{padding:6px 8px;gap:6px;min-height:48px}.product-monogram{flex-basis:31px;height:31px;border-radius:8px;font-size:11px}.catalog-status{font-size:9px;padding:4px 5px;gap:3px}.catalog-status i{width:6px;height:6px}.catalog-card-foot{padding:2px 8px;gap:6px}.catalog-price strong{font-size:12px}.catalog-edit{min-height:44px;padding:0 7px}.catalog-identity-text strong{font-size:12px}
  }
  /* One scrollable field group at a time; controls and error feedback remain visible. */
  .product-form-panel{display:flex;flex-direction:column;overflow:hidden;min-height:0;width:min(720px,100%);height:min(660px,90dvh)}
  .product-form-panel>.panel-title{flex:none;position:static;padding:11px 15px;gap:8px}
  .product-form-panel>.panel-title h2{font-size:20px;margin:0}
  .product-form-panel>.panel-title .text-button{min-height:44px}
  .editor-product-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .product-form-panel>.panel-title>div{min-width:0}
  .editor-nav{flex:none;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;padding:7px 11px;background:#f4f8f4;border-bottom:1px solid #dfe9df}
  .editor-nav button{min-width:0;min-height:44px;font-size:12px;font-weight:750;line-height:1.15;padding:5px;border:1px solid #dbe5db;background:#fff;color:#315d45;border-radius:8px}
  .editor-nav button.chosen{background:#315d45;color:white;border-color:#315d45}
  .editor-error-dot{display:inline-grid;place-items:center;background:#a72424;color:#fff;border-radius:50%;width:15px;height:15px;font-size:10px;margin-left:3px}
  .editor-error{flex:none;margin:6px 12px 0;padding:8px 10px;border-radius:8px;background:#fff0ed;color:#9a291e;font-size:12px;max-height:80px;overflow:auto}
  .editor-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:10px 14px}
  .editor-section[hidden]{display:none!important}
  .editor-section h3{font-size:13px;margin:0 0 8px;color:#315d45}
  .editor-section .product-form-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:0}
  .editor-section label{min-width:0;gap:4px;font-size:11px;line-height:1.2}
  .editor-section .editor-wide{grid-column:1/-1}
  .editor-section .product-form-grid input:not([type=checkbox]),.editor-section .product-form-grid select{min-height:44px;font-size:16px;padding:7px 9px}
  .editor-section .product-form-grid small{line-height:1.25;font-size:10px;overflow-wrap:anywhere}
  .editor-section .toggle-field{min-height:44px;grid-column:1/-1;border:1px solid #e3ebe4;border-radius:8px;padding:0 8px}
  .editor-section .toggle-field span{min-height:44px}
  .editor-section .toggle-field input[type=checkbox]{flex:none;width:18px;min-height:18px;accent-color:#315d45}
  .editor-section .health-tag-option{min-height:44px;padding:7px;gap:5px}
  .editor-section .health-tag-grid{gap:5px}
  .product-form-panel .form-actions{position:static;flex:none;margin:0;padding:8px 12px;gap:8px}
  @media(max-width:560px){.product-form-panel{height:100%;max-height:100%;width:100%}.product-form-panel>.panel-title{padding:8px 12px}.editor-nav{padding:5px 8px;gap:4px}.editor-nav button{font-size:11px;padding:3px}.editor-body{padding:8px 10px}.editor-section .product-form-grid{gap:8px}.product-form-panel .form-actions{padding:8px 10px calc(8px + env(safe-area-inset-bottom))}}
</style>

