import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {readExactOrderServiceProvider} from './orderServiceDeliveryProvider.js';
import {ORDER_LIFECYCLE_CANVAS_MODE,orderLifecycleCanvasAvailable,exactLifecycleGraph,lifecycleMappingDigest,lifecycleScopeKey,lifecycleUuid,lifecycleHex,lifecycleGeneration,canvasVersionPath} from './orderLifecycleCanvasProof.js';
const token=defineSecret('WHATSAPP_ACCESS_TOKEN'),line=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const cfg='whatsappOrderServiceRuntime/config',gate='whatsappOrderServiceRuntime/activation',intake='whatsappOrderServiceRuntime/enrollment';
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const rev=(s:DocumentSnapshot)=>s.updateTime?s.updateTime.seconds+':'+s.updateTime.nanoseconds:'missing';
const num=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const deny=()=>{throw new HttpsError('permission-denied','Only an active Owner or Super Admin can control order updates.');};
const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message);};
type Scope={accountId:string;phoneNumberId:string};
type Evidence=Awaited<ReturnType<typeof readExactOrderServiceProvider>>;
const actorOk=(s:DocumentSnapshot,role:string)=>s.data()?.status==='active'&&s.data()?.role===role&&['owner','super_admin'].includes(role);
function configuration(c:DocumentSnapshot,g:DocumentSnapshot,scope:Scope){
 const x=c.data(),y=g.data();
 if(x&&(x.schema!==1||!num(x.version)||x.accountId!==scope.accountId||x.phoneNumberId!==scope.phoneNumberId||typeof x.enabled!=='boolean'))return fail('Saved mapping requires review.');
 if(y&&(y.schema!==1||!num(y.generation)||y.generation<1||typeof y.enabled!=='boolean'||y.accountId!==scope.accountId||y.phoneNumberId!==scope.phoneNumberId||!num(y.mappingVersion)))return fail('Activation record requires review.');
 if(x?.enabled===true&&(!y||y.enabled!==true||y.mappingVersion!==x.version||x.enabledAtMs!==y.enabledAtMs)||y?.enabled===true&&x?.enabled!==true)return fail('Activation record requires review.');
 if(x?.enabled===true&&(x.activationMode!==y?.activationMode||x.activationMode!==undefined&&x.activationMode!==ORDER_LIFECYCLE_CANVAS_MODE))return fail('Activation mode requires review.');
 return {enabled:x?.enabled===true,canvasActive:x?.enabled===true&&x.activationMode===ORDER_LIFECYCLE_CANVAS_MODE,version:Number(x?.version??0),generation:Number(y?.generation??0),configuredStages:Object.keys(x?.stages??{}).filter(k=>['confirmation','packing','packed','dispatched','delivered'].includes(k))};
}
function exactProvider(c:DocumentSnapshot,p:Evidence){
 const rows=p.rows,stages=c.data()?.stages;if(!stages||!/^91[6-9]\d{9}$/.test(p.contactMobile)||rows.length!==5||new Set(rows.map(x=>x.stage)).size!==5||Object.keys(stages).length!==5)return false;
 return rows.every(r=>r.state==='matched'&&stages[r.stage]?.templateId===r.templateId&&stages[r.stage]?.name===r.name&&stages[r.stage]?.language===r.language&&stages[r.stage]?.componentDigest===r.componentDigest);
}
const reviewDigest=(uid:string,role:string,a:DocumentSnapshot,c:DocumentSnapshot,g:DocumentSnapshot,e:DocumentSnapshot,scope:Scope,when:number,p:Evidence)=>hash(['order-service-activation-v1',uid,role,rev(a),rev(c),rev(g),rev(e),scope,when,p]);
export async function manageOrderServiceActivation(db:Firestore,uid:string,role:string,input:any,scope:Scope,readProvider:()=>Promise<Evidence>,clock=Date.now){
 if(!uid||!['owner','super_admin'].includes(role))return deny();
 if(scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||! /^[1-9]\d{4,31}$/.test(scope.phoneNumberId))return fail('Verified WhatsApp line required.');
 if(['canvasStatus','canvasReview','canvasEnable','canvasPause'].includes(input?.action))return manageOrderLifecycleCanvasActivation(db,uid,role,input,scope,readProvider,clock);
 const actions=['status','review','enable','pause'],action=input?.action;
 if(!actions.includes(action)||Object.keys(input).sort().join(',')!==(action==='enable'?'action,confirmed,expectedGeneration,expectedVersion,reviewToken,reviewedAtMs':action==='pause'?'action,confirmed,expectedGeneration':'action')||
  action==='enable'&&(input.confirmed!==true||!num(input.expectedGeneration)||!num(input.expectedVersion)||!hex(input.reviewToken)||!num(input.reviewedAtMs))||action==='pause'&&(input.confirmed!==true||!num(input.expectedGeneration)))throw new HttpsError('invalid-argument','Review current order update settings.');
 const a=db.doc('users/'+uid),c=db.doc(cfg),g=db.doc(gate),e=db.doc(intake);
 const receipt=action==='enable'?db.doc('whatsappOrderServiceActivationReceipts/'+hash([uid,input.reviewToken])):null;
 const first=await db.runTransaction(async tx=>{const [aa,cc,gg,ee,r]=await Promise.all([tx.get(a),tx.get(c),tx.get(g),tx.get(e),receipt?tx.get(receipt):Promise.resolve(null)]);if(!actorOk(aa,role))return deny();const state=configuration(cc,gg,scope);
  if(r?.exists){const p=r.data();if(p?.actorUid!==uid||p.expectedGeneration!==input.expectedGeneration||p.expectedVersion!==input.expectedVersion||p.reviewedAtMs!==input.reviewedAtMs)return fail('Activation receipt requires review.');return {aa,cc,gg,ee,state,replayed:true};}
  return {aa,cc,gg,ee,state,replayed:false};
 },{readOnly:true});
 if(action==='status'||first.replayed){const {canvasActive,...legacy}=first.state;return {...legacy,enabled:legacy.enabled&&!canvasActive,...(canvasActive?{canvasActive:true}:{}),...(first.gg.get('activationMode')===ORDER_LIFECYCLE_CANVAS_MODE?{canvasControlled:true}:{}),replayed:first.replayed,automationEnabled:legacy.enabled&&!canvasActive,eligibleScope:'future_verified_prepaid_orders'};}
 if(action==='pause')return db.runTransaction(async tx=>{
  const [aa,cc,gg]=await tx.getAll(a,c,g);if(!actorOk(aa,role))return deny();const s=configuration(cc,gg,scope);
  if(!s.enabled&&s.generation===input.expectedGeneration+1&&gg.data()?.pausedGeneration===input.expectedGeneration)return {...s,automationEnabled:false,replayed:true};
  if(s.canvasActive)return fail('Pause this workflow from its lifecycle canvas.');
  if(s.generation!==input.expectedGeneration||!s.enabled||s.generation>=Number.MAX_SAFE_INTEGER-1)return fail('Activation changed. Refresh before pausing.');
  const generation=s.generation+1,stamp=FieldValue.serverTimestamp();tx.update(c,{enabled:false,pausedAt:stamp});tx.update(g,{enabled:false,generation,pausedGeneration:s.generation,pausedBy:uid,pausedAt:stamp});
  // Enrollment and STOP intake remain available so a pause cannot lose withdrawal.
  return {...s,enabled:false,generation,automationEnabled:false};
 });
 if(first.gg.get('activationMode')===ORDER_LIFECYCLE_CANVAS_MODE)return fail('Legacy order automation is retired. Use the saved lifecycle canvas.');
 if(first.state.enabled||first.state.configuredStages.length!==5||first.state.version<1)return fail('Save all five exact approved templates while paused first.');
 const start=clock();if(action==='enable'&&(first.state.version!==input.expectedVersion||first.state.generation!==input.expectedGeneration||input.reviewedAtMs>start||start-input.reviewedAtMs>300000))return fail('Review expired or configuration changed.');
 let provider:Evidence;try{provider=await readProvider();}catch{return fail('Current approved templates or WhatsApp line could not be verified.');}
 const checked=clock(),when=action==='review'?checked:input.reviewedAtMs;
 if(checked<start||checked-start>30000||checked-when>300000||!exactProvider(first.cc,provider))return fail('Exact approved templates or line changed. Review mappings again.');
 const digest=reviewDigest(uid,role,first.aa,first.cc,first.gg,first.ee,scope,when,provider);
 if(action==='review'){const [aa,cc,gg,ee]=await db.getAll(a,c,g,e);if(!actorOk(aa,role))return deny();if(rev(aa)!==rev(first.aa)||rev(cc)!==rev(first.cc)||rev(gg)!==rev(first.gg)||rev(ee)!==rev(first.ee))return fail('Owner or configuration changed. Review again.');
  return {...first.state,automationEnabled:false,reviewToken:digest,reviewedAtMs:when,eligibleScope:'future_verified_prepaid_orders'};
 }
 if(digest!==input.reviewToken)return fail('Exact review changed. Review again.');
 return db.runTransaction(async tx=>{
  const [aa,cc,gg,ee,r]=await tx.getAll(a,c,g,e,receipt!);if(!actorOk(aa,role))return deny();const state=configuration(cc,gg,scope);
  if(r.exists){const p=r.data();if(p?.actorUid!==uid||p.expectedGeneration!==input.expectedGeneration||p.expectedVersion!==input.expectedVersion||p.reviewedAtMs!==input.reviewedAtMs)return fail('Activation receipt requires review.');return {...state,replayed:true,automationEnabled:state.enabled};}
  if(state.enabled||rev(aa)!==rev(first.aa)||rev(cc)!==rev(first.cc)||rev(gg)!==rev(first.gg)||rev(ee)!==rev(first.ee)||state.version!==input.expectedVersion||state.generation!==input.expectedGeneration||clock()-checked>30000||state.generation>=Number.MAX_SAFE_INTEGER-1)return fail('Owner or configuration changed. Review again.');
  const prior=ee.data();if(prior&&(prior.schema!==1||prior.accountId!==scope.accountId||prior.phoneNumberId!==scope.phoneNumberId||prior.contactMobile!==provider.contactMobile||prior.intakeEnabled!==true||!num(prior.version)||!num(prior.enabledAtMs)))return fail('Enrollment configuration requires review.');
  const generation=state.generation+1,enabledAtMs=clock(),stamp=FieldValue.serverTimestamp();
  tx.update(c,{enabled:true,enabledAtMs,stopIntakeReviewed:true,enabledBy:uid,enabledAt:stamp,activationMode:FieldValue.delete()});
  tx.set(g,{schema:1,enabled:true,generation,mappingVersion:state.version,enabledAtMs,...scope,contactMobile:provider.contactMobile,enabledBy:uid,enabledAt:stamp,reviewDigest:digest});
  if(!prior)tx.create(e,{schema:1,intakeEnabled:true,version:1,enabledAtMs,...scope,contactMobile:provider.contactMobile,enabledAt:stamp});
  tx.create(receipt!,{actorUid:uid,expectedGeneration:input.expectedGeneration,expectedVersion:input.expectedVersion,reviewedAtMs:input.reviewedAtMs,appliedGeneration:generation,createdAt:stamp});
  return {...state,enabled:true,generation,automationEnabled:true};
 });
}

