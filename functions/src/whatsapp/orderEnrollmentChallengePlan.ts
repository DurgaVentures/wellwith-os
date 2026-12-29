/** Default-off order-only enrollment challenge contract. No registered callable,
 * provider access, sender or production record creation. The future signed webhook
 * adapter must supply its authenticated sender/line/event timestamp; never trust client data.
 */
import {createHash} from 'node:crypto';
export const ORDER_ENROLLMENT_RUNTIME_ENABLED=false;
export const ORDER_ONLY_PERMISSION_TEXT='Yes, send my WELLWITH order confirmations, packing, dispatch and delivery updates on WhatsApp.';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const mobile=(v:unknown)=>typeof v==='string'&&/^(?:\+91|91)?[6-9]\d{9}$/.test(v)?'91'+v.slice(-10):null;
const validTime=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const hashMobile=(v:string)=>hash('wa-order-number-v1\0'+v);
export const challengeHash=(nonce:string)=>hash('wa-order-challenge-v1\0'+nonce);
export type Challenge={customerId:string;mobileHash:string;nonceHash:string;issuedAt:number;expiresAt:number;epoch:number;consumed:boolean;purpose:'next_prepaid_order_only'};
export type VerifiedEvent={signed:boolean;wabaId:string;phoneNumberId:string;sender:string;messageId:string;text:string;eventAt:number;now:number};
type Identity={customerId:string;profileMobile:string;normalizedMobile:string;credentialMobile:string;active:boolean;credentialEnabled:boolean;mustChangePin:boolean;epoch:number;uniqueClaim:boolean;serviceDeclined:boolean;stopped:boolean};
export function rehearseVerifiedOrderEnrollment(challenge:Challenge,event:VerifiedEvent,identity:Identity,line:{wabaId:string;phoneNumberId:string}){
 if(!event.signed||!(typeof event.messageId==='string'&&event.messageId.length>0&&event.messageId.length<=512&&!/[\x00-\x1f\x7f]/.test(event.messageId))||!id(line.wabaId)||!id(line.phoneNumberId)||event.wabaId!==line.wabaId||event.phoneNumberId!==line.phoneNumberId||!id(challenge.customerId)||identity.customerId!==challenge.customerId||challenge.consumed!==false||challenge.purpose!=='next_prepaid_order_only')return null;
 const n=mobile(event.sender);
 if(!n||n!==mobile(identity.profileMobile)||n!==mobile(identity.normalizedMobile)||n!==mobile(identity.credentialMobile)||challenge.mobileHash!==hashMobile(n)||!identity.active||!identity.credentialEnabled||identity.mustChangePin!==false||!identity.uniqueClaim||identity.serviceDeclined||identity.stopped||!Number.isSafeInteger(challenge.epoch)||challenge.epoch<1||identity.epoch!==challenge.epoch)return null;
 if(!validTime(event.now)||!validTime(event.eventAt)||!validTime(challenge.issuedAt)||!validTime(challenge.expiresAt)||challenge.expiresAt-challenge.issuedAt>10*60*1000||event.eventAt<challenge.issuedAt||event.eventAt>event.now||event.now>=challenge.expiresAt)return null;
 const prefix=ORDER_ONLY_PERMISSION_TEXT+' Code: ';
 if(typeof event.text!=='string'||!event.text.startsWith(prefix))return null;
 const nonce=event.text.slice(prefix.length);if(!/^[A-Za-z0-9_-]{22}$/.test(nonce)||challengeHash(nonce)!==challenge.nonceHash)return null;
 // On future atomic commit, consume challenge + unique claim + grant together.
 return {customerId:challenge.customerId,mobileHash:challenge.mobileHash,identityEpoch:challenge.epoch,source:'signed_whatsapp_exact_text',purpose:challenge.purpose,wording:ORDER_ONLY_PERMISSION_TEXT,messageIdHash:hash(event.messageId),grantedAt:event.eventAt,expiresAt:Math.min(challenge.expiresAt,event.now+5*60*1000),consumed:false};
}
