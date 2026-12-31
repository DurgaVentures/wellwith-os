import {inspectSignedOwnerChallenge,writeSignedOwnerChallenge,isOwnerSignedChallengeText,OWNER_SIGNED_CHALLENGE_RELEASE_ENABLED} from './ownerSignedChallenge.js';
import {readAutomationControl,automationEventAllowed} from './conversationAutomationControl.js';
import {validSignature} from './whatsappWebhookSignature.js';
export {validSignature} from './whatsappWebhookSignature.js';
import {inspectSignedVisualCrmInbound,writeSignedVisualCrmInbound} from './visualCrmRuntime.js';
import {visualCheckoutCustomerRuntimeAvailable} from './visualCheckoutCustomerRelease.js';
import {VISUAL_OWNER_PILOT_RELEASE_ENABLED} from './visualOwnerPilotRelease.js';
import {VISUAL_CRM_INTERNAL_RUNTIME_ENABLED} from './visualCrmRelease.js';
import {VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_RECONCILIATION_ENABLED,inspectSignedVisualInbound,writeSignedVisualInbound,captureVisualSignedProviderStatus} from './visualSignedWorkflowRuntime.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { FieldValue, Timestamp, getFirestore, type DocumentReference } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { defineSecret } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';
import { messageContent, messagePreview } from './messageContent.js';
import { publishTemplateStatusSignal } from './templateSync.js';
import { captureInvoiceConsentEvidence, INVOICE_PERMISSION_TEXT } from './invoiceConsentIntake.js';
import {inspectSignedCtwa,writeSignedCtwa} from './ctwaPrepaidRuntime.js';
import {inspectOwnerPaymentPilotInbound,writeOwnerPaymentPilotInbound} from './ownerPaymentPilot.js';
import { captureInvoiceProviderStatus } from './invoiceProviderStatus.js';
import {captureBroadcastProviderStatus} from './exhibitionBroadcastRepository.js';
import {captureMarketingPilotStatus} from './marketingMessagesOwnerPilotRepository.js';
import {MM_OWNER_PILOT_RECONCILE_ENABLED} from './marketingMessagesOwnerPilot.js';
import {BROADCAST_RUNTIME_ENABLED} from './exhibitionBroadcastModel.js';
import {LINEAR_KEYWORD_EXECUTION_ENABLED,inspectSignedLinearInbound,writeSignedLinearInbound,linearInboundClaimedByOther,type LinearScope} from './linearWorkflowRuntime.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {inspectSignedPrivateGraphInbound,writeSignedPrivateGraphInbound} from './privateGraphPilot.js';
import {GRAPH_PRIVATE_REPLY_PILOT_ENABLED} from './workflowGraphPrivatePilotRehearsal.js';
import {inspectReleasedOrderServiceInbound,writeOrderServiceInbound,isOrderServicePermissionInbound,isOrderServiceSpecificWithdrawal} from './orderServiceEnrollment.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const appSecret = defineSecret('WHATSAPP_APP_SECRET');
const verifyToken = defineSecret('WHATSAPP_VERIFY_TOKEN');
const linearPhone=defineSecret('WHATSAPP_PHONE_NUMBER_ID');

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export async function storeIncomingMessage(phoneNumberId: string, displayPhoneNumber: string, contactName: string, message: Record<string, any>, signedAccountId: unknown, linearSignedScope:LinearScope|null=null): Promise<{ inserted: boolean; conversationId: string; sender: string; preview: string }> {
  const waId = String(message.from ?? '').trim();
  const wamid = String(message.id ?? '').trim();
  if (!waId || waId.length > 64 || waId.includes('/') || !wamid || wamid.length > 512 || wamid.includes('/')) return { inserted: false, conversationId: '', sender: '', preview: '' };

  const db = getFirestore();
  const conversationId = digest(`${phoneNumberId}:${waId}`);
  const messageId = digest(`${phoneNumberId}:${wamid}`);
  const conversationRef = db.collection('whatsappConversations').doc(conversationId);
  const messageRef = conversationRef.collection('messages').doc(messageId);
  const content = messageContent(message);
  const seconds = Number(message.timestamp);
  const messageAt = Number.isFinite(seconds) && seconds > 0 ? Timestamp.fromMillis(seconds * 1000) : Timestamp.now();

  const inserted = await db.runTransaction(async transaction => {
    const [existingMessage, conversation] = await Promise.all([
      transaction.get(messageRef),
      transaction.get(conversationRef)
    ]);
    if (existingMessage.exists) return false;
    const automation=await readAutomationControl(db,transaction,conversationId),automationAllowed=automationEventAllowed(automation,messageAt.toMillis());
    const challengeCandidate=OWNER_SIGNED_CHALLENGE_RELEASE_ENABLED&&!!linearSignedScope&&isOwnerSignedChallengeText(message);
    const ownerChallenge=challengeCandidate&&linearSignedScope?await inspectSignedOwnerChallenge(db,transaction,{scope:linearSignedScope,accountId:signedAccountId,phoneNumberId,waId,wamid,messageId,conversationId,message,now:Date.now(),claimedByOther:false}):null;
    // Exact issued owner command with unsafe current context is private held evidence only.
    // Do not create a normal inbound message: the independent legacy CRM trigger
    // could otherwise materialize this owner as a new customer lead.
    if(ownerChallenge?.blocked){writeSignedOwnerChallenge(db,transaction,ownerChallenge);return false;}
    const challengeCommand=!!ownerChallenge;
    const ownerPilot=challengeCommand?null:await inspectOwnerPaymentPilotInbound(db,transaction,{accountId:signedAccountId,phoneNumberId,waId,conversationId,messageId,wamid,message,atMs:messageAt.toMillis(),now:Date.now()});
    const orderConsent=challengeCommand||ownerPilot?null:await inspectReleasedOrderServiceInbound(db,transaction,{accountId:signedAccountId,phoneNumberId,waId,messageId,conversationId,message,now:Date.now()},{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId});
    const orderControl=isOrderServicePermissionInbound(message)||isOrderServiceSpecificWithdrawal(message);
    // Existing order/CTWA evidence has priority over a private graph test.
    const ctwa=challengeCommand||ownerPilot||orderConsent?.kind==='grant'||orderControl?null:await inspectSignedCtwa(db,transaction,{accountId:signedAccountId,phoneNumberId,waId,wamid,messageId,conversationId,message,conversation:conversation.data(),now:Date.now()});
    const graphPilot=!challengeCommand&&linearSignedScope?await inspectSignedPrivateGraphInbound(db,transaction,{scope:linearSignedScope,accountId:signedAccountId,phoneNumberId,waId,wamid,messageId,conversationId,message,conversation:conversation.data(),now:Date.now(),automationAllowed,claimedByOther:!!ownerPilot||!!orderConsent||orderControl||ctwa?.kind==='tracked'}):null;
    const graphPrivate=graphPilot?.kind==='private'||graphPilot?.kind==='private_held';

    const linear=!challengeCommand&&linearSignedScope?await inspectSignedLinearInbound(db,transaction,{scope:linearSignedScope,accountId:signedAccountId,phoneNumberId,waId,wamid,messageId,conversationId,message,conversation:conversation.data(),claimedByOther:!automationAllowed||graphPrivate||orderControl||!!orderConsent||linearInboundClaimedByOther(ownerPilot,ctwa),now:Date.now()}):null;

    const visual=!challengeCommand&&(VISUAL_OWNER_PILOT_RELEASE_ENABLED||visualCheckoutCustomerRuntimeAvailable(db))&&linearSignedScope?await inspectSignedVisualInbound(db,transaction,{scope:linearSignedScope,accountId:signedAccountId,phoneNumberId,waId,wamid,messageId,conversationId,message,conversation:conversation.data(),claimedByOther:graphPrivate||orderControl||!!orderConsent||linearInboundClaimedByOther(ownerPilot,ctwa)||!!linear?.writes.some(w=>w.path.startsWith('whatsappLinearWorkflowOutbox/')),now:Date.now()}):null;
    const crmVisual=!challengeCommand&&VISUAL_CRM_INTERNAL_RUNTIME_ENABLED&&linearSignedScope?await inspectSignedVisualCrmInbound(db,transaction,{scope:linearSignedScope,accountId:signedAccountId,phoneNumberId,waId,wamid,messageId,conversationId,message,claimedByOther:graphPrivate||orderControl||!!orderConsent||linearInboundClaimedByOther(ownerPilot,ctwa)||!!linear?.writes.some(w=>w.path.startsWith('whatsappLinearWorkflowOutbox/'))||!!visual,now:Date.now()}):null;

    // Only the explicit permission text or exact withdrawal command needs the
    // server-only config read. Missing config is disabled. This is evidence
    // intake only; it never grants permission or sends a message.
    const permissionText = message.type === 'text' && typeof message.text?.body === 'string' ? message.text.body : '';
    if (permissionText === INVOICE_PERMISSION_TEXT || ['stop','unsubscribe','stop invoices'].includes(permissionText.trim().toLowerCase())) {
      const config = (await transaction.get(db.doc('whatsappInvoiceConfig/intake'))).data();
      if (config?.enabled === true && config.enabledAt instanceof Timestamp) {
        await captureInvoiceConsentEvidence(db, transaction, {
          enabled: config.enabled, version: config.version, enabledAt: config.enabledAt,
          accountId: config.accountId, phoneNumberId: config.phoneNumberId
        }, { accountId: signedAccountId, phoneNumberId, message, messageId, conversationId }, Timestamp.now());
      }
    }

    if(ownerChallenge)writeSignedOwnerChallenge(db,transaction,ownerChallenge);
    if(ctwa)writeSignedCtwa(db,transaction,ctwa);
    const ctwaTracked=ctwa?.kind==='tracked'?ctwa:null;
    if(ownerPilot&&automationAllowed)writeOwnerPaymentPilotInbound(db,transaction,ownerPilot);
    const orderConsentId=orderConsent?writeOrderServiceInbound(transaction,orderConsent):null;
    if(linear)writeSignedLinearInbound(db,transaction,linear);
    if(graphPilot)writeSignedPrivateGraphInbound(db,transaction,graphPilot);
    if(visual)writeSignedVisualInbound(db,transaction,visual);
    if(crmVisual)writeSignedVisualCrmInbound(db,transaction,crmVisual);
    transaction.create(messageRef, {
      wamid,
      direction: 'inbound',
      type: String(message.type ?? 'unknown'),
      content,automationControlRevision:automation.revision,...(!automationAllowed||challengeCommand?{automationSuppressed:true}:{}),
      ...(ownerChallenge?{ownerSignedChallengeId:ownerChallenge.challengeId}:{}),
      ...(challengeCommand?{ownerVerificationCommand:true}:{}),
      ...(ctwaTracked?{adInquiryEvidenceId:messageId}:{}),
      ...(ownerPilot?{ownerPaymentPilotEvidenceId:messageId}:{}),
      ...(orderConsentId?{orderServiceConsentEvidenceId:orderConsentId}:{}),
      ...(linear?{linearWorkflowEvidenceId:linear.evidenceId}:{}),
      ...(visual?{visualWorkflowClaimId:visual.claimId,...(visual.ownerTest&&visual.claimId===messageId?{visualOwnerPilotEvidenceId:messageId}:{}),...(visual.customerCheckout&&visual.claimId===messageId?{visualCustomerCheckoutEvidenceId:messageId,...(visual.crmIntake?{visualCrmEvidenceId:messageId}:{})}:{})}:{}),
      ...(crmVisual?{visualCrmEvidenceId:crmVisual.claimId,visualWorkflowClaimId:crmVisual.claimId}:{}),
      ...(graphPilot?.kind==='private'?{privateGraphPilotEvidenceId:messageId}:{}),
      ...(graphPilot?.kind==='private_held'?{privateGraphPilotHeldEvidenceId:messageId}:{}),
      status: 'received',
      phoneNumberId,
      waId,
      messageAt,
      createdAt: FieldValue.serverTimestamp()
    });

    const previousAt = conversation.data()?.lastMessageAt as Timestamp | undefined;
    const previousInboundAt = conversation.data()?.lastInboundAt as Timestamp | undefined;
    const isLatest = !previousAt || messageAt.toMillis() >= previousAt.toMillis();
    const isLatestInbound = !previousInboundAt || messageAt.toMillis() >= previousInboundAt.toMillis();
    transaction.set(conversationRef, {
      phoneNumberId,
      displayPhoneNumber,
      waId,
      ...(contactName ? { customerName: contactName.slice(0, 120) } : {}),
      unreadCount: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
      ...(ctwaTracked?{ctwaTracked:true,...(ctwaTracked.latest?{ctwaLatestInboundId:messageId}:{})}:{}),
      ...(isLatestInbound ? { lastInboundAt: messageAt, lastInboundMessageId:messageId } : {}),
      ...(isLatest ? {
        lastMessageAt: messageAt,
        lastMessagePreview: messagePreview(content),
        lastMessageDirection: 'inbound'
      } : {})
    }, { merge: true });
    return true;
  });
  return { inserted, conversationId, sender: contactName || waId, preview: messagePreview(content) };
}

