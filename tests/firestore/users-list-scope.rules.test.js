import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, query, setDoc, where } from 'firebase/firestore';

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
    await setDoc(doc(db, 'users', 'marketing_1'), { role: 'marketing', status: 'active' });
    await setDoc(doc(db, 'users', 'telecaller_1'), { role: 'telecaller', status: 'active' });
    await setDoc(doc(db, 'users', 'cashier_1'), { role: 'cashier', status: 'active' });
  });
});

describe('CRM user-directory query scope', () => {
  it('allows Marketing to query active telecaller profiles', async () => {
    const db = testEnv.authenticatedContext('marketing_1').firestore();
    const result = await assertSucceeds(getDocs(query(
      collection(db, 'users'), where('role', '==', 'telecaller'), where('status', '==', 'active')
    )));
    assert.equal(result.size, 1);
  });

  it('does not allow Marketing to list other active staff roles', async () => {
    const db = testEnv.authenticatedContext('marketing_1').firestore();
    await assertFails(getDocs(query(
      collection(db, 'users'), where('role', '==', 'cashier'), where('status', '==', 'active')
    )));
  });
});
