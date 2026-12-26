import {after,before,beforeEach,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,writeBatch,serverTimestamp} from 'firebase/firestore';
let env;
before(async()=>{env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(fileURLToPath(new URL('../../firestore.rules',import.meta.url)),'utf8'),host:'127.0.0.1',port:8080}});});
after(async()=>env?.cleanup());
beforeEach(async()=>{await env.clearFirestore();});
const locations=Object.fromEntries(['store','online','exhibition'].map(id=>[id,{id,type:id,status:'active'}]));
async function seed(channel,warehouse,gate,role='cashier'){
 await env.withSecurityRulesDisabled(async ctx=>{const db=ctx.firestore();
  await setDoc(doc(db,'users','actor'),{role,status:'active'});
  await setDoc(doc(db,'sales','sale'),{invoiceNo:'SYN',channel,createdBy:'actor',exhibitionId:channel==='exhibition'?'expo':''});
  if(gate!==undefined)await setDoc(doc(db,'businessSettings','warehouseLocations'),{locations,channelIsolation:gate});
  for(const c of ['inventoryBatches','posStockBatches'])await setDoc(doc(db,c,'batch'),{productId:'p',remainingQty:4,quantityReceived:4,status:'active',warehouseId:warehouse,warehouseType:warehouse,exhibitionId:'',lastMovementId:'old'});
 });
}
function deduct(channel,patch={},quantity=1){const db=env.authenticatedContext('actor').firestore(),b=writeBatch(db);
 b.set(doc(db,'inventoryMovements','move'),{type:'sales_out',batchId:'batch',productId:'p',channel,quantity,referenceNo:'SYN',sourceType:'pos_sale',sourceId:'sale',createdBy:'actor'});
 const update={remainingQty:4-quantity,status:'active',lastMovementId:'move',lastSaleId:'sale',updatedAt:serverTimestamp(),...patch};
 b.update(doc(db,'inventoryBatches','batch'),{...update,updatedBy:'actor'});
 b.update(doc(db,'posStockBatches','batch'),update);
 return b.commit();
}
const gate={status:'active',version:1};
it('pre-gate legacy checkout unchanged',async()=>{await seed('store','online',undefined);await assertSucceeds(deduct('store'));});
it('gated matching warehouse allows normal checkout',async()=>{await seed('store','store',gate);await assertSucceeds(deduct('store'));});
it('stale client cannot deduct online stock for store bill or retag batch in same update',async()=>{await seed('store','online',gate,'manager');await assertFails(deduct('store'));await assertFails(deduct('store',{warehouseId:'store',warehouseType:'store'}));await env.withSecurityRulesDisabled(async ctx=>assert.equal((await getDoc(doc(ctx.firestore(),'inventoryBatches','batch'))).data().remainingQty,4));});
it('gated exhibition and online checkout require matching movement channel and warehouse',async()=>{await seed('exhibition','exhibition',gate);await assertFails(deduct('store'));await assertSucceeds(deduct('exhibition'));});
it('active B2B without explicit mapping denies; configured mapping works',async()=>{await seed('b2b','store',gate);await assertFails(deduct('b2b'));await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'businessSettings','warehouseLocations'),{locations,channelIsolation:{...gate,b2bWarehouse:'store'}}));await assertSucceeds(deduct('b2b'));});

it('gated legacy invoice stock adjustments denied but normal physical count adjustment unchanged',async()=>{
 await seed('store','store',gate,'manager');
 const db=env.authenticatedContext('actor').firestore();
 async function adjust(id,sourceType){const b=writeBatch(db);b.set(doc(db,'inventoryMovements',id),{type:'physical_count_adjustment',sourceType,quantity:1,createdBy:'actor',batchId:'batch'});
 b.update(doc(db,'inventoryBatches','batch'),{remainingQty:3,status:'active',lastMovementId:id,updatedBy:'actor',updatedAt:serverTimestamp()});
 b.update(doc(db,'posStockBatches','batch'),{remainingQty:3,status:'active',lastMovementId:id,updatedAt:serverTimestamp()});return b.commit();}
 await assertFails(adjust('invoice-adjust','pos_invoice_edit'));await assertSucceeds(adjust('normal-count','physical_count'));
});

it('opening-closed batches cannot be revived even before final isolation activation; ordinary new physical counts still work',async()=>{
 await seed('store','store',undefined,'manager');
 const db=env.authenticatedContext('actor').firestore();
 async function add(id){const b=writeBatch(db);b.set(doc(db,'inventoryMovements',id),{type:'physical_count_adjustment',sourceType:'physical_count',quantity:1,createdBy:'actor',batchId:'batch'});
 b.update(doc(db,'inventoryBatches','batch'),{remainingQty:5,status:'active',lastMovementId:id,updatedBy:'actor',updatedAt:serverTimestamp()});
 b.update(doc(db,'posStockBatches','batch'),{remainingQty:5,status:'active',lastMovementId:id,updatedAt:serverTimestamp()});return b.commit();}
 await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'inventoryBatches','batch'),{openingStockClosedId:'opening-synthetic'},{merge:true}));
 await assertFails(add('primary-closed'));
 await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'posStockBatches','batch'),{openingStockClosedId:'opening-synthetic'},{merge:true}));
 await assertFails(add('both-closed'));
 await env.withSecurityRulesDisabled(async ctx=>assert.equal((await getDoc(doc(ctx.firestore(),'inventoryBatches','batch'))).data().remainingQty,4));
});

it('legacy unassigned Receive remains pre-gate only, activated gate rejects stale direct inbound',async()=>{
 await seed('store','store',undefined,'manager');
 const db=env.authenticatedContext('actor').firestore();
 async function receive(id,tags={}){const b=writeBatch(db);
  b.set(doc(db,'inventoryMovements',id),{type:'purchase_inward',sourceType:'manual_goods_receipt',batchId:id,quantity:1,createdBy:'actor'});
  b.set(doc(db,'inventoryBatches',id),{productId:'p',quantityReceived:1,remainingQty:1,initialMovementId:id,status:'active',...tags});
  b.set(doc(db,'posStockBatches',id),{productId:'p',remainingQty:1,lastMovementId:id,status:'active',...tags});
  return b.commit();}
 await assertSucceeds(receive('legacy-open'));
 await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'businessSettings','warehouseLocations'),{locations,channelIsolation:gate}));
 await assertFails(receive('legacy-unassigned'));
 await assertFails(receive('legacy-tagged',{warehouseId:'store',warehouseType:'store'}));
 await assertFails(setDoc(doc(db,'posStockBatches','unassigned-projection'),{productId:'p',remainingQty:1,status:'active'}));
});
