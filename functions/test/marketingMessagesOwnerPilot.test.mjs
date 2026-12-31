import {test} from 'node:test';import assert from 'node:assert/strict';
import {MM_OWNER_PILOT_ENABLED,reviewOwnerPilotTemplate,sealOwnerPilot,pilotWire,verifyOwnerPilotSeal,sendOwnerPilotCore,matchOwnerPilotCallback,pilotOpaque} from '../lib/whatsapp/marketingMessagesOwnerPilot.js';
import {readExactBroadcastTemplate,diagnoseBroadcastTemplate} from '../lib/whatsapp/exhibitionBroadcastProvider.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID as accountId} from '../lib/whatsapp/templateSync.js';
import {EXHIBITION_INSTALL_TEMPLATE as install,NEW_YEAR_EXHIBITION_TEMPLATE as newYear} from '../lib/whatsapp/exhibitionInstallTemplateDraft.js';
const line='456',recipient='919123456789',now=1800000000000,event={id:'fixture-exhibition',revision:'e'.repeat(64),label:'Synthetic Jatre'};
const staticTemplate={id:'1001',name:'fixture_mm_test',language:'en',category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'BODY',text:'Synthetic owner test. No action required.'}]};
const installTemplate={id:'1002',name:install.name,language:install.language,category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'BODY',text:install.body,example:{body_text:[[install.example]]}},{type:'BUTTONS',buttons:[{type:'URL',text:install.buttonText,url:install.url}]}]};
function provider({templates=[staticTemplate],status='ONBOARDED',lineId=line,postResult={contacts:[{wa_id:recipient}],messages:[{id:'wamid.fixture'}]},throwPost=false}={}){
 const calls=[];const fetcher=async(u,init)=>{const url=new URL(u);calls.push({path:url.pathname,method:init?.method??'GET',body:init?.body?JSON.parse(init.body):null});if(calls.at(-1).method==='POST'){
 if(throwPost)throw Error('synthetic timeout');return Response.json(postResult);}
 if(url.pathname.endsWith('/message_templates'))return Response.json({data:templates});
 if(url.pathname.endsWith('/phone_numbers'))return Response.json({data:[{id:lineId}]});
 if(url.pathname.endsWith('/'+accountId))return Response.json({id:accountId,marketing_messages_onboarding_status:status});throw Error('unexpected synthetic provider path');};
 return {calls,fetcher};}
