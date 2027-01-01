import {before,after,beforeEach,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,runTransaction,serverTimestamp,Timestamp,writeBatch} from 'firebase/firestore';
let env;const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
before(async()=>{env=await initializeTestEnvironment({projectId:'demo-multi-expo-pos-rules',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});});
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
async function sell(uid,eid,lot=eid,attempt='attempt-'+eid){
 const db=env.authenticatedContext(uid).firestore(),seq=doc(db,'invoiceSequences','exhibition_2026_27'),sale=doc(db,'sales',attempt),receipt=doc(db,'exhibitionPosAttempts',attempt);
 return runTransaction(db,async tx=>{
  const [old,s,b]=await Promise.all([tx.get(sale),tx.get(seq),tx.get(doc(db,'posStockBatches','lot-'+lot))]);
  if(old.exists())return old.data().invoiceNo;
  const next=s.data().lastNumber+1,invoiceNo='EX-2026-27/'+String(next).padStart(6,'0');
  tx.update(seq,{lastNumber:next,lastSaleId:attempt,lastInvoiceNo:invoiceNo,updatedBy:uid});
  tx.set(sale,{invoiceSequenceId:'exhibition_2026_27',invoiceSequenceNumber:next,invoiceNo,channel:'exhibition',transactionChannel:'exhibition',status:'completed',createdBy:uid,total:100,paymentMode:'Cash',paymentStatus:'paid',saleDate:today,exhibitionScopeVersion:1,exhibitionId:eid,exhibitionName:'Expo '+eid,exhibitionVenue:'Venue '+eid,exhibitionCity:'City '+eid,exhibitionState:'Karnataka',cashierShiftId:'shift-'+eid,exhibitionAttemptId:attempt,exhibitionAttemptFingerprint:'a'.repeat(64)});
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
