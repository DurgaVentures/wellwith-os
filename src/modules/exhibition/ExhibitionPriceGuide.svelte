<script lang="ts">
  import { getDoc, getDocs, collection, doc } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { canAccessModule } from '../../permissions/rbac';

  let {embedded=false}:{embedded?:boolean}=$props();
  type PriceRow = {
    id: string;
    sku: string;
    name: string;
    category: string;
    unit: string;
    mrp: number|null;
    retail: number;
    cost: number;
    status: 'active' | 'inactive';
  };

  let rows = $state<PriceRow[]>([]);
  let loading = $state(true);
  let error = $state('');
  let search = $state('');
  let category = $state('all');
  let showInactive = $state(false);
  let authorized = $state(false);

  const categories = $derived([...new Set(rows.map(row => row.category).filter(Boolean))].sort());
  const filtered = $derived(rows.filter(row => {
    if (!showInactive && row.status !== 'active') return false;
    if (category !== 'all' && row.category !== category) return false;
    const term = search.trim().toLowerCase();
    return !term || [row.name, row.sku, row.category].some(value => value.toLowerCase().includes(term));
  }));

  const money = (value: number) => new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 2
  }).format(value);

  async function load() {
    error = '';
    if (!db || !auth?.currentUser) {
      authorized = false;
      rows = [];
      loading = false;
      error = 'Sign in with your WELLWITH OS staff account to continue.';
      return;
    }
    loading = true;
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      const role = profile.data()?.role;
      if (!profile.exists() || profile.data()?.status !== 'active' || !canAccessModule(role, 'exhibitionPriceGuide')) {
        authorized = false;
        rows = [];
        throw new Error('You do not have permission to view the internal exhibition price guide.');
      }
      authorized = true;
      const snapshot = await getDocs(collection(db, 'products'));
      rows = snapshot.docs.map(item => {
        const value = item.data();
        return {
          id: item.id,
          sku: String(value.sku ?? ''),
          name: String(value.name ?? 'Unnamed product'),
          category: String(value.category ?? 'Uncategorised'),
          unit: String(value.unit ?? 'pcs'),
          mrp: typeof value.mrp==='number'&&Number.isFinite(value.mrp)&&value.mrp>0?value.mrp:null,
          retail: Number(value.retailPrice ?? 0),
          cost: Number(value.purchaseCost ?? 0),
          status: value.status === 'inactive' ? 'inactive' as const : 'active' as const
        };
      }).sort((a, b) => a.name.localeCompare(b.name));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Unable to load product prices.';
    } finally {
      loading = false;
    }
  }

  if (auth) {
    observeComponentAuth(auth, () => { void load(); });
  } else {
    loading = false;
    error = 'Firebase Authentication is not configured.';
  }
</script>

<svelte:head>
  <title>Exhibition Price Guide · WELLWITH OS</title>
  <meta name="robots" content="noindex,nofollow" />
</svelte:head>

