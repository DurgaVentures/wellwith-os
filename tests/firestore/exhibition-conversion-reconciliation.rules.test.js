import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, getDoc } from 'firebase/firestore';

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
    await setDoc(doc(db, 'users', 'cashier_1'), { role: 'cashier', status: 'active' });
    await setDoc(doc(db, 'customers', 'customer_1'), { name: 'Exhibition Customer', mobile: '9876543210', mobileNormalized: '9876543210', status: 'active', acquisitionChannel: 'exhibition' });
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


describe('Exhibition stock reconciliation before closure', () => {
  async function seedActiveEvent() {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'exhibitionEvents', 'event_close_test'), {
        eventName: 'Test Exhibition', venue: 'Test Venue', city: 'Mysore',
        startDate: '2026-12-16', endDate: '2026-12-20', status: 'active',
        createdBy: 'root_admin', updatedBy: 'root_admin'
      });
    });
  }

  it('denies direct exhibition creation and daily-target writes while preserving event reads', async () => {
    await seedActiveEvent();
    const db=testEnv.authenticatedContext('manager_1').firestore();
    await assertSucceeds(getDoc(doc(db,'exhibitionEvents','event_close_test')));
    await assertFails(setDoc(doc(db,'exhibitionEvents','event_new'),{eventName:'Synthetic event',venue:'Synthetic venue',city:'Mysore',startDate:'2026-12-16',endDate:'2026-12-20',status:'active',createdBy:'manager_1',updatedBy:'manager_1'}));
    await assertFails(updateDoc(doc(db,'exhibitionEvents','event_close_test'),{dailySalesTarget:1000,updatedBy:'manager_1'}));
  });

  it('allows management to close an exhibition only with a completed stock-return reconciliation', async () => {
    await seedActiveEvent();
    const db = testEnv.authenticatedContext('manager_1').firestore();
    const now = new Date('2026-12-20T18:00:00Z');
    await assertSucceeds(updateDoc(doc(db, 'exhibitionEvents', 'event_close_test'), {
      status: 'closed',
      stockReconciliation: {
        status: 'completed', returnedToStore: true,
        lines: [{ productId: 'pulp', productName: 'Sea Buckthorn Pulp', sku: 'SBP', unit: 'bottle', remainingQty: 4 }],
        totalRemainingUnits: 4, completedAt: now, completedBy: 'manager_1'
      },
      closedAt: now, closedBy: 'manager_1', updatedAt: now, updatedBy: 'manager_1'
    }));
  });

  it('rejects closing an exhibition without stock reconciliation and return confirmation', async () => {
    await seedActiveEvent();
    const db = testEnv.authenticatedContext('manager_1').firestore();
    const now = new Date('2026-12-20T18:00:00Z');
    await assertFails(updateDoc(doc(db, 'exhibitionEvents', 'event_close_test'), {
      status: 'closed', closedAt: now, closedBy: 'manager_1',
      updatedAt: now, updatedBy: 'manager_1'
    }));
  });

  it('does not allow a cashier to close an exhibition even with a stock count', async () => {
    await seedActiveEvent();
    const db = testEnv.authenticatedContext('cashier_1').firestore();
    const now = new Date('2026-12-20T18:00:00Z');
    await assertFails(updateDoc(doc(db, 'exhibitionEvents', 'event_close_test'), {
      status: 'closed',
      stockReconciliation: {
        status: 'completed', returnedToStore: true,
        lines: [{ productId: 'pulp', productName: 'Sea Buckthorn Pulp', sku: 'SBP', unit: 'bottle', remainingQty: 4 }],
        totalRemainingUnits: 4, completedAt: now, completedBy: 'cashier_1'
      },
      closedAt: now, closedBy: 'cashier_1', updatedAt: now, updatedBy: 'cashier_1'
    }));
  });
});

