<script lang="ts">
  import { onMount } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';

  type Message = { id:string; authorType:string; authorName:string; message:string; createdAt:string };
  type Ticket = { id:string; ticketNumber:string; category:string; subject:string; status:string; createdAt:string; updatedAt:string; messages:Message[] };
  const categories = ['Order & delivery','Payment & refund','Product enquiry','Account & login','Other'];
  let tickets = $state<Ticket[]>([]);
  let {initialTicketId=''}:{initialTicketId?:string}=$props();
  let selectedId = $state('');
  let category = $state('Order & delivery');
  let subject = $state('');
  let message = $state('');
  let reply = $state('');
  let busy = $state(false);
  let loading = $state(true);
  let error = $state('');
  let notice = $state('');
  const selected = $derived(tickets.find(ticket=>ticket.id===selectedId) ?? null);
  const closed = (status:string) => ['resolved','closed'].includes(status);
  const statusLabels:Record<string,string> = {open:'Open',in_progress:'In progress',waiting_customer:'Waiting for you',resolved:'Resolved',closed:'Closed'};
  const statusLabel = (status:string) => statusLabels[status] ?? status;

  onMount(()=>{ void loadTickets(); });
  async function loadTickets() {
    if(!functions) { error='Support is temporarily unavailable. Please try again later.'; loading=false; return; }
    loading=true; error='';
    try {
      const result=await httpsCallable(functions,'getCustomerSupportTickets')({});
      const data=result.data as {tickets:Ticket[]};
      tickets=data.tickets??[];
      if(selectedId && !tickets.some(t=>t.id===selectedId)) selectedId='';
      if(initialTicketId&&tickets.some(t=>t.id===initialTicketId)&&!selectedId)selectedId=initialTicketId;
    } catch(e) { error=e instanceof Error?e.message:'Unable to load your tickets.'; }
    finally { loading=false; }
  }
  async function createTicket() {
    if(!functions) return;
    error='';notice='';
    if(subject.trim().length<4 || message.trim().length<10) {error='Enter a subject and describe the issue in at least 10 characters.';return;}
    busy=true;
    try {
      const result=await httpsCallable(functions,'createCustomerSupportTicket')({category,subject:subject.trim(),message:message.trim()});
      const data=result.data as {ticket:{id:string}};
      subject='';message='';
      await loadTickets();
      selectedId=data.ticket.id;
      notice='Your support ticket has been submitted.';
    } catch(e) {error=e instanceof Error?e.message:'Unable to submit your ticket.';}
    finally {busy=false;}
  }
  async function sendReply() {
    if(!functions || !selected || !reply.trim()) return;
    busy=true;error='';notice='';
    try {
      await httpsCallable(functions,'replyCustomerSupportTicket')({ticketId:selected.id,message:reply.trim()});
      reply='';
      await loadTickets();
      notice='Your reply has been sent.';
    } catch(e) {error=e instanceof Error?e.message:'Unable to send your reply.';}
    finally {busy=false;}
  }
  function date(value:string) { return value ? new Date(value).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}) : 'Just now'; }
</script>

