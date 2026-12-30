import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {cleanupActions,handleCrmLegacyCleanup} from './cleanupCrmLegacyLeads.js';
import {dateOnlyFollowUpFields} from './crmAutomationConfig.js';

const managers=new Set(['super_admin','owner','manager']);
const allowed=(u:any)=>u?.status==='active'&&managers.has(u.role);
const sources=new Set(['WhatsApp','Instagram','Facebook','Website','Phone call','Walk-in','Referral','Exhibition','POS Store','POS Online','POS B2B','POS Exhibition','Other']);
const priorities=new Set(['low','normal','high']);
const stages=new Set(['new','contacted','follow_up','converted','lost']);
const fields=['source','priority','followUpDate','stage'] as const;
type Field=typeof fields[number];
type Values=Partial<Record<Field,string>>;
type Target={id:string;leadNo:string;stage:string;before:Values};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const mapOk=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
function dateOk(s:string){
 if(s==='')return true;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
 const d=new Date(s+'T00:00:00Z');
 return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;
}
function valueOk(f:Field,v:unknown){return typeof v==='string'&&(f==='source'?sources.has(v):f==='priority'?priorities.has(v):f==='stage'?stages.has(v):dateOk(v));}
function canonical(l:any,f:Field){
 if(f==='source')return sources.has(l.source)?l.source:'Other';
 if(f==='priority')return priorities.has(l.priority)?l.priority:'normal';
 if(f==='stage')return stages.has(l.stage)?l.stage:'new';
 return String(l.followUpDate??'');
}
// Existing management correction, one lead per request to preserve the UI's ordered stop-on-error behavior. Immutable audit; no conversion, identity or financial mutation.
export const correctCrmLeadRecords=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(typeof request.data?.action==='string'&&cleanupActions.has(request.data.action))return handleCrmLegacyCleanup(db,uid,request.data);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM manager access required.');
 const d=request.data;
 if(!mapOk(d)||Object.keys(d).sort().join(',')!=='changes,reason,requestId,targets'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||typeof d.reason!=='string'||d.reason.trim().length<3||d.reason.trim().length>500||!mapOk(d.changes)||!Array.isArray(d.targets)||d.targets.length!==1)throw new HttpsError('invalid-argument','Review one lead and provide a correction reason.');
 const keys=fields.filter(f=>Object.hasOwn(d.changes,f));
 if(!keys.length||keys.includes('source')||Object.keys(d.changes).length!==keys.length||!keys.every(f=>valueOk(f,d.changes[f]))||d.changes.stage==='converted')throw new HttpsError('invalid-argument','Invalid correction fields. Converted requires a completed invoice.');
 const changes=Object.fromEntries(keys.map(f=>[f,d.changes[f]])) as Values;
 const targets:Target[]=d.targets.map((t:any)=>{
   if(!mapOk(t)||Object.keys(t).sort().join(',')!=='before,id,leadNo,stage'||!idOk(t.id)||typeof t.leadNo!=='string'||!t.leadNo.length||t.leadNo.length>100||!stages.has(t.stage)||!mapOk(t.before)||Object.keys(t.before).length!==keys.length||!keys.every(f=>Object.hasOwn(t.before,f)&&valueOk(f,t.before[f]))||(keys.includes('stage')&&t.before.stage!==t.stage))throw new HttpsError('invalid-argument','Invalid reviewed lead snapshot.');
   return {id:t.id,leadNo:t.leadNo,stage:t.stage,before:Object.fromEntries(keys.map(f=>[f,t.before[f]]))};
 });
 if(new Set(targets.map(t=>t.id)).size!==targets.length)throw new HttpsError('invalid-argument','Duplicate lead selection.');
 const reason=d.reason.trim(), receipt=db.collection('crmCorrectionRequests').doc(hash(uid+':'+d.requestId.toLowerCase())),digest=hash(JSON.stringify({changes,targets,reason}));
 return db.runTransaction(async tx=>{
  const [profile,prior,...docs]=await Promise.all([tx.get(actor),tx.get(receipt),...targets.map(t=>tx.get(db.collection('leads').doc(t.id)))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','CRM manager access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Correction request already used.');return {processed:p.processed,changed:p.changed,replayed:true};}
  const campaigns=new Map<string,FirebaseFirestore.DocumentSnapshot>();
  for(const cid of [...new Set(docs.map(s=>s.data()?.campaignId).filter(x=>typeof x==='string'&&x))]){
    if(!idOk(cid))throw new HttpsError('failed-precondition','Invalid existing campaign reference.');
    campaigns.set(cid,await tx.get(db.collection('marketingCampaigns').doc(cid)));
  }
  const updates=docs.map((s,i)=>{
   const l=s.data(), t=targets[i];
   if(!l||String(l.leadNo??'')!==t.leadNo||l.stage!==t.stage||keys.some(f=>canonical(l,f)!==t.before[f]))throw new HttpsError('failed-precondition','A reviewed lead changed. Refresh and review again.');
   if(typeof l.name!=='string'||!l.name.length||typeof l.mobile!=='string'||!/^\d{10}$/.test(l.mobile)||!stages.has(l.stage)||typeof l.estimatedValue!=='number'||!Number.isFinite(l.estimatedValue)||l.estimatedValue<0||typeof l.createdBy!=='string'||!l.createdBy||!l.createdAt)throw new HttpsError('failed-precondition','Lead does not meet existing record validation.');
   if(l.campaignId!==undefined&&l.campaignId!==''){const c=campaigns.get(l.campaignId)?.data();if(!c||l.campaignCode!==(c.campaignCode??'')||l.campaignName!==(c.name??''))throw new HttpsError('failed-precondition','Campaign reference changed.');}
   const nextStage=changes.stage??l.stage;
   if(l.stage==='converted'&&nextStage!=='converted')throw new HttpsError('failed-precondition','Converted leads cannot be reopened.');
   if(nextStage==='lost'&&(typeof l.lostReason!=='string'||!l.lostReason.trim()))throw new HttpsError('failed-precondition','Lost requires an existing lost reason.');
   const changedFields=keys.filter(f=>canonical(l,f)!==changes[f]);
   const terminal=['converted','lost'].includes(nextStage),derived={...(changedFields.includes('followUpDate')?(terminal||!changes.followUpDate?{nextFollowUpAt:null,followUpPrecision:null,followUpAlertDueAt:null}:dateOnlyFollowUpFields(changes.followUpDate)):{}),...(changedFields.includes('stage')?(terminal?{followUpAlertDueAt:null,staleReviewAt:null}:nextStage!=='new'?{staleReviewAt:null}:{}):{})};
   return {ref:s.ref,t,changedFields,derived,before:Object.fromEntries(changedFields.map(f=>[f,canonical(l,f)])),after:Object.fromEntries(changedFields.map(f=>[f,changes[f]]))};
  });
  const stamp=FieldValue.serverTimestamp(),changedByName=String(profile.data()?.displayName||profile.data()?.name||'Team member');
  for(const u of updates){if(!u.changedFields.length)continue;const history=u.ref.collection('dataCorrectionHistory').doc(receipt.id);
    tx.update(u.ref,{...u.after,...u.derived,lastDataCorrectionHistoryId:history.id,updatedAt:stamp,updatedBy:uid});
    tx.create(history,{leadId:u.t.id,leadNo:u.t.leadNo,reason,changedFields:u.changedFields,before:u.before,after:u.after,changedBy:uid,changedByName,changedAt:stamp});
  }
  const changed=updates.filter(u=>u.changedFields.length).length;
  tx.create(receipt,{uid,digest,processed:updates.length,changed,createdAt:stamp});
  return {processed:updates.length,changed,replayed:false};
 });
});
