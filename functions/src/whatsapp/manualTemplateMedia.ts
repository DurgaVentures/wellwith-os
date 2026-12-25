import {HttpsError} from 'firebase-functions/v2/https';
export const INVOICE_TEMPLATE_NAME='wellwith_invoice_document';
const fail=(message:string)=>{throw new HttpsError('failed-precondition',message+' No message was sent.');};
const MB=1024*1024;
const formats:Record<string,{mime:string[];max:number}>={
 IMAGE:{mime:['image/jpeg','image/png'],max:5*MB},
 VIDEO:{mime:['video/mp4','video/3gpp'],max:16*MB},
 DOCUMENT:{mime:['application/pdf'],max:10*MB}
};
export function mediaHeaderFormat(components:any):string {
 return String(Array.isArray(components)?components.find((x:any)=>x?.type==='HEADER')?.format??'':'');
}
export function bodySlots(body:string):number {
 const matches=[...body.matchAll(/\{\{([^{}]+)\}\}/g)].map(m=>m[1]);
 if(!matches.length)return 0;
 const slots=[...new Set(matches.map(Number))].sort((a,b)=>a-b);
 if(slots.length>20||matches.some(x=>!/^([1-9]\d?)$/.test(x))||slots.some((x,i)=>x!==i+1))return -1;
 return slots.length;
}
export function templateBodyParameters(body:string,values:unknown){
 const count=bodySlots(body);
 if(count<0)fail('This template uses unsupported variable formats.');
 if(count===0){if(values!==undefined&&(!Array.isArray(values)||values.length))fail('This template does not need variable values.');return {body,parameters:[]};}
 if(!Array.isArray(values)||values.length!==count||values.some(x=>typeof x!=='string'||!x.trim()||x.length>250||/[\r\n\t{}]/.test(x)))fail('Enter all required template variable values.');
 const cleaned=(values as string[]).map(x=>x.trim());
 return {body:body.replace(/\{\{(\d+)\}\}/g,(_,n)=>cleaned[Number(n)-1]),parameters:cleaned.map(text=>({type:'text',text}))};
}
export function readManualMedia(format:string,value:unknown){
 if(!Object.hasOwn(formats,format)){if(value!==undefined)fail('This template does not accept a media attachment.');return null;}
 const rule=formats[format],v=value as {name?:unknown;mimeType?:unknown;base64?:unknown}|null;
 if(!v||!rule.mime.includes(String(v.mimeType))||typeof v.name!=='string'||!v.name.trim()||v.name.length>180||typeof v.base64!=='string'||v.base64.length>Math.ceil(rule.max/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(v.base64))fail('Choose a supported attachment of the required type and size.');
 const data=Buffer.from(v!.base64 as string,'base64'),mimeType=String(v!.mimeType);
 if(!data.length||data.length>rule.max||data.toString('base64')!==v!.base64)fail('Invalid attachment data.');
 const signature=mimeType==='application/pdf'?data.subarray(0,5).toString()==='%PDF-':
  mimeType==='image/jpeg'?data[0]===255&&data[1]===216&&data[2]===255:
  mimeType==='image/png'?data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
  data.length>=12&&data.subarray(4,8).toString()==='ftyp';
 if(!signature)fail('Attachment contents do not match its file type.');
 return {data,mimeType,name:(v!.name as string).replace(/[\\/\u0000-\u001f]/g,'_'),type:format.toLowerCase()};
}
export async function uploadManualTemplateMedia(phoneNumberId:string,token:string,media:NonNullable<ReturnType<typeof readManualMedia>>){
 const form=new FormData();form.set('messaging_product','whatsapp');form.set('type',media.mimeType);
 form.set('file',new Blob([new Uint8Array(media.data)],{type:media.mimeType}),media.name);
 let response:Response;
 try{response=await fetch('https://graph.facebook.com/v27.0/'+encodeURIComponent(phoneNumberId)+'/media',{method:'POST',headers:{Authorization:'Bearer '+token},body:form,redirect:'error',signal:AbortSignal.timeout(30000)});}catch{throw new HttpsError('failed-precondition','Attachment upload could not be confirmed. No message was sent.');}
 const result=await response.json().catch(()=>({})) as any;
 if(!response.ok||!/^\d{1,64}$/.test(String(result.id??'')))fail('WhatsApp did not accept the attachment.');
 const id=String(result.id);
 return {type:media.type,[media.type]:{id,...(media.type==='document'?{filename:media.name}:{})}};
}
