import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {renameProductCategory}=await import('../lib/products/renameProductCategory.js');
initializeApp({projectId:'demo-category-rename-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['admin','super_admin'],['manager','manager'],['inventory','inventory_manager'],['cashier','cashier']])await db.doc('users/'+uid).set({role,status:'active'});
const category=db.doc('productCategories/old'),product=db.doc('products/p1');
await category.set({name:'Old',normalizedName:'old',createdBy:'admin',custom:'keep'});
await product.set({category:'Old',sellingPrice:100,sku:'SYN-1',stock:5,status:'active'});
await db.doc('products/p2').set({category:' OLD ',sellingPrice:200,sku:'SYN-2',stock:8});
await db.doc('productCategories/conflict').set({name:'Conflict',normalizedName:'conflict'});
const input=(extra={})=>({requestId:randomUUID(),categoryId:'old',stored:true,expectedName:'Old',name:'New category',expectedProductIds:['p1','p2'],...extra});
const run=(d,uid='manager')=>renameProductCategory.run({data:d,auth:uid?{uid}:undefined});
test('wrong role, changed products, conflicting name and stale category denied without mutation',async()=>{
 const d=input();await assert.rejects(run(d,''),{code:'unauthenticated'});await assert.rejects(run(d,'cashier'),{code:'permission-denied'});
 await assert.rejects(run(input({expectedProductIds:['p1']})),{code:'failed-precondition'});
 await assert.rejects(run(input({name:'Conflict'})),{code:'already-exists'});
 await assert.rejects(run(input({expectedName:'Other'})),{code:'failed-precondition'});
 assert.equal((await category.get()).data().name,'Old');assert.equal((await product.get()).data().sellingPrice,100);
});
test('atomic stable ID rename, exact replay and product category only; no deletion',async()=>{
 const d=input(),r=await Promise.all([run(d,'inventory'),run(d,'inventory')]);assert.equal(r.filter(x=>!x.replayed).length,1);
 assert.equal(r[0].id,'old');assert.equal(r[0].count,2);
 assert.equal((await category.get()).data().name,'New category');assert.equal((await category.get()).data().custom,'keep');
 assert.equal((await db.doc('productCategories/new-category').get()).exists,false);
 const p=(await product.get()).data();assert.equal(p.category,'New category');assert.equal(p.sellingPrice,100);assert.equal(p.stock,5);assert.equal(p.status,'active');assert.equal(p.sku,'SYN-1');
 await assert.rejects(run({...d,name:'Changed'},'inventory'),{code:'already-exists'});
});
test('legacy-only category creates canonical master and leaves other records unchanged',async()=>{
 await db.doc('products/legacy').set({category:'Legacy',sellingPrice:25});
 const d=input({categoryId:'legacy',stored:false,expectedName:'Legacy',name:'Legacy updated',expectedProductIds:['legacy']});
 const r=await run(d);assert.equal(r.id,'legacy-updated');
 assert.equal((await db.doc('productCategories/legacy-updated').get()).data().name,'Legacy updated');
 assert.equal((await db.doc('products/legacy').get()).data().sellingPrice,25);
});

const {saveProductMaster}=await import('../lib/products/saveProductMaster.js');
test('simultaneous product creation in renamed category cannot leave stale assigned products',async()=>{
 await db.doc('productCategories/race-old').set({name:'Race Old',normalizedName:'race old'});
 await db.doc('products/race-existing').set({category:'Race Old',sku:'SYN-RACE-EXISTING'});
 const rename=input({categoryId:'race-old',expectedName:'Race Old',name:'Race New',expectedProductIds:['race-existing']});
 const product={sku:'SYN-RACE-NEW',name:'Synthetic concurrent product',category:'Race Old',subcategory:'',hsnCode:'',barcode:'',description:'',imageUrl:'',unit:'pcs',gstRate:5,retailPrice:100,b2bPrice:80,onlinePrice:90,minimumOnlinePrice:75,piecesPerPack:0,piecePrice:0,purchaseCost:40,reorderLevel:2,isFeatured:false,batchTracking:true,expiryTracking:false,healthConcernTags:[]};
 const results=await Promise.allSettled([run(rename),saveProductMaster.run({auth:{uid:'inventory'},data:{productId:null,expectedVersion:null,requestId:randomUUID(),product}})]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const record=(await db.doc('productCategories/race-old').get()).data();
 const products=await db.collection('products').where('category','==','Race Old').get();
 if(record.name==='Race New'){assert.equal(products.size,0);assert.equal((await db.doc('products/race-existing').get()).data().category,'Race New');}
 else{assert.equal(record.name,'Race Old');assert.equal(products.size,2);}
});
