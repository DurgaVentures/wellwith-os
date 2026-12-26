<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {COMMUNICATION_WORDING,STORE_COMMUNICATION_VERSION,type StoreCommunicationChoices} from '../../../functions/src/customerStore/communicationPreferenceWording';
 import {disableStorePush} from './customerPush';
 import CustomerPushInvite from './CustomerPushInvite.svelte';
 import CustomerPushSettings from './CustomerPushSettings.svelte';
 let {uid,profile=false,inCheckout=false,openProfile}:{uid:string;profile?:boolean;inCheckout?:boolean;openProfile:()=>void}=$props();
 type Saved={version:number;revision:number;recorded:boolean;choices:StoreCommunicationChoices;whatsappVerification:string};
 const empty=():StoreCommunicationChoices=>({appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false});
 let saved=$state<Saved|null>(null),choices=$state<StoreCommunicationChoices>(empty()),busy=$state(false),loading=$state(true),error=$state(''),notice=$state(''),skipped=$state(false);
 let dialog=$state<HTMLDialogElement|null>(null);let disposed=false;
 const current=()=>!disposed&&auth?.currentUser?.uid===uid;
 const visible=$derived(!profile&&!inCheckout&&!skipped&&!loading&&saved!==null&&!saved.recorded);
 $effect(()=>{if(visible&&dialog&&!dialog.open)dialog.showModal();});
 function later(event:Event){event.preventDefault();if(!busy)skipped=true;}
 function appChanged(event:Event){if(!(event.currentTarget as HTMLInputElement).checked)choices.appOffers=false;}
 async function load(){
  if(!current())return;loading=true;error='';
  try{
   if(!functions)throw new Error('Preferences are currently unavailable.');
   const result=await httpsCallable(functions,'manageCustomerStoreCommunicationPreferences',{timeout:10000})({action:'read'});
   if(!current())return;
   const state=result.data as Saved;
   if(state.version!==STORE_COMMUNICATION_VERSION||!Number.isSafeInteger(state.revision)||!state.choices)throw new Error('Refresh the store to load current communication choices.');
   saved=state;choices={...state.choices};
  }catch(e){if(current())error=e instanceof Error?e.message:'Could not load communication preferences.';}
  finally{if(current())loading=false;}
 }
 async function save(decline=false){
  if(!current()||!saved||!functions||busy)return;
  const selected=decline?empty():{...choices,appOffers:choices.appOrder&&choices.appOffers};
  const previouslyEnabled=saved.recorded&&saved.choices.appOrder;
  busy=true;notice='';error='';
  try{
   const result=await httpsCallable(functions,'manageCustomerStoreCommunicationPreferences',{timeout:10000})({action:'save',version:STORE_COMMUNICATION_VERSION,expectedRevision:saved.revision,choices:selected});
   if(!current())return;
   const state=result.data as Saved;
   if(state.version!==STORE_COMMUNICATION_VERSION||!state.recorded)throw new Error('Preferences were not confirmed. Please try again.');
   saved=state;choices={...state.choices};
   notice='Your communication choices have been saved.';
   if(!state.choices.appOrder){
    try{await disableStorePush();}catch{if(current())notice='Account notifications are off. Device registration could not be removed; you can retry in browser settings.';}
   }else if(!previouslyEnabled){
    try{localStorage.removeItem('wellwith-store-push-invite-v1:'+uid);}catch{/* Preference remains saved on server. */}
   }
  }catch(e){if(current())error=e instanceof Error?e.message:'Could not save your choices.';}
  finally{if(current())busy=false;}
 }
 onMount(()=>{void load();return()=>{disposed=true;};});
</script>

