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
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: '127.0.0.1', port: 8080 }
  });
});
after(async () => { await testEnv?.cleanup(); });

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'users', 'owner_1'), { role: 'owner', status: 'active' });
  });
});

function leadPayload(uid, leadNo) {
  return {
    leadNo, name: 'Test Customer', mobile: '9876543210', alternateMobile: '',
    email: '', address: '', city: '', state: 'Karnataka', pincode: '',
    postOffice: '', customerType: 'retail', interest: '', source: 'WhatsApp',
    stage: 'new', priority: 'normal', assignedTo: '', assignedToUid: uid,
    followUpDate: '', estimatedValue: 0, notes: '', customerId: '',
    lostReason: '', campaignId: '', campaignCode: '', campaignName: '',
    utmSource: '', utmMedium: '', utmCampaign: '', utmContent: '', utmTerm: '',
    createdAt: serverTimestamp(), createdBy: uid,
    updatedAt: serverTimestamp(), updatedBy: uid
  };
}

function initialSequence(uid) {
  return {
    series: 'crm_leads', financialYear: 'PERMANENT', lastNumber: 0,
    lastLeadId: '', createdAt: serverTimestamp(), createdBy: uid,
    updatedAt: serverTimestamp(), updatedBy: uid
  };
}

describe('Permanent CRM lead numbering', () => {
  it('allows an active cashier to create a POS-originated follow-up lead assigned to themselves', async () => {
    const uid = 'cashier_1';
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'users', uid), { role: 'cashier', status: 'active' });
    });
    const db = testEnv.authenticatedContext(uid).firestore();
    const payload = { ...leadPayload(uid, 'POS-INV-2026-000001'), source: 'POS Store', customerId: 'mobile_9876543210', estimatedValue: 305 };
    await assertSucceeds(setDoc(doc(db, 'leads', 'pos_mobile_9876543210'), payload));
  });

  it('rejects POS follow-up lead creation when assigned to another staff member', async () => {
    const uid = 'cashier_1';
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'users', uid), { role: 'cashier', status: 'active' });
    });
    const db = testEnv.authenticatedContext(uid).firestore();
    const payload = { ...leadPayload(uid, 'POS-INV-2026-000001'), source: 'POS Store', assignedToUid: 'telecaller_1' };
    await assertFails(setDoc(doc(db, 'leads', 'pos_mobile_9876543210'), payload));
  });

  it('allows cashier to create an ordinary new lead in the approved default queue, not assign arbitrary staff or create converted leads',async()=>{
    const uid='cashier_1';
    await testEnv.withSecurityRulesDisabled(async ctx=>{const db=ctx.firestore();await setDoc(doc(db,'users',uid),{role:'cashier',status:'active'});});
    const db=testEnv.authenticatedContext(uid).firestore(),seq=doc(db,'invoiceSequences','crm_leads_permanent');
    await assertSucceeds(setDoc(seq,initialSequence(uid)));
    await assertSucceeds(updateDoc(seq,{lastNumber:1,updatedAt:serverTimestamp(),updatedBy:uid}));
    await assertSucceeds(setDoc(doc(db,'leads','cashier_manual'),leadPayload(uid,'LD-000001')));
    await assertFails(setDoc(doc(db,'leads','other_assignee'),{...leadPayload(uid,'LD-000002'),assignedToUid:'someone_else'}));
    await assertFails(setDoc(doc(db,'leads','forged_conversion'),{...leadPayload(uid,'LD-000003'),stage:'converted'}));
  });

  it('allows sequence initialization, number allocation, and first lead creation in the application workflow', async () => {
    const uid = 'owner_1';
    const db = testEnv.authenticatedContext(uid).firestore();
    const leadRef = doc(db, 'leads', 'lead_000001');
    const sequenceRef = doc(db, 'invoiceSequences', 'crm_leads_permanent');

    // CrmLeads.svelte initializes the counter at zero in its own transaction.
    await assertSucceeds(setDoc(sequenceRef, initialSequence(uid)));
    // Number allocation is a separate transaction. Gaps are intentionally
    // possible if a later lead write fails; duplicate numbers are not.
    await assertSucceeds(updateDoc(sequenceRef, {
      lastNumber: 1, updatedAt: serverTimestamp(), updatedBy: uid
    }));
    await assertSucceeds(setDoc(leadRef, leadPayload(uid, 'LD-000001')));
  });

  it('rejects counter updates that attempt to alter protected lead-linkage fields', async () => {
    const uid = 'owner_1';
    const db = testEnv.authenticatedContext(uid).firestore();
    const sequenceRef = doc(db, 'invoiceSequences', 'crm_leads_permanent');
    await assertSucceeds(setDoc(sequenceRef, initialSequence(uid)));
    await assertFails(updateDoc(sequenceRef, {
      lastNumber: 1, lastLeadId: 'orphan_lead', lastLeadNo: 'LD-000001',
      updatedAt: serverTimestamp(), updatedBy: uid
    }));
  });

  it('rejects numeric lead creation when the sequence is missing or locked for renumbering', async () => {
    const uid = 'owner_1';
    const db = testEnv.authenticatedContext(uid).firestore();
    await assertFails(setDoc(doc(db, 'leads', 'missing_sequence_lead'), leadPayload(uid, 'LD-000001')));

    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'invoiceSequences', 'crm_leads_permanent'), {
        ...initialSequence(uid), lastNumber: 4, renumbering: true
      });
    });
    await assertFails(setDoc(doc(db, 'leads', 'locked_sequence_lead'), leadPayload(uid, 'LD-000005')));
  });
});
