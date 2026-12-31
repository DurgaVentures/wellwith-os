<script lang="ts">
  import { onMount } from 'svelte';
  import { REVIEWED_ORDER_TEMPLATES, getReviewedOrderTemplate } from '../../../functions/src/whatsapp/reviewedOrderTemplates';
  import WhatsAppWorkflows from './WhatsAppWorkflows.svelte';
  import WhatsAppInvoiceDeliveryConfig from './WhatsAppInvoiceDeliveryConfig.svelte';
  import SavedTemplateImagePicker from './SavedTemplateImagePicker.svelte';
  import { httpsCallable } from 'firebase/functions';
  import { watchTemplateSignal } from './templateSignal';
  import { db, functions, auth } from '../../services/firebase/client';

  type Template = { id: string; name: string; status: string; category: string; language: string; body: string; rejectedReason: string };
  let section = $state<'home' | 'config' | 'templates' | 'workflows' | 'broadcast' | 'automation-settings'>('home');
  let templates = $state<Template[]>([]);
  let loading = $state(false);
  let saving = $state(false);
  const TEMPLATE_REFRESH_MS = 30_000;
  let templateLoaded = $state(false);
  let templateError = $state('');
  let templateOnline = $state(true);
  let templateEventLive = $state(false);
  let signalDirty = false;
  let stopTemplateSignal: (()=>void) | null = null;
  let mounted = false;
  let pendingRead: Promise<void> | null = null;
  const syncStatus = $derived(!templateOnline ? 'Offline' : templateError ? 'Retrying' : templateEventLive && templateLoaded ? 'Live · 30s backup' : templateLoaded ? 'Sync · 30s' : 'Connecting');
  let error = $state('');
  let notice = $state('');
  let name = $state('');
  let category = $state('UTILITY');
  let language = $state('en');
  let body = $state('');
  let createOpen = $state(false);
  let presetName = $state('');
  let reviewedConfirmed = $state(false);
  let canCreateMedia = $state(false);
  let mediaFormat = $state<''|'IMAGE'|'VIDEO'>('');
  let sampleFile = $state<File|null>(null);
  let savedSample=$state<{mediaId:string;digest:string;name:string;mimeType:string}|null>(null);
  let savedSampleReset=$state(0),sampleInput:HTMLInputElement|null=$state(null);
  const sampleReady=$derived(!!sampleFile||mediaFormat==='IMAGE'&&!!savedSample);
  let samplePreview = $state('');
  let mediaExamples = $state('');
  let mediaConfirmed = $state(false);
  let storeCtaLabel=$state('');const storeCtaUrl='https://store.wellwithkarnataka.in/';
  const storeCtaValid=$derived(!storeCtaLabel||!!storeCtaLabel.trim()&&storeCtaLabel.trim()===storeCtaLabel&&Array.from(storeCtaLabel).length<=25&&!/[\x00-\x1f\x7f{}]/.test(storeCtaLabel));
  let mediaError = $state('');
  function clearSavedSample(){savedSample=null;savedSampleReset++;mediaConfirmed=false;}
  function clearSample() { if(samplePreview)URL.revokeObjectURL(samplePreview);samplePreview='';sampleFile=null;clearSavedSample(); }
  function chooseSavedSample(value:{mediaId:string;digest:string;name:string;mimeType:string}|null){if(saving||mediaFormat!=='IMAGE')return;if(samplePreview)URL.revokeObjectURL(samplePreview);samplePreview='';sampleFile=null;if(sampleInput)sampleInput.value='';savedSample=value;mediaConfirmed=false;mediaError='';}
  function chooseMediaFormat(value:string) { clearSample();mediaFormat=value==='IMAGE'||value==='VIDEO'?value:'';if(mediaFormat!=='IMAGE')storeCtaLabel='';mediaError=''; }
  function chooseSample(file:File|null) {
    clearSample();mediaError='';
    if(!file)return;
    const valid=mediaFormat==='IMAGE'?['image/jpeg','image/png'].includes(file.type)&&file.size<=5*1024*1024:file.type==='video/mp4'&&file.size<=16*1024*1024;
    if(!valid||!file.size){mediaError='Choose a JPEG/PNG image up to 5 MiB or H.264 MP4 clip up to 16 MiB.';return;}
    sampleFile=file;samplePreview=URL.createObjectURL(file);
  }
  function readSample(file:File):Promise<string> {
    return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(Error('Sample file could not be read.'));reader.onload=()=>{const data=String(reader.result??'');const comma=data.indexOf(',');if(comma<0)reject(Error('Sample file could not be read.'));else resolve(data.slice(comma+1));};reader.readAsDataURL(file);});
  }
  const selectedPreset = $derived(getReviewedOrderTemplate(presetName));
  const presetExists = $derived(!!selectedPreset && templates.some(item => item.name === selectedPreset?.name));
  let templateSearch = $state('');
  let statusFilter = $state('ALL');
  let copyStatus = $state('');
  type PaymentCheck = { credentialConfigured:boolean; mode:'live'|'test'|'unknown'; webhookSecretConfigured:boolean; webhookDeliveryVerified:boolean; collectionEnabled:boolean; apiReachable:boolean; status:string };
  let paymentCheck = $state<PaymentCheck|null>(null);
  let checkingPayment = $state(false);
  let paymentError = $state('');
  async function checkPaymentConfiguration() {
    if (!functions || checkingPayment) return;
    checkingPayment = true; paymentCheck = null; paymentError = '';
    try {
      const result = await httpsCallable(functions, 'checkWhatsAppPaymentConfiguration', {timeout: 20_000})({});
      paymentCheck = result.data as PaymentCheck;
    } catch (e) {
      const code = String((e as {code?:string})?.code ?? '');
      paymentError = /permission-denied|unauthenticated/.test(code) ? 'Only an owner or super administrator can check the payment connection.' : 'Could not check the payment connection. Try again.';
    } finally { checkingPayment = false; }
  }
  const approvedCount = $derived(templates.filter(item => item.status === 'APPROVED').length);
  const visibleTemplates = $derived(templates.filter(item => {
    const q = templateSearch.trim().toLowerCase();
    return (statusFilter === 'ALL' || item.status === statusFilter) && (!q || [item.name,item.body,item.category,item.language].some(value => String(value ?? '').toLowerCase().includes(q)));
  }));
  let businessPortfolioId = $state('1289007054294259');
  let wabaId = $state('1024692244044681');
  let phoneNumberId = $state('1410527608820316');
  let metaAppId = $state('29570161746008651');

  function loadTemplates(): Promise<void> {
    if (!functions) { templateError = 'WhatsApp template service is unavailable.'; return Promise.resolve(); }
    if (pendingRead) return pendingRead;
    signalDirty = false;
    loading = true;
    const promise = Promise.resolve().then(async () => {
      try {
        const result = await httpsCallable(functions!, 'manageWhatsAppTemplates', { timeout: 20_000 })({ action: 'list' });
        if (!mounted) return;
        templates = ((result.data as any).templates ?? []) as Template[];
        canCreateMedia = (result.data as any).canCreateMedia===true;
        if(!canCreateMedia && mediaFormat)clearSample();
        templateLoaded = true; templateError = '';
      } catch (e) {
        if (!mounted) return;
        const code = String((e as {code?:string})?.code ?? '');
        if (/permission-denied|unauthenticated/.test(code)) { templates = []; templateLoaded = false; canCreateMedia=false;clearSample(); }
        templateError = e instanceof Error ? e.message : 'Unable to load templates.';
      } finally { loading = false; pendingRead = null; if (signalDirty && mounted) queueMicrotask(syncTemplatesIfVisible); }
    });
    pendingRead = promise;
    return promise;
  }
  function startTemplateSignal() {
    if (!db || stopTemplateSignal || section !== 'templates') return;
    stopTemplateSignal = watchTemplateSignal(db, () => {
      signalDirty = true; syncTemplatesIfVisible();
    }, live => { templateEventLive = live; }, () => { stopTemplateSignal = null; });
  }
  function closeTemplateSignal() {
    stopTemplateSignal?.(); stopTemplateSignal = null; templateEventLive = false; signalDirty = false;
  }
  function syncTemplatesIfVisible() {
    if (mounted && section === 'templates' && !document.hidden && templateOnline && !saving) {
      startTemplateSignal(); void loadTemplates();
    }
  }
  onMount(() => {
    mounted = true; templateOnline = navigator.onLine;
    function reconnect() { templateOnline = navigator.onLine; syncTemplatesIfVisible(); }
    const timer = window.setInterval(syncTemplatesIfVisible, TEMPLATE_REFRESH_MS);
    window.addEventListener('online', reconnect); window.addEventListener('offline', reconnect);
    document.addEventListener('visibilitychange', reconnect);
    return () => {
      mounted = false; clearSample(); closeTemplateSignal(); window.clearInterval(timer);
      window.removeEventListener('online', reconnect); window.removeEventListener('offline', reconnect);
      document.removeEventListener('visibilitychange', reconnect);
    };
  });
  async function createTemplate() {
    if (!functions || saving) return;
    const preset = selectedPreset;
    if (preset && (!reviewedConfirmed || presetExists || !templateLoaded || !!templateError || !templateOnline)) return;
    const media=!preset&&mediaFormat;
    if(media&&(!canCreateMedia||!sampleReady||!mediaConfirmed||!templateLoaded||!!templateError||!templateOnline||!storeCtaValid||!!storeCtaLabel&&(media!=='IMAGE'||category!=='MARKETING')))return;
    const saved=media==='IMAGE'?savedSample:null,actor=auth?.currentUser?.uid;
    if(saved&&!actor){error='Sign in again before submitting the reviewed saved photo.';return;}
    saving = true; error = ''; notice = '';
    try {
      const sample=media?(saved?{format:'IMAGE',savedImage:{mediaId:saved.mediaId,digest:saved.digest}}:sampleFile?{format:media,name:sampleFile.name,mimeType:sampleFile.type,base64:await readSample(sampleFile)}:null):null;
      if(media&&!sample)throw Error('Choose an exact reviewed sample.');
      if(saved&&auth?.currentUser?.uid!==actor)throw Error('Account changed. Preview the saved photo again.');
      const input = preset
        ? {action:'create', name:preset.name, category:'UTILITY', language:'en', body:preset.body, reviewedOrderTemplate:true}
        : media&&sample
          ? {action:'createMedia',name,category,language,body,reviewedMedia:true,bodyExamples:mediaExamples.trim()?mediaExamples.split(/\r?\n/).map(s=>s.trim()):[],sample,...(storeCtaLabel?{urlButton:{label:storeCtaLabel,url:storeCtaUrl}}:{})}
          : {action:'create', name, category, language, body};
      await httpsCallable(functions, 'manageWhatsAppTemplates')(input);
      if (preset) { presetName = ''; reviewedConfirmed = false; }
      else { name = ''; body = ''; if(media){chooseMediaFormat('');mediaExamples='';} }
      createOpen = false; notice = 'Template submitted to Meta for approval.';
      if (pendingRead) await pendingRead;
      if (mounted && section === 'templates') await loadTemplates();
    } catch (e) {
      error = e instanceof Error ? e.message : 'Template submission failed.';
      if (preset || media) { reviewedConfirmed = false;mediaConfirmed=false;if(pendingRead)await pendingRead;if(mounted&&section==='templates')await loadTemplates(); }
    }
    finally { saving = false; }
  }
  function back() {
    if (section === 'automation-settings') { section = 'config'; error = ''; notice = ''; return; }
    if (section !== 'home') { closeTemplateSignal(); if(savedSample)clearSavedSample(); section = 'home'; error = ''; notice = ''; return; }
    window.dispatchEvent(new CustomEvent('wellwith:navigate-module', { detail: { key: 'dashboard', compact: true } }));
  }
  function openTemplates() { section = 'templates'; error = ''; notice = ''; syncTemplatesIfVisible(); }
  async function copyId(label: string, value: string) {
    try { await navigator.clipboard.writeText(value); copyStatus = label + ' copied.'; }
    catch { copyStatus = 'Copy unavailable. Select and copy the reference instead.'; }
  }
  function openInbox() {
    window.dispatchEvent(new CustomEvent('wellwith:navigate-module', { detail: { key: 'whatsappInbox' } }));
  }
