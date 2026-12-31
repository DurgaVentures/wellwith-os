import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { uploadWhatsAppLibraryImage, uploadWhatsAppLibraryVideo } from './whatsappImageUpload.js';
import { readBroadcastImagePreview } from './exhibitionBroadcastImage.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const ACCESS_TOKEN = defineSecret('WHATSAPP_ACCESS_TOKEN');
const PHONE_NUMBER_ID = defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const STAFF_ROLES = new Set(['super_admin', 'owner', 'manager', 'marketing', 'telecaller', 'cashier']);
const MAX_VIDEO = 16 * 1024 * 1024;
const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_DOCUMENT = 100 * 1024 * 1024;
const MIME_TYPES: Record<string, { type: 'image' | 'video' | 'document'; max: number }> = {
  'image/jpeg': { type: 'image', max: MAX_IMAGE },
  'image/png': { type: 'image', max: MAX_IMAGE },
  'video/mp4': { type: 'video', max: MAX_VIDEO },
  'video/3gpp': { type: 'video', max: MAX_VIDEO },
  'application/pdf': { type: 'document', max: MAX_DOCUMENT },
  'application/msword': { type: 'document', max: MAX_DOCUMENT },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { type: 'document', max: MAX_DOCUMENT },
  'application/vnd.ms-excel': { type: 'document', max: MAX_DOCUMENT },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { type: 'document', max: MAX_DOCUMENT },
  'text/plain': { type: 'document', max: MAX_DOCUMENT }
};

async function requireStaff(request: any): Promise<{ uid: string; name: string }> {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
  const profile = (await getFirestore().collection('users').doc(uid).get()).data();
  if (profile?.status !== 'active' || !STAFF_ROLES.has(String(profile.role ?? ''))) {
    throw new HttpsError('permission-denied', 'Your role cannot access the WhatsApp media library.');
  }
  return { uid, name: String(profile.displayName ?? profile.name ?? 'WELLWITH Staff') };
}

function required(value: unknown, label: string, max = 500): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `Enter ${label}.`);
  const result = value.trim();
  if (!result || result.length > max) throw new HttpsError('invalid-argument', `Invalid ${label}.`);
  return result;
}

function safeName(value: string): string {
  return value.replace(/[\\/\\\\\u0000-\u001f]/g, '_').slice(0, 180) || 'attachment';
}

