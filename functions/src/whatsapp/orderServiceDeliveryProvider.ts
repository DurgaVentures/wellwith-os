import {createHash} from 'node:crypto';
import {getOrderServiceTemplateForStage,compatibleOrderStageName,compatibleOrderStageCatalogue,orderLifecycleComponentDigest,projectOrderStageCatalogue,projectDeclaredOrderNoticeCatalogue,getDeclaredOrderNoticeSpec,type StageCatalogueReview,type DeclaredOrderNoticeReview} from './orderStageCatalogue.js';
import type {OrderStage} from './orderStatusOutboxPlan.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
const graph='https://graph.facebook.com/v27.0/';
const id=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{4,31}$/.test(x);
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
async function json(r:Response,max=524288){
 if(!r.body)throw Error('response unavailable');const reader=r.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{for(;;){const v=await reader.read();if(v.done)break;size+=v.value.byteLength;if(size>max){await reader.cancel();throw Error('oversize');}parts.push(v.value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let p=0;for(const part of parts){bytes.set(part,p);p+=part.length;}return JSON.parse(new TextDecoder().decode(bytes));
}
export async function readExactOrderServiceProvider(token:string,line:string,fetcher=fetch):Promise<{rows:StageCatalogueReview[];contactMobile:string;compatible?:StageCatalogueReview[];noticeRows?:DeclaredOrderNoticeReview[]}>{
 if(!token||!id(line))throw Error('Provider unavailable');
 const get=async(path:string,fields:string)=>{const u=new URL(graph+path);u.searchParams.set('fields',fields);u.searchParams.set('limit','100');const r=await fetcher(u,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Provider unavailable');return json(r);};
 const [phones,catalogue]=await Promise.all([get(WHATSAPP_BUSINESS_ACCOUNT_ID+'/phone_numbers','id,display_phone_number'),get(WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates','id,name,status,category,language,components,parameter_format')]);
 if(!Array.isArray(phones?.data)||phones.data.length>100||phones?.paging?.next||phones.data.some((p:any)=>!id(p?.id)))throw Error('Provider line unavailable');
 const match=phones.data.filter((p:any)=>p.id===line),raw=match[0]?.display_phone_number;
 if(match.length!==1||typeof raw!=='string'||!/^\+?[0-9 ()-]{12,30}$/.test(raw))throw Error('Provider line unavailable');
 const contactMobile=raw.replace(/\D/g,'');if(!/^91[6-9]\d{9}$/.test(contactMobile))throw Error('Provider line unavailable');
 const rows=projectOrderStageCatalogue(catalogue);if(rows.length!==5||rows.some(x=>x.state==='catalogue_incomplete'))throw Error('Provider catalogue unavailable');
 const compatible=compatibleOrderStageCatalogue(catalogue);if(!compatible)throw Error('Provider catalogue unavailable');
 return {rows,compatible,contactMobile,noticeRows:projectDeclaredOrderNoticeCatalogue(catalogue)};
}
export type OrderServiceDelivery={variant?:'declared_notice';stage:OrderStage;templateId:string;name:string;language:string;componentDigest:string;parameterDigest:string;values:string[];key:string;recipient:string;phoneNumberId:string};
export function exactOrderServicePayload(x:OrderServiceDelivery){
 if(x.variant==='declared_notice'){
  const notice=getDeclaredOrderNoticeSpec(x.stage);
  if(!notice||!id(x.phoneNumberId)||!id(x.templateId)||x.name!==notice.name||x.language!=='en'||x.componentDigest!==orderLifecycleComponentDigest(x.templateId,x.name,x.language,'UTILITY',notice.body)||!hex(x.key)||!/^91[6-9]\d{9}$/.test(x.recipient)||!Array.isArray(x.values)||x.values.length!==0||hash(x.values)!==x.parameterDigest)return null;
  return {messaging_product:'whatsapp',recipient_type:'individual',to:x.recipient,type:'template',template:{name:x.name,language:{code:'en'}},biz_opaque_callback_data:'ww-order-stage:'+x.key};
 }
 const spec=getOrderServiceTemplateForStage(x.stage);
 if(!spec||!id(x.phoneNumberId)||!id(x.templateId)||!compatibleOrderStageName(x.stage,x.name)||x.language!=='en'||x.componentDigest!==orderLifecycleComponentDigest(x.templateId,x.name,x.language,'UTILITY',spec.body)||!hex(x.key)||!/^91[6-9]\d{9}$/.test(x.recipient)||!Array.isArray(x.values)||x.values.length!==spec.examples.length||x.values.some(v=>typeof v!=='string'||!v.length||v.length>180||v!==v.trim()||/[\x00-\x1f\x7f]/.test(v))||!/^[-A-Za-z0-9_]{1,160}$/.test(x.values[0])||hash(x.values)!==x.parameterDigest)return null;
 if(x.stage==='confirmation'&&(!/^\d+\.\d{2}$/.test(x.values[1])||Number(x.values[1])<=0||!/[\p{L}\p{N}]/u.test(x.values[2])))return null;
 if(x.stage==='dispatched'&&(!/^[-A-Za-z0-9 .&()]{2,60}$/.test(x.values[1])||!/^[-A-Za-z0-9]{5,50}$/.test(x.values[2])))return null;
 return {messaging_product:'whatsapp',recipient_type:'individual',to:x.recipient,type:'template',template:{name:x.name,language:{code:'en'},components:[{type:'body',parameters:x.values.map(text=>({type:'text',text}))}]},biz_opaque_callback_data:'ww-order-stage:'+x.key};
}
export async function postReviewedOrderServiceDelivery(token:string,x:OrderServiceDelivery,beforePost:()=>Promise<boolean>,fetcher=fetch){
 const payload=exactOrderServicePayload(x);if(!token||!payload)return {state:'held' as const};
 try{if(!await beforePost())return {state:'held' as const};const res=await fetcher(graph+x.phoneNumberId+'/messages',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(20000),body:JSON.stringify(payload)});const d=await json(res,65536);
  if(!res.ok)return {state:res.status>=400&&res.status<500?'rejected' as const:'unknown' as const};
  const contact=d?.contacts,rows=d?.messages,wamid=rows?.[0]?.id;
  if(!Array.isArray(contact)||contact.length!==1||contact[0]?.wa_id!==x.recipient||!Array.isArray(rows)||rows.length!==1||typeof wamid!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(wamid))return {state:'unknown' as const};
  return {state:'accepted' as const,wamid};
 }catch{return {state:'unknown' as const};}
}
