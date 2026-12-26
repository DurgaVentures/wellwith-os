import {channelWarehouse,canonicalWarehousePair} from '../inventory/channelWarehouse.js';
// Review only. Deliberately absent from index.ts until all POS workflows are covered.
import { callableCors } from '../config/cors.js';
import { createHash } from 'node:crypto';
import { Timestamp, FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { resolveActiveRole } from '../auth/roleClaims.js';

const paidMethods = ['Cash', 'UPI', 'Card', 'Bank transfer'] as const;
type Tender = { method: (typeof paidMethods)[number]; paise: number; reference: string };
type Shipping = { address: string; city: string; state: string; pincode: string; postOffice: string };
type Line = {
  productId: string;
  quantity: number;
  saleUnit: 'pack' | 'piece';
  expectedPaise: number;
  // expectedPaise guards the master price. Final price and free intent are independent.
  finalPaise?: number;
  isFree?: boolean;
};
type Checkout = {
  requestId: string;
  offline: boolean;
  // Local queue provenance is untrusted audit metadata, never authorization.
  queuedByUid?: string;
  channel: 'store' | 'exhibition' | 'online' | 'b2b';
  eventId: string | null;
  saleDate: string;
  paymentMode: Tender['method'] | 'Cheque' | 'Split' | 'COD' | 'Credit';
  paymentConfirmed: boolean;
  tenders?: Tender[];
  dueDate?: string;
  customer?: { id: string; mobile: string; name?: string; alternateMobile?: string };
  shipping?: Shipping;
  leadId?: string;
  saleDateReason?: string;
  lines: Line[];
};
const id = (s: unknown) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s);
function input(ok: unknown): asserts ok {
  if (!ok) throw new HttpsError('invalid-argument', 'Invalid POS checkout');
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
function validDate(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  );
}
function filled(v: unknown): v is string {
  return typeof v === 'string' && !!v.trim();
}
function parse(value: unknown): Checkout {
  input(value && typeof value === 'object');
  const optional = [
    'queuedByUid',
    'customer',
    'shipping',
    'leadId',
    'dueDate',
    'tenders',
    'saleDateReason',
  ].filter((k) => Object.hasOwn(value, k));
  exact(value, [
    'requestId',
    'offline',
    'channel',
    'eventId',
    'saleDate',
    'paymentMode',
    'paymentConfirmed',
    'lines',
    ...optional,
  ]);
  const {
    requestId,
    offline,
    channel,
    eventId,
    saleDate,
    paymentMode,
    lines,
    customer,
    shipping,
    leadId,
    dueDate,
    tenders,
    paymentConfirmed,
    saleDateReason,
    queuedByUid,
  } = value as Checkout;
  input(typeof requestId === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId));
  input(typeof offline === 'boolean' && validDate(saleDate));
  input(
    channel === 'exhibition'
      ? id(eventId) || eventId === ''
      : ['online', 'store', 'b2b'].includes(channel) && eventId === null,
  );
  input([...paidMethods, 'Credit', 'COD', 'Cheque', 'Split'].includes(paymentMode));
  const unpaid = paymentMode === 'Credit' || paymentMode === 'COD';
  input(typeof paymentConfirmed === 'boolean' && (unpaid || paymentConfirmed));
  input(queuedByUid === undefined || (offline && id(queuedByUid)));
  input(!offline || (!leadId && (unpaid || paymentMode === 'Cash')));
  input(paymentMode === 'Credit' ? !!customer && validDate(dueDate) : dueDate === undefined);
  input(paymentMode !== 'COD' || channel === 'online');
  input(leadId === undefined || (id(leadId) && !!customer));
  input(saleDateReason === undefined || typeof saleDateReason === 'string');
  if (customer !== undefined) {
    input(customer && typeof customer.mobile === 'string' && /^\d{10}$/.test(customer.mobile));
    if (customer.name !== undefined) {
      exact(customer, ['id', 'mobile', 'name', 'alternateMobile']);
      input(
        customer.id === 'mobile_' + customer.mobile &&
          filled(customer.name) &&
          typeof customer.alternateMobile === 'string' &&
          (!customer.alternateMobile || /^[0-9+\-\s]{8,15}$/.test(customer.alternateMobile)),
      );
      input(paymentMode !== 'Credit');
    } else {
      exact(customer, ['id', 'mobile']);
      input(id(customer.id));
    }
  }
  if (channel === 'online') {
    input(customer && shipping);
    exact(shipping, ['address', 'city', 'state', 'pincode', 'postOffice']);
    input(Object.values(shipping).every(filled) && /^\d{6}$/.test(shipping.pincode));
  } else input(shipping === undefined);
  if (paymentMode === 'Split') {
    input(Array.isArray(tenders) && tenders.length >= 2 && tenders.length <= 4);
    for (const t of tenders) {
      exact(t, ['method', 'paise', 'reference']);
      input(
        paidMethods.includes(t.method) &&
          Number.isSafeInteger(t.paise) &&
          t.paise > 0 &&
          typeof t.reference === 'string' &&
          t.reference.length <= 64,
      );
    }
  } else input(tenders === undefined);
  input(Array.isArray(lines) && lines.length && lines.length <= 30);
  const seen = new Set<string>();
  return {
    requestId,
    offline,
    channel,
    eventId,
    saleDate,
    paymentMode,
    paymentConfirmed,
    leadId,
    dueDate,
    saleDateReason,
    queuedByUid,
    customer: customer && {
      id: customer.id,
      mobile: customer.mobile,
      name: customer.name?.trim(),
      alternateMobile: customer.alternateMobile?.trim(),
    },
    shipping: shipping && {
      address: shipping.address.trim(),
      city: shipping.city.trim(),
      state: shipping.state.trim(),
      pincode: shipping.pincode,
      postOffice: shipping.postOffice.trim(),
    },
    tenders: tenders?.map(({ method, paise, reference }) => ({ method, paise, reference: reference.trim() })),
    lines: lines.map((line) => {
      input(line && typeof line === 'object');
      exact(line, [
        'productId',
        'quantity',
        'saleUnit',
        'expectedPaise',
        ...['isFree', 'finalPaise'].filter((k) => Object.hasOwn(line, k)),
      ]);
      const { isFree, finalPaise } = line;
      input(isFree === undefined || typeof isFree === 'boolean');
      input(
        finalPaise === undefined ||
          (Number.isSafeInteger(finalPaise) &&
            finalPaise <= 1e9 &&
            (isFree ? finalPaise === 0 : finalPaise > 0)),
      );
      const { productId, quantity, saleUnit, expectedPaise } = line;
      input(id(productId) && !seen.has(productId) && ['pack', 'piece'].includes(saleUnit));
      seen.add(productId);
      input(Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 10000);
      input(Number.isSafeInteger(expectedPaise) && expectedPaise > 0 && expectedPaise <= 1e9);
      return { productId, quantity, saleUnit, expectedPaise, isFree, finalPaise };
    }),
  };
}

