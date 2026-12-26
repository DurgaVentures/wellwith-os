<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {COMMUNICATION_WORDING,STORE_COMMUNICATION_VERSION,type StoreCommunicationChoices} from '../../../functions/src/customerStore/communicationPreferenceWording';
 import {disableStorePush,enableStorePush,readStorePush,requestStorePushPermission,registerAllowedStorePush,sendStorePushTest} from './customerPush';
 let {uid,profile=false,inCheckout=false,onFeedback}:{uid:string;profile?:boolean;inCheckout?:boolean;onFeedback?:()=>void}=$props();
 type Saved={version:number;revision:number;recorded:boolean;choices:StoreCommunicationChoices;whatsappVerification:string};
 const empty=():StoreCommunicationChoices=>({appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false});
 let saved=$state<Saved|null>(null),choices=$state<StoreCommunicationChoices>(empty()),busy=$state(false),loading=$state(true),error=$state(''),notice=$state(''),skipped=$state(false);
 let withdrew=$state(false);let dialog=$state<HTMLDialogElement|null>(null),customize=$state(false),deviceOn=$state<boolean|null>(null),deviceBusy=$state(false);let disposed=false;
 const allChecked=$derived(Object.values(choices).every(Boolean));
 const someChecked=$derived(Object.values(choices).some(Boolean));
 const choicesSaved=$derived(!!saved?.recorded&&JSON.stringify(saved.choices)===JSON.stringify(choices)&&!busy&&!error);
 async function allChanged(event:Event){const checked=(event.currentTarget as HTMLInputElement).checked;if(!current()||busy)return;const permission=checked?requestStorePushPermission().catch(()=>false):undefined;choices=checked?{appOrder:true,appOffers:true,whatsappService:true,whatsappOffers:true}:empty();await save(!checked,permission);}
 function saveCustomized(){if(!current()||busy)return;const permission=choices.appOrder?requestStorePushPermission().catch(()=>false):undefined;void save(false,permission);}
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
 async function save(decline=false,pushPermission?:Promise<boolean>){
  if(!current()||!saved||!functions||busy)return;
  const selected=decline?empty():{...choices,appOffers:choices.appOrder&&choices.appOffers};
  const previouslyEnabled=saved.recorded&&saved.choices.appOrder;
  const previouslyAny=saved.recorded&&Object.values(saved.choices).some(Boolean);
  withdrew=false;
  busy=true;notice='';error='';
  try{
   const result=await httpsCallable(functions,'manageCustomerStoreCommunicationPreferences',{timeout:10000})({action:'save',version:STORE_COMMUNICATION_VERSION,expectedRevision:saved.revision,choices:selected});
   if(!current())return;
   const state=result.data as Saved;
   if(state.version!==STORE_COMMUNICATION_VERSION||!state.recorded)throw new Error('Preferences were not confirmed. Please try again.');
   saved=state;choices={...state.choices};
   notice='Your communication choices have been saved.';
   withdrew=previouslyAny&&!Object.values(state.choices).some(Boolean);
   if(!state.choices.appOrder){
    try{await disableStorePush();if(current())deviceOn=false;}catch{if(current())notice='Account notifications are off. Device registration could not be removed; you can retry in browser settings.';}
   }else if(pushPermission){
    // Register only after the server confirms the account-level opt-in.
    const permitted=await pushPermission;
    if(!current())return;
    if(permitted){
     try{const status=await registerAllowedStorePush(state.choices.appOffers,uid);if(current())deviceOn=status.enabled;}
     catch{if(current())notice='Choices saved. Device notifications are not registered yet; you can retry in Account.';}
    }else{deviceOn=false;notice='Choices saved. To receive app alerts, enable notifications on this device.';}
   }else if(!previouslyEnabled){deviceOn=null;}
  }catch(e){if(current())error=e instanceof Error?e.message:'Could not save your choices.';}
  finally{if(current())busy=false;}
 }
 async function refreshDevice(){if(!current())return;try{const status=await readStorePush();if(current())deviceOn=status.enabled;}catch{if(current())deviceOn=null;}}
 $effect(()=>{if(profile&&saved?.recorded&&saved.choices.appOrder&&!busy&&!deviceBusy){void Promise.resolve().then(refreshDevice);}});
 async function enableDevice(){if(!current()||!saved?.recorded||!saved.choices.appOrder||deviceBusy||busy)return;deviceBusy=true;error='';try{const state=await enableStorePush(saved.choices.appOffers);if(current())deviceOn=state.enabled;}catch(e){if(current())error=e instanceof Error?e.message:'Device alerts could not be enabled.';}finally{if(current())deviceBusy=false;}}
 async function testDevice(){if(!current()||deviceOn!==true||!saved?.choices.appOrder||busy||deviceBusy)return;deviceBusy=true;notice='';error='';try{await sendStorePushTest();if(current())notice='Test accepted by the notification service. Check your device alerts.';}catch(e){if(current())error=e instanceof Error?e.message:'Test delivery was not confirmed.';}finally{if(current())deviceBusy=false;}}
 async function disableDevice(){if(!current()||deviceBusy||busy)return;deviceBusy=true;error='';try{await disableStorePush();if(current())deviceOn=false;}catch{if(current())error='Could not confirm device registration removal. Please retry.';}finally{if(current())deviceBusy=false;}}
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
{/snippet}
{#snippet quickChoice()}
 <label class="all-choices"><input type="checkbox" checked={allChecked} aria-checked={someChecked&&!allChecked?'mixed':allChecked} onchange={allChanged} disabled={busy}/><span><strong>Yes, allow all communications</strong>{#if someChecked&&!allChecked}<small>Some preferences are enabled.</small>{/if}<small>I agree to receive WELLWITH order, payment, delivery, support and invoice updates, offers and reorder reminders through app notifications and my registered WhatsApp number. App device permission and WhatsApp verification are separate.</small></span></label>
 <button class="preferences-link" type="button" aria-expanded={customize} onclick={()=>customize=!customize} disabled={busy}>{customize?'Hide individual preferences':'Manage individual preferences'}</button>
 {#if customize}{@render fields()}{/if}
 <p class="choice-note">{COMMUNICATION_WORDING.duration} <a href="?store=1&amp;policy=privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a></p>
{/snippet}

{#if visible}
 <dialog class="communication-dialog" bind:this={dialog} aria-labelledby="communication-heading" oncancel={later}>
  <div class="communication-inner">
   <h2 id="communication-heading">Choose how we keep in touch</h2>
   {@render quickChoice()}
   {#if error}<p class="communication-error" role="alert">{error} <button type="button" class="text" onclick={()=>void load()} disabled={busy}>Reload choices</button></p>{/if}
   <div class="communication-actions">{#if customize}<button type="button" class="primary" disabled={busy} onclick={saveCustomized}>{busy?'Saving…':'Save choices'}</button>{/if}<button type="button" class="decline-link" disabled={busy} onclick={()=>void save(true)}>No thanks</button>
    {#if error}<button type="button" class="secondary" disabled={busy} onclick={later}>Continue shopping for now</button>{/if}
   </div>
   {#if error}<p class="choice-note">If a save was not confirmed, you can review your current choices in Account. Continuing does not submit another request.</p>{/if}
  </div>
 </dialog>
{:else if profile}
 <section class="communication-card" aria-label="Communication preferences">
  <div class="communication-head"><div><h2>Communication preferences</h2></div>{#if choicesSaved}<span class="saved-badge">Saved</span>{/if}</div>
  {#if loading}<p role="status" class="lead">Loading your choices…</p>
  {:else if !saved}<p class="communication-error" role="alert">{error||'Preferences are currently unavailable.'}</p><button class="secondary" onclick={()=>void load()}>Retry</button>
  {:else}
   {@render quickChoice()}
   {#if error}<p class="communication-error" role="alert">{error} <button class="text" type="button" onclick={()=>void load()} disabled={busy}>Reload choices</button></p>{/if}
   {#if notice}<p class="communication-success" role="status">{notice}</p>{/if}
   {#if withdrew&&choicesSaved&&onFeedback}<p class="choice-note">Why did you turn off messages? <button type="button" class="preferences-link" onclick={onFeedback}>Tell us via support (optional)</button></p>{/if}
   {#if customize||someChecked&&!allChecked}<div class="communication-actions">{#if customize}<button class="primary" type="button" disabled={busy} onclick={saveCustomized}>{busy?'Saving…':'Save preferences'}</button>{/if}{#if someChecked&&!allChecked}<button class="secondary" type="button" disabled={busy} onclick={()=>void save(true)}>Turn off all</button>{/if}</div>{/if}
   {#if saved?.recorded&&saved.choices.appOrder}
    <div class="device-inline"><span>Device notifications: <strong>{deviceOn===true?'On':deviceOn===false?'Off':'Not confirmed'}</strong></span>{#if deviceOn!==true}<button type="button" class="preferences-link" disabled={deviceBusy||busy} onclick={()=>void enableDevice()}>Enable on this device</button>{:else}<button type="button" class="preferences-link" disabled={deviceBusy||busy} onclick={()=>void testDevice()}>Send test to this device</button>{#if customize}<button type="button" class="preferences-link" disabled={deviceBusy||busy} onclick={()=>void disableDevice()}>Turn off on this device</button>{/if}{/if}</div>
   {/if}
  {/if}
 </section>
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
 .all-choices{display:flex;align-items:flex-start;gap:12px;border:2px solid #17634b;background:#e5f2ea;border-radius:13px;padding:12px;margin:0;cursor:pointer;box-shadow:0 3px 9px #17634b18}
 .all-choices input{width:20px;height:20px;margin:2px 0 0;flex:none;accent-color:#17634b}.all-choices strong{display:block;font-size:14px;color:#17342b}.all-choices small{display:block;font-size:12px;line-height:1.4;font-weight:400;color:#53645c;margin:4px 0 0}
 .preferences-link{justify-self:start;min-height:36px;padding:4px 0;background:transparent;border:0;color:#17634b;text-decoration:underline;font-size:12px;font-weight:650}
 .communication-inner,.communication-card{gap:8px;padding:14px}
 .communication-head h2{font-size:20px;margin:0}.communication-dialog h2{font-size:21px}
 .choice-group label{padding:8px}.communication-actions{gap:6px}
 .decline-link{justify-self:center;min-height:44px;padding:8px 14px;background:none;border:none;color:#53645c;font-size:12px;text-decoration:underline;cursor:pointer}
 .device-inline{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 10px;padding:8px 10px;background:#f5f8f4;border:1px solid #dce7df;border-radius:9px;color:#53645c;font-size:12px}.device-inline strong{color:#17634b}.device-inline .preferences-link{margin:0}
 .communication-card{margin:0 0 16px;padding:12px 14px;gap:5px;border-radius:12px;box-shadow:none;background:#fff}
 .communication-card .communication-head{align-items:center}.communication-card .communication-head h2{font-size:15px;font-weight:700;letter-spacing:0}
 .communication-card .saved-badge{padding:3px 8px;font-size:11px}
 .communication-card .all-choices{border:1px solid #dce7df;background:#fff;box-shadow:none;padding:8px 10px;min-height:44px;gap:9px;border-radius:9px}
 .communication-card .all-choices input{width:16px;height:16px;margin-top:2px}.communication-card .all-choices strong{font-size:13px}.communication-card .all-choices small{font-size:12px;line-height:1.45}
 .communication-card .preferences-link{min-height:44px;font-size:12px}.communication-card .device-inline{padding:4px 8px;background:transparent;border:0}.communication-card .choice-note{font-size:12px}
</style>
