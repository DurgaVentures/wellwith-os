/** Dormant adapter for an isolated, sanitized analytics dataset. No admin DB,
 * owner session, service-account credential, automatic refresh or write method.
 * A separately approved broker must supply a short-lived Firebase reader token. */
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {BI_VERSION,parseBiInput,type BiInput} from './biContract.js';
import {validDocId} from './biReadPort.js';
type ProjectionConfig={projectId:string;ownerUid:string;enabled:boolean};
export function projectionKey(input:BiInput){return createHash('sha256').update(JSON.stringify(input)).digest('hex');}
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const forbidden=/^(mobile|phone|phoneNumber|email|address|recipientName|recipientMobile|customerName|contactName|pin|pinHash|password|token|credentials|paymentId|providerPaymentId|referenceNo|trackingNumber|messageBody|body|notes)$/i;
function validateTree(v:unknown,depth=0):boolean{
 if(depth>20)return false;
 if(v===null||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))return true;
 if(typeof v==='string')return v.length<=5000&&!/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(v);
 if(Array.isArray(v))return v.length<=1500&&v.every(x=>validateTree(x,depth+1));
 return record(v)&&Object.entries(v).every(([k,x])=>!forbidden.test(k)&&validateTree(x,depth+1));
}
export function verifyBiProjectionPayload(value:unknown,input:BiInput){
 if(!record(value)||value.version!==BI_VERSION||value.report!==input.report||!record(value.period)||value.period.from!==input.from||value.period.to!==input.to||value.period.timeZone!=='Asia/Kolkata'||!['complete','provisional','unavailable'].includes(String(value.state))||!Array.isArray(value.warnings)||!value.warnings.every(x=>typeof x==='string')||!Object.hasOwn(value,'data')||!validateTree(value))throw new HttpsError('data-loss','Projection is not a verified sanitized report.');
 const allowed=['version','report','period','generatedAt','snapshotReadAt','coverage','readBudgetLimit','queryBudgetLimit','queriesChargedUpperBound','sourceCounts','metadata','state','data','warnings'];
 if(Object.keys(value).some(k=>!allowed.includes(k)))throw new HttpsError('data-loss','Projection contains unexpected fields.');
 return value;
}
/** Request input cannot select owner, project, path, URL or report fields.
 * Firestore Rules authorize the signed reader token and grant for an exact
 * projection document. The adapter never requests the operational project. */
export async function readBiProjection(config:ProjectionConfig,readerToken:string,request:unknown,now=Date.now()){
 if(!config.enabled)throw new HttpsError('failed-precondition','BI projection is not enabled.');
 if(config.projectId==='wellwithosnew'||!/^[-a-z0-9]{6,40}$/.test(config.projectId)||!validDocId(config.ownerUid))throw new HttpsError('failed-precondition','Isolated analytics project is required.');
 if(typeof readerToken!=='string'||readerToken.length>8192||!/^[-\w]+\.[-\w]+\.[-\w]*$/.test(readerToken))throw new HttpsError('unauthenticated','Scoped reader sign-in required.');
 const input=parseBiInput(request,now);
 // Emulator host is fixed to the dedicated test profile, never supplied by caller.
 const origin=config.projectId==='demo-wellwith-bi-projection'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8790'?'http://127.0.0.1:8790':'https://firestore.googleapis.com';
 const url=origin+'/v1/projects/'+config.projectId+'/databases/(default)/documents/analyticsOwners/'+encodeURIComponent(config.ownerUid)+'/reports/'+projectionKey(input);
 let res:Response;
 try{res=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+readerToken},redirect:'error',signal:AbortSignal.timeout(10000)});}catch{throw new HttpsError('unavailable','Analytics source unavailable.');}
 if(res.status===401||res.status===403)throw new HttpsError('permission-denied','Scoped analytics access unavailable.');
 if(res.status===404)throw new HttpsError('not-found','Exact report period is not published.');
 if(!res.ok)throw new HttpsError('unavailable','Analytics source unavailable.');
 const raw=await res.text();if(raw.length>550000)throw new HttpsError('resource-exhausted','Projection exceeds bounded response.');
 try{
  const doc=JSON.parse(raw),f=doc.fields,payload=f?.payloadJson?.stringValue;
  if(Object.keys(f??{}).some(k=>!['ownerUid','report','from','to','payloadJson','expiresAt'].includes(k))||f?.ownerUid?.stringValue!==config.ownerUid||f?.report?.stringValue!==input.report||f?.from?.stringValue!==input.from||f?.to?.stringValue!==input.to||typeof payload!=='string')throw new HttpsError('data-loss','Projection scope mismatch.');
  return verifyBiProjectionPayload(JSON.parse(payload),input);
 }catch(e){if(e instanceof HttpsError)throw e;throw new HttpsError('data-loss','Projection format is invalid.');}
}
