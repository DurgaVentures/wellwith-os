import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/v2';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { defineSecret, defineString } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';
import { syncUserRoleClaims } from './auth/syncUserRole.js';
import { ensureMyRoleClaim } from './auth/ensureMyRoleClaim.js';

setGlobalOptions({
  region: 'asia-south1',
  serviceAccount: 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'
});

initializeApp();
const db = getFirestore();

export { syncUserRoleClaims, ensureMyRoleClaim };

const indiaPostWebhookSecret = defineSecret('INDIAPOST_WEBHOOK_SECRET');
const indiaPostCustomerId = defineString('INDIAPOST_CUSTOMER_ID', { default: '9999731795' });
const indiaPostContractId = defineString('INDIAPOST_CONTRACT_ID', { default: '41555502' });
const indiaPostBaseUrl = defineString('INDIAPOST_BASE_URL', { default: 'https://test.cept.gov.in/beextcustomer' });

const jsonHeaders = { 'Content-Type': 'application/json', Accept: 'application/json' };
let tokenCache: { token: string; expiresAt: number } | null = null;

function sendError(res: any, status: number, message: string) {
  res.status(status).json({ success: false, message });
}

async function verifiedUserUid(req: any): Promise<string> {
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) throw new Error('Authentication required.');
  const decoded = await getAuth().verifyIdToken(header.slice(7));
  return decoded.uid;
}

async function verifyAppUser(req: any): Promise<boolean> {
  try { await verifiedUserUid(req); return true; } catch { return false; }
}

async function indiaPostToken(): Promise<string> {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 30_000) return tokenCache.token;
  const credentialsSnap = await db.collection('integrationSecrets').doc('indiaPost').get();
  if (!credentialsSnap.exists) throw new Error('India Post credentials have not been saved in Settings.');
  const credentials = credentialsSnap.data() || {};
  const username = String(credentials.username || '').trim();
  const password = String(credentials.password || '');
  if (!username || !password) throw new Error('India Post Sandbox credentials are incomplete.');
  const response = await fetch(`${indiaPostBaseUrl.value()}/v1/access/login`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ username, password })
  });
  const body: any = await response.json().catch(() => ({}));
  const token = body?.data?.access_token;
  if (!response.ok || body?.success !== true || typeof token !== 'string' || !token) {
    throw new Error(`India Post authentication failed (${response.status}). Check sandbox credentials.`);
  }
  const ttl = Number(body?.data?.expires_in || 900);
  tokenCache = { token, expiresAt: Date.now() + Math.max(60, ttl - 60) * 1000 };
  return token;
}

async function indiaPostRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await indiaPostToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  return fetch(`${indiaPostBaseUrl.value()}${path}`, { ...init, headers });
}

async function proxyJson(res: any, path: string, init: RequestInit = {}) {
  const upstream = await indiaPostRequest(path, init);
  const text = await upstream.text();
  res.status(upstream.status);
  res.set('Content-Type', upstream.headers.get('content-type') || 'application/json');
  res.send(text);
}

