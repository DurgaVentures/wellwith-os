// Branch-only checkout adapter. The production POS still uses its existing writer
// until callable transport, business parity and cutover gates are satisfied.
export type AtomicLine = { productId: string; quantity: number; saleUnit: 'pack' | 'piece'; expectedPaise: number; finalPaise?: number; isFree?: boolean };
export type AtomicTender = { method: 'Cash' | 'UPI' | 'Card' | 'Bank transfer'; paise: number; reference: string };
export type AtomicIntent = {
  offline: boolean; queuedByUid?: string; channel: 'store' | 'exhibition' | 'online' | 'b2b'; eventId: string | null;
  saleDate: string; saleDateReason?: string; paymentMode: AtomicTender['method'] | 'Cheque' | 'Split' | 'COD' | 'Credit';
  paymentConfirmed: boolean; tenders?: AtomicTender[]; dueDate?: string;
  customer?: { id: string; mobile: string; name?: string; alternateMobile?: string };
  shipping?: { address: string; city: string; state: string; pincode: string; postOffice: string };
  leadId?: string; lines: AtomicLine[];
};
export type CheckoutReceipt = { saleId: string; invoiceNo: string; warning?: string };
type Pending = { version: 1; requestId: string; fingerprint: string };
type StorageLike = Pick<Storage,'getItem'|'setItem'|'removeItem'>;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const fingerprintPattern = /^[a-f0-9]{64}$/;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([,item]) => item !== undefined)
      .sort(([a],[b]) => a.localeCompare(b))
      .map(([name,item]) => [name,canonical(item)]));
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Invalid checkout data.');
  return value;
}
export function currencyPaise(amount: number): number {
  const cents = Math.round((amount + Number.EPSILON) * 100);
  if (!Number.isFinite(amount) || !Number.isSafeInteger(cents) || cents < 0) throw new Error('Invalid checkout price.');
  return cents;
}
export async function checkoutFingerprint(intent: AtomicIntent): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(canonical(intent)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
}
export function readPendingCheckout(storage: StorageLike, key: string): Pending | null {
  const raw = storage.getItem(key);
  if (raw === null) return null;
  let pending: any;
  try { pending = JSON.parse(raw); } catch { throw new Error('Previous checkout needs reconciliation; do not resubmit.'); }
  if (pending?.version !== 1 || !uuid.test(String(pending.requestId)) || !fingerprintPattern.test(String(pending.fingerprint)))
    throw new Error('Previous checkout needs reconciliation; do not resubmit.');
  return pending as Pending;
}
export function checkoutStorageKey(uid: string): string {
  if (!uid.trim()) throw new Error('Sign in before checkout.');
  return 'wellwith.atomicCheckout.v1.' + uid;
}
export async function prepareCheckoutAttempt(storage: StorageLike, key: string, intent: AtomicIntent): Promise<AtomicIntent & {requestId:string}> {
  const fingerprint = await checkoutFingerprint(intent);
  let pending = readPendingCheckout(storage,key);
  if (pending && pending.fingerprint !== fingerprint)
    throw new Error('A different checkout is still pending. Reconcile its receipt before starting another bill.');
  if (!pending) {
    pending = {version:1, requestId:crypto.randomUUID(), fingerprint};
    // Only a random ID and SHA-256 fingerprint are persisted; no customer data,
    // transaction details, tokens or payment values are stored in this record.
    storage.setItem(key,JSON.stringify(pending));
  }
  const verified = readPendingCheckout(storage,key);
  if (verified?.requestId !== pending.requestId || verified.fingerprint !== fingerprint)
    throw new Error('Checkout storage changed. Reconcile before resubmitting.');
  return {...intent,requestId:pending.requestId};
}
export type CheckoutStatus = {status:'unknown'} | ({status:'committed'} & CheckoutReceipt);
export function pendingCheckoutStatusRequest(storage: StorageLike,key:string): {statusRequestId:string} | null {
  const pending=readPendingCheckout(storage,key);
  return pending ? {statusRequestId:pending.requestId} : null;
}
export function finishCheckoutAttempt(storage: StorageLike,key:string,requestId:string,receipt:CheckoutReceipt): void {
  if (!receipt || typeof receipt.saleId !== 'string' || !receipt.saleId || typeof receipt.invoiceNo !== 'string' || !receipt.invoiceNo)
    throw new Error('Checkout outcome is not confirmed; verify the receipt before clearing it.');
  const pending=readPendingCheckout(storage,key);
  if (!pending || pending.requestId !== requestId) throw new Error('Checkout receipt does not match the pending bill.');
  storage.removeItem(key);
}
