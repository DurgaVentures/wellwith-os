import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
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
// One immutable staff-entered activity + lead summary transaction. Does not initiate calls/messages or change ownership.
export const recordCrmLeadCall=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','CRM access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='expectedFollowUpDate,expectedStage,leadId,nextFollowUpDate,notes,outcome,requestId'||!validId(d.leadId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!outcomes.has(d.outcome)||!stages.has(d.expectedStage)||typeof d.expectedFollowUpDate!=='string'||d.expectedFollowUpDate.length>30||typeof d.notes!=='string'||d.notes.trim().length>12000||(d.nextFollowUpDate!==''&&!validDate(d.nextFollowUpDate)))throw new HttpsError('invalid-argument','Check call outcome, note and follow-up date.');
 const notes=d.notes.trim()||missed[d.outcome]||'';
 if(notes.length<2)throw new HttpsError('invalid-argument','Add at least two characters of call notes.');
 const leadRef=db.collection('leads').doc(d.leadId);
 const id=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex');
 const activity=leadRef.collection('activities').doc(id);
 return db.runTransaction(async tx=>{
  const [prof,snap,prior]=await Promise.all([tx.get(profileRef),tx.get(leadRef),tx.get(activity)]);
  const profile=prof.data(),lead=snap.data();
  if(!allowed(profile)||!lead||(!managers.has(profile!.role)&&profile!.role!=='cashier'&&lead.assignedToUid!==uid))throw new HttpsError('permission-denied','Lead not available to your assigned queue.');
  if(prior.exists){
   const saved=prior.data()!;
   if(saved.createdBy!==uid||saved.type!=='call'||saved.outcome!==d.outcome||saved.notes!==notes||saved.nextFollowUpDate!==d.nextFollowUpDate)throw new HttpsError('already-exists','This activity request was already recorded with different details.');
   return {id,saved:true,replayed:true};
  }
  const oldStage=lead.stage??'new',oldDate=lead.followUpDate??'',count=lead.callCount??0;
  if(oldStage!==d.expectedStage||oldDate!==d.expectedFollowUpDate)throw new HttpsError('failed-precondition','Lead stage or follow-up changed. Refresh before recording.');
  if(!stages.has(oldStage)||typeof lead.name!=='string'||!lead.name.length||typeof lead.mobile!=='string'||!/^\d{10}$/.test(lead.mobile)||typeof lead.estimatedValue!=='number'||!Number.isFinite(lead.estimatedValue)||lead.estimatedValue<0||typeof lead.createdBy!=='string'||!lead.createdAt||!Number.isSafeInteger(count)||count<0)throw new HttpsError('failed-precondition','Lead has incomplete legacy fields. No changes made.');
  const stage=['interested','callback'].includes(d.outcome)?'follow_up':d.outcome==='answered'&&oldStage==='new'?'contacted':oldStage;
  if(oldStage==='converted'&&(stage!=='converted'||d.nextFollowUpDate!==oldDate))throw new HttpsError('failed-precondition','Converted leads cannot be reopened or rescheduled by call activity.');
  if(stage==='lost'&&(typeof lead.lostReason!=='string'||!lead.lostReason.length))throw new HttpsError('failed-precondition','Lost lead is missing its reason.');
  const today=localToday();
  if(d.nextFollowUpDate&&d.nextFollowUpDate<today)throw new HttpsError('invalid-argument','Follow-up date must be today or later.');
  if(!['converted','lost'].includes(stage)&&!d.nextFollowUpDate)throw new HttpsError('invalid-argument','Every open lead must have a next action.');
  if(lead.campaignId!==undefined&&lead.campaignId!==''){
   if(!validId(lead.campaignId))throw new HttpsError('failed-precondition','Lead campaign reference is invalid.');
   const campaign=(await tx.get(db.collection('marketingCampaigns').doc(lead.campaignId))).data();
   if(!campaign||lead.campaignCode!==(campaign.campaignCode??'')||lead.campaignName!==(campaign.name??''))throw new HttpsError('failed-precondition','Lead campaign metadata changed. Refresh before recording.');
  }
  const completedFollowUpDate=validDate(oldDate)&&oldDate<=today&&['answered','interested','not_interested','callback'].includes(d.outcome)?oldDate:'';
  const actorName=String(profile?.displayName??request.auth?.token?.email??(profile?.role==='telecaller'?'Team member':uid));
  const stamp=FieldValue.serverTimestamp();
  tx.create(activity,{type:'call',outcome:d.outcome,notes,nextFollowUpDate:d.nextFollowUpDate,completedFollowUpDate,createdBy:uid,createdByName:actorName,createdAt:stamp});
  tx.update(leadRef,{stage,followUpDate:d.nextFollowUpDate,lastContactAt:stamp,lastCallOutcome:d.outcome,lastCallActivityId:id,callCount:count+1,updatedAt:stamp,updatedBy:uid});
  return {id,saved:true,replayed:false};
 });
 });
