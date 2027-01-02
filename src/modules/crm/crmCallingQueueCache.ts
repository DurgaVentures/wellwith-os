/** Display-only Call Now memo. No Firestore documents, cursor positions, local/
 * session storage, or authorization decisions. A server-verified profile must
 * establish a scope immediately before reading or starting a shared request.
 * In-flight requests can be shared; completed cursor responses are never cached.
 */
type Scope={uid:string;role:string;day:string};
export type QueueDisplayRow={id:string;leadNo:string;name:string;mobile:string;interest:string;source:string;stage:string;priority:string;assignedToUid:string;followUpDate:string;nextFollowUpAtMs:number|null;followUpPrecision:'date'|'minute'|null;createdAtMs:number|null;lastCallOutcome:string;callCount:number};
export type QueueDisplaySnapshot={rows:QueueDisplayRow[];total:number;converted:number;verifiedAt:number;expiresAt:number};
export type QueueLease={key:string;revision:number};
const MAX_ROWS=75;
const str=(x:unknown,max=200)=>typeof x==='string'?x.slice(0,max):'';
const finite=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)?x:null;
const count=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0?x:0;
function displayRow(v:Record<string,unknown>):QueueDisplayRow{
 return {id:str(v.id,150),leadNo:str(v.leadNo,150),name:str(v.name,150),mobile:str(v.mobile,20),interest:str(v.interest),source:str(v.source,150),stage:str(v.stage,30),priority:str(v.priority,30),assignedToUid:str(v.assignedToUid,150),followUpDate:str(v.followUpDate,10),nextFollowUpAtMs:finite(v.nextFollowUpAtMs),followUpPrecision:v.followUpPrecision==='minute'||v.followUpPrecision==='date'?v.followUpPrecision:null,createdAtMs:finite(v.createdAtMs),lastCallOutcome:str(v.lastCallOutcome,150),callCount:count(v.callCount)};
}
export function createCrmCallingQueueCache(ttlMs=20000,now=()=>Date.now()){
 let identity:string|null=null,key:string|null=null,revision=0;
 let saved:{lease:QueueLease;value:QueueDisplaySnapshot}|null=null;
 let flight:{lease:QueueLease;promise:Promise<unknown>}|null=null;
 function invalidate(){saved=null;flight=null;revision++;}
 function observeIdentity(uid:string|null){if(uid!==identity||uid===null){identity=uid;key=null;invalidate();}}
 function revoke(){key=null;invalidate();}
 function authorize(scope:Scope):QueueLease|null{
  if(!scope.uid||!scope.role||!scope.day||scope.uid!==identity)return null;
  const next=JSON.stringify([scope.uid,scope.role,scope.day]);
  if(key!==next){key=next;invalidate();}
  return {key:next,revision};
 }
 const current=(lease:QueueLease|null):lease is QueueLease=>!!lease&&key===lease.key&&revision===lease.revision&&!!identity;
 function get(lease:QueueLease|null):QueueDisplaySnapshot|null{
  if(!current(lease)||!saved||saved.lease.key!==lease.key||saved.lease.revision!==lease.revision)return null;
  if(now()>=saved.value.expiresAt){saved=null;return null;}
  return structuredClone(saved.value);
 }
 function put(lease:QueueLease|null,rows:Record<string,unknown>[],total:number,converted:number){
  if(!current(lease)||rows.length>MAX_ROWS)return false;
  const stamp=now();saved={lease,value:{rows:rows.map(displayRow),total:count(total),converted:count(converted),verifiedAt:stamp,expiresAt:stamp+ttlMs}};return true;
 }
 async function shared<T>(lease:QueueLease|null,request:()=>Promise<T>):Promise<T>{
  if(!current(lease))throw Error('Calling queue profile was not verified.');
  if(flight&&flight.lease.key===lease.key&&flight.lease.revision===lease.revision)return flight.promise as Promise<T>;
  const promise=Promise.resolve().then(request),active={lease,promise};flight=active;
  try{return await promise as T;}finally{if(flight===active)flight=null;}
 }
 return {observeIdentity,revoke,authorize,invalidate,current,get,put,shared};
}
