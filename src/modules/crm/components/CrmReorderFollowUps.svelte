<script lang="ts">
 import {untrack} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../../services/firebase/client';
 import WhatsAppSalesDesk from '../../whatsapp/WhatsAppSalesDesk.svelte';
 type Item={productId:string;sku:string;quantity:number};
 type Row={id:string;customerName:string;mobile:string;dueAtMs:number;deliveredAtMs:number;products:Item[];conversationId:string;assignedToUid:string};
 type Cursor={id:string;seconds:number;nanoseconds:number};
 let {uid,role}:{uid:string;role:string}=$props();
 let rows=$state<Row[]>([]),cursor=$state<Cursor|null>(null),held=$state(0),loading=$state(false),error=$state(''),active=$state(''),epoch=0;
 let desk=$state<{conversationId:string;products:Item[]}|null>(null);
 const canOpen=$derived(['owner','super_admin','manager','telecaller'].includes(role));
 const fmt=(n:number)=>new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(new Date(n));
 async function rpc(action:string,input:Record<string,unknown>={}){
   if(!functions||!uid||auth?.currentUser?.uid!==uid)throw Error('Sign in again.');
   const actor=uid,r=await httpsCallable(functions,'manageCrmReorderFollowUps')({action,...input});
   if(uid!==actor||auth?.currentUser?.uid!==actor)throw Error('Account changed.');return r.data;
 }
 async function refresh(more=false){
   if(loading)return;const stamp=++epoch;loading=true;error='';if(!more){rows=[];cursor=null;held=0;}
   try{const r=await rpc('list',{cursor:more?cursor:null}) as {rows:Row[];nextCursor:Cursor|null;held:number};if(stamp!==epoch)return;rows=more?[...rows,...r.rows.filter(x=>!rows.some(y=>y.id===x.id))]:r.rows;cursor=r.nextCursor;held+=r.held;}
   catch{if(stamp===epoch)error='Reorder reminders could not be verified. Refresh before using them.';}
   finally{if(stamp===epoch)loading=false;}
 }
 async function open(row:Row){if(active||!canOpen)return;active=row.id;error='';try{const r=await rpc('open',{taskId:row.id}) as {conversationId:string;products:Item[]};if(!r.conversationId)throw Error('Unavailable');desk=r;}catch{error='Linked customer or Sales Desk needs review. No order created.';}finally{active='';}}
 async function complete(row:Row){if(active||!window.confirm('Mark this reminder complete? This does not create an order or record a call.'))return;active=row.id;error='';try{const r=await rpc('complete',{taskId:row.id}) as {completed:boolean};if(!r.completed)throw Error('Unconfirmed');rows=rows.filter(x=>x.id!==row.id);}catch{error='Completion not confirmed. Retry the same reminder or refresh.';}finally{active='';}}
 async function saleCall(action:string,input:Record<string,unknown>){if(!functions||!desk||!canOpen||auth?.currentUser?.uid!==uid||input.conversationId!==desk.conversationId)throw Error('Open the verified Sales Desk again.');const actor=uid,x=await httpsCallable(functions,'manageWhatsAppSalesDesk')({action,input});if(auth?.currentUser?.uid!==actor||actor!==uid||!desk)throw Error('Account changed.');return x.data;}
 $effect(()=>{const actor=uid,r=role;epoch++;rows=[];cursor=null;held=0;active='';desk=null;error='';loading=false;if(actor&&['owner','super_admin','manager','marketing','telecaller'].includes(r))untrack(()=>void refresh());return()=>{epoch++;};});
</script>
<section class="reorders" aria-label="Reorder follow-ups">
 <header><div><h2>Reorder follow-ups</h2><small>Delivered orders · due now · verified source items</small></div><button onclick={()=>void refresh()} disabled={loading}>Refresh</button></header>
 {#if error}<p class="err" role="alert">{error}</p>{/if}
 {#if loading&&!rows.length}<p role="status">Checking reminders…</p>{:else if !rows.length}<p>No verified reminders due in this page.</p>{/if}
 {#each rows as row(row.id)}<article><div><strong>{row.customerName}</strong><small>{row.mobile} · delivered {fmt(row.deliveredAtMs)} · due {fmt(row.dueAtMs)}</small><small>{row.products.map(x=>x.sku+' × '+x.quantity).join(', ')}</small></div><div class="actions"><button class="primary" disabled={!!active||!canOpen||!row.conversationId} onclick={()=>void open(row)}>Create order</button><button disabled={!!active} onclick={()=>void complete(row)}>Complete reminder</button></div></article>{/each}
 {#if held}<small>{held} reminder(s) withheld because current source, identity or assignment needs review.</small>{/if}
 {#if cursor}<button onclick={()=>void refresh(true)} disabled={loading}>Load more</button>{/if}
 <small>Creating an order opens Sales Desk with previous items and current verified pricing; no payment or customer message is automatic.</small>
</section>
{#if desk}<div class="overlay" role="presentation"><section class="dialog" role="dialog" aria-modal="true" aria-label="Reviewed reorder Sales Desk">{#key desk.conversationId}<WhatsAppSalesDesk conversationId={desk.conversationId} actorUid={uid} call={saleCall} back={()=>desk=null} initialItems={desk.products}/>{/key}</section></div>{/if}
<style>
.reorders{display:grid;gap:8px;border:1px solid #eaded2;border-radius:12px;padding:12px;background:#fff}.reorders header,article{display:flex;gap:10px;justify-content:space-between;align-items:center;flex-wrap:wrap;min-width:0}.reorders header h2{font-size:16px;margin:0;color:#292524}.reorders header div,article>div:first-child{display:grid;gap:3px;min-width:0}.reorders small{font-size:12px;color:#78716c;overflow-wrap:anywhere}.reorders article{border:1px solid #f0e7df;border-radius:9px;padding:9px}.reorders button{min-height:44px;padding:7px 10px;border:1px solid #eaded2;border-radius:8px;background:#fff;color:#292524;font-weight:650}.reorders button.primary{background:#9a3412;color:#fff}.reorders button:disabled{opacity:.5}.actions{display:flex;gap:5px;flex-wrap:wrap}.err{color:#991b1b}.overlay{position:fixed;inset:0;background:#29252466;display:grid;place-items:center;z-index:1500;padding:8px}.dialog{max-height:95vh;overflow:auto;width:min(100%,540px);background:white;border-radius:12px}
</style>
