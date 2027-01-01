import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {ORDER_SERVICE_TEMPLATE_SPECS,compatibleOrderStageCatalogue,compatibleOrderStageName,orderLifecycleComponentDigest,projectOrderStageCatalogue,projectDeclaredOrderNoticeCatalogue,getDeclaredOrderNoticeSpec,type StageCatalogueReview} from './orderStageCatalogue.js';
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',token=defineSecret('WHATSAPP_ACCESS_TOKEN'),line=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const cfg='whatsappOrderServiceRuntime/config',receiptBase='whatsappOrderServiceMappingReceipts/';
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const numberId=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{4,31}$/.test(x);
const rev=(s:DocumentSnapshot)=>s.updateTime?s.updateTime.seconds+':'+s.updateTime.nanoseconds:'missing';
const validVersion=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>=0&&Number(x)<Number.MAX_SAFE_INTEGER;
const active=(s:DocumentSnapshot,role:string)=>['owner','super_admin'].includes(role)&&s.data()?.status==='active'&&s.data()?.role===role;
const fail=(reason:string):never=>{throw new HttpsError('failed-precondition',reason);};
const check=(s:DocumentSnapshot,role:string)=>{if(!active(s,role))throw new HttpsError('permission-denied','Only an active Owner or Super Admin can review order templates.');};
const state=(s:DocumentSnapshot)=>{const d=s.data();if(!s.exists)return {version:0,enabled:false};if(d?.schema!==1||!validVersion(d.version)||typeof d.enabled!=='boolean')return fail('Order update configuration requires review.');return {version:Number(d.version),enabled:d.enabled};};
type Scope={accountId:string;phoneNumberId:string};
type CatalogueReader=()=>Promise<unknown>;
/** Fixed WABA, bounded body, no provider writes, no caller supplied URL/token.
 * Existing list uses this same /message_templates endpoint. No follow of paging URL. */
async function fetchJson(url:URL,secret:string,fetcher:typeof fetch){
 const res=await fetcher(url,{headers:{Authorization:'Bearer '+secret},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!res.ok||!res.body)throw new Error('catalogue unavailable');
 const reader=res.body.getReader();let size=0;const parts:Uint8Array[]=[];
 try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>524288){await reader.cancel();throw new Error('catalogue too large');}parts.push(x.value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.byteLength;}
 return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}
