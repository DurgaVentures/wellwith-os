import { createHash } from 'node:crypto';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const ROLES = new Set(['super_admin','owner','manager','marketing']);
const PLATFORMS = ['Meta Ads','Google Ads','Organic','Influencer','Offline','Other'];
const METRICS = ['conversations','leads','orders','storeVisits','clicks'];
const STATUSES = ['draft','active','paused','completed'];
const MONEY = ['dailyBudget','totalBudget','spend','revenue'];
const COUNTS = ['impressions','reach','clicks','conversations','leads','orders','storeVisits'];
const TEXT = { name:200, objective:200, destination:200, geography:200, notes:4000 } as const;
const FIELDS = new Set([...Object.keys(TEXT),'platform','resultMetric','status','startDate','endDate',...MONEY,...COUNTS]);
function fail(message:string):never { throw new HttpsError('invalid-argument',message); }
function text(value:unknown,label:string,max:number,required=false):string {
  if(typeof value!=='string') fail('Enter '+label+'.');
  const v=value.trim();if(v.length>max||(required&&!v))fail('Invalid '+label+'.');return v;
}
function choice(value:unknown,allowed:string[],label:string):string {
  if(typeof value!=='string'||!allowed.includes(value))fail('Invalid '+label+'.');return value;
}
function date(value:unknown,label:string,required=false):string {
  const v=text(value,label,10,required);if(!v)return '';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||Number.isNaN(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)fail('Invalid '+label+'.');return v;
}
function validated(value:unknown):Record<string,string|number> {
  if(!value||typeof value!=='object'||Array.isArray(value))fail('Enter campaign details.');
  const raw=value as Record<string,unknown>;
  if(Object.keys(raw).some(key=>!FIELDS.has(key))||Object.keys(raw).length!==FIELDS.size)fail('Campaign fields are incomplete or unsupported.');
  const result:Record<string,string|number>={};
  for(const [key,max] of Object.entries(TEXT))result[key]=text(raw[key],key,max,key==='name');
  result.platform=choice(raw.platform,PLATFORMS,'platform');result.resultMetric=choice(raw.resultMetric,METRICS,'primary result metric');result.status=choice(raw.status,STATUSES,'status');
  result.startDate=date(raw.startDate,'start date',true);result.endDate=date(raw.endDate,'end date');
  if(result.endDate&&result.endDate<result.startDate)fail('End date cannot precede start date.');
  for(const key of [...MONEY,...COUNTS]){
    const v=raw[key];
    if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e12||(COUNTS.includes(key)&&!Number.isSafeInteger(v))||(MONEY.includes(key)&&Math.abs(v*100-Math.round(v*100))>0.001))fail('Invalid non-negative value for '+key+'.');
    result[key]=v;
  }
  if(Number(result.impressions)>0&&Number(result.reach)>Number(result.impressions))fail('Reach cannot exceed impressions.');
  return result;
}
function id(value:unknown):string { if(typeof value!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(value))fail('Invalid campaign ID.');return value; }
function requestId(value:unknown):string { if(typeof value!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))fail('Invalid campaign save request.');return value.toLowerCase(); }
function hash(value:string):string{return createHash('sha256').update(value).digest('hex');}
function assertVersion(current:any,expected:unknown) {
  const version=current.updatedAt?.toMillis?.()??null;
  if(expected!==version)throw new HttpsError('failed-precondition','Campaign changed. Reload it before saving again.');
}
function istDay():string {return new Date(Date.now()+330*60000).toISOString().slice(0,10).replace(/-/g,'');}

export const manageMarketingCampaigns = onCall(
  {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
  async request=>{
    const uid=request.auth?.uid;
    if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
    const db=getFirestore(), profileRef=db.collection('users').doc(uid), profile=(await profileRef.get()).data();
    if(profile?.status!=='active'||!ROLES.has(String(profile.role)))throw new HttpsError('permission-denied','Your role cannot edit marketing campaigns.');
    const data=request.data, collection=db.collection('marketingCampaigns');
    if(data?.action==='create'){
      const rid=requestId(data.requestId), campaign=validated(data.campaign), fingerprint=hash(JSON.stringify(campaign));
      const key=hash(uid+':'+rid), ref=collection.doc(key);
      return await db.runTransaction(async tx=>{
        const [snap,staff]=await Promise.all([tx.get(ref),tx.get(profileRef)]);
        if(staff.data()?.status!=='active'||!ROLES.has(String(staff.data()?.role)))throw new HttpsError('permission-denied','Your role cannot edit marketing campaigns.');
        if(snap.exists){
          const current=snap.data()!;
          if(current.createdBy!==uid||current.createFingerprint!==fingerprint)throw new HttpsError('already-exists','This save request was already used. Reload campaigns before creating another.');
          return {id:ref.id,campaignCode:String(current.campaignCode),replayed:true};
        }
        const campaignCode='MKT-'+istDay()+'-'+key.slice(0,10).toUpperCase();
        tx.create(ref,{...campaign,campaignCode,createdAt:FieldValue.serverTimestamp(),createdBy:uid,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid,createFingerprint:fingerprint});
        return {id:ref.id,campaignCode,replayed:false};
      });
    }
    if(data?.action==='update'||data?.action==='setStatus'){
      const ref=collection.doc(id(data.campaignId));
      const campaign=data.action==='update'?validated(data.campaign):null;
      const status=data.action==='setStatus'?choice(data.status,STATUSES,'status'):null;
      return await db.runTransaction(async tx=>{
        const [snap,staff]=await Promise.all([tx.get(ref),tx.get(profileRef)]);
        if(staff.data()?.status!=='active'||!ROLES.has(String(staff.data()?.role)))throw new HttpsError('permission-denied','Your role cannot edit marketing campaigns.');
        if(!snap.exists)throw new HttpsError('not-found','Campaign not found.');
        const current=snap.data()!;
        assertVersion(current,data.expectedUpdatedAt);
        if(status&&!(current.status==='draft'&&status==='active'||current.status==='active'&&status==='paused'||current.status==='paused'&&status==='active'))throw new HttpsError('failed-precondition','This status change is no longer available. Reload the campaign.');
        tx.update(ref,{...(campaign??{status}),updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
        return {id:ref.id,campaignCode:String(current.campaignCode??''),status:status??campaign?.status};
      });
    }
    return fail('Choose create, update or setStatus.');
  }
);
