/** Read-only recovery of current MM owner verification after a page reload.
 * No nonce recovery, challenge issuance, provider call, state mutation, or send. */
import {createHash} from 'node:crypto';
import {Timestamp,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {currentPrivateOwnerAuth,type PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
import {readMarketingPilotAttempt,ownerMarketingPilotAvailable} from './marketingMessagesOwnerPilotRepository.js';
import type {PilotScope} from './marketingMessagesOwnerPilot.js';
const purpose='marketing_messages_pilot',TTL=300000;
const sha=(v:string)=>createHash('sha256').update(v).digest('hex'),hash=(x:unknown)=>sha(JSON.stringify(x));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const absent=(v:unknown)=>v===undefined||v===null||typeof v==='string'&&!v.trim();
const mobile=(x:unknown)=>{if(typeof x!=='string'||!/^[+0-9 ()-]+$/.test(x.trim()))return '';let p=x.replace(/\D/g,'');if(p.length===12&&p.startsWith('91'))p=p.slice(2);if(p.length===11&&p.startsWith('0'))p=p.slice(1);return /^[6-9]\d{9}$/.test(p)?'91'+p:'';};
const unavailable=()=>new HttpsError('failed-precondition','Unique current Super Admin phone and Authentication required.');
type Input={scope:PilotScope;actorUid:string;auth:PrivateOwnerAuthReader;token:string};
export async function resumeMarketingPilot(db:Firestore,input:Input,now:number){
 if(!ownerMarketingPilotAvailable())return {state:'release_disabled',sendEnabled:false};
 const {scope,actorUid,auth}=input;
 if(scope?.accountId!=='1024692244044681'||!(/^[1-9]\d{0,31}$/.test(scope.phoneNumberId))||!/^[A-Za-z0-9_-]{1,128}$/.test(actorUid)||!positive(now))throw unavailable();
 // Deliberately use the same exact private line-slot key and owner revision as
 // ownerSignedChallenge. Its issue/consume/webhook code is unchanged.
 const recovered=await db.runTransaction(async tx=>{
  const [user,staff,slot]=await Promise.all([tx.get(db.doc('users/'+actorUid)),tx.get(db.collection('users').select('phone','mobile','role','status').limit(1001)),tx.get(db.doc('whatsappOwnerSignedChallengeSlots/'+hash(['owner-signed-challenge-v1',scope.accountId,scope.phoneNumberId])))]);
  const p=user.data();if(p?.status!=='active'||p.role!=='super_admin')throw new HttpsError('permission-denied','Current active Super Admin required.');
  const recipient=mobile(absent(p.phone)?p.mobile:p.phone);
  if(!recipient||!absent(p.mobile)&&mobile(p.mobile)!==recipient||staff.size>1000||staff.docs.some(d=>d.id!==actorUid&&[mobile(d.get('phone')),mobile(d.get('mobile'))].includes(recipient))||!await currentPrivateOwnerAuth(auth,actorUid,recipient)||!user.updateTime)throw unavailable();
  const s=slot.data();if(!s)return {state:'not_started'};
  if(s.schema!==1||s.scope?.accountId!==scope.accountId||s.scope?.phoneNumberId!==scope.phoneNumberId||!positive(s.expiresAtMs))return {state:'verification_unavailable'};
  if(s.purpose!==purpose||s.ownerUid!==actorUid)return {state:s.expiresAtMs>now?'another_test_pending':'not_started'};
  const rev=sha(user.id+':'+user.updateTime.seconds+':'+user.updateTime.nanoseconds);
  if(s.ownerRevision!==rev||s.recipient!==recipient||s.recipientHash!==sha(recipient)||s.conversationId!==sha(scope.phoneNumberId+':'+recipient)||!hex(s.challengeId)||!positive(s.issuedAtMs)||s.issuedAtMs>now||!hex(s.nonceHash))return {state:'verification_unavailable'};
  const view={challengeId:s.challengeId,ownerPhoneLast4:recipient.slice(-4),expiresAtMs:s.expiresAtMs};
  if(s.state==='consumed')return {...view,state:'consumed'};
  if(!['issued','captured','held'].includes(s.state)||s.expiresAtMs!==s.issuedAtMs+TTL)return {state:'verification_unavailable'};
  if(s.expiresAtMs<=now)return {...view,state:'expired'};
  if(s.state==='held')return {...view,state:'held'};
  if(s.state==='captured'){
   if(!hex(s.sourceMessageId)||!positive(s.sourceAtMs)||s.sourceAtMs<=s.issuedAtMs||s.sourceAtMs>now)return {...view,state:'held'};
   const source=await tx.get(db.doc('whatsappConversations/'+s.conversationId+'/messages/'+s.sourceMessageId)),m=source.data();
   if(!m||m.ownerSignedChallengeId!==s.challengeId||m.direction!=='inbound'||m.type!=='text'||m.phoneNumberId!==scope.phoneNumberId||m.waId!==recipient||typeof m.wamid!=='string'||sha(scope.phoneNumberId+':'+m.wamid)!==source.id||!(m.messageAt instanceof Timestamp)||m.messageAt.toMillis()!==s.sourceAtMs||typeof m.content?.text!=='string'||sha(m.content.text)!==s.nonceHash)return {...view,state:'held'};
  }
  return {...view,state:s.state as 'issued'|'captured'};
 });
 if(recovered.state==='consumed'&&'challengeId'in recovered&&recovered.challengeId){
  const attempt=await readMarketingPilotAttempt(db,input,recovered.challengeId);
  return {...recovered,attempt:attempt.state==='not_started'?{state:'verification_held'}:attempt};
 }
 return recovered;
}
