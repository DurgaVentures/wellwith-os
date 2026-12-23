<script lang="ts">
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';

  type Template = { id: string; name: string; status: string; category: string; language: string; body: string; rejectedReason: string };
  let section = $state<'home' | 'config' | 'templates'>('home');
  let templates = $state<Template[]>([]);
  let loading = $state(false);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let name = $state('');
  let category = $state('UTILITY');
  let language = $state('en');
  let body = $state('');
  let businessPortfolioId = $state('1289007054294259');
  let wabaId = $state('1024692244044681');
  let phoneNumberId = $state('1410527608820316');
  let metaAppId = $state('29570161746008651');

  async function loadTemplates() {
    if (!functions) return;
    loading = true; error = '';
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppTemplates')({ action: 'list' });
      templates = ((result.data as any).templates ?? []) as Template[];
    } catch (e) { error = e instanceof Error ? e.message : 'Unable to load templates.'; }
    finally { loading = false; }
  }
  async function createTemplate() {
    if (!functions || saving) return;
    saving = true; error = ''; notice = '';
    try {
      await httpsCallable(functions, 'manageWhatsAppTemplates')({ action: 'create', name, category, language, body });
      name = ''; body = ''; notice = 'Template submitted to Meta for approval.';
      await loadTemplates();
    } catch (e) { error = e instanceof Error ? e.message : 'Template submission failed.'; }
    finally { saving = false; }
  }
  function openInbox() {
    window.dispatchEvent(new CustomEvent('wellwith:navigate-module', { detail: { key: 'whatsappInbox' } }));
  }
</script>

