/** Real provider adapter for one reserved ordinary text response, private activation OFF
 * by default. Existing CTWA sender verifies bounded response recipient and
 * WAMID; no independent messaging implementation or payment/CRM effects. */
import {getFirestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {LINEAR_KEYWORD_EXECUTION_ENABLED,dispatchLinearKeywordReply} from './linearWorkflowRuntime.js';
import {sendCtwaServiceReply} from './ctwaReplyWorker.js';
const phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),token=defineSecret('WHATSAPP_ACCESS_TOKEN');
export const dispatchQueuedLinearKeywordReply=onDocumentCreated({document:'whatsappLinearWorkflowOutbox/{jobId}',region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[phone,token],timeoutSeconds:60,retry:true,maxInstances:2},async event=>{
 if(!LINEAR_KEYWORD_EXECUTION_ENABLED)return;
 const line=phone.value().trim(),scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line};
 await dispatchLinearKeywordReply(getFirestore(),event.params.jobId,scope,payload=>sendCtwaServiceReply(line,payload,token.value()));
});
