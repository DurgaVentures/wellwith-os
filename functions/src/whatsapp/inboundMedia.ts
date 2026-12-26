import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {type Firestore} from 'firebase-admin/firestore';
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const TYPES:Record<string,Set<string>>={
 image:new Set(['image/jpeg','image/png','image/webp']),
 sticker:new Set(['image/webp']),
 audio:new Set(['audio/aac','audio/mp4','audio/mpeg','audio/amr','audio/ogg','audio/opus']),
 video:new Set(['video/mp4','video/3gpp']),
 document:new Set(['application/pdf','text/plain','application/msword','application/vnd.ms-excel','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation'])
};
const EXT:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','audio/aac':'aac','audio/mp4':'m4a','audio/mpeg':'mp3','audio/amr':'amr','audio/ogg':'ogg','audio/opus':'opus','video/mp4':'mp4','video/3gpp':'3gp','application/pdf':'pdf','text/plain':'txt','application/msword':'doc','application/vnd.ms-excel':'xls','application/vnd.ms-powerpoint':'ppt','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx','application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx'};
const MAX_BYTES=20*1024*1024; // Base64 JSON stays inside the v2 non-streaming response limit.
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const numericId=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,40}$/.test(v);
const mime=(v:unknown)=>String(v??'').split(';')[0].trim().toLowerCase();
export type StoredInbound={mediaId:string;type:string;fileName:string;mimeType:string};
export async function getBoundInboundMedia(db:Firestore,conversationId:unknown,messageId:unknown,phoneId:string):Promise<StoredInbound>{
 if(!validId(conversationId)||!validId(messageId))throw new HttpsError('invalid-argument','Invalid message reference.');
 const ref=db.doc('whatsappConversations/'+conversationId);
 const [c,m]=await Promise.all([ref.get(),ref.collection('messages').doc(messageId).get()]);
 const conversation=c.data(), message=m.data(), content=message?.content;
 if(!conversation||!message||conversation.phoneNumberId!==phoneId||message.phoneNumberId!==phoneId||typeof conversation.waId!=='string'||digest(phoneId+':'+conversation.waId)!==conversationId||message.waId!==conversation.waId||typeof message.wamid!=='string'||digest(phoneId+':'+message.wamid)!==messageId||message.direction!=='inbound'||!Object.hasOwn(TYPES,String(message.type))||content?.type!==message.type||!numericId(content?.mediaId))throw new HttpsError('not-found','No downloadable incoming attachment was found for this message.');
 return {mediaId:content.mediaId,type:message.type,fileName:String(content.fileName??content.filename??''),mimeType:mime(content.mimeType)};
}
export function safeMediaUrl(value:unknown):URL {
 try{
 const url=new URL(String(value));
 if(url.protocol!=='https:'||url.username||url.password||url.port||!['lookaside.fbsbx.com','lookaside.facebook.com'].includes(url.hostname))throw new Error();
 return url;
 }catch{throw new HttpsError('failed-precondition','The media provider returned an unexpected download address.');}
}
function safeFilename(name:string,type:string,m:string){
 const cleaned=name.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g,'_').trim().slice(0,100);
 const suffix='.'+EXT[m];
 return (cleaned.replace(/\.[a-z0-9]{1,10}$/i,'').replace(/^\.+/,'')||type)+suffix;
}
function unavailable():never{throw new HttpsError('not-found','This attachment is no longer available from WhatsApp. Ask the sender to resend it.');}
export async function retrieveInboundMedia(stored:StoredInbound,phoneId:string,token:string,fetcher:typeof fetch=fetch){
 if(!numericId(stored.mediaId)||!numericId(phoneId)||!Object.hasOwn(TYPES,stored.type))throw new HttpsError('failed-precondition','The stored attachment reference is invalid.');
 const headers={Authorization:'Bearer '+token};
 const signal=AbortSignal.timeout(45000);
 try{
 const meta=await fetcher('https://graph.facebook.com/v27.0/'+stored.mediaId+'?phone_number_id='+phoneId,{headers,redirect:'error',signal});
 if(meta.status===404||meta.status===410)unavailable();
 if(!meta.ok)throw new HttpsError('unavailable','WhatsApp could not retrieve this attachment right now.');
 const info=await meta.json() as {id?:unknown;url?:unknown;mime_type?:unknown;file_size?:unknown;sha256?:unknown};
 if(String(info.id??'')!==stored.mediaId)throw new HttpsError('failed-precondition','The provider returned a different attachment.');
 const type=mime(info.mime_type), size=Number(info.file_size);
 if(!TYPES[stored.type].has(type)||(stored.mimeType&&stored.mimeType!==type))throw new HttpsError('failed-precondition','The attachment format is unsupported or did not match its message.');
 if(!Number.isSafeInteger(size)||size<=0)throw new HttpsError('failed-precondition','The provider did not report a valid attachment size.');
 if(size>MAX_BYTES)throw new HttpsError('resource-exhausted','This attachment is larger than the current 20 MB download limit.');
 const response=await fetcher(safeMediaUrl(info.url),{headers,redirect:'error',signal});
 if(response.status===404||response.status===410)unavailable();
 if(!response.ok||!response.body)throw new HttpsError('unavailable','WhatsApp could not download this attachment. Try again.');
 const responseMime=mime(response.headers.get('content-type'));
 if(responseMime&&responseMime!==type&&responseMime!=='application/octet-stream')throw new HttpsError('failed-precondition','The downloaded file type did not match the message.');
 const reader=response.body.getReader();const chunks:Uint8Array[]=[];let bytes=0;
 try{
  while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>size||bytes>MAX_BYTES){await reader.cancel();throw new HttpsError('resource-exhausted','Attachment exceeded its verified size.');}chunks.push(part.value);}
 }finally{reader.releaseLock();}
 if(bytes!==size)throw new HttpsError('data-loss','Incomplete attachment. Please retry.');
 const buffer=Buffer.concat(chunks);
 if(typeof info.sha256==='string'&&info.sha256){const hash=createHash('sha256').update(buffer); const expected=info.sha256;const isHex=/^[a-f0-9]{64}$/i.test(expected);const actual=hash.digest(isHex?'hex':'base64');if(actual!==(isHex?expected.toLowerCase():expected))throw new HttpsError('data-loss','Attachment integrity check failed.');}
 return {base64:buffer.toString('base64'),mimeType:type,fileName:safeFilename(stored.fileName,stored.type,type)};
 }catch(error){if(error instanceof HttpsError)throw error;throw new HttpsError('unavailable','Unable to retrieve this attachment. Please retry.');}
}
