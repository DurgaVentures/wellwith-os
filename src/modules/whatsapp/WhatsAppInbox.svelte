<script lang="ts">
  import { onMount } from 'svelte';
  import WhatsAppMediaLibrary from './WhatsAppMediaLibrary.svelte';
  import { httpsCallable } from 'firebase/functions';
  import { app, functions } from '../../services/firebase/client';
  import { getMessaging, getToken, deleteToken, isSupported } from 'firebase/messaging';

  type Conversation = { id: string; waId: string; customerName: string; lastMessagePreview: string; lastMessageAt: string; unreadCount: number; assignedToName: string };
  type Message = { id: string; direction: string; type: string; content: Record<string, unknown>; status: string; messageAt: string; senderName: string };
  let conversations: Conversation[] = $state([]);
  let messages: Message[] = $state([]);
  let selected: Conversation | null = $state(null);
  let draft = $state('');
  let loading = $state(false);
  let refreshingMessages = false;
  let sending = $state(false);
  let error = $state('');
  let notice = $state('');
  let pushEnabled = $state(false);
  let pushBusy = $state(false);
  let pushTestBusy = $state(false);
  let pushMessage = $state('');
  const VAPID_PUBLIC_KEY = 'BIAfFO_B8vRSqN310rzMW9Kmle5QU_PkiCINY_obfmNrqb0MWQBdKYHOvaqhK7SabpvGf6xVFmHGeXRpSlsswHU';
  let searchTerm = $state('');
  let conversationFilter = $state('all');
  const filteredConversations = $derived(conversations.filter(item => {
    const q = searchTerm.trim().toLowerCase();
    const matches = !q || [item.customerName, item.waId, item.lastMessagePreview].some(value => String(value ?? '').toLowerCase().includes(q));
    return matches && (conversationFilter === 'all' || item.unreadCount > 0);
  }));
  function readableError(e: unknown, fallback: string) {
    const message = e instanceof Error ? e.message : fallback;
    return /viewer cannot access the provided paid message account/i.test(message)
      ? 'Meta is denying this app access to the Paid Message Account. This is a Meta business/payment permission issue, separate from the recipient number. Check the business portfolio and payment-account permissions when billing is linked.'
      : message;
  }

  async function loadPushStatus() {
    if (!functions) return;
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'pushStatus' });
      pushEnabled = Boolean((result.data as any).enabled);
    } catch (e) {
      console.warn('WhatsApp notification status unavailable:', e);
    }
  }

  async function togglePushNotifications() {
    if (!functions || !app || pushBusy) return;
    pushBusy = true; pushMessage = ''; error = '';
    try {
      if (pushEnabled) {
        await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'unregisterPushToken' });
        if ('Notification' in window && Notification.permission === 'granted' && await isSupported()) {
          try { await deleteToken(getMessaging(app!)); } catch { /* Server-side token removal already disables delivery. */ }
        }
        pushEnabled = false;
        pushMessage = 'WhatsApp notifications disabled on all your registered devices.';
        return;
      }
      if (!('Notification' in window)) throw new Error('This browser does not support push notifications.');
      if (!window.isSecureContext) throw new Error('Notifications require a secure HTTPS connection.');
      if (!(await isSupported())) throw new Error('Push notifications are not supported by this browser. On iPhone, install WELLWITH OS to the Home Screen and open the installed app.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notification permission was not granted. Enable notifications in your browser or device settings.');
      const registration = await navigator.serviceWorker.ready;
      const token = await getToken(getMessaging(app!), { vapidKey: VAPID_PUBLIC_KEY, serviceWorkerRegistration: registration });
      if (!token) throw new Error('The browser did not provide a push token. Please try again.');
      await httpsCallable(functions, 'manageWhatsAppInbox')({
        action: 'registerPushToken', token, userAgent: navigator.userAgent
      });
      pushEnabled = true;
      pushMessage = 'WhatsApp notifications enabled on this device.';
    } catch (e) {
      pushMessage = readableError(e, 'Unable to enable notifications.');
    } finally {
      pushBusy = false;
    }
  }

  async function sendTestNotification() {
    if (!functions || pushTestBusy) return;
    pushTestBusy = true; pushMessage = ''; error = '';
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'testPush' });
      const data = result.data as { attempted?: number; successCount?: number; failureCount?: number; errors?: string[] };
      if (!data.successCount) {
        throw new Error(`Firebase rejected the test notification. Attempted: ${data.attempted ?? 0}; failures: ${data.failureCount ?? 0}; ${(data.errors ?? []).join(', ') || 'No FCM error code returned'}`);
      }
      pushMessage = `Firebase accepted the test notification for ${data.successCount} device(s). Check this device's notification tray.`;
      if (data.failureCount) pushMessage += ` ${data.failureCount} device(s) failed: ${(data.errors ?? []).join(', ')}.`;
    } catch (e) {
      error = readableError(e, 'Push test failed.');
    } finally {
      pushTestBusy = false;
    }
  }
  async function loadInbox() {
    if (!functions) { error = 'Firebase Functions is not configured.'; return; }
    loading = true; error = '';
    try {
      const call = httpsCallable(functions, 'manageWhatsAppInbox');
      const result = await call({ action: 'list', limit: 75 });
      conversations = ((result.data as any).conversations ?? []) as Conversation[];
      if (selected) {
        const latest = conversations.find(item => item.id === selected?.id);
        if (latest) selected = latest;
      }
    } catch (e) { error = readableError(e, 'Unable to load WhatsApp inbox.'); }
    finally { loading = false; }
  }
  async function openConversation(item: Conversation) {
    if (!functions) return;
    selected = item; notice = ''; error = '';
    try {
      const call = httpsCallable(functions, 'manageWhatsAppInbox');
      const result = await call({ action: 'messages', conversationId: item.id, limit: 100 });
      messages = ((result.data as any).messages ?? []) as Message[];
      await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'markRead', conversationId: item.id });
      conversations = conversations.map(c => c.id === item.id ? { ...c, unreadCount: 0 } : c);
    } catch (e) { error = readableError(e, 'Unable to load conversation.'); }
  }
  async function refreshSelectedMessages() {
    const conversationId = selected?.id;
    if (!functions || !conversationId || refreshingMessages) return;
    refreshingMessages = true;
    try {
      const call = httpsCallable(functions, 'manageWhatsAppInbox');
      const result = await call({ action: 'messages', conversationId, limit: 100 });
      if (selected?.id === conversationId) {
        messages = ((result.data as any).messages ?? []) as Message[];
      }
    } catch (e) {
      // Keep the current thread visible; the next polling cycle will retry.
      console.warn('WhatsApp message refresh failed:', e);
    } finally {
      refreshingMessages = false;
    }
  }
  async function sendMessage() {
    if (!selected || !draft.trim() || !functions) return;
    sending = true; error = ''; notice = '';
    try {
      await httpsCallable(functions, 'sendWhatsAppMessage')({ to: selected.waId, text: draft.trim() });
      draft = ''; notice = 'Message submitted to WhatsApp.';
      await openConversation(selected);
      await loadInbox();
    } catch (e) { error = readableError(e, 'Message could not be sent.'); }
    finally { sending = false; }
  }
  function time(value: string) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
  }
  onMount(() => {
    // The inbox uses authenticated callables; push registration is opt-in per staff device.
    const timer = window.setInterval(() => {
      if (!loading) void loadInbox();
      if (selected) void refreshSelectedMessages();
    }, 5000);
    void loadPushStatus();
    const targetConversation = new URL(window.location.href).searchParams.get('whatsappConversation');
    void loadInbox().then(() => {
      if (targetConversation) {
        const target = conversations.find(item => item.id === targetConversation);
        if (target) void openConversation(target);
        const url = new URL(window.location.href);
        url.searchParams.delete('whatsappConversation');
        window.history.replaceState({}, '', url.toString());
      }
    });
    return () => window.clearInterval(timer);
  });
