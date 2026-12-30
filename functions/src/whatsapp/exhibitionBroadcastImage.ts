/** Owner-selected, registered WhatsApp library image. No arbitrary URLs or
 * client-provided provider media IDs. Bind exact immutable object and bytes. */
import {getStorage} from 'firebase-admin/storage';
import {type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
const sha=(v:string|Uint8Array)=>createHash('sha256').update(v).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const validMime=(v:unknown):v is 'image/jpeg'|'image/png'=>v==='image/jpeg'||v==='image/png';
const max=5*1024*1024;
const version=(d:DocumentSnapshot)=>d.updateTime?sha(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
export type BroadcastImageBinding={id:string;recordRevision:string;generation:string;sha256:string;mimeType:'image/jpeg'|'image/png';size:number;name:string};
export type ImageObjectReader=(path:string)=>Promise<{bytes:Uint8Array;generation:string;mimeType:string;size:number}>;
export const readBroadcastImageObject:ImageObjectReader=async path=>{
 const file=getStorage().bucket().file(path),[meta]=await file.getMetadata();
 const generation=String(meta.generation??''),g=Number(generation),size=Number(meta.size??0),mimeType=String(meta.contentType??'');
 if(!/^\d{1,18}$/.test(generation)||!Number.isSafeInteger(g)||g<=0||String(g)!==generation||!validMime(mimeType)||!Number.isSafeInteger(size)||size<=0||size>max)throw Error('Unsupported image object');
 const [bytes]=await getStorage().bucket().file(path,{generation:g}).download();
 return {bytes,generation,mimeType,size};
};
function matchesMagic(bytes:Uint8Array,mime:string){
 return mime==='image/png'?bytes.length>8&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n):bytes.length>4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes[bytes.length-2]===255&&bytes[bytes.length-1]===217;
}
export async function readBroadcastImage(db:Firestore,mediaId:unknown,reader:ImageObjectReader=readBroadcastImageObject){
 if(!id(mediaId))throw new HttpsError('failed-precondition','Choose a registered JPG or PNG image.');
 const snap=await db.doc('whatsappMedia/'+mediaId).get(),d=snap.data(),rev=version(snap);
 if(!d||!rev||!validMime(d.mimeType)||d.type!=='image'||!id(d.uploadedBy)||typeof d.storagePath!=='string'||!d.storagePath.startsWith('whatsappMedia/'+d.uploadedBy+'/')||d.storagePath.split('/').length!==3||d.storagePath.includes('..')||typeof d.name!=='string'||!d.name||d.name.length>180||/[\x00-\x1F\x7F]/.test(d.name)||!Number.isSafeInteger(d.size)||d.size<=0||d.size>max)throw new HttpsError('failed-precondition','Registered image is unavailable.');
 let file;try{file=await reader(d.storagePath);}catch{throw new HttpsError('failed-precondition','Registered image object is unavailable.');}
 if(!file||!(file.bytes instanceof Uint8Array)||!/^\d{1,18}$/.test(file.generation)||file.mimeType!==d.mimeType||file.size!==d.size||file.bytes.length!==d.size||!matchesMagic(file.bytes,d.mimeType))throw new HttpsError('failed-precondition','Registered image bytes or metadata changed.');
 const binding:BroadcastImageBinding={id:mediaId,recordRevision:rev,generation:file.generation,sha256:sha(file.bytes),mimeType:d.mimeType,size:d.size,name:d.name};
 return {binding,bytes:file.bytes};
}
export const broadcastImageDigest=(b:BroadcastImageBinding)=>sha(JSON.stringify([b.id,b.recordRevision,b.generation,b.sha256,b.mimeType,b.size,b.name]));
export const imageRecordStillMatches=(d:DocumentSnapshot,b:BroadcastImageBinding)=>d.exists&&d.id===b.id&&version(d)===b.recordRevision;
export async function readBroadcastImagePreview(db:Firestore,mediaId:unknown,reader:ImageObjectReader=readBroadcastImageObject){
 const {binding,bytes}=await readBroadcastImage(db,mediaId,reader);
 return {id:binding.id,name:binding.name,mimeType:binding.mimeType,size:binding.size,digest:broadcastImageDigest(binding),base64:Buffer.from(bytes).toString('base64')};
}
