import {test} from 'node:test';import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readExactBroadcastTemplate} from '../lib/whatsapp/exhibitionBroadcastProvider.js';
import {NEW_YEAR_MM_RELEASE_ENABLED,NEW_YEAR_MM_SAMPLE_RELEASE_ENABLED,NEW_YEAR_MM_BULK_RELEASE_ENABLED,newYearModeReleased,newYearStaticWebsite,sendNewYearMarketingMessageCore} from '../lib/whatsapp/newYearMarketingProvider.js';
import {NEW_YEAR_EXHIBITION_TEMPLATE as t} from '../lib/whatsapp/exhibitionInstallTemplateDraft.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID as accountId} from '../lib/whatsapp/templateSync.js';
import {digestBroadcastRecipients,newYearBroadcastAttemptSeal,applySignedBroadcastStatus} from '../lib/whatsapp/exhibitionBroadcastModel.js';
const h=x=>createHash('sha256').update(x).digest('hex'),line='456',mobile='6999999901',recipient='91'+mobile,now=Date.parse('2027-01-01T01:00:00Z'),a='a'.repeat(64),b='b'.repeat(64);
const binding={id:'offer-image',recordRevision:a,generation:'123',sha256:b,mimeType:'image/png',size:68,name:'Offer.png'},image={id:'9000',binding};
const template=button=>({id:'1004',name:t.name,language:t.language,category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:t.body},{type:'BUTTONS',buttons:[button]}]});
const staticT=template({type:'URL',text:'Order Now',url:'https://store.wellwithkarnataka.in/'});
function provider({entry=staticT,status='ONBOARDED',number=line,media=b,post=()=>Response.json({contacts:[{wa_id:recipient}],messages:[{id:'wamid.test'}]})}={}){
 const calls=[];return {calls,fetcher:async(u,i)=>{const path=new URL(u).pathname,method=i?.method??'GET';calls.push({path,method,...(method==='POST'?{payload:JSON.parse(i.body)}:{})});if(method==='POST')return post();if(path.endsWith('/message_templates'))return Response.json({data:[entry]});if(path.endsWith('/phone_numbers'))return Response.json({data:[{id:number}]});if(path.endsWith('/'+accountId))return Response.json({id:accountId,marketing_messages_onboarding_status:status});if(path.endsWith('/9000'))return Response.json({id:'9000',messaging_product:'whatsapp',mime_type:binding.mimeType,file_size:binding.size,sha256:media});throw Error('Unexpected mock path');}};
}
async function sample(){
 const p=await readExactBroadcastTemplate('mock',provider().fetcher,'1004'),r={mobile,customerId:'fixture',eventId:'event',eventRevision:a,eventLabel:'Fixture Jatre',evidenceDigest:[b],recipientHash:h(recipient),recipientId:a,state:'sending',attemptId:b,newYearBinding:{kind:'exhibition_marketing_v2',customerRevision:a,purchasePath:'sales/one',purchaseRevision:a,permissionKind:'reusable',permissionDigest:b,receiptId:a,suppressionDigest:a,membershipSource:{path:'sales/one',revision:a},rosterBindingSources:[],eventRevision:a}};
 const c={id:a,createdBy:'fixture',templateId:p.templateId,templateName:p.templateName,language:p.language,templateDigest:p.semanticTemplateDigest,templateDigestVersion:2,manifestDigest:a,rosterDigest:digestBroadcastRecipients([r]),accountId,phoneNumberId:line,createdAt:now,expiresAt:now+900000,count:1,state:'approved',transport:'marketing_messages',audienceKind:'exhibition_marketing_v2',newYearMode:'sample',newYearOffer:{offerId:'new_year_2027',offerDigest:a,productId:'pulp',productRevision:b,endsAtMs:now+100000},imageBinding:binding,providerImageId:image.id,providerImageUploadState:'ready'};return {p,r,c};
}
test('strict static website provider uses exactly one MM POST and no dynamic button argument',async()=>{
 assert.equal(NEW_YEAR_MM_RELEASE_ENABLED,false);assert.equal(NEW_YEAR_MM_SAMPLE_RELEASE_ENABLED,false);assert.equal(NEW_YEAR_MM_BULK_RELEASE_ENABLED,false);assert.equal(newYearModeReleased('sample'),false);assert.equal(newYearModeReleased('all'),false);const {c,r,p}=await sample();assert.equal(newYearStaticWebsite(p),true);
 const f=provider();assert.deepEqual(await sendNewYearMarketingMessageCore('mock',c,r,image,async()=>true,f.fetcher),{kind:'uncertain'});assert.equal(f.calls.length,0);
 const got=await sendNewYearMarketingMessageCore('mock',c,r,image,async()=>{assert.equal(f.calls.filter(x=>x.method==='POST').length,0);return true;},f.fetcher,true);
 assert.deepEqual(got,{kind:'accepted',wamid:'wamid.test'});const posts=f.calls.filter(x=>x.method==='POST');assert.equal(posts.length,1);assert.equal(posts[0].path,'/v27.0/'+line+'/marketing_messages');assert.equal(posts[0].payload.product_policy,'STRICT');assert.deepEqual(posts[0].payload.template.components,[{type:'header',parameters:[{type:'image',image:{id:'9000'}}]},{type:'body',parameters:[{type:'text',text:'Fixture Jatre'}]}]);assert.equal(posts[0].payload.biz_opaque_callback_data,'ww-broadcast:'+r.attemptId);
});
test('changed template, line, image pin or final proof cannot post',async()=>{
 const {c,r}=await sample();
 for(const [opts,allow] of [[{entry:template({type:'QUICK_REPLY',text:'Order Now'})},true],[{number:'999'},true],[{media:a},true],[{},false]]){const f=provider(opts);assert.notEqual((await sendNewYearMarketingMessageCore('mock',c,r,image,async()=>allow,f.fetcher,true)).kind,'accepted');assert.equal(f.calls.filter(x=>x.method==='POST').length,0);}
});
test('provider error 131049 is rejected once, wrong recipient and timeout remain unknown',async()=>{
 const {c,r}=await sample();
 for(const [post,expected] of [[()=>Response.json({error:{code:131049}},{status:400}),{kind:'rejected',code:131049}],[()=>Response.json({contacts:[{wa_id:'919999999999'}],messages:[{id:'wamid.test'}]}),{kind:'uncertain'}],[()=>{throw Error('timeout')},{kind:'uncertain'}]]){const f=provider({post});assert.deepEqual(await sendNewYearMarketingMessageCore('mock',c,r,image,async()=>true,f.fetcher,true),expected);assert.equal(f.calls.filter(x=>x.method==='POST').length,1);}
});
test('v2 sealed binding changes digest but legacy digest remains literal; callback requires exact opaque + recipient and strict pricing',async()=>{
 const {c,r}=await sample();assert.ok(newYearBroadcastAttemptSeal(c,r));assert.notEqual(newYearBroadcastAttemptSeal(c,r),newYearBroadcastAttemptSeal({...c,newYearMode:'all'},r));assert.equal(newYearBroadcastAttemptSeal({...c,count:2},r),null);assert.notEqual(newYearBroadcastAttemptSeal(c,r),newYearBroadcastAttemptSeal({...c,providerImageId:'9001'},r));assert.notEqual(newYearBroadcastAttemptSeal(c,r),newYearBroadcastAttemptSeal(c,{...r,eventLabel:'Another'}));assert.notEqual(digestBroadcastRecipients([r]),digestBroadcastRecipients([{...r,newYearBinding:{...r.newYearBinding,purchaseRevision:b}}]));
 const {newYearBinding,...old}=r;assert.equal(digestBroadcastRecipients([old]),h(JSON.stringify([[r.recipientId,r.recipientHash,r.customerId,r.mobile,r.eventId,r.eventRevision,r.eventLabel,[...r.evidenceDigest].sort()]])));
 const status={status:'delivered',id:'wamid.test',recipient_id:recipient,biz_opaque_callback_data:'ww-broadcast:'+r.attemptId,timestamp:String(now/1000),pricing:{category:'marketing_lite'}};
 assert.equal(applySignedBroadcastStatus(c,r,line,accountId,status,now).state,'delivered');
 for(const delta of [{biz_opaque_callback_data:undefined},{recipient_id:'919999999999'},{pricing:{category:'marketing'}}])assert.equal(applySignedBroadcastStatus(c,r,line,accountId,{...status,...delta},now),r);
});