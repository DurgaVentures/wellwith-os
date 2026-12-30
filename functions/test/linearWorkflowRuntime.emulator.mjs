import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {LINEAR_KEYWORD_EXECUTION_ENABLED,manageLinearWorkflowConfiguration,linearRuntimeEmulatorHarness,inspectSignedLinearInbound,linearInboundClaimedByOther,dispatchLinearKeywordReply,writeSignedLinearInbound} from '../lib/whatsapp/linearWorkflowRuntime.js';
const project='demo-wa-linear-protected',host='127.0.0.1:18564';
if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!==host)throw Error('Demo only');
const app=initializeApp({projectId:project},'linear-protected-test'),db=getFirestore(app),harness=linearRuntimeEmulatorHarness(db);
const sha=x=>createHash('sha256').update(x).digest('hex'),hash=x=>sha(JSON.stringify(x));
const scope={accountId:'100',phoneNumberId:'101'},actor='owner-fixture',draftId=randomUUID(),waId='919876500001',cid=sha(scope.phoneNumberId+':'+waId),scopeId=hash(['linear-scope-v1',scope.accountId,scope.phoneNumberId]);
const at=Math.floor(Date.now()/1000)*1000,now=at+1200;
const definition={name:'Fixture exact keyword',trigger:{kind:'keyword',match:'sea buckthorn',template:''},requireConsent:false,steps:[{kind:'reply_text',value:'Thank you for asking.',language:''},{kind:'add_tag',value:'Product enquiry',language:''}]};
const call=(action,extra={},uid=actor)=>manageLinearWorkflowConfiguration(db,uid,scope,{action,...extra},()=>now);
const req=(extra={})=>({requestId:randomUUID(),expectedVersion:0,...extra});
const original={status:'draft',executionEnabled:false,revision:1,definition,fingerprint:hash(definition)};
const fakeAuth={getUser:async uid=>({uid,disabled:false,providerData:[]}),getUserByPhoneNumber:async()=>{throw Object.assign(Error('not found'),{code:'auth/user-not-found'});}};
const rev=s=>sha(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds);
const receiptReference='wwt_'+'a'.repeat(30),pilotPath='whatsappOwnerVerificationPilot/one-live-inr-v1',paymentPath='whatsappOwnerPaymentVerifications/one-live-inr-v1',receiptPath='whatsappOwnerPaymentVerificationReceipts/'+receiptReference;
const oldPay='wamid.synthetic_prior_pay',oldSource='wamid.synthetic_prior_source',payMessageId=sha(scope.phoneNumberId+':'+oldPay),sourceMessageId=sha(scope.phoneNumberId+':'+oldSource),msgBase='whatsappConversations/'+cid+'/messages/';
async function seedActivation(version,epoch,enabledAtMs){
 await db.doc(pilotPath).set({state:'pay_sent',actorUid:actor,recipient:waId,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,payWamidHash:sha(oldPay)});
 await db.doc(paymentPath).set({state:'verified_capture',uid:actor,reference:receiptReference});
 await db.doc(receiptPath).set({eventDigest:'c'.repeat(64)});
 await db.doc(msgBase+payMessageId).set({wamid:oldPay});
 await db.doc(msgBase+sourceMessageId).set({wamid:oldSource});
 const [u,p,r,receipt,pay,source]=await Promise.all([db.doc('users/'+actor).get(),db.doc(pilotPath).get(),db.doc(paymentPath).get(),db.doc(receiptPath).get(),db.doc(msgBase+payMessageId).get(),db.doc(msgBase+sourceMessageId).get()]);
 const proof={schema:2,scope,ownerUid:actor,ownerRevision:rev(u),recipientHash:sha(waId),pilotRevision:rev(p),paymentRevision:rev(r),receiptRevision:rev(receipt),receiptReference,ownerCaptureEventDigest:'c'.repeat(64),acceptedPayNowHash:sha(oldPay),payMessageId,payMessageRevision:rev(pay),sourceMessageId,sourceMessageRevision:rev(source),sourceAtMs:at-10000,version,epoch,versionId:hash(['linear-version-v1',scopeId,version]),draftId,draftRevision:1,fingerprint:original.fingerprint};
 const activationReceiptId=sha('receipt:'+version),activationReviewId=sha('review:'+version),providerProofDigest=hash(proof);
 await db.doc('whatsappLinearOwnerPilotReceipts/'+activationReceiptId).set({kind:'owner_keyword_activation_commit',actorUid:actor,scope,version,epoch,proofDigest:providerProofDigest,activationExpiresAtMs:at+600000,result:{state:'armed',runtimeReleaseEnabled:true,executionScope:'one_verified_owner'}});
 await db.doc('whatsappLinearOwnerPilotReviews/'+activationReviewId).set({actorUid:actor,scope,version,epoch,proofDigest:providerProofDigest,usedAtMs:enabledAtMs});
 await db.doc('whatsappLinearWorkflowActivations/'+scopeId).set({...proof,enabled:true,mode:'single_verified_owner_keyword_pilot_v1',providerProofDigest,activationReceiptId,activationReviewId,enabledAtMs,expiresAtMs:at+600000});
}
let next=0;
async function insert(text,recipient=waId,claimedByOther=false,time=at){
 const wamid='wamid.synthetic_'+(++next),conversationId=sha(scope.phoneNumberId+':'+recipient),messageId=sha(scope.phoneNumberId+':'+wamid),message={id:wamid,from:recipient,type:'text',text:{body:text},timestamp:String(time/1000)};
 const conv=db.doc('whatsappConversations/'+conversationId),messageRef=conv.collection('messages').doc(messageId);
 await db.runTransaction(async tx=>{const [old,c]=await Promise.all([tx.get(messageRef),tx.get(conv)]);if(old.exists)return;
  const input={scope,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,waId:recipient,wamid,messageId,conversationId,message,conversation:c.data(),claimedByOther,now:Math.max(now,time+500)};
  // Production wrapper rejects synthetic account even in optional release variant.
  assert.equal(await inspectSignedLinearInbound(db,tx,input),null);
  const plan=await harness.inspect(tx,input);if(plan)writeSignedLinearInbound(db,tx,plan);
  tx.create(messageRef,{wamid,direction:'inbound',type:'text',content:{type:'text',text},phoneNumberId:scope.phoneNumberId,waId:recipient,messageAt:Timestamp.fromMillis(time),...(plan?{linearWorkflowEvidenceId:plan.evidenceId}:{})});
  tx.set(conv,{phoneNumberId:scope.phoneNumberId,waId:recipient,lastInboundAt:Timestamp.fromMillis(Math.max(c.data()?.lastInboundAt?.toMillis()??0,time)),tags:c.data()?.tags??[]},{merge:true});
 });return {messageId,conversationId};
}
test('original configuration owner review, exact first-insert plan, reserved sender, pause and private off',async()=>{
 try{
  assert.equal(LINEAR_KEYWORD_EXECUTION_ENABLED,true);
  assert.equal(linearInboundClaimedByOther(null,{kind:'diagnostic'}),false);
  assert.equal(linearInboundClaimedByOther(null,{kind:'tracked'}),true);
  assert.equal(linearInboundClaimedByOther({kind:'owner_payment'},null),true);
  assert.equal(linearInboundClaimedByOther(null,null),false);
  await db.doc('users/'+actor).set({status:'active',role:'super_admin'});await db.doc('users/cashier-fixture').set({status:'active',role:'cashier'});
  await db.doc('whatsappWorkflowDrafts/'+draftId).set(original);
  await assert.rejects(()=>call('status',{},'cashier-fixture'),/Owner or/);
  assert.equal((await call('status')).version,0);
  await db.doc('whatsappWorkflowDrafts/'+draftId).set({...original,definition:{...definition,requireConsent:true},fingerprint:hash({...definition,requireConsent:true})});
  await assert.rejects(()=>call('review',req({draftId,draftRevision:1})),/consent/);
  await db.doc('whatsappWorkflowDrafts/'+draftId).set(original);
  const reviewReq=req({draftId,draftRevision:1}),review=await call('review',reviewReq);assert.equal((await call('review',reviewReq)).reviewToken,review.reviewToken);
  const pubReq=req({reviewToken:review.reviewToken,confirmedServiceReply:true}),published=await call('publish',pubReq);
  assert.equal(published.state,'published_configuration');assert.equal(published.executionEnabled,false);assert.equal((await call('publish',pubReq)).replayed,true);
  assert.deepEqual((await db.doc('whatsappWorkflowDrafts/'+draftId).get()).data(),original);
  const head=(await db.doc('whatsappLinearWorkflowHeads/'+scopeId).get()).data();
  const none=await insert('sea buckthorn');assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+none.messageId).get()).exists,false);
  // Synthetic isolated activation only. No production writer or real request.
  await db.doc('whatsappLinearWorkflowActivations/'+scopeId).set({schema:1,enabled:true,mode:'single_verified_recipient',scope,version:1,epoch:head.epoch,fingerprint:original.fingerprint,ownerUid:actor,recipientHash:sha(waId),enabledAtMs:at-1000,expiresAtMs:at+600000});
  const oldGate=await insert('sea buckthorn',waId,false,at);assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+oldGate.messageId).get()).exists,false);
  await seedActivation(1,head.epoch,at-1000);await db.doc('whatsappLinearWorkflowActivations/'+scopeId).update({enabled:false});
  const privateOff=await insert('sea buckthorn',waId,false,at);assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+privateOff.messageId).get()).data().queued,false);assert.equal((await db.collection('whatsappLinearWorkflowOutbox').get()).empty,true);
  await db.doc('whatsappLinearWorkflowActivations/'+scopeId).update({enabled:true});
  const unrelated=await insert('sea buckthorn','919876500002',linearInboundClaimedByOther(null,{kind:'tracked'}));assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+unrelated.messageId).get()).exists,false);
  const claimed=await insert('sea buckthorn',waId,linearInboundClaimedByOther(null,{kind:'tracked'}),at+1000);assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+claimed.messageId).get()).data().queued,false);
  // Fresh later source, current previous cursor from claimed event.
  const only=await insert(' SEA BUCKTHORN ',waId,false,at+1000); // same second holds
  assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+only.messageId).get()).data().queued,false);
  // Move controlled clock for a genuinely newer signed inbound.
  const newTime=at+2000;
  await db.runTransaction(async tx=>{
   const c=db.doc('whatsappConversations/'+cid),old=await tx.get(c),id='wamid.synthetic_final',mid=sha(scope.phoneNumberId+':'+id);
   const i={scope,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,waId,wamid:id,messageId:mid,conversationId:cid,message:{id,from:waId,type:'text',text:{body:'sea buckthorn'},timestamp:String(newTime/1000)},conversation:old.data(),claimedByOther:linearInboundClaimedByOther(null,{kind:'diagnostic'}),now:newTime+500};
   const plan=await harness.inspect(tx,i);assert(plan);writeSignedLinearInbound(db,tx,plan);
   tx.create(c.collection('messages').doc(mid),{wamid:id,direction:'inbound',type:'text',content:{type:'text',text:'sea buckthorn'},phoneNumberId:scope.phoneNumberId,waId,messageAt:Timestamp.fromMillis(newTime),linearWorkflowEvidenceId:mid});
   tx.update(c,{lastInboundAt:Timestamp.fromMillis(newTime)});
  });
  const queued=await db.collection('whatsappLinearWorkflowOutbox').get();assert.equal(queued.size,1);const jobId=queued.docs[0].id;
  let calls=0;const sender=async payload=>{calls++;assert.equal(payload.to,waId);assert.equal(payload.type,'text');assert.equal(payload.text.body,definition.steps[0].value);return 'wamid.synthetic_accepted';};
  assert.equal(await dispatchLinearKeywordReply(db,jobId,scope,sender,()=>newTime+500),false);assert.equal(calls,0);
  await Promise.all([harness.dispatch(jobId,scope,sender,()=>newTime+500,fakeAuth),harness.dispatch(jobId,scope,sender,()=>newTime+500,fakeAuth)]);assert.equal(calls,1);
  assert.equal((await db.doc('whatsappLinearWorkflowOutbox/'+jobId).get()).data().state,'accepted');assert.deepEqual((await db.doc('whatsappConversations/'+cid).get()).data().tags,['Product enquiry']);
  assert.equal((await call('pause',req({expectedVersion:1}))).state,'paused');
  assert.equal((await db.collection('whatsappLinearWorkflowVersions').get()).size,1);
  const again=await call('review',req({expectedVersion:1,draftId,draftRevision:1}));const p2=await call('publish',req({expectedVersion:1,reviewToken:again.reviewToken,confirmedServiceReply:true}));
  await seedActivation(2,p2.epoch,at+2500);
  await insert('sea buckthorn',waId,false,at+3000);const second=(await db.collection('whatsappLinearWorkflowOutbox').where('version','==',2).get()).docs[0];assert(second);
  let failures=0;const timeout=async()=>{failures++;throw Error('synthetic provider timeout');};await harness.dispatch(second.id,scope,timeout,()=>at+3500,fakeAuth);assert.equal((await second.ref.get()).data().state,'send_unknown');await harness.dispatch(second.id,scope,timeout,()=>at+3600,fakeAuth);assert.equal(failures,1);
  await call('pause',req({expectedVersion:2}));const r3=await call('review',req({expectedVersion:2,draftId,draftRevision:1}));const p3=await call('publish',req({expectedVersion:2,reviewToken:r3.reviewToken,confirmedServiceReply:true}));
  await seedActivation(3,p3.epoch,at+4000);
  await insert('sea buckthorn',waId,false,at+5000);const third=(await db.collection('whatsappLinearWorkflowOutbox').where('version','==',3).get()).docs[0];assert(third);
  await db.doc('whatsappConversationAutomationControls/'+cid).set({schema:1,mode:'paused',revision:1,changedAt:Timestamp.now(),stoppedAt:null});assert.equal(await harness.dispatch(third.id,scope,sender,()=>at+5500,fakeAuth),false);assert.equal(calls,1);
  await insert('STOP',waId,false,at+6000);assert.equal(await harness.dispatch(third.id,scope,sender,()=>at+6500,fakeAuth),false);assert.equal((await third.ref.get()).data().state,'held');assert.equal(calls,1);
  assert.equal((await db.collection('whatsappLinearWorkflowVersions').get()).size,3);
  for(const name of ['leads','customers','sales','whatsappPaymentLinkConfirmations','whatsappAdOrderOutbox'])assert.equal((await db.collection(name).limit(1).get()).empty,true);
 }finally{await deleteApp(app);}
});