export const manageWhatsAppMedia = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT, memory:'512MiB', concurrency:2, timeoutSeconds:120, secrets: [ACCESS_TOKEN, PHONE_NUMBER_ID] },
  async request => {
    const staff = await requireStaff(request);
    const db = getFirestore();
    const collection = db.collection('whatsappMedia');
    const action = request.data?.action;

    if(action==='uploadImage')return uploadWhatsAppLibraryImage(db,staff.uid,String(request.auth?.token?.role??''),request.data);
    if(action==='uploadVideo')return uploadWhatsAppLibraryVideo(db,staff.uid,String(request.auth?.token?.role??''),request.data);

    if (action === 'previewImage') {
      if(Object.keys(request.data??{}).length!==2||!Object.hasOwn(request.data,'mediaId'))throw new HttpsError('invalid-argument','Choose one registered image.');
      const result=await readBroadcastImagePreview(db,request.data.mediaId);
      await requireStaff(request); // Recheck the same active library role before returning private bytes.
      return result;
    }

    if (action === 'list') {
      const snapshot = await collection.orderBy('createdAt', 'desc').limit(200).get();
      return { media: snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id, name: String(data.name ?? ''), mimeType: String(data.mimeType ?? ''),
          size: Number(data.size ?? 0), category: String(data.category ?? 'General'),
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? '',
          uploadedByName: String(data.uploadedByName ?? '')
        };
      }) };
    }

    if (action === 'register') {
      const storagePath = required(request.data?.storagePath, 'the uploaded file path', 500);
      if (!storagePath.startsWith(`whatsappMedia/${staff.uid}/`) || storagePath.includes('..')) {
        throw new HttpsError('permission-denied', 'The uploaded file path is not valid for your account.');
      }
      const file = getStorage().bucket().file(storagePath);
      const [metadata] = await file.getMetadata().catch(() => { throw new HttpsError('not-found', 'Uploaded media file was not found.'); });
      const mimeType = String(metadata.contentType ?? '');
      const rule = MIME_TYPES[mimeType];
      const size = Number(metadata.size ?? 0);
      if (!rule || size <= 0 || size > rule.max) {
        await file.delete().catch(() => undefined);
        throw new HttpsError('invalid-argument', 'This file type or size is not supported by the WhatsApp media library.');
      }
      const name = safeName(required(request.data?.name, 'a file name', 180));
      const category = required(request.data?.category ?? 'General', 'a category', 60);
      const ref = await collection.add({
        name, mimeType, size, type: rule.type, category, storagePath,
        uploadedBy: staff.uid, uploadedByName: staff.name,
        createdAt: FieldValue.serverTimestamp()
      });
      return { id: ref.id, saved: true };
    }

    if (action === 'delete') {
      if((await db.collection('users').doc(staff.uid).get()).data()?.role==='cashier')throw new HttpsError('permission-denied','Cashiers cannot delete WhatsApp media.');
      const id = required(request.data?.mediaId, 'a media item ID', 128);
      const ref = collection.doc(id);
      const snap = await ref.get();
      if (!snap.exists) throw new HttpsError('not-found', 'Saved media was not found.');
      const data = snap.data()!;
      if (data.uploadedBy !== staff.uid && !['super_admin', 'owner', 'manager'].includes(String((await db.collection('users').doc(staff.uid).get()).data()?.role ?? ''))) {
        throw new HttpsError('permission-denied', 'Only the uploader or a manager can delete this media.');
      }
      await getStorage().bucket().file(String(data.storagePath)).delete().catch(() => undefined);
      await ref.delete();
      return { deleted: true };
    }

    if (action === 'send') {
      const mediaId = required(request.data?.mediaId, 'a saved media item ID', 128);
      const rawTo = required(request.data?.to, 'a recipient mobile number', 40);
      const to = rawTo.replace(/[^0-9]/g, '');
      if (!/^[0-9]{10,15}$/.test(to)) throw new HttpsError('invalid-argument', 'Enter a valid recipient number with country code.');
      const caption = typeof request.data?.caption === 'string' ? request.data.caption.trim().slice(0, 1024) : '';
      const snap = await collection.doc(mediaId).get();
      if (!snap.exists) throw new HttpsError('not-found', 'Saved media was not found.');
      const media = snap.data()!;
      const rule = MIME_TYPES[String(media.mimeType ?? '')];
      if (!rule || Number(media.size ?? 0) > rule.max) throw new HttpsError('failed-precondition', 'This media is no longer supported.');
      const phoneNumberId = PHONE_NUMBER_ID.value();
      const token = ACCESS_TOKEN.value();
      if (!phoneNumberId || !token) throw new HttpsError('failed-precondition', 'WhatsApp Cloud API credentials are not configured.');
      const conversationId = (await import('node:crypto')).createHash('sha256').update(`${phoneNumberId}:${to}`).digest('hex');
      const conversation = await db.collection('whatsappConversations').doc(conversationId).get();
      const lastInboundAt = conversation.data()?.lastInboundAt?.toMillis?.() ?? 0;
      if (!lastInboundAt || Date.now() - lastInboundAt >= 24 * 60 * 60 * 1000) {
        throw new HttpsError('failed-precondition', 'The 24-hour customer-service window has expired. Send an approved WhatsApp template instead.');
      }

      const [bytes] = await getStorage().bucket().file(String(media.storagePath)).download();
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', String(media.mimeType));
      form.append('file', new Blob([new Uint8Array(bytes)], { type: String(media.mimeType) }), safeName(String(media.name ?? 'attachment')));
      const upload = await fetch(`https://graph.facebook.com/v27.0/${encodeURIComponent(phoneNumberId)}/media`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form
      });
      const uploaded = await upload.json().catch(() => ({})) as any;
      if (!upload.ok || !uploaded?.id) {
        console.error('WhatsApp media upload failed', { status: upload.status, error: uploaded?.error?.code ?? 'unknown' });
        throw new HttpsError('failed-precondition', String(uploaded?.error?.message ?? 'WhatsApp could not process this media.'));
      }
      const mediaObject = rule.type === 'document'
        ? { id: String(uploaded.id), caption: caption || undefined, filename: safeName(String(media.name ?? 'attachment')) }
        : { id: String(uploaded.id), caption: caption || undefined };
      const response = await fetch(`https://graph.facebook.com/v27.0/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: rule.type, [rule.type]: mediaObject })
      });
      const result = await response.json().catch(() => ({})) as any;
      if (!response.ok) {
        console.error('WhatsApp media message failed', { status: response.status, error: result?.error?.code ?? 'unknown' });
        throw new HttpsError('failed-precondition', String(result?.error?.message ?? 'WhatsApp media message could not be sent.'));
      }
      const wamid = String(result?.messages?.[0]?.id ?? '');
      if (!wamid) throw new HttpsError('internal', 'WhatsApp accepted no message ID.');
      const messageId = (await import('node:crypto')).createHash('sha256').update(`${phoneNumberId}:${wamid}`).digest('hex');
      const conversationRef = db.collection('whatsappConversations').doc(conversationId);
      const now = Timestamp.now();
      await db.runTransaction(async tx => {
        const conversation = await tx.get(conversationRef);
        tx.create(conversationRef.collection('messages').doc(messageId), {
          wamid, direction: 'outbound', type: rule.type,
          content: { type: rule.type, caption, mediaId: String(uploaded.id), filename: safeName(String(media.name ?? 'attachment')), mimeType: String(media.mimeType) },
          status: 'sent', phoneNumberId, waId: to, senderUid: staff.uid, senderName: staff.name,
          messageAt: now, createdAt: FieldValue.serverTimestamp()
        });
        tx.set(conversationRef, {
          phoneNumberId, waId: to, unreadCount: conversation.data()?.unreadCount ?? 0,
          updatedAt: FieldValue.serverTimestamp(), lastMessageAt: now,
          lastMessagePreview: `[${rule.type}] ${String(media.name ?? 'attachment')}`.slice(0, 180),
          lastMessageDirection: 'outbound'
        }, { merge: true });
      });
      return { sent: true, wamid };
    }

    throw new HttpsError('invalid-argument', 'Choose a valid WhatsApp media action.');
  }
);
