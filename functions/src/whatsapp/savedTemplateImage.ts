/** Saved image references are private registered records, not URLs or client
 * supplied media IDs. Re-read the exact reviewed generation and bytes before a
 * deliberate template send or sample submission. This helper does not upload. */
import {type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readBroadcastImage,broadcastImageDigest,type ImageObjectReader,readBroadcastImageObject} from './exhibitionBroadcastImage.js';
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message);};
export async function resolveSavedTemplateImage(db:Firestore,format:unknown,saved:unknown,attachment:unknown,reader:ImageObjectReader=readBroadcastImageObject){
 if(saved===undefined)return attachment;
 if(format!=='IMAGE'||attachment!==undefined||!exact(saved,['mediaId','digest'])||typeof saved.mediaId!=='string'||typeof saved.digest!=='string'||!/^[a-f0-9]{64}$/.test(saved.digest))return fail('Choose one reviewed saved image for an IMAGE header only.');
 const {binding,bytes}=await readBroadcastImage(db,saved.mediaId,reader);
 if(broadcastImageDigest(binding)!==saved.digest)return fail('Saved image changed. Preview it again before continuing.');
 return {format:'IMAGE',name:binding.name,mimeType:binding.mimeType,base64:Buffer.from(bytes).toString('base64')};
}
/** For template creation, saved image is just the reviewed example for Meta.
 * It is not a permanent attachment for subsequent template sends. */
export async function resolveSavedTemplateSample(db:Firestore,sample:unknown,reader:ImageObjectReader=readBroadcastImageObject){
 if(!sample||typeof sample!=='object'||!Object.hasOwn(sample,'savedImage'))return sample;
 if(!exact(sample,['format','savedImage'])||sample.format!=='IMAGE'||sample.savedImage===undefined)return fail('Choose one reviewed saved IMAGE sample.');
 return resolveSavedTemplateImage(db,sample.format,sample.savedImage,undefined,reader);
}
