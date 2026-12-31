import {NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED,newYearModeReleased} from './newYearMarketingProvider.js';
import {newYearOfferRecipientKeys} from './newYearOfferRecipientLock.js';
/** Private Firestore campaign repository. No callable accepts recipient lists,
 * consent booleans or mobile values. Only trusted snapshot builders may stage.
 * Both runtime and writes remain OFF until separately reviewed/activated. */
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
import {BROADCAST_CAMPAIGN_WRITES_ENABLED,BROADCAST_RUNTIME_ENABLED,BROADCAST_SEND_TTL_MS,BROADCAST_SEND_BATCH,BROADCAST_MAX_RECIPIENTS,canApproveCampaign,digestBroadcastRecipients,beginBroadcastAttempt,applyBroadcastHttpOutcome,applySignedBroadcastStatus,newYearBroadcastAttemptSeal,newYearSampleInvitationId,broadcastResultCounts,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const campaignPath=(id:string)=>'whatsappBroadcastCampaigns/'+id;
const owner=(d:any)=>d?.status==='active'&&['owner','super_admin'].includes(d.role);
async function assertOwner(db:Firestore,uid:string){if(!owner((await db.doc('users/'+uid).get()).data()))throw Error('Owner authorization required');}
const safeCampaign=(c:Campaign)=>({id:c.id,state:c.state,templateName:c.templateName,...(c.transport==='marketing_messages'?{transport:c.transport}:{}),...(['exhibition_marketing_v2','customer_marketing_v2'].includes(c.audienceKind??'')?{audienceKind:c.audienceKind,newYearMode:c.newYearMode}:{}),count:c.count,createdAt:c.createdAt,expiresAt:c.expiresAt,sendUntil:c.sendUntil??null});
export async function stageVerifiedBroadcast(db:Firestore,uid:string,c:Campaign,rows:RecipientRecord[]){
 if(!BROADCAST_CAMPAIGN_WRITES_ENABLED)return {state:'release_disabled'};
 await assertOwner(db,uid);
 if(c.createdBy!==uid||c.state!=='staging'||rows.length!==c.count||rows.length>BROADCAST_MAX_RECIPIENTS||digestBroadcastRecipients(rows)!==c.rosterDigest||rows.some(r=>r.state!=='queued'||r.attemptId))throw Error('Snapshot mismatch');
 const ref=db.doc(campaignPath(c.id));
 await db.runTransaction(async tx=>{const [actor,old]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);if(!owner(actor.data()))throw Error('Owner authorization required');if(old.exists){const v=old.data() as Campaign;if(v.rosterDigest!==c.rosterDigest||v.manifestDigest!==c.manifestDigest||v.templateDigest!==c.templateDigest||v.createdBy!==uid||v.state!=='staging')throw Error('Campaign already exists');return;}tx.create(ref,c);});
 // Staged header cannot send. Immutable recipient chunks can be resumed safely
 // after a crash; the terminal seal checks the complete exact roster digest.
 for(let i=0;i<rows.length;i+=100){
  const chunk=rows.slice(i,i+100);
  await db.runTransaction(async tx=>{const [actor,header,...prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),...chunk.map(r=>tx.get(ref.collection('recipients').doc(r.recipientId)))]);if(!owner(actor.data())||header.get('state')!=='staging'||header.get('rosterDigest')!==c.rosterDigest)throw Error('Campaign staging changed');for(let j=0;j<chunk.length;j++){const r=chunk[j];if(prior[j].exists){if(digestBroadcastRecipients([prior[j].data() as RecipientRecord])!==digestBroadcastRecipients([r])||prior[j].get('state')!=='queued')throw Error('Recipient changed');}else tx.create(prior[j].ref,r);}});
 }
 await db.runTransaction(async tx=>{const [actor,header,list]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('recipients').limit(BROADCAST_MAX_RECIPIENTS+1))]);if(!owner(actor.data())||header.get('state')!=='staging'||list.size!==c.count||digestBroadcastRecipients(list.docs.map(d=>d.data() as RecipientRecord))!==c.rosterDigest)throw Error('Incomplete snapshot');tx.update(ref,{state:'review',sealedAt:FieldValue.serverTimestamp()});});
 return {...safeCampaign(c),state:'review'};
}
/** Fresh manifest, roster and approved template verification is obtained from
 * a server-only reader under this transaction, never supplied by the browser. */
