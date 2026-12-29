import {test,after,before} from 'node:test';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,setDoc,updateDoc,serverTimestamp,writeBatch} from 'firebase/firestore';
let env;
before(async()=>{
 env=await initializeTestEnvironment({projectId:'demo-wa-enrollment-rules',firestore:{rules:readFileSync('../../firestore.rules','utf8')}});
 await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();
 for(const [id,role] of [['owner','owner'],['cashier','cashier']])await setDoc(doc(db,'users',id),{role,status:'active'});
 for(const id of ['enrolled','legacy'])await setDoc(doc(db,'customers',id),{name:'Synthetic',mobile:'9000000001',mobileNormalized:'9000000001',alternateMobile:'',status:'active',totalOrders:0});
 await setDoc(doc(db,'whatsappOrderIdentityEpochs','enrolled'),{schema:1,customerId:'enrolled',status:'active',epoch:1});
 });
});
after(async()=>{if(env)await env.cleanup()});
test('enrolled fence blocks identity bypass but not ordinary billing or legacy management',async()=>{
 const owner=env.authenticatedContext('owner').firestore(),cashier=env.authenticatedContext('cashier').firestore(),enrolled=doc(owner,'customers','enrolled');
 await assertFails(updateDoc(enrolled,{mobile:'9000000002',mobileNormalized:'9000000002'}));
 await assertFails(updateDoc(enrolled,{alternateMobile:'9000000002'}));await assertFails(updateDoc(enrolled,{status:'inactive'}));
 await assertFails(updateDoc(enrolled,{whatsappOrderIdentityEpoch:9}));await assertFails(setDoc(doc(owner,'whatsappOrderIdentityEpochs','enrolled'),{schema:1,status:'revoked',epoch:9}));
 await assertSucceeds(updateDoc(enrolled,{name:'Corrected fixture name'}));
 await assertSucceeds(updateDoc(doc(cashier,'customers','enrolled'),{lastPurchaseAt:serverTimestamp(),lastPurchaseChannel:'store',lastInvoiceNo:'FIXTURE',totalOrders:1,updatedAt:serverTimestamp(),updatedBy:'cashier'}));
 await assertSucceeds(updateDoc(doc(owner,'customers','legacy'),{mobile:'9000000003',mobileNormalized:'9000000003'}));
 await assertSucceeds(setDoc(doc(cashier,'customers','new-legacy'),{name:'Fixture',mobile:'9000000004'}));
 await assertFails(setDoc(doc(owner,'customers','forged'),{name:'Fixture',whatsappOrderIdentityEpoch:1}));
 // A metadata-only management batch must short-circuit the fence lookup.
 await env.withSecurityRulesDisabled(async c=>{const batch=writeBatch(c.firestore());for(let i=0;i<25;i++)batch.set(doc(c.firestore(),'customers','bulk-fixture-'+i),{name:'Fixture',mobile:'9000000005',status:'active'});await batch.commit();});
 const metadataBatch=writeBatch(owner);for(let i=0;i<25;i++)metadataBatch.update(doc(owner,'customers','bulk-fixture-'+i),{name:'Corrected fixture metadata'});await assertSucceeds(metadataBatch.commit());
 await env.withSecurityRulesDisabled(c=>updateDoc(doc(c.firestore(),'whatsappOrderIdentityEpochs','enrolled'),{status:'revoked',epoch:2}));
 await assertSucceeds(updateDoc(enrolled,{mobile:'9000000002',mobileNormalized:'9000000002'}));
});
