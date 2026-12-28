import { createHash } from 'node:crypto';
import {
  FieldValue,
  Timestamp,
  getFirestore,
  type Firestore,
  type Transaction,
  type DocumentSnapshot,
  type DocumentData,
} from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import {duplicateInvoiceCorrection} from './duplicateInvoiceCorrection.js';
import {checkDeliveredDateEvidence,downloadDeliveredDatePdf,verifyArchiveBytes,type DeliveredDateEvidence} from '../whatsapp/deliveredInvoiceDateEvidence.js';

const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const version = (s: DocumentSnapshot) => hash([s.id, s.updateTime?.seconds, s.updateTime?.nanoseconds]);
const stamp = FieldValue.serverTimestamp;
const id = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-zA-Z0-9_-]{1,150}$/.test(s) && !/^__.*__$/.test(s);
function requireState(value: unknown, message: string): asserts value {
  if (!value) throw new HttpsError('failed-precondition', message);
}
function valid(value: unknown): asserts value {
  if (!value) throw new HttpsError('invalid-argument', 'Check the correction fields, quantities and reason.');
}
function exact(data: any, fields: string) {
  valid(
    data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      Object.keys(data).sort().join(' ') === fields.split(' ').sort().join(' '),
  );
}
const mobile = (s: string) => /^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(s)?.[1] ?? '';
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const scale = 100000000;
function units(n: number) {
  const u = Math.round(n * scale);
  requireState(
    Number.isSafeInteger(u) && u >= 0 && u / scale === n,
    'Stock precision requires inventory review.',
  );
  return u;
}
function money(n: number) {
  const u = Math.round(n * 100);
  requireState(
    Number.isSafeInteger(u) && u >= 0 && u / 100 === n,
    'Unexpected monetary precision. Review with accounts.',
  );
  return u;
}
type Line = { productId: string; quantity: number; saleUnit: 'piece' | 'pack'; paise: number; free: boolean };
function original(i: DocumentData): Line {
  return {
    productId: i.productId,
    quantity: i.quantity,
    saleUnit: i.saleUnit ?? 'pack',
    paise: money(i.unitPrice),
    free: i.isFree === true || i.lineType === 'free_item',
  };
}
function normalize(i: Line) {
  exact(i, 'productId quantity saleUnit paise free');
  valid(
    id(i.productId) &&
      Number.isSafeInteger(i.quantity) &&
      i.quantity > 0 &&
      i.quantity <= 100000 &&
      ['pack', 'piece'].includes(i.saleUnit) &&
      Number.isSafeInteger(i.paise) &&
      i.paise >= 0 &&
      i.paise <= 100000000 &&
      i.free === (i.paise === 0),
  );
  return { productId: i.productId, quantity: i.quantity, saleUnit: i.saleUnit, paise: i.paise, free: i.free };
}
function stock(items: DocumentData[]) {
  const result = new Map<string, number>();
  for (const i of items) {
    const n = units(i.stockQuantity ?? (i.saleUnit === 'piece' ? NaN : i.quantity));
    requireState(
      id(i.productId) && !result.has(i.productId) && n > 0,
      'Duplicate or incomplete stock lines require inventory review.',
    );
    result.set(i.productId, n);
  }
  return result;
}

// Keep existing allocations where possible. Release in reverse FEFO, take additional units in FEFO order.
async function planStock(
  db: Firestore,
  tx: Transaction,
  saleId: string,
  s: DocumentData,
  items: DocumentData[],
) {
  const before = stock(s.items),
    after = stock(items);
  const products = [...new Set([...before.keys(), ...after.keys()])];
  const changes: Array<{ batchId: string; b: DocumentData; delta: number; next: number }> = [];

  const movements = await tx.get(
    db.collection('inventoryMovements').where('sourceId', '==', saleId).limit(401),
  );
  requireState(movements.size <= 400, 'Long movement history requires inventory review.');
  const allocations = new Map<string, { product: string; qty: number }>();
  for (const snap of movements.docs) {
    const m = snap.data();
    const out = m.type === 'sales_out' && m.sourceType === 'pos_sale';
    const edit =
      m.type === 'physical_count_adjustment' &&
      m.sourceType === 'pos_invoice_edit' &&
      ['in', 'out'].includes(m.stockDirection);
    requireState(
      (out || edit) &&
        (!edit || id(m.editHistoryId)) &&
        !m.reversedAt &&
        !m.reversalOfMovementId &&
        m.referenceNo === s.invoiceNo &&
        id(m.batchId) &&
        id(m.productId) &&
        m.quantity > 0,
      'Unrecognized stock movement. Reconcile inventory first.',
    );
    if (edit) {
      const audit = (await tx.get(db.doc('salesEditHistory/' + m.editHistoryId))).data();
      requireState(
        audit?.saleId === saleId &&
          audit.invoiceNo === s.invoiceNo &&
          Array.isArray(audit.stockMovementIds) &&
          audit.stockMovementIds.includes(snap.id),
        'Stock adjustment has no matching audit.',
      );
    }
    const prior = allocations.get(m.batchId) ?? { product: m.productId, qty: 0 };
    requireState(prior.product === m.productId, 'Conflicting batch identity.');
    prior.qty += (edit && m.stockDirection === 'in' ? -1 : 1) * units(m.quantity);
    allocations.set(m.batchId, prior);
  }
  for (const a of allocations.values())
    requireState(
      a.qty >= 0 && (!a.qty || before.has(a.product)),
      'Unexpected reversal. Reconcile stock history.',
    );
  for (const product of products) {
    const old = before.get(product) ?? 0;
    let need = (after.get(product) ?? 0) - old;
    const prior = [...allocations].filter(([, a]) => a.product === product && a.qty);
    requireState(
      prior.reduce((sum, [, a]) => sum + a.qty, 0) === old,
      'Stock movements do not match original quantities.',
    );
    const rows = await tx.get(db.collection('inventoryBatches').where('productId', '==', product).limit(101));
    requireState(
      rows.size <= 100 && prior.every(([key]) => rows.docs.some((b) => b.id === key)),
      'Missing batch or too many batches. Review inventory.',
    );
    for (const [batchId] of prior) {
      const b = rows.docs.find((r) => r.id === batchId)!.data();
      const view = (await tx.get(db.doc('posStockBatches/' + batchId))).data();
      requireState(
        view &&
          ['productId', 'remainingQty', 'status', 'expiryDate', 'exhibitionId', 'lastMovementId'].every(
            (k) => b[k] === view[k],
          ) &&
          ['active', 'depleted'].includes(b.status) &&
          !b.reservedQty &&
          !view.reservedQty &&
          !b.locked &&
          !view.locked &&
          !b.exhibitionId &&
          units(b.remainingQty) <= units(b.quantityReceived),
        'Original stock allocation is locked or inconsistent.',
      );
    }
    if (!need) continue;
    const sorted = rows.docs.sort(
      (a, b) =>
        String(a.get('expiryDate') || '9999').localeCompare(b.get('expiryDate') || '9999') ||
        String(a.get('receivedDate') || '').localeCompare(b.get('receivedDate') || '') ||
        a.id.localeCompare(b.id),
    );
    if (need < 0) sorted.reverse();
    for (const row of sorted) {
      if (!need) break;
      const b = row.data(),
        held = allocations.get(row.id)?.qty ?? 0;
      if (need < 0 && !held) continue;
      if (
        need > 0 &&
        (b.status !== 'active' ||
          !b.remainingQty ||
          (b.expiryDate && b.expiryDate < today()) ||
          b.exhibitionId)
      )
        continue;
      const projected = (await tx.get(db.doc('posStockBatches/' + row.id))).data();
      requireState(
        projected &&
          ['productId', 'remainingQty', 'status', 'expiryDate', 'exhibitionId'].every(
            (k) => projected[k] === b[k],
          ) &&
          ['active', 'depleted'].includes(b.status) &&
          !b.reservedQty &&
          !projected.reservedQty &&
          !b.locked &&
          !projected.locked &&
          b.lastMovementId === projected.lastMovementId &&
          !b.exhibitionId &&
          (!b.expiryDate || b.expiryDate >= today()),
        'Batch is expired, reserved, or out of sync. Reconcile inventory.',
      );
      const current = units(b.remainingQty);
      const delta = need < 0 ? Math.min(-need, held) : -Math.min(current, need);
      const next = current + delta;
      requireState(delta<=0||(!Object.hasOwn(b,'openingStockClosedId')&&!Object.hasOwn(projected,'openingStockClosedId')), 'Original stock was closed during opening-stock cutover. Review a new receiving batch before restoring quantity.');
      requireState(next >= 0 && next <= units(b.quantityReceived), 'Batch capacity mismatch.');
      changes.push({ batchId: row.id, b, delta, next });
      need += delta;
    }
    requireState(!need, 'Insufficient eligible FEFO stock. Resolve the shortage first.');
  }
  requireState(changes.length <= 100, 'Split this inventory review with management.');
  return { changes, allocations };
}

