<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {STORE_COMMUNICATION_VERSION,type StoreCommunicationChoices} from '../../../functions/src/customerStore/communicationPreferenceWording';
 import OrderServicePermission from './OrderServicePermission.svelte';
 type Saved={version:number;revision:number;recorded:boolean;choices:StoreCommunicationChoices;whatsappVerification:string};
 let {uid,onSaved=()=>{}}:{uid:string;onSaved?:()=>void}=$props();
 let saved=$state<Saved|null>(null),busy=$state(false),loading=$state(true),error=$state('');
 let alive=true,seq=0;
 const current=(stamp:number)=>alive&&seq===stamp&&auth?.currentUser?.uid===uid;
 function reviewed(raw:unknown):Saved{
  const r=raw as Saved;
  if(r?.version!==STORE_COMMUNICATION_VERSION||!Number.isSafeInteger(r.revision)||r.revision<0||typeof r.recorded!=='boolean'||!r.choices||Object.keys(r.choices).sort().join(',')!=='appOffers,appOrder,whatsappOffers,whatsappService'||!Object.values(r.choices).every(v=>typeof v==='boolean')||r.whatsappVerification!=='separate_verification_required')throw Error('Communication choices not confirmed');
  return r;
 }
 async function load(){
  if(!alive||!functions||auth?.currentUser?.uid!==uid||busy)return;
  const stamp=++seq;loading=true;error='';
  try{const r=reviewed((await httpsCallable(functions,'manageCustomerStoreCommunicationPreferences',{timeout:10000})({action:'read'})).data);if(current(stamp))saved=r;}
  catch{if(current(stamp)){saved=null;error='Could not check your WhatsApp choice. You can still pay.';}}
  finally{if(current(stamp))loading=false;}
 }
 async function change(event:Event){
  const selected=(event.currentTarget as HTMLInputElement).checked,old=saved;if(!old||busy||loading||!functions||auth?.currentUser?.uid!==uid)return;
  const stamp=++seq;busy=true;error='';
  try{
   // Change only the explicit service preference. Never infer marketing, app
   // push permission, a verified mobile, a grant, or a purchase from this checkbox.
   const choices={...old.choices,whatsappService:selected};
   const r=reviewed((await httpsCallable(functions,'manageCustomerStoreCommunicationPreferences',{timeout:10000})({action:'save',version:STORE_COMMUNICATION_VERSION,expectedRevision:old.revision,choices})).data);
   if(!current(stamp))return;
   if(!r.recorded||!Object.keys(choices).every(key=>r.choices[key as keyof StoreCommunicationChoices]===choices[key as keyof StoreCommunicationChoices])||r.revision<old.revision)throw Error('Choice not confirmed');
   saved=r;onSaved();
  }catch{if(current(stamp)){saved=null;error='Choice not confirmed. Refresh before trying again. You can still pay.';}}
  finally{if(current(stamp))busy=false;}
 }
 onMount(()=>{void load();return()=>{alive=false;seq++;};});
</script>
<section class="checkout-whatsapp" aria-label="WhatsApp order updates at checkout">
 <strong>WhatsApp order updates <small>Optional</small></strong>
 {#if loading}<small role="status">Checking your saved choice…</small>
 {:else if saved}
 <label class="service-choice"><input type="checkbox" checked={saved.choices.whatsappService} disabled={busy} onchange={change}/><span>Send me WELLWITH service updates on my registered WhatsApp number.<small>Invoices, orders, delivery and support, not offers. Change this anytime.</small></span></label>
 {#if saved.recorded&&saved.choices.whatsappService}<OrderServicePermission {uid} autoCheck={true} compact={true}/>{:else}<small>You can pay without WhatsApp updates. Verify once before paying to receive them.</small>{/if}
 {#if busy}<small role="status">Saving your choice…</small>{/if}
 {:else}<small role="alert">{error}</small><button type="button" disabled={busy} onclick={()=>void load()}>Refresh choice</button>{/if}
</section>
<style>.checkout-whatsapp{display:grid;gap:6px;border:1px solid #dce7df;border-radius:9px;padding:9px;min-width:0;background:#f8fbf9;color:#17342b;font-size:13px}.checkout-whatsapp>strong{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}.checkout-whatsapp small{font-size:11px;line-height:1.35;color:#49675a;display:block}.service-choice{display:flex;align-items:flex-start;gap:8px;min-height:44px;cursor:pointer}.service-choice input{flex:0 0 auto;margin-top:3px;width:19px;height:19px}.service-choice span{font-weight:600;min-width:0}.service-choice small{font-weight:400;margin-top:3px}.checkout-whatsapp button{min-height:40px;border:1px solid #dce7df;background:white;border-radius:8px;color:#175c43;font:inherit}</style>
