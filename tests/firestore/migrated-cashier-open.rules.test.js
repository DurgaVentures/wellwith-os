import assert from 'node:assert/strict';
import {after,before,describe,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,query,where,collection,getDocs,serverTimestamp,writeBatch} from 'firebase/firestore';
let env;
const closed={status:'closed',activeShiftId:null,lastClosedShiftId:null};
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of ['cashier','accounts','owner','manager','telecaller'])await setDoc(doc(db,'users',role),{role,status:'active'});
  await setDoc(doc(db,'cashierShifts','active-control'),closed);
  await setDoc(doc(db,'cashierShifts','orphan'),{status:'open',cashierUid:'cashier',openingCash:100});
  await setDoc(doc(db,'cashierShifts','reviewed'),{status:'reviewed',cashierUid:'cashier',closingCash:100});
 });
});
after(async()=>env?.cleanup());
describe('New cashier drawer opening callable-only, legacy closure and review preserved',()=>{
 it('denies formerly valid direct open batch and control activation, preserves own reads',async()=>{
  const db=env.authenticatedContext('cashier').firestore(),control=doc(db,'cashierShifts','active-control');
  await assertSucceeds(getDoc(control));await assertSucceeds(getDoc(doc(db,'cashierShifts','orphan')));
  await assertSucceeds(getDocs(query(collection(db,'cashierShifts'),where('cashierUid','==','cashier'))));
  const batch=writeBatch(db);
  batch.set(doc(db,'cashierShifts','new'),{cashierUid:'cashier',cashierName:'Synthetic cashier',status:'open',openingCash:100,openedAt:serverTimestamp(),openedAtClient:'2026-12-24T00:00:00Z',createdAt:serverTimestamp(),createdBy:'cashier',handoverFromShiftId:null,handoverConfirmed:false,handoverConfirmedBy:null});
  batch.set(control,{status:'open',activeShiftId:'new',lastClosedShiftId:null,updatedAt:serverTimestamp(),updatedBy:'cashier'});
  await assertFails(batch.commit());
  await assertFails(updateDoc(control,{status:'open',activeShiftId:'orphan',updatedAt:serverTimestamp(),updatedBy:'cashier'}));
  await env.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'cashierShifts','active-control'),closed)});
 });
 it('denies direct baseline initialization and preserves existing closure transition',async()=>{
  const db=env.authenticatedContext('accounts').firestore(),control=doc(db,'cashierShifts','active-control');
  await assertFails(updateDoc(control,{lastClosedShiftId:'reviewed',updatedAt:serverTimestamp(),updatedBy:'accounts'}));
  await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'cashierShifts','active-control'),{status:'open',activeShiftId:'orphan',lastClosedShiftId:'reviewed'}));
  const close=writeBatch(db);
  close.update(doc(db,'cashierShifts','orphan'),{status:'pending_review',closingCash:100,closedBy:'accounts'});
  close.set(control,{status:'closed',activeShiftId:null,lastClosedShiftId:'orphan',updatedAt:serverTimestamp(),updatedBy:'accounts'});
  await assertSucceeds(close.commit());
  await assertFails(updateDoc(control,{lastClosedShiftId:'reviewed',updatedAt:serverTimestamp(),updatedBy:'accounts'}));
  const review=writeBatch(db);
  review.update(doc(db,'cashierShifts','orphan'),{status:'reviewed',expectedCash:100,cashIn:0,cashOut:0,variance:0,reviewedBy:'accounts'});
  review.update(control,{lastClosedShiftId:'orphan',updatedAt:serverTimestamp(),updatedBy:'accounts'});
  await assertSucceeds(review.commit());
 });
 it('retains the atomic latest shift reconciliation pointer but denies standalone pointer writes',async()=>{
  await env.withSecurityRulesDisabled(async ctx=>{
   const db=ctx.firestore();
   await setDoc(doc(db,'cashierShifts','active-control'),closed);
   await setDoc(doc(db,'cashierShifts','pending'),{status:'pending_review',cashierUid:'cashier',closingCash:80});
  });
  const db=env.authenticatedContext('accounts').firestore(),control=doc(db,'cashierShifts','active-control');
  await assertFails(updateDoc(control,{lastClosedShiftId:'pending',updatedAt:serverTimestamp(),updatedBy:'accounts'}));
  const review=writeBatch(db);
  review.update(doc(db,'cashierShifts','pending'),{status:'reviewed',expectedCash:80,cashIn:0,cashOut:0,variance:0,reviewedBy:'accounts'});
  review.update(control,{lastClosedShiftId:'pending',updatedAt:serverTimestamp(),updatedBy:'accounts'});
  await assertSucceeds(review.commit());
  await assertFails(updateDoc(control,{lastClosedShiftId:'reviewed',updatedAt:serverTimestamp(),updatedBy:'accounts'}));
 });
 it('denies stale review rewinding the latest closed pointer but permits older shift review without pointer mutation',async()=>{
  await env.withSecurityRulesDisabled(async ctx=>{
   const db=ctx.firestore();
   await setDoc(doc(db,'cashierShifts','older'),{status:'pending_review',cashierUid:'cashier',closingCash:80});
   await setDoc(doc(db,'cashierShifts','latest'),{status:'pending_review',cashierUid:'telecaller',closingCash:120});
   await setDoc(doc(db,'cashierShifts','active-control'),{status:'closed',activeShiftId:null,lastClosedShiftId:'latest'});
  });
  const db=env.authenticatedContext('accounts').firestore(),control=doc(db,'cashierShifts','active-control');
  const reviewData={status:'reviewed',expectedCash:80,cashIn:0,cashOut:0,variance:0,reviewedBy:'accounts'};
  const stale=writeBatch(db);
  stale.update(doc(db,'cashierShifts','older'),reviewData);
  stale.update(control,{lastClosedShiftId:'older',updatedAt:serverTimestamp(),updatedBy:'accounts'});
  await assertFails(stale.commit());
  await assertSucceeds(updateDoc(doc(db,'cashierShifts','older'),reviewData));
  assert.equal((await getDoc(control)).data().lastClosedShiftId,'latest');
 });

});
