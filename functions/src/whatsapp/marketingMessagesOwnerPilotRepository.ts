/** Private owner MM pilot persistence. One challenge => one attempt; no queue,
 * background retry, campaign/recipient writes, or raw phone stored here. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {issueOwnerSignedChallenge,consumeOwnerSignedChallenge,readOwnerSignedChallengeCurrent,readOwnerSignedChallengeState,OWNER_SIGNED_CHALLENGE_RELEASE_ENABLED,type OwnerSignedProof} from './ownerSignedChallenge.js';
import {readBroadcastImage,imageRecordStillMatches,broadcastImageDigest,type ImageObjectReader,type BroadcastImageBinding} from './exhibitionBroadcastImage.js';
import {uploadProviderBroadcastImage} from './exhibitionBroadcastProvider.js';
import type {PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
import {MM_OWNER_PILOT_ENABLED,MM_OWNER_PILOT_RECONCILE_ENABLED,reviewOwnerPilotTemplate,sealOwnerPilot,sendOwnerPilotCore,matchOwnerPilotCallback,type EventBinding,type PilotScope,type PilotTemplate,type PilotSeal} from './marketingMessagesOwnerPilot.js';
const purpose='marketing_messages_pilot' as const;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),sha=(x:string)=>createHash('sha256').update(x).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const cleanLabel=(v:unknown):v is string=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=120&&!/[{}\x00-\x1f\x7f]/.test(v);
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const proofSeal=(p:OwnerSignedProof)=>hash([p.schema,p.challengeId,p.purpose,p.scope.accountId,p.scope.phoneNumberId,p.ownerUid,p.ownerRevision,p.recipientHash,p.conversationId,p.sourceMessageId,p.sourceAtMs,p.automationRevision,p.consumedAtMs,p.expiresAtMs]);
const attemptKey=(scope:PilotScope,challengeId:string)=>hash(['mm-owner-attempt-v1',scope.accountId,scope.phoneNumberId,challengeId]);
const attemptPath=(key:string)=>'whatsappMarketingOwnerPilotAttempts/'+key;
const stamp=()=>FieldValue.serverTimestamp();
const sameScope=(a:any,b:PilotScope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const currentOwner=(d:DocumentSnapshot,uid:string)=>d.id===uid&&d.get('status')==='active'&&d.get('role')==='super_admin';
type Input={scope:PilotScope;actorUid:string;auth:PrivateOwnerAuthReader;token:string};
type Locked={schema:1;state:string;scope:PilotScope;ownerUid:string;proof:OwnerSignedProof;proofDigest:string;template:PilotTemplate;seal?:PilotSeal;messageStartedAtMs?:number;providerImageId?:string;wireDigest?:string;wamid?:string;deliveryStatus?:string;providerCode?:number|null};
const readAttempt=(d:DocumentSnapshot):Locked|null=>{const x=d.data() as unknown as Locked;return x?.schema===1&&x.proof&&x.proofDigest===proofSeal(x.proof)?x:null;};
function eventBinding(d:DocumentSnapshot):EventBinding|null{const label=d.get('eventName');if(!d.exists||!d.updateTime||!id(d.id)||!cleanLabel(label))return null;return {id:d.id,revision:sha(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds),label};}
function eventEqual(a:EventBinding|null,b:EventBinding|null){return a===null&&b===null||!!a&&!!b&&a.id===b.id&&a.revision===b.revision&&a.label===b.label;}
async function readEvent(db:Firestore,tx:Transaction,eventId:unknown){if(!id(eventId))return fail('Select one saved exhibition.');const ev=eventBinding(await tx.get(db.doc('exhibitionEvents/'+eventId)));if(!ev)return fail('Exact saved exhibition unavailable.');return ev;}
async function requireOwner(db:Firestore,tx:Transaction,uid:string){if(!currentOwner(await tx.get(db.doc('users/'+uid)),uid))throw new HttpsError('permission-denied','Current active Super Admin required.');}
async function eventStillMatches(db:Firestore,tx:Transaction,event:EventBinding|null){return event===null||eventEqual(event,eventBinding(await tx.get(db.doc('exhibitionEvents/'+event.id))));}
const wireSeal=(s:PilotSeal,providerImageId?:string)=>hash(['mm-owner-final-wire-v1',s.payloadDigest,providerImageId??null]);
async function imageStillMatches(db:Firestore,tx:Transaction,b:BroadcastImageBinding|undefined){return !b||imageRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+b.id)),b);}
const reviewDigest=(t:PilotTemplate)=>hash(['mm-owner-pilot-template-review-v1',t]);
function publicAttempt(x:Locked){return {state:x.state,deliveryStatus:x.deliveryStatus??null,providerCode:x.providerCode??null,templateName:x.template.name,expiresAtMs:x.proof.expiresAtMs};}
export function ownerMarketingPilotAvailable(){return MM_OWNER_PILOT_ENABLED&&MM_OWNER_PILOT_RECONCILE_ENABLED&&OWNER_SIGNED_CHALLENGE_RELEASE_ENABLED;}
export async function ownerMarketingPilotReview(db:Firestore,input:Input,selectedId:unknown,eventId:unknown,fetcher:typeof fetch=fetch,imageId?:unknown,imageReader?:ImageObjectReader){
 if(typeof selectedId!=='string'||!/^\d{1,64}$/.test(selectedId))return fail('Select one exact approved marketing template.');
 const event=await db.runTransaction(async tx=>{await requireOwner(db,tx,input.actorUid);return eventId===undefined||eventId===null?null:await readEvent(db,tx,eventId);});
 const image=imageId===undefined||imageId===null||imageId===''?undefined:(await readBroadcastImage(db,imageId,imageReader)).binding;
 const template=await reviewOwnerPilotTemplate(input.token,selectedId,event,fetcher,image);
 await db.runTransaction(async tx=>{await requireOwner(db,tx,input.actorUid);if(!await eventStillMatches(db,tx,event)||!await imageStillMatches(db,tx,image))fail('Selected exhibition or saved image changed; review again.');});
 return {template,reviewDigest:reviewDigest(template),sendEnabled:ownerMarketingPilotAvailable()};
}
export async function issueMarketingPilotChallenge(db:Firestore,input:Input,now:number){
 if(!ownerMarketingPilotAvailable())return {state:'release_disabled',sendEnabled:false};
 return db.runTransaction(tx=>issueOwnerSignedChallenge(db,tx,{scope:input.scope,actorUid:input.actorUid,purpose,now,auth:input.auth}));
}
export async function readMarketingPilotAttempt(db:Firestore,input:Input,challengeId:unknown){
 if(!hex(challengeId))return fail('Exact owner test ID required.');
 return db.runTransaction(async tx=>{await requireOwner(db,tx,input.actorUid);const x=readAttempt(await tx.get(db.doc(attemptPath(attemptKey(input.scope,challengeId)))));if(!x)return readOwnerSignedChallengeState(db,tx,{scope:input.scope,actorUid:input.actorUid,challengeId,purpose});if(x.ownerUid!==input.actorUid||!sameScope(x.scope,input.scope))return fail('Exact owner test unavailable.');return publicAttempt(x);});
}
/** Core is testable with injected clock/fetch. Production wrapper must keep OFF
 * unless both release flags intentionally reviewed. One request may execute once.
 * No retry even for a crash before POST; unresolved reserved state is visible. */
