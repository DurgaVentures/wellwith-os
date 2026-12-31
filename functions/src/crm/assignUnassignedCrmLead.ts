import { createHash } from 'node:crypto';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import {CRM_AUTOMATION_SETTINGS} from './crmAutomationConfig.js';
import {parseCallerRoster,callerMayReceiveManualAssignment} from './crmCallerRoster.js';
import {inspectLinkedChatAssignment,writeChatAssignment} from '../whatsapp/crmChatAssignment.js';

const roles=new Set(['super_admin','owner','manager','marketing']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const reason='Automatic workload-balanced distribution from unassigned queue';
// One item of the existing UI workload distribution, not a new bulk planner.
// Preserve skip of missing/already assigned/closed leads, and partial prefix.
// UI retains existing target ordering, active staff list and workload counter.
export const assignUnassignedCrmLead=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
  const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
  const db=getFirestore(),actor=db.collection('users').doc(uid);
  if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM management access required.');
  const d=request.data;
  if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='assigneeUid,leadId,requestId'||!validId(d.leadId)||!validId(d.assigneeUid)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid assignment request.');
  const lead=db.collection('leads').doc(d.leadId),staff=db.collection('users').doc(d.assigneeUid),receipt=db.collection('crmAutoAssignmentRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
  const digest=hash(JSON.stringify({leadId:d.leadId,assigneeUid:d.assigneeUid}));
  return db.runTransaction(async tx=>{
    const [a,l,r]=await Promise.all([tx.get(actor),tx.get(lead),tx.get(receipt)]);
    if(!allowed(a.data()))throw new HttpsError('permission-denied','CRM management access required.');
    if(r.exists){
      const prior=r.data()!;
      if(prior.uid!==uid||prior.digest!==digest)throw new HttpsError('already-exists','This assignment request was already used with other details.');
      return {assigned:prior.assigned===true,replayed:true};
    }
    const data=l.data(),stamp=FieldValue.serverTimestamp();
    // A skip receipt freezes the old no-op outcome across an uncertain reply;
    // it never touches the lead or assignment history.
    if(!data||data.assignedToUid||['converted','lost'].includes(String(data.stage??'new'))){
      tx.create(receipt,{uid,digest,assigned:false,createdAt:stamp});
      return {assigned:false,replayed:false};
    }
    const person=(await tx.get(staff)).data(),whatsapp=data.source==='WhatsApp';
    const roster=whatsapp?parseCallerRoster((await tx.get(db.doc(CRM_AUTOMATION_SETTINGS))).get('callerRoster')):{kind:'legacy' as const};
    if(whatsapp&&!['owner','super_admin'].includes(a.get('role')))throw new HttpsError('permission-denied','Owner or Super Admin must assign a WhatsApp lead.');
    if(!callerMayReceiveManualAssignment(person,d.assigneeUid,roster))throw new HttpsError('failed-precondition','Selected caller is no longer eligible.');
    if(data.createdAt===undefined||data.createdBy===undefined||typeof data.name!=='string'||!data.name.length||typeof data.mobile!=='string'||!/^\d{10}$/.test(data.mobile)||!['new','contacted','follow_up'].includes(data.stage)||typeof data.estimatedValue!=='number'||!Number.isFinite(data.estimatedValue)||data.estimatedValue<0)throw new HttpsError('failed-precondition','Existing lead validation failed. Review the lead.');
    const cid=data.campaignId;
    if(cid!==undefined&&cid!==''){
      if(!validId(cid))throw new HttpsError('failed-precondition','Invalid existing campaign.');
      const campaign=(await tx.get(db.collection('marketingCampaigns').doc(cid))).data();
      if(!campaign||data.campaignCode!==(campaign.campaignCode??'')||data.campaignName!==(campaign.name??''))throw new HttpsError('failed-precondition','Existing campaign changed. Review the lead.');
    }
    const projection=await inspectLinkedChatAssignment(db,tx,lead.id,data,'');
    const name=String(person!.displayName||person!.name||person!.email||'Telecaller');
    const actorName=String(a.data()?.displayName||a.data()?.name||'Team member');
    const history=lead.collection('assignmentHistory').doc(receipt.id);
    tx.update(lead,{assignedToUid:d.assigneeUid,assignedTo:name,lastAssignmentHistoryId:history.id,updatedAt:stamp,updatedBy:uid});
    writeChatAssignment(tx,projection,d.assigneeUid,name,history.id,stamp);
    tx.create(history,{previousAssignedToUid:'',previousAssignedTo:'',newAssignedToUid:d.assigneeUid,newAssignedTo:name,reason,changedBy:uid,changedByName:actorName,changedAt:stamp});
    tx.create(receipt,{uid,digest,assigned:true,createdAt:stamp});
    return {assigned:true,replayed:false};
  });
});
