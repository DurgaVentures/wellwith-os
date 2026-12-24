import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const channels={store:['storeInvoicePrefix','INV-'],b2b:['b2bInvoicePrefix','B2B-'],online:['onlineInvoicePrefix','ONL-'],exhibition:['exhibitionInvoicePrefix','EX-']} as const;
type Channel=keyof typeof channels|'lead';
const isAdmin=(v:any)=>v?.role==='super_admin'&&v.status==='active';
const plain=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
const int=(v:any,min:number,max:number)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const options={cors:callableCors,region:'asia-south1' as const,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'};
function fyNow(){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
 const year=Number(p.year)-(Number(p.month)<4?1:0);
 return year+'-'+String(year+1).slice(-2);
}
function channelOf(v:any):Channel{
 if(v!=='lead'&&!(typeof v==='string'&&Object.hasOwn(channels,v)))throw new HttpsError('invalid-argument','Invalid sequence channel.');
 return v;
}
// Historical reads are bounded and fail closed. Never estimate max from lexicographic order.
const maxHistory=5000;
async function inspect(tx:FirebaseFirestore.Transaction,db:FirebaseFirestore.Firestore,channel:Channel,fy:string){
 const lead=channel==='lead',id=lead?'crm_leads_permanent':channel+'_'+fy.replace('-','_');
 const ref=db.doc('invoiceSequences/'+id),snap=await tx.get(ref),s=snap.data(),max=lead?999999999:999999;
 const last=snap.exists?s?.lastNumber:0;
 if(!int(last,0,max)||snap.exists&&(s?.series!==(lead?'crm_leads':channel)||s?.financialYear!==(lead?'PERMANENT':fy)))throw new HttpsError('failed-precondition','Stored sequence is inconsistent.');
 let prefix='LD-',highest=0,count=0;
 if(!lead){
  const settings=(await tx.get(db.doc('businessSettings/invoice'))).data();
  if((settings?.financialYearStart??'04-01')!=='04-01')throw new HttpsError('failed-precondition','Financial year configuration requires review.');
  const [key,def]=channels[channel];
  prefix=String(settings?.[key]??def);
  if(!/^[A-Za-z0-9_-]{1,12}$/.test(prefix))throw new HttpsError('failed-precondition','Stored prefix is invalid.');
 }
 const q=lead?db.collection('leads').where('leadNo','>=','LD-').where('leadNo','<=','LD-\uf8ff').select('leadNo').limit(maxHistory+1):db.collection('sales').select('invoiceNo','invoiceSequenceId','invoiceSequenceNumber','channel').limit(maxHistory+1);
 const records=await tx.get(q);
 if(records.size>maxHistory)throw new HttpsError('resource-exhausted','Historical records exceed the safe review limit. Use a separately reviewed migration.');
 for(const d of records.docs){
  const data=d.data(),number=String(lead?data.leadNo??'':data.invoiceNo??'');
  if(lead){
   const match=number.match(/^LD-(\d+)$/);
   if(!match)continue;
   const n=Number(match[1]);if(!int(n,1,max))throw new HttpsError('failed-precondition','Existing lead number is invalid.');
   highest=Math.max(highest,n);count++;continue;
  }
  const suffix=number.match(/(\d{4}-\d{2})\/(\d+)$/),linked=data.invoiceSequenceId===id;
  const exactPrefix=number.toUpperCase().startsWith((prefix+fy+'/').toUpperCase());
  const historicalChannel=suffix?.[1]===fy&&data.channel===channel;
  if(!linked&&!exactPrefix&&!historicalChannel)continue;
  if(!suffix||suffix[1]!==fy||!int(Number(suffix[2]),1,max)||data.channel!==channel||(linked&&data.invoiceSequenceNumber!==Number(suffix[2])))throw new HttpsError('failed-precondition','Existing invoice or sequence link is inconsistent.');
  highest=Math.max(highest,Number(suffix[2]));count++;
 }
 const migration=plain(s?.leadNumberMigration)?s?.leadNumberMigration:{};
 return {ref,snap,last,highest,count,prefix,financialYear:lead?'PERMANENT':fy,renumbering:s?.renumbering===true,migrationStatus:lead?String(migration?.status??''):''};
}
export const previewBusinessSequence=onCall(options,async req=>{
 const uid=req.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in.');
 const db=getFirestore(),actor=db.doc('users/'+uid);
 if(!isAdmin((await actor.get()).data()))throw new HttpsError('permission-denied','Super Admin only.');
 if(!plain(req.data)||Object.keys(req.data).join(',')!=='channel')throw new HttpsError('invalid-argument','Select one sequence.');
 const channel=channelOf(req.data.channel),fy=fyNow();
 return db.runTransaction(async tx=>{
  if(!isAdmin((await tx.get(actor)).data()))throw new HttpsError('permission-denied','Super Admin only.');
  const h=await inspect(tx,db,channel,fy);
  return {exists:h.snap.exists,last:h.last,highest:h.highest,count:h.count,prefix:h.prefix,financialYear:h.financialYear,renumbering:h.renumbering,migrationStatus:h.migrationStatus};
 });
});
export const advanceBusinessSequence=onCall(options,async req=>{
 const uid=req.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in.');
 const db=getFirestore(),actor=db.doc('users/'+uid);
 if(!isAdmin((await actor.get()).data()))throw new HttpsError('permission-denied','Super Admin only.');
 const d=req.data,e=d?.expected;
 if(!plain(d)||Object.keys(d).sort().join(',')!=='channel,expected,next,requestId'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!plain(e)||Object.keys(e).sort().join(',')!=='exists,financialYear,highest,last,prefix,renumbering'||typeof e.exists!=='boolean'||typeof e.renumbering!=='boolean'||typeof e.prefix!=='string'||typeof e.financialYear!=='string')throw new HttpsError('invalid-argument','Review the current sequence first.');
 const channel=channelOf(d.channel),lead=channel==='lead',max=lead?999999999:999999;
 if(!int(d.next,1,max)||!int(e.last,0,max)||!int(e.highest,0,max))throw new HttpsError('invalid-argument','Invalid next number.');
 const expected={exists:e.exists,last:e.last,highest:e.highest,prefix:e.prefix,financialYear:e.financialYear,renumbering:e.renumbering};
 const digest=hash({channel,expected,next:d.next}),receipt=db.doc('businessSequenceRequests/'+hash(uid+':'+d.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [user,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  if(!isAdmin(user.data()))throw new HttpsError('permission-denied','Super Admin only.');
  if(prior.exists){
   if(prior.data()?.uid!==uid||prior.data()?.digest!==digest)throw new HttpsError('already-exists','Request ID already used.');
   return {next:d.next,replayed:true};
  }
  const h=await inspect(tx,db,channel,fyNow());
  if(h.renumbering||lead&&!h.snap.exists)throw new HttpsError('failed-precondition','Complete sequence initialization or active renumbering first.');
  if(JSON.stringify(expected)!==JSON.stringify({exists:h.snap.exists,last:h.last,highest:h.highest,prefix:h.prefix,financialYear:h.financialYear,renumbering:h.renumbering}))throw new HttpsError('failed-precondition','Sequence or historical numbers changed. Refresh and review.');
  const min=Math.max(h.last,h.highest)+1;
  if(d.next<min)throw new HttpsError('failed-precondition','Next number cannot move backwards or reuse any historical number.');
  const stamp=FieldValue.serverTimestamp(),adjust={lastNumber:d.next-1,updatedAt:stamp,updatedBy:uid,lastManualAdjustmentAt:stamp,lastManualAdjustmentBy:uid,lastManualAdjustmentFrom:h.last+1,lastManualAdjustmentTo:d.next};
  if(!h.snap.exists)tx.create(h.ref,{series:channel,financialYear:h.financialYear,lastInvoiceNo:'',lastSaleId:'',createdAt:stamp,createdBy:uid,...adjust});
  else if(d.next!==h.last+1)tx.update(h.ref,adjust);
  tx.create(receipt,{uid,digest,channel,financialYear:h.financialYear,createdAt:stamp});
  return {next:d.next,replayed:false};
 });
});
