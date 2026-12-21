import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const appSecret = defineSecret('WHATSAPP_APP_SECRET');
const verifyToken = defineSecret('WHATSAPP_VERIFY_TOKEN');

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function validSignature(rawBody: Buffer, supplied: string, secret: string): boolean {
  if (!/^sha256=[a-f0-9]{64}$/i.test(supplied)) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  return safeEqual(supplied.toLowerCase(), expected);
}

function messageContent(message: Record<string, any>): Record<string, unknown> {
  const type = String(message.type ?? 'unknown');
  if (type === 'text') return { type, text: String(message.text?.body ?? '').slice(0, 4096) };
  if (type === 'button') return { type, text: String(message.button?.text ?? '').slice(0, 1024), payload: String(message.button?.payload ?? '').slice(0, 1024) };
  if (type === 'interactive') {
    const reply = message.interactive?.button_reply ?? message.interactive?.list_reply ?? {};
    return { type, text: String(reply.title ?? '').slice(0, 1024), replyId: String(reply.id ?? '').slice(0, 256) };
  }
  if (['image', 'audio', 'video', 'document', 'sticker'].includes(type)) {
    const media = message[type] ?? {};
    return {
      type,
      mediaId: String(media.id ?? '').slice(0, 256),
      mimeType: String(media.mime_type ?? '').slice(0, 128),
      caption: String(media.caption ?? '').slice(0, 1024),
      fileName: String(media.filename ?? '').slice(0, 255)
    };
  }
  if (type === 'location') {
    const location = message.location ?? {};
    return {
      type,
      latitude: Number(location.latitude),
      longitude: Number(location.longitude),
      name: String(location.name ?? '').slice(0, 255),
      address: String(location.address ?? '').slice(0, 512)
    };
  }
  return { type };
}

function messagePreview(content: Record<string, unknown>): string {
  const text = typeof content.text === 'string' ? content.text : '';
  const caption = typeof content.caption === 'string' ? content.caption : '';
  return (text || caption || `${String(content.type ?? 'unknown')} message`).slice(0, 180);
}

async function storeIncomingMessage(phoneNumberId: string, displayPhoneNumber: string, contactName: string, message: Record<string, any>) {
  const waId = String(message.from ?? '').trim();
  const wamid = String(message.id ?? '').trim();
  if (!waId || waId.length > 64 || waId.includes('/') || !wamid || wamid.length > 512 || wamid.includes('/')) return;

  const db = getFirestore();
  const conversationId = digest(`${phoneNumberId}:${waId}`);
  const messageId = digest(`${phoneNumberId}:${wamid}`);
  const conversationRef = db.collection('whatsappConversations').doc(conversationId);
  const messageRef = conversationRef.collection('messages').doc(messageId);
  const content = messageContent(message);
  const seconds = Number(message.timestamp);
  const messageAt = Number.isFinite(seconds) && seconds > 0 ? Timestamp.fromMillis(seconds * 1000) : Timestamp.now();

  await db.runTransaction(async transaction => {
    const [existingMessage, conversation] = await Promise.all([
      transaction.get(messageRef),
      transaction.get(conversationRef)
    ]);
    if (existingMessage.exists) return;

    transaction.create(messageRef, {
      wamid,
      direction: 'inbound',
      type: String(message.type ?? 'unknown'),
      content,
      status: 'received',
      phoneNumberId,
      waId,
      messageAt,
      createdAt: FieldValue.serverTimestamp()
    });

    const previousAt = conversation.data()?.lastMessageAt as Timestamp | undefined;
    const isLatest = !previousAt || messageAt.toMillis() >= previousAt.toMillis();
    transaction.set(conversationRef, {
      phoneNumberId,
      displayPhoneNumber,
      waId,
      ...(contactName ? { customerName: contactName.slice(0, 120) } : {}),
      unreadCount: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
      ...(isLatest ? {
        lastMessageAt: messageAt,
        lastMessagePreview: messagePreview(content),
        lastMessageDirection: 'inbound'
      } : {})
    }, { merge: true });
  });
}