</script>

<svelte:head><title>WELLWITH OS · WhatsApp Inbox</title></svelte:head>
<section class="wa-page">
  <header class="wa-header">
    <div><p class="eyebrow">CUSTOMER COMMUNICATION</p><h1>WhatsApp Inbox</h1><p class="sub">Shared Cloud API conversations for authorised WELLWITH staff.</p></div>
    <div class="header-actions">
      <button class="notification-toggle" onclick={togglePushNotifications} disabled={pushBusy}>{pushBusy ? 'Please wait…' : pushEnabled ? '🔔 Notifications on' : '🔕 Enable alerts'}</button>
      {#if pushEnabled}<button class="refresh" onclick={sendTestNotification} disabled={pushTestBusy}>{pushTestBusy ? 'Sending test…' : 'Send test notification'}</button>{/if}
      <button class="refresh" onclick={loadInbox} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    </div>
  </header>
  {#if error}<div class="alert error">{error}</div>{/if}
  {#if notice}<div class="alert success">{notice}</div>{/if}
  {#if pushMessage}<div class="alert success">{pushMessage}</div>{/if}
  <div class="workspace" class:mobile-thread-open={!!selected}>
    <aside class="conversation-list">
      <div class="list-title"><strong>Conversations</strong><span>{filteredConversations.length} / {conversations.length}</span></div>
      <div class="list-tools">
        <input class="conversation-search" type="search" bind:value={searchTerm} placeholder="Search name or number…" aria-label="Search conversations" />
        <div class="filter-tabs"><button class:active={conversationFilter === 'all'} onclick={() => conversationFilter = 'all'}>All</button><button class:active={conversationFilter === 'unread'} onclick={() => conversationFilter = 'unread'}>Unread</button></div>
      </div>
      {#if loading && !conversations.length}<p class="empty">Loading conversations…</p>
      {:else if !conversations.length}<p class="empty">No WhatsApp conversations yet. Incoming messages will appear here.</p>
      {:else}
        {#if !filteredConversations.length}<p class="empty">No conversations match this search or filter.</p>{:else}
        {#each filteredConversations as item (item.id)}
          <button class:chosen={selected?.id === item.id} class="conversation" onclick={() => openConversation(item)}>
            <span class="avatar">{(item.customerName || item.waId || '?').slice(0,1).toUpperCase()}</span>
            <span class="conversation-copy"><strong>{item.customerName || item.waId}</strong><small>{item.lastMessagePreview || 'No messages'}</small><small>{time(item.lastMessageAt)}</small></span>
            {#if item.unreadCount}<span class="unread">{item.unreadCount}</span>{/if}
          </button>
        {/each}
        {/if}
      {/if}
    </aside>
    <main class="thread">
      {#if !selected}
        <div class="empty-thread"><span>✉</span><strong>Select a conversation</strong><p>Choose a customer on the left to view the message history.</p></div>
      {:else}
        <div class="thread-head"><button class="mobile-back" type="button" onclick={() => { selected = null; messages = []; }} aria-label="Back to conversations">← <span>Chats</span></button><div><strong>{selected.customerName || selected.waId}</strong><small>+{selected.waId}</small></div><span>{selected.assignedToName ? 'Assigned: '+selected.assignedToName : 'Unassigned'}</span></div>
        <div class="messages">
          {#each messages as message (message.id)}
            <div class="bubble-row" class:outbound={message.direction === 'outbound'}>
              <article class="bubble"><p>{String(message.content.text ?? message.content.caption ?? (message.type + ' message'))}</p><small>{time(message.messageAt)} · {message.status}</small></article>
            </div>
          {/each}
          {#if !messages.length}<p class="empty">No messages in this conversation.</p>{/if}
        </div>
        <form class="composer" onsubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
          <WhatsAppMediaLibrary recipient={selected.waId} onSent={() => { void refreshSelectedMessages(); void loadInbox(); }} />
          <input bind:value={draft} maxlength="4096" placeholder="Write a WhatsApp message…" />
          <button type="submit" disabled={sending || !draft.trim()}>{sending ? 'Sending…' : 'Send'}</button>
        </form>
      {/if}
    </main>
  </div>
  <p class="footnote">Free-form replies are subject to WhatsApp's customer-service window. Outside that window, use an approved message template. Saved media and direct attachments are available through the media library. Free-form and media replies are subject to WhatsApp messaging rules.</p>
</section>

<style>
  .wa-page{padding:clamp(16px,3vw,30px);color:var(--text,#17211b);min-height:100%;box-sizing:border-box;}.wa-header{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:20px}.header-actions{display:flex;align-items:center;gap:8px;flex:0 0 auto}.notification-toggle{border:1px solid #d9e5d8;border-radius:9px;background:#f4f8f2;color:#315238;padding:10px 12px;font-weight:650;font-size:12px;cursor:pointer}.notification-toggle:disabled{opacity:.6;cursor:wait}.eyebrow{font-size:11px;letter-spacing:.12em;color:#687b65;font-weight:700;margin:0 0 6px}.wa-header h1{font-size:26px;margin:0}.sub{color:#718071;margin:6px 0 0;font-size:13px}.refresh,.composer button{border:0;border-radius:9px;background:#344b35;color:white;padding:10px 16px;font-weight:650;cursor:pointer}.workspace{display:grid;grid-template-columns:minmax(260px,340px) minmax(0,1fr);height:calc(100dvh - 220px);min-height:500px;max-height:900px;border:1px solid #dfe6dd;border-radius:14px;overflow:hidden;background:#fff}.conversation-list{border-right:1px solid #e3e9e1;overflow:auto}.list-title,.thread-head{padding:15px 17px;border-bottom:1px solid #e8ede7;display:flex;justify-content:space-between;align-items:center}.list-title span{color:#728071;font-size:12px}.list-tools{padding:11px 12px;border-bottom:1px solid #edf0eb;display:grid;gap:9px}.conversation-search{width:100%;box-sizing:border-box;border:1px solid #dfe6dd;border-radius:9px;padding:10px 11px;font:inherit;font-size:12px}.filter-tabs{display:flex;gap:6px}.filter-tabs button{border:1px solid #e2e8df;background:#fff;color:#687667;border-radius:20px;padding:5px 11px;font-size:11px;cursor:pointer}.filter-tabs button.active{background:#eaf2e7;border-color:#d3e2cf;color:#315238;font-weight:700}.conversation{width:100%;display:flex;align-items:center;gap:11px;text-align:left;padding:13px;border:0;border-bottom:1px solid #f0f2ef;background:white;cursor:pointer;color:inherit}.conversation.chosen{background:#f0f5ed}.avatar{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:#e6eddf;color:#344b35;font-weight:700;flex:none}.conversation-copy{display:grid;gap:4px;min-width:0;flex:1}.conversation-copy strong,.thread-head strong{font-size:13px}.conversation-copy small,.thread-head small{font-size:11px;color:#778276;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.unread{background:#3e6844;color:white;border-radius:20px;padding:2px 7px;font-size:11px}.thread{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden}.thread-head{align-items:center}.thread-head div{display:grid;gap:4px}.thread-head>span{font-size:11px;color:#758171}.messages{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:22px;background:#f6f8f4}.bubble-row{display:flex;margin:8px 0}.bubble-row.outbound{justify-content:flex-end}.bubble{max-width:min(78%,520px);background:white;border:1px solid #e3e9e1;border-radius:12px 12px 12px 3px;padding:10px 12px;box-shadow:0 1px 2px #1a2a1a0a}.outbound .bubble{background:#e8f3e5;border-color:#d9e9d5;border-radius:12px 12px 3px 12px}.bubble p{margin:0 0 7px;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}.bubble small{font-size:10px;color:#758171}.composer{display:flex;flex:0 0 auto;gap:9px;padding:14px;border-top:1px solid #e5eae3;background:#fff;position:sticky;bottom:0;z-index:2}.composer input{min-width:0;flex:1;border:1px solid #d9e1d6;border-radius:9px;padding:11px 12px;font:inherit}.composer button:disabled,.refresh:disabled{opacity:.55;cursor:default}.empty{padding:18px;color:#788477;font-size:13px}.empty-thread{margin:auto;text-align:center;color:#718071}.empty-thread span{font-size:30px}.empty-thread strong{display:block;color:#26382a;margin-top:10px}.empty-thread p{font-size:13px}.alert{padding:10px 13px;border-radius:9px;margin:10px 0;font-size:13px}.error{background:#fff0ed;color:#9b3024}.success{background:#edf7eb;color:#315f35}.footnote{font-size:11px;color:#7b8678;margin-top:12px}@media(max-width:760px){:global(.page-content:has(.wa-page)){min-height:0!important;height:auto!important;flex:1 1 0!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;overscroll-behavior:none!important;padding:6px 10px 0!important}.wa-page{height:100%;min-height:0;max-height:100%;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;overscroll-behavior:none;padding:0}.wa-header{flex:0 0 auto;display:flex;flex-direction:column;align-items:stretch;gap:5px;margin:0 0 6px}.wa-header>div:first-child{min-width:0}.eyebrow{display:none}.wa-header h1{font-size:16px;line-height:1.15;white-space:nowrap}.sub{display:none}.header-actions{display:flex;flex-direction:row;align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:4px}.header-actions button{font-size:9px;padding:5px 7px;border-radius:7px;white-space:nowrap}.alert{flex:0 0 auto;max-height:34px;overflow:auto;padding:5px 8px;margin:3px 0;font-size:10px;line-height:1.2}.workspace{display:flex;flex:1 1 0;flex-direction:column;width:100%;min-height:0;height:auto;max-height:none;box-sizing:border-box;overflow:hidden}.conversation-list{height:100%;max-height:none;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;border:0}.workspace.mobile-thread-open .conversation-list{display:none}.thread{display:none;flex:1 1 0;min-height:0;height:auto;overflow:hidden}.workspace.mobile-thread-open .thread{display:flex}.thread-head{flex:0 0 auto;gap:8px;padding:10px 12px}.mobile-back{display:inline-flex;align-items:center;gap:4px;flex:none;border:0;background:#edf3e9;color:#344b35;border-radius:8px;padding:8px 10px;font:inherit;font-size:12px;font-weight:700}.thread-head>span{font-size:10px}.messages{flex:1 1 0;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:12px}.composer{display:flex!important;position:fixed!important;left:10px;right:10px;bottom:calc(88px + env(safe-area-inset-bottom))!important;box-sizing:border-box;width:auto;min-height:58px;gap:7px;padding:8px 9px;border:1px solid #dfe6dd;border-radius:12px;background:#fff;z-index:1000;box-shadow:0 3px 18px #1a2a1a24}.composer input{display:block;min-width:0;flex:1 1 auto;font-size:16px;padding:10px 11px}.composer button{display:block;flex:0 0 auto;padding:10px 14px}.messages{padding-bottom:82px}.footnote{display:none}}@media(min-width:761px){.mobile-back{display:none}}
</style>
