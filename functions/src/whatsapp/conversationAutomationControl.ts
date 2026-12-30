import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const line=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(s);
const safe=(s:unknown):s is number=>typeof s==='number'&&Number.isSafeInteger(s)&&s>=0;
const millis=(x:unknown)=>x instanceof Timestamp?Math.floor(x.toMillis()):null;
export type AutomationControl={revision:number;mode:'running'|'paused'|'stopped'|'invalid';changedAtMs:number;stoppedAtMs:number|null};
export const controlPath=(conversationId:string)=>'whatsappConversationAutomationControls/'+conversationId;
export function parseAutomationControl(row:FirebaseFirestore.DocumentData|undefined):AutomationControl {
 if(row===undefined)return {revision:0,mode:'running',changedAtMs:0,stoppedAtMs:null};
 const changed=millis(row.changedAt),stopped=row.stoppedAt===null?null:millis(row.stoppedAt);
 if(row.schema!==1||!safe(row.revision)||row.revision<1||!['running','paused','stopped'].includes(row.mode)||!safe(changed)||changed===0||row.stoppedAt!==null&&(!safe(stopped)||stopped>changed)||row.mode==='stopped'&&stopped!==changed)return {revision:-1,mode:'invalid',changedAtMs:0,stoppedAtMs:null};
 return {revision:row.revision,mode:row.mode,changedAtMs:changed,stoppedAtMs:stopped};
}
export async function readAutomationControl(db:Firestore,tx:Transaction,conversationId:string) {
 if(!hex(conversationId))return parseAutomationControl({});
 return parseAutomationControl((await tx.get(db.doc(controlPath(conversationId)))).data());
}
/** A paused/stopped/invalid control always holds. A resume never resurrects work
 * from before that control revision. A contextual flow stopped earlier cannot
 * resume from its old outgoing message. Absent control preserves legacy work. */
export function automationEventAllowed(c:AutomationControl,eventAtMs:unknown,contextAtMs?:unknown) {
 if(c.mode!=='running')return false;
 if(c.revision===0)return true;
 if(!safe(eventAtMs)||eventAtMs<=c.changedAtMs)return false;
 return c.stoppedAtMs===null||contextAtMs===undefined||safe(contextAtMs)&&contextAtMs>c.stoppedAtMs;
}
export async function recheckAutomationBeforeProvider(db:Firestore,conversationId:string,revision:unknown,eventAtMs:unknown,contextAtMs?:unknown){
 return db.runTransaction(async tx=>automationRevisionAllowed(await readAutomationControl(db,tx,conversationId),revision,eventAtMs,contextAtMs));
}
export const automationTimestampMs=(value:unknown)=>millis(value);
export function automationRevisionAllowed(c:AutomationControl,revision:unknown,eventAtMs:unknown,contextAtMs?:unknown) {
 return (revision??0)===c.revision&&automationEventAllowed(c,eventAtMs,contextAtMs);
}
function denied():never{throw new HttpsError('permission-denied','Conversation automation control unavailable.');}
async function scope(db:Firestore,tx:Transaction,uid:string,cid:string,expectedLine:string,claimedRole?:string){
 const [actor,conv]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('whatsappConversations/'+cid))]);
 const a=actor.data(),c=conv.data();
 if(!a||a.status!=='active'||claimedRole!==undefined&&claimedRole!==a.role||!c||c.phoneNumberId!==expectedLine||typeof c.waId!=='string'||!/^91[6-9]\d{9}$/.test(c.waId)||hash(expectedLine+':'+c.waId)!==cid||!(['owner','super_admin','manager'].includes(a.role)||a.role==='telecaller'&&c.assignedToUid===uid))denied();
 return c;
}
const publicStatus=(c:AutomationControl)=>({mode:c.mode,revision:c.revision});
const flowStages=new Set(['welcome','address_choice','name','address','city','state','pincode','identity_review','identity_confirmed','quote_pending','review','confirmed']);
async function observedFlow(db:Firestore,tx:Transaction,cid:string,conversation:FirebaseFirestore.DocumentData,control:AutomationControl) {
 const [generic,order]=await Promise.all([tx.get(db.doc('whatsappGenericWelcomeStates/'+cid)),tx.get(db.doc('whatsappAdOrderStates/'+cid))]);
 const match=(d:FirebaseFirestore.DocumentData|undefined)=>d?.conversationId===cid&&d.waId===conversation.waId&&d.phoneNumberId===conversation.phoneNumberId;
 const g=generic.data(),o=order.data(),active:{kind:string;stage:string;pending:boolean;status:string}[]=[];
 const describe=async(kind:string,d:FirebaseFirestore.DocumentData)=>{const eligible=automationEventAllowed(control,d.lastInboundMs),q=eligible&&hex(d.pendingReplyHash)?(await tx.get(db.doc('whatsappAdOrderOutbox/'+d.pendingReplyHash))).data():null;return {kind,stage:d.stage,pending:!!q&&q.conversationId===cid&&q.replyHash===d.pendingReplyHash&&['queued','claimed'].includes(q.state),status:eligible?'observed':'held'};};
 if(match(g)&&g?.mode==='business_welcome_v1'&&g?.stage==='welcome')active.push(await describe('welcome',g));
 if(match(o)&&o?.paymentMode==='razorpay_link'&&flowStages.has(o.stage))active.push(await describe('prepaid_order',o));
 return active.length===1?active[0]:active.length>1?{kind:'review',stage:'review',pending:false,status:'held'}:null;
}

