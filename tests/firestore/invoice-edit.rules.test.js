import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, runTransaction, setDoc, Timestamp } from 'firebase/firestore';

const projectId = 'wellwith-os-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
let testEnv;
const createdAt = Timestamp.fromMillis(1_780_000_000_000);
const updatedAt = Timestamp.fromMillis(1_780_000_100_000);
const nextUpdatedAt = Timestamp.fromMillis(1_780_000_200_000);
const invoiceNo = 'INV-2026-27/000031';

const originalSale = (paid = false, customerId = 'customer_1') => ({
  invoiceNo, invoiceSequenceId: 'store_2026_27', invoiceSequenceNumber: 31,
  channel: 'store', transactionChannel: 'store', status: 'completed',
  paymentMode: paid ? 'UPI' : 'Credit', paymentStatus: paid ? 'paid' : 'unpaid',
  paidAmount: paid ? 100 : 0, balanceDue: paid ? 0 : 100, netBalanceDue: paid ? 0 : 100,
  dueDate: paid ? '' : '2026-12-31', customerId,
  customerName: 'Original Customer', customerMobile: '9876543210',
  customerAlternateMobile: '', customerAddress: 'Original address',
  customerState: 'Karnataka', customerStateCode: '29', customerGstin: '',
  items: [{ productId: 'product_1', sku: 'P-1', productName: 'Product One', quantity: 2, stockQuantity: 2, saleUnit: 'pack', unitPrice: 50, masterUnitPrice: 50, gstRate: 5, lineTotal: 100 }],
  subtotal: 100, total: 100,
  gstSnapshot: { version: 1, calculation: 'inclusive', placeOfSupplyStateCode: '29', taxableValue: 95.24, cgst: 2.38, sgst: 2.38, igst: 0, totalTax: 4.76, grossValue: 100 },
  saleDate: '2026-12-06', createdAt, createdBy: 'cashier_test',
  updatedAt, updatedBy: 'cashier_test', lastEditHistoryId: ''
});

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
    await setDoc(doc(db, 'users', 'manager_test'), { role: 'manager', status: 'active' });
    await setDoc(doc(db, 'users', 'cashier_test'), { role: 'cashier', status: 'active' });
    await setDoc(doc(db, 'sales', 'sale_test'), originalSale(false));
    await setDoc(doc(db, 'inventoryBatches', 'batch_1'), {
      productId: 'product_1', productName: 'Product One', sku: 'P-1',
      batchNo: 'B-001', quantityReceived: 10, remainingQty: 8,
      status: 'active', expiryDate: '2099-12-31', receivedDate: '2026-01-01',
      initialMovementId: 'purchase_1', lastMovementId: 'sale_out_1',
      lastSaleId: 'sale_test', updatedBy: 'cashier_test'
    });
    await setDoc(doc(db, 'posStockBatches', 'batch_1'), {
      productId: 'product_1', productName: 'Product One', sku: 'P-1',
      batchNo: 'B-001', remainingQty: 8, status: 'active',
      lastMovementId: 'sale_out_1', lastSaleId: 'sale_test'
    });
    await setDoc(doc(db, 'inventoryMovements', 'sale_out_1'), {
      type: 'sales_out', batchId: 'batch_1', productId: 'product_1',
      quantity: 2, referenceNo: invoiceNo, sourceType: 'pos_sale',
      sourceId: 'sale_test', createdBy: 'cashier_test'
    });
  });
});

