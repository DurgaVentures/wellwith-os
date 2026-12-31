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
 const stamp=Timestamp.now(),mobile='9000000011',waId='91'+mobile,line='1234567890',cid=hash(line+':'+waId),leadId='lead-1';
 await db.doc('leads/'+leadId).set({source:'WhatsApp',leadNo:'LD-000001',name:'Synthetic',mobile,stage:'new',estimatedValue:0,assignedToUid:'cashier',assignedTo:'cashier',whatsappConversationId:cid,createdAt:stamp,createdBy:'super-admin'});
 await db.doc('whatsappConversations/'+cid).set({phoneNumberId:line,waId,assignedToUid:'cashier',assignedToName:'cashier',crmAssignmentLeadId:leadId});
 await db.doc('whatsappWorkflowLeadLinks/'+hash(mobile)).set({leadId});
 const status=await call(owner,'manageCrmAutomation',{action:'callerRosterStatus'});assert.equal(status.status,200);assert.equal(status.body.result.featureReady,false);assert.equal(status.body.result.roster.kind,'legacy');assert.equal(status.body.result.candidates.length,4);
 assert.equal((await call(cashier,'manageCrmAutomation',{action:'callerRosterStatus'})).status,403);
 const review=await call(owner,'manageCrmAutomation',{action:'assignmentAudit'});assert.equal(review.status,200);assert.equal(review.body.result.complete,true);assert.equal(review.body.result.counts.matchedAssigned,1);assert.ok(!JSON.stringify(review.body.result).includes(mobile));assert.equal((await call(cashier,'manageCrmAutomation',{action:'assignmentAudit'})).status,403);
 assert.notEqual((await call(admin,'manageCrmAutomation',{action:'saveCallerRoster',expectedVersion:0,requestId:randomUUID(),roster:[]})).status,200);assert.equal((await db.doc('crmAutomationRuntime/settings').get()).exists,false);
 console.log('Read-only roster/audit registered Auth; no save or data mutation.');
}finally{await db.terminate();await deleteApp(app);}