export async function manageAutomationControl(db:Firestore,uid:string,input:unknown,expectedLine:string,claimedRole?:string){
 if(!input||typeof input!=='object'||Array.isArray(input)||!uid||! /^[1-9]\d{0,31}$/.test(expectedLine))denied();
 const d=input as Record<string,unknown>,cid=d.conversationId;
 if(!hex(cid))denied();
 const ref=db.doc(controlPath(cid));
 if(d.action==='status'&&Object.keys(d).sort().join(',')==='action,conversationId')return db.runTransaction(async tx=>{
  const conversation=await scope(db,tx,uid,cid,expectedLine,claimedRole),control=await readAutomationControl(db,tx,cid);return {...publicStatus(control),flow:await observedFlow(db,tx,cid,conversation,control)};
 });
 if(!['pause','resume','stop'].includes(String(d.action))||Object.keys(d).sort().join(',')!=='action,conversationId,expectedRevision,requestId'||!safe(d.expectedRevision)||!uuid(d.requestId))throw new HttpsError('invalid-argument','Review the current automation state first.');
 const mode=d.action==='resume'?'running':d.action==='pause'?'paused':'stopped';
 const receipt=db.doc('whatsappConversationAutomationControlReceipts/'+hash(uid+':'+d.requestId.toLowerCase())),fingerprint=hash(JSON.stringify([cid,d.expectedRevision,d.action]));
 return db.runTransaction(async tx=>{
  await scope(db,tx,uid,cid,expectedLine,claimedRole);const [old,r]=await Promise.all([tx.get(ref),tx.get(receipt)]),c=parseAutomationControl(old.data());
  if(r.exists){if(r.get('fingerprint')!==fingerprint)throw new HttpsError('already-exists','This request was used for another action.');return {...publicStatus(c),replayed:true};}
  if(c.mode==='invalid'||c.revision!==d.expectedRevision)throw new HttpsError('failed-precondition','Automation state changed. Refresh and review again.');
  const nextRevision=c.mode===mode?c.revision:c.revision+1;
  if(c.mode!==mode){const stamp=FieldValue.serverTimestamp();tx.set(ref,{schema:1,revision:nextRevision,mode,changedAt:stamp,stoppedAt:mode==='stopped'?stamp:old.get('stoppedAt')??null,changedBy:uid});}
  tx.create(receipt,{schema:1,conversationId:cid,actorUid:uid,fingerprint,revision:nextRevision,mode,createdAt:FieldValue.serverTimestamp()});
  return {mode,revision:nextRevision,replayed:false};
 });
}
/** Protected conversation automation control; never writes a customer, invoice,
 * order, consent record, provider state or a workflow send. */
export const manageWhatsAppConversationAutomation=onCall({region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[line]},async request=>{
 if(!request.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 if(typeof request.auth.token.role!=='string')denied();
 return manageAutomationControl(getFirestore(),request.auth.uid,request.data,line.value().trim(),request.auth.token.role);
});
