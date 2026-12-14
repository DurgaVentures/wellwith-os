import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const projectId='wellwith-os-rules-test';
const rulesPath=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../firestore.rules');
let testEnv;
before(async()=>{testEnv=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync(rulesPath,'utf8'),host:'127.0.0.1',port:8080}});});
after(async()=>{await testEnv?.cleanup();});
beforeEach(async()=>{
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    for(const [uid,role] of [['owner_test','owner'],['manager_test','manager'],['cashier_test','cashier']])await setDoc(doc(db,'users',uid),{role,status:'active'});
    await setDoc(doc(db,'exhibitionEvents','event_1'),{eventName:'Bengaluru Expo',venue:'Ground',city:'Bengaluru',state:'Karnataka',pincode:'560001',startDate:'2026-12-01',endDate:'2026-12-10',status:'active'});
  });
});
const location=(uid,type='store',eventId='')=>({
  type,name:type==='store'?'Store Warehouse':type==='online'?'Online Warehouse':'Bengaluru Expo',
  status:'active',eventId,venue:type==='exhibition'?'Ground':'',city:type==='exhibition'?'Bengaluru':'',
  state:type==='exhibition'?'Karnataka':'',pincode:type==='exhibition'?'560001':'',
  startDate:type==='exhibition'?'2026-12-01':'',endDate:type==='exhibition'?'2026-12-10':'',
  createdAt:serverTimestamp(),createdBy:uid,updatedAt:serverTimestamp(),updatedBy:uid
});

describe('Warehouse master security',()=>{
  it('allows inventory leadership to initialize permanent locations',async()=>{
    const db=testEnv.authenticatedContext('owner_test').firestore();
    await assertSucceeds(setDoc(doc(db,'warehouseLocations','store'),location('owner_test')));
    await assertSucceeds(setDoc(doc(db,'warehouseLocations','online'),location('owner_test','online')));
  });
  it('allows a linked exhibition location with the canonical event id',async()=>{
    const db=testEnv.authenticatedContext('manager_test').firestore();
    await assertSucceeds(setDoc(doc(db,'warehouseLocations','exhibition_event_1'),location('manager_test','exhibition','event_1')));
  });
  it('rejects exhibition locations without a matching event identity',async()=>{
    const db=testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(setDoc(doc(db,'warehouseLocations','exhibition_fake'),location('owner_test','exhibition','fake')));
  });
  it('denies cashier writes and prevents deleting location identities',async()=>{
    const cashier=testEnv.authenticatedContext('cashier_test').firestore();
    await assertFails(setDoc(doc(cashier,'warehouseLocations','store'),location('cashier_test')));
    const owner=testEnv.authenticatedContext('owner_test').firestore();
    await assertSucceeds(setDoc(doc(owner,'warehouseLocations','store'),location('owner_test')));
    await assertFails(deleteDoc(doc(owner,'warehouseLocations','store')));
  });
  it('allows active staff to read warehouse identities',async()=>{
    await testEnv.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'warehouseLocations','store'),location('owner_test')));
    const db=testEnv.authenticatedContext('cashier_test').firestore();
    await assertSucceeds(getDoc(doc(db,'warehouseLocations','store')));
  });
  it('allows status changes but keeps the warehouse type and event link immutable',async()=>{
    await testEnv.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'warehouseLocations','store'),location('owner_test')));
    const db=testEnv.authenticatedContext('manager_test').firestore();
    await assertSucceeds(updateDoc(doc(db,'warehouseLocations','store'),{status:'inactive',updatedAt:serverTimestamp(),updatedBy:'manager_test'}));
    await assertFails(updateDoc(doc(db,'warehouseLocations','store'),{type:'online',updatedAt:serverTimestamp(),updatedBy:'manager_test'}));
  });
});
