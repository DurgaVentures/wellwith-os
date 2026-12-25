import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordPostSaleCall}=await import('../lib/crm/recordPostSaleCall.js');
initializeApp({projectId:'demo-post-sale-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['owner','owner','active'],['marketing','marketing','active'],['caller','telecaller','active'],['other','telecaller','active'],['inactive','manager','inactive'],['accounts','accounts','active']])await db.doc('users/'+uid).set({role,status,displayName:uid});
const original={invoiceNo:'SYN-1',total:123,paidAmount:100,channel:'exhibition',crmFollowUp:{sourceChannel:'exhibition',assignedToUid:'caller',status:'pending',callHistory:[{outcome:'busy',notes:'old'}]}};
const ref=db.doc('sales/s1');await ref.set(original);await db.doc('sales/no-task').set({total:12});
const payload=(extra={})=>({saleId:'s1',requestId:randomUUID(),outcome:'answered',notes:'Synthetic call',callbackAtMs:null,...extra});
const run=(data,uid='caller')=>recordPostSaleCall.run({data,auth:uid?{uid,token:{}}:undefined});
test('unauthenticated, inactive, unassigned, finance and missing task denied',async()=>{
 await assert.rejects(run(payload(),''),{code:'unauthenticated'});
 for(const uid of ['other','inactive','accounts','missing'])await assert.rejects(run(payload(),uid),{code:'permission-denied'});
 await assert.rejects(run(payload({saleId:'no-task'}),'manager'),{code:'permission-denied'});
 assert.deepEqual((await ref.get()).data(),original);
});
test('invalid input and attempts to change financial fields denied',async()=>{
 for(const d of [payload({notes:''}),payload({outcome:'arbitrary'}),payload({callbackAtMs:1}),payload({outcome:'callback'}),payload({total:0}),payload({saleId:'a/b'})])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.deepEqual((await ref.get()).data(),original);
});
test('concurrent retry logs once and preserves sale/assignment/history',async()=>{
 const d=payload();const rs=await Promise.all([run(d),run(d)]);
 assert.equal(rs.filter(x=>!x.replayed).length,1);
 const updated=(await ref.get()).data();assert.equal(updated.total,123);assert.equal(updated.paidAmount,100);assert.equal(updated.invoiceNo,'SYN-1');
 assert.equal(updated.crmFollowUp.assignedToUid,'caller');assert.equal(updated.crmFollowUp.sourceChannel,'exhibition');assert.equal(updated.crmFollowUp.status,'completed');assert.equal(updated.crmFollowUp.completedBy,'caller');
 assert.equal(updated.crmFollowUp.callHistory.length,2);assert.equal(updated.crmFollowUp.callHistory[0].notes,'old');
 await assert.rejects(run({...d,notes:'changed'}),{code:'already-exists'});
});
test('manager callback preserves callback semantics and staff assignment',async()=>{
 const due=Date.now()+86400000;
 const d=payload({outcome:'callback',callbackAtMs:due});
 assert.equal((await run(d,'marketing')).completed,false);
 const t=(await ref.get()).data().crmFollowUp;assert.equal(t.status,'pending');assert.equal(t.assignedToUid,'caller');assert.equal(t.dueAt.toMillis(),due);assert.equal(t.callHistory.at(-1).actorUid,'marketing');
 assert.equal((await run(d,'marketing')).replayed,true);
});
test('deployment includes recordPostSaleCall',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:recordPostSaleCall(?:,|\s)/);
});

test('cashier can log an assigned post-sale task but not reassign or access another staff task',async()=>{await db.doc('users/cashier').set({role:'cashier',status:'active',displayName:'Synthetic'});await assert.rejects(run(payload(),'cashier'),{code:'permission-denied'});const c=db.doc('sales/cashier-task');await c.set({...original,crmFollowUp:{...original.crmFollowUp,assignedToUid:'cashier'}});assert.ok((await run(payload({saleId:'cashier-task'}),'cashier')).logged);assert.equal((await c.get()).data().total,123);});
