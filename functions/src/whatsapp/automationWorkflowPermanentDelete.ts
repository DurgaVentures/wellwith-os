/** Exact never-published authoring draft deletion only; no recursive deletion. */
import {createHash} from 'node:crypto';
import {getApps} from 'firebase-admin/app';
import {FieldValue,getFirestore,Timestamp,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {parseGraph} from './automationWorkflowModel.js';
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(x);
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const num=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0;
const uidOk=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=128&&!x.includes('/');
const stamp=(x:unknown):number[]|null=>x instanceof Timestamp?[x.seconds,x.nanoseconds]:null;
const sameStamp=(a:unknown,b:unknown)=>!!stamp(a)&&JSON.stringify(stamp(a))===JSON.stringify(stamp(b));
const compareStamp=(a:unknown,b:unknown)=>{const x=stamp(a)??[0,0],y=stamp(b)??[0,0];return x[0]-y[0]||x[1]-y[1];};
const rev=(d:DocumentSnapshot)=>d.updateTime?[d.updateTime.seconds,d.updateTime.nanoseconds]:null;
const own=(d:DocumentSnapshot,role:string)=>d.get('status')==='active'&&d.get('role')===role&&['owner','super_admin'].includes(role);
const fail=(m:string)=>new HttpsError('failed-precondition',m),invalid=()=>new HttpsError('invalid-argument','Review the exact draft before permanent deletion.'),denied=()=>new HttpsError('permission-denied','Verified Owner or Super Admin required.');
type Scope={accountId:string;phoneNumberId:string};
type Row=FirebaseFirestore.DocumentData;
const keys=(r:Row,allowed:string[])=>Object.keys(r).every(k=>allowed.includes(k));
const lineageKeys=['derivedFromWorkflowId','derivedFromPublicationVersion','derivedFromGraphDigest','derivedFromActivationEpoch'];
const lineageOf=(r:Row)=>Object.fromEntries(lineageKeys.filter(k=>r[k]!==undefined).map(k=>[k,r[k]]));
const validLineage=(r:Row)=>Object.keys(r).length===0||Object.keys(r).length===4&&uuid(r.derivedFromWorkflowId)&&num(r.derivedFromPublicationVersion)&&r.derivedFromPublicationVersion>0&&hex(r.derivedFromGraphDigest)&&num(r.derivedFromActivationEpoch)&&r.derivedFromActivationEpoch>0;
const rootKeys=['schemaVersion','scopeKey','scope','name','draftRevision','draftDigest','draftGraph','publicationVersion','activeVersion','activationState','activationEpoch','updatedAt','updatedBy','createdAt','createdBy','archived','archivedAt','archivedBy','lastArchiveChangeAt','lastArchiveChangeBy','deletionLocked','draftOnlyProvenance',...lineageKeys];
const versionKeys=['schemaVersion','kind','revision','scopeKey','graph','digest','createdAt','createdBy','publicationEnabled','executionEnabled','restoredFromRevision',...lineageKeys];
const receiptKeys=['fingerprint','revision','createdAt','actorUid','archived'];
const MAX_VERSIONS=100,MAX_RECEIPTS=300;
export const WORKFLOW_PERMANENT_DELETE_RELEASE_ENABLED=false;
export const workflowTombstonePath=(id:string)=>'automationWorkflowTombstones/'+id;
function availability(db:Firestore){
 const a=getApps().find(x=>x.name==='[DEFAULT]');if(!a||getFirestore(a)!==db)return {review:false,remove:false};
 const demo=a.options.projectId==='demo-automation-workflow-phase1'&&process.env.GCLOUD_PROJECT==='demo-automation-workflow-phase1'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080';
 const prod=a.options.projectId==='wellwithosnew'&&process.env.GCLOUD_PROJECT==='wellwithosnew'&&(!process.env.GOOGLE_CLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT==='wellwithosnew')&&!process.env.FIRESTORE_EMULATOR_HOST&&!process.env.FIREBASE_AUTH_EMULATOR_HOST&&process.env.FUNCTIONS_EMULATOR!=='true';
 return {review:demo||prod,remove:demo||prod&&WORKFLOW_PERMANENT_DELETE_RELEASE_ENABLED};
}
type Block='not_found'|'published_or_active'|'history_unverified'|'bounded_limit'|'reference_exists'|'unknown_descendants';
type Proof={ok:true;source:'creation_marker'|'verified_legacy_history';root:DocumentSnapshot;versions:DocumentSnapshot[];receipts:DocumentSnapshot[];digest:string;revision:number}|{ok:false;reason:Block};
const blocked=(reason:Block):Proof=>({ok:false,reason});
/** Exact original create receipt and complete revision/restore/archive chain.
 * #710 required prior publicationVersion=0, #714 preserved version thereafter.
 * Missing/malformed provenance, unknown fields, or a history gap always holds. */
function proveChain(root:DocumentSnapshot,v:DocumentSnapshot[],receipts:DocumentSnapshot[],sk:string,w:string):Proof{
 const r=root.data();if(!r)return blocked('not_found');
 if(r.publicationVersion!==0||r.activationEpoch!==0||r.activationState!=='off'||r.activeVersion!==null||r.deletionLocked===true)return blocked('published_or_active');
 if(!keys(r,rootKeys)||r.schemaVersion!==1||r.scopeKey!==sk||!num(r.draftRevision)||r.draftRevision<1||r.draftRevision>MAX_VERSIONS||!hex(r.draftDigest)||!uidOk(r.createdBy)||!uidOk(r.updatedBy)||!stamp(r.createdAt)||!stamp(r.updatedAt)||r.archived!==undefined&&typeof r.archived!=='boolean'||v.length!==r.draftRevision||receipts.length<r.draftRevision||receipts.length>MAX_RECEIPTS)return blocked('history_unverified');
 const versions=[...v].sort((a,b)=>Number(a.get('revision'))-Number(b.get('revision'))),byRev=new Map<number,DocumentSnapshot>(),used=new Set<string>(),lineage=lineageOf(r);
 if(!validLineage(lineage)||lineage.derivedFromWorkflowId===w)return blocked('history_unverified');
 for(const d of receipts){const x=d.data()!;if(!hex(d.id)||!keys(x,receiptKeys)||!hex(x.fingerprint)||!uidOk(x.actorUid)||!stamp(x.createdAt)||!num(x.revision)||x.revision<1||x.revision>r.draftRevision)return blocked('history_unverified');}
 for(let idx=0;idx<versions.length;idx++){
  const d=versions[idx],x=d.data()!,n=idx+1,g=parseGraph(x.graph),lin=lineageOf(x),restored=x.restoredFromRevision;
  if(!keys(x,versionKeys)||d.id!=='draft-'+n||x.schemaVersion!==1||x.kind!=='draft_snapshot'||x.scopeKey!==sk||x.revision!==n||x.publicationEnabled!==false||x.executionEnabled!==false||!g||hash(g)!==x.digest||!uidOk(x.createdBy)||!stamp(x.createdAt)||!validLineage(lin)||n===1&&JSON.stringify(lin)!==JSON.stringify(lineage)||n>1&&Object.keys(lin).length)return blocked('history_unverified');
  if(restored!==undefined&&(!num(restored)||restored<1||restored>=n||byRev.get(restored)?.get('digest')!==x.digest))return blocked('history_unverified');
  const fp=hash(restored!==undefined?[sk,n-1,x.digest,'restore',restored]:Object.keys(lin).length?[sk,n-1,x.digest,'from-active',lin]:[sk,n-1,x.digest]);
  const matches=receipts.filter(z=>z.get('archived')===undefined&&z.get('revision')===n&&z.get('fingerprint')===fp&&z.get('actorUid')===x.createdBy&&sameStamp(z.get('createdAt'),x.createdAt));
  if(matches.length!==1||used.has(matches[0].id))return blocked('history_unverified');used.add(matches[0].id);byRev.set(n,d);
 }
 const first=versions[0],last=versions.at(-1)!,g=parseGraph(r.draftGraph);
 if(first.get('createdBy')!==r.createdBy||!sameStamp(first.get('createdAt'),r.createdAt)||!g||g.name!==r.name||hash(g)!==r.draftDigest||last.get('digest')!==r.draftDigest)return blocked('history_unverified');
 const archives=receipts.filter(d=>!used.has(d.id)),timeline=[...versions.map(doc=>({kind:'version',doc})),...archives.map(doc=>({kind:'archive',doc}))].sort((a,b)=>compareStamp(a.doc.get('createdAt'),b.doc.get('createdAt')));
 let revision=0,archived=false,previous:DocumentSnapshot|undefined,lastArchive:DocumentSnapshot|undefined;
 for(const event of timeline){const x=event.doc.data()!;if(previous&&sameStamp(previous.get('createdAt'),x.createdAt))return blocked('history_unverified');previous=event.doc;
  if(event.kind==='version'){if(archived||x.revision!==revision+1)return blocked('history_unverified');revision++;}
  else{if(typeof x.archived!=='boolean'||x.archived===archived||x.revision!==revision||x.fingerprint!==hash([sk,'archive',revision,archived,x.archived]))return blocked('history_unverified');archived=x.archived;lastArchive=event.doc;}
 }
 if(revision!==r.draftRevision||(r.archived===true)!==archived||!previous||!sameStamp(previous.get('createdAt'),r.updatedAt)||(previous.get('createdBy')??previous.get('actorUid'))!==r.updatedBy)return blocked('history_unverified');
 if(lastArchive){if(!sameStamp(r.lastArchiveChangeAt,lastArchive.get('createdAt'))||r.lastArchiveChangeBy!==lastArchive.get('actorUid')||archived&&(!sameStamp(r.archivedAt,lastArchive.get('createdAt'))||r.archivedBy!==lastArchive.get('actorUid'))||!archived&&(r.archivedAt!==null||r.archivedBy!==null))return blocked('history_unverified');}
 else if(r.lastArchiveChangeAt!==undefined||r.lastArchiveChangeBy!==undefined||r.archivedAt!=null||r.archivedBy!=null)return blocked('history_unverified');
 let source:'creation_marker'|'verified_legacy_history'='verified_legacy_history';
 if(r.draftOnlyProvenance!==undefined){const p=r.draftOnlyProvenance;if(!p||Object.keys(p).sort().join(',')!=='creationFingerprint,kind,schema'||p.schema!==1||p.kind!=='never_published_authoring'||p.creationFingerprint!==receipts.find(z=>z.get('revision')===1&&z.get('archived')===undefined)?.get('fingerprint'))return blocked('history_unverified');source='creation_marker';}
 return {ok:true,source,root,versions,receipts,digest:r.draftDigest,revision:r.draftRevision};
}
async function inspect(db:Firestore,tx:Transaction,uid:string,role:string,s:Scope,w:string):Promise<Proof>{
 const sk=hash(['automation-authoring-v1',s.accountId,s.phoneNumberId]),ref=db.doc('automationWorkflows/'+w),head=db.doc('automationWorkflowRuntime/'+sk);
 const [a,r,v,p,runs,t]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('versions').limit(MAX_VERSIONS+1)),tx.get(ref.collection('receipts').limit(MAX_RECEIPTS+1)),tx.get(ref.collection('runs').limit(1)),tx.get(db.doc(workflowTombstonePath(w)))]);
 if(!own(a,role))throw denied();if(t.exists||!r.exists)return blocked('not_found');if(r.get('scope.accountId')!==s.accountId||r.get('scope.phoneNumberId')!==s.phoneNumberId)return blocked('history_unverified');
 if(v.size>MAX_VERSIONS||p.size>MAX_RECEIPTS)return blocked('bounded_limit');if(!runs.empty)return blocked('reference_exists');
 const proof=proveChain(r,v.docs,p.docs,sk,w);if(!proof.ok)return proof;
 const direct=[head,db.doc('whatsappWorkflowRuntime/crmLead'),db.doc('whatsappWorkflowRuntime/adInquiryEvidence'),db.doc('whatsappLinearWorkflowActivations/'+hash(['linear-scope-v1',s.accountId,s.phoneNumberId])),db.doc('automationVisualCheckoutProviderProofs/'+sk),db.doc('automationVisualCheckoutMerchantProfiles/'+sk),db.doc('whatsappOrderServiceRuntime/activation')];
 if((await tx.getAll(...direct)).some(x=>['workflowId','draftId','graphId'].some(k=>x.get(k)===w)))return blocked('reference_exists');
 const [legacy,legacyGraph]=await tx.getAll(db.doc('whatsappWorkflowDrafts/'+w),db.doc('whatsappGraphRuntimeHeads/'+w));if(legacy.exists||legacyGraph.exists)return blocked('reference_exists');
 const qs=[head.collection('customerActivations').where('workflowId','==',w),head.collection('ownerRuns').where('workflowId','==',w),db.doc('whatsappOrderServiceRuntime/activation').collection('canvasVersions').where('workflowId','==',w),
 ...['automationVisualWorkflowClaims','automationVisualWorkflowSessions','automationVisualWorkflowAttempts','whatsappLinearWorkflowOutbox','whatsappLinearWorkflowAccepted','whatsappWorkflowRuns','automationVisualCheckoutIdentityReceipts','whatsappOwnerSignedChallengeReceipts'].map(c=>db.collection(c).where('workflowId','==',w)),
 db.collection('automationVisualCheckoutIntents').where('confirmation.workflowId','==',w),db.collection('customerStoreOrders').where('visualCheckout.workflowId','==',w),db.collection('automationWorkflows').where('derivedFromWorkflowId','==',w)];
 if((await Promise.all(qs.map(q=>tx.get(q.limit(1))))).some(x=>!x.empty))return blocked('reference_exists');return proof;
}
async function descendants(p:Extract<Proof,{ok:true}>){
 const sub=await p.root.ref.listCollections();if(sub.some(c=>!['versions','receipts','runs'].includes(c.id)))return false;
 const [v,r,runs]=await Promise.all([p.root.ref.collection('versions').listDocuments(),p.root.ref.collection('receipts').listDocuments(),p.root.ref.collection('runs').listDocuments()]);
 if(v.length!==p.versions.length||r.length!==p.receipts.length||runs.length!==0||v.some(x=>!p.versions.some(d=>d.id===x.id))||r.some(x=>!p.receipts.some(d=>d.id===x.id)))return false;
 const docs=[...p.versions,...p.receipts];for(let i=0;i<docs.length;i+=15){const nested=await Promise.all(docs.slice(i,i+15).map(d=>d.ref.listCollections()));if(nested.some(c=>c.length))return false;}return true;
}
const token=(p:Extract<Proof,{ok:true}>,uid:string,s:Scope,w:string,when:number)=>hash(['workflow-permanent-delete-v1',uid,s,w,when,p.source,p.revision,p.digest,rev(p.root),[...p.versions,...p.receipts].map(d=>[d.ref.path,rev(d)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]);
export async function manageWorkflowPermanentDelete(db:Firestore,uid:string,role:string,s:Scope,i:any,clock=Date.now){
 const available=availability(db);if(!available.review||i?.action==='deletePermanent'&&!available.remove)throw fail('Permanent delete is not released.');
 if(!uidOk(uid)||!['owner','super_admin'].includes(role))throw denied();const action=i?.action,w=i?.workflowId;
 if(!uuid(w)||!num(i.expectedRevision)||i.expectedRevision<1||Object.keys(i).sort().join(',')!==(action==='reviewPermanentDelete'?'action,expectedRevision,workflowId':action==='deletePermanent'?'action,confirmed,expectedDigest,expectedRevision,requestId,reviewToken,reviewedAtMs,workflowId':'')||action==='deletePermanent'&&(i.confirmed!==true||!uuid(i.requestId)||!hex(i.reviewToken)||!hex(i.expectedDigest)||!num(i.reviewedAtMs)))throw invalid();
 const tomb=db.doc(workflowTombstonePath(w)),actor=db.doc('users/'+uid),fp=action==='deletePermanent'?hash([uid,s,w,i.expectedRevision,i.expectedDigest,i.reviewToken,i.reviewedAtMs,i.requestId]):null;
 if(action==='deletePermanent'){const old=await db.runTransaction(async tx=>{const [a,t]=await tx.getAll(actor,tomb);if(!own(a,role))throw denied();if(!t.exists)return null;if(t.get('fingerprint')!==fp)throw fail('Workflow ID already permanently deleted.');return {deleted:true,workflowId:w,replayed:true};},{readOnly:true});if(old)return old;if(clock()<i.reviewedAtMs||clock()-i.reviewedAtMs>300000)throw fail('Deletion review expired. Review again.');}
 const first=await db.runTransaction(tx=>inspect(db,tx,uid,role,s,w),{readOnly:true});
 if(!first.ok){if(action==='reviewPermanentDelete')return {eligible:false,reason:first.reason};throw fail('Draft or references changed. Review again.');}
 if(first.revision!==i.expectedRevision||!await descendants(first)){if(action==='reviewPermanentDelete')return {eligible:false,reason:'unknown_descendants'};throw fail('Draft or descendant scope changed. Review again.');}
 const when=action==='reviewPermanentDelete'?clock():i.reviewedAtMs;
 if(action==='reviewPermanentDelete'){const again=await db.runTransaction(tx=>inspect(db,tx,uid,role,s,w),{readOnly:true});if(!again.ok||token(first,uid,s,w,when)!==token(again,uid,s,w,when))return {eligible:false,reason:'history_unverified'};
  return {eligible:true,deletionAvailable:available.remove,workflowId:w,source:first.source,expectedRevision:first.revision,expectedDigest:first.digest,reviewToken:token(first,uid,s,w,when),reviewedAtMs:when,versions:first.versions.length,receipts:first.receipts.length};}
 if(first.digest!==i.expectedDigest||token(first,uid,s,w,when)!==i.reviewToken)throw fail('Exact deletion review changed. Review again.');
 return db.runTransaction(async tx=>{const [a,prior]=await tx.getAll(actor,tomb);if(!own(a,role))throw denied();if(prior.exists){if(prior.get('fingerprint')!==fp)throw fail('Workflow ID already permanently deleted.');return {deleted:true,workflowId:w,replayed:true};}
  const exact=await inspect(db,tx,uid,role,s,w);if(!exact.ok||exact.revision!==i.expectedRevision||exact.digest!==i.expectedDigest||token(exact,uid,s,w,when)!==i.reviewToken||clock()-when>300000)throw fail('Exact deletion review changed. Review again.');
  for(const x of [...exact.versions,...exact.receipts])tx.delete(x.ref);tx.delete(exact.root.ref);
  tx.create(tomb,{schema:1,scopeKey:hash(['automation-authoring-v1',s.accountId,s.phoneNumberId]),workflowId:w,revision:exact.revision,graphDigest:exact.digest,proofSource:exact.source,deletedVersions:exact.versions.length,deletedReceipts:exact.receipts.length,fingerprint:fp,deletedBy:uid,deletedAt:FieldValue.serverTimestamp()});
  return {deleted:true,workflowId:w,replayed:false};});
}