export function fixedOrderCatalogueReader(secret:string,fetcher:typeof fetch=fetch):CatalogueReader{
 return async()=>{
  if(!secret)throw new Error('catalogue unavailable');
  const waba=new URL('https://graph.facebook.com/v27.0/'+WHATSAPP_BUSINESS_ACCOUNT_ID);waba.searchParams.set('fields','id');
  const account=await fetchJson(waba,secret,fetcher) as {id?:unknown};if(account?.id!==WHATSAPP_BUSINESS_ACCOUNT_ID)throw new Error('catalogue account mismatch');
  const endpoint=new URL('https://graph.facebook.com/v27.0/'+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');
  endpoint.searchParams.set('fields','id,name,status,category,language,components,parameter_format');endpoint.searchParams.set('limit','100');
  return fetchJson(endpoint,secret,fetcher);
 };
}
const tokenFor=(uid:string,role:string,actor:DocumentSnapshot,config:DocumentSnapshot,scope:Scope,reviewedAtMs:number,rows:StageCatalogueReview[])=>hash(['wa-order-mapping-v1',uid,role,rev(actor),rev(config),scope.accountId,scope.phoneNumberId,reviewedAtMs,rows]);
export async function manageOrderServiceMapping(db:Firestore,uid:string,role:string,input:any,scope:Scope,readCatalogue:CatalogueReader,clock=Date.now){
 if(!uid||!['owner','super_admin'].includes(role))throw new HttpsError('permission-denied','Only an active Owner or Super Admin can review order templates.');
 if(!numberId(scope.phoneNumberId)||scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID)return fail('Verified WhatsApp line is required.');
 if(['canvasCandidates','canvasSelect'].includes(input?.action))return manageCanvasTemplateSelection(db,uid,role,input,scope,readCatalogue,clock);
 if(!input||!['status','canvasDetails','canvasNoticeDetails','review','save'].includes(input.action)||Object.keys(input).sort().join(',')!==(input.action==='save'?'action,confirmed,expectedVersion,reviewToken,reviewedAtMs':'action')||input.action==='save'&&(input.confirmed!==true||!validVersion(input.expectedVersion)||!hex(input.reviewToken)||!Number.isSafeInteger(input.reviewedAtMs)))throw new HttpsError('invalid-argument','Review the exact catalogue before saving.');
 const actorRef=db.doc('users/'+uid),configRef=db.doc(cfg),receiptRef=input.action==='save'?db.doc(receiptBase+hash([uid,input.reviewToken])):null;
 const first=await db.runTransaction(async tx=>{const [actor,config,receipt]=await Promise.all([tx.get(actorRef),tx.get(configRef),receiptRef?tx.get(receiptRef):Promise.resolve(null)]);check(actor,role);const current=state(config);
  if(receipt?.exists){const v=receipt.data();if(v?.actorUid!==uid||v.reviewToken!==input.reviewToken||v.expectedVersion!==input.expectedVersion||v.reviewedAtMs!==input.reviewedAtMs)return fail('Mapping receipt requires review.');return {actor,config,current,replayed:true as const,appliedVersion:Number(v.appliedVersion)};}
  return {actor,config,current,replayed:false as const,appliedVersion:0};
 },{readOnly:true});
 if(first.replayed)return {saved:true,replayed:true,version:first.appliedVersion,automationEnabled:false};
 if(input.action==='canvasNoticeDetails'){
  let raw:unknown;try{raw=await readCatalogue();}catch{return fail('Current notice catalogue unavailable.');}
  const actor=await actorRef.get();check(actor,role);
  return {rows:projectDeclaredOrderNoticeCatalogue(raw).map(row=>({...row,body:getDeclaredOrderNoticeSpec(row.stage)!.body}))};
 }
 if(input.action==='status')return db.runTransaction(async tx=>{const [a,c,g]=await tx.getAll(actorRef,configRef,db.doc('whatsappOrderServiceRuntime/activation'));check(a,role);const v=state(c),r=g.data(),m=c.data();const enabled=v.enabled&&r?.schema===1&&r.enabled===true&&r.mappingVersion===v.version&&Number.isSafeInteger(r.generation)&&r.generation>0&&r.enabledAtMs===m?.enabledAtMs&&r.accountId===scope.accountId&&r.phoneNumberId===scope.phoneNumberId;if(v.enabled&&!enabled||!v.enabled&&r?.enabled===true)return fail('Activation record requires review.');return {version:v.version,automationEnabled:enabled,mappingEnabled:v.enabled,configuredStages:Object.keys(m?.stages??{}).filter(x=>['confirmation','packing','packed','dispatched','delivered'].includes(x))};},{readOnly:true});
 if(input.action==='canvasDetails')return db.runTransaction(async tx=>{
  const stages=['confirmation','packing','packed','dispatched','delivered'] as const;
  const [actor,config,gate,...proofs]=await tx.getAll(actorRef,configRef,db.doc('whatsappOrderServiceRuntime/activation'),...stages.map(stage=>db.doc('whatsappOrderServiceTemplateProof/'+stage)));
  check(actor,role);const v=state(config),m=config.data(),r=gate.data();
  const scoped=config.exists&&m?.accountId===scope.accountId&&m?.phoneNumberId===scope.phoneNumberId;
  const enabled=v.enabled&&scoped&&r?.schema===1&&r.enabled===true&&r.mappingVersion===v.version&&Number.isSafeInteger(r.generation)&&r.generation>0&&r.enabledAtMs===m?.enabledAtMs&&r.accountId===scope.accountId&&r.phoneNumberId===scope.phoneNumberId;
  if(v.enabled&&!enabled||!v.enabled&&r?.enabled===true)return fail('Activation record requires review.');
  return {version:v.version,automationEnabled:enabled,rows:stages.map((stage,index)=>{
   const spec=ORDER_SERVICE_TEMPLATE_SPECS[index],mapping=m?.stages?.[stage],proof=proofs[index].data(),base={stage,label:spec.label,expectedName:spec.name};
   if(!mapping)return {...base,state:'not_configured'};
   const verified=scoped&&proof?.schema===1&&proof.source==='verified_meta_catalogue'&&proof.stage===stage&&proof.status==='APPROVED'&&proof.category==='UTILITY'&&compatibleOrderStageName(stage,proof.name)&&proof.language==='en'&&proof.accountId===scope.accountId&&proof.phoneNumberId===scope.phoneNumberId&&proof.mappingVersion===v.version&&proof.bodyOnlyPositional===true&&proof.bodySlots===spec.examples.length&&proof.exactBody===spec.body&&numberId(proof.templateId)&&hex(proof.componentDigest)&&proof.reviewedDigest===proof.componentDigest&&proof.componentDigest===orderLifecycleComponentDigest(proof.templateId,proof.name,proof.language,proof.category,proof.exactBody)&&mapping.templateId===proof.templateId&&mapping.name===proof.name&&mapping.language===proof.language&&mapping.componentDigest===proof.componentDigest&&Number.isSafeInteger(proof.verifiedAtMs)&&proof.verifiedAtMs>0&&proof.verifiedAtMs<=clock()&&mapping.verifiedAtMs===proof.verifiedAtMs;
   return verified?{...base,state:'saved_verified',name:proof.name,language:proof.language,category:proof.category,body:proof.exactBody,verifiedAtMs:proof.verifiedAtMs}:{...base,state:'review_required'};
  })};
 },{readOnly:true});
 if(first.current.enabled)return fail('Pause order notification automation before changing its mapping.');
 const started=clock();if(input.action==='save'&&(input.expectedVersion!==first.current.version||input.reviewedAtMs>started||started-input.reviewedAtMs>300000))return fail('Review expired or changed. Load the current catalogue again.');
 let rows:StageCatalogueReview[];try{rows=projectOrderStageCatalogue(await readCatalogue());}catch{throw new HttpsError('unavailable','Could not verify the current WhatsApp template catalogue.');}
 if(rows.some(x=>x.state==='catalogue_incomplete'))return fail('Complete catalogue could not be verified. No mapping saved.');
 const checked=clock(),reviewedAtMs=input.action==='review'?checked:input.reviewedAtMs;
 if(!Number.isSafeInteger(checked)||checked<started||checked-started>30000||checked-reviewedAtMs>300000)return fail('Catalogue review expired.');
 const currentToken=tokenFor(uid,role,first.actor,first.config,scope,reviewedAtMs,rows);
 if(input.action==='review'){
  const [actor,config]=await db.getAll(actorRef,configRef);check(actor,role);if(rev(actor)!==rev(first.actor)||rev(config)!==rev(first.config))return fail('Owner or configuration changed. Review again.');
  return {version:first.current.version,reviewedAtMs,reviewToken:currentToken,rows,automationEnabled:false};
 }
 if(input.reviewToken!==currentToken)return fail('Catalogue changed. Review again.');
 const matched=rows.filter(x=>x.state==='matched');if(!matched.length)return fail('No exact approved order templates are available to save.');
 return db.runTransaction(async tx=>{
  const [actor,config,receipt,...prior]=await Promise.all([tx.get(actorRef),tx.get(configRef),tx.get(receiptRef!),...rows.map(row=>tx.get(db.doc('whatsappOrderServiceTemplateProof/'+row.stage)))]);check(actor,role);
  if(receipt.exists){const v=receipt.data();if(v?.actorUid!==uid||v.reviewToken!==input.reviewToken||v.expectedVersion!==input.expectedVersion||v.reviewedAtMs!==input.reviewedAtMs)return fail('Mapping receipt requires review.');return {saved:true,replayed:true,version:Number(v.appliedVersion),automationEnabled:false};}
  if(rev(actor)!==rev(first.actor)||rev(config)!==rev(first.config)||state(config).version!==input.expectedVersion||state(config).enabled||clock()-checked>30000)return fail('Current review changed. Review again.');
  const version=first.current.version+1,stages:Record<string,unknown>={},stamp=FieldValue.serverTimestamp();
  for(const [index,row] of rows.entries()){
   const spec=ORDER_SERVICE_TEMPLATE_SPECS.find(s=>s.name===row.name);
   if(row.state!=='matched'||!spec||!row.templateId||!row.componentDigest)continue; // Older private proof stays for audit; new configuration does not map it.
   const proof={schema:1,source:'verified_meta_catalogue',stage:row.stage,templateId:row.templateId,name:row.name,language:'en',status:'APPROVED',category:'UTILITY',componentDigest:row.componentDigest,reviewedDigest:row.componentDigest,bodySlots:spec.examples.length,exactBody:spec.body,bodyOnlyPositional:true,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,verifiedAtMs:checked,mappingVersion:version};
   stages[row.stage]={templateId:row.templateId,name:row.name,language:'en',componentDigest:row.componentDigest,verifiedAtMs:checked};tx.set(prior[index].ref,proof);
  }
  tx.set(configRef,{schema:1,enabled:false,version,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,stopIntakeReviewed:false,stages,reviewedBy:uid,reviewedAt:stamp});
  tx.create(receiptRef!,{actorUid:uid,expectedVersion:input.expectedVersion,appliedVersion:version,reviewToken:input.reviewToken,reviewedAtMs,reviewedRows:rows,createdAt:stamp});
  return {saved:true,replayed:false,version,configuredStages:Object.keys(stages),automationEnabled:false};
 });
}

const canvasStages=['confirmation','packing','packed','dispatched','delivered'] as const;
async function manageCanvasTemplateSelection(db:Firestore,uid:string,role:string,input:any,scope:Scope,readCatalogue:CatalogueReader,clock:()=>number){
 const selecting=input.action==='canvasSelect',stage=input.stage;
 if(!canvasStages.includes(stage)||Object.keys(input).sort().join(',')!==(selecting?'action,confirmed,expectedDigest,expectedVersion,requestId,stage,templateId':'action,stage')||selecting&&(input.confirmed!==true||!validVersion(input.expectedVersion)||!numberId(input.templateId)||!hex(input.expectedDigest)||typeof input.requestId!=='string'||! /^[a-f0-9-]{36}$/i.test(input.requestId)))throw new HttpsError('invalid-argument','Select a verified compatible template.');
 const actorRef=db.doc('users/'+uid),configRef=db.doc(cfg),gateRef=db.doc('whatsappOrderServiceRuntime/activation'),routeRef=db.doc('automationBusinessRoutes/order_service'),releaseRef=db.doc('automationBusinessRouteRelease/order_service_stage_v2'),receiptRef=selecting?db.doc(receiptBase+hash(['canvas-select-v1',uid,input.requestId])):null;
 const fingerprint=selecting?hash([stage,input.templateId,input.expectedDigest,input.expectedVersion]):null;
 const routeScope=hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
 const paused=(d:DocumentSnapshot)=>d.get('schema')===1&&d.get('scopeKey')===routeScope&&d.get('scope.accountId')===scope.accountId&&d.get('scope.phoneNumberId')===scope.phoneNumberId&&d.get('mode')==='off'&&validVersion(d.get('generation'))&&d.get('generation')>0;
 const adapterReady=(d:DocumentSnapshot)=>d.get('schema')===1&&d.get('scopeKey')===routeScope&&d.get('scope.accountId')===scope.accountId&&d.get('scope.phoneNumberId')===scope.phoneNumberId&&d.get('kind')==='order_service'&&d.get('adapterRevision')==='business_canvas_stage_adapter_v2'&&d.get('verified')===true&&JSON.stringify(d.get('verifiedExports'))===JSON.stringify(['manageAutomationWorkflowDrafts','manageWhatsAppOrderServiceActivation','manageWhatsAppOrderServiceMapping','notifyWhatsAppOrderService']);
 const liveGate=(m:any,g:any,v:{version:number;enabled:boolean})=>v.enabled&&m?.stopIntakeReviewed===true&&g?.enabled===true&&g.schema===1&&g.mappingVersion===v.version&&g.accountId===scope.accountId&&g.phoneNumberId===scope.phoneNumberId&&validVersion(g.generation)&&g.generation>0&&g.enabledAtMs===m.enabledAtMs&&g.enabledBy===m.enabledBy;
 const first=await db.runTransaction(async tx=>{const [a,c,g,route,release,...rest]=await tx.getAll(actorRef,configRef,gateRef,routeRef,releaseRef,...(receiptRef?[receiptRef]:[]));check(a,role);const v=state(c),m=c.data(),gate=g.data();
  if(c.exists&&(m?.accountId!==scope.accountId||m?.phoneNumberId!==scope.phoneNumberId))return fail('Mapping scope requires review.');
  if(rest[0]?.exists){const r=rest[0].data();if(r?.fingerprint!==fingerprint||r?.actorUid!==uid)return fail('Request ID already used.');return {a,c,g,route,release,v,replay:Number(r.version),replayEnabled:r.transportEnabled===true};}
  if(selecting&&(!adapterReady(release)||v.version!==input.expectedVersion||((v.enabled||gate?.enabled===true)&&(!paused(route)||!liveGate(m,gate,v)))))return fail('Turn the workflow OFF and refresh its mapping before editing a template.');
  return {a,c,g,route,release,v,replay:null,replayEnabled:false};
 },{readOnly:true});
 if(first.replay!==null)return {saved:true,replayed:true,version:first.replay,automationEnabled:first.replayEnabled};
 const start=clock();let available:StageCatalogueReview[]|null;try{available=compatibleOrderStageCatalogue(await readCatalogue());}catch{throw new HttpsError('unavailable','Template catalogue unavailable.');}
 const checked=clock();if(!available||checked<start||checked-start>30000)return fail('Complete approved template catalogue could not be verified.');
 const spec=ORDER_SERVICE_TEMPLATE_SPECS[canvasStages.indexOf(stage)],candidates=available.filter(x=>x.stage===stage&&x.state==='matched');
 if(!selecting){const [a,c,g,route,release]=await db.getAll(actorRef,configRef,gateRef,routeRef,releaseRef);check(a,role);if(rev(a)!==rev(first.a)||rev(c)!==rev(first.c)||rev(g)!==rev(first.g)||rev(route)!==rev(first.route)||rev(release)!==rev(first.release))return fail('Mapping changed. Refresh again.');return {version:first.v.version,automationEnabled:first.v.enabled,editable:adapterReady(release)&&(!first.v.enabled&&g.data()?.enabled!==true||paused(route)&&liveGate(c.data(),g.data(),first.v)),stage,candidates:candidates.map(x=>({templateId:x.templateId,name:x.name,language:'en',body:spec.body,variables:stage==='confirmation'?['Order reference','Paid amount','Products and quantities']:stage==='dispatched'?['Order reference','Courier','Tracking number']:['Order reference'],componentDigest:x.componentDigest}))};}
 const selected=candidates.find(x=>x.templateId===input.templateId&&x.componentDigest===input.expectedDigest);if(!selected)return fail('Selected approved template changed. Review again.');
 const rows=available,priorStages=first.c.data()?.stages??{},chosen=new Map<string,StageCatalogueReview>([[stage,selected]]);
 for(const key of canvasStages){if(key===stage||!priorStages[key])continue;const prior=priorStages[key],row=rows.find(x=>x.stage===key&&x.templateId===prior.templateId&&x.name===prior.name&&x.language===prior.language&&x.componentDigest===prior.componentDigest);if(!row)return fail('Another saved template changed. Review the existing mapping first.');chosen.set(key,row);}
 return db.runTransaction(async tx=>{
  const [actor,config,gate,route,release,receipt,...proofs]=await tx.getAll(actorRef,configRef,gateRef,routeRef,releaseRef,receiptRef!,...canvasStages.map(key=>db.doc('whatsappOrderServiceTemplateProof/'+key)));check(actor,role);
  if(receipt.exists){const p=receipt.data();if(p?.fingerprint!==fingerprint||p?.actorUid!==uid)return fail('Request ID already used.');return {saved:true,replayed:true,version:Number(p.version),automationEnabled:p.transportEnabled===true};}
  const v=state(config);if(rev(actor)!==rev(first.a)||rev(config)!==rev(first.c)||rev(gate)!==rev(first.g)||rev(route)!==rev(first.route)||rev(release)!==rev(first.release)||!adapterReady(release)||((v.enabled||gate.data()?.enabled===true)&&(!paused(route)||!liveGate(config.data(),gate.data(),v)))||v.version!==input.expectedVersion||clock()-checked>30000)return fail('Mapping changed. Refresh and review again.');
  const version=v.version+1,stages:Record<string,unknown>={},stamp=FieldValue.serverTimestamp();
  for(const [index,key] of canvasStages.entries()){const row=chosen.get(key);if(!row)continue;const spec=ORDER_SERVICE_TEMPLATE_SPECS[index];
   const proof={schema:1,source:'verified_meta_catalogue',stage:key,templateId:row.templateId,name:row.name,language:'en',status:'APPROVED',category:'UTILITY',componentDigest:row.componentDigest,reviewedDigest:row.componentDigest,bodySlots:spec.examples.length,exactBody:spec.body,bodyOnlyPositional:true,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,verifiedAtMs:checked,mappingVersion:version};
   stages[key]={templateId:row.templateId,name:row.name,language:'en',componentDigest:row.componentDigest,verifiedAtMs:checked};tx.set(proofs[index].ref,proof);
  }
  if(v.enabled){if(chosen.size!==5)return fail('All five approved templates must remain verified.');tx.update(configRef,{version,stages,reviewedBy:uid,reviewedAt:stamp});tx.update(gateRef,{mappingVersion:version,generation:gate.data()!.generation+1,mappingReviewedAt:stamp});}
  else tx.set(configRef,{schema:1,enabled:false,version,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,stopIntakeReviewed:false,stages,reviewedBy:uid,reviewedAt:stamp});
  tx.create(receiptRef!,{actorUid:uid,fingerprint,version,stage,templateId:input.templateId,createdAt:stamp,transportEnabled:v.enabled});
  return {saved:true,replayed:false,version,automationEnabled:v.enabled};
 });
}

export const manageWhatsAppOrderServiceMapping=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime,secrets:[token,line]},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 return manageOrderServiceMapping(getFirestore(),req.auth.uid,String(req.auth.token.role??''),req.data,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line.value().trim()},fixedOrderCatalogueReader(token.value()));
});
