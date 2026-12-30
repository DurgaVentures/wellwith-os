/** Single-post Graph transport; hard OFF by default and never imported from
 * an untrusted callable. Fresh approved exact catalogue is required in worker. */
import {BROADCAST_RUNTIME_ENABLED,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
import {EXHIBITION_INSTALL_TEMPLATE,exhibitionInstallTemplateCatalogReason} from './exhibitionInstallTemplateDraft.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {createHash} from 'node:crypto';
const graph='https://graph.facebook.com/v27.0/';
export type BroadcastTemplateDiagnostic={catalogueMatches:number;componentTypes:string[];headerFormat:string;parameterFormat:string;buttonCount:number;buttonType:string;buttonLabel:string;installOriginMatches:boolean;installPathMatches:boolean;installQueryMatches:boolean;installFragmentEmpty:boolean};
const known=(v:unknown,options:string[])=>typeof v==='string'&&options.includes(v)?v:'unknown';
function describeBroadcastTemplate(catalog:any):BroadcastTemplateDiagnostic{
 const matches=Array.isArray(catalog?.data)?catalog.data.filter((x:any)=>x?.name===EXHIBITION_INSTALL_TEMPLATE.name&&x.language===EXHIBITION_INSTALL_TEMPLATE.language):[];
 const x=matches.length===1?matches[0]:null,parts=Array.isArray(x?.components)?x.components:[],buttons=parts.find((v:any)=>v?.type==='BUTTONS')?.buttons,b=Array.isArray(buttons)&&buttons.length===1?buttons[0]:null;
 let u:URL|null=null;try{if(typeof b?.url==='string'&&b.url.length<=2048)u=new URL(b.url);}catch{}
 const expected=new URL(EXHIBITION_INSTALL_TEMPLATE.url);
 return {catalogueMatches:matches.length,componentTypes:parts.slice(0,10).map((v:any)=>known(v?.type,['BODY','HEADER','FOOTER','BUTTONS'])),headerFormat:known(parts.find((v:any)=>v?.type==='HEADER')?.format,['TEXT','IMAGE','VIDEO','DOCUMENT','LOCATION']),parameterFormat:x?.parameter_format==null?'omitted':known(x.parameter_format,['POSITIONAL','NAMED']),buttonCount:Array.isArray(buttons)?buttons.length:0,buttonType:known(b?.type,['URL','QUICK_REPLY','PHONE_NUMBER','COPY_CODE','FLOW']),buttonLabel:typeof b?.text==='string'&&b.text.length<=40&&!/[\x00-\x1F\x7F]/.test(b.text)?b.text:'',installOriginMatches:u?.origin===expected.origin,installPathMatches:u?.pathname===expected.pathname,installQueryMatches:u?.search===expected.search,installFragmentEmpty:u?.hash===''};
}
export class BroadcastTemplateReadError extends Error{constructor(readonly reason:string,readonly diagnostic?:BroadcastTemplateDiagnostic){super(reason);}}
/** Owner review only. If strict provider query was rejected, project the
 * ordinary known catalogue shape. This read never qualifies a template. */
export async function diagnoseBroadcastTemplate(token:string,fetcher=fetch){
 if(!token)return undefined;
 try{const u=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');u.searchParams.set('fields','id,name,status,category,language,components,rejected_reason');u.searchParams.set('limit','100');
 const r=await fetcher(u,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)return undefined;return describeBroadcastTemplate(await r.json());}catch{return undefined;}
}
export async function readExactBroadcastTemplate(token:string,fetcher=fetch){
 if(!token)throw new BroadcastTemplateReadError('provider_not_configured');
 const u=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');u.searchParams.set('name',EXHIBITION_INSTALL_TEMPLATE.name);u.searchParams.set('fields','id,name,language,status,category,components,parameter_format');u.searchParams.set('limit','100');
 let r:Response;try{r=await fetcher(u,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});}catch{throw new BroadcastTemplateReadError('provider_catalog_connection_failed');}
 if(!r.ok)throw new BroadcastTemplateReadError(r.status===401||r.status===403?'provider_catalog_access_denied':r.status===429?'provider_catalog_rate_limited':r.status>=500?'provider_catalog_temporarily_unavailable':'provider_catalog_request_rejected');
 let catalog:any;try{catalog=await r.json();}catch{throw new BroadcastTemplateReadError('provider_catalog_invalid');}
 const mismatch=exhibitionInstallTemplateCatalogReason(catalog);if(mismatch)throw new BroadcastTemplateReadError(mismatch,describeBroadcastTemplate(catalog));
 const t=catalog.data.find((x:any)=>x.name===EXHIBITION_INSTALL_TEMPLATE.name&&x.language===EXHIBITION_INSTALL_TEMPLATE.language);
 const templateDigest=createHash('sha256').update(JSON.stringify([t.id,t.name,t.language,t.category,t.status,t.parameter_format??'POSITIONAL',t.components])).digest('hex');
 return {catalog,templateId:String(t.id),templateDigest};
}
export async function sendExactBroadcastMessage(token:string,c:Campaign,r:RecipientRecord,fetcher=fetch,beforePost:()=>Promise<boolean>=async()=>false){
 if(!BROADCAST_RUNTIME_ENABLED)return {kind:'uncertain' as const};
 return sendExactBroadcastMessageCore(token,c,r,fetcher,beforePost);
}
async function sendExactBroadcastMessageCore(token:string,c:Campaign,r:RecipientRecord,fetcher=fetch,beforePost:()=>Promise<boolean>=async()=>false){
 if(!token||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||c.templateName!==EXHIBITION_INSTALL_TEMPLATE.name||c.language!==EXHIBITION_INSTALL_TEMPLATE.language||!/^\d{1,64}$/.test(c.phoneNumberId)||r.state!=='sending'||!r.attemptId||!/^\d{10}$/.test(r.mobile))return {kind:'uncertain' as const};
 try{const fresh=await readExactBroadcastTemplate(token,fetcher);if(fresh.templateId!==c.templateId||fresh.templateDigest!==c.templateDigest)return {kind:'uncertain' as const};
  if(!await beforePost())return {kind:'suppressed' as const};
  const res=await fetcher(graph+c.phoneNumberId+'/messages',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:'91'+r.mobile,type:'template',template:{name:c.templateName,language:{code:c.language},components:[{type:'body',parameters:[{type:'text',text:r.eventLabel}]}]},biz_opaque_callback_data:'ww-broadcast:'+r.attemptId})});
  const result=await res.json() as any;if(!res.ok){const code=Number.isSafeInteger(result?.error?.code)?result.error.code:undefined;return res.status>=400&&res.status<500?{kind:'rejected' as const,code}:{kind:'uncertain' as const};}
  const id=result?.messages?.length===1?result.messages[0]?.id:null;return typeof id==='string'&&/^wamid\.[^\s/]{1,506}$/.test(id)?{kind:'accepted' as const,wamid:id}:{kind:'uncertain' as const};
 }catch{return {kind:'uncertain' as const};}
}
