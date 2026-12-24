import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-warehouse-master-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'warehouse-master-transport'),auth=getAuth(app),db=getFirestore(app);
const uid='owner-'+randomUUID(),ref=db.doc('businessSettings/warehouseLocations');
async function call(data,token){
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const response=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/manageWarehouseLocations',{method:'POST',headers,body:JSON.stringify({data})});
 return {ok:response.ok,body:await response.json()};
}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
async function expected(){const s=await ref.get(),v=s.get('updatedAt');return {exists:s.exists,version:v?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null};}
try{
 const init={action:'initialize',requestId:randomUUID(),expected:{exists:false,version:null}};
 deny(await call(init),'UNAUTHENTICATED');
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await response.json();assert.ok(response.ok&&idToken);
 await db.doc('users/'+uid).set({role:'manager',status:'active'});
 deny(await call(init,idToken),'PERMISSION_DENIED');
 await db.doc('users/'+uid).update({role:'owner'});
 const first=await call(init,idToken);assert.ok(first.ok,JSON.stringify(first.body));
 const retry=await call(init,idToken);assert.ok(retry.ok);assert.equal(retry.body.result.replayed,true);
 assert.deepEqual(Object.keys((await ref.get()).get('locations')).sort(),['exhibition','online','store']);
 await ref.update({'locations.exhibition_legacy':{id:'exhibition_legacy',type:'exhibition',status:'active',name:'Synthetic legacy'},updatedAt:Timestamp.now()});
 const preserve={action:'initialize',requestId:randomUUID(),expected:await expected()};
 const q=await call(preserve,idToken);assert.ok(q.ok);assert.equal(q.body.result.preservedLegacy,1);
 const deactivate={action:'status',id:'exhibition_legacy',status:'inactive',requestId:randomUUID(),expected:await expected()};
 await db.doc('inventoryBatches/unassigned').set({remainingQty:1});
 deny(await call(deactivate,idToken),'FAILED_PRECONDITION');
 assert.equal((await ref.get()).get('locations.exhibition_legacy.status'),'active');
 await db.doc('inventoryBatches/unassigned').update({remainingQty:0});
 const done=await call(deactivate,idToken);assert.ok(done.ok,JSON.stringify(done.body));assert.equal((await ref.get()).get('locations.exhibition_legacy.status'),'inactive');
 assert.equal((await db.doc('inventoryBatches/unassigned').get()).get('remainingQty'),0);
 assert.equal((await db.collection('inventoryMovements').get()).size,0);
 await db.doc('users/'+uid).update({status:'inactive'});deny(await call(deactivate,idToken),'PERMISSION_DENIED');
 console.log('PASS registered warehouse master: existing owner role, exact replay, legacy preservation, ambiguous stock denial, no stock mutation');
}finally{await db.terminate();}
