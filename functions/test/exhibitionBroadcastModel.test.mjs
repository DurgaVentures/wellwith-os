import {test} from 'node:test';import assert from 'node:assert/strict';
import {sealBroadcastSnapshot,canApproveCampaign,beginBroadcastAttempt,applyBroadcastHttpOutcome,applySignedBroadcastStatus,broadcastResultCounts,BROADCAST_RUNTIME_ENABLED,BROADCAST_CAMPAIGN_WRITES_ENABLED,BROADCAST_SEND_TTL_MS,validBroadcastSendWindow} from '../lib/whatsapp/exhibitionBroadcastModel.js';
import {inspectBroadcastTemplateVariables,mapVerifiedBroadcastVariables} from '../lib/whatsapp/exhibitionBroadcastVariables.js';
import {EXHIBITION_INSTALL_TEMPLATE,NEW_YEAR_EXHIBITION_TEMPLATE} from '../lib/whatsapp/exhibitionInstallTemplateDraft.js';
const now=Date.parse('2026-12-29T06:00:00Z'),r={mobile:'9000000001',customerId:'fixture',eventId:'event',eventRevision:'a'.repeat(64),eventLabel:'Bangalore Jathre',evidenceDigest:['b'.repeat(64)]};
const input={uid:'owner',requestId:'request1',templateId:'99',templateName:'wellwith_exhibition_app_install_v1',language:'en',templateDigest:'c'.repeat(64),manifestDigest:'d'.repeat(64),accountId:'123',phoneNumberId:'456',now,recipients:[r]};
const {campaign,rows}=sealBroadcastSnapshot(input);const review={...campaign,state:'review'},approved={...campaign,state:'approved',approvedAtMs:now,sendUntil:now+BROADCAST_SEND_TTL_MS},fresh={rosterDigest:campaign.rosterDigest,manifestDigest:campaign.manifestDigest,templateDigest:campaign.templateDigest};
test('snapshot exact digest bound, duplicate identity and stale review fail closed',()=>{
 assert.throws(()=>sealBroadcastSnapshot({...input,recipients:[r,r]}));assert.throws(()=>sealBroadcastSnapshot({...input,recipients:[r,{...r,mobile:'9000000002'}]}));
 assert.equal(canApproveCampaign(review,rows,fresh,'owner',now+1000,true),true);
 for(const bad of [{...fresh,rosterDigest:'e'.repeat(64)},{...fresh,templateDigest:'e'.repeat(64)}])assert.equal(canApproveCampaign(review,rows,bad,'owner',now+1000,true),false);
 assert.equal(canApproveCampaign(review,rows,fresh,'other',now+1000,true),false);assert.equal(canApproveCampaign(review,rows,fresh,'owner',now+1000,false),false);assert.equal(canApproveCampaign(review,rows,fresh,'owner',campaign.expiresAt,true),false);
});
test('only approved campaign and current consent claim; never retries ambiguous send',()=>{
 assert.equal(beginBroadcastAttempt(review,rows[0],true,now),null);assert.equal(beginBroadcastAttempt(approved,rows[0],false,now).state,'held');
 const claimed=beginBroadcastAttempt(approved,rows[0],true,now);assert.equal(claimed.state,'sending');assert.equal(beginBroadcastAttempt(approved,claimed,true,now),null);
 const uncertain=applyBroadcastHttpOutcome(claimed,{kind:'uncertain'});assert.equal(uncertain.state,'uncertain');assert.equal(beginBroadcastAttempt(approved,uncertain,true,now),null);assert.equal(applyBroadcastHttpOutcome(claimed,{kind:'rejected',code:131026}).state,'undeliverable');
});
test('signed event exact provider/account/line/recipient receipt correlation and monotonic status',()=>{
 const claim=beginBroadcastAttempt(approved,rows[0],true,now);const status={id:'wamid.fixture',recipient_id:'919000000001',status:'failed',timestamp:String(now/1000),biz_opaque_callback_data:'ww-broadcast:'+claim.attemptId,errors:[{code:131026}]};
 assert.equal(applySignedBroadcastStatus(approved,claim,'other','123',status,now),claim);assert.equal(applySignedBroadcastStatus(approved,claim,'456','999',status,now),claim);assert.equal(applySignedBroadcastStatus(approved,claim,'456','123',{...status,recipient_id:'919000000002'},now),claim);
 const f=applySignedBroadcastStatus(approved,claim,'456','123',status,now);assert.equal(f.state,'undeliverable');assert.equal(broadcastResultCounts([f]).confirmed_no_account,0);
 const d=applySignedBroadcastStatus(approved,f,'456','123',{...status,status:'delivered'},now);assert.equal(d.state,'delivered');assert.equal(applySignedBroadcastStatus(approved,d,'456','123',status,now),d);
});
test('exact approved dynamic variable choice; unverified arbitrary body/source or audience stays unavailable',()=>{
 const template={...EXHIBITION_INSTALL_TEMPLATE,status:'APPROVED'};assert.deepEqual(inspectBroadcastTemplateVariables(template,'exhibitions_all').variables,[{index:1,sources:['exhibition_name']}]);
 assert.equal(mapVerifiedBroadcastVariables(template,'exhibitions_all',[{index:1,source:'exhibition_name'}],'Bangalore Jathre').ready,true);
 assert.equal(mapVerifiedBroadcastVariables(template,'exhibitions_all',[{index:1,source:'owner_custom_text'}],'Bangalore Jathre').ready,false);assert.equal(inspectBroadcastTemplateVariables(template,'customers_all').supported,false);
 assert.equal(inspectBroadcastTemplateVariables({...template,body:'other {{1}} {{2}}'},'exhibitions_all').supported,false);assert.equal(BROADCAST_RUNTIME_ENABLED,true);assert.equal(BROADCAST_CAMPAIGN_WRITES_ENABLED,false);
});
import {readExactBroadcastTemplate,sendExactBroadcastMessage,diagnoseBroadcastTemplate} from '../lib/whatsapp/exhibitionBroadcastProvider.js';
import {rehearseExhibitionInstallTemplate} from '../lib/whatsapp/exhibitionInstallTemplateDraft.js';
test('last-second STOP after provider catalogue GET suppresses the claimed attempt without POST or retry',async()=>{
 let gets=0,posts=0;const fetcher=async(_url,opts)=>{if(opts.method==='POST'){posts++;throw Error('Unexpected POST');}gets++;return new Response(JSON.stringify({data:[{...rehearseExhibitionInstallTemplate(),id:'99',status:'APPROVED'}]}),{status:200});};
 const provider=await readExactBroadcastTemplate('synthetic',fetcher);
 const snap=sealBroadcastSnapshot({...input,accountId:'1024692244044681',templateDigest:provider.templateDigest}),c={...snap.campaign,state:'approved',approvedAtMs:now,sendUntil:now+BROADCAST_SEND_TTL_MS},claimed=beginBroadcastAttempt(c,snap.rows[0],true,now);
 const result=await sendExactBroadcastMessage('synthetic',c,claimed,fetcher,async()=>false);assert.equal(result.kind,'suppressed');assert.equal(gets,2);assert.equal(posts,0);
 const held=applyBroadcastHttpOutcome(claimed,result);assert.equal(held.state,'held');assert.equal(beginBroadcastAttempt(c,held,true,now),null);
});

