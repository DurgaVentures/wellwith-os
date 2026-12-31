/** Super-admin read-only workflow run inspection. No recipient, content,
 * provider response, credentials, data writes or replay. */
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {type Firestore} from 'firebase-admin/firestore';
import {workflowVideoRecordStillMatches,workflowVideoDigest} from './visualWorkflowVideoAsset.js';
type Scope={accountId:string;phoneNumberId:string};
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const same=(a:any,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const validStates=new Set(['queued','media_reserved','media_uploading','send_reserved','accepted','held','send_unknown','completed']);
const reasons=new Set(['signed_stop','signed_context_changed','send_time_control_changed','attempt_payload_integrity_changed','provider_acceptance_unknown','provider_binding_conflict','signed_provider_failed','runtime_inactive','media_asset_changed','media_upload_context_changed','media_message_context_changed','media_upload_unknown','media_upload_unverified','native_form_binding_changed','checkout_review_required','create_unknown','send_unknown','quote_binding_invalid']);
const denied=()=>new HttpsError('permission-denied','Active Super Admin required.');
const unavailable=()=>new HttpsError('failed-precondition','Exact workflow run evidence unavailable.');
const ms=(x:unknown):number|null=>Number.isSafeInteger(x)&&Number(x)>0?Number(x):null;
export async function readVisualRunDiagnostics(db:Firestore,uid:string,role:string,scope:Scope,input:any){
 if(role!=='super_admin'||typeof uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(uid))throw denied();
 if(!input||Object.keys(input).sort().join(',')!=='action,runId,workflowId'||input.action!=='runDiagnostics'||!uuid(input.workflowId)||!hex(input.runId)||scope.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(scope.phoneNumberId))throw unavailable();
 const key=hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]),ref=db.doc('automationWorkflows/'+input.workflowId);
 return db.runTransaction(async tx=>{
  const [actor,wf,run]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('runs').doc(input.runId))]);
  if(actor.get('status')!=='active'||actor.get('role')!=='super_admin')throw denied();
  const r=run.data();if(!wf.exists||wf.get('scopeKey')!==key||!same(wf.get('scope'),scope)||!r||r.schema!==1||r.scopeKey!==key||r.workflowId!==input.workflowId||!Number.isSafeInteger(r.version)||!Number.isSafeInteger(r.epoch))throw unavailable();
  const jobs=await tx.get(db.collection('whatsappLinearWorkflowOutbox').where('runId','==',input.runId).limit(34));
  if(jobs.size>=34)throw unavailable();
  const list=jobs.docs.map(d=>({d,row:d.data()}));
  if(list.some(({d,row:j})=>!hex(d.id)||j.jobId!==d.id||j.runId!==input.runId||j.schema!==2||j.mode!=='visual_graph_v1'||!same(j.scope,scope)||j.workflowId!==input.workflowId||j.version!==r.version||j.epoch!==r.epoch||!Number.isSafeInteger(j.ordinal)))throw unavailable();
  // Most recent exact segment; acknowledgements are separate jobs, not media attempts.
  const last=list.filter(({row:j})=>j.nodeId===r.nodeId).sort((a,b)=>b.row.ordinal-a.row.ordinal)[0]?.row;
  if(!last)return {workflowId:input.workflowId,runId:input.runId,stage:'no_exact_job',reason:null,reservedAtMs:null,mediaUploadStarted:false,providerAttemptStarted:false,pinnedBytes:null,assetRecordMatches:null,attemptRecordMatches:null,diagnosticOnly:true};
  const j=last,b=j.step?.outbound?.videoBinding;
  let pinnedBytes:number|null=null,assetRecordMatches:boolean|null=null,attemptRecordMatches:boolean|null=null;
  if(b){try{workflowVideoDigest(b);pinnedBytes=b.size;assetRecordMatches=workflowVideoRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+b.id)),b);}catch{assetRecordMatches=false;}}
  if(hex(j.attemptId)){const p=(await tx.get(db.doc('automationVisualWorkflowAttempts/'+j.attemptId))).data();attemptRecordMatches=!!p&&p.schema===2&&p.mode==='visual_graph_v1'&&p.jobId===j.jobId&&p.attemptId===j.attemptId&&same(p.scope,scope)&&p.payloadDigest===j.payloadDigest&&p.runtimeDigest===j.runtimeDigest&&(p.state===j.state||j.state==='send_reserved'&&['reserved','sending'].includes(p.state)||j.state==='send_unknown'&&p.state==='unknown'||j.state==='held'&&p.state==='failed');}
  return {workflowId:input.workflowId,runId:input.runId,stage:validStates.has(j.state)?j.state:'unknown',reason:reasons.has(j.holdReason)?j.holdReason:null,reservedAtMs:ms(j.reservedAtMs),mediaUploadStarted:j.mediaUploadStarted===true,providerAttemptStarted:j.providerAttemptStarted===true,pinnedBytes,assetRecordMatches,attemptRecordMatches,diagnosticOnly:true};
 },{readOnly:true});
}