export async function approveVerifiedBroadcast(db:Firestore,uid:string,id:string,confirmed:boolean,readFresh:(tx:Transaction)=>Promise<{rosterDigest:string;manifestDigest:string;templateDigest:string}>,now=Date.now()){
 if(!BROADCAST_CAMPAIGN_WRITES_ENABLED)return {state:'release_disabled'};
 if(!hex(id))throw Error('Invalid campaign');
 const ref=db.doc(campaignPath(id));return db.runTransaction(async tx=>{const [actor,header,list,fresh]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('recipients').limit(BROADCAST_MAX_RECIPIENTS+1)),readFresh(tx)]);
  if(!owner(actor.data())||!header.exists||!canApproveCampaign(header.data() as Campaign,list.docs.map(d=>d.data() as RecipientRecord),fresh,uid,now,confirmed))throw Error('Campaign review expired or changed');tx.update(ref,{state:'approved',approvedBy:uid,approvedAt:FieldValue.serverTimestamp(),approvedAtMs:now,sendUntil:now+BROADCAST_SEND_TTL_MS});return {state:'approved',id};});
}
export async function readBroadcastResults(db:Firestore,uid:string,id:string){
 if(!hex(id))throw Error('Invalid campaign');await assertOwner(db,uid);const ref=db.doc(campaignPath(id));
 const result=await db.runTransaction(async tx=>{const [actor,head,rows]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('recipients').limit(BROADCAST_MAX_RECIPIENTS+1))]);if(!owner(actor.data())||!head.exists||rows.size>BROADCAST_MAX_RECIPIENTS)throw Error('Results unavailable');
  const c=head.data() as Campaign,r=rows.docs.map(d=>d.data() as RecipientRecord);
  // Owner results show failure record IDs and masked phone suffix only; no raw
  // numbers or consent objects leaked into the browser.
  return {...safeCampaign(c),ownerCanResume:BROADCAST_RUNTIME_ENABLED&&(c.audienceKind==='customer_marketing_v2'?NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED:c.audienceKind==='exhibition_marketing_v2'?newYearModeReleased(c.newYearMode):true)&&c.createdBy===uid&&head.get('approvedBy')===uid&&c.state==='approved',counts:broadcastResultCounts(r),failures:r.filter(x=>['failed','undeliverable','invalid_number','confirmed_no_account','uncertain','held'].includes(x.state)).slice(0,100).map(x=>({recipientId:x.recipientId,mobileSuffix:x.mobile.slice(-4),state:x.state,eventLabel:x.eventLabel,errorCode:x.errorCode??null})),failureListTruncated:r.filter(x=>['failed','undeliverable','invalid_number','confirmed_no_account','uncertain','held'].includes(x.state)).length>100};
 },{readOnly:true});await assertOwner(db,uid);return result;
}
type PermissionCheck=(tx:Transaction,c:Campaign,r:RecipientRecord)=>Promise<boolean>;
type ProviderSend=(c:Campaign,r:RecipientRecord)=>Promise<Parameters<typeof applyBroadcastHttpOutcome>[1]>;
/** Bounded worker, not registered. Claim+attempt receipt transaction precedes
 * single provider POST; never retries sending/uncertain on process crash. */
