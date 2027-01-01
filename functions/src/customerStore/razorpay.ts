import { createHmac, timingSafeEqual } from 'node:crypto';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { priceCustomerCart } from './checkoutPricing.js';
import {handleWhatsAppPaymentLinkEvent,linkCaptureSecrets} from '../whatsapp/paymentLinkRuntime.js';
import {handleOwnerVerificationEvent} from '../whatsapp/paymentLinkOwnerLiveVerification.js';
import {handleVisualCheckoutPaymentEvent,isVisualCheckoutPaymentEvent} from '../whatsapp/visualCheckoutCaptureRoute.js';
import {reserveNewYearOrder,settleNewYearGateway,verifyNewYearCapture,captureNewYearLocks,NEW_YEAR_END,newYearWindow,manageNewYearOffer,newYearOfferSummary} from './newYearStoreOffer.js';
import {declaredOrderContact,type OrderContactSnapshot} from './orderContactSnapshot.js';
import {capturedPaymentAction,canRecordFailedPayment} from './orderStatusRegressionGuard.js';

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
    if(request.data?.action==='newYearReview'||request.data?.action==='newYearSave'||request.data?.action==='newYearUpgradeSave'||request.data?.action==='newYearHsnReviewSave'){
      const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
      return manageNewYearOffer(getFirestore(),uid,request.data);
    }
    const customerId = await requireCustomer(request);
    if(request.data?.action==='newYearSummary')return {newYearOffer:await newYearOfferSummary(getFirestore(),customerId)};
    if(request.data?.action==='orderContactCapabilities'){if(Object.keys(request.data).join(',')!=='action')throw new HttpsError('invalid-argument','Review checkout contact capability.');return {orderContactSchema:1};}
    let orderContact:OrderContactSnapshot|null;try{orderContact=declaredOrderContact(request.data?.orderContact,customerId,String(request.auth?.uid??''));}catch{throw new HttpsError('invalid-argument','Enter a valid calling mobile, optional WhatsApp number, and accept checkout terms.');}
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

    if(request.data?.offerId==='new_year_2027'){
      if(request.data?.comboSelection||request.data?.paymentMode==='cod')throw new HttpsError('invalid-argument','New Year offer is online payment only.');
      const db=getFirestore(),r=await reserveNewYearOrder(db,customerId,{items:input,expectedAmountPaise:request.data?.expectedAmountPaise,addressLine,city,state,pincode,deliveryName,orderContact});
      let gatewayOrderId=r.existingGatewayOrderId;
      if(!newYearWindow(Date.now()))throw new HttpsError('failed-precondition','New Year offer expired.');
      if(!gatewayOrderId){const gateway=await api('orders','POST',{amount:r.amountPaise,currency:'INR',receipt:r.orderId,notes:{internalOrderId:r.orderId,customerId,offerId:'new_year_2027'}});await settleNewYearGateway(db,r.orderId,r.proof.digest,gateway);gatewayOrderId=String(gateway.id);}
      if(!newYearWindow(Date.now()))throw new HttpsError('failed-precondition','New Year offer expired. Existing payment evidence remains available for review.');
      return {internalOrderId:r.orderId,razorpayOrderId:gatewayOrderId,amount:r.amountPaise,currency:'INR',keyId:keyId.value(),customerName:r.customerName,customerMobile:r.customerMobile,offerExpiresAtMs:NEW_YEAR_END};
    }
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
    const items = await priceCustomerCart(db,customerId,customer,productSnaps,quantities,comboRule,undefined,true);
    const amount = items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0);
    if (!Number.isSafeInteger(amount) || amount < 100 || amount > 100000000) throw new HttpsError('failed-precondition', 'Order total is outside the supported payment range.');
    const expectedAmount=request.data?.expectedAmountPaise;
    if((expectedAmount!==undefined&&(!Number.isSafeInteger(expectedAmount)||expectedAmount!==amount))||(expectedAmount===undefined&&items.some(item=>item.pricingBasis==='quantity_offer')))throw new HttpsError('failed-precondition','Cart pricing changed. Refresh the store and review your total before paying.');

    const orderRef = db.collection('customerStoreOrders').doc();
    const gatewayOrder = await api('orders', 'POST', {
      amount, currency: 'INR', receipt: orderRef.id,
      notes: { internalOrderId: orderRef.id, customerId }
    });
    await orderRef.set({
      customerId, customerName: String(customer.name ?? ''), deliveryName, customerMobile: String(customer.mobile ?? ''),...(orderContact?{orderContact}:{}),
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
    if(order.newYearOffer){const gateway=await api('orders/'+encodeURIComponent(gatewayOrderId),'GET');if(gateway.id!==gatewayOrderId||gateway.amount!==Number(order.newYearOffer.amountPaise)||gateway.currency!=='INR'||gateway.receipt!==internalId||payment.id!==paymentId)throw new HttpsError('failed-precondition','New Year payment requires review.');}
    const resultStatus = await db.runTransaction(async tx => {
      const latest = await tx.get(ref);
      const customerLatest = await tx.get(customerRef);
      if (!customerLatest.exists) throw new HttpsError('not-found', 'Customer profile not found.');
      if (!latest.exists || latest.data()?.customerId !== customerId) throw new HttpsError('not-found', 'Checkout order not found.');
      const current=latest.data()!;
      const action=capturedPaymentAction(current,{orderId:gatewayOrderId,paymentId,amount:Number(payment.amount),currency:String(payment.currency),status:String(payment.status)});
      if(action==='already_captured')return String(current.status);
      if(action!=='apply')throw new HttpsError('failed-precondition','Order payment or status changed. Contact WELLWITH before retrying payment.');
      const promoLocks=await verifyNewYearCapture(db,tx,internalId,current,payment);
      captureNewYearLocks(tx,promoLocks,paymentId);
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
        ...(promoLocks?{newYearCaptureAtMs:Number(payment.created_at)*1000}:{}),paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      });
      return 'paid_pending_stock_check';
    });
    return { verified: true, orderId: internalId, paymentId, total: Number(order.total), status: resultStatus };
  }
);

