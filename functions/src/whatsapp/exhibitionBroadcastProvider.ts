/** Single-post Graph transport; hard OFF by default and never imported from
 * an untrusted callable. Fresh approved exact catalogue is required in worker. */
import {BROADCAST_RUNTIME_ENABLED,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
import {EXHIBITION_INSTALL_TEMPLATE,exhibitionTemplateDefinition,exhibitionInstallTemplateCatalogReason,exhibitionInstallTemplatePresentation} from './exhibitionInstallTemplateDraft.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {createHash} from 'node:crypto';
import {broadcastImageDigest,type BroadcastImageBinding} from './exhibitionBroadcastImage.js';
const graph='https://graph.facebook.com/v27.0/';
export type BroadcastTemplateDiagnostic={catalogueMatches:number;componentTypes:string[];headerFormat:string;parameterFormat:string;buttonCount:number;buttonType:string;buttonLabel:string;selectedTemplateName:string;websiteRootMatches:boolean;exactStaticDestinationMatches:boolean;installOriginMatches:boolean;installPathMatches:boolean;installQueryMatches:boolean;installFragmentEmpty:boolean};
const known=(v:unknown,options:string[])=>typeof v==='string'&&options.includes(v)?v:'unknown';
function describeBroadcastTemplate(catalog:any,selectedId?:string):BroadcastTemplateDiagnostic{
 // Diagnostics must refer to the exact requested template, never the older install
 // template from the same catalogue response.
 const rows=Array.isArray(catalog?.data)?catalog.data:[],selected=selectedId===undefined?EXHIBITION_INSTALL_TEMPLATE.name:rows.find((x:any)=>x?.id===selectedId)?.name,t=exhibitionTemplateDefinition(selected);
 const matches=t?rows.filter((x:any)=>x?.name===t.name&&x.language===t.language):[];
 const x=matches.length===1&&(selectedId===undefined||matches[0].id===selectedId)?matches[0]:null,parts=Array.isArray(x?.components)?x.components:[],buttons=parts.find((v:any)=>v?.type==='BUTTONS')?.buttons,b=Array.isArray(buttons)&&buttons.length===1?buttons[0]:null;
 let u:URL|null=null;try{if(typeof b?.url==='string'&&b.url.length<=2048)u=new URL(b.url);}catch{}
 const expected=new URL(EXHIBITION_INSTALL_TEMPLATE.url);
 return {catalogueMatches:matches.length,selectedTemplateName:t?.name??'',websiteRootMatches:b?.type==='URL'&&b?.url==='https://store.wellwithkarnataka.in/',exactStaticDestinationMatches:b?.type==='URL'&&[EXHIBITION_INSTALL_TEMPLATE.url,'https://store.wellwithkarnataka.in/'].includes(b?.url),componentTypes:parts.slice(0,10).map((v:any)=>known(v?.type,['BODY','HEADER','FOOTER','BUTTONS'])),headerFormat:known(parts.find((v:any)=>v?.type==='HEADER')?.format,['TEXT','IMAGE','VIDEO','DOCUMENT','LOCATION']),parameterFormat:x?.parameter_format==null?'omitted':known(x.parameter_format,['POSITIONAL','NAMED']),buttonCount:Array.isArray(buttons)?buttons.length:0,buttonType:known(b?.type,['URL','QUICK_REPLY','PHONE_NUMBER','COPY_CODE','FLOW']),buttonLabel:typeof b?.text==='string'&&b.text.length<=40&&!/[\x00-\x1F\x7F]/.test(b.text)?b.text:'',installOriginMatches:u?.origin===expected.origin,installPathMatches:u?.pathname===expected.pathname,installQueryMatches:u?.search===expected.search,installFragmentEmpty:u?.hash===''};
}
export class BroadcastTemplateReadError extends Error{constructor(readonly reason:string,readonly diagnostic?:BroadcastTemplateDiagnostic){super(reason);}}
/** Owner review only. If strict provider query was rejected, project the
 * ordinary known catalogue shape. This read never qualifies a template. */
export async function diagnoseBroadcastTemplate(token:string,fetcher=fetch,selectedId?:string){
 if(!token)return undefined;
 try{const u=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');u.searchParams.set('fields','id,name,status,category,language,components,rejected_reason');u.searchParams.set('limit','100');
 const r=await fetcher(u,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)return undefined;return describeBroadcastTemplate(await r.json(),selectedId);}catch{return undefined;}
}
export async function readExactBroadcastTemplate(token:string,fetcher=fetch,selectedId?:string){
 if(!token)throw new BroadcastTemplateReadError('provider_not_configured');
 const u=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');if(selectedId===undefined)u.searchParams.set('name',EXHIBITION_INSTALL_TEMPLATE.name);else if(!/^\d{1,64}$/.test(selectedId))throw new BroadcastTemplateReadError('provider_exact_template_not_unique');u.searchParams.set('fields','id,name,language,status,category,components,parameter_format');u.searchParams.set('limit','100');
 let r:Response;try{r=await fetcher(u,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});}catch{throw new BroadcastTemplateReadError('provider_catalog_connection_failed');}
 if(!r.ok)throw new BroadcastTemplateReadError(r.status===401||r.status===403?'provider_catalog_access_denied':r.status===429?'provider_catalog_rate_limited':r.status>=500?'provider_catalog_temporarily_unavailable':'provider_catalog_request_rejected');
 let catalog:any;try{catalog=await r.json();}catch{throw new BroadcastTemplateReadError('provider_catalog_invalid');}
 const selected=selectedId===undefined?EXHIBITION_INSTALL_TEMPLATE.name:Array.isArray(catalog?.data)&&!catalog?.paging?.next?catalog.data.find((x:any)=>x?.id===selectedId)?.name:null;
 if(!exhibitionTemplateDefinition(selected))throw new BroadcastTemplateReadError('provider_exact_template_not_unique');
 const mismatch=exhibitionInstallTemplateCatalogReason(catalog,selected);if(mismatch)throw new BroadcastTemplateReadError(mismatch,describeBroadcastTemplate(catalog,selectedId));
 const t=catalog.data.find((x:any)=>x.name===selected&&x.language===exhibitionTemplateDefinition(selected)!.language);if(selectedId!==undefined&&t.id!==selectedId)throw new BroadcastTemplateReadError('provider_exact_template_not_unique');
 const templateDigest=createHash('sha256').update(JSON.stringify([t.id,t.name,t.language,t.category,t.status,t.parameter_format??'POSITIONAL',t.components])).digest('hex');
 // Provider approval/example shape is checked above. The selected image is
 // independently verified and bound by the queue. Meta's sample upload
 // handle and example payload are not sent, can rotate, and must not change
 // the identity of the otherwise identical approved message.
 const presentation=exhibitionInstallTemplatePresentation(catalog,selected)!;
 const semanticTemplateDigest=createHash('sha256').update(JSON.stringify(['approved-template-presentation-v2',String(t.id),t.name,t.language,t.category,t.status,t.parameter_format??'POSITIONAL',t.components.map((p:any)=>p.type),presentation.headerType,presentation.header,presentation.body,presentation.footer,presentation.buttonLabel,presentation.installationUrl])).digest('hex');
 return {catalog,templateId:String(t.id),templateName:String(t.name),language:String(t.language),presentation,templateDigest,semanticTemplateDigest};
}
export function templateDigestForCampaign(provider:Awaited<ReturnType<typeof readExactBroadcastTemplate>>,campaign:Campaign){
 const version=(campaign as Campaign&{templateDigestVersion?:number}).templateDigestVersion;
 return version===2?provider.semanticTemplateDigest:version===undefined?provider.templateDigest:'';
}
type ProviderImage={id:string;binding:BroadcastImageBinding};
const mediaId=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
function mediaHash(v:unknown){if(typeof v!=='string')return '';if(/^[a-fA-F0-9]{64}$/.test(v))return v.toLowerCase();if(/^[A-Za-z0-9+/]{43}=$/.test(v))return Buffer.from(v,'base64').toString('hex');return '';}
export async function verifyProviderBroadcastImage(token:string,line:string,image:ProviderImage,fetcher=fetch){
 if(!token||!mediaId(line)||!mediaId(image.id))return false;
 try{const u=new URL(graph+image.id);u.searchParams.set('phone_number_id',line);
 const r=await fetcher(u,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)return false;const d=await r.json() as any;
 return d?.id===image.id&&d.messaging_product==='whatsapp'&&d.mime_type===image.binding.mimeType&&Number(d.file_size)===image.binding.size&&mediaHash(d.sha256)===image.binding.sha256;
 }catch{return false;}
}
export async function uploadProviderBroadcastImage(token:string,line:string,source:{binding:BroadcastImageBinding;bytes:Uint8Array},fetcher=fetch){
 if(!token||!mediaId(line)||createHash('sha256').update(source.bytes).digest('hex')!==source.binding.sha256||source.bytes.length!==source.binding.size)throw Error('Image binding mismatch');
 const form=new FormData();form.append('messaging_product','whatsapp');form.append('type',source.binding.mimeType);form.append('file',new Blob([new Uint8Array(source.bytes)],{type:source.binding.mimeType}),source.binding.name);
 const r=await fetcher(graph+line+'/media',{method:'POST',headers:{Authorization:'Bearer '+token},body:form,redirect:'error',signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('Image upload could not be verified');const d=await r.json() as any;if(!mediaId(d?.id))throw Error('Image upload ID unavailable');
 const image={id:d.id,binding:source.binding};if(!await verifyProviderBroadcastImage(token,line,image,fetcher))throw Error('Uploaded image metadata mismatch');return image;
}
export async function sendExactBroadcastMessage(token:string,c:Campaign,r:RecipientRecord,fetcher=fetch,beforePost:()=>Promise<boolean>=async()=>false,image?:ProviderImage){
 if(!BROADCAST_RUNTIME_ENABLED)return {kind:'uncertain' as const};
 return sendExactBroadcastMessageCore(token,c,r,fetcher,beforePost,image);
}
async function sendExactBroadcastMessageCore(token:string,c:Campaign,r:RecipientRecord,fetcher=fetch,beforePost:()=>Promise<boolean>=async()=>false,image?:ProviderImage){
 if(!token||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||c.templateName!==EXHIBITION_INSTALL_TEMPLATE.name||c.language!==EXHIBITION_INSTALL_TEMPLATE.language||!/^\d{1,64}$/.test(c.phoneNumberId)||r.state!=='sending'||!r.attemptId||!/^\d{10}$/.test(r.mobile))return {kind:'uncertain' as const};
 try{const fresh=await readExactBroadcastTemplate(token,fetcher);if(fresh.templateId!==c.templateId||templateDigestForCampaign(fresh,c)!==c.templateDigest)return {kind:'uncertain' as const};
  const presentation=exhibitionInstallTemplatePresentation(fresh.catalog),bound=c as Campaign&{imageBinding?:BroadcastImageBinding;providerImageId?:string;providerImageUploadState?:string};if(!presentation||presentation.headerType==='image'&&(!image||!bound.imageBinding||bound.providerImageId!==image.id||bound.providerImageUploadState!=='ready'||broadcastImageDigest(bound.imageBinding)!==broadcastImageDigest(image.binding)||!await verifyProviderBroadcastImage(token,c.phoneNumberId,image,fetcher))||presentation.headerType!=='image'&&image)return {kind:'uncertain' as const};
  if(!await beforePost())return {kind:'suppressed' as const};
  const res=await fetcher(graph+c.phoneNumberId+'/messages',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:'91'+r.mobile,type:'template',template:{name:c.templateName,language:{code:c.language},components:[...(image?[{type:'header',parameters:[{type:'image',image:{id:image.id}}]}]:[]),{type:'body',parameters:[{type:'text',text:r.eventLabel}]}]},biz_opaque_callback_data:'ww-broadcast:'+r.attemptId})});
  const result=await res.json() as any;if(!res.ok){const code=Number.isSafeInteger(result?.error?.code)?result.error.code:undefined;return res.status>=400&&res.status<500?{kind:'rejected' as const,code}:{kind:'uncertain' as const};}
  const id=result?.messages?.length===1?result.messages[0]?.id:null;return typeof id==='string'&&/^wamid\.[^\s/]{1,506}$/.test(id)?{kind:'accepted' as const,wamid:id}:{kind:'uncertain' as const};
 }catch{return {kind:'uncertain' as const};}
}
