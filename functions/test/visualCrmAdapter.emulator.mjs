import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {getAuth} from 'firebase-admin/auth';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
initializeApp({projectId:'demo-visual-crm-adapter'});
const db=getFirestore();after(()=>db.terminate());
const {processIncomingCrmLead,runtimePath}=await import('../lib/whatsapp/crmLeadWorkflow.js');
const {executeVisualCrmNodesInTransaction:execute}=await import('../lib/whatsapp/visualCrmLeadAdapter.js');
const {selectPresentTelecaller}=await import('../lib/whatsapp/attendanceRouting.js');
const {selectVisualRosterCaller}=await import('../lib/whatsapp/visualCallerRosterRouting.js');
const {indiaAttendanceClock}=await import('../lib/hr/attendanceSites.js');
const hash=v=>createHash('sha256').update(v).digest('hex'),phone='1234567890',workflowId=randomUUID();
const day=indiaAttendanceClock().date,suffix=day.replaceAll('-','');
await getAuth().createUser({uid:'owner'});await db.doc('users/owner').set({role:'owner',status:'active'});
await db.doc(runtimePath).set({enabled:false,version:1});
await db.doc('users/caller').set({role:'telecaller',status:'active',displayName:'Caller'});
await db.doc('staffAttendanceProfiles/caller').set({status:'active',employeeId:'caller',gpsRequired:false});
await db.doc('staffShiftSessions/caller_'+suffix).set({date:day,staffUid:'caller',employeeId:'caller',status:'checked_in',checkInAt:Timestamp.now()});
async function inbound(mobile,signed=true){
 const waId='91'+mobile,conversationId=hash(phone+':'+waId),wamid=randomUUID(),messageId=hash(phone+':'+wamid),eventAtMs=Math.floor(Date.now()/1000)*1000;
 await db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId:phone,customerName:'Synthetic'});
 await db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).set({waId,wamid,phoneNumberId:phone,direction:'inbound',type:'text',createdAt:Timestamp.fromMillis(eventAtMs),messageAt:Timestamp.fromMillis(eventAtMs),...(signed?{visualCrmEvidenceId:messageId,visualWorkflowClaimId:messageId}:{})});
 return {workflowId,version:1,epoch:1,runId:randomUUID(),assignNodeId:'assign',followUpNodeId:'follow',conversationId,messageId,waId,phoneNumberId:phone,actorUid:'owner',eventAtMs,followUpMinutes:60};
}
const run=i=>db.runTransaction(tx=>execute(db,tx,i));
const lead=async mobile=>(await db.collection('leads').where('mobile','==',mobile).get()).docs;
test('signed event creates one assigned lead and exact 60-minute follow-up with old runtime OFF, concurrent retries one receipt',async()=>{
 const i=await inbound('9100000011');
 assert.equal((await processIncomingCrmLead(db,i.conversationId,i.messageId,phone)).result,'ignored');
 const out=await Promise.all([run(i),run(i)]);assert.equal(out.filter(x=>x.replayed).length,1);
 const [doc]=await lead('9100000011');assert.equal((await lead('9100000011')).length,1);
 assert.equal(doc.get('assignedToUid'),'caller');const chat=await db.doc('whatsappConversations/'+i.conversationId).get();assert.equal(chat.get('assignedToUid'),'caller');assert.equal(chat.get('staffAccessUid'),'caller');assert.equal(chat.get('crmAssignmentLeadId'),doc.id);assert.equal(chat.get('crmAssignmentHistoryId'),doc.get('lastAssignmentHistoryId'));assert.equal(doc.get('nextFollowUpAt').toMillis(),i.eventAtMs+3600000);assert.equal(doc.get('followUpPrecision'),'minute');assert.equal((await doc.ref.collection('assignmentHistory').get()).size,1);
 const receipt=await db.doc('whatsappWorkflowRuns/'+hash(i.conversationId+':'+i.messageId)).get();assert.equal(receipt.get('visualRunId'),i.runId);assert.equal(receipt.get('leadId'),doc.id);assert.equal((await db.doc(runtimePath).get()).get('enabled'),false);
});
test('unsigned event, invalid owner, wrong duration, and enabled legacy do not write',async()=>{
 const unsigned=await inbound('9100000012',false);assert.equal((await run(unsigned)).result,'ignored');
 const conflicting=await inbound('9100000016');await db.doc('whatsappConversations/'+conflicting.conversationId+'/messages/'+conflicting.messageId).update({orderServiceConsentEvidenceId:'other'});assert.equal((await run(conflicting)).result,'ignored');
 const i=await inbound('9100000013');assert.equal((await run({...i,actorUid:'missing'})).result,'ignored');assert.equal((await run({...i,followUpMinutes:61})).result,'ignored');
 await db.doc(runtimePath).update({enabled:true});assert.equal((await run(i)).result,'ignored');await db.doc(runtimePath).update({enabled:false});assert.equal((await lead('9100000013')).length,0);
});
test('identity collision held and prior assigned appointment remains intact',async()=>{
 const existing={source:'WhatsApp',stage:'new',mobile:'9100000014',assignedToUid:'caller',followUpDate:'2027-01-01',nextFollowUpAt:Timestamp.fromMillis(1800000000000)};
 await db.doc('leads/appointment').set({...existing,leadNo:'EXISTING'});
 assert.equal((await run(await inbound(existing.mobile))).result,'existing_lead');
 assert.equal((await db.doc('leads/appointment').get()).get('nextFollowUpAt').toMillis(),1800000000000);
 const unassigned={source:'WhatsApp',stage:'new',mobile:'9100000017',leadNo:'UNASSIGNED',assignedToUid:'',assignedTo:'',followUpDate:''};
 await db.doc('leads/unassigned').set(unassigned);
 assert.equal((await run(await inbound(unassigned.mobile))).result,'existing_lead');assert.deepEqual((await db.doc('leads/unassigned').get()).data(),unassigned);
 assert.equal((await db.doc('leads/unassigned').collection('assignmentHistory').get()).size,0);
 await Promise.all(['a','b'].map(x=>db.doc('leads/collision'+x).set({leadNo:'COLLISION'+x,source:'WhatsApp',mobile:'9100000015',stage:'new'})));
 assert.equal((await run(await inbound('9100000015'))).result,'identity_review_required');
 assert.equal((await lead('9100000015')).length,2);
});

