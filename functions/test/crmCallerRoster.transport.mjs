import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {getAuth} from 'firebase-admin/auth';
const project='demo-crm-caller-roster';assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');const app=initializeApp({projectId:project},'caller-roster-transport'),db=getFirestore(app),auth=getAuth(app),root='http://127.0.0.1:5001/'+project+'/asia-south1/',hash=x=>createHash('sha256').update(x).digest('hex');
async function staff(uid,role){await auth.createUser({uid,email:uid+'@example.test'});await auth.setCustomUserClaims(uid,{role});await db.doc('users/'+uid).set({role,status:'active',displayName:uid});const token=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:token,returnSecureToken:true})});assert.ok(r.ok);return (await r.json()).idToken;}
async function call(token,name,data){const r=await fetch(root+name,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({data})});return {status:r.status,body:await r.json()};}
try{
 const admin=await staff('super-admin','super_admin'),owner=await staff('owner','owner'),cashier=await staff('cashier','cashier'),manager=await staff('manager','manager'),tele=await staff('telecaller','telecaller');
 const save={action:'saveCallerRoster',expectedVersion:0,requestId:randomUUID(),roster:[{uid:'cashier',available:true,allowExhibition:false},{uid:'owner',available:false,allowExhibition:false},{uid:'super-admin',available:true,allowExhibition:true}]};
 assert.equal((await call(cashier,'manageCrmAutomation',save)).status,403);
 assert.notEqual((await call(admin,'manageCrmAutomation',{...save,roster:[{uid:'manager',available:true,allowExhibition:false}]})).status,200);
 // Failed review may be 400 or 412 depending on callable code; assert no write.
 const before=(await db.doc('crmAutomationRuntime/settings').get()).exists;assert.equal(before,false);
 const accepted=await call(admin,'manageCrmAutomation',save);assert.equal(accepted.status,200,JSON.stringify(accepted));assert.equal((await call(admin,'manageCrmAutomation',save)).body.result.replayed,true);
 assert.notEqual((await call(admin,'manageCrmAutomation',{...save,requestId:randomUUID()})).status,200);
 const status=await call(owner,'manageCrmAutomation',{action:'callerRosterStatus'});assert.equal(status.status,200);assert.equal(status.body.result.roster.kind,'configured');assert.equal(status.body.result.roster.entries.length,3);
 const stamp=Timestamp.now(),mobile='9000000011',waId='91'+mobile,line='1234567890',cid=hash(line+':'+waId),leadId='lead-1';
 await db.doc('leads/'+leadId).set({source:'WhatsApp',leadNo:'LD-000001',name:'Synthetic',mobile,stage:'new',estimatedValue:0,assignedToUid:'cashier',assignedTo:'cashier',whatsappConversationId:cid,createdAt:stamp,createdBy:'super-admin'});
 await db.doc('whatsappConversations/'+cid).set({phoneNumberId:line,waId,assignedToUid:'cashier',assignedToName:'cashier',crmAssignmentLeadId:leadId});
 await db.doc('whatsappWorkflowLeadLinks/'+hash(mobile)).set({leadId});
 const payload={mode:'single',assigneeUid:'owner',reason:'Manual transfer',requestId:randomUUID(),targets:[{id:leadId,previousUid:'cashier',previousName:'cashier'}]};
 assert.equal((await call(manager,'reassignSingleCrmLead',payload)).status,403);assert.equal((await call(cashier,'reassignSingleCrmLead',payload)).status,403);
 const first=await call(admin,'reassignSingleCrmLead',payload);assert.equal(first.status,200,JSON.stringify(first));const replay=await call(admin,'reassignSingleCrmLead',payload);assert.equal(replay.status,200);assert.equal(replay.body.result.replayed,true);
 const lead=(await db.doc('leads/'+leadId).get()),chat=(await db.doc('whatsappConversations/'+cid).get());assert.equal(lead.get('assignedToUid'),'owner');assert.equal(chat.get('assignedToUid'),'owner');assert.equal(chat.get('crmAssignmentHistoryId'),lead.get('lastAssignmentHistoryId'));assert.equal((await lead.ref.collection('assignmentHistory').get()).size,1);
 assert.notEqual((await call(admin,'reassignSingleCrmLead',{...payload,requestId:randomUUID(),assigneeUid:'super-admin'})).status,200);
 const next={...payload,requestId:randomUUID(),assigneeUid:'super-admin',targets:[{id:leadId,previousUid:'owner',previousName:'owner'}]};
 await chat.ref.update({assignedToUid:'conflicting'});assert.notEqual((await call(admin,'reassignSingleCrmLead',next)).status,200);assert.equal((await lead.ref.get()).get('assignedToUid'),'owner');
 // Linked chat assignment cannot silently diverge through invoice assignment helper.
 await chat.ref.update({assignedToUid:'owner'});assert.notEqual((await call(admin,'manageWhatsAppInbox',{action:'assign',conversationId:cid,assigneeUid:'super-admin'})).status,200);assert.equal((await chat.ref.get()).get('assignedToUid'),'owner');
 const review=await call(owner,'manageCrmAutomation',{action:'assignmentAudit'});assert.equal(review.status,200);assert.equal(review.body.result.complete,true);assert.equal(review.body.result.counts.matchedAssigned,1);assert.equal(review.body.result.counts.whatsappLeads,1);assert.equal(review.body.result.counts.conflictingAssigned,0);assert.ok(!JSON.stringify(review.body.result).includes(mobile));assert.equal((await call(cashier,'manageCrmAutomation',{action:'assignmentAudit'})).status,403);
 console.log('Registered roster+canonical transfer: role, CAS, one atomic lead/chat/history, stale/conflict/legacy grant held; no provider.');
}finally{await db.terminate();await deleteApp(app);}
