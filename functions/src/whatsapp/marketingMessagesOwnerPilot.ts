/** Owner-only Marketing Messages pilot transport. Bulk release remains independent.
 * Never takes a recipient, raw body, URL, media id or transport from client.
 * Caller must bind the signed proof, a server-resolved recipient and an immutable
 * private attempt before invoking the provider core. No automatic retry. */
import {createHash} from 'node:crypto';
import {broadcastTransportFields,readMarketingMessagesOnboarding,MARKETING_MESSAGES_TRANSPORT} from './marketingMessagesTransport.js';
import {readReusableApprovedTemplate} from './reusableBroadcastProvider.js';
import {readExactBroadcastTemplate} from './exhibitionBroadcastProvider.js';
import {EXHIBITION_INSTALL_TEMPLATE,NEW_YEAR_EXHIBITION_TEMPLATE} from './exhibitionInstallTemplateDraft.js';
import {broadcastImageDigest,type BroadcastImageBinding} from './exhibitionBroadcastImage.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
export const MM_OWNER_PILOT_ENABLED:boolean=true;
/** Keep reconciliation enabled after any actual pilot, even if send is paused. */
export const MM_OWNER_PILOT_RECONCILE_ENABLED:boolean=true;
const sha=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const meta=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const wa=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[^\s/]{1,506}$/.test(v);
const label=(v:unknown):v is string=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=120&&!/[{}\x00-\x1f\x7f]/.test(v);
export type EventBinding={id:string;revision:string;label:string};
export type PilotTemplate={kind:'static'|'install'|'new_year';id:string;name:string;language:string;providerDigest:string;body:string;header:string;footer:string;button:{label:string;url:string}|null;event:EventBinding|null;imageBinding?:BroadcastImageBinding};
export type PilotScope={accountId:string;phoneNumberId:string};
export type PilotRequest={scope:PilotScope;challengeId:string;proofDigest:string;ownerUid:string;issuedAtMs:number;expiresAtMs:number;template:PilotTemplate};
export type PilotSeal=PilotRequest&{schema:1;attemptId:string;payloadDigest:string};
export type PilotResult={kind:'accepted';wamid:string}|{kind:'rejected';code:number|null}|{kind:'unknown'}|{kind:'held'};
const eventValid=(e:EventBinding|null)=>!!e&&/^[A-Za-z0-9_-]{1,150}$/.test(e.id)&&hex(e.revision)&&label(e.label);
export async function reviewOwnerPilotTemplate(token:string,selectedId:string,event:EventBinding|null,fetcher:typeof fetch=fetch,imageBinding?:BroadcastImageBinding):Promise<PilotTemplate>{
 if(!meta(selectedId))throw Error('exact_approved_marketing_template_required');
 if(event===null){if(imageBinding)throw Error('template_image_not_required');const t=await readReusableApprovedTemplate(token,selectedId,'none',fetcher);return {kind:'static',id:t.id,name:t.name,language:t.language,providerDigest:t.digest,body:t.body,header:'',footer:'',button:t.button,event:null};}
 if(!eventValid(event))throw Error('canonical_exhibition_required');
 const t=await readExactBroadcastTemplate(token,fetcher,selectedId),p=t.presentation;
 if(t.templateId!==selectedId||!p)throw Error('exact_approved_install_template_required');
 if(p.headerType==='image'&&!imageBinding)throw Error('template_image_required');
 if(p.headerType!=='image'&&imageBinding)throw Error('template_image_not_required');
 return {kind:t.templateName===NEW_YEAR_EXHIBITION_TEMPLATE.name?'new_year':'install',id:t.templateId,name:t.templateName,language:t.language,providerDigest:t.semanticTemplateDigest,body:p.body,header:p.header,footer:p.footer,button:{label:p.buttonLabel,url:p.installationUrl},event,...(imageBinding?{imageBinding}:{})};
}
function validImage(b:BroadcastImageBinding|undefined){return !!b&&/^[A-Za-z0-9_-]{1,150}$/.test(b.id)&&hex(b.recordRevision)&&/^\d{1,18}$/.test(b.generation)&&hex(b.sha256)&&['image/jpeg','image/png'].includes(b.mimeType)&&Number.isSafeInteger(b.size)&&b.size>0&&b.size<=5*1024*1024&&typeof b.name==='string'&&b.name.length>0&&b.name.length<=180;}
function validTemplate(t:PilotTemplate){
 if(!t||!meta(t.id)||!hex(t.providerDigest)||!/^\w{1,150}$/.test(t.name)||!/^\w{1,20}$/.test(t.language)||typeof t.body!=='string'||!t.body.trim()||t.body.length>1024||typeof t.header!=='string'||typeof t.footer!=='string')return false;
 if(t.imageBinding&&!validImage(t.imageBinding))return false;
 if(t.kind==='static')return !t.imageBinding&&t.event===null&&!/[{}]/.test(t.body)&&!t.header&&!t.footer&&(t.button===null||t.button.url==='https://store.wellwithkarnataka.in/');
 if(t.kind==='new_year')return eventValid(t.event)&&t.name===NEW_YEAR_EXHIBITION_TEMPLATE.name&&t.language===NEW_YEAR_EXHIBITION_TEMPLATE.language&&t.body===NEW_YEAR_EXHIBITION_TEMPLATE.body&&!!t.imageBinding&&t.button?.label==='Order Now'&&(t.button.url===''||NEW_YEAR_EXHIBITION_TEMPLATE.websiteUrls.some(url=>url===t.button!.url));
 return t.kind==='install'&&eventValid(t.event)&&t.name===EXHIBITION_INSTALL_TEMPLATE.name&&t.language===EXHIBITION_INSTALL_TEMPLATE.language&&t.body===EXHIBITION_INSTALL_TEMPLATE.body&&t.button?.url===EXHIBITION_INSTALL_TEMPLATE.url&&['Install App','Install Now'].includes(t.button.label);
}
function sealShape(r:PilotRequest){const t=r.template;return ['mm-owner-pilot-v1',r.scope.accountId,r.scope.phoneNumberId,r.challengeId,r.proofDigest,r.ownerUid,r.issuedAtMs,r.expiresAtMs,t.kind,t.id,t.name,t.language,t.providerDigest,t.body,t.header,t.footer,t.button?.label??null,t.button?.url??null,t.event?.id??null,t.event?.revision??null,t.event?.label??null,t.imageBinding?broadcastImageDigest(t.imageBinding):null];}
export function sealOwnerPilot(r:PilotRequest,recipient:string):PilotSeal{
 if(!r||r.scope?.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||!meta(r.scope.phoneNumberId)||!hex(r.challengeId)||!hex(r.proofDigest)||typeof r.ownerUid!=='string'||!r.ownerUid||r.ownerUid.length>128||!Number.isSafeInteger(r.issuedAtMs)||!Number.isSafeInteger(r.expiresAtMs)||r.expiresAtMs<=r.issuedAtMs||r.expiresAtMs-r.issuedAtMs>900000||!validTemplate(r.template)||!wa(recipient))throw Error('invalid_owner_pilot');
 const attemptId=sha(['mm-owner-attempt-v1',r.scope.accountId,r.scope.phoneNumberId,r.challengeId]);
 return {...r,schema:1,attemptId,payloadDigest:sha([sealShape(r),recipient,attemptId])};
}
export function verifyOwnerPilotSeal(s:PilotSeal,recipient:string,now:number){
 try{const t=sealOwnerPilot(s,recipient);return s.schema===1&&s.attemptId===t.attemptId&&s.payloadDigest===t.payloadDigest&&Number.isSafeInteger(now)&&now>=s.issuedAtMs&&now<=s.expiresAtMs;}catch{return false;}
}
export function pilotOpaque(attemptId:string){if(!hex(attemptId))throw Error('invalid_attempt');return 'ww-mm-owner:'+attemptId;}
export function pilotWire(s:PilotSeal,recipient:string,now:number,providerImageId?:string){
 if(!verifyOwnerPilotSeal(s,recipient,now))throw Error('pilot_seal_changed');
 if(s.template.imageBinding?!meta(providerImageId):providerImageId!==undefined)throw Error('pilot_image_binding_changed');
 const route=broadcastTransportFields(MARKETING_MESSAGES_TRANSPORT);
 return {route:route.endpoint,payload:{messaging_product:'whatsapp',recipient_type:'individual',to:recipient,type:'template',template:{name:s.template.name,language:{code:s.template.language},...(s.template.event?{components:[...(providerImageId?[{type:'header',parameters:[{type:'image',image:{id:providerImageId}}]}]:[]),{type:'body',parameters:[{type:'text',text:s.template.event.label}]},...(s.template.kind==='new_year'&&s.template.button?.url===''?[{type:'button',sub_type:'quick_reply',index:'0',parameters:[{type:'payload',payload:'new_year_2027_order_now'}]}]:[])]}:{})},biz_opaque_callback_data:pilotOpaque(s.attemptId),...route.extra}};
}
async function boundedJson(r:Response){const reader=r.body?.getReader();if(!reader)throw Error('provider_invalid');const parts:Uint8Array[]=[];let n=0;try{for(;;){const {value,done}=await reader.read();if(done)break;n+=value.length;if(n>65536)throw Error('provider_bound');parts.push(value);}return JSON.parse(Buffer.concat(parts).toString('utf8'));}finally{await reader.cancel().catch(()=>{});}}
/** The production caller must own a transactionally reserved exact attempt.
 * beforePost is the final durable one-time message-start transition and current
 * owner/source/STOP/line/conflict/event preflight. A false result sends nothing.
 * Any ambiguous response or thrown POST remains unknown, NEVER retried. */
