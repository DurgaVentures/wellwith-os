import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
process.env.WHATSAPP_PHONE_NUMBER_ID='synthetic-phone';
initializeApp({projectId:'demo-wa-leads-'+randomUUID().slice(0,8)});
const {manageWhatsAppCrmLeadWorkflow,processIncomingCrmLead,captureWhatsAppCrmLead,runtimePath}=await import('../lib/whatsapp/crmLeadWorkflow.js');
const {manageWhatsAppWorkflowDrafts}=await import('../lib/whatsapp/workflowDrafts.js');
const db=getFirestore();after(()=>db.terminate());
const hash=v=>createHash('sha256').update(v).digest('hex');
const run=(uid,data)=>manageWhatsAppCrmLeadWorkflow.run({auth:uid?{uid}:undefined,data});
const draftRun=(uid,data)=>manageWhatsAppWorkflowDrafts.run({auth:uid?{uid}:undefined,data});
for(const [uid,role,status] of [['owner','owner','active'],['admin','super_admin','active'],['caller','telecaller','active'],['inactive','owner','inactive']])await db.doc('users/'+uid).set({role,status,displayName:uid});
const definition={name:'New WhatsApp lead',trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'create_crm_lead',value:'default',language:''}]};
const draftId=randomUUID(),phone='synthetic-phone';
async function incoming(mobile,kind='text',dir='inbound',at=Date.now()+2000,provider=phone){
 const waId='91'+mobile,conversationId=hash(provider+':'+waId),wamid=randomUUID(),messageId=hash(provider+':'+wamid);
 await db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId:provider,customerName:'Synthetic inquiry'});
 await db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).set({waId,wamid,phoneNumberId:provider,type:kind,direction:dir,content:{type:kind,text:'private synthetic message'},createdAt:Timestamp.fromMillis(at)});
 return {conversationId,messageId};
}
const processLead=m=>processIncomingCrmLead(db,m.conversationId,m.messageId,phone);
let activatePayload;
test('owner-only reviewed single CRM recipe, simulation and activation idempotency',async()=>{
 for(const uid of ['caller','inactive',null])await assert.rejects(run(uid,{action:'status'}),{code:uid?'permission-denied':'unauthenticated'});
 const save={action:'save',id:draftId,revision:0,definition};assert.equal((await draftRun('owner',save)).revision,1);
 await assert.rejects(draftRun('owner',{...save,id:randomUUID(),definition:{...definition,requireConsent:true}}),{code:'invalid-argument'});
 const event={kind:'message_received',value:'',template:'',windowOpen:true,consent:false,existingLead:true};
 assert.equal((await draftRun('owner',{action:'simulate',definition,event})).actions[0].result,'skipped');
 const pre=await incoming('9000000001');assert.equal((await processLead(pre)).result,'ignored');
 activatePayload={action:'enable',draftId,draftRevision:1,expectedVersion:0,requestId:randomUUID()};
 await assert.rejects(run('caller',activatePayload),{code:'permission-denied'});
 assert.equal((await run('owner',activatePayload)).enabled,true);assert.equal((await run('owner',activatePayload)).replayed,true);
 await assert.rejects(draftRun('owner',{...save,revision:1,definition:{...definition,name:'Changed'}}),{code:'failed-precondition'});
 await assert.rejects(run('owner',{...activatePayload,requestId:randomUUID()}),{code:'aborted'});
});
test('signed stored incoming path: concurrent retries and same number only create one lead',async()=>{
 await db.doc('businessSettings/crmAssignment').set({enabled:true,defaultAssigneeUid:'caller'});
 const one=await incoming('9000000002'),two=await incoming('9000000002','image');
 const results=await Promise.all([processLead(one),processLead(two),processLead(one)]);
 assert.equal(results.filter(x=>x.result==='created_assigned'&&!x.replayed).length,1);
 const leads=await db.collection('leads').get();assert.equal(leads.size,1);
 const l=leads.docs[0].data();assert.equal(l.leadNo,'LD-000001');assert.equal(l.mobile,'9000000002');assert.equal(l.assignedToUid,'caller');assert.equal(l.source,'WhatsApp');assert.equal(l.stage,'new');assert.equal(l.estimatedValue,0);assert.equal(l.whatsappConsent,undefined);
 assert.equal((await db.collection('customers').get()).size,0);
 assert.doesNotMatch(JSON.stringify(l),/private synthetic message/);
 assert.equal((await db.doc('invoiceSequences/crm_leads_permanent').get()).data().lastNumber,1);
 // Registered event entrypoint also processes the same real document; exact retry is safe.
 await captureWhatsAppCrmLead.run({params:one});assert.equal((await db.collection('leads').get()).size,1);
});
test('existing primary/alternate mobile or customer identity: never duplicate or overwrite',async()=>{
 await db.doc('leads/existing').set({leadNo:'LEGACY-1',mobile:'9000000099',alternateMobile:'+91 9000000003',stage:'converted',assignedToUid:'existing-owner'});
 const event=await incoming('9000000003');assert.equal((await processLead(event)).result,'existing_lead');
 assert.equal((await db.doc('leads/existing').get()).data().stage,'converted');
 await db.doc('customers/synthetic1').set({mobileNormalized:'9000000004',name:'A'});await db.doc('customers/synthetic2').set({mobile:'9000000004',name:'B'});
 assert.equal((await processLead(await incoming('9000000004'))).result,'identity_review_required');
 assert.equal((await db.doc('invoiceSequences/crm_leads_permanent').get()).data().lastNumber,1);
});
test('outbound, reaction, pre-activation or another phone ignored; no default means unassigned',async()=>{
 assert.equal((await processLead(await incoming('9000000005','text','outbound'))).result,'ignored');
 assert.equal((await processLead(await incoming('9000000006','reaction'))).result,'ignored');
 assert.equal((await processLead(await incoming('9000000007','text','inbound',Date.now()-600000))).result,'ignored');
 assert.equal((await processLead(await incoming('9000000008','text','inbound',Date.now()+1000,'other'))).result,'ignored');
 await db.doc('businessSettings/crmAssignment').set({enabled:false});
 const result=await processLead(await incoming('9000000009'));assert.equal(result.result,'created_unassigned');assert.equal(result.leadNo,'LD-000002');
 const l=(await db.collection('leads').where('mobile','==','9000000009').get()).docs[0].data();assert.equal(l.assignedToUid,'');
});
test('owner and super administrator identity recheck reproduces seven conflicts without side effects or private details',async()=>{
 await db.doc('users/inactiveAdmin').set({role:'super_admin',status:'inactive'});
 await db.doc('users/manager').set({role:'manager',status:'active'});
 await db.doc('users/badRole').set({role:['owner'],status:'active'});
 const cases=['invalid_link','missing_lead','link_mismatch','multiple_leads','multiple_customers','customer_leads','customer_mismatch'];
 for(const [index,reason] of cases.entries()){
  const mobile='900000003'+index, event=await incoming(mobile);
  const link=db.collection('whatsappWorkflowLeadLinks').doc(hash(mobile));
  const customerId='private-customer-'+index;
  const lead=(suffix,data)=>db.collection('leads').doc('private-lead-'+index+suffix).set({leadNo:'LD-00003'+suffix,...data});
  if(index<3)await link.set({leadId:index===0?'bad/path':'private-lead-'+index+'1'});
  if(index===2)await lead(1,{mobile:'9000000800'});
  if(index===3){await lead(1,{mobile});await lead(2,{alternateMobile:mobile});await lead(3,{mobile,leadNo:'private free text'});}
  if(index>=4)await db.collection('customers').doc(customerId).set({mobile});
  if(index===4)await db.collection('customers').doc(customerId+'b').set({mobileNormalized:mobile});
  if(index>=5)await lead(1,{customerId,mobile:'9000000800'});
  if(index===5)await lead(2,{customerId});
  const before=(await db.collection('leads').get()).size;
  assert.equal((await processLead(event)).result,'identity_review_required');
  const runId=hash(event.conversationId+':'+event.messageId);
  const request={action:'reviewIdentity',runId};
  const ref=db.collection('whatsappWorkflowRuns').doc(runId);
  const snapshot=await ref.get();
  assert.equal(snapshot.get('reviewReason'),reason);
  const result=await run('owner',request);
  assert.deepEqual(await run('admin',request),result);
  assert.equal(result.current,reason);
  assert.equal(result.recorded,reason);
  assert.equal(result.conversation,event.conversationId.slice(0,12));
  assert.doesNotMatch(JSON.stringify(result),/private|9000000|Synthetic/);
  if(index===3)assert.deepEqual(result.candidates.sort(),['LD-000031','LD-000032']);
  assert.equal((await db.collection('leads').get()).size,before);
  assert.equal((await link.get()).exists,index<3);
  assert.equal((await ref.get()).updateTime.isEqual(snapshot.updateTime),true);
  assert.equal((await db.doc('invoiceSequences/crm_leads_permanent').get()).get('lastNumber'),2);
  if(index===0){
   for(const uid of ['caller','inactive','inactiveAdmin','manager','badRole',null])await assert.rejects(run(uid,request),{code:uid?'permission-denied':'unauthenticated'});
   await assert.rejects(run('owner',{...request,mobile}),{code:'invalid-argument'});
   await assert.rejects(run('owner',{action:'reviewIdentity',runId:hash('missing')}),{code:'not-found'});
   // Simulate an older generic run and subsequently changed synthetic data.
   const {reviewReason,...legacy}=snapshot.data();
   await ref.set(legacy);
   assert.equal((await run('owner',request)).recorded,null);
   await link.delete();
   assert.equal((await run('owner',request)).current,'not_reproduced');
   await db.doc('whatsappConversations/'+event.conversationId).update({waId:'changed'});
   assert.equal((await run('owner',request)).current,'unavailable');
  }
 }
 const status=await run('owner',{action:'status'});
 assert.equal(status.canReviewIdentity,true);
 assert.equal((await run('admin',{action:'status'})).canReviewIdentity,true);
 assert.doesNotMatch(JSON.stringify(status),/private|candidates|reviewReason|conversationId/);
});
test('sequence lock and disable fail closed; old activation retry does not reenable',async()=>{
 await db.doc('invoiceSequences/crm_leads_permanent').update({renumbering:true});
 assert.equal((await processLead(await incoming('9000000010'))).result,'sequence_review_required');
 assert.equal((await db.doc('invoiceSequences/crm_leads_permanent').get()).data().lastNumber,2);
 const disable={action:'disable',expectedVersion:1,requestId:randomUUID()};assert.equal((await run('owner',disable)).enabled,false);
 assert.equal((await run('owner',activatePayload)).enabled,false);
 assert.equal((await processLead(await incoming('9000000011'))).result,'ignored');
 assert.equal((await db.doc(runtimePath).get()).data().enabled,false);
 const status=await run('owner',{action:'status'});assert.ok(status.recent.some(r=>r.result==='sequence_review_required'));
});
