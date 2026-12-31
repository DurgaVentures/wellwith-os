import {readApprovedMarketingDescriptor,exactNewYearCustomerOfferShape} from './reusableBroadcastProvider.js';
import {compileApprovedMarketingWire} from './approvedBroadcastTemplateDescriptor.js';
/** New Year strict MM transport. This core is only used after shared durable claim.
 * It accepts one exact first-party static URL template; a quick reply must have
 * its own signed, verified response route and is not silently substituted.
 */
import {newYearBroadcastAttemptSeal,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
import {readExactBroadcastTemplate,templateDigestForCampaign,verifyProviderBroadcastImage} from './exhibitionBroadcastProvider.js';
import {broadcastImageDigest,type BroadcastImageBinding} from './exhibitionBroadcastImage.js';
import {readMarketingMessagesOnboarding,MARKETING_MESSAGES_TRANSPORT,broadcastTransportFields} from './marketingMessagesTransport.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
const graph='https://graph.facebook.com/v27.0/';
export const NEW_YEAR_MM_SAMPLE_RELEASE_ENABLED=true;
export const NEW_YEAR_MM_BULK_RELEASE_ENABLED=false;
export const NEW_YEAR_CUSTOMER_BULK_RELEASE_ENABLED=false;
export const NEW_YEAR_MM_RELEASE_ENABLED=NEW_YEAR_MM_SAMPLE_RELEASE_ENABLED||NEW_YEAR_MM_BULK_RELEASE_ENABLED;
export const newYearModeReleased=(mode:unknown)=>mode==='sample'?NEW_YEAR_MM_SAMPLE_RELEASE_ENABLED:mode==='all'?NEW_YEAR_MM_BULK_RELEASE_ENABLED:false;
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const meta=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
type ProviderImage={id:string;binding:BroadcastImageBinding};
type BoundCampaign=Campaign&{imageBinding?:BroadcastImageBinding;providerImageId?:string;providerImageUploadState?:string;templateDigestVersion?:number};
async function boundedJson(r:Response,max=65536){const reader=r.body?.getReader();if(!reader)throw Error('Provider response unavailable');let size=0;const parts:Uint8Array[]=[];try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error('Provider response bound');parts.push(value);}return JSON.parse(Buffer.concat(parts).toString('utf8'));}finally{await reader.cancel().catch(()=>{});}}
export function newYearStaticWebsite(provider:Awaited<ReturnType<typeof readExactBroadcastTemplate>>){return provider.templateName==='new_year_2027_exhibition_offer'&&provider.language==='en'&&provider.presentation?.headerType==='image'&&provider.presentation?.buttonLabel==='Order Now'&&provider.presentation.installationUrl==='https://store.wellwithkarnataka.in/';}
export async function sendNewYearMarketingMessageCore(token:string,c:BoundCampaign,r:RecipientRecord,image:ProviderImage,beforePost:()=>Promise<boolean>,fetcher:typeof fetch,allowMm=false){
 if(!allowMm||!token||c.audienceKind!=='exhibition_marketing_v2'||c.transport!==MARKETING_MESSAGES_TRANSPORT||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||!meta(c.phoneNumberId)||c.templateName!=='new_year_2027_exhibition_offer'||c.language!=='en'||c.templateDigestVersion!==2||!c.newYearOffer||!['sample','all'].includes(c.newYearMode??'')||c.newYearMode==='sample'&&c.count!==1||c.newYearOffer.offerId!=='new_year_2027'||c.newYearOffer.offerVersion!==2||!hex(c.newYearOffer.priorOfferDigest)||c.newYearOffer.quantityPolicy!=='multi_v2'||c.newYearOffer.maxQuantity!==50||c.newYearOffer.pricePaise!==70000||c.newYearOffer.includeOneFreeNewYearGift!==true||!hex(c.newYearOffer.offerDigest)||r.newYearBinding?.kind!=='exhibition_marketing_v2'||r.customerOfferBinding||r.listBinding||r.state!=='sending'||!hex(r.attemptId)||!/^[6-9]\d{9}$/.test(r.mobile)||!r.eventLabel||r.eventLabel.length>120||/[\r\n\t{}]/.test(r.eventLabel)||!meta(image?.id)||!c.imageBinding||c.providerImageId!==image.id||c.providerImageUploadState!=='ready'||broadcastImageDigest(c.imageBinding)!==broadcastImageDigest(image.binding))return {kind:'uncertain' as const};
 try{
  const fresh=await readExactBroadcastTemplate(token,fetcher,c.templateId);if(!newYearStaticWebsite(fresh)||templateDigestForCampaign(fresh,c)!==c.templateDigest)return {kind:'suppressed' as const};
  if(!(await readMarketingMessagesOnboarding(token,c.phoneNumberId,fetcher)).ready||!await verifyProviderBroadcastImage(token,c.phoneNumberId,image,fetcher)||!await beforePost())return {kind:'suppressed' as const};
  return await postStrictMarketing(token,c,r,{name:c.templateName,language:{code:c.language},components:[{type:'header',parameters:[{type:'image',image:{id:image.id}}]},{type:'body',parameters:[{type:'text',text:r.eventLabel}]}]},fetcher);
 }catch{return {kind:'uncertain' as const};}
}

