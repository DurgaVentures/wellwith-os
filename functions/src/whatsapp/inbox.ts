import { createHash } from 'node:crypto';
import { requiresNativePaymentSender } from './nativePaymentPreparation.js';
import { buildTemplatePayload, getReviewedOrderTemplate, assertReviewedTemplateNameAvailable } from './reviewedOrderTemplates.js';
import { claimReviewedTemplateSubmission, recordReviewedTemplateOutcome } from './reviewedOrderTemplateSubmission.js';
import { reviewedTemplateProvider, runReviewedTemplateSubmission } from './reviewedOrderTemplateOrchestration.js';
import { projectWorkflowTemplateButtons } from './workflowTemplateButtons.js';
import { validateTemplateMedia } from './templateMediaValidation.js';
import { resolveSavedTemplateImage,resolveSavedTemplateSample } from './savedTemplateImage.js';
import { validateMediaTemplateBody } from './mediaTemplateBody.js';
import { mediaTemplateProvider, runMediaTemplateSubmission } from './mediaTemplateProvider.js';
import { claimMediaTemplate, authorizeMediaTemplatePost, recordMediaTemplateOutcome, assertNoMediaTemplateAttempt } from './mediaTemplateSubmission.js';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { WHATSAPP_BUSINESS_ACCOUNT_ID } from './templateSync.js';
import { lookupInboxCustomer } from './customerContextIdentity.js';
import {getBoundInboundMedia,retrieveInboundMedia} from './inboundMedia.js';
import {retrieveSentTemplatePdf} from './sentTemplatePdf.js';
import { INVOICE_TEMPLATE_NAME, mediaHeaderFormat, bodySlots, readManualMedia, templateBodyParameters, uploadManualTemplateMedia } from './manualTemplateMedia.js';
import { manualInvoiceAttachment } from './manualInvoiceAttachment.js';
import { assignInvoicePermissionScope } from './chatInvoicePermission.js';
import {transferInboxOwnership} from './whatsappConversationOwnership.js';
import {assertConversationActor,inspectAssignedConversation,readAssignedConversation,verifySameAssignedConversation,ownerConversationVisibility} from './assignedConversationAccess.js';
import { buildCustomerOrderHistory } from './customerOrderHistory.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const ACCESS_TOKEN = defineSecret('WHATSAPP_ACCESS_TOKEN');
const PHONE_NUMBER_ID = defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const STAFF_ROLES = new Set(['super_admin', 'owner', 'manager', 'marketing', 'telecaller', 'cashier']);

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function requireWhatsAppStaff(request: any): Promise<{ uid: string; name: string; role: string }> {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
  const profile = (await getFirestore().collection('users').doc(uid).get()).data();
  const role = String(profile?.role ?? '');
  if (profile?.status !== 'active' || !STAFF_ROLES.has(role) || request.auth?.token?.role!==role) {
    throw new HttpsError('permission-denied', 'Your role cannot access the WhatsApp inbox.');
  }
  return { uid, name: String(profile.displayName ?? profile.name ?? 'WELLWITH Staff'), role };
}

function clean(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `Enter ${label}.`);
  const result = value.trim();
  if (!result || result.length > max) throw new HttpsError('invalid-argument', `Invalid ${label}.`);
  return result;
}

function iso(value: any): string {
  return value?.toDate?.()?.toISOString?.() ?? '';
}

