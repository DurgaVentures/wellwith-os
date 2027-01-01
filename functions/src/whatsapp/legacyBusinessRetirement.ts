import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot,type QueryDocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {validRecipe} from './legacyCrmRecipeModel.js';
const CRM='whatsappWorkflowRuntime/crmLead',CTWA='whatsappWorkflowRuntime/adInquiryEvidence',SETTINGS='crmAutomationRuntime/settings',DRAFTS='whatsappWorkflowDrafts';
const RECEIPTS='automationLegacyRetirementReceipts';
const retirementFields=['staleReassignmentEnabled','staleEnabledAt','staleSlaMinutes','overdueAlertsEnabled','overdueEnabledAt','reorderFollowUpsEnabled','reorderEnabledAt','reorderDays','reorderEligibleProductIds'] as const;
const references=['whatsappLinearWorkflowVersions','whatsappLinearWorkflowReviews','whatsappLinearWorkflowActivations','whatsappLinearRehearsalVersions'] as const;
const MAX=100;
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const owner=(d:DocumentSnapshot,role:string)=>d.get('status')==='active'&&d.get('role')===role&&['owner','super_admin'].includes(role);
const blocked=(msg:string):never=>{throw new HttpsError('failed-precondition',msg);};
function stable(v:unknown):unknown{if(Array.isArray(v))return v.map(stable);if(v&&typeof v==='object'){const d=v as Record<string,unknown>;return Object.fromEntries(Object.keys(d).sort().map(k=>[k,stable(d[k])]));}return v??null;}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
const version=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<Number.MAX_SAFE_INTEGER-1?Number(v):null;
const rev=(r:DocumentSnapshot)=>r.exists?version(r.get('version')):0;
function retired(crm:DocumentSnapshot,ctwa:DocumentSnapshot,settings:DocumentSnapshot){return crm.get('legacyBusinessRetired')===true&&crm.get('enabled')===false&&ctwa.get('legacyBusinessRetired')===true&&ctwa.get('enabled')===false&&ctwa.get('prepaidEnabled')===false&&settings.get('legacyBusinessRetired')===true&&retirementFields.every(k=>settings.get(k)===undefined);}
type DraftReview={id:string;revision:number;digest:string;versionIds:string[]};
type Candidate={doc:QueryDocumentSnapshot;versions:QueryDocumentSnapshot[];review:DraftReview};
async function readPlan(db:Firestore,tx:Transaction,uid:string,role:string){
 const [actor,crm,ctwa,settings,reorder,stale,overdue,rows]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc(CRM)),tx.get(db.doc(CTWA)),tx.get(db.doc(SETTINGS)),tx.get(db.doc('automationBusinessRoutes/crm_reorder')),tx.get(db.doc('automationBusinessRoutes/crm_stale')),tx.get(db.doc('automationBusinessRoutes/crm_overdue')),tx.get(db.collection(DRAFTS).limit(MAX+1))]);
 if(!owner(actor,role))throw new HttpsError('permission-denied','Verified active owner required.');
 if([reorder,stale,overdue].some(r=>r.exists))return blocked('A newer Canvas CRM route exists. Review its ownership separately; nothing removed.');
 if(rows.size>MAX)return blocked('Old draft inventory exceeds the exact review bound. Nothing removed.');
 const cV=rev(crm),aV=rev(ctwa),sV=rev(settings);if(cV===null||aV===null||sV===null)return blocked('Old configuration version needs review.');
 const candidates:Candidate[]=[];
 for(const d of rows.docs.filter(d=>validRecipe(d.data())).sort((a,b)=>a.id.localeCompare(b.id))){
  if(!uuid(d.id)||version(d.get('revision'))===null||Number(d.get('revision'))<1)return blocked('An old CRM recipe has an unknown identity or revision.');
  const refs=await Promise.all(references.map(k=>tx.get(db.collection(k).where('draftId','==',d.id).limit(1))));
  if(refs.some(r=>!r.empty))return blocked('An old CRM recipe references a separately protected publication. Nothing removed.');
  const sub=await d.ref.listCollections();
  // Older CRM authoring replaced the draft in-place, not a private version log.
  // Only explicit historical version docs of the same exact CRM recipe are deletable.
  if(sub.some(k=>k.id!=='versions'))return blocked('Old CRM recipe has separately scoped nested records. Review before deletion.');
  const vs=await tx.get(d.ref.collection('versions').limit(MAX+1));
  if(vs.size>MAX||vs.docs.some(v=>!validRecipe(v.data())||!Number.isSafeInteger(v.get('revision'))||Number(v.get('revision'))<1||v.get('draftId')!==undefined&&v.get('draftId')!==d.id))return blocked('Historical CRM definition needs exact review.');
  for(const v of vs.docs)if((await v.ref.listCollections()).length)return blocked('A historical CRM version contains nested records. Nothing removed.');
  const versions=vs.docs.sort((a,b)=>a.id.localeCompare(b.id)),review={id:d.id,revision:Number(d.get('revision')),digest:digest({definition:d.get('definition'),revision:d.get('revision'),fingerprint:d.get('fingerprint'),versions:versions.map(v=>({id:v.id,definition:v.get('definition'),revision:v.get('revision'),fingerprint:v.get('fingerprint')}))}),versionIds:versions.map(v=>v.id)};
  candidates.push({doc:d,versions,review});
 }
 if(candidates.reduce((n,c)=>n+1+c.versions.length,0)>MAX)return blocked('Exact old version deletion exceeds the review bound.');
 const activeDraft=crm.get('draftId');if(crm.get('enabled')===true&&(!uuid(activeDraft)||!candidates.some(x=>x.doc.id===activeDraft)))return blocked('Active legacy CRM definition is not in the exact retired recipe inventory.');
 // The protected caller cursor can advance concurrently with this review. Do
 // not include it in the retirement digest; the transaction preserves its latest value.
 const oldCRM=Object.fromEntries(Object.entries(crm.data()??{}).filter(([k])=>!['routingCursorUid','routingCursorDay'].includes(k)));
 const oldSettings=Object.fromEntries(retirementFields.map(k=>[k,settings.get(k)]));
 const plan={kind:'retire_legacy_business_v1',crmVersion:cV,ctwaVersion:aV,settingsVersion:sV,crmEnabled:crm.get('enabled')===true,ctwaEnabled:ctwa.get('enabled')===true,staleEnabled:settings.get('staleReassignmentEnabled')===true,overdueEnabled:settings.get('overdueAlertsEnabled')===true,reorderEnabled:settings.get('reorderFollowUpsEnabled')===true,drafts:candidates.map(c=>c.review),legacyConfigDigest:digest([oldCRM,ctwa.data()??{},oldSettings]),alreadyRetired:retired(crm,ctwa,settings)&&candidates.length===0};
 return {crm,ctwa,settings,candidates,plan,planDigest:digest(plan)};
}
export async function manageLegacyBusinessRetirement(db:Firestore,uid:string,role:string,input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new HttpsError('invalid-argument','Exact old automation retirement action required.');
 const i=input as Record<string,unknown>;const status=i.action==='legacyBusinessRetirementStatus',review=i.action==='reviewLegacyBusinessRetirement',apply=i.action==='retireLegacyBusiness';
 if(!['owner','super_admin'].includes(role)||!(status||review||apply)||!exact(i,apply?['action','expectedDigest','requestId','confirmed']:['action'])||apply&&(!uuid(i.requestId)||!hex(i.expectedDigest)||i.confirmed!==true))throw new HttpsError('invalid-argument','Exact owner-reviewed retirement required.');
 if(status){return db.runTransaction(async tx=>{const [a,c,t,s,rows]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc(CRM)),tx.get(db.doc(CTWA)),tx.get(db.doc(SETTINGS)),tx.get(db.collection(DRAFTS).limit(MAX+1))]);if(!owner(a,role))throw new HttpsError('permission-denied','Verified active owner required.');return {retired:retired(c,t,s)&&rows.size<=MAX&&!rows.docs.some(d=>validRecipe(d.data())),crmEnabled:c.get('enabled')===true,ctwaEnabled:t.get('enabled')===true,reorderEnabled:s.get('reorderFollowUpsEnabled')===true};},{readOnly:true});}
 if(review)return db.runTransaction(async tx=>{const r=await readPlan(db,tx,uid,role);return {plan:r.plan,planDigest:r.planDigest};},{readOnly:true});
 return db.runTransaction(async tx=>{
  const receipt=db.doc(RECEIPTS+'/'+digest([uid,i.requestId])),[a,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(receipt)]);if(!owner(a,role))throw new HttpsError('permission-denied','Verified active owner required.');
  if(prior.exists){if(prior.get('planDigest')!==i.expectedDigest)return blocked('Retirement request was used for different records.');return {retired:true,deletedDrafts:prior.get('deletedDrafts'),deletedVersions:prior.get('deletedVersions'),replayed:true};}
  const {crm,ctwa,settings,candidates,plan,planDigest}=await readPlan(db,tx,uid,role);
  if(planDigest!==i.expectedDigest)return blocked('Exact old configuration or version inventory changed. Review again.');
  if(plan.alreadyRetired)return {retired:true,deletedDrafts:0,deletedVersions:0,replayed:true};
  const stamp=FieldValue.serverTimestamp();
  // V4 requires these documents to EXIST and be exactly OFF; the CRM visual
  // adapter uses the existing round-robin cursor. No old recipe or ad/product
  // definition, enabledBy, prior activation pointer or template body survives.
  const cursor=Object.fromEntries(['routingCursorDay','routingCursorUid'].filter(k=>crm.get(k)!==undefined).map(k=>[k,crm.get(k)]));
  tx.set(crm.ref,{enabled:false,version:plan.crmVersion!+1,legacyBusinessRetired:true,...cursor,retiredAt:stamp});
  tx.set(ctwa.ref,{enabled:false,prepaidEnabled:false,version:plan.ctwaVersion!+1,legacyBusinessRetired:true,retiredAt:stamp});
  if(settings.exists)tx.update(settings.ref,{version:plan.settingsVersion!+1,legacyBusinessRetired:true,retiredAt:stamp,...Object.fromEntries(retirementFields.map(k=>[k,FieldValue.delete()]))});
  else tx.create(settings.ref,{version:1,legacyBusinessRetired:true,retiredAt:stamp});
  for(const c of candidates){for(const v of c.versions)tx.delete(v.ref);tx.delete(c.doc.ref);}
  const deletedDrafts=candidates.length,deletedVersions=candidates.reduce((n,c)=>n+c.versions.length,0);
  tx.create(receipt,{kind:'retire_legacy_business_v1',actorUid:uid,planDigest,deletedDrafts,deletedVersions,deletedDraftIds:candidates.map(c=>c.doc.id),deletedVersionRefs:candidates.flatMap(c=>c.versions.map(v=>v.ref.path)),createdAt:stamp});
  return {retired:true,deletedDrafts,deletedVersions,replayed:false};
 });
}