/** Shared strict provider transport; callers validate exact immutable wire. */
async function postStrictMarketing(token:string,c:Campaign,r:RecipientRecord,template:Record<string,unknown>,fetcher:typeof fetch){
 if(c.transport!==MARKETING_MESSAGES_TRANSPORT)return {kind:'suppressed' as const};const route=broadcastTransportFields(c.transport);
  if(route.endpoint!=='marketing_messages'||route.extra.product_policy!=='STRICT')return {kind:'suppressed' as const};
  const response=await fetcher(graph+c.phoneNumberId+'/marketing_messages',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:'91'+r.mobile,type:'template',template,biz_opaque_callback_data:'ww-broadcast:'+r.attemptId,product_policy:'STRICT'})});
  const result=await boundedJson(response);if(!response.ok){const code=Number.isSafeInteger(result?.error?.code)?result.error.code:undefined;return response.status>=400&&response.status<500?{kind:'rejected' as const,code}:{kind:'uncertain' as const};}
  const wamid=result?.messages?.length===1?result.messages[0]?.id:null;
  return result?.contacts?.length===1&&result.contacts[0]?.wa_id==='91'+r.mobile&&typeof wamid==='string'&&/^wamid\.[^\s/]{1,506}$/.test(wamid)?{kind:'accepted' as const,wamid}:{kind:'uncertain' as const};
}
export async function sendCustomerMasterMarketingMessageCore(token:string,c:BoundCampaign,r:RecipientRecord,image:ProviderImage,beforePost:()=>Promise<boolean>,fetcher:typeof fetch,allowMm=false){
 if(!allowMm||!token||c.audienceKind!=='customer_marketing_v2'||c.newYearMode!=='all'||c.transport!==MARKETING_MESSAGES_TRANSPORT||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||!meta(c.phoneNumberId)||c.templateName!=='new_year_2027_customer_offer'||c.language!=='en'||c.templateDigestVersion!==2||!r.customerOfferBinding||r.newYearBinding||r.listBinding||r.state!=='sending'||!/^[6-9]\d{9}$/.test(r.mobile)||!newYearBroadcastAttemptSeal(c,r)||!meta(image?.id)||!c.imageBinding||c.providerImageId!==image.id||c.providerImageUploadState!=='ready'||broadcastImageDigest(c.imageBinding)!==broadcastImageDigest(image.binding))return {kind:'uncertain' as const};
 try{const fresh=await readApprovedMarketingDescriptor(token,c.templateId,fetcher);if(fresh.state!=='approved_descriptor'||!('descriptor'in fresh)||!fresh.descriptor||!exactNewYearCustomerOfferShape(fresh.descriptor)||fresh.descriptor.digest!==c.templateDigest)return {kind:'suppressed' as const};
  const wire=compileApprovedMarketingWire(fresh.descriptor,{}, {kind:'image',providerMediaId:image.id,bindingDigest:broadcastImageDigest(image.binding)});if(!wire||!(await readMarketingMessagesOnboarding(token,c.phoneNumberId,fetcher)).ready||!await verifyProviderBroadcastImage(token,c.phoneNumberId,image,fetcher)||!await beforePost())return {kind:'suppressed' as const};
  return await postStrictMarketing(token,c,r,wire.template,fetcher);
 }catch{return {kind:'uncertain' as const};}
}
