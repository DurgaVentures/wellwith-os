import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,createHmac} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {WHATSAPP_LINEAR_WORKFLOW_EXECUTION_ENABLED,readLinearDefinition,reviewPublishSyntheticLinear,pauseSyntheticLinear,captureSyntheticLinear,claimSyntheticLinearReply,settleSyntheticLinearReply} from '../lib/whatsapp/linearWorkflowRuntimeRehearsal.js';
const project='demo-wa-linear-runtime',host='127.0.0.1:18563';
if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!==host)throw Error('Demo only');
const app=initializeApp({projectId:project},'linear-workflow-runtime-test'),db=getFirestore(app);
const hash=s=>createHash('sha256').update(s).digest('hex'),digest=x=>hash(JSON.stringify(x));
const scope={accountId:'100',phoneNumberId:'101'},actorUid='owner-fixture',draftId='12345678-1234-4abc-8abc-123456789abc';
const secret='synthetic-signing-key',at=Math.floor(Date.now()/1000)*1000,now=at+1200;
const def={name:'Fixture menu',trigger:{kind:'keyword',match:'sea buckthorn',template:''},requireConsent:false,steps:[{kind:'reply_text',value:'Thanks for asking about the product.',language:''},{kind:'add_tag',value:'Product enquiry',language:''}]};
const saved=(definition=def,revision=1)=>({status:'draft',executionEnabled:false,revision,definition,fingerprint:digest(definition)});
const pub=(expectedVersion=0,draftRevision=1,uid=actorUid)=>reviewPublishSyntheticLinear(db,{scope,actorUid:uid,draftId,draftRevision,expectedVersion,confirmedServiceReply:true,now});
function env(message,override=scope){return Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{id:override.accountId,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:override.phoneNumberId},messages:[message]}}]}]}));}
function sig(raw){return 'sha256='+createHmac('sha256',secret).update(raw).digest('hex');}
let counter=0;
const wa=n=>'9198765000'+String(n).padStart(2,'0');
async function inbound(recipient,text,atMs=at,extras={},storedExtras={}){
 const wamid='wamid.synthetic_'+(++counter),m={id:wamid,from:recipient,type:'text',timestamp:String(atMs/1000),text:{body:text},...extras};
 const cid=hash(scope.phoneNumberId+':'+recipient),mid=hash(scope.phoneNumberId+':'+wamid),ref=db.doc('whatsappConversations/'+cid);
 const previous=(await ref.get()).data();await ref.set({phoneNumberId:scope.phoneNumberId,waId:recipient,lastInboundAt:Timestamp.fromMillis(Math.max(previous?.lastInboundAt?.toMillis()??0,atMs)),tags:previous?.tags??[],updatedAt:Timestamp.fromMillis(now)});
 await ref.collection('messages').doc(mid).set({wamid,direction:'inbound',type:m.type,content:{type:m.type,text},phoneNumberId:scope.phoneNumberId,waId:recipient,messageAt:Timestamp.fromMillis(atMs),...storedExtras});
 const raw=env(m);return {raw,signature:sig(raw),cid,mid,recipient};
}
const capture=x=>captureSyntheticLinear(db,scope,x.raw,x.signature,secret,now);
const accept=(x,i)=>({messaging_product:'whatsapp',contacts:[{wa_id:x.recipient}],messages:[{id:'wamid.synthetic_out_'+i}]});
test('original draft CAS, signed keyword, outbox one claim and one tag, fences and uncertainty',async()=>{
 try{
  assert.equal(WHATSAPP_LINEAR_WORKFLOW_EXECUTION_ENABLED,false);
  await db.doc('users/'+actorUid).set({status:'active',role:'owner'});await db.doc('users/cashier-fixture').set({status:'active',role:'cashier'});
  await db.doc('whatsappWorkflowDrafts/'+draftId).set(saved());
  assert.deepEqual(readLinearDefinition(def),def);assert.equal(readLinearDefinition({...def,trigger:{kind:'message_received',match:'',template:''}}),null);
  await assert.rejects(()=>pub(0,1,'cashier-fixture'),/revision/);
  await assert.rejects(()=>pub(0,2),/revision/);
  await db.doc('whatsappWorkflowDrafts/'+draftId).set(saved({...def,requireConsent:true}));await assert.rejects(()=>pub(),/consent/);await db.doc('whatsappWorkflowDrafts/'+draftId).set(saved());
  assert.equal((await pub()).version,1);assert.equal((await pub()).replayed,true);
  const a=await inbound(wa(1),' SEA BUCKTHORN ');
  assert.equal((await captureSyntheticLinear(db,scope,a.raw,'sha256='+'0'.repeat(64),secret,now)).state,'invalid');
  const first=await capture(a);assert.equal(first.state,'queued');
  assert.equal((await capture(a)).state,'duplicate');
  const dupKeyword=await inbound(wa(1),'sea buckthorn',at-1000);assert.equal((await capture(dupKeyword)).state,'held');
  const claims=await Promise.all([claimSyntheticLinearReply(db,first.jobId,now),claimSyntheticLinearReply(db,first.jobId,now)]);
  assert.equal(claims.filter(x=>x.payload).length,1);assert.deepEqual(claims.find(x=>x.payload).payload,{messaging_product:'whatsapp',recipient_type:'individual',to:a.recipient,type:'text',text:{body:def.steps[0].value,preview_url:false}});
  assert.equal((await settleSyntheticLinearReply(db,first.jobId,accept(a,1),now+10)).state,'accepted');
  assert.equal((await settleSyntheticLinearReply(db,first.jobId,accept(a,1),now+10)).state,'accepted');
  assert.deepEqual((await db.doc('whatsappConversations/'+a.cid).get()).data().tags,['Product enquiry']);
  const later=await inbound(wa(1),'sea buckthorn',at+1000);assert.equal((await capture(later)).state,'held');
  const referral=await inbound(wa(2),'sea buckthorn',at,{referral:{source_type:'ad'}});assert.equal((await capture(referral)).state,'held');
  const pilot=await inbound(wa(3),'sea buckthorn',at,{}, {ownerPaymentPilotEvidenceId:'fixture'});assert.equal((await capture(pilot)).state,'held');
  const ctwa=await inbound(wa(4),'sea buckthorn',at,{}, {adInquiryEvidenceId:'fixture'});assert.equal((await capture(ctwa)).state,'held');
  const non=await inbound(wa(5),'sea buckthorn please');assert.equal((await capture(non)).state,'held');
  const old=await inbound(wa(13),'sea buckthorn',at-301000);assert.equal((await capture(old)).state,'held');
  const wrong=await inbound(wa(14),'sea buckthorn',at,{}, {content:{type:'text',text:'Other'}});assert.equal((await capture(wrong)).state,'held');
  const timeout=await inbound(wa(15),'sea buckthorn'),tj=await capture(timeout);await claimSyntheticLinearReply(db,tj.jobId,now);assert.equal((await settleSyntheticLinearReply(db,tj.jobId,null,now+20)).state,'send_unknown');assert.equal((await claimSyntheticLinearReply(db,tj.jobId,now+100)).payload,undefined);
  const b=await inbound(wa(6),'sea buckthorn'),bjob=await capture(b);assert.equal(bjob.state,'queued');await claimSyntheticLinearReply(db,bjob.jobId,now);
  assert.equal((await settleSyntheticLinearReply(db,bjob.jobId,accept(a,2),now+10)).state,'send_unknown');assert.equal((await claimSyntheticLinearReply(db,bjob.jobId,now+20)).payload,undefined);assert.deepEqual((await db.doc('whatsappConversations/'+b.cid).get()).data().tags,[]);
  const c=await inbound(wa(7),'sea buckthorn'),cj=await capture(c);const stop=await inbound(wa(7),'STOP',at+1000);assert.equal((await capture(stop)).state,'stopped');assert.equal((await claimSyntheticLinearReply(db,cj.jobId,now)).state,'held');
  const d=await inbound(wa(8),'sea buckthorn'),dj=await capture(d);const tie=await inbound(wa(8),'different');await capture(tie);assert.equal((await claimSyntheticLinearReply(db,dj.jobId,now)).state,'held');
  const e=await inbound(wa(9),'sea buckthorn'),ej=await capture(e);await db.doc('whatsappInvoiceStops/'+e.cid).set({stop:true});assert.equal((await claimSyntheticLinearReply(db,ej.jobId,now)).state,'held');
  const f=await inbound(wa(10),'sea buckthorn'),fj=await capture(f);assert.equal((await claimSyntheticLinearReply(db,fj.jobId,at+86400000)).state,'held');
  const g=await inbound(wa(11),'sea buckthorn'),gj=await capture(g);await claimSyntheticLinearReply(db,gj.jobId,now);await pauseSyntheticLinear(db,scope,actorUid,1);assert.equal((await settleSyntheticLinearReply(db,gj.jobId,accept(g,3),now+20)).tagApplied,false);
  assert.equal((await pub(1)).version,2);
  const h=await inbound(wa(12),'sea buckthorn'),hj=await capture(h);await db.doc('whatsappWorkflowDrafts/'+draftId).set(saved({...def,name:'Changed'},2));assert.equal((await claimSyntheticLinearReply(db,hj.jobId,now)).state,'held');
  assert.equal((await db.collection('whatsappWorkflowDrafts').get()).size,1);
  for(const name of ['leads','customers','sales','whatsappPaymentLinkConfirmations','whatsappGraphRuntimeHeads','whatsappAdOrderOutbox'])assert.equal((await db.collection(name).limit(1).get()).empty,true);
 }finally{await deleteApp(app);}
});