describe('POS Exhibition invoice-backed lead creation', () => {
  it('allows POS to create a converted Exhibition lead only from a completed matching invoice', async () => {
    const invoiceNo = 'EX-20261208-0001';
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'sales', 'exhibition_sale_1'), {
        invoiceNo, channel: 'exhibition', status: 'completed', customerId: 'customer_1', total: 800,
        exhibitionId: 'event_1', exhibitionName: 'Mangalore Expo',
        exhibitionVenue: 'Forum Mall', exhibitionCity: 'Mangalore', createdBy: 'cashier_1'
      });
    });
    const db = testEnv.authenticatedContext('cashier_1').firestore();
    await assertSucceeds(setDoc(doc(db, 'leads', 'exh_event_customer_new'), {
      leadNo: 'EXH-20261208-0001', name: 'Exhibition Customer', mobile: '9876543210',
      assignedToUid: 'cashier_1', assignedTo: 'Cashier One', stage: 'converted',
      priority: 'normal', source: 'Exhibition', customerType: 'retail', estimatedValue: 800,
      customerId: 'customer_1', notes: 'Exhibition purchase.', followUpDate: '',
      exhibitionId: 'event_1', exhibitionName: 'Mangalore Expo',
      exhibitionVenue: 'Forum Mall', exhibitionCity: 'Mangalore',
      latestInvoiceNo: invoiceNo, latestSaleId: 'exhibition_sale_1', convertedInvoiceNos: [invoiceNo],
      convertedAt: new Date('2026-12-08T12:00:00Z'), convertedBy: 'cashier_1',
      createdAt: new Date('2026-12-08T12:00:00Z'), createdBy: 'cashier_1',
      updatedAt: new Date('2026-12-08T12:00:00Z'), updatedBy: 'cashier_1'
    }));
  });

  it('allows POS to convert an existing Exhibition lead after a completed invoice', async () => {
    const nextInvoice = 'EX-20261208-0002';
    await testEnv.withSecurityRulesDisabled(async ctx => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'leads', 'exh_repeat_customer'), {
        leadNo: 'EXH-20261207-0001', name: 'Exhibition Customer', mobile: '9876543210',
        assignedToUid: 'cashier_1', assignedTo: 'Cashier One', stage: 'follow_up', priority: 'normal',
        source: 'Exhibition', customerType: 'retail', estimatedValue: 0, customerId: 'customer_1',
        notes: 'Exhibition enquiry.', followUpDate: '', exhibitionId: 'event_1',
        exhibitionName: 'Mangalore Expo', exhibitionVenue: 'Forum Mall', exhibitionCity: 'Mangalore',
        convertedInvoiceNos: [],
        createdAt: new Date('2026-12-07T12:00:00Z'), createdBy: 'cashier_1',
        updatedAt: new Date('2026-12-07T12:00:00Z'), updatedBy: 'cashier_1'
      });
      await setDoc(doc(adminDb, 'sales', 'exhibition_sale_2'), {
        invoiceNo: nextInvoice, channel: 'exhibition', status: 'completed', customerId: 'customer_1', total: 500,
        exhibitionId: 'event_1', exhibitionName: 'Mangalore Expo',
        exhibitionVenue: 'Forum Mall', exhibitionCity: 'Mangalore', createdBy: 'cashier_1'
      });
    });
    const db = testEnv.authenticatedContext('cashier_1').firestore();
    await assertSucceeds(updateDoc(doc(db, 'leads', 'exh_repeat_customer'), {
      stage: 'converted', estimatedValue: 500, convertedInvoiceNos: [nextInvoice],
      latestInvoiceNo: nextInvoice, latestSaleId: 'exhibition_sale_2', convertedAt: new Date('2026-12-08T12:00:00Z'), convertedBy: 'cashier_1',
      updatedAt: new Date('2026-12-08T12:00:00Z'), updatedBy: 'cashier_1'
    }));
  });

  it('allows POS to append a repeat invoice to an already converted Exhibition lead', async () => {
    const oldInvoice = 'EX-20261207-0001';
    const nextInvoice = 'EX-20261208-0003';
    await testEnv.withSecurityRulesDisabled(async ctx => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'leads', 'exh_repeat_customer'), {
        leadNo: 'EXH-20261207-0001', name: 'Exhibition Customer', mobile: '9876543210',
        assignedToUid: 'cashier_1', assignedTo: 'Cashier One', stage: 'converted', priority: 'normal',
        source: 'Exhibition', customerType: 'retail', estimatedValue: 800, customerId: 'customer_1',
        notes: 'Exhibition purchase.', followUpDate: '', exhibitionId: 'event_1',
        exhibitionName: 'Mangalore Expo', exhibitionVenue: 'Forum Mall', exhibitionCity: 'Mangalore',
        latestInvoiceNo: oldInvoice, latestSaleId: 'exhibition_sale_old', convertedInvoiceNos: [oldInvoice],
        convertedAt: new Date('2026-12-07T12:00:00Z'), convertedBy: 'cashier_1',
        createdAt: new Date('2026-12-07T12:00:00Z'), createdBy: 'cashier_1',
        updatedAt: new Date('2026-12-07T12:00:00Z'), updatedBy: 'cashier_1'
      });
      await setDoc(doc(adminDb, 'sales', 'exhibition_sale_3'), {
        invoiceNo: nextInvoice, channel: 'exhibition', status: 'completed', customerId: 'customer_1', total: 500,
        exhibitionId: 'event_1', exhibitionName: 'Mangalore Expo',
        exhibitionVenue: 'Forum Mall', exhibitionCity: 'Mangalore', createdBy: 'cashier_1'
      });
    });
    const db = testEnv.authenticatedContext('cashier_1').firestore();
    await assertSucceeds(updateDoc(doc(db, 'leads', 'exh_repeat_customer'), {
      estimatedValue: 1300, convertedInvoiceNos: [oldInvoice, nextInvoice],
      latestInvoiceNo: nextInvoice, latestSaleId: 'exhibition_sale_3',
      updatedAt: new Date('2026-12-08T12:00:00Z'), updatedBy: 'cashier_1'
    }));
  });

  it('rejects an Exhibition lead marked converted without a matching POS invoice', async () => {
    const db = testEnv.authenticatedContext('root_admin').firestore();
    await assertFails(setDoc(doc(db, 'leads', 'exh_without_invoice'), {
      leadNo: 'EXH-20261208-0002', name: 'No Invoice Customer', mobile: '9000000000',
      assignedToUid: 'root_admin', assignedTo: 'Root Admin', stage: 'converted',
      priority: 'normal', source: 'Exhibition', customerType: 'retail', estimatedValue: 0,
      customerId: 'customer_1', notes: '', followUpDate: '',
      exhibitionId: 'event_1', exhibitionName: 'Mangalore Expo',
      exhibitionVenue: 'Forum Mall', exhibitionCity: 'Mangalore',
      latestInvoiceNo: 'EX-20261208-0002', latestSaleId: 'missing_sale', convertedInvoiceNos: ['EX-20261208-0002'],
      convertedAt: new Date('2026-12-08T12:00:00Z'), convertedBy: 'root_admin',
      createdAt: new Date('2026-12-08T12:00:00Z'), createdBy: 'root_admin',
      updatedAt: new Date('2026-12-08T12:00:00Z'), updatedBy: 'root_admin'
    }));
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
