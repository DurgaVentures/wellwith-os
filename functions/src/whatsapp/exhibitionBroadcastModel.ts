/** Owner-approved exhibition broadcast state machine. No provider access here. */
import {createHash} from 'node:crypto';
import type {ExhibitionBinding} from './reusableBroadcastModel.js';
import type {PrivateRecipient} from './exhibitionInstallCrossEventReview.js';
// Available only through exact owner campaign approval; every new queue starts in review (OFF).
export const BROADCAST_RUNTIME_ENABLED=true;
export const BROADCAST_CAMPAIGN_WRITES_ENABLED=false;
export const BROADCAST_MAX_RECIPIENTS=5000;
export const BROADCAST_PREVIEW_TTL_MS=15*60*1000;
export const BROADCAST_SEND_TTL_MS=60*60*1000;
export const BROADCAST_SEND_BATCH=10;
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const wamid=(s:unknown):s is string=>typeof s==='string'&&/^wamid\.[^\s/]{1,506}$/.test(s);
export type DeliveryState='queued'|'held'|'sending'|'accepted'|'sent'|'delivered'|'read'|'failed'|'undeliverable'|'invalid_number'|'confirmed_no_account'|'uncertain';
export type ReusableListBinding={kind:'list_marketing_v1';customerRevision:string;grantDigest:string;receiptId:string;scopeDigest:string;suppressionDigest:string;event?:ExhibitionBinding;parameters:string[]};
export type NewYearRecipientBinding={kind:'exhibition_marketing_v2';customerRevision:string;purchasePath:string;purchaseRevision:string;permissionKind:'reusable'|'one_time';permissionDigest:string;receiptId:string;suppressionDigest:string;membershipSource:{path:string;revision:string};rosterBindingSources:{path:string;revision:string}[];rosterBinding?:string;datedWindowDigest?:string;eventRevision:string};
export type CustomerMasterOfferBinding={kind:'customer_marketing_v2';customerRevision:string;channel:'store'|'exhibition'|'online';grantDigest:string;receiptId:string;suppressionDigest:string;contactProof:{kind:'signed_inbound';digest:string;sourceId:string}|{kind:'signed_delivery';digest:string;campaignId:string;recipientId:string;attemptId:string}|{kind:'recorded_grant_first_contact';digest:string;receiptId:string}};
export type NewYearOfferSeal={offerId:'new_year_2027';offerVersion:2;offerDigest:string;priorOfferDigest:string;productId:string;productRevision:string;endsAtMs:number;quantityPolicy:'multi_v2';maxQuantity:50;pricePaise:70000;includeOneFreeNewYearGift:true};
export type RecipientRecord=PrivateRecipient&{newYearBinding?:NewYearRecipientBinding;customerOfferBinding?:CustomerMasterOfferBinding;listBinding?:ReusableListBinding;recipientId:string;recipientHash:string;state:DeliveryState;attemptId?:string;providerMessageId?:string;providerStatusAt?:number;errorCode?:number};
export type Campaign={savedListDigest?:string;transport?:'marketing_messages';audienceKind?:'list_marketing_v1'|'exhibition_marketing_v2'|'customer_marketing_v2';newYearOffer?:NewYearOfferSeal;newYearMode?:'sample'|'all';id:string;createdBy:string;templateId:string;templateName:string;language:string;templateDigest:string;manifestDigest:string;rosterDigest:string;accountId:string;phoneNumberId:string;createdAt:number;expiresAt:number;count:number;approvedAtMs?:number;sendUntil?:number;state:'staging'|'review'|'approved'|'stopped'};
export function sealBroadcastSnapshot(input:{uid:string;requestId:string;templateId:string;templateName:string;language:string;templateDigest:string;manifestDigest:string;accountId:string;phoneNumberId:string;now:number;recipients:PrivateRecipient[]}){
 const {uid,requestId,templateId,templateName,language,templateDigest,manifestDigest,accountId,phoneNumberId,now,recipients}=input;
 if(!id(uid)||!id(requestId)||!/^\d{1,64}$/.test(templateId)||!id(templateName)||!id(language)||!hex(templateDigest)||!hex(manifestDigest)||!/^\d{1,64}$/.test(accountId)||!/^\d{1,64}$/.test(phoneNumberId)||!Number.isSafeInteger(now)||now<=0||!Array.isArray(recipients)||recipients.length<1||recipients.length>BROADCAST_MAX_RECIPIENTS)throw Error('Invalid verified broadcast snapshot');
 const campaignId=hash(uid+':'+requestId),seen=new Set<string>(),customers=new Set<string>();
 const rows:RecipientRecord[]=recipients.map(r=>{
  if(!r||!/^([6-9]\d{9})$/.test(r.mobile)||!id(r.customerId)||!id(r.eventId)||!hex(r.eventRevision)||typeof r.eventLabel!=='string'||r.eventLabel.length<1||r.eventLabel.length>120||/[\r\n\t{}]/.test(r.eventLabel)||!r.evidenceDigest?.length||r.evidenceDigest.some(d=>!hex(d))||seen.has(r.mobile)||customers.has(r.customerId))throw Error('Ambiguous or duplicate verified recipient');
  seen.add(r.mobile);customers.add(r.customerId);const recipientHash=hash('91'+r.mobile);
  return {...r,evidenceDigest:[...new Set(r.evidenceDigest)].sort(),recipientHash,recipientId:hash(campaignId+':'+recipientHash),state:'queued' as const};
 }).sort((a,b)=>a.recipientId.localeCompare(b.recipientId));
 const rosterDigest=digestBroadcastRecipients(rows);
 const campaign:Campaign={id:campaignId,createdBy:uid,templateId,templateName,language,templateDigest,manifestDigest,rosterDigest,accountId,phoneNumberId,createdAt:now,expiresAt:now+BROADCAST_PREVIEW_TTL_MS,count:rows.length,state:'staging'};
 return {campaign,rows};
}
export function digestBroadcastRecipients(rows:RecipientRecord[]){
 return hash(JSON.stringify(rows.map(r=>[r.recipientId,r.recipientHash,r.customerId,r.mobile,r.eventId,r.eventRevision,r.eventLabel,[...r.evidenceDigest].sort(),...(r.listBinding?[[r.listBinding.kind,r.listBinding.customerRevision,r.listBinding.grantDigest,r.listBinding.receiptId,r.listBinding.scopeDigest,r.listBinding.suppressionDigest,r.listBinding.event?[r.listBinding.event.id,r.listBinding.event.revision,r.listBinding.event.label,r.listBinding.event.sourceDigest,r.listBinding.event.sourcePath,r.listBinding.event.sourceRevision]:null,r.listBinding.parameters]]:[]),...(r.newYearBinding?[[r.newYearBinding.kind,r.newYearBinding.customerRevision,r.newYearBinding.purchasePath,r.newYearBinding.purchaseRevision,r.newYearBinding.permissionKind,r.newYearBinding.permissionDigest,r.newYearBinding.receiptId,r.newYearBinding.suppressionDigest,[r.newYearBinding.membershipSource.path,r.newYearBinding.membershipSource.revision],r.newYearBinding.rosterBindingSources.map(x=>[x.path,x.revision]),r.newYearBinding.rosterBinding??null,r.newYearBinding.datedWindowDigest??null,r.newYearBinding.eventRevision]]:[]),...(r.customerOfferBinding?[[r.customerOfferBinding.kind,r.customerOfferBinding.customerRevision,r.customerOfferBinding.channel,r.customerOfferBinding.grantDigest,r.customerOfferBinding.receiptId,r.customerOfferBinding.suppressionDigest,r.customerOfferBinding.contactProof.kind==='signed_inbound'?[r.customerOfferBinding.contactProof.kind,r.customerOfferBinding.contactProof.digest,r.customerOfferBinding.contactProof.sourceId]:r.customerOfferBinding.contactProof.kind==='recorded_grant_first_contact'?[r.customerOfferBinding.contactProof.kind,r.customerOfferBinding.contactProof.digest,r.customerOfferBinding.contactProof.receiptId]:[r.customerOfferBinding.contactProof.kind,r.customerOfferBinding.contactProof.digest,r.customerOfferBinding.contactProof.campaignId,r.customerOfferBinding.contactProof.recipientId,r.customerOfferBinding.contactProof.attemptId]]]:[])]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))));
}
/** Binds the actual one-post route and immutable reviewed message components
 * before the shared receipt is written. Excludes delivery state for reconciliation. */
