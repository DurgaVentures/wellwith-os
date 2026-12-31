import {NEW_YEAR_OFFER_TEMPLATES} from './newYearOfferRecipientLock.js';
import {describeApprovedMarketingTemplate,type ApprovedTemplateDescriptor} from './approvedBroadcastTemplateDescriptor.js';
import {broadcastTransportFields,readMarketingMessagesOnboarding,validCampaignTransport,MARKETING_MESSAGES_TRANSPORT} from './marketingMessagesTransport.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {reusableTemplate,type Template} from './reusableBroadcastModel.js';
import type {Campaign,RecipientRecord} from './exhibitionBroadcastModel.js';
const graph='https://graph.facebook.com/v27.0/';
const meta=(x:unknown):x is string=>typeof x==='string'&&/^\d{1,64}$/.test(x);
async function boundedJson(r:Response,max=262144){const reader=r.body?.getReader();if(!reader)throw Error('Provider response unavailable');let size=0;const chunks:Uint8Array[]=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error('Provider response exceeded bound');chunks.push(value);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}finally{await reader.cancel().catch(()=>{});}}
export async function readReusableApprovedTemplate(token:string,selectedId:string,mapping:unknown,fetcher=fetch){
 if(!token||!meta(selectedId))throw Error('Select approved template');
 const list=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');list.searchParams.set('fields','id,name,language,status,category,components,parameter_format');list.searchParams.set('limit','100');
 const rr=await fetcher(list,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});if(!rr.ok)throw Error('Provider template catalogue unavailable');
 const t=reusableTemplate(await boundedJson(rr),selectedId,mapping);if(!t||NEW_YEAR_OFFER_TEMPLATES.some(n=>n===t.name))throw Error('Exact approved template shape changed or unsupported');return t;
}
/** Selected approved provider component descriptor, read-only. Never expose
 * catalogue examples, auth material, or infer unavailable component metadata. */
export async function readApprovedMarketingDescriptor(token:string,selectedId:string,fetcher=fetch){
 if(!token||!meta(selectedId))return {state:'review_required' as const,reason:'exact_approved_template_required',sendEnabled:false as const};
 const list=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');list.searchParams.set('fields','id,name,language,status,category,components,parameter_format');list.searchParams.set('limit','100');
 try{const r=await fetcher(list,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)return {state:'review_required' as const,reason:'provider_catalog_unavailable',sendEnabled:false as const};return describeApprovedMarketingTemplate(await boundedJson(r),selectedId);}catch{return {state:'review_required' as const,reason:'provider_catalog_unavailable',sendEnabled:false as const};}
}
export function exactNewYearCustomerOfferShape(d:ApprovedTemplateDescriptor){
 return d.name==='new_year_2027_customer_offer'&&d.language==='en'&&d.parameterFormat==='POSITIONAL'&&d.header.kind==='image'&&d.slots.length===0&&d.body.slots.length===0&&d.sendShapeSupported&&d.buttons.length===1&&d.buttons[0].kind==='website_static'&&d.buttons[0].label==='Order Now'&&d.buttons[0].url==='https://store.wellwithkarnataka.in/';
}
/** Called only from protected gated queue after shared durable attempt claim. */
export async function sendReusableMessageCore(token:string,c:Campaign,r:RecipientRecord,template:Template,beforePost:()=>Promise<boolean>,fetcher:typeof fetch,allowMm=false){
 if(NEW_YEAR_OFFER_TEMPLATES.some(n=>n===c.templateName)||!validCampaignTransport(c.transport)||c.transport===MARKETING_MESSAGES_TRANSPORT&&!allowMm)return {kind:'uncertain' as const};
 if(!token||c.audienceKind!=='list_marketing_v1'||r.listBinding?.kind!=='list_marketing_v1'||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||!meta(c.phoneNumberId)||!r.attemptId||r.state!=='sending'||!(/^[6-9]\d{9}$/).test(r.mobile)||c.templateId!==template.id||c.templateName!==template.name||c.language!==template.language||c.templateDigest!==template.digest)return {kind:'uncertain' as const};
 try{const fresh=await readReusableApprovedTemplate(token,template.id,template.mapping,fetcher);if(fresh.digest!==template.digest)return {kind:'uncertain' as const};if(c.transport===MARKETING_MESSAGES_TRANSPORT&&!(await readMarketingMessagesOnboarding(token,c.phoneNumberId,fetcher)).ready)return {kind:'suppressed' as const};const route=broadcastTransportFields(c.transport),p=r.listBinding.parameters;if(template.mapping==='none'?p.length!==0:p.length!==1||p[0]!==r.listBinding.event?.label)return {kind:'uncertain' as const};if(!await beforePost())return {kind:'suppressed' as const};
  const res=await fetcher(graph+c.phoneNumberId+'/'+route.endpoint,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:'91'+r.mobile,type:'template',template:{name:template.name,language:{code:template.language},...(p.length?{components:[{type:'body',parameters:p.map(text=>({type:'text',text}))}]}:{})},biz_opaque_callback_data:'ww-broadcast:'+r.attemptId,...route.extra})});
  const result=await boundedJson(res,65536);if(!res.ok){const code=Number.isSafeInteger(result?.error?.code)?result.error.code:undefined;return res.status>=400&&res.status<500?{kind:'rejected' as const,code}:{kind:'uncertain' as const};}
  const wamid=result?.messages?.length===1?result.messages[0]?.id:null;return result?.contacts?.length===1&&result.contacts[0]?.wa_id==='91'+r.mobile&&typeof wamid==='string'&&/^wamid\.[^\s/]{1,506}$/.test(wamid)?{kind:'accepted' as const,wamid}:{kind:'uncertain' as const};
 }catch{return {kind:'uncertain' as const};}
}