{#snippet fields()}
 <div class="choice-group">
  <h3>App notifications</h3>
  <label><input type="checkbox" bind:checked={choices.appOrder} onchange={appChanged} disabled={busy}/><span><strong>Order and support alerts</strong><small>{COMMUNICATION_WORDING.appOrder}</small></span></label>
  <label class:inactive={!choices.appOrder}><input type="checkbox" bind:checked={choices.appOffers} disabled={busy||!choices.appOrder}/><span><strong>App offers &amp; reminders</strong><small>{COMMUNICATION_WORDING.appOffers}</small></span></label>
 </div>
 <div class="choice-group">
  <h3>WhatsApp messages</h3>
  <label><input type="checkbox" bind:checked={choices.whatsappService} disabled={busy}/><span><strong>Invoices and order updates</strong><small>{COMMUNICATION_WORDING.whatsappService}</small></span></label>
  <label><input type="checkbox" bind:checked={choices.whatsappOffers} disabled={busy}/><span><strong>WhatsApp offers &amp; reminders</strong><small>{COMMUNICATION_WORDING.whatsappOffers}</small></span></label>
 </div>
 <p class="choice-note">{COMMUNICATION_WORDING.duration} <a href="?store=1&amp;policy=privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a></p>
{/snippet}

{#if visible}
 <dialog class="communication-dialog" bind:this={dialog} aria-labelledby="communication-heading" oncancel={later}>
  <div class="communication-inner">
   <span class="communication-icon" aria-hidden="true">✓</span>
   <span class="kicker">WELLWITH STORE</span>
   <h2 id="communication-heading">Choose how we keep in touch</h2>
   <p class="lead">Choose only what you want. WhatsApp delivery requires separate verification; app alerts require device permission.</p>
   {@render fields()}
   {#if error}<p class="communication-error" role="alert">{error} <button type="button" class="text" onclick={()=>void load()} disabled={busy}>Reload choices</button></p>{/if}
   <div class="communication-actions"><button type="button" class="primary" disabled={busy} onclick={()=>void save()}>{busy?'Saving…':'Save choices'}</button><button type="button" class="secondary" disabled={busy} onclick={()=>void save(true)}>No thanks, turn off all</button>
    {#if error}<button type="button" class="secondary" disabled={busy} onclick={later}>Continue shopping for now</button>{/if}
   </div>
   {#if error}<p class="choice-note">If a save was not confirmed, you can review your current choices in Account. Continuing does not submit another request.</p>{/if}
  </div>
 </dialog>
{:else if profile}
 <section class="communication-card" aria-label="Communication preferences">
  <div class="communication-head"><div><span class="kicker">YOUR ACCOUNT</span><h2>Communication preferences</h2><p class="lead">Your saved choices apply until you change them.</p></div>{#if saved?.recorded}<span class="saved-badge">Saved</span>{/if}</div>
  {#if loading}<p role="status" class="lead">Loading your choices…</p>
  {:else if !saved}<p class="communication-error" role="alert">{error||'Preferences are currently unavailable.'}</p><button class="secondary" onclick={()=>void load()}>Retry</button>
  {:else}
   {@render fields()}
   <p class="choice-note">WhatsApp choices are recorded in your account. They do not verify mobile number ownership or grant permission to send messages on their own.</p>
   {#if error}<p class="communication-error" role="alert">{error} <button class="text" type="button" onclick={()=>void load()} disabled={busy}>Reload choices</button></p>{/if}
   {#if notice}<p class="communication-success" role="status">{notice}</p>{/if}
   <div class="communication-actions"><button class="primary" type="button" disabled={busy} onclick={()=>void save()}>{busy?'Saving…':'Save preferences'}</button><button class="secondary" type="button" disabled={busy} onclick={()=>void save(true)}>Turn off all</button></div>
  {/if}
 </section>
 {#if saved?.recorded&&saved.choices.appOrder}<CustomerPushSettings accountOffers={saved.choices.appOffers}/>{/if}
{:else if saved?.recorded&&saved.choices.appOrder&&!inCheckout&&!busy}
 <CustomerPushInvite {uid} {openProfile} accountOffers={saved.choices.appOffers}/>
{/if}
<style>
 .communication-dialog{box-sizing:border-box;width:min(520px,calc(100vw - 24px));max-height:calc(100dvh - 24px);margin:auto;padding:0;overflow:auto;border:1px solid #dce7df;border-radius:20px;background:white;color:#17342b;box-shadow:0 20px 70px #17342b40}
 .communication-dialog::backdrop{background:#17342b70;backdrop-filter:blur(2px)}
 .communication-inner,.communication-card{padding:clamp(16px,3vw,24px);display:grid;gap:12px}
 .communication-card{background:white;color:#17342b;border:1px solid #dce7df;border-radius:16px;margin:14px 0;box-shadow:0 8px 25px #183c2710}
 .communication-icon{display:grid;place-items:center;width:40px;height:40px;border-radius:13px;background:#e5f2ea;color:#17634b;font-weight:800}
 .kicker{font-size:10px;color:#536f5b;font-weight:800;letter-spacing:1.1px}
 h2{font:760 23px/1.17 Inter,ui-sans-serif,system-ui,sans-serif;margin:0;color:#17342b;letter-spacing:-.4px}
 .lead{font-size:13px;line-height:1.45;color:#53645c;margin:0}.choice-group{display:grid;gap:7px}
 .choice-group h3{margin:3px 0 0;color:#17342b;font-size:14px}
 .choice-group label{display:flex;align-items:flex-start;gap:10px;padding:11px;background:#f5f8f4;border:1px solid #dce7df;border-radius:12px;margin:0;cursor:pointer}
 .choice-group label.inactive{opacity:.6;cursor:not-allowed}.choice-group input{width:19px;height:19px;margin:2px 0 0;flex:none;accent-color:#17634b}
 .choice-group strong{display:block;color:#17342b;font-size:14px}.choice-group small{display:block;margin:4px 0 0;color:#53645c;font-size:12px;line-height:1.4;font-weight:400}
 .choice-note{color:#53645c;font-size:12px;line-height:1.5;margin:0}.choice-note a{color:#17634b;font-weight:700;text-underline-offset:2px}
 .communication-actions{display:grid;grid-template-columns:1fr;gap:8px}.communication-actions button,.secondary{min-height:44px;border-radius:11px;padding:10px 14px;font-size:14px;font-weight:750;cursor:pointer}
 .primary{background:#17634b;color:#fff;border:1px solid #17634b}.secondary{background:white;color:#17634b;border:1px solid #cbded0}
 .communication-actions button:disabled{opacity:.6;cursor:not-allowed}.communication-error,.communication-success{margin:0;padding:10px 12px;border-radius:10px;font-size:13px}.communication-error{background:#fff3ef;color:#973c2a}.communication-success{background:#e5f2ea;color:#17634b}
 .text{border:0;background:transparent;text-decoration:underline;color:inherit;cursor:pointer;font-weight:700}
 .communication-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.communication-head h2{margin:5px 0}.saved-badge{font-size:12px;background:#e5f2ea;color:#17634b;border-radius:999px;padding:6px 10px;white-space:nowrap;font-weight:750}
 @media(min-width:760px){.communication-card .communication-actions{grid-template-columns:max-content max-content}}
 @media(max-width:360px){.communication-inner{padding:14px;gap:8px}.choice-group label{padding:9px}.choice-group small{font-size:11px}h2{font-size:21px}}
</style>
