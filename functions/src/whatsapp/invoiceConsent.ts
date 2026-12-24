import { getApp } from 'firebase-admin/app';
import { FieldValue, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { WHATSAPP_BUSINESS_ACCOUNT_ID } from './templateSync.js';

export const business = 'demo-invoice-line';
export const scope = 'whatsapp_invoice_pdf_90d_v2';
export const optIn = 'I agree to receive only future WELLWITH invoice PDFs on this WhatsApp number for 90 days. No marketing. I can revoke at any time by replying STOP.';
export const withdrawal = (text:string) =>
  ['stop','unsubscribe','stop invoices'].includes(text.trim().toLocaleLowerCase('en-IN'));

// Called only inside the verified webhook's first-insert transaction. No grant
// is created here. A human must still review evidence and canonical identity.
export async function captureInvoiceEvent(db:Firestore,tx:Transaction,account:unknown,phone:string,
  message:DocumentData,messageId:string,conversationId:string) {
  if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18495' ||
      getApp().options.projectId !== 'demo-wa-outbox' || account !== WHATSAPP_BUSINESS_ACCOUNT_ID ||
      phone !== business || typeof message.from !== 'string' || !/^91[6-9]\d{9}$/.test(message.from) ||
      message.type !== 'text' || typeof message.text?.body !== 'string') return;
  const text = message.text.body;
  const base = {scope,messageId,conversationId,source:'signed-webhook',receivedAt:FieldValue.serverTimestamp()};
  if (withdrawal(text)) {
    const stop = db.collection('whatsappInvoiceStops').doc(conversationId);
    if (!(await tx.get(stop)).exists) tx.create(stop,base);
    tx.create(db.collection('whatsappInvoiceIntake').doc(messageId),{...base,kind:'withdrawal'});
    return;
  }
  if (text !== optIn || typeof message.timestamp !== 'string' || !/^\d{10}$/.test(message.timestamp) ||
      typeof message.id !== 'string' || !/^wamid\.[^\s/]{1,506}$/.test(message.id)) return;
  const matches = await tx.get(db.collection('customers').where('mobileNormalized','==',message.from.slice(2)).limit(2));
  if (matches.size !== 1 || matches.docs[0].get('status') !== 'active') return;
  tx.create(db.collection('whatsappInvoiceIntake').doc(messageId),{
    ...base,kind:'request',customerId:matches.docs[0].id
  });
}