export const indiaPostApi = onRequest(
  { region: 'asia-south1', timeoutSeconds: 120, memory: '512MiB' },
  async (req, res) => {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.set('Vary', 'Origin');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (!(await verifyAppUser(req))) { sendError(res, 401, 'Sign in to Wellwith OS before using India Post services.'); return; }

    try {
      const path = String(req.path || '/').replace(/\/$/, '');
      if (path === '/settings' && req.method === 'GET') {
        const uid = await verifiedUserUid(req);
        const profileSnap = await db.collection('users').doc(uid).get();
        const profile = profileSnap.data() || {};
        if (profile.status !== 'active' || !['owner', 'super_admin'].includes(String(profile.role))) { sendError(res, 403, 'Only an active Owner or Super Admin can manage India Post settings.'); return; }
        const saved = await db.collection('integrationSecrets').doc('indiaPost').get();
        const data = saved.data() || {};
        res.status(200).json({ success: true, configured: Boolean(data.username && data.password), username: String(data.username || ''), customerId: indiaPostCustomerId.value(), contractId: indiaPostContractId.value(), environment: 'sandbox', updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() || null });
        return;
      }
      if (path === '/settings' && req.method === 'POST') {
        const uid = await verifiedUserUid(req);
        const profileSnap = await db.collection('users').doc(uid).get();
        const profile = profileSnap.data() || {};
        if (profile.status !== 'active' || !['owner', 'super_admin'].includes(String(profile.role))) { sendError(res, 403, 'Only an active Owner or Super Admin can manage India Post settings.'); return; }
        const username = String(req.body?.username || '').trim();
        const password = String(req.body?.password || '');
        if (!username || username.length > 120) { sendError(res, 400, 'Enter a valid India Post Sandbox username.'); return; }
        const ref = db.collection('integrationSecrets').doc('indiaPost');
        const prior = await ref.get();
        if (!password && !prior.exists) { sendError(res, 400, 'Enter the Sandbox password to save the initial connection.'); return; }
        if (password && password.length > 256) { sendError(res, 400, 'Sandbox password is too long.'); return; }
        const update: Record<string, unknown> = { username, customerId: indiaPostCustomerId.value(), contractId: indiaPostContractId.value(), environment: 'sandbox', enabled: true, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid };
        if (password) update.password = password;
        await ref.set(update, { merge: true });
        tokenCache = null;
        res.status(200).json({ success: true, configured: true, username, customerId: indiaPostCustomerId.value(), contractId: indiaPostContractId.value(), environment: 'sandbox' });
        return;
      }
      if (req.method === 'GET' && path === '/status') {
        // A status check deliberately performs a real sandbox login. Never return credentials or tokens.
        await indiaPostToken();
        res.status(200).json({
          success: true,
          connected: true,
          environment: 'sandbox',
          customerId: indiaPostCustomerId.value(),
          contractIdConfigured: /^\d{8}$/.test(indiaPostContractId.value()),
          tokenCached: Boolean(tokenCache && tokenCache.expiresAt > Date.now())
        });
        return;
      }
      if (req.method === 'GET' && path === '/pincode-search') {
        const pin = String(req.query.pincode || '').trim();
        if (!/^\d{6}$/.test(pin)) { sendError(res, 400, 'Enter a valid 6-digit PIN code.'); return; }
        await proxyJson(res, `/v1/pincode-search?pincode=${encodeURIComponent(pin)}&office-type=post`);
        return;
      }
      if (req.method === 'GET' && path === '/speed-post/tariff') {
        const allowed = ['product-code','weight','source-pincode','destination-pincode','length','width','height','INS','POD'];
        const params = new URLSearchParams();
        for (const key of allowed) {
          const value = req.query[key];
          if (value !== undefined && String(value).trim() !== '') params.set(key, String(value));
        }
        for (const required of ['product-code','weight','source-pincode','destination-pincode']) {
          if (!params.has(required)) { sendError(res, 400, `Missing tariff parameter: ${required}`); return; }
        }
        await proxyJson(res, `/v1/speed-post/tariffs?${params.toString()}`);
        return;
      }
      if (req.method === 'POST' && path === '/book') {
        const articles = req.body?.articles;
        if (!Array.isArray(articles) || articles.length < 1 || articles.length > 1000) {
          sendError(res, 400, 'Booking requires an articles array containing 1 to 1,000 items.'); return;
        }
        const customerId = indiaPostCustomerId.value();
        const contractId = indiaPostContractId.value();
        if (!/^\d{10}$/.test(customerId)) { sendError(res, 500, 'India Post customer ID is not configured correctly.'); return; }
        if (!/^\d{8}$/.test(contractId)) { sendError(res, 500, 'India Post contract ID must be the 8-digit contract ID issued for this sandbox customer.'); return; }
        // Customer and contract identifiers are injected server-side; clients cannot override them.
        await proxyJson(res, `/process-articles/${customerId}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ articles: articles.map((article: any) => ({ ...article, bulk_customer_id: customerId, contract_id: contractId })) })
        });
        return;
      }
      if (req.method === 'POST' && path === '/tracking/bulk') {
        const bulk = req.body?.bulk;
        if (!Array.isArray(bulk) || bulk.length < 1 || bulk.length > 500 || bulk.some((x: any) => !/^[A-Z0-9]{5,30}$/i.test(String(x)))) {
          sendError(res, 400, 'Tracking accepts 1 to 500 valid article numbers per request.'); return;
        }
        await proxyJson(res, '/v1/tracking/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bulk }) });
        return;
      }
      if (req.method === 'POST' && path === '/label/domestic') {
        if (!Array.isArray(req.body) || req.body.length < 1 || req.body.length > 100) {
          sendError(res, 400, 'Label generation requires an array of 1 to 100 label records.'); return;
        }
        const upstream = await indiaPostRequest('/v1/label/create/domestic', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/pdf' }, body: JSON.stringify(req.body)
        });
        const bytes = Buffer.from(await upstream.arrayBuffer());
        res.status(upstream.status).set('Content-Type', upstream.ok ? 'application/pdf' : (upstream.headers.get('content-type') || 'application/json'));
        res.set('Content-Disposition', 'attachment; filename="indiapost-label.pdf"').send(bytes);
        return;
      }
      sendError(res, 404, 'India Post API route not found.');
    } catch (error: any) {
      console.error('India Post API error', error);
      sendError(res, 502, error?.message || 'India Post service request failed.');
    }
  }
);

export const indiaPostWebhook = onRequest(
  { region: 'asia-south1', timeoutSeconds: 60, memory: '256MiB', secrets: [indiaPostWebhookSecret] },
  async (req, res) => {
    if (req.method !== 'POST') { sendError(res, 405, 'POST only.'); return; }
    const expected = indiaPostWebhookSecret.value();
    const supplied = String(req.headers['x-indiapost-webhook-secret'] || '');
    if (!expected || supplied !== expected) { sendError(res, 401, 'Webhook authentication failed.'); return; }

    const event = req.body || {};
    const articleNumber = String(event.article_number || '').trim();
    const eventCode = String(event.event_code || '').trim();
    const eventDate = String(event.event_date || '').trim();
    const eventTime = String(event.event_time || '').trim();
    if (!articleNumber || !eventCode || !eventDate) { sendError(res, 400, 'Webhook payload is missing article_number, event_code or event_date.'); return; }

    const eventId = Buffer.from(`${articleNumber}|${eventDate}|${eventTime}|${eventCode}`).toString('base64url').slice(0, 140);
    try {
      const shipmentRef = db.collection('indiaPostShipments').doc(articleNumber);
      await db.runTransaction(async (tx) => {
        const eventRef = shipmentRef.collection('events').doc(eventId);
        const prior = await tx.get(eventRef);
        if (!prior.exists) tx.set(eventRef, { ...event, receivedAt: FieldValue.serverTimestamp(), source: 'indiapost_webhook' });
        tx.set(shipmentRef, {
          articleNumber,
          latestEventCode: eventCode,
          latestEventDescription: String(event.event_description || eventCode),
          latestEventDate: eventDate,
          latestEventTime: eventTime,
          latestEventOffice: String(event.event_office_name || ''),
          destinationPincode: String(event.destination_pincode || ''),
          invoiceNo: String(event.invoice_no || ''),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
      });
      res.status(200).json({ success: true, received: true });
    } catch (error) {
      console.error('India Post webhook persistence failed', error);
      sendError(res, 500, 'Could not save shipment event.');
    }
  }
);
