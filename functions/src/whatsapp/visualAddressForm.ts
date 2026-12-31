/** Reusable static native WhatsApp address form specification. Authoring/review only.
 * No provider calls, customer writes or runtime activation in this module.
 * A future signed dispatcher must pin the actual WABA Flow asset JSON digest at publication
 * and immediately before sending. A provider Flow ID alone is not immutable. */
import {createHash,randomBytes} from 'node:crypto';
import type {Identity} from './visualSignedReplyAdapter.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const wa=(v:unknown):v is string=>typeof v==='string'&&/^91[6-9]\d{9}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const safe=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const keys=(v:unknown,k:string[]):v is Record<string,unknown>=>obj(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v:unknown,min:number,max:number):v is string=>typeof v==='string'&&v.trim()===v&&v.length>=min&&v.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v);
import {ADDRESS_FLOW_SCREEN,ADDRESS_FORM_PORT,parseAddressFormConfig,addressFormLabelKeys as labels,type AddressFormConfig} from './automationAddressFormModel.js';
export {ADDRESS_FORM_PORT,ADDRESS_FLOW_SCREEN,defaultAddressForm,parseAddressFormConfig} from './automationAddressFormModel.js';
type Label=typeof labels[number];
/** Canonical order-independent config digest; user labels and limit are immutable per version. */
export function addressFormConfigDigest(v:unknown){const c=parseAddressFormConfig(v);return c?hash(JSON.stringify(c)):null;}
/** State IDs are fixed machine-readable values; labels are bilingual and never interpreted as identity.
 * The serviceability / PIN and city verification still belongs to live checkout, not this form. */
const regionRows=[['AN','Andaman and Nicobar Islands','ಅಂಡಮಾನ್ ಮತ್ತು ನಿಕೋಬಾರ್'],['AP','Andhra Pradesh','ಆಂಧ್ರ ಪ್ರದೇಶ'],['AR','Arunachal Pradesh','ಅರುಣಾಚಲ ಪ್ರದೇಶ'],['AS','Assam','ಅಸ್ಸಾಂ'],['BR','Bihar','ಬಿಹಾರ'],['CH','Chandigarh','ಚಂಡೀಗಢ'],['CG','Chhattisgarh','ಛತ್ತೀಸ್‌ಗಢ'],['DH','Dadra and Nagar Haveli and Daman and Diu','ದಾದ್ರಾ ಮತ್ತು ನಗರ ಹವೇಲಿ, ದಮನ್ ಮತ್ತು ದಿಯು'],['DL','Delhi','ದೆಹಲಿ'],['GA','Goa','ಗೋವಾ'],['GJ','Gujarat','ಗುಜರಾತ್'],['HR','Haryana','ಹರಿಯಾಣ'],['HP','Himachal Pradesh','ಹಿಮಾಚಲ ಪ್ರದೇಶ'],['JK','Jammu and Kashmir','ಜಮ್ಮು ಮತ್ತು ಕಾಶ್ಮೀರ'],['JH','Jharkhand','ಜಾರ್ಖಂಡ್'],['KA','Karnataka','ಕರ್ನಾಟಕ'],['KL','Kerala','ಕೇರಳ'],['LA','Ladakh','ಲಡಾಖ್'],['LD','Lakshadweep','ಲಕ್ಷದ್ವೀಪ'],['MP','Madhya Pradesh','ಮಧ್ಯ ಪ್ರದೇಶ'],['MH','Maharashtra','ಮಹಾರಾಷ್ಟ್ರ'],['MN','Manipur','ಮಣಿಪುರ'],['ML','Meghalaya','ಮೇಘಾಲಯ'],['MZ','Mizoram','ಮಿಜೋರಾಂ'],['NL','Nagaland','ನಾಗಾಲ್ಯಾಂಡ್'],['OD','Odisha','ಒಡಿಶಾ'],['PY','Puducherry','ಪುದುಚೇರಿ'],['PB','Punjab','ಪಂಜಾಬ್'],['RJ','Rajasthan','ರಾಜಸ್ಥಾನ'],['SK','Sikkim','ಸಿಕ್ಕಿಂ'],['TN','Tamil Nadu','ತಮಿಳುನಾಡು'],['TS','Telangana','ತೆಲಂಗಾಣ'],['TR','Tripura','ತ್ರಿಪುರಾ'],['UP','Uttar Pradesh','ಉತ್ತರ ಪ್ರದೇಶ'],['UK','Uttarakhand','ಉತ್ತರಾಖಂಡ'],['WB','West Bengal','ಪಶ್ಚಿಮ ಬಂಗಾಳ']] as const;
export const addressStates=regionRows.map(([code,english,kannada])=>({code,english,kannada}));
export type SubmittedAddress={name:string;address:string;city:string;state:string;pincode:string;quantity:number;mobile:string};
const ref=(s:string)=>'${'+s+'}';
/** Static Flow JSON 7.3 draft; requires authoritative Meta validation before publishing.
 * The WhatsApp identity is displayed as a TextBody, never writable/submitted.
 * The caller must build dynamic data from the currently proven recipient only.
 * Quantity appears only if configured. No saved address is injected in this first slice. */