// Called only after the webhook signature and required event fields have been checked.
export async function recordVerifiedRazorpayWebhookEvent(eventId:string,name:string,payment:Record<string,any>){
    const db=getFirestore();
    const found = await db.collection('customerStoreOrders').where('payment.orderId', '==', String(payment.order_id)).limit(1).get();
    if (found.empty) return 'Unknown order';
    const orderRef = found.docs[0].ref;
    const eventRef = db.collection('razorpayWebhookEvents').doc(eventId);
    await db.runTransaction(async tx => {
      const [seen, current] = await Promise.all([tx.get(eventRef), tx.get(orderRef)]);
      if (seen.exists || !current.exists) return;
      const order = current.data()!;
      // New receipts preserve only a fixed outcome; no provider payload or customer details.
      let outcome:'capture_applied'|'capture_already_recorded'|'capture_review_required'|'failed_payment_recorded'|'failed_payment_not_pending'|'event_ignored'='event_ignored';
      if (name === 'payment.captured') {
        const action=capturedPaymentAction(order,{orderId:String(payment.order_id),paymentId:String(payment.id),amount:Number(payment.amount),currency:String(payment.currency),status:String(payment.status)});
        if(action==='apply'){
          let promoLocks;try{promoLocks=await verifyNewYearCapture(db,tx,orderRef.id,order,payment);}catch{tx.create(eventRef,{event:name,outcome:'capture_review_required',receivedAt:FieldValue.serverTimestamp()});return;}
          captureNewYearLocks(tx,promoLocks,String(payment.id));
          tx.update(orderRef, {
            status: 'paid_pending_stock_check',
            payment: { provider: 'razorpay', orderId: String(payment.order_id), paymentId: String(payment.id), status: 'captured', method: String(payment.method ?? ''), verifiedAt: FieldValue.serverTimestamp() },
            ...(promoLocks?{newYearCaptureAtMs:Number(payment.created_at)*1000}:{}),paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
          });
          outcome='capture_applied';
        }else outcome=action==='already_captured'?'capture_already_recorded':'capture_review_required';
      } else if (name === 'payment.failed') {
        if(canRecordFailedPayment(order,String(payment.order_id))){
          tx.update(orderRef, { payment: { ...order.payment, status: 'failed', paymentId: String(payment.id) }, updatedAt: FieldValue.serverTimestamp() });
          outcome='failed_payment_recorded';
        }else outcome='failed_payment_not_pending';
      }
      tx.create(eventRef, { event: name, outcome, receivedAt: FieldValue.serverTimestamp() });
    });
    return 'OK';
}

