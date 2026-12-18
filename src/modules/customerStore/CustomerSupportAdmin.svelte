<script lang="ts">
  import { onMount } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';
  type Message={id:string;authorType:string;authorName:string;message:string;createdAt:string};
  type Ticket={id:string;ticketNumber:string;customerId:string;customerName:string;customerMobile:string;category:string;subject:string;status:string;createdAt:string;updatedAt:string;messages?:Message[]};
  const statuses=[{value:'open',label:'Open'},{value:'in_progress',label:'In progress'},{value:'waiting_customer',label:'Waiting for customer'},{value:'resolved',label:'Resolved'},{value:'closed',label:'Closed'}];
  let tickets=$state<Ticket[]>([]);let selectedId=$state('');let messages=$state<Message[]>([]);let reply=$state('');let filter=$state('all');let busy=$state(false);let loading=$state(true);let error=$state('');let notice=$state('');
  const selected=$derived(tickets.find(t=>t.id===selectedId)??null);
  const visible=$derived(filter==='all'?tickets:tickets.filter(t=>t.status===filter));
  onMount(()=>{void loadTickets();});
  async function call(data:Record<string,unknown>){if(!functions)throw new Error('Firebase Functions is unavailable.');return (await httpsCallable(functions,'manageCustomerSupportTickets')(data)).data as any;}
  async function loadTickets(){loading=true;error='';try{const data=await call({action:'list'});tickets=data.tickets??[];if(selectedId&&!tickets.some(t=>t.id===selectedId)){selectedId='';messages=[];}}catch(e){error=e instanceof Error?e.message:'Unable to load tickets.';}finally{loading=false;}}
  async function selectTicket(ticket:Ticket){selectedId=ticket.id;reply='';error='';try{const data=await call({action:'messages',ticketId:ticket.id});messages=data.messages??[];}catch(e){error=e instanceof Error?e.message:'Unable to load conversation.';}}
  async function sendReply(){if(!selected||!reply.trim())return;busy=true;error='';notice='';try{await call({action:'reply',ticketId:selected.id,message:reply.trim()});reply='';await refreshSelected();notice='Reply sent to customer.';}catch(e){error=e instanceof Error?e.message:'Unable to send reply.';}finally{busy=false;}}
  async function updateStatus(status:string){if(!selected)return;busy=true;error='';try{await call({action:'status',ticketId:selected.id,status});await loadTickets();await refreshSelected();notice='Ticket status updated.';}catch(e){error=e instanceof Error?e.message:'Unable to update status.';}finally{busy=false;}}
  async function refreshSelected(){if(!selectedId)return;const data=await call({action:'messages',ticketId:selectedId});messages=data.messages??[];}
  function date(value:string){return value?new Date(value).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'—';}