test('immutable approved send window differs from review expiry, no missing, extended or stale window',()=>{
 assert.equal(validBroadcastSendWindow(approved,campaign.expiresAt+1),true);
 assert.equal(beginBroadcastAttempt(approved,rows[0],true,campaign.expiresAt+1).state,'sending');
 assert.equal(beginBroadcastAttempt(approved,rows[0],true,approved.sendUntil).state,'held');
 for(const c of [{...approved,approvedAtMs:undefined},{...approved,sendUntil:approved.sendUntil+1},{...approved,approvedAtMs:campaign.expiresAt,sendUntil:campaign.expiresAt+BROADCAST_SEND_TTL_MS}])assert.equal(validBroadcastSendWindow(c,now),false);
});

test('New Year offer maps only the approved exhibition name variable',()=>{const t={...NEW_YEAR_EXHIBITION_TEMPLATE,status:'APPROVED'};assert.equal(inspectBroadcastTemplateVariables(t,'exhibitions_selected').supported,true);assert.equal(inspectBroadcastTemplateVariables({...t,body:t.body+' {{2}}'},'exhibitions_selected').supported,false);assert.equal(inspectBroadcastTemplateVariables(t,'store').supported,false);const m=mapVerifiedBroadcastVariables(t,'exhibitions_all',[{index:1,source:'exhibition_name'}],'Bangalore Jathre');assert.equal(m.ready,true);assert.ok(m.preview.includes('Bangalore Jathre Exhibition'));});

test('New Year diagnostic uses selected provider ID, never the unrelated install template',async()=>{
 const install={...rehearseExhibitionInstallTemplate(),id:'99',status:'APPROVED'};
 const offer={name:NEW_YEAR_EXHIBITION_TEMPLATE.name,id:'100',language:'en',category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:NEW_YEAR_EXHIBITION_TEMPLATE.body},{type:'BUTTONS',buttons:[{type:'URL',text:'Order Now',url:'https://store.wellwithkarnataka.in/'}]}]};
 const fetcher=async()=>new Response(JSON.stringify({data:[install,offer]}),{status:200});
 await assert.rejects(readExactBroadcastTemplate('synthetic',fetcher,'100'),e=>e.reason==='provider_template_order_button_mismatch'&&e.diagnostic.templateName===offer.name&&e.diagnostic.buttonType==='URL'&&e.diagnostic.buttonLabel==='Order Now');
 assert.equal((await diagnoseBroadcastTemplate('synthetic',fetcher,'100')).buttonLabel,'Order Now');
 assert.equal((await diagnoseBroadcastTemplate('synthetic',fetcher,'99')).buttonLabel,'Install App');
 assert.equal((await diagnoseBroadcastTemplate('synthetic',fetcher,'101')).catalogueMatches,0);
});