export async function runBroadcastBatch(db:Firestore,campaignId:string,reverify:PermissionCheck,send:ProviderSend,now=Date.now(),reusablePrior?: (db:Firestore,tx:Transaction,c:Campaign,r:RecipientRecord)=>Promise<boolean>){
 if(!BROADCAST_RUNTIME_ENABLED)return {state:'release_disabled',attempted:0};
 return runBroadcastBatchCore(db,campaignId,reverify,send,now,reusablePrior);
}
async function runBroadcastBatchCore(db:Firestore,campaignId:string,reverify:PermissionCheck,send:ProviderSend,now=Date.now(),reusablePrior?: (db:Firestore,tx:Transaction,c:Campaign,r:RecipientRecord)=>Promise<boolean>){
 if(!hex(campaignId))throw Error('Invalid campaign');const ref=db.doc(campaignPath(campaignId));
 const pending=await ref.collection('recipients').where('state','==','queued').limit(BROADCAST_SEND_BATCH).get();let attempted=0;
 for(const candidate of pending.docs){
  const claim=await db.runTransaction(async tx=>{const [head,rec]=await Promise.all([tx.get(ref),tx.get(candidate.ref)]);if(!head.exists||!rec.exists)return null;const c=head.data() as Campaign,r=rec.data() as RecipientRecord;const actor=await tx.get(db.doc('users/'+c.createdBy));const valid=owner(actor.data())&&await reverify(tx,c,r);const next=beginBroadcastAttempt(c,r,valid,Date.now());if(!next)return null;if(next.state==='held'){tx.update(rec.ref,{state:'held'});return null;}if(!next.attemptId)throw Error('No attempt identity');if(c.audienceKind==='list_marketing_v1'||c.audienceKind==='exhibition_marketing_v2'||c.audienceKind==='customer_marketing_v2'){const isCustomer=c.audienceKind==='customer_marketing_v2',isNewYear=c.audienceKind==='exhibition_marketing_v2'||isCustomer;if((isNewYear?(r.listBinding||c.transport!=='marketing_messages'||!c.newYearOffer||(isCustomer?(!r.customerOfferBinding||r.newYearBinding||c.templateName!=='new_year_2027_customer_offer'||c.newYearMode!=='all'):(!r.newYearBinding||r.customerOfferBinding||c.templateName!=='new_year_2027_exhibition_offer'))):(!r.listBinding||r.newYearBinding||r.customerOfferBinding))||!reusablePrior||!await reusablePrior(db,tx,c,r)){tx.update(rec.ref,{state:'held'});return null;}const guard=db.doc('whatsappReusableMarketingDeliveryGuards/'+hash(c.phoneNumberId+':'+r.recipientHash));if(isNewYear){if(!newYearBroadcastAttemptSeal(c,next)){tx.update(rec.ref,{state:'held'});return null;}const [common,exhibitionOnce,customerOnce]=newYearOfferRecipientKeys(c.phoneNumberId,r.recipientHash).map(key=>db.doc('whatsappBroadcastInvitationAttempts/'+key)),invocation=isCustomer?customerOnce:exhibitionOnce,other=isCustomer?exhibitionOnce:customerOnce;const sample=c.newYearMode==='sample'?db.doc('whatsappBroadcastInvitationAttempts/'+newYearSampleInvitationId(c.phoneNumberId)):null;
 const [shared,once,otherOnce,sampleOnce]=await Promise.all([tx.get(common),tx.get(invocation),tx.get(other),sample?tx.get(sample):Promise.resolve(null)]);if(shared.exists||once.exists||otherOnce.exists||sampleOnce?.exists){tx.update(rec.ref,{state:'held'});return null;}const invitationReceipt={campaignId,recipientId:r.recipientId,attemptId:next.attemptId,createdAt:FieldValue.serverTimestamp()};tx.create(common,{...invitationReceipt,offerId:'new_year_2027',phoneNumberId:c.phoneNumberId,recipientHash:r.recipientHash});tx.create(invocation,invitationReceipt);if(sample)tx.create(sample,invitationReceipt);}tx.set(guard,{campaignId,recipientId:r.recipientId,attemptId:next.attemptId,createdAt:FieldValue.serverTimestamp()});}else{if(r.listBinding||r.newYearBinding||r.customerOfferBinding){tx.update(rec.ref,{state:'held'});return null;}const invitation=db.doc('whatsappBroadcastInvitationAttempts/'+hash(c.phoneNumberId+':'+c.templateName+':'+c.language+':'+r.recipientHash));const once=await tx.get(invitation);if(once.exists){tx.update(rec.ref,{state:'held'});return null;}tx.create(invitation,{campaignId,recipientId:r.recipientId,attemptId:next.attemptId,createdAt:FieldValue.serverTimestamp()});}tx.create(db.doc('whatsappBroadcastAttempts/'+next.attemptId),{campaignId,recipientId:r.recipientId,recipientHash:r.recipientHash,accountId:c.accountId,phoneNumberId:c.phoneNumberId,...(c.transport==='marketing_messages'?{transport:c.transport}:{}),...(['exhibition_marketing_v2','customer_marketing_v2'].includes(c.audienceKind??'')?{newYearOfferDigest:c.newYearOffer!.offerDigest,recipientSeal:digestBroadcastRecipients([r]),attemptSeal:newYearBroadcastAttemptSeal(c,next)}:{}),createdAt:FieldValue.serverTimestamp()});tx.update(rec.ref,{state:'sending',attemptId:next.attemptId});return {c,r:next};});
  if(!claim)continue;attempted++;let outcome:Parameters<typeof applyBroadcastHttpOutcome>[1];try{outcome=await send(claim.c,claim.r);}catch{outcome={kind:'uncertain'};}
  await db.runTransaction(async tx=>{const rec=await tx.get(candidate.ref);if(!rec.exists||rec.get('attemptId')!==claim.r.attemptId)return;const r=rec.data() as RecipientRecord;if(['exhibition_marketing_v2','customer_marketing_v2'].includes(claim.c.audienceKind??'')){const [head,receipt]=await Promise.all([tx.get(ref),tx.get(db.doc('whatsappBroadcastAttempts/'+r.attemptId))]);const seal=newYearBroadcastAttemptSeal(head.data() as Campaign,r);if(!seal||receipt.get('attemptSeal')!==seal||receipt.get('recipientSeal')!==digestBroadcastRecipients([r])){if(r.state==='sending')tx.update(rec.ref,{state:'uncertain'});return;}}const updated=applyBroadcastHttpOutcome(r,outcome);if(updated===r)return;if(updated.providerMessageId){const link=db.doc('whatsappBroadcastProviderMessages/'+hash(claim.c.phoneNumberId+':'+updated.providerMessageId));const existing=await tx.get(link);if(existing.exists&&existing.get('attemptId')!==r.attemptId)throw Error('Provider message already mapped');if(!existing.exists)tx.create(link,{attemptId:r.attemptId});}tx.update(rec.ref,updated);});
 }
 return {state:'processed',attempted};
}
/** Intended solely for existing authenticated/signed webhook entry. Register
 * only after protected release; no direct client endpoint. */
