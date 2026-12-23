import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordDispatchCommunication}=await import('../lib/fulfilment/recordDispatchCommunication.js');
initializeApp({projectId:'demo-dispatch-log-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['caller','telecaller','active'],['other','telecaller','active'],['manager','manager','active'],['inactive','telecaller','inactive']]) await db.doc('users/'+uid).set({role,status,name:uid});
const sale={channel:'online',status:'completed',invoiceNo:'SYN-1',customerName:'Demo Customer',sourceLeadAssignedToUid:'caller'};
await db.doc('sales/s1').set(sale);await db.doc('dispatchOrders/s1').set({status:'dispatched',courier:'Demo courier',trackingNumber:'SYNTRACK'});
await db.doc('sales/s2').set({...sale,sourceLeadAssignedToUid:'',sourceLeadId:'l1'});await db.doc('leads/l1').set({assignedToUid:'caller'});
await db.doc('sales/s3').set({...sale,channel:'store'});
const dispatched='Hello Demo Customer,\n\nWellwith order update: SYN-1\nYour order has been dispatched.\nCourier: Demo courier\nConsignment number: SYNTRACK\n\nFor assistance, please reply to this message.';
const pending='Hello Demo Customer,\n\nWellwith order update: SYN-1\nYour order is being prepared.\n\nFor assistance, please reply to this message.';
const input=(saleId='s1',expectedMessage=dispatched)=>({saleId,expectedMessage,requestId:randomUUID()});
const run=(data,uid='caller')=>recordDispatchCommunication.run({auth:uid?{uid}:undefined,data});
const logs=id=>db.collection('dispatchOrders/'+id+'/communicationLog').get();
test('unauthenticated, wrong roles, unassigned and nononline sales denied',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['other','manager','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 await assert.rejects(run(input('s3')),{code:'permission-denied'});
 assert.equal((await logs('s1')).size,0);
});
test('canonical message and concurrent receipt replay, no external sends',async t=>{
 const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error('External fetch prohibited')});
 const request=input(),r=await Promise.all([run(request),run(request)]);
 assert.equal(r[0].id,r[1].id);assert.equal(r.filter(x=>!x.replayed).length,1);
 const data=(await logs('s1')).docs[0].data();assert.equal(data.action,'prepared');assert.equal(data.actorUid,'caller');assert.equal(data.message,dispatched);
 await assert.rejects(run({...request,expectedMessage:'invented'}),{code:'already-exists'});
 assert.equal(fetch.mock.callCount(),0);
});
test('linked assigned lead permits preparation when dispatch not created, stale text denied',async()=>{
 await assert.rejects(run(input('s2','stale')),{code:'failed-precondition'});
 const result=await run(input('s2',pending));assert.equal(result.prepared,true);
 assert.equal((await logs('s2')).size,1);
 assert.equal((await db.doc('dispatchOrders/s2').get()).exists,false);
 assert.equal((await db.collection('staffWalletTransactions').get()).size,0);
});

test('deployment includes recordDispatchCommunication',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:recordDispatchCommunication(?:,|\s)/);
});
