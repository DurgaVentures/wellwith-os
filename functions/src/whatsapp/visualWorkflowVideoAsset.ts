/** Private visual-workflow MP4 asset proof, not registered as a callable.
 * Reuses the broadcast image proof pattern (Firestore revision, generation,
 * bounded file, byte hash). No arbitrary URL or client provider media ID.
 * This module does not send messages, enqueue work or enable runtime. */
import {createHash} from 'node:crypto';
import {type DocumentSnapshot,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {getStorage} from 'firebase-admin/storage';
import {HttpsError} from 'firebase-functions/v2/https';
import {boundedJson} from './whatsappServiceTransport.js';
const max=16*1024*1024;
const sha=(v:string|Uint8Array)=>createHash('sha256').update(v).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const gen=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,17}$/.test(v)&&Number.isSafeInteger(Number(v))&&String(Number(v))===v;
const line=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const text=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=n&&!/[\x00-\x1f\x7f/\\]/.test(v);
const sizeOk=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=max;
export type VideoScope={accountId:string;phoneNumberId:string};
const exactKeys=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const scopeOk=(s:VideoScope)=>exactKeys(s,['accountId','phoneNumberId'])&&s?.accountId==='1024692244044681'&&line(s.phoneNumberId);
const owner=(d:DocumentData|undefined,role:string)=>d?.status==='active'&&d.role===role&&['owner','super_admin'].includes(role);
const revision=(d:DocumentSnapshot)=>d.updateTime?sha(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const unavailable=()=>new HttpsError('failed-precondition','Registered MP4 video is unavailable or changed.');
export type WorkflowVideoBinding={schema:1;scope:VideoScope;id:string;recordRevision:string;generation:string;sha256:string;mimeType:'video/mp4';size:number;name:string};
export type VideoObject={bytes:Uint8Array;generation:string;mimeType:string;size:number};
export type VideoObjectReader=(path:string)=>Promise<VideoObject>;
/** Check ISO BMFF ftyp envelope, not an assertion of codec/playability. Meta
 * validates compatible codecs when the sealed runtime uploads. */
export function mp4Envelope(bytes:Uint8Array){
 if(!(bytes instanceof Uint8Array)||bytes.length<24)return false;
 const b=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),n=b.readUInt32BE(0);
 if(b.toString('ascii',4,8)!=='ftyp'||n<16||n>Math.min(256,b.length-8)||(n-16)%4!==0)return false;
 const brands=[b.toString('ascii',8,12)];
 for(let i=16;i<n;i+=4)brands.push(b.toString('ascii',i,i+4));
 return brands.some(x=>['isom','iso2','iso3','iso4','iso5','iso6','mp41','mp42','avc1','M4V ','MSNV','dash'].includes(x));
}
export const readWorkflowVideoObject:VideoObjectReader=async path=>{
 const f=getStorage().bucket().file(path),[m]=await f.getMetadata();
 const generation=String(m.generation??''),size=Number(m.size??0);
 if(!gen(generation)||m.contentType!=='video/mp4'||!sizeOk(size))throw unavailable();
 const [bytes]=await getStorage().bucket().file(path,{generation:Number(generation)}).download();
 return {bytes,generation,mimeType:'video/mp4',size};
};
function bindingOk(b:WorkflowVideoBinding){
 return exactKeys(b,['schema','scope','id','recordRevision','generation','sha256','mimeType','size','name'])&&b?.schema===1&&scopeOk(b.scope)&&id(b.id)&&hex(b.recordRevision)&&gen(b.generation)&&hex(b.sha256)&&b.mimeType==='video/mp4'&&sizeOk(b.size)&&text(b.name,180);
}
export function workflowVideoDigest(b:WorkflowVideoBinding){
 if(!bindingOk(b))throw unavailable();
 return sha(JSON.stringify([b.schema,b.scope.accountId,b.scope.phoneNumberId,b.id,b.recordRevision,b.generation,b.sha256,b.mimeType,b.size,b.name]));
}
export function workflowVideoRecordStillMatches(d:DocumentSnapshot,b:WorkflowVideoBinding){
 return bindingOk(b)&&d.exists&&d.id===b.id&&revision(d)===b.recordRevision;
}
async function readExact(db:Firestore,scope:VideoScope,mediaId:unknown,reader:VideoObjectReader,expected?:WorkflowVideoBinding){
 if(!scopeOk(scope)||!id(mediaId)||expected&&(!bindingOk(expected)||expected.id!==mediaId||expected.scope.accountId!==scope.accountId||expected.scope.phoneNumberId!==scope.phoneNumberId))throw unavailable();
 const ref=db.doc('whatsappMedia/'+mediaId),snap=await ref.get(),d=snap.data(),rev=revision(snap);
 if(!d||!hex(rev)||d.type!=='video'||d.mimeType!=='video/mp4'||!id(d.uploadedBy)||typeof d.storagePath!=='string'||!d.storagePath.startsWith('whatsappMedia/'+d.uploadedBy+'/')||d.storagePath.split('/').length!==3||!text(d.storagePath.split('/')[2],180)||d.storagePath.includes('..')||!sizeOk(d.size)||!text(d.name,180)||expected&&rev!==expected.recordRevision)throw unavailable();
 let v:VideoObject;try{v=await reader(d.storagePath);}catch{throw unavailable();}
 if(!v||!(v.bytes instanceof Uint8Array)||!gen(v.generation)||v.mimeType!=='video/mp4'||v.size!==d.size||v.bytes.byteLength!==d.size||!mp4Envelope(v.bytes))throw unavailable();
 if(d.storageGeneration!==undefined&&String(d.storageGeneration)!==v.generation)throw unavailable();
 const binding:WorkflowVideoBinding={schema:1,scope:{...scope},id:mediaId,recordRevision:rev,generation:v.generation,sha256:sha(v.bytes),mimeType:'video/mp4',size:v.size,name:d.name};
 if(expected&&workflowVideoDigest(binding)!==workflowVideoDigest(expected))throw unavailable();
 if(!workflowVideoRecordStillMatches(await ref.get(),binding))throw unavailable();
 return {binding,bytes:v.bytes};
}
export async function reviewOwnerWorkflowVideo(db:Firestore,uid:string,role:string,scope:VideoScope,mediaId:unknown,reader:VideoObjectReader=readWorkflowVideoObject){
 if(!id(uid)||!scopeOk(scope)||!owner((await db.doc('users/'+uid).get()).data(),role))throw new HttpsError('permission-denied','Active owner access required.');
 const {binding}=await readExact(db,scope,mediaId,reader);
 if(!owner((await db.doc('users/'+uid).get()).data(),role))throw new HttpsError('permission-denied','Active owner access required.');
 return binding;
}
/** Re-resolve exact immutable binding before any provider preparation. */
export function readPinnedWorkflowVideo(db:Firestore,scope:VideoScope,expected:WorkflowVideoBinding,reader:VideoObjectReader=readWorkflowVideoObject){
 return readExact(db,scope,expected?.id,reader,expected);
}
/** One bounded /media upload, no /messages request. Production integration
 * must supply private binding from reviewed immutable publication, then run
 * current pause/STOP/version/window control and seal the returned provider ID
 * immediately before the single existing /messages worker call. */
export async function uploadReviewedWorkflowVideo(scope:VideoScope,binding:WorkflowVideoBinding,bytes:Uint8Array,access:string,fetcher:typeof fetch=fetch){
 if(!scopeOk(scope)||!bindingOk(binding)||binding.scope.accountId!==scope.accountId||binding.scope.phoneNumberId!==scope.phoneNumberId||typeof access!=='string'||!access||!(bytes instanceof Uint8Array)||bytes.length!==binding.size||sha(bytes)!==binding.sha256||!mp4Envelope(bytes))throw unavailable();
 const f=new FormData();f.append('messaging_product','whatsapp');f.append('type','video/mp4');f.append('file',new Blob([new Uint8Array(bytes)],{type:'video/mp4'}),binding.name);
 const response=await fetcher('https://graph.facebook.com/v27.0/'+encodeURIComponent(scope.phoneNumberId)+'/media',{method:'POST',headers:{Authorization:'Bearer '+access},body:f,redirect:'error',signal:AbortSignal.timeout(15000)});
 const value=await boundedJson(response);
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==1||!line(value.id))throw unavailable();
 return {id:value.id as string,bindingDigest:workflowVideoDigest(binding)};
}