export async function executeMarketingPilotCore(db:Firestore,input:Input,request:{challengeId:unknown;templateId:unknown;eventId?:unknown;imageId?:unknown;reviewDigest:unknown;authorizeOneOwnNumber:unknown},clock:()=>number,fetcher:typeof fetch,allow:()=>boolean,imageReader?:ImageObjectReader){
 if(!allow())return {state:'release_disabled',sendEnabled:false};
 const challengeId=request.challengeId;if(!hex(challengeId)||!hex(request.reviewDigest)||request.authorizeOneOwnNumber!==true)return fail('Explicit one-own-number test authorization required.');
 const ref=db.doc(attemptPath(attemptKey(input.scope,challengeId)));
 const old=await db.runTransaction(async tx=>{await requireOwner(db,tx,input.actorUid);return readAttempt(await tx.get(ref));});
 if(old){if(old.ownerUid!==input.actorUid||!sameScope(old.scope,input.scope)||reviewDigest(old.template)!==request.reviewDigest)return fail('Exact owner test unavailable.');return publicAttempt(old);}
 const review=await ownerMarketingPilotReview(db,input,request.templateId,request.eventId,fetcher,request.imageId,imageReader);
 if(review.reviewDigest!==request.reviewDigest)return fail('Template or exhibition changed; review again.');
 const reservation=await db.runTransaction(async tx=>{
  const present=await tx.get(ref);if(present.exists)return null;
  if(!await eventStillMatches(db,tx,review.template.event)||!await imageStillMatches(db,tx,review.template.imageBinding)||!allow())return null;
  // consume performs final signed proof reads before its own writes; no tx reads below.
  const proof=await consumeOwnerSignedChallenge(db,tx,{scope:input.scope,actorUid:input.actorUid,purpose,now:clock(),auth:input.auth,challengeId});
  const rec:Locked={schema:1,state:'reserved',scope:input.scope,ownerUid:input.actorUid,proof,proofDigest:proofSeal(proof),template:review.template};
  tx.create(ref,{...rec,createdAt:stamp()});return rec;
 });
 if(!reservation){const present=readAttempt(await ref.get());if(present&&reviewDigest(present.template)!==request.reviewDigest)return fail('Verification already belongs to a different reviewed test.');return readMarketingPilotAttempt(db,input,challengeId);}
 const claim=await db.runTransaction(async tx=>{
  const x=readAttempt(await tx.get(ref));if(!x||x.state!=='reserved'||x.ownerUid!==input.actorUid||!allow())return null;
  const current=await readOwnerSignedChallengeCurrent(db,tx,{scope:input.scope,proof:x.proof,now:clock(),auth:input.auth,purpose});
  if(!current||sha(current.recipient)!==x.proof.recipientHash||!await eventStillMatches(db,tx,x.template.event)||!await imageStillMatches(db,tx,x.template.imageBinding))return null;
  const seal=sealOwnerPilot({scope:x.scope,challengeId,proofDigest:x.proofDigest,ownerUid:x.ownerUid,issuedAtMs:x.proof.consumedAtMs,expiresAtMs:x.proof.expiresAtMs,template:x.template},current.recipient);
  if(seal.attemptId!==ref.id)return null;
  tx.update(ref,{seal,state:'claimed',updatedAt:stamp()});return {recipient:current.recipient,seal};
 });
 if(!claim)return readMarketingPilotAttempt(db,input,challengeId);
 // One optional registered header upload, reserved before bytes/provider work.
 const imageUpload=claim.seal.template.imageBinding?async(seal:PilotSeal):Promise<{kind:'ready';id:string}|{kind:'held'|'unknown'}>=>{
  const binding=seal.template.imageBinding!;
  const reserved=await db.runTransaction(async tx=>{
   const x=readAttempt(await tx.get(ref));if(!allow()||!x||x.state!=='claimed'||x.seal?.payloadDigest!==seal.payloadDigest||!await imageStillMatches(db,tx,binding)||!await eventStillMatches(db,tx,x.template.event))return false;
   const current=await readOwnerSignedChallengeCurrent(db,tx,{scope:input.scope,proof:x.proof,now:clock(),auth:input.auth,purpose});
   if(!current||current.recipient!==claim.recipient)return false;
   tx.update(ref,{state:'image_uploading',imageUploadStartedAtMs:clock(),updatedAt:stamp()});return true;
  });
  if(!reserved)return {kind:'held'};
  let image;try{image=await readBroadcastImage(db,binding.id,imageReader);if(broadcastImageDigest(image.binding)!==broadcastImageDigest(binding))return {kind:'held'};}catch{return {kind:'held'};}
  let uploaded;try{uploaded=await uploadProviderBroadcastImage(input.token,input.scope.phoneNumberId,image,fetcher);}catch{return {kind:'unknown'};}
  try{const recheck=await readBroadcastImage(db,binding.id,imageReader);if(broadcastImageDigest(recheck.binding)!==broadcastImageDigest(binding))return {kind:'held'};}catch{return {kind:'held'};}
  return {kind:'ready',id:uploaded.id};
 }:undefined;
 const result=await sendOwnerPilotCore(input.token,claim.seal,claim.recipient,clock,async (seal,providerImageId)=>db.runTransaction(async tx=>{
  const x=readAttempt(await tx.get(ref));if(!allow()||!x||x.state!==(seal.template.imageBinding?'image_uploading':'claimed')||x.seal?.payloadDigest!==seal.payloadDigest||x.seal?.attemptId!==seal.attemptId||x.proofDigest!==seal.proofDigest)return false;
  const now=clock(),current=await readOwnerSignedChallengeCurrent(db,tx,{scope:input.scope,proof:x.proof,now,auth:input.auth,purpose});
  if(!current||current.recipient!==claim.recipient||sha(current.recipient)!==x.proof.recipientHash||!await eventStillMatches(db,tx,x.template.event)||!await imageStillMatches(db,tx,x.template.imageBinding))return false;
  if(sealOwnerPilot({scope:x.scope,challengeId,proofDigest:x.proofDigest,ownerUid:x.ownerUid,issuedAtMs:x.proof.consumedAtMs,expiresAtMs:x.proof.expiresAtMs,template:x.template},current.recipient).payloadDigest!==seal.payloadDigest)return false;
  if(seal.template.imageBinding?!providerImageId||!/^\d{1,64}$/.test(providerImageId):providerImageId!==undefined)return false;
  tx.update(ref,{state:'message_started',messageStartedAtMs:now,wireDigest:wireSeal(seal,providerImageId),...(providerImageId?{providerImageId}:{}),updatedAt:stamp()});return true;
 }),fetcher,imageUpload);
 await db.runTransaction(async tx=>{const x=readAttempt(await tx.get(ref));if(!x||x.seal?.payloadDigest!==claim.seal.payloadDigest)return;
  if(x.state==='accepted'||x.deliveryStatus||x.state==='unknown'||x.state==='rejected'||x.state==='held')return;
  if(x.state==='image_uploading'){tx.update(ref,{state:result.kind==='unknown'?'image_upload_unknown':'held',updatedAt:stamp()});return;}
  if(x.state==='claimed'&&result.kind==='held'){tx.update(ref,{state:'held',updatedAt:stamp()});return;}
  if(x.state!=='message_started')return;
  // A durable message-start marker is never reset or re-dispatched.
  if(result.kind==='accepted')tx.update(ref,{state:'accepted',wamid:result.wamid,updatedAt:stamp()});
  else if(result.kind==='rejected')tx.update(ref,{state:'rejected',providerCode:result.code,updatedAt:stamp()});
  else tx.update(ref,{state:'unknown',updatedAt:stamp()});
 });
 return readMarketingPilotAttempt(db,input,challengeId);
}
export async function executeMarketingPilot(db:Firestore,input:Input,request:Parameters<typeof executeMarketingPilotCore>[2]){
 return executeMarketingPilotCore(db,input,request,Date.now,fetch,ownerMarketingPilotAvailable);
}
/** Reconcile only signed configured-line provider callbacks, using exact opaque,
 * scope, sealed recipient digest, WAMID, message-start marker. No reads from
 * customer lists. Replayed and out-of-order events never repeat a send. */
