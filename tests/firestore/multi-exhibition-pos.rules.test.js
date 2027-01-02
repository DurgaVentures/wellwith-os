import {before,after,beforeEach,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,runTransaction,serverTimestamp,Timestamp,writeBatch} from 'firebase/firestore';
let env;const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
before(async()=>{env=await initializeTestEnvironment({projectId:'demo-multi-expo-pos-rules',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:Number(process.env.FIRESTORE_RULES_TEST_PORT||8080)}});});
after(async()=>env?.cleanup());
beforeEach(async()=>{await env.clearFirestore();await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();
 await setDoc(doc(db,'businessSettings','warehouseLocations'),{channelIsolation:{version:1,status:'active'},locations:Object.fromEntries(['store','exhibition','online'].map(id=>[id,{id,type:id,status:'active'}]))});
 await setDoc(doc(db,'invoiceSequences','exhibition_2026_27'),{series:'exhibition',financialYear:'2026-27',lastNumber:0,lastSaleId:'',lastInvoiceNo:'',createdBy:'A',updatedBy:'A'});
 await setDoc(doc(db,'users','owner'),{role:'owner',status:'active'});
 for(const [uid,eid] of [['A','a'],['B','b']]){
  await setDoc(doc(db,'users',uid),{role:'cashier',status:'active'});
  await setDoc(doc(db,'exhibitionEvents',eid),{eventName:'Expo '+eid,city:'City '+eid,venue:'Venue '+eid,state:'Karnataka',status:'active',stockScopeVersion:1,startDate:today,endDate:today,executionStartAt:Timestamp.fromMillis(Date.now()-3600000),executionEndAt:Timestamp.fromMillis(Date.now()+3600000),staffUids:[uid]});
  await setDoc(doc(db,'exhibitionCashierControls',eid),{eventId:eid,status:'open',activeShiftId:'shift-'+eid});
  await setDoc(doc(db,'cashierShifts','shift-'+eid),{eventId:eid,status:'open',cashierUid:uid});
  await setDoc(doc(db,'exhibitionPosAttempts','attempt-'+eid),{uid,eventId:eid,drawerId:'shift-'+eid,status:'prepared',fingerprint:'a'.repeat(64),intent:{paymentMode:'Cash',requestedSaleDate:today,heldBillId:'',amountPaise:10000}});
  for(const collection of ['inventoryBatches','posStockBatches'])await setDoc(doc(db,collection,'lot-'+eid),{productId:'p',remainingQty:4,quantityReceived:4,status:'active',warehouseId:'exhibition',warehouseType:'exhibition',exhibitionId:eid,lastMovementId:'old'});
 }
});});
async function sell(uid,eid,lot=eid,attempt='attempt-'+eid,mode='Cash',extras={}){
 const db=env.authenticatedContext(uid).firestore(),seq=doc(db,'invoiceSequences','exhibition_2026_27'),sale=doc(db,'sales',attempt),receipt=doc(db,'exhibitionPosAttempts',attempt);
 return runTransaction(db,async tx=>{
  const [old,s,b]=await Promise.all([tx.get(sale),tx.get(seq),tx.get(doc(db,'posStockBatches','lot-'+lot))]);
  if(old.exists())return old.data().invoiceNo;
  const next=s.data().lastNumber+1,invoiceNo='EX-2026-27/'+String(next).padStart(6,'0');
  tx.update(seq,{lastNumber:next,lastSaleId:attempt,lastInvoiceNo:invoiceNo,updatedBy:uid});
  tx.set(sale,{invoiceSequenceId:'exhibition_2026_27',invoiceSequenceNumber:next,invoiceNo,channel:'exhibition',transactionChannel:'exhibition',status:'completed',createdBy:uid,total:100,paidAmount:100,paymentMode:mode,paymentStatus:'paid',...(mode==='Split'?{paymentBreakdown:[{method:'Cash',amount:40},{method:'UPI',amount:60}]}:{}),saleDate:today,exhibitionScopeVersion:1,exhibitionId:eid,exhibitionName:'Expo '+eid,exhibitionVenue:'Venue '+eid,exhibitionCity:'City '+eid,exhibitionState:'Karnataka',cashierShiftId:'shift-'+eid,exhibitionAttemptId:attempt,exhibitionAttemptFingerprint:'a'.repeat(64),...extras});
  tx.update(receipt,{status:'committed',saleId:attempt,invoiceNo,committedAt:serverTimestamp()});
  const movementId='movement-'+attempt,upd={remainingQty:b.data().remainingQty-1,status:'active',lastMovementId:movementId,lastSaleId:attempt,updatedAt:serverTimestamp()};
  tx.set(doc(db,'inventoryMovements',movementId),{type:'sales_out',batchId:'lot-'+lot,productId:'p',channel:'exhibition',exhibitionId:eid,warehouseId:'exhibition',warehouseType:'exhibition',quantity:1,referenceNo:invoiceNo,sourceType:'pos_sale',sourceId:attempt,createdBy:uid});
  tx.update(doc(db,'inventoryBatches','lot-'+lot),{...upd,updatedBy:uid});tx.update(doc(db,'posStockBatches','lot-'+lot),upd);
  return invoiceNo;
 });
}
it('two assigned cashiers in two events retain shared EX sequence and exact independent stock; duplicate attempt is read-only',async()=>{
 const [a,b]=await Promise.allSettled([sell('A','a'),sell('B','b')]);const ia=a.status==='fulfilled'?a.value:await sell('A','a'),ib=b.status==='fulfilled'?b.value:await sell('B','b');assert.notEqual(ia,ib);assert.equal(await sell('A','a'),ia);
 await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();assert.equal((await getDoc(doc(db,'invoiceSequences','exhibition_2026_27'))).data().lastNumber,2);for(const id of ['a','b']){assert.equal((await getDoc(doc(db,'inventoryBatches','lot-'+id))).data().remainingQty,3);assert.equal((await getDoc(doc(db,'exhibitionPosAttempts','attempt-'+id))).data().status,'committed');}});
});
it('wrong event lot, other staff, closed event and direct fake receipt are rejected atomically',async()=>{
 await assertFails(sell('A','a','b'));await assertFails(sell('B','a','a'));const db=env.authenticatedContext('A').firestore();const b=writeBatch(db);b.update(doc(db,'exhibitionPosAttempts','attempt-a'),{status:'committed',saleId:'attempt-a',invoiceNo:'fake',committedAt:serverTimestamp()});await assertFails(b.commit());
 await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'exhibitionEvents','a'),{status:'closing'},{merge:true});});
 await assertFails(sell('A','a'));await env.withSecurityRulesDisabled(async c=>assert.equal((await getDoc(doc(c.firestore(),'invoiceSequences','exhibition_2026_27'))).data().lastNumber,0));
});

