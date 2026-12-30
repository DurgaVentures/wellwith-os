import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {followUpAnchor,manualTimingCounts,type CrmCallOutcome} from './crmTelecallingSchema.js';
const managers=new Set(['manager','marketing','owner','super_admin']);
const stages=new Set(['new','contacted','follow_up','converted','lost']);
const outcomes=new Set(['answered','no_answer','busy','switched_off','interested','not_interested','callback']);
const missed:Record<string,string>={no_answer:'No answer — call attempt recorded.',busy:'Customer line was busy — call attempt recorded.',switched_off:'Customer phone was switched off — call attempt recorded.'};
const allowed=(p:any)=>p?.status==='active'&&(managers.has(p.role)||p.role==='telecaller'||p.role==='cashier');
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
function validDate(v:unknown):v is string{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
 const date=new Date(v+'T00:00:00Z');return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===v;
}
function localToday(){const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;}
const legacyKeys='expectedFollowUpDate,expectedStage,leadId,nextFollowUpDate,notes,outcome,requestId';
const timedKeys='expectedAssignedToUid,expectedFollowUpAtMs,expectedFollowUpDate,expectedFollowUpPrecision,expectedStage,leadId,nextFollowUpDate,nextFollowUpTime,notes,outcome,requestId,timing';
const normalizedPhone=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v.trim())?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
const epoch=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const timingKeys='connectedReported,durationSeconds,durationSource,endedAtMs,measuredDurationSeconds,phoneDialed,startedAtMs';
function validTiming(t:any){return t&&typeof t==='object'&&!Array.isArray(t)&&Object.keys(t).sort().join(',')===timingKeys&&typeof t.phoneDialed==='string'&&/^\+91[6-9]\d{9}$/.test(t.phoneDialed)&&Number.isSafeInteger(t.startedAtMs)&&Number.isSafeInteger(t.endedAtMs)&&t.startedAtMs>0&&t.endedAtMs>=t.startedAtMs&&t.endedAtMs-t.startedAtMs<=86400000&&Number.isSafeInteger(t.measuredDurationSeconds)&&t.measuredDurationSeconds>=0&&t.measuredDurationSeconds<=Math.ceil((t.endedAtMs-t.startedAtMs)/1000)&&Number.isSafeInteger(t.durationSeconds)&&t.durationSeconds>=0&&t.durationSeconds<=86400&&['manual_timer','manual_override'].includes(t.durationSource)&&(t.durationSource!=='manual_timer'||t.durationSeconds===t.measuredDurationSeconds)&&typeof t.connectedReported==='boolean';}
// One immutable staff-entered activity + lead summary transaction. Does not initiate calls/messages or change ownership.
export const recordCrmLeadCall=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','CRM access required.');
 const d=request.data,keys=d&&typeof d==='object'&&!Array.isArray(d)?Object.keys(d).sort().join(','):undefined,timed=keys===timedKeys,hasTiming=timed&&d.timing!==null;
 if(!d||typeof d!=='object'||Array.isArray(d)||keys!==legacyKeys&&!timed||!validId(d.leadId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!outcomes.has(d.outcome)||!stages.has(d.expectedStage)||typeof d.expectedFollowUpDate!=='string'||d.expectedFollowUpDate.length>30||typeof d.notes!=='string'||d.notes.trim().length>12000||(d.nextFollowUpDate!==''&&!validDate(d.nextFollowUpDate)))throw new HttpsError('invalid-argument','Check call outcome, note and follow-up date.');
 if(timed&&(hasTiming&&!validTiming(d.timing)||typeof d.expectedAssignedToUid!=='string'||d.expectedAssignedToUid.length>150||d.expectedFollowUpAtMs!==null&&!Number.isSafeInteger(d.expectedFollowUpAtMs)||![null,'date','minute'].includes(d.expectedFollowUpPrecision)||typeof d.nextFollowUpTime!=='string'||d.nextFollowUpTime!==''&&(!d.nextFollowUpDate||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.nextFollowUpTime))))throw new HttpsError('invalid-argument','Check manual timing and follow-up time.');
 const timingDigest=timed?createHash('sha256').update(JSON.stringify([d.expectedAssignedToUid,d.expectedFollowUpAtMs,d.expectedFollowUpPrecision,d.nextFollowUpTime,hasTiming?timingKeys.split(',').map(k=>d.timing[k]):null])).digest('hex'):null;
 const notes=d.notes.trim()||missed[d.outcome]||'';
 if(notes.length<2)throw new HttpsError('invalid-argument','Add at least two characters of call notes.');
 const leadRef=db.collection('leads').doc(d.leadId);
 const id=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex');
 const activity=leadRef.collection('activities').doc(id);
 return db.runTransaction(async tx=>{
  const [prof,snap,prior]=await Promise.all([tx.get(profileRef),tx.get(leadRef),tx.get(activity)]);
  const profile=prof.data(),lead=snap.data();
  if(!allowed(profile)||timed&&request.auth?.token?.role!==profile?.role||!lead||(!managers.has(profile!.role)&&profile!.role!=='cashier'&&lead.assignedToUid!==uid))throw new HttpsError('permission-denied','Lead not available to your assigned queue.');
  if(prior.exists){
   const saved=prior.data()!;
   if(saved.createdBy!==uid||saved.type!=='call'||saved.outcome!==d.outcome||saved.notes!==notes||saved.nextFollowUpDate!==d.nextFollowUpDate||(timed?saved.timingDigest!==timingDigest:saved.timingDigest!==undefined))throw new HttpsError('already-exists','This activity request was already recorded with different details.');
   return {id,saved:true,replayed:true};
  }
  if(hasTiming&&(d.timing.startedAtMs<Date.now()-86400000||d.timing.endedAtMs>Date.now()+300000))throw new HttpsError('invalid-argument','Manual call timing is outside the permitted recording window.');
  const oldStage=lead.stage??'new',oldDate=lead.followUpDate??'',count=lead.callCount??0;
  if(oldStage!==d.expectedStage||oldDate!==d.expectedFollowUpDate||timed&&(String(lead.assignedToUid??'')!==d.expectedAssignedToUid||epoch(lead.nextFollowUpAt)!==d.expectedFollowUpAtMs||(lead.followUpPrecision??null)!==d.expectedFollowUpPrecision))throw new HttpsError('failed-precondition','Lead stage or follow-up changed. Refresh before recording.');
  if(!stages.has(oldStage)||typeof lead.name!=='string'||!lead.name.length||typeof lead.mobile!=='string'||!/^\d{10}$/.test(lead.mobile)||typeof lead.estimatedValue!=='number'||!Number.isFinite(lead.estimatedValue)||lead.estimatedValue<0||typeof lead.createdBy!=='string'||!lead.createdAt||!Number.isSafeInteger(count)||count<0)throw new HttpsError('failed-precondition','Lead has incomplete legacy fields. No changes made.');
  const stage=['interested','callback'].includes(d.outcome)?'follow_up':d.outcome==='answered'&&oldStage==='new'?'contacted':oldStage;
  if(oldStage==='converted'&&(stage!=='converted'||d.nextFollowUpDate!==oldDate))throw new HttpsError('failed-precondition','Converted leads cannot be reopened or rescheduled by call activity.');
  if(stage==='lost'&&(typeof lead.lostReason!=='string'||!lead.lostReason.length))throw new HttpsError('failed-precondition','Lost lead is missing its reason.');
  if(hasTiming){const allowedPhones=[normalizedPhone(lead.mobile),normalizedPhone(lead.alternateMobile)].filter(v=>/^[6-9]\d{9}$/.test(v));if(!allowedPhones.some(v=>'+91'+v===d.timing.phoneDialed))throw new HttpsError('failed-precondition','Dialed number changed. Reopen the lead.');}
  const today=localToday();
  if(d.nextFollowUpDate&&d.nextFollowUpDate<today)throw new HttpsError('invalid-argument','Follow-up date must be today or later.');
  const anchor=d.nextFollowUpDate?followUpAnchor(d.nextFollowUpDate,timed&&d.nextFollowUpTime?d.nextFollowUpTime:undefined):null;
  if(oldStage==='converted'&&timed){const oldPrecision=lead.followUpPrecision??null;if(oldPrecision===null?d.nextFollowUpTime!=='' : !anchor||anchor.precision!==oldPrecision||anchor.queueAtMs!==epoch(lead.nextFollowUpAt))throw new HttpsError('failed-precondition','Converted leads cannot be reopened or rescheduled by call activity.');}
  if(oldStage!=='converted'&&timed&&anchor?.precision==='minute'&&anchor.queueAtMs<Date.now())throw new HttpsError('invalid-argument','Choose a future follow-up time.');
  if(!['converted','lost'].includes(stage)&&!d.nextFollowUpDate)throw new HttpsError('invalid-argument','Every open lead must have a next action.');
  if(lead.campaignId!==undefined&&lead.campaignId!==''){
   if(!validId(lead.campaignId))throw new HttpsError('failed-precondition','Lead campaign reference is invalid.');
   const campaign=(await tx.get(db.collection('marketingCampaigns').doc(lead.campaignId))).data();
   if(!campaign||lead.campaignCode!==(campaign.campaignCode??'')||lead.campaignName!==(campaign.name??''))throw new HttpsError('failed-precondition','Lead campaign metadata changed. Refresh before recording.');
  }
  const completedFollowUpDate=validDate(oldDate)&&oldDate<=today&&['answered','interested','not_interested','callback'].includes(d.outcome)?oldDate:'';
  const actorName=String(profile?.displayName??request.auth?.token?.email??(profile?.role==='telecaller'?'Team member':uid));
  const stamp=FieldValue.serverTimestamp();
  const followUpFields={nextFollowUpAt:anchor?Timestamp.fromMillis(anchor.queueAtMs):null,followUpPrecision:anchor?.precision??null,followUpAlertDueAt:anchor&&!['converted','lost'].includes(stage)?Timestamp.fromMillis(anchor.alertDueAtMs):null};
  const measured=hasTiming?manualTimingCounts(d.outcome as CrmCallOutcome,d.timing.durationSeconds,d.timing.connectedReported):null;
  const manual=hasTiming?{timingVersion:1,leadId:d.leadId,staffId:uid,phoneDialed:d.timing.phoneDialed,startedAt:Timestamp.fromMillis(d.timing.startedAtMs),endedAt:Timestamp.fromMillis(d.timing.endedAtMs),measuredDurationSeconds:d.timing.measuredDurationSeconds,durationSeconds:d.timing.durationSeconds,talkDurationSeconds:measured!.manualTalkSeconds,durationSource:d.timing.durationSource,connectedReported:measured!.connected===1,source:'manual_timer',provider:'manual',recordingUrl:null}:{};
  tx.create(activity,{type:'call',outcome:d.outcome,notes,nextFollowUpDate:d.nextFollowUpDate,completedFollowUpDate,createdBy:uid,createdByName:actorName,createdAt:stamp,...(timed?{nextFollowUpAt:oldStage==='converted'?lead.nextFollowUpAt??null:followUpFields.nextFollowUpAt,followUpPrecision:oldStage==='converted'?lead.followUpPrecision??null:followUpFields.followUpPrecision,timingDigest,...manual}:{})});
  tx.update(leadRef,{stage,followUpDate:d.nextFollowUpDate,...(oldStage==='converted'?{}:followUpFields),lastContactAt:stamp,lastCallAt:stamp,staleReviewAt:null,...((measured?.connected===1||!hasTiming&&['answered','interested','not_interested'].includes(d.outcome))&&!lead.firstResponseAt?{firstResponseAt:stamp}:{}),lastCallOutcome:d.outcome,lastCallActivityId:id,callCount:count+1,updatedAt:stamp,updatedBy:uid});
  return {id,saved:true,replayed:false};
 });
 });
