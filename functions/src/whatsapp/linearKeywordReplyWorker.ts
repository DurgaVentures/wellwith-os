import {VISUAL_CHECKOUT_ACK_CAPABILITY,dispatchVisualCheckoutAcknowledgement} from './visualCheckoutAcknowledgement.js';
/** Real provider adapter for one reserved ordinary text response, private activation OFF
 * by default. Existing CTWA sender verifies bounded response recipient and
 * WAMID; no independent messaging implementation or payment/CRM effects. */
import {visualCheckoutCustomerRuntimeAvailable} from './visualCheckoutCustomerRelease.js';
import {CUSTOMER_CHECKOUT_EXECUTION_SCOPE} from './visualCheckoutCustomerExecution.js';
import {visualCheckoutRuntimeAvailable} from './visualCheckoutRelease.js';
import {assertVisualCheckoutDemoDb} from './visualCheckoutIntent.js';
import {VISUAL_CHECKOUT_RUNTIME_CAPABILITY} from './automationWorkflowPublication.js';
import {razorpayVisualCheckoutLinkProvider,sendVisualCheckoutPaymentLink} from './visualCheckoutProvider.js';
import {attestAddressFlowAsset} from './visualAddressFlowAsset.js';
import {getFirestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {LINEAR_KEYWORD_EXECUTION_ENABLED,dispatchLinearKeywordReply} from './linearWorkflowRuntime.js';
import {sendCtwaServiceReply} from './ctwaReplyWorker.js';
import {VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_DISPATCH_ENABLED,dispatchVisualSignedReply,dispatchVisualCheckoutJob,dispatchVisualCheckoutContinuationJob,VISUAL_CHECKOUT_CONTINUATION_CAPABILITY,dispatchVisualStaleHintJob,VISUAL_STALE_HINT_CAPABILITY} from './visualSignedWorkflowRuntime.js';
import {uploadReviewedWorkflowVideo} from './visualWorkflowVideoAsset.js';
import {dispatchVisualCrmInternal} from './visualCrmRuntime.js';
import {VISUAL_CRM_RUNTIME_CAPABILITY} from './visualCrmCapability.js';
import {VISUAL_OWNER_PILOT_RELEASE_ENABLED} from './visualOwnerPilotRelease.js';
import {sendVisualReviewedServiceReply} from './visualServiceReplyProvider.js';
const phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),token=defineSecret('WHATSAPP_ACCESS_TOKEN'),razorpayKey=defineSecret('RAZORPAY_KEY_ID'),razorpaySecret=defineSecret('RAZORPAY_KEY_SECRET');
export const dispatchQueuedLinearKeywordReply=onDocumentCreated({document:'whatsappLinearWorkflowOutbox/{jobId}',region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[phone,token,razorpayKey,razorpaySecret],memory:'512MiB',concurrency:1,timeoutSeconds:60,retry:true,maxInstances:2},async event=>{
 const data=event.data?.data();
 if(data?.schema===2&&data.mode==='visual_graph_v1'){
  if(data.internalCapability===VISUAL_CHECKOUT_ACK_CAPABILITY){const line=phone.value().trim();await dispatchVisualCheckoutAcknowledgement(getFirestore(),event.params.jobId,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line},token.value());return;}
  if(data.internalCapability===VISUAL_CRM_RUNTIME_CAPABILITY){const line=phone.value().trim();await dispatchVisualCrmInternal(getFirestore(),event.params.jobId,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line});return;}
  if(data.internalCapability===VISUAL_STALE_HINT_CAPABILITY){const line=phone.value().trim();await dispatchVisualStaleHintJob(getFirestore(),event.params.jobId,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line},(waId,body)=>sendCtwaServiceReply(line,{messaging_product:'whatsapp',recipient_type:'individual',to:waId,type:'text',text:{body,preview_url:false}},token.value()));return;}
  if(data.internalCapability===VISUAL_CHECKOUT_CONTINUATION_CAPABILITY){const db=getFirestore();if(data.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||!visualCheckoutCustomerRuntimeAvailable(db))return;const line=phone.value().trim(),scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line},keyId=razorpayKey.value(),gateway=razorpayVisualCheckoutLinkProvider(keyId,razorpaySecret.value(),fetch);await dispatchVisualCheckoutContinuationJob(db,event.params.jobId,scope,{...gateway,send:({waId,url,totalPaise})=>sendVisualCheckoutPaymentLink(line,waId,url,totalPaise,token.value(),fetch,true),text:(waId,body)=>sendCtwaServiceReply(line,{messaging_product:'whatsapp',recipient_type:'individual',to:waId,type:'text',text:{body,preview_url:false}},token.value())},keyId);return;}
  if(data.internalCapability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY){const db=getFirestore(),customer=data.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE;if(customer?!visualCheckoutCustomerRuntimeAvailable(db):!visualCheckoutRuntimeAvailable(db))return;if(!customer)assertVisualCheckoutDemoDb(db);const line=phone.value().trim(),scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line},keyId=customer?razorpayKey.value():'rzp_live_synthetic_fixture',secret=customer?razorpaySecret.value():'synthetic-fixture';const gateway=razorpayVisualCheckoutLinkProvider(keyId,secret,fetch);await dispatchVisualCheckoutJob(db,event.params.jobId,scope,{...gateway,send:({waId,url,totalPaise})=>sendVisualCheckoutPaymentLink(line,waId,url,totalPaise,token.value(),fetch,customer)},Date.now,customer?keyId:undefined);return;}
  if(!VISUAL_OWNER_PILOT_RELEASE_ENABLED&&!visualCheckoutCustomerRuntimeAvailable(getFirestore()))return;
  const line=phone.value().trim(),scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line};
  await dispatchVisualSignedReply(getFirestore(),event.params.jobId,scope,a=>sendVisualReviewedServiceReply(line,a,token.value()),Date.now,{upload:(binding,bytes)=>uploadReviewedWorkflowVideo(scope,binding,bytes,token.value())},{verify:(config,binding)=>attestAddressFlowAsset({accountId:scope.accountId,flowId:binding.flowId,config,access:token.value(),expected:binding})});return;
 }
 if(!LINEAR_KEYWORD_EXECUTION_ENABLED)return;
 const line=phone.value().trim(),scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line};
 await dispatchLinearKeywordReply(getFirestore(),event.params.jobId,scope,payload=>sendCtwaServiceReply(line,payload,token.value()));
});
