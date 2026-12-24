import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {manageWarehouseLocations}=await import('../lib/administration/manageWarehouseLocations.js');
initializeApp({projectId:'demo-warehouse-master-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['admin','super_admin'],['owner','owner'],['manager','manager'],['inventory','inventory_manager']])await db.doc('users/'+uid).set({role,status:'active'});
const ref=db.doc('businessSettings/warehouseLocations');
const expected=async()=>{const s=await ref.get(),v=s.data()?.updatedAt;return {exists:s.exists,version:v?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null};};
const input=async(extra={})=>({requestId:randomUUID(),action:'initialize',expected:await expected(),...extra});
const run=(d,uid='admin')=>manageWarehouseLocations.run({data:d,auth:uid?{uid}:undefined});
test('wrong roles denied; initialize exact replay preserves metadata and creates three standard warehouses',async()=>{
 const d=await input();
 await assert.rejects(run(d,''),{code:'unauthenticated'});for(const uid of ['manager','inventory'])await assert.rejects(run(d,uid),{code:'permission-denied'});
 const r=await Promise.all([run(d,'owner'),run(d,'owner')]);assert.equal(r.filter(x=>!x.replayed).length,1);
 assert.deepEqual(Object.keys((await ref.get()).data().locations).sort(),['exhibition','online','store']);
});
test('legacy location preserved and stale request denied; protected standard IDs cannot change status',async()=>{
 await ref.update({'locations.exhibition_legacy':{id:'exhibition_legacy',type:'exhibition',status:'active',name:'Synthetic old event'},'locations.store.location':'Synthetic custom location',updatedAt:Timestamp.now()});
 const before=(await ref.get()).data().locations.exhibition_legacy, d=await input();
 const r=await run(d);assert.equal(r.preservedLegacy,1);
 const after=(await ref.get()).data().locations;assert.deepEqual(after.exhibition_legacy,before);assert.equal(after.store.location,'Synthetic custom location');
 const protectedStatus=await input({action:'status',id:'store',status:'inactive'});await assert.rejects(run(protectedStatus),{code:'invalid-argument'});
 await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});
});
test('deactivation rejects stock and legacy references; safe activation metadata only',async()=>{
 await db.doc('inventoryBatches/a').set({warehouseId:'exhibition_legacy',remainingQty:3});await db.doc('posStockBatches/a').set({warehouseId:'exhibition_legacy',remainingQty:3});
 const d=await input({action:'status',id:'exhibition_legacy',status:'inactive'});
 await assert.rejects(run(d),{code:'failed-precondition'});
 assert.equal((await db.doc('inventoryBatches/a').get()).data().remainingQty,3);
 await assert.rejects(run(await input({action:'status',id:'exhibition',status:'inactive'})),{code:'failed-precondition'});
 await db.doc('inventoryBatches/a').update({remainingQty:0});await db.doc('posStockBatches/a').update({remainingQty:0});
 const result=await run(d);assert.equal(result.saved,true);assert.equal((await ref.get()).data().locations.exhibition_legacy.status,'inactive');
 assert.equal((await db.doc('inventoryBatches/a').get()).data().remainingQty,0);
 assert.equal((await run(d)).replayed,true);
});


test('ambiguous and aliased positive batches block deactivation; no stock writes',async()=>{
 await run(await input({action:'status',id:'exhibition_legacy',status:'active'}));
 await db.doc('inventoryBatches/unassigned').set({remainingQty:1});
 await assert.rejects(run(await input({action:'status',id:'exhibition_legacy',status:'inactive'})),{code:'failed-precondition'});
 await db.doc('inventoryBatches/unassigned').update({warehouseId:123,warehouseType:'store'});
 await assert.rejects(run(await input({action:'status',id:'exhibition_legacy',status:'inactive'})),{code:'failed-precondition'});
 await db.doc('inventoryBatches/unassigned').update({remainingQty:0});
 const current=(await ref.get()).data().locations;
 await ref.set({locations:{store:current.store,online:current.online,exhibition:current.exhibition},updatedAt:Timestamp.now()});
 await db.doc('posStockBatches/alias').set({warehouseType:'Exhibition Warehouse',remainingQty:1});
 await assert.rejects(run(await input({action:'status',id:'exhibition',status:'inactive'})),{code:'failed-precondition'});
 assert.equal((await ref.get()).get('locations.exhibition.status'),'active');
 assert.equal((await db.doc('posStockBatches/alias').get()).get('remainingQty'),1);
});
test('oversized review refuses deactivation without altering metadata',async()=>{
 await db.doc('posStockBatches/alias').update({remainingQty:0});
 for(let offset=0;offset<1001;offset+=400){const batch=db.batch();for(let n=offset;n<Math.min(offset+400,1001);n++)batch.set(db.doc('inventoryBatches/large-'+n),{warehouseId:'store',warehouseType:'store',remainingQty:0});await batch.commit();}
 const before=(await ref.get()).data();
 await assert.rejects(run(await input({action:'status',id:'exhibition',status:'inactive'})),{code:'resource-exhausted'});
 assert.deepEqual((await ref.get()).data(),before);
});