<div class="price-guide">
  <header class="heading" class:embedded>
    <div>
      {#if !embedded}<p class="eyebrow">INTERNAL · EXHIBITION SALES</p>{/if}
      {#if embedded}<h2>Price guide</h2>{:else}<h1>Exhibition Price Guide</h1>{/if}
      {#if !embedded}<p class="subheading">Quickly check product MRP and purchase cost before discussing a discount.</p>{/if}
    </div>
    <button class="refresh" onclick={load} disabled={loading}>↻ Refresh</button>
  </header>

  <div class="notice"><strong>Internal only:</strong> do not share purchase costs with customers.</div>

  {#if error}<div class="error" role="alert">{error}</div>{/if}

  <section class="toolbar" aria-label="Product filters">
    <input aria-label="Search products" bind:value={search} placeholder="Search product name or SKU…" />
    <div class="filter-options"><select aria-label="Filter by category" bind:value={category}>
      <option value="all">All categories</option>
      {#each categories as item}<option value={item}>{item}</option>{/each}
    </select>
    <label class="inactive-toggle"><input type="checkbox" bind:checked={showInactive} /> Include inactive</label></div>
  </section>

  {#if loading}
    <div class="empty">Loading current product prices…</div>
  {:else if !error && filtered.length === 0}
    <div class="empty">No matching products found.</div>
  {:else if authorized}
    <div class="summary"><strong>{filtered.length}</strong><span>products shown</span></div>
    <div class="desktop-table">
      <table>
        <thead><tr><th>Product</th><th>SKU</th><th>MRP</th><th>Retail</th><th>Purchase cost</th><th>Unit</th></tr></thead>
        <tbody>
          {#each filtered as row (row.id)}
            <tr class:inactive={row.status === 'inactive'}>
              <td><strong>{row.name}</strong><small>{row.category}{row.status === 'inactive' ? ' · Inactive' : ''}</small></td>
              <td>{row.sku || '—'}</td>
              <td class="price">{row.mrp==null?'Not set':money(row.mrp)}</td>
              <td class="price">{money(row.retail)}</td>
              <td class="cost">{money(row.cost)}</td>
              <td>{row.unit}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <div class="mobile-list">
      {#each filtered as row (row.id)}
        <article class="product-card">
          <div class="product-name"><strong>{row.name}</strong><span>{row.sku || 'No SKU'} · {row.category}{row.status === 'inactive' ? ' · Inactive' : ''}</span></div>
          <div class="prices">
            <div><span>MRP</span><strong class="price">{row.mrp==null?'Not set':money(row.mrp)}</strong></div>
            <div><span>Retail</span><strong class="price">{money(row.retail)}</strong></div>
            <div><span>Purchase cost</span><strong class="cost">{money(row.cost)}</strong></div>
          </div>
          <small>Per {row.unit}</small>
        </article>
      {/each}
    </div>
    <footer>Prices are read directly from Product Master. If a price is incorrect, ask an authorised manager to update Product Master.</footer>
  {/if}
</div>

<style>
  .price-guide{color:#203027}
  .heading{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;margin-bottom:18px}
  .eyebrow{font-size:10px;font-weight:800;letter-spacing:1.2px;color:#47745a;margin:0 0 7px}
  h1{font-size:clamp(22px,4vw,30px);letter-spacing:-.6px;margin:0}
  .subheading{color:#718076;font-size:13px;margin:7px 0 0}
  .refresh{border:0;border-radius:9px;background:#315d45;color:#fff;padding:11px 15px;font-weight:700;cursor:pointer}
  .refresh:disabled{opacity:.55}
  .notice{padding:12px 14px;border:1px solid #ead9aa;background:#fff8e8;color:#76531c;border-radius:10px;font-size:12px;margin-bottom:14px}
  .error{padding:12px 14px;background:#fff0ed;color:#a43e2e;border-radius:9px;font-size:12px;margin-bottom:14px}
  .toolbar{display:grid;grid-template-columns:minmax(180px,1fr) minmax(160px,230px) auto;gap:10px;margin-bottom:14px}
  .toolbar input:not([type=checkbox]),.toolbar select{width:100%;box-sizing:border-box;border:1px solid #dce5dd;border-radius:9px;background:#fff;padding:12px;font:inherit;font-size:13px}
  .inactive-toggle{display:flex;align-items:center;gap:7px;color:#657369;font-size:12px;white-space:nowrap}
  .summary{font-size:12px;color:#718076;margin:8px 0 10px}.summary strong{color:#203027;font-size:16px;margin-right:5px}
  .desktop-table{overflow:auto;background:#fff;border:1px solid #e5ebe5;border-radius:12px}
  table{width:100%;border-collapse:collapse;text-align:left;font-size:13px}
  th{background:#f6f9f6;color:#657369;font-size:11px;font-weight:700;padding:13px 14px}
  td{padding:14px;border-top:1px solid #edf1ed}
  td strong,td small{display:block}td small{color:#829087;font-size:11px;margin-top:4px}
  .price{color:#244f37;font-weight:800;font-variant-numeric:tabular-nums}
  .cost{color:#8a4c1d;font-weight:800;font-variant-numeric:tabular-nums}
  tr.inactive{opacity:.58}
  .mobile-list{display:none}
  .product-card{background:#fff;border:1px solid #e5ebe5;border-radius:12px;padding:14px;margin-bottom:10px}
  .product-name strong,.product-name span{display:block}.product-name strong{font-size:14px}.product-name span{font-size:11px;color:#829087;margin-top:4px}
  .prices{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:13px 0 8px;margin-top:10px;border-top:1px solid #edf1ed}
  .prices span{display:block;font-size:10px;color:#829087;margin-bottom:5px}.prices strong{font-size:16px}
  .product-card>small{color:#829087;font-size:10px}
  .empty{padding:42px 15px;text-align:center;color:#718076;background:#fff;border:1px dashed #dce5dd;border-radius:12px}
  footer{font-size:11px;color:#829087;margin-top:13px;line-height:1.5}
  @media(max-width:650px){.heading{align-items:stretch;flex-direction:column}.refresh{width:100%;min-height:42px}.toolbar{grid-template-columns:1fr}.inactive-toggle{padding:4px 0}.desktop-table{display:none}.mobile-list{display:block}}
.heading.embedded{margin:0;gap:8px}.heading.embedded>div{flex:0 1 auto;min-width:0}.heading.embedded h1{font-size:18px}.toolbar input,.toolbar select{min-width:0;max-width:100%}
.price-guide{min-width:0;display:grid;gap:7px}.heading,.heading.embedded{margin:0;display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:6px}.heading h2{font-size:17px;letter-spacing:-.2px;margin:0;color:#294634}.heading.embedded .refresh,.refresh{width:auto;min-height:38px;padding:6px 9px;font-size:11px;white-space:nowrap;flex:0 0 auto;border:1px solid #cdded0;background:#fff;color:#315d45}
.notice{margin:0;padding:6px 8px;border-radius:8px;font-size:11px;line-height:1.4;background:#fff8e8}.error{margin:0}.toolbar{margin:0;gap:6px;grid-template-columns:minmax(0,1fr) minmax(0,auto);align-items:center}.filter-options{display:flex;align-items:center;gap:8px;min-width:0}.filter-options select{min-width:0;flex:1}.toolbar input:not([type=checkbox]),.toolbar select{padding:7px 8px;min-height:38px;font-size:13px}.inactive-toggle{padding:0;font-size:11px;gap:5px;min-height:36px}.inactive-toggle input{width:16px;height:16px;accent-color:#315d45}.summary{margin:1px 0;font-size:11px}.summary strong{font-size:14px}
.desktop-table{border-radius:10px}th,td{padding:8px 10px}.product-card{padding:8px 9px;margin:0;border:0;border-bottom:1px solid #e6ece6;border-radius:0;min-width:0;display:grid;gap:5px}.mobile-list{border:1px solid #dce6df;border-radius:10px;background:white;overflow:hidden}.product-card:last-child{border-bottom:0}.product-name strong{font-size:13px;overflow-wrap:anywhere;line-height:1.25}.product-name span{font-size:10px;margin-top:2px;overflow-wrap:anywhere}.prices{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;padding:4px 0 0;margin:0;border-top:0}.prices span{margin:0 0 2px;font-size:10px}.prices strong{font-size:14px;overflow-wrap:anywhere}.product-card>small{font-size:10px}.price-guide footer{margin:2px 0}.empty{padding:20px 10px}
@media(max-width:650px){.toolbar{grid-template-columns:minmax(0,1fr)}.filter-options{justify-content:space-between}.filter-options select{max-width:58%}.product-card{grid-template-columns:minmax(0,1fr);gap:5px}}
@media(max-width:360px){.prices strong{font-size:13px}.prices span{font-size:9px}}
</style>
