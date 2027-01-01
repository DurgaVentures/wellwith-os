<script lang="ts">
 import OrderServicePermission from './OrderServicePermission.svelte';
 import {onMount,type Snippet} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {COMMUNICATION_WORDING,STORE_COMMUNICATION_VERSION,type StoreCommunicationChoices} from '../../../functions/src/customerStore/communicationPreferenceWording';
 import {disableStorePush,enableStorePush,readStorePush,requestStorePushPermission,registerAllowedStorePush,sendStorePushTest} from './customerPush';
 type StoreOffer={productName:string;imageUrl:string;endsAtMs:number;quantity:number;maxQuantity:number;reserved:boolean};
 let {uid,refreshRevision=0,profile=false,onboarding=false,onFeedback,children,offer=null,offerPending=false,autoOffer=false,offerPrompt=0,onApplyOffer,onOfferNotice}:{uid:string;refreshRevision?:number;profile?:boolean;onboarding?:boolean;onFeedback?:()=>void;children?:Snippet;offer?:StoreOffer|null;offerPending?:boolean;autoOffer?:boolean;offerPrompt?:number;onApplyOffer?:()=>boolean;onOfferNotice?:(message:string)=>void}=$props();
 type Saved={version:number;revision:number;recorded:boolean;choices:StoreCommunicationChoices;whatsappVerification:string};
 const empty=():StoreCommunicationChoices=>({appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false});
 let saved=$state<Saved|null>(null),choices=$state<StoreCommunicationChoices>(empty()),busy=$state(false),loading=$state(true),error=$state(''),notice=$state(''),skipped=$state(false);
 let offerSkipped=$state(false),offerManualOpen=$state(false),offerTermsAccepted=$state(false),offerNotifications=$state(false),offerSessionReady=$state(false);let lastOfferPrompt=0;
 let withdrew=$state(false),onboardingSelected=$state(false),needsReview=$state(false);let customize=$state(false),deviceOn=$state<boolean|null>(null),deviceBusy=$state(false);let disposed=false;
 const allChecked=$derived(Object.values(choices).every(Boolean));
 const someChecked=$derived(Object.values(choices).some(Boolean));
 const choicesSaved=$derived(!!saved?.recorded&&JSON.stringify(saved.choices)===JSON.stringify(choices)&&!busy&&!error);
 async function allChanged(event:Event){const checked=(event.currentTarget as HTMLInputElement).checked;if(!current()||busy)return;const permission=checked?requestStorePushPermission().catch(()=>false):undefined;choices=checked?{appOrder:true,appOffers:true,whatsappService:true,whatsappOffers:true}:empty();await save(!checked,permission);}
 function saveCustomized(){if(!current()||busy)return;const permission=choices.appOrder?requestStorePushPermission().catch(()=>false):undefined;void save(false,permission);}
 const current=()=>!disposed&&auth?.currentUser?.uid===uid;
 const offerVisible=$derived(offerSessionReady&&!!offer&&!profile&&(offerManualOpen||(autoOffer&&!offerSkipped)));
 const visible=$derived(onboarding&&!profile&&!skipped&&!loading&&saved!==null&&!saved.recorded&&!offerPending&&!offerVisible&&!offer);
 const offerDeferKey=()=>`wellwith-new-year-offer-v1:${uid}`;
 $effect(()=>{if(offerPrompt!==lastOfferPrompt){lastOfferPrompt=offerPrompt;if(offerPrompt>0&&offer){offerManualOpen=true;offerTermsAccepted=false;offerNotifications=false;}}});
 $effect(()=>{if(!offer&&offerManualOpen){offerManualOpen=false;offerTermsAccepted=false;offerNotifications=false;}});
 function dismissOffer(){offerSkipped=true;offerManualOpen=false;offerTermsAccepted=false;offerNotifications=false;try{sessionStorage.setItem(offerDeferKey(),'1');}catch{}later();}
 function presentOffer(node:HTMLDialogElement){try{sessionStorage.setItem(offerDeferKey(),'1');}catch{}const action=presentOnboarding(node);return {destroy(){action.destroy();offerSkipped=true;offerManualOpen=false;offerTermsAccepted=false;offerNotifications=false;}};}
 function cancelOffer(event:Event){event.preventDefault();dismissOffer();}
 function applyOffer(){
  if(!current()||!offer||!offerTermsAccepted||!onApplyOffer)return;
  const subscribe=offerNotifications&&saved!==null&&!saved.recorded&&!busy;
  if(!onApplyOffer())return;
  dismissOffer();
  if(subscribe){const permission=requestStorePushPermission().catch(()=>false);choices={appOrder:true,appOffers:true,whatsappService:true,whatsappOffers:true};void save(false,permission).then(()=>{if(!current())return;if(saved?.recorded&&Object.values(saved.choices).every(Boolean))onOfferNotice?.(notice||'Communication choices saved. WhatsApp verification is separate.');else onOfferNotice?.('Offer applied. Communication choices were not confirmed; you can review them in Account.');});}
 }

 const deferKey=()=>`wellwith-store-communication-defer-v${STORE_COMMUNICATION_VERSION}:${uid}`;
 // This is a same-tab UI deferral, never a consent record.
 function later(){skipped=true;try{sessionStorage.setItem(deferKey(),'1');}catch{}}
 // Top-layer dialog avoids store header/grid positioning. Opening does not
 // ask for device permission or save a preference. Closing only defers this tab.
 function presentOnboarding(node:HTMLDialogElement){
  const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
  if(typeof node.showModal==='function')node.showModal();else node.setAttribute('open','');
  node.querySelector<HTMLButtonElement>('.onboarding-close')?.focus({preventScroll:true});
  return {destroy(){if(node.open&&typeof node.close==='function')node.close();const restore=previous&&previous!==document.body&&previous.isConnected?previous:document.querySelector<HTMLElement>('.home-search-shortcut');if(restore?.isConnected)restore.focus({preventScroll:true});}};
 }
 function cancelOnboarding(event:Event){event.preventDefault();later();}
 function onboardingChanged(event:Event){if(current()&&!busy&&saved&&!saved.recorded)onboardingSelected=(event.currentTarget as HTMLInputElement).checked;}
 async function continueOnboarding(){
  if(!current()||busy||!saved||saved.recorded||!onboardingSelected)return;
  // App order/support updates are the required app-notification opt-in;
  // WhatsApp invoices/service are NOT included in this onboarding choice.
  choices={appOrder:true,appOffers:true,whatsappService:false,whatsappOffers:true};
  const permission=requestStorePushPermission().catch(()=>false);
  await save(false,permission);
  if(current()&&!saved?.recorded)onboardingSelected=false;
 }
 function declineOnboarding(){if(current()&&!busy&&saved&&!saved.recorded)void save(true);}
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
  }catch(e){if(current()){needsReview=true;error=e instanceof Error?e.message:'Could not save your choices.';}}
  finally{if(current())busy=false;}
 }
 async function refreshDevice(){if(!current())return;try{const status=await readStorePush();if(current())deviceOn=status.enabled;}catch{if(current())deviceOn=null;}}
 $effect(()=>{if(profile&&saved?.recorded&&saved.choices.appOrder&&!busy&&!deviceBusy){void Promise.resolve().then(refreshDevice);}});
 async function enableDevice(){if(!current()||!saved?.recorded||!saved.choices.appOrder||deviceBusy||busy)return;deviceBusy=true;error='';try{const state=await enableStorePush(saved.choices.appOffers);if(current())deviceOn=state.enabled;}catch(e){if(current())error=e instanceof Error?e.message:'Device alerts could not be enabled.';}finally{if(current())deviceBusy=false;}}
 async function testDevice(){if(!current()||deviceOn!==true||!saved?.choices.appOrder||busy||deviceBusy)return;deviceBusy=true;notice='';error='';try{await sendStorePushTest();if(current())notice='Test accepted by the notification service. Check your device alerts.';}catch(e){if(current())error=e instanceof Error?e.message:'Test delivery was not confirmed.';}finally{if(current())deviceBusy=false;}}
 async function disableDevice(){if(!current()||deviceBusy||busy)return;deviceBusy=true;error='';try{await disableStorePush();if(current())deviceOn=false;}catch{if(current())error='Could not confirm device registration removal. Please retry.';}finally{if(current())deviceBusy=false;}}
 $effect(()=>{if(profile&&needsReview&&!busy&&!loading){needsReview=false;void load();}});
 let observedRevision=0;
 $effect(()=>{const revision=refreshRevision;if(revision!==observedRevision&&!busy&&!loading){observedRevision=revision;void Promise.resolve().then(load);}});
 onMount(()=>{try{skipped=sessionStorage.getItem(deferKey())==='1';offerSkipped=sessionStorage.getItem(offerDeferKey())==='1';}catch{}offerSessionReady=true;void load();return()=>{disposed=true;};});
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

