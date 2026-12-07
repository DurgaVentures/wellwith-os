import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc } from 'firebase/firestore';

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
    await setDoc(doc(db, 'leads', 'pos_mobile_9876543210'), {
      leadNo: 'POS-EX-20261204-0001', name: 'Exhibition Customer', mobile: '9876543210',
      assignedToUid: 'telecaller_1', assignedTo: 'Telecaller One', stage: 'new', priority: 'normal',
      source: 'POS Exhibition', customerType: 'retail', estimatedValue: 800,
      customerId: 'customer_1', notes: 'Customer purchased through POS.', createdBy: 'root_admin',
      updatedBy: 'root_admin', createdAt: new Date('2026-12-04T00:00:00Z'), updatedAt: new Date('2026-12-04T00:00:00Z')
    });
    await setDoc(doc(db, 'leads', 'exh_event_customer'), {
      leadNo: 'EXH-20261204-ABC123', name: 'Exhibition Customer', mobile: '9876543210',
      assignedToUid: 'root_admin', assignedTo: 'Exhibition Team',
      stage: 'new', priority: 'normal', source: 'Exhibition', customerType: 'retail',
      estimatedValue: 800, customerId: 'customer_1', createdBy: 'root_admin',
      updatedBy: 'root_admin', createdAt: new Date('2026-12-04T00:00:00Z'),
      updatedAt: new Date('2026-12-04T00:00:00Z')
    });
  });
});

describe('Super Admin exhibition conversion reconciliation', () => {
  it('allows a Super Admin to reconcile an existing exhibition lead', async () => {
    const db = testEnv.authenticatedContext('root_admin').firestore();
    await assertSucceeds(updateDoc(doc(db, 'leads', 'exh_event_customer'), {
      stage: 'converted',
      estimatedValue: 2400,
      convertedInvoiceNos: ['EX-20261204-0001'],
      latestInvoiceNo: 'EX-20261204-0001',
      convertedAt: new Date('2026-12-04T12:00:00Z'),
      convertedBy: 'root_admin',
      updatedAt: new Date('2026-12-04T12:00:00Z'),
      updatedBy: 'root_admin'
    }));
  });

  it('allows management to prepare a legacy POS Exhibition customer for repeat-purchase follow-up', async () => {
    const db = testEnv.authenticatedContext('manager_1').firestore();
    await assertSucceeds(updateDoc(doc(db, 'leads', 'pos_mobile_9876543210'), {
      stage: 'follow_up',
      notes: 'Exhibition purchase already completed. Contact for product experience and repeat order.',
      updatedAt: new Date('2026-12-07T12:00:00Z'),
      updatedBy: 'manager_1'
    }));
  });

  it('does not allow a telecaller to run the legacy Exhibition preparation', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    await assertFails(updateDoc(doc(db, 'leads', 'pos_mobile_9876543210'), {
      stage: 'follow_up',
      notes: 'Exhibition purchase already completed. Contact for repeat order.',
      updatedAt: new Date('2026-12-07T12:00:00Z'),
      updatedBy: 'telecaller_1'
    }));
  });

  it('does not allow management to change the customer identity during preparation', async () => {
    const db = testEnv.authenticatedContext('manager_1').firestore();
    await assertFails(updateDoc(doc(db, 'leads', 'pos_mobile_9876543210'), {
      stage: 'follow_up', customerId: 'different_customer',
      notes: 'Prepare follow-up.', updatedAt: new Date('2026-12-07T12:00:00Z'), updatedBy: 'manager_1'
    }));
  });

  it('rejects the same reconciliation by a Manager', async () => {
    const db = testEnv.authenticatedContext('manager_1').firestore();
    await assertFails(updateDoc(doc(db, 'leads', 'exh_event_customer'), {
      stage: 'converted',
      estimatedValue: 2400,
      convertedInvoiceNos: ['EX-20261204-0001'],
      latestInvoiceNo: 'EX-20261204-0001',
      convertedAt: new Date('2026-12-04T12:00:00Z'),
      convertedBy: 'manager_1',
      updatedAt: new Date('2026-12-04T12:00:00Z'),
      updatedBy: 'manager_1'
    }));
  });
});
