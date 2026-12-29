import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import {randomUUID,randomBytes,scryptSync} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
initializeApp({projectId:'demo-wa-enroll-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const {manageCustomerStoreAccess,updateCustomerStoreMobile,changeCustomerStorePin}=await import('../lib/customerStore/access.js');
const c='synthetic-customer',legacy='synthetic-legacy',actor='synthetic-owner',cashier='synthetic-forbidden';
const mobile='9000000001',other='9000000002',salt=randomBytes(16).toString('hex'),pinHash=scryptSync('1234',salt,64).toString('hex');
await db.doc('users/'+actor).set({role:'owner',status:'active'});await db.doc('users/'+cashier).set({role:'telecaller',status:'active'});
for(const [id,n] of [[c,mobile],[legacy,'9000000003']]){
 await db.doc('customers/'+id).set({name:'Synthetic fixture',mobile:n,mobileNormalized:n,status:'active'});
 await db.doc('customerStoreCredentials/'+id).set({customerId:id,mobile:n,pinSalt:salt,pinHash,enabled:true,mustChangePin:false});
}
const fence=db.doc('whatsappOrderIdentityEpochs/'+c);
const auth={uid:actor,token:{}};
const read=async()=> (await fence.get()).data();
test('credential mutation revokes enrolled epoch atomically; legacy access remains usable',async()=>{
 await fence.set({schema:1,customerId:c,status:'active',epoch:1});
 await assert.rejects(manageCustomerStoreAccess.run({auth:{uid:cashier,token:{}},data:{action:'resetPin',customerId:c}}),{code:'permission-denied'});
 assert.equal((await read()).epoch,1);
 const reset=await manageCustomerStoreAccess.run({auth,data:{action:'resetPin',customerId:c}});assert.equal(reset.action,'reset');assert.equal((await read()).epoch,2);assert.equal((await read()).status,'revoked');
 const changed=await updateCustomerStoreMobile.run({auth,data:{customerId:c,mobile:other}});assert.equal(changed.updated,true);assert.equal((await read()).epoch,3);
 await updateCustomerStoreMobile.run({auth,data:{customerId:c,mobile}});assert.equal((await read()).epoch,4);assert.equal((await db.doc('customerStoreCredentials/'+c).get()).get('mobile'),mobile);
 // Re-enrollment is a synthetic fixture only; no production enrollment creation.
 await fence.update({status:'active'});
 await db.doc('customerStoreCredentials/'+c).update({pinSalt:salt,pinHash,mustChangePin:false});
 await changeCustomerStorePin.run({auth:{uid:'customer_'+c,token:{wellwithCustomer:true,customerId:c}},data:{currentPin:'1234',newPin:'4321'}});
 assert.equal((await read()).epoch,5);assert.equal((await read()).status,'revoked');
 await manageCustomerStoreAccess.run({auth,data:{action:'disable',customerId:c}});assert.equal((await read()).epoch,6);assert.equal((await db.doc('customerStoreCredentials/'+c).get()).get('enabled'),false);
 await manageCustomerStoreAccess.run({auth,data:{action:'resetPin',customerId:legacy}});assert.equal((await db.doc('whatsappOrderIdentityEpochs/'+legacy).get()).exists,false);
 // Invalid lock cannot permit a credential mutation or produce a partial write.
 await fence.set({schema:99,customerId:c,status:'active',epoch:6});
 const before=(await db.doc('customerStoreCredentials/'+c).get()).data();
 await assert.rejects(manageCustomerStoreAccess.run({auth,data:{action:'resetPin',customerId:c}}),{code:'failed-precondition'});
 assert.deepEqual((await db.doc('customerStoreCredentials/'+c).get()).data(),before);
 for(const col of ['customerStoreOrders','whatsappOrderOutboxIntents','whatsappConversations','whatsappOrderVerifiedGrants'])assert.equal((await db.collection(col).get()).size,0);
});
