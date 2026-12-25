<script lang="ts">
 import {onMount} from 'svelte';
 import {auth} from '../../services/firebase/client';
 import {readStorePush,enableStorePush,storePushSupported} from './customerPush';
 let {uid,openProfile,accountOffers}:{uid:string;openProfile:()=>void;accountOffers?:boolean}=$props();
 let visible=$state(false),supported=$state(false),busy=$state(false),marketing=$state(false),error=$state(''),denied=$state(false);
 let disposed=false;
 let dialog=$state<HTMLDialogElement|null>(null);
 $effect(()=>{if(visible&&dialog&&!dialog.open)dialog.showModal();});
 function decline(event:Event){event.preventDefault();if(!busy)hide();}
 const current=()=>!disposed&&auth?.currentUser?.uid===uid;
 // A dismissal is local to this signed-in account and device; it is not a
 // grant or withdrawal of server-side consent. Settings remain available.
 const key=()=> 'wellwith-store-push-invite-v1:'+uid;
 function dismissed(){try{return localStorage.getItem(key())==='dismissed';}catch{return false;}}
 function hide(){if(!current())return;try{localStorage.setItem(key(),'dismissed');}catch{}visible=false;}
 onMount(()=>{
  void (async()=>{
   if(!uid||!current()||dismissed())return;
   supported=await storePushSupported();
   if(!current())return;
   denied=supported&&Notification.permission==='denied';
   if(supported){try{const state=await readStorePush();if(!current()||state.enabled)return;}catch{if(!current())return;}}
   if(current())visible=true;
  })();
  return ()=>{disposed=true;};
 });
 async function allow(){
  if(!current()||busy||!supported||denied)return;
  busy=true;error='';
  try{const state=await enableStorePush(accountOffers??marketing);if(current()&&state.enabled)hide();}
  catch(e){if(current()){denied=Notification.permission==='denied';error=e instanceof Error?e.message:'Could not enable notifications.';}}
  finally{if(current())busy=false;}
 }
</script>
{#if visible}
<dialog class="store-push-dialog" bind:this={dialog} aria-labelledby="push-invite-heading" aria-describedby="push-invite-description" oncancel={decline}>
 <div class="invite-content">
  <span class="invite-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></span>
  <small class="eyebrow">WELLWITH STORE</small>
  <h2 id="push-invite-heading">Stay updated on your orders</h2>
  <p id="push-invite-description">Receive delivery progress, payment updates and support replies right on this device.</p>
  {#if supported&&!denied}
   {#if accountOffers===undefined}<label class="invite-choice"><input type="checkbox" bind:checked={marketing} disabled={busy}/><span>Also receive offers and reorder reminders<small>Optional. Change your preferences anytime.</small></span></label>{:else}<p class="tip">Your separate offers choice is saved in Communication preferences.</p>{/if}
   <button class="enable" type="button" onclick={()=>void allow()} disabled={busy}>{busy?'Enabling…':'Enable notifications'}</button>
  {:else}
   <p class="tip">{denied?'Notifications are blocked in your browser settings. You can enable them there and manage preferences in your profile.':'On iPhone, add WELLWITH Store to your Home Screen and open the installed app. Other devices must support web push.'}</p>
   <button class="enable" type="button" onclick={()=>{hide();openProfile();}}>Notification settings</button>
  {/if}
  {#if error}<p class="invite-error" role="alert">{error}</p>{/if}
  <button class="later" type="button" onclick={hide} disabled={busy}>No thanks</button>
  <small class="privacy-note">Your choice won’t affect shopping or checkout.</small>
 </div>
</dialog>
{/if}
<style>
 .store-push-dialog{box-sizing:border-box;border:1px solid #dce8db;border-radius:22px;background:#fff;color:#284333;width:min(420px,calc(100vw - 28px));max-height:calc(100dvh - 32px);overflow:auto;padding:0;margin:auto;box-shadow:0 18px 65px #102a1752}
 .store-push-dialog::backdrop{background:#172c225e;backdrop-filter:blur(3px)}
 .invite-content{padding:24px 20px 18px;display:grid;gap:11px;text-align:center}
 .invite-icon{display:grid;place-items:center;justify-self:center;width:58px;height:58px;border-radius:18px;background:#e7f1e4;color:#315d45;margin-bottom:3px}
 .eyebrow{font-size:10px;font-weight:750;color:#61815b;letter-spacing:1.5px}
 h2{font-size:22px;line-height:1.2;margin:0;font-weight:750;letter-spacing:-.25px}
 #push-invite-description{color:#536b58;margin:0;font-size:14px;line-height:1.45}
 .invite-choice{display:flex;align-items:flex-start;gap:9px;text-align:left;border:1px solid #e2eae0;background:#f5f8f3;border-radius:12px;padding:12px;font-size:13px;line-height:1.35}
 .invite-choice input{width:19px;height:19px;margin:1px 0 0;flex:none;accent-color:#315d45}
 .invite-choice small{display:block;font-size:11px;color:#657b67;padding-top:3px}
 .enable,.later{box-sizing:border-box;width:100%;min-height:46px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer}
 .enable{border:1px solid #315d45;background:#315d45;color:#fff}.later{background:#fff;color:#315d45;border:1px solid #dce8db}
 .enable:disabled,.later:disabled{opacity:.6;cursor:default}.tip,.invite-error,.privacy-note{font-size:12px;line-height:1.4;margin:0}.tip,.privacy-note{color:#536b58}.invite-error{color:#993a2b}
 @media(max-width:360px){.invite-content{padding:16px 14px 14px;gap:8px}h2{font-size:20px}.invite-icon{width:45px;height:45px}}
</style>
