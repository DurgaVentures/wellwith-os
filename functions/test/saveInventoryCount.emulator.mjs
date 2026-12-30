import {deploymentBatches} from '../../scripts/deploy-functions-serial.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {saveInventoryCount}=await import('../lib/inventory/saveInventoryCount.js');
initializeApp({projectId:'demo-stock-count-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['counter','inventory_manager','active'],['manager','manager','active'],['owner','owner','active'],['admin','super_admin','active'],['cashier','cashier','active'],['inactive','inventory_manager','inactive']])await db.doc('users/'+uid).set({role,status});
await db.doc('inventoryBatches/b1').set({productId:'p1',productName:'Demo Product 1',sku:'SKU1',batchNo:'B1',remainingQty:9});
await db.doc('inventoryBatches/b2').set({productId:'p2',productName:'Demo Product 2',sku:'SKU2',batchNo:'B2',remainingQty:5});
await db.doc('posStockBatches/b1').set({productId:'p1',remainingQty:9});await db.doc('posStockBatches/b2').set({productId:'p2',remainingQty:5});
const base={status:'draft',remarks:'Synthetic count',countDate:'2026-12-24',lines:[{batchId:'b1',expectedQty:9,countedQty:8},{batchId:'b2',expectedQty:5,countedQty:6}]};
const input=(overrides={})=>({...base,requestId:randomUUID(),...overrides});
const run=(data,uid='counter')=>saveInventoryCount.run({auth:uid?{uid}:undefined,data});
test('unauthenticated, noninventory and inactive roles denied',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 assert.equal((await db.collection('inventoryCounts').get()).size,0);
});
test('duplicate/missing/spoofed/stale lines and invalid transitions denied without modifying stock',async()=>{
 for(const data of [input({status:'approved'}),input({lines:[base.lines[0],base.lines[0]]}),input({lines:[{...base.lines[0],productId:'fake'},base.lines[1]]}),input({status:'submitted',remarks:''})])await assert.rejects(run(data),{code:'invalid-argument'});
 for(const data of [input({lines:[base.lines[0]]}),input({lines:[{...base.lines[0],expectedQty:7},base.lines[1]]})])await assert.rejects(run(data),{code:'failed-precondition'});
 assert.equal((await db.collection('inventoryCounts').get()).size,0);
});
test('canonical draft idempotent create, edit and submit; staff cannot approve or edit others',async()=>{
 const first=input();const results=await Promise.all([run(first),run(first)]);assert.equal(results[0].id,results[1].id);assert.equal(results.filter(x=>!x.replayed).length,1);
 const ref=db.doc('inventoryCounts/'+results[0].id);let current=(await ref.get()).data();
 assert.deepEqual(current.lines.map(l=>[l.productId,l.productName,l.variance]),[['p1','Demo Product 1',-1],['p2','Demo Product 2',1]]);
 assert.equal(current.createdBy,'counter');
 const next=input({countId:ref.id,expectedUpdatedAt:current.updatedAt.toMillis(),status:'submitted'});
 await assert.rejects(run(next,'manager'),{code:'permission-denied'});
 await assert.rejects(run({...next,expectedUpdatedAt:0}),{code:'failed-precondition'});
 await assert.rejects(run({...next,expectedLastSaveRequestId:randomUUID()}),{code:'failed-precondition'});
 const submitted=await run(next);assert.equal(submitted.status,'submitted');
 const replay=await run(next);assert.equal(replay.replayed,true);
 await assert.rejects(run({...next,remarks:'different'}),{code:'already-exists'});
 await assert.rejects(run({...next,requestId:randomUUID()}),{code:'failed-precondition'});
 assert.equal((await ref.get()).data().status,'submitted');
 assert.equal((await db.doc('inventoryBatches/b1').get()).data().remainingQty,9);
 assert.equal((await db.doc('posStockBatches/b1').get()).data().remainingQty,9);
 assert.equal((await db.collection('inventoryMovements').get()).size,0);
});


test('deployment target includes count callable',()=>{
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
 assert.equal(deploymentBatches(raw,'full').flat().filter(target=>target==='functions:saveInventoryCount').length,1);
});
test('fractional expected pack count cannot proceed to current approval path',async()=>{
 await db.doc('inventoryBatches/b1').update({remainingQty:9.5});
 try {
 const request=input({status:'submitted',lines:[{batchId:'b1',expectedQty:9.5,countedQty:9},base.lines[1]]});
 await assert.rejects(run(request),{code:'invalid-argument'});
 assert.equal((await db.doc('inventoryBatches/b1').get()).data().remainingQty,9.5);
 } finally { await db.doc('inventoryBatches/b1').update({remainingQty:9}); }
});