export const razorpayCustomerWebhook = onRequest(
  { region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [webhookSecret,...linkCaptureSecrets] },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).send('Method not allowed'); return; }
    const signature = String(req.get('x-razorpay-signature') ?? '');
    const raw = req.rawBody;
    const expected = createHmac('sha256', webhookSecret.value()).update(raw).digest('hex');
    if (!equalHex(signature, expected)) { res.status(401).send('Invalid signature'); return; }

    const eventId = String(req.get('x-razorpay-event-id') ?? '');
    const event = JSON.parse(raw.toString('utf8')) as Record<string, any>;
    const name = String(event.event ?? '');
    if(isVisualCheckoutPaymentEvent(event)){const visual=await handleVisualCheckoutPaymentEvent(getFirestore(),event,raw,signature,webhookSecret.value(),eventId,Date.now(),{keyId:keyId.value(),keySecret:keySecret.value(),fetcher:fetch});res.status(visual==='provider_unavailable'?503:200).send(visual==='provider_unavailable'?'Try again':'OK');return;}
    const ownerVerification=await handleOwnerVerificationEvent(event,raw,signature,webhookSecret.value(),eventId);
    if(ownerVerification!==null){res.status(ownerVerification==='provider_unavailable'?503:200).send(ownerVerification==='provider_unavailable'?'Try again':'OK');return;}
    const linkResult=await handleWhatsAppPaymentLinkEvent(event,raw,signature,webhookSecret.value(),eventId);
    if(linkResult!==null){res.status(linkResult==='provider_unavailable'?503:200).send(linkResult==='provider_unavailable'?'Try again':'OK');return;}
    if(name.startsWith('payment_link.')){res.status(200).send('Ignored');return;}
    const payment = event.payload?.payment?.entity;
    if (!eventId || !payment?.order_id || !payment?.id) { res.status(200).send('Ignored'); return; }

    if(name==='payment.captured'){
      const found=await getFirestore().collection('customerStoreOrders').where('payment.orderId','==',String(payment.order_id)).limit(2).get();
      if(found.docs.some(d=>!!d.get('newYearOffer'))){
        if(found.size!==1){res.status(200).send('Review required');return;}
        try{const checked=await api('payments/'+encodeURIComponent(String(payment.id)),'GET');const gateway=await api('orders/'+encodeURIComponent(String(payment.order_id)),'GET');if(String(checked.id)!==String(payment.id)||String(checked.order_id)!==String(payment.order_id)||checked.status!=='captured'||checked.amount!==Number(found.docs[0].get('newYearOffer.amountPaise'))||checked.currency!=='INR'||checked.created_at!==payment.created_at||gateway.id!==payment.order_id||gateway.amount!==Number(found.docs[0].get('newYearOffer.amountPaise'))||gateway.currency!=='INR'||gateway.receipt!==found.docs[0].id){res.status(200).send('Review required');return;}}
        catch{res.status(503).send('Try again');return;}
      }
    }
    const result=await recordVerifiedRazorpayWebhookEvent(eventId,name,payment);
    res.status(200).send(result);
  }
);
