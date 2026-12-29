/** Protected owner-facing list and results endpoint. Audience preparation is
 * held until the private verified paper/withdrawal source reader is released.
 * No client-supplied permission, phone, recipient list or template definition
 * is accepted. No provider calls here. */
import {getFirestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {createHash} from 'node:crypto';
import {readBroadcastResults} from './exhibitionBroadcastRepository.js';
import {readCrmExhibitionRosterCounts} from './exhibitionBroadcastRosterReader.js';
import {BROADCAST_RUNTIME_ENABLED} from './exhibitionBroadcastModel.js';
const owner=(d:any)=>d?.status==='active'&&['owner','super_admin'].includes(d.role);
const safe=(v:any)=>typeof v==='string'?v:'';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const rev=(d:DocumentSnapshot)=>d.updateTime?hash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
export const manageWhatsAppBroadcastCentre=onCall({region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore(),role=db.doc('users/'+uid);
 const requireOwner=async()=>{if(!owner((await role.get()).data()))throw new HttpsError('permission-denied','Owner or Super Admin only.');};await requireOwner();
 const i=request.data??{};
 if(i.action==='results'){if(typeof i.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(i.campaignId))throw new HttpsError('invalid-argument','Select a campaign.');return readBroadcastResults(db,uid,i.campaignId);}
 if(i.action==='list'){
  const data=await db.runTransaction(async tx=>{const [actor,events,legacy,campaigns]=await Promise.all([tx.get(role),tx.get(db.collection('exhibitionEvents').limit(51)),tx.get(db.doc('businessSettings/invoice')),tx.get(db.collection('whatsappBroadcastCampaigns').orderBy('createdAt','desc').limit(25))]);if(!owner(actor.data()))throw new HttpsError('permission-denied','Owner authorization changed.');
   if(events.size>50)throw new HttpsError('resource-exhausted','Exhibition manifest requires bounded review.');
   const rows=events.docs.map(d=>({id:d.id,eventName:safe(d.get('eventName')),startDate:safe(d.get('startDate')),endDate:safe(d.get('endDate')),revision:rev(d),legacy:false}));const l=legacy.get('activeExhibition');if(l?.enabled===true)rows.push({id:'__legacy_pos_exhibition__',eventName:safe(l.name),startDate:safe(l.startDate),endDate:safe(l.endDate),revision:rev(legacy),legacy:true});
   return {events:rows,campaigns:campaigns.docs.map(d=>({id:d.id,templateName:safe(d.get('templateName')),state:safe(d.get('state')),count:Number(d.get('count')??0),createdAt:Number(d.get('createdAt')??0)})),runtimeEnabled:BROADCAST_RUNTIME_ENABLED,previewEnabled:true};
  },{readOnly:true});await requireOwner();return data;
 }
 if(i.action==='preview')return readCrmExhibitionRosterCounts(db,uid,{audience:i.audience,events:i.events});
 if(['approve','schedule','send','stagePaperReview'].includes(i.action))return {state:'review_required',reason:'verified_evidence_reader_and_sender_release_required',marketingEligible:0,sendEnabled:false};
 throw new HttpsError('invalid-argument','Unknown Broadcast Centre action.');
});