test('absent roster delegates exact existing assignment decision including enhanced workload',async()=>{
 const state=(await db.doc(runtimePath).get()).data(),instant=new Date();
 for(const enhanced of [false,true]){const [old,neo]=await db.runTransaction(async tx=>[await selectPresentTelecaller(db,tx,state,instant,undefined,enhanced),await selectVisualRosterCaller(db,tx,state,instant,{kind:'legacy'},enhanced)]);assert.deepEqual(neo,old);}
});
test('selected cashier, owner and Super Admin rotate strictly with one shared cursor; attendance and exhibition exclusions',async()=>{
 const rosterPath='crmAutomationRuntime/settings';
 for(const [uid,role,site] of [['a-cashier','cashier','store'],['b-owner','owner','exhibition'],['c-admin','super_admin','store']]){
  await db.doc('users/'+uid).set({role,status:'active',displayName:uid});
  await db.doc('staffAttendanceProfiles/'+uid).set({status:'active',employeeId:uid,gpsRequired:false});
  await db.doc('staffShiftSessions/'+uid+'_'+suffix).set({date:day,staffUid:uid,employeeId:uid,status:'checked_in',checkInAt:Timestamp.now(),checkInSite:{siteId:site}});
 }
 const selected=(b=true,a=true,c=true)=>[{uid:'a-cashier',available:a,allowExhibition:false},{uid:'b-owner',available:b,allowExhibition:false},{uid:'c-admin',available:c,allowExhibition:false}];
 let n=20;const next=async()=>{const mobile='91000000'+String(n++).padStart(2,'0'),i=await inbound(mobile),r=await run(i),[l]=await lead(mobile),chat=(await db.doc('whatsappConversations/'+i.conversationId).get()).data();assert.ok(l);assert.equal(chat?.assignedToUid??'',l.get('assignedToUid')??'');assert.equal(chat?.staffAccessUid??'',l.get('assignedToUid')??'');return {uid:l.get('assignedToUid'),result:r.result,history:l.get('lastAssignmentHistoryId')};};
 await db.doc(runtimePath).update({routingCursorDay:day,routingCursorUid:''});
 await db.doc(rosterPath).set({callerRoster:selected(),roundRobinWorkloadEnabled:true});
 // b-owner is punched at exhibition but not explicitly allowed, so alternate.
 assert.deepEqual([(await next()).uid,(await next()).uid,(await next()).uid],['a-cashier','c-admin','a-cashier']);
 const three=selected();three[1].allowExhibition=true;await db.doc(rosterPath).update({callerRoster:three});
 assert.deepEqual([(await next()).uid,(await next()).uid,(await next()).uid],['b-owner','c-admin','a-cashier']);
 await db.doc('staffLunchSessions/c-admin_'+suffix).set({date:day,staffUid:'c-admin',employeeId:'c-admin',status:'on_break',lunchStartedAt:Timestamp.now()});
 three[0].available=false;await db.doc(rosterPath).update({callerRoster:three});assert.deepEqual([(await next()).uid,(await next()).uid],['b-owner','b-owner']);
 await db.doc('staffShiftSessions/b-owner_'+suffix).update({status:'completed',checkOutAt:Timestamp.now()});assert.equal((await next()).uid,'');
 await db.doc(rosterPath).update({callerRoster:[]});assert.equal((await next()).uid,'');
 // Legacy absence preserves previous primary telecaller selection, not owners.
 await db.doc(rosterPath).delete();assert.equal((await next()).uid,'caller');
});
test('new lead with pre-assigned inactive or unknown chat is held without overwriting existing chat',async()=>{
 const i=await inbound('9100000090');await db.doc('whatsappConversations/'+i.conversationId).update({assignedToUid:'manual-existing',assignedToName:'Existing'});
 assert.equal((await run(i)).result,'identity_review_required');assert.equal((await lead('9100000090')).length,0);assert.equal((await db.doc('whatsappConversations/'+i.conversationId).get()).get('assignedToUid'),'manual-existing');
});

