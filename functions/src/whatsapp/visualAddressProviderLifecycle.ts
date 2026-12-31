/** Explicit owner-only provider form lifecycle within a saved visual graph node.
 * Private receipt/lease prevents duplicate provider POSTs; unknown outcomes
 * require read-only exact-name recovery, never automatic retry. No messaging,
 * customer/lead/order writes or workflow activation. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {parseGraph} from './automationWorkflowModel.js';
import {ADDRESS_FLOW_KIND,parseAddressFormConfig,type AddressFormConfig} from './automationAddressFormModel.js';
import {buildAddressFlowSchema,type AddressFlowAsset} from './visualAddressForm.js';
import {canonicalAddressFlowDigest,generatedAddressFormName,listExactGeneratedAddressForms,readExactAddressFlowAsset,createAddressProviderDraft,publishAddressProviderDraft} from './visualAddressFlowAsset.js';
import {visualAddressRuntimeAvailable} from './visualAddressRelease.js';
type Scope={accountId:string;phoneNumberId:string};
type Input={action:'createNativeAddressForm'|'reviewNativeAddressForm'|'publishNativeAddressForm';workflowId:string;nodeId:string;expectedRevision:number;requestId?:string;confirmed?:true};
type State='create_reserved'|'creating'|'draft_ready'|'publish_reserved'|'publishing'|'published'|'unknown'|'preflight_failed';
type Row={schema:1;scopeKey:string;workflowId:string;nodeId:string;schemaDigest:string;providerName:string;state:State;providerId?:string;createAttemptStarted?:true;publishAttemptStarted?:true;requestId?:string;actorUid?:string;leaseUntilMs?:number};
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const keys=(v:unknown,k:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const denied=()=>new HttpsError('permission-denied','Verified Super Admin required.');
const invalid=()=>new HttpsError('invalid-argument','Invalid native form request.');
const held=(msg='Native form needs review. No message was sent.')=>new HttpsError('failed-precondition',msg);
const stamp=()=>FieldValue.serverTimestamp();const LEASE_MS=120000;
const safeResult=(r:Row)=>({state:r.state,providerId:r.state==='draft_ready'||r.state==='published'?r.providerId??null:null,schemaDigest:r.schemaDigest,executionEnabled:false as const});
const validRow=(r:Row|undefined,expected:Omit<Row,'state'>)=>!r||r.schema===1&&r.scopeKey===expected.scopeKey&&r.workflowId===expected.workflowId&&r.nodeId===expected.nodeId&&r.schemaDigest===expected.schemaDigest&&r.providerName===expected.providerName&&['create_reserved','creating','draft_ready','publish_reserved','publishing','published','unknown','preflight_failed'].includes(r.state)&&(!r.providerId||numeric(r.providerId));
/** Exact saved namespace/role; no client-supplied form JSON or provider ID.
 * Draft receipt is keyed by schema, not label-free node ID or request ID.
 * If workflow changes during external request, preserve the receipt but never
 * bind a stale form to changed content. */
