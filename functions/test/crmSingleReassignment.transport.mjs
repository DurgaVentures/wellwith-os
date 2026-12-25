import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-crm-single-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'crm-single-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role,uid,status='active'){
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
 const custom=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/reassignSingleCrmLead',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const manager=await token('manager','synthetic-manager'),marketing=await token('marketing','synthetic-marketing'),caller=await token('telecaller','synthetic-old');
 await token('telecaller','synthetic-new');await token('telecaller','synthetic-inactive','inactive');
 const original={createdAt:Timestamp.fromMillis(1000),createdBy:'synthetic-manager',name:'Synthetic lead',mobile:'0000000001',stage:'converted',estimatedValue:100,assignedTo:'Synthetic synthetic-old',assignedToUid:'synthetic-old'};
 const target=db.doc('leads/synthetic-lead'),unrelated=db.doc('leads/unrelated');
 await target.set(original);await unrelated.set(original);
 const d={requestId:randomUUID(),mode:'single',assigneeUid:'synthetic-new',reason:'Synthetic transfer reason',targets:[{id:'synthetic-lead',previousUid:'synthetic-old',previousName:'Synthetic synthetic-old'}]};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,caller),'PERMISSION_DENIED');
 deny(await call({...d,mode:'bulk'},manager),'INVALID_ARGUMENT');
 deny(await call({...d,assigneeUid:'synthetic-inactive'},manager),'FAILED_PRECONDITION');
 deny(await call({...d,targets:[{...d.targets[0],previousUid:'wrong'}]},manager),'FAILED_PRECONDITION');
 assert.deepEqual((await target.get()).data(),original);
 const results=await Promise.all([call(d,marketing),call(d,marketing)]);assert.ok(results.every(x=>x.ok),JSON.stringify(results.map(x=>x.body)));
 assert.equal(results.filter(x=>x.body.result.replayed).length,1);
 const record=(await target.get()).data(),h=await target.collection('assignmentHistory').get();
 assert.equal(record.assignedToUid,'synthetic-new');assert.equal(record.assignedTo,'Synthetic synthetic-new');assert.equal(record.stage,'converted');assert.equal(record.estimatedValue,100);assert.equal(record.name,original.name);assert.equal(record.mobile,original.mobile);assert.equal(h.size,1);assert.equal(h.docs[0].id,record.lastAssignmentHistoryId);assert.equal(h.docs[0].data().changedBy,'synthetic-marketing');
 assert.deepEqual((await unrelated.get()).data(),original);
 deny(await call({...d,reason:'Changed transfer reason'},marketing),'ALREADY_EXISTS');
 deny(await call({...d,requestId:randomUUID()},manager),'FAILED_PRECONDITION');
 assert.equal((await db.collection('crmSingleAssignmentRequests').get()).size,1);
 console.log('PASS registered single CRM reassignment: role, exact retry, immutable history, preserved unrelated leads and financial values');
}finally{await db.terminate();}
