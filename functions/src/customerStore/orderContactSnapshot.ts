import {createHash} from 'node:crypto';
export type OrderContactSnapshot={schema:1;callingMobile:string;whatsappMobile:string;customerId:string;actorUid:string;source:'customer_checkout_declared';consentScope:'order_tracking_only';declaredAtMs:number};
const keys=['actorUid','callingMobile','consentScope','customerId','declaredAtMs','schema','source','whatsappMobile'];
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!/^__.*__$/.test(x);
export function normalizeOrderContact(value:unknown){if(typeof value!=='string'||!/^\+?[0-9 ()-]+$/.test(value.trim()))return '';const n=value.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,'');return /^[6-9]\d{9}$/.test(n)?n:'';}
/** Undefined is a legacy client. New clients must bind their explicit per-order
 * choice to the actual authenticated customer; no grant or identity mutation. */
export function declaredOrderContact(input:unknown,customerId:string,actorUid:string,now=Date.now()):OrderContactSnapshot|null{
 if(input===undefined)return null;
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='accepted,callingMobile,schema,whatsappMobile'||!id(customerId)||actorUid!=='customer_'+customerId||!Number.isSafeInteger(now)||now<=0)throw Error('Review your delivery contacts and checkout terms.');
 const v=input as Record<string,unknown>,callingMobile=normalizeOrderContact(v.callingMobile),whatsappMobile=normalizeOrderContact(v.whatsappMobile);
 if(v.schema!==1||v.accepted!==true||!callingMobile||typeof v.whatsappMobile!=='string'||(!whatsappMobile&&v.whatsappMobile.trim()!==''))throw Error('Enter a valid calling mobile and optional WhatsApp number.');
 return {schema:1,callingMobile,whatsappMobile,customerId,actorUid,source:'customer_checkout_declared',consentScope:'order_tracking_only',declaredAtMs:now};
}
export function readOrderContact(order:Record<string,any>|undefined):{kind:'legacy'}|{kind:'invalid'}|{kind:'declared';contact:OrderContactSnapshot}{
 if(!order||!Object.hasOwn(order,'orderContact'))return {kind:'legacy'};
 const v=order.orderContact;
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!==keys.join(',')||v.schema!==1||v.source!=='customer_checkout_declared'||v.consentScope!=='order_tracking_only'||!id(v.customerId)||v.customerId!==order.customerId||v.actorUid!=='customer_'+v.customerId||!Number.isSafeInteger(v.declaredAtMs)||v.declaredAtMs<=0||typeof v.callingMobile!=='string'||! /^[6-9]\d{9}$/.test(v.callingMobile)||typeof v.whatsappMobile!=='string'||!(v.whatsappMobile===''||/^[6-9]\d{9}$/.test(v.whatsappMobile)))return {kind:'invalid'};
 return {kind:'declared',contact:v as OrderContactSnapshot};
}
export function orderContactDigest(c:OrderContactSnapshot){return createHash('sha256').update(JSON.stringify([c.schema,c.customerId,c.actorUid,c.source,c.consentScope,c.callingMobile,c.whatsappMobile,c.declaredAtMs])).digest('hex');}
export function sameOrderContact(a:Record<string,any>,b:Record<string,any>){const x=readOrderContact(a),y=readOrderContact(b);return x.kind==='legacy'&&y.kind==='legacy'||x.kind==='declared'&&y.kind==='declared'&&orderContactDigest(x.contact)===orderContactDigest(y.contact);}
export function sameOrderContactRetry(order:Record<string,any>,incoming:OrderContactSnapshot|null,registered:string){
 const prior=readOrderContact(order);
 if(prior.kind==='invalid')return false;
 if(prior.kind==='legacy')return !incoming||incoming.callingMobile===registered&&incoming.whatsappMobile===registered;
 return !!incoming&&incoming.customerId===prior.contact.customerId&&incoming.actorUid===prior.contact.actorUid&&incoming.callingMobile===prior.contact.callingMobile&&incoming.whatsappMobile===prior.contact.whatsappMobile;
}
/** Existing trusted sender can use only exact registered recipient. New
 * alternate declarations deliberately have no send capability in stage one. */
export function verifiedOrderRecipientCandidate(order:Record<string,any>,eventAtMs?:number){
 const x=readOrderContact(order);
 if(x.kind==='legacy')return true;
 return x.kind==='declared'&&x.contact.whatsappMobile!==''&&x.contact.whatsappMobile===order.customerMobile&&(eventAtMs===undefined||x.contact.declaredAtMs<eventAtMs);
}
