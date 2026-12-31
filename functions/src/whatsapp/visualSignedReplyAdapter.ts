/** Pure mode-2 adapter scratch. Not imported by a webhook or Cloud Function.
 * The existing linear outbox/worker will be the sole dispatcher. This module
 * cannot authorize a send, read/write Firestore, contact a provider or activate.
 * Callers must prove HMAC-authenticated first insert and reread private claims
 * and controls transactionally. A typed input alone is not proof of signature. */
import {createHash,randomBytes} from 'node:crypto';
export const VISUAL_ADAPTER_MODE='visual_graph_v1';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const numericId=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const wa=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const safe=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const literal=(v:unknown,max:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=max&&!/[\x00-\x08\x0b-\x1f\x7f]/.test(v)&&!v.includes('{{')&&!v.includes('}}');
export type Scope={accountId:string;phoneNumberId:string};
export type Identity={scope:Scope;workflowId:string;version:number;epoch:number;runId:string;nodeId:string;conversationId:string;waIdHash:string};
export type Choice={id:string;title:string};
export type ChoiceProof={choiceId:string;nonceHash:string};
export type WaitIdentity=Identity&{jobId:string;outboundWamid:string;acceptedAtMs:number;choices:ChoiceProof[]};
export type Cursor=Identity&{waiting:WaitIdentity;lastInboundId:string;lastInboundAtMs:number;startedAtMs:number;expiresAtMs:number;hops:number};
export type SignedIngress={scope:Scope;accountId:unknown;phoneNumberId:string;waId:string;wamid:string;messageId:string;conversationId:string;message:{from?:unknown;id?:unknown;timestamp?:unknown;type?:unknown;context?:{id?:unknown};interactive?:{type?:unknown;button_reply?:{id?:unknown;title?:unknown};nfm_reply?:{name?:unknown;response_json?:unknown}}};now:number};
const DAY=86400000,FRESH=300000;
const same=(a:Scope,b:Scope)=>!!a&&!!b&&a.accountId===b.accountId&&a.phoneNumberId===b.phoneNumberId;
const scopeOk=(v:Scope)=>v?.accountId==='1024692244044681'&&numericId(v.phoneNumberId);
const sameIdentity=(a:Identity,b:Identity)=>!!a&&!!b&&same(a.scope,b.scope)&&a.workflowId===b.workflowId&&a.version===b.version&&a.epoch===b.epoch&&a.runId===b.runId&&a.nodeId===b.nodeId&&a.conversationId===b.conversationId&&a.waIdHash===b.waIdHash;
/** Job key receives only reviewed private immutable IDs and a signed event digest. */
export function visualJobId(identity:Identity,eventId:string,ordinal:number){
 if(!scopeOk(identity.scope)||!id(identity.workflowId)||!safe(identity.version)||!safe(identity.epoch)||!hex(identity.runId)||!id(identity.nodeId)||!hex(identity.conversationId)||!hex(identity.waIdHash)||!hex(eventId)||!Number.isInteger(ordinal)||ordinal<1||ordinal>32)throw Error('Invalid visual job identity.');
 return hash(JSON.stringify([VISUAL_ADAPTER_MODE,identity.scope.accountId,identity.scope.phoneNumberId,identity.workflowId,identity.version,identity.epoch,identity.runId,identity.nodeId,identity.conversationId,identity.waIdHash,eventId,ordinal]));
}
/** Build only reviewed literal text or 1–3 reply buttons. Never pass this through
 * legacy CTWA arbitrary-id validation. The shared HTTP response verifier must
 * remain separate from both legacy and visual payload allowlists. */
export function buildVisualServicePayload(recipient:string,body:string,buttons:Choice[]=[],nonce:()=>string=()=>randomBytes(16).toString('hex')){
 if(!wa(recipient)||!literal(body,1024)||!Array.isArray(buttons)||buttons.length>3||buttons.some(b=>!id(b?.id)||!literal(b?.title,20)||/[\r\n\t]/.test(b.title))||new Set(buttons.map(b=>b.id)).size!==buttons.length||new Set(buttons.map(b=>b.title.trim().toLowerCase())).size!==buttons.length)throw Error('Unsupported visual service payload.');
 const base={messaging_product:'whatsapp',recipient_type:'individual',to:recipient};
 if(!buttons.length)return {payload:{...base,type:'text',text:{body,preview_url:false}},choices:[] as ChoiceProof[]};
 const choices:ChoiceProof[]=[],ports=new Set<string>();
 const replies=buttons.map(b=>{
  const n=nonce();if(typeof n!=='string'||!/^[a-f0-9]{32}$/.test(n)||ports.has(n))throw Error('Invalid or duplicate reply nonce.');ports.add(n);
  const token='vw1_'+n;choices.push({choiceId:b.id,nonceHash:hash(token)});return {type:'reply',reply:{id:token,title:b.title}};
 });
 return {payload:{...base,type:'interactive',interactive:{type:'button',body:{text:body},action:{buttons:replies}}},choices};
}
const validChoices=(choices:ChoiceProof[])=>Array.isArray(choices)&&choices.length>=1&&choices.length<=3&&choices.every(c=>id(c?.choiceId)&&hex(c?.nonceHash))&&new Set(choices.map(c=>c.choiceId)).size===choices.length&&new Set(choices.map(c=>c.nonceHash)).size===choices.length;
/** Pure context check only. Caller must read the binding by exact line+WAMID
 * hash and stored outbound chat message by that same hash, confirm send_accepted,
 * and atomically claim the inbound event and consume the cursor wait state.
 * A callback never supplies a node or choice id directly; visible title ignored. */
export function resolveVisualReply(i:SignedIngress,cursor:Cursor,binding:WaitIdentity,expected:Identity){
 if(!i||!cursor||!binding||!expected||!scopeOk(i.scope)||!scopeOk(expected.scope)||!same(i.scope,expected.scope)||i.accountId!==i.scope.accountId||i.phoneNumberId!==i.scope.phoneNumberId||
 !wa(i.waId)||!wamid(i.wamid)||i.message?.id!==i.wamid||i.message?.from!==i.waId||i.conversationId!==hash(i.phoneNumberId+':'+i.waId)||i.messageId!==hash(i.phoneNumberId+':'+i.wamid)||i.messageId===cursor.lastInboundId||
 !id(expected.workflowId)||!safe(expected.version)||!safe(expected.epoch)||!hex(expected.runId)||!id(expected.nodeId)||!hex(expected.conversationId)||!hex(expected.waIdHash)||!sameIdentity(cursor,expected)||!sameIdentity(binding,expected)||!sameIdentity(cursor.waiting,expected)||expected.waIdHash!==hash(i.waId)||expected.conversationId!==i.conversationId||
 !hex(binding.jobId)||binding.jobId!==cursor.waiting.jobId||!wamid(binding.outboundWamid)||binding.outboundWamid!==cursor.waiting.outboundWamid||binding.acceptedAtMs!==cursor.waiting.acceptedAtMs||
 !validChoices(binding.choices)||!validChoices(cursor.waiting.choices)||JSON.stringify(binding.choices)!==JSON.stringify(cursor.waiting.choices)||
 !safe(i.now)||!safe(cursor.startedAtMs)||!safe(cursor.expiresAtMs)||cursor.expiresAtMs>cursor.startedAtMs+DAY||i.now>=cursor.expiresAtMs||
 !safe(cursor.lastInboundAtMs)||cursor.lastInboundAtMs<cursor.startedAtMs||!hex(cursor.lastInboundId)||!safe(binding.acceptedAtMs)||binding.acceptedAtMs<cursor.lastInboundAtMs||
 !Number.isInteger(cursor.hops)||cursor.hops<1||cursor.hops>=32||typeof i.message.timestamp!=='string'||!/^\d{10}$/.test(i.message.timestamp))return null;
 const eventAtMs=Number(i.message.timestamp)*1000;
 if(eventAtMs<=cursor.lastInboundAtMs||eventAtMs>i.now||i.now-eventAtMs>FRESH||eventAtMs<Math.floor(binding.acceptedAtMs/1000)*1000||
 i.message.type!=='interactive'||i.message.interactive?.type!=='button_reply'||i.message.context?.id!==binding.outboundWamid)return null;
 const token=i.message.interactive.button_reply?.id;
 if(typeof token!=='string'||!/^vw1_[a-f0-9]{32}$/.test(token))return null;
 const chosen=binding.choices.find(c=>c.nonceHash===hash(token));
 return chosen?{choiceId:chosen.choiceId,sourceHandle:'button:'+chosen.choiceId,eventAtMs,eventId:i.messageId,executionEnabled:false as const}:null;
}
/** Enforce same fixed bounds once for each immutable planned segment and
 * again before reserve. Segment selection remains in the reviewed worker. */
export function visualBudgetAllows(input:{sessionHops:number;segmentHops:number;outboundCount:number;startedAtMs:number;expiresAtMs:number;now:number}){
 return !!input&&Number.isInteger(input.sessionHops)&&input.sessionHops>=0&&Number.isInteger(input.segmentHops)&&input.segmentHops>=1&&input.segmentHops<=8&&input.sessionHops+input.segmentHops<=32&&Number.isInteger(input.outboundCount)&&input.outboundCount>=0&&input.outboundCount<=1&&safe(input.startedAtMs)&&safe(input.expiresAtMs)&&safe(input.now)&&input.startedAtMs<=input.now&&input.now<input.expiresAtMs&&input.expiresAtMs<=input.startedAtMs+DAY;
}
