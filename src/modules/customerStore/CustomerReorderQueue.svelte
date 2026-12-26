<script lang="ts">
  import RecordPager from '../shared/RecordPager.svelte';
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';

  type Item={productId:string;sku:string;name:string;quantity:number;unitPrice:number;lineTotal:number};
  type Order={id:string;customerId:string;customerName:string;customerMobile:string;items:Item[];total:number;deliveryAddress:string;status:string;createdAt:string;staffNote:string;paymentStatus?:string;orderType?:string;source?:string;paymentPreference?:string;deliveryName?:string};
  let orders=$state<Order[]>([]);
  let selectedId=$state('');
  let notes=$state<Record<string,string>>({});
  let loading=$state(true);
  let nextCursor=$state<string|null>(null);
  let savingId=$state('');
  let error=$state('');
  let notice=$state('');
  let filter=$state('open');
  let query=$state('');
  let page=$state(1);
  let mobileDetail=$state(false);
  const pageSize=12;
  function showOrder(id:string){selectedId=id;mobileDetail=true;}
  function changeFilter(){page=1;mobileDetail=false;}
  function changeSearch(){page=1;mobileDetail=false;}
  const selected=$derived(orders.find(o=>o.id===selectedId)??null);
  const visible=$derived(orders.filter(o=>(filter==='all'||(filter==='open'&&['pending_review','contact_customer'].includes(o.status))||(filter==='accepted'&&['accepted','ready_for_fulfilment'].includes(o.status))||(filter==='closed'&&o.status==='rejected'))&&(!query.trim()||[o.id,o.customerName,o.customerMobile,...o.items.map(item=>`${item.sku} ${item.name}`)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))));
  const currentPage=$derived(Math.min(page,Math.max(1,Math.ceil(visible.length/pageSize))));
  const pageOrders=$derived(visible.slice((currentPage-1)*pageSize,currentPage*pageSize));
  const fmt=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n);
  const date=(s:string)=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'Time unavailable';
  async function load(more=false) {
    if(more&&(!nextCursor||loading))return;
    loading=true;error='';
    try {
      if(!functions) throw new Error('Cloud Functions are not configured.');
      const call=httpsCallable(functions,'manageCustomerReorderQueue');
      const result=await call({action:'list',...(more&&nextCursor?{cursor:nextCursor}:{})});
      const data=result.data as {orders:Order[];nextCursor?:string|null};
      const incoming=(data.orders??[]).filter(o=>o.orderType!=='paid_online_order');
      orders=more?[...orders,...incoming.filter(o=>!orders.some(existing=>existing.id===o.id))]:incoming;
      nextCursor=data.nextCursor??null;
      if(!orders.some(o=>o.id===selectedId)) selectedId=visible[0]?.id??orders[0]?.id??'';
    } catch(e) {error=e instanceof Error?e.message:'Unable to load customer reorder requests.';}
    finally {loading=false;}
  }
  async function updateStatus(order:Order,status:string) {
    if(!functions||savingId) return;
    savingId=order.id;error='';notice='';
    try {
      const call=httpsCallable(functions,'manageCustomerReorderQueue');
      await call({action:'updateStatus',orderId:order.id,status,staffNote:notes[order.id]??order.staffNote??''});
      notice=`Request ${order.id} updated to ${status.replaceAll('_',' ')}.`;
      await load();
    } catch(e) {error=e instanceof Error?e.message:'Unable to update request.';}
    finally {savingId='';}
  }
  $effect(()=>{if(!selectedId&&visible.length)selectedId=visible[0].id;});
  void load();
</script>

