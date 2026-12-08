import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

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
    await setDoc(doc(db, 'users', 'telecaller_1'), { role: 'telecaller', status: 'active' });
    await setDoc(doc(db, 'leads', 'lead_1'), {
      leadNo: 'LD-TEST-001', name: 'Test Customer', mobile: '9876543210',
      assignedToUid: 'telecaller_1', assignedTo: 'Telecaller One',
      stage: 'new', priority: 'normal', source: 'WhatsApp',
      customerType: 'retail', estimatedValue: 0, createdBy: 'manager_1',
      createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-01T00:00:00Z'),
      updatedBy: 'manager_1', followUpDate: '', callCount: 0
    });
  });
});

async function callBatch(db, { outcome = 'interested', nextFollowUpDate = '2026-12-04', stage = 'follow_up', includeActivity = true } = {}) {
  const batch = writeBatch(db);
  const activityRef = doc(db, 'leads', 'lead_1', 'activities', `activity_${outcome}`);
  if (includeActivity) batch.set(activityRef, {
    type: 'call', outcome, notes: 'Customer discussed product details.',
    nextFollowUpDate, completedFollowUpDate: '',
    createdBy: 'telecaller_1', createdByName: 'Telecaller One', createdAt: serverTimestamp()
  });
  batch.update(doc(db, 'leads', 'lead_1'), {
    stage, followUpDate: nextFollowUpDate, lastContactAt: serverTimestamp(),
    lastCallOutcome: outcome, lastCallActivityId: includeActivity ? activityRef.id : 'missing_activity',
    callCount: 1, updatedAt: serverTimestamp(), updatedBy: 'telecaller_1'
  });
  return batch.commit();
}

describe('CRM call activity transaction permissions', () => {
  it('allows an assigned telecaller to atomically log an interested call and schedule follow-up', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    await assertSucceeds(callBatch(db));
  });

  it('rejects changing lead stage and follow-up without a matching activity in the same batch', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    await assertFails(callBatch(db, { includeActivity: false }));
  });

  it('rejects a call outcome whose stage transition does not match the recorded outcome', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    await assertFails(callBatch(db, { stage: 'lost' }));
  });

  it('allows an assigned telecaller to complete an Exhibition post-sale follow-up without changing the lead stage', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'leads', 'exhibition_lead'), {
        leadNo:'POS-EX-001',name:'Exhibition Customer',mobile:'9876543210',
        assignedToUid:'telecaller_1',assignedTo:'Telecaller One',
        stage:'follow_up',priority:'normal',source:'POS Exhibition',
        customerType:'retail',estimatedValue:750,createdBy:'manager_1',
        createdAt:new Date('2026-12-01T00:00:00Z'),updatedAt:new Date('2026-12-01T00:00:00Z'),
        updatedBy:'manager_1',followUpDate:'',callCount:0
      });
    });
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    const batch = writeBatch(db);
    const activityRef = doc(db,'leads','exhibition_lead','activities','post_sale_complete');
    batch.set(activityRef,{
      type:'call',outcome:'answered',notes:'Customer confirmed product experience and received usage guidance.',
      nextFollowUpDate:'',completedFollowUpDate:'',postSaleFollowUpCompleted:true,
      createdBy:'telecaller_1',createdByName:'Telecaller One',createdAt:serverTimestamp()
    });
    batch.update(doc(db,'leads','exhibition_lead'),{
      stage:'follow_up',followUpDate:'',lastContactAt:serverTimestamp(),
      lastCallOutcome:'answered',lastCallActivityId:activityRef.id,callCount:1,
      postSaleFollowUpStatus:'completed',postSaleFollowUpCompletedAt:serverTimestamp(),
      postSaleFollowUpCompletedBy:'telecaller_1',updatedAt:serverTimestamp(),updatedBy:'telecaller_1'
    });
    await assertSucceeds(batch.commit());
  });

  it('rejects completing a post-sale follow-up on a non-Exhibition lead', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    const batch = writeBatch(db);
    const activityRef = doc(db,'leads','lead_1','activities','invalid_post_sale_complete');
    batch.set(activityRef,{
      type:'call',outcome:'answered',notes:'Attempted to complete a post-sale task.',
      nextFollowUpDate:'',completedFollowUpDate:'',postSaleFollowUpCompleted:true,
      createdBy:'telecaller_1',createdByName:'Telecaller One',createdAt:serverTimestamp()
    });
    batch.update(doc(db,'leads','lead_1'),{
      stage:'contacted',followUpDate:'',lastContactAt:serverTimestamp(),
      lastCallOutcome:'answered',lastCallActivityId:activityRef.id,callCount:1,
      postSaleFollowUpStatus:'completed',postSaleFollowUpCompletedAt:serverTimestamp(),
      postSaleFollowUpCompletedBy:'telecaller_1',updatedAt:serverTimestamp(),updatedBy:'telecaller_1'
    });
    await assertFails(batch.commit());
  });
});

