import { createHash } from 'node:crypto';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

export const WHATSAPP_BUSINESS_ACCOUNT_ID = '1024692244044681';
export const TEMPLATE_SYNC_DOCUMENT = 'whatsappTemplateSync/catalog';

// The webhook's signed body is checked before this helper is invoked.
// Only events for the configured WABA trigger a catalog invalidation.
export function templateStatusSignalId(wabaId: unknown, entryTime: unknown, value: unknown): string | null {
  if (String(wabaId ?? '') !== WHATSAPP_BUSINESS_ACCOUNT_ID || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string,unknown>;
  const id = typeof data.message_template_id === 'number' || typeof data.message_template_id === 'string'
    ? String(data.message_template_id) : '';
  const event = typeof data.event === 'string' ? data.event.trim() : '';
  if (!/^\d{1,64}$/.test(id) || !/^[A-Z_]{1,64}$/.test(event)) return null;
  // Do not store the event body, template text, recipient details or secrets.
  // The hash is only for retry deduplication, never template identity.
  return createHash('sha256').update(JSON.stringify([
    id, event, String(entryTime ?? '').slice(0,32),
    String(data.message_template_language ?? '').slice(0,32),
    String(data.reason ?? '').slice(0,128)
  ])).digest('hex');
}

export async function publishTemplateStatusSignal(wabaId: unknown, entryTime: unknown, value: unknown): Promise<boolean> {
  const signalId = templateStatusSignalId(wabaId, entryTime, value);
  if (!signalId) return false;
  const db = getFirestore();
  const ref = db.doc(TEMPLATE_SYNC_DOCUMENT);
  return db.runTransaction(async tx => {
    const prior = await tx.get(ref);
    if (prior.get('lastEventHash') === signalId) return false;
    // A replay arriving out of order can only cause another canonical list
    // fetch; it never overwrites a template's current approval status.
    tx.set(ref,{
      revision: FieldValue.increment(1),
      lastEventHash: signalId,
      lastWebhookAt: FieldValue.serverTimestamp()
    },{merge:true});
    return true;
  });
}
