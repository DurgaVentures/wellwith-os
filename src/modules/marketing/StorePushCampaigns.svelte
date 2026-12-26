<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {functions} from '../../services/firebase/client';
 type Campaign={id:string;title:string;body:string;state:string;customers:number;devices:number;accepted:number;failed:number;skipped:number;uncertain:number};
 let title=$state(''),body=$state(''),busy=$state(false),error=$state(''),review=$state<Campaign|null>(null),result=$state<Campaign|null>(null),history=$state<Campaign[]>([]);
 const call=(data:Record<string,unknown>)=>{if(!functions)throw new Error('Notifications unavailable.');return httpsCallable(functions,'manageCustomerStorePushCampaign',{timeout:120000})(data);};
 async function preview(){if(busy)return;busy=true;error='';review=null;result=null;try{const r=await call({action:'preview',title,body});const p=r.data as Campaign;if(!p.devices)error='No opted-in, registered devices are eligible.';else review=p;}catch(e){error=e instanceof Error?e.message:'Preview unavailable.';}finally{busy=false;}}
 async function send(){if(!review||busy)return;const selected=review,id=selected.id;busy=true;error='';try{result=(await call({action:'send',id,confirm:true})).data as Campaign;review=null;}catch(e){error='Send result not confirmed. Check status before creating another campaign.';result={...selected,state:'uncertain'};review=null;}finally{busy=false;}}
 async function status(){if(!result||busy)return;busy=true;error='';try{result=(await call({action:'status',id:result.id})).data as Campaign;}catch(e){error=e instanceof Error?e.message:'Status unavailable.';}finally{busy=false;}}
 async function loadHistory(){if(busy)return;busy=true;try{history=((await call({action:'history'})).data as {campaigns:Campaign[]}).campaigns??[];}catch(e){error=e instanceof Error?e.message:'History unavailable.';}finally{busy=false;}}
</script>
<section class="push-centre" aria-label="Customer push notifications">
 <header><div><small>ONLINE STORE</small><h2>Push notifications</h2><p>Send offers or reorder reminders to customers who opted in and have an active device.</p></div><span class="badge">FCM</span></header>
 <label>Title<input bind:value={title} maxlength="60" disabled={busy||!!review} placeholder="New offer from WELLWITH"/></label>
 <label>Message<textarea bind:value={body} maxlength="160" disabled={busy||!!review} placeholder="Enter your notification" rows="3"></textarea></label>
 <small>{body.length}/160 · Use general messages, not private customer or health information.</small>
 <div class="preview"><b>{title||'Notification title'}</b><p>{body||'Your message preview'}</p><small>WELLWITH Store</small></div>
 {#if error}<p class="error" role="alert">{error}</p>{/if}
 {#if review}<div class="review"><b>{review.customers} opted-in customers · {review.devices} devices</b><p>Review this audience and content before sending. Recipients who withdraw before send will be skipped.</p><button type="button" class="primary" disabled={busy} onclick={()=>void send()}>Confirm and send to {review.devices} devices</button><button type="button" disabled={busy} onclick={()=>review=null}>Cancel</button></div>
 {:else}<button class="primary" type="button" disabled={busy||!title.trim()||!body.trim()} onclick={()=>void preview()}>{busy?'Working…':'Preview eligible audience'}</button>{/if}
 {#if result}<div class="review" role="status"><b>Campaign: {result.state}</b><p>Accepted by service: {result.accepted||0} · Failed: {result.failed||0} · Skipped: {result.skipped||0} · Uncertain: {result.uncertain||0}. Acceptance is not confirmed device delivery.</p><button type="button" onclick={()=>void status()} disabled={busy}>Check status</button></div>{/if}
 <button type="button" onclick={()=>void loadHistory()} disabled={busy}>View send history</button>
 {#each history as h (h.id)}<div class="history"><b>{h.title}</b><span>{h.state} · {h.accepted} accepted · {h.devices} targeted</span></div>{/each}
</section>
<style>
 .push-centre{display:grid;gap:10px;padding:15px;border:1px solid #dfe8e0;border-radius:13px;background:#fff;color:#2c4435;margin:12px 0;min-width:0}.push-centre header{display:flex;align-items:start;justify-content:space-between;gap:12px}.push-centre h2{margin:2px 0;font-size:19px}.push-centre p{font-size:12px;margin:4px 0;line-height:1.45}.push-centre small{font-size:12px;color:#596f60}.badge{font-size:11px;background:#eaf4ed;color:#315d45;border-radius:20px;padding:5px 9px}.push-centre label{display:grid;gap:5px;font-size:13px;font-weight:650}.push-centre input,.push-centre textarea{width:100%;box-sizing:border-box;border:1px solid #dce8df;border-radius:8px;padding:9px;font-size:16px;color:#17342b;background:white}.preview,.review,.history{border:1px solid #dce8df;background:#f3f8f3;border-radius:9px;padding:12px;overflow-wrap:anywhere}.preview b{font-size:14px}.push-centre button{min-height:40px;border-radius:9px;padding:9px 12px;border:1px solid #d4e5d8;color:#315d45;background:#fff;font-weight:700;cursor:pointer}.push-centre button.primary{background:#315d45;color:white}.push-centre button:disabled{opacity:.55;cursor:not-allowed}.review{display:grid;gap:6px}.error{color:#983e2a}.history{display:grid;gap:4px;font-size:12px}
</style>
