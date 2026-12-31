import {manageVisualCustomerCheckoutRuntime} from './visualCheckoutCustomerExecution.js';
import {manageVisualCheckoutMerchantReview} from './visualCheckoutMerchantReadiness.js';
import {readProductPricePin} from './visualCheckoutProductPrice.js';
import {manageNativeAddressProviderForm} from './visualAddressProviderLifecycle.js';
import {visualAddressRuntimeAvailable} from './visualAddressRelease.js';
import {listPublishedAddressFlowCandidates} from './visualAddressFlowAsset.js';
/** Owner-only authoring and exact scoped controls. No direct provider send. */
import {getAuth} from 'firebase-admin/auth';
import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {parseGraph,validateGraph,simulateGraph} from './automationWorkflowModel.js';
import {reviewVisualWorkflowPublication,publishVisualWorkflowReview,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY} from './automationWorkflowPublication.js';
import {manageVisualCrmRuntime} from './visualCrmRuntime.js';
import {VISUAL_CRM_RUNTIME_CAPABILITY} from './visualCrmCapability.js';
import {manageWorkflowPermanentDelete,workflowTombstonePath} from './automationWorkflowPermanentDelete.js';
import {readVisualRuntimeStatus,readVisualRunLogs,manageVisualOwnerTest,readActiveVisualCanvas,inspectActiveVisualCanvasTx} from './visualRuntimeControl.js';
const phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),waToken=defineSecret('WHATSAPP_ACCESS_TOKEN'),merchantKeyId=defineSecret('RAZORPAY_KEY_ID'),merchantKeySecret=defineSecret('RAZORPAY_KEY_SECRET');
type Scope={accountId:string;phoneNumberId:string};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const exact=(v:any,k:string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(a=>Object.hasOwn(v,a));
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const active=(d:any,r:string)=>d?.status==='active'&&d.role===r&&['owner','super_admin'].includes(r);
const denied=()=>new HttpsError('permission-denied','Verified active Owner or Super Admin required.');
const invalid=()=>new HttpsError('invalid-argument','Invalid workflow draft request.');
const held=(message:string)=>new HttpsError('failed-precondition',message);
export async function manageAutomationWorkflowDraft(db:Firestore,uid:string,role:string,scope:Scope,input:unknown,providerAccess?:()=>string,merchantKeyAccess?:()=>string,merchantSecretAccess?:()=>string){
 if(!uid||uid.includes('/')||uid.length>128||!['owner','super_admin'].includes(role))throw denied();
 if(scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||!/^[1-9]\d{0,31}$/.test(scope.phoneNumberId))throw held('WhatsApp account setup needs review.');
 const scopeKey=hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]),i=input as any,actor=db.doc('users/'+uid),root=db.collection('automationWorkflows');
 if(!active((await actor.get()).data(),role))throw denied();
 if(['checkoutMerchantStatus','verifyCheckoutCredentials','reviewExpectedCheckoutMerchant'].includes(i?.action)){if(!merchantKeyAccess)throw held('Merchant verification unavailable.');return manageVisualCheckoutMerchantReview(db,uid,role,scope,input,merchantKeyAccess(),Date.now(),merchantSecretAccess?{secret:merchantSecretAccess,fetcher:fetch}:undefined);}
 if(['createNativeAddressForm','reviewNativeAddressForm','publishNativeAddressForm'].includes(i?.action)){if(!providerAccess)throw held('Native form provider lifecycle unavailable.');const result=await manageNativeAddressProviderForm(db,uid,role,scope,input,providerAccess);if(!active((await actor.get()).data(),role))throw denied();return result;}
 if(i?.action==='listAddressForms'){if(!exact(i,['action'])||role!=='super_admin'||!visualAddressRuntimeAvailable()||!providerAccess)throw held('Native form connection is not available.');let result;try{result=await listPublishedAddressFlowCandidates(scope.accountId,providerAccess());}catch{throw held('Published native form catalogue is unavailable.');}if(!active((await actor.get()).data(),role))throw denied();return {...result,executionEnabled:false};}
 if(i?.action==='reviewCheckoutProduct'){
  if(!exact(i,['action','productId'])||typeof i.productId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(i.productId))throw invalid();
  const pin=readProductPricePin(await db.doc('products/'+i.productId).get());
  if(!active((await actor.get()).data(),role))throw denied();
  if(!pin)throw held('Current standard online price, MRP and minimum floor need review.');
  return {productId:pin.productId,name:pin.name,mrpPaise:pin.mrpPaise,standardOnlinePaise:pin.standardOnlinePaise,executionEnabled:false};
 }
 if(i?.action==='listCheckoutProducts'){
  if(!exact(i,['action','afterId'])||i.afterId!==null&&(typeof i.afterId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(i.afterId)))throw invalid();
  let query=db.collection('products').where('status','==','active');
  if(i.afterId){const cursor=await db.doc('products/'+i.afterId).get();if(!cursor.exists||cursor.get('status')!=='active')throw held('Product catalogue changed; reload from the beginning.');query=query.startAfter(cursor);}
  const rows=await query.limit(101).get();
  if(!active((await actor.get()).data(),role))throw denied();
  const products=rows.docs.slice(0,100).flatMap(d=>{const name=d.get('name'),sku=d.get('sku');return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(d.id)&&typeof name==='string'&&name.trim()&&name.length<=250&&typeof sku==='string'&&sku.length<=100?[{id:d.id,name,sku}]:[];});
  return {products,nextAfterId:rows.size>100?rows.docs[99].id:null,executionEnabled:false};
 }
 if(i?.action==='list'){
  if(!exact(i,['action'])&&!(exact(i,['action','beforeId'])&&uuid(i.beforeId)))throw invalid();
  let q=root.where('scopeKey','==',scopeKey).orderBy('updatedAt','desc');
  if(i.beforeId){const cursor=await root.doc(i.beforeId).get();if(!cursor.exists||cursor.get('scopeKey')!==scopeKey)throw held('Draft list cursor changed.');q=q.startAfter(cursor);}
  const rows=await q.limit(51).get();
  if(!active((await actor.get()).data(),role))throw denied();
  return {workflows:rows.docs.slice(0,50).map(d=>({id:d.id,name:d.get('name'),draftRevision:d.get('draftRevision'),activationState:d.get('activationState')==='active'?(d.get('activationCustomerCheckout')===true?'customer_checkout_active':d.get('activationOwnerTest')===true?'owner_test':'crm_active'):'off',archived:d.get('archived')===true,publicationVersion:d.get('publicationVersion')??0,publishedDraftRevision:d.get('publishedDraftRevision')??null,...(d.get('derivedFromWorkflowId')?{derivedFromWorkflowId:d.get('derivedFromWorkflowId'),derivedFromPublicationVersion:d.get('derivedFromPublicationVersion')}:{} )})),hasMore:rows.size>50,nextBeforeId:rows.size>50?rows.docs[49].id:null,executionEnabled:false};
 }
 if(i?.action==='validate'||i?.action==='simulate'){
  if(!exact(i,['action','graph']))throw invalid();const graph=parseGraph(i.graph);if(!graph)throw invalid();
  return i.action==='validate'?{issues:validateGraph(graph),executionEnabled:false}:simulateGraph(graph);
 }
 if(!['get','getActiveCanvas','save','saveFromActive','reviewPermanentDelete','deletePermanent','history','restore','setArchived','reviewPublication','publish','runtimeStatus','reviewActivation','runLogs','activateCrmWorkflow','stopCrmWorkflow','issueOwnerTest','startOwnerTest','stopOwnerTest','activateCustomerCheckout','stopCustomerCheckout'].includes(i?.action)||!uuid(i.workflowId))throw invalid();
 const ref=root.doc(i.workflowId);
 if(i.action==='reviewPermanentDelete'||i.action==='deletePermanent')return manageWorkflowPermanentDelete(db,uid,role,scope,i);
 const off=(r:any)=>r.exists&&r.get('scopeKey')===scopeKey&&r.get('activationState')==='off'&&r.get('activeVersion')===null&&Number.isSafeInteger(r.get('activationEpoch'))&&r.get('activationEpoch')>=0&&r.get('activationEpoch')<1000000&&r.get('deletionLocked')!==true&&Number.isSafeInteger(r.get('publicationVersion'))&&r.get('publicationVersion')>=0&&r.get('publicationVersion')<1000000;
 if(['issueOwnerTest','startOwnerTest','stopOwnerTest'].includes(i.action))return manageVisualOwnerTest(db,uid,role,scope,i,getAuth());
 if(i.action==='activateCustomerCheckout'||i.action==='stopCustomerCheckout'){if(!merchantKeyAccess)throw held('Checkout credentials unavailable.');return manageVisualCustomerCheckoutRuntime(db,uid,role,scope,i,merchantKeyAccess());}
 if(i.action==='activateCrmWorkflow'||i.action==='stopCrmWorkflow')return manageVisualCrmRuntime(db,uid,role,scope,i);
 if(i.action==='getActiveCanvas'){if(!exact(i,['action','workflowId']))throw invalid();return readActiveVisualCanvas(db,uid,role,scope,i.workflowId);}
 if(i.action==='runtimeStatus'){if(!exact(i,['action','workflowId']))throw invalid();return readVisualRuntimeStatus(db,uid,role,scope,i.workflowId,undefined,undefined,merchantKeyAccess);}
 if(i.action==='reviewActivation'){if(!exact(i,['action','workflowId','expectedVersion','expectedDigest']))throw invalid();return readVisualRuntimeStatus(db,uid,role,scope,i.workflowId,i.expectedVersion,i.expectedDigest,merchantKeyAccess);}
 if(i.action==='runLogs'){if(!exact(i,['action','workflowId','beforeId']))throw invalid();return readVisualRunLogs(db,uid,role,scope,i.workflowId,i.beforeId);}
 if(i.action==='reviewPublication'){
  if(!exact(i,['action','workflowId','expectedRevision']))throw invalid();
  return reviewVisualWorkflowPublication(db,uid,role,scope,i.workflowId,i.expectedRevision,undefined,providerAccess);
 }
 if(i.action==='publish'){
  const video=Object.hasOwn(i,'expectedRuntimeDigest'),cap=Object.hasOwn(i,'expectedCapability'),crm=i.expectedCapability===VISUAL_CRM_RUNTIME_CAPABILITY,checkout=i.expectedCapability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY,address=i.expectedCapability===VISUAL_ADDRESS_RUNTIME_CAPABILITY||checkout;
  if(!exact(i,['action','workflowId','requestId','expectedRevision','expectedDigest','expectedPublicationVersion','confirmed',...(video?['expectedRuntimeDigest']:[]),...(cap?['expectedCapability']:[])])||cap&&!crm&&!address||crm&&video||address&&!video||i.confirmed!==true||video&&(typeof i.expectedRuntimeDigest!=='string'||!/^[a-f0-9]{64}$/.test(i.expectedRuntimeDigest)))throw invalid();
  try{await root.where('scopeKey','==',scopeKey).orderBy('updatedAt','desc').limit(1).get();}catch{throw held('Workflow draft storage or index is not ready.');}
  return publishVisualWorkflowReview(db,uid,role,scope,{workflowId:i.workflowId,requestId:i.requestId,expectedRevision:i.expectedRevision,expectedDigest:i.expectedDigest,expectedPublicationVersion:i.expectedPublicationVersion,...(video?{expectedRuntimeDigest:i.expectedRuntimeDigest}:{}),...(cap?{expectedCapability:crm?VISUAL_CRM_RUNTIME_CAPABILITY:checkout?VISUAL_CHECKOUT_RUNTIME_CAPABILITY:VISUAL_ADDRESS_RUNTIME_CAPABILITY}:{})},undefined,providerAccess);
 }
 if(i.action==='setArchived'){
  if(!exact(i,['action','workflowId','requestId','expectedRevision','expectedArchived','archived'])||!uuid(i.requestId)||!Number.isSafeInteger(i.expectedRevision)||i.expectedRevision<1||typeof i.archived!=='boolean'||typeof i.expectedArchived!=='boolean'||i.archived===i.expectedArchived)throw invalid();
  try{await root.where('scopeKey','==',scopeKey).orderBy('updatedAt','desc').limit(1).get();}catch{throw held('Workflow draft storage or index is not ready.');}
  const receipt=ref.collection('receipts').doc(hash([uid,i.requestId])),fingerprint=hash([scopeKey,'archive',i.expectedRevision,i.expectedArchived,i.archived]);
  return db.runTransaction(async tx=>{const [a,r,prior]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(receipt)]);if(!active(a.data(),role))throw denied();if(!off(r)||r.get('publicationVersion')!==0)throw held('Published configuration cannot be archived.');
   if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw held('Request ID already used.');return {id:ref.id,draftRevision:prior.get('revision'),archived:prior.get('archived'),executionEnabled:false,replayed:true};}
   if(r.get('draftRevision')!==i.expectedRevision||(r.get('archived')===true)!==i.expectedArchived)throw held('Draft changed. Reopen it before archiving.');
   const stamp=FieldValue.serverTimestamp();tx.update(ref,{archived:i.archived,archivedAt:i.archived?stamp:null,archivedBy:i.archived?uid:null,lastArchiveChangeAt:stamp,lastArchiveChangeBy:uid,updatedAt:stamp,updatedBy:uid});tx.create(receipt,{fingerprint,revision:i.expectedRevision,archived:i.archived,createdAt:stamp,actorUid:uid});
   return {id:ref.id,draftRevision:i.expectedRevision,archived:i.archived,executionEnabled:false,replayed:false};
  });
 }
 if(i.action==='history'){
  if(!exact(i,['action','workflowId','beforeRevision'])||!(i.beforeRevision===null||Number.isSafeInteger(i.beforeRevision)&&i.beforeRevision>0&&i.beforeRevision<=999999))throw invalid();
  return db.runTransaction(async tx=>{const [a,r]=await Promise.all([tx.get(actor),tx.get(ref)]);if(!active(a.data(),role))throw denied();if(!off(r))throw held('Draft unavailable.');
   const q=ref.collection('versions').orderBy('revision','desc');const page=await tx.get((i.beforeRevision===null?q:q.where('revision','<',i.beforeRevision)).limit(51));
   const rows=page.docs.slice(0,50);for(const v of rows)if(v.get('scopeKey')!==scopeKey||v.get('kind')!=='draft_snapshot'||v.get('executionEnabled')!==false||v.get('publicationEnabled')!==false||!Number.isSafeInteger(v.get('revision')))throw held('Draft history integrity needs review.');
   return {id:ref.id,draftRevision:r.get('draftRevision'),versions:rows.map(v=>({revision:v.get('revision'),createdAtMs:v.get('createdAt')?.toMillis?.()??null,restoredFromRevision:v.get('restoredFromRevision')??null})),nextBeforeRevision:page.size>50?rows.at(-1)!.get('revision'):null,executionEnabled:false};
  });
 }
 if(i.action==='get'){
  if(!exact(i,['action','workflowId']))throw invalid();
  return db.runTransaction(async tx=>{const [a,r]=await Promise.all([tx.get(actor),tx.get(ref)]);if(!active(a.data(),role))throw denied();if(!r.exists||r.get('scopeKey')!==scopeKey||r.get('activationState')!=='off'||r.get('activeVersion')!==null)throw held('Draft unavailable.');const g=parseGraph(r.get('draftGraph'));if(!g||hash(g)!==r.get('draftDigest'))throw held('Draft integrity needs review.');return {id:ref.id,draftRevision:r.get('draftRevision'),graph:g,archived:r.get('archived')===true,publicationVersion:r.get('publicationVersion'),publishedDraftRevision:r.get('publishedDraftRevision')??null,executionEnabled:false};});
 }
 const restoring=i.action==='restore',fromActive=i.action==='saveFromActive';
 const lineage=fromActive?{derivedFromWorkflowId:i.sourceWorkflowId,derivedFromPublicationVersion:i.sourceVersion,derivedFromGraphDigest:i.sourceDigest,derivedFromActivationEpoch:i.sourceEpoch}:undefined;
 if(!(restoring?exact(i,['action','workflowId','requestId','expectedRevision','sourceRevision'])&&Number.isSafeInteger(i.sourceRevision)&&i.sourceRevision>0&&i.sourceRevision<i.expectedRevision:exact(i,['action','workflowId','requestId','expectedRevision','graph',...(fromActive?['sourceWorkflowId','sourceVersion','sourceDigest','sourceEpoch']:[])]))||!uuid(i.requestId)||!Number.isSafeInteger(i.expectedRevision)||i.expectedRevision<0||i.expectedRevision>=999999||fromActive&&(i.expectedRevision!==0||!uuid(i.sourceWorkflowId)||i.sourceWorkflowId===i.workflowId||!Number.isSafeInteger(i.sourceVersion)||i.sourceVersion<1||typeof i.sourceDigest!=='string'||!/^[a-f0-9]{64}$/.test(i.sourceDigest)||!Number.isSafeInteger(i.sourceEpoch)||i.sourceEpoch<1))throw invalid();
 const supplied=restoring?null:parseGraph(i.graph);if(!restoring&&!supplied)throw invalid();
 // Scoped indexed query must succeed before accepting any draft creation.
 try{await root.where('scopeKey','==',scopeKey).orderBy('updatedAt','desc').limit(1).get();}catch{throw held('Workflow draft storage or index is not ready.');}
 const receipt=ref.collection('receipts').doc(hash([uid,i.requestId]));
 return db.runTransaction(async tx=>{
  const [a,r,prior,tombstone]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(receipt),tx.get(db.doc(workflowTombstonePath(i.workflowId)))]);if(!active(a.data(),role))throw denied();
  if(tombstone.exists)throw held('Workflow permanently deleted. Create a new draft instead.');
  if(r.exists&&!off(r)||restoring&&!r.exists)throw held('Draft scope or runtime state changed.');
  let graph=supplied;
  if(restoring){const source=await tx.get(ref.collection('versions').doc('draft-'+i.sourceRevision));if(!source.exists||source.get('scopeKey')!==scopeKey||source.get('kind')!=='draft_snapshot'||source.get('revision')!==i.sourceRevision||source.get('publicationEnabled')!==false||source.get('executionEnabled')!==false)throw held('Source revision unavailable.');
   graph=parseGraph(source.get('graph'));if(!graph||hash(graph)!==source.get('digest'))throw held('Source revision integrity needs review.');
  }
  if(!graph)throw invalid();const digest=hash(graph),fingerprint=hash(restoring?[scopeKey,i.expectedRevision,digest,'restore',i.sourceRevision]:fromActive?[scopeKey,i.expectedRevision,digest,'from-active',lineage]:[scopeKey,i.expectedRevision,digest]);
  if(prior.exists){if(prior.get('fingerprint')!==fingerprint)throw held('Request ID already used.');return {id:ref.id,draftRevision:prior.get('revision'),executionEnabled:false,replayed:true};}
  if(fromActive){if(r.exists)throw held('Next-version draft already exists. Reopen it.');const source=await inspectActiveVisualCanvasTx(db,tx,uid,role,scope,i.sourceWorkflowId);if(source.publicationVersion!==i.sourceVersion||source.graphDigest!==i.sourceDigest||source.activationEpoch!==i.sourceEpoch)throw held('Active version changed. Open the current canvas again.');}
  if(r.exists&&r.get('archived')===true)throw held('Unarchive this draft before editing or restoring.');
  if((r.exists?r.get('draftRevision'):0)!==i.expectedRevision)throw held('Draft changed. Reopen it before saving.');
  const revision=i.expectedRevision+1,version=ref.collection('versions').doc('draft-'+revision),stamp=FieldValue.serverTimestamp();
  tx.create(version,{schemaVersion:1,kind:'draft_snapshot',revision,scopeKey,graph,digest,createdAt:stamp,createdBy:uid,publicationEnabled:false,executionEnabled:false,...(restoring?{restoredFromRevision:i.sourceRevision}:{}),...(lineage??{})});
  const data={schemaVersion:1,scopeKey,scope,name:graph.name,draftRevision:revision,draftDigest:digest,draftGraph:graph,publicationVersion:r.exists?r.get('publicationVersion'):0,activeVersion:null,activationState:'off',activationEpoch:r.exists?r.get('activationEpoch'):0,updatedAt:stamp,updatedBy:uid};
  if(r.exists)tx.update(ref,data);else tx.create(ref,{...data,createdAt:stamp,createdBy:uid,...(lineage??{}),draftOnlyProvenance:{schema:1,kind:'never_published_authoring',creationFingerprint:fingerprint}});
  tx.create(receipt,{fingerprint,revision,createdAt:stamp,actorUid:uid});
  return {id:ref.id,draftRevision:revision,executionEnabled:false,replayed:false};
 });
}
export const manageAutomationWorkflowDrafts=onCall({region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[phone,waToken,merchantKeyId,merchantKeySecret]},req=>{if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in first.');return manageAutomationWorkflowDraft(getFirestore(),req.auth.uid,String(req.auth.token.role??''),{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:phone.value().trim()},req.data,()=>waToken.value(),()=>merchantKeyId.value(),()=>merchantKeySecret.value());});