test('new canonical lead inherits exact existing active chat owner, no cursor advance or invoice assignment timestamp change',async()=>{
 const i=await inbound('9100000091'),stamp=Timestamp.now();await db.doc('users/manual-owner').set({role:'cashier',status:'active',displayName:'Manual owner'});
 await db.doc('whatsappConversations/'+i.conversationId).update({assignedToUid:'manual-owner',assignedToName:'Manual owner',assignedAt:stamp});
 const prior=(await db.doc(runtimePath).get()).data();
 const r=await run(i);assert.equal(r.result,'created_assigned');const [l]=await lead('9100000091'),chat=await db.doc('whatsappConversations/'+i.conversationId).get();
 assert.equal(l.get('assignedToUid'),'manual-owner');assert.equal(l.get('assignmentSource'),undefined);assert.equal(l.get('nextFollowUpAt').toMillis(),i.eventAtMs+3600000);
 assert.equal(chat.get('assignedToUid'),'manual-owner');assert.equal(chat.get('staffAccessUid'),'manual-owner');assert.equal(chat.get('assignedAt').toMillis(),stamp.toMillis());assert.equal(chat.get('crmAssignmentLeadId'),l.id);assert.equal(chat.get('crmAssignmentHistoryId'),l.get('lastAssignmentHistoryId'));
 assert.equal((await l.ref.collection('assignmentHistory').get()).size,1);assert.deepEqual((await db.doc(runtimePath).get()).data(),prior);
 assert.equal((await run(i)).replayed,true);assert.equal((await l.ref.collection('assignmentHistory').get()).size,1);
});
