import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {setProductStatus}=await import('../lib/products/setProductStatus.js');
initializeApp({projectId:'demo-catalogue-status-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['owner','owner','active'],['inventory','inventory_manager','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const ref=db.doc('products/p1'),original={name:'Synthetic',sku:'SYN',status:'active',sellingPrice:100,minSellingPrice:80,stock:5};await ref.set(original);
const run=(data,uid='manager')=>setProductStatus.run({data,auth:uid?{uid}:undefined});
const input={productId:'p1',status:'inactive'};
test('deny unauthorized and malformed requests, no product mutation',async()=>{
 await assert.rejects(run(input,''),{code:'unauthenticated'});
 for(const uid of ['inactive','cashier','missing'])await assert.rejects(run(input,uid),{code:'permission-denied'});
 for(const d of [{...input,status:'deleted'},{...input,stock:0},{...input,productId:'a/b'}])await assert.rejects(run(d),{code:'invalid-argument'});
 await assert.rejects(run({...input,productId:'absent'}),{code:'not-found'});
 assert.deepEqual((await ref.get()).data(),original);
});
test('desired status retry is idempotent and preserves all master and stock fields',async()=>{
 const rs=await Promise.all([run(input,'inventory'),run(input,'owner')]);assert.equal(rs.filter(x=>!x.replayed).length,1);
 const p=(await ref.get()).data();assert.equal(p.status,'inactive');assert.equal(p.sellingPrice,100);assert.equal(p.minSellingPrice,80);assert.equal(p.stock,5);assert.equal(p.sku,'SYN');
 const before=p.updatedAt.toMillis();assert.equal((await run(input)).replayed,true);assert.equal((await ref.get()).data().updatedAt.toMillis(),before);
 await run({...input,status:'active'});assert.equal((await ref.get()).data().status,'active');
 assert.equal((await db.collection('sales').get()).size,0);
});
test('deployment includes setProductStatus',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:setProductStatus(?:,|\s)/);
});