/** Canvas control is an alternative mode of the existing singleton. It never
 * activates the ordinary WhatsApp checkout runtime head or creates a second sender. */
export async function manageOrderLifecycleCanvasActivation(db:Firestore,uid:string,role:string,input:any,scope:Scope,readProvider:()=>Promise<Evidence>,clock=Date.now){
 if(!orderLifecycleCanvasAvailable(db))return fail('Order lifecycle canvas runtime is not released.');
 if(!uid||!['owner','super_admin'].includes(role))return deny();
 const action=input?.action;
 const fields=action==='canvasStatus'?'action,workflowId':action==='canvasReview'?'action,expectedDigest,expectedRevision,workflowId':action==='canvasEnable'?'action,confirmed,expectedDigest,expectedGeneration,expectedRevision,expectedVersion,reviewToken,reviewedAtMs,workflowId':action==='canvasPause'?'action,confirmed,expectedGeneration,workflowId':'';
 if(!fields||Object.keys(input).sort().join(',')!==fields||!lifecycleUuid(input.workflowId)||(action==='canvasReview'||action==='canvasEnable')&&(!lifecycleGeneration(input.expectedRevision)||!lifecycleHex(input.expectedDigest))||
    (action==='canvasEnable'||action==='canvasPause')&&(input.confirmed!==true||!num(input.expectedGeneration))||action==='canvasEnable'&&(!lifecycleGeneration(input.expectedVersion)||!lifecycleHex(input.reviewToken)||!num(input.reviewedAtMs)))throw new HttpsError('invalid-argument','Review the exact saved lifecycle workflow.');
 const scopeKey=lifecycleScopeKey(scope),a=db.doc('users/'+uid),c=db.doc(cfg),g=db.doc(gate),e=db.doc(intake),root=db.doc('automationWorkflows/'+input.workflowId),draft=action==='canvasReview'||action==='canvasEnable'?root.collection('versions').doc('draft-'+input.expectedRevision):null;
 const receipt=action==='canvasEnable'?db.doc('whatsappOrderServiceActivationReceipts/'+hash(['canvas',uid,input.reviewToken])):null;
 const rootValid=(r:DocumentSnapshot)=>r.exists&&r.get('scopeKey')===scopeKey&&r.get('scope.accountId')===scope.accountId&&r.get('scope.phoneNumberId')===scope.phoneNumberId&&r.get('archived')!==true&&r.get('deletionLocked')!==true&&r.get('activationState')==='off'&&r.get('activeVersion')===null&&r.get('publicationVersion')===0;
 const checkDraft=(r:DocumentSnapshot,d:DocumentSnapshot|null)=>rootValid(r)&&r.get('draftRevision')===input.expectedRevision&&r.get('draftDigest')===input.expectedDigest&&!!exactLifecycleGraph(r.get('draftGraph'),input.expectedDigest)&&!!d&&d.exists&&d.get('kind')==='draft_snapshot'&&d.get('scopeKey')===scopeKey&&d.get('revision')===input.expectedRevision&&d.get('digest')===input.expectedDigest&&d.get('publicationEnabled')===false&&d.get('executionEnabled')===false&&!!exactLifecycleGraph(d.get('graph'),input.expectedDigest);
 const result=(s:ReturnType<typeof configuration>,gg:DocumentSnapshot)=>({legacyEnabled:s.enabled&&!s.canvasActive,canvasActive:s.canvasActive&&gg.get('workflowId')===input.workflowId,generation:s.generation,mappingVersion:s.version,activeRevision:s.canvasActive&&gg.get('workflowId')===input.workflowId?gg.get('draftRevision'):null,eligibleScope:'verified_prepaid_future_transitions',executionEnabled:s.canvasActive&&gg.get('workflowId')===input.workflowId});
 const first=await db.runTransaction(async tx=>{const [aa,cc,gg,ee,r,d,prior]=await Promise.all([tx.get(a),tx.get(c),tx.get(g),tx.get(e),tx.get(root),draft?tx.get(draft):Promise.resolve(null),receipt?tx.get(receipt):Promise.resolve(null)]);if(!actorOk(aa,role))return deny();if(!rootValid(r))return fail('Lifecycle workflow unavailable or changed.');
  const s=configuration(cc,gg,scope);
  if(prior?.exists){const p=prior.data();if(p?.actorUid!==uid||p.workflowId!==input.workflowId||p.expectedRevision!==input.expectedRevision||p.expectedDigest!==input.expectedDigest||p.expectedGeneration!==input.expectedGeneration||p.expectedVersion!==input.expectedVersion||p.reviewedAtMs!==input.reviewedAtMs)return fail('Lifecycle activation receipt requires review.');}
  return {aa,cc,gg,ee,r,d,prior,s};
 },{readOnly:true});
 if(action==='canvasStatus'||first.prior?.exists)return {...result(first.s,first.gg),replayed:!!first.prior?.exists};
 if(action==='canvasPause')return db.runTransaction(async tx=>{
  const [aa,cc,gg,r]=await tx.getAll(a,c,g,root);if(!actorOk(aa,role))return deny();const s=configuration(cc,gg,scope);
  if(!s.enabled&&s.generation===input.expectedGeneration+1&&gg.get('pausedGeneration')===input.expectedGeneration&&gg.get('workflowId')===input.workflowId)return {...result(s,gg),replayed:true};
  if(!rootValid(r)||!s.canvasActive||gg.get('workflowId')!==input.workflowId||r.get('orderLifecycleActiveGeneration')!==input.expectedGeneration||s.generation!==input.expectedGeneration)return fail('Lifecycle activation changed. Refresh before pausing.');
  const stamp=FieldValue.serverTimestamp(),generation=s.generation+1;
  tx.update(c,{enabled:false,activationMode:FieldValue.delete(),pausedAt:stamp});
  tx.update(g,{enabled:false,generation,pausedGeneration:s.generation,pausedBy:uid,pausedAt:stamp});
  tx.update(root,{orderLifecycleActiveGeneration:FieldValue.delete()});
  return {legacyEnabled:false,canvasActive:false,executionEnabled:false,generation,mappingVersion:s.version,activeRevision:null};
 });
 if(first.s.enabled||first.s.configuredStages.length!==5||!checkDraft(first.r,first.d)||first.r.get('orderLifecycleActiveGeneration')!==undefined||!lifecycleMappingDigest(first.cc.data()))return fail('Pause any current order sender and review all five exact stage templates and the saved graph.');
 const start=clock();if(action==='canvasEnable'&&(input.expectedGeneration!==first.s.generation||input.expectedVersion!==first.s.version||input.reviewedAtMs>start||start-input.reviewedAtMs>300000))return fail('Lifecycle review expired or changed.');
 let provider:Evidence;try{provider=await readProvider();}catch{return fail('Current approved templates or WhatsApp line could not be verified.');}
 const checked=clock(),when=action==='canvasReview'?checked:input.reviewedAtMs,priorIntake=first.ee.data();
 if(checked<start||checked-start>30000||checked-when>300000||!exactProvider(first.cc,provider)||!priorIntake||priorIntake.schema!==1||priorIntake.accountId!==scope.accountId||priorIntake.phoneNumberId!==scope.phoneNumberId||priorIntake.contactMobile!==provider.contactMobile||priorIntake.intakeEnabled!==true||!num(priorIntake.version)||!num(priorIntake.enabledAtMs))return fail('Existing verified enrollment/STOP intake or exact approved template mapping requires review.');
 const digest=hash(['visual-order-lifecycle-review-v1',reviewDigest(uid,role,first.aa,first.cc,first.gg,first.ee,scope,when,provider),rev(first.r),rev(first.d!),input.workflowId,input.expectedRevision,input.expectedDigest,lifecycleMappingDigest(first.cc.data())]);
 if(action==='canvasReview'){
  const [aa,cc,gg,ee,r,d]=await db.getAll(a,c,g,e,root,draft!);if(!actorOk(aa,role))return deny();
  if([rev(aa),rev(cc),rev(gg),rev(ee),rev(r),rev(d)].join('|')!==[rev(first.aa),rev(first.cc),rev(first.gg),rev(first.ee),rev(first.r),rev(first.d!)].join('|'))return fail('Lifecycle review changed. Review again.');
  return {...result(first.s,first.gg),reviewToken:digest,reviewedAtMs:when,draftRevision:input.expectedRevision,graphDigest:input.expectedDigest};
 }
 if(digest!==input.reviewToken)return fail('Exact lifecycle review changed. Review again.');
 return db.runTransaction(async tx=>{
  const [aa,cc,gg,ee,r,d,prior,v]=await tx.getAll(a,c,g,e,root,draft!,receipt!,db.doc(canvasVersionPath(first.s.generation+1)));
  if(!actorOk(aa,role))return deny();const s=configuration(cc,gg,scope);
  if(prior.exists){const p=prior.data();if(p?.actorUid!==uid||p.workflowId!==input.workflowId||p.expectedRevision!==input.expectedRevision||p.expectedDigest!==input.expectedDigest||p.expectedGeneration!==input.expectedGeneration||p.expectedVersion!==input.expectedVersion||p.reviewedAtMs!==input.reviewedAtMs)return fail('Lifecycle activation receipt requires review.');return {...result(s,gg),replayed:true};}
  if(v.exists||s.enabled||!checkDraft(r,d)||r.get('orderLifecycleActiveGeneration')!==undefined||[rev(aa),rev(cc),rev(gg),rev(ee),rev(r),rev(d)].join('|')!==[rev(first.aa),rev(first.cc),rev(first.gg),rev(first.ee),rev(first.r),rev(first.d!)].join('|')||s.version!==input.expectedVersion||s.generation!==input.expectedGeneration||clock()-checked>30000||s.generation>=Number.MAX_SAFE_INTEGER-1)return fail('Lifecycle review changed. Review again.');
  const generation=s.generation+1,enabledAtMs=clock(),stamp=FieldValue.serverTimestamp(),mappingDigest=lifecycleMappingDigest(cc.data()),binding={activationMode:ORDER_LIFECYCLE_CANVAS_MODE,workflowId:input.workflowId,draftRevision:input.expectedRevision,graphDigest:input.expectedDigest,mappingDigest,generation,enabledAtMs,enabledBy:uid,mappingVersion:s.version};
  tx.create(v.ref,{schema:1,scopeKey,...binding,graph:d.get('graph'),createdAt:stamp});
  tx.update(c,{enabled:true,enabledAtMs,stopIntakeReviewed:true,enabledBy:uid,enabledAt:stamp,activationMode:ORDER_LIFECYCLE_CANVAS_MODE});
  tx.set(g,{schema:1,enabled:true,...binding,...scope,contactMobile:provider.contactMobile,enabledAt:stamp,reviewDigest:digest});
  tx.update(root,{orderLifecycleActiveGeneration:generation});
  tx.create(receipt!,{actorUid:uid,workflowId:input.workflowId,expectedRevision:input.expectedRevision,expectedDigest:input.expectedDigest,expectedGeneration:input.expectedGeneration,expectedVersion:input.expectedVersion,reviewedAtMs:input.reviewedAtMs,appliedGeneration:generation,createdAt:stamp});
  return {legacyEnabled:false,canvasActive:true,executionEnabled:true,generation,mappingVersion:s.version,activeRevision:input.expectedRevision};
 });
}

export const manageWhatsAppOrderServiceActivation=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime,secrets:[token,line]},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const phoneNumberId=line.value().trim();return manageOrderServiceActivation(getFirestore(),req.auth.uid,String(req.auth.token.role??''),req.data,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId},()=>readExactOrderServiceProvider(token.value(),phoneNumberId));
});
