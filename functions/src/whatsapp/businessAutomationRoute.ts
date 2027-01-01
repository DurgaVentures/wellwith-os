import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {parseGraph,validateGraph} from './automationWorkflowModel.js';
import {BUSINESS_RUNTIME_CAPABILITY,businessEventMatches,equivalentBusinessPlan,readBusinessPlan,type BusinessKind} from './businessAutomationGraph.js';
type Scope={accountId:string;phoneNumberId:string};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const scopeKeyFor=(scope:Scope)=>hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
const path=(kind:BusinessKind)=>'automationBusinessRoutes/'+kind;
const releasePath=(kind:BusinessKind)=>'automationBusinessRouteRelease/'+kind;
const stageReleasePath='automationBusinessRouteRelease/order_service_stage_v2';
export const BUSINESS_ADAPTER_REVISION='business_canvas_adapter_v1';
export const BUSINESS_STAGE_ADAPTER_REVISION='business_canvas_stage_adapter_v2';
const adapterExports=(kind:BusinessKind)=>kind==='invoice'?['captureEligibleInvoice','captureInvoiceAfterPermission']:['notifyWhatsAppOrderService'];
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const pos=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<Number.MAX_SAFE_INTEGER;
const kindOk=(k:unknown):k is BusinessKind=>k==='invoice'||k==='order_service';
const actorOk=(d:DocumentSnapshot,role?:string)=>d.get('status')==='active'&&['owner','super_admin'].includes(d.get('role'))&&(role===undefined||d.get('role')===role);
const sameScope=(d:DocumentSnapshot,scope:Scope)=>d.get('scopeKey')===scopeKeyFor(scope)&&d.get('scope.accountId')===scope.accountId&&d.get('scope.phoneNumberId')===scope.phoneNumberId;
const releaseReady=(d:DocumentSnapshot,scope:Scope,kind:BusinessKind)=>d.exists&&sameScope(d,scope)&&d.get('schema')===1&&d.get('kind')===kind&&d.get('adapterRevision')===BUSINESS_ADAPTER_REVISION&&d.get('verified')===true&&JSON.stringify(d.get('verifiedExports'))===JSON.stringify(adapterExports(kind));
const stageReleaseReady=(d:DocumentSnapshot,scope:Scope)=>d.exists&&sameScope(d,scope)&&d.get('schema')===1&&d.get('kind')==='order_service'&&d.get('adapterRevision')===BUSINESS_STAGE_ADAPTER_REVISION&&d.get('verified')===true&&JSON.stringify(d.get('verifiedExports'))===JSON.stringify(['manageAutomationWorkflowDrafts','manageWhatsAppOrderServiceActivation','manageWhatsAppOrderServiceMapping','notifyWhatsAppOrderService']);
const exact=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const error=()=>new HttpsError('failed-precondition','Published business workflow or migration state changed. Refresh and review again.');
function readPublished(v:DocumentSnapshot,kind:BusinessKind,scope:Scope,version:number,digest:string){
 if(!v.exists||v.get('kind')!=='published_review'||v.get('scopeKey')!==scopeKeyFor(scope)||v.get('capability')!==BUSINESS_RUNTIME_CAPABILITY||v.get('executionEnabled')!==false||v.get('publicationEnabled')!==false||v.get('publicationVersion')!==version||v.get('digest')!==digest)return null;
 const graph=parseGraph(v.get('graph'));if(!graph||hash(graph)!==digest||validateGraph(graph).length)return null;const plan=readBusinessPlan(graph);return plan?.kind===kind?plan:null;
}
type Decision={mode:'legacy'|'visual'|'held';generation:number;digest:string|null;allowed:boolean};
const hold=(generation=0):Decision=>({mode:'held',generation,digest:null,allowed:false});
/** The existing transaction/receipt queue is the only dispatch owner. Absent route is exactly legacy.
 * An invalid or changed visual binding NEVER falls back to a duplicate legacy send. */
export async function readBusinessRoute(db:Firestore,tx:Transaction,kind:BusinessKind,scope:Scope,eventAtMs:number,key:string):Promise<Decision>{
 const r=await tx.get(db.doc(path(kind)));if(!r.exists)return {mode:'legacy',generation:0,digest:null,allowed:true};
 const gen=r.get('generation'),at=r.get('effectiveAtMs');if(!sameScope(r,scope)||r.get('schema')!==1||!pos(gen)||!pos(at)||!pos(eventAtMs)||eventAtMs<=at)return hold(gen);
 if(r.get('mode')==='legacy')return {mode:'legacy',generation:gen,digest:null,allowed:true};
 const id=r.get('workflowId'),version=r.get('publicationVersion'),digest=r.get('digest'),owner=r.get('boundBy');if(r.get('mode')!=='visual'||!uuid(id)||!pos(version)||!hex(digest)||typeof owner!=='string'||!owner||owner.includes('/')||owner.length>128)return hold(gen);
 const ref=db.doc('automationWorkflows/'+id),[root,v,actor,release]=await tx.getAll(ref,ref.collection('versions').doc('published-'+version),db.doc('users/'+owner),db.doc(releasePath(kind)));
 if(!releaseReady(release,scope,kind)||!sameScope(root,scope)||root.get('archived')===true||root.get('deletionLocked')===true||!actorOk(actor))return hold(gen);
 const plan=readPublished(v,kind,scope,version,digest);if(!plan)return hold(gen);
 if(plan.layoutVersion===2&&!stageReleaseReady(await tx.get(db.doc(stageReleasePath)),scope))return hold(gen);
 return {mode:'visual',generation:gen,digest,allowed:businessEventMatches(plan,key)};
}
export const sameBusinessRoute=(a:Decision,b:Decision)=>a.allowed&&b.allowed&&a.mode===b.mode&&a.generation===b.generation&&a.digest===b.digest;
/** Only explicit owner action binds an already-published graph; no automatic migration on deploy.
 * First cutover must be behavior-equivalent. Later changes are explicit, immutable publications.
 * The existing transport enable/STOP/consent/config gates remain untouched. */
