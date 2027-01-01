import {readOrderContact} from '../customerStore/orderContactSnapshot.js';
import {reviewDeclaredOrderNotice} from './orderDeclaredNoticeReview.js';
import {readBusinessRoute,sameBusinessRoute} from './businessAutomationRoute.js';
import {createHash} from 'node:crypto';
import {readAutomationControl,automationEventAllowed,automationRevisionAllowed} from './conversationAutomationControl.js';
import {FieldValue,getFirestore,type Firestore} from 'firebase-admin/firestore';
import {onDocumentUpdated} from 'firebase-functions/v2/firestore';
import {defineSecret} from 'firebase-functions/params';
import {orderStageTransition} from './orderStatusOutboxPlan.js';
import {reviewPrivateOrderStage,type StageEvent} from './orderStatusOutboxPrivate.js';
import {readExactOrderServiceProvider,postReviewedOrderServiceDelivery,type OrderServiceDelivery} from './orderServiceDeliveryProvider.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
const token=defineSecret('WHATSAPP_ACCESS_TOKEN'),line=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const configPath='whatsappOrderServiceRuntime/config',activationPath='whatsappOrderServiceRuntime/activation';
const positive=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>0;
const actorUid=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const activeOwner=(r:Row|undefined)=>r?.status==='active'&&['owner','super_admin'].includes(r.role);
type Scope={accountId:string;phoneNumberId:string};
type Row=Record<string,any>;
function currentGate(config:Row|undefined,gate:Row|undefined,scope:Scope,eventAtMs:number){
 return !!config&&!!gate&&config.schema===1&&gate.schema===1&&config.enabled===true&&config.stopIntakeReviewed===true&&gate.enabled===true&&positive(gate.generation)&&positive(config.version)&&gate.mappingVersion===config.version&&config.accountId===scope.accountId&&config.phoneNumberId===scope.phoneNumberId&&gate.accountId===scope.accountId&&gate.phoneNumberId===scope.phoneNumberId&&positive(gate.enabledAtMs)&&config.enabledAtMs===gate.enabledAtMs&&actorUid(gate.enabledBy)&&config.enabledBy===gate.enabledBy&&eventAtMs>gate.enabledAtMs;
}
/** Actual future-transition worker. No scans, retries, replay or caller-supplied
 * recipient/template. Gate absent/off exits before any provider read. The only
 * external POST occurs after two exact trusted transactions and one immutable
 * per-order/stage reservation; uncertainty never becomes a second attempt. */
