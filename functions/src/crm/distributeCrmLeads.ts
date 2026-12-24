import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['super_admin','owner','manager','marketing']);
const allowed=(u:any)=>u?.status==='active'&&roles.has(u.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const open=(v:any)=>v?.stage!=='converted'&&v?.stage!=='lost';
const rank=(v:any)=>v?.priority==='high'?0:v?.priority==='low'?2:1;
const created=(v:any)=>typeof v?.createdAt?.toMillis==='function'?v.createdAt.toMillis():0;
type Target={id:string;leadNo:string};
// Review-only. Apply only the reviewed IDs still eligible, using the complete bounded canonical workload.
export const distributeCrmLeads=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM management access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='requestId,targets'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.targets)||d.targets.length<1||d.targets.length>200)throw new HttpsError('invalid-argument','Review 1–200 unassigned leads before distribution.');
 const targets:Target[]=d.targets.map((t:any)=>{if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).sort().join(',')!=='id,leadNo'||!idOk(t.id)||typeof t.leadNo!=='string'||!t.leadNo.length||t.leadNo.length>100)throw new HttpsError('invalid-argument','Invalid reviewed lead.');return {id:t.id,leadNo:t.leadNo};});
 if(new Set(targets.map(t=>t.id)).size!==targets.length)throw new HttpsError('invalid-argument','Duplicate selected lead.');
 const digest=hash(JSON.stringify(targets)),receipt=db.collection('crmDistributionRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','CRM management access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Distribution request already used.');return {completed:p.completed,skipped:p.skipped,staffCount:p.staffCount,replayed:true};}
  const [staffSnap,leadSnap]=await Promise.all([tx.get(db.collection('users').where('role','==','telecaller').where('status','==','active').limit(251)),tx.get(db.collection('leads').limit(5001))]);
  if(staffSnap.empty)throw new HttpsError('failed-precondition','No active telecallers found.');
  if(staffSnap.size>250||leadSnap.size>5000)throw new HttpsError('resource-exhausted','Workload is larger than this reviewed transaction can safely balance. Use individual assignments until a scalable workload index is reviewed.');
  const staff=staffSnap.docs.map(s=>({uid:s.id,name:String(s.data().displayName||s.data().name||s.data().email||'Telecaller'),load:0}));
  const counts=new Map(staff.map(s=>[s.uid,s]));
  const byId=new Map(leadSnap.docs.map(s=>[s.id,s]));
  for(const doc of leadSnap.docs){const l=doc.data(),s=counts.get(String(l.assignedToUid??''));if(s&&open(l))s.load++;}
  let skipped=0;
  const eligible:FirebaseFirestore.QueryDocumentSnapshot[]=[];
  for(const target of targets){const snap=byId.get(target.id);if(!snap){skipped++;continue;}const l=snap.data();
    if(l.leadNo!==target.leadNo)throw new HttpsError('failed-precondition','A reviewed lead number changed. Refresh the preview.');
    if(l.assignedToUid||!open(l)){skipped++;continue;}
    if(!['new','contacted','follow_up'].includes(l.stage)||typeof l.name!=='string'||!l.name.length||typeof l.mobile!=='string'||!/^\d{10}$/.test(l.mobile)||typeof l.estimatedValue!=='number'||!Number.isFinite(l.estimatedValue)||l.estimatedValue<0)throw new HttpsError('failed-precondition','A selected lead fails existing validation. Review it before assigning.');
    eligible.push(snap);
  }
  const campaigns=new Map<string,FirebaseFirestore.DocumentSnapshot>();
  for(const cid of [...new Set(eligible.map(s=>s.data().campaignId).filter(x=>typeof x==='string'&&x))]){
    if(!idOk(cid))throw new HttpsError('failed-precondition','Invalid existing campaign reference.');
    campaigns.set(cid,await tx.get(db.collection('marketingCampaigns').doc(cid)));
  }
  for(const snap of eligible){const l=snap.data();if(l.campaignId!==undefined&&l.campaignId!==''){const c=campaigns.get(l.campaignId)?.data();if(!c||l.campaignCode!==(c.campaignCode??'')||l.campaignName!==(c.name??''))throw new HttpsError('failed-precondition','Selected lead campaign reference changed.');}}
  eligible.sort((a,b)=>rank(a.data())-rank(b.data())||created(a.data())-created(b.data())||a.id.localeCompare(b.id));
  const stamp=FieldValue.serverTimestamp(),actorName=String(profile.data()?.displayName||profile.data()?.name||'Team member');
  for(const snap of eligible){
    staff.sort((a,b)=>a.load-b.load||a.name.localeCompare(b.name)||a.uid.localeCompare(b.uid));
    const person=staff[0],before=snap.data(),h=snap.ref.collection('assignmentHistory').doc(receipt.id);
    tx.update(snap.ref,{assignedToUid:person.uid,assignedTo:person.name,lastAssignmentHistoryId:h.id,updatedAt:stamp,updatedBy:uid});
    tx.create(h,{previousAssignedToUid:'',previousAssignedTo:String(before.assignedTo??''),newAssignedToUid:person.uid,newAssignedTo:person.name,reason:'Automatic workload-balanced distribution from unassigned queue',changedBy:uid,changedByName:actorName,changedAt:stamp});
    person.load++;
  }
  tx.create(receipt,{uid,digest,completed:eligible.length,skipped,staffCount:staff.length,createdAt:stamp});
  return {completed:eligible.length,skipped,staffCount:staff.length,replayed:false};
 });
});
