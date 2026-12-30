/** Marketing Messages API only. No provider settings, fallback, bids or inbound changes.
 * Release remains OFF until the owner reviews this exact scope and actual
 * onboarding and correlation support are verified. */
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
export const MM_MARKETING_RELEASE_ENABLED=false;
export const MARKETING_MESSAGES_TRANSPORT='marketing_messages' as const;
export type BroadcastTransport=typeof MARKETING_MESSAGES_TRANSPORT;
const graph='https://graph.facebook.com/v27.0/';
const ids=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
const statuses=['INELIGIBLE_ON_BEHALF_OF_WABA','INELIGIBLE_INACTIVE_OR_RESTRICTED','INELIGIBLE_COUNTRY_NOT_SUPPORTED','INELIGIBLE_USING_WHATSAPP_BUSINESS_APP','ELIGIBLE','PENDING_VALID_PAYMENT_METHOD','PENDING_INTERNAL_SETUP','ONBOARDED','UNKNOWN'] as const;
export type OnboardingStatus=typeof statuses[number];
async function bounded(r:Response,max=65536){if(!r.ok)throw Error('provider_unavailable');const reader=r.body?.getReader();if(!reader)throw Error('provider_unavailable');const chunks:Uint8Array[]=[];let total=0;try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>max)throw Error('provider_response_bound');chunks.push(value);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}finally{await reader.cancel().catch(()=>{});}}
export function validCampaignTransport(v:unknown):v is BroadcastTransport|undefined{return v===undefined||v===MARKETING_MESSAGES_TRANSPORT;}
export function selectedTransport(v:unknown){if(!validCampaignTransport(v))throw Error('Unknown campaign transport.');return v===MARKETING_MESSAGES_TRANSPORT?v:undefined;}
export async function readMarketingMessagesOnboarding(token:string,line:string,fetcher:typeof fetch=fetch){
 const unavailable={status:'UNKNOWN' as OnboardingStatus,lineVerified:false,ready:false};
 if(!token||!ids(line))return unavailable;
 try{
  const account=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID);account.searchParams.set('fields','id,marketing_messages_onboarding_status');
  const init={method:'GET',redirect:'error' as const,headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(20000)};
  const data=await bounded(await fetcher(account,init));
  if(data?.id!==WHATSAPP_BUSINESS_ACCOUNT_ID||!statuses.includes(data?.marketing_messages_onboarding_status))return unavailable;
  const status=data.marketing_messages_onboarding_status as OnboardingStatus;if(status!=='ONBOARDED')return {status,lineVerified:false,ready:false};
  const numbers=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/phone_numbers');numbers.searchParams.set('fields','id');numbers.searchParams.set('limit','100');
  const listed=await bounded(await fetcher(numbers,{...init,signal:AbortSignal.timeout(20000)}));
  const lineVerified=Array.isArray(listed?.data)&&listed.data.length<=100&&!listed?.paging?.next&&listed.data.every((v:any)=>ids(v?.id))&&listed.data.filter((v:any)=>v.id===line).length===1;
  return {status,lineVerified,ready:lineVerified};
 }catch{return unavailable;}
}
export function broadcastTransportFields(transport:unknown){
 if(!validCampaignTransport(transport))throw Error('Unknown campaign transport.');
 return transport===MARKETING_MESSAGES_TRANSPORT?{endpoint:'marketing_messages',extra:{product_policy:'STRICT' as const}}:{endpoint:'messages',extra:{}};
}