</script>

<svelte:head><title>WELLWITH OS · WhatsApp</title></svelte:head>
<section class="wa-hub" class:workflow-page={section==='workflows'||section==='automation-settings'}>
  <header class="hub-header">
    <button type="button" class="icon-button back" onclick={back} aria-label={section === 'home' ? 'Back to main dashboard' : section === 'automation-settings' ? 'Back to WhatsApp configuration' : 'Back to WhatsApp Hub'} title="Back">←</button>
    <div class="title-block"><h1>{section === 'home' ? 'WhatsApp Hub' : section === 'workflows' ? 'WhatsApp Workflows' : section === 'automation-settings' ? 'Automation settings' : section === 'broadcast' ? 'Broadcast Centre' : 'WhatsApp settings'}</h1><p>{section === 'home' ? 'Customer communication' : section === 'workflows' ? 'Design and test automations' : section === 'automation-settings' ? 'Existing automation management · owner access' : section === 'broadcast' ? 'Review audiences and campaigns' : 'Cloud API management'}</p></div>
    <span class="header-tag">WhatsApp</span>
  </header>
  {#if section === 'home'}
    <div class="hub-cards">
      <button type="button" class="hub-card" onclick={openInbox}><span class="hub-icon" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 11.5a8 8 0 0 1-8 8H5l1.8-3A8 8 0 1 1 20 11.5Z"/><path d="M9 10h6m-6 4h4"/></svg>
      </span><span class="hub-copy"><strong>WhatsApp Inbox</strong><span>Conversations and customer messages</span></span><b aria-hidden="true">›</b></button>
      <button type="button" class="hub-card" onclick={() => section = 'config'}><span class="hub-icon" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1"/><circle cx="12" cy="12" r="7"/></svg>
      </span><span class="hub-copy"><strong>Configuration &amp; templates</strong><span>Account references and message templates</span></span><b aria-hidden="true">›</b></button>
      <button type="button" class="hub-card" onclick={() => section = 'workflows'}><span class="hub-icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="2" width="6" height="6" rx="1.5"/><rect x="2" y="16" width="6" height="6" rx="1.5"/><rect x="16" y="16" width="6" height="6" rx="1.5"/><path d="M12 8v4m-7 4v-4h14v4"/></svg></span><span class="hub-copy"><strong>Workflows</strong><span>Automation drafts and safe testing</span></span><b aria-hidden="true">›</b></button>
      <button type="button" class="hub-card" onclick={() => section = 'broadcast'}><span class="hub-icon" aria-hidden="true">◉</span><span class="hub-copy"><strong>Broadcast Centre</strong><span>Approved templates, audiences and campaign results</span></span><b aria-hidden="true">›</b></button>
    </div>
  {:else if section === 'broadcast'}
    {#await import('./WhatsAppBroadcastCentre.svelte')}
      <p role="status">Loading Broadcast Centre…</p>
    {:then { default: BroadcastCentre }}
      <BroadcastCentre />
    {:catch}
      <p role="alert">Broadcast Centre could not be opened. Go back and try again.</p>
    {/await}
  {:else if section === 'workflows'}
    <WhatsAppWorkflows />
  {:else if section === 'automation-settings'}
    <WhatsAppWorkflows legacyMode={true}/>
  {:else}
    <div class="hub-toolbar">
      <div class="hub-tabs" aria-label="WhatsApp settings sections">
        <button type="button" class:active={section === 'config'} aria-pressed={section === 'config'} onclick={() => { closeTemplateSignal(); section = 'config'; error = ''; notice = ''; }}>Configuration</button>
        <button type="button" class:active={section === 'templates'} aria-pressed={section === 'templates'} onclick={openTemplates}>Templates {#if templates.length}<span class="tab-count">{templates.length}</span>{/if}</button>
      </div>
    </div>
    {#if error}<p class="error-banner" role="alert">{error}</p>{/if}
    {#if notice}<p class="success-banner" role="status">{notice}</p>{/if}
    {#if section === 'config'}
      <div class="panel config-card">
        <div class="card-heading"><div><h2>Meta account</h2><p>Cloud API integration references</p></div><span class="status-pill neutral">Read-only</span></div>
        <div class="reference-list">
          {#each [{label:'Business Portfolio ID',value:businessPortfolioId},{label:'WhatsApp Business Account ID',value:wabaId},{label:'Phone Number ID',value:phoneNumberId},{label:'Meta App ID',value:metaAppId}] as account (account.label)}
            <div class="reference-row"><div><small>{account.label}</small><code>{account.value}</code></div><button type="button" class="copy-button" onclick={() => void copyId(account.label,account.value)} aria-label={'Copy ' + account.label}>Copy</button></div>
          {/each}
        </div>
        {#if copyStatus}<p class="copy-status" role="status">{copyStatus}</p>{/if}
        <div class="security-note"><strong>Secure backend</strong><p>Access tokens stay in Firebase Secret Manager. These references are displayed for information only; editing them here does not change the account.</p></div>
        <button type="button" class="primary-button full-width" onclick={openTemplates}>Manage message templates <span aria-hidden="true">›</span></button>
      </div>
      <div class="panel config-card payment-config">
        <div class="card-heading"><div><h2>Razorpay payments</h2><p>Secure hosted payment links · existing merchant account</p></div><span class="status-pill neutral">{paymentCheck?.apiReachable ? 'Connected' : 'Setup'}</span></div>
        <div class="reference-list">
          <div class="reference-row"><div><small>API connection</small><strong>{paymentCheck ? (paymentCheck.apiReachable ? 'Verified' : 'Not verified') : 'Not checked'}</strong></div></div>
          <div class="reference-row"><div><small>Account mode</small><strong>{paymentCheck?.mode === 'live' ? 'Live' : paymentCheck?.mode === 'test' ? 'Test' : 'Not verified'}</strong></div></div>
          <div class="reference-row"><div><small>Webhook secret</small><strong>{paymentCheck ? (paymentCheck.webhookSecretConfigured ? 'Configured · delivery not verified' : 'Not configured') : 'Not checked'}</strong></div></div>
          <div class="reference-row"><div><small>WhatsApp payment collection</small><strong>Not enabled yet</strong></div></div>
        </div>
        {#if paymentError}<p class="error-banner" role="alert">{paymentError}</p>{/if}
        {#if paymentCheck && !paymentCheck.apiReachable}<p class="error-banner" role="status">Payment Links API connection could not be verified.</p>{/if}
        <div class="security-note"><strong>Credentials stay on the server</strong><p>Checking the connection does not create a payment link, send a message or charge a customer. Collection will be enabled only when order matching and payment verification are ready.</p></div>
        <button type="button" class="primary-button full-width" disabled={checkingPayment} onclick={() => void checkPaymentConfiguration()}>{checkingPayment ? 'Checking…' : 'Check payment connection'}</button>
      </div>
      <div class="panel config-card"><div class="card-heading"><div><h2>Automation settings</h2><p>Existing CRM, order, payment and template workflow controls. Owner access required.</p></div></div><button type="button" class="secondary-button full-width" onclick={() => { section = 'automation-settings'; error = ''; notice = ''; }}>Open existing automation settings <span aria-hidden="true">›</span></button></div>
      <WhatsAppInvoiceDeliveryConfig call={async (action,input)=>{if(!functions)throw Error('Invoice settings unavailable.');const result=await httpsCallable(functions,'manageWhatsAppInvoiceDelivery')({action,input});return result.data;}}/>
    {:else}
      <div class="template-layout">
        <div class="panel template-library">
          <div class="card-heading"><div><h2>Message templates</h2><p>{templates.length} loaded · {approvedCount} approved</p></div><div class="template-sync-actions"><span class="template-sync-status" role="status" title="Meta template events refresh the list when connected; 30-second automatic checks remain as backup">{syncStatus}</span><button type="button" class="secondary-button" disabled={loading || !templateOnline} onclick={() => void loadTemplates()} aria-label="Refresh templates" title="Refresh now">↻</button></div></div>
          <div class="template-tools">
            <input aria-label="Search message templates" type="search" bind:value={templateSearch} placeholder="Search templates…" />
            <select aria-label="Filter template approval status" bind:value={statusFilter}><option value="ALL">All statuses</option><option value="APPROVED">Approved</option><option value="PENDING">Pending</option><option value="REJECTED">Rejected</option></select>
          </div>
          {#if templateError}<p class="error-banner" role="status">{templateError} Retrying automatically while open.</p>{/if}
          {#if loading && !templateLoaded}<p class="empty-state" role="status">Loading templates…</p>
          {:else if !templates.length}<p class="empty-state">No templates available.</p>
          {:else if !visibleTemplates.length}<p class="empty-state">No matching templates. Try another search or status.</p>
          {:else}<div class="template-list">
            {#each visibleTemplates as item (item.id || item.name)}
              <details class="template-row">
                <summary><span class="template-copy"><strong>{item.name}</strong><small>{item.category} · {item.language}</small></span><span class="status-pill" class:approved={item.status === 'APPROVED'} class:pending={item.status === 'PENDING'} class:rejected={item.status === 'REJECTED'}>{item.status}</span><span class="details-chevron" aria-hidden="true">⌄</span></summary>
                <p class="message-preview">{item.body || 'No text preview available.'}</p>
                {#if item.status === 'REJECTED' && item.rejectedReason && item.rejectedReason !== 'NONE'}<p class="error-text">{item.rejectedReason}</p>{/if}
              </details>
            {/each}
          </div>{/if}
        </div>
        <div class="panel create-card">
          <div class="card-heading"><div><h2>New template</h2><p>Submit to Meta for approval</p></div><button type="button" class="primary-button" aria-expanded={createOpen} onclick={() => {if(createOpen&&savedSample)clearSavedSample();createOpen=!createOpen;}}>{createOpen ? 'Close' : '＋ Create'}</button></div>
          {#if createOpen}
            <form class="template-form" onsubmit={(event) => { event.preventDefault(); void createTemplate(); }}>
              <label>Template type
                <select value={presetName} onchange={(event) => { presetName = event.currentTarget.value; reviewedConfirmed = false;mediaConfirmed=false; }} disabled={saving}>
                  <option value="">Custom template</option>
                  {#each REVIEWED_ORDER_TEMPLATES as spec}<option value={spec.name}>{spec.label} · Order update</option>{/each}
                </select>
              </label>
              {#if selectedPreset}
                <div class="draft-preview"><small>{selectedPreset.name} · Utility · English</small><p>{selectedPreset.body}</p><small>Example values (not customer data)</small><ol>{#each selectedPreset.examples as example}<li>{example}</li>{/each}</ol></div>
                <p class="security-note">Text-only order preset. Product-image order templates require separate catalogue review. This submits a template for review; it does not send messages or turn on automation.</p>
                {#if presetExists}<p class="error-banner" role="status">This template name already exists. Check its status in the library.</p>{/if}
                <label class="reviewed-confirm"><input type="checkbox" bind:checked={reviewedConfirmed} disabled={saving || presetExists} /> I have reviewed this exact template for Meta approval.</label>
                <button class="primary-button full-width" type="submit" disabled={saving || !reviewedConfirmed || presetExists || !templateLoaded || !!templateError || !templateOnline}>{saving ? 'Submitting…' : 'Submit for Meta approval'}</button>
              {:else}
              <label>Template name<input bind:value={name} oninput={()=>mediaConfirmed=false} disabled={saving} placeholder="order_confirmation" required /></label>
              <div class="form-grid">
                <label>Category<select bind:value={category} onchange={()=>{mediaConfirmed=false;if(category!=='MARKETING')storeCtaLabel='';}} disabled={saving}><option value="UTILITY">Utility</option><option value="MARKETING">Marketing</option><option value="AUTHENTICATION">Authentication</option></select></label>
                <label>Language<input bind:value={language} oninput={()=>mediaConfirmed=false} disabled={saving} placeholder="en" /></label>
              </div>
              <label>Message body<textarea bind:value={body} oninput={()=>mediaConfirmed=false} disabled={saving} rows="5" placeholder="Your order &#123;&#123;1&#125;&#125; has been confirmed." required /></label>
              {#if canCreateMedia}
                <label>Media header<select value={mediaFormat} onchange={e=>chooseMediaFormat(e.currentTarget.value)} disabled={saving}><option value="">None (text only)</option><option value="IMAGE">Image</option><option value="VIDEO">Video</option></select></label>
                {#if mediaFormat}
                  <label>Choose sample file<input type="file" bind:this={sampleInput} accept={mediaFormat==='IMAGE'?'image/jpeg,image/png':'video/mp4'} disabled={saving} onchange={e=>chooseSample(e.currentTarget.files?.[0]??null)} /></label>
                  <small>{mediaFormat==='IMAGE'?'JPEG/PNG, up to 5 MiB':'H.264 MP4, optional AAC-LC audio, up to 16 MiB'}</small>
                  {#if mediaError}<p class="error-banner" role="alert">{mediaError}</p>{/if}
                  {#if samplePreview}
                    {#if mediaFormat==='IMAGE'}<img class="sample-preview" src={samplePreview} alt="Selected template sample" />
                    {:else}<!-- svelte-ignore a11y_media_has_caption --><video class="sample-preview" src={samplePreview} controls preload="metadata"></video>{/if}
                    <small>{sampleFile?.name}</small>
                  {/if}
                  {#if mediaFormat==='IMAGE'}<SavedTemplateImagePicker selection={savedSample} resetToken={savedSampleReset} disabled={saving} onChange={chooseSavedSample}/>{/if}
                  {#if mediaFormat==='IMAGE'&&category==='MARKETING'}<label>Website button label (optional)<input bind:value={storeCtaLabel} maxlength="25" placeholder="Shop & Reorder" oninput={()=>mediaConfirmed=false} disabled={saving}/></label>{#if storeCtaLabel}<label>Website button URL<input value={storeCtaUrl} readonly/></label>{#if !storeCtaValid}<small role="alert">Use a static label up to 25 characters without variables.</small>{/if}{/if}{/if}
                  <label>Example values (one per numbered variable)<textarea bind:value={mediaExamples} rows="3" disabled={saving} oninput={()=>mediaConfirmed=false} placeholder="Example only; no customer details"></textarea></label>
                  {#if category==='AUTHENTICATION'}<p class="error-banner" role="status">Media headers are available for Utility and Marketing templates only.</p>{/if}
                  <p class="security-note">Choose a business sample with no customer information. Meta will review the media and text together. Nothing is sent to customers.</p>
                  <label class="reviewed-confirm"><input type="checkbox" bind:checked={mediaConfirmed} disabled={saving||!sampleReady||!storeCtaValid} /> I have reviewed the exact sample and text for Meta approval.</label>
                {/if}
              {:else if mediaFormat}
                <p class="error-banner" role="alert">Media template access is no longer verified. Your text draft is preserved, but the media sample has been cleared. Switch to text only explicitly if that is what you want.</p>
                <button class="secondary-button" type="button" onclick={()=>chooseMediaFormat('')}>Switch to text only</button>
              {/if}
              {#if body.trim()}<div class="draft-preview"><small>Message preview</small><p>{body}</p>{#if storeCtaLabel&&mediaFormat==='IMAGE'&&category==='MARKETING'}<p><b>{storeCtaLabel}</b><br/><small>{storeCtaUrl}</small></p>{/if}</div>{/if}
              <button class="primary-button full-width" type="submit" disabled={saving || !name.trim() || !body.trim() || (!!mediaFormat && (!canCreateMedia || !sampleReady || !mediaConfirmed || !templateLoaded || !!templateError || !templateOnline || category==='AUTHENTICATION' || !storeCtaValid))}>{saving ? 'Submitting…' : 'Submit for Meta approval'}</button>
              {/if}
            </form>
          {/if}
        </div>
      </div>
    {/if}
  {/if}
</section>

<style>
  .sample-preview{display:block;max-width:100%;max-height:240px;width:auto;object-fit:contain;border-radius:10px;overflow:hidden}
  .reviewed-confirm{display:flex!important;flex-direction:row!important;align-items:center;gap:10px;min-height:44px}.reviewed-confirm input{width:18px!important;min-width:18px;flex:none}.draft-preview p,.draft-preview small{overflow-wrap:anywhere}
  .payment-config{margin-top:12px}.payment-config .reference-row strong{font-size:13px;font-weight:600}
  .wa-hub{max-width:1100px;width:100%;box-sizing:border-box;margin:0 auto;padding:20px;color:#1e3024;font-family:inherit}
  .wa-hub.workflow-page{max-width:1480px;padding:12px 16px 18px}.workflow-page .hub-header{margin-bottom:8px;min-height:44px}.workflow-page .title-block h1{font-size:20px}
  .wa-hub button,.wa-hub select,.wa-hub input,.wa-hub textarea{font-family:inherit}
  .hub-header{display:flex;align-items:center;gap:10px;margin:0 0 15px;min-height:48px}
  .icon-button{display:grid;place-items:center;flex:0 0 44px;height:44px;border:1px solid #dce5d9;border-radius:12px;background:#f8faf7;color:#315238;font-size:23px;cursor:pointer}
  .title-block{min-width:0;flex:1}
  .title-block h1{font-size:22px;line-height:1.18;letter-spacing:-.03em;margin:0;color:#203428}
  .title-block p{font-size:12px;color:#5b6e5c;margin:3px 0 0}
  .header-tag{background:#eaf2e7;color:#345a38;padding:5px 9px;border-radius:999px;font-weight:650;font-size:11px;white-space:nowrap}
  .hub-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .hub-card,.panel{background:#fff;border:1px solid #dfe7df;border-radius:14px}
  .hub-card{display:grid;grid-template-columns:44px minmax(0,1fr) auto;align-items:center;gap:12px;min-height:78px;padding:12px;width:100%;text-align:left;cursor:pointer;color:inherit}
  .hub-icon{display:grid;place-items:center;width:44px;height:44px;border-radius:12px;color:#315c3a;background:#e9f1e7}
  .hub-copy{display:grid;gap:3px;min-width:0}
  .hub-copy strong{font-size:15px;color:#263a2b}.hub-copy span{font-size:12px;color:#637565;line-height:1.35}
  .hub-card b{font-size:25px;color:#42634a;font-weight:500}.hub-card:hover{border-color:#91af8a;background:#f9fcf8}
  .hub-toolbar{margin-bottom:12px}.hub-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;max-width:460px;padding:3px;background:#e9eee8;border-radius:12px}
  .hub-tabs button{min-height:44px;border:0;background:transparent;border-radius:9px;color:#526553;font-size:14px;font-weight:650;cursor:pointer}
  .hub-tabs button.active{background:#fff;color:#275131;box-shadow:0 1px 3px #00000010}
  .tab-count{font-size:11px;background:#eaf2e7;border-radius:9px;padding:2px 6px}
  .panel{padding:15px;min-width:0}.card-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}
  .card-heading>div{min-width:0}.card-heading h2{font-size:16px;line-height:1.2;letter-spacing:-.02em;margin:0;color:#243b2b}.card-heading p{font-size:12px;color:#677666;margin:4px 0 0}
  .status-pill{font-size:10px;line-height:1.2;font-weight:700;text-transform:uppercase;border-radius:999px;background:#e9eeea;color:#465649;padding:6px 8px;white-space:nowrap}
  .status-pill.approved{background:#e4f2e5;color:#206129}.status-pill.pending{background:#fff2d9;color:#805713}.status-pill.rejected{background:#fde9e4;color:#922b20}
  .reference-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .reference-row{border:1px solid #e4ebe2;background:#f8faf7;border-radius:10px;display:flex;align-items:center;justify-content:space-between;min-width:0;gap:8px;padding:9px 8px 9px 11px}
  .reference-row>div{min-width:0;flex:1}.reference-row small{display:block;color:#5b6d5b;font-size:11px;font-weight:650;margin-bottom:5px;line-height:1.25}
  .reference-row code{display:block;user-select:all;overflow-wrap:anywhere;color:#213b29;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}
  .copy-button,.secondary-button{background:#fff;border:1px solid #dae4d7;border-radius:9px;color:#37583e;min-height:44px;padding:0 10px;font-size:12px;font-weight:650;cursor:pointer;white-space:nowrap}
  .template-sync-actions{display:flex;align-items:center;gap:5px;flex:none}.template-sync-status{font-size:10px;font-weight:650;color:#526553;white-space:nowrap}.template-sync-actions .secondary-button{width:36px;min-height:36px;padding:0;font-size:17px}
  .copy-status{font-size:12px;color:#315b35;margin:8px 0 0}
  .security-note{background:#f2f6f0;border-radius:10px;padding:11px;margin:12px 0;color:#3c5540}
  .security-note strong{display:block;font-size:12px}.security-note p{font-size:11px;line-height:1.45;margin:4px 0 0;color:#5a6c5a}
  .primary-button{min-height:44px;display:inline-flex;justify-content:center;align-items:center;gap:9px;border:0;border-radius:10px;background:#325a37;color:white;padding:0 13px;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap}
  .primary-button:disabled,.secondary-button:disabled{opacity:.55;cursor:not-allowed}.full-width{width:100%;justify-content:space-between;text-align:left}
  .template-layout{display:grid;grid-template-columns:minmax(350px,1.2fr) minmax(280px,1fr);gap:12px;align-items:start}
  .template-tools{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px;margin-bottom:8px}
  .template-tools input,.template-tools select,.template-form input,.template-form select,.template-form textarea{width:100%;box-sizing:border-box;min-width:0;border:1px solid #dce6d9;background:#f8faf7;color:#263a2b;border-radius:9px;min-height:44px;padding:8px 9px;font-size:14px}
  .template-list{display:grid;gap:6px}
  .template-row{border:1px solid #e6ece3;border-radius:10px;overflow:hidden}
  .template-row summary{display:flex;min-height:56px;align-items:center;gap:7px;cursor:pointer;padding:8px 10px;list-style:none}
  .template-row summary::-webkit-details-marker{display:none}.template-row[open] summary{background:#f8faf7;border-bottom:1px solid #e9efe7}
  .template-copy{display:grid;gap:4px;min-width:0;flex:1}.template-copy strong{font-size:13px;color:#273b2b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .template-copy small{font-size:11px;color:#657665}.details-chevron{color:#6b826b;font-size:17px}.template-row[open] .details-chevron{transform:rotate(180deg)}
  .message-preview,.template-row .error-text{font-size:13px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;margin:10px;padding:9px 10px;background:#f1f6ef;border-radius:8px;color:#334a37}
  .template-row .error-text{background:#fdf0ed;color:#952e20}
  .template-form{display:grid;gap:12px}.template-form label{display:grid;gap:4px;font-size:12px;font-weight:650;color:#405543}
  .template-form textarea{min-height:100px;resize:vertical}
  .form-grid{display:grid;grid-template-columns:1.2fr 1fr;gap:8px}
  .draft-preview{padding:9px;border-radius:8px;background:#eaf2e7;color:#33563a}.draft-preview small{font-size:11px;font-weight:650}.draft-preview p{margin:5px 0 0;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}
  .empty-state{padding:14px 4px;color:#657665;font-size:13px;line-height:1.5}
  .error-banner,.success-banner{border-radius:9px;padding:9px 11px;font-size:13px;margin:0 0 10px;line-height:1.4;overflow-wrap:anywhere}
  .error-banner{background:#fff0ec;color:#982c20}.success-banner{background:#eaf5e8;color:#285b32}
  .wa-hub :is(button,input,select,textarea,summary):focus-visible{outline:2px solid #4d754a;outline-offset:2px}
  @media(max-width:760px){
    .wa-hub{padding:max(8px,env(safe-area-inset-top)) 10px max(12px,env(safe-area-inset-bottom))}.wa-hub.workflow-page{padding:max(6px,env(safe-area-inset-top)) 8px max(10px,env(safe-area-inset-bottom))}.workflow-page .title-block h1{font-size:18px}
    .hub-header{gap:8px;margin-bottom:9px}.title-block h1{font-size:18px}.title-block p{font-size:11px}.header-tag{display:none}
    .hub-cards,.reference-list,.template-layout{grid-template-columns:1fr;gap:8px}
    .hub-card{min-height:74px;padding:10px}.panel{padding:12px}.hub-toolbar{margin-bottom:9px}.card-heading{margin-bottom:10px}
    .template-tools input,.template-tools select,.template-form input,.template-form select,.template-form textarea{font-size:16px}
    .template-tools{grid-template-columns:minmax(0,1fr) minmax(110px,.7fr)}
    .reference-row code{font-size:14px}.template-row summary{padding:8px}
  }
  /* Inbox focus mode intentionally clips the shell. The Hub owns its scrolling. */
  :global(.app-frame.whatsapp-focus) .wa-hub{flex:1 1 auto;min-height:0;max-height:100%;overflow-y:auto;overflow-x:hidden;overscroll-behavior-y:contain;-webkit-overflow-scrolling:touch}
</style>
