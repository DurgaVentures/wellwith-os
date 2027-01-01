/** Versioned analytics-only contract. No writes or arbitrary query parameters. */
import {HttpsError} from 'firebase-functions/v2/https';
import {indiaBusinessDate} from '../reporting/monthlyAccountingClose.js';
import {validDocId} from './biReadPort.js';
export const BI_REPORTS=['overview','sales','accounting','inventory','expenses','customer','crm','whatsapp','orders','exhibition','payments','metaAttribution'] as const;
export type BiReport=typeof BI_REPORTS[number];
export type BiInput={report:BiReport;from:string;to:string;customerId?:string;eventId?:string;campaignId?:string};
export type VerifiedIdentity={uid:string;role:string;analyticsRead:boolean};
export type AccessConfig={enabled:boolean;ownerUids:readonly string[]};
export const BI_VERSION='2027-01-02.v1';
const isRecord=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const isDay=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export function parseBiInput(value:unknown,now=Date.now()):BiInput{
 if(!isRecord(value)||!BI_REPORTS.includes(value.report as BiReport)||!isDay(value.from)||!isDay(value.to)||value.from>value.to||value.to>indiaBusinessDate(now)||Date.parse(value.to)-Date.parse(value.from)>30*86400000)throw new HttpsError('invalid-argument','Choose one report and a completed or current IST date range of 1–31 days.');
 const report=value.report as BiReport;
 const allowed=['report','from','to',...(report==='customer'?['customerId']:report==='exhibition'?['eventId']:report==='whatsapp'?['campaignId']:[])];
 if(Object.keys(value).some(k=>!allowed.includes(k))||(report==='customer'&&!validDocId(value.customerId))||(value.eventId!==undefined&&!validDocId(value.eventId))||(value.campaignId!==undefined&&!(typeof value.campaignId==='string'&&/^[a-f0-9]{64}$/.test(value.campaignId))))throw new HttpsError('invalid-argument','Invalid report scope.');
 if(['accounting','overview'].includes(report)&&value.from<'2027-01-01')throw new HttpsError('invalid-argument','Accounting reports start January 2027. Use sales history for earlier periods.');
 if(report==='accounting'&&(value.from.slice(0,7)!==value.to.slice(0,7)||!value.from.endsWith('-01')))throw new HttpsError('invalid-argument','Accounting close requires one month from its first day through the selected date.');
 if(report==='overview'&&value.from.slice(0,7)!==value.to.slice(0,7))throw new HttpsError('invalid-argument','Choose one calendar month for the overview.');
 return {report,from:value.from,to:value.to,...(typeof value.customerId==='string'?{customerId:value.customerId}:{}),...(typeof value.eventId==='string'?{eventId:value.eventId}:{}),...(typeof value.campaignId==='string'?{campaignId:value.campaignId}:{})};
}
/** Identity only from a verified server token. Grant from deployment-side configuration, not arguments. */
export function assertBiIdentity(identity:VerifiedIdentity|undefined,grant:AccessConfig){
 if(!identity)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 if(!grant.enabled||identity.analyticsRead!==true||!validDocId(identity.uid)||!['super_admin','owner'].includes(identity.role)||!grant.ownerUids.includes(identity.uid))throw new HttpsError('permission-denied','Current explicit owner analytics authorization required.');
}
export function assertBiProfile(identity:VerifiedIdentity,profile:Record<string,unknown>|undefined){
 if(profile?.status!=='active'||profile.role!==identity.role)throw new HttpsError('permission-denied','Current explicit owner analytics authorization required.');
}
