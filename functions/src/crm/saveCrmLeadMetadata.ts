import { createHash } from 'node:crypto';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { legacyLeadMetadataSnapshot, isLegacyLeadMetadataDigest } from './legacyLeadMetadataSnapshot.js';

// Only existing lead metadata. No identity, attribution, assignment, stage,
// customer record, follow-up, sales, or financial mutation is performed.
const managers = new Set(['super_admin','owner','manager','marketing']);
const roleAllowed = (p:any) => p?.status === 'active' && (managers.has(p.role) || p.role === 'telecaller' || p.role === 'cashier');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
const limits:Record<string,number>={email:320,address:2000,city:200,state:200,pincode:6,postOffice:300,interest:1000,notes:5000};
const versionOf=(v:unknown)=>v instanceof Timestamp ? String(v.seconds)+':'+String(v.nanoseconds) : '';
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);

export const saveCrmLeadMetadata=onCall({
  cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'
},async request=>{
  const uid=request.auth?.uid;
  if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
  const db=getFirestore(),actor=db.collection('users').doc(uid);
  if(!roleAllowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM access required.');
  const d=request.data;
  if(!obj(d)||Object.keys(d).sort().join(',')!=='expectedVersion,leadId,patch,requestId'||!idOk(d.leadId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||typeof d.expectedVersion!=='string'||!(/^\d+:\d{1,9}$/.test(d.expectedVersion)||isLegacyLeadMetadataDigest(d.expectedVersion))||!obj(d.patch))throw new HttpsError('invalid-argument','Invalid metadata correction request.');
  const patch:Record<string,string>={};
  const keys=Object.keys(d.patch).sort();
  if(!keys.length||keys.length>Object.keys(limits).length)throw new HttpsError('invalid-argument','Select lead details to update.');
  for(const key of keys){
    const value=d.patch[key];
    if(!Object.hasOwn(limits,key)||typeof value!=='string'||value.length>limits[key]||(['email','postOffice','interest','notes'].includes(key)&&value!==value.trim())||(key==='pincode'&&value!==''&&!/^\d{6}$/.test(value))||(key==='email'&&value!==''&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)))throw new HttpsError('invalid-argument','Invalid lead metadata field.');
    patch[key]=value;
  }
  const ref=db.collection('leads').doc(d.leadId),receipt=db.collection('crmLeadMetadataRequests').doc(sha(uid+':'+d.requestId.toLowerCase()));
  const digest=sha(JSON.stringify({leadId:d.leadId,expectedVersion:d.expectedVersion,patch}));
  return db.runTransaction(async tx=>{
    const [a,l,r]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(receipt)]);
    const person=a.data(),lead=l.data();
    if(!roleAllowed(person)||!lead||(!managers.has(person!.role)&&person!.role!=='cashier'&&lead.assignedToUid!==uid))throw new HttpsError('permission-denied','Lead not available to your assigned queue.');
    const legacy=isLegacyLeadMetadataDigest(d.expectedVersion);
    // Cashiers were not previously allowed to edit unversioned leads. Do not expand that scope.
    if(legacy&&person!.role==='cashier')throw new HttpsError('permission-denied','Refresh this lead before editing its details.');
    if(r.exists){
      const prior=r.data()!;
      if(prior.uid!==uid||prior.digest!==digest)throw new HttpsError('already-exists','This request was already used with different details.');
      return {id:ref.id,replayed:true};
    }
    const snapshot=legacy&&lead.createdAt instanceof Timestamp?legacyLeadMetadataSnapshot(lead):null;
    const currentVersion=legacy?(snapshot?'legacy-sha256:'+sha(snapshot):''):versionOf(lead.updatedAt);
    if(currentVersion!==d.expectedVersion)throw new HttpsError('failed-precondition','This lead changed. Refresh and review the details again.');
    if(lead.createdAt===undefined||lead.createdBy===undefined||typeof lead.name!=='string'||!lead.name.length||typeof lead.mobile!=='string'||!/^\d{10}$/.test(lead.mobile)||!['new','contacted','follow_up','converted','lost'].includes(lead.stage)||typeof lead.estimatedValue!=='number'||!Number.isFinite(lead.estimatedValue)||lead.estimatedValue<0||(lead.stage==='lost'&&(typeof lead.lostReason!=='string'||!lead.lostReason.length)))throw new HttpsError('failed-precondition','Existing lead validation failed. Review the lead.');
    const campaignId=lead.campaignId??'';
    if(campaignId!==''){
      if(!idOk(campaignId))throw new HttpsError('failed-precondition','Invalid existing campaign.');
      const campaign=(await tx.get(db.collection('marketingCampaigns').doc(campaignId))).data();
      if(!campaign||lead.campaignCode!==(campaign.campaignCode??'')||lead.campaignName!==(campaign.name??''))throw new HttpsError('failed-precondition','Existing campaign changed. Refresh and review.');
    }
    const stamp=FieldValue.serverTimestamp();
    tx.update(ref,{...patch,updatedAt:stamp,updatedBy:uid});
    tx.create(receipt,{uid,digest,leadId:ref.id,createdAt:stamp});
    return {id:ref.id,replayed:false};
  });
});
