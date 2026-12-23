// The initial production boundary deliberately exposes only the tested
// ordinary anonymous store cash checkout. Other workflows retain legacy POS.
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { walkInCheckout } from './walkInCheckout.js';

type CoreRequest = Parameters<typeof walkInCheckout.run>[0];
type CheckoutData = CoreRequest['data'];
const permittedRoot = new Set([
  'requestId','offline','channel','eventId','saleDate','paymentMode','paymentConfirmed','lines'
]);

function rejectPath(): never {
  throw new HttpsError('failed-precondition',
    'This checkout path is limited to an ordinary same-day store cash walk-in at the current master price.');
}

// The core independently validates the entire request and active staff role,
// recalculates price/tax/stock and creates all financial records atomically.
export const storeCashCheckout = onCall<CheckoutData>({
  region:'asia-south1',cors:callableCors,
  serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'
}, async request => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated','Staff login required');
  const data: unknown = request.data;
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new HttpsError('invalid-argument','Invalid POS checkout');
  const payload = data as Record<string,unknown>;
  // Owner-bound read-only recovery of a possibly committed request ID.
  // The core enforces the exact status payload and active staff identity.
  if (Object.hasOwn(payload,'statusRequestId')) return walkInCheckout.run(request);
  const today = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
  if (Object.keys(payload).some(key=>!permittedRoot.has(key)) ||
      payload.channel !== 'store' || payload.eventId !== null ||
      payload.offline !== false || payload.saleDate !== today ||
      payload.paymentMode !== 'Cash' || payload.paymentConfirmed !== true ||
      !Array.isArray(payload.lines) || !payload.lines.length)
    rejectPath();
  if (payload.lines.some(line=>{
    if (!line || typeof line !== 'object' || Array.isArray(line)) return true;
    const item = line as Record<string,unknown>;
    return item.saleUnit !== 'pack' || item.isFree === true ||
      (item.finalPaise !== undefined && item.finalPaise !== item.expectedPaise);
  })) rejectPath();
  return walkInCheckout.run(request);
});
