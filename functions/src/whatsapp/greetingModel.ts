/** Only the existing three business welcome actions; never a general workflow or payment executor. */
import {createHash} from 'node:crypto';
export const GREETING_ACTIONS=['ww_order_now','ww_product_info','ww_talk_team'] as const;
export type GreetingAction=typeof GREETING_ACTIONS[number];
export type GreetingButton={id:GreetingAction;title:string};
export type GreetingDefinition={body:string;buttons:GreetingButton[]};
export type GreetingPin={version:number;digest:string};
export const LEGACY_GREETING:GreetingDefinition={body:'ನಮಸ್ಕಾರ! 🌿 Welcome to WELLWITH Store!\nHow can we help you? Choose an option below.',buttons:[{id:'ww_order_now',title:'Order Now'},{id:'ww_product_info',title:'Product Info'},{id:'ww_talk_team',title:'Talk to Us'}]};
const exact=(x:any,keys:string[])=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const safeText=(v:unknown,max:number,multiline=false):v is string=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max&&!/[\x00-\x08\x0b-\x1f\x7f]/.test(v)&&(multiline||!/[\n\r\t]/.test(v));
export const greetingVersion=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<1000000;
export const greetingHash=(s:string)=>createHash('sha256').update(s).digest('hex');
export const greetingDigest=(d:GreetingDefinition)=>greetingHash(JSON.stringify(d));
export function parseGreeting(input:unknown):GreetingDefinition|null{
 const d=input as any;if(!exact(d,['body','buttons'])||!safeText(d.body,1024,true)||!Array.isArray(d.buttons)||d.buttons.length<1||d.buttons.length>3)return null;
 const ids=new Set(),labels=new Set(),buttons:GreetingButton[]=[];
 for(const b of d.buttons){if(!exact(b,['id','title'])||!GREETING_ACTIONS.includes(b.id)||!safeText(b.title,20)||ids.has(b.id)||labels.has(b.title.toLowerCase()))return null;ids.add(b.id);labels.add(b.title.toLowerCase());buttons.push({id:b.id,title:b.title});}
 return {body:d.body,buttons};
}
export function greetingPin(x:unknown):GreetingPin|null{
 const p=x as any;return exact(p,['version','digest'])&&greetingVersion(p.version)&&typeof p.digest==='string'&&/^[a-f0-9]{64}$/.test(p.digest)?{version:p.version,digest:p.digest}:null;
}
export const LEGACY_GREETING_PIN={version:0,digest:greetingDigest(LEGACY_GREETING)};
export function greetingPayload(to:string,definition:GreetingDefinition){
 const d=parseGreeting(definition);if(!d||!/^91[6-9]\d{9}$/.test(to))throw Error('Invalid greeting response.');
 return {messaging_product:'whatsapp',recipient_type:'individual',to,type:'interactive',interactive:{type:'button',body:{text:d.body},action:{buttons:d.buttons.map(b=>({type:'reply',reply:{id:b.id,title:b.title}}))}}};
}
/** A generic-only payload normalizer. Existing protected CTWA service builder
 * keeps its strict canonical labels; the greeting worker has a separate validator. */
export function normalizeGenericReply(payload:unknown){
 const p=payload as any;if(!p||p.messaging_product!=='whatsapp'||p.recipient_type!=='individual'||typeof p.to!=='string'||!/^91[6-9]\d{9}$/.test(p.to))return null;
 if(p.type==='text'&&p.text?.preview_url===false&&safeText(p.text?.body,1024,true))return {messaging_product:'whatsapp',recipient_type:'individual',to:p.to,type:'text',text:{preview_url:false,body:p.text.body}};
 if(p.type!=='interactive'||p.interactive?.type!=='button'||!Array.isArray(p.interactive?.action?.buttons))return null;
 const buttons=p.interactive.action.buttons.map((b:any)=>b?.type==='reply'?b.reply:null),d=parseGreeting({body:p.interactive?.body?.text,buttons});
 return d?greetingPayload(p.to,d):null;
}
export function acceptedGenericReplyButtons(payload:unknown):GreetingButton[]|undefined{
 const p=normalizeGenericReply(payload);
 if(!p||!('interactive' in p))return;return p.interactive.action.buttons.map(b=>b.reply);
}