async function financialLines(db: Firestore, tx: Transaction, s: DocumentData, lines: Line[]) {
  const gst = s.gstSnapshot,
    place = gst?.placeOfSupplyStateCode;
  requireState(
    gst?.calculation === 'inclusive' &&
      gst.sellerStateCode === '29' &&
      /^\d{2}$/.test(place) &&
      gst.grossValue === s.total &&
      s.items.every(
        (i: DocumentData) =>
          (i.saleUnit ?? 'pack') === 'pack' &&
          Number.isSafeInteger(i.quantity) &&
          i.quantity > 0 &&
          (i.stockQuantity ?? i.quantity) === i.quantity &&
          money(i.lineTotal) === money(i.unitPrice) * i.quantity,
      ) &&
      (!s.customerStateCode || s.customerStateCode === place) &&
      s.subtotal === s.total &&
      s.items.reduce((n: number, i: DocumentData) => n + money(i.unitPrice) * i.quantity, 0) ===
        money(s.total) &&
      !s.discount &&
      !s.discountAmount &&
      !s.shippingCharge &&
      !s.roundOff,
    'Tax snapshot, adjustments or totals require accounts review.',
  );
  const local = place === '29';
  const items: DocumentData[] = [];
  let gross = 0,
    tax = 0,
    central = 0;
  for (const i of lines) {
    const p = (await tx.get(db.doc('products/' + i.productId))).data();
    const prior = s.items.find((x: DocumentData) => x.productId === i.productId);
    requireState(
      p &&
        p.status === 'active' &&
        typeof p.name === 'string' &&
        typeof p.sku === 'string' &&
        Number.isFinite(p.purchaseCost) &&
        p.purchaseCost >= 0 &&
        Number.isFinite(p.gstRate) &&
        p.gstRate >= 0 &&
        p.gstRate <= 100 &&
        (!prior || prior.gstRate === p.gstRate),
      'Product unavailable or tax rate changed. Review the product master.',
    );
    requireState(
      i.saleUnit === 'pack' && (!prior || prior.saleUnit !== 'piece'),
      'Individual pieces require batch-level manual reconciliation.',
    );
    const amount = i.quantity * i.paise,
      taxable = Math.round(amount / (1 + p.gstRate / 100)),
      lineTax = amount - taxable,
      cgst = local ? Math.round(lineTax / 2) : 0;
    gross += amount;
    tax += lineTax;
    central += cgst;
    const cost = prior?.costSnapshot?.unitCost ?? p.purchaseCost;
    requireState(Number.isFinite(cost) && cost >= 0, 'Invalid historical cost.');
    const price = s.channel === 'online' ? p.onlinePrice : s.channel === 'b2b' ? p.b2bPrice : p.retailPrice;
    requireState(Number.isFinite(price) && price > 0, 'Check channel pricing in Product Master.');
    items.push({
      productId: i.productId,
      productName: p.name,
      sku: p.sku,
      category: p.category ?? 'General',
      subcategory: p.subcategory ?? '',
      hsn: p.hsnCode ?? p.hsn ?? '',
      saleUnit: 'pack',
      quantity: i.quantity,
      unit: p.unit ?? 'pcs',
      piecesPerPack: null,
      stockQuantity: i.quantity,
      unitPrice: i.paise / 100,
      masterUnitPrice: prior?.masterUnitPrice ?? price,
      lineTotal: amount / 100,
      lineType: i.free ? 'free_item' : 'sale',
      isFree: i.free,
      gstRate: p.gstRate,
      costSnapshot: {
        unitCost: cost,
        lineCost: Math.round(cost * i.quantity * 100) / 100,
        source: prior?.costSnapshot?.source ?? 'product_master_at_correction',
      },
      gstSnapshot: {
        calculation: 'inclusive',
        placeOfSupplyStateCode: place,
        taxType: p.gstRate ? (local ? 'cgst_sgst' : 'igst') : 'none',
        taxableValue: taxable / 100,
        cgst: cgst / 100,
        sgst: local ? (lineTax - cgst) / 100 : 0,
        igst: local ? 0 : lineTax / 100,
        totalTax: lineTax / 100,
        grossValue: amount / 100,
      },
    });
  }
  requireState(gross > 0 && Number.isSafeInteger(gross), 'An unpaid bill needs a positive total.');
  return {
    items,
    total: gross / 100,
    subtotal: gross / 100,
    balanceDue: gross / 100,
    netBalanceDue: gross / 100,
    gstSnapshot: {
      version: 1,
      calculation: 'inclusive',
      sellerStateCode: '29',
      placeOfSupplyStateCode: place,
      taxType: tax ? (local ? 'cgst_sgst' : 'igst') : 'none',
      taxableValue: (gross - tax) / 100,
      cgst: central / 100,
      sgst: local ? (tax - central) / 100 : 0,
      igst: local ? 0 : tax / 100,
      totalTax: tax / 100,
      grossValue: gross / 100,
      capturedAt: stamp(),
    },
  };
}

// No authoritative cross-module close calendar exists in this revision.
// This independent, server-only release gate defaults closed. Never create controls here.
async function nextCredit(db: Firestore, tx: Transaction) {
  const day = today(),
    year = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
  const fiscal = String(year).slice(-2) + String(year + 1).slice(-2);
  const series = db.doc('correctedReturnSeries/' + fiscal);
  const sequence = (await tx.get(series)).data();
  requireState(
    sequence?.approved === true &&
      sequence.fiscal === fiscal &&
      Number.isSafeInteger(sequence.last) &&
      sequence.last >= 0 &&
      sequence.last < 99999999,
    'Finance must verify the corrected return credit series.',
  );
  const serial = sequence.last + 1;
  const creditNoteNo = 'CC/' + fiscal + '/' + String(serial).padStart(8, '0');
  requireState(
    (await tx.get(db.collection('customerCreditNotes').where('creditNoteNo', '==', creditNoteNo).limit(1)))
      .empty,
    'Credit number conflict. Reconcile the series.',
  );
  return { series, serial, creditNoteNo, day };
}

async function checkRelease(db: Firestore, tx: Transaction, saleId: string, s: DocumentData) {
  const rollout = (await tx.get(db.doc('invoiceCorrectionRelease/current'))).data();
  requireState(rollout?.enabled === true, 'Invoice corrections are awaiting release. Contact management.');
  const { stockEnabled, codEnabled } = await checkPeriodAndDelivery(db, tx, saleId, s, rollout);
  return { stockEnabled, codEnabled };
}

// Common finance and original-document protections. Owner date approvals have their own
// one-record authorization, never enable or consult broad stock/COD capabilities.
async function checkPeriodAndDelivery(db: Firestore, tx: Transaction, saleId: string, s: DocumentData,
  rollout: DocumentData | null, ownerDate = false, deliveredSnapshot?: DocumentSnapshot) {
  const periods = new Set<string>();
  for (const day of [s.saleDate, s.invoiceIssueDate ?? s.saleDate, today()]) {
    requireState(
      typeof day === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(day) &&
        Number.isFinite(Date.parse(day)) &&
        new Date(day).toISOString().slice(0, 10) === day,
      'Invalid invoice period. Review the original document.',
    );
    periods.add(day.slice(0, 7));
  }
  let stockEnabled = rollout?.adjustedReturnsReady === true,
    codEnabled = rollout?.booksReady === true, periodAuditId = '';
  for (const period of periods) {
    const gate = (await tx.get(db.doc('invoiceCorrectionPeriods/' + period))).data();
    requireState(
      gate?.status === 'open' &&
        gate.accountingOpen === true &&
        gate.taxOpen === true &&
        gate.period === period,
      'Correction period unavailable or closed. Ask finance to verify the issue, sale and current periods.',
    );
    if (ownerDate) {
      requireState(typeof gate.auditId === 'string' && /^[a-f0-9]{64}$/.test(gate.auditId),
        'Ask the owner to review and save the current open accounting and GST month.');
      const audit = (await tx.get(db.doc('invoiceCorrectionPeriodHistory/' + gate.auditId))).data();
      requireState(audit && audit.actor === gate.updatedBy && audit.after?.auditId === gate.auditId &&
        audit.after.period === period && audit.after.status === 'open' &&
        audit.after.accountingOpen === true && audit.after.taxOpen === true &&
        typeof audit.reason === 'string' && audit.reason.trim().length >= 12,
        'The open accounting and GST month needs a verified owner audit.');
      periodAuditId = gate.auditId;
    }
    stockEnabled = stockEnabled && gate.returnsReconciled === true;
    codEnabled = codEnabled && gate.codReceivableVerified === true;
  }
  // Separate owner-only archive-backed route. The ordinary correction and
  // adjusted-return gate still reject ANY delivery evidence below.
  if(deliveredSnapshot){
    requireState(ownerDate && rollout===null && deliveredSnapshot.id===saleId,'Invalid delivered adjustment scope.');
    const deliveredEvidence=await checkDeliveredDateEvidence(db,tx,deliveredSnapshot,s);
    return {stockEnabled:false,codEnabled:false,periodAuditId,deliveredEvidence};
  }
  const numberKey = createHash('sha256').update(s.invoiceNo).digest('hex');
  const [reservation, original, outbox, attempts] = await Promise.all([
    tx.get(db.doc('whatsappInvoiceOriginals/' + numberKey)),
    tx.get(db.doc('whatsappInvoiceOutbox/' + saleId)),
    tx.get(db.collection('whatsappInvoiceOutbox').where('saleId', '==', saleId).limit(1)),
    tx.get(db.collection('whatsappInvoiceSendAttempts').where('saleId', '==', saleId).limit(1)),
  ]);
  requireState(
    !reservation.exists && !original.exists && outbox.empty && attempts.empty,
    'This invoice has WhatsApp delivery evidence. Preserve the original PDF and request a documented adjustment.',
  );
  return { stockEnabled, codEnabled, periodAuditId };
}

