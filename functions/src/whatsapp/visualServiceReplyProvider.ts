/** Sealed visual service attempt. No calls except via the injected transport
 * in tests or the one existing dispatcher after its independent release gate. */
import {createHash} from 'node:crypto';
import {buildVisualServicePayload,type Scope,type ChoiceProof} from './visualSignedReplyAdapter.js';
import type {VisualPlan} from './visualSignedSegmentPlan.js';
import {sendBoundedWhatsAppServicePayload} from './whatsappServiceTransport.js';
type Row=Record<string,any>;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const VISUAL_CALLBACK_PREFIX='ww-visual-v1:';
export type SealedVisualAttempt={jobId:string;attemptId:string;scope:Scope;waId:string;conversationId:string;workflowId:string;version:number;epoch:number;runId:string;nodeId:string;eventAtMs:number;controlRevision:number;payload:Row;choices:ChoiceProof[];step:VisualPlan;payloadDigest:string;sendPayloadDigest:string;wirePayload:Row};
/** The private attempt seal binds the exact reviewed payload, provider callback
 * token, scope and job. Visual buttons never pass the legacy CTWA allowlist. */
export function reviewedVisualAttempt(a:SealedVisualAttempt){
 try{
  if(!a||!hex(a.jobId)||!hex(a.attemptId)||!hex(a.payloadDigest)||!hex(a.sendPayloadDigest)||a.scope?.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(a.scope.phoneNumberId)||!a.step?.outbound||a.step.outbound.nodeId!==a.nodeId)return null;
  const step=a.step.outbound,button=step.action==='buttons';
  if(!button&&step.action!=='text'||!Array.isArray(step.buttons)||button&&(step.buttons.length<1||step.buttons.length>3)||!button&&step.buttons.length!==0)return null;
  const tokens=button?a.payload?.interactive?.action?.buttons?.map((x:Row)=>x.reply?.id):[];
  if(!Array.isArray(tokens)||tokens.some(x=>typeof x!=='string'||!/^vw1_[a-f0-9]{32}$/.test(x)))return null;
  let ix=0;const built=buildVisualServicePayload(a.waId,step.body,step.buttons,()=>tokens[ix++].slice(4));
  if(hash(built.payload)!==hash(a.payload)||hash(built.choices)!==hash(a.choices)||hash([built.payload,built.choices,a.step])!==a.payloadDigest)return null;
  const wire={...built.payload,biz_opaque_callback_data:VISUAL_CALLBACK_PREFIX+a.attemptId};
  if(hash(wire)!==hash(a.wirePayload)||hash(wire)!==a.sendPayloadDigest)return null;
  return wire;
 }catch{return null;}
}
export async function sendVisualReviewedServiceReply(line:string,a:SealedVisualAttempt,access:string,fetcher:typeof fetch=fetch){
 const wire=reviewedVisualAttempt(a);if(!wire||line!==a.scope.phoneNumberId)throw Error('Visual attempt seal unverified.');
 return sendBoundedWhatsAppServicePayload(line,a.waId,wire,access,fetcher);
}
