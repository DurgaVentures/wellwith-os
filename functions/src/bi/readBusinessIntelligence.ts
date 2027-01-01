import {getAuth} from 'firebase-admin/auth';
import {getFirestore,type Firestore} from 'firebase-admin/firestore';
import {HttpsError,type CallableRequest} from 'firebase-functions/v2/https';
import {parseBiInput,assertBiIdentity,assertBiProfile,BI_VERSION,type AccessConfig,type VerifiedIdentity} from './biContract.js';
import {fixedReadPort,CoverageLimit,type QueryBudget} from './biReadPort.js';
import {buildBiView,reportMetadata} from './biReports.js';
import {readBiCrm} from './biCrm.js';
const profileMask=['role','status'];
/** Core accepts trusted server identity, NOT a user-supplied role. Everything is
 * read-only, with a single consistent Firestore read transaction; authorization
 * is checked again after the snapshot. No collection writes even on failure. */
export async function readBusinessIntelligenceCore(db:Firestore,identity:VerifiedIdentity|undefined,grant:AccessConfig,input:unknown,now=Date.now()){
 assertBiIdentity(identity,grant);const actor=identity!,request=parseBiInput(input,now);
 const budget:QueryBudget={limit:9000,remaining:8998,counts:{authorization:2},queries:2,queryLimit:500},profile=db.doc('users/'+actor.uid);
 let beforeTime:string|undefined,snapshotReadAt:string|undefined;
 const result=await db.runTransaction(async tx=>{
  const [before]=await tx.getAll(profile,{fieldMask:profileMask});assertBiProfile(actor,before.data());
  beforeTime=before.updateTime?.seconds+':'+before.updateTime?.nanoseconds;snapshotReadAt=before.readTime?.toDate().toISOString();
  try{return ['crm','metaAttribution'].includes(request.report)?await readBiCrm(db,tx,request,budget):await buildBiView(fixedReadPort(db,tx,budget),request,now);}
  catch(e){if(e instanceof CoverageLimit)return {state:'unavailable' as const,data:null,warnings:['Source coverage exceeds report safety limit: '+e.source+'. Choose a shorter period or narrower view. No partial totals returned.']};throw e;}
 },{readOnly:true});
 const [after]=await db.getAll(profile,{fieldMask:profileMask});assertBiProfile(actor,after.data());
 if(!after.updateTime||beforeTime!==after.updateTime.seconds+':'+after.updateTime.nanoseconds)throw new HttpsError('permission-denied','Authorization changed while preparing report.');
 return {version:BI_VERSION,report:request.report,period:{from:request.from,to:request.to,timeZone:'Asia/Kolkata'},generatedAt:new Date(now).toISOString(),snapshotReadAt:snapshotReadAt??null,coverage:'bounded indexed period; documents missing the indexed business date cannot be counted',readBudgetLimit:budget.limit,queryBudgetLimit:budget.queryLimit,queriesChargedUpperBound:budget.queries,sourceCounts:budget.counts,metadata:reportMetadata,...result};
}
/** Unregistered deployment candidate. DO NOT export from index.ts or deploy
 * until separately reviewed minimal IAM, access grant, production connector,
 * and cost controls are verified. This is not the operational service identity.
 * No secret or refresh token is returned; revoked owner identity is rejected. */
// Proposed isolated identity, not yet provisioned: wellwith-bi-reader@wellwithosnew.iam.gserviceaccount.com.
 // Keep even the onCall registration out of the candidate until IAM review;
 // this handler is unit/emulator callable only, no Firebase function export.
export async function readBusinessIntelligenceCandidate(req:Pick<CallableRequest,'data'|'auth'|'rawRequest'>){
 const grant:AccessConfig={enabled:process.env.WELLWITH_BI_READ_ENABLED==='true',ownerUids:(process.env.WELLWITH_BI_OWNER_UIDS??'').split(',').map(x=>x.trim()).filter(Boolean)};
 if(!grant.enabled)throw new HttpsError('failed-precondition','BI connection not enabled.');
 const auth=req.rawRequest.headers.authorization;
 if(typeof auth!=='string'||!auth.startsWith('Bearer ')||!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 let token;try{token=await getAuth().verifyIdToken(auth.slice(7),true);}catch{throw new HttpsError('unauthenticated','Owner authorization expired or revoked.');}
 if(token.uid!==req.auth.uid)throw new HttpsError('permission-denied','Identity changed.');
 try{return await readBusinessIntelligenceCore(getFirestore(),{uid:token.uid,role:String(token.role??''),analyticsRead:token.wellwithAnalyticsRead===true},grant,req.data);}
 catch(e){if(e instanceof HttpsError)throw e;throw new HttpsError('unavailable','Report source could not be verified. No totals were returned.');}
}