export function buildAddressFlowSchema(v:unknown){
 const c=parseAddressFormConfig(v);if(!c)return null;
 const input=(name:Label,required:boolean,min:number,max:number,kind='text')=>({type:'TextInput',name,label:c.labels[name],required,'input-type':kind,'min-chars':min,'max-chars':max});
 const form:any[]=[{type:'TextBody',text:c.body},{type:'TextCaption',text:c.phoneLabel},{type:'TextBody',text:ref('data.whatsapp_display')},input('name',true,2,100),input('street',true,8,160),input('landmark',false,0,40),input('pincode',true,6,6,'text'),input('city',true,2,70),{type:'Dropdown',name:'state',label:c.labels.state,required:true,'data-source':addressStates.map(s=>({id:s.code,title:(s.english+' / '+s.kannada).length<=80?s.english+' / '+s.kannada:s.english}))}];
 const payload:Record<string,string>=Object.fromEntries(labels.filter(k=>k!=='quantity').map(k=>[k,ref('form.'+k)]));
 if(c.maxQuantity>1){form.push({type:'Dropdown',name:'quantity',label:c.labels.quantity,required:true,'data-source':Array.from({length:c.maxQuantity},(_,i)=>({id:String(i+1),title:String(i+1)}))});payload.quantity=ref('form.quantity');}
 form.push({type:'Footer',label:c.submitLabel,'on-click-action':{name:'complete',payload}});
 return {version:'7.3',screens:[{id:ADDRESS_FLOW_SCREEN,title:c.title,terminal:true,success:true,data:{whatsapp_display:{type:'string',__example__:'+91 9000000000'}},layout:{type:'SingleColumnLayout',children:[{type:'Form',name:'address',children:form}]}}]};
}
/** Binding must come from an actually reviewed provider asset and exact published graph.
 * Never accept arbitrary URLs, mutable client flow IDs or raw addresses in graph config. */
export type AddressFlowAsset={accountId:string;flowId:string;schemaDigest:string;configDigest:string;screen:typeof ADDRESS_FLOW_SCREEN};
export function buildAddressFlowMessage(config:unknown,asset:AddressFlowAsset,recipient:string,nonce:()=>string=()=>randomBytes(24).toString('hex')){
 const c=parseAddressFormConfig(config);if(!c||!wa(recipient)||!asset||c.providerFlowId!==asset.flowId||asset.accountId!=='1024692244044681'||!numeric(asset.flowId)||!hex(asset.schemaDigest)||asset.configDigest!==addressFormConfigDigest(c)||asset.screen!==ADDRESS_FLOW_SCREEN)return null;
 const n=nonce();if(typeof n!=='string'||!/^[a-f0-9]{48}$/.test(n))return null;
 const token='vaf1_'+n;
 return {payload:{messaging_product:'whatsapp',recipient_type:'individual',to:recipient,type:'interactive',interactive:{type:'flow',body:{text:c.body},action:{name:'flow',parameters:{flow_message_version:'3',flow_token:token,flow_id:asset.flowId,flow_cta:c.flowCta,mode:'published',flow_action:'navigate',flow_action_payload:{screen:ADDRESS_FLOW_SCREEN,data:{whatsapp_display:'+'+recipient}}}}}},proof:{tokenHash:hash(token),flowId:asset.flowId,schemaDigest:asset.schemaDigest,configDigest:asset.configDigest}};
}
export type AddressFormWait=Identity&{jobId:string;outboundWamid:string;acceptedAtMs:number;tokenHash:string;flowId:string;schemaDigest:string;configDigest:string};
export type AddressFormCursor=Identity&{waiting:AddressFormWait;lastInboundId:string;lastInboundAtMs:number;startedAtMs:number;expiresAtMs:number;hops:number};
export type AddressIngress={scope:{accountId:string;phoneNumberId:string};accountId:unknown;phoneNumberId:string;waId:string;wamid:string;messageId:string;conversationId:string;message:{id?:unknown;from?:unknown;timestamp?:unknown;type?:unknown;context?:{id?:unknown};interactive?:{type?:unknown;nfm_reply?:{name?:unknown;response_json?:unknown}}};now:number};
const sameIdentity=(a:Identity,b:Identity)=>!!a&&!!b&&a.scope?.accountId===b.scope?.accountId&&a.scope?.phoneNumberId===b.scope?.phoneNumberId&&a.workflowId===b.workflowId&&a.version===b.version&&a.epoch===b.epoch&&a.runId===b.runId&&a.nodeId===b.nodeId&&a.conversationId===b.conversationId&&a.waIdHash===b.waIdHash;
/** Pure contextual completion proof, NOT authentication: only call in existing HMAC verified
 * webhook first-insert transaction after current pause/STOP, exact sealed outbound accepted,
 * publication/epoch/recipient, active wait and source claim are verified. Atomically consume
 * wait before writing a continuation job. Return minimal private validated fields only.
 * No order/payment/customer mutation follows merely from form submission. */