describe('CRM lead conversion permissions', () => {
  it('rejects manual conversion even when a matching Customer Master record is written', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    const batch = writeBatch(db);
    const customerId = 'mobile_9876543210';
    batch.set(doc(db, 'customers', customerId), {
      name: 'Test Customer', mobile: '9876543210', mobileNormalized: '9876543210',
      status: 'active', acquisitionChannel: 'online', acquisitionSource: 'crm_lead:WhatsApp',
      linkedLeadIds: ['lead_1'], createdBy: 'telecaller_1', updatedBy: 'telecaller_1',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    batch.update(doc(db, 'leads', 'lead_1'), {
      stage: 'converted', customerId, convertedAt: serverTimestamp(), convertedBy: 'telecaller_1',
      updatedAt: serverTimestamp(), updatedBy: 'telecaller_1'
    });
    await assertFails(batch.commit());
  });

  it('allows conversion only when a completed POS invoice is linked to the lead', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    const invoiceNo = 'ONL-2026-27/000001';
    await testEnv.withSecurityRulesDisabled(async ctx => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'invoiceSequences', 'online_2026_27'), {
        series: 'online', financialYear: '2026-27', lastNumber: 0,
        lastInvoiceNo: '', lastSaleId: '', createdBy: 'telecaller_1', updatedBy: 'telecaller_1'
      });
    });
    const batch = writeBatch(db);
    batch.set(doc(db, 'sales', 'crm_lead_1'), {
      invoiceNo, invoiceSequenceId: 'online_2026_27', invoiceSequenceNumber: 1,
      channel: 'online', status: 'completed', createdBy: 'telecaller_1',
      sourceLeadId: 'lead_1', sourceLeadAssignedToUid: 'telecaller_1',
      sourceLeadAssignedToName: 'Telecaller One', customerId: 'mobile_9876543210'
    });
    const customerId = 'mobile_9876543210';
    batch.set(doc(db, 'customers', customerId), {
      name: 'Test Customer', mobile: '9876543210', mobileNormalized: '9876543210',
      status: 'active', acquisitionChannel: 'online', acquisitionSource: 'crm_lead:WhatsApp',
      linkedLeadIds: ['lead_1'], createdBy: 'telecaller_1', updatedBy: 'telecaller_1',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    batch.update(doc(db, 'leads', 'lead_1'), {
      stage: 'converted', customerId, convertedAt: serverTimestamp(), convertedBy: 'telecaller_1',
      convertedInvoiceNos: [invoiceNo], latestInvoiceNo: invoiceNo,
      updatedAt: serverTimestamp(), updatedBy: 'telecaller_1'
    });
    await assertSucceeds(batch.commit());
  });

  it('rejects conversion when the Customer Master mobile does not match the lead', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    const batch = writeBatch(db);
    const customerId = 'mobile_9000000000';
    batch.set(doc(db, 'customers', customerId), {
      name: 'Different Customer', mobile: '9000000000', mobileNormalized: '9000000000',
      status: 'active', createdBy: 'telecaller_1', updatedBy: 'telecaller_1',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    batch.update(doc(db, 'leads', 'lead_1'), {
      stage: 'converted', customerId, convertedAt: serverTimestamp(), convertedBy: 'telecaller_1',
      updatedAt: serverTimestamp(), updatedBy: 'telecaller_1'
    });
    await assertFails(batch.commit());
  });

  it('rejects a telecaller conversion without a Customer Master document in the same commit', async () => {
    const db = testEnv.authenticatedContext('telecaller_1').firestore();
    await assertFails((async () => {
      const { updateDoc } = await import('firebase/firestore');
      await updateDoc(doc(db, 'leads', 'lead_1'), {
        stage: 'converted', customerId: 'mobile_9876543210',
        convertedAt: serverTimestamp(), convertedBy: 'telecaller_1',
        updatedAt: serverTimestamp(), updatedBy: 'telecaller_1'
      });
    })());
  });
});