const INDIA_STATE_CODES: Record<string, string> = {
  'andhra pradesh': '37',
  'arunachal pradesh': '12',
  assam: '18',
  bihar: '10',
  chhattisgarh: '22',
  goa: '30',
  gujarat: '24',
  haryana: '06',
  'himachal pradesh': '02',
  jharkhand: '20',
  karnataka: '29',
  kerala: '32',
  'madhya pradesh': '23',
  maharashtra: '27',
  manipur: '14',
  meghalaya: '17',
  mizoram: '15',
  nagaland: '13',
  odisha: '21',
  punjab: '03',
  rajasthan: '08',
  sikkim: '11',
  'tamil nadu': '33',
  telangana: '36',
  tripura: '16',
  'uttar pradesh': '09',
  uttarakhand: '05',
  'west bengal': '19',
  'andaman and nicobar islands': '35',
  chandigarh: '04',
  'dadra and nagar haveli and daman and diu': '26',
  delhi: '07',
  'jammu and kashmir': '01',
  ladakh: '38',
  lakshadweep: '31',
  puducherry: '34',
};
function normalizeIndianMobile(value: unknown): string {
  let mobile = String(value ?? '').replace(/\D/g, '');
  if (mobile.length === 12 && mobile.startsWith('91')) mobile = mobile.slice(2);
  if (mobile.length === 11 && mobile.startsWith('0')) mobile = mobile.slice(1);
  return mobile;
}
// Normalize aliases recognized by Inventory.svelte. Preserve unassigned
// legacy stock without treating unknown named warehouses as interchangeable.
function warehouseKey(value: unknown) {
  current(value == null || typeof value === 'string');
  const key = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (key.includes('exhibition')) return 'exhibition';
  if (key.includes('online') || key.includes('ecom')) return 'online';
  if (key === 'store' || key.includes('storewarehouse') || key === 'physicalstore') return 'store';
  current(!value);
  return '';
}
const scale = 100_000_000;
const stamp = FieldValue.serverTimestamp;
async function allocateNumber(
  tx: FirebaseFirestore.Transaction,
  sales: FirebaseFirestore.CollectionReference,
  counter: FirebaseFirestore.DocumentReference,
  series: string,
  last: number,
) {
  // All writers contend on the same channel/FY counter. Probe only the
  // candidate and later records. A metadata probe also covers prefix changes.
  // Older integrity problems belong to the separate #215 audit.
  const next = last + 1;
  const candidate = series + String(next).padStart(6, '0');
  const [printed, linked] = await Promise.all([
    tx.get(
      sales
        .where('invoiceNo', '>=', candidate)
        .where('invoiceNo', '<=', series + '\uf8ff')
        .limit(1)
        .select('invoiceNo'),
    ),
    tx.get(
      sales
        .where('invoiceSequenceId', '==', counter.id)
        .where('invoiceSequenceNumber', '>=', next)
        .limit(1)
        .select('invoiceSequenceNumber'),
    ),
  ]);
  if (!printed.empty || !linked.empty)
    throw new HttpsError(
      'failed-precondition',
      'Invoice sequence conflicts with recorded sales. Ask Super Admin to reconcile this series.',
    );
  return candidate;
}
export const walkInCheckout = onCall<Checkout | { statusRequestId: string }>({region:'asia-south1',cors:callableCors},async (request) => {
  const uid = request.auth?.uid;
  if (!uid || !id(uid)) throw new HttpsError('unauthenticated', 'Staff login required');
  // A lost or interrupted response is not proof that a sale failed. An
  // authenticated creator may reconcile their receipt without submitting again.
  if (request.data && typeof request.data === 'object' && Object.hasOwn(request.data, 'statusRequestId')) {
    exact(request.data, ['statusRequestId']);
    const statusRequestId = (request.data as { statusRequestId: string }).statusRequestId;
    input(typeof statusRequestId === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(statusRequestId));
    const db = getFirestore();
    const profile = (await db.doc('users/' + uid).get()).data();
    if (!resolveActiveRole(profile)) throw new HttpsError('permission-denied', 'Active POS role required');
    const receipt = (await db.doc('posCheckoutReceipts/' + statusRequestId).get()).data();
    // Do not disclose another operator's receipt or treat a missing receipt as
    // proof a concurrent in-flight transaction cannot still commit.
    if (!receipt || receipt.uid !== uid) return { status: 'unknown' };
    current(id(receipt.saleId) && filled(receipt.invoiceNo));
    const sale = (await db.doc('sales/' + receipt.saleId).get()).data();
    current(sale && sale.createdBy === uid && sale.invoiceNo === receipt.invoiceNo);
    return { status: 'committed', saleId: receipt.saleId, invoiceNo: receipt.invoiceNo };
  }
  const payload = parse(request.data);
  const {
    channel,
    eventId,
    lines,
    offline,
    requestId,
    saleDate,
    paymentMode,
    customer,
    shipping,
    leadId,
    dueDate,
    tenders,
    saleDateReason,
    queuedByUid,
  } = payload;
  const db = getFirestore();
  const sales = db.collection('sales');
  const sale = sales.doc(leadId ? 'crm_' + leadId : (offline ? 'offline_' : 'pos_') + requestId);
  const receipt = db.collection('posCheckoutReceipts').doc(requestId);
  const intent = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const result = await db.runTransaction(async (tx) => {
    const profile = (await tx.get(db.doc('users/' + uid))).data();
    const role = resolveActiveRole(profile);
    if (
      !role ||
      (role === 'telecaller' && channel !== 'online') ||
      (leadId && !['manager', 'marketing', 'owner', 'super_admin', 'telecaller'].includes(role))
    )
      throw new HttpsError('permission-denied', 'Active POS role required');
    // Never use an unverified queue author as permission to replay someone else's sale.
    const wrongOperator = () =>
      new HttpsError(
        'failed-precondition',
        'Offline order belongs to another operator. Sign in as the original operator or reconcile the existing invoice before retrying.',
      );
    if (queuedByUid && queuedByUid !== uid) throw wrongOperator();
    const previous = (await tx.get(receipt)).data();
    if (previous) {
      if (offline && previous.uid !== uid) throw wrongOperator();
      current(previous.uid === uid && previous.intent === intent && previous.saleId === sale.id);
      return { saleId: sale.id, invoiceNo: String(previous.invoiceNo) };
    }
    const prior = (await tx.get(sale)).data();
    // Old clients wrote the queue ID directly to sales, before receipts existed.
    if (prior) {
      if (offline && (prior.createdBy !== uid || prior.offlineQueuedByUid !== uid)) throw wrongOperator();
      current(
        offline &&
          prior.offlineQueueId === requestId &&
          prior.offlineQueuedByUid === (queuedByUid ?? uid) &&
          prior.channel === channel &&
          prior.paymentMode === paymentMode &&
          prior.saleDate === saleDate &&
          prior.status === 'completed' &&
          filled(prior.invoiceNo) &&
          (prior.customerId ?? null) === (customer?.id ?? null) &&
          (prior.exhibitionId ?? null) === eventId &&
          (prior.dueDate ?? '') === (dueDate ?? '') &&
          (!shipping ||
            (prior.shippingAddress === shipping.address &&
              prior.shippingCity === shipping.city &&
              prior.shippingState === shipping.state &&
              prior.shippingPincode === shipping.pincode &&
              prior.shippingPostOffice === shipping.postOffice)) &&
          Array.isArray(prior.items) &&
          prior.items.length === lines.length &&
          lines.every((line, i) => {
            const item = prior.items[i];
            return (
              item?.productId === line.productId &&
              item.quantity === line.quantity &&
              item.saleUnit === line.saleUnit &&
              !!item.isFree === !!line.isFree &&
              item.unitPrice === (line.isFree ? 0 : (line.finalPaise ?? line.expectedPaise) / 100)
            );
          }),
      );
      return { saleId: sale.id, invoiceNo: prior.invoiceNo };
    }
    const exhibition = channel === 'exhibition';
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const offset = (Date.parse(saleDate) - Date.parse(today)) / 86400000;
    current(offset >= -30 && offset <= (exhibition ? 1 : 0));
    const overstock = exhibition && offset >= 0;
    if (dueDate) current(dueDate >= today);
    const start = Number(today.slice(0, 4)) - Number(Number(today.slice(5, 7)) < 4);
    const financialYear = start + '-' + String(start + 1).slice(-2);
    const counter = db.doc('invoiceSequences/' + channel + '_' + financialYear.replace('-', '_'));
    const sequence = (await tx.get(counter)).data();
    const last = sequence ? sequence.lastNumber : 0;
    current(!sequence || (sequence.series === channel && sequence.financialYear === financialYear));
    current(Number.isSafeInteger(last) && last >= 0 && last < 999999);
    const settings = (await tx.get(db.doc('businessSettings/invoice'))).data() ?? {};
    current(settings.paymentMethods === undefined || Array.isArray(settings.paymentMethods));
    const enabled = settings.paymentMethods?.length ? settings.paymentMethods : [...paidMethods, 'Credit'];
    current(paymentMode === 'COD' || paymentMode === 'Split' || enabled.includes(paymentMode));
    // Match the prefix validation in Settings before selecting the channel.
    const prefixes = { store: 'INV-', online: 'ONL-', b2b: 'B2B-', exhibition: 'EX-' };
    const seenPrefixes = new Set<string>();
    for (const key of Object.keys(prefixes) as Checkout['channel'][]) {
      const configured = settings[key + 'InvoicePrefix'] ?? prefixes[key];
      current(typeof configured === 'string' && /^[A-Za-z0-9_-]{1,12}$/.test(configured));
      current(!seenPrefixes.has(configured.toUpperCase()));
      seenPrefixes.add(configured.toUpperCase());
      prefixes[key] = key === 'b2b' && configured.toLowerCase() === 'b2b-' ? 'B2B-' : configured;
    }
    const prefix = prefixes[channel];
    const series = prefix + financialYear + '/';

    const invoiceNo = await allocateNumber(tx, sales, counter, series, last);
    const event = exhibition
      ? (await tx.get(db.collection('exhibitionEvents').where('status', '==', 'active').limit(51))).docs
      : [];
    current(event.length <= 50);
    const active = event.filter((d) => d.get('startDate') <= today && today <= d.get('endDate'));
    let e = active[0]?.data();
    if (exhibition) {
      current(active.length <= 1);
      if (active.length === 1) current(active[0].id === eventId);
      else {
        const legacy = settings.activeExhibition;
        current(
          eventId === '' &&
            legacy?.enabled === true &&
            validDate(legacy.startDate) &&
            validDate(legacy.endDate) &&
            legacy.startDate <= today &&
            today <= legacy.endDate,
        );
        // A canonical event with the same identity controls the lifecycle irrespective of status.
        // Query by start date only (single-field index), normalize name in memory, and fail closed if ambiguous.
        const imported = (await tx.get(db.collection('exhibitionEvents').where('startDate', '==', legacy.startDate).limit(51))).docs;
        current(imported.length <= 50);
        const legacyName = String(legacy.name ?? '').trim().toLowerCase();
        current(!imported.some(d => String(d.get('eventName') ?? '').trim().toLowerCase() === legacyName && d.get('endDate') === legacy.endDate));
        e = {
          eventName: legacy.name,
          venue: legacy.venue,
          city: legacy.city,
          state: legacy.state,
          pincode: legacy.pincode,
          startDate: legacy.startDate,
          endDate: legacy.endDate,
        };
      }
      current(filled(e.state) && filled(e.eventName));
      e = { ...e, venue: e.venue ?? '', city: e.city ?? '', pincode: e.pincode ?? '' };
    }

    const customerRef = customer ? db.doc('customers/' + customer.id) : null;
    const saved = customerRef ? (await tx.get(customerRef)).data() : undefined;
    const c =
      saved ??
      (customer?.name
        ? {
            name: customer.name,
            mobile: customer.mobile,
            mobileNormalized: customer.mobile,
            alternateMobile: customer.alternateMobile,
            type: channel === 'online' || channel === 'b2b' ? channel : 'retail',
            email: '',
            gstin: '',
            billingAddress: '',
            shippingAddress: shipping?.address ?? '',
            city: shipping?.city ?? '',
            state: shipping?.state ?? '',
            stateCode: shipping ? INDIA_STATE_CODES[shipping.state.toLowerCase()] : '',
            pincode: shipping?.pincode ?? '',
            postOffice: shipping?.postOffice ?? '',
            notes: 'Created automatically from POS checkout.',
            status: 'active',
            acquisitionChannel: channel,
            acquisitionSource: channel,
            ...(exhibition
              ? {
                  acquisitionEventId: eventId,
                  acquisitionEventName: e.eventName,
                  acquisitionEventCity: e.city,
                }
              : {}),
            totalOrders: 0,
          }
        : undefined);
    const mobile = customer?.mobile ?? '';
    if (customer) {
      current(
        c &&
          c.status === 'active' &&
          filled(c.name) &&
          normalizeIndianMobile(c.mobile) === mobile &&
          (!c.mobileNormalized || c.mobileNormalized === mobile),
      );
      current(
        Number.isSafeInteger(c.totalOrders ?? 0) &&
          (c.totalOrders ?? 0) >= 0 &&
          (c.totalOrders ?? 0) < Number.MAX_SAFE_INTEGER,
      );
      const matches = await tx.get(
        db.collection('customers').where('mobileNormalized', '==', mobile).limit(2),
      );
      current(matches.docs.every((d) => d.id === customer.id));
      // Legacy profiles may omit mobileNormalized. Reject aliases instead of
      // silently selecting another customer or creating a second identity.
      const aliases = await tx.get(
        db
          .collection('customers')
          .where('mobile', 'in', [
            mobile,
            '0' + mobile,
            '91' + mobile,
            '+91' + mobile,
            '+91 ' + mobile,
            '+91-' + mobile,
          ])
          .limit(2),
      );
      current(aliases.docs.every((d) => d.id === customer.id));
      if (saved && customer.name) current(saved.name.trim() === customer.name);
    }
    const customerType = channel === 'online' || channel === 'b2b' ? channel : (c?.type ?? 'retail');
    const state = shipping?.state ?? e?.state ?? (c?.state || 'Karnataka');
    current(typeof state === 'string');
    const code = INDIA_STATE_CODES[state.trim().toLowerCase()];
    const place = shipping || exhibition ? code : c?.stateCode || code || '29';
    current(Object.values(INDIA_STATE_CODES).includes(place));
    const local = place === '29';
    const posLead = customer ? db.doc('leads/pos_mobile_' + mobile) : null;
    const existingPos = posLead ? (await tx.get(posLead)).data() : null;
    if (existingPos)
      current(
        (!existingPos.customerId || existingPos.customerId === customer?.id) &&
          normalizeIndianMobile(existingPos.mobile) === mobile,
      );
    const assignment = customer ? (await tx.get(db.doc('businessSettings/crmAssignment'))).data() : null;
    const assigned = assignment?.enabled === true && filled(assignment.defaultAssigneeUid);
    const assignedToUid = assigned ? assignment.defaultAssigneeUid : uid;
    const assignedTo = assigned ? (assignment.defaultAssigneeName ?? '') : profile?.displayName || 'POS Team';
    const crmRef = leadId ? db.doc('leads/' + leadId) : null;
    const crm = crmRef ? (await tx.get(crmRef)).data() : null;
    if (crmRef) {
      current(
        crm &&
          ['new', 'contacted', 'follow_up'].includes(crm.stage) &&
          normalizeIndianMobile(crm.mobile) === mobile &&
          (!crm.customerId || crm.customerId === customer?.id),
      );
      if (role === 'telecaller' && crm.assignedToUid !== uid)
        throw new HttpsError('permission-denied', 'Not assigned');
      current((await tx.get(sales.where('sourceLeadId', '==', leadId).limit(1))).empty);
    }
    const warehouseMaster = (await tx.get(db.doc('businessSettings/warehouseLocations'))).data();
    const locations=warehouseMaster?.locations;
    const requiredWarehouse=channelWarehouse(warehouseMaster,channel);
    const items = [];
    const deductions = [];
    const shortages = [];
    let gross = 0,
      tax = 0,
      central = 0;
    for (const { productId, quantity, saleUnit, expectedPaise, finalPaise, isFree = false } of lines) {
      const p = (await tx.get(db.doc('products/' + productId))).data();
      current(p && p.status === 'active' && typeof p.name === 'string' && typeof p.sku === 'string');
      const piece = saleUnit === 'piece';
      const divisor = piece ? p.piecesPerPack : 1;
      const masterUnitPrice = piece
        ? p.piecePrice
        : channel === 'online'
          ? p.onlinePrice
          : channel === 'b2b'
            ? p.b2bPrice
            : p.retailPrice;
      current(Number.isSafeInteger(divisor) && divisor >= (piece ? 2 : 1) && divisor <= 10000);
      current(
        masterUnitPrice === expectedPaise / 100 &&
          Number.isFinite(p.gstRate) &&
          p.gstRate >= 0 &&
          p.gstRate <= 100,
      );
      current(Number.isFinite(p.purchaseCost) && p.purchaseCost >= 0 && p.purchaseCost <= 1e9);
      // Work in whole pieces until the batch boundary. Round each residual
      // pack balance once so three successive thirds consume exactly one pack.
      let unitsLeft = piece ? quantity : quantity * scale;
      let allocated = 0;
      const batches = await tx.get(
        db.collection('inventoryBatches').where('productId', '==', productId).where('status', '==', 'active'),
      );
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
        .filter((b) => b.get('status') === 'active' && (!b.get('expiryDate') || b.get('expiryDate') >= today) && (!requiredWarehouse||b.get('warehouseId')===requiredWarehouse&&b.get('warehouseType')===requiredWarehouse))
        .sort(
          (a, b) =>
            String(a.get('expiryDate') || '9999-12-31').localeCompare(b.get('expiryDate') || '9999-12-31') ||
            String(a.get('receivedDate') || '').localeCompare(b.get('receivedDate') || '') ||
            a.id.localeCompare(b.id),
        );
      for (const batch of eligible) {
        if (!unitsLeft) break;
        const projection = db.doc('posStockBatches/' + batch.id);
        const projected = await tx.get(projection);
        if(requiredWarehouse&&!canonicalWarehousePair(batch.data(),projected.data(),requiredWarehouse)) continue;
        current(
          projected.exists &&
            ['remainingQty', 'productId', 'status', 'expiryDate', 'exhibitionId'].every(
              (k) => projected.get(k) === batch.get(k),
            ),
        );
        // PosHome pools unassigned and shared batches. Reject contradictory
        // warehouse tags and never consume another event's explicit allocation.
        const [warehouse, mirror] = [batch, projected].map((doc) => {
          const type = warehouseKey(doc.get('warehouseType')),
            key = warehouseKey(doc.get('warehouseId'));
          current(!type || !key || type === key);
          return type || key;
        });
        current(warehouse === mirror);
        if (warehouse && locations?.[warehouse] && locations[warehouse].status !== 'active') continue;
        if (batch.get('exhibitionId') && batch.get('exhibitionId') !== eventId) continue;
        const available = Math.round(batch.get('remainingQty') * scale);
        current(
          Number.isSafeInteger(available) &&
            available >= 0 &&
            available / scale === batch.get('remainingQty'),
        );
        const stockUnits = Math.round((available * divisor) / scale);
        if (piece) {
          current(Number.isSafeInteger(available * divisor) && Number.isSafeInteger(stockUnits * scale));
          current(Math.abs(Math.round((stockUnits * scale) / divisor) - available) <= 1);
        }
        const used = Math.min(unitsLeft, piece ? stockUnits : available);
        if (!used) continue;
        const residual = piece ? Math.round(((stockUnits - used) * scale) / divisor) : available - used;
        const take = available - residual;
        current(take > 0 && residual >= 0);
        deductions.push({ batch, projection, p, take, remainingQty: residual / scale });
        current(deductions.length <= 150);
        allocated += take;
        unitsLeft -= used;
      }
      const needed = piece ? Math.round((unitsLeft * scale) / divisor) : unitsLeft;
      const required = allocated + needed;
      current(!needed || overstock);
      if (needed) shortages.push({ productId, quantity: needed / scale });
      const sellingPaise = isFree ? 0 : (finalPaise ?? expectedPaise);
      const unitPrice = sellingPaise / 100;
      const amount = quantity * sellingPaise;
      const taxable = Math.round(amount / (1 + p.gstRate / 100));
      const lineTax = amount - taxable,
        cgst = local ? Math.round(lineTax / 2) : 0;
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
        masterUnitPrice,
        lineTotal: amount / 100,
        lineType: isFree ? 'free_item' : 'sale',
        isFree,
        gstRate: p.gstRate,
        costSnapshot: {
          unitCost: Math.round((p.purchaseCost / divisor) * 1e4) / 1e4,
          lineCost: Math.round(((quantity * p.purchaseCost) / divisor) * 100) / 100,
          source: 'product_master_at_sale',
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
        ...(overstock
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

    const unpaid = paymentMode === 'Credit' || paymentMode === 'COD';
    if (tenders) current(tenders.reduce((sum, t) => sum + t.paise, 0) === gross);
    const interest = items
      .map((i) => i.productName)
      .join(', ')
      .slice(0, 500);
    if (customerRef && c && posLead) {
      const history = {
        lastPurchaseAt: stamp(),
        lastPurchaseChannel: channel,
        lastInvoiceNo: invoiceNo,
        totalOrders: (c.totalOrders ?? 0) + 1,
        updatedAt: stamp(),
        updatedBy: uid,
      };
      if (saved) tx.update(customerRef, history);
      else tx.create(customerRef, { ...c, ...history, createdBy: uid, createdAt: stamp() });
      if (!existingPos)
        tx.create(posLead, {
          leadNo: 'POS-' + invoiceNo,
          name: c.name,
          mobile,
          alternateMobile: c.alternateMobile ?? '',
          email: '',
          address: shipping?.address ?? c.billingAddress ?? '',
          city: shipping?.city ?? c.city ?? '',
          state: shipping?.state ?? c.state ?? 'Karnataka',
          pincode: shipping?.pincode ?? c.pincode ?? '',
          postOffice: shipping?.postOffice ?? c.postOffice ?? '',
          customerType: channel === 'b2b' || channel === 'online' ? channel : 'retail',
          interest,
          source: { store: 'POS Store', online: 'POS Online', exhibition: 'POS Exhibition', b2b: 'POS B2B' }[
            channel
          ],
          stage: exhibition ? 'follow_up' : 'new',
          priority: 'normal',
          assignedTo,
          assignedToUid,
          followUpDate: '',
          estimatedValue: gross / 100,
          notes:
            channel === 'exhibition'
              ? `Exhibition purchase already completed. First invoice: ${invoiceNo}. Telecaller task: thank the customer, check product experience and work toward a repeat order.`
              : `Customer purchased through POS. First invoice: ${invoiceNo}. Assign to a telecaller for repeat-purchase follow-up.`,

          customerId: customerRef.id,
          lostReason: '',
          campaignId: '',
          campaignCode: '',
          campaignName: '',
          createdAt: stamp(),
          createdBy: uid,
          updatedAt: stamp(),
          updatedBy: uid,
        });
    }
    if (crmRef && crm) {
      const prior = crm.convertedInvoiceNos ?? [];
      current(Array.isArray(prior) && prior.every(filled));
      tx.update(crmRef, {
        customerId: customerRef!.id,
        stage: 'converted',
        convertedAt: stamp(),
        convertedBy: uid,
        latestInvoiceNo: invoiceNo,
        convertedInvoiceNos: [...new Set([...prior, invoiceNo])],
        updatedAt: stamp(),
        updatedBy: uid,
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
      paymentStatus: unpaid ? 'unpaid' : 'paid',
      paidAmount: unpaid ? 0 : gross / 100,
      balanceDue: unpaid ? gross / 100 : 0,
      dueDate: dueDate ?? '',
      ...(tenders
        ? {
            paymentBreakdown: tenders.map((t) => ({
              method: t.method,
              amount: t.paise / 100,
              ...(t.reference ? { reference: t.reference } : {}),
            })),
          }
        : {}),
      customerId: customer?.id ?? null,
      customerType,
      customerName: c?.name ?? 'Walk-in Customer',
      customerMobile: c?.mobile ?? '',
      customerAlternateMobile: c?.alternateMobile ?? '',
      customerGstin: c?.gstin ?? '',
      customerState: state,
      customerStateCode: place,
      customerAddress: (shipping
        ? [shipping.address, shipping.city, state, shipping.pincode]
        : exhibition
          ? [e.venue, e.city, state, e.pincode]
          : c
            ? [c.billingAddress, c.city, c.state, c.stateCode]
            : []
      )
        .filter(Boolean)
        .join(', '),
      ...(shipping
        ? {
            shippingAddress: shipping.address,
            shippingCity: shipping.city,
            shippingState: state,
            shippingPincode: shipping.pincode,
            shippingPostOffice: shipping.postOffice,
          }
        : {}),
      ...(crm
        ? {
            source: 'crm',
            sourceLeadId: leadId,
            sourceLeadNo: crm.leadNo ?? leadId,
            sourceLeadAssignedToUid: crm.assignedToUid ?? '',
            sourceLeadAssignedToName: crm.assignedTo ?? '',
            sourceLeadAttributionCapturedAt: stamp(),
            ...(crm.campaignId
              ? {
                  sourceLeadCampaignId: crm.campaignId,
                  sourceLeadCampaignCode: crm.campaignCode ?? '',
                  sourceLeadCampaignName: crm.campaignName ?? '',
                }
              : {}),
          }
        : {}),
      ...(exhibition && customer
        ? {
            crmFollowUp: {
              sourceChannel: 'exhibition',
              dueAt: Timestamp.fromMillis(Date.now() + 86400000),
              status: 'pending',
              assignedToUid,
              assignedToName: assignedTo,
              productSummary: interest,
              saleTotal: gross / 100,
              createdAt: stamp(),
              createdBy: uid,
              callHistory: [],
            },
          }
        : {}),
      items,
      subtotal: gross / 100,
      total: gross / 100,
      currency: 'INR',
      saleDate,
      invoiceIssueDate: today,
      saleDateBackdated: offset < 0,
      ...(offset < 0
        ? {
            saleDateChangedAt: stamp(),
            saleDateChangedBy: uid,
            ...(saleDateReason?.trim() ? { saleDateReason: saleDateReason.trim() } : {}),
          }
        : {}),
      invoiceIssuedAt: stamp(),
      createdAt: stamp(),
      createdBy: uid,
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
      ...(offline
        ? {
            offlineQueueId: requestId,
            offlineQueuedByUid: uid,
            offlineQueuedByName: profile?.displayName ?? '',
          }
        : {}),
      ...(exhibition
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
            ...(overstock
              ? {
                  stockOverride: {
                    type: 'exhibition_overstock',
                    date: saleDate,
                    enabled: true,
                    expiresOn: new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10),
                    note: 'Unallocated quantity requires fulfilment.',
                  },
                  stockFulfilmentStatus: shortages.length ? 'shortage_pending' : 'stock_fulfilled',
                  stockShortageLines: shortages,
                }
              : {}),
          }
        : {}),
    });
    tx.create(receipt, { uid, intent, saleId: sale.id, invoiceNo, createdAt: stamp() });
    return { saleId: sale.id, invoiceNo };
  });

  if (eventId !== null && customer) {
    try {
      await convertExhibition(sale.id, uid, customer.id, eventId, result.invoiceNo);
    } catch {
      return {
        ...result,
        warning: 'Sale succeeded, but CRM conversion update failed. Update the CRM lead manually.',
      };
    }
  }
  return result;
});

// A conversion failure must never turn a committed bill into a checkout failure.
async function convertExhibition(
  saleId: string,
  uid: string,
  resolvedCustomerId: string,
  eventId: string,
  invoiceNo: string,
) {
  const db = getFirestore();
  const saleRef = db.doc('sales/' + saleId);
  await db.runTransaction(async (tx) => {
    const profile = (await tx.get(db.doc('users/' + uid))).data();
    const role = resolveActiveRole(profile);
    current(role && ['cashier', 'manager', 'owner', 'super_admin', 'marketing'].includes(role));
    const sale = (await tx.get(saleRef)).data();
    current(
      sale &&
        sale.status === 'completed' &&
        sale.createdBy === uid &&
        sale.invoiceNo === invoiceNo &&
        sale.customerId === resolvedCustomerId &&
        sale.exhibitionId === eventId &&
        sale.channel === 'exhibition',
    );
    const normalizedLeadMobile = normalizeIndianMobile(sale.customerMobile);
    const master = (await tx.get(db.doc('customers/' + resolvedCustomerId))).data();
    current(master && normalizeIndianMobile(master.mobile) === normalizedLeadMobile);
    const exhibition = {
      startDate: sale.exhibitionStartDate,
      id: eventId,
      name: sale.exhibitionName,
      venue: sale.exhibitionVenue,
      city: sale.exhibitionCity,
    };
    const customerName = sale.customerName,
      customerAlternateMobile = sale.customerAlternateMobile,
      subtotal = sale.total;
    const eventKey = (eventId || exhibition.name + '_' + exhibition.startDate)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    const exhibitionLeadRef = db.doc('leads/exh_' + eventKey + '_' + resolvedCustomerId);
    const leadNo = `EXH-${exhibition.startDate.replace(/-/g, '')}-${resolvedCustomerId.slice(-6).toUpperCase()}`;
    const existing = await tx.get(exhibitionLeadRef);
    const previous = existing.data() ?? {};
    const invoiceNos = Array.isArray(previous.convertedInvoiceNos)
      ? previous.convertedInvoiceNos.map(String)
      : [];
    const alreadyCounted = invoiceNos.includes(invoiceNo);
    const previousValue = Number(previous.estimatedValue ?? 0);

    if (existing.exists) {
      current(
        previous.source === 'Exhibition' &&
          previous.customerId === resolvedCustomerId &&
          previous.mobile === normalizedLeadMobile &&
          ['exhibitionId', 'exhibitionName', 'exhibitionCity', 'exhibitionVenue'].every(
            (k) => !previous[k] || previous[k] === sale[k],
          ) &&
          previousValue >= 0 &&
          Number.isFinite(previousValue),
      );
      if (alreadyCounted) return;
      current(role !== 'cashier' || previous.createdBy === uid);
      // Keep the original lead/customer identity intact. A repeat POS
      // purchase only appends invoice evidence and reconciles value.
      tx.update(exhibitionLeadRef, {
        stage: 'converted',
        estimatedValue: previousValue + subtotal,
        latestInvoiceNo: invoiceNo,
        latestSaleId: saleRef.id,
        convertedInvoiceNos: [...invoiceNos, invoiceNo],
        convertedAt: previous.convertedAt ?? stamp(),
        convertedBy: previous.convertedBy ?? uid,
        updatedAt: stamp(),
        updatedBy: uid,
      });
    } else {
      tx.create(exhibitionLeadRef, {
        leadNo,
        name: customerName.trim(),
        mobile: normalizedLeadMobile,
        alternateMobile: customerAlternateMobile.trim(),
        email: previous.email ?? '',
        address: previous.address ?? '',
        city: previous.city ?? '',
        state: previous.state ?? '',
        pincode: previous.pincode ?? '',
        postOffice: previous.postOffice ?? '',
        customerType: 'retail',
        interest: sale.crmFollowUp.productSummary,
        source: 'Exhibition',
        stage: 'converted',
        priority: previous.priority ?? 'normal',
        assignedTo: previous.assignedTo ?? (profile?.displayName || 'Exhibition Team'),
        assignedToUid: previous.assignedToUid ?? uid,
        followUpDate: '',
        estimatedValue: previousValue + subtotal,
        notes: `Exhibition customer converted. Event: ${exhibition.name}; Venue: ${exhibition.venue}.`,
        customerId: resolvedCustomerId,
        exhibitionId: exhibition.id ?? '',
        exhibitionName: exhibition.name,
        exhibitionVenue: exhibition.venue,
        exhibitionCity: exhibition.city,
        latestInvoiceNo: invoiceNo,
        latestSaleId: saleRef.id,
        convertedInvoiceNos: [...invoiceNos, invoiceNo],
        convertedAt: previous.convertedAt ?? stamp(),
        convertedBy: uid,
        createdAt: stamp(),
        createdBy: uid,
        updatedAt: stamp(),
        updatedBy: uid,
      });
    }
  });
}
