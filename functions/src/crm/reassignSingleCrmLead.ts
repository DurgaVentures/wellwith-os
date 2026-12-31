import { createHash } from 'node:crypto';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import {CRM_AUTOMATION_SETTINGS} from './crmAutomationConfig.js';
import {parseCallerRoster,callerMayReceiveManualAssignment} from './crmCallerRoster.js';
import {inspectLinkedChatAssignment,writeChatAssignment} from '../whatsapp/crmChatAssignment.js';

// Existing single lead transfer only; bulk and automatic distribution remain unchanged.
const roles = new Set(['super_admin','owner','manager','marketing']);
const permitted = (u:any) => u?.status === 'active' && roles.has(u.role);
const idOk = (v:unknown):v is string => typeof v === 'string' && v.length > 0 && v.length <= 150 && !v.includes('/') && v !== '.' && v !== '..' && !/^__.*__$/.test(v);
const sha = (v:string) => createHash('sha256').update(v).digest('hex');
const nameOf = (u:any) => String(u.displayName || u.name || u.email || 'Telecaller');
type Target = {id:string;previousUid:string;previousName:string};
export const reassignSingleCrmLead = onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'}, async request => {
  const uid=request.auth?.uid;
  if(!uid) throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
  const db=getFirestore(), actor=db.collection('users').doc(uid);
  if(!permitted((await actor.get()).data())) throw new HttpsError('permission-denied','CRM management access required.');
  const d=request.data;
  if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='assigneeUid,mode,reason,requestId,targets'||d.mode!=='single'||!idOk(d.assigneeUid)||typeof d.requestId!=='string'||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(d.requestId)||typeof d.reason!=='string'||!Array.isArray(d.targets)||d.targets.length!==1) throw new HttpsError('invalid-argument','Invalid transfer request.');
  const reason=d.reason.trim();
  if(d.reason.trim().length<3||reason.length>500) throw new HttpsError('invalid-argument','Transfer reason must fit the existing 3–500 character limit.');
  const targets:Target[]=d.targets.map((t:any)=>{
    if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).sort().join(',')!=='id,previousName,previousUid'||!idOk(t.id)||typeof t.previousUid!=='string'||(t.previousUid!==''&&!idOk(t.previousUid))||typeof t.previousName!=='string'||t.previousName.length>500||t.previousUid===d.assigneeUid) throw new HttpsError('invalid-argument','Invalid lead transfer target.');
    return {id:t.id,previousUid:t.previousUid,previousName:t.previousName};
  });
  if(new Set(targets.map(t=>t.id)).size!==targets.length) throw new HttpsError('invalid-argument','Duplicate selected lead.');
  const requestDoc=db.collection('crmSingleAssignmentRequests').doc(sha(uid+':'+d.requestId.toLowerCase()));
  const digest=sha(JSON.stringify({mode:d.mode,assigneeUid:d.assigneeUid,reason,targets}));
  const assignee=db.collection('users').doc(d.assigneeUid);
  return db.runTransaction(async tx=>{
    const [who,prior,staff,...records]=await Promise.all([tx.get(actor),tx.get(requestDoc),tx.get(assignee),...targets.map(t=>tx.get(db.collection('leads').doc(t.id)))]);
    if(!permitted(who.data())) throw new HttpsError('permission-denied','CRM management access required.');
    if(prior.exists){
      const p=prior.data()!;
      if(p.uid!==uid||p.digest!==digest) throw new HttpsError('already-exists','Transfer request already used.');
      return {count:p.count,replayed:true};
    }
    const person=staff.data(),whatsapp=records.some(x=>x.get('source')==='WhatsApp');
    const roster=whatsapp?parseCallerRoster((await tx.get(db.doc(CRM_AUTOMATION_SETTINGS))).get('callerRoster')):{kind:'legacy' as const};
    if(whatsapp&&!['owner','super_admin'].includes(who.get('role')))throw new HttpsError('permission-denied','Owner or Super Admin must transfer a WhatsApp lead.');
    if(!callerMayReceiveManualAssignment(person,d.assigneeUid,roster))throw new HttpsError('failed-precondition','Choose an active eligible caller.');
    const newName=nameOf(person);
    const campaigns=new Map<string,FirebaseFirestore.DocumentSnapshot>();
    const campaignIds=[...new Set(records.map(r=>r.data()?.campaignId).filter(x=>typeof x==='string'&&x))];
    for(const cid of campaignIds){if(!idOk(cid))throw new HttpsError('failed-precondition','Invalid existing campaign reference.');campaigns.set(cid,await tx.get(db.collection('marketingCampaigns').doc(cid)));}
    records.forEach((r,i)=>{
      const l=r.data(), t=targets[i];
      if(!l||String(l.assignedToUid??'')!==t.previousUid||String(l.assignedTo??'')!==t.previousName) throw new HttpsError('failed-precondition','A selected lead changed owner. Refresh and review the transfer again.');
      if(l.createdAt===undefined||l.createdBy===undefined||typeof l.name!=='string'||!l.name.length||typeof l.mobile!=='string'||!/^\d{10}$/.test(l.mobile)||!['new','contacted','follow_up','converted','lost'].includes(l.stage)||typeof l.estimatedValue!=='number'||!Number.isFinite(l.estimatedValue)||l.estimatedValue<0||(l.stage==='lost'&&(typeof l.lostReason!=='string'||!l.lostReason.length))) throw new HttpsError('failed-precondition','A selected lead does not meet existing record validation.');
      if(l.campaignId!==undefined&&l.campaignId!==''){
        const c=campaigns.get(l.campaignId)?.data();
        if(!c||l.campaignCode!==(c.campaignCode??'')||l.campaignName!==(c.name??''))throw new HttpsError('failed-precondition','A selected lead campaign reference changed.');
      }
    });
    const projections=await Promise.all(records.map((r,i)=>inspectLinkedChatAssignment(db,tx,r.id,r.data()!,targets[i].previousUid)));
    const stamp=FieldValue.serverTimestamp(), changedByName=String(who.data()?.displayName||who.data()?.name||'Team member');
    records.forEach((r,i)=>{
      const t=targets[i], h=r.ref.collection('assignmentHistory').doc(requestDoc.id);
      tx.update(r.ref,{assignedToUid:d.assigneeUid,assignedTo:newName,lastAssignmentHistoryId:h.id,updatedAt:stamp,updatedBy:uid});
      writeChatAssignment(tx,projections[i],d.assigneeUid,newName,h.id,stamp);
      tx.create(h,{previousAssignedToUid:t.previousUid,previousAssignedTo:t.previousName,newAssignedToUid:d.assigneeUid,newAssignedTo:newName,reason,changedBy:uid,changedByName,changedAt:stamp});
    });
    tx.create(requestDoc,{uid,digest,count:records.length,createdAt:stamp});
    return {count:records.length,replayed:false};
  });
});