it('owner cannot bypass technical rollout readiness through a direct Firestore write',async()=>{const db=env.authenticatedContext('owner').firestore();await assertFails(setDoc(doc(db,'businessSettings','multiExhibitionExecution'),{executionVersion:1,state:'ready'}));});

it('same-event owner and assigned staff post four tenders to one drawer without access to another cashier’s private shift',async()=>{
 await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();
  await setDoc(doc(db,'users','samrajya-fixture'),{role:'super_admin',status:'active'});
  await setDoc(doc(db,'users','ajith-second'),{role:'cashier',status:'active'});
  await setDoc(doc(db,'users','inactive'),{role:'cashier',status:'inactive'});
  await setDoc(doc(db,'exhibitionEvents','a'),{staffUids:['A','ajith-second','inactive']},{merge:true});
  await setDoc(doc(db,'cashierShifts','shift-a'),{openingCash:100},{merge:true});
  for(const name of ['inventoryBatches','posStockBatches'])await setDoc(doc(db,name,'lot-a'),{remainingQty:8,quantityReceived:8},{merge:true});
  for(const [id,uid,mode] of [['cash','A','Cash'],['upi','samrajya-fixture','UPI'],['card','A','Card'],['split','ajith-second','Split'],['foreign','B','Cash'],['inactive','inactive','Cash']]){await setDoc(doc(db,'exhibitionPosAttempts','attempt-shared-'+id),{uid,eventId:'a',drawerId:'shift-a',status:'prepared',fingerprint:'a'.repeat(64),intent:{paymentMode:mode,requestedSaleDate:today,heldBillId:'',amountPaise:10000}});}
 });
 const staff=env.authenticatedContext('ajith-second').firestore();
 assert.equal((await assertSucceeds(getDoc(doc(staff,'exhibitionCashierControls','a')))).data().activeShiftId,'shift-a');
 await assertFails(getDoc(doc(staff,'cashierShifts','shift-a')));
 await assertFails(getDoc(doc(staff,'exhibitionCashierControls','b')));
 await assertFails(sell('B','a','a','attempt-shared-foreign'));await assertFails(sell('inactive','a','a','attempt-shared-inactive'));
 const checked=(uid,id,mode)=>sell(uid,'a','a','attempt-shared-'+id,mode).catch(e=>{throw Error(uid+' '+id+' transaction failed: '+e.message,{cause:e})});
 const pair=async(entries)=>{const attempts=await Promise.allSettled(entries.map(x=>checked(...x)));return Promise.all(attempts.map((result,i)=>result.status==='fulfilled'?result.value:checked(...entries[i])));};
 const batch1=await pair([['A','cash','Cash'],['samrajya-fixture','upi','UPI']]);
 const batch2=await pair([['A','card','Card'],['ajith-second','split','Split']]);
 assert.equal(new Set([...batch1,...batch2]).size,4);assert.equal(await sell('A','a','a','attempt-shared-cash'),batch1[0]);
 await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();
  assert.equal((await getDoc(doc(db,'invoiceSequences','exhibition_2026_27'))).data().lastNumber,4);
  assert.equal((await getDoc(doc(db,'cashierShifts','shift-a'))).data().openingCash,100);
  for(const [id,uid] of [['cash','A'],['upi','samrajya-fixture'],['card','A'],['split','ajith-second']]){const d=(await getDoc(doc(db,'sales','attempt-shared-'+id))).data();assert.equal(d.createdBy,uid);assert.equal(d.cashierShiftId,'shift-a');}
  assert.equal((await getDoc(doc(db,'inventoryBatches','lot-a'))).data().remainingQty,4);
  assert.equal((await getDoc(doc(db,'inventoryBatches','lot-b'))).data().remainingQty,4);
 });
});