export async function dispatchFutureOrderService(db:Firestore,event:StageEvent,scope:Scope,provider:{read:()=>ReturnType<typeof readExactOrderServiceProvider>;post:(x:OrderServiceDelivery,guard:()=>Promise<boolean>)=>ReturnType<typeof postReviewedOrderServiceDelivery>},clock=Date.now){
 const n=orderStageTransition(event.orderId,event.before,event.after),start=clock();
 if(!n||scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||! /^[1-9]\d{4,31}$/.test(scope.phoneNumberId)||!positive(event.eventAtMs)||event.eventAtMs>start||start-event.eventAtMs>300000)return {state:'held',reason:'no_current_transition'};
 const route=await db.runTransaction(tx=>readBusinessRoute(db,tx,'order_service',scope,event.eventAtMs,n.stage));if(!route.allowed)return {state:'held',reason:'workflow_held'};
 const config=db.doc(configPath),activation=db.doc(activationPath),receipt=db.doc('whatsappOrderServiceOutbox/'+n.key);
 const conversationId=createHash('sha256').update(scope.phoneNumberId+':'+n.recipient).digest('hex');
 const automation=await db.runTransaction(tx=>readAutomationControl(db,tx,conversationId));if(!automationEventAllowed(automation,event.eventAtMs))return {state:'held',reason:'conversation_automation_paused'};
 const [c,g,p,grant]=await db.getAll(config,activation,receipt,db.doc('whatsappOrderServiceEnrollments/'+n.customerId));
 if(p.exists)return {state:'held',reason:'duplicate'};
 if(!currentGate(c.data(),g.data(),scope,event.eventAtMs))return {state:'held',reason:'off'};
 const declared=readOrderContact(event.after);const notice=declared.kind==='declared'&&(declared.contact.whatsappMobile!==event.after.customerMobile||grant.data()?.state!=='granted');
 if(!notice&&grant.data()?.state!=='granted')return {state:'held',reason:'no_verified_consent'};
 if(notice&&route.mode!=='visual')return {state:'held',reason:'workflow_held'};
 // A self-declaration never becomes a detailed send or a consent grant.
 // Pending/withdrawn/wrong-account contacts hold without a provider POST.
 if(notice){const preflight=await db.runTransaction(tx=>reviewDeclaredOrderNotice(db,tx,event,{...scope,nowMs:clock()}));if(!preflight.eligible)return {state:'held',reason:preflight.reason};}
 const ownerRef=db.doc('users/'+g.data()!.enabledBy);if(!activeOwner((await ownerRef.get()).data()))return {state:'held',reason:'owner_inactive'};
 const generation=Number(g.data()!.generation),version=Number(c.data()!.version);
 let live:Awaited<ReturnType<typeof readExactOrderServiceProvider>>;try{live=await provider.read();}catch{return {state:'held',reason:'provider_unavailable'};}
 const verifiedAtMs=clock(),mapping=c.data()?.stages?.[n.stage],noticeRow=notice?live.noticeRows?.find(r=>r.stage===n.stage&&r.state==='matched'&&r.providerStatus==='APPROVED'):undefined,row=notice?noticeRow:(live.compatible??live.rows).find(r=>r.stage===n.stage&&r.state==='matched'&&r.templateId===mapping?.templateId&&r.name===mapping?.name&&r.language===mapping?.language&&r.componentDigest===mapping?.componentDigest);
 if(!row||row.state!=='matched'||verifiedAtMs<start||verifiedAtMs-start>30000||live.contactMobile!==g.data()?.contactMobile)return {state:'held',reason:'unverified_template'};
 const review=await db.runTransaction(async tx=>{
  const [cfg,gate,prior,owner]=await tx.getAll(config,activation,receipt,ownerRef);
  if(prior.exists||!activeOwner(owner.data())||gate.data()?.enabledBy!==ownerRef.id||!currentGate(cfg.data(),gate.data(),scope,event.eventAtMs)||gate.data()?.generation!==generation||cfg.data()?.version!==version||gate.data()?.contactMobile!==live.contactMobile)return null;
  if(!sameBusinessRoute(route,await readBusinessRoute(db,tx,'order_service',scope,event.eventAtMs,n.stage)))return null;
  if(!automationRevisionAllowed(await readAutomationControl(db,tx,conversationId),automation.revision,event.eventAtMs))return null;
  const v=notice&&noticeRow?await reviewDeclaredOrderNotice(db,tx,event,{...scope,nowMs:clock()},{row:noticeRow,verifiedAtMs}):await reviewPrivateOrderStage(db,tx,event,{...scope,nowMs:clock()},{row,verifiedAtMs});
  if(!v.eligible||!v.record)return null;
  tx.create(receipt,{...v.record,configVersion:version,state:'reserved',...(route.mode==='visual'?{businessWorkflowGeneration:route.generation,businessWorkflowDigest:route.digest}:{}),automationClaimRevision:automation.revision,activationGeneration:generation,eventAtMs:event.eventAtMs,providerCheckedAtMs:verifiedAtMs,createdAt:FieldValue.serverTimestamp()});return {record:v.record,values:v.values};
 });
 if(!review)return {state:'held',reason:'proof_or_reservation'};
 const record=review.record;
 const guard=()=>db.runTransaction(async tx=>{
  const [cfg,gate,prior,owner]=await tx.getAll(config,activation,receipt,ownerRef);
  const p=prior.data();if(!p||!activeOwner(owner.data())||gate.data()?.enabledBy!==ownerRef.id||p.state!=='reserved'||p.activationGeneration!==generation||p.configVersion!==version||p.parameterDigest!==record.parameterDigest||!currentGate(cfg.data(),gate.data(),scope,event.eventAtMs)||gate.data()?.generation!==generation||cfg.data()?.version!==version||gate.data()?.contactMobile!==live.contactMobile)return false;
  if(!sameBusinessRoute(route,await readBusinessRoute(db,tx,'order_service',scope,event.eventAtMs,n.stage)))return false;
  if(!automationRevisionAllowed(await readAutomationControl(db,tx,conversationId),automation.revision,event.eventAtMs))return false;
  const v=notice&&noticeRow?await reviewDeclaredOrderNotice(db,tx,event,{...scope,nowMs:clock()},{row:noticeRow,verifiedAtMs}):await reviewPrivateOrderStage(db,tx,event,{...scope,nowMs:clock()},{row,verifiedAtMs});
  if(!v.eligible||!v.record||v.record.parameterDigest!==record.parameterDigest||v.record.epoch!==record.epoch||v.record.enrollmentRevision!==record.enrollmentRevision||v.record.templateId!==record.templateId||v.record.componentDigest!==record.componentDigest||notice&&(!('declarationDigest' in v.record)||!('declarationDigest' in record)||v.record.declarationDigest!==record.declarationDigest||p.declarationDigest!==record.declarationDigest))return false;
  tx.update(receipt,{state:'sending',reservedAt:FieldValue.serverTimestamp()});return true;
 });
 let result:Awaited<ReturnType<typeof postReviewedOrderServiceDelivery>>;
 try{result=await provider.post({...(notice?{variant:'declared_notice' as const}:{}),key:n.key,recipient:n.recipient,phoneNumberId:scope.phoneNumberId,stage:n.stage,templateId:record.templateId,name:record.templateName,language:record.language,componentDigest:record.componentDigest,parameterDigest:record.parameterDigest,values:review.values},guard);}catch{result={state:'unknown'};}
 const final=await db.runTransaction(async tx=>{
  const p=(await tx.get(receipt)).data();if(!p||p.activationGeneration!==generation||p.parameterDigest!==record.parameterDigest||!['reserved','sending'].includes(p.state))return 'unknown';
  // A transport cannot claim provider acceptance without the exact pre-POST claim.
  const state=p.state==='reserved'?(result.state==='held'?'held':'unknown'):result.state==='held'?'unknown':result.state;
  tx.update(receipt,{state,completedAt:FieldValue.serverTimestamp(),...(state==='accepted'&&'wamid' in result?{wamid:result.wamid}:{})});return state;
 });
 return {state:final};
}
export const notifyWhatsAppOrderService=onDocumentUpdated({document:'customerStoreOrders/{orderId}',region:'asia-south1',serviceAccount:runtime,secrets:[token,line],retry:false},async event=>{
 const before=event.data?.before.data(),after=event.data?.after.data(),at=event.data?.after.updateTime?.toMillis();
 if(!before||!after||!at)return;
 const phoneNumberId=line.value().trim(),scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId};
 await dispatchFutureOrderService(getFirestore(),{orderId:event.params.orderId,before,after,eventAtMs:at},scope,{read:()=>readExactOrderServiceProvider(token.value(),phoneNumberId),post:(x,guard)=>postReviewedOrderServiceDelivery(token.value(),x,guard)});
});
