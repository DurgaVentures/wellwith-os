import {validateStaticStoreUrlButton} from './mediaTemplateBody.js';
import type { validateTemplateMedia } from './templateMediaValidation.js';
type Media=ReturnType<typeof validateTemplateMedia>;
const GRAPH='https://graph.facebook.com/v27.0/', APP_ID='29570161746008651';
export type MediaTemplateBody={name:string;language:string;category:'UTILITY'|'MARKETING';body:string;examples:string[];urlButton?:{label:string;url:string}};
export function mediaTemplatePayload(draft:MediaTemplateBody,format:Media['format'],handle:string){
 if(!handle||handle.length>4096||/[\s\x00-\x1f]/.test(handle))throw Error('Meta sample handle not confirmed.');
 const urlButton=validateStaticStoreUrlButton(draft.urlButton,draft.category);if(urlButton&&format!=='IMAGE')throw Error('Static website buttons require an IMAGE header.');
 return {name:draft.name,language:draft.language,category:draft.category,parameter_format:'POSITIONAL',components:[
  {type:'HEADER',format,example:{header_handle:[handle]}},
  {type:'BODY',text:draft.body,...(draft.examples.length?{example:{body_text:[draft.examples]}}:{})},
  ...(urlButton?[{type:'BUTTONS',buttons:[{type:'URL',text:urlButton.label,url:urlButton.url}]}]:[])
 ]};
}
export function mediaTemplateProvider(token:string,wabaId:string,draft:MediaTemplateBody,media:Media,fetcher:typeof fetch=fetch){
 const options={redirect:'error' as const,signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+token}};
 const templateUrl=GRAPH+wabaId+'/message_templates';
 return {
  async verifyAbsent(){
   const url=new URL(templateUrl);url.searchParams.set('name',draft.name);url.searchParams.set('fields','name,language');url.searchParams.set('limit','100');
   const r=await fetcher(url,{...options,signal:AbortSignal.timeout(25000)});const v=await r.json().catch(()=>({})) as {data?:unknown;paging?:{next?:unknown}};
   if(!r.ok||!Array.isArray(v.data)||v.paging?.next||v.data.some(x=>!x||typeof x.name!=='string'||typeof x.language!=='string'))throw Error('Could not completely verify existing template names.');
   if(v.data.some(x=>x.name===draft.name&&x.language===draft.language))throw Error('This template name and language already exist.');
  },
  async uploadSample(){
   const url=new URL(GRAPH+APP_ID+'/uploads');
   url.searchParams.set('file_name',media.name);url.searchParams.set('file_type',media.mimeType);url.searchParams.set('file_length',String(media.data.length));
   const r=await fetcher(url,{...options,method:'POST',signal:AbortSignal.timeout(25000)});const v=await r.json().catch(()=>({})) as {id?:unknown};
   if(!r.ok||typeof v.id!=='string'||v.id.length>2048||!/^upload:[a-zA-Z0-9_+=:.-]+(?:\?sig=[a-zA-Z0-9_+=:.-]+)?$/.test(v.id))throw Error('Meta sample upload session could not be verified.');
   const target=new URL(GRAPH+v.id);if(target.origin!=='https://graph.facebook.com'||!target.pathname.startsWith('/v27.0/upload:'))throw Error('Invalid Meta sample upload target.');
   const u=await fetcher(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{Authorization:'OAuth '+token,file_offset:'0','Content-Type':'application/octet-stream'},body:new Uint8Array(media.data)});
   const sample=await u.json().catch(()=>({})) as {h?:unknown};
   if(!u.ok||typeof sample.h!=='string'||!sample.h||sample.h.length>4096||/[\s\x00-\x1f]/.test(sample.h))throw Error('Meta sample upload was not verified.');
   return sample.h;
  },
  async submit(handle:string){
   const r=await fetcher(templateUrl,{...options,method:'POST',signal:AbortSignal.timeout(30000),headers:{...options.headers,'Content-Type':'application/json'},body:JSON.stringify(mediaTemplatePayload(draft,media.format,handle))});
   const v=await r.json().catch(()=>({})) as {id?:unknown};
   return r.ok&&typeof v.id==='string'&&/^\d{1,64}$/.test(v.id)?v.id:null;
  }
 };
}
export async function runMediaTemplateSubmission<T>(provider:{verifyAbsent:()=>Promise<void>;uploadSample:()=>Promise<string>;submit:(handle:string)=>Promise<string|null>},guard:{
 claim:()=>Promise<T>;authorizePost:(claim:T)=>Promise<void>;record:(claim:T,state:'upload_unconfirmed'|'post_unconfirmed'|'pending',id?:string)=>Promise<void>
}){
 await provider.verifyAbsent();
 const claim=await guard.claim(); // active owner/super_admin and durable attempt
 let handle:string;
 try{handle=await provider.uploadSample();}catch{try{await guard.record(claim,'upload_unconfirmed');}catch{} return {state:'upload_unconfirmed' as const};}
 // A second exact catalogue check and fresh role transaction before POST.
 await provider.verifyAbsent();
 await guard.authorizePost(claim);
 let id:string|null=null;try{id=await provider.submit(handle);}catch{/* Unknown POST: never retry */}
 if(!id){try{await guard.record(claim,'post_unconfirmed');}catch{}return {state:'post_unconfirmed' as const};}
 try{await guard.record(claim,'pending',id);}catch{/* claim remains */}
 return {state:'pending' as const,id};
}