export const newYearSampleInvitationId=(line:string)=>hash(line+':new_year_2027:sample-once');
export function newYearBroadcastAttemptSeal(c:Campaign,r:RecipientRecord){
 const customer=c?.audienceKind==='customer_marketing_v2';if(!c||!r||!['exhibition_marketing_v2','customer_marketing_v2'].includes(c.audienceKind??'')||c.transport!=='marketing_messages'||!c.newYearOffer||!['sample','all'].includes(c.newYearMode??'')||c.newYearMode==='sample'&&c.count!==1||c.language!=='en'||r.listBinding||!hex(r.attemptId))return null;
 if(customer){const p=r.customerOfferBinding;if(c.newYearMode!=='all'||c.templateName!=='new_year_2027_customer_offer'||!p||r.newYearBinding||r.eventId||r.eventRevision||r.eventLabel||p.kind!=='customer_marketing_v2'||!hex(p.customerRevision)||!hex(p.grantDigest)||!hex(p.receiptId)||!hex(p.suppressionDigest)||!['store','exhibition','online'].includes(p.channel)||!hex(p.contactProof?.digest)||p.contactProof.kind==='signed_inbound'&&!hex(p.contactProof.sourceId)||p.contactProof.kind==='signed_delivery'&&![p.contactProof.campaignId,p.contactProof.recipientId,p.contactProof.attemptId].every(hex)||p.contactProof.kind==='recorded_grant_first_contact'&&p.contactProof.receiptId!==p.receiptId||!['signed_inbound','signed_delivery','recorded_grant_first_contact'].includes(p.contactProof.kind))return null;}
 else if(c.templateName!=='new_year_2027_exhibition_offer'||!r.newYearBinding||r.customerOfferBinding)return null;
 const x=c as Campaign&{imageBinding?:{id:string;recordRevision:string;generation:string;sha256:string;mimeType:string;size:number;name:string};providerImageId?:string;providerImageUploadState?:string;templateDigestVersion?:number},b=x.imageBinding;
 if(x.templateDigestVersion!==2||!b||!id(b.id)||!hex(b.recordRevision)||!hex(b.sha256)||typeof b.generation!=='string'||!/^\d{1,18}$/.test(b.generation)||!['image/jpeg','image/png'].includes(b.mimeType)||!Number.isSafeInteger(b.size)||b.size<1||b.size>5*1024*1024||!b.name||!/^\d{1,64}$/.test(x.providerImageId??'')||x.providerImageUploadState!=='ready'||!hex(c.newYearOffer.offerDigest)||c.newYearOffer.offerVersion!==2||!hex(c.newYearOffer.priorOfferDigest)||c.newYearOffer.quantityPolicy!=='multi_v2'||c.newYearOffer.maxQuantity!==50||c.newYearOffer.pricePaise!==70000||c.newYearOffer.includeOneFreeNewYearGift!==true)return null;
 return hash(JSON.stringify([customer?'new-year-customer-strict-mm-attempt-v2':'new-year-strict-mm-attempt-v2',c.id,c.accountId,c.phoneNumberId,c.templateId,c.templateName,c.language,c.templateDigest,c.manifestDigest,c.rosterDigest,c.newYearOffer.offerVersion,c.newYearOffer.offerDigest,c.newYearOffer.priorOfferDigest,c.newYearOffer.productId,c.newYearOffer.productRevision,c.newYearOffer.endsAtMs,c.newYearOffer.quantityPolicy,c.newYearOffer.maxQuantity,c.newYearOffer.pricePaise,c.newYearOffer.includeOneFreeNewYearGift,c.newYearMode,digestBroadcastRecipients([r]),r.attemptId,[b.id,b.recordRevision,b.generation,b.sha256,b.mimeType,b.size,b.name],x.providerImageId,'marketing_messages','STRICT']));
}
export function canApproveCampaign(c:Campaign,rows:RecipientRecord[],fresh:{rosterDigest:string;manifestDigest:string;templateDigest:string},uid:string,now:number,confirmed:boolean){
 return confirmed===true&&id(uid)&&c.createdBy===uid&&c.state==='review'&&now>=c.createdAt&&now<c.expiresAt&&rows.length===c.count&&rows.every(r=>r.state==='queued'&&!r.attemptId)&&digestBroadcastRecipients(rows)===c.rosterDigest&&fresh.rosterDigest===c.rosterDigest&&fresh.manifestDigest===c.manifestDigest&&fresh.templateDigest===c.templateDigest;
}
export function validBroadcastSendWindow(c:Campaign,now:number){
 return c.state==='approved'&&Number.isSafeInteger(c.approvedAtMs)&&Number.isSafeInteger(c.sendUntil)&&c.approvedAtMs!>=c.createdAt&&c.approvedAtMs!<c.expiresAt&&c.sendUntil===c.approvedAtMs!+BROADCAST_SEND_TTL_MS&&now>=c.approvedAtMs!&&now<c.sendUntil!;
}
export function beginBroadcastAttempt(c:Campaign,r:RecipientRecord,permissionStillValid:boolean,now:number){
 if(c.state!=='approved'||r.state!=='queued'||r.attemptId||now<c.createdAt||!hex(c.id)||!hex(r.recipientId)||r.recipientId!==hash(c.id+':'+r.recipientHash))return null;
 if(permissionStillValid!==true||!validBroadcastSendWindow(c,now))return {...r,state:'held' as const};
 return {...r,state:'sending' as const,attemptId:hash(c.id+':'+r.recipientId+':one')};
}
export function applyBroadcastHttpOutcome(r:RecipientRecord,outcome:{kind:'accepted';wamid:string}|{kind:'rejected';code?:number}|{kind:'uncertain'}|{kind:'suppressed'}):RecipientRecord{
 if(r.state!=='sending'||!r.attemptId)return r;
 if(outcome.kind==='suppressed')return {...r,state:'held'};
 if(outcome.kind==='accepted'&&wamid(outcome.wamid))return {...r,state:'accepted',providerMessageId:outcome.wamid};
 if(outcome.kind==='rejected')return {...r,state:outcome.code===131026?'undeliverable':'failed',...(Number.isSafeInteger(outcome.code)?{errorCode:outcome.code}:{})};
 return {...r,state:'uncertain'};
}
/** Caller must be the existing signature-validated provider webhook. No code
 * alone proves that a person lacks WhatsApp (131026 has multiple causes).
 * confirmed_no_account is reserved, never emitted from generic status errors. */
