/** Shared authenticated, create-only JPG/PNG/MP4 upload for the WhatsApp library.
 * Browser Storage transport is not required. No provider call or public URL. */
import {getStorage} from 'firebase-admin/storage';
import {FieldValue,type Firestore} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {mp4Envelope} from './visualWorkflowVideoAsset.js';
const max=5*1024*1024;
const maxVideo=16*1024*1024;
const roles=new Set(['super_admin','owner','manager','marketing','telecaller']);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const sha=(v:string|Uint8Array)=>createHash('sha256').update(v).digest('hex');
export const imageUploadRole=(profile:any,claim:string)=>!!profile&&profile.status==='active'&&roles.has(claim)&&profile.role===claim;
function mime(bytes:Uint8Array){
 if(bytes.length>8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))return 'image/png';
 if(bytes.length>4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217)return 'image/jpeg';
 return null;
}
export function parseWhatsAppImageUpload(input:any){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['action','requestId','name','mimeType','base64','category'].includes(k))||!id(input?.requestId)||typeof input?.base64!=='string'||input.base64.length>Math.ceil(max/3)*4||!(/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)))throw new HttpsError('invalid-argument','Choose a valid JPG or PNG up to 5 MB.');
 const bytes=Buffer.from(input.base64,'base64'),type=mime(bytes);
 if(bytes.length<=0||bytes.length>max||bytes.toString('base64')!==input.base64||!type||input.mimeType!==type)throw new HttpsError('invalid-argument','Choose a valid JPG or PNG up to 5 MB.');
 const raw=typeof input.name==='string'?input.name:'',stem=raw.replace(/\.[^.]*$/,'').replace(/[^a-zA-Z0-9._ -]/g,'_').replace(/\.{2,}/g,'.').replace(/^\.+|\.+$/g,'').trim().slice(0,170)||'whatsapp-image';
 const name=stem+(type==='image/jpeg'?'.jpg':'.png'),category=typeof input.category==='string'?input.category.trim():'';
 if(!category||category.length>60||/[\x00-\x1F\x7F]/.test(category))throw new HttpsError('invalid-argument','Choose a valid media category.');
 return {requestId:input.requestId as string,bytes,mimeType:type,size:bytes.length,sha256:sha(bytes),name,category};
}
export function parseWhatsAppVideoUpload(input:any){
 const bad=()=>new HttpsError('invalid-argument','Choose an actual MP4 video up to 16 MB.');
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['action','requestId','name','mimeType','base64','category'].includes(k))||input.action!=='uploadVideo'||!id(input.requestId)||typeof input.name!=='string'||input.name.length>180||!/\.mp4$/i.test(input.name)||input.mimeType!=='video/mp4'||typeof input.base64!=='string'||input.base64.length>Math.ceil(maxVideo/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64))throw bad();
 const bytes=Buffer.from(input.base64,'base64');
 if(!bytes.length||bytes.length>maxVideo||bytes.toString('base64')!==input.base64||!mp4Envelope(bytes))throw bad();
 const stem=input.name.slice(0,-4).replace(/[^a-zA-Z0-9._ -]/g,'_').replace(/\.{2,}/g,'.').replace(/^\.+|\.+$/g,'').trim().slice(0,170)||'whatsapp-video';
 const category=typeof input.category==='string'?input.category.trim():'';
 if(!category||category.length>60||/[\x00-\x1F\x7F]/.test(category))throw new HttpsError('invalid-argument','Choose a valid media category.');
 return {requestId:input.requestId as string,bytes,mimeType:'video/mp4',size:bytes.length,sha256:sha(bytes),name:stem+'.mp4',category};
}
type ImageSource=ReturnType<typeof parseWhatsAppImageUpload>;
export type StoredImage={bytes:Uint8Array;mimeType:string;size:number;generation:string};
export type ImageStorage={create(path:string,image:ImageSource):Promise<void>;read(path:string):Promise<StoredImage>};
const privateStorage=(limit:number,label:string):ImageStorage=>({
 async create(path,image){await getStorage().bucket().file(path).save(image.bytes,{resumable:false,metadata:{contentType:image.mimeType,metadata:{originalName:image.name,sha256:image.sha256}},preconditionOpts:{ifGenerationMatch:0}});},
 async read(path){const f=getStorage().bucket().file(path),[m]=await f.getMetadata(),g=String(m.generation??''),generation=Number(g);if(!/^\d{1,18}$/.test(g)||!Number.isSafeInteger(generation)||generation<=0||String(generation)!==g||!Number.isSafeInteger(Number(m.size))||Number(m.size)>limit||Number(m.size)<=0)throw Error('Invalid private '+label+' metadata');const [bytes]=await getStorage().bucket().file(path,{generation}).download();return {bytes,mimeType:String(m.contentType??''),size:Number(m.size),generation:g};}
});
export async function uploadWhatsAppLibraryImage(db:Firestore,uid:string,claim:string,input:unknown,objects:ImageStorage=privateStorage(max,'image')){
 return uploadWhatsAppLibraryMedia(db,uid,claim,input,'image',objects);
}
export async function uploadWhatsAppLibraryVideo(db:Firestore,uid:string,claim:string,input:unknown,objects:ImageStorage=privateStorage(maxVideo,'video')){
 return uploadWhatsAppLibraryMedia(db,uid,claim,input,'video',objects);
}
async function uploadWhatsAppLibraryMedia(db:Firestore,uid:string,claim:string,input:unknown,kind:'image'|'video',objects:ImageStorage){
 if(!id(uid)||!imageUploadRole((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Authorized active media uploader required.');
 const image=kind==='image'?parseWhatsAppImageUpload(input):parseWhatsAppVideoUpload(input),mediaId=sha('whatsapp-library-'+kind+'-v1:'+uid+':'+image.requestId),path='whatsappMedia/'+uid+'/'+mediaId+(kind==='video'?'.mp4':image.mimeType==='image/jpeg'?'.jpg':'.png'),ref=db.doc('whatsappMedia/'+mediaId);
 const exact=(d:any)=>d&&d.type===kind&&d.uploadedBy===uid&&d.storagePath===path&&d.sha256===image.sha256&&d.size===image.size&&d.mimeType===image.mimeType&&d.name===image.name&&d.category===image.category&&d.uploadRequestId===image.requestId;
 const old=await ref.get();if(old.exists&&!exact(old.data()))throw new HttpsError('already-exists','This upload request already identified a different '+kind+'.');
 let createFailure:unknown;if(!old.exists){try{await objects.create(path,image);}catch(e){createFailure=e;/* Verify exact bytes if create response was lost or object already exists. Never overwrite. */}}
 let stored:StoredImage;try{stored=await objects.read(path);}catch(e){const denied=(v:unknown)=>['403','401','permission-denied'].includes(String((v as {code?:unknown})?.code??''));throw new HttpsError('failed-precondition',denied(e)||denied(createFailure)?'Private '+kind+' storage access denied.':'Private '+kind+' storage could not be verified.');}
 if(!/^\d{1,18}$/.test(stored.generation)||stored.mimeType!==image.mimeType||stored.size!==image.size||stored.bytes.length!==image.size||sha(stored.bytes)!==image.sha256)throw new HttpsError('failed-precondition','Stored '+kind+' does not match the selected bytes.');
 return db.runTransaction(async tx=>{
  const [actor,existing]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);if(!imageUploadRole(actor.data(),claim))throw new HttpsError('permission-denied','Media uploader authorization changed.');
  if(existing.exists){if(!exact(existing.data())||existing.get('storageGeneration')!==stored.generation)throw new HttpsError('already-exists','The '+kind+' upload request has conflicting evidence.');return {id:mediaId,saved:true,duplicate:true};}
  const profile=actor.data()!;tx.create(ref,{name:image.name,mimeType:image.mimeType,size:image.size,type:kind,category:image.category,storagePath:path,uploadedBy:uid,uploadedByName:String(profile.displayName??profile.name??'WELLWITH Staff'),createdAt:FieldValue.serverTimestamp(),sha256:image.sha256,storageGeneration:stored.generation,uploadRequestId:image.requestId});
  return {id:mediaId,saved:true,duplicate:false};
 });
}