<svelte:head><title>Customer Reorders · WELLWITH OS</title></svelte:head>
<header class="queue-header"><div><p class="eyebrow">ONLINE STORE</p><h1>Customer Reorder Queue</h1><p class="muted">Review requests before billing and fulfilment.</p></div><button class="secondary" onclick={()=>void load()} disabled={loading}>↻ Refresh</button></header>
{#if error}<div class="alert error">{error}</div>{/if}{#if notice}<div class="alert success">{notice}</div>{/if}
<div class="queue-stats">
 <div><span>Loaded requests</span><strong>{orders.length}</strong></div>
 <div><span>Awaiting review</span><strong>{orders.filter(o=>o.status==='pending_review').length}</strong></div>
 <div><span>Accepted</span><strong>{orders.filter(o=>o.status==='accepted').length}</strong></div>
 <div><span>Ready for fulfilment</span><strong>{orders.filter(o=>o.status==='ready_for_fulfilment').length}</strong></div>
</div>
<div class="queue-layout" class:detail-active={mobileDetail&&!!selected}>
 <section class="list-panel">
  <div class="list-head"><h2>Requests <small>{visible.length}</small></h2><select bind:value={filter} onchange={changeFilter} aria-label="Filter reorder requests"><option value="open">Needs attention</option><option value="accepted">Accepted / Fulfilment</option><option value="closed">Rejected</option><option value="all">All requests</option></select></div><input class="request-search" aria-label="Search reorder requests" placeholder="Search name, mobile, product…" bind:value={query} oninput={changeSearch}/>
  {#if loading&&!orders.length}<p class="muted">Loading requests…</p>{:else if visible.length===0}<p class="empty">No requests in this view.</p>{:else}
   <RecordPager page={currentPage} {pageSize} total={visible.length} onPage={(next)=>page=next} label="requests"/>
   {#each pageOrders as order (order.id)}
    <button class:chosen={selectedId===order.id} class="order-row" onclick={()=>showOrder(order.id)}>
     <span class="row-top"><strong>{order.customerName||'Customer'}</strong><small>{date(order.createdAt)}</small></span>
     <span class="row-bottom"><span>{order.items.length} product line(s) · {order.customerMobile}</span><b>{fmt(order.total)}</b></span>
     {#if order.orderType==='paid_online_order'}<span class="status paid-status">PAID · RAZORPAY</span>{/if}
     {#if order.source==='whatsapp_staff'}<span class="status whatsapp-status">WHATSAPP</span>{/if}<span class="status">{order.status.replaceAll('_',' ')}</span>
    </button>
   {/each}
   <RecordPager page={currentPage} {pageSize} total={visible.length} onPage={(next)=>page=next} label="requests"/>
  {/if}
  {#if nextCursor}<button class="secondary load-more" onclick={()=>void load(true)} disabled={loading}>{loading?'Loading…':'Load earlier requests'}</button>{/if}
 </section>
 <section class="detail-panel">
  <button type="button" class="mobile-back" onclick={()=>mobileDetail=false} disabled={!!savingId}>‹ Back to requests</button>
  {#if !selected}<div class="empty">Select a request to review its details.</div>{:else}
   <div class="detail-head"><div><p class="eyebrow">REQUEST DETAILS</p><h2>{selected.customerName||'Customer reorder'}</h2><p class="muted">{selected.customerMobile} · {date(selected.createdAt)}</p></div><div class="detail-badges">{#if selected.orderType==='paid_online_order'}<span class="status paid-status">PAYMENT RECEIVED · RAZORPAY</span>{:else}<span class="status" class:whatsapp-status={selected.source==='whatsapp_staff'}>{selected.source==='whatsapp_staff'?'WHATSAPP REQUEST':'REORDER REQUEST'}</span>{/if}<span class="status">{selected.status.replaceAll('_',' ')}</span></div></div>
   {#if selected.orderType==='paid_online_order'}<div class="payment-notice"><strong>Payment received: {fmt(selected.total)}</strong><p>Customer has already paid through Razorpay. Check stock before accepting. If you reject this order, the payment is <strong>not refunded automatically</strong>; process any approved refund separately in Razorpay.</p></div>{/if}
   {#if selected.source==='whatsapp_staff'}<div class="request-notice"><strong>{selected.paymentPreference==='prepaid'?'Prepaid preferred':selected.paymentPreference==='cod'?'COD preferred':'Payment method needs review'}</strong><p>Payment has not been collected. Review the request and continue through the existing billing workflow.</p></div>{/if}
   <h3>Items requested</h3>
   <div class="items">{#each selected.items as item}<div class="item"><div><strong>{item.name}</strong><small>{item.sku} · {fmt(item.unitPrice)} × {item.quantity}</small></div><b>{fmt(item.lineTotal)}</b></div>{/each}</div>
   <div class="total"><span>{selected.source==='whatsapp_staff'?'Server-verified request total':"Customer’s estimated total"}</span><strong>{fmt(selected.total)}</strong></div>
   <h3>Delivery address</h3><p class="address">{#if selected.deliveryName}<strong>{selected.deliveryName}</strong><br/>{/if}{selected.deliveryAddress}</p>
   <label>Internal staff note<textarea rows="3" bind:value={notes[selected.id]} placeholder="Call customer, confirm availability, delivery details…"></textarea></label>
   <div class="actions">
    <button class="secondary" onclick={()=>void updateStatus(selected,'contact_customer')} disabled={!!savingId}>Contact customer</button>
    <button class="secondary reject-action" onclick={()=>void updateStatus(selected,'rejected')} disabled={!!savingId}>Reject{selected.orderType==='paid_online_order'?' · refund separately':''}</button>
    {#if !['accepted','ready_for_fulfilment'].includes(selected.status)}
     <button class="primary" onclick={()=>void updateStatus(selected,'accepted')} disabled={!!savingId}>{savingId===selected.id?'Saving…':'Accept request'}</button>
    {/if}
    {#if selected.status==='accepted'}
     <button class="primary" onclick={()=>void updateStatus(selected,'ready_for_fulfilment')} disabled={!!savingId}>Mark ready for fulfilment</button>
    {/if}
   </div>
   <p class="footnote">Status updates only. This queue does not create a sales invoice, reserve stock, deduct inventory, or automatically refund payments. Complete any approved Razorpay refund separately, then handle billing and fulfilment through the existing WELLWITH OS workflow.</p>
  {/if}
 </section>
</div>
<style>
 .queue-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:18px 0}.queue-stats>div{background:#fff;border:1px solid #e7e9e0;border-radius:10px;padding:14px}.queue-stats span,.queue-stats strong{display:block}.queue-stats span{font-size:12px;color:#788071}.queue-stats strong{font-size:24px;margin-top:5px;color:#344326}
 .queue-layout{display:grid;grid-template-columns:minmax(280px, .85fr) minmax(0,1.5fr);gap:16px;align-items:start}.list-panel,.detail-panel{background:#fff;border:1px solid #e7e9e0;border-radius:12px;padding:16px;min-width:0}.list-head{display:flex;align-items:center;justify-content:space-between;gap:8px}.list-head h2{font-size:17px}.list-head select{border:1px solid #dfe2d8;border-radius:7px;padding:8px;background:white;max-width:155px}
 .order-row{display:block;width:100%;text-align:left;background:#fff;border:1px solid #eceee8;border-radius:9px;padding:12px;margin-top:9px;color:#273426}.order-row.chosen{border-color:#78896b;background:#f7f8f2}.row-top,.row-bottom{display:flex;justify-content:space-between;gap:8px;align-items:center}.row-top small,.row-bottom span{font-size:11px;color:#788071}.row-bottom{margin-top:8px;font-size:12px}.status{display:inline-block;margin-top:8px;padding:4px 8px;border-radius:20px;background:#f0f1eb;color:#536049;font-size:10px;text-transform:capitalize;font-weight:700}
 .detail-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;border-bottom:1px solid #edf0e9;padding-bottom:12px}.detail-head h2{margin-bottom:4px}.detail-head .status{white-space:nowrap}.detail-badges{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}.paid-status{background:#e8f1df;color:#315b27;border:1px solid #cbdcbd}.payment-notice{margin:14px 0;padding:12px 14px;border:1px solid #e5c98a;background:#fff9e9;border-radius:8px;color:#58451c;font-size:12px;line-height:1.5}.payment-notice p{margin:5px 0 0}.reject-action{border:1px solid #d8b5ae}.detail-panel h3{font-size:13px;margin:18px 0 8px}.items{border:1px solid #edf0e9;border-radius:8px;padding:0 12px}.item{display:flex;justify-content:space-between;gap:10px;padding:11px 0;border-bottom:1px solid #f0f1ed;font-size:12px}.item:last-child{border:0}.item small{display:block;color:#7d8576;font-size:11px;margin-top:4px}.total{display:flex;justify-content:space-between;padding:14px 0;font-size:13px}.total strong{font-size:18px}.address{background:#f7f8f4;border-radius:8px;padding:12px;font-size:13px;white-space:pre-wrap}.detail-panel label{display:block;font-size:12px;font-weight:700}.detail-panel textarea{width:100%;margin-top:7px;padding:10px;border:1px solid #dfe2d8;border-radius:8px;font:inherit;resize:vertical}
 .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.actions button{border-radius:7px;padding:10px 13px;font-weight:700;font-size:12px}.secondary{background:#edf0e8;color:#344326}.primary{background:#344326;color:#fff}.actions button:disabled{opacity:.5}.footnote{font-size:11px;color:#7d8576;margin:14px 0 0;line-height:1.5}.empty{padding:30px 12px;text-align:center;color:#818979;font-size:13px}.alert{padding:11px 14px;border-radius:8px;margin:12px 0;font-size:13px}.error{background:#fcebea;color:#9b302b}.success{background:#edf4e9;color:#385a32}
 @media(max-width:800px){.queue-layout{grid-template-columns:1fr}.queue-stats{grid-template-columns:repeat(2,1fr)}}
.whatsapp-status{background:#e4f4e8;color:#225c37}.request-notice{margin:14px 0;padding:12px;background:#f0f6f0;border:1px solid #d8e7d8;border-radius:8px;font-size:12px;color:#315238}.request-notice p{margin:4px 0 0}.load-more{min-height:40px;width:100%;margin-top:14px;border-radius:8px;border:1px solid #dbe5d8;cursor:pointer}
.queue-header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}.queue-header h1{margin:0;font:800 27px Manrope,sans-serif;color:#26392e;letter-spacing:-.04em}.queue-header .muted{font-size:11px;margin-top:4px}.queue-header button{border:1px solid #dfe7df;border-radius:10px;min-height:42px;padding:8px 12px;font-size:12px;white-space:nowrap}.queue-stats{gap:8px;margin:10px 0 12px}.queue-stats>div{border:1px solid #e0e9e0;border-radius:13px;padding:10px;min-width:0}.queue-stats span{font-size:11px}.queue-stats strong{font-size:20px;margin-top:3px;font-variant-numeric:tabular-nums}.list-panel,.detail-panel{padding:12px;border-radius:14px}.list-head h2{margin:0;min-width:0;font-size:15px}.list-head small{font-size:11px;color:#617268;margin-left:3px}.list-head select{min-height:42px;font-size:12px}.request-search{box-sizing:border-box;width:100%;min-height:44px;border:1px solid #dfe7df;border-radius:10px;padding:9px 11px;font:inherit;font-size:14px;margin:9px 0 0}.order-row{padding:10px;margin:5px 0;border-radius:11px;min-width:0}.row-top strong{overflow-wrap:anywhere;min-width:0}.row-top small{flex:0 1 auto;text-align:right;max-width:45%}.row-bottom span{min-width:0;overflow-wrap:anywhere}.row-bottom b{white-space:nowrap}.detail-head>div{min-width:0}.detail-head{flex-wrap:wrap}.detail-head h2{margin:0 0 4px;font-size:19px;overflow-wrap:anywhere}.detail-badges{justify-content:flex-start}.actions button{min-height:44px}.mobile-back{display:none}.footnote{color:#617268}.address{overflow-wrap:anywhere}.item>div{min-width:0;overflow-wrap:anywhere}
@media(max-width:950px){.queue-layout{grid-template-columns:minmax(0,1fr)}.queue-layout:not(.detail-active) .detail-panel,.queue-layout.detail-active .list-panel{display:none}.queue-header h1{font-size:22px}.mobile-back{display:inline-flex;align-items:center;background:#edf4ef;border:1px solid #dce7df;color:#315d45;border-radius:9px;padding:8px 11px;font-size:12px;font-weight:700;margin-bottom:12px;min-height:42px}.queue-stats{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media(max-width:650px){.queue-header{flex-wrap:wrap;gap:7px}.queue-header h1{font-size:21px}.queue-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.queue-stats>div{padding:8px}.queue-stats strong{font-size:18px}.list-panel,.detail-panel{padding:10px}.detail-panel textarea,.request-search{font-size:16px}}
</style>
