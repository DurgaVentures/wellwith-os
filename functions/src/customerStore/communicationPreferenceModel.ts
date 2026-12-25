import {createHash} from 'node:crypto';
export const STORE_COMMUNICATION_VERSION=1;
export const STORE_COMMUNICATION_SOURCE='customer-store-in-app';
export const STORE_COMMUNICATION_COLLECTION='customerStoreCommunicationPreferences';
export const COMMUNICATION_WORDING={
 appOrder:'I agree to receive WELLWITH order, payment, delivery and support notifications on app devices I enable.',
 appOffers:'I agree to receive WELLWITH offers and reorder reminders on app devices I enable.',
 whatsappService:'I agree to receive future WELLWITH invoice, order, delivery and support messages on my registered WhatsApp number, subject to number verification and valid sending permission.',
 whatsappOffers:'I agree to receive WELLWITH offers and reorder reminders on my registered WhatsApp number, subject to number verification and valid sending permission.',
 duration:'My choices remain in effect until I change or withdraw them. I can decline any choice and still shop.'
} as const;
export type StoreCommunicationChoices={appOrder:boolean;appOffers:boolean;whatsappService:boolean;whatsappOffers:boolean};
export const noStoreCommunication=():StoreCommunicationChoices=>({appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false});
export function preferenceMobile(value:unknown):string{
 if(typeof value!=='string')return '';
 const n=value.replace(/\D/g,'');
 const normalized=n.length===12&&n.startsWith('91')?n.slice(2):n;
 return /^[6-9]\d{9}$/.test(normalized)?normalized:'';
}
export function preferenceMobileHash(mobile:string){return createHash('sha256').update('store-communication:'+mobile).digest('hex');}
export function parseStoreChoices(value:unknown):StoreCommunicationChoices|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const row=value as Record<string,unknown>;
 if(Object.keys(row).length!==4||!['appOrder','appOffers','whatsappService','whatsappOffers'].every(k=>typeof row[k]==='boolean')||
   row.appOffers===true&&row.appOrder!==true)return null;
 return {appOrder:row.appOrder as boolean,appOffers:row.appOffers as boolean,whatsappService:row.whatsappService as boolean,whatsappOffers:row.whatsappOffers as boolean};
}
export function validStorePreference(row:Record<string,unknown>|undefined,customerId:string){
 return !!row&&row.customerId===customerId&&row.actorUid==='customer_'+customerId&&row.source===STORE_COMMUNICATION_SOURCE&&
  row.version===STORE_COMMUNICATION_VERSION&&Number.isSafeInteger(row.revision)&&Number(row.revision)>0&&
  typeof row.mobileHash==='string'&&/^[a-f0-9]{64}$/.test(row.mobileHash)&&!!parseStoreChoices(row.choices);
}
/** These functions only add suppression. An affirmative app preference is not proof of WhatsApp identity or device permission. */
export function appOrderDeclined(row:Record<string,unknown>|undefined,customerId:string){
 return validStorePreference(row,customerId)&&parseStoreChoices(row?.choices)?.appOrder===false;
}
export function appOffersDeclined(row:Record<string,unknown>|undefined,customerId:string){
 return validStorePreference(row,customerId)&&parseStoreChoices(row?.choices)?.appOffers===false;
}
export function whatsappServiceDeclined(row:Record<string,unknown>|undefined,customerId:string,mobile:string){
 return validStorePreference(row,customerId)&&!!preferenceMobile(mobile)&&row?.mobileHash===preferenceMobileHash(preferenceMobile(mobile))&&
  parseStoreChoices(row?.choices)?.whatsappService===false;
}