export const manageWhatsAppInbox = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async request => {
    const staff = await requireWhatsAppStaff(request);
    const db = getFirestore();
    const action = request.data?.action;
    if (action === 'list') {
      const limit = Math.min(100, Math.max(1, Number(request.data?.limit) || 50));
      const snapshot = await db.runTransaction(async tx=>{await assertConversationActor(db,tx,staff);const root=db.collection('whatsappConversations'),q=(ownerConversationVisibility(staff.role)?root:root.where('assignedToUid','==',staff.uid)).orderBy('updatedAt','desc').limit(limit),rows=await tx.get(q);if(ownerConversationVisibility(staff.role))return rows.docs;const allowed=[];for(const row of rows.docs){try{await inspectAssignedConversation(db,tx,staff,{conversationId:row.id});allowed.push(row);}catch(e){if(!(e instanceof HttpsError)||e.code!=='permission-denied')throw e;}}return allowed;},{readOnly:true});
      return {
        conversations: snapshot.map(doc => {
          const data = doc.data();
          return {
            id: doc.id, waId: String(data.waId ?? ''), phoneNumberId: String(data.phoneNumberId ?? ''),
            displayPhoneNumber: String(data.displayPhoneNumber ?? ''), customerName: String(data.customerName ?? ''),
            lastMessagePreview: String(data.lastMessagePreview ?? ''), lastMessageDirection: String(data.lastMessageDirection ?? ''),
            lastMessageAt: iso(data.lastMessageAt), lastInboundAt: iso(data.lastInboundAt), unreadCount: Number(data.unreadCount ?? 0),
            assignedToUid: String(data.assignedToUid ?? ''), assignedToName: String(data.assignedToName ?? ''),
            archived: data.archived === true, status: String(data.status ?? 'open'), tags: Array.isArray(data.tags) ? data.tags.filter((tag: unknown) => typeof tag === 'string').slice(0, 20) : []
          };
        })
      };
    }
    if (action === 'messages') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      const limit = Math.min(100, Math.max(1, Number(request.data?.limit) || 50));
      const snapshot=await db.runTransaction(async tx=>{const a=await inspectAssignedConversation(db,tx,staff,{conversationId});return tx.get(a.ref.collection('messages').orderBy('messageAt','desc').limit(limit));},{readOnly:true});
      return {
        messages: snapshot.docs.map(doc => {
          const data = doc.data();
          return {
            id: doc.id, wamid: String(data.wamid ?? ''), direction: String(data.direction ?? ''),
            type: String(data.type ?? ''), content: data.content ?? {}, status: String(data.status ?? ''),
            messageAt: iso(data.messageAt), statusAt: iso(data.statusAt), senderName: String(data.senderName ?? '')
          };
        }).reverse()
      };
    }
    if (action === 'resolveCustomerNames') {
      const entries=request.data?.conversations;
      if(!Array.isArray(entries)||entries.length<1||entries.length>12||entries.some(x=>!x||typeof x.id!=='string'||! /^[a-f0-9]{64}$/.test(x.id)||typeof x.waId!=='string'||x.waId.length>40))throw new HttpsError('invalid-argument','Invalid conversation name lookup.');
      if(new Set(entries.map(x=>x.id)).size!==entries.length)throw new HttpsError('invalid-argument','Duplicate conversation lookup.');
      const names=await Promise.all(entries.map(async x=>{
        const guard={conversationId:x.id,waId:x.waId};const access=await readAssignedConversation(db,staff,guard);const identity=await lookupInboxCustomer(db,x.waId,x.id);await verifySameAssignedConversation(db,staff,guard,access.ownershipFingerprint);
        return {id:x.id,waId:x.waId,identityStatus:identity.status,name:identity.customer?String(identity.customer.data()?.name??'').trim().slice(0,120):''};
      }));
      return {names};
    }
    if (action === 'getCustomerContext') {
      const rawPhone = clean(request.data?.waId, 'a customer mobile number', 40);
      const conversationId=request.data?.conversationId,guard=typeof conversationId==='string'?{conversationId,waId:rawPhone}:null;if(!guard&&!ownerConversationVisibility(staff.role))throw new HttpsError('permission-denied','Open your assigned customer conversation.');const access=guard?await readAssignedConversation(db,staff,guard):null;
      const identity = await lookupInboxCustomer(db, rawPhone, conversationId);
      if (!identity.customer){if(guard&&access)await verifySameAssignedConversation(db,staff,guard,access.ownershipFingerprint);return { identityStatus: identity.status, customer: null, orders: [], ledger: { outstanding: 0, customerCredit: 0 } };}
      const customer = identity.customer;
      const matchedCustomer = customer.data()!;
      const customerId = customer.id;
      // Expanded history is only available for the verified, persisted conversation.
      // Keep the old response for legacy callers without a conversation ID.
      const bound = typeof request.data?.conversationId === 'string';
      const ordersQuery = db.collection('customerStoreOrders').where('customerId', '==', customerId);
      const salesQuery = db.collection('sales').where('customerId', '==', customerId);
      const [ordersSnap, salesSnap, reordersSnap] = await Promise.all([
        (bound ? ordersQuery : ordersQuery.limit(10)).get(),
        (bound ? salesQuery : salesQuery.limit(100)).get(),
        bound ? db.collection('customerReorderOrders').where('customerId', '==', customerId).get() : Promise.resolve(null)
      ]);
      const orders = ordersSnap.docs.map(doc => {
        const data = doc.data();
        return { id: doc.id, invoiceNo: String(data.invoiceNo ?? ''), total: Number(data.total ?? 0),
          status: String(data.status ?? ''), paymentStatus: String(data.payment?.status ?? ''),
          createdAt: iso(data.createdAt) };
      }).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
      const sales = salesSnap.docs.map(doc => doc.data()).filter(data => String(data.status ?? '').toLowerCase() === 'completed');
      const history = bound ? buildCustomerOrderHistory(ordersSnap.docs, salesSnap.docs, reordersSnap?.docs ?? []) : undefined;
      if(guard&&access)await verifySameAssignedConversation(db,staff,guard,access.ownershipFingerprint);
      return { identityStatus: identity.status, customer: { id: customerId, name: String(matchedCustomer.name ?? ''), mobile: String(matchedCustomer.mobile ?? rawPhone) },
        orders, ...(history ? {history} : {}), ledger: {
          outstanding: sales.reduce((sum, sale) => sum + Math.max(0, Number(sale.balanceDue ?? 0)), 0),
          customerCredit: sales.reduce((sum, sale) => sum + Math.max(0, Number(sale.customerCreditBalance ?? 0)), 0)
        } };
    }
    if (action === 'listStaff') {
      const snapshot = await db.collection('users').where('status', '==', 'active').get();
      return { staff: snapshot.docs.filter(doc => STAFF_ROLES.has(String(doc.data().role ?? ''))).map(doc => ({
        uid: doc.id, name: String(doc.data().displayName ?? doc.data().name ?? 'WELLWITH Staff'),
        role: String(doc.data().role ?? '')
      })) };
    }
    if (action === 'archive') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      await db.runTransaction(async tx=>{const a=await inspectAssignedConversation(db,tx,staff,{conversationId});tx.update(a.ref,{
        archived: request.data?.archived === true, archivedAt: FieldValue.serverTimestamp(),
        archivedByUid: staff.uid
      });});
      return { archived: request.data?.archived === true };
    }
    if (action === 'updateStatus') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      const status = clean(request.data?.status, 'a conversation status', 20);
      if (!['open', 'pending', 'resolved'].includes(status)) throw new HttpsError('invalid-argument', 'Choose Open, Pending or Resolved.');
      await db.runTransaction(async tx=>{const a=await inspectAssignedConversation(db,tx,staff,{conversationId});tx.update(a.ref,{
        status, statusUpdatedAt: FieldValue.serverTimestamp(), statusUpdatedByUid: staff.uid
      });});
      return { status };
    }
    if (action === 'updateTags') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      const tags = request.data?.tags;
      const allowed = new Set(['Reorder Due', 'VIP', 'Support']);
      if (!Array.isArray(tags) || tags.length > 10 || tags.some((tag: unknown) => typeof tag !== 'string' || !allowed.has(tag))) {
        throw new HttpsError('invalid-argument', 'One or more conversation tags are invalid.');
      }
      await db.runTransaction(async tx=>{const a=await inspectAssignedConversation(db,tx,staff,{conversationId});tx.update(a.ref,{
        tags: [...new Set(tags)], tagsUpdatedAt: FieldValue.serverTimestamp(), tagsUpdatedByUid: staff.uid
      });});
      return { tags: [...new Set(tags)] };
    }
    if (action === 'listInternalNotes') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      const snapshot=await db.runTransaction(async tx=>{const a=await inspectAssignedConversation(db,tx,staff,{conversationId});return tx.get(a.ref.collection('internalNotes').orderBy('createdAt','asc').limit(200));},{readOnly:true});
      return { notes: snapshot.docs.map(doc => {
        const data = doc.data();
        return { id: doc.id, text: String(data.text ?? ''), authorUid: String(data.authorUid ?? ''),
          authorName: String(data.authorName ?? ''), createdAt: iso(data.createdAt),
          editedAt: iso(data.editedAt), editedByUid: String(data.editedByUid ?? '') };
      }) };
    }
    if (action === 'saveInternalNote') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      const text = clean(request.data?.text, 'a note', 4000);
      const note=await db.runTransaction(async tx=>{const a=await inspectAssignedConversation(db,tx,staff,{conversationId});const note=a.ref.collection('internalNotes').doc();tx.create(note,{
        text, authorUid: staff.uid, authorName: staff.name,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      });return note;});
      return { id: note.id, saved: true };
    }
    if (action === 'updateInternalNote' || action === 'deleteInternalNote') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      const noteId = clean(request.data?.noteId, 'a note ID', 128);
      return db.runTransaction(async tx=>{const a=await inspectAssignedConversation(db,tx,staff,{conversationId});const noteRef=a.ref.collection('internalNotes').doc(noteId),note=await tx.get(noteRef);
      if (!note.exists) throw new HttpsError('not-found', 'Internal note not found.');
      if (note.data()?.authorUid !== staff.uid && staff.role !== 'super_admin') {
        throw new HttpsError('permission-denied', 'Only the note author or Super Admin can change this note.');
      }
      if (action === 'deleteInternalNote') {
        if(staff.role==='cashier')throw new HttpsError('permission-denied','Cashiers cannot delete WhatsApp notes.');
        tx.delete(noteRef);
        return { deleted: true };
      }
      const text = clean(request.data?.text, 'a note', 4000);
      tx.update(noteRef,{ text, editedAt: FieldValue.serverTimestamp(), editedByUid: staff.uid });
      return { updated: true };});
    }
    if(action==='assignOwnership')return transferInboxOwnership(db,staff,request.data);
    if (action === 'assign') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      const assigneeUid = clean(request.data?.assigneeUid, 'a staff member', 128);
      if(!['owner','super_admin','manager'].includes(staff.role))throw new HttpsError('permission-denied','Owner or authorized invoice leadership required.');const a=await readAssignedConversation(db,staff,{conversationId});if(a.conversation?.assignedToUid!==assigneeUid)throw new HttpsError('failed-precondition','Transfer ownership in CRM first. Invoice permission is a separate action.');return await assignInvoicePermissionScope(db,staff.uid,conversationId,assigneeUid);
    }
    if (action === 'markRead') {
      const conversationId = clean(request.data?.conversationId, 'a conversation', 128);
      await db.runTransaction(async tx=>{const a=await inspectAssignedConversation(db,tx,staff,{conversationId});tx.update(a.ref,{
        unreadCount: 0, lastReadAt: FieldValue.serverTimestamp()
      });});
      return { markedRead: true };
    }
    if (action === 'pushStatus') {
      const snapshot = await db.collection('whatsappPushTokens').where('uid', '==', staff.uid).limit(20).get();
      const enabledCount = snapshot.docs.filter(doc => doc.data().enabled === true).length;
      return { enabled: enabledCount > 0, deviceCount: enabledCount };
    }
    if (action === 'testPush') {
      const snapshot = await db.collection('whatsappPushTokens')
        .where('uid', '==', staff.uid).where('enabled', '==', true).limit(20).get();
      const tokens = snapshot.docs.map(doc => ({ ref: doc.ref, token: String(doc.data().token ?? '') }))
        .filter(item => item.token.length > 40);
      if (!tokens.length) throw new HttpsError('failed-precondition', 'No enabled push token is registered for this account. Turn alerts off and on again on this device.');
      const response = await getMessaging().sendEachForMulticast({
        tokens: tokens.map(item => item.token),
        notification: { title: 'WELLWITH OS test', body: 'Push notifications are reaching this device.' },
        data: { type: 'whatsapp_push_test', title: 'WELLWITH OS test', body: 'Push notifications are reaching this device.' },
        webpush: { notification: { title: 'WELLWITH OS test', body: 'Push notifications are reaching this device.', icon: '/icons/wellwith-icon.svg', badge: '/icons/wellwith-icon.svg', tag: 'wellwith-push-test', renotify: true } }
      });
      const errors: string[] = [];
      const cleanup: Promise<unknown>[] = [];
      response.responses.forEach((result, index) => {
        if (!result.success) {
          errors.push(String(result.error?.code ?? 'messaging/unknown-error'));
          if (['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(String(result.error?.code ?? ''))) {
            cleanup.push(tokens[index].ref.delete());
          }
        }
      });
      await Promise.all(cleanup);
      return { attempted: tokens.length, successCount: response.successCount, failureCount: response.failureCount, errors: errors.slice(0, 5) };
    }
    if (action === 'registerPushToken') {
      const token = clean(request.data?.token, 'a browser push token', 8192);
      if (token.length < 40) throw new HttpsError('invalid-argument', 'The browser push token is invalid.');
      const tokenId = digest(token);
      await db.collection('whatsappPushTokens').doc(tokenId).set({
        uid: staff.uid, token, enabled: true, updatedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(), userAgent: String(request.data?.userAgent ?? '').slice(0, 300)
      }, { merge: true });
      return { enabled: true };
    }
    if (action === 'unregisterPushToken') {
      const token = typeof request.data?.token === 'string' ? request.data.token.trim() : '';
      if (token) {
        await db.collection('whatsappPushTokens').doc(digest(clean(token, 'a browser push token', 8192))).delete();
      } else {
        const snapshot = await db.collection('whatsappPushTokens').where('uid', '==', staff.uid).limit(20).get();
        const batch = db.batch();
        snapshot.docs.forEach(doc => batch.delete(doc.ref));
        await batch.commit();
      }
      return { enabled: false };
    }
    throw new HttpsError('invalid-argument', 'Choose a valid WhatsApp inbox action.');
  }
);


