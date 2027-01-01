<script lang="ts">
  import RecordPager from '../shared/RecordPager.svelte';
  import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { canAccessModule } from '../../permissions/rbac';
  import StoreQuantityOffers from './StoreQuantityOffers.svelte';
  import StorePushCampaigns from './StorePushCampaigns.svelte';

  type Product = { id: string; name: string; sku: string; onlinePrice: number; minimumOnlinePrice:number; status: string };
  type Rule = { triggerProductId: string; recommendedProductId: string };
  type Campaign = {
    id: string; name: string; type: 'cross_sell' | 'up_sell'; rules: Rule[];
    headline: string; message: string; ctaLabel: string; active: boolean;
    startsAt: string; endsAt: string; priority: number;
    impressions: number; accepted: number; dismissed: number;
  };

  let products = $state<Product[]>([]);
  let campaigns = $state<Campaign[]>([]);
  type NewYearReview={checkoutActive?:boolean;hsnRevalidationReady?:boolean;currentOfferDigest?:string;hsnCode?:string;gstRate?:number;config?:unknown;quantityConfig?:unknown;upgradeReady:boolean;priorOfferDigest?:string;maxQuantity:number;ready:boolean;productName:string;floorPaise:number;productRevision:string};
  let newYearReview=$state<NewYearReview|null>(null),newYearBusy=$state(false);
  async function reviewNewYear(save:false|true|'upgrade'|'hsn'=false){if(!functions||newYearBusy)return;newYearBusy=true;error='';try{const result=await httpsCallable(functions,'createCustomerCheckoutOrder')({action:save==='hsn'?'newYearHsnReviewSave':save==='upgrade'?'newYearUpgradeSave':save?'newYearSave':'newYearReview',...(save?{confirmed:true,expectedProductRevision:newYearReview?.productRevision,...(save==='upgrade'?{expectedPriorOfferDigest:newYearReview?.priorOfferDigest}:save==='hsn'?{expectedOfferDigest:newYearReview?.currentOfferDigest}:{})}:{})});newYearReview=result.data as NewYearReview;if(save)notice=save==='hsn'?'Exact HSN revision reviewed. The ₹700 checkout and existing order terms are unchanged.':save==='upgrade'?'Multi-bottle offer saved. Existing reservations retain their original terms.':'New Year offer saved for 1 January IST only.';}catch(e){error=e instanceof Error?e.message:'Unable to review offer.';}finally{newYearBusy=false;}}
  let promotionSection=$state<'quantity'|'recommendations'|'push'|'newyear'>('quantity');
  let recommendationSearch=$state(''),recommendationPage=$state(1);const recommendationPageSize=12;
  const filteredRecommendations=$derived(campaigns.filter(c=>!recommendationSearch.trim()||[c.name,c.headline,c.message,c.type].join(' ').toLowerCase().includes(recommendationSearch.trim().toLowerCase())));
  const currentRecommendationPage=$derived(Math.min(recommendationPage,Math.max(1,Math.ceil(filteredRecommendations.length/recommendationPageSize))));
  const visibleRecommendations=$derived(filteredRecommendations.slice((currentRecommendationPage-1)*recommendationPageSize,currentRecommendationPage*recommendationPageSize));
  let loading = $state(true);
  let saving = $state(false);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let editingId = $state('');
  let name = $state('');
  let type = $state<'cross_sell' | 'up_sell'>('cross_sell');
  let triggerProductId = $state('');
  let recommendedProductId = $state('');
  let headline = $state('Complete your routine');
  let message = $state('Add this complementary WELLWITH product to your order.');
  let ctaLabel = $state('Add to cart');
  let startsAt = $state('');
  let endsAt = $state('');
  let priority = $state(10);
  let active = $state(true);

  const productOptions = $derived(products.filter(product => product.status === 'active'));
  const triggerProduct = $derived(productOptions.find(product => product.id === triggerProductId) ?? null);
  const recommendedProduct = $derived(productOptions.find(product => product.id === recommendedProductId) ?? null);
  const fmt = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value || 0);

  function resetForm() {
    editingId = '';
    name = '';
    type = 'cross_sell';
    triggerProductId = '';
    recommendedProductId = '';
    headline = 'Complete your routine';
    message = 'Add this complementary WELLWITH product to your order.';
    ctaLabel = 'Add to cart';
    startsAt = '';
    endsAt = '';
    priority = 10;
    active = true;
  }

  async function load() {
    error = '';
    if (!auth?.currentUser || !db || !functions) {
      authorized = false;
      loading = false;
      error = 'Sign in with an active Owner or Super Admin account.';
      return;
    }
    loading = true;
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      const role = profile.exists() ? String(profile.data().role ?? '') : '';
      authorized = profile.exists() && profile.data().status === 'active' && canAccessModule(role, 'salesRecommendations');
      if (!authorized) throw new Error('Only Super Admin and Owner can manage sales recommendations.');
      const [productSnapshot, result] = await Promise.all([
        getDocs(query(collection(db, 'products'), where('status', '==', 'active'))),
        httpsCallable(functions, 'manageSalesRecommendations')({ action: 'list' })
      ]);
      products = productSnapshot.docs.map(item => {
        const data = item.data();
        return { id: item.id, name: String(data.name ?? ''), sku: String(data.sku ?? ''), onlinePrice: Number(data.onlinePrice ?? 0), minimumOnlinePrice:Number(data.minimumOnlinePrice??0), status: String(data.status ?? '') };
      }).sort((a, b) => a.name.localeCompare(b.name));
      const data = result.data as { campaigns: Campaign[] };
      campaigns = Array.isArray(data.campaigns) ? data.campaigns : [];
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to load sales recommendations.';
    } finally {
      loading = false;
    }
  }

  function editCampaign(campaign: Campaign) {
    editingId = campaign.id;
    name = campaign.name;
    type = campaign.type;
    triggerProductId = campaign.rules[0]?.triggerProductId ?? '';
    recommendedProductId = campaign.rules[0]?.recommendedProductId ?? '';
    headline = campaign.headline;
    message = campaign.message;
    ctaLabel = campaign.ctaLabel;
    startsAt = campaign.startsAt;
    endsAt = campaign.endsAt;
    priority = campaign.priority;
    active = campaign.active;
    error = '';
    notice = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveCampaign() {
    error = '';
    notice = '';
    if (!authorized || !functions) return;
    if (name.trim().length < 3 || !triggerProductId || !recommendedProductId || triggerProductId === recommendedProductId) {
      error = 'Enter a campaign name and select two different Product Master products.';
      return;
    }
    const rules: Rule[] = [{ triggerProductId, recommendedProductId }];
    saving = true;
    try {
      await httpsCallable(functions, 'manageSalesRecommendations')({
        action: 'save', campaignId: editingId || undefined, name: name.trim(), type, rules,
        headline: headline.trim(), message: message.trim(), ctaLabel: ctaLabel.trim(),
        startsAt, endsAt, priority: Number(priority), active
      });
      notice = editingId ? 'Recommendation campaign updated.' : 'Recommendation campaign created.';
      resetForm();
      await load();
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to save this recommendation.';
    } finally {
      saving = false;
    }
  }

  async function setCampaignActive(campaign: Campaign, nextActive: boolean) {
    if (!functions) return;
    error = '';
    notice = '';
    try {
      await httpsCallable(functions, 'manageSalesRecommendations')({
        action: 'save', campaignId: campaign.id, name: campaign.name, type: campaign.type,
        rules: campaign.rules, headline: campaign.headline, message: campaign.message,
        ctaLabel: campaign.ctaLabel, startsAt: campaign.startsAt, endsAt: campaign.endsAt,
        priority: campaign.priority, active: nextActive
      });
      notice = nextActive ? 'Campaign activated.' : 'Campaign paused.';
      await load();
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to update campaign status.';
    }
  }

  async function deleteCampaign(campaign: Campaign) {
    if (!functions || !window.confirm('Delete "' + campaign.name + '"? Its recommendation rules will stop immediately.')) return;
    error = '';
    notice = '';
    try {
      await httpsCallable(functions, 'manageSalesRecommendations')({ action: 'delete', campaignId: campaign.id });
      notice = 'Campaign deleted.';
      if (editingId === campaign.id) resetForm();
      await load();
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to delete campaign.';
    }
  }

  if (auth) {
    observeComponentAuth(auth, () => { loading = true; void load(); });
  } else {
    loading = false;
    error = 'Firebase Authentication is not configured.';
  }
</script>

<div class="promotion-workspace"><header class="promotion-header">
  <div>
    <p class="eyebrow">ONLINE STORE · SALES GROWTH</p>
    <h1>Offers &amp; Promotions</h1>
    <p class="muted">Manage quantity offers, complementary product recommendations and higher-value alternatives.</p>
  </div>
  <button class="secondary-action" onclick={load} disabled={loading}>Refresh</button>
</header>

{#if error}<div class="message error-message">{error}</div>{/if}
{#if notice}<div class="message success-message">{notice}</div>{/if}

{#if authorized}
  <nav class="promotion-tabs" aria-label="Offers and promotions sections"><button type="button" class:active={promotionSection==='newyear'} aria-pressed={promotionSection==='newyear'} onclick={()=>{promotionSection='newyear';void reviewNewYear();}}>New Year offer</button><button type="button" class:active={promotionSection==='quantity'} aria-pressed={promotionSection==='quantity'} onclick={()=>promotionSection='quantity'}>Quantity offers</button><button type="button" class:active={promotionSection==='recommendations'} aria-pressed={promotionSection==='recommendations'} onclick={()=>promotionSection='recommendations'}>Recommendations</button><button type="button" class:active={promotionSection==='push'} aria-pressed={promotionSection==='push'} onclick={()=>promotionSection='push'}>Push notifications</button></nav>
  <!-- The existing workflows stay mounted while hidden during navigation, preserving drafts and in-flight preview/confirmation state. -->
  {#if promotionSection==='newyear'}<section class="promotion-pane"><h2>New Year offer · 1 January IST</h2><p>Every verified customer: ₹700 per bottle prepaid, one gift per promotional order, free delivery. Ends automatically at midnight.</p><p>Staff will include one free gift in the box manually.</p><button type="button" disabled={newYearBusy} onclick={()=>void reviewNewYear()}>Review offer</button>{#if newYearReview}<p>{newYearReview.productName} · current floor ₹{newYearReview.floorPaise/100}</p>{#if newYearReview.quantityConfig}{#if newYearReview.checkoutActive}<strong>Multi-bottle offer active · up to {newYearReview.maxQuantity} bottles in one redemption. Existing reserved orders unchanged.</strong>{:else}<strong>Checkout paused · Product Master revision requires review.</strong>{#if newYearReview.hsnRevalidationReady}<p>Current HSN {newYearReview.hsnCode} · GST {newYearReview.gstRate}%. Confirm the same ₹700 price, one gift, free delivery and midnight expiry for new orders. Existing orders and broadcasts remain unchanged.</p><button type="button" disabled={newYearBusy} onclick={()=>void reviewNewYear('hsn')}>Confirm HSN correction and restore checkout</button>{/if}{/if}{:else if newYearReview.config}<strong>Original one-bottle offer active.</strong><p>Enable ₹700 each for multiple bottles in one redemption. Existing reserved and completed orders keep their original terms.</p><button type="button" disabled={newYearBusy||!newYearReview.upgradeReady} onclick={()=>void reviewNewYear('upgrade')}>Confirm multi-bottle offer</button>{:else}<button type="button" disabled={newYearBusy||!newYearReview.ready} onclick={()=>void reviewNewYear(true)}>Confirm ₹700 offer for 1 January</button>{/if}{/if}</section>{/if}
  <div class="promotion-pane" hidden={promotionSection!=='push'}><StorePushCampaigns/></div>
  <div class="promotion-pane" hidden={promotionSection!=='quantity'}><StoreQuantityOffers products={productOptions}/></div>
  <div class="promotion-pane" hidden={promotionSection!=='recommendations'}>
  <section class="panel recommendation-form">
    <div class="panel-heading">
      <div>
        <p class="form-kicker">CAMPAIGN CONFIGURATION</p>
        <h2>{editingId ? 'Edit recommendation' : 'Create recommendation'}</h2>
        <p>Products are selected from Product Master. Their existing customer-specific online prices remain in effect.</p>
      </div>
      {#if editingId}<button class="secondary-action" onclick={resetForm}>Cancel edit</button>{/if}
    </div>

    <div class="form-grid">
      <label>Campaign name<input bind:value={name} maxlength="80" placeholder="e.g. Hair-care routine" /></label>
      <label>Recommendation type
        <select bind:value={type}>
          <option value="cross_sell">Cross-sell · Complementary product</option>
          <option value="up_sell">Up-sell · Higher-value alternative</option>
        </select>
      </label>
      <label>When customer adds<select bind:value={triggerProductId}><option value="">Select trigger product</option>{#each productOptions as product (product.id)}<option value={product.id}>{product.name} · {product.sku}</option>{/each}</select></label>
      <label>Recommend this product<select bind:value={recommendedProductId}><option value="">Select recommended product</option>{#each productOptions as product (product.id)}<option value={product.id} disabled={product.id === triggerProductId}>{product.name} · {product.sku}</option>{/each}</select></label>
    </div>

    <p class="form-hint">{type === 'cross_sell' ? 'Cross-sell campaigns automatically recommend both ways: trigger → recommended product and recommended product → trigger.' : 'Up-sell campaigns recommend the selected higher-value product when the trigger product is added.'}</p>

    <div class="form-grid">
      <label>Popup headline<input bind:value={headline} maxlength="90" /></label>
      <label>Button label<input bind:value={ctaLabel} maxlength="28" /></label>
      <label class="wide-field">Popup message<input bind:value={message} maxlength="180" /></label>
      <label>Start date (optional)<input type="date" bind:value={startsAt} /></label>
      <label>End date (optional)<input type="date" bind:value={endsAt} min={startsAt || undefined} /></label>
      <label>Priority (higher shows first)<input type="number" min="0" max="1000" step="1" bind:value={priority} /></label>
      <label class="checkbox-line"><input type="checkbox" bind:checked={active} /> Campaign active</label>
    </div>

    {#if triggerProduct && recommendedProduct}
      <div class="preview-strip">
        <span>Preview</span>
        <strong>{triggerProduct.name}</strong>
        <span>→</span>
        <strong>{recommendedProduct.name}</strong>
        <small>{type === 'cross_sell' ? 'Cross-sell' : 'Up-sell'} · {fmt(recommendedProduct.onlinePrice)} current Product Master online price</small>
      </div>
    {/if}
    <div class="form-actions">
      <button class="secondary-action" onclick={resetForm} disabled={saving}>Clear</button>
      <button class="primary-action" onclick={saveCampaign} disabled={saving || !authorized}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create campaign'}</button>
    </div>
  </section>

  <section class="campaign-list">
    <div class="section-heading"><div><h2>Recommendation campaigns</h2><p>Performance is counted when the popup is shown, the suggested product is added to cart, or the popup is dismissed.</p></div><span>{campaigns.length} campaigns</span></div>
    <input class="recommendation-search" aria-label="Search recommendation campaigns" placeholder="Search recommendations…" bind:value={recommendationSearch} oninput={()=>recommendationPage=1}/>
    {#if loading}
      <div class="panel empty-state">Loading campaigns…</div>
    {:else if filteredRecommendations.length===0}
      <div class="panel empty-state"><strong>{campaigns.length?'No matching campaigns':'No campaigns created'}</strong><p>{campaigns.length?'Clear the search to view all campaigns.':'Create your first product recommendation above.'}</p></div>
    {:else}
      <RecordPager page={currentRecommendationPage} pageSize={recommendationPageSize} total={filteredRecommendations.length} onPage={(next)=>recommendationPage=next} label="recommendations"/><div class="recommendation-grid">{#each visibleRecommendations as campaign (campaign.id)}
        <article class="panel campaign-card">
          <div class="campaign-top">
            <div><span class:up-sell={campaign.type === 'up_sell'} class="type-pill">{campaign.type === 'cross_sell' ? 'CROSS-SELL' : 'UP-SELL'}</span><h3>{campaign.name}</h3><p>{campaign.headline} · {campaign.message}</p></div>
            <span class:paused={!campaign.active} class="status-pill">{campaign.active ? 'Active' : 'Paused'}</span>
          </div>
          <div class="rule-list">
            {#each campaign.rules as rule}
              <div class="rule-row"><span>{products.find(product => product.id === rule.triggerProductId)?.name ?? 'Inactive / missing product'}</span><b>→</b><strong>{products.find(product => product.id === rule.recommendedProductId)?.name ?? 'Inactive / missing product'}</strong></div>
            {/each}
          </div>
          <div class="metrics">
            <div><span>Shown</span><strong>{campaign.impressions}</strong></div>
            <div><span>Added to cart</span><strong>{campaign.accepted}</strong></div>
            <div><span>Dismissed</span><strong>{campaign.dismissed}</strong></div>
            <div><span>Add-to-cart rate</span><strong>{campaign.impressions ? Math.round(campaign.accepted / campaign.impressions * 100) + '%' : '—'}</strong></div>
          </div>
          <div class="campaign-actions">
            <button class="secondary-action" onclick={() => editCampaign(campaign)}>Edit</button>
            <button class="secondary-action" onclick={() => setCampaignActive(campaign, !campaign.active)}>{campaign.active ? 'Pause' : 'Activate'}</button>
            <button class="danger-action" onclick={() => deleteCampaign(campaign)}>Delete</button>
          </div>
        </article>
      {/each}</div><RecordPager page={currentRecommendationPage} pageSize={recommendationPageSize} total={filteredRecommendations.length} onPage={(next)=>recommendationPage=next} label="recommendations"/>
    {/if}
  </section></div>
{/if}
</div>

<style>
  .page-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:18px;margin-bottom:22px}
  .eyebrow,.form-kicker{font-size:10px;font-weight:850;letter-spacing:1.7px;color:#8b815b;margin:0 0 7px}
  .page-heading h1{font-size:30px;letter-spacing:-1px;margin:0 0 6px;color:var(--text-primary,#253426)}
  .muted,.panel-heading p,.section-heading p{color:var(--text-secondary,#747d70);font-size:13px;margin:0;line-height:1.5}
  .panel{background:var(--surface,#fff);border:1px solid var(--border,#e5e8df);border-radius:15px;padding:20px}
  .recommendation-form{margin-bottom:28px}
  .panel-heading,.section-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:18px}
  .panel-heading h2,.section-heading h2{margin:0 0 5px;font-size:19px;color:var(--text-primary,#253426)}
  .form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 16px}
  label{display:block;color:var(--text-primary,#3d493a);font-size:12px;font-weight:750;margin:10px 0}
  input,select{display:block;width:100%;margin-top:7px;border:1px solid var(--border,#dfe3d8);border-radius:9px;padding:11px 12px;background:var(--surface,#fff);color:var(--text-primary,#263426);font:inherit;min-width:0}
  input:focus,select:focus{outline:2px solid #899a7828;border-color:#899a78}
  input:disabled{background:var(--surface-secondary,#f4f5f0);color:var(--text-secondary,#7b8276)}
  .wide-field{grid-column:1/-1}
  .checkbox-line{display:flex;align-items:center;gap:9px;margin:12px 0 16px;font-size:12px}
  .checkbox-line input{width:17px;height:17px;margin:0;accent-color:#344326}
  .form-hint{font-size:12px;color:var(--text-secondary,#747d70);margin:0 0 12px}
  .preview-strip{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:13px 14px;border-radius:10px;background:var(--surface-secondary,#f4f5f0);font-size:12px;margin-top:12px}
  .preview-strip>span:first-child{font-weight:800;color:#8b815b;text-transform:uppercase;letter-spacing:.8px}
  .preview-strip small{width:100%;color:var(--text-secondary,#747d70)}
  .form-actions,.campaign-actions{display:flex;justify-content:flex-end;gap:9px;margin-top:18px}
  .primary-action,.secondary-action,.danger-action{border:0;border-radius:9px;padding:10px 14px;font-size:12px;font-weight:800;cursor:pointer}
  .primary-action{background:#344326;color:white}.secondary-action{background:var(--surface-secondary,#eef1e9);color:var(--text-primary,#344326)}.danger-action{background:#fbefed;color:#9b4438}
  button:disabled{opacity:.55;cursor:not-allowed}
  .message{padding:12px 14px;border-radius:9px;font-size:13px;margin:12px 0}.error-message{background:#fff0ed;color:#9b302b}.success-message{background:#edf5e9;color:#385a32}
  .section-heading{align-items:center;margin-bottom:12px}.section-heading>span{font-size:12px;color:var(--text-secondary,#747d70)}
  .campaign-list{display:grid;gap:12px}.campaign-card{padding:17px 19px}
  .campaign-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.campaign-top h3{font-size:16px;margin:8px 0 4px;color:var(--text-primary,#263426)}.campaign-top p{font-size:12px;color:var(--text-secondary,#747d70);margin:0}
  .type-pill,.status-pill{display:inline-flex;border-radius:999px;padding:5px 8px;background:#edf2e8;color:#45613b;font-size:9px;font-weight:850;letter-spacing:.6px}.type-pill.up-sell{background:#f4efe0;color:#876a27}.status-pill.paused{background:#f1f1ed;color:#777}
  .rule-list{display:grid;gap:7px;margin-top:15px}.rule-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap;background:var(--surface-secondary,#f5f6f1);border-radius:8px;padding:10px 12px;font-size:12px}.rule-row b{color:#8b815b}.rule-row strong{color:var(--text-primary,#263426)}
  .metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-top:14px}.metrics>div{padding:10px;border:1px solid var(--border,#e8eae3);border-radius:8px}.metrics span,.metrics strong{display:block}.metrics span{font-size:10px;color:var(--text-secondary,#747d70)}.metrics strong{font-size:16px;margin-top:4px;color:var(--text-primary,#263426)}
  .empty-state{text-align:center;padding:28px;color:var(--text-secondary,#747d70)}.empty-state strong{color:var(--text-primary,#263426)}.empty-state p{font-size:12px;margin:7px 0 0}
  @media(max-width:700px){.page-heading{align-items:flex-start}.form-grid{grid-template-columns:1fr}.wide-field{grid-column:auto}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.panel{padding:15px}.campaign-top{flex-direction:column}.campaign-actions{justify-content:flex-start;flex-wrap:wrap}}
.promotion-workspace{min-width:0}.promotion-header{display:flex;align-items:center;justify-content:space-between;gap:9px;margin-bottom:12px}.promotion-header h1{font:800 27px Manrope,sans-serif;color:#26392e;letter-spacing:-.04em;margin:0 0 4px}.promotion-header .muted{font-size:11px;color:#617268}.promotion-header button{min-height:42px;font-size:12px;white-space:nowrap}.promotion-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;padding:5px;border:1px solid #dce7df;border-radius:12px;background:#eaf1eb;margin-bottom:12px}.promotion-tabs button{min-height:44px;font-size:12px;padding:8px 6px;color:#53665a;font-weight:700;background:transparent;border:1px solid transparent;border-radius:9px;white-space:normal}.promotion-tabs button.active{background:#fff;border-color:#dce7df;color:#315d45}.promotion-pane[hidden]{display:none!important}.promotion-pane{min-width:0}.promotion-workspace .recommendation-form,.promotion-workspace .campaign-card{border-radius:14px;min-width:0}.recommendation-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;align-items:start}.recommendation-grid .campaign-card{margin:0}.recommendation-search{width:min(380px,100%);min-width:0;border:1px solid #dfe7df;border-radius:10px;padding:10px 11px;min-height:44px;font:inherit;font-size:14px}.promotion-workspace .checkbox-line input{width:18px;height:18px;min-height:18px;padding:0;flex:0 0 18px}
@media(max-width:950px){.promotion-header h1{font-size:23px}.recommendation-grid{grid-template-columns:minmax(0,1fr)}}@media(max-width:650px){.promotion-header{flex-wrap:wrap}.promotion-header h1{font-size:21px}.promotion-tabs{gap:4px;padding:4px}.promotion-tabs button{font-size:11px;padding:6px 4px}.recommendation-search{font-size:16px}}
</style>