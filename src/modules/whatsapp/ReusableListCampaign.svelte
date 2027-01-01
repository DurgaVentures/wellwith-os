<script lang="ts">
 import {onDestroy} from 'svelte';import {httpsCallable} from 'firebase/functions';import {auth,functions} from '../../services/firebase/client';
 import MarketingMessagesReadiness from './MarketingMessagesReadiness.svelte';
 type Binding={filter:unknown;revision:string;campaignId?:string;digest:string};type Choice={id:string;name:string;body:string;language:string};type Row={customerId:string;name:string;mobile:string;alreadyRecorded:boolean;sourceHeld:boolean};type Page={page:number;pageSize:number;total:number;rows:Row[];writeEnabled:boolean};
 let {actorUid,list,template,onBusy,permissionOnly=false}:{actorUid:string;list:Binding;template?:Choice;onBusy?:(v:boolean)=>void;permissionOnly?:boolean}=$props();
 const mapping=$derived(template?.body.includes('{{1}}')?'exhibition_name':'none');
 let busy=$state(false),error=$state(''),notice=$state(''),enabled=$state(false),statusSeen=$state(false),page=$state<Page|null>(null),selected=$state<string[]>([]),sourceLocation=$state(''),batchReference=$state(''),captureStartDate=$state(''),captureEndDate=$state(''),exactScopeText=$state(''),future=$state(false),matched=$state(false),withdrawals=$state(false),paperReview=$state<any>(null),paperInput=$state<any>(null),campaign=$state<any>(null),campaignInput=$state<any>(null),campaignId=$state(''),confirmed=$state(false),phase=$state(''),attempted=$state(0);
 type ManualReview={input:{list:Binding;requestId:string;partition:number;confirmed:true};count:number;held:number;alreadyRecorded:number;reviewed:number;reviewDigest:string;writeEnabled:boolean};
 let manualConfirmed=$state(false),manualReviews=$state<ManualReview[]>([]),manualRecorded=$state(0),manualComplete=$state(false);
 const manualCount=$derived(manualReviews.reduce((n,r)=>n+r.count,0)),manualHeld=$derived(manualReviews.reduce((n,r)=>n+r.held,0)),manualExisting=$derived(manualReviews.reduce((n,r)=>n+r.alreadyRecorded,0));
 let transport=$state<''|'marketing_messages'>(''),mmStatus=$state<{status:string;lineVerified:boolean;ready:boolean;releaseEnabled:boolean}|null>(null);
 let generation=0;onDestroy(()=>{generation++;onBusy?.(false);});
 function current(g:number,u:string){return generation===g&&actorUid===u&&auth?.currentUser?.uid===u;}
 async function call(action:string,fields:Record<string,unknown>={}){if(!functions||!actorUid||auth?.currentUser?.uid!==actorUid)throw Error('Verified owner required');return(await httpsCallable(functions,'manageWhatsAppBroadcastCentre',{timeout:550000})({action,...fields})).data as any;}
 async function work(fn:(g:number,u:string)=>Promise<void>){if(busy)return;const g=generation,u=actorUid;busy=true;onBusy?.(true);error='';notice='';try{await fn(g,u);}catch{if(current(g,u))error='Action not confirmed. Retry the same request or refresh the list. No automatic resend.';}finally{if(current(g,u)){busy=false;onBusy?.(false);}}}
 async function reviewManual(){
  if(!manualConfirmed||manualReviews.length)return;
  await work(async(g,u)=>{
   const reviews:ManualReview[]=[];let partitions=1;
   for(let n=1;n<=partitions;n++){
    const input={list:$state.snapshot(list),requestId:crypto.randomUUID(),partition:n,confirmed:true as const};
    const r=await call('reviewManualListPermission',{input});if(!current(g,u))return;
    if(r.state!=='review_only'||r.partition!==n||!Number.isSafeInteger(r.partitions)||r.partitions<1||r.partitions>5||n>1&&r.partitions!==partitions)throw Error('Exact permission review changed');
    partitions=r.partitions;reviews.push({input,count:r.count,held:r.held,alreadyRecorded:r.alreadyRecorded,reviewed:r.reviewed,reviewDigest:r.reviewDigest,writeEnabled:r.writeEnabled===true});
   }
   manualReviews=reviews;manualRecorded=0;manualComplete=false;
  });
 }
 async function recordManual(){
  if(!manualConfirmed||!manualReviews.length||manualReviews.some(x=>!x.writeEnabled)||manualComplete||!manualCount)return;
  await work(async(g,u)=>{
   let recorded=0;
   for(const r of $state.snapshot(manualReviews)){
    if(!r.count)continue;
    const result=await call('recordManualListPermission',{input:r.input,review:{confirmed:true,digest:r.reviewDigest,count:r.count}});
    if(!current(g,u))return;
    if(result.state!=='recorded'||result.count!==r.count)throw Error('Exact permission batch not confirmed');
    recorded+=result.count;manualRecorded=recorded;
   }
   manualComplete=true;notice='Recorded permission for '+recorded+' exact customers. No broadcast sent.';
   campaign=null;campaignInput=null;confirmed=false;
  });
 }
 function resetManual(){manualReviews=[];manualConfirmed=false;manualRecorded=0;manualComplete=false;}
 async function status(){await work(async(g,u)=>{const r=await call('reusableStatus');if(current(g,u)){statusSeen=true;enabled=r.enabled===true;}});}
 async function roster(n:number){await work(async(g,u)=>{const r=await call('reusablePaperRoster',{list:$state.snapshot(list),page:n});if(current(g,u)){page=r;enabled=r.writeEnabled===true;statusSeen=true;}});}
 function resetPaper(){paperReview=null;paperInput=null;}
 function selectPage(){if(busy||!page||paperInput)return;selected=[...new Set([...selected,...page.rows.filter(r=>!r.alreadyRecorded&&!r.sourceHeld).map(r=>r.customerId)])];resetPaper();}
 function toggle(row:Row,checked:boolean){if(busy||row.alreadyRecorded||row.sourceHeld)return;selected=checked?[...new Set([...selected,row.customerId])]:selected.filter(x=>x!==row.customerId);resetPaper();}
 const paperReady=$derived(!!sourceLocation.trim()&&!!batchReference.trim()&&!!captureStartDate&&!!captureEndDate&&!!exactScopeText.trim()&&future&&matched&&withdrawals&&selected.length>0);
 async function reviewPaper(){if(!paperReady)return;await work(async(g,u)=>{const input={list:$state.snapshot(list),reviewedCustomerIds:[...selected].sort(),requestId:crypto.randomUUID(),paper:{sourceLocation:sourceLocation.trim(),batchReference:batchReference.trim(),captureStartDate,captureEndDate,exactScopeText:exactScopeText.trim(),scope:'wellwith_reorder_offers_whatsapp_v1'},explicitFutureOffers:true,everyRowMatched:true,knownOfflineWithdrawalsReviewed:true};const r=await call('reviewReusablePaper',{input});if(current(g,u)&&r.state==='review_only'){paperInput=input;paperReview=r;enabled=r.writeEnabled===true;}});}
 async function recordPaper(){if(!enabled||!paperInput||!paperReview||!paperReview.count)return;await work(async(g,u)=>{const r=await call('recordReusablePaper',{input:$state.snapshot(paperInput),review:{confirmed:true,digest:paperReview.reviewDigest,count:paperReview.count}});if(current(g,u)&&r.state==='recorded'){notice='Reusable permission recorded for '+r.count+' exact customer records. No campaign sent.';selected=[];page=null;resetPaper();campaign=null;campaignInput=null;confirmed=false;}else if(current(g,u))error='Permission recording is not enabled.';});}
 $effect(()=>{template?.id;transport;campaign=null;campaignInput=null;confirmed=false;phase='';campaignId='';attempted=0;});
 async function reviewCampaign(){if(!template?.id)return;await work(async(g,u)=>{const input={list:$state.snapshot(list),requestId:crypto.randomUUID(),templateId:template!.id,mapping,...(transport?{transport}:{})};const r=await call('reviewReusableCampaign',{input});if(current(g,u)){if(r.state==='campaign_review'&&(r.transport??'')===transport){campaign=r;campaignInput=input;confirmed=false;phase='review';enabled=r.releaseEnabled===true;statusSeen=true;}else{campaign=null;error=r.reason==='marketing_messages_unavailable'?'Marketing Messages API is not available. No Cloud API fallback.':'The exact approved template shape is unavailable or not supported. Choose another approved template.';}}});}
 const exactReview=()=>({confirmed:true,scopeConfirmed:true,digest:campaign.digest,count:campaign.count,templateDigest:campaign.template.digest});
 async function stage(){if(!enabled||!confirmed||!campaign?.count||!campaignInput)return;await work(async(g,u)=>{const r=await call('stageReusableCampaign',{input:$state.snapshot(campaignInput),review:exactReview()});if(current(g,u)&&['review','approved'].includes(r.state)){campaignId=r.id;phase=r.state==='approved'?'approved':'staged';notice='Exact reviewed campaign saved. No new message sent by this step.';}else if(current(g,u))error='Campaign could not be staged.';});}
 async function approveAndSend(){if(!enabled||!confirmed||!campaignId||!campaign)return;await work(async(g,u)=>{if(phase==='staged'){const r=await call('approveReusableCampaign',{campaignId,review:exactReview()});if(!current(g,u))return;if(r.state!=='approved'){error='Campaign approval unavailable.';return;}phase='approved';}for(let n=0;n<40&&current(g,u);n++){const r=await call('sendReusableCampaignBatch',{campaignId});if(!current(g,u))return;if(r.state!=='processed'){error='Campaign not completed. Existing attempts retained; review campaign history.';return;}attempted+=Number(r.attempted??0);if(!r.remainingQueued){phase='complete';notice='Queue processed. Check actual delivery in campaign results; acceptance is not delivery.';return;}}if(current(g,u))notice='Some queued records remain. Review campaign history.';});}
