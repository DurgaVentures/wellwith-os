<script lang="ts">
 import {onMount} from 'svelte';
 import {readStorePush,enableStorePush,disableStorePush,storePushSupported,type PushStatus} from './customerPush';
 let {accountOffers}:{accountOffers?:boolean}=$props();
 let pushState=$state<PushStatus>({enabled:false,marketing:false,bindingId:''}),supported=$state(false),busy=$state(true),marketing=$state(false),error=$state(''),notice=$state(''),pendingDisable=$state(false);
 onMount(()=>{void load();});
 async function load(){busy=true;try{supported=await storePushSupported();if(supported){pushState=await readStorePush();marketing=pushState.marketing;}}catch(e){error=e instanceof Error?e.message:'Notification status unavailable.';}finally{busy=false;}}
 async function save(){if(busy)return;busy=true;error='';notice='';try{pushState=await enableStorePush(accountOffers??marketing);pendingDisable=false;notice='Notifications enabled on this device.';}catch(e){error=e instanceof Error?e.message:'Could not enable notifications.';}finally{busy=false;}}
 async function disable(){if(busy)return;busy=true;error='';notice='';try{await disableStorePush();pushState={enabled:false,marketing:false,bindingId:''};pendingDisable=false;marketing=false;notice='Notifications disabled on this device.';}catch(e){pendingDisable=true;error='Alerts are hidden on this device. Could not update the server; retry when connected.';}finally{busy=false;}}
</script>
<section class="push-card" aria-label="Store notifications">
 <div class="push-head"><span class="push-icon" aria-hidden="true">♧</span><div><h2>Notifications</h2><p>Order updates and support replies on this device.</p></div><span class:enabled={pushState.enabled} class="push-badge">{busy?'Checking…':pendingDisable?'Retry off':pushState.enabled?'On':'Off'}</span></div>
 {#if error}<p class="push-error" role="alert">{error}</p>{/if}
 {#if notice}<p class="push-success" role="status">{notice}</p>{/if}
 {#if supported}
  {#if accountOffers===undefined}<label class="marketing-choice"><input type="checkbox" bind:checked={marketing} disabled={busy}/><span>Also receive WELLWITH offers and reorder reminders <small>Optional; order updates work without this.</small></span></label>{:else}<p class="push-tip">App offers are {accountOffers?'allowed':'off'} in your account preferences. Device permission is managed here.</p>{/if}
  <div class="push-actions"><button type="button" class="push-primary" disabled={busy} onclick={()=>void save()}>{pushState.enabled?'Save preferences':'Enable order notifications'}</button>{#if pushState.enabled||pendingDisable}<button type="button" class="push-secondary" disabled={busy} onclick={()=>void disable()}>Turn off</button>{/if}</div>
 {:else if !busy}<p class="push-tip">If you use an iPhone, install the WELLWITH Store on your Home Screen and open the installed app to enable supported notifications.</p>{/if}
</section>
<style>
 .push-card{border:1px solid #dce9dd;background:white;border-radius:13px;padding:13px;margin:12px 0;display:grid;gap:10px;color:#2a4131}.push-head{display:flex;gap:9px;align-items:center}.push-icon{display:grid;place-items:center;flex:0 0 36px;height:36px;background:#eaf3e8;border-radius:10px;color:#315d45;font-size:19px}.push-head>div{min-width:0;flex:1}.push-head h2{margin:0;font-size:16px}.push-head p{margin:4px 0 0;font-size:12px;color:#637b67}.push-badge{background:#f2f3ef;color:#607267;white-space:nowrap;border-radius:20px;padding:5px 8px;font-size:11px;font-weight:700}.push-badge.enabled{background:#e1f4e2;color:#256940}.marketing-choice{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.4}.marketing-choice input{width:18px;height:18px;accent-color:#315d45;flex:none}.marketing-choice small{display:block;color:#637b67;font-size:11px}.push-actions{display:flex;gap:7px}.push-actions button{min-height:44px;padding:8px 11px;border-radius:9px;font-size:12px;font-weight:700}.push-primary{flex:1;background:#315d45;color:#fff;border:1px solid #315d45}.push-secondary{border:1px solid #dce7de;background:#f6faf6;color:#315d45}.push-actions button:disabled{opacity:.6}.push-tip,.push-error,.push-success{margin:0;font-size:12px;line-height:1.4}.push-tip{color:#657b68}.push-error{color:#993a2b}.push-success{color:#2f7744}

 .push-card{border-radius:16px;border-color:#dce7df;padding:clamp(15px,2vw,22px);gap:14px;box-shadow:0 8px 25px #183c2710;color:#17342b}
 .push-head h2{font-size:20px}.push-head p{font-size:13px;color:#53645c}
 .push-icon{background:#e5f2ea;color:#17634b;border-radius:12px;flex-basis:40px;height:40px}
 .push-actions button{font-size:14px;border-radius:12px;min-height:46px}
 .push-primary{background:#17634b;border-color:#17634b}
 .marketing-choice{font-size:14px}.marketing-choice small{font-size:12px;color:#53645c}
 @media(max-width:360px){.push-actions{flex-direction:column}}
</style>