const validBusinessDay = (d: unknown): d is string =>
  typeof d === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
const indiaDay = (value: Timestamp) => new Date(value.toMillis() + 19800000).toISOString().slice(0, 10);

// A deliberately narrow business-date correction. No new stock, tender, or sequence
// writes. The actual issue/creation timestamps remain immutable evidence.
async function checkDateCorrection(db: Firestore, tx: Transaction, snap: DocumentSnapshot, s: DocumentData, archivedRoute=false) {
  const current = today(), period = current.slice(0, 7);
  requireState(s.channel === 'store' && s.transactionChannel === 'store' &&
    s.paymentStatus === 'paid' && ['UPI', 'Card'].includes(s.paymentMode) &&
    Number.isFinite(s.total) && s.total > 0 && s.paidAmount === s.total &&
    s.balanceDue === 0 && (s.netBalanceDue == null || s.netBalanceDue === 0) &&
    !s.paymentBreakdown, 'Only a standalone, fully paid Store UPI/Card bill can be date-corrected here.');
  requireState(validBusinessDay(s.saleDate) && validBusinessDay(s.invoiceIssueDate) &&
    s.saleDate.slice(0, 7) === period && s.invoiceIssueDate.slice(0, 7) === period &&
    s.saleDate <= s.invoiceIssueDate && s.invoiceIssueDate <= current &&
    s.createdAt instanceof Timestamp && s.invoiceIssuedAt instanceof Timestamp &&
    s.createdAt.isEqual(s.invoiceIssuedAt) && indiaDay(s.invoiceIssuedAt) === s.invoiceIssueDate &&
    s.invoiceIssuedAt.toMillis() <= Date.now(),
    'The original sale and recorded issue date must be valid and in the current India accounting/GST month.');
  requireState(![
    'locked','isLocked','gstFiledAt','taxFiledAt','eInvoiceId','irnNumber','cancelledAt','taxLocked',
    'gstFiled','irn','eInvoiceIrn','gstLocked','periodClosed','accountingLocked','ewayBillNo',
    'eWayBillNo','ewayBillNumber','cancellationId','lastEditHistoryId','lastReceiptId','lastSalesReturnId',
    'lastCreditNoteId','creditNoteAmount','adjustedStock','sourceOrderId','sourcePaymentId','orderId',
    'appOrderId','sourceLeadId','sourceLeadCampaignId','exhibitionId','offlineQueueId','stockDeficitId',
    'openingStockHistoricalReconciliationId','saleDateCorrectionId',
  ].some(k => s[k]) && !s.eInvoice?.irn && !s.eWayBill?.number &&
    !s.stockShortageLines?.length && !s.stockOverride &&
    !['shortage_pending','historical_fulfilled_at_opening'].includes(s.stockFulfilmentStatus) &&
    s.source !== 'customer_store_order',
  'Locked, linked, adjusted or previously corrected documents require formal finance review.');
  const { periodAuditId, deliveredEvidence } = await checkPeriodAndDelivery(db, tx, snap.id, s, null, true,archivedRoute?snap:undefined);
  const [numbered, dispatch, movements, ...linked] = await Promise.all([
    tx.get(db.collection('sales').where('invoiceNo','==',s.invoiceNo).limit(2)),
    tx.get(db.doc('dispatchOrders/' + snap.id)),
    tx.get(db.collection('inventoryMovements').where('sourceId','==',snap.id).limit(121)),
    ...['salesReturns','customerCreditNotes','customerReceipts','journalEntries','salesReturnProgress']
      .map(table => tx.get(db.collection(table).where('saleId','==',snap.id).limit(1))),
    ...['salesReturns','customerCreditNotes','customerReceipts','salesReturnProgress','journalEntries']
      .map(table => tx.get(db.collection(table).where('invoiceNo','==',s.invoiceNo).limit(1))),
    tx.get(db.collection('journalEntries').where('reference','==',s.invoiceNo).limit(1)),
    tx.get(db.collection('journalEntries').where('reference','==',snap.id).limit(1)),
    tx.get(db.collection('journalEntries').where('sourceId','==',snap.id).limit(1)),
  ]);
  requireState(numbered.size === 1 && numbered.docs[0].id === snap.id && !dispatch.exists &&
    linked.every(q => q.empty), 'Duplicate invoice number, dispatch or linked financial evidence requires formal review.');
  // A historical shift snapshot with an explicit invoice linkage cannot be reassigned by this action.
  if (s.cashierShiftId) {
    requireState(id(s.cashierShiftId), 'Invalid cashier shift linkage.');
    const shift = (await tx.get(db.doc('cashierShifts/' + s.cashierShiftId))).data();
    requireState(shift?.status === 'open', 'The linked cashier shift has closed. Request a reconciled adjustment.');
  }
  // Unlinked electronic sales are reconciled by immutable payment/creation timestamps, not saleDate.
  // Reject mismatched stock dates or quantities rather than moving/deleting physical evidence.
  requireState(Array.isArray(s.items) && s.items.length > 0 && s.items.length <= 50 &&
    movements.size > 0 && movements.size <= 120, 'The original inventory movement history requires review.');
  const expected = new Map<string, number>(), actual = new Map<string, number>();
  for (const item of s.items) {
    const qty = units(item.stockQuantity ?? (item.saleUnit === 'piece' ? NaN : item.quantity));
    requireState(id(item.productId) && qty > 0, 'Incomplete original stock line.');
    expected.set(item.productId, (expected.get(item.productId) ?? 0) + qty);
  }
  for (const row of movements.docs) {
    const m = row.data(), qty = units(m.quantity);
    requireState(m.type === 'sales_out' && m.sourceType === 'pos_sale' && m.sourceId === snap.id &&
      m.referenceNo === s.invoiceNo && m.movementDate === s.saleDate && id(m.productId) &&
      id(m.batchId) && qty > 0 && !m.reversedAt && !m.reversalOfMovementId,
      'An original stock movement is missing, adjusted or has a different date.');
    actual.set(m.productId, (actual.get(m.productId) ?? 0) + qty);
  }
  requireState(expected.size === actual.size && [...expected].every(([key,qty]) => actual.get(key) === qty),
    'The original stock movement quantities do not match the invoice.');
  return { current, period, periodAuditId, deliveredEvidence, movementIds: movements.docs.map(row => row.id) };
}

