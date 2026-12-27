import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {saveProductMaster}=await import('../lib/products/saveProductMaster.js');
initializeApp({projectId:'demo-product-master-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['inventory','inventory_manager','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const product={sku:'SYN-1',name:'Synthetic product',category:'Synthetic care',subcategory:'',hsnCode:'',barcode:'',description:'',imageUrl:'',unit:'pcs',gstRate:5,retailPrice:100,b2bPrice:80,onlinePrice:90,minimumOnlinePrice:75,piecesPerPack:0,piecePrice:0,purchaseCost:40,reorderLevel:2,isFeatured:false,batchTracking:true,expiryTracking:false,healthConcernTags:['general-nutrition']};
const run=(d,uid='manager')=>saveProductMaster.run({data:d,auth:uid?{uid}:undefined});
const input=(extra={})=>({productId:null,expectedVersion:null,requestId:randomUUID(),product,...extra});
test('role/input denial, no arbitrary stock or status fields',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});for(const uid of ['cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const p of [{...product,retailPrice:-1},{...product,mrp:-1},{...product,mrp:0},{...product,mrp:99.999},{...product,mrp:'100'},{...product,mrp:Number.MAX_SAFE_INTEGER},{...product,gstRate:101},{...product,piecesPerPack:2,piecePrice:0},{...product,stock:10},{...product,status:'active'},{...product,healthConcernTags:['invalid']}])await assert.rejects(run(input({product:p})),{code:'invalid-argument'});
 assert.equal((await db.collection('products').get()).size,0);
});
test('atomic canonical category/product create, concurrent retry, unique case-insensitive SKU',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);assert.equal(rs[0].id,rs[1].id);assert.equal(rs.filter(x=>!x.replayed).length,1);
 const p=(await db.doc('products/'+rs[0].id).get()).data();assert.equal(p.onlinePrice,90);assert.equal(p.status,'active');assert.equal(p.createdBy,'manager');
 assert.equal((await db.collection('productCategories').get()).size,1);
 await assert.rejects(run(input({product:{...product,sku:'syn-1'}})),{code:'already-exists'});
 await assert.rejects(run(input({product:{...product,sku:'SYN-2',category:'Synthetic & care'}})),{code:'already-exists'});
 for(const n of ['inventoryBatches','posStockBatches','sales'])assert.equal((await db.collection(n).get()).size,0);
});
test('edit preserves stock fields and inactive status, rejects stale version, no duplicate update',async()=>{
 const ref=db.doc('products/existing');await ref.set({...product,sku:'SYN-X',status:'inactive',legacyStock:7,updatedAt:Timestamp.fromMillis(10)});
 const d=input({productId:'existing',expectedVersion:'0:10000000',product:{...product,sku:'SYN-X',onlinePrice:95}});
 await assert.rejects(run({...d,expectedVersion:'0:10000001'}),{code:'failed-precondition'});
 const r=await run(d,'inventory');assert.equal(r.saved,true);assert.equal((await run(d,'inventory')).replayed,true);
 const record=(await ref.get()).data();assert.equal(record.status,'inactive');assert.equal(record.legacyStock,7);assert.equal(record.onlinePrice,95);
 await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});
});

test('concurrent distinct product requests cannot create the same SKU',async()=>{
 const a=input({product:{...product,sku:'SYN-RACE'}});
 const b=input({product:{...product,sku:'syn-race'}});
 const results=await Promise.allSettled([run(a),run(b,'inventory')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(results.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
});

test('optional printed MRP persists exact cents, old client omission preserves it, explicit blank clears only MRP',async()=>{
 const created=await run(input({product:{...product,sku:'MRP-1',mrp:129.95}}));
 const ref=db.doc('products/'+created.id);const prior=(await ref.get()).data();assert.equal(prior.mrp,129.95);assert.equal(prior.retailPrice,100);assert.equal(prior.onlinePrice,90);
 await db.doc('sales/mrp-history').set({items:[{productId:created.id,unitPrice:88}],total:88});
 const version=p=>p.updatedAt.seconds+':'+p.updatedAt.nanoseconds;
 const old=input({productId:created.id,expectedVersion:version(prior),product:{...product,sku:'MRP-1'}});
 await run(old);assert.equal((await run(old)).replayed,true);
 const retained=(await ref.get()).data();assert.equal(retained.mrp,129.95);
 await run(input({productId:created.id,expectedVersion:version(retained),product:{...product,sku:'MRP-1',mrp:null}}));
 const cleared=(await ref.get()).data();assert.equal(cleared.mrp,null);assert.equal(cleared.retailPrice,100);assert.equal(cleared.onlinePrice,90);
 assert.equal((await db.doc('sales/mrp-history').get()).data().items[0].unitPrice,88);
 const legacy=await run(input({product:{...product,sku:'MRP-UNKNOWN'}}));assert.equal(Object.hasOwn((await db.doc('products/'+legacy.id).get()).data(),'mrp'),false);
});