export function resolveAddressFormReply(i:AddressIngress,cursor:AddressFormCursor,wait:AddressFormWait,expected:Identity,config:unknown,asset:AddressFlowAsset):{sourceHandle:typeof ADDRESS_FORM_PORT;eventId:string;eventAtMs:number;address:SubmittedAddress}|null{
 const c=parseAddressFormConfig(config);if(!c||!i||!cursor||!wait||!expected||!asset||c.providerFlowId!==asset.flowId||asset.accountId!=='1024692244044681'||asset.screen!==ADDRESS_FLOW_SCREEN||!numeric(asset.flowId)||!hex(asset.schemaDigest)||asset.configDigest!==addressFormConfigDigest(c)||i.scope?.accountId!==asset.accountId||i.accountId!==i.scope.accountId||!numeric(i.phoneNumberId)||i.scope.phoneNumberId!==i.phoneNumberId||!wa(i.waId)||!wamid(i.wamid)||i.message?.id!==i.wamid||i.message?.from!==i.waId||i.conversationId!==hash(i.phoneNumberId+':'+i.waId)||i.messageId!==hash(i.phoneNumberId+':'+i.wamid)||i.messageId===cursor.lastInboundId||
 !id(expected.workflowId)||!safe(expected.version)||!safe(expected.epoch)||!hex(expected.runId)||!id(expected.nodeId)||!hex(expected.conversationId)||expected.conversationId!==i.conversationId||expected.waIdHash!==hash(i.waId)||expected.scope?.accountId!==i.scope.accountId||expected.scope?.phoneNumberId!==i.phoneNumberId||!sameIdentity(cursor,expected)||!sameIdentity(wait,expected)||!sameIdentity(cursor.waiting,expected)||
 !hex(wait.jobId)||wait.jobId!==cursor.waiting.jobId||!wamid(wait.outboundWamid)||wait.outboundWamid!==cursor.waiting.outboundWamid||wait.acceptedAtMs!==cursor.waiting.acceptedAtMs||!hex(wait.tokenHash)||wait.tokenHash!==cursor.waiting.tokenHash||wait.flowId!==asset.flowId||wait.flowId!==cursor.waiting.flowId||wait.schemaDigest!==asset.schemaDigest||wait.schemaDigest!==cursor.waiting.schemaDigest||wait.configDigest!==asset.configDigest||wait.configDigest!==cursor.waiting.configDigest||
 !safe(i.now)||!safe(cursor.startedAtMs)||!safe(cursor.expiresAtMs)||cursor.expiresAtMs>cursor.startedAtMs+86400000||i.now>=cursor.expiresAtMs||!safe(cursor.lastInboundAtMs)||cursor.lastInboundAtMs<cursor.startedAtMs||!hex(cursor.lastInboundId)||!safe(wait.acceptedAtMs)||wait.acceptedAtMs<cursor.lastInboundAtMs||!Number.isInteger(cursor.hops)||cursor.hops<1||cursor.hops>=32||typeof i.message.timestamp!=='string'||!/^\d{10}$/.test(i.message.timestamp))return null;
 const eventAtMs=Number(i.message.timestamp)*1000;if(eventAtMs<=cursor.lastInboundAtMs||eventAtMs>i.now||i.now-eventAtMs>300000||eventAtMs<Math.floor(wait.acceptedAtMs/1000)*1000||i.message.type!=='interactive'||i.message.interactive?.type!=='nfm_reply'||i.message.context?.id!==wait.outboundWamid)return null;
 const nfm=i.message.interactive.nfm_reply;if(nfm?.name!=='flow'||typeof nfm.response_json!=='string'||nfm.response_json.length>4096)return null;
 let r:unknown;try{r=JSON.parse(nfm.response_json);}catch{return null;}
 const required=['flow_token','name','street','pincode','city','state',...(c.maxQuantity>1?['quantity']:[])];if(!keys(r,required)&&!keys(r,[...required,'landmark']))return null;
 const landmark=r.landmark??'';if(typeof r.flow_token!=='string'||!/^vaf1_[a-f0-9]{48}$/.test(r.flow_token)||hash(r.flow_token)!==wait.tokenHash||!text(r.name,2,100)||!text(r.street,8,160)||!text(landmark,0,40)||!text(r.pincode,6,6)||!(/^[1-9]\d{5}$/).test(r.pincode)||!text(r.city,2,70)||typeof r.state!=='string')return null;
 const region=addressStates.find(s=>s.code===r.state);if(!region)return null;const quantity=c.maxQuantity===1?1:typeof r.quantity==='string'&&/^(?:[1-9]|1\d|20)$/.test(r.quantity)?Number(r.quantity):0;if(quantity<1||quantity>c.maxQuantity)return null;
 const address=[r.street,landmark].filter(Boolean).join(' ');if(address.length>201)return null;
 return {sourceHandle:ADDRESS_FORM_PORT,eventId:i.messageId,eventAtMs,address:{name:r.name,address,city:r.city,state:region.english,pincode:r.pincode,quantity,mobile:i.waId.slice(-10)}};
}