async function editInvoice(db, { actor = 'manager_test', paid = false, stockDelta = 1, includeAudit = true, paidMetadataOnly = false, changeInvoiceNo = false, staleVersion = false, changePaymentMode = false, changePaidAmount = false, customerLinking = false, linkCustomerId = 'customer_1', changeSalesChannel = false } = {}) {
  const saleRef = doc(db, 'sales', 'sale_test');
  const auditRef = doc(db, 'salesEditHistory', 'edit_1');
  const inventoryRef = doc(db, 'inventoryBatches', 'batch_1');
  const posRef = doc(db, 'posStockBatches', 'batch_1');
  const movementRef = doc(db, 'inventoryMovements', 'edit_movement_1');
  const revisedQuantity = paidMetadataOnly ? 2 : stockDelta < 0 ? 3 : 1;
  const revisedTotal = paidMetadataOnly ? 100 : 90;
  const revisedUnitPrice = revisedTotal / revisedQuantity;
  const revisedItems = [{ productId: 'product_1', sku: 'P-1', productName: 'Product One', quantity: revisedQuantity, stockQuantity: revisedQuantity, saleUnit: 'pack', unitPrice: revisedUnitPrice, masterUnitPrice: revisedUnitPrice, gstRate: 5, lineTotal: revisedTotal }];
  return runTransaction(db, async tx => {
    const [saleSnap, inventorySnap, posSnap] = await Promise.all([
      tx.get(saleRef), tx.get(inventoryRef), tx.get(posRef)
    ]);
    const current = saleSnap.data();
    const before = {
      invoiceNo: current.invoiceNo, createdBy: current.createdBy,
      channel: current.channel, total: current.total, items: current.items,
      customerId: current.customerId ?? null,
      lastEditHistoryId: current.lastEditHistoryId ?? '', updatedAt: staleVersion ? createdAt : current.updatedAt,
      sourceLeadId: current.sourceLeadId ?? '', acquisitionSource: current.acquisitionSource ?? ''
    };
    const after = {
      channel: changeSalesChannel ? 'online' : 'store', transactionChannel: changeSalesChannel ? 'online' : 'store',
      customerName: 'Corrected Customer', customerMobile: '9876543210',
      customerAlternateMobile: '', customerAddress: 'Corrected address',
      customerState: 'Karnataka', customerStateCode: '29', customerGstin: '',
      customerType: 'retail', customerId: customerLinking ? linkCustomerId : current.customerId ?? null,
      items: revisedItems, subtotal: revisedTotal, total: revisedTotal,
      paymentMode: changePaymentMode ? 'Cash' : paid ? 'UPI' : 'Credit',
      ...(changePaidAmount ? { paidAmount: 50 } : {}),
      gstSnapshot: paidMetadataOnly ? current.gstSnapshot : { version: 1, calculation: 'inclusive', placeOfSupplyStateCode: '29', taxableValue: 85.71, cgst: 2.14, sgst: 2.15, igst: 0, totalTax: 4.29, grossValue: 90 },
      ...(changeInvoiceNo ? { invoiceNo: 'INV-2026-27/999999' } : {}),
      dueDate: paid ? '' : '2026-12-31',
      shippingAddress: '', shippingCity: '', shippingState: '', shippingPincode: '', shippingPostOffice: '',
      exhibitionId: '', exhibitionName: '', exhibitionVenue: '', exhibitionCity: '',
      exhibitionState: '', exhibitionPincode: '', exhibitionStartDate: '', exhibitionEndDate: ''
    };
    const stockMovementIds = stockDelta === 0 ? [] : [movementRef.id];
    if (includeAudit) {
      tx.set(auditRef, {
        saleId: 'sale_test', invoiceNo, reason: 'Correct wrong invoice quantity',
        before, after: { ...after, lastEditHistoryId: auditRef.id },
        stockMovementIds, createdBy: actor
      });
    }
    tx.update(saleRef, {
      ...after,
      ...(paid ? {} : { balanceDue: revisedTotal, netBalanceDue: revisedTotal, paymentStatus: 'unpaid' }),
      lastEditHistoryId: auditRef.id, updatedAt: nextUpdatedAt, updatedBy: actor
    });
    if (stockDelta !== 0) {
      const nextQty = Number(inventorySnap.data().remainingQty) + stockDelta;
      const movementType = 'physical_count_adjustment';
      tx.set(movementRef, {
        type: movementType, channel: 'store', batchId: 'batch_1',
        productId: 'product_1', productName: 'Product One', sku: 'P-1',
        batchNo: 'B-001', quantity: Math.abs(stockDelta),
        stockDirection: stockDelta > 0 ? 'in' : 'out',
        movementDate: '2026-12-06', referenceNo: invoiceNo,
        sourceType: 'pos_invoice_edit', sourceId: 'sale_test',
        sourceDocumentNo: invoiceNo, editHistoryId: auditRef.id,
        note: 'Invoice correction', createdAt: nextUpdatedAt, createdBy: actor
      });
      tx.update(inventoryRef, {
        remainingQty: nextQty, status: nextQty <= 0 ? 'depleted' : 'active',
        lastMovementId: movementRef.id, lastSaleId: 'sale_test',
        updatedAt: nextUpdatedAt, updatedBy: actor
      });
      tx.update(posRef, {
        remainingQty: nextQty, status: nextQty <= 0 ? 'depleted' : 'active',
        lastMovementId: movementRef.id, lastSaleId: 'sale_test', updatedAt: nextUpdatedAt
      });
    }
  });
}