export function applySignedBroadcastStatus(c:Campaign,r:RecipientRecord,line:string,account:string,status:Record<string,unknown>,now:number):RecipientRecord{
 const state=String(status.status),msg=status.id,recipient=status.recipient_id,opaque=status.biz_opaque_callback_data,ts=status.timestamp;
 // Pricing metadata is optional. A positively identified Cloud marketing
 // delivery contradicts a sealed strict MM transport and remains unresolved.
 const pricing=status.pricing as {category?:unknown}|undefined;
 if(c.transport==='marketing_messages'&&(!['list_marketing_v1','exhibition_marketing_v2','customer_marketing_v2'].includes(c.audienceKind??'')||pricing?.category!==undefined&&pricing.category!=='marketing_lite'))return r;
 if(c.accountId!==account||c.phoneNumberId!==line||!r.attemptId||!wamid(msg)||recipient!=='91'+r.mobile||opaque!==undefined&&opaque!==null&&opaque!==''&&opaque!=='ww-broadcast:'+r.attemptId||!r.providerMessageId&&opaque!=='ww-broadcast:'+r.attemptId||r.providerMessageId&&r.providerMessageId!==msg||typeof ts!=='string'||!/^\d{10}$/.test(ts)||!['sent','delivered','read','failed'].includes(state)||!['sending','accepted','sent','delivered','read','failed','undeliverable','uncertain'].includes(r.state))return r;
 const at=Number(ts)*1000;if(at<c.createdAt-300000||at>now+300000||r.providerStatusAt!==undefined&&at<r.providerStatusAt)return r;
 if(r.state==='read'||r.state==='delivered'&&state!=='read'||['failed','undeliverable'].includes(r.state)&&!['delivered','read'].includes(state))return r;
 const errors=Array.isArray(status.errors)?status.errors:[],code=errors.find(e=>e&&typeof e==='object'&&Number.isSafeInteger((e as any).code))?.code;
 return {...r,state:state==='failed'?(code===131026?'undeliverable':'failed'):state as DeliveryState,providerMessageId:msg,providerStatusAt:at,...(state==='failed'&&Number.isSafeInteger(code)?{errorCode:code}:{})};
}
export function broadcastResultCounts(rows:RecipientRecord[]){
 const counts:Record<DeliveryState,number>={queued:0,held:0,sending:0,accepted:0,sent:0,delivered:0,read:0,failed:0,undeliverable:0,invalid_number:0,confirmed_no_account:0,uncertain:0};
 for(const r of rows)counts[r.state]++;return counts;
}
