<script lang="ts">
 import {untrack} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../../services/firebase/client';
 type Row={id:string;type:string;leadId:string;name:string;dueAtMs:number|null};
 let {uid,role,onOpen}:{uid:string;role:string;onOpen:(id:string)=>void}=$props();
 let rows=$state<Row[]>([]),more=$state(false),loading=$state(false),error=$state(''),busy=$state(''),epoch=0;
 const date=(v:number)=>new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date(v));
 async function rpc(input:Record<string,unknown>){if(!functions||!uid||auth?.currentUser?.uid!==uid)throw Error('Account changed');const actor=uid,r=await httpsCallable(functions,'manageMyCrmAlerts')(input);if(uid!==actor||auth?.currentUser?.uid!==actor)throw Error('Account changed');return r.data;}
 async function load(){const stamp=++epoch;loading=true;error='';try{const r=await rpc({action:'list'}) as {rows:Row[];more:boolean};if(stamp===epoch){rows=r.rows;more=r.more;}}catch{if(stamp===epoch){rows=[];error='Staff reminders could not be verified.';}}finally{if(stamp===epoch)loading=false;}}
 async function ack(row:Row){if(busy)return;busy=row.id;error='';try{const r=await rpc({action:'ack',alertId:row.id}) as {acknowledged:boolean};if(!r.acknowledged)throw Error('Unconfirmed');rows=rows.filter(x=>x.id!==row.id);if(more)void load();}catch{error='Reminder acknowledgement not confirmed. Retry.';}finally{busy='';}}
 $effect(()=>{const u=uid,r=role;epoch++;rows=[];more=false;error='';busy='';if(u&&['owner','super_admin','telecaller'].includes(r))untrack(()=>void load());return()=>{epoch++;};});
</script>
<section class="alerts" aria-label="Staff follow-up reminders">
 <header><strong>Reminders {rows.length?rows.length:''}</strong><button disabled={loading} onclick={()=>void load()}>Refresh</button></header>
 {#if error}<small class="err" role="alert">{error}</small>{:else if loading}<small>Checking staff reminders…</small>{:else if !rows.length}<small>No unread reminders.</small>{/if}
 {#each rows as row(row.id)}<article><div><b>{row.name}</b><small>{row.type==='overdue_follow_up'?'Overdue follow-up':row.type==='stale_escalation'?'Unworked lead needs review':'Previous reminder no longer current'}{row.dueAtMs?' · '+date(row.dueAtMs):''}</small></div><div class="actions">{#if row.leadId}<button onclick={()=>onOpen(row.leadId)}>Review lead</button>{/if}<button disabled={!!busy} onclick={()=>void ack(row)}>Dismiss</button></div></article>{/each}
 {#if more}<small>More unread reminders available; dismiss reviewed reminders to see the next batch.</small>{/if}
</section>
<style>.alerts{display:grid;gap:5px;padding:8px;border:1px solid #eaded2;border-radius:10px;background:#fff7ed;color:#292524}.alerts header,.alerts article{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}.alerts article{border-top:1px solid #fed7aa;padding-top:5px}.alerts article>div:first-child{display:grid;gap:2px}.alerts small{font-size:11px;color:#78716c}.alerts b{font-size:13px}.alerts button{min-height:44px;border:1px solid #eaded2;background:white;padding:5px 8px;border-radius:7px;font-size:12px}.actions{display:flex;gap:4px}.err{color:#991b1b!important}</style>