describe('Full POS invoice editing rules', () => {
  it('rejects direct client writes for a manager to correct an unpaid invoice with matching audit and stock restoration atomically', async () => {
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { stockDelta: 1 }));
  });

  it('rejects direct client writes for an audited additional stock deduction for an increased quantity', async () => {
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { stockDelta: -1 }));
  });

  it('rejects invoice edits without the append-only correction audit', async () => {
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { stockDelta: 1, includeAudit: false }));
  });

  it('rejects a cashier attempting to use the management-only invoice edit path', async () => {
    const db = testEnv.authenticatedContext('cashier_test').firestore();
    await assertFails(editInvoice(db, { actor:'cashier_test',stockDelta:0 }));
    await assertFails(getDoc(doc(db,'salesEditHistory','edit_1')));
  });

  it('rejects direct client writes for customer and delivery metadata corrections on a paid invoice without changing payment or tax evidence', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'sales', 'sale_test'), originalSale(true));
    });
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { paid: true, stockDelta: 0, paidMetadataOnly: true }));
  });
  it('blocks payment-method and paid-amount changes without a receipt/refund adjustment', async () => {
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { paid: true, stockDelta: 0, paidMetadataOnly: true, changePaymentMode: true }));
    await assertFails(editInvoice(db, { paid: true, stockDelta: 0, paidMetadataOnly: true, changePaidAmount: true }));
  });


  it('rejects an edit based on a stale invoice version', async () => {
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { stockDelta: 0, staleVersion: true }));
  });

  it('rejects direct client writes for a sales-channel correction while preserving the original invoice number and sequence', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'invoiceSequences', 'store_2026_27'), { lastNumber: 31 });
    });
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { stockDelta: 0, changeSalesChannel: true }));
    const updated = await getDoc(doc(db, 'sales', 'sale_test'));
    const sequence = await getDoc(doc(db, 'invoiceSequences', 'store_2026_27'));
    assert.equal(updated.data()?.channel, 'store');
    assert.equal(updated.data()?.transactionChannel, 'store');
    assert.equal(updated.data()?.invoiceNo, invoiceNo);
    assert.equal(updated.data()?.invoiceSequenceNumber, 31);
    assert.equal(sequence.data()?.lastNumber, 31);
  });

  async function transferStore({actor='manager_test',extra={},counter=true,forged='',paid=false,original={}}={}) {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'sales', 'sale_test'), {...originalSale(paid),...original});
      await setDoc(doc(db, 'invoiceSequences', 'exhibition_2026_27'), {
        series: 'exhibition', financialYear: '2026-27', lastNumber: 4,
        lastInvoiceNo: 'EX-2026-27/000004', lastSaleId: 'previous_sale'
      });
    });
    const db = testEnv.authenticatedContext(actor).firestore();
    return runTransaction(db, async tx => {
      const saleRef = doc(db, 'sales', 'sale_test');
      const sequenceRef = doc(db, 'invoiceSequences', 'exhibition_2026_27');
      const auditRef = doc(collection(db, 'salesEditHistory'));
      const [saleSnap, sequenceSnap] = await Promise.all([tx.get(saleRef), tx.get(sequenceRef)]);
      const current = saleSnap.data();
      const nextNumber = Number(sequenceSnap.data().lastNumber) + 1;
      const nextInvoiceNo = forged || 'EX-2026-27/' + String(nextNumber).padStart(6, '0');
      const after = {
        channel: 'exhibition', transactionChannel: 'exhibition',
        invoiceNo: nextInvoiceNo, invoiceSequenceId: 'exhibition_2026_27',
        invoiceSequenceNumber: nextNumber,
        exhibitionId: 'event_1', exhibitionName: 'Test Exhibition',
        exhibitionVenue: 'Test Venue', exhibitionCity: 'Mysuru',
        exhibitionState: 'Karnataka', exhibitionPincode: '570001',
        exhibitionStartDate: '2026-12-01', exhibitionEndDate: '2026-12-10'
      };
      tx.set(auditRef, {
        saleId: 'sale_test', invoiceNo: current.invoiceNo,
        transferType: 'store_to_exhibition',
        reason: 'Corrected Store channel to Exhibition',
        before: {
          invoiceNo: current.invoiceNo, customerId: current.customerId ?? null,
          lastEditHistoryId: current.lastEditHistoryId ?? '',
          updatedAt: current.updatedAt ?? current.createdAt ?? null
        },
        after: {
          ...after, total: current.total, items: current.items,
          customerId: current.customerId ?? null, lastEditHistoryId: auditRef.id
        },
        stockMovementIds: [], createdAt: nextUpdatedAt, createdBy: actor
      });
      tx.update(saleRef, {
        ...after, ...extra, lastEditHistoryId: auditRef.id,
        updatedAt: nextUpdatedAt, updatedBy: actor
      });
      if (counter) tx.update(sequenceRef, {
        lastNumber: nextNumber, lastInvoiceNo: nextInvoiceNo,
        lastSaleId: 'sale_test', updatedAt: nextUpdatedAt, updatedBy: actor
      });
    });
  }
  it('preserves management Store to Exhibition transfer with paired counter and audit',async()=>{
    await assertSucceeds(transferStore());
    const db=testEnv.authenticatedContext('manager_test').firestore();
    const updated = await getDoc(doc(db, 'sales', 'sale_test'));
    const sequence = await getDoc(doc(db, 'invoiceSequences', 'exhibition_2026_27'));
    assert.equal(updated.data()?.channel, 'exhibition');
    assert.equal(updated.data()?.invoiceNo, 'EX-2026-27/000005');
    assert.equal(updated.data()?.invoiceSequenceNumber, 5);
    assert.equal(sequence.data()?.lastNumber, 5);
  });


  it('preserves the prior cashier transfer write boundary without granting corrections',async()=>{
    await assertSucceeds(transferStore({actor:'cashier_test'}));
  });
  it('preserves paid transfer evidence and rejects locked or delivered originals',async()=>{
    await assertSucceeds(transferStore({paid:true}));
    const db=testEnv.authenticatedContext('manager_test').firestore();
    const updated=(await getDoc(doc(db,'sales','sale_test'))).data();
    assert.equal(updated.paidAmount,100);
    assert.equal(updated.paymentMode,'UPI');
    await assertFails(transferStore({original:{taxLocked:true}}));
    await testEnv.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),'whatsappInvoiceOutbox','sale_test'),{status:'sent'}));
    await assertFails(transferStore());
  });
  it('rejects bypass via transfer plus contact, price, date, or payment changes',async()=>{
    for(const extra of [{customerName:'Changed'},{total:90},{saleDate:'2026-11-01'},{paymentMode:'COD'}])
      await assertFails(transferStore({extra}));
  });
  it('rejects an unpaired sequence and a forged number',async()=>{
    await assertFails(transferStore({counter:false}));
    await assertFails(transferStore({forged:'EX-2026-27/000099'}));
  });
  it('rejects unpaired audit, correction movements, receipt and period forgery',async()=>{
    const db=testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(setDoc(doc(db,'salesEditHistory','fake'),{transferType:'store_to_exhibition',saleId:'sale_test',invoiceNo,createdBy:'manager_test',before:{},after:{},reason:'Fake transfer'}));
    await assertFails(setDoc(doc(db,'inventoryMovements','fake'),{type:'physical_count_adjustment',sourceType:'pos_invoice_edit'}));
    for(const table of ['invoiceCorrectionPeriods','invoiceCorrectionReceipts'])
      await assertFails(setDoc(doc(db,table,'fake'),{status:'open'}));
  });
  it('never allows an invoice edit to change the issued invoice number', async () => {
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { stockDelta: 0, changeInvoiceNo: true }));
  });
  it('rejects direct client writes for an unpaid walk-in invoice to link once to an existing Customer Master record', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'sales', 'sale_test'), originalSale(false, null));
      await setDoc(doc(db, 'customers', 'customer_1'), {
        name: 'Corrected Customer', mobile: '9876543210', mobileNormalized: '9876543210',
        type: 'retail', status: 'active', acquisitionChannel: 'online', totalOrders: 4
      });
    });
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { stockDelta: 0, customerLinking: true, linkCustomerId: 'customer_1' }));
  });

  it('does not allow reassigning an invoice already linked to a Customer Master record', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'customers', 'customer_2'), {
        name: 'Different Customer', mobile: '9123456780', mobileNormalized: '9123456780',
        type: 'retail', status: 'active'
      });
    });
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { stockDelta: 0, customerLinking: true, linkCustomerId: 'customer_2' }));
  });

  it('does not allow a paid walk-in invoice to be linked to a different Customer Master record', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'sales', 'sale_test'), originalSale(true, null));
      await setDoc(doc(db, 'customers', 'customer_1'), {
        name: 'Corrected Customer', mobile: '9876543210', mobileNormalized: '9876543210',
        type: 'retail', status: 'active'
      });
    });
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { paid: true, stockDelta: 0, paidMetadataOnly: true, customerLinking: true, linkCustomerId: 'customer_1' }));
  });

  it('rejects direct client writes for an online delivery correction only when the dispatch update is linked to the same invoice audit', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'sales', 'sale_test'), {
        ...originalSale(false), channel: 'online', transactionChannel: 'online',
        shippingAddress: 'Old Road', shippingCity: 'Bengaluru', shippingState: 'Karnataka',
        shippingPincode: '560001', shippingPostOffice: 'Bengaluru GPO'
      });
      await setDoc(doc(db, 'dispatchOrders', 'sale_test'), {
        saleId: 'sale_test', invoiceNo, status: 'pending',
        recipientName: 'Original Customer', recipientMobile: '9876543210',
        addressLine: 'Old Road', city: 'Bengaluru', state: 'Karnataka',
        pincode: '560001', postOffice: 'Bengaluru GPO', codAmount: 0,
        updatedAt
      });
    });
    const db = testEnv.authenticatedContext('manager_test').firestore();
    const saleRef = doc(db, 'sales', 'sale_test');
    const dispatchRef = doc(db, 'dispatchOrders', 'sale_test');
    const auditRef = doc(db, 'salesEditHistory', 'edit_dispatch');
    await assertFails(runTransaction(db, async tx => {
      const [saleSnap, dispatchSnap] = await Promise.all([tx.get(saleRef), tx.get(dispatchRef)]);
      const current = saleSnap.data();
      const dispatch = dispatchSnap.data();
      const nextSale = {
        channel: 'online', transactionChannel: 'online', customerId: current.customerId ?? null,
        customerName: 'Corrected Recipient', customerMobile: '9876543210',
        customerAddress: 'New Road, Bengaluru, Karnataka, 560002',
        customerState: 'Karnataka', customerStateCode: '29',
        customerAlternateMobile: '', customerGstin: '', customerType: 'online',
        shippingAddress: 'New Road', shippingCity: 'Bengaluru', shippingState: 'Karnataka',
        shippingPincode: '560002', shippingPostOffice: 'Bengaluru GPO',
        shippingPostOfficeType: 'Head Office', shippingPostOfficeDeliveryStatus: 'Delivery',
        shippingPostOfficeCircle: 'Karnataka', shippingPostOfficeRegion: 'Bengaluru',
        shippingPostOfficeDivision: 'Bengaluru',
        total: current.total, subtotal: current.subtotal, items: current.items,
        gstSnapshot: current.gstSnapshot, paymentMode: current.paymentMode,
        dueDate: current.dueDate, balanceDue: current.balanceDue,
        netBalanceDue: current.netBalanceDue, paymentStatus: current.paymentStatus
      };
      const before = {
        invoiceNo: current.invoiceNo, createdBy: current.createdBy, customerId: current.customerId ?? null,
        channel: current.channel, total: current.total, items: current.items,
        lastEditHistoryId: current.lastEditHistoryId ?? '', updatedAt: current.updatedAt,
        sourceLeadId: current.sourceLeadId ?? '', acquisitionSource: current.acquisitionSource ?? ''
      };
      tx.set(auditRef, {
        saleId: 'sale_test', invoiceNo, reason: 'Correct delivery address',
        before, after: { ...nextSale, lastEditHistoryId: auditRef.id },
        stockMovementIds: [],
        dispatchChange: {
          dispatchOrderId: 'sale_test',
          before: { status: dispatch.status },
          after: { status: dispatch.status }
        },
        createdAt: nextUpdatedAt, createdBy: 'manager_test'
      });
      tx.update(saleRef, {
        ...nextSale, lastEditHistoryId: auditRef.id,
        updatedAt: nextUpdatedAt, updatedBy: 'manager_test'
      });
      tx.update(dispatchRef, {
        recipientName: 'Corrected Recipient', recipientMobile: '9876543210',
        addressLine: 'New Road', city: 'Bengaluru', state: 'Karnataka',
        pincode: '560002', postOffice: 'Bengaluru GPO',
        postOfficeType: 'Head Office', postOfficeDeliveryStatus: 'Delivery',
        postOfficeCircle: 'Karnataka', postOfficeRegion: 'Bengaluru',
        postOfficeDivision: 'Bengaluru', codAmount: 0,
        lastInvoiceEditHistoryId: auditRef.id,
        updatedAt: nextUpdatedAt, updatedBy: 'manager_test'
      });
    }));
  });

  it('rejects financial line changes on a paid invoice', async () => {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'sales', 'sale_test'), originalSale(true));
    });
    const db = testEnv.authenticatedContext('manager_test').firestore();
    await assertFails(editInvoice(db, { paid: true, stockDelta: 0 }));
  });
});

it('requires server returns for adjusted stock and deficits',async()=>{
 const db=testEnv.authenticatedContext('manager_test').firestore();
 const credit={handoverFromShiftId:null,saleId:'sale_test',saleReturnId:'r',batchId:'batch_1',quantity:1,totalAmount:50,createdBy:'manager_test',createdAt};
 await assertSucceeds(setDoc(doc(db,'customerCreditNotes','ordinary'),credit));
 for(const patch of [{adjustedStock:true},{stockShortageLines:[{quantity:1}]}]){
 await testEnv.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),'sales','sale_test'),{...originalSale(),...patch}));
 await assertFails(setDoc(doc(db,'customerCreditNotes','blocked'),credit));
 }
});
