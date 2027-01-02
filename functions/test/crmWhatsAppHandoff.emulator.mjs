import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {doc as clientDoc,getDoc as clientGet,setDoc as clientSet} from 'firebase/firestore';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {crmHash,crmStaticTemplate,resolveCrmWhatsAppHandoffCore,resolveCrmWhatsAppHandoff,verifyCrmActiveText,CRM_TEMPLATE_RECEIPTS} from '../lib/whatsapp/crmWhatsAppHandoff.js';
import {sendApprovedWhatsAppTemplate,sendWhatsAppMessage,manageWhatsAppTemplates} from '../lib/whatsapp/inbox.js';
import {sendCrmWhatsAppTemplateCore,sendCrmWhatsAppTemplate,parseCrmTemplateSend} from '../lib/whatsapp/crmWhatsAppTemplateSend.js';
import {planReusablePaperScope,REUSABLE_MARKETING_SCOPE,grantKey} from '../lib/whatsapp/reusableBroadcastModel.js';
const projectId='demo-crm-wa-handoff';
assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.ok(['127.0.0.1:8080','127.0.0.1:8089'].includes(process.env.FIRESTORE_EMULATOR_HOST));
const app=initializeApp({projectId},'crm-wa-handoff'),db=getFirestore(app);
const line='123456',uid='fixture-telecaller',owner='fixture-owner',other='other-telecaller';
const role='telecaller',hex='a'.repeat(64);
const item={id:'123',name:'fixture_reorder_offer',language:'en',status:'APPROVED',category:'MARKETING',parameter_format:'POSITIONAL',components:[{type:'BODY',text:'WELLWITH reorder offers are available.'}]};
const catalog={data:[item]},template=crmStaticTemplate(catalog,item.id);
assert.ok(template);
let sequence=0;
async function fixture({permission=true,existing=false,legacy=false,link=true,mobile,assignment=uid}={}){
 const serial=++sequence,leadId='fixture-lead-'+serial,customerId='fixture-customer-'+serial,n=mobile??('987650'+String(serial).padStart(4,'0')),waId='91'+n,cid=crmHash(line+':'+(legacy?n:waId));
 await db.doc('customers/'+customerId).set({status:'active',name:'Synthetic customer '+serial,mobile:n,mobileNormalized:n});
 await db.doc('leads/'+leadId).set({leadNo:'LD-'+serial,stage:'new',mobile:n,mobileNormalized:n,assignedToUid:assignment,customerId,...(existing&&link?{whatsappConversationId:cid}:{})});
 if(existing){await db.doc('whatsappConversations/'+cid).set({phoneNumberId:line,waId:legacy?n:waId,customerName:'Synthetic',archived:true,lastInboundAt:Timestamp.now(),lastMessageAt:Timestamp.now()});const wamid='wamid.fixture.inbound.'+serial;await db.doc('whatsappConversations/'+cid+'/messages/'+crmHash(line+':'+wamid)).set({direction:'inbound',phoneNumberId:line,waId:legacy?n:waId,wamid,messageAt:Timestamp.now(),content:{text:'Hello'}});}
 if(permission){
  const identity={customerId,mobile:n,customerRevision:hex,sourceHeld:false};
  const paper={sourceLocation:'fixture',batchReference:'fixture',captureStartDate:'2026-01-01',captureEndDate:'2026-01-01',exactScopeText:'WELLWITH WhatsApp reorder offers',scope:REUSABLE_MARKETING_SCOPE};
  const proof=planReusablePaperScope(owner,line,'fixture-'+serial,paper,[identity],[{customerId,mobile:n,knownStop:false,currentOfferDecline:false,knownWithdrawal:false,storedHistoryComplete:true,currentProfileEvidenceDigest:hex}],{explicitFutureOffers:true,everyRowMatched:true,knownOfflineWithdrawalsReviewed:true});
  assert.equal(proof.grants.length,1);await db.doc('whatsappReusableMarketingGrants/'+grantKey(line,customerId,n)).set(proof.grants[0]);await db.doc('whatsappReusableMarketingScopeReceipts/'+proof.receipt.receiptId).set(proof.receipt);
 }
 const handoff={leadId,expectedPrimaryMobile:n,expectedAssignedToUid:assignment},send={...handoff,action:'crmHandoff',templateId:template.id,name:template.name,language:template.language,expectedTemplateDigest:template.digest,requestId:randomUUID()};
 return {leadId,customerId,n,waId,cid,handoff,send};
}
const resolve=(f,actor=uid,claim=role)=>resolveCrmWhatsAppHandoffCore(db,actor,claim,line,f.handoff);
const send=(f,p,input=f.send)=>sendCrmWhatsAppTemplateCore(db,uid,role,line,input,p);
const accepted=(wamid)=>({catalogue:async()=>template,post:async()=>({kind:'accepted',wamid})});
async function denied(p){await assert.rejects(p);}
try{
 await Promise.all([db.doc('users/'+uid).set({role,status:'active'}),db.doc('users/'+other).set({role,status:'active'}),db.doc('users/'+owner).set({role:'owner',status:'active'})]);
 // These are actual registered callable handlers, not a mock of authorization.
 for(const handler of [resolveCrmWhatsAppHandoff,sendApprovedWhatsAppTemplate,sendWhatsAppMessage,manageWhatsAppTemplates]){
  assert.equal(typeof handler.run,'function');
  await assert.rejects(handler.run({data:{}}),error=>error?.code==='unauthenticated');
 }
 // Provider exact static shape; no variables/buttons/utility/media/reserved offers.
 for(const changed of [{category:'UTILITY'},{name:'new_year_2027_customer_offer'},{components:[{type:'BODY',text:'Hello {{1}}'}]},{components:[{type:'BODY',text:'Your invoice payment is due.'}]},{components:[{type:'BODY',text:'https://example.test'}]},{components:[{type:'BODY',text:'Offer'},{type:'BUTTONS',buttons:[{type:'URL',text:'Shop now',url:'https://store.wellwithkarnataka.in/'}]}]}])assert.equal(crmStaticTemplate({data:[{...item,...changed}]},item.id),null);
 assert.throws(()=>parseCrmTemplateSend({action:'crmHandoff',to:'919999999999'}));
 const eligible=await fixture(),preview=await resolve(eligible);assert.deepEqual(preview,{state:'no_chat',templateAllowed:true,chatAllowed:false});assert.equal((await db.doc('whatsappConversations/'+eligible.cid).get()).exists,false);
 const noGrant=await fixture({permission:false});assert.equal((await resolve(noGrant)).templateAllowed,false);await denied(send(noGrant,accepted('wamid.denied')));
 const old=await fixture({existing:true});assert.equal((await resolve(old)).conversation.id,old.cid);assert.equal((await resolve(old)).conversation.archived,true);assert.equal((await resolve(old)).chatAllowed,true);
 await verifyCrmActiveText(db,uid,role,line,old.waId,old.handoff);
 await denied(verifyCrmActiveText(db,uid,role,line,'919999999999',old.handoff));
 await denied(verifyCrmActiveText(db,other,role,line,old.waId,old.handoff));
 await denied(verifyCrmActiveText(db,uid,'owner',line,old.waId,old.handoff));
 await denied(verifyCrmActiveText(db,uid,role,line,eligible.waId,eligible.handoff));
 const wrong=await resolve(old,other);assert.equal(wrong.state,'identity_review');await denied(resolve(old,uid,'owner'));
 const legacy=await fixture({existing:true,legacy:true});assert.equal((await resolve(legacy)).state,'identity_review');
 const stop=await fixture();await db.doc('whatsappInvoiceStops/'+stop.cid).set({fixture:true});assert.equal((await resolve(stop)).reason,'opted_out');await denied(send(stop,accepted('wamid.stop')));
 const dup=await fixture();await db.doc('leads/duplicate-fixture').set({mobile:dup.n,assignedToUid:uid,stage:'new',leadNo:'DUP'});assert.equal((await resolve(dup)).state,'identity_review');
 // Actual guarded provider transport mocked only; exactly one external POST.
 let posts=0;const provider={catalogue:async()=>template,post:async(to)=>{assert.equal(to,eligible.waId);posts++;await new Promise(r=>setTimeout(r,20));return {kind:'accepted',wamid:'wamid.fixture.accepted'};}};
 const pair=await Promise.allSettled([send(eligible,provider),send(eligible,provider)]);assert.equal(posts,1);assert.ok(pair.some(p=>p.status==='fulfilled'&&p.value.sent));
 const replay=await send(eligible,provider);assert.equal(replay.sent,true);assert.equal(replay.replayed,true);assert.equal(posts,1);
 assert.equal((await db.doc('whatsappConversations/'+eligible.cid).get()).exists,true);assert.equal((await db.collection('whatsappConversations/'+eligible.cid+'/messages').get()).size,1);
 const history=await db.collection('leads/'+eligible.leadId+'/communications').get();assert.equal(history.size,1);assert.equal(history.docs[0].get('eventType'),'template_submitted');assert.equal((await db.doc('leads/'+eligible.leadId).get()).get('stage'),'new');
 assert.equal((await resolve(eligible)).templateAllowed,false);await denied(send(eligible,provider,{...eligible.send,requestId:randomUUID()}));assert.equal(posts,1);
 const msg=db.doc('whatsappConversations/'+eligible.cid+'/messages/'+crmHash(line+':wamid.fixture.accepted'));await msg.update({status:'delivered'});assert.equal((await resolve(eligible)).templateAllowed,true);
 // Identity/permission changes during second catalogue verification => no post.
 const changed=await fixture();let checks=0,changedPosts=0;
 await denied(send(changed,{catalogue:async()=>{if(++checks===2)await db.doc('leads/'+changed.leadId).update({assignedToUid:other});return template;},post:async()=>{changedPosts++;return {kind:'accepted',wamid:'wamid.changed'};}}));assert.equal(changedPosts,0);
 const ambiguous=await fixture();let unknownPosts=0;const unknownProvider={catalogue:async()=>template,post:async()=>{unknownPosts++;throw Error('synthetic connection lost');}};
 await denied(send(ambiguous,unknownProvider));await denied(send(ambiguous,unknownProvider,{...ambiguous.send,requestId:randomUUID()}));assert.equal(unknownPosts,1);assert.equal((await db.doc('whatsappConversations/'+ambiguous.cid).get()).exists,false);
 // Accepted provider receipt survives a local history/logging conflict; no resend.
 const conflict=await fixture();const result=await send(conflict,{catalogue:async()=>template,post:async()=>{await db.doc('whatsappConversations/'+conflict.cid+'/messages/'+crmHash(line+':wamid.conflict')).set({wamid:'different'});return {kind:'accepted',wamid:'wamid.conflict'};}});
 assert.equal(result.sent,true);assert.equal(result.logged,false);assert.equal((await send(conflict,accepted('wamid.not-repeated'))).wamid,'wamid.conflict');
 // Signed provider status event arrives before local inbox record. Preserve
 // exact delivery evidence instead of reverting to sent after the receipt.
 const early=await fixture(),earlyWamid='wamid.early.fixture';
 const delivered=Timestamp.fromMillis(Math.floor(Date.now()/1000)*1000),eventId=crmHash(line+':'+earlyWamid+':delivered:'+delivered.seconds);
 const earlyResult=await send(early,{catalogue:async()=>template,post:async()=>{await db.doc('whatsappMessageStatusEvents/'+eventId).set({phoneNumberId:line,wamid:earlyWamid,recipientId:early.waId,status:'delivered',statusAt:delivered,receivedAt:Timestamp.now(),errors:[]});return {kind:'accepted',wamid:earlyWamid};}});
 assert.equal(earlyResult.sent,true);
 assert.equal((await db.doc('whatsappConversations/'+early.cid+'/messages/'+crmHash(line+':'+earlyWamid)).get()).get('status'),'delivered');
 assert.equal((await resolve(early)).templateAllowed,true);
 // Existing broadcast provider guard: a pending recipient is held.
 const held=await fixture(),campaignId='b'.repeat(64),recipientId='c'.repeat(64),attemptId='d'.repeat(64),recipientHash=crmHash(held.waId);
 await db.doc('whatsappReusableMarketingDeliveryGuards/'+crmHash(line+':'+recipientHash)).set({campaignId,recipientId,attemptId});
 await db.doc('whatsappBroadcastCampaigns/'+campaignId+'/recipients/'+recipientId).set({attemptId,recipientHash,state:'sending'});
 assert.equal((await resolve(held)).reason,'provider_hold');await denied(send(held,accepted('wamid.held')));
 // Mock actual provider wrapper verifies exact recipient in Graph acknowledgement.
 const mismatch=await fixture();let networkPosts=0;
 await denied(sendCrmWhatsAppTemplate(db,uid,role,line,'synthetic-token',mismatch.send,async(_url,init)=>{
  if(init?.method==='POST'){networkPosts++;const body=JSON.parse(init.body);assert.equal(body.to,mismatch.waId);assert.equal(body.template.name,template.name);return Response.json({contacts:[{wa_id:'919999999999'}],messages:[{id:'wamid.wrong.contact'}]});}
  return Response.json(catalog);
 }));assert.equal(networkPosts,1);assert.equal((await resolve(mismatch)).templateAllowed,false);
 // No real sender and no fake campaign/lead conversion.
 assert.equal((await db.collection(CRM_TEMPLATE_RECEIPTS).get()).empty,false);
 // Use actual deployed-style Firestore rules + authenticated client SDK.
 // No role can read or write the new server receipt/recipient-fence collection.
 const [host,port]=process.env.FIRESTORE_EMULATOR_HOST.split(':');
 const env=await initializeTestEnvironment({projectId,firestore:{host,port:Number(port),rules:readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8')}});
 try{
  const docs=(await db.collection(CRM_TEMPLATE_RECEIPTS).get()).docs;
  const receipt=docs.find(d=>!d.id.startsWith('recipient_')),fence=docs.find(d=>d.id.startsWith('recipient_'));assert.ok(receipt&&fence);
  for(const role of ['super_admin','owner','manager','cashier','telecaller','marketing','inventory_manager','accounts','dispatch','hr']){
   const actor='client-rule-'+role;await db.doc('users/'+actor).set({status:'active',role});
   const client=env.authenticatedContext(actor,{role}).firestore();
   for(const id of [receipt.id,fence.id]){
    await assertFails(clientGet(clientDoc(client,CRM_TEMPLATE_RECEIPTS,id)));
    await assertFails(clientSet(clientDoc(client,CRM_TEMPLATE_RECEIPTS,id),{forged:true}));
   }
  }
  const anonymous=env.unauthenticatedContext().firestore();
  await assertFails(clientGet(clientDoc(anonymous,CRM_TEMPLATE_RECEIPTS,receipt.id)));
  await assertFails(clientSet(clientDoc(anonymous,CRM_TEMPLATE_RECEIPTS,'forged-new'),{forged:true}));
 }finally{await env.cleanup();}
 console.log('CRM exact handoff + guarded single-recipient provider transport: identity, assignment, opt-out, scope, duplicate/uncertain, local logging, provider hold, exact recipient passed.');
}finally{await db.terminate();await deleteApp(app);}
