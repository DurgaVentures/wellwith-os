import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {ORDER_SERVICE_TEMPLATE_SPECS,projectOrderStageCatalogue,type StageCatalogueReview} from './orderStageCatalogue.js';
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
  endpoint.searchParams.set('fields','id,name,status,category,language,components');endpoint.searchParams.set('limit','100');
  return fetchJson(endpoint,secret,fetcher);
 };
}
const tokenFor=(uid:string,role:string,actor:DocumentSnapshot,config:DocumentSnapshot,scope:Scope,reviewedAtMs:number,rows:StageCatalogueReview[])=>hash(['wa-order-mapping-v1',uid,role,rev(actor),rev(config),scope.accountId,scope.phoneNumberId,reviewedAtMs,rows]);
export async function manageOrderServiceMapping(db:Firestore,uid:string,role:string,input:any,scope:Scope,readCatalogue:CatalogueReader,clock=Date.now){
 if(!uid||!['owner','super_admin'].includes(role))throw new HttpsError('permission-denied','Only an active Owner or Super Admin can review order templates.');
 if(!numberId(scope.phoneNumberId)||scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID)return fail('Verified WhatsApp line is required.');
 if(!input||!['status','review','save'].includes(input.action)||Object.keys(input).sort().join(',')!==(input.action==='save'?'action,confirmed,expectedVersion,reviewToken,reviewedAtMs':'action')||input.action==='save'&&(input.confirmed!==true||!validVersion(input.expectedVersion)||!hex(input.reviewToken)||!Number.isSafeInteger(input.reviewedAtMs)))throw new HttpsError('invalid-argument','Review the exact catalogue before saving.');
 const actorRef=db.doc('users/'+uid),configRef=db.doc(cfg),receiptRef=input.action==='save'?db.doc(receiptBase+hash([uid,input.reviewToken])):null;
 const first=await db.runTransaction(async tx=>{const [actor,config,receipt]=await Promise.all([tx.get(actorRef),tx.get(configRef),receiptRef?tx.get(receiptRef):Promise.resolve(null)]);check(actor,role);const current=state(config);
  if(receipt?.exists){const v=receipt.data();if(v?.actorUid!==uid||v.reviewToken!==input.reviewToken||v.expectedVersion!==input.expectedVersion||v.reviewedAtMs!==input.reviewedAtMs)return fail('Mapping receipt requires review.');return {actor,config,current,replayed:true as const,appliedVersion:Number(v.appliedVersion)};}
  return {actor,config,current,replayed:false as const,appliedVersion:0};
 },{readOnly:true});
 if(first.replayed)return {saved:true,replayed:true,version:first.appliedVersion,automationEnabled:false};
 if(input.action==='status')return db.runTransaction(async tx=>{const [a,c,g]=await tx.getAll(actorRef,configRef,db.doc('whatsappOrderServiceRuntime/activation'));check(a,role);const v=state(c),r=g.data(),m=c.data();const enabled=v.enabled&&r?.schema===1&&r.activationMode===m?.activationMode&&r.enabled===true&&r.mappingVersion===v.version&&Number.isSafeInteger(r.generation)&&r.generation>0&&r.enabledAtMs===m?.enabledAtMs&&r.accountId===scope.accountId&&r.phoneNumberId===scope.phoneNumberId;if(v.enabled&&!enabled||!v.enabled&&r?.enabled===true)return fail('Activation record requires review.');const canvasActive=enabled&&r?.activationMode==='visual_order_lifecycle_v1';return {version:v.version,automationEnabled:enabled&&!canvasActive,mappingEnabled:v.enabled,...(canvasActive?{canvasActive:true}:{}),...(r?.activationMode==='visual_order_lifecycle_v1'?{canvasControlled:true}:{}),configuredStages:Object.keys(m?.stages??{}).filter(x=>['confirmation','packing','packed','dispatched','delivered'].includes(x))};},{readOnly:true});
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
export const manageWhatsAppOrderServiceMapping=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime,secrets:[token,line]},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 return manageOrderServiceMapping(getFirestore(),req.auth.uid,String(req.auth.token.role??''),req.data,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line.value().trim()},fixedOrderCatalogueReader(token.value()));
});
