import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-wa-enrollment-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId}),auth=getAuth(app),db=getFirestore(app),uid='fixture-owner-'+randomUUID(),cid='fixture-customer';
async function patch(path,fields,token){const q=new URLSearchParams();for(const k of Object.keys(fields))q.append('updateMask.fieldPaths',k);return fetch('http://127.0.0.1:8080/v1/projects/'+projectId+'/databases/(default)/documents/'+path+'?'+q,{method:'PATCH',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({fields})});}
const S=stringValue=>({stringValue});
async function call(name,data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const response=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});return {ok:response.ok,body:await response.json()};}
try{
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await response.json();assert.ok(idToken);
 await db.doc('customers/'+cid).set({name:'Fixture',mobile:'9000000001',mobileNormalized:'9000000001',status:'active'});
 await db.doc('customerStoreCredentials/'+cid).set({customerId:cid,mobile:'9000000001',enabled:true,pinHash:'fixture',mustChangePin:false});
 const fence=db.doc('whatsappOrderIdentityEpochs/'+cid);await fence.set({schema:1,customerId:cid,epoch:7,status:'active'});
 const payload={action:'resetPin',customerId:cid};
 assert.equal((await call('manageCustomerStoreAccess',payload)).body.error.status,'UNAUTHENTICATED');
 await db.doc('users/'+uid).set({status:'active',role:'telecaller'});assert.equal((await call('manageCustomerStoreAccess',payload,idToken)).body.error.status,'PERMISSION_DENIED');assert.equal((await fence.get()).get('epoch'),7);
 await db.doc('users/'+uid).update({role:'owner'});
 assert.equal((await patch('customers/'+cid,{mobile:S('9000000002'),mobileNormalized:S('9000000002')},idToken)).status,403);
 assert.equal((await patch('customers/'+cid,{alternateMobile:S('9000000002')},idToken)).status,403);
 assert.equal((await patch('whatsappOrderIdentityEpochs/'+cid,{status:S('revoked')},idToken)).status,403);
 assert.ok((await patch('customers/'+cid,{name:S('Fixture corrected')},idToken)).ok);
 await db.doc('customers/legacy').set({name:'Legacy fixture',mobile:'9000000003',mobileNormalized:'9000000003',status:'active'});
 assert.ok((await patch('customers/legacy',{mobile:S('9000000004'),mobileNormalized:S('9000000004')},idToken)).ok);
 assert.ok((await patch('customers/'+cid,{lastPurchaseChannel:S('store'),lastInvoiceNo:S('FIXTURE'),totalOrders:{integerValue:'1'},lastPurchaseAt:{timestampValue:new Date().toISOString()},updatedAt:{timestampValue:new Date().toISOString()},updatedBy:S(uid)},idToken)).ok);
 const reset=await call('manageCustomerStoreAccess',payload,idToken);assert.ok(reset.ok);assert.equal(reset.body.result.action,'reset');assert.equal((await fence.get()).get('epoch'),8);assert.equal((await fence.get()).get('status'),'revoked');
 const mobile=await call('updateCustomerStoreMobile',{customerId:cid,mobile:'9000000002'},idToken);assert.ok(mobile.ok);assert.equal((await fence.get()).get('epoch'),9);
 const back=await call('updateCustomerStoreMobile',{customerId:cid,mobile:'9000000001'},idToken);assert.ok(back.ok);assert.equal((await fence.get()).get('epoch'),10);
 assert.equal((await db.collection('customerStoreOrders').get()).size,0);assert.equal((await db.collection('whatsappOrderOutboxIntents').get()).size,0);
 console.log('PASS registered Auth/Firestore transport: active identity and fence tampering denied, ordinary purchase/name and legacy mobile allowed, atomic credential revoke, away/back epoch advance, no orders/outbox');
}finally{await db.terminate();}
