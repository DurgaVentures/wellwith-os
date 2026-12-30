import {readAutomationControl,automationEventAllowed} from './conversationAutomationControl.js';
import {refreshReleasedPaymentLink} from './paymentLinkReachability.js';
/** Registered, gated production integration; no direct browser create/send.
 * Payment Link worker receives only exact signed confirmed CTWA attestation.
 * Existing website checkout remains unchanged. */
import {getFirestore} from 'firebase-admin/firestore';import {defineSecret} from 'firebase-functions/params';import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {WHATSAPP_PAYMENT_LINK_ENABLED,WHATSAPP_PAYMENT_LINK_CAPTURE_ENABLED} from './paymentLinkRuntimeConfig.js';import {hash,LinkPaymentReviewError} from './paymentLinkQuote.js';
import {razorpayPaymentLinkProvider,sendSecurePaymentLink,validLinkReference} from './paymentLinkProvider.js';import {runLinkPipeline,captureLinkPayment} from './paymentLinkIntent.js';
const key=defineSecret('RAZORPAY_KEY_ID'),secret=defineSecret('RAZORPAY_KEY_SECRET'),waToken=defineSecret('WHATSAPP_ACCESS_TOKEN'),waLine=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
export const linkCaptureSecrets=[key,secret];
export const paymentLinkKeyBindingDigest=(keyId:string)=>hash('wa-link-key-binding-v1:'+keyId);
async function verifyCurrentKey(){const p=(await getFirestore().doc('whatsappPaymentLinkRuntime/providerProof').get()).data();return key.value().startsWith('rzp_live_')&&!!secret.value()&&p?.keyBindingDigest===paymentLinkKeyBindingDigest(key.value());}
function provider(){const base=razorpayPaymentLinkProvider(key.value(),secret.value());return {...base,send:(line:string,wa:string,url:string)=>sendSecurePaymentLink(line,wa,url,waToken.value())};}
export const dispatchWhatsAppPaymentLink=onDocumentCreated({document:'whatsappPaymentLinkConfirmations/{digest}',region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[key,secret,waToken,waLine],retry:true},async event=>{
 if(!WHATSAPP_PAYMENT_LINK_ENABLED)return;
 const c=event.data?.data();if(c?.paymentMode!=='razorpay_link'||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||c.phoneNumberId!==waLine.value()||!waToken.value()||!await verifyCurrentKey())return;
 const db=getFirestore();if(!await db.runTransaction(async tx=>automationEventAllowed(await readAutomationControl(db,tx,c.conversationId),c.confirmedAtMs)))return;
 if(await refreshReleasedPaymentLink(getFirestore(),{kind:'confirmation',digest:event.params.digest},waLine.value().trim())==='retry')throw Error('Scoped payment connection refresh pending');
 try{const result=await runLinkPipeline(getFirestore(),event.params.digest,Date.now(),provider(),true);if(result.state==='create_unknown'&&Date.now()-Number(c.confirmedAtMs)<15*60000)throw Error('Link creation recovery pending');}catch(e){if(e instanceof LinkPaymentReviewError)return;throw Error('Payment link processing unavailable');}
});
/** Invoked by existing raw signed Razorpay webhook after signature check. Only
 * reserved wwl_ references use this narrow path. Payment capture for previously
 * enrolled orders stays separate from runtime send pauses. */
export async function handleWhatsAppPaymentLinkEvent(event:any,raw:Buffer,signature:string,webhookSecret:string,eventId:string){
 const reference=event?.payload?.payment_link?.entity?.reference_id;if(event?.event!=='payment_link.paid'||!validLinkReference(reference))return null;
 if(!WHATSAPP_PAYMENT_LINK_CAPTURE_ENABLED)return 'ignored';
 // Capture uses the same configured account credentials. Pausing the runtime
 // config does not discard outstanding captured money.
 return captureLinkPayment(getFirestore(),reference,raw,signature,webhookSecret,eventId,Date.now(),{...razorpayPaymentLinkProvider(key.value(),secret.value()),send:async()=>{throw Error('Capture cannot send');}},true);
}
