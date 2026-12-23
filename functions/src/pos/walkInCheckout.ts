// Review only. Deliberately absent from index.ts until all POS workflows are covered.
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { resolveActiveRole } from '../auth/roleClaims.js';

type Line = { productId: string; quantity: number; saleUnit: 'pack' | 'piece'; expectedPaise: number };
type Checkout = {
  requestId: string;
  offline: boolean;
  channel: 'store' | 'exhibition';
  eventId: string | null;
  saleDate: string;
  paymentMode: 'Cash';
  lines: Line[];
};
const id = (s: unknown) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s);
function input(ok: unknown): asserts ok {
  if (!ok) throw new HttpsError('invalid-argument', 'Invalid walk-in checkout');
}
function current(ok: unknown): asserts ok {
  if (!ok) throw new HttpsError('failed-precondition', 'Checkout data changed or unavailable');
}
function exact(value: unknown, keys: string[]) {
  input(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  );
}
function parse(value: unknown): Checkout {
  exact(value, ['requestId', 'offline', 'channel', 'eventId', 'saleDate', 'paymentMode', 'lines']);
  const { requestId, offline, channel, eventId, saleDate, paymentMode, lines } = value as Checkout;
  input(typeof requestId === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId));
  input(typeof offline === 'boolean' && paymentMode === 'Cash' && typeof saleDate === 'string');
  input(channel === 'store' ? eventId === null : channel === 'exhibition' && id(eventId));
  input(Array.isArray(lines) && lines.length && lines.length <= 30);
  const seen = new Set<string>();
  return {
    requestId,
    offline,
    channel,
    eventId,
    saleDate,
    paymentMode,
    lines: lines.map((line) => {
      exact(line, ['productId', 'quantity', 'saleUnit', 'expectedPaise']);
      const { productId, quantity, saleUnit, expectedPaise } = line;
      input(id(productId) && !seen.has(productId) && ['pack', 'piece'].includes(saleUnit));
      seen.add(productId);
      input(Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 10000);
      input(Number.isSafeInteger(expectedPaise) && expectedPaise > 0 && expectedPaise <= 1e9);
      return { productId, quantity, saleUnit, expectedPaise };
    }),
  };
}