type DeliveredCommit={proofDigest:string;bytes?:Buffer};
function validateDateSave(d:any,delivered?:DeliveredCommit){
 valid(typeof d.version === 'string' && /^[a-f0-9]{64}$/.test(d.version) &&
    validBusinessDay(d.saleDate) && typeof d.reason === 'string' && d.reason.trim().length >= 12 &&
    d.reason.length <= 500 && !/[\x00-\x1f<>]/.test(d.reason) && d.actualSaleConfirmed === true && d.ownerAuthorized === true &&
    validBusinessDay(d.originalSaleDate) && typeof d.periodAuditId === 'string' && /^[a-f0-9]{64}$/.test(d.periodAuditId));
 if(delivered)valid(d.deliveredOriginalConfirmed===true && typeof d.deliveryProofDigest==='string' &&
   /^[a-f0-9]{64}$/.test(d.deliveryProofDigest) && delivered.proofDigest===d.deliveryProofDigest);
}
function dateSaveKey(uid:string,saleId:string,version:string){return hash(['business-date',uid,saleId,version]);}
function dateSaveDigest(uid:string,saleId:string,d:any,delivered?:DeliveredCommit){
 const base=[uid,saleId,d.invoiceNo,d.version,d.originalSaleDate,d.saleDate,d.periodAuditId,d.reason.trim(),true,true];
 return hash(delivered?[...base,'delivered-original-archive',delivered.proofDigest,true]:base);
}
function assertDateRequest(snap:DocumentSnapshot,s:DocumentData,d:any,eligibility:Awaited<ReturnType<typeof checkDateCorrection>>){
 requireState(eligibility.periodAuditId===d.periodAuditId&&s.saleDate===d.originalSaleDate,'Owner period approval or original sale date changed. Review again.');
 requireState(version(snap)===d.version,'Invoice changed on another device. Review again.');
 requireState(d.saleDate!==s.saleDate&&d.saleDate.slice(0,7)===eligibility.period&&d.saleDate<=s.invoiceIssueDate,
   'Choose a different actual sale date in the current month, no later than original issue.');
}
async function dateCorrection(db: Firestore, tx: Transaction, uid: string, d: any, snap: DocumentSnapshot, s: DocumentData, delivered?:DeliveredCommit) {
  if (d.action === 'dateReview') {
    const eligibility = await checkDateCorrection(db, tx, snap, s);
    return { version:version(snap), saleDate:s.saleDate, issueDate:s.invoiceIssueDate,
      earliestDate:eligibility.period + '-01', latestDate:s.invoiceIssueDate, invoiceNo:s.invoiceNo, periodAuditId:eligibility.periodAuditId };
  }
  validateDateSave(d,delivered);
  const key=dateSaveKey(uid,snap.id,d.version),digest=dateSaveDigest(uid,snap.id,d,delivered);
  const receiptRef = db.doc('invoiceCorrectionReceipts/' + key);
  const approvalRef = db.doc('invoiceDateCorrectionApprovals/' + key);
  const prior = (await tx.get(receiptRef)).data();
  const approval = (await tx.get(approvalRef)).data();
  const archiveRef=db.doc('whatsappOriginalInvoiceDateArchives/'+snap.id);
  const archived=delivered?(await tx.get(archiveRef)).data():undefined;
  const result = {saved:true, saleId:snap.id, receiptId:key, invoiceNo:s.invoiceNo, saleDate:d.saleDate, issueDate:s.invoiceIssueDate,...(delivered?{originalPdfArchived:true}:{})};
  if (prior) {
    requireState(approval?.digest === digest && approval?.ownerUid === uid && approval?.consumed === true &&
      prior.digest === digest && prior.saleId === snap.id && prior.invoiceNo === s.invoiceNo &&
      s.saleDate === d.saleDate && s.saleDateCorrectionId === key,
      'The invoice has another or conflicting adjustment. Refresh and review.');
    if(delivered)requireState(archived?.correctionId===key&&archived.saleId===snap.id&&archived.invoiceNo===s.invoiceNo&&
      archived.proofDigest===delivered.proofDigest&&archived.ownerUid===uid&&verifyArchiveBytes(archived.bytes,archived.pdfSha256)&&
      approval.archiveId===snap.id&&approval.deliveryProofDigest===delivered.proofDigest,
      'The original PDF archive could not be verified. Contact finance.');
    return result;
  }
  requireState(!approval, 'This authorization is already recorded. Review the invoice.');
  const eligibility = await checkDateCorrection(db, tx, snap, s,!!delivered);
  assertDateRequest(snap,s,d,eligibility);
  const evidence=eligibility.deliveredEvidence;
  let archivedAudit:{archiveId:string;deliveryProofDigest:string;originalPdfSha256:string;deliveryState:string}|Record<string,never>={};
  if(delivered){
    requireState(!archived&&evidence&&evidence.proofDigest===delivered.proofDigest&&
      verifyArchiveBytes(delivered.bytes,evidence.pdfSha256),'Original delivery changed or PDF archive could not be verified. Review again.');
    archivedAudit={archiveId:snap.id,deliveryProofDigest:evidence.proofDigest,originalPdfSha256:evidence.pdfSha256,deliveryState:evidence.state};
    tx.create(archiveRef,{...evidence,correctionId:key,ownerUid:uid,periodAuditId:d.periodAuditId,
      correctedSaleDate:d.saleDate,bytes:delivered.bytes,createdAt:stamp()});
  }
  const patch = {
    saleDate:d.saleDate, saleDateBackdated:d.saleDate < s.invoiceIssueDate, saleDateReason:d.reason.trim(),
    saleDateChangedAt:stamp(), saleDateChangedBy:uid, saleDateCorrectionId:key, lastEditHistoryId:key,
    updatedAt:stamp(), updatedBy:uid,
  };
  const before = Object.fromEntries([...Object.keys(patch),'invoiceNo','invoiceIssueDate','invoiceIssuedAt','createdAt',
    'paymentMode','paymentStatus','paidAmount','balanceDue','total'].map(k => [k,s[k]??null]));
  tx.create(approvalRef, {
    scope:'one_invoice_actual_sale_date_only', ownerUid:uid, digest, consumed:true,
    saleId:snap.id, invoiceNo:s.invoiceNo, version:d.version, originalSaleDate:s.saleDate,
    correctedSaleDate:d.saleDate, period:eligibility.period, periodAuditId:d.periodAuditId,
    reason:d.reason.trim(), actualSaleConfirmed:true, ownerAuthorized:true, ...archivedAudit, createdAt:stamp(),
  });
  tx.create(db.doc('salesEditHistory/' + key), {
    saleId:snap.id, invoiceNo:s.invoiceNo, correctionType:'actual_sale_date_only',
    actualSaleConfirmed:true, ownerApprovalId:key, periodAuditId:d.periodAuditId, reason:d.reason.trim(), ...archivedAudit, before, after:{...before,...patch},
    stockMovementIds:[], retainedOriginalStockMovementIds:eligibility.movementIds,
    createdAt:stamp(), createdBy:uid,
  });
  tx.update(snap.ref, patch);
  tx.create(receiptRef,{...result,digest,uid,version:d.version,ownerApprovalId:key,...archivedAudit,createdAt:stamp()});
  return result;
}

async function getOwnerDeliveredTarget(db:Firestore,tx:Transaction,uid:string,input:any){
 const actor=(await tx.get(db.doc('users/'+uid))).data();
 if(actor?.status!=='active'||actor.role!=='owner')throw new HttpsError('permission-denied','Active Owner required for a documented delivered invoice adjustment.');
 const snap=await tx.get(db.doc('sales/'+input.saleId)),s=snap.data();
 requireState(s&&s.status==='completed'&&s.invoiceNo===input.invoiceNo,'Reopen the exact original completed invoice.');
 return {snap,s};
}
function validDeliveredTarget(uid:string,input:any){
 valid(id(uid)&&input&&typeof input==='object'&&!Array.isArray(input)&&id(input.saleId)&&
   typeof input.invoiceNo==='string'&&input.invoiceNo.length>0&&input.invoiceNo.length<=100);
}
async function readDeliveredReview(db:Firestore,uid:string,input:any){
 return db.runTransaction(async tx=>{
   const {snap,s}=await getOwnerDeliveredTarget(db,tx,uid,input);
   const eligibility=await checkDateCorrection(db,tx,snap,s,true);
   requireState(eligibility.deliveredEvidence,'Original delivered invoice evidence is missing.');
   const archive=await tx.get(db.doc('whatsappOriginalInvoiceDateArchives/'+snap.id));
   requireState(!archive.exists,'An original PDF archive already exists. Review finance history.');
   return {evidence:eligibility.deliveredEvidence,review:{version:version(snap),saleDate:s.saleDate,issueDate:s.invoiceIssueDate,
     earliestDate:eligibility.period+'-01',latestDate:s.invoiceIssueDate,invoiceNo:s.invoiceNo,periodAuditId:eligibility.periodAuditId,
     deliveryProofDigest:eligibility.deliveredEvidence.proofDigest,deliveryState:eligibility.deliveredEvidence.state}};
 },{readOnly:true});
}
/** Review the exact delivered PDF by GET and recheck evidence. No writes or PDF bytes in response. */
export async function reviewDeliveredInvoiceDate(db:Firestore,uid:string,input:any,phoneId:string,providerToken:string,fetcher:typeof fetch=fetch){
 validDeliveredTarget(uid,input);exact(input,'saleId invoiceNo');
 const first=await readDeliveredReview(db,uid,input);
 await downloadDeliveredDatePdf(first.evidence,phoneId,providerToken,fetcher);
 const second=await readDeliveredReview(db,uid,input);
 requireState(second.evidence.proofDigest===first.evidence.proofDigest&&second.review.periodAuditId===first.review.periodAuditId,
   'Original delivered invoice or period changed during PDF verification. Review again.');
 return second.review;
}
/** Existing WhatsApp callable only: retrieval outside transaction; exact proof,
 * archive bytes, approval/audit/receipt and date update committed atomically. */