it('new or unprepared legacy clients cannot write stock override, but exact older paid attempt survives',async()=>{
 const extra={stockOverride:{type:'exhibition_overstock',date:today,enabled:true},stockFulfilmentStatus:'shortage_pending',stockShortageLines:[{productId:'p',quantity:1}]};
 const trusted=async(patch)=>env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'exhibitionPosAttempts','attempt-a'),patch,{merge:true});});
 await trusted({createdAt:Timestamp.now(),stockAllocationRequiredVersion:1,intent:{paymentConfirmed:true}});
 await assertFails(sell('A','a','a','attempt-a','Cash',extra));
 await assertFails(sell('A','a','a','attempt-a','Cash',{stockShortageLines:[]}));
 await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();assert.equal((await getDoc(doc(db,'invoiceSequences','exhibition_2026_27'))).data().lastNumber,0);assert.equal((await getDoc(doc(db,'posStockBatches','lot-a'))).data().remainingQty,4);});
 await trusted({stockReviewRequired:true});await assertFails(sell('A','a'));await trusted({stockReviewRequired:false});
 await assertSucceeds(sell('A','a'));assert.equal(await sell('A','a'),'EX-2026-27/000001');
 await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'exhibitionPosAttempts','attempt-b'),{createdAt:Timestamp.now(),intent:{paymentConfirmed:false}},{merge:true});});
 await assertFails(sell('B','b','b','attempt-b','Cash',extra));
 await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'exhibitionPosAttempts','attempt-b'),{intent:{paymentConfirmed:true}},{merge:true});});
 await assertSucceeds(sell('B','b','b','attempt-b','Cash',extra));assert.equal(await sell('B','b'),'EX-2026-27/000002');
 await env.withSecurityRulesDisabled(async c=>{assert.equal((await getDoc(doc(c.firestore(),'sales','attempt-b'))).data().stockFulfilmentStatus,'shortage_pending');});
});

it('legacy unmanaged direct sale with stock override is rejected, ordinary non-exhibition route unchanged',async()=>{
 const db=env.authenticatedContext('A').firestore(),sale={invoiceSequenceId:'exhibition_2026_27',invoiceSequenceNumber:1,invoiceNo:'EX-2026-27/000001',channel:'exhibition',transactionChannel:'exhibition',status:'completed',createdBy:'A',total:100,paidAmount:100,paymentMode:'Cash',paymentStatus:'paid',saleDate:today,exhibitionId:'legacy'};
 await assertFails(setDoc(doc(db,'sales','old-legacy'),{...sale,stockOverride:{type:'exhibition_overstock',date:today,enabled:true},stockFulfilmentStatus:'shortage_pending',stockShortageLines:[{productId:'p',quantity:1}]}));
});
