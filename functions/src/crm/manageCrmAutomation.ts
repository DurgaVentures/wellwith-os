import {createHash} from 'node:crypto';
import {getFirestore,Timestamp,FieldValue,type Firestore} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {CRM_AUTOMATION_SETTINGS,CRM_INDEX_REVISION,crmAutomationConfig} from './crmAutomationConfig.js';
import {configuredProductReorderDays} from '../products/productReorderPolicy.js';
import {auditCrmChatAssignmentDrift} from '../whatsapp/crmChatAssignmentAudit.js';
import {parseCallerRoster,activeCallerRole} from './crmCallerRoster.js';
import {CRM_OPEN_STAGES} from './crmTelecallingSchema.js';
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
// Release evidence: #701 run 52808209585 successfully deployed the shared RR
// capture and both reorder handlers; #724 run 52914028957 confirmed both reorder
// handlers but Cloud Scheduler update returned 403 for BOTH periodic jobs.
// This is a deployment-readiness gate, not a claim about scheduler existence.
const featureAvailability={roundRobinWorkload:true,reorder:true,stale:false,overdue:false} as const;
const schedulerHold='Scheduled worker deployment not verified. Automatic stale reassignment and overdue alerts remain unavailable until the scheduler release succeeds.';
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const sameIds=(a:string[],b:string[])=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const owner=(d:any,role:string)=>d?.status==='active'&&['owner','super_admin'].includes(role)&&d.role===role;
async function probeIndexes(db:Firestore,uid:string){
 const leads=db.collection('leads'),own=leads.where('assignedToUid','==',uid),now=Timestamp.now(),day=new Date(Date.now()+19800000).toISOString().slice(0,10),tasks=db.collection('crmReorderFollowUps'),activity=db.collectionGroup('activities');
 await Promise.all([
 own.where('stage','in',[...CRM_OPEN_STAGES]).where('nextFollowUpAt','<=',now).orderBy('nextFollowUpAt').limit(1).get(),
 leads.where('stage','in',[...CRM_OPEN_STAGES]).where('nextFollowUpAt','<=',now).orderBy('nextFollowUpAt').limit(1).get(),
 own.where('stage','==','new').limit(1001).count().get(),
 own.where('stage','==','new').orderBy('createdAt').limit(1).get(),leads.where('stage','==','new').orderBy('createdAt').limit(1).get(),
 tasks.where('assignedToUid','==',uid).where('state','==','open').where('dueAt','<=',now).orderBy('dueAt').limit(1).get(),
 tasks.where('state','==','open').where('dueAt','<=',now).orderBy('dueAt').limit(1).get(),
 activity.where('type','==','call').where('createdAt','<=',now).orderBy('createdAt').limit(1).get(),
 activity.where('createdBy','==',uid).where('type','==','call').where('createdAt','<=',now).orderBy('createdAt').limit(1).get(),
 own.where('stage','in',[...CRM_OPEN_STAGES]).where('followUpDate','<=',day).orderBy('followUpDate').limit(1).get(),
 leads.where('stage','in',[...CRM_OPEN_STAGES]).where('followUpDate','<=',day).orderBy('followUpDate').limit(1).get()
 ]);
}
export const manageCrmAutomation=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime},async request=>{
 const uid=request.auth?.uid,role=String(request.auth?.token?.role??'');if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore(),profile=db.doc('users/'+uid),ref=db.doc(CRM_AUTOMATION_SETTINGS),check=async()=>{if(!owner((await profile.get()).data(),role))throw new HttpsError('permission-denied','Owner or Super Admin required.');};await check();const i=request.data??{};
 if(i.action==='assignmentAudit'){if(Object.keys(i).join(',')!=='action')throw new HttpsError('invalid-argument','Invalid assignment audit.');return db.runTransaction(tx=>auditCrmChatAssignmentDrift(db,tx,uid,role));}
 if(i.action==='callerRosterStatus'){
  if(Object.keys(i).join(',')!=='action')throw new HttpsError('invalid-argument','Invalid caller roster request.');
  const [settings,staff]=await Promise.all([ref.get(),db.collection('users').where('status','==','active').limit(201).get()]);await check();
  if(staff.size>200)throw new HttpsError('resource-exhausted','Caller roster needs narrower review.');
  const roster=parseCallerRoster(settings.get('callerRoster')),candidates=staff.docs.filter(x=>activeCallerRole(x.data())).map(x=>({uid:x.id,name:String(x.get('displayName')??x.get('name')??'Staff').slice(0,150),role:String(x.get('role'))})).sort((a,b)=>a.name.localeCompare(b.name)||a.uid.localeCompare(b.uid));
  return {version:Number(settings.get('version')??0),featureReady:true,roster,candidates};
 }
 if(i.action==='saveCallerRoster'){
  if(Object.keys(i).sort().join(',')!=='action,expectedVersion,requestId,roster'||!uuid(i.requestId)||!Number.isSafeInteger(i.expectedVersion)||i.expectedVersion<0||i.roster!==null&&!Array.isArray(i.roster))throw new HttpsError('invalid-argument','Check selected caller roster.');
  const selected=parseCallerRoster(i.roster===null?undefined:i.roster);if(selected.kind==='invalid')throw new HttpsError('invalid-argument','Select a unique bounded caller roster.');
  const fingerprint=hash(JSON.stringify(['caller-roster-v1',uid,i.expectedVersion,selected])),receipt=db.doc('crmAutomationSettingsReceipts/'+hash(uid+':'+i.requestId.toLowerCase()));
  return db.runTransaction(async tx=>{
   const [actor,current,prior]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(receipt)]);if(!owner(actor.data(),role))throw new HttpsError('permission-denied','Owner access changed.');
   if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw new HttpsError('already-exists','Settings request already used.');return {saved:true,replayed:true};}
   if(Number(current.get('version')??0)!==i.expectedVersion)throw new HttpsError('failed-precondition','Automation settings changed. Refresh.');
   if(selected.kind==='configured'&&selected.entries.length){const staff=await tx.getAll(...selected.entries.map(x=>db.doc('users/'+x.uid)));if(staff.some(x=>!activeCallerRole(x.data())))throw new HttpsError('failed-precondition','A selected caller is no longer active or eligible.');}
   const stamp=FieldValue.serverTimestamp(),version=i.expectedVersion+1;
   tx.set(ref,{callerRoster:selected.kind==='configured'?selected.entries:FieldValue.delete(),callerRosterUpdatedAt:stamp,callerRosterUpdatedBy:uid,version,updatedAt:stamp,updatedBy:uid},{merge:true});
   tx.create(receipt,{fingerprint,version,createdBy:uid,createdAt:stamp});return {saved:true,replayed:false};
  });
 }
 if(i.action==='status'){const [s,products]=await Promise.all([ref.get(),db.collection('products').where('status','==','active').limit(201).get()]);await check();if(products.size>200)throw new HttpsError('resource-exhausted','Product catalogue needs narrower review.');const c=crmAutomationConfig(s.data());return {version:Number(s.get('version')??0),retirementGuardReady:true,ready:c.ready,...(s.get('legacyBusinessRetired')===true?{legacyBusinessRetired:true}:{}),featureAvailability:s.get('legacyBusinessRetired')===true?{roundRobinWorkload:true,reorder:false,stale:false,overdue:false}:featureAvailability,schedulerHold,roundRobinWorkloadEnabled:c.roundRobinWorkloadEnabled,staleEnabled:c.staleEnabled,overdueEnabled:c.overdueEnabled,reorderEnabled:c.reorderEnabled,staleSlaMinutes:c.staleSlaMinutes,reorderDays:c.reorderDays,eligibleProductIds:c.eligibleProductIds,productReorderPolicy:'product_master',products:products.docs.map(d=>{const p=d.data(),legacy=!Object.hasOwn(p,'reorderDays')&&c.eligibleProductIds.includes(d.id),days=Object.hasOwn(p,'reorderDays')&&!(p.reorderDaysUpdatedAt instanceof Timestamp)?null:configuredProductReorderDays(p,legacy?c.reorderDays:null);return {id:d.id,name:String(d.get('name')??'').slice(0,150),sku:String(d.get('sku')??'').slice(0,80),reorderDays:days,legacyFallback:legacy&&days!==null};})};}
 if(i.action!=='save'||Object.keys(i).sort().join(',')!=='action,eligibleProductIds,expectedVersion,overdueEnabled,reorderDays,reorderEnabled,requestId,roundRobinWorkloadEnabled,staleEnabled,staleSlaMinutes'||!uuid(i.requestId)||!Number.isSafeInteger(i.expectedVersion)||i.expectedVersion<0||typeof i.roundRobinWorkloadEnabled!=='boolean'||typeof i.staleEnabled!=='boolean'||typeof i.overdueEnabled!=='boolean'||typeof i.reorderEnabled!=='boolean'||!Number.isSafeInteger(i.staleSlaMinutes)||i.staleSlaMinutes<10||i.staleSlaMinutes>240||!Number.isSafeInteger(i.reorderDays)||i.reorderDays<25||i.reorderDays>30||!Array.isArray(i.eligibleProductIds)||i.eligibleProductIds.length>100||!i.eligibleProductIds.every(id)||new Set(i.eligibleProductIds).size!==i.eligibleProductIds.length)throw new HttpsError('invalid-argument','Check automation settings and eligible products.');
 // Never save a request that enables an unverified scheduled worker.
 if(i.staleEnabled||i.overdueEnabled)throw new HttpsError('failed-precondition',schedulerHold);
 const input={roundRobinWorkloadEnabled:i.roundRobinWorkloadEnabled,staleReassignmentEnabled:i.staleEnabled,overdueAlertsEnabled:i.overdueEnabled,reorderFollowUpsEnabled:i.reorderEnabled,staleSlaMinutes:i.staleSlaMinutes,reorderDays:i.reorderDays,reorderEligibleProductIds:[...i.eligibleProductIds].sort()},fingerprint=hash(JSON.stringify([uid,i.expectedVersion,input])),receipt=db.doc('crmAutomationSettingsReceipts/'+hash(uid+':'+i.requestId.toLowerCase()));
 const saved=await receipt.get();if(saved.exists){await check();if(saved.get('fingerprint')!==fingerprint)throw new HttpsError('already-exists','Settings request already used.');return {saved:true,replayed:true};}
 // No worker activation until every exact production composite query succeeds.
 if(i.roundRobinWorkloadEnabled||i.staleEnabled||i.overdueEnabled||i.reorderEnabled){try{await probeIndexes(db,uid);}catch{throw new HttpsError('failed-precondition','CRM indexes are not ready. Wait for the reviewed index deployment.');}}
 return db.runTransaction(async tx=>{const [actor,current,prior]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(receipt)]);if(!owner(actor.data(),role))throw new HttpsError('permission-denied','Owner access changed.');if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw new HttpsError('already-exists','Settings request already used.');return {saved:true,replayed:true};}if(Number(current.get('version')??0)!==i.expectedVersion)throw new HttpsError('failed-precondition','Automation settings changed. Refresh.');
  const retired=current.get('legacyBusinessRetired')===true;if(retired&&(i.reorderEnabled||i.staleEnabled||i.overdueEnabled))throw new HttpsError('failed-precondition','Old CRM reminders were retired. Use Workflow Canvas.');
  const original=crmAutomationConfig(current.data());if(i.reorderDays!==original.reorderDays||!sameIds(input.reorderEligibleProductIds,original.eligibleProductIds))throw new HttpsError('failed-precondition','Set reorder days in Product Master. Existing legacy settings are read-only.');
  const now=Timestamp.now(),v=i.expectedVersion+1,enabled=i.roundRobinWorkloadEnabled||i.staleEnabled||i.overdueEnabled||i.reorderEnabled;
  const since=(flag:boolean,field:string,oldFlag:string)=>flag?(current.get(oldFlag)===true&&current.get(field) instanceof Timestamp?current.get(field):now):null;
  tx.set(ref,{...(retired?{roundRobinWorkloadEnabled:i.roundRobinWorkloadEnabled}:input),version:v,...(enabled?{indexRevision:CRM_INDEX_REVISION,verifiedIndexesAt:now}:{}),roundRobinWorkloadEnabledAt:since(i.roundRobinWorkloadEnabled,'roundRobinWorkloadEnabledAt','roundRobinWorkloadEnabled'),...(!retired?{staleEnabledAt:since(i.staleEnabled,'staleEnabledAt','staleReassignmentEnabled'),overdueEnabledAt:since(i.overdueEnabled,'overdueEnabledAt','overdueAlertsEnabled'),reorderEnabledAt:since(i.reorderEnabled,'reorderEnabledAt','reorderFollowUpsEnabled')}:{}),updatedAt:FieldValue.serverTimestamp(),updatedBy:uid},{merge:true});tx.create(receipt,{fingerprint,version:v,createdBy:uid,createdAt:now});return {saved:true,replayed:false};
 });
});