export async function manageNativeAddressProviderForm(db:Firestore,uid:string,role:string,scope:Scope,input:unknown,access:()=>string,fetcher:typeof fetch=fetch){
 if(role!=='super_admin'||!uid||uid.length>128||uid.includes('/'))throw denied();
 if(!visualAddressRuntimeAvailable()||scope.accountId!=='1024692244044681'||!numeric(scope.phoneNumberId))throw held('Native form provider lifecycle is OFF.');
 const i=input as Input,mutating=i?.action!=='reviewNativeAddressForm';
 if(!i||!['createNativeAddressForm','reviewNativeAddressForm','publishNativeAddressForm'].includes(i.action)||!keys(i,['action','workflowId','nodeId','expectedRevision',...(mutating?['requestId','confirmed']:[])])||!uuid(i.workflowId)||!id(i.nodeId)||!Number.isSafeInteger(i.expectedRevision)||i.expectedRevision<1||mutating&&(!uuid(i.requestId)||i.confirmed!==true))throw invalid();
 const root=db.doc('automationWorkflows/'+i.workflowId),draft=root.collection('versions').doc('draft-'+i.expectedRevision),actor=db.doc('users/'+uid),scopeKey=hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
 const read=async(tx:Transaction)=>{
  const [a,r,d]=await Promise.all([tx.get(actor),tx.get(root),tx.get(draft)]);
  if(a.get('role')!=='super_admin'||a.get('status')!=='active')throw denied();
  if(!r.exists||r.get('scopeKey')!==scopeKey||r.get('scope.accountId')!==scope.accountId||r.get('scope.phoneNumberId')!==scope.phoneNumberId||r.get('activationState')!=='off'||r.get('activeVersion')!==null||r.get('archived')===true||r.get('deletionLocked')===true||r.get('draftRevision')!==i.expectedRevision||!d.exists||d.get('kind')!=='draft_snapshot'||d.get('scopeKey')!==scopeKey||d.get('revision')!==i.expectedRevision||d.get('publicationEnabled')!==false||d.get('executionEnabled')!==false||!hex(d.get('digest'))||d.get('digest')!==r.get('draftDigest')||hash(d.get('graph'))!==d.get('digest')||hash(r.get('draftGraph'))!==d.get('digest'))throw held('Save and reopen the current draft before connecting the native form.');
  const graph=parseGraph(d.get('graph')),node=graph?.nodes.find(n=>n.id===i.nodeId&&n.data.kind===ADDRESS_FLOW_KIND),config=parseAddressFormConfig(node?.data.config);
  if(!config)throw held('Save the exact delivery address form node first.');
  const schemaDigest=canonicalAddressFlowDigest(buildAddressFlowSchema(config)),providerName=generatedAddressFormName(config);if(!schemaDigest||!providerName)throw held();
  const ref=root.collection('nativeAddressForms').doc(hash(['native-address-form-v1',scopeKey,i.nodeId,schemaDigest])),rct=await tx.get(ref),row=rct.data() as Row|undefined;
  const expected={schema:1 as const,scopeKey,workflowId:i.workflowId,nodeId:i.nodeId,schemaDigest,providerName};
  if(!validRow(row,expected))throw held('Native form receipt integrity needs review.');
  return {ref,row,expected,config};
 };
 const first=await db.runTransaction(read),ref=first.ref,expected=first.expected,config=first.config;
 const providerToken=access();if(!providerToken)throw held();
 const exactRead=(flowId:string,status:'DRAFT'|'PUBLISHED')=>readExactAddressFlowAsset({accountId:scope.accountId,flowId,config:{...config,providerFlowId:flowId},access:providerToken,expectedName:expected.providerName},status,fetcher);
 const existing=async()=>{const rows=await listExactGeneratedAddressForms(scope.accountId,expected.providerName,providerToken,fetcher);if(rows.length!==1)return null;await exactRead(rows[0].id,rows[0].status);return rows[0];};
 const settle=async(s:State,providerId?:string,allowed?:State[],requestId?:string)=>db.runTransaction(async tx=>{const r=await tx.get(ref),row=r.data() as Row|undefined;if(!row||!validRow(row,expected)||allowed&&!allowed.includes(row.state)||requestId&&row.requestId!==requestId||providerId&&row.providerId&&row.providerId!==providerId)throw held('Native form attempt changed. Review its receipt.');const next={...row,state:s,...(providerId?{providerId}:{})};tx.update(ref,{state:s,...(providerId?{providerId}:{}),leaseUntilMs:FieldValue.delete(),updatedAt:stamp()});return safeResult(next);});
 if(i.action==='reviewNativeAddressForm'){
  if(!first.row)return {state:'not_created',providerId:null,schemaDigest:expected.schemaDigest,executionEnabled:false};
  const states:State[]=['create_reserved','creating','publish_reserved','publishing'];if(states.includes(first.row.state)&&(!Number.isSafeInteger(first.row.leaseUntilMs)||first.row.leaseUntilMs!>Date.now()))return safeResult(first.row); // No active worker race.
  try{const found=await existing();if(!found){if(first.row.state==='create_reserved'&&first.row.createAttemptStarted!==true)return settle('preflight_failed',undefined,['create_reserved'],first.row.requestId);if(states.includes(first.row.state))return settle('unknown',first.row.providerId,[first.row.state],first.row.requestId);return safeResult(first.row);}if(first.row.providerId&&first.row.providerId!==found.id)throw held();if((first.row.publishAttemptStarted||first.row.state==='published')&&found.status==='DRAFT')return settle('unknown',found.id,[first.row.state],first.row.requestId);return await settle(found.status==='PUBLISHED'?'published':'draft_ready',found.id,[first.row.state],first.row.requestId);}catch{return safeResult({...first.row,state:'unknown'});}
 }
 if(i.action==='createNativeAddressForm'){
  const claim=await db.runTransaction(async tx=>{const now=await read(tx);if(now.ref.path!==ref.path)throw held('Saved form changed.');const row=now.row;if(row&&!(row.state==='preflight_failed'&&row.createAttemptStarted!==true&&row.publishAttemptStarted!==true))return {run:false,result:safeResult(row)};const next:Row={...expected,state:'create_reserved',requestId:i.requestId,actorUid:uid,leaseUntilMs:Date.now()+LEASE_MS};if(row)tx.set(ref,{...next,createdAt:FieldValue.serverTimestamp()},{merge:true});else tx.create(ref,{...next,createdAt:stamp()});return {run:true,result:safeResult(next)};});if(!claim.run)return claim.result;
  let found:{id:string;status:'DRAFT'|'PUBLISHED'}|null;try{found=await existing();}catch{return settle('preflight_failed',undefined,['create_reserved'],i.requestId);}
  if(found)return settle(found.status==='PUBLISHED'?'published':'draft_ready',found.id,['create_reserved'],i.requestId);
  const reserved=await db.runTransaction(async tx=>{const now=await read(tx),row=now.row;if(now.ref.path!==ref.path||row?.state!=='create_reserved'||row.requestId!==i.requestId||row.createAttemptStarted===true||!Number.isSafeInteger(row.leaseUntilMs)||row.leaseUntilMs!<=Date.now())return false;tx.update(ref,{state:'creating',createAttemptStarted:true,leaseUntilMs:Date.now()+LEASE_MS,updatedAt:stamp()});return true;});if(!reserved)throw held();
  let providerId:string|undefined;try{providerId=await createAddressProviderDraft(scope.accountId,config,providerToken,fetcher);await exactRead(providerId,'DRAFT');return await settle('draft_ready',providerId,['creating'],i.requestId);}catch{return settle('unknown',providerId,['creating'],i.requestId);}
 }
 // Publishing is explicitly chosen by the Super Admin. Never issue a repeat
 // POST after an uncertain provider attempt. Review can recover PUBLISHED.
 if(!first.row||first.row.state!=='draft_ready'||!numeric(first.row.providerId)||first.row.publishAttemptStarted===true)return first.row?safeResult(first.row):{state:'not_created',providerId:null,schemaDigest:expected.schemaDigest,executionEnabled:false};
 const providerId=first.row.providerId;
 try{await exactRead(providerId,'DRAFT');}catch{return settle('unknown',providerId,['draft_ready']);}
 const reserved=await db.runTransaction(async tx=>{const now=await read(tx),row=now.row;if(now.ref.path!==ref.path||row?.state!=='draft_ready'||row.providerId!==providerId||row.publishAttemptStarted===true)return false;tx.update(ref,{state:'publishing',publishAttemptStarted:true,requestId:i.requestId,actorUid:uid,leaseUntilMs:Date.now()+LEASE_MS,updatedAt:stamp()});return true;});if(!reserved)throw held();
 try{await publishAddressProviderDraft(scope.accountId,providerId,providerToken,fetcher);await exactRead(providerId,'PUBLISHED');return await settle('published',providerId,['publishing'],i.requestId);}catch{return settle('unknown',providerId,['publishing'],i.requestId);}
}