export async function sendOwnerPilotCore(token:string,s:PilotSeal,recipient:string,clock:()=>number,beforePost:(s:PilotSeal,providerImageId?:string)=>Promise<boolean>,fetcher:typeof fetch,uploadImage?:(s:PilotSeal)=>Promise<{kind:'ready';id:string}|{kind:'held'|'unknown'}>):Promise<PilotResult>{
 if(!token||!verifyOwnerPilotSeal(s,recipient,clock()))return {kind:'held'};
 try{
  if(!(await readMarketingMessagesOnboarding(token,s.scope.phoneNumberId,fetcher)).ready)return {kind:'held'};
  const fresh=await reviewOwnerPilotTemplate(token,s.template.id,s.template.event,fetcher,s.template.imageBinding);
  if(sha(fresh)!==sha(s.template)||!verifyOwnerPilotSeal(s,recipient,clock()))return {kind:'held'};
 }catch{return {kind:'held'};}
 let started=false,providerImageId:string|undefined;
 if(s.template.imageBinding){if(!uploadImage)return {kind:'held'};try{const uploaded=await uploadImage(s);if(uploaded.kind!=='ready')return {kind:uploaded.kind};if(!meta(uploaded.id))return {kind:'unknown'};providerImageId=uploaded.id;}catch{return {kind:'unknown'};}}
 try{
  const wire=pilotWire(s,recipient,clock(),providerImageId);
  if(!await beforePost(s,providerImageId))return {kind:'held'};
  started=true;
  const r=await fetcher('https://graph.facebook.com/v27.0/'+s.scope.phoneNumberId+'/'+wire.route,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify(wire.payload)});
  const p=await boundedJson(r);
  if(!r.ok)return r.status>=400&&r.status<500&&Number.isSafeInteger(p?.error?.code)?{kind:'rejected',code:p.error.code}:{kind:'unknown'};
  const id=p?.messages?.length===1?p.messages[0].id:null;
  return p?.contacts?.length===1&&p.contacts[0]?.wa_id===recipient&&wamid(id)?{kind:'accepted',wamid:id}:{kind:'unknown'};
 }catch{return {kind:started?'unknown':'held'};}
}
/** Only called from authenticated signed webhook, with server-captured scope and
 * recipient plus exact opaque. Recipient alone is never sufficient. */
export function matchOwnerPilotCallback(s:PilotSeal,state:'message_started'|'unknown'|'accepted'|'held'|'rejected',knownWamid:string|null,recipient:string,e:{accountId:string;phoneNumberId:string;recipient:string;opaque:string;wamid:string},messageStartedAtMs:number,eventAtMs:number){
 if(!['message_started','unknown','accepted'].includes(state)||!Number.isSafeInteger(messageStartedAtMs)||messageStartedAtMs<s.issuedAtMs||messageStartedAtMs>s.expiresAtMs||!Number.isSafeInteger(eventAtMs)||Math.floor(eventAtMs/1000)<Math.floor(messageStartedAtMs/1000)||!verifyOwnerPilotSeal(s,recipient,messageStartedAtMs)||e.accountId!==s.scope.accountId||e.phoneNumberId!==s.scope.phoneNumberId||e.recipient!==recipient||e.opaque!==pilotOpaque(s.attemptId)||!wamid(e.wamid)||knownWamid!==null&&knownWamid!==e.wamid)return null;
 return e.wamid;
}
