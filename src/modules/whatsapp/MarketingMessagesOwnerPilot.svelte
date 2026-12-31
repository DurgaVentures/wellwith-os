<script lang="ts">
 import {onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Choice={id:string;name:string;language:string};
 type EventChoice={id:string;eventName:string;legacy?:boolean};
 type Review={template:{id:string;kind:'static'|'install';name:string;body:string;header:string;footer:string;button:{label:string;url:string}|null;event:{id:string;label:string}|null;imageBinding?:{name:string}};reviewDigest:string;sendEnabled:boolean};
 type Challenge={challengeId:string;challengeText:string;ownerPhoneLast4:string;expiresAtMs:number};
 type Result={state:string;deliveryStatus?:string|null;providerCode?:number|null};
 let {actorUid,templates,events,disabled=false}:{actorUid:string;templates:Choice[];events:EventChoice[];disabled?:boolean}=$props();
 let templateId=$state(''),eventId=$state(''),imageId=$state(''),imageItems=$state<{id:string;name:string;mimeType:string;size:number}[]>([]),imageOpen=$state(false),review=$state<Review|null>(null),challenge=$state<Challenge|null>(null),result=$state<Result|null>(null),busy=$state(false),error=$state(''),copyNotice=$state('');
 let selected=$derived(templates.find(t=>t.id===templateId));
 const install='wellwith_exhibition_app_install_v1';
 const display=$derived(review?.template.event?review.template.body.replace('{{1}}',review.template.event.label):review?.template.body??'');
 let generation=0;onDestroy(()=>{generation++;});
 function reset(){generation++;review=null;challenge=null;result=null;error='';copyNotice='';}
 function resetTemplate(){eventId='';imageId='';imageOpen=false;imageItems=[];reset();}
 async function call(action:string,data:Record<string,unknown>={}){if(!functions||!actorUid||auth?.currentUser?.uid!==actorUid)throw Error('Current Super Admin sign-in required.');return (await httpsCallable(functions,'manageWhatsAppBroadcastCentre',{timeout:550000})({action,...data})).data;}
 function explain(e:unknown){const m=e instanceof Error?e.message:'';if(m.includes('requires an image header'))return 'This approved template requires an image. Choose a registered saved image.';if(m.includes('fresh verification code'))return 'Send the verification code from your own WhatsApp number first.';if(m.includes('Unique current Super Admin phone'))return 'Your Super Admin profile needs its own unique current WhatsApp number.';if(m.includes('test or verification is already pending'))return 'A verification is already pending. Wait for its expiry before generating another.';if(m.includes('paused, stopped or has competing')||m.includes('competing automation'))return 'Your own WhatsApp conversation has an active or held automation. Resolve it before testing.';if(m.includes('Current active Super Admin')||m.includes('Active Super Admin only'))return 'Only the active Super Admin can run this test.';if(m.includes('not supported'))return 'This approved template is not supported for the one-number test. Select an eligible text-only marketing template.';return 'The test could not be verified. Check its status before trying again.';}
 async function run<T>(work:()=>Promise<T>,apply:(v:T)=>void){if(disabled||busy||auth?.currentUser?.uid!==actorUid)return;const g=generation,u=actorUid;busy=true;error='';const current=()=>g===generation&&u===actorUid&&auth?.currentUser?.uid===u;try{const v=await work();if(current())apply(v);}catch(e){if(current())error=explain(e);}finally{if(current())busy=false;}}
 function request(){return {templateId,eventId:selected?.name===install?eventId:null,imageId:selected?.name===install?imageId||null:null};}
 function loadImages(){if(!functions)return;imageOpen=true;void run(async()=>(await httpsCallable(functions!,'manageWhatsAppMedia')({action:'list'})).data as {media?:{id:string;name:string;mimeType:string;size:number}[]},v=>{imageItems=(v.media??[]).filter(x=>typeof x.id==='string'&&typeof x.name==='string'&&['image/jpeg','image/png'].includes(x.mimeType)&&x.size>0&&x.size<=5*1024*1024);});}
 function reviewNow(){review=null;challenge=null;result=null;void run(()=>call('ownerMarketingPilotReview',request()) as Promise<Review>,v=>{if(v.template?.id===templateId&&/^[a-f0-9]{64}$/.test(v.reviewDigest))review=v;else error='Template review unavailable.';});}
 function issue(){if(!review?.sendEnabled)return;void run(()=>call('ownerMarketingPilotIssue') as Promise<Challenge>,v=>{if(/^[a-f0-9]{64}$/.test(v.challengeId)&&/^WW OWNER VERIFY [a-f0-9]{32}$/.test(v.challengeText))challenge=v;else error='The own-number test is not enabled.';});}
 async function copyCode(){if(!challenge)return;try{await navigator.clipboard.writeText(challenge.challengeText);copyNotice='Verification code copied.';}catch{copyNotice='Select and copy the code shown above.';}}
 function send(){if(!review?.sendEnabled||!challenge||result)return;const c=challenge,r=review;void run(()=>call('ownerMarketingPilotSend',{...request(),challengeId:c.challengeId,reviewDigest:r.reviewDigest,authorizeOneOwnNumber:true}) as Promise<Result>,v=>result=v);}
 function status(){if(!challenge)return;void run(()=>call('ownerMarketingPilotStatus',{challengeId:challenge!.challengeId}) as Promise<Result>,v=>{if(v.state!=='not_started')result=v;else error='No test message has been reserved yet.';});}
</script>
<div class="mm-owner-pilot">
 <strong>One own-number test</strong>
 <small>Separate from campaigns. No customer broadcast or payment. One message to your verified Super Admin WhatsApp number.</small>
 <label>Own-number test message<select bind:value={templateId} disabled={disabled||busy||!!challenge} onchange={resetTemplate}><option value="">Choose template</option>{#each templates as t(t.id)}<option value={t.id}>{t.name} · {t.language}</option>{/each}</select></label>
 {#if selected?.name===install}<label>Visited exhibition<select bind:value={eventId} disabled={disabled||busy||!!challenge} onchange={reset}><option value="">Select exact exhibition</option>{#each events.filter(e=>!e.legacy) as e(e.id)}<option value={e.id}>{e.eventName}</option>{/each}</select></label><button disabled={disabled||busy||!!challenge} onclick={loadImages}>Choose test header image</button>{#if imageOpen}<label>Own-test header image<select bind:value={imageId} disabled={disabled||busy||!!challenge} onchange={reset}><option value="">No image</option>{#each imageItems as item(item.id)}<option value={item.id}>{item.name}</option>{/each}</select></label>{#if !imageItems.length}<small>No eligible saved JPG/PNG image. Add one in the existing WhatsApp media library.</small>{/if}{/if}{/if}
 <button disabled={disabled||busy||!selected||selected.name===install&&!eventId||!!challenge} onclick={reviewNow}>{busy?'Checking…':'Preview own-number test'}</button>
 {#if review}
  <div class="pilot-preview">{#if review.template.imageBinding}<small>Verified header image: {review.template.imageBinding.name}</small>{/if}{#if review.template.header}<strong>{review.template.header}</strong>{/if}<p>{display}</p>{#if review.template.footer}<small>{review.template.footer}</small>{/if}{#if review.template.button}<small>{review.template.button.label} · {review.template.button.url}</small>{/if}</div>
  {#if !review.sendEnabled}<p role="status">Own-number sending is OFF pending reviewed release.</p>
  {:else if !challenge}<button disabled={disabled||busy} onclick={issue}>Get my verification code</button>
  {:else}
   <p>Send this exact code from your own WhatsApp ending {challenge.ownerPhoneLast4} to your connected WELLWITH business number.</p><code>{challenge.challengeText}</code><button disabled={disabled||busy} onclick={()=>void copyCode()}>Copy verification code</button>{#if copyNotice}<small role="status">{copyNotice}</small>{/if}
   {#if !result}<button disabled={disabled||busy} onclick={send}>Send one test to my verified number</button>{/if}
   <button disabled={disabled||busy} onclick={status}>Check test status</button>
  {/if}
 {/if}
 {#if result}<p role="status">Own-number attempt: {result.state.replaceAll('_',' ')}{result.deliveryStatus?' · '+result.deliveryStatus:''}{result.providerCode?' · Meta '+result.providerCode:''}.</p>{#if result.state==='verification_held'}<small>Verification was held because another automation or owner context changed. No message sent. Wait for the code to expire.</small>{:else if result.state==='image_upload_unknown'}<small>Image upload could not be confirmed; no WhatsApp message was sent. No automatic retry.</small>{:else if ['unknown','message_started','claimed','reserved','image_uploading'].includes(result.state)}<small>Do not retry. Wait for signed delivery status; no automatic resend.</small>{/if}{/if}
 {#if error}<p role="alert">{error}</p>{#if challenge&&!result}<button disabled={disabled||busy} onclick={status}>Check test status</button>{/if}{/if}
</div>
<style>
 .mm-owner-pilot{display:grid;gap:.5rem;min-width:0;border-top:1px solid #d8e4e0;padding-top:.7rem;margin-top:.5rem}.mm-owner-pilot p{margin:0;overflow-wrap:anywhere}.mm-owner-pilot button,.mm-owner-pilot select{min-height:44px;max-width:100%;border:1px solid #a8bfba;border-radius:.55rem;padding:.5rem;background:white;color:#17635c;font-weight:600}.mm-owner-pilot button:disabled{opacity:.5}.mm-owner-pilot label{display:grid;gap:.25rem}.pilot-preview{padding:.6rem;background:#f0f8f4;border-radius:.5rem;white-space:pre-wrap;overflow-wrap:anywhere}.mm-owner-pilot code{display:block;padding:.5rem;background:#f4f4f4;overflow-wrap:anywhere}
</style>