export const manageWhatsAppTemplates = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [ACCESS_TOKEN] },
  async request => {
    const staff = await requireWhatsAppStaff(request);
    if(staff.role==='cashier'&&request.data?.action!=='list')throw new HttpsError('permission-denied','Cashiers may use existing approved templates, not manage templates.');
    const token = ACCESS_TOKEN.value();
    if (!token) throw new HttpsError('failed-precondition', 'WhatsApp Cloud API access token is not configured.');
    const action = request.data?.action;
    if (action === 'list') {
      const headers = { Authorization: 'Bearer ' + token };
      const wabaUrl = new URL('https://graph.facebook.com/v27.0/' + WHATSAPP_BUSINESS_ACCOUNT_ID);
      wabaUrl.searchParams.set('fields', 'id,name');
      const wabaResponse = await fetch(wabaUrl, { headers });
      const wabaResult = await wabaResponse.json().catch(() => ({})) as any;
      if (!wabaResponse.ok || String(wabaResult?.id ?? '') !== WHATSAPP_BUSINESS_ACCOUNT_ID) {
        const metaError = wabaResult?.error ?? {};
        throw new HttpsError('failed-precondition',
          'WABA access check failed before listing templates. ' +
          String(metaError.message ?? 'Meta did not return the configured WhatsApp Business Account.') +
          ' [stage=waba_lookup, code=' + String(metaError.code ?? 'unknown') +
          ', subcode=' + String(metaError.error_subcode ?? 'none') +
          ', type=' + String(metaError.type ?? 'unknown') + ']');
      }
      const url = new URL('https://graph.facebook.com/v27.0/' + WHATSAPP_BUSINESS_ACCOUNT_ID + '/message_templates');
      url.searchParams.set('fields', 'id,name,status,category,language,components,rejected_reason');
      url.searchParams.set('limit', '100');
      const response = await fetch(url, { headers });
      const result = await response.json().catch(() => ({})) as any;
      if (!response.ok) {
        const metaError = result?.error ?? {};
        throw new HttpsError('failed-precondition',
          'Template listing failed after WABA access succeeded. ' +
          String(metaError.message ?? 'Meta could not load WhatsApp templates.') +
          ' [stage=template_list, code=' + String(metaError.code ?? 'unknown') +
          ', subcode=' + String(metaError.error_subcode ?? 'none') +
          ', type=' + String(metaError.type ?? 'unknown') + ']');
      }
      return { canCreateMedia:['owner','super_admin'].includes(staff.role), catalogueHasMore:typeof result.paging?.next==='string'&&result.paging.next.length>0, templates: (result.data ?? []).map((item: any) => ({
        id: String(item.id ?? ''), name: String(item.name ?? ''), status: String(item.status ?? 'UNKNOWN'),
        category: String(item.category ?? ''), language: String(item.language ?? 'en'),
        body: String(item.components?.find((part: any) => part.type === 'BODY')?.text ?? ''),
        headerFormat: mediaHeaderFormat(item.components),
        bodyVariableCount: bodySlots(String(item.components?.find((part: any) => part.type === 'BODY')?.text ?? '')),
        rejectedReason: String(item.rejected_reason ?? ''),
        ...projectWorkflowTemplateButtons(item.status,item.components)
      })) };
    }
    if (action === 'create' || action === 'createMedia') {
      if(request.data?.savedImage!==undefined||action==='create'&&request.data?.sample&&typeof request.data.sample==='object'&&Object.hasOwn(request.data.sample,'savedImage'))throw new HttpsError('invalid-argument','Use an explicit IMAGE media sample for a saved photo.');
      if (action === 'createMedia' && !['owner','super_admin'].includes(staff.role)) throw new HttpsError('permission-denied','Only an active Owner or Super Admin can submit media templates.');
      const name = clean(request.data?.name, 'a template name', 512).toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
      const category = clean(request.data?.category, 'a template category', 20).toUpperCase();
      const language = clean(request.data?.language ?? 'en', 'a template language', 20);
      const body = clean(request.data?.body, 'template message text', 1024);
      if (!/^[a-z0-9_]{1,512}$/.test(name) || !['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(category) || !/^[a-zA-Z]{2,3}(?:_[A-Z]{2})?$/.test(language)) {
        throw new HttpsError('invalid-argument', 'Check the template name, category and language.');
      }
      let payload: ReturnType<typeof buildTemplatePayload>|undefined;
      let mediaDraft:ReturnType<typeof validateMediaTemplateBody>|undefined;
      let sample:ReturnType<typeof validateTemplateMedia>|undefined;
      try {
        if(action==='createMedia'){
          mediaDraft=validateMediaTemplateBody({name,category,language,body,examples:request.data?.bodyExamples,confirmed:request.data?.reviewedMedia});
          sample=validateTemplateMedia(await resolveSavedTemplateSample(getFirestore(),request.data?.sample));
        }else payload=buildTemplatePayload({name,category,language,body,reviewedOrderTemplate:request.data?.reviewedOrderTemplate});
      }catch(e){throw new HttpsError('invalid-argument',e instanceof Error?e.message:'Check the template input.');}
      // Preflight the WABA object and token scopes before submitting a template.
      const permissionsResponse = await fetch('https://graph.facebook.com/v27.0/me/permissions', {
        headers: { Authorization: 'Bearer ' + token }
      });
      const permissionsResult = await permissionsResponse.json().catch(() => ({})) as any;
      const grantedPermissions = Array.isArray(permissionsResult?.data)
        ? permissionsResult.data.filter((item: any) => item?.status === 'granted').map((item: any) => String(item.permission ?? ''))
        : [];
      if (!permissionsResponse.ok) {
        throw new HttpsError('failed-precondition', 'Meta token permission check failed: ' + String(permissionsResult?.error?.message ?? 'Could not inspect granted permissions.'));
      }
      if (!grantedPermissions.includes('whatsapp_business_management')) {
        throw new HttpsError('failed-precondition', 'Meta token is missing the granted whatsapp_business_management permission.');
      }
      const wabaResponse = await fetch('https://graph.facebook.com/v27.0/' + WHATSAPP_BUSINESS_ACCOUNT_ID + '?fields=id,name', {
        headers: { Authorization: 'Bearer ' + token }
      });
      const wabaResult = await wabaResponse.json().catch(() => ({})) as any;
      if (!wabaResponse.ok || String(wabaResult?.id ?? '') !== WHATSAPP_BUSINESS_ACCOUNT_ID) {
        throw new HttpsError('failed-precondition', 'Meta WABA access check failed: ' + String(wabaResult?.error?.message ?? 'The configured WABA ID is not accessible with this token.'));
      }
      if (mediaDraft && sample) {
        const db=getFirestore(),draft=mediaDraft,media=sample;
        const provider=mediaTemplateProvider(token,WHATSAPP_BUSINESS_ACCOUNT_ID,draft,media);
        const result=await runMediaTemplateSubmission(provider,{
          claim:()=>claimMediaTemplate(db,staff.uid,draft,media),
          authorizePost:claim=>authorizeMediaTemplatePost(db,claim),
          record:recordMediaTemplateOutcome
        }).catch(e=>{if(e instanceof HttpsError)throw e;throw new HttpsError('failed-precondition','Media sample or template catalogue could not be verified. Refresh the catalogue; a prior attempt may require manual review.');});
        if(result.state!=='pending')throw new HttpsError('failed-precondition','Meta media template outcome is not confirmed. Refresh the catalogue; do not resubmit without manual review.');
        return {submitted:true,id:result.id,status:'PENDING',name};
      }
      if(!payload)throw new HttpsError('invalid-argument','Invalid template input.');
      if (getReviewedOrderTemplate(name)) {
        const provider=reviewedTemplateProvider({token,wabaId:WHATSAPP_BUSINESS_ACCOUNT_ID,name,payload});
        const {id}=await runReviewedTemplateSubmission({
          catalogue:async()=>{try{return await provider.catalogue();}catch{throw new HttpsError('failed-precondition','Could not verify whether this template already exists. Refresh before retrying.');}},
          assertAvailable:result=>{try{assertReviewedTemplateNameAvailable(result,name);}catch(e){throw new HttpsError('failed-precondition',e instanceof Error?e.message:'Could not verify template name.');}},
          claim:()=>claimReviewedTemplateSubmission(getFirestore(),staff.uid,name,STAFF_ROLES),
          submit:provider.submit,recordOutcome:recordReviewedTemplateOutcome
        });
        if (!id) throw new HttpsError('failed-precondition','Meta submission outcome is not confirmed. Refresh the template catalogue. Do not resubmit; manual review is required if missing.');
        return {submitted:true,id,status:'PENDING',name};
      }
      // A prior media attempt on this exact name/language remains locked across formats.
      await assertNoMediaTemplateAttempt(getFirestore(),name,language);
      const response = await fetch('https://graph.facebook.com/v27.0/' + WHATSAPP_BUSINESS_ACCOUNT_ID + '/message_templates', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const result = await response.json().catch(() => ({})) as any;
      if (!response.ok) throw new HttpsError('failed-precondition', String(result?.error?.error_user_msg ?? result?.error?.message ?? 'Meta could not submit this template.'));
      return { submitted: true, id: String(result.id ?? ''), status: 'PENDING', name };
    }
    throw new HttpsError('invalid-argument', 'Choose list, create or createMedia.');
  }
);
// Fetch the approved template definition from the configured WABA, not from
// an untrusted browser or from a different WhatsApp Business Account.
async function readApprovedTemplateSnapshot(name: string, language: string, token: string, input:any) {
  const lookup = new URL('https://graph.facebook.com/v27.0/' + WHATSAPP_BUSINESS_ACCOUNT_ID + '/message_templates');
  lookup.searchParams.set('name', name);
  lookup.searchParams.set('fields', 'id,name,status,language,components');
  lookup.searchParams.set('limit', '100');
  let response: Response;
  try { response = await fetch(lookup, { headers: { Authorization: 'Bearer ' + token } }); }
  catch { throw new HttpsError('failed-precondition', 'Could not verify the template contents. No message was sent.'); }
  const result = await response.json().catch(() => ({})) as any;
  if (!response.ok || !Array.isArray(result.data)) {
    throw new HttpsError('failed-precondition', 'Could not verify the template contents with Meta. No message was sent.');
  }
  const matches = result.data.filter((item: any) => item?.name === name && item?.language === language && item?.status === 'APPROVED');
  if (matches.length !== 1 || !matches[0]?.id || !Array.isArray(matches[0].components)) {
    throw new HttpsError('failed-precondition', 'The selected template is no longer uniquely approved for this language. No message was sent.');
  }
  const template = matches[0];
  const components = template.components;
  if (requiresNativePaymentSender(name,components)) throw new HttpsError('failed-precondition','Native Review and Pay needs a verified order. Payment sending is not enabled. No message was sent.');
  const componentText = (kind:string) => {
    const value = components.find((part:any) => part?.type === kind)?.text;
    return typeof value === 'string' ? value.slice(0,4096) : '';
  };
  const headerFormat = mediaHeaderFormat(components);
  if (headerFormat && !['TEXT','IMAGE','VIDEO','DOCUMENT'].includes(headerFormat)) {
    throw new HttpsError('failed-precondition', 'This template header format is not supported. No message was sent.');
  }
  const header = componentText('HEADER'), body = componentText('BODY'), footer = componentText('FOOTER');
  const buttons = components.find((part:any) => part?.type === 'BUTTONS')?.buttons;
  const buttonLabels = Array.isArray(buttons) ? buttons.map((button:any) => typeof button?.text === 'string' ? button.text.slice(0,120) : '').filter(Boolean).slice(0,20) : [];
  if ([header,footer,...buttonLabels].some(text => /\{\{[^{}]+\}\}/.test(text)) ||
      (Array.isArray(buttons)&&buttons.some((button:any)=>/\{\{[^{}]+\}\}/.test(String(button?.url??''))||['COPY_CODE','OTP'].includes(button?.type)))) {
    throw new HttpsError('failed-precondition', 'This template requires unsupported header or button variables. No message was sent.');
  }
  const rendered=templateBodyParameters(body,input.bodyValues);
  if(input.savedImage!==undefined&&(input.templateId!==String(template.id)||result.paging?.next||components.filter((part:any)=>part?.type==='HEADER').length!==1))throw new HttpsError('failed-precondition','Selected approved IMAGE template changed. Refresh before sending.');
  const media=readManualMedia(headerFormat,await resolveSavedTemplateImage(getFirestore(),headerFormat,input.savedImage,input.attachment));
  return { templateId: String(template.id), header, body:rendered.body, footer, buttonLabels, media, bodyParameters:rendered.parameters,
    text: [header,rendered.body,footer].filter(Boolean).join('\n') };

}

export const sendApprovedWhatsAppTemplate = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [ACCESS_TOKEN, PHONE_NUMBER_ID], memory: '512MiB', timeoutSeconds: 90 },
  async request => {
    const staff = await requireWhatsAppStaff(request);
    const rawTo = clean(request.data?.to, 'a recipient mobile number', 40);
    const to = rawTo.replace(/[^0-9]/g, '');
    const name = clean(request.data?.name, 'an approved template name', 128);
    const language = clean(request.data?.language ?? 'en', 'a template language', 20);
    if (!/^[0-9]{10,15}$/.test(to) || !/^[a-z0-9_]+$/.test(name) || !/^[a-zA-Z0-9_-]+$/.test(language)) {
      throw new HttpsError('invalid-argument', 'Check the recipient, template name and language.');
    }
    const token = ACCESS_TOKEN.value();
    const phoneNumberId = PHONE_NUMBER_ID.value();
    if (!token || !phoneNumberId) throw new HttpsError('failed-precondition', 'WhatsApp Cloud API credentials are not configured.');
    const db=getFirestore(),conversationId=digest(`${phoneNumberId}:${to}`),guard={conversationId,phoneNumberId,waId:to,allowNewOwnerConversation:true},access=await readAssignedConversation(db,staff,guard);
    if(request.data?.savedImage!==undefined&&request.data?.action!==undefined)throw new HttpsError('invalid-argument','Saved photos are only available for an ordinary approved IMAGE template send.');
    if (request.data?.action === 'listInvoiceAttachments' || request.data?.action === 'queueInvoiceAttachment' || request.data?.action === 'previewInvoiceAttachment' || request.data?.action === 'recordInvoiceChatPermission') {
      if (name !== INVOICE_TEMPLATE_NAME) throw new HttpsError('invalid-argument','Choose the invoice template.');
      if(!access.conversation)throw new HttpsError('permission-denied','Open the exact customer conversation.');await verifySameAssignedConversation(db,staff,guard,access.ownershipFingerprint);return manualInvoiceAttachment(request.data,phoneNumberId,staff.uid);
    }
    if (requiresNativePaymentSender(name,null)) throw new HttpsError('failed-precondition','Native Review and Pay needs a verified order. Payment sending is not enabled. No message was sent.');
    const deliveryGate = (await getFirestore().doc('whatsappInvoiceConfig/delivery').get()).data();
    if (name === INVOICE_TEMPLATE_NAME || name === deliveryGate?.templateName) throw new HttpsError('failed-precondition','Select the customer’s verified invoice instead of uploading a separate file.');
    const snapshot = await readApprovedTemplateSnapshot(name, language, token, request.data);
    if(request.data?.savedImage!==undefined)await requireWhatsAppStaff(request); // Fresh role after the exact saved bytes read.
    const components:any[]=[];
    let uploadedPdf:{mediaId:string;mediaSha256:string}|undefined;
    if(snapshot.media){const uploaded=await uploadManualTemplateMedia(phoneNumberId,token,snapshot.media);components.push({type:'header',parameters:[uploaded]});if(snapshot.media.type==='document'){const mediaId=String((uploaded as Record<string,any>).document?.id??'');if(/^\d{1,40}$/.test(mediaId))uploadedPdf={mediaId,mediaSha256:createHash('sha256').update(snapshot.media.data).digest('hex')};}}
    if(snapshot.bodyParameters.length)components.push({type:'body',parameters:snapshot.bodyParameters});
    await verifySameAssignedConversation(db,staff,guard,access.ownershipFingerprint);
    let response: Response;
    try {
      response = await fetch(`https://graph.facebook.com/v27.0/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: { name, language: { code: language }, ...(components.length?{components}:{}) } })
      });
    } catch {
      // A connection failure is not proof Meta did not accept the message.
      throw new HttpsError('unavailable', 'WhatsApp template submission could not be confirmed. Check the conversation before retrying.');
    }
    const result = await response.json().catch(() => ({})) as any;
    if (!response.ok) throw new HttpsError(response.status>=500?'unavailable':'failed-precondition', response.status>=500?'WhatsApp submission could not be confirmed. Check the conversation before retrying.':String(result?.error?.message ?? 'Approved template could not be sent.'));
    const wamid = String(result?.messages?.[0]?.id ?? '');
    if (!wamid) throw new HttpsError('internal', 'WhatsApp accepted no message ID.');
    const messageId = digest(`${phoneNumberId}:${wamid}`);
    const conversationRef = db.collection('whatsappConversations').doc(conversationId);
    const now = Timestamp.now();
    try {
      await db.runTransaction(async tx => {
      const conversation = await tx.get(conversationRef);
      tx.create(conversationRef.collection('messages').doc(messageId), {
        wamid, direction: 'outbound', type: 'template', content: { type: 'template', name, language, ...(snapshot.text ? { text: snapshot.text } : {}),
          templateSnapshot: { templateId: snapshot.templateId, header: snapshot.header, body: snapshot.body, footer: snapshot.footer, buttonLabels: snapshot.buttonLabels }, ...(snapshot.media?{documentName:snapshot.media.name,attachmentType:snapshot.media.type,...uploadedPdf}:{}) },
        status: 'sent', phoneNumberId, waId: to, messageAt: now, createdAt: FieldValue.serverTimestamp()
      });
      tx.set(conversationRef, { phoneNumberId, waId: to, unreadCount: conversation.data()?.unreadCount ?? 0,
        updatedAt: FieldValue.serverTimestamp(), lastMessageAt: now, lastMessagePreview: (snapshot.text || `[Template] ${name}`).slice(0, 180),
        lastMessageDirection: 'outbound' }, { merge: true });
      });
    } catch {
      // Meta already returned an accepted message ID. A failed internal
      // record must not turn that into a resend suggestion.
      console.error('WhatsApp template accepted but local message record could not be saved.');
      return { sent: true, wamid, logged: false, warning: 'Meta accepted the template, but the inbox record could not be saved. Do not resend until delivery is checked.' };
    }
    return { sent: true, wamid, logged: true };
  }
);

export const sendWhatsAppMessage = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT, secrets: [ACCESS_TOKEN, PHONE_NUMBER_ID] },
  async request => {
    const staff = await requireWhatsAppStaff(request);
    const rawTo = clean(request.data?.to, 'a recipient mobile number', 40);
    const to = rawTo.replace(/[^0-9]/g, '');
    const text = clean(request.data?.text, 'a message', 4096);
    if (!/^[0-9]{10,15}$/.test(to)) {
      throw new HttpsError('invalid-argument', 'Enter a valid recipient number with country code (10–15 digits).');
    }
    const phoneNumberId = PHONE_NUMBER_ID.value();
    const token = ACCESS_TOKEN.value();
    if (!phoneNumberId || !token) throw new HttpsError('failed-precondition', 'WhatsApp Cloud API credentials are not configured.');
    const conversationId = digest(`${phoneNumberId}:${to}`);
    const db = getFirestore();
    const conversationRef = db.collection('whatsappConversations').doc(conversationId);
    const guard={conversationId,phoneNumberId,waId:to},access=await readAssignedConversation(db,staff,guard);
    const storedInboundAt = access.conversation?.lastInboundAt as Timestamp | undefined;
    // Reconcile the denormalized conversation field with recent inbound message history.
    // The customer-service window is always anchored to the newest inbound customer message.
    const recentMessages = await conversationRef.collection('messages')
      .orderBy('messageAt', 'desc').limit(100).get();
    const latestInboundMessage = recentMessages.docs.find(doc => doc.data().direction === 'inbound');
    const messageInboundAt = latestInboundMessage?.data().messageAt as Timestamp | undefined;
    const lastInboundAt = [storedInboundAt, messageInboundAt]
      .filter((value): value is Timestamp => !!value && typeof value.toMillis === 'function')
      .reduce<Timestamp | null>((latest, value) => !latest || value.toMillis() > latest.toMillis() ? value : latest, null);
    if (!lastInboundAt || Date.now() - lastInboundAt.toMillis() >= 24 * 60 * 60 * 1000) {
      throw new HttpsError('failed-precondition', 'The 24-hour customer-service window has expired. Send an approved WhatsApp template instead.');
    }
    await verifySameAssignedConversation(db,staff,guard,access.ownershipFingerprint);
    const response = await fetch(`https://graph.facebook.com/v27.0/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', to,
        type: 'text', text: { preview_url: false, body: text }
      })
    });
    const result = await response.json().catch(() => ({})) as any;
    if (!response.ok) {
      console.error('WhatsApp Cloud API send failed', { status: response.status, error: result?.error?.code ?? 'unknown' });
      throw new HttpsError('failed-precondition', String(result?.error?.message ?? 'WhatsApp message could not be sent.'));
    }
    const wamid = String(result?.messages?.[0]?.id ?? '');
    if (!wamid) throw new HttpsError('internal', 'WhatsApp accepted no message ID.');
    const messageId = digest(`${phoneNumberId}:${wamid}`);
    const messageRef = conversationRef.collection('messages').doc(messageId);
    const now = Timestamp.now();
    await db.runTransaction(async tx => {
      const conversation = await tx.get(conversationRef);
      tx.create(messageRef, {
        wamid, direction: 'outbound', type: 'text', content: { type: 'text', text },
        status: 'sent', phoneNumberId, waId: to, senderUid: staff.uid, senderName: staff.name,
        messageAt: now, createdAt: FieldValue.serverTimestamp()
      });
      tx.set(conversationRef, {
        phoneNumberId, waId: to, unreadCount: conversation.data()?.unreadCount ?? 0,
        updatedAt: FieldValue.serverTimestamp(), lastMessageAt: now,
        lastMessagePreview: text.slice(0, 180), lastMessageDirection: 'outbound'
      }, { merge: true });
    });
    return { sent: true, wamid };
  }
);


/** On demand only. The provider token and download address never leave the server. */
export const getWhatsAppInboundMedia=onCall(
 {cors:callableCors,region:REGION,serviceAccount:SERVICE_ACCOUNT,secrets:[ACCESS_TOKEN,PHONE_NUMBER_ID],memory:'512MiB',timeoutSeconds:90,concurrency:2},
 async request=>{
  const staff=await requireWhatsAppStaff(request);
  const phoneId=PHONE_NUMBER_ID.value().trim(),token=ACCESS_TOKEN.value();
  if(!phoneId||!token)throw new HttpsError('failed-precondition','WhatsApp media service is not configured.');
  const db=getFirestore(),guard={conversationId:request.data?.conversationId,phoneNumberId:phoneId},access=await readAssignedConversation(db,staff,guard);
  const result=request.data?.direction==='outbound'?await retrieveSentTemplatePdf(db,request.data?.conversationId,request.data?.messageId,phoneId,token):await retrieveInboundMedia(await getBoundInboundMedia(db,request.data?.conversationId,request.data?.messageId,phoneId),phoneId,token);await verifySameAssignedConversation(db,staff,guard,access.ownershipFingerprint);return result;
 }
);
