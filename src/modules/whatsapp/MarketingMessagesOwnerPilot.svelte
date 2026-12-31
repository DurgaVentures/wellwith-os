<script lang="ts">
 import {onDestroy,onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Choice={id:string;name:string;language:string};
 type EventChoice={id:string;eventName:string;legacy?:boolean};
 type Review={template:{id:string;kind:'static'|'install'|'new_year';name:string;body:string;header:string;footer:string;button:{label:string;url:string}|null;event:{id:string;label:string}|null;imageBinding?:{name:string}};reviewDigest:string;sendEnabled:boolean};
 type Challenge={challengeId:string;challengeText?:string;ownerPhoneLast4:string;expiresAtMs:number;state?:'issued'|'captured'|'consumed'|'held'};
 type Resume={state:string;challengeId?:string;ownerPhoneLast4?:string;expiresAtMs?:number;attempt?:Result};
 type Result={state:string;deliveryStatus?:string|null;providerCode?:number|null};
 let {actorUid,templates,events,disabled=false}:{actorUid:string;templates:Choice[];events:EventChoice[];disabled?:boolean}=$props();
 let templateId=$state(''),eventId=$state(''),imageId=$state(''),imageItems=$state<{id:string;name:string;mimeType:string;size:number}[]>([]),imageOpen=$state(false),review=$state<Review|null>(null),challenge=$state<Challenge|null>(null),result=$state<Result|null>(null),busy=$state(false),error=$state(''),copyNotice=$state('');
 let selected=$derived(templates.find(t=>t.id===templateId));
 const isExhibition=(name:string|undefined)=>name==='wellwith_exhibition_app_install_v1'||name==='new_year_2027_exhibition_offer';
 const display=$derived(review?.template.event?review.template.body.replace('{{1}}',review.template.event.label):review?.template.body??'');
 let generation=0;onDestroy(()=>{generation++;});onMount(()=>{resume(false);});
 const selectionLocked=$derived(!!challenge&&!(challenge.state==='captured'&&!challenge.challengeText&&!result));
 const issueBlocked=$derived(!!result&&['another_test_pending','verification_unavailable','release_disabled'].includes(result.state));
 const canSend=$derived(!!challenge&&!result&&(!!challenge.challengeText||challenge.state==='captured'));
 function reset(){generation++;review=null;if(!challenge)result=null;error='';copyNotice='';}
 function resetTemplate(){eventId='';imageId='';imageOpen=false;imageItems=[];reset();}
 async function call(action:string,data:Record<string,unknown>={}){if(!functions||!actorUid||auth?.currentUser?.uid!==actorUid)throw Error('Current Super Admin sign-in required.');return (await httpsCallable(functions,'manageWhatsAppBroadcastCentre',{timeout:550000})({action,...data})).data;}
 function explain(e:unknown){const m=e instanceof Error?e.message:'';if(m.includes('requires an image header'))return 'This approved template requires an image. Choose a registered saved image.';if(m.includes('fresh verification code'))return 'Send the verification code from your own WhatsApp number first.';if(m.includes('Unique current Super Admin phone'))return 'Your Super Admin profile needs its own unique current WhatsApp number.';if(m.includes('test or verification is already pending'))return 'A verification is already pending. Check its status here; do not generate another.';if(m.includes('paused, stopped or has competing')||m.includes('competing automation'))return 'Your own WhatsApp conversation has an active or held automation. Resolve it before testing.';if(m.includes('Current active Super Admin')||m.includes('Active Super Admin only'))return 'Only the active Super Admin can run this test.';if(m.includes('not supported'))return 'This approved template is not supported for the one-number test. Select an eligible text-only marketing template.';return 'The test could not be verified. Check its status before trying again.';}
 async function run<T>(work:()=>Promise<T>,apply:(v:T)=>void){if(disabled||busy||auth?.currentUser?.uid!==actorUid)return;const g=generation,u=actorUid;busy=true;error='';const current=()=>g===generation&&u===actorUid&&auth?.currentUser?.uid===u;try{const v=await work();if(current())apply(v);}catch(e){if(current())error=explain(e);}finally{if(current())busy=false;}}
 function request(){return {templateId,eventId:isExhibition(selected?.name)?eventId:null,imageId:isExhibition(selected?.name)?imageId||null:null};}
 function loadImages(){if(!functions)return;imageOpen=true;void run(async()=>(await httpsCallable(functions!,'manageWhatsAppMedia')({action:'list'})).data as {media?:{id:string;name:string;mimeType:string;size:number}[]},v=>{imageItems=(v.media??[]).filter(x=>typeof x.id==='string'&&typeof x.name==='string'&&['image/jpeg','image/png'].includes(x.mimeType)&&x.size>0&&x.size<=5*1024*1024);});}
 function applyResume(v:Resume,manual=false){
  if(v.state==='not_started'){if(!challenge||!challenge.challengeText){challenge=null;result=null;if(manual)copyNotice='No current verification. Preview a message to start one.';}return;}
  if(v.state==='expired'){challenge=null;result={state:'expired'};copyNotice='Verification expired. Preview and request a fresh code when ready.';return;}
  if(['another_test_pending','verification_unavailable','release_disabled'].includes(v.state)){challenge=null;result={state:v.state};return;}
  if(!['issued','captured','consumed','held'].includes(v.state)||!v.challengeId||!/^[a-f0-9]{64}$/.test(v.challengeId)||!v.ownerPhoneLast4||!/^\d{4}$/.test(v.ownerPhoneLast4)||!Number.isSafeInteger(v.expiresAtMs)){error='Current verification status unavailable.';return;}
  const previous=challenge;challenge={challengeId:v.challengeId,ownerPhoneLast4:v.ownerPhoneLast4,expiresAtMs:v.expiresAtMs!,state:v.state as Challenge['state'],...(previous?.challengeId===v.challengeId&&previous.challengeText?{challengeText:previous.challengeText}:{})};
  result=v.state==='consumed'?(v.attempt??{state:'verification_held'}):v.state==='held'?{state:'verification_held'}:null;
  copyNotice='';
 }
 function resume(manual=true){void run(()=>call('ownerMarketingPilotResume') as Promise<Resume>,v=>applyResume(v,manual));}
 function reviewNow(){review=null;if(!challenge)result=null;void run(async()=>{const r=await call('ownerMarketingPilotReview',request()) as Review;let v:Resume|undefined;if(r.sendEnabled&&!challenge){try{v=await call('ownerMarketingPilotResume') as Resume;}catch{/* Issue will explain a missing owner number; preview remains visible. */}}return {r,v};},({r,v})=>{if(r.template?.id===templateId&&/^[a-f0-9]{64}$/.test(r.reviewDigest)){review=r;if(v)applyResume(v);}else error='Template review unavailable.';});}
 function issue(){if(!review?.sendEnabled||issueBlocked)return;void run(async()=>{try{return await call('ownerMarketingPilotIssue') as Challenge;}catch(e){if(e instanceof Error&&e.message.includes('test or verification is already pending'))return await call('ownerMarketingPilotResume') as Resume;throw e;}},v=>{if('state'in v&&!('challengeText'in v)){applyResume(v as Resume,true);return;}const c=v as Challenge;if(/^[a-f0-9]{64}$/.test(c.challengeId)&&/^WW OWNER VERIFY [a-f0-9]{32}$/.test(c.challengeText??'')){challenge={...c,state:'issued'};result=null;copyNotice='';}else error='The own-number test is not enabled.';});}
 async function copyCode(){if(!challenge?.challengeText)return;try{await navigator.clipboard.writeText(challenge.challengeText);copyNotice='Verification code copied.';}catch{copyNotice='Select and copy the code shown above.';}}
 function send(){if(!review?.sendEnabled||!challenge||!canSend)return;const c=challenge,r=review;void run(()=>call('ownerMarketingPilotSend',{...request(),challengeId:c.challengeId,reviewDigest:r.reviewDigest,authorizeOneOwnNumber:true}) as Promise<Result>,v=>result=v);}
 function status(){if(!challenge||!result){resume();return;}void run(()=>call('ownerMarketingPilotStatus',{challengeId:challenge!.challengeId}) as Promise<Result>,v=>{if(v.state!=='not_started')result=v;else error='No test message has been reserved yet.';});}
</script>
<div class="mm-owner-pilot">
 <strong>One own-number test</strong>
 <small>Separate from campaigns. No customer broadcast or payment. One message to your verified Super Admin WhatsApp number.</small>
 <button disabled={disabled||busy} onclick={()=>resume()}>Resume / check existing test</button>
 {#if challenge?.state==='captured'&&!review}<p role="status">Verification received from your number ending {challenge.ownerPhoneLast4}. Choose the approved message and preview it to send your one test.</p>{/if}
 {#if challenge?.state==='issued'&&!challenge.challengeText}<p role="status">Verification pending for your number ending {challenge.ownerPhoneLast4}. Send the code you already copied, then check existing test. If you lost it, wait for it to expire.</p>{/if}
 <label>Own-number test message<select bind:value={templateId} disabled={disabled||busy||selectionLocked} onchange={resetTemplate}><option value="">Choose template</option>{#each templates as t(t.id)}<option value={t.id}>{t.name} · {t.language}</option>{/each}</select></label>
 {#if isExhibition(selected?.name)}<label>Visited exhibition<select bind:value={eventId} disabled={disabled||busy||selectionLocked} onchange={reset}><option value="">Select exact exhibition</option>{#each events.filter(e=>!e.legacy) as e(e.id)}<option value={e.id}>{e.eventName}</option>{/each}</select></label><button disabled={disabled||busy||selectionLocked} onclick={loadImages}>Choose test header image</button>{#if imageOpen}<label>Own-test header image<select bind:value={imageId} disabled={disabled||busy||selectionLocked} onchange={reset}><option value="">No image</option>{#each imageItems as item(item.id)}<option value={item.id}>{item.name}</option>{/each}</select></label>{#if !imageItems.length}<small>No eligible saved JPG/PNG image. Add one in the existing WhatsApp media library.</small>{/if}{/if}{/if}
 <button disabled={disabled||busy||!selected||isExhibition(selected.name)&&!eventId||selectionLocked} onclick={reviewNow}>{busy?'Checking…':'Preview own-number test'}</button>
 {#if review}
  <div class="pilot-preview">{#if review.template.imageBinding}<small>Verified header image: {review.template.imageBinding.name}</small>{/if}{#if review.template.header}<strong>{review.template.header}</strong>{/if}<p>{display}</p>{#if review.template.footer}<small>{review.template.footer}</small>{/if}{#if review.template.button}<small>{review.template.button.label} · {review.template.button.url}</small>{/if}</div>
  {#if !review.sendEnabled}<p role="status">Own-number sending is OFF pending reviewed release.</p>
  {:else if !challenge&&!issueBlocked}<button disabled={disabled||busy} onclick={issue}>Get my verification code</button>
  {:else if challenge}
   {#if challenge.challengeText&&challenge.state==='issued'}<p>Send this exact code from your own WhatsApp ending {challenge.ownerPhoneLast4} to your connected WELLWITH business number.</p><code>{challenge.challengeText}</code><button disabled={disabled||busy} onclick={()=>void copyCode()}>Copy verification code</button>{/if}
   {#if challenge.state==='captured'}<p role="status">Verification received. Ready for your one-number test.</p>{/if}
   {#if canSend}<button disabled={disabled||busy} onclick={send}>Send one test to my verified number</button>{/if}
  {/if}
 {/if}
 {#if challenge}<button disabled={disabled||busy} onclick={status}>Check test status</button>{/if}
 {#if copyNotice}<small role="status">{copyNotice}</small>{/if}
 {#if result}<p role="status">Own-number attempt: {result.state.replaceAll('_',' ')}{result.deliveryStatus?' · '+result.deliveryStatus:''}{result.providerCode?' · Meta '+result.providerCode:''}.</p>{#if result.state==='verification_held'}<small>Verification was held because another automation or owner context changed. No message sent. Wait for the code to expire.</small>{:else if result.state==='another_test_pending'}<small>Another owner test is pending; wait for it to finish or expire.</small>{:else if result.state==='verification_unavailable'}<small>Current verification could not be recovered safely. No message sent.</small>{:else if result.state==='image_upload_unknown'}<small>Image upload could not be confirmed; no WhatsApp message was sent. No automatic retry.</small>{:else if ['unknown','message_started','claimed','reserved','image_uploading'].includes(result.state)}<small>Do not retry. Wait for signed delivery status; no automatic resend.</small>{/if}{/if}
 {#if error}<p role="alert">{error}</p>{/if}
</div>
<style>
 .mm-owner-pilot{display:grid;gap:.5rem;min-width:0;border-top:1px solid #d8e4e0;padding-top:.7rem;margin-top:.5rem}.mm-owner-pilot p{margin:0;overflow-wrap:anywhere}.mm-owner-pilot button,.mm-owner-pilot select{min-height:44px;max-width:100%;border:1px solid #a8bfba;border-radius:.55rem;padding:.5rem;background:white;color:#17635c;font-weight:600}.mm-owner-pilot button:disabled{opacity:.5}.mm-owner-pilot label{display:grid;gap:.25rem}.pilot-preview{padding:.6rem;background:#f0f8f4;border-radius:.5rem;white-space:pre-wrap;overflow-wrap:anywhere}.mm-owner-pilot code{display:block;padding:.5rem;background:#f4f4f4;overflow-wrap:anywhere}
</style>
