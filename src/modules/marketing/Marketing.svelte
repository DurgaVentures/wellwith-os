<script lang="ts">
  import { onMount, tick } from 'svelte';
  import MetaDevelopmentReports from './MetaDevelopmentReports.svelte';
  import RecordPager from '../shared/RecordPager.svelte';
  import { onAuthStateChanged } from 'firebase/auth';
  import {
    collection, doc, getDoc, getDocFromServer, getDocs, query, where,
    type DocumentData
  } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';
  import { canAccessModule } from '../../permissions/rbac';

  type Platform = 'Meta Ads' | 'Google Ads' | 'Organic' | 'Influencer' | 'Offline' | 'Other';
  type Status = 'draft' | 'active' | 'paused' | 'completed';
  type ResultMetric = 'conversations' | 'leads' | 'orders' | 'storeVisits' | 'clicks';

  type Campaign = {
    id: string;
    campaignCode: string;
    name: string;
    platform: Platform;
    objective: string;
    resultMetric: ResultMetric;
    destination: string;
    geography: string;
    startDate: string;
    endDate: string;
    dailyBudget: number;
    totalBudget: number;
    spend: number;
    impressions: number;
    reach: number;
    clicks: number;
    conversations: number;
    leads: number;
    orders: number;
    storeVisits: number;
    revenue: number;
    status: Status;
    notes: string;
    createdAt?: unknown;
    updatedAt?: unknown;
  };

  type CampaignForm = Omit<Campaign, 'id' | 'campaignCode' | 'createdAt' | 'updatedAt'>;

  const emptyForm = (): CampaignForm => ({
    name: '', platform: 'Meta Ads', objective: 'WhatsApp conversations',
    resultMetric: 'conversations', destination: 'WhatsApp', geography: '',
    startDate: today(), endDate: '', dailyBudget: 0, totalBudget: 0,
    spend: 0, impressions: 0, reach: 0, clicks: 0, conversations: 0,
    leads: 0, orders: 0, storeVisits: 0, revenue: 0, status: 'draft', notes: ''
  });

  function today() {
    const d = new Date();
    const offset = d.getTimezoneOffset();
    return new Date(d.getTime() - offset * 60000).toISOString().slice(0, 10);
  }
  const num = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0;
  const money = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(num(v));
  const integer = (v: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(num(v));
  const safe = (v: unknown) => String(v ?? '').replace(/[\r\n,]/g, ' ').trim();
  const primaryResult = (c: Campaign) => num(c[c.resultMetric]);
  const costPerResult = (c: Campaign) => primaryResult(c) > 0 ? c.spend / primaryResult(c) : 0;
  const roas = (c: Campaign) => c.spend > 0 ? c.revenue / c.spend : 0;
  const ctr = (c: Campaign) => c.impressions > 0 ? c.clicks / c.impressions * 100 : 0;
  const resultLabel = (metric: ResultMetric) => ({ conversations: 'Conversations', leads: 'Leads', orders: 'Orders', storeVisits: 'Store visits', clicks: 'Clicks' }[metric]);
  const statusLabel = (s: Status) => s.charAt(0).toUpperCase() + s.slice(1);

  let campaigns = $state<Campaign[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let success = $state('');
  let search = $state('');
  let campaignPage=$state(1);const campaignPageSize=12;
  function resetCampaignPage(){campaignPage=1;}
  function focusCampaignForm(){void tick().then(()=>document.querySelector('.marketing-workspace .form-panel')?.scrollIntoView({block:'start'}));}
  let statusFilter = $state('all');
  let platformFilter = $state('all');
  let formOpen = $state(false);
  let editingId = $state('');
  let editingVersion = $state<number|null>(null);
  let createRequestId = '';
  let pendingCreatePayload = '';
  let createOutcomeUnknown = $state(false);
  function campaignVersion(c:Campaign):number|null { const v=c.updatedAt as {toMillis?:()=>number}|undefined; return v?.toMillis?.()??null; }
  let form = $state<CampaignForm>(emptyForm());
  let uid = $state('');
  let metaAllowed=$state(false),metaOpen=$state(false),metaChecking=$state(false),metaError=$state('');
  let metaEpoch=0;
  function clearMeta(){metaEpoch++;metaAllowed=false;metaOpen=false;metaChecking=false;metaError='';}
  async function toggleMeta(){
    if(metaOpen){metaOpen=false;return;}
    if(!db||!auth?.currentUser||!metaAllowed||metaChecking)return;
    const epoch=++metaEpoch,requester=auth.currentUser.uid;metaChecking=true;metaError='';
    try{const fresh=await getDocFromServer(doc(db,'users',requester));
      if(epoch!==metaEpoch||auth?.currentUser?.uid!==requester)return;
      if(!fresh.exists()||fresh.metadata.fromCache||fresh.metadata.hasPendingWrites||fresh.data().status!=='active'||!['owner','super_admin'].includes(fresh.data().role)){metaAllowed=false;metaError='Active Owner or Super Admin access required.';return;}
      metaOpen=true;
    }catch{if(epoch===metaEpoch)metaError='Cannot verify current owner access. Try again when online.';}
    finally{if(epoch===metaEpoch)metaChecking=false;}
  }
  type RoiRow = {campaignId:string; campaignCode:string; name:string; leads:number; converted:number; orders:number; revenue:number; spend:number; roas:number; cpl:number; cac:number};
  let roiRows = $state<RoiRow[]>([]);
  let roiLoading = $state(false);
  let trackingCampaignId = $state('');
  let trackingDestination = $state('');
  let trackingContent = $state('');
  let trackingError = $state('');
  let trackingUrl = $state('');
  let trackingCopied = $state(false);
  type UTMRow = { key:string; source:string; medium:string; leads:number; converted:number; revenue:number };
  let utmRows = $state<UTMRow[]>([]);
  let utmLoading = $state(false);
  let attributionStart = $state('');
  let attributionEnd = $state('');
  let attributionError = $state('');

  const filteredCampaigns = $derived(campaigns.filter(c => {
    const q = search.trim().toLowerCase();
    const matchSearch = !q || `${c.name} ${c.campaignCode} ${c.platform} ${c.objective} ${c.geography} ${c.destination}`.toLowerCase().includes(q);
    return matchSearch && (statusFilter === 'all' || c.status === statusFilter) && (platformFilter === 'all' || c.platform === platformFilter);
  }));
  const currentCampaignPage=$derived(Math.min(campaignPage,Math.max(1,Math.ceil(filteredCampaigns.length/campaignPageSize))));
  const visibleCampaigns=$derived(filteredCampaigns.slice((currentCampaignPage-1)*campaignPageSize,currentCampaignPage*campaignPageSize));
  const activeCampaigns = $derived(campaigns.filter(c => c.status === 'active'));
  const totalSpend = $derived(campaigns.reduce((s, c) => s + c.spend, 0));
  const totalRevenue = $derived(campaigns.reduce((s, c) => s + c.revenue, 0));
  const totalConversations = $derived(campaigns.reduce((s, c) => s + c.conversations, 0));
  const totalLeads = $derived(campaigns.reduce((s, c) => s + c.leads, 0));
  const totalOrders = $derived(campaigns.reduce((s, c) => s + c.orders, 0));
  const blendedRoas = $derived(totalSpend > 0 ? totalRevenue / totalSpend : 0);

  function mapCampaign(id: string, d: DocumentData): Campaign {
    const resultMetric = ['conversations','leads','orders','storeVisits','clicks'].includes(String(d.resultMetric)) ? d.resultMetric as ResultMetric : 'conversations';
    const platform = ['Meta Ads','Google Ads','Organic','Influencer','Offline','Other'].includes(String(d.platform)) ? d.platform as Platform : 'Other';
    const status = ['draft','active','paused','completed'].includes(String(d.status)) ? d.status as Status : 'draft';
    return {
      id, campaignCode: String(d.campaignCode ?? id.slice(0, 8).toUpperCase()),
      name: String(d.name ?? ''), platform, objective: String(d.objective ?? ''), resultMetric,
      destination: String(d.destination ?? ''), geography: String(d.geography ?? ''),
      startDate: String(d.startDate ?? ''), endDate: String(d.endDate ?? ''),
      dailyBudget: num(d.dailyBudget), totalBudget: num(d.totalBudget), spend: num(d.spend),
      impressions: num(d.impressions), reach: num(d.reach), clicks: num(d.clicks),
      conversations: num(d.conversations), leads: num(d.leads), orders: num(d.orders),
      storeVisits: num(d.storeVisits), revenue: num(d.revenue), status,
      notes: String(d.notes ?? ''), createdAt: d.createdAt, updatedAt: d.updatedAt
    };
  }

  async function loadCampaigns() {
    if (!db || !auth?.currentUser) { error = 'Sign in with an active WELLWITH OS account assigned to Marketing.'; loading = false; return; }
    loading = true; error = '';clearMeta();
    const requester=auth.currentUser.uid,epoch=metaEpoch;
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (!profile.exists() || profile.data().status !== 'active' || !canAccessModule(profile.data().role, 'marketing')) throw new Error('Your assigned role does not have access to Marketing.');
      if(epoch===metaEpoch&&auth.currentUser?.uid===requester&&['owner','super_admin'].includes(profile.data().role))metaAllowed=true;
      const snap = await getDocs(collection(db, 'marketingCampaigns'));
      campaigns = snap.docs.map(d => mapCampaign(d.id, d.data())).sort((a, b) => b.startDate.localeCompare(a.startDate) || a.name.localeCompare(b.name));
      await Promise.all([loadCampaignRoi(), loadUtmAnalytics()]);
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to load marketing campaigns.';
    } finally { loading = false; }
  }

  onMount(() => {
    if (!auth) { error = 'Firebase Authentication is not configured.'; loading = false; return; }
    const unsubscribe = onAuthStateChanged(auth, user => {
      if (uid !== (user?.uid ?? '')) { clearMeta();createOutcomeUnknown = false; createRequestId = ''; pendingCreatePayload = ''; editingId = ''; editingVersion = null; formOpen = false; form = emptyForm(); }
      if (!user) { campaigns = []; uid = ''; error = 'Sign in with an active WELLWITH OS account assigned to Marketing.'; loading = false; return; }
      uid = user.uid; void loadCampaigns();
    });
    return unsubscribe;
  });


  async function loadCampaignRoi() {
    if (!db) return; roiLoading = true;
    try {
      const rows = await Promise.all(campaigns.map(async c => {
        const [leadSnap, saleSnap] = await Promise.all([
          getDocs(query(collection(db!, 'leads'), where('campaignId', '==', c.id))),
          getDocs(query(collection(db!, 'sales'), where('channel', '==', 'online'), where('sourceLeadCampaignId', '==', c.id)))
        ]);
        const completed = saleSnap.docs.filter(d => d.data().status === 'completed');
        const revenue = completed.reduce((sum,d)=>sum+num(d.data().total),0);
        const leadsCount = leadSnap.size; const converted = leadSnap.docs.filter(d=>d.data().stage==='converted').length;
        const orders = completed.length; const spend = num(c.spend);
        return {campaignId:c.id,campaignCode:c.campaignCode,name:c.name,leads:leadsCount,converted,orders,revenue,spend,roas:spend>0?revenue/spend:0,cpl:leadsCount>0?spend/leadsCount:0,cac:orders>0?spend/orders:0};
      }));
      roiRows = rows;
    } catch (e) { error = e instanceof Error ? e.message : 'Unable to load campaign-attributed sales.'; }
    finally { roiLoading = false; }
  }

  function leadDateValue(value: unknown): Date | null {
    if (!value) return null;
    if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as {toDate?:unknown}).toDate === 'function') return (value as {toDate:()=>Date}).toDate();
    const d = value instanceof Date ? value : new Date(String(value));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  async function loadUtmAnalytics() {
    if (!db) return;
    utmLoading = true; attributionError = '';
    try {
      const snap = await getDocs(collection(db, 'leads'));
      const grouped = new Map<string, UTMRow>();
      for (const item of snap.docs) {
        const d = item.data();
        const created = leadDateValue(d.createdAt);
        if (attributionStart && (!created || created < new Date(`${attributionStart}T00:00:00`))) continue;
        if (attributionEnd && (!created || created >= new Date(`${attributionEnd}T23:59:59.999`))) continue;
        const source = String(d.utmSource || d.source || 'Unspecified').trim() || 'Unspecified';
        const medium = String(d.utmMedium || 'Unspecified').trim() || 'Unspecified';
        const key = `${source.toLowerCase()}|${medium.toLowerCase()}`;
        const row = grouped.get(key) ?? { key, source, medium, leads:0, converted:0, revenue:0 };
        row.leads += 1;
        if (d.stage === 'converted') row.converted += 1;
        grouped.set(key, row);
      }
      utmRows = [...grouped.values()].sort((a,b)=>b.leads-a.leads || a.source.localeCompare(b.source));
    } catch (e) {
      attributionError = e instanceof Error ? e.message : 'Unable to load UTM attribution.';
    } finally { utmLoading = false; }
  }

  const utmLeadTotal = $derived(utmRows.reduce((n,r)=>n+r.leads,0));
  const utmConvertedTotal = $derived(utmRows.reduce((n,r)=>n+r.converted,0));
  const utmConversionRate = $derived(utmLeadTotal ? utmConvertedTotal / utmLeadTotal * 100 : 0);

  function exportAttributionCsv() {
    const headers = ['UTM source','UTM medium','Leads','Converted leads','Conversion rate'];
    const rows = utmRows.map(r=>[r.source,r.medium,r.leads,r.converted,r.leads ? (r.converted/r.leads*100).toFixed(2)+'%' : '0%']);
    const csv = [headers,...rows].map(row=>row.map(v=>`"${safe(v).replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv],{type:'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href=url; a.download=`wellwith-utm-attribution-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  const selectedTrackingCampaign = $derived(campaigns.find(c => c.id === trackingCampaignId));

  function buildTrackingUrl() {
    trackingError = ''; trackingUrl = ''; trackingCopied = false;
    if (!selectedTrackingCampaign) { trackingError = 'Select a campaign first.'; return; }
    let target: URL;
    try { target = new URL(trackingDestination.trim()); }
    catch { trackingError = 'Enter a complete destination URL, including https://.'; return; }
    if (!['https:', 'http:'].includes(target.protocol)) { trackingError = 'Only HTTP or HTTPS destination links are supported.'; return; }
    const campaign = selectedTrackingCampaign;
    const source = campaign.platform === 'Meta Ads' ? 'meta' : campaign.platform === 'Google Ads' ? 'google' : campaign.platform.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    target.searchParams.set('utm_source', source);
    target.searchParams.set('utm_medium', campaign.platform === 'Organic' ? 'organic' : campaign.platform === 'Influencer' ? 'influencer' : campaign.platform === 'Offline' ? 'offline' : 'paid');
    target.searchParams.set('utm_campaign', campaign.campaignCode || campaign.id);
    target.searchParams.set('utm_id', campaign.id);
    if (trackingContent.trim()) target.searchParams.set('utm_content', trackingContent.trim());
    trackingUrl = target.toString();
  }

  async function copyTrackingUrl() {
    if (!trackingUrl) return;
    try { await navigator.clipboard.writeText(trackingUrl); trackingCopied = true; }
    catch { trackingError = 'Clipboard access was blocked. Select and copy the generated URL manually.'; }
  }

  function openNew() {
    if (saving) return;
    if (createOutcomeUnknown) { error = 'Previous campaign creation is not confirmed. Reopen the same form and check it before starting a new campaign.'; formOpen = true; return; }
    editingId = ''; editingVersion = null; pendingCreatePayload = ''; createRequestId = crypto.randomUUID(); form = emptyForm(); formOpen = true; error = ''; success = '';
  }
  function openEdit(c: Campaign) {
    if (saving) return;
    if (createOutcomeUnknown) { error = 'Resolve the previous campaign creation before editing another campaign.'; return; }
    editingId = c.id; editingVersion = campaignVersion(c);
    const { id, campaignCode, createdAt, updatedAt, ...editable } = c;
    void campaignCode; void createdAt; void updatedAt;
    form = { ...editable }; formOpen = true; error = ''; success = '';
  }
  function closeForm() { if (createOutcomeUnknown) { error = 'The last create result is unknown. Retry the same form or reload the campaign list to inspect it before closing.'; return; } formOpen = false; editingId = ''; editingVersion = null; createRequestId = ''; pendingCreatePayload = ''; form = emptyForm(); }

  async function checkCreateOutcome() {
    if (!db || !uid || !createRequestId || !createOutcomeUnknown || saving) return;
    const operator = uid;
    saving = true;
    try {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(operator+':'+createRequestId.toLowerCase()));
      const campaignId = Array.from(new Uint8Array(hash), x=>x.toString(16).padStart(2,'0')).join('');
      const snap = await getDocFromServer(doc(db,'marketingCampaigns',campaignId));
      if (uid !== operator) return;
      if (snap.exists() && snap.data().createdBy === operator && snap.data().campaignCode) {
        createOutcomeUnknown = false;
        success = 'Campaign '+String(snap.data().campaignCode)+' already saved. No duplicate was created.';
        closeForm(); await loadCampaigns();
      } else error = 'No confirmed campaign found yet. Retrying the unchanged form uses the same request ID.';
    } catch(e) { error = e instanceof Error ? e.message : 'Unable to verify the pending campaign.'; }
    finally { saving = false; }
  }
  async function saveCampaign() {
    if (!functions || !uid || saving) { if (!functions || !uid) error = 'Your authenticated session is unavailable.'; return; }
    const name = form.name.trim();
    if (!name) { error = 'Enter a campaign name.'; return; }
    if (!form.startDate) { error = 'Select a start date.'; return; }
    if (form.endDate && form.endDate < form.startDate) { error = 'End date cannot be before the start date.'; return; }
    const numericFields: (keyof CampaignForm)[] = ['dailyBudget','totalBudget','spend','impressions','reach','clicks','conversations','leads','orders','storeVisits','revenue'];
    for (const key of numericFields) {
      const value = Number(form[key]);
      if (!Number.isFinite(value) || value < 0) { error = `Enter a valid non-negative value for ${key}.`; return; }
    }
    if (form.reach > form.impressions && form.impressions > 0) { error = 'Reach cannot exceed impressions.'; return; }
    const operator=uid;
    saving = true; error = ''; success = '';
    try {
      const payload = {
        ...form, name, geography: form.geography.trim(), destination: form.destination.trim(), notes: form.notes.trim(),
        dailyBudget: num(form.dailyBudget), totalBudget: num(form.totalBudget), spend: num(form.spend),
        impressions: num(form.impressions), reach: num(form.reach), clicks: num(form.clicks),
        conversations: num(form.conversations), leads: num(form.leads), orders: num(form.orders),
        storeVisits: num(form.storeVisits), revenue: num(form.revenue)
      };
      const call = httpsCallable(functions, 'manageMarketingCampaigns');
      if (editingId) {
        await call({action:'update',campaignId:editingId,expectedUpdatedAt:editingVersion,campaign:payload});
        if (uid!==operator) return;
        success = 'Campaign updated successfully.';
      } else {
        if (!createRequestId) createRequestId = crypto.randomUUID();
        const serialized = JSON.stringify(payload);
        if (createOutcomeUnknown && pendingCreatePayload !== serialized) { error = 'Restore the unchanged form or check whether the previous campaign was saved.'; return; }
        pendingCreatePayload = serialized;
        const result = await call({action:'create',requestId:createRequestId,campaign:payload});
        if (uid!==operator) return;
        const receipt = result.data as {id:string;campaignCode:string};
        if (!receipt?.id) throw new Error('Campaign creation was not confirmed.');
        createOutcomeUnknown = false;
        success = `Campaign ${receipt.campaignCode} created successfully.`;
      }
      closeForm();
      await loadCampaigns();
    } catch (e) {
      if (uid!==operator) return;
      const code=String((e as {code?:string})?.code??'');
      if (!editingId && (!/invalid-argument|permission-denied|unauthenticated|failed-precondition/.test(code) || createOutcomeUnknown)) createOutcomeUnknown = true;
      error = e instanceof Error ? e.message : 'Unable to save this campaign.';
      if (createOutcomeUnknown) error += ' Creation outcome may be unknown. Retry unchanged or check the saved campaign.'; else pendingCreatePayload = '';
    } finally { saving = false; }
  }

  async function changeStatus(c: Campaign, status: Status) {
    if (!functions || !uid || saving) return;
    saving = true; error = ''; success = '';
    try {
      await httpsCallable(functions,'manageMarketingCampaigns')({action:'setStatus',campaignId:c.id,expectedUpdatedAt:campaignVersion(c),status});
      await loadCampaigns();
      success = `${c.name} marked ${statusLabel(status).toLowerCase()}.`;
    } catch (e) { error = e instanceof Error ? e.message : 'Unable to update campaign status.'; } finally { saving = false; }
  }

  function exportCsv() {
    const headers = ['Campaign code','Campaign','Platform','Objective','Destination','Geography','Start date','End date','Status','Daily budget','Total budget','Spend','Impressions','Reach','Clicks','Conversations','Leads','Orders','Store visits','Revenue','Primary result','Cost per result','ROAS'];
    const rows = filteredCampaigns.map(c => [c.campaignCode,c.name,c.platform,c.objective,c.destination,c.geography,c.startDate,c.endDate,c.status,c.dailyBudget,c.totalBudget,c.spend,c.impressions,c.reach,c.clicks,c.conversations,c.leads,c.orders,c.storeVisits,c.revenue,primaryResult(c),costPerResult(c),roas(c).toFixed(2)]);
    const csv = [headers, ...rows].map(row => row.map(v => `"${safe(v).replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = `wellwith-marketing-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
  }
</script>

<svelte:head>
  <title>Marketing | WELLWITH OS</title>
</svelte:head>

<div class="marketing-workspace"><header class="marketing-header">
  <div><p class="eyebrow">MANAGEMENT</p><h1>Marketing</h1><p class="muted">Campaign planning, budget tracking and performance reporting.</p></div>
  <div class="head-actions"><button class="secondary" onclick={loadCampaigns} disabled={loading}>↻ Refresh</button><button class="primary" onclick={()=>{openNew();focusCampaignForm();}} disabled={saving}>+ Add campaign</button></div>
</header>
{#if metaAllowed}<button class="secondary" style="margin-bottom:10px;min-height:44px" aria-expanded={metaOpen} disabled={metaChecking} onclick={toggleMeta}>{metaOpen?'Close Meta reports':metaChecking?'Checking access…':'Meta reports · Read only'}</button>{#if metaOpen}<MetaDevelopmentReports/>{/if}{/if}{#if metaError}<p class="message error" role="alert">{metaError}</p>{/if}

{#if error}<div class="message error">{error}</div>{/if}
{#if success}<div class="message success">{success}</div>{/if}

<div class="metric-grid">
  <div class="metric-card"><span>Active campaigns</span><strong>{activeCampaigns.length}</strong><small>Currently marked active</small></div>
  <div class="metric-card"><span>Total tracked spend</span><strong>{money(totalSpend)}</strong><small>All recorded campaigns</small></div>
  <div class="metric-card"><span>Conversations / leads</span><strong>{integer(totalConversations + totalLeads)}</strong><small>{integer(totalConversations)} conversations · {integer(totalLeads)} leads</small></div>
  <div class="metric-card"><span>Attributed revenue</span><strong>{money(totalRevenue)}</strong><small>Blended ROAS: {blendedRoas.toFixed(2)}x</small></div>
</div>

{#if formOpen}
  <section class="panel form-panel">
    <div class="panel-title"><div><h2>{editingId ? 'Edit campaign' : 'Create campaign'}</h2><p>Enter campaign setup and the latest cumulative performance figures.</p></div><button class="text-button" onclick={closeForm}>Close</button></div>
    <div class="form-grid">
      <label class="wide">Campaign name *<input bind:value={form.name} placeholder="e.g. Bengaluru WhatsApp - Sea Buckthorn"/></label>
      <label>Platform<select bind:value={form.platform}><option>Meta Ads</option><option>Google Ads</option><option>Organic</option><option>Influencer</option><option>Offline</option><option>Other</option></select></label>
      <label>Objective<select bind:value={form.objective}><option>WhatsApp conversations</option><option>Lead generation</option><option>Online sales</option><option>Store visits</option><option>Reach & awareness</option><option>Engagement</option><option>Website traffic</option></select></label>
      <label>Primary result metric<select bind:value={form.resultMetric}><option value="conversations">Conversations</option><option value="leads">Leads</option><option value="orders">Orders</option><option value="storeVisits">Store visits</option><option value="clicks">Clicks</option></select></label>
      <label>Destination<input bind:value={form.destination} placeholder="WhatsApp / Website / Store"/></label>
      <label>Target geography<input bind:value={form.geography} placeholder="Bengaluru / Mangaluru / Karnataka"/></label>
      <label>Status<select bind:value={form.status}><option value="draft">Draft</option><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option></select></label>
      <label>Start date *<input type="date" bind:value={form.startDate}/></label>
      <label>End date<input type="date" bind:value={form.endDate}/></label>
      <label>Daily budget (₹)<input type="number" min="0" step="0.01" bind:value={form.dailyBudget}/></label>
      <label>Total budget (₹)<input type="number" min="0" step="0.01" bind:value={form.totalBudget}/></label>
      <div class="divider wide"><strong>Cumulative performance</strong><span>Manually enter latest totals from the advertising platform or sales records.</span></div>
      <label>Actual spend (₹)<input type="number" min="0" step="0.01" bind:value={form.spend}/></label>
      <label>Attributed revenue (₹)<input type="number" min="0" step="0.01" bind:value={form.revenue}/></label>
      <label>Impressions<input type="number" min="0" step="1" bind:value={form.impressions}/></label>
      <label>Reach<input type="number" min="0" step="1" bind:value={form.reach}/></label>
      <label>Clicks<input type="number" min="0" step="1" bind:value={form.clicks}/></label>
      <label>WhatsApp conversations<input type="number" min="0" step="1" bind:value={form.conversations}/></label>
      <label>Leads<input type="number" min="0" step="1" bind:value={form.leads}/></label>
      <label>Orders<input type="number" min="0" step="1" bind:value={form.orders}/></label>
      <label>Store visits<input type="number" min="0" step="1" bind:value={form.storeVisits}/></label>
      <label class="wide">Notes<textarea rows="3" bind:value={form.notes} placeholder="Audience, creative, offer, test notes or campaign reference…"></textarea></label>
    </div>
    {#if createOutcomeUnknown}<div class="form-foot"><p>Previous save not confirmed. Check the server for the existing campaign or retry unchanged.</p><button class="secondary" onclick={checkCreateOutcome} disabled={saving}>Check previous save</button></div>{/if}
    <div class="form-foot"><p>Marketing performance is tracked here. Record the actual advertising invoice/payment once in Expenses for accounting; this form does not create a second expense entry.</p><div><button class="secondary" onclick={closeForm} disabled={saving}>Cancel</button><button class="primary" onclick={saveCampaign} disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create campaign'}</button></div></div>
  </section>
{/if}

<section class="panel tracking-panel">
  <div class="panel-title"><div><h2>Campaign tracking link builder</h2><p>Generate tagged destination links for website or landing-page campaigns.</p></div></div>
  <div class="tracking-grid">
    <label>Campaign<select bind:value={trackingCampaignId}><option value="">Select campaign</option>{#each campaigns as c (c.id)}<option value={c.id}>{c.name} · {c.campaignCode}</option>{/each}</select></label>
    <label>Destination URL<input bind:value={trackingDestination} placeholder="https://your-website.com/product"/></label>
    <label>Content / creative label (optional)<input bind:value={trackingContent} placeholder="reel-video-a / influencer-name"/></label>
    <div class="tracking-actions"><button class="primary" onclick={buildTrackingUrl}>Generate tracking link</button></div>
  </div>
  {#if trackingError}<p class="message error">{trackingError}</p>{/if}
  {#if trackingUrl}<div class="generated-link"><label>Generated URL<input readonly value={trackingUrl}/></label><button class="secondary" onclick={copyTrackingUrl}>{trackingCopied ? 'Copied' : 'Copy link'}</button></div>{/if}
  <p class="prototype-note">UTM tags identify traffic only when the destination website or lead form records them. This builder does not create a lead, track WhatsApp click-to-chat attribution, or connect Meta/Google APIs. For click-to-WhatsApp ads, campaign attribution still needs to be recorded on the CRM lead unless a supported webhook or integration is added.</p>
</section>

<section class="panel">
  <div class="panel-title"><div><h2>Campaign register</h2><p>Manual performance tracking. Live Meta reporting above remains separate; Google Ads sync is not connected.</p></div><button class="secondary" onclick={exportCsv} disabled={!filteredCampaigns.length}>Export CSV</button></div>
  <div class="filters">
    <input class="search" aria-label="Search marketing campaigns" bind:value={search} oninput={resetCampaignPage} placeholder="Search campaign, geography, platform…"/>
    <select aria-label="Filter marketing platform" bind:value={platformFilter} onchange={resetCampaignPage}><option value="all">All platforms</option><option>Meta Ads</option><option>Google Ads</option><option>Organic</option><option>Influencer</option><option>Offline</option><option>Other</option></select>
    <select aria-label="Filter marketing status" bind:value={statusFilter} onchange={resetCampaignPage}><option value="all">All statuses</option><option value="draft">Draft</option><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option></select>
  </div>
  {#if loading}
    <div class="empty">Loading marketing campaigns…</div>
  {:else if !filteredCampaigns.length}
    <div class="empty"><div class="empty-icon">◇</div><h3>No campaigns recorded</h3><p>Create your first campaign to track budget, spend, conversations, leads, orders and revenue.</p><button class="primary" onclick={()=>{openNew();focusCampaignForm();}} disabled={saving}>+ Add campaign</button></div>
  {:else}
    <RecordPager page={currentCampaignPage} pageSize={campaignPageSize} total={filteredCampaigns.length} onPage={(next)=>campaignPage=next} label="campaigns"/>
    <div class="campaign-card-grid">{#each visibleCampaigns as c(c.id)}<article class="campaign-summary-card"><div class="campaign-summary-top"><div><strong>{c.name}</strong><small>{c.campaignCode} · {c.platform}</small><small>{c.geography||'—'} · {c.startDate}{c.endDate?` to ${c.endDate}`:''}</small></div><span class={`status ${c.status}`}>{statusLabel(c.status)}</span></div><dl class="campaign-figures"><div><dt>Daily budget</dt><dd>{money(c.dailyBudget)}</dd></div><div><dt>Spend</dt><dd>{money(c.spend)}</dd></div><div><dt>{resultLabel(c.resultMetric)}</dt><dd>{integer(primaryResult(c))}</dd></div><div><dt>Cost / result</dt><dd>{primaryResult(c)>0?money(costPerResult(c)):'—'}</dd></div><div><dt>Orders</dt><dd>{integer(c.orders)}</dd></div><div><dt>Revenue</dt><dd>{money(c.revenue)}</dd></div><div><dt>ROAS</dt><dd>{c.spend>0?`${roas(c).toFixed(2)}x`:'—'}</dd></div></dl><div class="actions"><button class="text-button" onclick={()=>{openEdit(c);focusCampaignForm();}} disabled={saving}>Edit</button>{#if c.status==='active'}<button class="text-button" disabled={saving} onclick={()=>changeStatus(c,'paused')}>Pause</button>{:else if c.status==='paused'}<button class="text-button" disabled={saving} onclick={()=>changeStatus(c,'active')}>Resume</button>{:else if c.status==='draft'}<button class="text-button" disabled={saving} onclick={()=>changeStatus(c,'active')}>Activate</button>{/if}</div></article>{/each}</div>
    <RecordPager page={currentCampaignPage} pageSize={campaignPageSize} total={filteredCampaigns.length} onPage={(next)=>campaignPage=next} label="campaigns"/>
  {/if}
</section>

<section class="panel attribution-panel">
  <div class="panel-title"><div><h2>Lead source & UTM attribution</h2><p>Lead counts grouped by captured UTM source and medium. Leads without UTM tags are grouped as Unspecified.</p></div><div class="attribution-actions"><button class="secondary" onclick={loadUtmAnalytics} disabled={utmLoading}>↻ Refresh</button><button class="secondary" onclick={exportAttributionCsv} disabled={!utmRows.length}>Export CSV</button></div></div>
  <div class="attribution-filters"><label>From date<input type="date" bind:value={attributionStart}/></label><label>To date<input type="date" bind:value={attributionEnd}/></label><button class="primary" onclick={loadUtmAnalytics} disabled={utmLoading || (!!attributionStart && !!attributionEnd && attributionEnd < attributionStart)}>Apply dates</button><button class="text-button" onclick={()=>{attributionStart='';attributionEnd='';void loadUtmAnalytics();}}>Clear</button></div>
  {#if attributionError}<p class="message error">{attributionError}</p>{/if}
  <div class="metric-grid attribution-metrics"><div class="metric-card"><span>Leads in selected period</span><strong>{integer(utmLeadTotal)}</strong></div><div class="metric-card"><span>Converted leads</span><strong>{integer(utmConvertedTotal)}</strong></div><div class="metric-card"><span>Lead conversion rate</span><strong>{utmConversionRate.toFixed(1)}%</strong></div></div>
  {#if utmLoading}<div class="empty">Loading lead source attribution…</div>{:else if utmRows.length}<div class="table-wrap"><table><thead><tr><th>UTM source</th><th>UTM medium</th><th>Leads</th><th>Converted</th><th>Conversion rate</th></tr></thead><tbody>{#each utmRows as row (row.key)}<tr><td>{row.source}</td><td>{row.medium}</td><td>{integer(row.leads)}</td><td>{integer(row.converted)}</td><td>{row.leads ? `${(row.converted/row.leads*100).toFixed(1)}%` : '—'}</td></tr>{/each}</tbody></table></div>{:else}<div class="empty">No leads found for this date range.</div>{/if}
  <p class="prototype-note">This report groups CRM leads using saved UTM fields. It does not infer missing source data, count ad-platform clicks, or attribute revenue to a UTM source unless a campaign is explicitly linked and invoice attribution is recorded.</p>
</section>

<section class="panel guidance">
  <h2>Performance definitions</h2>
  <div class="definition-grid">
    <div><strong>Cost per result</strong><span>Campaign spend ÷ selected primary result metric.</span></div>
    <div><strong>ROAS</strong><span>Manually attributed revenue ÷ campaign spend. This is not net profit.</span></div>
    <div><strong>CTR</strong><span>Clicks ÷ impressions. Available in the campaign record and CSV export.</span></div>
    <div><strong>Accounting boundary</strong><span>Campaign spend is a marketing KPI. Record the actual supplier invoice/payment once in Expenses.</span></div>
  </div>
  <section class="panel roi-panel"><div class="panel-title"><div><h2>CRM-attributed campaign ROI</h2><p>Leads linked to campaigns and completed online invoices captured at billing. Revenue is actual POS invoice total.</p></div><button class="secondary" onclick={loadCampaignRoi} disabled={roiLoading}>↻ Refresh attribution</button></div>{#if roiLoading}<div class="empty">Calculating campaign attribution…</div>{:else if roiRows.length}<div class="table-wrap"><table><thead><tr><th>Campaign</th><th>Leads</th><th>Converted</th><th>Orders</th><th>Actual revenue</th><th>Recorded spend</th><th>ROAS</th><th>Cost / lead</th><th>Cost / order</th></tr></thead><tbody>{#each roiRows as row (row.campaignId)}<tr><td><strong>{row.name}</strong><small>{row.campaignCode}</small></td><td>{integer(row.leads)}</td><td>{integer(row.converted)}</td><td>{integer(row.orders)}</td><td>{money(row.revenue)}</td><td>{money(row.spend)}</td><td>{row.spend>0?`${row.roas.toFixed(2)}x`:'—'}</td><td>{row.leads?money(row.cpl):'—'}</td><td>{row.orders?money(row.cac):'—'}</td></tr>{/each}</tbody></table></div>{:else}<div class="empty">No campaign-attributed CRM leads or invoices yet. Link a campaign when creating a lead, then use CRM one-touch billing.</div>{/if}<p class="prototype-note">Attribution is based on campaignId stored on the lead and sourceLeadCampaignId snapshotted on the invoice. Revenue excludes unlinked invoices and is not profit. Spend is manually entered cumulative campaign spend; ad-platform sync is not included.</p></section>
  <p class="prototype-note">This manual register uses entered cumulative figures. The read-only Meta report above is not imported into CRM leads, campaign spend, or POS order attribution.</p>
</section>

</div>
<style>
  .head-actions{display:flex;gap:9px;align-items:center}.primary,.secondary{border:1px solid transparent;border-radius:8px;padding:10px 13px;font-size:11px;font-weight:700}.primary{background:#315d45;color:#fff}.primary:disabled{opacity:.55;cursor:not-allowed}.secondary{background:#fff;border-color:#dfe7df;color:#315d45}.panel{margin-bottom:16px}.panel-title{gap:14px}.panel-title p{line-height:1.45}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin:0 0 14px}.message.error{color:#9f382e;background:#fff0ed}.message.success{color:#286a46;background:#eaf5ee}.form-panel{border-color:#d7e3d8}.form-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:13px}.form-grid label{display:flex;flex-direction:column;gap:6px;font-size:10px;color:#68766b;font-weight:600}.form-grid input,.form-grid select,.form-grid textarea,.filters input,.filters select{width:100%;min-width:0;border:1px solid #dfe7df;border-radius:8px;padding:10px 11px;background:#fff;color:#253128;font:12px 'DM Sans',sans-serif;outline:none}.form-grid input:focus,.form-grid select:focus,.form-grid textarea:focus,.filters input:focus,.filters select:focus{border-color:#8ca992}.wide{grid-column:1/-1}.divider{border-top:1px solid #edf1ed;padding-top:13px;margin-top:3px;display:flex;flex-direction:column;gap:4px}.divider strong{font:700 12px Manrope;color:#263329}.divider span{font-size:10px;color:#849087}.form-foot{display:flex;justify-content:space-between;align-items:center;gap:16px;border-top:1px solid #edf1ed;margin-top:16px;padding-top:14px}.form-foot p{font-size:10px;line-height:1.5;color:#7e897f;max-width:570px;margin:0}.form-foot>div{display:flex;gap:8px;flex-shrink:0}.filters{display:grid;grid-template-columns:minmax(220px,1fr) 190px 170px;gap:9px;margin-bottom:14px}.filters .search{margin:0}.table-wrap{overflow:auto;border:1px solid #edf0ec;border-radius:8px}table{width:100%;border-collapse:collapse;min-width:1050px;font-size:10px}th{text-align:left;background:#f5f8f5;color:#78857a;font-weight:700;padding:11px 9px;white-space:nowrap}td{padding:11px 9px;border-top:1px solid #edf0ec;vertical-align:middle;white-space:nowrap}td strong,td small{display:block}td strong{font-size:10px;color:#263329}td small{font-size:9px;color:#88938a;margin-top:4px}.actions{display:flex;gap:9px}.text-button{border:0;background:none;padding:3px;color:#315d45;font-size:10px;font-weight:700;white-space:nowrap}.status{display:inline-block;padding:5px 8px;border-radius:20px;font-size:9px;font-weight:700;background:#eff2ef;color:#667168}.status.active{background:#e9f4ed;color:#307148}.status.paused{background:#fff3df;color:#91631d}.status.completed{background:#edf1f5;color:#52667c}.status.draft{background:#f1f2f0;color:#69736b}.empty{text-align:center;padding:38px 12px;color:#7b877e;font-size:11px}.empty h3{font:700 14px Manrope;color:#29362d;margin:8px 0 4px}.empty p{margin:0 auto 13px;max-width:410px;line-height:1.5}.empty-icon{font-size:25px;color:#829c87}.guidance h2{font:700 14px Manrope;margin:0 0 14px}.definition-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}.definition-grid div{background:#f7f9f6;border-radius:8px;padding:12px}.definition-grid strong,.definition-grid span{display:block}.definition-grid strong{font-size:11px;margin-bottom:5px}.definition-grid span{font-size:10px;line-height:1.5;color:#7b877e}.roi-panel{margin-top:16px;padding:16px}.roi-panel h2{margin:0}.roi-panel .panel-title{display:flex;align-items:center;justify-content:space-between;gap:12px}.roi-panel .panel-title p{margin:5px 0;color:#68766c;font-size:12px}.prototype-note{font-size:10px;line-height:1.5;color:#8a958b;margin:13px 0 0}@media(max-width:1000px){.form-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.definition-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.head-actions{flex-wrap:wrap}.form-grid{grid-template-columns:1fr}.wide{grid-column:auto}.filters{grid-template-columns:1fr}.form-foot{align-items:stretch;flex-direction:column}.form-foot>div{justify-content:flex-end}.definition-grid{grid-template-columns:1fr}}
.tracking-panel{padding:16px}.tracking-panel h2{margin:0}.tracking-panel .panel-title p{margin:5px 0;color:#68766c;font-size:12px}.tracking-grid{display:grid;grid-template-columns:1fr 1.5fr 1fr auto;gap:10px;align-items:end;margin-top:14px}.tracking-grid label,.generated-link label{display:flex;flex-direction:column;gap:6px;font-size:10px;color:#68766b;font-weight:600}.tracking-grid input,.tracking-grid select,.generated-link input{width:100%;min-width:0;border:1px solid #dfe7df;border-radius:8px;padding:10px 11px;background:#fff;color:#253128;font:12px 'DM Sans',sans-serif}.tracking-actions{display:flex;align-items:end}.generated-link{display:flex;gap:9px;align-items:end;margin-top:12px}.generated-link label{flex:1}.tracking-panel>.message{margin-top:10px}@media(max-width:1000px){.tracking-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.tracking-grid{grid-template-columns:1fr}.generated-link{align-items:stretch;flex-direction:column}}

.attribution-panel{padding:16px}.attribution-panel h2{margin:0}.attribution-panel .panel-title{display:flex;justify-content:space-between;align-items:center;gap:12px}.attribution-panel .panel-title p{margin:5px 0;color:#68766c;font-size:12px}.attribution-actions{display:flex;gap:8px}.attribution-filters{display:flex;align-items:end;gap:10px;margin:14px 0}.attribution-filters label{display:flex;flex-direction:column;gap:5px;font-size:10px;color:#68766b}.attribution-filters input{border:1px solid #dfe7df;border-radius:8px;padding:9px;background:#fff;color:#253128}.attribution-metrics{margin:12px 0}.attribution-metrics .metric-card{min-height:80px}@media(max-width:650px){.attribution-panel .panel-title{align-items:stretch;flex-direction:column}.attribution-filters{align-items:stretch;flex-direction:column}.attribution-actions{flex-wrap:wrap}}

.marketing-workspace{min-width:0}.marketing-header{display:flex;justify-content:space-between;align-items:flex-start;gap:9px;margin-bottom:12px}.marketing-header h1{font:800 27px Manrope,sans-serif;margin:0;color:#26392e;letter-spacing:-.04em}.marketing-header .head-actions{display:flex;flex-wrap:wrap;gap:7px;justify-content:flex-end}.marketing-header .head-actions button{min-height:42px;font-size:12px;white-space:nowrap}.marketing-workspace .metric-grid{gap:8px;margin-bottom:12px}.marketing-workspace .panel,.marketing-workspace .metric-card{border-radius:14px;min-width:0}.marketing-workspace .metric-card strong{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.marketing-workspace .form-panel{scroll-margin-top:70px}.marketing-workspace .filters input,.marketing-workspace .filters select{border-radius:10px;min-height:44px;font-size:14px;min-width:0}.campaign-card-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;align-items:start}.campaign-summary-card{border:1px solid #e0e9e0;border-radius:12px;background:#fff;min-width:0;overflow:hidden}.campaign-summary-top{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:10px}.campaign-summary-top>div{min-width:0;display:grid;gap:4px}.campaign-summary-top strong{color:#26392e;font-size:14px;overflow-wrap:anywhere}.campaign-summary-top small{color:#617268;font-size:11px;overflow-wrap:anywhere}.campaign-figures{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;border-top:1px solid #e4ece5;background:#f8faf8;margin:0;padding:10px}.campaign-figures div{min-width:0}.campaign-figures dt{color:#617268;font-size:10px}.campaign-figures dd{margin:4px 0 0;font-size:12px;font-weight:700;color:#26392e;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.campaign-summary-card .actions{display:flex;gap:6px;flex-wrap:wrap;padding:7px 10px;min-width:0}.campaign-summary-card .actions button{min-height:40px;border:1px solid #dce7df;border-radius:8px;color:#315d45;font-size:12px;padding:7px 12px;background:#edf5ee}
@media(max-width:950px){.marketing-header{flex-wrap:wrap}.marketing-header h1{font-size:23px}.campaign-card-grid{grid-template-columns:minmax(0,1fr)}.marketing-workspace .metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.marketing-header h1{font-size:21px}.marketing-header .head-actions{justify-content:flex-start}.marketing-workspace .panel{padding:10px}.marketing-workspace .metric-card{padding:9px}.marketing-workspace .metric-card strong{font-size:17px}.marketing-workspace .filters input,.marketing-workspace .filters select{font-size:16px}.campaign-figures{padding:9px;gap:6px}.campaign-figures dd{font-size:11px}}
</style>
