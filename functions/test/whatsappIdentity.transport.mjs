import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';

assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18494');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:19494');
assert.equal(process.env.GCLOUD_PROJECT,'demo-wa-review');
// Use the registered callable, without starting any Firestore background triggers.
const registered=process.env.WA_LOCAL_HTTP==='1' ? await import('../lib/index.js') : null;
const db=registered ? getFirestore() : getFirestore(initializeApp({projectId:'demo-wa-review'}));
after(()=>db.terminate());
const hash=value=>createHash('sha256').update(value).digest('hex');

test('authenticated HTTP review checks current roles, preserves history and redacts identities',async t=>{
 // Some containers block the Functions emulator worker socket. Still exercise
 // the real Firebase callable HTTP wrapper, including ID-token verification.
 if(registered){
  const {default:express}=await import('express');
  const {manageWhatsAppCrmLeadWorkflow}=registered;
  const api=express();
  api.use(express.json());
  api.post('/demo-wa-review/asia-south1/manageWhatsAppCrmLeadWorkflow',manageWhatsAppCrmLeadWorkflow);
  const server=await new Promise((resolve,reject)=>{
   const listener=api.listen(15494,'127.0.0.1',()=>resolve(listener));
   listener.once('error',reject);
  });
  t.after(()=>server.close());
 }
 const signup=await fetch('http://127.0.0.1:19494/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({returnSecureToken:true})});
 const {localId,idToken}=await signup.json();
 assert.ok(localId&&idToken);
 const phoneNumberId='fixture',waId='919000000012',wamid=randomUUID();
 const conversationId=hash(phoneNumberId+':'+waId),messageId=hash(phoneNumberId+':'+wamid);
 const runId=hash(conversationId+':'+messageId);
 const conversation=db.collection('whatsappConversations').doc(conversationId);
 const message=conversation.collection('messages').doc(messageId);
 const record=db.collection('whatsappWorkflowRuns').doc(runId);
 const link=db.collection('whatsappWorkflowLeadLinks').doc(hash('9000000012'));
 const lead=db.collection('leads').doc('private-id');
 await conversation.set({phoneNumberId,waId,customerName:'private-name'});
 await message.set({direction:'inbound',waId,phoneNumberId,wamid,content:{text:'private-message'}});
 await record.set({result:'identity_review_required',conversationId,messageId,createdAt:FieldValue.serverTimestamp()});
 await link.set({leadId:lead.id});
 await lead.set({mobile:'9000000022',leadNo:'LD-000012'});
 const versions=async()=>Promise.all([conversation,message,record,link,lead].map(async r=>(await r.get()).updateTime));
 const call=async(data,auth=true)=>(await fetch('http://127.0.0.1:15494/demo-wa-review/asia-south1/manageWhatsAppCrmLeadWorkflow',{
  method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+idToken}:{})},
  body:JSON.stringify({data})})).json();
 const request={action:'reviewIdentity',runId};
 const profile=db.doc('users/'+localId);
 const first=await versions();
 assert.equal((await call(request,false)).error.status,'UNAUTHENTICATED');
 for(const role of ['owner','super_admin']){
  await profile.set({status:'active',role});
  assert.equal((await call({action:'status'})).result.canReviewIdentity,true);
  const response=await call(request);
  assert.deepEqual(response.result,{recorded:null,current:'link_mismatch',conversation:conversationId.slice(0,12),candidates:['LD-000012']});
  assert.doesNotMatch(JSON.stringify(response),/private|90000000/);
 }
 assert.deepEqual(await versions(),first);
 await record.update({reviewReason:'multiple_leads'});
 const next=await versions();
 const result=(await call(request)).result;
 assert.equal(result.recorded,'multiple_leads');
 assert.equal(result.current,'link_mismatch');
 for(const [role,status] of [['telecaller','active'],['manager','active'],['owner','inactive'],['super_admin','inactive']]){
  await profile.set({role,status});
  assert.equal((await call(request)).error.status,'PERMISSION_DENIED');
  assert.equal((await call({action:'status'})).error.status,'PERMISSION_DENIED');
 }
 assert.deepEqual(await versions(),next);
});
