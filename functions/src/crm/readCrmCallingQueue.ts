/** Role-scoped indexed Call Now cursor; no writes, no provider calls. */
import {FieldPath,Timestamp,getFirestore,type Firestore,type QueryDocumentSnapshot,type Query} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {CRM_OPEN_STAGES} from './crmTelecallingSchema.js';
import {readCrmCheckoutPriorityQueue,readCrmPriorityLead} from './readCrmCheckoutPriorityQueue.js';
const roles=new Set(['super_admin','owner','manager','marketing','telecaller','cashier']),PAGE=25,SCAN=100;
type Tier='overdue'|'today'|'new';
type Position={value:number|string;id:string;nanos?:number};
type Cursor={tier:Tier;day:string;asOf:number;precise?:Position;legacy?:Position;created?:Position;preciseDone?:boolean;legacyDone?:boolean;createdDone?:boolean};
const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=150&&!x.includes('/')&&x!=='.'&&x!=='..'&&!/^__.*__$/.test(x);
const asDate=(n:number)=>new Date(n+19800000).toISOString().slice(0,10);
const millis=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const str=(v:unknown,max=150)=>typeof v==='string'?v.slice(0,max):'';
const position=(v:unknown,type:'date'|'number'):v is Position=>!!v&&typeof v==='object'&&id((v as Position).id)&&(type==='date'?typeof (v as Position).value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(String((v as Position).value)):Number.isSafeInteger((v as Position).value)&&Number.isSafeInteger((v as Position).nanos)&&Number((v as Position).nanos)>=0&&Number((v as Position).nanos)<1000000000);
function parseCursor(v:unknown,tier:Tier,now:number):Cursor{
 if(v===undefined||v===null)return {tier,day:asDate(now),asOf:now};
 const c=v as Cursor;
 if(!c||c.tier!==tier||!Number.isSafeInteger(c.asOf)||c.asOf>now+1000||c.asOf<now-15*60000||c.day!==asDate(c.asOf)||c.day!==asDate(now)||c.precise!==undefined&&!position(c.precise,'number')||c.legacy!==undefined&&!position(c.legacy,'date')||c.created!==undefined&&!position(c.created,'number')||[c.preciseDone,c.legacyDone,c.createdDone].some(x=>x!==undefined&&typeof x!=='boolean'))throw new HttpsError('failed-precondition','Calling queue cursor expired. Refresh.');
 return c;
}
function row(s:QueryDocumentSnapshot){
 const d=s.data(),next=millis(d.nextFollowUpAt),created=millis(d.createdAt);
 return {id:s.id,leadNo:str(d.leadNo),name:str(d.name),mobile:str(d.mobile,20),alternateMobile:str(d.alternateMobile,20),source:str(d.source),interest:str(d.interest,200),stage:str(d.stage),priority:str(d.priority),assignedTo:str(d.assignedTo),assignedToUid:str(d.assignedToUid),followUpDate:str(d.followUpDate,10),nextFollowUpAtMs:next,followUpPrecision:d.followUpPrecision==='minute'||d.followUpPrecision==='date'?d.followUpPrecision:null,createdAtMs:created,lastCallOutcome:str(d.lastCallOutcome),callCount:Number.isSafeInteger(d.callCount)?d.callCount:0};
}
function precise(d:FirebaseFirestore.DocumentData){const n=millis(d.nextFollowUpAt);return d.followUpPrecision==='minute'&&n!==null&&asDate(n)===d.followUpDate;}
function valid(d:FirebaseFirestore.DocumentData){return (CRM_OPEN_STAGES as readonly string[]).includes(d.stage)&&typeof d.leadNo==='string'&&!d.leadNo.startsWith('PS-');}
export async function readCrmCallingQueue(db:Firestore,uid:string,claim:string,tier:Tier,rawCursor:unknown,now=Date.now()){
 const user=await db.doc('users/'+uid).get(),profile=user.data();
 if(profile?.status!=='active'||profile.role!==claim||!roles.has(claim))throw new HttpsError('permission-denied','Refresh your CRM sign-in.');
 if(!['overdue','today','new'].includes(tier))throw new HttpsError('invalid-argument','Choose a calling queue.');
 const cursor=parseCursor(rawCursor,tier,now),scope:Query=claim==='telecaller'?db.collection('leads').where('assignedToUid','==',uid):db.collection('leads');
 const open=scope.where('stage','in',[...CRM_OPEN_STAGES]),idField=FieldPath.documentId();
 function start(q:Query,after:Position|undefined,numeric:boolean){return after?q.startAfter(numeric?new Timestamp(Number(after.value),after.nanos!):after.value,after.id):q;}
 const before=Timestamp.fromMillis(cursor.asOf),until=Timestamp.fromMillis(Date.parse(cursor.day+'T00:00:00Z')-19800000+86400000);
 const result:ReturnType<typeof row>[]=[];
 let next={...cursor},more=false;
 if(tier==='new'){
  if(!cursor.createdDone){const q=start(scope.where('stage','==','new').orderBy('createdAt').orderBy(idField),cursor.created,true),docs=await q.limit(SCAN+1).get();let consumed=0;
   for(const d of docs.docs.slice(0,SCAN)){if(result.length>=PAGE)break;const ms=millis(d.get('createdAt'));if(ms===null)throw new HttpsError('failed-precondition','New queue timestamp needs review.');const timestamp=d.get('createdAt') as Timestamp;next.created={value:timestamp.seconds,nanos:timestamp.nanoseconds,id:d.id};consumed++;if(valid(d.data())&&!d.get('followUpDate'))result.push(row(d));}
   next.createdDone=consumed===docs.size;more=!next.createdDone;
  }
 }else{
  const pq=tier==='overdue'?open.where('nextFollowUpAt','<',before):open.where('nextFollowUpAt','>=',before).where('nextFollowUpAt','<',until);
  const lq=tier==='overdue'?open.where('followUpDate','<',cursor.day).where('followUpDate','>', '').orderBy('followUpDate'):open.where('followUpDate','==',cursor.day).orderBy('followUpDate');
  const [pd,ld]=await Promise.all([cursor.preciseDone?null:start(pq.orderBy('nextFollowUpAt').orderBy(idField),cursor.precise,true).limit(SCAN+1).get(),cursor.legacyDone?null:start(lq.orderBy(idField),cursor.legacy,false).limit(SCAN+1).get()]);
  const p=pd?.docs.slice(0,SCAN)??[],l=ld?.docs.slice(0,SCAN)??[];let pi=0,li=0;
  // Merge by real precise timestamp vs explicit date-only ordering anchor.
  // Stop at any bounded source edge; unseen rows may sort before the other source.
  const pMore=(pd?.size??0)>SCAN,lMore=(ld?.size??0)>SCAN;
  while(result.length<PAGE&&(pi<p.length||li<l.length)){
   if(pi===p.length&&pMore||li===l.length&&lMore)break;
   const a=p[pi],b=l[li],at=a?millis(a.get('nextFollowUpAt')):null,bt=b?Date.parse(String(b.get('followUpDate'))+'T00:00:00Z')-19800000:null;
   const chooseP=!!a&&(!b||at!==null&&bt!==null&&(at<bt||at===bt&&a.id.localeCompare(b.id)<=0));
   if(chooseP){if(at===null)throw new HttpsError('failed-precondition','Precise queue timestamp needs review.');pi++;const timestamp=a.get('nextFollowUpAt') as Timestamp;next.precise={value:timestamp.seconds,nanos:timestamp.nanoseconds,id:a.id};if(valid(a.data())&&precise(a.data()))result.push(row(a));}
   else if(b){li++;next.legacy={value:String(b.get('followUpDate')),id:b.id};if(valid(b.data())&&!precise(b.data())&&/^\d{4}-\d{2}-\d{2}$/.test(String(b.get('followUpDate')))&&Number.isFinite(bt))result.push(row(b));}
   else break;
  }
  next.preciseDone=cursor.preciseDone===true||pi===p.length&&!pMore;next.legacyDone=cursor.legacyDone===true||li===l.length&&!lMore;more=!next.preciseDone||!next.legacyDone;
 }
 const [current,total,converted]=await Promise.all([db.doc('users/'+uid).get(),scope.count().get(),scope.where('stage','==','converted').count().get()]);
 if(current.get('status')!=='active'||current.get('role')!==claim)throw new HttpsError('permission-denied','CRM access changed.');
 return {rows:result,nextCursor:more?next:null,complete:!more,totalLeadRecords:total.data().count,convertedLeadStatusRecords:converted.data().count,asOf:cursor.asOf,day:cursor.day};
}
export const readCrmCallingQueuePage=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to CRM.');
 const db=getFirestore(),role=String(request.auth?.token?.role??''),d=request.data??{};
 if(d.action==='priorityQueue')return readCrmCheckoutPriorityQueue(db,uid,role,{scope:d.scope,filter:d.filter,cursor:d.cursor});
 if(d.action==='priorityLead')return readCrmPriorityLead(db,uid,role,d.leadId);
 return readCrmCallingQueue(db,uid,role,d.tier,d.cursor);
});
