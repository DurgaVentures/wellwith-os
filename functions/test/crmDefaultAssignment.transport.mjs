import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-crm-default-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'crm-default-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role,uid=role+'-'+randomUUID()){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active',displayName:'Synthetic '+role});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveDefaultCrmAssignment',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const manager=await token('manager'),owner=await token('owner'),marketing=await token('marketing'),caller=await token('telecaller','synthetic-caller');
 const setting=db.doc('businessSettings/crmAssignment'),lead=db.doc('leads/existing');await lead.set({assignedToUid:'existing-owner'});
 const d={assigneeUid:'synthetic-caller',expectedVersion:'missing',requestId:randomUUID()};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,marketing),'PERMISSION_DENIED');deny(await call(d,caller),'PERMISSION_DENIED');
 deny(await call({...d,assigneeUid:'unknown'},manager),'FAILED_PRECONDITION');deny(await call({...d,expectedVersion:'legacy'},manager),'FAILED_PRECONDITION');
 const [a,b]=await Promise.all([call(d,manager),call(d,manager)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal([a,b].filter(x=>x.body.result.replayed).length,1);
 const current=(await setting.get()).data();assert.equal(current.defaultAssigneeName,'Synthetic telecaller');assert.equal(current.defaultAssigneeUid,d.assigneeUid);
 const version=current.updatedAt.seconds+':'+current.updatedAt.nanoseconds,off={assigneeUid:'',expectedVersion:version,requestId:randomUUID()};assert.ok((await call(off,owner)).ok);
 const replay=await call(d,manager);assert.ok(replay.ok&&replay.body.result.replayed);assert.equal((await setting.get()).data().enabled,false);
 assert.deepEqual((await lead.get()).data(),{assignedToUid:'existing-owner'});
 assert.equal((await db.collection('crmAssignmentRequests').get()).size,2);
 console.log('PASS registered default CRM assignment: authorized management, active telecaller, exact version, replay, existing leads unchanged');
}finally{await db.terminate();}