export async function captureMarketingPilotStatus(db:Firestore,tx:Transaction,accountId:unknown,line:string,status:any){
 const opaque=status?.biz_opaque_callback_data;if(typeof opaque!=='string'||!/^ww-mm-owner:[a-f0-9]{64}$/.test(opaque)||typeof accountId!=='string'||typeof status?.recipient_id!=='string'||typeof status?.timestamp!=='string'||!/^\d{10}$/.test(status.timestamp)||!['sent','delivered','read','failed'].includes(status.status))return false;
 const ref=db.doc(attemptPath(opaque.slice('ww-mm-owner:'.length))),x=readAttempt(await tx.get(ref));if(!x||!x.seal||x.seal.attemptId!==ref.id||x.seal.payloadDigest===undefined||x.seal.proofDigest!==x.proofDigest||x.wireDigest!==wireSeal(x.seal,x.providerImageId)||sha(status.recipient_id)!==x.proof.recipientHash||!['message_started','unknown','accepted'].includes(x.state)||!Number.isSafeInteger(x.messageStartedAtMs))return false;
 const matched=matchOwnerPilotCallback(x.seal,x.state as 'message_started'|'unknown'|'accepted',x.wamid??null,status.recipient_id,{accountId,phoneNumberId:line,recipient:status.recipient_id,opaque,wamid:status.id},x.messageStartedAtMs!,Number(status.timestamp)*1000);if(!matched)return false;
 const rank:Record<string,number>={sent:1,failed:2,delivered:3,read:4};
 if(x.wamid===matched&&rank[x.deliveryStatus??'']>=rank[status.status])return true;
 tx.update(ref,{state:'accepted',wamid:matched,deliveryStatus:status.status,...(status.status==='failed'&&Number.isSafeInteger(status.errors?.[0]?.code)?{providerCode:status.errors[0].code}:{}),updatedAt:stamp()});return true;
}