export async function saveDeliveredInvoiceDate(db:Firestore,uid:string,input:any,phoneId:string,providerToken:string,fetcher:typeof fetch=fetch){
 validDeliveredTarget(uid,input);
 exact(input,'saleId invoiceNo version originalSaleDate saleDate periodAuditId reason actualSaleConfirmed ownerAuthorized deliveredOriginalConfirmed deliveryProofDigest');
 const d={...input,action:'dateSave'},delivered={proofDigest:d.deliveryProofDigest};
 validateDateSave(d,delivered);
 const preflight=await db.runTransaction(async tx=>{
   const {snap,s}=await getOwnerDeliveredTarget(db,tx,uid,d);
   const key=dateSaveKey(uid,snap.id,d.version);
   if((await tx.get(db.doc('invoiceCorrectionReceipts/'+key))).exists){
     return {result:await dateCorrection(db,tx,uid,d,snap,s,delivered)};
   }
   const eligibility=await checkDateCorrection(db,tx,snap,s,true);
   assertDateRequest(snap,s,d,eligibility);
   requireState(eligibility.deliveredEvidence?.proofDigest===delivered.proofDigest,'Original delivered invoice evidence changed. Review again.');
   requireState(!(await tx.get(db.doc('whatsappOriginalInvoiceDateArchives/'+snap.id))).exists,'An original PDF archive already exists. Review finance history.');
   return {evidence:eligibility.deliveredEvidence};
 });
 if(preflight.result)return preflight.result;
 requireState(preflight.evidence,'Original delivered invoice evidence is missing.');
 const bytes=await downloadDeliveredDatePdf(preflight.evidence,phoneId,providerToken,fetcher);
 return db.runTransaction(async tx=>{
  const {snap,s}=await getOwnerDeliveredTarget(db,tx,uid,d);
  return dateCorrection(db,tx,uid,d,snap,s,{...delivered,bytes});
 });
}

const financialFields = new Set(
  (
    'invoiceNo invoiceSequenceId invoiceSequenceNumber invoiceIssueDate invoiceIssuedAt saleDate saleDateBackdated saleDateReason saleDateChangedAt saleDateChangedBy saleDateCorrectionId ' +
    'channel transactionChannel status paymentMode paymentStatus paidAmount balanceDue netBalanceDue dueDate currency subtotal total gstSnapshot items ' +
    'customerId customerType customerName customerMobile customerAlternateMobile customerGstin customerAddress customerState customerStateCode ' +
    'shippingAddress shippingCity shippingState shippingPincode shippingPostOffice createdAt createdBy updatedAt updatedBy lastEditHistoryId adjustedStock'
  ).split(' '),
);