{#if offerVisible&&offer}
 <dialog class="communication-onboarding new-year-offer-dialog" aria-label="WELLWITH New Year offer" use:presentOffer oncancel={cancelOffer} onkeydown={(event)=>{if(event.key==='Escape'){event.preventDefault();dismissOffer();}}}>
   <div class="onboarding-head"><div class="offer-date">NEW YEAR · JAN 1 ONLY</div><button type="button" class="onboarding-close" aria-label="Close New Year offer" onclick={dismissOffer}>×</button></div>
   <div class="offer-product">{#if offer.imageUrl}<img src={offer.imageUrl} alt={offer.productName}/>{/if}<div><h2>{offer.productName}</h2><strong class="offer-price">₹700 <small>each</small></strong><p>{offer.quantity} {offer.quantity===1?'bottle':'bottles'} · ₹{(offer.quantity*700).toLocaleString('en-IN')} total · prepaid online</p></div></div>
   <div class="offer-benefits"><strong>🎁 One FREE gift</strong><strong>🚚 FREE home delivery</strong></div>
   <p class="choice-note">One promotional order per verified customer. {#if offer.reserved}Original reserved quantity remains locked.{:else}Up to {offer.maxQuantity} {offer.maxQuantity===1?'bottle':'bottles'} in this order.{/if} One free gift per order. Ends 1 January 2027, midnight IST. Regular purchases are separate.</p>
   <label class="onboarding-choice offer-terms"><input type="checkbox" bind:checked={offerTermsAccepted}/><span><strong>I accept these offer terms.</strong><small><a href="?store=1&amp;policy=terms" target="_blank" rel="noopener noreferrer">Store Terms</a> · <a href="?store=1&amp;policy=privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a></small></span></label>
   {#if saved&&!saved.recorded}
    <label class="onboarding-choice offer-notifications"><input type="checkbox" bind:checked={offerNotifications} disabled={busy}/><span><strong>Optional: I agree to receive WELLWITH order updates, offers and reorder reminders through WhatsApp and app notifications.</strong><small>App includes payment, delivery and support alerts; WhatsApp includes invoices and service updates. Device permission and WhatsApp verification are separate.</small></span></label>
   {:else if saved?.recorded}<p class="choice-note">Your existing communication choices stay unchanged. Manage them in Account.</p>
   {:else}<p class="choice-note">You can apply the offer without changing communication choices. Review them in Account.</p>{/if}
   <button type="button" class="onboarding-continue" disabled={!offerTermsAccepted} onclick={applyOffer}>OK · Apply ₹700 offer</button>
   <button type="button" class="decline-link" onclick={dismissOffer}>Not now</button>
 </dialog>
{:else if visible}
 <dialog class="communication-onboarding" aria-label="WELLWITH offers and updates" use:presentOnboarding oncancel={cancelOnboarding} onkeydown={(event)=>{if(event.key==='Escape'){event.preventDefault();later();}}}>
   <div class="onboarding-head"><div class="onboarding-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></div><button type="button" class="onboarding-close" aria-label="Close and continue shopping" onclick={later}>×</button></div>
   <h2>Stay updated with WELLWITH</h2>
   <label class="onboarding-choice"><input type="checkbox" checked={onboardingSelected} onchange={onboardingChanged} disabled={busy}/><span><strong>Yes, I agree to receive WELLWITH offers and updates through app notifications and WhatsApp.</strong><small>App: order, payment, delivery and support updates, offers and reorder reminders. WhatsApp: offers and reorder reminders only, subject to number verification and valid sending permission.</small></span></label>
   <p class="choice-note">Optional. Device permission is separate. Keep shopping or change your choices in Account. <a href="?store=1&amp;policy=terms" target="_blank" rel="noopener noreferrer">Terms</a> · <a href="?store=1&amp;policy=privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a></p>
   {#if busy}<p class="choice-note" role="status">Saving your choice…</p>{/if}
   {#if error}<p class="communication-error" role="alert">{error} <button type="button" class="text" onclick={()=>void load()} disabled={busy}>Reload choices</button></p>{/if}
   <button type="button" class="onboarding-continue" disabled={busy||!onboardingSelected} onclick={continueOnboarding}>{busy?'Saving…':'Continue'}</button><div class="onboarding-actions"><button type="button" class="decline-link" disabled={busy} onclick={declineOnboarding}>No thanks</button><button type="button" class="decline-link" onclick={later}>Skip for now</button></div>
 </dialog>
{/if}
{#if children}{@render children()}{/if}
{#if profile}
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
   {#if saved?.recorded&&saved.choices.whatsappService}<OrderServicePermission {uid}/>{/if}
   {#if saved?.recorded&&saved.choices.appOrder}
    <div class="device-inline"><span>Device notifications: <strong>{deviceOn===true?'On':deviceOn===false?'Off':'Not confirmed'}</strong></span>{#if deviceOn!==true}<button type="button" class="preferences-link" disabled={deviceBusy||busy} onclick={()=>void enableDevice()}>Enable on this device</button>{:else}<button type="button" class="preferences-link" disabled={deviceBusy||busy} onclick={()=>void testDevice()}>Send test to this device</button>{#if customize}<button type="button" class="preferences-link" disabled={deviceBusy||busy} onclick={()=>void disableDevice()}>Turn off on this device</button>{/if}{/if}</div>
   {/if}
  {/if}
 </section>
{/if}
<style>
 .new-year-offer-dialog[open]{gap:8px;padding:15px}.offer-date{font-size:11px;font-weight:800;letter-spacing:.06em;color:#17634b}.offer-product{display:flex;align-items:center;gap:12px}.offer-product img{width:70px;height:86px;object-fit:contain;border-radius:10px;background:#f5f8f4}.offer-product h2{font-size:18px}.offer-product p{font-size:12px;margin:2px 0;color:#53645c}.offer-price small{font-size:14px}.offer-price{display:block;font-size:30px;line-height:1.15;color:#17634b}.offer-benefits{display:flex;gap:8px;flex-wrap:wrap;font-size:12px;color:#17634b}.offer-terms{padding:7px!important;border-color:#17634b!important}.offer-notifications{padding:7px!important}.offer-notifications strong{font-size:12px!important}.offer-notifications small{font-size:11px!important}.offer-terms a{color:#17634b;text-decoration:underline}.new-year-offer-dialog .choice-note{font-size:11px}.new-year-offer-dialog .decline-link{min-height:40px;padding:4px 12px}
 .communication-card{padding:clamp(16px,3vw,24px);display:grid;gap:12px}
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
 @media(max-width:360px){.choice-group label{padding:9px}.choice-group small{font-size:11px}h2{font-size:21px}}
 .all-choices{display:flex;align-items:flex-start;gap:12px;border:2px solid #17634b;background:#e5f2ea;border-radius:13px;padding:12px;margin:0;cursor:pointer;box-shadow:0 3px 9px #17634b18}
 .all-choices input{width:20px;height:20px;margin:2px 0 0;flex:none;accent-color:#17634b}.all-choices strong{display:block;font-size:14px;color:#17342b}.all-choices small{display:block;font-size:12px;line-height:1.4;font-weight:400;color:#53645c;margin:4px 0 0}
 .preferences-link{justify-self:start;min-height:36px;padding:4px 0;background:transparent;border:0;color:#17634b;text-decoration:underline;font-size:12px;font-weight:650}
 .communication-card{gap:8px;padding:14px}
 .communication-head h2{font-size:20px;margin:0}
 .choice-group label{padding:8px}.communication-actions{gap:6px}
 .decline-link{justify-self:center;min-height:44px;padding:8px 14px;background:none;border:none;color:#53645c;font-size:12px;text-decoration:underline;cursor:pointer}
 .device-inline{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 10px;padding:8px 10px;background:#f5f8f4;border:1px solid #dce7df;border-radius:9px;color:#53645c;font-size:12px}.device-inline strong{color:#17634b}.device-inline .preferences-link{margin:0}
 .communication-card{margin:0 0 16px;padding:12px 14px;gap:5px;border-radius:12px;box-shadow:none;background:#fff}
 .communication-card .communication-head{align-items:center}.communication-card .communication-head h2{font-size:15px;font-weight:700;letter-spacing:0}
 .communication-card .saved-badge{padding:3px 8px;font-size:11px}
 .communication-card .all-choices{border:1px solid #dce7df;background:#fff;box-shadow:none;padding:8px 10px;min-height:44px;gap:9px;border-radius:9px}
 .communication-card .all-choices input{width:16px;height:16px;margin-top:2px}.communication-card .all-choices strong{font-size:13px}.communication-card .all-choices small{font-size:12px;line-height:1.45}
 .communication-card .preferences-link{min-height:44px;font-size:12px}.communication-card .device-inline{padding:4px 8px;background:transparent;border:0}.communication-card .choice-note{font-size:12px}
 .communication-onboarding{position:fixed;inset:0;margin:auto;width:min(calc(100% - 28px),440px);max-height:calc(100dvh - 28px);max-width:100%;overflow:auto;overscroll-behavior:contain;padding:20px;border:1px solid #cbded0;border-radius:22px;background:#fff;color:#17342b;box-sizing:border-box;box-shadow:0 16px 64px #15352b40;z-index:1000;}
 .communication-onboarding[open]{display:grid;gap:12px}
 .communication-onboarding::backdrop{background:#142b2385}
 .onboarding-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
 .onboarding-icon{display:grid;place-items:center;width:46px;height:46px;border-radius:14px;background:#e5f2ea;color:#17634b}.onboarding-icon svg{width:25px;height:25px}
 .onboarding-close{width:44px;height:44px;flex:none;border:0;border-radius:50%;background:#f5f8f4;color:#17342b;font-size:25px;line-height:1;cursor:pointer}
 .onboarding-close:focus-visible,.onboarding-actions button:focus-visible,.onboarding-choice input:focus-visible{outline:2px solid #17634b;outline-offset:3px}
 .communication-onboarding h2{font-size:22px;letter-spacing:-.02em}
 .onboarding-choice{display:flex;align-items:flex-start;gap:10px;padding:10px;border-radius:10px;background:#e5f2ea;min-height:44px;cursor:pointer}
 .onboarding-choice input{width:20px;height:20px;flex:none;margin:2px 0 0;accent-color:#17634b}
 .onboarding-choice strong{display:block;font-size:13px;line-height:1.4}.onboarding-choice small{display:block;margin-top:5px;font-size:12px;line-height:1.4;color:#53645c}
 .onboarding-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}.onboarding-continue{min-height:44px;border:1px solid #17634b;background:#17634b;color:white;font-weight:750;border-radius:11px;padding:12px;cursor:pointer;font-size:15px}.onboarding-continue:disabled{background:#dce7df;border-color:#dce7df;color:#456357;cursor:not-allowed}.onboarding-continue:focus-visible{outline:2px solid #17634b;outline-offset:3px}
 .onboarding-actions .decline-link{padding:6px 10px;font-size:13px;min-height:44px}
 @media(max-width:360px){.communication-onboarding{padding:14px;border-radius:17px}.communication-onboarding[open]{gap:9px}.communication-onboarding h2{font-size:20px}.onboarding-choice{padding:8px}}
</style>
