// Run after building functions with firebase emulators:exec --only auth,firestore --project demo-invoice 'node functions/test/correctInvoice.transport.mjs'
import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
const projectId = 'demo-invoice';
assert.equal(process.env.GCLOUD_PROJECT, projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
const app = initializeApp({ projectId }),
  db = getFirestore(app),
  auth = getAuth(app);
// Serve the actual onCall HTTP handler on loopback, isolated from unrelated background triggers.
import express from 'express';
import { manageInvoicePeriod } from '../lib/sales/manageInvoicePeriod.js';
import { correctInvoice, returnCorrectedInvoice } from '../lib/sales/correctInvoice.js';
const server = express()
  .use(express.json())
  .all('/demo-invoice/asia-south1/correctInvoice', correctInvoice)
  .all('/demo-invoice/asia-south1/returnCorrectedInvoice', returnCorrectedInvoice)
  .all('/demo-invoice/asia-south1/manageInvoicePeriod', manageInvoicePeriod)
  .listen(5001, '127.0.0.1');
try {
  async function token(uid, role) {
    await auth.createUser({ uid, email: uid + '@example.test', password: 'synthetic-password' });
    await db.doc('users/' + uid).set({ role, status: 'active' });
    return login(uid);
  }
  async function login(uid) {
    const custom = await auth.createCustomToken(uid);
    const r = await fetch(
      'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: custom, returnSecureToken: true }),
      },
    );
    const { idToken } = await r.json();
    assert.ok(r.ok && idToken);
    return idToken;
  }
  let endpoint = 'correctInvoice';
  async function call(data, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = await fetch('http://127.0.0.1:5001/' + projectId + '/asia-south1/' + endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ data }),
    });
    return { ok: r.ok, body: await r.json() };
  }
  function deny(r, code) {
    assert.equal(r.ok, false);
    assert.equal(r.body.error?.status, code);
  }
  const get = async (path) => (await db.doc(path).get()).data();
  const put = (path, data) => db.doc(path).set(data);
  const t = await token('manager_test', 'manager'),
    c = await token('cashier_test', 'cashier');
  async function ok(payload, bearer = t) {
    const r = await call(payload, bearer);
    assert.ok(r.ok, JSON.stringify(r.body.error));
    return r.body.result;
  }
  const invoiceNo = 'INV-2026-27/000031',
    saleId = 'sale_test',
    mobile = '9876543210',
    ref = 'sales/' + saleId;
  const base = { action: 'review', saleId, invoiceNo };
  const product = {
    sku: 'TEA',
    name: 'Tea fixture',
    retailPrice: 50,
    onlinePrice: 50,
    purchaseCost: 10,
    status: 'active',
    gstRate: 5,
  };
  const sale = {
    invoiceNo,
    invoiceSequenceId: 'store_2026',
    invoiceSequenceNumber: 31,
    status: 'completed',
    saleDate: '2026-06-22',
    channel: 'store',
    paymentMode: 'Credit',
    dueDate: '2026-10-01',
    paidAmount: 0,
    paymentStatus: 'unpaid',
    total: 100,
    balanceDue: 100,
    netBalanceDue: 100,
    subtotal: 100,
    customerName: 'Original Customer',
    customerMobile: mobile,
    customerId: null,
    createdAt: Timestamp.now(),
    gstSnapshot: {
      sellerStateCode: '29',
      placeOfSupplyStateCode: '29',
      calculation: 'inclusive',
      grossValue: 100,
      totalTax: 4.76,
    },
    items: [
      {
        productId: 'tea',
        productName: 'Tea fixture',
        sku: 'TEA',
        quantity: 2,
        unitPrice: 50,
        stockQuantity: 2,
        saleUnit: 'pack',
        lineTotal: 100,
        gstRate: 5,
      },
    ],
  };
  const seed = async () => {
    await put(ref, sale);
    for (const [key, qty] of [
      ['tea', 8],
      ['coffee', 10],
    ]) {
      await put('products/' + key, {
        ...product,
        name: key === 'tea' ? product.name : 'Coffee fixture',
        sku: key.toUpperCase(),
      });
      for (const table of ['inventoryBatches', 'posStockBatches'])
        await put(table + '/' + key, {
          productId: key,
          status: 'active',
          remainingQty: qty,
          quantityReceived: 10,
          expiryDate: '2099-01-01',
          batchNo: key,
        });
    }
    await put('inventoryMovements/start', {
      productId: 'tea',
      batchId: 'tea',
      type: 'sales_out',
      sourceType: 'pos_sale',
      sourceId: saleId,
      referenceNo: invoiceNo,
      quantity: 2,
    });
  };
  await seed();
  deny(await call(base), 'UNAUTHENTICATED');
  deny(await call(base, c), 'PERMISSION_DENIED');
  deny(await call(base, t), 'FAILED_PRECONDITION');
  const now = new Date(Date.now() + 19800000).toISOString().slice(0, 7);
  endpoint = 'manageInvoicePeriod';
  const owner = await token('period_owner', 'owner'),
    admin = await token('period_admin', 'super_admin');
  const reviewMonth = { action: 'review', period: now };
  for (const who of [t, c, admin]) deny(await call(reviewMonth, who), 'PERMISSION_DENIED');
  deny(await call(reviewMonth), 'UNAUTHENTICATED');
  assert.equal((await ok(reviewMonth, owner)).open, false);
  const opening = {
    action: 'open',
    version: 'absent',
    period: now,
    taxOpen: true,
    accountingOpen: true,
    stock: false,
    cod: false,
    reason: 'Synthetic finance verification',
  };
  deny(await call({ ...opening, taxOpen: false }, owner), 'FAILED_PRECONDITION');
  deny(await call({ ...opening, period: '2020-01' }, owner), 'FAILED_PRECONDITION');
  deny(await call({ ...opening, period: '2099-12' }, owner), 'FAILED_PRECONDITION');
  const opened = await ok(opening, owner);
  assert.equal((await ok(opening, owner)).replayed, true);
  const active = await ok(reviewMonth, owner);
  assert.ok(active.open && !active.stock && !active.cod);
  deny(await call({ ...opening, stock: true }, owner), 'ABORTED');
  const closed = await ok({ ...opening, version: active.version, action: 'close' }, owner);
  assert.equal((await ok(reviewMonth, owner)).open, false);
  const record = await get('invoiceCorrectionPeriodHistory/' + closed.auditId);
  assert.equal(record.before.auditId, opened.auditId);
  assert.equal(record.actor, 'period_owner');
  assert.equal(record.after.status, 'closed');
  for (const period of new Set(['2026-06', now])) {
    const { version } = await ok({ ...reviewMonth, period }, owner);
    await ok({ ...opening, period, version, stock: true, cod: true, historical: true }, owner);
  }
  endpoint = 'correctInvoice';
  deny(await call(base, t), 'FAILED_PRECONDITION');
  await put('invoiceCorrectionRelease/current', { enabled: true });
  assert.equal((await ok(base)).stockEnabled, false);
  await put('invoiceCorrectionRelease/current', {
    enabled: true,
    adjustedReturnsReady: true,
    booksReady: true,
  });
  const year = Number(now.slice(0, 4)) - (Number(now.slice(5, 7)) < 4 ? 1 : 0);
  const fiscal = String(year).slice(-2) + String(year + 1).slice(-2);
  await put('correctedReturnSeries/' + fiscal, { fiscal, approved: true, last: 0 });
  console.log('Owner period audit, open, close, replay and role assertions passed.');
  if(!process.env.RETURN_TEST&&now==='2026-12'){
    // Exact one-time historical defect, synthetic data; no actual identifiers.
    const xId='duplicate_ex_fixture',xNo='EX-2026-27/000514',xRef='sales/'+xId;
    const issued=Timestamp.fromMillis(Date.parse('2026-12-27T14:44:00.000Z'));
    const tax={calculation:'inclusive',placeOfSupplyStateCode:'29',taxType:'cgst_sgst',taxableValue:714.29,cgst:17.86,sgst:17.85,igst:0,totalTax:35.71,grossValue:750};
    const row={productId:'synthetic_pulp',sku:'pulp',productName:'Synthetic pulp',quantity:1,stockQuantity:1,saleUnit:'pack',unitPrice:750,lineTotal:750,lineType:'sale',isFree:false,gstRate:5,costSnapshot:{unitCost:400,lineCost:400,source:'product_master_at_sale'},gstSnapshot:tax};
    const xSale={invoiceNo:xNo,invoiceSequenceId:'exhibition_2026_27',invoiceSequenceNumber:514,channel:'exhibition',transactionChannel:'exhibition',exhibitionId:'synthetic_event',status:'completed',paymentMode:'UPI',paymentStatus:'paid',total:750,subtotal:750,paidAmount:750,balanceDue:0,customerStateCode:'29',saleDate:'2026-12-27',invoiceIssueDate:'2026-12-27',createdAt:issued,invoiceIssuedAt:issued,items:[row,structuredClone(row)],gstSnapshot:{...tax,version:1,sellerStateCode:'29',taxableValue:1428.58,cgst:35.72,sgst:35.70,totalTax:71.42,capturedAt:issued}};
    const mv={type:'sales_out',channel:'exhibition',sourceType:'pos_sale',sourceId:xId,referenceNo:xNo,sourceDocumentNo:xNo,productId:'synthetic_pulp',batchId:'synthetic_duplicate_lot',batchNo:'272',quantity:1,movementDate:'2026-12-27',createdAt:issued};
    const lot={productId:'synthetic_pulp',batchNo:'272',warehouseId:'exhibition',warehouseType:'exhibition',remainingQty:6,status:'active',lastMovementId:'synthetic_duplicate_movement'};
    await put(xRef,xSale);await put('inventoryMovements/synthetic_duplicate_movement',mv);for(const name of ['inventoryBatches','posStockBatches'])await put(name+'/synthetic_duplicate_lot',lot);
    const xReview={action:'duplicateReview',saleId:xId,invoiceNo:xNo};
    deny(await call(xReview,t),'PERMISSION_DENIED');deny(await call(xReview,c),'PERMISSION_DENIED');
    const pre=await ok(xReview,admin);assert.ok(pre.readOnly);assert.equal(pre.newTax,35.71);assert.equal(pre.oldTax,71.42);assert.equal(pre.stockChange,0);assert.equal(pre.beforeQty,2);assert.equal(pre.afterQty,1);
    assert.deepEqual(await get(xRef),xSale);
    await put('inventoryMovements/other_duplicate_fixture',{...mv});deny(await call(xReview,admin),'FAILED_PRECONDITION');await db.doc('inventoryMovements/other_duplicate_fixture').delete();
    await put('whatsappInvoiceOutbox/'+xId,{saleId:xId});deny(await call(xReview,admin),'FAILED_PRECONDITION');await db.doc('whatsappInvoiceOutbox/'+xId).delete();
    const reviewExact=await ok(xReview,admin);
    const xSave={...xReview,action:'duplicateSave',version:reviewExact.version,proof:reviewExact.proof,periodAuditId:reviewExact.periodAuditId,reason:'Synthetic confirmed one bottle sale',ownerAuthorized:true,neverDistributedConfirmed:true};
    deny(await call({...xSave,neverDistributedConfirmed:false},admin),'INVALID_ARGUMENT');deny(await call({...xSave,proof:'0'.repeat(64)},admin),'FAILED_PRECONDITION');
    const result=await Promise.all([ok(xSave,admin),ok(xSave,admin)]);assert.deepEqual(result[0],result[1]);
    const corrected=await get(xRef);assert.equal(corrected.items.length,1);assert.equal(corrected.gstSnapshot.taxableValue,714.29);assert.equal(corrected.gstSnapshot.totalTax,35.71);
    for(const key of ['invoiceNo','invoiceIssueDate','invoiceIssuedAt','saleDate','total','subtotal','paidAmount','paymentMode','paymentStatus','balanceDue','exhibitionId','createdAt','invoiceSequenceNumber'])assert.deepEqual(corrected[key],xSale[key]);
    const proofAudit=await get('salesEditHistory/'+result[0].receiptId);assert.equal(proofAudit.before.items.length,2);assert.equal(proofAudit.after.items.length,1);assert.deepEqual(proofAudit.stockMovementIds,[]);assert.deepEqual(proofAudit.retainedOriginalStockMovementIds,['synthetic_duplicate_movement']);
    assert.deepEqual(await get('inventoryMovements/synthetic_duplicate_movement'),mv);for(const name of ['inventoryBatches','posStockBatches'])assert.deepEqual(await get(name+'/synthetic_duplicate_lot'),lot);
    deny(await call({...xSave,reason:'Different confirmation reason'},admin),'FAILED_PRECONDITION');
    for(const path of [xRef,'inventoryMovements/synthetic_duplicate_movement','inventoryBatches/synthetic_duplicate_lot','posStockBatches/synthetic_duplicate_lot','salesEditHistory/'+result[0].receiptId,'invoiceCorrectionReceipts/'+result[0].receiptId])await db.doc(path).delete();
    console.log('Exact duplicated paid invoice line: role, no-issuance, stock proof, GST, stale/replay and no stock/payment changes passed.');
  }

  // Narrow date-only flow: paid electronic Store invoice, immutable issue/tender/stock retained.
  // On the first day of a month there is deliberately no earlier same-month date to choose.
  if (!process.env.RETURN_TEST) {
    const day = new Date(Date.now()+19800000).toISOString().slice(0,10);
    const dateId='date_fixture', dateNumber='INV-DATE-FIXTURE', dateRef='sales/'+dateId;
    const dateBase={action:'dateReview',saleId:dateId,invoiceNo:dateNumber};
    const issued=Timestamp.now();
    const dateSale={...sale,invoiceNo:dateNumber,saleDate:day,invoiceIssueDate:day,invoiceIssuedAt:issued,
      createdAt:issued,channel:'store',transactionChannel:'store',paymentMode:'UPI',paymentStatus:'paid',
      paidAmount:100,balanceDue:0,netBalanceDue:0,dueDate:''};
    await put(dateRef,dateSale);
    const movement={productId:'tea',batchId:'tea',type:'sales_out',sourceType:'pos_sale',sourceId:dateId,
      referenceNo:dateNumber,movementDate:day,quantity:2,createdAt:issued};
    await put('inventoryMovements/date_original',movement);
    const review=await ok(dateBase,owner);
    assert.equal(review.saleDate,day);assert.equal(review.issueDate,day);
    deny(await call(dateBase,t),'PERMISSION_DENIED');
    deny(await call(dateBase,admin),'PERMISSION_DENIED');
    deny(await call(dateBase,c),'PERMISSION_DENIED');
    deny(await call(dateBase),'UNAUTHENTICATED');
    for(const guard of [{taxLocked:true},{gstFiledAt:issued},{eWayBillNo:'locked'},{sourceOrderId:'linked'},{paymentMode:'Cash'},
      {paymentBreakdown:[]},{cashierShiftId:'closed_fixture'},{lastEditHistoryId:'prior_edit'}]){
      if(guard.cashierShiftId)await put('cashierShifts/closed_fixture',{status:'reviewed'});
      await put(dateRef,{...dateSale,...guard});deny(await call(dateBase,owner),'FAILED_PRECONDITION');
    }
    await put(dateRef,dateSale);
    for(const [path,data] of [['whatsappInvoiceOutbox/'+dateId,{saleId:dateId}],['journalEntries/date_link',{saleId:dateId}],
      ['customerReceipts/date_link',{saleId:dateId}],['salesReturns/date_link',{saleId:dateId}],
      ['journalEntries/date_reference',{reference:dateNumber}],['journalEntries/date_source',{sourceId:dateId}],
      ['customerReceipts/legacy_invoice',{invoiceNo:dateNumber}],['sales/date_duplicate',dateSale]]){
      await put(path,data);deny(await call(dateBase,owner),'FAILED_PRECONDITION');await db.doc(path).delete();
    }
    const disabledRelease={enabled:false,adjustedReturnsReady:false,booksReady:false};
    await put('invoiceCorrectionRelease/current',disabledRelease);
    assert.equal((await ok(dateBase,owner)).saleDate,day);
    deny(await call(base,t),'FAILED_PRECONDITION');
    const datePeriod=db.doc('invoiceCorrectionPeriods/'+now);await datePeriod.update({taxOpen:false});
    deny(await call(dateBase,owner),'FAILED_PRECONDITION');await datePeriod.update({taxOpen:true});
    const reviewAfter=(await ok(dateBase,owner)),v=reviewAfter.version;
    const gateBefore=await get('invoiceCorrectionPeriods/'+now);
    await datePeriod.update({auditId:'0'.repeat(64)});
    deny(await call(dateBase,owner),'FAILED_PRECONDITION');
    await datePeriod.update({auditId:gateBefore.auditId});
    const priorDay=new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
    const requested={...dateBase,action:'dateSave',version:v,originalSaleDate:day,saleDate:priorDay,periodAuditId:reviewAfter.periodAuditId,reason:'Synthetic actual date correction',actualSaleConfirmed:true,ownerAuthorized:true};
    deny(await call({...requested,actualSaleConfirmed:false},owner),'INVALID_ARGUMENT');
    deny(await call({...requested,ownerAuthorized:false},owner),'INVALID_ARGUMENT');
    deny(await call(requested,admin),'PERMISSION_DENIED');
    deny(await call({...requested,originalSaleDate:priorDay},owner),'FAILED_PRECONDITION');
    deny(await call({...requested,periodAuditId:'0'.repeat(64)},owner),'FAILED_PRECONDITION');
    deny(await call({...requested,paidAmount:1},owner),'INVALID_ARGUMENT');
    deny(await call({...requested,saleDate:day},owner),'FAILED_PRECONDITION');
    deny(await call({...requested,saleDate:'2020-01-01'},owner),'FAILED_PRECONDITION');
    deny(await call({...requested,version:'0'.repeat(64)},owner),'FAILED_PRECONDITION');
    const beforeStock=await get('inventoryBatches/tea'),beforeMirror=await get('posStockBatches/tea');
    if(priorDay.slice(0,7)===now){
      const first=await ok(requested,owner);
      assert.deepEqual(await ok(requested,owner),first);
      const after=await get(dateRef);
      for(const field of ['invoiceIssueDate','invoiceIssuedAt','createdAt','paidAmount','balanceDue','total','paymentMode','items','gstSnapshot','invoiceSequenceNumber'])
        assert.deepEqual(after[field],dateSale[field]);
      assert.equal(after.saleDate,priorDay);assert.equal(after.saleDateBackdated,true);
      const audit=await get('salesEditHistory/'+first.receiptId);
      assert.equal(audit.before.saleDate,day);assert.equal(audit.after.saleDate,priorDay);
      assert.equal(audit.correctionType,'actual_sale_date_only');
      assert.equal(audit.ownerApprovalId,first.receiptId);
      const one=await get('invoiceDateCorrectionApprovals/'+first.receiptId);
      assert.equal(one.ownerUid,'period_owner');assert.equal(one.consumed,true);
      assert.equal(one.originalSaleDate,day);assert.equal(one.correctedSaleDate,priorDay);
      assert.equal(one.periodAuditId,reviewAfter.periodAuditId);
      assert.deepEqual(await get('invoiceCorrectionRelease/current'),disabledRelease);
      deny(await call(base,t),'FAILED_PRECONDITION');assert.equal(audit.actualSaleConfirmed,true);
      assert.deepEqual(audit.retainedOriginalStockMovementIds,['date_original']);assert.deepEqual(audit.stockMovementIds,[]);
      assert.deepEqual(await get('inventoryMovements/date_original'),movement);
      assert.deepEqual(await get('inventoryBatches/tea'),beforeStock);assert.deepEqual(await get('posStockBatches/tea'),beforeMirror);
      assert.equal((await db.collection('customerReceipts').where('saleId','==',dateId).get()).size,0);
      assert.equal((await db.collection('inventoryMovements').where('sourceId','==',dateId).get()).size,1);
      deny(await call({...requested,reason:'Different request after committed'},owner),'FAILED_PRECONDITION');
      deny(await call(dateBase,owner),'FAILED_PRECONDITION');
      await db.doc('invoiceDateCorrectionApprovals/'+first.receiptId).delete();await db.doc('salesEditHistory/'+first.receiptId).delete();await db.doc('invoiceCorrectionReceipts/'+first.receiptId).delete();
    }else deny(await call(requested,owner),'FAILED_PRECONDITION');
    await db.doc(dateRef).delete();await db.doc('inventoryMovements/date_original').delete();
    await put('invoiceCorrectionRelease/current',{enabled:true,adjustedReturnsReady:true,booksReady:true});
    console.log('Owner-only scoped date transport: global gate closed; audit and exact approval, retained issue/payment/movement, retry and locks passed.');
  }
  const line = { productId: 'tea', quantity: 1, saleUnit: 'pack', paise: 4200, free: false };
  const edit = {
    ...base,
    action: 'save',
    version: (await ok(base)).version,
    name: 'Updated Customer',
    mobile,
    alternate: '',
    reason: 'Correct synthetic transaction',
    paymentMode: 'Credit',
    dueDate: sale.dueDate,
    lines: [line, { ...line, productId: 'coffee', quantity: 2, paise: 3000 }],
  };
  for (const field of ['saleDate', 'invoiceSequenceNumber', 'paidAmount', 'gstSnapshot', 'customerId'])
    deny(await call({ ...edit, [field]: 1 }, t), 'INVALID_ARGUMENT');
  deny(await call({ ...edit, invoiceNo: 'OTHER' }, t), 'FAILED_PRECONDITION');
  deny(await call(edit, c), 'PERMISSION_DENIED');
  deny(await call({ ...edit, lines: [{ ...line, quantity: 11 }] }, t), 'FAILED_PRECONDITION');
  for (const [path, data] of [
    ['whatsappInvoiceOutbox/' + saleId, { status: 'sent' }],
    ['whatsappInvoiceSendAttempts/uncertain', { saleId, status: 'uncertain' }],
    ['whatsappInvoiceOutbox/resend_1', { saleId, status: 'queued' }],
    ['journalEntries/posting', { reference: invoiceNo, status: 'posted' }],
    ['inventoryMovements/unknown', { sourceId: saleId, type: 'unknown' }],
  ]) {
    await put(path, data);
    deny(await call(edit, t), 'FAILED_PRECONDITION');
    await db.doc(path).delete();
  }
  const control = db.doc('invoiceCorrectionPeriods/2026-06');
  for (const field of ['taxOpen', 'accountingOpen', 'returnsReconciled']) {
    await control.update({ [field]: false });
    deny(await call(edit, t), 'FAILED_PRECONDITION');
    await control.update({ [field]: true });
  }
  const status = { ...base, action: 'status', version: edit.version };
  assert.equal((await ok(status)).saved, false);
  const secondSession = await login('manager_test');
  const second = (await ok(base, secondSession)).version;
  const [a, b] = await Promise.all([ok(edit), ok({ ...edit, version: second }, secondSession)]);
  assert.deepEqual(a, b);
  assert.deepEqual(await ok(status, secondSession), a);
  deny(await call(status, c), 'PERMISSION_DENIED');
  await db.doc('users/manager_test').update({ status: 'inactive' });
  deny(await call(edit, secondSession), 'PERMISSION_DENIED');
  await db.doc('users/manager_test').update({ status: 'active' });
  deny(await call({ ...edit, name: 'Late edit' }, t), 'FAILED_PRECONDITION');
  const updated = await get(ref);
  assert.equal(updated.invoiceNo, invoiceNo);
  assert.equal(updated.invoiceSequenceNumber, 31);
  assert.equal(updated.saleDate, sale.saleDate);
  assert.equal(updated.customerName, edit.name);
  assert.equal(updated.balanceDue, 102);
  assert.equal(updated.netBalanceDue, 102);
  assert.equal(updated.total, 102);
  assert.equal(updated.gstSnapshot.totalTax, 4.86);
  for (const table of ['inventoryBatches', 'posStockBatches']) {
    assert.equal((await get(table + '/tea')).remainingQty, 9);
    assert.equal((await get(table + '/coffee')).remainingQty, 8);
  }
  for (const [table, n] of Object.entries({
    sales: 1,
    invoiceCorrectionReceipts: 1,
    salesEditHistory: 1,
    inventoryMovements: 3,
    customerReceipts: 0,
    journalEntries: 0,
  }))
    assert.equal((await db.collection(table).get()).size, n);
  if (process.env.RETURN_TEST === '1') {
    endpoint = 'returnCorrectedInvoice';
    await (
      await import('./correctedReturns.mjs')
    ).run({ base, ok, deny, get, put, call, c, t, ref, db, updated, token });
  } else {
    const revert = {
      ...edit,
      version: (await ok(base)).version,
      lines: [{ ...line, quantity: 2, paise: 5000 }],
    };
    await ok(revert);
    assert.equal((await get('inventoryBatches/tea')).remainingQty, 8);
    assert.equal((await get('inventoryBatches/coffee')).remainingQty, 10);
    for (const table of ['customerReceipts', 'journalEntries', 'salesReturns', 'customerCreditNotes']) {
      const evidence = db.doc(table + '/evidence');
      await evidence.set({ saleId });
      deny(await call({ ...edit, version: (await ok(base)).version }, t), 'FAILED_PRECONDITION');
      await evidence.delete();
    }
    await put(ref, { ...sale, stockFulfilmentStatus: 'shortage_pending' });
    await ok({ ...edit, version: (await ok(base)).version, lines: revert.lines, mobile: '9876543211' });
    assert.equal((await get(ref)).stockFulfilmentStatus, 'shortage_pending');
    assert.equal((await get(ref)).customerMobile, '9876543211');
    assert.equal((await get('inventoryBatches/tea')).remainingQty, 8);
    for (const guard of [
      { taxLocked: true },
      { lastReceiptId: 'r' },
      { stockShortageLines: [{}] },
      { lastSalesReturnId: 'r' },
      { sourceOrderId: 'o' },
      { paymentStatus: 'paid', paidAmount: 100, paymentMode: 'Cash' },
    ]) {
      await put(ref, { ...sale, ...guard });
      deny(await call({ ...edit, version: (await ok(base)).version }, t), 'FAILED_PRECONDITION');
    }
    const contact = { ...edit, version: (await ok(base)).version, paymentMode: 'Cash', lines: revert.lines };
    await ok(contact);
    assert.equal((await get(ref)).paidAmount, 100);
    assert.deepEqual((await get(ref)).gstSnapshot, sale.gstSnapshot);
    await put('customers/customer', {
      mobile,
      mobileNormalized: mobile,
      name: edit.name,
      status: 'active',
      totalOrders: 3,
    });
    await put('leads/linked', { customerId: 'customer', mobile, latestInvoiceNo: invoiceNo });
    await put(ref, { ...sale, customerId: 'customer', sourceLeadId: 'linked' });
    const linked = { ...edit, version: (await ok(base)).version, lines: revert.lines };
    deny(await call({ ...linked, mobile: '9876543211' }, t), 'FAILED_PRECONDITION');
    deny(await call({ ...linked, name: 'Conflicting identity' }, t), 'FAILED_PRECONDITION');
    await ok(linked);
    assert.equal((await get(ref)).sourceLeadId, 'linked');
    assert.equal((await get(ref)).customerId, 'customer');
    await put(ref, { ...sale, customerId: 'customer', channel: 'online' });
    await put('dispatchOrders/' + saleId, { saleId, status: 'pending', invoiceNo, codAmount: 0 });
    const cod = {
      ...edit,
      version: (await ok(base)).version,
      paymentMode: 'COD',
      dueDate: '',
      lines: revert.lines,
    };
    await control.update({ codReceivableVerified: false });
    deny(await call(cod, t), 'FAILED_PRECONDITION');
    await control.update({ codReceivableVerified: true });
    await ok(cod);
    assert.equal((await get(ref)).paymentMode, 'COD');
    assert.equal((await get('dispatchOrders/' + saleId)).codAmount, 100);
    assert.equal((await get('customers/customer')).totalOrders, 3);
    await ok({ ...cod, version: (await ok(base)).version, paymentMode: 'Credit', dueDate: sale.dueDate });
    assert.equal((await get('dispatchOrders/' + saleId)).codAmount, 0);
    assert.equal((await db.collection('customerReceipts').get()).size, 0);
    console.log('Transport, identity, GST, replay, payment, stock and lock assertions passed.');
    if (process.env.INVOICE_BROWSER === '1') {
      await db.doc('dispatchOrders/' + saleId).delete();
      await db.doc('customers/customer').delete();
      await seed();
      await import('./correctInvoice.browser.mjs');
    }
  }
} finally {
  server.close();
  await db.terminate();
}
