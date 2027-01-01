<script lang="ts">
 import {onDestroy,onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 const ORDER_ONLY_PERMISSION_TEXT='Yes, send my WELLWITH order confirmations, packing, dispatch and delivery updates on WhatsApp.';
 let {uid,autoCheck=false,compact=false}:{uid:string;autoCheck?:boolean;compact?:boolean}=$props();
 let verification=$state('unknown'),busy=$state(false),notice=$state(''),url=$state(''),expiry=$state(0);
 let mounted=true,seq=0;
 const current=(s:number)=>mounted&&s===seq&&auth?.currentUser?.uid===uid;
 async function action(mode:'status'|'issue'){
  if(busy||!functions||auth?.currentUser?.uid!==uid)return;
  const stamp=++seq,f=functions;busy=true;notice='';if(mode==='issue'){url='';expiry=0;}
  try{const reply=(await httpsCallable(f,'manageCustomerStoreOrderServiceEnrollment',{timeout:20000})(mode==='issue'?{action:'issue',confirmed:true}:{action:'status'})).data as {state?:string;permissionText?:string;expiresAtMs?:number;contactMobile?:string};
   if(!current(stamp))return;
   if(reply?.state==='challenge_issued'&&mode==='issue'&&typeof reply.permissionText==='string'&&reply.permissionText.startsWith(ORDER_ONLY_PERMISSION_TEXT+' Code: ')&&/^[A-Za-z0-9_-]{22}$/.test(reply.permissionText.slice((ORDER_ONLY_PERMISSION_TEXT+' Code: ').length))&&typeof reply.contactMobile==='string'&&/^91[6-9]\d{9}$/.test(reply.contactMobile)&&typeof reply.expiresAtMs==='number'&&reply.expiresAtMs>Date.now()&&reply.expiresAtMs<=Date.now()+720000){verification='challenge';expiry=Math.min(reply.expiresAtMs,Date.now()+600000);url='https://wa.me/'+reply.contactMobile+'?text='+encodeURIComponent(reply.permissionText);notice='Send the prepared message from your registered WhatsApp number, then check verification here.';}
   else if(reply?.state==='granted'){verification='granted';url='';notice='Your WhatsApp order-update permission is verified.';}
   else if(reply?.state==='withdrawn_review_required'||reply?.state==='identity_review_required'){verification='held';url='';notice='Your number or previous withdrawal needs review. You can continue shopping.';}
   else if(reply?.state==='not_granted'){verification='not_granted';notice='WhatsApp number verification is not complete.';}
   else{notice='Verification could not be confirmed. Try again later.';url='';}
  }catch(e){if(current(stamp)){notice=String((e as {code?:string})?.code??'').includes('failed-precondition')?'Order-update verification is not available yet. You can continue shopping.':'Could not check verification. Try again later.';}}
  finally{if(current(stamp))busy=false;}
 }
 onMount(()=>{if(!autoCheck)return;void action('status');const returned=()=>{if(document.visibilityState==='visible'&&url&&!busy)void action('status');};document.addEventListener('visibilitychange',returned);return()=>document.removeEventListener('visibilitychange',returned);});
 onDestroy(()=>{mounted=false;seq++;});
</script>
<section class="verified-order-service" class:compact aria-label="Verify WhatsApp order updates">
 {#if !compact}<strong>WhatsApp order updates</strong><small>Optional · verify your registered number once. No marketing; reply STOP anytime.</small>{/if}
 {#if verification==='granted'}<small role="status">Verified permission</small>{:else}
 <div class="verify-controls"><button type="button" disabled={busy||verification==='held'} onclick={()=>void action('issue')}>{busy?'Checking…':verification==='challenge'?'Prepare a fresh code':'Verify WhatsApp number'}</button>{#if url}<a href={url} target="_blank" rel="noopener noreferrer" onclick={(e)=>{if(Date.now()>=expiry){e.preventDefault();url='';notice='Code expired. Prepare a fresh one.';}}}>Open WhatsApp</a>{/if}</div>
 {/if}
 {#if !compact||(verification!=='granted'&&(url||verification==='held'||verification==='unknown'))}<button type="button" disabled={busy} onclick={()=>void action('status')}>Check verification</button>{/if}
 {#if notice&&(!compact||verification!=='granted')}<small role="status">{notice}</small>{/if}
 {#if compact&&verification!=='granted'&&!url}<small>Verify once before paying. Optional; reply STOP anytime.</small>{/if}
</section>
<style>
 .verified-order-service.compact{padding:0;border:0;gap:4px;background:transparent}.verified-order-service{display:grid;gap:7px;padding:10px;border:1px solid #dce7df;border-radius:12px;min-width:0}small{line-height:1.4}.verify-controls{display:flex;flex-wrap:wrap;gap:8px}.verified-order-service button,.verified-order-service a{border-radius:8px;min-height:44px;padding:8px 12px;border:1px solid #dce7df;background:white;color:#175c43;font:inherit;font-size:13px;font-weight:650;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}.verified-order-service a{background:#175c43;color:white}button:disabled{opacity:.55;cursor:wait}
</style>