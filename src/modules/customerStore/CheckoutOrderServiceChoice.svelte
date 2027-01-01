<script lang="ts">
 import {onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {STORE_COMMUNICATION_VERSION,type StoreCommunicationChoices} from '../../../functions/src/customerStore/communicationPreferenceWording';
 import {requestStorePushPermission,registerAllowedStorePush,readStorePush} from './customerPush';
 type Saved={version:number;revision:number;recorded:boolean;choices:StoreCommunicationChoices;whatsappVerification:string};
 let {uid,registeredMobile,whatsappMobile,accepted=$bindable(false),onSaved=()=>{}}:{uid:string;registeredMobile:string;whatsappMobile:string;accepted?:boolean;onSaved?:()=>void}=$props();
 let busy=$state(false),preferenceNotice=$state(''),deviceNotice=$state(''),whatsappNotice=$state('');
 let alive=true;
 const sameAccount=()=>auth?.currentUser?.uid===uid;
 function reviewed(raw:unknown):Saved{
  const r=raw as Saved;
  if(r?.version!==STORE_COMMUNICATION_VERSION||!Number.isSafeInteger(r.revision)||r.revision<0||typeof r.recorded!=='boolean'||!r.choices||Object.keys(r.choices).sort().join(',')!=='appOffers,appOrder,whatsappOffers,whatsappService'||!Object.values(r.choices).every(v=>typeof v==='boolean')||r.whatsappVerification!=='separate_verification_required')throw Error('Communication choices not confirmed');
  return r;
 }
 function iosBrowserRequiresInstall(){
  const ios=/iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const standalone=(navigator as Navigator&{standalone?:boolean}).standalone===true||window.matchMedia('(display-mode: standalone)').matches;
  return ios&&!standalone;
 }
 function change(event:Event){
  const selected=(event.currentTarget as HTMLInputElement).checked;
  accepted=selected;
  if(!selected||busy||!sameAccount())return;
  // Native permission MUST be requested directly inside the checkbox gesture,
  // before awaiting account reads/writes. Safari iOS Web Push requires install.
  const needsInstall=iosBrowserRequiresInstall();
  const permission=needsInstall?Promise.resolve(false):requestStorePushPermission().catch(()=>false);
  void saveChoice(permission,needsInstall,whatsappMobile,registeredMobile);
 }
 async function saveChoice(permission:Promise<boolean>,needsInstall:boolean,chosenWhatsApp:string,registered:string){
  busy=true;preferenceNotice='';deviceNotice='';whatsappNotice='';
  try{
   if(!functions||!sameAccount())throw Error('Choice not confirmed');
   const call=httpsCallable(functions,'manageCustomerStoreCommunicationPreferences',{timeout:10000});
   const old=reviewed((await call({action:'read'})).data);
   if(!sameAccount())return;
   // A required order/terms acknowledgement is NOT a marketing opt-in.
   // Preserve both existing offer preferences without adding a new offer grant.
   const exactRegistered=!!chosenWhatsApp&&chosenWhatsApp===registered;
   const choices={...old.choices,appOrder:true,whatsappService:exactRegistered?true:old.choices.whatsappService};
   const r=reviewed((await call({action:'save',version:STORE_COMMUNICATION_VERSION,expectedRevision:old.revision,choices})).data);
   if(!sameAccount())return;
   if(!r.recorded||!Object.keys(choices).every(key=>r.choices[key as keyof StoreCommunicationChoices]===choices[key as keyof StoreCommunicationChoices])||r.revision<old.revision)throw Error('Choice not confirmed');
   onSaved();
   // Registration is separate from browser permission, and only follows a
   // confirmed service preference. Never register under another account.
   const device=(async()=>{
    try{
     const allowed=await permission;
     if(!sameAccount())return;
     if(!allowed){if(alive)deviceNotice=needsInstall?'For iPhone app alerts, add WELLWITH to your Home Screen.':'Device notifications are not enabled. You can still pay.';return;}
     const existing=await readStorePush();if(!sameAccount())return;
     // Do not add marketing to a new device or overwrite an existing
     // device's separately saved marketing state from the checkout tick.
     const result=existing.enabled?existing:await registerAllowedStorePush(false,uid);
     if(alive&&sameAccount())deviceNotice=result.enabled?'App alerts enabled on this device.':'Device alerts not confirmed. You can still pay.';
    }catch{if(alive&&sameAccount())deviceNotice='Device alerts not confirmed. You can still pay.';}
   })();
   // Read the canonical signed grant; checkout never issues a challenge
   // or fabricates a WhatsApp grant. Account retains the one-time action.
   const whatsapp=(async()=>{
    try{
     if(!functions||!sameAccount())return;
     if(!chosenWhatsApp){if(alive)whatsappNotice='No WhatsApp updates requested for this order.';return;}
     if(!exactRegistered){if(alive)whatsappNotice='WhatsApp notices requested; delivery depends on approved templates.';return;}
     const reply=(await httpsCallable(functions,'manageCustomerStoreOrderServiceEnrollment',{timeout:10000})({action:'status'})).data as {state?:string};
     if(!alive||!sameAccount())return;
     whatsappNotice=reply?.state==='granted'?'WhatsApp order updates verified.':reply?.state==='withdrawn_review_required'||reply?.state==='identity_review_required'?'WhatsApp tracking is paused or needs review.':'WhatsApp notices requested; delivery depends on approved templates.';
    }catch{if(alive&&sameAccount())whatsappNotice='WhatsApp tracking is not confirmed for this number.';}
   })();
   await Promise.all([device,whatsapp]);
  }catch{if(alive&&sameAccount())preferenceNotice='Order-update choices were not confirmed. You can still pay and review them in Account.';}
  finally{if(alive)busy=false;}
 }
 onDestroy(()=>{alive=false;});
</script>
<section class="checkout-whatsapp" aria-label="Checkout terms and order updates">
 <label class="service-choice"><input type="checkbox" checked={accepted} required onchange={change}/><span>I accept the Terms and Privacy Policy and agree to order updates via app alerts and the WhatsApp number I provide (if any).<small>I have permission to receive WELLWITH order updates at that number. No offers.</small></span></label>
 {#if accepted}
  {#if preferenceNotice}<small role="status">{preferenceNotice}</small>{/if}
  {#if deviceNotice||whatsappNotice}<small role="status">{[deviceNotice,whatsappNotice].filter(Boolean).join(' ')}</small>{/if}
 {/if}
</section>
<style>
 .checkout-whatsapp{display:grid;gap:2px;min-width:0;color:#17342b;font-size:13px}
 .checkout-whatsapp small{font-size:11px;line-height:1.3;color:#49675a;display:block}
 .service-choice{display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;margin:0}
 .service-choice input{flex:0 0 auto;margin:0;width:19px;height:19px}
 .service-choice span{font-weight:600;min-width:0;line-height:1.25}
 .service-choice small{font-weight:400;margin-top:2px}
</style>