function seal(template){return sealOwnerPilot({scope:{accountId,phoneNumberId:line},challengeId:'a'.repeat(64),proofDigest:'b'.repeat(64),ownerUid:'fixture-owner',issuedAtMs:now,expiresAtMs:now+600000,template},recipient);}
test('own-number pilot is explicit-only; seal is exact, recipient/line/expiry/template mutations fail',async()=>{
 assert.equal(MM_OWNER_PILOT_ENABLED,true);const {fetcher}=provider();const t=await reviewOwnerPilotTemplate('mock','1001',null,fetcher),s=seal(t);
 assert.equal(verifyOwnerPilotSeal(s,recipient,now),true);assert.equal(verifyOwnerPilotSeal(s,'919123456788',now),false);assert.equal(verifyOwnerPilotSeal(s,recipient,now+600001),false);assert.equal(verifyOwnerPilotSeal({...s,template:{...t,body:'changed'}},recipient,now),false);
 assert.equal(pilotWire(s,recipient,now).route,'marketing_messages');assert.equal(pilotWire(s,recipient,now).payload.product_policy,'STRICT');
});
test('exact approved install one canonical exhibition only; image header is held',async()=>{
 const {fetcher}=provider({templates:[installTemplate]});const t=await reviewOwnerPilotTemplate('mock','1002',event,fetcher),s=seal(t);assert.deepEqual(pilotWire(s,recipient,now).payload.template.components,[{type:'body',parameters:[{type:'text',text:event.label}]}]);assert.equal(verifyOwnerPilotSeal({...s,template:{...t,event:{...event,label:'changed'}}},recipient,now),false);
 const image={...installTemplate,components:[{type:'HEADER',format:'IMAGE'},...installTemplate.components]};await assert.rejects(reviewOwnerPilotTemplate('mock','1002',event,provider({templates:[image]}).fetcher),/template_image_required/);await assert.rejects(reviewOwnerPilotTemplate('mock','1002',{...event,revision:'bad'},fetcher),/canonical_exhibition_required/);
});
test('fresh onboarding, template and durable preflight before one strict marketing POST',async()=>{
 const {fetcher,calls}=provider();const t=await reviewOwnerPilotTemplate('mock','1001',null,fetcher),s=seal(t);calls.length=0;
 const r=await sendOwnerPilotCore('mock',s,recipient,()=>now,async reviewed=>{assert.equal(reviewed.payloadDigest,s.payloadDigest);assert.equal(calls.filter(c=>c.method==='POST').length,0);return true;},fetcher);
 assert.deepEqual(r,{kind:'accepted',wamid:'wamid.fixture'});const posts=calls.filter(c=>c.method==='POST');assert.equal(posts.length,1);assert.equal(posts[0].path,'/v27.0/'+line+'/marketing_messages');assert.equal(posts[0].body.biz_opaque_callback_data,pilotOpaque(s.attemptId));assert.equal(posts[0].body.product_policy,'STRICT');
});
test('changed provider template, wrong line, held preflight never posts',async()=>{
 const t=await reviewOwnerPilotTemplate('mock','1001',null,provider().fetcher),s=seal(t);
 for(const [opts,allow] of [[{lineId:'789'},true],[{templates:[{...staticTemplate,components:[{type:'BODY',text:'changed'}]}]},true],[{},false]]){
 const p=provider(opts);assert.deepEqual(await sendOwnerPilotCore('mock',s,recipient,()=>now,async()=>allow,p.fetcher),{kind:'held'});assert.equal(p.calls.filter(c=>c.method==='POST').length,0);}
});
test('unknown result posts once and can reconcile only exact signed opaque, scope, timestamp and WAMID',async()=>{
 const p=provider({throwPost:true}),t=await reviewOwnerPilotTemplate('mock','1001',null,p.fetcher),s=seal(t);
 assert.deepEqual(await sendOwnerPilotCore('mock',s,recipient,()=>now,async()=>true,p.fetcher),{kind:'unknown'});assert.equal(p.calls.filter(c=>c.method==='POST').length,1);
 const e={accountId,phoneNumberId:line,recipient,opaque:pilotOpaque(s.attemptId),wamid:'wamid.fixture'};
 assert.equal(matchOwnerPilotCallback(s,'unknown',null,recipient,e,now,now+1),'wamid.fixture');
 for(const changed of [{...e,opaque:''},{...e,phoneNumberId:'789'},{...e,recipient:'919123456788'}])assert.equal(matchOwnerPilotCallback(s,'unknown',null,recipient,changed,now,now+1),null);
 assert.equal(matchOwnerPilotCallback(s,'accepted','wamid.other',recipient,e,now,now+1),null);assert.equal(matchOwnerPilotCallback(s,'held',null,recipient,e,now,now+1),null);assert.equal(matchOwnerPilotCallback(s,'unknown',null,recipient,e,now,now-1000),null);
});

test('verified image pin only for exact install template; strict header media ID and no send on unknown upload',async()=>{
 const image={...installTemplate,components:[{type:'HEADER',format:'IMAGE'},...installTemplate.components]},imageBinding={id:'registered-fixture',recordRevision:'d'.repeat(64),generation:'123',sha256:'e'.repeat(64),mimeType:'image/png',size:68,name:'Fixture.png'};
 const p=provider({templates:[image]}),t=await reviewOwnerPilotTemplate('mock','1002',event,p.fetcher,imageBinding),s=seal(t);
 assert.throws(()=>pilotWire(s,recipient,now),/pilot_image_binding_changed/);assert.deepEqual(pilotWire(s,recipient,now,'1003').payload.template.components,[{type:'header',parameters:[{type:'image',image:{id:'1003'}}]},{type:'body',parameters:[{type:'text',text:event.label}]}]);
 assert.equal(verifyOwnerPilotSeal({...s,template:{...t,imageBinding:{...imageBinding,generation:'124'}}},recipient,now),false);
 assert.deepEqual(await sendOwnerPilotCore('mock',s,recipient,()=>now,async()=>{throw Error('not reached');},p.fetcher,async()=>({kind:'unknown'})),{kind:'unknown'});assert.equal(p.calls.filter(c=>c.method==='POST').length,0);
 assert.deepEqual(await sendOwnerPilotCore('mock',s,recipient,()=>now,async(_s,id)=>id==='1003',p.fetcher,async()=>({kind:'ready',id:'1003'})),{kind:'accepted',wamid:'wamid.fixture'});assert.equal(p.calls.filter(c=>c.method==='POST').length,1);
});

