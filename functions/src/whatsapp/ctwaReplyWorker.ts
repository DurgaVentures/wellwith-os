import {readAutomationControl,automationEventAllowed,automationTimestampMs} from './conversationAutomationControl.js';
import {refreshReleasedPaymentLink,linkRefreshSecrets} from './paymentLinkReachability.js';
import {getFirestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {dispatchGenericWelcome} from './ctwaWelcomeRuntime.js';
import {dispatchCtwaReply} from './ctwaPrepaidRuntime.js';
import {paymentLinkCtwaReadiness} from './ctwaPaymentLinkBridge.js';
import {BUTTONS,servicePayload} from './ctwaPrepaidConversationPlan.js';
const token=defineSecret('WHATSAPP_ACCESS_TOKEN'),phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
import {sendBoundedWhatsAppServicePayload} from './whatsappServiceTransport.js';
const unknown=()=>Error('Provider acceptance unverified.');
/** Only ordinary reviewed service text/reply buttons. The payment-link CTA
 * belongs to its own provider worker and cannot be sent using this helper. */
export async function sendCtwaServiceReply(line:string,payload:unknown,access:string,fetcher:typeof fetch=fetch){
 if(!/^[1-9]\d{0,31}$/.test(line)||typeof access!=='string'||!access)throw unknown();
 const p=payload as {messaging_product?:unknown;recipient_type?:unknown;to?:unknown;type?:unknown;text?:{preview_url?:unknown;body?:unknown};interactive?:{type?:unknown;body?:{text?:unknown};action?:{buttons?:Array<{type?:unknown;reply?:{id?:unknown;title?:unknown}}>}}}|undefined;
 if(!p||p.messaging_product!=='whatsapp'||p.recipient_type!=='individual'||typeof p.to!=='string'||!/^91[6-9]\d{9}$/.test(p.to))throw unknown();
 let body:string,ids:(keyof typeof BUTTONS)[]=[];
 if(p.type==='text'&&p.text?.preview_url===false&&typeof p.text.body==='string'){body=p.text.body;}
 else if(p.type==='interactive'&&p.interactive?.type==='button'&&typeof p.interactive.body?.text==='string'&&Array.isArray(p.interactive.action?.buttons)&&p.interactive.action.buttons.length>=1&&p.interactive.action.buttons.length<=3){
  body=p.interactive.body.text;
  for(const button of p.interactive.action.buttons){const id=button?.reply?.id;if(button?.type!=='reply'||typeof id!=='string'||!Object.hasOwn(BUTTONS,id)||button.reply?.title!==BUTTONS[id as keyof typeof BUTTONS])throw unknown();ids.push(id as keyof typeof BUTTONS);}
 }else throw unknown();
 const exact=servicePayload(p.to,body,ids);
 return sendBoundedWhatsAppServicePayload(line,p.to,exact,access,fetcher);
}
/** Registered provider worker, unreachable unless the independently reviewed
 * Razorpay payment-link readiness and exact CTWA owner gate both pass the atomic claim.
 * Provider uncertainty is never blindly retried; no raw provider response logged. */
export const dispatchQueuedCtwaReply=onDocumentCreated({document:'whatsappAdOrderOutbox/{replyHash}',region:'asia-south1',serviceAccount:runtime,secrets:[token,phone,...linkRefreshSecrets],timeoutSeconds:60,retry:true,maxInstances:3},async event=>{
 const db=getFirestore(),line=phone.value().trim();
 if(!/^[1-9]\d{0,31}$/.test(line))return;
 const q=event.data?.data();if(!q||!await db.runTransaction(async tx=>automationEventAllowed(await readAutomationControl(db,tx,q.conversationId),automationTimestampMs(q.createdAt))))return;
 if(event.data?.data()?.mode==='business_welcome_v1'){await dispatchGenericWelcome(db,event.params.replyHash,payload=>sendCtwaServiceReply(line,payload,token.value()),line);return;}
 if(await refreshReleasedPaymentLink(db,{kind:'reply',replyHash:event.params.replyHash},line.trim())==='retry')throw Error('Scoped payment connection refresh pending');
 await dispatchCtwaReply(db,event.params.replyHash,payload=>sendCtwaServiceReply(line,payload,token.value()),Date.now,(tx,input)=>paymentLinkCtwaReadiness(db,tx,input),line);
});
