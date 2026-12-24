import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const projectId = 'wellwith-os-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: '127.0.0.1', port: 8080 }
  });
});
after(async () => { await testEnv?.cleanup(); });

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const [uid, role] of [['owner_test','owner'],['manager_test','manager'],['accounts_test','accounts'],['cashier_test','cashier']]) {
      await setDoc(doc(db,'users',uid),{role,status:'active'});
    }
    await setDoc(doc(db,'expenseCategories','exhibition__travel'),{
      businessUnit:'exhibition',category:'Travel',subcategories:['Petrol'],
      createdAt:serverTimestamp(),createdBy:'owner_test',updatedAt:serverTimestamp(),updatedBy:'owner_test'
    });
  });
});

describe('Expense category security', () => {
  it('denies the former direct finance category creation after callable migration', async () => {
    const db=testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(setDoc(doc(db,'expenseCategories','exhibition__venue'),{
      businessUnit:'exhibition',category:'Venue',subcategories:[],
      createdAt:serverTimestamp(),createdBy:'manager_test',updatedAt:serverTimestamp(),updatedBy:'manager_test'
    }));
  });

  it('denies direct subcategory append after callable migration and preserves finance reads', async () => {
    const db=testEnv.authenticatedContext('manager_test').firestore();
    await assertSucceeds(getDoc(doc(db,'expenseCategories','exhibition__travel')));
    await assertFails(updateDoc(doc(db,'expenseCategories','exhibition__travel'),{
      subcategories:['Petrol','Parking'],updatedAt:serverTimestamp(),updatedBy:'manager_test'
    }));
  });

  it('denies non-finance staff from reading or creating expense categories', async () => {
    const db=testEnv.authenticatedContext('cashier_test').firestore();
    await assertFails(getDoc(doc(db,'expenseCategories','exhibition__travel')));
    await assertFails(setDoc(doc(db,'expenseCategories','exhibition__fuel'),{
      businessUnit:'exhibition',category:'Fuel',subcategories:[],
      createdAt:serverTimestamp(),createdBy:'cashier_test',updatedAt:serverTimestamp(),updatedBy:'cashier_test'
    }));
  });

  it('prevents deleting categories so existing expense labels remain valid', async () => {
    const db=testEnv.authenticatedContext('owner_test').firestore();
    await assertFails(deleteDoc(doc(db,'expenseCategories','exhibition__travel')));
  });
});