export const correctInvoice = onCall(
  {
    cors: callableCors,
    region: 'asia-south1',
    serviceAccount: 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',
  },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to edit an invoice.');
    const d = request.data,
      db = getFirestore();
    valid(
      d &&
        id(d.saleId) &&
        typeof d.invoiceNo === 'string' &&
        d.invoiceNo.length <= 100 &&
        ['review', 'save', 'status', 'dateReview', 'dateSave','duplicateReview','duplicateSave'].includes(d.action),
    );
    const duplicate = d.action === 'duplicateReview' || d.action === 'duplicateSave';
    const review = d.action === 'review';
    const businessDate = d.action === 'dateReview' || d.action === 'dateSave';
    exact(
      d,
      duplicate ? d.action==='duplicateReview'?'action saleId invoiceNo':'action saleId invoiceNo version proof periodAuditId reason ownerAuthorized neverDistributedConfirmed' : businessDate
        ? d.action === 'dateReview' ? 'action saleId invoiceNo' : 'action saleId invoiceNo version originalSaleDate saleDate periodAuditId reason actualSaleConfirmed ownerAuthorized'
        : review
        ? 'action saleId invoiceNo'
        : d.action === 'status'
          ? 'action saleId invoiceNo version'
          : 'action saleId invoiceNo version name mobile alternate paymentMode dueDate lines reason',
    );
    const saleRef = db.doc('sales/' + d.saleId);
    return db.runTransaction(async (tx) => {
      const actor = (await tx.get(db.doc('users/' + uid))).data();
      if (actor?.status !== 'active' || !['super_admin', 'owner', 'manager'].includes(actor.role))
        throw new HttpsError('permission-denied', 'Management access required.');
      if (businessDate && actor.role !== 'owner')
        throw new HttpsError('permission-denied', 'Active Owner account required to authorize this exact sale-date correction.');
      if (d.action === 'status') {
        valid(typeof d.version === 'string' && /^[a-f0-9]{64}$/.test(d.version));
        const receiptId = hash([uid, d.saleId, d.version]);
        const r = (await tx.get(db.doc('invoiceCorrectionReceipts/' + receiptId))).data();
        return r?.uid === uid &&
          r.invoiceNo === d.invoiceNo &&
          r.saleId === d.saleId &&
          r.version === d.version
          ? { saved: true, receiptId, saleId: r.saleId, invoiceNo: r.invoiceNo }
          : { saved: false };
      }
      const snap = await tx.get(saleRef),
        s = snap.data();
      requireState(
        s &&
          s.status === 'completed' &&
          s.invoiceNo === d.invoiceNo &&
          s.invoiceNo &&
          ['store', 'b2b', 'online', 'exhibition'].includes(s.channel),
        'Reopen the original completed POS invoice.',
      );
      if (duplicate) return duplicateInvoiceCorrection(db,tx,uid,actor,d,snap,s);
      if (businessDate) return dateCorrection(db, tx, uid, d, snap, s);
      if (review) {
        const capabilities = await checkRelease(db, tx, snap.id, s);
        return { version: version(snap), ...capabilities };
      }
      valid(
        typeof d.version === 'string' &&
          /^[a-f0-9]{64}$/.test(d.version) &&
          typeof d.name === 'string' &&
          d.name.trim() === d.name &&
          d.name.length > 0 &&
          d.name.length <= 120 &&
          !/[\x00-\x1f<>]/.test(d.name) &&
          typeof d.mobile === 'string' &&
          typeof d.alternate === 'string' &&
          typeof d.reason === 'string' &&
          d.reason.trim().length >= 8 &&
          d.reason.length <= 500 &&
          typeof d.paymentMode === 'string' &&
          typeof d.dueDate === 'string' &&
          Array.isArray(d.lines) &&
          d.lines.length &&
          d.lines.length <= 50,
      );
      const lines: Line[] = d.lines.map(normalize);
      valid(new Set(lines.map((i) => i.productId)).size === lines.length);
      // Same content from either device has the same receipt. Different edits compete on the original updateTime.
      const receiptId = hash([uid, d.saleId, d.version]);
      const digest = hash([
        uid,
        d.saleId,
        d.version,
        d.name,
        d.mobile,
        d.alternate,
        d.paymentMode,
        d.dueDate,
        lines,
        d.reason,
      ]);
      const receipt = db.doc('invoiceCorrectionReceipts/' + receiptId);
      const result = { saved: true, invoiceNo: s.invoiceNo, saleId: snap.id, receiptId };
      const prior = (await tx.get(receipt)).data();
      if (prior) {
        requireState(
          prior.digest === digest && prior.invoiceNo === s.invoiceNo,
          'A different correction already committed. Reopen Sales Register.',
        );
        return result;
      }
      const capabilities = await checkRelease(db, tx, snap.id, s);
      requireState(version(snap) === d.version, 'Invoice changed on another device. Reopen Sales Register.');
      requireState(
        !s.locked &&
          !s.isLocked &&
          !s.gstFiledAt &&
          !s.taxFiledAt &&
          !s.eInvoiceId &&
          !s.irnNumber &&
          !s.cancelledAt &&
          !s.taxLocked &&
          !s.gstFiled &&
          !s.irn &&
          !s.eInvoiceIrn &&
          !s.eInvoice?.irn &&
          !s.gstLocked &&
          !s.periodClosed &&
          !s.accountingLocked,
        'This document is locked. Request a formal tax adjustment.',
      );
      requireState(
        !s.orderId &&
          !s.appOrderId &&
          !s.sourceOrderId &&
          !s.sourcePaymentId &&
          s.source !== 'customer_store_order',
        'Use the linked online order and refund workflow.',
      );
      requireState(Array.isArray(s.items) && s.items.length > 0, 'Incomplete original lines.');
      const [returns, notes, receipts, journals, dispatch] = await Promise.all([
        tx.get(db.collection('salesReturns').where('saleId', '==', snap.id).limit(1)),
        tx.get(db.collection('customerCreditNotes').where('saleId', '==', snap.id).limit(1)),
        tx.get(db.collection('customerReceipts').where('saleId', '==', snap.id).limit(1)),
        tx.get(db.collection('journalEntries').where('saleId', '==', snap.id).limit(1)),
        tx.get(db.doc('dispatchOrders/' + snap.id)),
      ] as const);
      requireState(
        !s.lastSalesReturnId &&
          !s.lastCreditNoteId &&
          !(s.creditNoteAmount ?? 0) &&
          returns.empty &&
          notes.empty,
        'Use Returns / Credit Note for adjusted invoices.',
      );
      const changed = hash(lines) !== hash(s.items.map(original));
      const payment = d.paymentMode !== s.paymentMode || d.dueDate !== (s.dueDate ?? '');
      const name = d.name !== s.customerName,
        phone = d.mobile !== (s.customerMobile ?? '') || d.alternate !== (s.customerAlternateMobile ?? '');
      requireState(name || phone || changed || payment, 'No changes to save.');
      const patch: DocumentData = {};
      if (name) patch.customerName = d.name;
      if (phone) {
        requireState(
          !s.customerId && !s.sourceLeadId && !s.customerGstin,
          'Use Customer Master identity correction for linked mobiles.',
        );
        for (const n of [d.mobile, d.alternate]) {
          if (!n) continue;
          valid(mobile(n) === n);
          for (const field of ['mobileNormalized', 'mobile', 'alternateMobile']) {
            const matches = await tx.get(
              db
                .collection('customers')
                .where(field, 'in', [
                  n,
                  '91' + n,
                  '+91' + n,
                  '0' + n,
                  '+91 ' + n,
                  '+91-' + n,
                  '91 ' + n,
                  '91-' + n,
                ])
                .limit(1),
            );
            requireState(
              matches.empty,
              'This number belongs to an existing customer. Review identity in Customer Master.',
            );
          }
        }
        requireState(!s.customerMobile || d.mobile, 'Do not erase an existing contact.');
        patch.customerMobile = d.mobile;
        patch.customerAlternateMobile = d.alternate;
      }
      if (s.customerId) {
        requireState(id(s.customerId), 'Invalid customer link.');
        const customer = (await tx.get(db.doc('customers/' + s.customerId))).data();
        const n = mobile(s.customerMobile);
        requireState(
          customer?.status === 'active' &&
            n &&
            mobile(customer.mobile) === n &&
            customer.mobileNormalized === n,
          'Verify the linked mobile in Customer Master.',
        );
        const matches = await tx.get(db.collection('customers').where('mobileNormalized', '==', n).limit(2));
        requireState(matches.size === 1, 'Duplicate customer identity. Resolve in Customer Master.');
        if (name)
          requireState(
            d.name === customer.name,
            'Correct Customer Master first using Edit Customer Details, then enter that exact name here.',
          );
      }
      if (s.sourceLeadId) {
        requireState(id(s.sourceLeadId) && s.customerId, 'Review CRM conversion linkage.');
        const lead = (await tx.get(db.doc('leads/' + s.sourceLeadId))).data();
        requireState(
          lead &&
            lead.customerId === s.customerId &&
            mobile(lead.mobile) === mobile(s.customerMobile) &&
            (lead.latestInvoiceNo === s.invoiceNo || lead.convertedInvoiceNos?.includes(s.invoiceNo)),
          'Review CRM attribution and customer identity first.',
        );
      }
      if (name || phone)
        requireState(!s.customerGstin && !s.gstin, 'Registered buyer details require formal GST correction.');
      const financial = changed || payment;
      if (financial) {
        requireState(
          Object.keys(s).every((k) => financialFields.has(k)) &&
            (!s.transactionChannel || s.transactionChannel === s.channel) &&
            s.total > 0 &&
            Number.isSafeInteger(s.invoiceSequenceNumber) &&
            s.invoiceSequenceNumber > 0 &&
            id(s.invoiceSequenceId),
          'Unrecognized accounting, attribution or stock fields. Request manual review.',
        );
        requireState(
          capabilities.codEnabled || !(s.paymentMode === 'COD' || d.paymentMode === 'COD'),
          'COD changes are disabled until Books reconciles unpaid delivery amounts.',
        );
        for (const [table, field, value] of [
          ['journalEntries', 'reference', s.invoiceNo],
          ['journalEntries', 'reference', snap.id],
          ['journalEntries', 'sourceId', snap.id],
          ['salesReturnProgress', 'saleId', snap.id],
          ['customerReceipts', 'invoiceNo', s.invoiceNo],
        ]) {
          requireState(
            (await tx.get(db.collection(table).where(field, '==', value).limit(1))).empty,
            'Linked posting or return evidence requires review.',
          );
        }
        requireState(
          s.paymentStatus === 'unpaid' &&
            s.paidAmount === 0 &&
            ['Credit', 'COD'].includes(s.paymentMode) &&
            !s.lastReceiptId &&
            receipts.empty &&
            !s.paymentTerminal &&
            !s.paymentId &&
            !s.paymentReference &&
            !s.paymentReceivedAt &&
            !s.cashierShiftId &&
            !s.settled &&
            !s.accountingPosted &&
            !s.ledgerEntryId &&
            !s.postedAt &&
            !s.paymentBreakdown &&
            !s.settledAt &&
            !s.settlementId &&
            !s.journalEntryId &&
            journals.empty &&
            s.balanceDue === s.total &&
            (s.netBalanceDue ?? s.total) === s.total,
          'Payment or posting evidence exists. Use receipts, reversal or credit note.',
        );
        requireState(
          !s.stockShortageLines?.length &&
            !s.stockDeficitId &&
            s.stockFulfilmentStatus !== 'shortage_pending' &&
            !s.items.some((i: DocumentData) => i.stockFulfilment?.pendingQuantity),
          'Resolve stock shortages before changing amounts.',
        );
        requireState(
          !s.crmFollowUp &&
            s.source !== 'crm' &&
            !s.stockOverride &&
            !s.sourceLeadId &&
            s.channel !== 'exhibition',
          'Use a formal adjustment for event inventory or attributed CRM amounts.',
        );
        requireState(
          !s.customerGstin && !s.gstin && (!s.currency || s.currency === 'INR'),
          'Registered buyer or currency requires accounts review.',
        );
      }
      if (payment) {
        requireState(
          (d.paymentMode === 'COD' && s.channel === 'online' && !d.dueDate) ||
            (d.paymentMode === 'Credit' &&
              s.customerId &&
              /^\d{4}-\d{2}-\d{2}$/.test(d.dueDate) &&
              Number.isFinite(Date.parse(d.dueDate)) &&
              new Date(d.dueDate).toISOString().slice(0, 10) === d.dueDate &&
              d.dueDate >= s.saleDate),
          'COD requires online delivery. Credit requires a linked customer and valid due date.',
        );
        const methods = (await tx.get(db.doc('businessSettings/invoice'))).get('paymentMethods');
        requireState(
          d.paymentMode !== 'Credit' || !methods?.length || methods.includes('Credit'),
          'Credit is disabled in billing settings.',
        );
        Object.assign(patch, { paymentMode: d.paymentMode, dueDate: d.dueDate });
      }
      if (changed) Object.assign(patch, await financialLines(db, tx, s, lines));
      const changes = changed ? (await planStock(db, tx, snap.id, s, patch.items)).changes : [];
      requireState(
        !changes.length || capabilities.stockEnabled,
        'Quantity changes are disabled until Returns recognizes adjusted batch allocations.',
      );
      if (changes.length) {
        requireState(s.channel === 'store', 'Only Store batch adjustments have reconciled return support.');
        await nextCredit(db, tx);
        patch.adjustedStock = true;
      }
      const shipment = dispatch.data();
      let dispatchChange: DocumentData | null = null;
      if (shipment) {
        requireState(
          s.channel === 'online' &&
            shipment.saleId === snap.id &&
            shipment.status === 'pending' &&
            !shipment.trackingNumber &&
            !shipment.items &&
            (!shipment.invoiceNo || shipment.invoiceNo === s.invoiceNo),
          'Shipment already progressed or linked items exist. Review dispatch first.',
        );
        const after: DocumentData = {};
        if (name) after.recipientName = d.name;
        if (phone) after.recipientMobile = d.mobile;
        if (financial) {
          requireState(
            Object.keys(s).every((k) => financialFields.has(k)) &&
              (!s.transactionChannel || s.transactionChannel === s.channel) &&
              s.total > 0 &&
              Number.isSafeInteger(s.invoiceSequenceNumber) &&
              s.invoiceSequenceNumber > 0 &&
              id(s.invoiceSequenceId),
            'Unrecognized accounting, attribution or stock fields. Request manual review.',
          );
          requireState(
            capabilities.codEnabled || !(s.paymentMode === 'COD' || d.paymentMode === 'COD'),
            'COD changes are disabled until Books reconciles unpaid delivery amounts.',
          );
          for (const [table, field, value] of [
            ['journalEntries', 'reference', s.invoiceNo],
            ['journalEntries', 'reference', snap.id],
            ['journalEntries', 'sourceId', snap.id],
            ['salesReturnProgress', 'saleId', snap.id],
            ['customerReceipts', 'invoiceNo', s.invoiceNo],
          ]) {
            requireState(
              (await tx.get(db.collection(table).where(field, '==', value).limit(1))).empty,
              'Linked posting or return evidence requires review.',
            );
          }
          requireState(
            (shipment.codAmount ?? 0) === (s.paymentMode === 'COD' ? s.total : 0) &&
              !shipment.paymentMode &&
              !shipment.codCollectedAt,
            'Check COD evidence with dispatch.',
          );
          after.codAmount = d.paymentMode === 'COD' ? (patch.total ?? s.total) : 0;
        }
        dispatchChange = {
          dispatchOrderId: snap.id,
          before: {
            status: shipment.status,
            codAmount: shipment.codAmount ?? 0,
            recipientName: shipment.recipientName ?? '',
            recipientMobile: shipment.recipientMobile ?? '',
          },
          after: { status: shipment.status, ...after },
        };
        tx.update(dispatch.ref, {
          ...after,
          lastInvoiceEditHistoryId: receiptId,
          updatedAt: stamp(),
          updatedBy: uid,
        });
      }
      const stockMovementIds: string[] = [];
      for (const { batchId, b, delta, next } of changes) {
        const ref = db.collection('inventoryMovements').doc();
        stockMovementIds.push(ref.id);
        const update = {
          remainingQty: next / scale,
          status: next ? 'active' : 'depleted',
          lastMovementId: ref.id,
          lastSaleId: snap.id,
          updatedAt: stamp(),
        };
        tx.update(db.doc('inventoryBatches/' + batchId), { ...update, updatedBy: uid });
        tx.update(db.doc('posStockBatches/' + batchId), update);
        tx.create(ref, {
          type: 'physical_count_adjustment',
          channel: s.channel,
          batchId,
          productId: b.productId,
          productName: b.productName ?? '',
          sku: b.sku ?? '',
          batchNo: b.batchNo ?? '',
          quantity: Math.abs(delta) / scale,
          stockDirection: delta > 0 ? 'in' : 'out',
          movementDate: today(),
          referenceNo: s.invoiceNo,
          sourceType: 'pos_invoice_edit',
          sourceId: snap.id,
          sourceDocumentNo: s.invoiceNo,
          editHistoryId: receiptId,
          note: d.reason,
          createdAt: stamp(),
          createdBy: uid,
        });
      }
      const before = Object.fromEntries(
        [
          ...Object.keys(patch),
          'invoiceNo',
          'customerId',
          'sourceLeadId',
          'lastEditHistoryId',
          'updatedAt',
          'paymentMode',
          'paidAmount',
          'saleDate',
          'total',
        ].map((k) => [k, s[k] ?? null]),
      );
      tx.create(db.doc('salesEditHistory/' + receiptId), {
        saleId: snap.id,
        invoiceNo: s.invoiceNo,
        reason: d.reason,
        before,
        after: { ...before, ...patch, lastEditHistoryId: receiptId, updatedAt: stamp() },
        stockMovementIds,
        dispatchChange,
        createdBy: uid,
        createdAt: stamp(),
      });
      tx.update(saleRef, { ...patch, lastEditHistoryId: receiptId, updatedAt: stamp(), updatedBy: uid });
      tx.create(receipt, { ...result, digest, createdAt: stamp(), uid, version: d.version });
      return result;
    });
  },
);

