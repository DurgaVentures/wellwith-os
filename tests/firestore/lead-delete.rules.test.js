import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, setDoc } from 'firebase/firestore';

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
    await setDoc(doc(db, 'users', 'root_admin'), { role: 'super_admin', status: 'active' });
    await setDoc(doc(db, 'users', 'manager_1'), { role: 'manager', status: 'active' });
    await setDoc(doc(db, 'users', 'telecaller_1'), { role: 'telecaller', status: 'active' });
    await setDoc(doc(db, 'leads', 'lead_1'), {
      leadNo: 'LD-TEST-001', name: 'Test Customer', mobile: '9876543210',
      assignedToUid: 'telecaller_1', assignedTo: 'Telecaller One',
      stage: 'new', priority: 'normal', source: 'WhatsApp', customerType: 'retail',
      estimatedValue: 0, createdBy: 'manager_1', updatedBy: 'manager_1',
      createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-01T00:00:00Z')
    });
  });
});

describe('CRM lead deletion permissions', () => {
  it('allows an active Super Admin to delete a lead document', async () => {
    const db = testEnv.authenticatedContext('root_admin').firestore();
    await assertSucceeds(deleteDoc(doc(db, 'leads', 'lead_1')));
  });

  it('rejects lead deletion by a Manager', async () => {
    const db = testEnv.authenticatedContext('manager_1').firestore();
    await assertFails(deleteDoc(doc(db, 'leads', 'lead_1')));
  });

  it('rejects lead deletion by an assigned Telecaller', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    await assertFails(deleteDoc(doc(db, 'leads', 'lead_1')));
  });

  it('rejects lead deletion by an unauthenticated user', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(deleteDoc(doc(db, 'leads', 'lead_1')));
  });
});
