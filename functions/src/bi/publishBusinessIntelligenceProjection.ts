/** Trusted HTTP publisher, not a generic database credential or read endpoint.
 * The private connector's *isolated* Firebase identity can generate only a
 * typed report whose grant is verified via Spark Rules. No primary credentials
 * are supplied to the reader. Runtime is the existing internal compiler identity;
 * its additional destination IAM must be create/update only, on Spark only. */
import {getApps,initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onRequest} from 'firebase-functions/v2/https';
import {BI_REPORTS,type BiReport} from './biContract.js';
import {grantProofKey,publishBiPilot,publishSanitizedProjection,reservePilotSlot,SPARK_PROJECT,type PublisherConfig} from './biProjectionPublisher.js';
import {readBusinessIntelligenceCore} from './readBusinessIntelligence.js';
// Explicit owner grant configured only after owner identity and cross-project
// IAM verification. No credentials belong in config or source.
const PILOT_CONFIG:PublisherConfig={
 enabled:true, // No source execution without exact external token + active grant proof.
 ownerUid:'aDs5bNZ3IxXvqykXweo8vFJBe4A3',
 readerUid:'adiyogi-bi-reader-v1',
 ownerRole:'super_admin',
 allowedReports:BI_REPORTS.filter(report=>report!=='customer')
};
function isolatedApp(){
 const existing=getApps().find(app=>app.name==='wellwith-bi-isolated');
 return existing??initializeApp({projectId:SPARK_PROJECT},'wellwith-bi-isolated');
}
async function checkGrantProof(token:string,ownerUid:string,report:BiReport){
 // Rules require signed role-free reader token, active unexpired grant scoped
 // to this exact report. The proof itself contains no private data or secret.
 const url='https://firestore.googleapis.com/v1/projects/'+SPARK_PROJECT+'/databases/(default)/documents/analyticsOwners/'+encodeURIComponent(ownerUid)+'/reports/'+grantProofKey(report);
 try{
  const reply=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!reply.ok)return false;
  const body=await reply.text();if(body.length>4096)return false;
  const fields=JSON.parse(body)?.fields;
  return fields?.ownerUid?.stringValue===ownerUid&&fields?.report?.stringValue===report&&fields?.grantProof?.booleanValue===true;
 }catch{return false;}
}
// Access remains closed until owner creates the exact expiring grant/proof in
// Spark and grants only create/update on its default database to the internal runtime.
export const publishBusinessIntelligenceProjection=onRequest({
 region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',
 cors:false,timeoutSeconds:90,memory:'512MiB',cpu:1,minInstances:0,maxInstances:1,concurrency:1
},async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(req.method!=='POST'){res.status(405).json({error:'POST required'});return;}
 const auth=req.headers.authorization;
 if(!PILOT_CONFIG.enabled){res.status(503).json({error:'BI publisher is not enabled.'});return;}
 if(typeof auth!=='string'||!/^Bearer [-\w]+\.[-\w]+\.[-\w]+$/.test(auth)||auth.length>8192){res.status(401).json({error:'Scoped authentication required.'});return;}
 if(!req.is('application/json')||req.rawBody.length>2048){res.status(400).json({error:'Exact typed report required.'});return;}
 const token=auth.slice(7),isolated=isolatedApp();
 try{
  const result=await publishBiPilot(PILOT_CONFIG,{
   async verifyReader(value){
    try{
     const claims=await getAuth(isolated).verifyIdToken(value);
     if(claims.analyticsRead!==true||claims.firebase?.sign_in_provider!=='custom'||Object.hasOwn(claims,'role')||typeof claims.analyticsOwnerUid!=='string')return null;
     return {readerUid:claims.uid,ownerUid:claims.analyticsOwnerUid};
    }catch{return null;}
   },
   checkGrant:checkGrantProof,
   reserve:(day,ownerUid,report)=>reservePilotSlot(isolated,day,ownerUid,report),
   async readSource(input,now){
    const owner=await getAuth().getUser(PILOT_CONFIG.ownerUid);
    if(owner.disabled||owner.customClaims?.role!==PILOT_CONFIG.ownerRole)throw new HttpsError('permission-denied','Current owner authorization changed.');
    return readBusinessIntelligenceCore(getFirestore(),{uid:PILOT_CONFIG.ownerUid,role:PILOT_CONFIG.ownerRole,analyticsRead:true},{enabled:true,ownerUids:[PILOT_CONFIG.ownerUid]},input,now);
   },
   publish:(input,ownerUid,payload,expiresAt)=>publishSanitizedProjection(isolated,input,ownerUid,payload,expiresAt),
  },token,req.body);
  res.status(200).json(result);
 }catch(e){
  const code=e instanceof HttpsError?e.code:'unavailable';
  const status=code==='permission-denied'?403:code==='unauthenticated'?401:code==='invalid-argument'?400:code==='resource-exhausted'?429:503;
  const msg=e instanceof HttpsError?e.message:'Analytics generation is unavailable. No source data was returned.';
  res.status(status).json({error:msg});
 }
});