async function sendWhatsAppPushNotifications(conversationId: string, sender: string, preview: string) {
  const db = getFirestore();
  const snapshot = await db.collection('whatsappPushTokens').where('enabled', '==', true).limit(500).get();
  if (snapshot.empty) return;
  const eligible: Array<{ ref: DocumentReference; token: string }> = [];
  const profiles = await Promise.all(snapshot.docs.map(doc => db.collection('users').doc(String(doc.data().uid ?? '')).get()));
  snapshot.docs.forEach((doc, index) => {
    const profile = profiles[index].data();
    const role = String(profile?.role ?? '');
    if (profile?.status === 'active' && ['super_admin', 'owner', 'manager', 'marketing', 'telecaller'].includes(role)) {
      eligible.push({ ref: doc.ref, token: String(doc.data().token ?? '') });
    }
  });
  const valid = eligible.filter(item => item.token.length > 40);
  for (let offset = 0; offset < valid.length; offset += 500) {
    const batch = valid.slice(offset, offset + 500);
    const response = await getMessaging().sendEachForMulticast({
      tokens: batch.map(item => item.token),
      notification: { title: sender.slice(0, 80), body: preview.slice(0, 180) || 'New WhatsApp message' },
      data: { type: 'whatsapp_message', conversationId, url: `https://app.wellwithkarnataka.in/?whatsappConversation=${encodeURIComponent(conversationId)}` },
      webpush: {
        notification: { icon: '/icons/wellwith-icon.svg', badge: '/icons/wellwith-icon.svg', tag: `whatsapp-${conversationId}`, renotify: true },
        fcmOptions: { link: `https://app.wellwithkarnataka.in/?whatsappConversation=${encodeURIComponent(conversationId)}` }
      }
    });
    const invalid: Promise<unknown>[] = [];
    response.responses.forEach((result, index) => {
      if (!result.success && ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(String(result.error?.code ?? ''))) {
        invalid.push(batch[index].ref.delete());
      }
    });
    await Promise.all(invalid);
  }
}