</script>
<div class="reusable" aria-label="Reusable list broadcast">
 <section aria-label="Owner manual permission"><h3>Record manually collected permission once</h3><p>Use only if the exact current selected customers gave permission for WELLWITH WhatsApp promotional and reorder offers. Known withdrawals and uncertain identities remain held. No messages are sent when recording.</p>
 <label><input type="checkbox" bind:checked={manualConfirmed} disabled={busy||!!manualReviews.length}/>I confirm the selected customers provided this permission manually.</label>
 <button disabled={busy||!manualConfirmed||!!manualReviews.length} onclick={()=>void reviewManual()}>Review all current selected customers</button>
 {#if manualReviews.length}<p><strong>{manualCount}</strong> new permission records · {manualExisting} already recorded · {manualHeld} held.</p>
 {#if manualCount>0&&!manualComplete}<button disabled={busy||!manualConfirmed||manualReviews.some(x=>!x.writeEnabled)} onclick={()=>void recordManual()}>{manualRecorded?'Resume exact permission recording':'Record reviewed permission once'}</button>{/if}
 {#if manualRecorded}<p role="status">{manualRecorded}/{manualCount} recorded.</p>{/if}
 <button disabled={busy} onclick={resetManual}>Close permission review</button>{/if}</section>
 <details><summary>One-time reusable marketing permission</summary><p>Record only actual signed paper covering future WhatsApp reorder offers. No campaign is sent by recording permission. The previous promised install link is not enough. Future campaigns use the recorded grant and check withdrawals automatically.</p>
 <button disabled={busy} onclick={()=>void status()}>Check permission setup</button><button disabled={busy} onclick={()=>void roster(1)}>Open exact signed roster</button>
 {#if statusSeen&&!enabled}<p role="status">Reusable sender release is OFF. Review is available; recording and sending are disabled.</p>{/if}
 {#if page}<small>{selected.length} selected · Page {page.page} of {Math.max(1,Math.ceil(page.total/page.pageSize))}</small><button disabled={busy||!!paperInput} onclick={selectPage}>Select this page’s signed records</button><div class="rows">{#each page.rows as row(row.customerId)}<label><input type="checkbox" checked={selected.includes(row.customerId)} disabled={busy||!!paperInput||row.alreadyRecorded||row.sourceHeld} onchange={e=>toggle(row,e.currentTarget.checked)}/><span>{row.name||'Customer'} · {row.mobile}{#if row.alreadyRecorded}<small>Already recorded</small>{:else if row.sourceHeld}<small>Held for delivery policy</small>{/if}</span></label>{/each}</div><div class="actions"><button disabled={busy||page.page<=1} onclick={()=>void roster(page!.page-1)}>Previous</button><button disabled={busy||page.page*page.pageSize>=page.total} onclick={()=>void roster(page!.page+1)}>Next</button></div>
 <label>Paper source / location<input bind:value={sourceLocation} disabled={busy||!!paperInput}/></label><label>Record / batch reference<input bind:value={batchReference} disabled={busy||!!paperInput}/></label><div class="actions"><label>From<input type="date" bind:value={captureStartDate} disabled={busy||!!paperInput}/></label><label>To<input type="date" bind:value={captureEndDate} disabled={busy||!!paperInput}/></label></div><label>Exact signed permission wording<textarea bind:value={exactScopeText} disabled={busy||!!paperInput}></textarea></label>
 <label><input type="checkbox" bind:checked={future} disabled={busy||!!paperInput}/>Actual paper covers future WELLWITH WhatsApp reorder offers, not only one message.</label><label><input type="checkbox" bind:checked={matched} disabled={busy||!!paperInput}/>I matched every selected record to signed paper.</label><label><input type="checkbox" bind:checked={withdrawals} disabled={busy||!!paperInput}/>I reviewed all known offline withdrawals.</label>
 <button disabled={busy||!paperReady||!!paperInput} onclick={()=>void reviewPaper()}>Review exact reusable permission</button>{#if paperReview}<p>{paperReview.count} eligible for recording · {paperReview.held} held</p><button disabled={busy||!enabled||!paperReview.count} onclick={()=>void recordPaper()}>Record reviewed permission once</button><button disabled={busy} onclick={resetPaper}>Edit review</button>{/if}{/if}
 </details>
 {#if !permissionOnly}<h3>3 · Review new campaign</h3>
 <details><summary>Marketing Messages API</summary><p>Regular WhatsApp Cloud API remains the default. Marketing Messages is a separate, strict transport for new marketing campaigns only; it never falls back.</p>
 <MarketingMessagesReadiness {actorUid} disabled={busy||phase==='staged'||phase==='approved'} onStatus={v=>{mmStatus=v;if(!v?.ready||!v.releaseEnabled)transport='';}} onBusy={v=>{busy=v;onBusy?.(v);}}/>
 <label><input type="radio" name="broadcastTransport" value="" bind:group={transport} disabled={busy||phase==='staged'||phase==='approved'}/> Cloud API (standard)</label>
 <label><input type="radio" name="broadcastTransport" value="marketing_messages" bind:group={transport} disabled={busy||phase==='staged'||phase==='approved'||!mmStatus?.ready||!mmStatus?.releaseEnabled}/> Marketing Messages API · Strict, no fallback</label>
 </details><p>{mapping==='exhibition_name'?'Variable 1 uses the exact verified event name. Missing or ambiguous evidence is held.':'Static body; no customer variables.'}</p><button disabled={busy||!template?.id||phase==='staged'||phase==='approved'} onclick={()=>void reviewCampaign()}>Review current eligible audience</button>
 {#if campaign}{#if campaign.transport==='marketing_messages'}<p>Reviewed transport: Marketing Messages API (STRICT)</p>{/if}<p><strong>{campaign.count}</strong> eligible · {campaign.held} held after permission, delivery and identity checks.</p><p class="body">{campaign.template.body}</p>{#if campaign.template.button}<small>{campaign.template.button.label} · {campaign.template.button.url}</small>{/if}{#if !enabled}<p>Reusable sending is OFF pending protected release.</p>{:else if campaign.count>0&&phase!=='complete'}<label><input type="checkbox" bind:checked={confirmed} disabled={busy}/>I confirm this approved template is within the recorded reorder-offers permission and this exact reviewed audience.</label>{#if phase==='review'}<button disabled={busy||!confirmed} onclick={()=>void stage()}>Save reviewed list campaign</button>{:else}<button disabled={busy||!confirmed} onclick={()=>void approveAndSend()}>{phase==='approved'?'Continue untouched queued records':'Approve and send list campaign'}</button>{/if}{/if}{#if attempted}<small>{attempted} attempted; see actual campaign results.</small>{/if}{/if}
 {/if}{#if error}<p class="error" role="alert">{error}</p>{/if}{#if notice}<p role="status">{notice}</p>{/if}
</div>
<style>
 .reusable{display:grid;gap:.6rem;min-width:0}.reusable details{border:1px solid #dae8e5;padding:.7rem;border-radius:.7rem}.reusable details[open]>*+*{margin-top:.5rem}.reusable summary{font-weight:700;cursor:pointer}.reusable p,.reusable h3{margin:0}.reusable label{display:flex;flex-wrap:wrap;gap:.4rem;align-items:center}.reusable label:has(input:not([type=checkbox])),.reusable label:has(textarea){display:grid}.reusable button,.reusable input:not([type=checkbox]),.reusable textarea{min-height:44px;border:1px solid #a8bfba;border-radius:.5rem;padding:.5rem;max-width:100%;min-width:0;box-sizing:border-box}.reusable button{background:white;color:#17635c;font-weight:600}.reusable button:disabled{opacity:.5}.reusable input[type=checkbox],.reusable input[type=radio]{width:20px;height:20px;flex-shrink:0}.rows{max-height:260px;overflow:auto;display:grid;gap:.4rem}.rows label{min-height:44px;border-bottom:1px solid #e1ebea}.rows span{overflow-wrap:anywhere}.rows small{display:block}.actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem}.body{white-space:pre-line;overflow-wrap:anywhere}.error{color:#991b1b}
</style>