async function storeMessageStatus(phoneNumberId: string, status: Record<string, any>) {
  const wamid = String(status.id ?? '').trim();
  const recipientId = String(status.recipient_id ?? '').trim();
  const state = String(status.status ?? '').trim();
  if (!wamid || !recipientId || !state || wamid.includes('/') || recipientId.includes('/')) return;

  const db = getFirestore();
  const conversationId = digest(`${phoneNumberId}:${recipientId}`);
  const messageId = digest(`${phoneNumberId}:${wamid}`);
  const messageRef = db.collection('whatsappConversations').doc(conversationId).collection('messages').doc(messageId);
  const seconds = Number(status.timestamp);
  const statusAt = Number.isFinite(seconds) && seconds > 0 ? Timestamp.fromMillis(seconds * 1000) : Timestamp.now();
  const eventId = digest(`${phoneNumberId}:${wamid}:${state}:${String(status.timestamp ?? '')}`);
  const eventRef = db.collection('whatsappMessageStatusEvents').doc(eventId);

  await db.runTransaction(async transaction => {
    const [event, message] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(messageRef)
    ]);
    if (event.exists) return;
    transaction.create(eventRef, {
      phoneNumberId,
      wamid,
      recipientId,
      status: state,
      statusAt,
      errors: Array.isArray(status.errors) ? status.errors.slice(0, 3) : [],
      receivedAt: FieldValue.serverTimestamp()
    });
    if (message.exists) {
      transaction.update(messageRef, {
        status: state,
        statusAt,
        ...(Array.isArray(status.errors) && status.errors.length ? { statusErrors: status.errors.slice(0, 3) } : {}),
        updatedAt: FieldValue.serverTimestamp()
      });
    }
  });
}

export const whatsappWebhook = onRequest(
  { region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [appSecret, verifyToken] },
  async (req, res) => {
    if (req.method === 'GET') {
      const mode = String(req.query['hub.mode'] ?? '');
      const token = String(req.query['hub.verify_token'] ?? '');
      const challenge = String(req.query['hub.challenge'] ?? '');
      if (mode === 'subscribe' && safeEqual(token, verifyToken.value()) && challenge.length > 0) {
        res.status(200).send(challenge);
        return;
      }
      res.status(403).send('Webhook verification failed');
      return;
    }

    if (req.method !== 'POST') {
      res.set('Allow', 'GET, POST');
      res.status(405).send('Method not allowed');
      return;
    }

    const rawBody = req.rawBody;
    const signature = String(req.get('x-hub-signature-256') ?? '');
    if (!rawBody || !validSignature(rawBody, signature, appSecret.value())) {
      res.status(401).send('Invalid webhook signature');
      return;
    }

    let payload: Record<string, any>;
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as Record<string, any>;
    } catch {
      res.status(400).send('Invalid JSON');
      return;
    }

    if (payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
      res.status(200).send('Ignored');
      return;
    }

    try {
      for (const entry of payload.entry) {
        if (!Array.isArray(entry.changes)) continue;
        for (const change of entry.changes) {
          if (change.field !== 'messages') continue;
          const value = change.value ?? {};
          const phoneNumberId = String(value.metadata?.phone_number_id ?? '').trim();
          if (!phoneNumberId) continue;
          const displayPhoneNumber = String(value.metadata?.display_phone_number ?? '').slice(0, 32);
          const contacts = new Map<string, string>(
            (Array.isArray(value.contacts) ? value.contacts : []).map((contact: Record<string, any>) => [
              String(contact.wa_id ?? ''),
              String(contact.profile?.name ?? '')
            ] as [string, string])
          );
          if (Array.isArray(value.messages)) {
            for (const message of value.messages) {
              const waId = String(message.from ?? '');
              await storeIncomingMessage(phoneNumberId, displayPhoneNumber, contacts.get(waId) ?? '', message);
            }
          }
          if (Array.isArray(value.statuses)) {
            for (const status of value.statuses) await storeMessageStatus(phoneNumberId, status);
          }
        }
      }
      res.status(200).send('EVENT_RECEIVED');
    } catch (error) {
      console.error('WhatsApp webhook processing failed', error);
      res.status(500).send('Webhook processing failed');
    }
  }
);