export async function storeMessageStatus(phoneNumberId: string, status: Record<string, any>, signedAccountId:unknown) {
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

  // Broadcast projection uses its own signed transaction; invoice status and inbox
  // transaction remain unchanged. Disabled until independently approved release.
  if(MM_OWNER_PILOT_RECONCILE_ENABLED&&signedAccountId===WHATSAPP_BUSINESS_ACCOUNT_ID&&linearPhone.value().trim()===phoneNumberId&&typeof status.biz_opaque_callback_data==='string'&&status.biz_opaque_callback_data.startsWith('ww-mm-owner:'))await db.runTransaction(tx=>captureMarketingPilotStatus(db,tx,signedAccountId,phoneNumberId,status));
  if(BROADCAST_RUNTIME_ENABLED && typeof signedAccountId==='string')await db.runTransaction(tx=>captureBroadcastProviderStatus(db,tx,signedAccountId,phoneNumberId,status));
  if((VISUAL_OWNER_PILOT_RELEASE_ENABLED||visualCheckoutCustomerRuntimeAvailable(db))&&linearPhone.value().trim()===phoneNumberId)await db.runTransaction(tx=>captureVisualSignedProviderStatus(db,tx,signedAccountId,phoneNumberId,status));
  await db.runTransaction(async transaction => {
    const [event, message] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(messageRef)
    ]);
    if (event.exists) return;
    // No broader status access; invoice-specific correlation must verify a
    // reserved attempt or a known WAMID before updating its server-only outbox.
    if (status.biz_opaque_callback_data?.startsWith?.('ww-invoice:') || !message.exists || message.data()?.invoiceOutboxId) {
      await captureInvoiceProviderStatus(db,transaction,signedAccountId,phoneNumberId,status);
    }
    transaction.create(eventRef, {
      phoneNumberId,
      wamid,
      recipientId,
      status: state,
      statusAt,
      errors: Array.isArray(status.errors) ? status.errors.slice(0, 3) : [],
      receivedAt: FieldValue.serverTimestamp()
    });
    if (message.exists && !message.data()?.invoiceOutboxId && !message.data()?.visualWorkflowJobId) {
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
  { region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [appSecret, verifyToken, linearPhone] },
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
          if (change.field === 'message_template_status_update') {
            await publishTemplateStatusSignal(entry.id, entry.time, change.value);
            continue;
          }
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
              const linearScope=(LINEAR_KEYWORD_EXECUTION_ENABLED||GRAPH_PRIVATE_REPLY_PILOT_ENABLED||VISUAL_SIGNED_PLANNING_ENABLED||OWNER_SIGNED_CHALLENGE_RELEASE_ENABLED||VISUAL_CRM_INTERNAL_RUNTIME_ENABLED)&&value.messaging_product==='whatsapp'&&entry.id===WHATSAPP_BUSINESS_ACCOUNT_ID&&/^\d{1,40}$/.test(linearPhone.value().trim())&&linearPhone.value().trim()===phoneNumberId?{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId}:null;
              const stored = await storeIncomingMessage(phoneNumberId, displayPhoneNumber, contacts.get(waId) ?? '', message, entry.id,linearScope);
              if (stored.inserted) {
                try { await sendWhatsAppPushNotifications(stored.conversationId, stored.sender, stored.preview); }
                catch (pushError) { console.error('WhatsApp push notification delivery failed', pushError); }
              }
            }
          }
          if (Array.isArray(value.statuses)) {
            for (const status of value.statuses) await storeMessageStatus(phoneNumberId, status, entry.id);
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
