import { createHmac, timingSafeEqual } from 'node:crypto';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const keyId = defineSecret('RAZORPAY_KEY_ID');
const keySecret = defineSecret('RAZORPAY_KEY_SECRET');
const webhookSecret = defineSecret('RAZORPAY_WEBHOOK_SECRET');

async function requireCustomer(request: any): Promise<string> {
  const claims = request.auth?.token as Record<string, unknown> | undefined;
  if (!request.auth?.uid || claims?.wellwithCustomer !== true || typeof claims.customerId !== 'string') {
    throw new HttpsError('permission-denied', 'A customer store session is required.');
  }
  const credential = await getFirestore().collection('customerStoreCredentials').doc(claims.customerId).get();
  if (!credential.exists || credential.data()?.enabled !== true || credential.data()?.mustChangePin === true) {
    throw new HttpsError('permission-denied', 'Customer store access is not active.');
  }
  return claims.customerId;
}

function equalHex(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

async function api(path: string, method: 'GET' | 'POST', body?: Record<string, unknown>) {
  const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId.value()}:${keySecret.value()}`).toString('base64')}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json() as Record<string, any>;
  if (!response.ok) throw new HttpsError('failed-precondition', String(data.error?.description ?? 'Razorpay request failed.'));
  return data;
}

export const createCustomerCheckoutOrder = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [keyId, keySecret] },
  async request => {
    const customerId = await requireCustomer(request);
    const input = request.data?.items;
    const addressLine = typeof request.data?.addressLine === 'string' ? request.data.addressLine.trim() : '';
    const city = typeof request.data?.city === 'string' ? request.data.city.trim() : '';
    const state = typeof request.data?.state === 'string' ? request.data.state.trim() : '';
    const pincode = typeof request.data?.pincode === 'string' ? request.data.pincode.replace(/\D/g, '').slice(0, 6) : '';
    const address = [addressLine, city, state, pincode].filter(Boolean).join(', ');
    const deliveryName = typeof request.data?.deliveryName === 'string' ? request.data.deliveryName.trim() : '';
    if (deliveryName.length < 2 || deliveryName.length > 100) throw new HttpsError('invalid-argument', 'Enter a valid delivery recipient name.');
    if (!Array.isArray(input) || input.length < 1 || input.length > 30) throw new HttpsError('invalid-argument', 'Your cart must contain 1–30 products.');
    if (addressLine.length < 8 || addressLine.length > 400 || !city || !state || !/^\d{6}$/.test(pincode)) throw new HttpsError('invalid-argument', 'Enter a complete address with PIN code, city and state.');

    const quantities = new Map<string, number>();
    for (const item of input) {
      if (!item || typeof item.productId !== 'string' || !item.productId || item.productId.includes('/') ||
          !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 50) {
        throw new HttpsError('invalid-argument', 'A cart item or quantity is invalid.');
      }
      quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    }
    if ([...quantities.values()].some(q => q > 50)) throw new HttpsError('invalid-argument', 'Maximum quantity per product is 50.');

    const db = getFirestore();
    const customerRef = db.collection('customers').doc(customerId);
    const [customerSnap, ...productSnaps] = await Promise.all([
      customerRef.get(),
      ...[...quantities.keys()].map(id => db.collection('products').doc(id).get())
    ]);
    if (!customerSnap.exists || customerSnap.data()?.status === 'inactive') throw new HttpsError('permission-denied', 'Customer account is inactive.');
    const customer = customerSnap.data()!;
    const comboInput = request.data?.comboSelection;
    let comboRule: { campaignId: string; triggerProductId: string; recommendedProductId: string } | null = null;
    if (comboInput !== undefined && comboInput !== null) {
      const campaignId = typeof comboInput.campaignId === 'string' ? comboInput.campaignId.trim() : '';
      const triggerProductId = typeof comboInput.triggerProductId === 'string' ? comboInput.triggerProductId.trim() : '';
      const recommendedProductId = typeof comboInput.recommendedProductId === 'string' ? comboInput.recommendedProductId.trim() : '';
      if (!campaignId || campaignId.includes('/') || !triggerProductId || triggerProductId.includes('/') ||
          !recommendedProductId || recommendedProductId.includes('/') || triggerProductId === recommendedProductId ||
          !quantities.has(triggerProductId) || !quantities.has(recommendedProductId)) {
        throw new HttpsError('invalid-argument', 'The selected combo does not match the products in your cart.');
      }
      const campaignSnap = await db.collection('salesRecommendations').doc(campaignId).get();
      if (!campaignSnap.exists) throw new HttpsError('failed-precondition', 'This combo is no longer available. Refresh your cart.');
      const campaign = campaignSnap.data()!;
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      const startsAt = String(campaign.startsAt ?? '');
      const endsAt = String(campaign.endsAt ?? '');
      const validRule = Array.isArray(campaign.rules) && campaign.rules.some((rule: any) =>
        String(rule.triggerProductId ?? '') === triggerProductId && String(rule.recommendedProductId ?? '') === recommendedProductId
      );
      if (campaign.active !== true || campaign.type !== 'cross_sell' || !validRule ||
          (startsAt && startsAt > today) || (endsAt && endsAt < today)) {
        throw new HttpsError('failed-precondition', 'This combo is no longer active. Refresh your cart and select an available combo.');
      }
      comboRule = { campaignId, triggerProductId, recommendedProductId };
    }
    const mobile = String(customer.mobileNormalized ?? customer.mobile ?? '').replace(/\D/g, '');
    const normalizedMobile = mobile.length === 12 && mobile.startsWith('91') ? mobile.slice(2) : mobile;
    const mobileCandidates = [...new Set([normalizedMobile, normalizedMobile ? `+91${normalizedMobile}` : '', normalizedMobile ? `91${normalizedMobile}` : '', normalizedMobile ? `0${normalizedMobile}` : ''].filter(Boolean))];
    const saleQueries = [
      db.collection('sales').where('customerId', '==', customerId).limit(100).get(),
      ...mobileCandidates.map(value => db.collection('sales').where('customerMobile', '==', value).limit(100).get()),
      db.collection('customerStoreOrders').where('customerId', '==', customerId).limit(100).get()
    ];
    const saleSnapshots = await Promise.all(saleQueries);
    const salesById = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const snapshot of saleSnapshots) {
      for (const saleDoc of snapshot.docs) {
        const sale = saleDoc.data();
        const saleMobile = String(sale.customerMobile ?? '').replace(/\D/g, '');
        const normalizedSaleMobile = saleMobile.length === 12 && saleMobile.startsWith('91') ? saleMobile.slice(2) : saleMobile;
        if (String(sale.customerId ?? '') === customerId || (normalizedMobile.length === 10 && normalizedSaleMobile === normalizedMobile)) salesById.set(saleDoc.id, saleDoc);
      }
    }
    const orderedSales = [...salesById.values()].sort((left, right) => {
      const stamp = (snapshot: FirebaseFirestore.QueryDocumentSnapshot) => {
        const data = snapshot.data();
        const created = data.createdAt?.toDate?.()?.getTime?.();
        if (Number.isFinite(created)) return created;
        const parsed = Date.parse(String(data.saleDate ?? ''));
        return Number.isFinite(parsed) ? parsed : 0;
      };
      return stamp(right) - stamp(left);
    });
    const latestPurchasePriceByProduct = new Map<string, { price: number; timestamp: number }>();
    const recordLatestItems = (items: any[], timestamp: number) => {
      for (const item of items) {
        const productId = String(item.productId ?? item.id ?? '');
        const rawUnitPrice = Number(item.unitPrice ?? 0);
        const unitPrice = String(item.saleUnit ?? 'pack') === 'piece'
          ? rawUnitPrice * Math.max(1, Number(item.piecesPerPack ?? 1)) : rawUnitPrice;
        if (!productId || item.isFree === true || item.lineType === 'free_item' ||
            !Number.isFinite(unitPrice) || unitPrice <= 0) continue;
        const previous = latestPurchasePriceByProduct.get(productId);
        if (!previous || timestamp > previous.timestamp) latestPurchasePriceByProduct.set(productId, { price: unitPrice, timestamp });
      }
    };
    for (const saleDoc of orderedSales) {
      const sale = saleDoc.data();
      const channel = String(sale.channel || sale.transactionChannel || '').toLowerCase();
      const paymentStatus = String(sale.paymentStatus ?? '').toLowerCase();
      const total = Number(sale.total ?? sale.subtotal ?? 0);
      const paidAmount = Number(sale.paidAmount ?? 0);
      const fullyPaid = paymentStatus === 'paid' || (total > 0 && paidAmount >= total);
      if (sale.status !== 'completed' || channel === 'b2b' || !fullyPaid || !Array.isArray(sale.items)) continue;
      const created = sale.createdAt?.toDate?.()?.getTime?.();
      const parsed = Date.parse(String(sale.saleDate ?? ''));
      recordLatestItems(sale.items, Number.isFinite(created) ? created : Number.isFinite(parsed) ? parsed : 0);
    }
    for (const orderDoc of saleSnapshots[saleSnapshots.length - 1]?.docs ?? []) {
      const order = orderDoc.data();
      if (!['paid_pending_stock_check', 'completed', 'delivered'].includes(String(order.status ?? '').toLowerCase()) ||
          String(order.payment?.status ?? '').toLowerCase() !== 'captured' || !Array.isArray(order.items)) continue;
      const created = order.createdAt?.toDate?.()?.getTime?.();
      recordLatestItems(order.items, Number.isFinite(created) ? created : 0);
    }
    const items = productSnaps.map(snap => {
      const p = snap.data();
      const quantity = quantities.get(snap.id)!;
      const onlinePrice = Number(p?.onlinePrice ?? 0);
      const minimumOnlinePrice = Math.max(0, Number(p?.minimumOnlinePrice ?? 0) || 0);
      const previousPurchase = latestPurchasePriceByProduct.get(snap.id);
      const previousPurchasePrice = previousPurchase?.price;
      const hasPurchasePrice = Number.isFinite(previousPurchasePrice) && Number(previousPurchasePrice) > 0;
      const isComboProduct = Boolean(comboRule && [comboRule.triggerProductId, comboRule.recommendedProductId].includes(snap.id));
      if (isComboProduct && (!Number.isFinite(minimumOnlinePrice) || minimumOnlinePrice <= 0)) {
        throw new HttpsError('failed-precondition', String(p?.name ?? 'A combo product') + ' does not have a valid minimum selling price configured in Product Master.');
      }
      const unitPrice = isComboProduct ? minimumOnlinePrice : Math.max(hasPurchasePrice ? Number(previousPurchasePrice) : onlinePrice, minimumOnlinePrice);
      if (!snap.exists || p?.status !== 'active' || !Number.isFinite(unitPrice) || unitPrice <= 0) {
        throw new HttpsError('failed-precondition', 'A product is unavailable for online purchase.');
      }
      return { productId: snap.id, sku: String(p?.sku ?? ''), name: String(p?.name ?? ''), hsn: String(p?.hsn ?? ''), gstRate: Math.max(0, Number(p?.gstRate ?? 0)), quantity, unitPrice, lineTotal: Math.round(unitPrice * 100) * quantity / 100, pricingBasis: isComboProduct ? 'combo_minimum_selling_price' : hasPurchasePrice ? 'latest_customer_purchase_price' : 'product_master_online_price', minimumOnlinePrice, ...(isComboProduct && comboRule ? { comboCampaignId: comboRule.campaignId } : {}) };
    });
    const amount = items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0);
    if (!Number.isSafeInteger(amount) || amount < 100 || amount > 100000000) throw new HttpsError('failed-precondition', 'Order total is outside the supported payment range.');

    const orderRef = db.collection('customerStoreOrders').doc();
    const gatewayOrder = await api('orders', 'POST', {
      amount, currency: 'INR', receipt: orderRef.id,
      notes: { internalOrderId: orderRef.id, customerId }
    });
    await orderRef.set({
      customerId, customerName: String(customer.name ?? ''), deliveryName, customerMobile: String(customer.mobile ?? ''),
      items, combo: comboRule ? { ...comboRule, pricingBasis: 'minimum_selling_price' } : null,
      subtotal: amount / 100, deliveryCharge: 0, total: amount / 100,
      currency: 'INR', deliveryAddress: address, deliveryAddressLine: addressLine, deliveryCity: city, deliveryState: state, deliveryPincode: pincode, status: 'payment_pending',
      payment: { provider: 'razorpay', orderId: String(gatewayOrder.id), status: 'created' },
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    });
    return {
      internalOrderId: orderRef.id, razorpayOrderId: String(gatewayOrder.id),
      amount, currency: 'INR', keyId: keyId.value(),
      customerName: deliveryName, customerMobile: String(customer.mobile ?? '')
    };
  }
);

export const verifyCustomerCheckoutPayment = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [keyId, keySecret] },
  async request => {
    const customerId = await requireCustomer(request);
    const internalId = String(request.data?.internalOrderId ?? '').trim();
    const paymentId = String(request.data?.razorpayPaymentId ?? '').trim();
    const signature = String(request.data?.razorpaySignature ?? '').trim();
    if (!internalId || internalId.includes('/') || !paymentId || !signature) throw new HttpsError('invalid-argument', 'Payment verification details are incomplete.');
    const db = getFirestore();
    const ref = db.collection('customerStoreOrders').doc(internalId);
    const customerRef = db.collection('customers').doc(customerId);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.customerId !== customerId) throw new HttpsError('not-found', 'Checkout order not found.');
    const order = snap.data()!;
    const gatewayOrderId = String(order.payment?.orderId ?? '');
    const expected = createHmac('sha256', keySecret.value()).update(`${gatewayOrderId}|${paymentId}`).digest('hex');
    if (!gatewayOrderId || !equalHex(signature, expected)) throw new HttpsError('permission-denied', 'Razorpay payment signature could not be verified.');

    const payment = await api(`payments/${encodeURIComponent(paymentId)}`, 'GET');
    if (String(payment.order_id) !== gatewayOrderId || Number(payment.amount) !== Math.round(Number(order.total) * 100) ||
        String(payment.currency) !== 'INR' || String(payment.status) !== 'captured') {
      throw new HttpsError('failed-precondition', 'Payment is not captured for the exact order amount. If money was debited, contact WELLWITH.');
    }
    await db.runTransaction(async tx => {
      const latest = await tx.get(ref);
      const customerLatest = await tx.get(customerRef);
      if (!customerLatest.exists) throw new HttpsError('not-found', 'Customer profile not found.');
      if (!latest.exists || latest.data()?.customerId !== customerId) throw new HttpsError('not-found', 'Checkout order not found.');
      if (latest.data()?.status === 'paid_pending_stock_check') {
        if (latest.data()?.payment?.paymentId !== paymentId) throw new HttpsError('already-exists', 'Order is already linked to another payment.');
        return;
      }
      tx.update(customerRef, {
        shippingAddress: String(latest.data()?.deliveryAddressLine ?? ''),
        city: String(latest.data()?.deliveryCity ?? ''),
        state: String(latest.data()?.deliveryState ?? ''),
        pincode: String(latest.data()?.deliveryPincode ?? ''),
        updatedAt: FieldValue.serverTimestamp()
      });
      tx.update(ref, {
        status: 'paid_pending_stock_check',
        payment: { provider: 'razorpay', orderId: gatewayOrderId, paymentId, status: 'captured', method: String(payment.method ?? ''), verifiedAt: FieldValue.serverTimestamp() },
        paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      });
    });
    return { verified: true, orderId: internalId, paymentId, total: Number(order.total), status: 'paid_pending_stock_check' };
  }
);

export const razorpayCustomerWebhook = onRequest(
  { region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [webhookSecret] },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).send('Method not allowed'); return; }
    const signature = String(req.get('x-razorpay-signature') ?? '');
    const raw = req.rawBody;
    const expected = createHmac('sha256', webhookSecret.value()).update(raw).digest('hex');
    if (!equalHex(signature, expected)) { res.status(401).send('Invalid signature'); return; }

    const eventId = String(req.get('x-razorpay-event-id') ?? '');
    const event = JSON.parse(raw.toString('utf8')) as Record<string, any>;
    const name = String(event.event ?? '');
    const payment = event.payload?.payment?.entity;
    if (!eventId || !payment?.order_id || !payment?.id) { res.status(200).send('Ignored'); return; }

    const db = getFirestore();
    const found = await db.collection('customerStoreOrders').where('payment.orderId', '==', String(payment.order_id)).limit(1).get();
    if (found.empty) { res.status(200).send('Unknown order'); return; }
    const orderRef = found.docs[0].ref;
    const eventRef = db.collection('razorpayWebhookEvents').doc(eventId);
    await db.runTransaction(async tx => {
      const [seen, current] = await Promise.all([tx.get(eventRef), tx.get(orderRef)]);
      if (seen.exists || !current.exists) return;
      const order = current.data()!;
      if (name === 'payment.captured' && Number(payment.amount) === Math.round(Number(order.total) * 100) &&
          payment.currency === 'INR' && payment.status === 'captured') {
        tx.update(orderRef, {
          status: 'paid_pending_stock_check',
          payment: { provider: 'razorpay', orderId: String(payment.order_id), paymentId: String(payment.id), status: 'captured', method: String(payment.method ?? ''), verifiedAt: FieldValue.serverTimestamp() },
          paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
        });
      } else if (name === 'payment.failed' && order.status !== 'paid_pending_stock_check') {
        tx.update(orderRef, { payment: { ...order.payment, status: 'failed', paymentId: String(payment.id) }, updatedAt: FieldValue.serverTimestamp() });
      }
      tx.create(eventRef, { event: name, receivedAt: FieldValue.serverTimestamp() });
    });
    res.status(200).send('OK');
  }
);
