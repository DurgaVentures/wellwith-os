import {createHash,randomUUID} from 'node:crypto';
import {getFirestore,FieldValue,type Firestore,type DocumentSnapshot,type DocumentData} from 'firebase-admin/firestore';
import {getMessaging,type Message,type BatchResponse} from 'firebase-admin/messaging';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {STORE_COMMUNICATION_COLLECTION,validStorePreference,parseStoreChoices} from './communicationPreferenceModel.js';
const REGION='asia-south1',SERVICE_ACCOUNT='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const ID=/^[A-Za-z0-9_-]{1,128}$/,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i,HEX=/^[a-f0-9]{64}$/;
const MAX_SCAN=2000,MAX_RECIPIENTS=1000,CHUNK=100;
type Target={id:string;customerId:string;bindingId:string};
type Send=(m:Message[])=>Promise<BatchResponse>;
const permitted=(row:DocumentData|undefined,role:string)=>row?.status==='active'&&row.role===role&&['owner','super_admin'].includes(role);
const receipt=(db:Firestore,id:string)=>db.doc('customerStorePushReceipts/'+hash('campaign:'+id));
const textValue=(v:unknown,max:number)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():'';
function candidate(d:DocumentSnapshot):Target|null{
 const t=d.data();return t?.enabled===true&&t.marketing===true&&HEX.test(d.id)&&typeof t.customerId==='string'&&ID.test(t.customerId)&&t.uid==='customer_'+t.customerId&&typeof t.token==='string'&&hash(t.token)===d.id&&typeof t.bindingId==='string'&&UUID.test(t.bindingId)&&typeof t.deviceHash==='string'&&HEX.test(t.deviceHash)?{id:d.id,customerId:t.customerId,bindingId:t.bindingId}:null;
}
// Re-read account, current consent, token and device; never return tokens to the staff client.
async function eligible(db:Firestore,targets:Target[]){
 const results: {target:Target;token:string}[]=[];
 for(let i=0;i<targets.length;i+=CHUNK){
  const chunk=targets.slice(i,i+CHUNK);
  const tokens=await db.getAll(...chunk.map(t=>db.doc('customerStorePushTokens/'+t.id)));
  const refs=tokens.flatMap((d,j)=>[db.doc('customerStoreCredentials/'+chunk[j].customerId),db.doc('customers/'+chunk[j].customerId),db.doc(STORE_COMMUNICATION_COLLECTION+'/'+chunk[j].customerId),db.doc('customerStorePushDevices/'+(HEX.test(String(d.data()?.deviceHash??''))?d.data()!.deviceHash:'invalid'))]);
  const snapshots=await db.getAll(...refs);
  for(let j=0;j<chunk.length;j++){
   const t=chunk[j],token=tokens[j].data(),v=candidate(tokens[j]),[creds,customer,pref,device]=snapshots.slice(j*4,j*4+4).map(d=>d.data());
   if(!v||!token||v.bindingId!==t.bindingId||v.customerId!==t.customerId||creds?.enabled!==true||creds.mustChangePin===true||!customer||customer.status==='inactive'||!validStorePreference(pref,t.customerId)||parseStoreChoices(pref?.choices)?.appOffers!==true||!device||device.enabled!==true||device.customerId!==t.customerId||device.uid!=='customer_'+t.customerId||device.bindingId!==t.bindingId||device.tokenHash!==t.id)continue;
   results.push({target:t,token:token.token});
  }
 }
 return results;
}
async function eligibleAudience(db:Firestore){
  const snapshot=await db.collection('customerStorePushTokens').where('enabled','==',true).limit(MAX_SCAN+1).get();
  if(snapshot.size>MAX_SCAN)throw new HttpsError('resource-exhausted','Audience exceeds the safe scan limit. Segment the audience before sending.');
  const targets=snapshot.docs.map(candidate).filter((t):t is Target=>!!t);
  const checked=(await eligible(db,targets)).map(v=>v.target);
  if(checked.length>MAX_RECIPIENTS)throw new HttpsError('resource-exhausted','Audience exceeds the safe campaign limit. Segment the audience before sending.');
 return checked;
}
function summary(row:DocumentData){return {id:row.id,title:row.title,body:row.body,state:row.state,devices:row.devices,customers:row.customers,accepted:row.accepted??0,failed:row.failed??0,skipped:row.skipped??0,uncertain:row.uncertain??0,createdMs:row.createdMs};}
export async function managePushCampaign(db:Firestore,uid:string,role:string,req:Record<string,unknown>,send:Send){
 if(!ID.test(uid)||!['owner','super_admin'].includes(role))throw new HttpsError('permission-denied','Owner or Super Admin required.');
 const actor=db.doc('users/'+uid),historyRef=db.doc('customerStorePushReceipts/'+hash('campaign-history:'+uid));
 if(!permitted((await actor.get()).data(),role))throw new HttpsError('permission-denied','Active Owner or Super Admin required.');
 if(req.action==='eligibleMembers'){
  const checked=await eligibleAudience(db);
  // Disclose only exact current eligible customer IDs and device counts to a still-authorized actor.
  if(!permitted((await actor.get()).data(),role))throw new HttpsError('permission-denied','Active Owner or Super Admin required.');
  const grouped=new Map<string,number>();
  for(const t of checked)grouped.set(t.customerId,(grouped.get(t.customerId)??0)+1);
  return {state:'complete',checkedMs:Date.now(),members:[...grouped].sort(([a],[b])=>a.localeCompare(b)).map(([customerId,devices])=>({customerId,devices})),customers:grouped.size,devices:checked.length};
 }
 if(req.action==='preview'){
  const title=textValue(req.title,60),body=textValue(req.body,160);if(!title||!body)throw new HttpsError('invalid-argument','Enter a title up to 60 characters and message up to 160 characters.');
  const checked=await eligibleAudience(db);
  if(!checked.length)return {state:'empty',devices:0,customers:0};
  const id=randomUUID(),now=Date.now(),row={id,type:'store_push_campaign',actorUid:uid,title,body,state:'preview',devices:checked.length,customers:new Set(checked.map(t=>t.customerId)).size,targets:checked,createdMs:now,expiresMs:now+10*60000};
  await receipt(db,id).create({...row,createdAt:FieldValue.serverTimestamp()});return summary(row);
 }
 if(req.action==='history'){
  const ids=(await historyRef.get()).data()?.ids;
  const safeIds=Array.isArray(ids)?ids.filter(id=>typeof id==='string'&&UUID.test(id)).slice(0,20):[];
  const rows=safeIds.length?await db.getAll(...safeIds.map(id=>receipt(db,id))):[];
  return {campaigns:rows.map(d=>d.data()).filter((d):d is DocumentData=>!!d&&d.actorUid===uid&&d.type==='store_push_campaign'&&d.state!=='preview').map(summary)};
 }
 if(typeof req.id!=='string'||!UUID.test(req.id))throw new HttpsError('invalid-argument','Invalid campaign reference.');
 const ref=receipt(db,req.id);
 if(req.action==='status'){
  const row=(await ref.get()).data();if(!row||row.actorUid!==uid||row.type!=='store_push_campaign')throw new HttpsError('not-found','Campaign not found.');return summary(row);
 }
 if(req.action!=='send'||req.confirm!==true)throw new HttpsError('invalid-argument','Review and explicitly confirm the campaign.');
 const limit=db.doc('customerStorePushReceipts/'+hash('campaign-global-limit'));
 const row=await db.runTransaction(async tx=>{
  const [a,c,l,h]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(limit),tx.get(historyRef)]),r=c.data(),prev=l.data();
  if(!permitted(a.data(),role)||!r||r.actorUid!==uid||r.type!=='store_push_campaign')throw new HttpsError('permission-denied','Campaign unavailable.');
  if(r.state!=='preview')return {row:r,claimed:false};
  const now=Date.now(),day=new Date(now).toISOString().slice(0,10),count=prev?.day===day?Number(prev.count??0):0;
  if(r.expiresMs<now)throw new HttpsError('failed-precondition','Preview expired. Review the audience again.');
  if(count>=5||now-Number(prev?.lastMs??0)<60000)throw new HttpsError('resource-exhausted','Campaign rate limit reached. Please wait.');
  if(!Array.isArray(r.targets)||r.targets.length>MAX_RECIPIENTS)throw new HttpsError('failed-precondition','Audience unavailable.');
  tx.set(limit,{day,count:count+1,lastMs:now,updatedAt:FieldValue.serverTimestamp()});
  const oldIds=h.data()?.ids;tx.set(historyRef,{ids:[r.id,...(Array.isArray(oldIds)?oldIds.filter(id=>typeof id==='string'&&UUID.test(id)&&id!==r.id):[])].slice(0,20),updatedAt:FieldValue.serverTimestamp()});
  tx.update(ref,{state:'sending',startedAt:FieldValue.serverTimestamp()});return {row:r,claimed:true};
 });
 if(!row.claimed)return summary(row.row);
 let accepted=0,failed=0,skipped=0,uncertain=0;
 const targets=row.row.targets as Target[];
 try{
  for(let i=0;i<targets.length;i+=CHUNK){
   const batch=targets.slice(i,i+CHUNK);
   if(!permitted((await actor.get()).data(),role)){skipped+=targets.length-i;break;}
   const current=await eligible(db,batch);skipped+=batch.length-current.length;
   if(!current.length)continue;
   try{
    const result=await send(current.map(c=>({token:c.token,data:{type:'store_push_campaign',title:row.row.title,body:row.row.body,bindingId:c.target.bindingId,recordId:row.row.id},webpush:{headers:{TTL:'3600',Urgency:'normal'}}})));
    accepted+=result.successCount;failed+=result.failureCount;
   }catch{uncertain+=current.length;skipped+=targets.length-i-batch.length;break;}
   await ref.update({accepted,failed,skipped,uncertain});
  }
 }catch{uncertain=Math.max(uncertain,targets.length-accepted-failed-skipped);}
 const state=uncertain?'uncertain':'completed';
 await ref.update({state,accepted,failed,skipped,uncertain,completedAt:FieldValue.serverTimestamp()});
 return summary({...row.row,state,accepted,failed,skipped,uncertain});
}
export const manageCustomerStorePushCampaign=onCall({cors:callableCors,region:REGION,serviceAccount:SERVICE_ACCOUNT,timeoutSeconds:540,maxInstances:2},async req=>{
 const uid=req.auth?.uid,role=req.auth?.token?.role;
 if(!uid||typeof role!=='string')throw new HttpsError('permission-denied','Owner or Super Admin required.');
 return managePushCampaign(getFirestore(),uid,role,req.data??{},m=>getMessaging().sendEach(m));
});