// Whole-pack Store returns against the same verified movement history as correction.
export const returnCorrectedInvoice = onCall(
  {
    cors: callableCors,
    region: 'asia-south1',
    serviceAccount: 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',
  },
  async (request) => {
    const uid = request.auth?.uid,
      d = request.data,
      db = getFirestore();
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
    valid(d && id(d.saleId) && typeof d.invoiceNo === 'string' && ['review', 'save'].includes(d.action));
    const save = d.action === 'save';
    exact(
      d,
      save
        ? 'action saleId invoiceNo version batchId quantity disposition reason note returnDate'
        : 'action saleId invoiceNo',
    );
    if (save)
      valid(
        id(d.batchId) &&
          id(d.version) &&
          Number.isSafeInteger(d.quantity) &&
          d.quantity > 0 &&
          ['restock', 'quarantine'].includes(d.disposition) &&
          typeof d.reason === 'string' &&
          d.reason.trim() &&
          d.reason.length <= 150 &&
          typeof d.note === 'string' &&
          d.note.length <= 500 &&
          typeof d.returnDate === 'string',
      );
    return db.runTransaction(async (tx) => {
      const user = (await tx.get(db.doc('users/' + uid))).data();
      if (
        user?.status !== 'active' ||
        !['owner', 'super_admin', 'manager', 'accounts'].includes(user.role) ||
        (user.role === 'accounts' && d.disposition === 'restock')
      )
        throw new HttpsError('permission-denied', 'Return permission required.');
      const key = hash([d.saleId, d.version]),
        receipt = db.doc('correctedReturnReceipts/' + key),
        digest = hash([
          uid,
          d.invoiceNo,
          d.batchId,
          d.quantity,
          d.disposition,
          d.reason,
          d.note,
          d.returnDate,
        ]);
      if (save) {
        const old = (await tx.get(receipt)).data();
        if (old) {
          requireState(old.digest === digest, 'Another return was recorded. Refresh.');
          return old.result;
        }
        requireState(d.returnDate === today(), 'Use today’s India date for corrected returns.');
      }
      const snap = await tx.get(db.doc('sales/' + d.saleId)),
        s = snap.data();
      requireState(
        s &&
          s.invoiceNo === d.invoiceNo &&
          s.status === 'completed' &&
          s.channel === 'store' &&
          s.adjustedStock === true &&
          id(s.lastEditHistoryId) &&
          !s.orderId &&
          !s.appOrderId &&
          !s.dispatchId &&
          !s.rtoStockReceiptId,
        'Only corrected standalone Store sales are supported.',
      );
      requireState(
        !s.stockShortageLines?.length &&
          !s.stockDeficitId &&
          s.stockFulfilmentStatus !== 'shortage_pending' &&
          !s.items.some(
            (i: DocumentData) =>
              i.stockFulfilment?.pendingQuantity || i.stockFulfilment?.status === 'shortage_pending',
          ),
        'Resolve the stock deficit before accepting a return.',
      );
      requireState(
        ![
          'locked',
          'isLocked',
          'gstFiledAt',
          'taxFiledAt',
          'eInvoiceId',
          'irnNumber',
          'cancelledAt',
          'taxLocked',
          'gstFiled',
          'irn',
          'eInvoiceIrn',
          'gstLocked',
          'periodClosed',
          'accountingLocked',
        ].some((k) => s[k]) && !s.eInvoice?.irn,
        'Locked invoice. Request finance review.',
      );
      requireState(!save || version(snap) === d.version, 'Invoice changed. Review again.');
      const gate = await checkRelease(db, tx, d.saleId, s);
      requireState(
        gate.stockEnabled && (s.paymentMode !== 'COD' || gate.codEnabled),
        'Finance must reconcile returns for this period.',
      );
      const history = (await tx.get(db.doc('salesEditHistory/' + s.lastEditHistoryId))).data();
      requireState(
        history?.saleId === snap.id && history.invoiceNo === s.invoiceNo,
        'Missing correction audit.',
      );
      const { allocations } = await planStock(db, tx, snap.id, s, s.items);
      const lines = new Map<string, DocumentData>();
      let gross = 0;
      for (const i of s.items) {
        requireState(
          id(i.productId) &&
            !lines.has(i.productId) &&
            Number.isSafeInteger(i.quantity) &&
            i.quantity > 0 &&
            i.saleUnit !== 'piece' &&
            (i.stockQuantity ?? i.quantity) === i.quantity &&
            money(i.unitPrice) * i.quantity === money(i.lineTotal) &&
            Number.isFinite(i.gstRate) &&
            i.gstRate >= 0 &&
            i.gstRate <= 100,
          'Only distinct whole pack lines with verified prices are supported.',
        );
        lines.set(i.productId, i);
        gross += money(i.lineTotal);
      }
      const paid = money(s.paidAmount);
      requireState(gross === money(s.total) && paid <= gross, 'Invoice totals require review.');
      const query = (table: string) => tx.get(db.collection(table).where('saleId', '==', snap.id).limit(201));
      const [returns, notes, progress] = await Promise.all(
        ['salesReturns', 'customerCreditNotes', 'salesReturnProgress'].map(query),
      );
      requireState(returns.size <= 200 && returns.size === notes.size, 'Return history requires review.');
      const byBatch = new Map<string, number>(),
        byProduct = new Map<string, number>();
      let credit = 0;
      for (const row of returns.docs) {
        const r = row.data(),
          n = notes.docs.find((x) => x.id === row.id)?.data(),
          i = lines.get(r.productId);
        requireState(
          i &&
            r.invoiceNo === s.invoiceNo &&
            allocations.get(r.batchId)?.product === r.productId &&
            r.creditNoteId === row.id &&
            n &&
            ['productId', 'batchId', 'quantity', 'totalAmount', 'invoiceNo', 'creditNoteId'].every(
              (k) => r[k] === n[k],
            ) &&
            Number.isSafeInteger(r.quantity) &&
            r.quantity > 0 &&
            money(r.totalAmount) === money(i.unitPrice) * r.quantity,
          'Return and credit evidence disagree.',
        );
        byBatch.set(r.batchId, (byBatch.get(r.batchId) ?? 0) + r.quantity);
        byProduct.set(r.productId, (byProduct.get(r.productId) ?? 0) + r.quantity);
        credit += money(r.totalAmount);
      }
      requireState(
        progress.size === byBatch.size &&
          credit === money(s.creditNoteAmount ?? 0) &&
          money(s.balanceDue) === Math.max(0, gross - paid - credit) &&
          money(s.netBalanceDue ?? s.balanceDue) === money(s.balanceDue) &&
          money(s.customerCreditBalance ?? 0) === Math.max(0, paid + credit - gross),
        'Credit balance or progress mismatch.',
      );
      const rows = [];
      for (const [batchId, a] of allocations) {
        const quantity = a.qty / scale,
          returned = byBatch.get(batchId) ?? 0;
        const movementId = hash([snap.id, batchId]);
        requireState(
          Number.isSafeInteger(quantity) &&
            quantity >= returned &&
            (!returned || progress.docs.find((p) => p.id === movementId)?.data().returnedQty === returned),
          'Batch return history mismatch.',
        );
        if (quantity > returned)
          rows.push({
            batchId,
            productId: a.product,
            quantity,
            returned,
            productReturned: byProduct.get(a.product) ?? 0,
            id: movementId,
          });
      }
      if (!save) return { version: version(snap), rows };
      const row = rows.find((x) => x.batchId === d.batchId);
      requireState(
        row && row.quantity - row.returned >= d.quantity,
        'Quantity exceeds remaining allocation.',
      );
      const i = lines.get(row.productId)!,
        batch = db.doc('inventoryBatches/' + row.batchId),
        b = (await tx.get(batch)).data()!;
      const restock = d.disposition === 'restock',
        next = b.remainingQty + d.quantity;
      if(restock){const mirror=(await tx.get(db.doc('posStockBatches/'+row.batchId))).data();requireState(mirror&&!Object.hasOwn(b,'openingStockClosedId')&&!Object.hasOwn(mirror,'openingStockClosedId'),'Original stock was closed during opening-stock cutover. Use quarantine or ask inventory to review a new receiving batch; no credit or stock was posted.');}
      requireState(
        !restock || (b.expiryDate >= today() && units(next) <= units(b.quantityReceived)),
        'Expired or over-capacity batch. Review quarantine.',
      );
      const prior = byProduct.get(row.productId) ?? 0,
        price = money(i.unitPrice),
        amount = price * d.quantity;
      const taxable = (q: number) => Math.round((price * q * 100) / (100 + i.gstRate));
      const taxBase = taxable(prior + d.quantity) - taxable(prior);
      credit += amount;
      requireState(amount > 0 && credit <= gross, 'Invalid credit.');
      const due = Math.max(0, gross - credit - paid) / 100;
      // Finance must reserve an unused series and provision its counter before stock activation.
      const { series, serial, creditNoteNo, day } = await nextCredit(db, tx);
      const result = {
        returnNo: 'SR-' + day.replaceAll('-', '') + '-' + key.slice(0, 12).toUpperCase(),
        creditNoteNo,
      };
      tx.update(series, { last: serial, lastReturnId: key, updatedBy: uid, updatedAt: stamp() });
      const meta = { createdAt: stamp(), createdBy: uid },
        updated = { updatedAt: stamp(), updatedBy: uid };
      const common = {
        batchId: row.batchId,
        batchNo: b.batchNo ?? '',
        productId: row.productId,
        productName: i.productName ?? '',
        sku: i.sku ?? '',
        quantity: d.quantity,
        creditNoteId: key,
        saleReturnId: key,
        ...meta,
      };
      const payload = {
        ...common,
        ...result,
        saleId: snap.id,
        invoiceNo: s.invoiceNo,
        customerId: s.customerId ?? '',
        customerName: s.customerName ?? '',
        customerMobile: s.customerMobile ?? '',
        sourceMovementId: row.id,
        progressId: row.id,
        inventoryMovementId: key,
        editHistoryId: s.lastEditHistoryId,
        hsn: i.hsn ?? '',
        unit: i.unit ?? 'pcs',
        unitPrice: i.unitPrice,
        gstRate: i.gstRate,
        taxableAmount: taxBase / 100,
        taxAmount: (amount - taxBase) / 100,
        totalAmount: amount / 100,
        taxType: s.gstSnapshot.placeOfSupplyStateCode === s.gstSnapshot.sellerStateCode ? 'intra' : 'inter',
        reason: d.reason,
        note: d.note,
        returnDate: d.returnDate,
        disposition: d.disposition,
        restockStatus: restock ? 'restocked' : 'quarantined',
      };
      for (const table of ['salesReturns', 'customerCreditNotes'])
        tx.create(db.doc(table + '/' + key), payload);
      tx.create(db.doc('inventoryMovements/' + key), {
        ...common,
        type: restock ? 'customer_return_in' : 'customer_return_quarantine',
        availableStockEffect: restock,
        referenceNo: result.creditNoteNo,
        originalInvoiceNo: s.invoiceNo,
        sourceType: 'sales_return',
        sourceId: key,
        sourceDocumentNo: result.returnNo,
        movementDate: d.returnDate,
      });
      if (restock)
        for (const table of ['inventoryBatches', 'posStockBatches'])
          tx.update(db.doc(table + '/' + row.batchId), {
            remainingQty: next,
            status: 'active',
            lastMovementId: key,
            lastSalesReturnId: key,
            ...updated,
          });
      tx.set(
        db.doc('salesReturnProgress/' + row.id),
        {
          saleId: snap.id,
          sourceMovementId: row.id,
          batchId: row.batchId,
          productId: row.productId,
          sourceQuantity: row.quantity,
          invoiceNo: s.invoiceNo,
          originalMovementId: row.id,
          returnedQty: row.returned + d.quantity,
          lastReturnId: key,
          lastReturnQty: d.quantity,
          ...updated,
          ...(!row.returned ? meta : {}),
        },
        { merge: true },
      );
      tx.update(snap.ref, {
        creditNoteAmount: credit / 100,
        creditNoteByProduct: {
          ...s.creditNoteByProduct,
          [row.productId]: (price * (prior + d.quantity)) / 100,
        },
        balanceDue: due,
        netBalanceDue: due,
        customerCreditBalance: Math.max(0, paid + credit - gross) / 100,
        paymentStatus: due === 0 ? 'paid' : paid ? 'partial' : 'unpaid',
        lastCreditNoteId: key,
        ...updated,
      });
      tx.create(receipt, { digest, result, saleId: snap.id, ...meta });
      return result;
    });
  },
);
