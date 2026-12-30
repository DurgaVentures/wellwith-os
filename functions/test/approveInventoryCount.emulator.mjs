import {deploymentBatches} from '../../scripts/deploy-functions-serial.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {approveInventoryCount}=await import('../lib/inventory/approveInventoryCount.js');
initializeApp({projectId:'demo-approve-count-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['owner','owner','active'],['counter','inventory_manager','active'],['cashier','cashier','active'],['inactive','owner','inactive']])await db.doc('users/'+uid).set({role,status});
const run=(countId,uid='manager')=>approveInventoryCount.run({auth:uid?{uid}:undefined,data:{countId}});
async function fixture(prefix,overrides={}){
 const a=prefix+'_a',b=prefix+'_b',id=prefix+'_count';
 const records=[{batchId:a,productId:'p1',productName:'Demo Pulp',sku:'A',batchNo:'B1',expectedQty:10,countedQty:8,variance:-2},{batchId:b,productId:'p2',productName:'Demo Oil',sku:'B',batchNo:'B2',expectedQty:5,countedQty:7,variance:2}];
 for(const line of records){const row={productId:line.productId,productName:line.productName,sku:line.sku,batchNo:line.batchNo,remainingQty:line.expectedQty,status:'active',warehouseType:'store'};await db.doc('inventoryBatches/'+line.batchId).set(row);await db.doc('posStockBatches/'+line.batchId).set(row);}
 await db.doc('inventoryCounts/'+id).set({status:'submitted',remarks:'Synthetic count only',createdBy:'counter',lines:records,...overrides});return {id,a,b,records};
}
const quantity=async(collection,id)=>(await db.doc(collection+'/'+id).get()).data().remainingQty;
test('roles denied, draft/missing cannot alter stock',async()=>{
 const f=await fixture('role',{status:'draft'});await assert.rejects(run(f.id,''),{code:'unauthenticated'});
 for(const uid of ['counter','cashier','inactive','missing'])await assert.rejects(run(f.id,uid),{code:'permission-denied'});
 await assert.rejects(run(f.id),{code:'failed-precondition'});
 await assert.rejects(run('missing'),{code:'not-found'});
 assert.equal(await quantity('inventoryBatches',f.a),10);
 assert.equal((await db.collection('inventoryMovements').get()).size,0);
});
test('stale POS or inventory, duplicate and formula inconsistency fail entire transaction',async()=>{
 const f=await fixture('stale');await db.doc('posStockBatches/'+f.b).update({remainingQty:4});
 await assert.rejects(run(f.id),{code:'failed-precondition'});
 assert.equal(await quantity('inventoryBatches',f.a),10);
 assert.equal(await quantity('inventoryBatches',f.b),5);
 const g=await fixture('duplicate');await db.doc('inventoryCounts/'+g.id).update({lines:[g.records[0],g.records[0]]});
 await assert.rejects(run(g.id),{code:'failed-precondition'});
 const h=await fixture('formula');await db.doc('inventoryCounts/'+h.id).update({lines:[{...h.records[0],variance:999},h.records[1]]});
 await assert.rejects(run(h.id),{code:'failed-precondition'});
 assert.equal((await db.collection('inventoryMovements').get()).size,0);
});
test('warehouse mismatch and non-saleable status cannot create active stock',async()=>{
 const f=await fixture('warehouse');await db.doc('posStockBatches/'+f.b).update({warehouseType:'exhibition'});
 await assert.rejects(run(f.id),{code:'failed-precondition'});assert.equal(await quantity('inventoryBatches',f.a),10);
 const g=await fixture('quarantine');await db.doc('inventoryBatches/'+g.b).update({status:'quarantine'});await db.doc('posStockBatches/'+g.b).update({status:'quarantine'});
 await assert.rejects(run(g.id),{code:'failed-precondition'});assert.equal(await quantity('inventoryBatches',g.a),10);
 assert.equal((await db.collection('inventoryMovements').get()).size,0);
});
test('atomic two-batch approval mirrors stock and immutable movements; concurrent retries do not duplicate',async()=>{
 const f=await fixture('ok');const results=await Promise.all([run(f.id,'manager'),run(f.id,'owner')]);
 assert.equal(results.filter(x=>!x.replayed).length,1);
 for(const col of ['inventoryBatches','posStockBatches']){
 assert.equal(await quantity(col,f.a),8);assert.equal(await quantity(col,f.b),7);
 assert.equal((await db.doc(col+'/'+f.a).get()).data().warehouseType,'store');
 }
 const count=(await db.doc('inventoryCounts/'+f.id).get()).data();assert.equal(count.status,'approved');assert.equal(count.approvedVarianceLines,2);assert.ok(['manager','owner'].includes(count.approvedBy));
 const moves=(await db.collection('inventoryMovements').get()).docs.map(d=>d.data());
 assert.equal(moves.length,2);assert.ok(moves.every(m=>m.sourceId===f.id&&m.quantity===2&&m.createdBy===count.approvedBy));
 const another=await run(f.id);assert.equal(another.replayed,true);assert.equal((await db.collection('inventoryMovements').get()).size,2);
});
test('zero variance preserves existing stock and emits no adjustment',async()=>{
 const f=await fixture('zero');await db.doc('inventoryCounts/'+f.id).update({lines:f.records.map(l=>({...l,countedQty:l.expectedQty,variance:0}))});
 const result=await run(f.id);assert.equal(result.varianceLines,0);
 assert.equal(await quantity('inventoryBatches',f.a),10);
 assert.equal((await db.collection('inventoryMovements').get()).size,2);
});


test('production deploy target contains callable',()=>{
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
 assert.equal(deploymentBatches(raw,'full').flat().filter(target=>target==='functions:approveInventoryCount').length,1);
});

test('opening-stock closed batch blocks count surplus atomically, including one-sided marker',async()=>{
 const f=await fixture('opening');for(const col of ['inventoryBatches','posStockBatches']){
  await db.doc(col+'/'+f.b).update({openingStockClosedId:'opening-test'});
  await assert.rejects(run(f.id),/opening-stock cutover/);
  assert.equal(await quantity('inventoryBatches',f.a),10);
  assert.equal(await quantity('inventoryBatches',f.b),5);
  assert.equal((await db.doc('inventoryCounts/'+f.id).get()).data().status,'submitted');
 }
});