export async function captureBroadcastProviderStatus(db:Firestore,tx:Transaction,account:string,line:string,status:Record<string,unknown>,now=Date.now()){
 if(!BROADCAST_RUNTIME_ENABLED)return false;
 return captureBroadcastProviderStatusCore(db,tx,account,line,status,now);
}
async function captureBroadcastProviderStatusCore(db:Firestore,tx:Transaction,account:string,line:string,status:Record<string,unknown>,now=Date.now()){
 const msg=status.id,opaque=status.biz_opaque_callback_data;
 if(typeof msg!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(msg))return false;
 const link=db.doc('whatsappBroadcastProviderMessages/'+hash(line+':'+msg)),map=await tx.get(link);let attemptId=map.get('attemptId');
 if(typeof opaque==='string'&&/^ww-broadcast:[a-f0-9]{64}$/.test(opaque)){const candidate=opaque.slice(13);if(attemptId&&attemptId!==candidate)return false;attemptId=candidate;}
 if(!hex(attemptId))return false;
 const receipt=await tx.get(db.doc('whatsappBroadcastAttempts/'+attemptId)),a=receipt.data();if(!a||!hex(a.campaignId)||!hex(a.recipientId)||a.accountId!==account||a.phoneNumberId!==line)return false;
 const ref=db.doc(campaignPath(a.campaignId)),[head,row]=await Promise.all([tx.get(ref),tx.get(ref.collection('recipients').doc(a.recipientId))]);if(!head.exists||!row.exists||row.get('attemptId')!==attemptId||row.get('recipientHash')!==a.recipientHash||head.get('transport')!==a.transport)return false;
 if(['exhibition_marketing_v2','customer_marketing_v2'].includes(head.get('audienceKind'))&&(a.newYearOfferDigest!==head.get('newYearOffer.offerDigest')||a.recipientSeal!==digestBroadcastRecipients([row.data() as RecipientRecord])||!a.attemptSeal||a.attemptSeal!==newYearBroadcastAttemptSeal(head.data() as Campaign,row.data() as RecipientRecord)))return false;
 const r=row.data() as RecipientRecord,updated=applySignedBroadcastStatus(head.data() as Campaign,r,line,account,status,now);if(updated===r)return false;
 if(!map.exists)tx.create(link,{attemptId});tx.update(row.ref,updated);return true;
}
