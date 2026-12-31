import {createHash} from 'node:crypto';
import {getApps} from 'firebase-admin/app';
import {getFirestore,type Firestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';
import {parseGraph,validateGraph} from './automationWorkflowModel.js';
import {isAllOrderStages,ORDER_LIFECYCLE_STAGES,ORDER_STAGE_ACTION} from './orderLifecycleCanvasModel.js';

export const ORDER_LIFECYCLE_CANVAS_MODE='visual_order_lifecycle_v1';
export const ORDER_LIFECYCLE_CANVAS_RELEASE_ENABLED=false;
export const lifecycleHash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const lifecycleScopeKey=(scope:{accountId:string;phoneNumberId:string})=>lifecycleHash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
export const lifecycleUuid=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(x);
export const lifecycleHex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const lifecycleGeneration=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>0&&Number(x)<Number.MAX_SAFE_INTEGER;
type Scope={accountId:string;phoneNumberId:string};
export function orderLifecycleCanvasAvailable(db:Firestore){
 const app=getApps().find(a=>a.name==='[DEFAULT]');if(!app||getFirestore(app)!==db)return false;
 const p=app.options.projectId;
 // Exact isolated emulator only. Production requires a separate reviewed release.
 if(p==='demo-wa-order-service'&&process.env.GCLOUD_PROJECT===p&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:18517')return true;
 return ORDER_LIFECYCLE_CANVAS_RELEASE_ENABLED&&p==='wellwithosnew'&&process.env.GCLOUD_PROJECT===p&&!process.env.FIRESTORE_EMULATOR_HOST&&process.env.FUNCTIONS_EMULATOR!=='true';
}
export const canvasVersionPath=(generation:number)=>'whatsappOrderServiceRuntime/activation/canvasVersions/'+generation;
export function exactLifecycleGraph(value:unknown,digest:unknown){
 const g=parseGraph(value);
 if(!g||!lifecycleHex(digest)||lifecycleHash(g)!==digest||validateGraph(g).length||g.nodes.length!==7||g.edges.length!==10||g.nodes.filter(isAllOrderStages).length!==1||g.nodes.filter(n=>n.data.kind===ORDER_STAGE_ACTION).length!==5||g.nodes.filter(n=>n.data.kind==='end').length!==1)return null;
 return g;
}
export function lifecycleMappingDigest(config:DocumentData|undefined){
 if(!config||Object.keys(config.stages??{}).length!==5||!lifecycleGeneration(config.version))return null;
 const rows=ORDER_LIFECYCLE_STAGES.map(s=>{const r=config.stages[s.id];return r?.name===s.template&&typeof r.templateId==='string'&&/^[0-9]{5,32}$/.test(r.templateId)&&r.language==='en'&&lifecycleHex(r.componentDigest)&&Number.isSafeInteger(r.verifiedAtMs)&&r.verifiedAtMs>0?[s.id,r.templateId,r.name,r.language,r.componentDigest,r.verifiedAtMs]:null;});
 return rows.some(r=>r===null)?null:lifecycleHash([config.version,config.accountId,config.phoneNumberId,rows]);
}
/** A canvas gate is distinct from the legacy gate but occupies the same singleton
 * activation and sender claim. No independent queue, provider or runtime head. */
export async function readExactOrderLifecycleCanvasGate(db:Firestore,tx:Transaction,c:DocumentData|undefined,g:DocumentData|undefined,scope:Scope,eventAtMs:number){
 if(c?.activationMode===undefined&&g?.activationMode===undefined)return {mode:'legacy' as const};
 if(!orderLifecycleCanvasAvailable(db)||c?.enabled!==true||g?.enabled!==true||c?.stopIntakeReviewed!==true||g?.mappingVersion!==c?.version||c?.enabledAtMs!==g?.enabledAtMs||c?.enabledBy!==g?.enabledBy||c?.activationMode!==ORDER_LIFECYCLE_CANVAS_MODE||g?.activationMode!==ORDER_LIFECYCLE_CANVAS_MODE||!lifecycleGeneration(g.generation)||!lifecycleUuid(g.workflowId)||!lifecycleGeneration(g.draftRevision)||!lifecycleHex(g.graphDigest)||!lifecycleHex(g.mappingDigest)||g.mappingDigest!==lifecycleMappingDigest(c)||!lifecycleGeneration(g.enabledAtMs)||eventAtMs<=g.enabledAtMs)return null;
 const scopeKey=lifecycleScopeKey(scope),root=db.doc('automationWorkflows/'+g.workflowId);
 const [v,r,d]=await tx.getAll(db.doc(canvasVersionPath(g.generation)),root,root.collection('versions').doc('draft-'+g.draftRevision));
 const x=v.data();
 if(!x||x.schema!==1||x.activationMode!==ORDER_LIFECYCLE_CANVAS_MODE||x.scopeKey!==scopeKey||x.workflowId!==g.workflowId||x.generation!==g.generation||x.draftRevision!==g.draftRevision||x.graphDigest!==g.graphDigest||x.mappingDigest!==g.mappingDigest||x.enabledAtMs!==g.enabledAtMs||x.enabledBy!==g.enabledBy||x.mappingVersion!==c.version||
    !exactLifecycleGraph(x.graph,x.graphDigest)||!r.exists||r.get('scopeKey')!==scopeKey||r.get('scope.accountId')!==scope.accountId||r.get('scope.phoneNumberId')!==scope.phoneNumberId||r.get('orderLifecycleActiveGeneration')!==g.generation||r.get('archived')===true||r.get('deletionLocked')===true||!d.exists||d.get('kind')!=='draft_snapshot'||d.get('scopeKey')!==scopeKey||d.get('revision')!==g.draftRevision||d.get('digest')!==g.graphDigest||d.get('publicationEnabled')!==false||d.get('executionEnabled')!==false||!exactLifecycleGraph(d.get('graph'),g.graphDigest))return null;
 return {mode:'canvas' as const,workflowId:g.workflowId as string,graphDigest:g.graphDigest as string,revision:g.draftRevision as number,generation:g.generation as number};
}