const scale = 100_000_000;
const stamp = FieldValue.serverTimestamp;
export const walkInCheckout = onCall<Checkout>(async (request) => {
  const uid = request.auth?.uid;
  if (!uid || !id(uid)) throw new HttpsError('unauthenticated', 'Staff login required');
  const payload = parse(request.data);
  const { channel, eventId, lines, offline, requestId, saleDate, paymentMode } = payload;
  const db = getFirestore();
  const sales = db.collection('sales');
  const sale = sales.doc((offline ? 'offline_' : 'pos_') + requestId);
  const receipt = db.collection('posCheckoutReceipts').doc(requestId);
  const intent = JSON.stringify(payload);
  return db.runTransaction(async (tx) => {
    const role = resolveActiveRole((await tx.get(db.doc('users/' + uid))).data());
    if (!role || !['cashier', 'manager', 'owner', 'super_admin'].includes(role))
      throw new HttpsError('permission-denied', 'Active billing role required');
    const previous = (await tx.get(receipt)).data();
    if (previous) {
      current(previous.uid === uid && previous.intent === intent && previous.saleId === sale.id);
      return { saleId: sale.id, invoiceNo: String(previous.invoiceNo) };
    }
    current(!(await tx.get(sale)).exists);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    current(saleDate === today);
    const start = Number(today.slice(0, 4)) - Number(Number(today.slice(5, 7)) < 4);
    const financialYear = start + '-' + String(start + 1).slice(-2);
    const counter = db.doc('invoiceSequences/' + channel + '_' + financialYear.replace('-', '_'));
    const sequence = (await tx.get(counter)).data();
    const last = sequence ? sequence.lastNumber : 0;
    current(!sequence || (sequence.series === channel && sequence.financialYear === financialYear));
    current(Number.isSafeInteger(last) && last >= 0 && last < 999999);
    const settings = (await tx.get(db.doc('businessSettings/invoice'))).data() ?? {};
    current(
      !settings.paymentMethods ||
        (Array.isArray(settings.paymentMethods) &&
          (!settings.paymentMethods.length || settings.paymentMethods.includes('Cash'))),
    );
    const prefix = settings[channel + 'InvoicePrefix'] ?? (eventId ? 'EX-' : 'INV-');
    current(typeof prefix === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(prefix));
    const series = prefix + financialYear + '/';
    const invoiceNo = series + String(last + 1).padStart(6, '0');
    // Fail closed on a lagging counter. Reconciliation remains separate (#215).
    current(
      (
        await tx.get(
          sales
            .where('invoiceNo', '>=', invoiceNo)
            .where('invoiceNo', '<=', series + '999999')
            .limit(1),
        )
      ).empty,
    );
    const event = eventId
      ? (await tx.get(db.collection('exhibitionEvents').where('status', '==', 'active').limit(51))).docs
      : [];
    current(event.length <= 50);
    const active = event.filter((d) => d.get('startDate') <= today && today <= d.get('endDate'));
    const e = active[0]?.data();
    if (eventId) current(active.length === 1 && active[0].id === eventId && e.state === 'Karnataka');

    const items = [];
    const deductions = [];
    const shortages = [];
    let gross = 0,
      tax = 0,
      central = 0;
    for (const { productId, quantity, saleUnit, expectedPaise } of lines) {
      const p = (await tx.get(db.doc('products/' + productId))).data();
      current(p && p.status === 'active' && typeof p.name === 'string' && typeof p.sku === 'string');
      const piece = saleUnit === 'piece';
      const divisor = piece ? p.piecesPerPack : 1;
      const unitPrice = piece ? p.piecePrice : p.retailPrice;
      current(Number.isSafeInteger(divisor) && divisor >= (piece ? 2 : 1) && divisor <= 10000);
      current(
        unitPrice === expectedPaise / 100 && Number.isFinite(p.gstRate) && p.gstRate >= 0 && p.gstRate <= 100,
      );
      current(Number.isFinite(p.purchaseCost) && p.purchaseCost >= 0 && p.purchaseCost <= 1e9);
      const required = Math.round((quantity * scale) / divisor);
      let needed = required;
      const batches = await tx.get(
        db.collection('inventoryBatches').where('productId', '==', productId).limit(151),
      );
      current(batches.size <= 150);
      for (const batch of batches.docs) {
        const expiry = batch.get('expiryDate');
        if (expiry != null && expiry !== '') {
          current(
            typeof expiry === 'string' &&
              Number.isFinite(Date.parse(expiry)) &&
              new Date(expiry).toISOString().slice(0, 10) === expiry,
          );
        }
      }
      const eligible = batches.docs
        .filter((b) => b.get('status') === 'active' && (!b.get('expiryDate') || b.get('expiryDate') >= today))
        .sort(
          (a, b) =>
            String(a.get('expiryDate') || '9999-12-31').localeCompare(b.get('expiryDate') || '9999-12-31') ||
            String(a.get('receivedDate') || '').localeCompare(b.get('receivedDate') || '') ||
            a.id.localeCompare(b.id),
        );
      for (const batch of eligible) {
        if (!needed) break;
        const projection = db.doc('posStockBatches/' + batch.id);
        const projected = await tx.get(projection);
        current(
          projected.exists &&
            ['remainingQty', 'productId', 'status', 'expiryDate', 'warehouseId', 'exhibitionId'].every(
              (k) => projected.get(k) === batch.get(k),
            ),
        );
        const available = Math.round(batch.get('remainingQty') * scale);
        current(
          Number.isSafeInteger(available) &&
            available >= 0 &&
            available / scale === batch.get('remainingQty'),
        );
        const take = Math.min(available, needed);
        if (!take) continue;
        deductions.push({ batch, projection, p, take, remainingQty: (available - take) / scale });
        current(deductions.length <= 150);
        needed -= take;
      }
      current(!needed || eventId);
      if (needed) shortages.push({ productId, quantity: needed / scale });
      const amount = quantity * expectedPaise;
      const taxable = Math.round(amount / (1 + p.gstRate / 100));
      const lineTax = amount - taxable,
        cgst = Math.round(lineTax / 2);
      gross += amount;
      tax += lineTax;
      central += cgst;
      items.push({
        productId,
        productName: p.name,
        sku: p.sku,
        category: p.category ?? 'General',
        subcategory: p.subcategory ?? '',
        hsn: p.hsnCode ?? p.hsn ?? '',
        saleUnit,
        quantity,
        unit: piece ? 'piece' : (p.unit ?? 'pcs'),
        piecesPerPack: piece ? divisor : null,
        stockQuantity: required / scale,
        unitPrice,
        masterUnitPrice: unitPrice,
        lineTotal: amount / 100,
        lineType: 'sale',
        isFree: false,
        gstRate: p.gstRate,
        costSnapshot: {
          unitCost: Math.round((p.purchaseCost / divisor) * 1e4) / 1e4,
          lineCost: Math.round(((quantity * p.purchaseCost) / divisor) * 100) / 100,
          source: 'product_master_at_sale',
        },
        gstSnapshot: {
          calculation: 'inclusive',
          placeOfSupplyStateCode: '29',
          taxType: p.gstRate ? 'cgst_sgst' : 'none',
          taxableValue: taxable / 100,
          cgst: cgst / 100,
          sgst: (lineTax - cgst) / 100,
          igst: 0,
          totalTax: lineTax / 100,
          grossValue: amount / 100,
        },
        ...(eventId
          ? {
              stockFulfilment: {
                status: needed ? 'shortage_pending' : 'stock_fulfilled',
                allocatedFromStock: (required - needed) / scale,
                pendingQuantity: needed / scale,
              },
            }
          : {}),
      });
    }

    for (const { batch, projection, p, take, remainingQty } of deductions) {
      const movement = db.collection('inventoryMovements').doc();
      const patch = {
        remainingQty,
        status: remainingQty ? 'active' : 'depleted',
        updatedAt: stamp(),
        lastMovementId: movement.id,
        lastSaleId: sale.id,
      };
      tx.update(batch.ref, { ...patch, updatedBy: uid });
      tx.update(projection, patch);
      tx.create(movement, {
        type: 'sales_out',
        channel,
        batchId: batch.id,
        batchNo: batch.get('batchNo') ?? '',
        productId: batch.get('productId'),
        productName: p.name,
        sku: p.sku,
        quantity: take / scale,
        movementDate: saleDate,
        referenceNo: invoiceNo,
        sourceType: 'pos_sale',
        sourceId: sale.id,
        sourceDocumentNo: invoiceNo,
        note: 'POS ' + channel + ' sale',
        createdBy: uid,
        createdAt: stamp(),
      });
    }
    tx.set(
      counter,
      {
        series: channel,
        financialYear,
        lastNumber: last + 1,
        lastInvoiceNo: invoiceNo,
        lastSaleId: sale.id,
        updatedAt: stamp(),
        updatedBy: uid,
        ...(!sequence ? { createdAt: stamp(), createdBy: uid } : {}),
      },
      { merge: true },
    );
    tx.create(sale, {
      invoiceNo,
      invoiceSequenceId: counter.id,
      invoiceSequenceNumber: last + 1,
      channel,
      transactionChannel: channel,
      status: 'completed',
      paymentMode,
      paymentStatus: 'paid',
      paidAmount: gross / 100,
      balanceDue: 0,
      dueDate: '',
      customerId: null,
      customerType: 'retail',
      customerName: 'Walk-in Customer',
      customerMobile: '',
      customerAlternateMobile: '',
      customerGstin: '',
      customerState: 'Karnataka',
      customerStateCode: '29',
      customerAddress: eventId ? [e.venue, e.city, e.state, e.pincode].filter(Boolean).join(', ') : '',
      items,
      subtotal: gross / 100,
      total: gross / 100,
      currency: 'INR',
      saleDate,
      invoiceIssueDate: today,
      saleDateBackdated: false,
      invoiceIssuedAt: stamp(),
      createdAt: stamp(),
      createdBy: uid,
      gstSnapshot: {
        version: 1,
        calculation: 'inclusive',
        sellerStateCode: '29',
        placeOfSupplyStateCode: '29',
        taxType: central ? 'cgst_sgst' : 'none',
        taxableValue: (gross - tax) / 100,
        cgst: central / 100,
        sgst: (tax - central) / 100,
        igst: 0,
        totalTax: tax / 100,
        grossValue: gross / 100,
        capturedAt: stamp(),
      },
      ...(offline ? { offlineQueueId: requestId, offlineQueuedByUid: uid } : {}),
      ...(eventId
        ? {
            acquisitionSource: 'exhibition',
            exhibitionId: eventId,
            exhibitionName: e.eventName,
            exhibitionVenue: e.venue,
            exhibitionCity: e.city,
            exhibitionState: e.state,
            exhibitionPincode: e.pincode,
            exhibitionStartDate: e.startDate,
            exhibitionEndDate: e.endDate,
            stockOverride: {
              type: 'exhibition_overstock',
              date: today,
              enabled: true,
              expiresOn: new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10),
              note: 'Unallocated quantity requires fulfilment.',
            },
            stockFulfilmentStatus: shortages.length ? 'shortage_pending' : 'stock_fulfilled',
            stockShortageLines: shortages,
          }
        : {}),
    });
    tx.create(receipt, { uid, intent, saleId: sale.id, invoiceNo, createdAt: stamp() });
    return { saleId: sale.id, invoiceNo };
  });
});