test('New Year offer supports exact exhibition variable, required image and only Order Now quick reply',async()=>{
 const imageBinding={id:'registered-fixture',recordRevision:'d'.repeat(64),generation:'123',sha256:'e'.repeat(64),mimeType:'image/png',size:68,name:'Offer.png'};
 const offer={id:'1004',name:newYear.name,language:newYear.language,category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:newYear.body},{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Order Now'}]}]};
 const p=provider({templates:[installTemplate,offer]});await assert.rejects(reviewOwnerPilotTemplate('mock','1004',event,p.fetcher),/template_image_required/);
 const t=await reviewOwnerPilotTemplate('mock','1004',event,p.fetcher,imageBinding),sealed=seal(t),wire=pilotWire(sealed,recipient,now,'1003');assert.equal(t.kind,'new_year');assert.equal(wire.route,'marketing_messages');assert.deepEqual(wire.payload.template.components,[{type:'header',parameters:[{type:'image',image:{id:'1003'}}]},{type:'body',parameters:[{type:'text',text:event.label}]},{type:'button',sub_type:'quick_reply',index:'0',parameters:[{type:'payload',payload:'new_year_2027_order_now'}]}]);
 const wrong={...offer,components:[...offer.components.slice(0,2),{type:'BUTTONS',buttons:[{type:'URL',text:'Order Now',url:'https://example.com/'}]}]};await assert.rejects(reviewOwnerPilotTemplate('mock','1004',event,provider({templates:[wrong]}).fetcher,imageBinding));assert.equal(p.calls.filter(c=>c.method==='POST').length,0);
});

test('New Year static Order Now website URL stays provider-defined, never creates quick-reply or URL parameters',async()=>{
 const imageBinding={id:'registered-fixture',recordRevision:'d'.repeat(64),generation:'123',sha256:'e'.repeat(64),mimeType:'image/png',size:68,name:'Offer.png'};
 const offer={id:'1004',name:newYear.name,language:newYear.language,category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:newYear.body},{type:'FOOTER',text:'WELLWITH | New Year Special 2027'},{type:'BUTTONS',buttons:[]}]};
 const withButton=button=>({...offer,components:[...offer.components.slice(0,3),{type:'BUTTONS',buttons:[button]}]});
 for(const url of ['https://store.wellwithkarnataka.in/','https://store.wellwithkarnataka.in/?install=1']){
  const p=provider({templates:[installTemplate,withButton({type:'URL',text:'Order Now',url})]});
  const actual=await readExactBroadcastTemplate('mock',p.fetcher,'1004');assert.equal(actual.templateName,newYear.name);assert.equal(actual.presentation.installationUrl,url);assert.equal(actual.presentation.buttonLabel,'Order Now');
  const t=await reviewOwnerPilotTemplate('mock','1004',event,p.fetcher,imageBinding);assert.equal(t.button.url,url);
  const wire=pilotWire(seal(t),recipient,now,'1003');assert.equal(wire.route,'marketing_messages');assert.equal(wire.payload.product_policy,'STRICT');assert.deepEqual(wire.payload.template.components,[{type:'header',parameters:[{type:'image',image:{id:'1003'}}]},{type:'body',parameters:[{type:'text',text:event.label}]}]);
  const diagnostic=await diagnoseBroadcastTemplate('mock',p.fetcher,'1004');assert.equal(diagnostic.selectedTemplateName,newYear.name);assert.equal(diagnostic.buttonLabel,'Order Now');assert.equal(diagnostic.exactStaticDestinationMatches,true);assert.equal(diagnostic.websiteRootMatches,url.endsWith('/'));
  assert.equal(p.calls.filter(x=>x.method==='POST').length,0);
 }
 for(const button of [{type:'URL',text:'Install Now',url:install.url},{type:'URL',text:'Order Now',url:'https://other.example/'},{type:'URL',text:'Order Now',url:'https://store.wellwithkarnataka.in/?install=1&x=2'},{type:'URL',text:'Order Now',url:'https://store.wellwithkarnataka.in/{{1}}',example:['x']},{type:'URL',text:'Order Now',url:'https://store.wellwithkarnataka.in/#offer'},{type:'PHONE_NUMBER',text:'Order Now',phone_number:'+911234567890'}]){
  const p=provider({templates:[installTemplate,withButton(button)]});
  await assert.rejects(readExactBroadcastTemplate('mock',p.fetcher,'1004'),e=>e.reason==='provider_template_order_button_mismatch'&&e.diagnostic.selectedTemplateName===newYear.name&&e.diagnostic.buttonLabel===button.text&&e.diagnostic.buttonType===button.type);
  const old=await diagnoseBroadcastTemplate('mock',p.fetcher,'1002');assert.equal(old.selectedTemplateName,install.name);assert.equal(old.buttonLabel,'Install App');assert.equal(old.installQueryMatches,true);
  assert.equal(p.calls.filter(x=>x.method==='POST').length,0);
 }
});
