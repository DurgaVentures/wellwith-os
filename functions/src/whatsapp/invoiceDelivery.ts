import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import type { App } from 'firebase-admin/app';

// Deliberately absent from index.ts. There is no trigger, worker or send switch.
const channels = new Set(['store', 'online', 'b2b', 'exhibition']);
export const safeId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9_-]{1,150}$/.test(id) && !/^__.*__$/.test(id);
export function mobile(value: unknown) {
  if (typeof value !== 'string') return '';
  return /^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(value.trim())?.[1] ?? '';
}

// Prototype contract only. Held entries are never consumable by a sender.
export async function previewInvoiceDelivery(app: App, saleId: string) {
  if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18492' || app.options.projectId !== 'demo-wa-invoice')
    throw new Error('Invoice delivery preview requires the isolated emulator.');
  if (!safeId(saleId)) throw new Error('Invalid sale ID.');
  const db = getFirestore(app);
  const job = db.collection('whatsappInvoicePreviews').doc(saleId);
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(db.collection('sales').doc(saleId));
    const sale = snapshot.data();
    if (!sale || sale.status !== 'completed' || !channels.has(sale.channel) ||
        typeof sale.invoiceNo !== 'string' || !sale.invoiceNo.trim() ||
        !safeId(sale.invoiceSequenceId) || !Number.isSafeInteger(sale.invoiceSequenceNumber) ||
        sale.invoiceSequenceNumber <= 0 || !(sale.invoiceIssuedAt instanceof Timestamp) ||
        sale.currency !== 'INR' || !Number.isFinite(sale.total) || sale.total <= 0 || !Array.isArray(sale.items) || !sale.items.length)
      return 'incomplete';
    const customerId = sale.customerId;
    const number = mobile(sale.customerMobile);
    if (!safeId(customerId) || !number) return 'no-recipient';
    const [customer, normalized, aliases, permission, existing] = await Promise.all([
      tx.get(db.collection('customers').doc(customerId)),
      tx.get(db.collection('customers').where('mobileNormalized','==',number).limit(2)),
      tx.get(db.collection('customers').where('mobile','in',
        [number,'0'+number,'91'+number,'+91'+number,'+91 '+number,'+91-'+number]).limit(2)),
      tx.get(db.collection('whatsappInvoicePermissions').doc(customerId)),
      tx.get(job)
    ]);
    const profile = customer.data();
    if (profile?.status !== 'active' || profile.mobileNormalized !== number ||
        mobile(profile.mobile) !== number || normalized.size !== 1 || normalized.docs[0].id !== customerId ||
        aliases.size !== 1 || aliases.docs[0].id !== customerId) return 'identity-review';

    // Proposed, server-owned evidence. Never infer permission from a chat or a marketing flag.
    const grant = permission.data();
    const now = Timestamp.now();
    if (!grant || grant.customerId !== customerId || grant.waId !== '91'+number ||
        grant.scope !== 'whatsapp_invoice_pdf' || grant.state !== 'granted' ||
        !safeId(grant.evidenceId) || grant.revokedAt != null ||
        !(grant.verifiedAt instanceof Timestamp) || !(grant.grantedAt instanceof Timestamp) ||
        grant.verifiedAt.toMillis() > grant.grantedAt.toMillis() ||
        grant.grantedAt.toMillis() > sale.invoiceIssuedAt.toMillis() || sale.invoiceIssuedAt.toMillis() > now.toMillis() ||
        !(grant.expiresAt instanceof Timestamp) || grant.expiresAt.toMillis() <= now.toMillis())
      return 'permission-required';

    const old = existing.data();
    if (old) {
      return old.state === 'held' && old.invoiceNo === sale.invoiceNo && old.customerId === customerId &&
        snapshot.updateTime!.isEqual(old.saleVersion) && permission.updateTime!.isEqual(old.permissionVersion)
        ? 'duplicate' : 'review';
    }
    tx.create(job, {
      state:'held', saleId, invoiceNo:sale.invoiceNo, channel:sale.channel, customerId,
      saleVersion:snapshot.updateTime, permissionVersion:permission.updateTime,
      createdAt:FieldValue.serverTimestamp()
    });
    return 'held';
  });
}

// Future webhook projection after verifying sender, provider message ID and recipient.
// Never treat transport ambiguity as retry permission or regress a delivered message.
export type DeliveryState = 'uncertain' | 'sent' | 'failed' | 'delivered' | 'read';
export function projectDelivery(current:DeliveryState, event:Exclude<DeliveryState,'uncertain'>) {
  const rank = {uncertain:0,sent:1,failed:2,delivered:3,read:4};
  return rank[event] > rank[current] ? event : current;
}
