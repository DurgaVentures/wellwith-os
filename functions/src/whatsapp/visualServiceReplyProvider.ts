/** Sealed visual service attempt. No calls except via the injected transport
 * in tests or the one existing dispatcher after its independent release gate. */
import {buildAddressFlowMessage,type AddressFlowAsset} from './visualAddressForm.js';
import {createHash} from 'node:crypto';
import {buildVisualServicePayload,type Scope,type ChoiceProof} from './visualSignedReplyAdapter.js';
import {workflowVideoDigest,type WorkflowVideoBinding} from './visualWorkflowVideoAsset.js';
import type {VisualPlan} from './visualSignedSegmentPlan.js';
import {sendBoundedWhatsAppServicePayload} from './whatsappServiceTransport.js';
type Row=Record<string,any>;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const VISUAL_CALLBACK_PREFIX='ww-visual-v1:';
export type SealedVisualAttempt={jobId:string;attemptId:string;scope:Scope;waId:string;conversationId:string;workflowId:string;version:number;epoch:number;runId:string;nodeId:string;eventAtMs:number;controlRevision:number;payload:Row;choices:ChoiceProof[];step:VisualPlan;payloadDigest:string;sendPayloadDigest:string;wirePayload:Row;providerMediaId?:string;runtimeDigest?:string;addressProof?:{tokenHash:string;flowId:string;schemaDigest:string;configDigest:string}};
/** The private attempt seal binds the exact reviewed payload, provider callback
 * token, scope and job. Visual buttons never pass the legacy CTWA allowlist. */
export function visualPayloadDigest(payload:unknown,choices:ChoiceProof[],step:VisualPlan,addressProof?:SealedVisualAttempt['addressProof']){return hash(addressProof?[payload,choices,step,addressProof]:[payload,choices,step]);}
export function buildReviewedVisualStepPayload(recipient:string,step:NonNullable<VisualPlan['outbound']>,nonce?:()=>string){
 if(step.action==='address'){if(!step.addressBinding||!step.addressConfig||step.buttons.length||step.videoBinding)return null;const built=buildAddressFlowMessage(step.addressConfig,step.addressBinding,recipient,nonce);return built?{payload:built.payload,choices:[] as ChoiceProof[],addressProof:built.proof}:null;}
 if(step.addressBinding||step.addressConfig)return null;return {...buildVisualServicePayload(recipient,step.body,step.buttons,nonce),addressProof:undefined};
}
export function reviewedVisualBase(a:Omit<SealedVisualAttempt,'sendPayloadDigest'|'wirePayload'>){
 try{
  if(!a||!hex(a.jobId)||!hex(a.attemptId)||!hex(a.payloadDigest)||a.scope?.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(a.scope.phoneNumberId)||!a.step?.outbound||a.step.outbound.nodeId!==a.nodeId)return null;
  const step=a.step.outbound,button=step.action==='buttons',address=step.action==='address';
  if(address){const token=a.payload?.interactive?.action?.parameters?.flow_token;if(typeof token!=='string'||!/^vaf1_[a-f0-9]{48}$/.test(token)||!hex(a.runtimeDigest)||!a.addressProof||step.addressBinding?.accountId!==a.scope.accountId)return null;const built=buildReviewedVisualStepPayload(a.waId,step,()=>token.slice(5));if(!built||hash(built.payload)!==hash(a.payload)||hash(built.choices)!==hash(a.choices)||hash(built.addressProof)!==hash(a.addressProof)||visualPayloadDigest(built.payload,built.choices,a.step,built.addressProof)!==a.payloadDigest)return null;return built.payload;}
  if(a.addressProof!==undefined||step.addressBinding||step.addressConfig)return null;
  if(!button&&step.action!=='text'||!Array.isArray(step.buttons)||button&&(step.buttons.length<1||step.buttons.length>3)||!button&&step.buttons.length!==0)return null;
  const tokens=button?a.payload?.interactive?.action?.buttons?.map((x:Row)=>x.reply?.id):[];
  if(!Array.isArray(tokens)||tokens.some(x=>typeof x!=='string'||!/^vw1_[a-f0-9]{32}$/.test(x)))return null;
  let ix=0;const built=buildVisualServicePayload(a.waId,step.body,step.buttons,()=>tokens[ix++].slice(4));
  if(hash(built.payload)!==hash(a.payload)||hash(built.choices)!==hash(a.choices)||hash([built.payload,built.choices,a.step])!==a.payloadDigest)return null;
  if(a.runtimeDigest!==undefined&&!hex(a.runtimeDigest))return null;
  if(step.videoBinding){if(!button||!hex(a.runtimeDigest)||step.videoBinding.scope.accountId!==a.scope.accountId||step.videoBinding.scope.phoneNumberId!==a.scope.phoneNumberId)return null;workflowVideoDigest(step.videoBinding);}return built.payload;
 }catch{return null;}
}
/** Media ID is accepted only from an already-claimed provider upload receipt, never authoring input. */
export function reviewedVisualWire(a:Omit<SealedVisualAttempt,'sendPayloadDigest'|'wirePayload'>){
 const base=reviewedVisualBase(a);if(!base)return null;const v=a.step.outbound?.videoBinding;
 if(v&&(!a.providerMediaId||!/^[1-9]\d{0,31}$/.test(a.providerMediaId))||!v&&a.providerMediaId!==undefined)return null;
 return {...base,...(v?{interactive:{...(base as Row).interactive,header:{type:'video',video:{id:a.providerMediaId}}}}:{}),biz_opaque_callback_data:VISUAL_CALLBACK_PREFIX+a.attemptId};
}
export function reviewedVisualAttempt(a:SealedVisualAttempt){
 const wire=reviewedVisualWire(a);return wire&&hex(a.sendPayloadDigest)&&hash(wire)===hash(a.wirePayload)&&hash(wire)===a.sendPayloadDigest?wire:null;
}
export type SealedVisualMediaReservation=Omit<SealedVisualAttempt,'sendPayloadDigest'|'wirePayload'|'providerMediaId'>&{mediaBinding:WorkflowVideoBinding;mediaBindingDigest:string};
export async function sendVisualReviewedServiceReply(line:string,a:SealedVisualAttempt,access:string,fetcher:typeof fetch=fetch){
 const wire=reviewedVisualAttempt(a);if(!wire||line!==a.scope.phoneNumberId)throw Error('Visual attempt seal unverified.');
 return sendBoundedWhatsAppServicePayload(line,a.waId,wire,access,fetcher);
}