<section class="support-page">
  <div class="support-heading"><div><h1>My support tickets</h1><p>Raise a request or follow your existing tickets.</p></div><button class="refresh" onclick={()=>void loadTickets()} disabled={loading}>↻ Refresh</button></div>
  {#if error}<div class="feedback error" role="alert">{error}</div>{/if}
  {#if notice}<div class="feedback success" role="status">{notice}</div>{/if}
  <div class="support-grid">
    <div class="ticket-review">
    <section class="ticket-card ticket-list">
      <div class="card-title"><span class="title-icon">▤</span><div><h2>Your tickets</h2><p>{tickets.length} support request(s)</p></div></div>
      {#if loading}<p class="empty">Loading your tickets…</p>
      {:else if tickets.length===0}<div class="empty"><strong>No tickets yet</strong><p>When you raise a support request, it will appear here.</p></div>
      {:else}
        <div class="ticket-items">{#each tickets as ticket}
          <button class:chosen={selectedId===ticket.id} class="ticket-item" aria-pressed={selectedId===ticket.id} onclick={()=>selectedId=ticket.id}>
            <span class="ticket-item-top"><strong>{ticket.ticketNumber}</strong><span class:closed={closed(ticket.status)} class="status">{statusLabel(ticket.status)}</span></span>
            <b>{ticket.subject}</b><small>{ticket.category} · Updated {date(ticket.updatedAt)}</small>
          </button>
        {/each}</div>
      {/if}
    </section>
  {#if selected}
    <section class="ticket-card conversation">
      <div class="conversation-head"><div><p class="eyebrow">{selected.ticketNumber}</p><h2>{selected.subject}</h2><small>{selected.category} · <span class="status-inline">{statusLabel(selected.status)}</span></small></div></div>
      <div class="messages">
        {#each selected.messages as item}
          <article class:mine={item.authorType==='customer'} class="message"><div class="message-meta"><strong>{item.authorType==='customer'?'You':'WELLWITH Support'}</strong><time>{date(item.createdAt)}</time></div><p>{item.message}</p></article>
        {/each}
      </div>
      {#if closed(selected.status)}
        <p class="closed-note">This ticket has been marked {statusLabel(selected.status).toLowerCase()}. Raise a new ticket if you need further help.</p>
      {:else}
        <div class="reply-row"><textarea aria-label="Write a reply" bind:value={reply} rows="2" maxlength="2000" placeholder="Write a reply…"></textarea><button class="primary" onclick={sendReply} disabled={busy||!reply.trim()}>{busy?'Sending…':'Send reply'}</button></div>
      {/if}
    </section>
  {/if}
    </div>
    <section class="ticket-card new-ticket">
      <div class="card-title"><span class="title-icon">＋</span><div><h2>Raise a new ticket</h2><p>Tell us how we can help.</p></div></div>
      <label>What do you need help with?<select bind:value={category}>{#each categories as item}<option value={item}>{item}</option>{/each}</select></label>
      <label>Subject<input bind:value={subject} maxlength="100" placeholder="Briefly describe your issue"/></label>
      <label>Message<textarea bind:value={message} maxlength="2000" rows="5" placeholder="Share the details so our team can help you faster…"></textarea></label>
      <button class="primary" onclick={createTicket} disabled={busy}>{busy?'Submitting…':'Submit ticket'}</button>
      <small class="hint">You can track our response and reply from this page.</small>
    </section>
  </div>
</section>

<style>
  .support-page{padding:26px 0 40px;color:#263426}.support-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:22px}.eyebrow{font-size:10px;letter-spacing:1.8px;color:#9b8750;font-weight:850;margin:0 0 8px}.support-heading h1{font-size:clamp(28px,4vw,40px);letter-spacing:-1.3px;margin:0 0 8px}.support-heading p:not(.eyebrow){color:#6e7768;line-height:1.55;margin:0;max-width:620px}.refresh{border:1px solid #dfe4d8;border-radius:10px;background:#fff;color:#344326;padding:10px 14px;font-weight:750}.support-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px}.ticket-card{background:#fff;border:1px solid #e5e8de;border-radius:16px;padding:20px;box-shadow:0 8px 24px #26342608}.card-title{display:flex;gap:12px;align-items:center;margin-bottom:20px}.title-icon{width:38px;height:38px;border-radius:12px;background:#edf1e8;color:#344326;display:grid;place-items:center;font-size:20px;font-weight:800}.card-title h2,.conversation h2{font-size:18px;margin:0 0 4px}.card-title p{font-size:12px;color:#858d7d;margin:0}.ticket-card label{display:grid;gap:7px;font-size:12px;font-weight:750;color:#45513e;margin-bottom:14px}.ticket-card input,.ticket-card select,.ticket-card textarea{width:100%;border:1px solid #dfe4d8;border-radius:9px;background:#fff;padding:11px 12px;color:#263426;font:inherit;font-size:13px;outline:none}.ticket-card textarea{resize:vertical;line-height:1.5}.ticket-card input:focus,.ticket-card select:focus,.ticket-card textarea:focus{border-color:#74865d;box-shadow:0 0 0 3px #74865d18}.primary{background:#344326;color:white;border:0;border-radius:9px;padding:12px 16px;font-weight:800;width:100%;cursor:pointer}.primary:disabled{opacity:.5;cursor:not-allowed}.hint{display:block;color:#8b9384;font-size:11px;margin-top:11px}.empty{padding:20px 8px;color:#788271;font-size:13px;text-align:center}.empty strong{color:#344326}.empty p{margin:7px 0 0}.ticket-items{display:grid;gap:9px;max-height:460px;overflow:auto}.ticket-item{display:grid;gap:7px;text-align:left;border:1px solid #e5e8de;background:#fff;border-radius:11px;padding:13px;cursor:pointer;color:#344326}.ticket-item.chosen{border-color:#7c8d65;background:#f7f9f3}.ticket-item-top{display:flex;justify-content:space-between;gap:8px;align-items:center}.ticket-item b{font-size:13px}.ticket-item small{font-size:11px;color:#858d7d}.status{font-size:10px;font-weight:800;border-radius:20px;padding:5px 8px;background:#f0f1e9;color:#66734f}.status.closed{background:#edf0ed;color:#66736a}.conversation{margin-top:18px}.conversation-head{border-bottom:1px solid #edf0e9;padding-bottom:14px}.conversation-head h2{margin-bottom:6px}.conversation-head small{font-size:11px;color:#818a78}.messages{display:grid;gap:12px;padding:16px 0;max-height:420px;overflow:auto}.message{max-width:85%;background:#f4f5ef;border:1px solid #e9ece3;border-radius:12px;padding:12px 14px}.message.mine{margin-left:auto;background:#edf2e8;border-color:#dfe8d5}.message-meta{display:flex;justify-content:space-between;gap:14px;font-size:10px;color:#65715b}.message p{white-space:pre-wrap;font-size:13px;line-height:1.55;color:#35422f;margin:7px 0 0}.reply-row{display:grid;grid-template-columns:1fr 150px;gap:10px;align-items:end;border-top:1px solid #edf0e9;padding-top:14px}.feedback{padding:11px 13px;border-radius:9px;margin-bottom:14px;font-size:12px}.feedback.error{background:#fff0ed;color:#a34435}.feedback.success{background:#edf4e9;color:#426034}.closed-note{color:#66715d;font-size:12px;background:#f4f5ef;padding:12px;border-radius:9px}@media(max-width:760px){.support-grid{grid-template-columns:1fr}.support-page{padding:18px 0 100px}.support-heading{align-items:center}.ticket-card{padding:16px}.reply-row{grid-template-columns:1fr}.reply-row .primary{width:100%}.message{max-width:94%}}

 .support-page{padding:20px 0 30px;color:#17342b}
 .eyebrow{color:#536f5b;letter-spacing:1.3px}
 .support-heading h1{font-size:clamp(27px,3.4vw,40px);line-height:1.1}
 .support-heading p:not(.eyebrow){font-size:14px;color:#53645c}
 .refresh,.ticket-card input,.ticket-card select,.ticket-card textarea{border-color:#dce7df;border-radius:12px;min-height:44px}
 .ticket-card input,.ticket-card select,.ticket-card textarea{font-size:16px}
 .ticket-card{min-width:0;border-color:#dce7df;border-radius:16px;box-shadow:0 8px 25px #183c2710}
 .title-icon{background:#e5f2ea;color:#17634b;flex:none}
 .card-title h2,.conversation h2{font-size:20px;color:#17342b;overflow-wrap:anywhere}
 .card-title p,.ticket-item small,.message-meta,.conversation-head small{color:#53645c;font-size:12px}
 .ticket-card label{font-size:13px;color:#17342b}
 .primary{min-height:46px;border-radius:12px;background:#17634b;font-size:14px}
 .ticket-item{min-width:0;overflow-wrap:anywhere;border-color:#dce7df;border-radius:12px}
 .ticket-item.chosen{border-color:#17634b;background:#e5f2ea}
 .message{background:#f5f8f4;border-color:#dce7df;overflow-wrap:anywhere}
 .message.mine{background:#e5f2ea;border-color:#c9e4d2}
 .message p{font-size:14px}
 .reply-row{grid-template-columns:minmax(0,1fr) 150px}
 @media(max-width:760px){.support-page{padding:14px 0 20px}.support-heading{align-items:flex-start;gap:8px}.support-heading p:not(.eyebrow){font-size:12px}.refresh{padding:8px 10px;white-space:nowrap;font-size:12px}.ticket-card{padding:15px}.reply-row{grid-template-columns:1fr}}

 .support-page{padding:7px 0 20px}
 .support-heading{align-items:center;gap:8px;margin-bottom:10px}
 .support-heading h1{font-size:clamp(23px,3vw,31px);line-height:1.2;margin:0 0 3px;letter-spacing:-.5px}
 .support-heading p:not(.eyebrow){font-size:12px;line-height:1.3}
 .refresh{min-height:44px;flex:none;padding:6px 10px}
 .support-grid{align-items:start;gap:10px}
 .ticket-review{min-width:0;display:grid;gap:8px}
 .ticket-card{min-width:0;padding:11px;border-radius:12px;box-shadow:none}
 .card-title{gap:8px;margin-bottom:8px}
 .title-icon{width:32px;height:32px;border-radius:9px}
 .card-title h2,.conversation h2{font-size:17px;line-height:1.2;margin:0 0 3px}
 .ticket-card label{gap:4px;margin:0 0 9px}
 .ticket-card input,.ticket-card select,.ticket-card textarea{min-height:44px;margin:0;padding:8px 10px}
 .ticket-items{gap:6px;max-height:380px;overflow:auto}
 .ticket-item{padding:9px;gap:3px;min-height:44px;border-radius:9px}
 .status{font-size:11px;line-height:1.2;white-space:normal;overflow-wrap:anywhere}
 .ticket-item-top>*{min-width:0;overflow-wrap:anywhere}
 .ticket-item small{font-size:11px;line-height:1.3}
 .empty{padding:8px 5px;margin:0}
 .conversation{margin:0}
 .conversation-head{padding-bottom:8px}
 .conversation-head .eyebrow{margin:0 0 3px;letter-spacing:.7px}
 .messages{gap:8px;padding:10px 0;max-height:340px}
 .message{padding:8px 10px}
 .message-meta{flex-wrap:wrap;gap:3px 9px;font-size:11px}
 .message p{margin-top:5px}
 .reply-row{padding-top:8px;gap:7px}
 .feedback{margin-bottom:8px;overflow-wrap:anywhere}
 .hint{margin-top:6px}
 @media(max-width:760px){.support-grid{grid-template-columns:minmax(0,1fr)}}
</style>