export async function manageBusinessWorkflowRoute(db:Firestore,uid:string,role:string,scope:Scope,input:unknown,clock=Date.now){
 if(!input||typeof input!=='object'||Array.isArray(input))throw error();const i=input as Record<string,unknown>,kind=i.kind;if(!kindOk(kind)||!uuid(i.workflowId)||!['owner','super_admin'].includes(role))throw error();
 const status=i.action==='businessRouteStatus',activate=i.action==='activateBusinessWorkflow',rollback=i.action==='rollbackBusinessWorkflow',pause=i.action==='pauseBusinessWorkflow';
 if(status?!exact(i,['action','workflowId','kind']):!activate&&!rollback&&!pause||!exact(i,activate?['action','workflowId','kind','expectedGeneration','expectedVersion','expectedDigest','confirmed']:['action','workflowId','kind','expectedGeneration','confirmed'])||i.confirmed!==true||!Number.isSafeInteger(i.expectedGeneration)||Number(i.expectedGeneration)<0||activate&&(!pos(i.expectedVersion)||!hex(i.expectedDigest)))throw error();
 const root=db.doc('automationWorkflows/'+i.workflowId),route=db.doc(path(kind)),actor=db.doc('users/'+uid),transport=db.doc(kind==='invoice'?'whatsappInvoiceConfig/delivery':'whatsappOrderServiceRuntime/config'),gate=db.doc(kind==='invoice'?'whatsappInvoiceConfig/intake':'whatsappOrderServiceRuntime/activation');
 return db.runTransaction(async tx=>{
  const [a,r,b,c,g,release]=await tx.getAll(actor,root,route,transport,gate,db.doc(releasePath(kind)));if(!actorOk(a,role)||!sameScope(r,scope)||r.get('archived')===true||r.get('deletionLocked')===true)throw new HttpsError('permission-denied','Verified active owner required.');
  const generation=b.exists?b.get('generation'):0,mode=b.exists?b.get('mode'):'legacy';if(b.exists&&(!sameScope(b,scope)||b.get('schema')!==1||!pos(generation)||!['legacy','visual','off'].includes(mode)))throw error();
  const version=r.get('publicationVersion'),digest=r.get('publishedDigest');let plan=null;
  if(pos(version)&&hex(digest))plan=readPublished(await tx.get(root.collection('versions').doc('published-'+version)),kind,scope,version,digest);
  const transportEnabled=c.get('enabled')===true&&(kind==='invoice'||g.get('enabled')===true);
  const boundHere=mode==='visual'&&b.get('workflowId')===i.workflowId;
  const baseReady=releaseReady(release,scope,kind);
  const stageRelease=kind==='order_service'?await tx.get(db.doc(stageReleasePath)):null;
  const stageReady=stageRelease!==null&&stageReleaseReady(stageRelease,scope);
  const cutoverReady=baseReady&&(plan?.layoutVersion!==2||stageReady);
  // The currently bound version can be v1 while a v2 draft/publication waits.
  // Do not report the older binding held merely because v2 is not released.
  let boundReady=false;
  if(boundHere&&pos(b.get('publicationVersion'))&&hex(b.get('digest'))){const bound=readPublished(await tx.get(root.collection('versions').doc('published-'+b.get('publicationVersion'))),kind,scope,b.get('publicationVersion'),b.get('digest'));boundReady=baseReady&&!!bound&&(bound?.layoutVersion!==2||stageReady);}
  const result={kind,mode,generation,cutoverReady,boundReady,boundHere,boundVersion:boundHere?b.get('publicationVersion'):null,transportEnabled,publicationVersion:plan?version:null,digest:plan?digest:null,firstCutoverEquivalent:!!plan&&equivalentBusinessPlan(plan)};
  if(status)return result;
  if(i.expectedGeneration!==generation||generation>=999999)throw error();
  if(activate&&(!cutoverReady||!plan||version!==i.expectedVersion||digest!==i.expectedDigest||mode==='visual'&&!boundHere||mode==='legacy'&&!equivalentBusinessPlan(plan)))throw error();
  if((rollback||pause)&&(!boundHere||mode!=='visual'))throw error();
  const now=clock();if(!pos(now)||b.exists&&now<=b.get('effectiveAtMs'))throw error();
  const next={schema:1,scopeKey:scopeKeyFor(scope),scope,mode:activate?'visual':pause?'off':'legacy',generation:generation+1,effectiveAtMs:now,boundBy:uid,...(activate?{workflowId:i.workflowId,publicationVersion:version,digest}:{}),updatedAt:FieldValue.serverTimestamp()};
  tx.set(route,next);tx.create(route.collection('history').doc(String(generation+1)),{...next,previous: b.exists?{mode,generation,workflowId:b.get('workflowId')??null,publicationVersion:b.get('publicationVersion')??null,digest:b.get('digest')??null}:null});
  return {...result,mode:next.mode,generation:next.generation,boundHere:activate,boundReady:activate?cutoverReady:false,boundVersion:activate?version:null};
 },status?{readOnly:true}:undefined);
}