</script>
<svelte:head><title>Customer Support Tickets · WELLWITH OS</title></svelte:head>
<section class="admin-support">
 <header class="page-head"><div><p class="eyebrow">CUSTOMER EXPERIENCE</p><h1>Customer Support</h1><p>Review customer requests, reply in the ticket thread and track resolution.</p></div><button class="refresh" onclick={()=>void loadTickets()} disabled={loading}>↻ Refresh</button></header>
 {#if error}<div class="feedback error">{error}</div>{/if}{#if notice}<div class="feedback success">{notice}</div>{/if}
 <div class="workspace">
  <aside class="queue">
   <div class="queue-head"><h2>Ticket queue</h2><span>{tickets.length} total</span></div>
   <select bind:value={filter} aria-label="Filter tickets"><option value="all">All tickets</option>{#each statuses as s}<option value={s.value}>{s.label}</option>{/each}</select>
   {#if loading}<p class="empty">Loading tickets…</p>{:else if visible.length===0}<p class="empty">No tickets in this view.</p>{:else}
    <div class="queue-items">{#each visible as ticket}
     <button class:chosen={selectedId===ticket.id} class="queue-item" onclick={()=>void selectTicket(ticket)}>
      <div class="queue-line"><strong>{ticket.ticketNumber}</strong><span class="status">{statuses.find(s=>s.value===ticket.status)?.label??ticket.status}</span></div>
      <b>{ticket.subject}</b><small>{ticket.customerName} · +91 {ticket.customerMobile}</small><small>{ticket.category} · {date(ticket.updatedAt)}</small>
     </button>
    {/each}</div>
   {/if}
  </aside>
  <section class="thread">
   {#if selected}
    <div class="thread-head"><div><p class="eyebrow">{selected.ticketNumber} · {selected.category}</p><h2>{selected.subject}</h2><p>{selected.customerName} · +91 {selected.customerMobile}</p></div><label>Status<select value={selected.status} onchange={(e)=>void updateStatus(e.currentTarget.value)} disabled={busy}>{#each statuses as s}<option value={s.value}>{s.label}</option>{/each}</select></label></div>
    <div class="messages">{#each messages as item}<article class:staff={item.authorType==='staff'} class="message"><div class="meta"><strong>{item.authorType==='staff'?item.authorName:selected.customerName}</strong><time>{date(item.createdAt)}</time></div><p>{item.message}</p></article>{/each}</div>
    {#if !['resolved','closed'].includes(selected.status)}
     <div class="reply-box"><textarea bind:value={reply} rows="3" maxlength="2000" placeholder="Write a response to the customer…"></textarea><button class="primary" onclick={sendReply} disabled={busy||!reply.trim()}>{busy?'Sending…':'Send response'}</button></div>
    {:else}<p class="closed-note">This ticket is {selected.status}. Change the status to reopen the conversation.</p>{/if}
   {:else}<div class="empty-thread"><div>▤</div><h2>Select a ticket</h2><p>Choose a customer request from the queue to view and respond.</p></div>{/if}
  </section>
 </div>
</section>
<style>
 .admin-support{padding:26px 0 40px;color:#263426}.page-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:22px}.eyebrow{font-size:10px;letter-spacing:1.8px;color:#9b8750;font-weight:850;margin:0 0 8px}.page-head h1{font-size:clamp(28px,4vw,40px);letter-spacing:-1.3px;margin:0 0 8px}.page-head p:not(.eyebrow){color:#6e7768;margin:0}.refresh{border:1px solid #dfe4d8;border-radius:10px;background:#fff;color:#344326;padding:10px 14px;font-weight:750}.workspace{display:grid;grid-template-columns:minmax(280px,370px) minmax(0,1fr);gap:16px;min-height:560px}.queue,.thread{background:#fff;border:1px solid #e5e8de;border-radius:15px;padding:16px;min-width:0}.queue-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.queue-head h2,.thread-head h2{font-size:18px;margin:0}.queue-head span{font-size:11px;color:#7b8573}.queue select,.thread select,.reply-box textarea{width:100%;border:1px solid #dfe4d8;border-radius:9px;background:#fff;padding:10px;color:#263426;font:inherit;font-size:12px}.queue-items{display:grid;gap:8px;margin-top:12px;max-height:650px;overflow:auto}.queue-item{display:grid;gap:6px;text-align:left;background:#fff;border:1px solid #e7eae1;border-radius:10px;padding:12px;cursor:pointer;color:#344326}.queue-item.chosen{background:#f4f7ef;border-color:#7c8d65}.queue-line{display:flex;justify-content:space-between;gap:8px}.queue-item b{font-size:13px}.queue-item small{font-size:10px;color:#818a78}.status{font-size:10px;background:#eff2e9;color:#61724e;padding:4px 7px;border-radius:20px;white-space:nowrap}.thread{display:flex;flex-direction:column}.thread-head{display:flex;justify-content:space-between;gap:16px;border-bottom:1px solid #edf0e9;padding-bottom:14px}.thread-head p{font-size:11px;color:#818a78;margin:6px 0 0}.thread-head label{font-size:10px;color:#68735f;min-width:145px}.thread-head select{display:block;margin-top:6px}.messages{display:grid;align-content:start;gap:12px;padding:16px 0;flex:1;max-height:480px;overflow:auto}.message{max-width:88%;background:#f5f6f1;border:1px solid #e9ece3;border-radius:12px;padding:12px}.message.staff{margin-left:auto;background:#edf2e8;border-color:#dfe8d5}.meta{display:flex;justify-content:space-between;gap:12px;font-size:10px;color:#65715b}.message p{white-space:pre-wrap;font-size:13px;line-height:1.55;color:#35422f;margin:7px 0 0}.reply-box{border-top:1px solid #edf0e9;padding-top:14px;display:grid;gap:9px}.reply-box textarea{resize:vertical}.primary{background:#344326;color:#fff;border:0;border-radius:9px;padding:12px 16px;font-weight:800;cursor:pointer}.primary:disabled{opacity:.5}.empty,.empty-thread{color:#818a78;text-align:center;padding:28px 10px;font-size:13px}.empty-thread{margin:auto}.empty-thread h2{color:#344326}.empty-thread p{font-size:12px}.closed-note{background:#f4f5ef;color:#66715d;padding:12px;border-radius:9px;font-size:12px}.feedback{padding:11px 13px;border-radius:9px;margin-bottom:14px;font-size:12px}.feedback.error{background:#fff0ed;color:#a34435}.feedback.success{background:#edf4e9;color:#426034}@media(max-width:850px){.workspace{grid-template-columns:1fr}.queue-items{max-height:300px}.thread{min-height:430px}}@media(max-width:600px){.admin-support{padding:18px 0 30px}.thread-head{flex-direction:column}.thread-head label{max-width:220px}}
</style>