<svelte:head><title>WELLWITH OS · WhatsApp</title></svelte:head>
<section class="wa-hub">
  <header class="hub-header">
    {#if section === 'home'}<button type="button" class="dashboard-back" onclick={() => window.dispatchEvent(new CustomEvent('wellwith:navigate-module', { detail: { key: 'dashboard', compact: true } }))} aria-label="Back to main dashboard">← Back</button>{/if}
    <div><p class="eyebrow">CUSTOMER COMMUNICATION</p><h1>WhatsApp Hub</h1><p>Manage your WhatsApp Cloud API connection and customer conversations.</p></div>
  </header>
  {#if section === 'home'}
    <div class="hub-cards">
      <button class="hub-card" onclick={openInbox}><span class="hub-icon" aria-hidden="true">◉</span><span class="hub-copy"><strong>WhatsApp Inbox</strong><span>Customer conversations and messages</span></span><b aria-hidden="true">›</b></button>
      <button class="hub-card" onclick={() => section = 'config'}><span class="hub-icon" aria-hidden="true">⚙</span><span class="hub-copy"><strong>Configuration</strong><span>Account IDs, diagnostics and templates</span></span><b aria-hidden="true">›</b></button>
    </div>
  {:else}
    <div class="hub-toolbar"><button class="back-button" onclick={() => section = 'home'}>← WhatsApp</button><div class="hub-tabs"><button class:active={section === 'config'} onclick={() => section = 'config'}>Configuration</button><button class:active={section === 'templates'} onclick={() => { section = 'templates'; void loadTemplates(); }}>Templates</button></div></div>
    {#if section === 'config'}
      <div class="config-card">
        <div><h2>Meta account configuration</h2><p>Central reference for the WhatsApp Cloud API account. Access tokens remain in Firebase Secret Manager.</p></div>
        <div class="config-grid">
          <label>Business Portfolio ID<input bind:value={businessPortfolioId} /></label>
          <label>WhatsApp Business Account ID<input bind:value={wabaId} /></label>
          <label>Phone Number ID<input bind:value={phoneNumberId} /></label>
          <label>Meta App ID<input bind:value={metaAppId} /></label>
        </div>
        <p class="config-note">These values are currently displayed as the active integration references. Persistent configuration and automatic Meta account discovery will be connected through the secured backend configuration service.</p>
        <button class="primary-button" onclick={() => { section = 'templates'; void loadTemplates(); }}>Manage message templates →</button>
      </div>
    {:else}
      <div class="template-layout">
        <div class="config-card">
          <div class="card-heading"><div><h2>Create message template</h2><p>Submit a template to Meta for review.</p></div></div>
          <label>Template name<input bind:value={name} placeholder="order_confirmation" /></label>
          <div class="config-grid">
            <label>Category<select bind:value={category}><option value="UTILITY">Utility</option><option value="MARKETING">Marketing</option><option value="AUTHENTICATION">Authentication</option></select></label>
            <label>Language<input bind:value={language} placeholder="en" /></label>
          </div>
          <label>Message body<textarea bind:value={body} rows="5" placeholder="Your order &#123;&#123;1&#125;&#125; has been confirmed." /></label>
          <button class="primary-button" disabled={saving || !name.trim() || !body.trim()} onclick={createTemplate}>{saving ? 'Submitting…' : 'Submit for Meta approval'}</button>
        </div>
        <div class="config-card">
          <div class="card-heading"><div><h2>Existing templates</h2><p>Approval status and rejection details from Meta.</p></div><button class="secondary-button" disabled={loading} onclick={loadTemplates}>{loading ? 'Refreshing…' : 'Refresh'}</button></div>
          {#if loading}<p>Loading templates…</p>{:else if !templates.length}<p>No templates returned. Refresh after checking the Meta connection.</p>{:else}
            <div class="template-list">{#each templates as item}<article class="template-row"><div><strong>{item.name}</strong><small>{item.category} · {item.language}</small><p>{item.body}</p>{#if item.rejectedReason}<small class="error-text">{item.rejectedReason}</small>{/if}</div><span class="status-pill">{item.status}</span></article>{/each}</div>
          {/if}
        </div>
      </div>
    {/if}
    {#if error}<p class="error-banner" role="alert">{error}</p>{/if}
    {#if notice}<p class="success-banner" role="status">{notice}</p>{/if}
  {/if}
</section>

<style>
  .wa-hub{max-width:1240px;margin:0 auto;padding:28px;color:var(--text,#17251f)}.hub-header h1{font-size:30px;margin:4px 0}.hub-header p{color:var(--muted,#718078)}.eyebrow{font-size:11px;letter-spacing:.14em;font-weight:800;color:#678173}.hub-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin-top:28px}.hub-card,.config-card{background:var(--surface,#fff);border:1px solid var(--border,#dce5df);border-radius:16px;padding:24px}.hub-card{text-align:left;display:flex;flex-direction:column;gap:12px;cursor:pointer;color:inherit;min-height:220px}.hub-card strong{font-size:19px}.hub-card span:not(.hub-icon){color:var(--muted,#718078);line-height:1.5}.hub-card b{margin-top:auto;color:#24734b}.hub-icon{font-size:28px}.hub-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:20px 0}.back-button,.secondary-button,.hub-tabs button{border:1px solid var(--border,#dce5df);background:var(--surface,#fff);padding:10px 14px;border-radius:9px;cursor:pointer}.hub-tabs{display:flex;gap:8px}.hub-tabs button.active{background:#e8f3ec;border-color:#a9cbb5;color:#175d37}.config-card h2{margin:0 0 6px}.config-card p{color:var(--muted,#718078)}.config-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.config-card label{display:flex;flex-direction:column;gap:7px;font-weight:650;margin:14px 0}.config-card input,.config-card select,.config-card textarea{width:100%;box-sizing:border-box;padding:11px;border:1px solid var(--border,#dce5df);border-radius:8px;background:var(--surface,#fff);color:inherit}.config-note{font-size:13px}.primary-button{background:#176b42;color:white;border:0;border-radius:9px;padding:12px 16px;font-weight:700;cursor:pointer}.primary-button:disabled,.secondary-button:disabled{opacity:.55;cursor:not-allowed}.template-layout{display:grid;grid-template-columns:minmax(280px,.85fr) minmax(340px,1.15fr);gap:16px}.card-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}.template-list{display:flex;flex-direction:column}.template-row{display:flex;justify-content:space-between;gap:12px;padding:14px 0;border-bottom:1px solid var(--border,#dce5df)}.template-row small{display:block;color:var(--muted,#718078);margin-top:5px}.template-row p{margin:8px 0;white-space:pre-wrap}.status-pill{height:max-content;padding:5px 9px;border-radius:20px;background:#edf2ef;font-size:11px;font-weight:800}.error-banner,.success-banner{padding:12px;border-radius:9px;margin-top:14px}.error-banner{background:#fff0ee;color:#a32c20}.success-banner{background:#eaf6ed;color:#176b42}.error-text{color:#a32c20!important}@media(max-width:760px){.wa-hub{padding:18px}.hub-cards,.template-layout,.config-grid{grid-template-columns:1fr}.hub-toolbar{align-items:flex-start;flex-direction:column}.hub-card{min-height:180px}}
  .dashboard-back{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid var(--border,#dce5df);border-radius:10px;background:var(--surface,#fff);color:inherit;font:inherit;font-weight:650;cursor:pointer;margin-bottom:12px}
  .hub-cards{gap:12px;margin-top:18px}
  .hub-card{display:grid;grid-template-columns:48px minmax(0,1fr) auto;align-items:center;gap:12px;min-height:88px;padding:14px;width:100%;box-sizing:border-box;font:inherit}
  .hub-card .hub-icon{display:grid;place-items:center;width:48px;height:48px;border-radius:12px;background:#e8f3ec;color:#176b42;font-size:24px}
  .hub-card .hub-copy{display:grid;gap:4px;min-width:0}
  .hub-card strong{font-size:16px;color:var(--text,#17251f)}
  .hub-card .hub-copy span{font-size:13px;line-height:1.4}
  .hub-card b{margin:0;font-size:24px}
  .hub-card:hover,.dashboard-back:hover{border-color:#80ad90}
  .hub-card:focus-visible,.dashboard-back:focus-visible{outline:2px solid #24734b;outline-offset:2px}
  @media(max-width:760px){.wa-hub{padding: max(12px,env(safe-area-inset-top)) 14px 18px}.hub-header h1{font-size:23px}.hub-header p{font-size:13px;margin:6px 0}.hub-header .eyebrow{font-size:10px}.hub-cards{margin-top:16px}.hub-card{min-height:88px}}
</style>