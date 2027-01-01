/** On-demand publisher for a separate Spark-owned, sanitized projection.
 * No operational document writes, no timer, no generic query. Create-only slots
 * atomically limit all source generations to two per IST day, even on failure. */
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {Timestamp,getFirestore} from 'firebase-admin/firestore';
import type {App} from 'firebase-admin/app';
import {BI_VERSION,parseBiInput,type BiInput,type BiReport} from './biContract.js';
import {projectionKey,verifyBiProjectionPayload} from './biProjectionAdapter.js';
import {indiaBusinessDate} from '../reporting/monthlyAccountingClose.js';
import {validDocId} from './biReadPort.js';
export const SPARK_PROJECT='wellwith-bi-analytics';
export const PILOT_DAILY_GENERATIONS=2;
export type PilotIdentity={readerUid:string;ownerUid:string};
export type PublisherConfig={enabled:boolean;ownerUid:string;readerUid:string;ownerRole:'super_admin'|'owner';allowedReports:readonly BiReport[]};
export type PublisherDeps={
 verifyReader(token:string):Promise<PilotIdentity|null>;
 checkGrant(token:string,ownerUid:string,report:BiReport):Promise<boolean>;
 reserve(day:string,ownerUid:string,report:BiReport):Promise<number>;
 readSource(input:BiInput,now:number):Promise<unknown>;
 publish(input:BiInput,ownerUid:string,payload:string,expiresAt:number):Promise<void>;
};
const deny=()=>new HttpsError('permission-denied','Scoped analytics authorization required.');
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
export function grantProofKey(report:BiReport){return hash('wellwith-bi-grant-check:'+report);}
export async function reservePilotSlot(destinationApp:App,day:string,ownerUid:string,report:BiReport,now=Date.now()){
 if(destinationApp.options.projectId!==SPARK_PROJECT&&!(destinationApp.options.projectId==='demo-wellwith-bi-projection'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8790'))throw new HttpsError('failed-precondition','Wrong analytics destination.');
 const destination=getFirestore(destinationApp);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day!==indiaBusinessDate(now)||!validDocId(ownerUid))throw deny();
 for(let slot=1;slot<=PILOT_DAILY_GENERATIONS;slot++){
  try{
   await destination.doc('biGenerationSlots/'+day+'-'+slot).create({day,slot,ownerUid,report,createdAt:Timestamp.fromMillis(now),schemaVersion:1});
   return slot;
  }catch(e){const code=(e as {code?:unknown})?.code;if(code!==6&&code!=='already-exists')throw new HttpsError('unavailable','Analytics generation slot could not be reserved.');}
 }
 throw new HttpsError('resource-exhausted','Both daily BI source refreshes have been used. Read existing snapshots instead.');
}
export async function publishSanitizedProjection(destinationApp:App,input:BiInput,ownerUid:string,payload:string,expiresAt:number){
 if(destinationApp.options.projectId!==SPARK_PROJECT&&!(destinationApp.options.projectId==='demo-wellwith-bi-projection'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8790'))throw new HttpsError('failed-precondition','Wrong analytics destination.');
 const destination=getFirestore(destinationApp);
 if(!validDocId(ownerUid)||Buffer.byteLength(payload,'utf8')>500000)throw new HttpsError('resource-exhausted','Sanitized projection exceeds the bounded size.');
 verifyBiProjectionPayload(JSON.parse(payload),input);
 await destination.doc('analyticsOwners/'+ownerUid+'/reports/'+projectionKey(input)).set({ownerUid,report:input.report,from:input.from,to:input.to,payloadJson:payload,expiresAt:Timestamp.fromMillis(expiresAt)});
}
export async function publishBiPilot(config:PublisherConfig,ports:PublisherDeps,token:string,input:unknown,now=Date.now()){
 if(!config.enabled)throw new HttpsError('failed-precondition','Live BI publisher not enabled.');
 if(!validDocId(config.ownerUid)||!validDocId(config.readerUid)||!['owner','super_admin'].includes(config.ownerRole))throw deny();
 const request=parseBiInput(input,now);
 if(!config.allowedReports.includes(request.report)||request.report==='customer')throw deny(); // customer-specific data is outside the pilot.
 const identity=await ports.verifyReader(token);
 if(!identity||identity.readerUid!==config.readerUid||identity.ownerUid!==config.ownerUid||!await ports.checkGrant(token,config.ownerUid,request.report))throw deny();
 // Never retry a source read on transient failure. Reservation never refunded.
 const day=indiaBusinessDate(now),slot=await ports.reserve(day,config.ownerUid,request.report);
 const result=verifyBiProjectionPayload(await ports.readSource(request,now),request);
 if(result.version!==BI_VERSION||result.readBudgetLimit!==9000||result.queryBudgetLimit!==500||typeof result.queriesChargedUpperBound!=='number'||result.queriesChargedUpperBound>500||!result.sourceCounts||typeof result.sourceCounts!=='object'||Array.isArray(result.sourceCounts))throw new HttpsError('data-loss','Source coverage evidence missing.');
 const counts=Object.values(result.sourceCounts as Record<string,unknown>);if(counts.some(n=>typeof n!=='number'||!Number.isSafeInteger(n)||n<0)||counts.reduce<number>((sum,n)=>sum+(n as number),0)>9000)throw new HttpsError('resource-exhausted','Source read ceiling exceeded.');
 if(!await ports.checkGrant(token,config.ownerUid,request.report))throw deny();
 // Do not persist unavailable partial read results. Slot remains consumed.
 if(result.state==='unavailable')return {state:'unavailable',slot,day,report:request.report,warnings:result.warnings};
 const payload=JSON.stringify(result);if(Buffer.byteLength(payload,'utf8')>500000)throw new HttpsError('resource-exhausted','Sanitized projection exceeds the bounded size.');
 const expiry=now+7*86400000;
 await ports.publish(request,config.ownerUid,payload,expiry);
 return {state:'published',slot,day,report:request.report,from:request.from,to:request.to,version:BI_VERSION,expiresAt:new Date(expiry).toISOString()};
}
