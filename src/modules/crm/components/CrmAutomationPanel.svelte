<script lang="ts">
 import {untrack} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../../services/firebase/client';
 type Product={id:string;name:string;sku:string};
 type Config={version:number;ready:boolean;roundRobinWorkloadEnabled:boolean;staleEnabled:boolean;overdueEnabled:boolean;reorderEnabled:boolean;staleSlaMinutes:number;reorderDays:number;eligibleProductIds:string[];products:Product[]};
 let {uid,role}:{uid:string;role:string}=$props();
 let config=$state<Config|null>(null),loading=$state(false),busy=$state(false),error=$state(''),notice=$state(''),filter=$state(''),epoch=0;
 let pending=$state<Record<string,unknown>|null>(null);
 const eligible=$derived((config?.products??[]).filter(x=>(x.name+' '+x.sku).toLowerCase().includes(filter.toLowerCase())));
 async function rpc(input:Record<string,unknown>){if(!functions||!uid||auth?.currentUser?.uid!==uid||!['owner','super_admin'].includes(role))throw Error('Sign in as owner.');const actor=uid,r=await httpsCallable(functions,'manageCrmAutomation')(input);if(uid!==actor||auth?.currentUser?.uid!==actor)throw Error('Account changed.');return r.data;}
 async function load(){const stamp=++epoch;loading=true;error='';try{const r=await rpc({action:'status'}) as Config;if(stamp===epoch){config=r;pending=null;}}catch{if(stamp===epoch)error='Automation settings could not be verified.';}finally{if(stamp===epoch)loading=false;}}
 function select(id:string,checked:boolean){if(!config||pending)return;config.eligibleProductIds=checked?[...new Set([...config.eligibleProductIds,id])]:config.eligibleProductIds.filter(x=>x!==id);}
 async function save(){if(!config||busy)return;
  if(!pending){if(config.reorderEnabled&&!config.eligibleProductIds.length){error='Choose at least one product for reorder reminders.';return;}if(!window.confirm('Save these CRM automation settings? Enabled workers apply only to future eligible activity. No customer message is sent automatically.'))return;pending={action:'save',requestId:crypto.randomUUID(),expectedVersion:config.version,roundRobinWorkloadEnabled:config.roundRobinWorkloadEnabled,staleEnabled:config.staleEnabled,overdueEnabled:config.overdueEnabled,reorderEnabled:config.reorderEnabled,staleSlaMinutes:Number(config.staleSlaMinutes),reorderDays:Number(config.reorderDays),eligibleProductIds:[...config.eligibleProductIds]};}
  busy=true;error='';notice='';try{const r=await rpc(pending) as {saved:boolean};if(!r.saved)throw Error('Unconfirmed');pending=null;await load();notice='Saved reviewed settings.';}catch(e){error='Save not confirmed. Retry the unchanged settings or refresh to review the current state.';if(String((e as any)?.code??'').includes('failed-precondition')||String((e as any)?.code??'').includes('invalid-argument'))pending=null;}finally{busy=false;}
 }
 $effect(()=>{const actor=uid,r=role;epoch++;config=null;pending=null;error='';notice='';if(actor&&['owner','super_admin'].includes(r))untrack(()=>void load());return()=>{epoch++;};});
</script>
<section class="automation" aria-label="CRM automation settings">
 <header><div><h2>CRM automation</h2><small>Owner settings · future eligible events only</small></div><button type="button" onclick={()=>void load()} disabled={loading||busy}>Refresh</button></header>
 {#if loading}<p role="status">Checking settings…</p>{/if}{#if error}<p class="error" role="alert">{error}</p>{/if}{#if notice}<p role="status">{notice}</p>{/if}
 {#if config}<p class="hint">{config.ready?'Index queries verified at last activation.':'Automation is off until reviewed indexes verify on activation.'}</p>
 <fieldset disabled={busy||!!pending}>
  <label class="toggle"><input type="checkbox" bind:checked={config.roundRobinWorkloadEnabled}/> Enhanced present round-robin workload balancing</label><small>When off, existing live round-robin behavior is unchanged. Enable separately to prefer the least-open workload using the same cursor.</small>
  <label class="toggle"><input type="checkbox" bind:checked={config.staleEnabled}/> Reassign untouched new leads to present staff</label>
  <label>Response time (minutes)<input type="number" min="10" max="240" step="1" bind:value={config.staleSlaMinutes}/><small>Maximum 3 automatic moves. Existing present-only round robin; no automatic customer message.</small></label>
  <label class="toggle"><input type="checkbox" bind:checked={config.overdueEnabled}/> Staff reminder for overdue follow-ups</label>
  <label class="toggle"><input type="checkbox" bind:checked={config.reorderEnabled}/> Create due reorder reminders after delivery</label>
  <label>Days after actual delivery<input type="number" min="25" max="30" step="1" bind:value={config.reorderDays}/></label>
  <details open={config.reorderEnabled}><summary>Eligible products · {config.eligibleProductIds.length}</summary><input type="search" aria-label="Search eligible products" bind:value={filter} placeholder="Search products"/><div class="products">{#each eligible as item(item.id)}<label class="toggle"><input type="checkbox" checked={config.eligibleProductIds.includes(item.id)} onchange={e=>select(item.id,e.currentTarget.checked)}/><span>{item.name} <small>{item.sku}</small></span></label>{/each}</div></details>
 </fieldset><button class="primary" disabled={busy||loading} onclick={()=>void save()}>{busy?'Saving…':pending?'Retry unchanged settings':'Save reviewed settings'}</button>{/if}
</section>
<style>.automation{display:grid;gap:9px;background:#fff;border:1px solid #eaded2;padding:12px;border-radius:12px;min-width:0}.automation header{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}.automation h2{font-size:16px;margin:0;color:#292524}.automation small{display:block;color:#78716c;font-size:11px}.automation fieldset{display:grid;gap:8px;min-width:0;border:0;padding:0;margin:0}.automation label{display:grid;gap:4px;font-size:13px}.automation .toggle{display:flex;align-items:center;gap:8px;min-height:44px}.automation input[type=checkbox]{width:18px;height:18px}.automation input:not([type=checkbox]){min-height:42px;border:1px solid #eaded2;border-radius:8px;padding:8px;width:100%;box-sizing:border-box}.automation button{min-height:44px;padding:8px 12px;border:1px solid #eaded2;border-radius:8px;background:#fff;font-weight:650}.automation .primary{background:#9a3412;color:white}.products{max-height:220px;overflow:auto}.automation details{border:1px solid #eaded2;padding:8px;border-radius:8px}.automation summary{min-height:35px;font-weight:650}.error{color:#991b1b}.hint{color:#57534e;font-size:12px}</style>
