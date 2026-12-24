import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {deleteUnusedProductCategory} from '../lib/products/deleteUnusedProductCategory.js';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const db=getFirestore(initializeApp({projectId:'demo-category-delete-'+randomUUID().slice(0,8)}));after(()=>db.terminate());
const run=(uid,data)=>deleteUnusedProductCategory.run({auth:uid?{uid}:undefined,data});
const preview=(uid,id,name)=>run(uid,{action:'preview',categoryId:id,expectedName:name});
const remove=(uid,p,requestId=randomUUID())=>run(uid,{action:'delete',categoryId:p.categoryId,expectedName:p.name,version:p.version,requestId,confirmed:true});
const cat=id=>db.collection('productCategories').doc(id);
for(const [uid,role,status] of [['owner','owner','active'],['manager','manager','active'],['inventory','inventory_manager','active'],['admin','super_admin','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
test('explicit confirmed unused delete; no broad access; exact concurrent retry does not delete recreated category',async()=>{
 await cat('unused').set({name:'Synthetic unused',createdAt:FieldValue.serverTimestamp()});
 for(const uid of [undefined,'cashier','inactive'])await assert.rejects(preview(uid,'unused','Synthetic unused'),/Sign in|Inventory leadership/);
 const p=await preview('inventory','unused','Synthetic unused');assert.equal(p.unused,true);
 await assert.rejects(run('inventory',{action:'delete',categoryId:p.categoryId,expectedName:p.name,version:p.version,requestId:randomUUID(),confirmed:false}),/explicitly confirm/);
 const id=randomUUID(),r=await Promise.all([remove('inventory',p,id),remove('inventory',p,id)]);assert.equal(r.filter(x=>x.replayed).length,1);assert.equal((await cat('unused').get()).exists,false);
 await cat('unused').set({name:'Synthetic unused',createdAt:FieldValue.serverTimestamp()});
 assert.equal((await remove('inventory',p,id)).replayed,true);assert.equal((await cat('unused').get()).exists,true);
 await assert.rejects(remove('inventory',p),/changed after review/);
});
test('assigned products, including inactive legacy spelling, block; newly assigned after preview blocks',async()=>{
 await cat('assigned').set({name:'Synthetic assigned'});const p=await preview('owner','assigned','Synthetic assigned');
 await db.doc('products/legacy').set({category:'  SYNTHETIC ASSIGNED  ',status:'inactive',price:10,stock:2});
 await assert.rejects(remove('owner',p),/assigned to products/);await assert.rejects(preview('owner','assigned','Synthetic assigned'),/assigned to products/);
 assert.equal((await cat('assigned').get()).exists,true);assert.deepEqual((await db.doc('products/legacy').get()).data(),{category:'  SYNTHETIC ASSIGNED  ',status:'inactive',price:10,stock:2});
});
test('stale name or changed version after preview cannot delete, no other data mutation',async()=>{
 await cat('rename').set({name:'Before',createdAt:FieldValue.serverTimestamp()});const p=await preview('manager','rename','Before');
 await cat('rename').update({name:'After'});await assert.rejects(remove('manager',p),/Category changed/);assert.equal((await cat('rename').get()).data().name,'After');
 const q=await preview('admin','rename','After');await cat('rename').update({description:'edited'});await assert.rejects(remove('admin',q),/changed after review/);
 for(const c of ['sales','payments','inventoryMovements'])assert.equal((await db.collection(c).get()).size,0);
});
test('concurrent canonical Product Master save never leaves an assigned product without its category',async()=>{
 const {saveProductMaster}=await import('../lib/products/saveProductMaster.js');
 await cat('synthetic-race').set({name:'Synthetic race',normalizedName:'synthetic race',createdAt:FieldValue.serverTimestamp()});
 const p=await preview('owner','synthetic-race','Synthetic race');
 const product={sku:'SYN-RACE',name:'Synthetic product',category:'Synthetic race',subcategory:'',hsnCode:'',barcode:'',description:'',imageUrl:'',unit:'pcs',gstRate:5,retailPrice:100,b2bPrice:80,onlinePrice:90,minimumOnlinePrice:75,piecesPerPack:0,piecePrice:0,purchaseCost:40,reorderLevel:2,isFeatured:false,batchTracking:true,expiryTracking:false,healthConcernTags:['general-nutrition']};
 const [del,save]=await Promise.allSettled([remove('owner',p),saveProductMaster.run({auth:{uid:'inventory'},data:{productId:null,expectedVersion:null,requestId:randomUUID(),product}})]);
 assert.equal(save.status,'fulfilled');if(del.status==='rejected')assert.equal(del.reason.code,'failed-precondition');
 assert.equal((await cat('synthetic-race').get()).exists,true);
 assert.equal((await db.doc('products/'+save.value.id).get()).data().category,'Synthetic race');
});
