<script lang="ts">
 import {onMount} from 'svelte';
 import {auth} from '../../services/firebase/client';
 import {readStorePush,enableStorePush,storePushSupported} from './customerPush';
 let {uid,openProfile}:{uid:string;openProfile:()=>void}=$props();
 let visible=$state(false),supported=$state(false),busy=$state(false),marketing=$state(false),error=$state(''),denied=$state(false);
 let disposed=false;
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
  try{const state=await enableStorePush(marketing);if(current()&&state.enabled)hide();}
  catch(e){if(current()){denied=Notification.permission==='denied';error=e instanceof Error?e.message:'Could not enable notifications.';}}
  finally{if(current())busy=false;}
 }
</script>
{#if visible}
<section class="store-push-invite" aria-label="Notification invitation">
 <div class="invite-head"><span class="invite-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></span><div><h2>Stay updated with WELLWITH</h2><p>Get order progress and support replies on this device.</p></div><button class="later" type="button" onclick={hide} disabled={busy} aria-label="Not now">Not now</button></div>
 {#if supported&&!denied}
  <label class="invite-choice"><input type="checkbox" bind:checked={marketing} disabled={busy}/><span>Also receive offers and reorder reminders <small>Optional. You can change this in your profile.</small></span></label>
  <button class="enable" type="button" onclick={()=>void allow()} disabled={busy}>{busy?'Enabling…':'Enable notifications'}</button>
 {:else}
  <p class="tip">{denied?'Notifications are blocked in your browser settings. You can enable them there and manage preferences in your profile.':'On iPhone, add WELLWITH Store to your Home Screen and open the installed app. Other devices must support web push.'}</p>
  <button class="enable" type="button" onclick={()=>{hide();openProfile();}}>Notification settings</button>
 {/if}
 {#if error}<p class="invite-error" role="alert">{error}</p>{/if}
</section>
{/if}
<style>
 .store-push-invite{box-sizing:border-box;display:grid;gap:9px;max-width:100%;margin:10px 0 14px;padding:12px 14px;border:1px solid #dce8db;border-radius:14px;background:linear-gradient(130deg,#f0f7ed,#fff);color:#284333}
 .invite-head{display:flex;align-items:center;gap:10px;min-width:0}.invite-icon{display:grid;place-items:center;flex:0 0 36px;height:36px;border-radius:10px;background:#dcebd8;color:#315d45}.invite-head>div{flex:1;min-width:0}.invite-head h2{font-size:15px;line-height:1.25;margin:0}.invite-head p{font-size:12px;color:#536b58;margin:4px 0 0;line-height:1.35}.later{border:0;background:transparent;color:#44614b;font-size:12px;font-weight:700;min-height:38px;padding:4px 6px;white-space:nowrap;cursor:pointer}
 .invite-choice{display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:1.35}.invite-choice input{width:18px;height:18px;margin:0;flex:none;accent-color:#315d45}.invite-choice small{display:block;color:#657b67;font-size:11px;padding-top:2px}
 .enable{min-height:42px;justify-self:start;border:1px solid #315d45;border-radius:9px;background:#315d45;color:white;font-size:13px;font-weight:650;padding:8px 16px;cursor:pointer}.enable:disabled,.later:disabled{opacity:.6;cursor:default}.tip,.invite-error{font-size:12px;line-height:1.4;margin:0}.tip{color:#536b58}.invite-error{color:#993a2b}
 @media(max-width:420px){.enable{width:100%}.store-push-invite{padding:10px}.invite-head h2{font-size:14px}}
</style>
