/** Main-only audited release attestation. No deployment, provider traffic, activation, IAM changes,
 * or customer records. If the existing WIF identity cannot prove/write evidence, cutover stays held. */
import {readFileSync,appendFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {applicationDefault,initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {verifyFunctionOutput} from '../../scripts/deploy-functions-serial.mjs';
export const KIND='reviewed_business_canvas_automation_v1';
export const STAGE_KIND='reviewed_order_stage_canvas_v2';
const PROJECT='wellwithosnew',REGION='asia-south1',ACCOUNT='1024692244044681',REVISION='business_canvas_adapter_v1';
export const EXPORTS=['acceptPaidOnlineOrder','captureEligibleInvoice','captureInvoiceAfterPermission','createCustomerCheckoutOrder','dispatchQueuedLinearKeywordReply','getWhatsAppInboundMedia','manageAutomationWorkflowDrafts','manageOnlineOrders','manageWhatsAppInbox','manageWhatsAppInvoiceDelivery','manageWhatsAppTemplates','notifyWhatsAppOrderService','razorpayCustomerWebhook','sendApprovedWhatsAppTemplate','sendWhatsAppMessage','verifyCustomerCheckoutPayment','whatsappWebhook'];
export const STAGE_EXPORTS=[...EXPORTS,'manageWhatsAppOrderServiceActivation','manageWhatsAppOrderServiceMapping'].sort();
const STAGE_REVISION='business_canvas_stage_adapter_v2',STAGE_ADAPTER_EXPORTS=['manageAutomationWorkflowDrafts','manageWhatsAppOrderServiceActivation','manageWhatsAppOrderServiceMapping','notifyWhatsAppOrderService'];
const required=['datastore.entities.get','datastore.entities.create'];
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const line=x=>typeof x==='string'&&/^[1-9]\d{0,31}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const knownExports=kind=>kind==='invoice'?['captureEligibleInvoice','captureInvoiceAfterPermission']:['notifyWhatsAppOrderService'];
const checks=(x,msg)=>{if(!x)throw Error(msg);};
export function verifyReleaseEvidence({env,manifest,log,head,now}){
 const start=Number(env.BUSINESS_CANVAS_DEPLOY_STARTED_MS),kind=env.REVIEWED_DEPLOY_KIND,exports=kind===STAGE_KIND?STAGE_EXPORTS:EXPORTS;checks(env.GITHUB_ACTIONS==='true'&&env.GITHUB_EVENT_NAME==='push'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_REPOSITORY==='DurgaVentures/wellwith-os'&&env.DEPLOY_MODE==='scoped'&&[KIND,STAGE_KIND].includes(kind)&&String(env.GITHUB_WORKFLOW_REF??'').endsWith('/.github/workflows/deploy-role-claim-functions.yml@refs/heads/main'),'Not exact reviewed main release');
 checks(sha(head)&&head===env.GITHUB_SHA&&/^\d+$/.test(env.GITHUB_RUN_ID??'')&&/^\d+$/.test(env.GITHUB_RUN_ATTEMPT??'')&&positive(start)&&now>=start&&now-start<=90*60_000,'Unknown current release identity');
 checks(manifest?.reviewKind===kind&&eq([...manifest.reviewedExports].sort(),exports),'Unreviewed source closure');
 const plain=String(log).replace(/\x1b\[[0-9;]*m/g,'');verifyFunctionOutput(exports.map(x=>'functions:'+x),plain,'scoped');
 const batches=plain.split('\n').filter(x=>/^Deployment \d+\/\d+: /.test(x));checks(batches.length===exports.length&&eq(batches.map(x=>x.split(': ')[1]).sort(),exports.map(x=>'functions:'+x))&&plain.includes('All required scoped deployment batches completed successfully.'),'Incomplete or broader deployment receipt');
 return {kind,commit:head,runId:env.GITHUB_RUN_ID,runAttempt:env.GITHUB_RUN_ATTEMPT,start,now};
}
export function verifyActiveFunction(name,row,evidence){
 const updated=Date.parse(row?.updateTime??'');checks([`projects/${PROJECT}/locations/${REGION}/functions/${name}`,`projects/368553456605/locations/${REGION}/functions/${name}`].includes(row?.name)&&row.state==='ACTIVE'&&row.environment==='GEN_2'&&Number.isFinite(updated)&&updated>=evidence.start-60_000&&updated<=evidence.now+60_000&&typeof row.buildConfig?.build==='string'&&row.buildConfig.build.length>0&&typeof row.serviceConfig?.revision==='string'&&row.serviceConfig.revision.length>0,'Current active deployment not verified for '+name);
 return {name,updateTime:row.updateTime,build:row.buildConfig.build,revision:row.serviceConfig.revision};
}
export const permissionReady=permissions=>Array.isArray(permissions)&&required.every(x=>permissions.includes(x));
export function scopesFromConfig(invoiceIntake,invoiceDelivery,orderConfig,orderActivation){
 const match=(a,b)=>a?.accountId===ACCOUNT&&b?.accountId===ACCOUNT&&line(a.phoneNumberId)&&a.phoneNumberId===b.phoneNumberId;
 const invoice=match(invoiceIntake,invoiceDelivery)?{accountId:ACCOUNT,phoneNumberId:invoiceIntake.phoneNumberId}:null;
 const order=orderConfig?.accountId===ACCOUNT&&line(orderConfig.phoneNumberId)&&(!orderActivation||match(orderConfig,orderActivation))?{accountId:ACCOUNT,phoneNumberId:orderConfig.phoneNumberId}:null;
 if(invoice&&order&&invoice.phoneNumberId!==order.phoneNumberId)return {invoice:null,order_service:null};
 return {invoice,order_service:order};
}
export function makeMarker(kind,scope,evidence,deployed){checks(['invoice','order_service'].includes(kind)&&scope?.accountId===ACCOUNT&&line(scope.phoneNumberId)&&eq(deployed.map(x=>x.name).sort(),EXPORTS),'Exact marker proof missing');return {schema:1,kind,scopeKey:hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]),scope,adapterRevision:REVISION,verified:true,verifiedExports:knownExports(kind),verifiedCommit:evidence.commit,releaseRunId:evidence.runId,releaseRunAttempt:evidence.runAttempt,verifiedAtMs:evidence.now,deploymentEvidence:deployed};}
export function makeStageMarker(scope,evidence,deployed){checks(evidence.kind===STAGE_KIND&&scope?.accountId===ACCOUNT&&line(scope.phoneNumberId)&&eq(deployed.map(x=>x.name).sort(),STAGE_EXPORTS),'Exact stage marker proof missing');return {schema:1,kind:'order_service',scopeKey:hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]),scope,adapterRevision:STAGE_REVISION,verified:true,verifiedExports:STAGE_ADAPTER_EXPORTS,verifiedCommit:evidence.commit,releaseRunId:evidence.runId,releaseRunAttempt:evidence.runAttempt,verifiedAtMs:evidence.now,deploymentEvidence:deployed};}
async function main(){
 let app,db;const env=process.env,output=env.GITHUB_OUTPUT;const report=(status,reason)=>{console.log('Business Canvas adapter marker: '+status+' · '+reason);if(output)appendFileSync(output,'marker_status='+status+'\n');};
 try{
  const evidence=verifyReleaseEvidence({env,manifest:JSON.parse(readFileSync(new URL('../../scripts/functions-deploy-reviewed-scope.json',import.meta.url),'utf8')),log:readFileSync(env.RUNNER_TEMP+'/wellwith-functions-deploy.log','utf8'),head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),now:Date.now()});
  const credential=applicationDefault();const auth=await credential.getAccessToken();const headers={Authorization:'Bearer '+auth.access_token};
  const api=async(url,options={})=>{const r=await fetch(url,{...options,headers:{...headers,...(options.headers??{})},redirect:'error',signal:AbortSignal.timeout(25_000)});if(!r.ok)throw Error('Google release evidence unavailable: HTTP '+r.status);return r.json();};
  const deployed=[];for(const name of evidence.kind===STAGE_KIND?STAGE_EXPORTS:EXPORTS)deployed.push(verifyActiveFunction(name,await api(`https://cloudfunctions.googleapis.com/v2/projects/${PROJECT}/locations/${REGION}/functions/${name}`),evidence));
  const iam=await api(`https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT}:testIamPermissions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({permissions:required})});
  if(!permissionReady(iam.permissions)){report('held','Existing deploy identity does not have the required Firestore permissions; no role grant attempted.');return;}
  app=initializeApp({credential,projectId:PROJECT});db=getFirestore(app);
  if(evidence.kind===STAGE_KIND){
   const result=await db.runTransaction(async tx=>{
    const markerRef=db.doc('automationBusinessRouteRelease/order_service_stage_v2'),baseRef=db.doc('automationBusinessRouteRelease/order_service');
    const [c,g,base,old]=await tx.getAll(db.doc('whatsappOrderServiceRuntime/config'),db.doc('whatsappOrderServiceRuntime/activation'),baseRef,markerRef);
    const scope=scopesFromConfig(null,null,c.data(),g.data()).order_service;if(!scope)return false;
    const marker=makeStageMarker(scope,evidence,deployed);
    if(!base.exists||base.get('scopeKey')!==marker.scopeKey||base.get('adapterRevision')!==REVISION||base.get('verified')!==true)return false;
    if(old.exists){if(old.get('scopeKey')!==marker.scopeKey||old.get('verifiedCommit')!==marker.verifiedCommit||old.get('adapterRevision')!==STAGE_REVISION||!eq(old.get('verifiedExports'),STAGE_ADAPTER_EXPORTS))throw Error('Existing stage marker needs separate review');return true;}
    tx.create(markerRef,{...marker,verifiedAt:FieldValue.serverTimestamp()});return true;
   });
   report(result?'ready':'held',result?'Exact order-stage adapters verified; no activation or mapping changed.':'Current order-service config or v1 adapter evidence unavailable.');return;
  }
  const result=await db.runTransaction(async tx=>{
   const paths=['whatsappInvoiceConfig/intake','whatsappInvoiceConfig/delivery','whatsappOrderServiceRuntime/config','whatsappOrderServiceRuntime/activation','automationBusinessRouteRelease/invoice','automationBusinessRouteRelease/order_service'];
   const refs=paths.map(p=>db.doc(p)),[i,d,o,g,im,om]=await tx.getAll(...refs);const scopes=scopesFromConfig(i.data(),d.data(),o.data(),g.data());const ready=[];
   for(const [kind,snapshot,ref] of [['invoice',im,refs[4]],['order_service',om,refs[5]]]){const scope=scopes[kind];if(!scope)continue;const marker=makeMarker(kind,scope,evidence,deployed);if(snapshot.exists){const old=snapshot.data();if(old?.scopeKey!==marker.scopeKey||old?.schema!==1||old?.kind!==kind||old?.adapterRevision!==REVISION||old?.verified!==true||old?.verifiedCommit!==marker.verifiedCommit||!eq(old.verifiedExports,marker.verifiedExports))throw Error('Existing marker needs separate review');}ready.push({kind,ref,marker,exists:snapshot.exists});}
   for(const r of ready)if(!r.exists)tx.create(r.ref,{...r.marker,verifiedAt:FieldValue.serverTimestamp()});return ready.map(r=>r.kind);
  });
  report(result.length===2?'ready':result.length?'partial':'held',result.length?'Verified marker for '+result.join(', ')+'; existing delivery/activation unchanged.':'Current exact account/line config could not be verified.');
 }catch(e){report('held','Verification or authorized marker write failed; existing workflow ownership unchanged. '+(e instanceof Error?e.message:'Unknown error'));}
 finally{if(db)await db.terminate();if(app)await deleteApp(app);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
