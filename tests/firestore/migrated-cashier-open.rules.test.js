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
 it('preserves authorized finance baseline and existing closure transition',async()=>{
  const db=env.authenticatedContext('accounts').firestore(),control=doc(db,'cashierShifts','active-control');
  await assertSucceeds(updateDoc(control,{lastClosedShiftId:'reviewed',updatedAt:serverTimestamp(),updatedBy:'accounts'}));
  await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'cashierShifts','active-control'),{status:'open',activeShiftId:'orphan',lastClosedShiftId:'reviewed'}));
  const close=writeBatch(db);
  close.update(doc(db,'cashierShifts','orphan'),{status:'pending_review',closingCash:100,closedBy:'accounts'});
  close.set(control,{status:'closed',activeShiftId:null,lastClosedShiftId:'orphan',updatedAt:serverTimestamp(),updatedBy:'accounts'});
  await assertSucceeds(close.commit());
  await assertSucceeds(updateDoc(doc(db,'cashierShifts','orphan'),{status:'reviewed',expectedCash:100,cashIn:0,cashOut:0,variance:0,reviewedBy:'accounts'}));
 });
});
