import {createHash,randomBytes} from 'node:crypto';
import {FieldPath,FieldValue,getFirestore,type Firestore,type DocumentData,type Transaction} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {QR_ID,validateQrDestination} from './destination.js';

const REGION='asia-south1',SERVICE_ACCOUNT='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const collection='dynamicQrCodes',receipts='dynamicQrRequests';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const actorId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128&&!v.includes('/')&&!/^__.*__$/.test(v)&&v!=='.'&&v!=='..';
const validId=(v:unknown):v is string=>typeof v==='string'&&QR_ID.test(v);
const isAdmin=(p:DocumentData|undefined)=>p?.status==='active'&&p.role==='super_admin';
function invalid(m='Invalid QR request.'){return new HttpsError('invalid-argument',m);}
function exact(data:any,keys:string[]){return data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).sort().join(',')===keys.slice().sort().join(',');}
function publicName(v:unknown){return typeof v==='string'&&v===v.trim()&&v.length>0&&v.length<=80&&!/[\r\n\x00-\x1f\x7f]/.test(v)?v:null;}
function result(id:string,revision:number){return {saved:true,id,revision};}
function view(id:string,p:DocumentData){
 const destination=validateQrDestination(p.destination);
 return {id,name:typeof p.name==='string'?p.name:'QR code',destination:destination?.url??'',active:p.active===true&&!!destination,revision:Number.isSafeInteger(p.revision)?p.revision:0,updatedAt:p.updatedAt?.toMillis?.()??null,direct:destination?.direct??false};
}
async function requireAdmin(db:Firestore,tx:Transaction,uid:string){if(!isAdmin((await tx.get(db.doc('users/'+uid))).data()))throw new HttpsError('permission-denied','Active Super Admin required.');}

/** Protected CRUD (no delete). Immutable request receipt + revision history,
 * exact replay only; a concurrent stale update can never overwrite a newer link. */
export async function manageDynamicQr(db:Firestore,uid:unknown,input:any){
 if(!actorId(uid))throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid();
 if(input.action==='list'){
  if(!exact(input,['action','cursor'])||!(input.cursor===null||validId(input.cursor)))throw invalid('Invalid QR list cursor.');
  return db.runTransaction(async tx=>{
   await requireAdmin(db,tx,uid);
   let q=db.collection(collection).orderBy(FieldPath.documentId()).limit(51);
   if(input.cursor)q=q.startAfter(input.cursor);
   const rows=await tx.get(q),visible=rows.docs.slice(0,50);
   return {records:visible.map(d=>view(d.id,d.data())),nextCursor:rows.size>50?visible[visible.length-1].id:null};
  },{readOnly:true});
 }
 const create=input.action==='create';
 if(!create&&input.action!=='update')throw invalid();
 if(!exact(input,create?['action','name','destination','active','requestId']:['action','id','expectedRevision','name','destination','active','requestId'])||!uuid(input.requestId)||typeof input.active!=='boolean'||!create&&(!validId(input.id)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1))throw invalid();
 const name=publicName(input.name),destination=validateQrDestination(input.destination);
 if(!name||!destination)throw invalid('Enter a name and a valid public HTTPS URL without secrets or private addresses.');
 const id=create?randomBytes(18).toString('hex'):input.id,requestId=String(input.requestId).toLowerCase();
 const fingerprint=hash(JSON.stringify({action:input.action,id:create?null:id,expectedRevision:create?null:input.expectedRevision,name,destination:destination.url,active:input.active}));
 const request=db.doc(receipts+'/'+hash(uid+':'+requestId)),ref=db.doc(collection+'/'+id);
 return db.runTransaction(async tx=>{
  await requireAdmin(db,tx,uid);
  const [prior,record]=await Promise.all([tx.get(request),tx.get(ref)]);
  if(prior.exists){const p=prior.data()!;if(p.fingerprint!==fingerprint||p.actorUid!==uid||!validId(p.id)||!Number.isSafeInteger(p.revision))throw new HttpsError('already-exists','Request ID already used for different changes.');return result(p.id,p.revision);}
  if(create&&record.exists)throw new HttpsError('aborted','Unable to allocate new QR identity. Retry the same request.');
  if(!create&&!record.exists)throw new HttpsError('not-found','QR code not found.');
  const previous=record.data();
  if(!create&&(!Number.isSafeInteger(previous?.revision)||previous?.revision!==input.expectedRevision||(previous?.revision??0)>=Number.MAX_SAFE_INTEGER))throw new HttpsError('aborted','QR code changed in another session. Refresh and review.');
  const revision=create?1:previous!.revision+1,stamp=FieldValue.serverTimestamp();
  const next={name,destination:destination.url,active:input.active,revision,updatedAt:stamp,updatedBy:uid};
  if(create)tx.create(ref,{...next,createdAt:stamp,createdBy:uid});else tx.update(ref,next);
  tx.create(ref.collection('history').doc(String(revision)),{revision,action:create?'create':'update',actorUid:uid,requestId,previous:create?null:{name:previous!.name,destination:previous!.destination,active:previous!.active,revision:previous!.revision},next:{name,destination:destination.url,active:input.active},createdAt:stamp});
  tx.create(request,{actorUid:uid,fingerprint,id,revision,createdAt:stamp});
  return result(id,revision);
 });
}
/** Public read-only resolver. No enumeration, customer information, name,
 * actor, audit, analytics or redirect network request. Revalidate stored URL. */
export async function resolveDynamicQr(db:Firestore,input:unknown){
 if(!exact(input,['id'])||!validId((input as any).id))return {available:false};
 const p=(await db.doc(collection+'/'+(input as any).id).get()).data();
 const destination=p?.active===true&&Number.isSafeInteger(p.revision)&&p.revision>0?validateQrDestination(p.destination):null;
 return destination?{available:true,destination:destination.url,direct:destination.direct}:{available:false};
}
export const manageQrCodes=onCall({cors:callableCors,region:REGION,serviceAccount:SERVICE_ACCOUNT},r=>manageDynamicQr(getFirestore(),r.auth?.uid,r.data));
// No authentication required to scan a valid opaque printed identifier.
export const resolveQrCode=onCall({cors:callableCors,region:REGION,serviceAccount:SERVICE_ACCOUNT},r=>resolveDynamicQr(getFirestore(),r.data));
