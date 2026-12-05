import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';

const projectId = 'wellwith-os-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: '127.0.0.1', port: Number(process.env.FIRESTORE_EMULATOR_PORT ?? 8080) }
  });
});
after(async () => { await testEnv?.cleanup(); });

function leadPayload(uid, leadNo) {
  return {
    leadNo, name: 'New Customer', mobile: '9876543211', alternateMobile: '', email: '',
    address: '', city: '', state: 'Karnataka', pincode: '', postOffice: '',
    customerType: 'retail', interest: '', source: 'WhatsApp', stage: 'new', priority: 'normal',
    assignedTo: '', assignedToUid: uid, followUpDate: '', estimatedValue: 0, notes: '',
    customerId: '', lostReason: '', campaignId: '', campaignCode: '', campaignName: '',
    utmSource: '', utmMedium: '', utmCampaign: '', utmContent: '', utmTerm: '',
    createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid
  };
}

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', 'root_admin'), { role: 'super_admin', status: 'active' });
    await setDoc(doc(db, 'users', 'manager_1'), { role: 'manager', status: 'active' });
    await setDoc(doc(db, 'invoiceSequences', 'crm_leads_permanent'), {
      series: 'crm_leads', financialYear: 'PERMANENT', lastNumber: 3,
      createdBy: 'root_admin', updatedBy: 'root_admin'
    });
    await setDoc(doc(db, 'leads', 'lead_1'), {
      leadNo: 'LD-000003', name: 'Test Customer', mobile: '9876543210',
      assignedToUid: 'manager_1', assignedTo: 'Manager', stage: 'new', priority: 'normal',
      source: 'WhatsApp', customerType: 'retail', estimatedValue: 0,
      createdBy: 'manager_1', updatedBy: 'manager_1',
      createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-01T00:00:00Z')
    });
  });
});

describe('Super Admin CRM lead renumbering rules', () => {
  it('allows Super Admin to change only the lead number and migration audit fields', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(), 'invoiceSequences', 'crm_leads_permanent'), {
        renumbering: true,
        leadNumberMigration: { migrationId: 'lead-renumber-test', status: 'running', processed: 0, total: 1 }
      });
    });
    const db = testEnv.authenticatedContext('root_admin').firestore();
    await assertSucceeds(updateDoc(doc(db, 'leads', 'lead_1'), {
      leadNo: 'LD-000001', leadNoBeforeRenumbering: 'LD-000003',
      leadNoRenumberedAt: serverTimestamp(), leadNoRenumberedBy: 'root_admin',
      leadNoMigrationId: 'lead-renumber-test'
    }));
  });

  it('rejects lead renumbering by a Manager', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(), 'invoiceSequences', 'crm_leads_permanent'), {
        renumbering: true,
        leadNumberMigration: { migrationId: 'lead-renumber-test', status: 'running', processed: 0, total: 1 }
      });
    });
    const db = testEnv.authenticatedContext('manager_1').firestore();
    await assertFails(updateDoc(doc(db, 'leads', 'lead_1'), {
      leadNo: 'LD-000001', leadNoBeforeRenumbering: 'LD-000003',
      leadNoRenumberedAt: serverTimestamp(), leadNoRenumberedBy: 'manager_1',
      leadNoMigrationId: 'lead-renumber-test'
    }));
  });

  it('allows Super Admin to acquire the migration lock', async () => {
    const db = testEnv.authenticatedContext('root_admin').firestore();
    await assertSucceeds(updateDoc(doc(db, 'invoiceSequences', 'crm_leads_permanent'), {
      renumbering: true,
      leadNumberMigration: { migrationId: 'lead-renumber-test', status: 'running', processed: 0, total: 1 },
      updatedAt: serverTimestamp(), updatedBy: 'root_admin'
    }));
  });

  it('rejects numeric LD lead creation while the migration lock is active', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(), 'invoiceSequences', 'crm_leads_permanent'), { renumbering: true });
    });
    const db = testEnv.authenticatedContext('root_admin').firestore();
    await assertFails(setDoc(doc(db, 'leads', 'lead_2'), leadPayload('root_admin', 'LD-000004')));
  });

  it('allows Super Admin to complete the migration and reset the counter to the migrated count', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(), 'invoiceSequences', 'crm_leads_permanent'), {
        renumbering: true,
        leadNumberMigration: { migrationId: 'lead-renumber-test', status: 'running', processed: 1, total: 1 }
      });
    });
    const db = testEnv.authenticatedContext('root_admin').firestore();
    await assertSucceeds(updateDoc(doc(db, 'invoiceSequences', 'crm_leads_permanent'), {
      lastNumber: 1, renumbering: false,
      leadNumberMigration: { migrationId: 'lead-renumber-test', status: 'completed', processed: 1, total: 1 },
      updatedAt: serverTimestamp(), updatedBy: 'root_admin'
    }));
  });
});
