import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {createProductCategory}=await import('../lib/products/createProductCategory.js');
initializeApp({projectId:'demo-category-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['owner','owner','active'],['inventory','inventory_manager','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const product=db.doc('products/p1');await product.set({name:'Synthetic product',category:' Legacy category ',sellingPrice:42});
const run=(data,uid='manager')=>createProductCategory.run({data,auth:uid?{uid}:undefined});
test('role/shape and unsafe name denial',async()=>{
 await assert.rejects(run({name:'Test'},''),{code:'unauthenticated'});
 for(const uid of ['cashier','inactive','missing'])await assert.rejects(run({name:'Test'},uid),{code:'permission-denied'});
 for(const d of [{name:' '},{name:'---'},{name:'x'.repeat(61)},{name:'Test',createdBy:'owner'}])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.equal((await db.collection('productCategories').get()).size,0);
});
test('legacy categories recognized, no product mutation',async()=>{
 await assert.rejects(run({name:'legacy CATEGORY'}),{code:'already-exists'});
 assert.deepEqual((await product.get()).data(),{name:'Synthetic product',category:' Legacy category ',sellingPrice:42});
});
test('concurrent canonical create exactly once; no overwrite or audit changes',async()=>{
 const p={name:' Synthetic Care '};const r=await Promise.all([run(p,'inventory'),run(p,'owner')]);
 assert.equal(r.filter(x=>x.created).length,1);assert.equal(r[0].id,r[1].id);
 const ref=db.doc('productCategories/synthetic-care');const before=(await ref.get()).data();assert.equal(before.name,'Synthetic Care');
 assert.equal((await run({name:'synthetic care'})).created,false);assert.deepEqual((await ref.get()).data(),before);
 await assert.rejects(run({name:'Synthetic & Care'}),{code:'already-exists'});
});
test('deployment includes createProductCategory',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:createProductCategory(?:,|\s)/);
});
