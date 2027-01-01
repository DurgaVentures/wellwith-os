import {BUSINESS_RUNTIME_CAPABILITY,businessKind,readBusinessPlan} from './businessAutomationGraph.js';
/** Offline publication foundation. Configuration review only; never imported by inbound or provider workers.
 * No provider upload/send, activation, scheduling, or customer access. Publication is an immutable
 * review snapshot, not a runnable version. The future worker must enforce each limit again. */
import {ADDRESS_FLOW_KIND,ADDRESS_FLOW_SCREEN,parseAddressFormConfig} from './automationAddressFormModel.js';
import {addressFormConfigDigest,buildAddressFlowSchema,type AddressFlowAsset} from './visualAddressForm.js';
import {canonicalAddressFlowDigest,attestAddressFlowAsset} from './visualAddressFlowAsset.js';
import {visualAddressRuntimeAvailable} from './visualAddressRelease.js';
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {VISUAL_CRM_RUNTIME_CAPABILITY,readVisualCrmPlan} from './visualCrmCapability.js';
export {VISUAL_CRM_RUNTIME_CAPABILITY} from './visualCrmCapability.js';
import {parseGraph,validateGraph,type WorkflowGraph,type WorkflowNode} from './automationWorkflowModel.js';
import {reviewOwnerWorkflowVideo,workflowVideoDigest,workflowVideoRecordStillMatches,type WorkflowVideoBinding,type VideoObjectReader} from './visualWorkflowVideoAsset.js';

export const VISUAL_RUNTIME_LIMITS=Object.freeze({nodes:32,edges:80,hopsPerSignedEvent:8,hopsPerSession:32,sessionAgeSeconds:86400,outboundPerSignedEvent:1});
export const VISUAL_RUNTIME_CAPABILITY='visual_text_buttons_v1';
export const VISUAL_VIDEO_RUNTIME_CAPABILITY='visual_text_buttons_mp4_v2';
import {readVisualCheckoutIntakePrefix} from './visualCheckoutIntakePrefix.js';
import {checkoutProductId,validProductBody,parseProductPricePin,pinVisualCheckoutProduct,sameProductPricePin,type ProductPricePin} from './visualCheckoutProductPrice.js';
import {visualCheckoutConfigurationReviewAvailable} from './visualCheckoutConfigurationReview.js';
import {CHECKOUT_QUOTE_KIND,CHECKOUT_CONFIRM_KIND} from './automationCheckoutModel.js';
import {reviewVisualCheckoutRoutes} from './visualCheckoutRoutes.js';
export const VISUAL_CHECKOUT_RUNTIME_CAPABILITY='visual_checkout_v1';
export const VISUAL_ADDRESS_RUNTIME_CAPABILITY='visual_text_buttons_address_v3';
const pinnedCapability=(v:unknown)=>v===VISUAL_VIDEO_RUNTIME_CAPABILITY||v===VISUAL_ADDRESS_RUNTIME_CAPABILITY||v===VISUAL_CHECKOUT_RUNTIME_CAPABILITY;
const MAX_VIDEO_NODES=4;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const text=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&!v.includes('{{')&&!v.includes('}}');
const boundary=(n:WorkflowNode)=>n.data.kind==='whatsapp.interactive'||n.data.kind===ADDRESS_FLOW_KIND||n.data.kind===CHECKOUT_QUOTE_KIND;
const outbound=(n:WorkflowNode)=>boundary(n)||n.data.kind==='whatsapp.reply_text'||n.data.kind===CHECKOUT_CONFIRM_KIND;

export function reviewVisualRuntime(input:unknown,capability:unknown=VISUAL_RUNTIME_CAPABILITY):{graph:WorkflowGraph|null;issues:string[];executionEnabled:false}{
 const graph=parseGraph(input);
 if(![VISUAL_RUNTIME_CAPABILITY,VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY,VISUAL_CRM_RUNTIME_CAPABILITY,BUSINESS_RUNTIME_CAPABILITY].includes(capability as string))return {graph:null,issues:['Unknown runtime capability.'],executionEnabled:false};
 if(!graph)return {graph:null,issues:['Invalid workflow graph.'],executionEnabled:false};
 if(capability===BUSINESS_RUNTIME_CAPABILITY)return {graph,issues:[...validateGraph(graph),...(readBusinessPlan(graph)?[]:['Business workflow requires its exact protected event path or five distinct verified order-stage actions → End.'])],executionEnabled:false};
 if(capability===VISUAL_CRM_RUNTIME_CAPABILITY)return {graph,issues:readVisualCrmPlan(graph)?[]:['CRM runtime requires Incoming WhatsApp (any) → Assign lead (existing round-robin) → Call follow-up (60 minutes) → End.'],executionEnabled:false};
 // Authoring permits cycles only through a fresh interactive reply boundary.
 const issues=validateGraph(graph).map(x=>x.startsWith('Cycle without a fresh interactive reply: ')?x.replace('Cycle without a fresh interactive reply:', 'Automatic cycle at'):x);
 const byId=new Map(graph.nodes.map(n=>[n.id,n]));
 const checkoutCrmPrefix=capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY?readVisualCheckoutIntakePrefix(graph):null;
 const videoNodes=graph.nodes.filter(n=>n.data.kind==='whatsapp.interactive'&&(n.data.config as any).header?.kind==='video');
 if(capability===VISUAL_VIDEO_RUNTIME_CAPABILITY&&(videoNodes.length<1||videoNodes.length>MAX_VIDEO_NODES))issues.push('MP4 capability requires one to four video header nodes.');
 if(capability===VISUAL_ADDRESS_RUNTIME_CAPABILITY&&(graph.nodes.filter(n=>n.data.kind===ADDRESS_FLOW_KIND).length!==1||videoNodes.length>MAX_VIDEO_NODES))issues.push('Address capability requires exactly one delivery address form and at most four saved MP4 headers.');
 if(capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY){const forms=graph.nodes.filter(n=>n.data.kind===ADDRESS_FLOW_KIND),quotes=graph.nodes.filter(n=>n.data.kind===CHECKOUT_QUOTE_KIND);if(quotes.length<1||quotes.length>2||forms.length!==quotes.length||videoNodes.length>MAX_VIDEO_NODES||!checkoutProductId(graph))issues.push('Checkout needs one exact delivery form per payment mode and one or two quote branches.');issues.push(...reviewVisualCheckoutRoutes(graph));}
 for(const n of graph.nodes){
  const c=n.data.config as any;
  switch(n.data.kind){
   case 'whatsapp.inbound':
    if(!['any','keyword','exact'].includes(c.match)||c.match!=='any'&&!text(c.value))issues.push(n.id+': unsupported incoming match.');
    break;
   case 'whatsapp.reply_text':
    if(!text(c.body))issues.push(n.id+': only literal text is supported.');
    break;
   case 'whatsapp.interactive':
    // Both authoring formats, if recognized by parseGraph. Only v2 permits a
    // saved MP4 header. Lists, other headers, products, footer/variables are authoring-only.
    const headerOk=c.header?.kind==='none'&&c.header.mediaId===''||pinnedCapability(capability)&&c.header?.kind==='video'&&typeof c.header.mediaId==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(c.header.mediaId)&&!/^__.*__$/.test(c.header.mediaId);
    const productText=capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY&&c.productId!==''&&c.productId===checkoutProductId(graph)&&validProductBody(c.body,c.productId);
    if(!(c.productId===''&&text(c.body)||productText)||!headerOk||
       (c.format!==undefined&&(c.format!=='buttons'||c.footer!==''||c.header.text!==''||c.listButton!==''||c.sections.length!==0))||
       !Array.isArray(c.buttons)||c.buttons.length<1||c.buttons.length>3||
       c.buttons.some((b:any)=>!text(b.title))||
       new Set(c.buttons.map((b:any)=>b.title.trim().toLowerCase())).size!==c.buttons.length)
      issues.push(n.id+': only literal text with one to three unique reply buttons'+(capability===VISUAL_VIDEO_RUNTIME_CAPABILITY?' and a saved MP4 header':'')+' is supported.');
    break;
   case ADDRESS_FLOW_KIND:
    if(capability!==VISUAL_ADDRESS_RUNTIME_CAPABILITY&&capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY)issues.push(n.id+': action is authoring-only: '+n.data.kind);
    else if(!parseAddressFormConfig(c)||!c.providerFlowId){const link=graph.edges.find(e=>e.source===n.id&&e.sourceHandle==='submitted'),mode=link&&byId.get(link.target)?.data.config.paymentMode;issues.push(capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY?'Delivery address ('+(mode==='cod'?'cash on delivery':mode==='prepaid'?'online payment':'checkout')+'): connect a verified published WhatsApp form.':n.id+': connect a verified published native delivery form.');}
    break;
   case CHECKOUT_QUOTE_KIND:case CHECKOUT_CONFIRM_KIND:if(capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY)issues.push(n.id+': checkout is authoring-only.');break;
   case 'compare':
    if(!['conversation.windowOpen','reply.choice'].includes(c.field)||c.op!=='eq'||(c.field==='reply.choice'&&!text(c.value)))
      issues.push(n.id+': unsupported runtime condition.');
    break;
   case 'crm.assign':case 'crm.create_follow_up':if(!checkoutCrmPrefix||![checkoutCrmPrefix.assignNodeId,checkoutCrmPrefix.followUpNodeId].includes(n.id))issues.push(n.id+': only exact initial CRM assignment and 60-minute follow-up are supported in checkout.');break;
   case 'end':case 'handoff':break; // handoff is only a terminal stop, not staff assignment.
   default:issues.push(n.id+': action is authoring-only: '+n.data.kind);
  }
 }
 if(issues.length)return {graph,issues:[...new Set(issues)],executionEnabled:false};
 // Removing outgoing interactive ports removes only edges that must require a
 // new signed user reply. Every remaining cycle is an automatic loop.
 const successors=(n:WorkflowNode)=>boundary(n)?[]:graph.edges.filter(e=>e.source===n.id).map(e=>byId.get(e.target)!);
 const stack=new Set<string>(),memo=new Map<string,{hops:number;sends:number}>();
 function segment(n:WorkflowNode):{hops:number;sends:number}{
  if(stack.has(n.id)){issues.push('Automatic cycle at '+n.id);return {hops:Infinity,sends:Infinity};}
  const prior=memo.get(n.id);if(prior)return prior;
  stack.add(n.id);const next=successors(n).map(segment);stack.delete(n.id);
  const value={hops:1+Math.max(0,...next.map(v=>v.hops)),sends:Number(outbound(n))+Math.max(0,...next.map(v=>v.sends))};memo.set(n.id,value);return value;
 }
 // Check every possible resume segment, not just the initial trigger.
 for(const n of graph.nodes){
  const p=segment(n);
  if(p.hops>VISUAL_RUNTIME_LIMITS.hopsPerSignedEvent)issues.push('Signed-event hop limit exceeded at '+n.id);
  if(p.sends>VISUAL_RUNTIME_LIMITS.outboundPerSignedEvent)issues.push('More than one outbound action per signed event at '+n.id);
 }
 return {graph,issues:[...new Set(issues)],executionEnabled:false};
}

type Scope={accountId:string;phoneNumberId:string};
export type VisualVideoPin={nodeId:string;binding:WorkflowVideoBinding};
export type VisualAddressPin={nodeId:string;binding:AddressFlowAsset};
export type VisualRuntimeManifest={graph:WorkflowGraph;videoAssets:VisualVideoPin[];runtimeDigest:string;formAssets?:VisualAddressPin[];productPrice?:ProductPricePin};
const addressNodes=(g:WorkflowGraph)=>g.nodes.filter(n=>n.data.kind===ADDRESS_FLOW_KIND).sort((a,b)=>a.id.localeCompare(b.id));
const videoNodes=(g:WorkflowGraph)=>g.nodes.filter(n=>n.data.kind==='whatsapp.interactive'&&(n.data.config as any).header?.kind==='video').sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
const capabilityFor=(g:WorkflowGraph)=>businessKind(g)?BUSINESS_RUNTIME_CAPABILITY:visualCheckoutConfigurationReviewAvailable()&&g.nodes.some(n=>n.data.kind===CHECKOUT_QUOTE_KIND)?VISUAL_CHECKOUT_RUNTIME_CAPABILITY:readVisualCrmPlan(g)?VISUAL_CRM_RUNTIME_CAPABILITY:visualAddressRuntimeAvailable()&&addressNodes(g).length?VISUAL_ADDRESS_RUNTIME_CAPABILITY:videoNodes(g).length?VISUAL_VIDEO_RUNTIME_CAPABILITY:VISUAL_RUNTIME_CAPABILITY;
export function readVisualRuntimeManifest(input:unknown,capability:unknown,assets:unknown,scope:Scope,forms?:unknown,productPrice?:unknown):VisualRuntimeManifest|null{
 try{
  const review=reviewVisualRuntime(input,capability);
  if(!review.graph||review.issues.length||scope?.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(scope.phoneNumberId))return null;
  const graph=review.graph,graphDigest=hash(graph);
  if(capability===VISUAL_RUNTIME_CAPABILITY||capability===VISUAL_CRM_RUNTIME_CAPABILITY||capability===BUSINESS_RUNTIME_CAPABILITY)return assets===undefined&&forms===undefined&&productPrice===undefined?{graph,videoAssets:[],runtimeDigest:graphDigest}:null;
  const nodes=videoNodes(graph);if(!Array.isArray(assets)||assets.length!==nodes.length)return null;
  const pins:VisualVideoPin[]=assets.map((pin,i)=>{
   const n=nodes[i];if(!pin||typeof pin!=='object'||Object.keys(pin).length!==2||pin.nodeId!==n.id||pin.binding?.id!==(n.data.config as any).header.mediaId||pin.binding?.scope?.accountId!==scope.accountId||pin.binding?.scope?.phoneNumberId!==scope.phoneNumberId)throw Error('Invalid asset manifest');
   workflowVideoDigest(pin.binding);return {nodeId:pin.nodeId,binding:pin.binding};
  });
  if(capability===VISUAL_VIDEO_RUNTIME_CAPABILITY)return forms===undefined&&productPrice===undefined?{graph,videoAssets:pins,runtimeDigest:hash([VISUAL_VIDEO_RUNTIME_CAPABILITY,graphDigest,...pins.map(p=>[p.nodeId,workflowVideoDigest(p.binding)])])}:null;
  const formNodes=addressNodes(graph);if(![VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(capability as string)||!Array.isArray(forms)||forms.length!==formNodes.length)return null;
  const formAssets:VisualAddressPin[]=forms.map((pin,i)=>{const n=formNodes[i],c=parseAddressFormConfig(n.data.config),binding=pin?.binding as AddressFlowAsset|undefined;if(!c||!pin||Object.keys(pin).length!==2||pin.nodeId!==n.id||!binding||Object.keys(binding).length!==5||binding.accountId!==scope.accountId||binding.flowId!==c.providerFlowId||binding.screen!==ADDRESS_FLOW_SCREEN||binding.configDigest!==addressFormConfigDigest(c)||binding.schemaDigest!==canonicalAddressFlowDigest(buildAddressFlowSchema(c)))throw Error('Invalid form asset manifest');return {nodeId:n.id,binding:{accountId:binding.accountId,flowId:binding.flowId,schemaDigest:binding.schemaDigest,configDigest:binding.configDigest,screen:binding.screen}};});
  const product=capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY?parseProductPricePin(productPrice,checkoutProductId(graph)??''):null;
  if(capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY?!product:productPrice!==undefined)return null;
  return {graph,videoAssets:pins,formAssets,...(product?{productPrice:product}:{}),runtimeDigest:hash([capability,graphDigest,pins.map(p=>[p.nodeId,workflowVideoDigest(p.binding)]),formAssets.map(p=>[p.nodeId,p.binding.accountId,p.binding.flowId,p.binding.schemaDigest,p.binding.configDigest,p.binding.screen]),...(product?[product]:[])])};
 }catch{return null;}
}
async function pinVideoNodes(db:Firestore,uid:string,role:string,scope:Scope,graph:WorkflowGraph,reader?:VideoObjectReader){
 const pins:VisualVideoPin[]=[],known=new Map<string,WorkflowVideoBinding>();
 for(const n of videoNodes(graph)){
  const id=(n.data.config as any).header.mediaId as string;
  let binding=known.get(id);if(!binding){binding=await reviewOwnerWorkflowVideo(db,uid,role,scope,id,reader);known.set(id,binding);}
  pins.push({nodeId:n.id,binding});
 }
 return pins;
}
async function pinAddressNodes(scope:Scope,graph:WorkflowGraph,access:()=>string){const pins:VisualAddressPin[]=[];for(const n of addressNodes(graph)){const c=parseAddressFormConfig(n.data.config);if(!c||!c.providerFlowId)throw held('Connect a published delivery form.');try{const binding=await attestAddressFlowAsset({accountId:scope.accountId,flowId:c.providerFlowId,config:c,access:access()});pins.push({nodeId:n.id,binding});}catch{throw held('Native form provider binding needs review.');}}return pins;}
const held=(message:string)=>new HttpsError('failed-precondition',message);
const denied=()=>new HttpsError('permission-denied','Verified owner required.');
const invalid=()=>new HttpsError('invalid-argument','Invalid publication request.');
type PublishRequest={workflowId:string;requestId:string;expectedRevision:number;expectedDigest:string;expectedPublicationVersion:number;expectedRuntimeDigest?:string;expectedCapability?:typeof BUSINESS_RUNTIME_CAPABILITY|typeof VISUAL_CRM_RUNTIME_CAPABILITY|typeof VISUAL_ADDRESS_RUNTIME_CAPABILITY|typeof VISUAL_CHECKOUT_RUNTIME_CAPABILITY};
const isHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const rootOff=(r:DocumentSnapshot,scope:Scope,scopeKey:string)=>r.exists&&r.get('scopeKey')===scopeKey&&r.get('scope.accountId')===scope.accountId&&r.get('scope.phoneNumberId')===scope.phoneNumberId&&r.get('activationState')==='off'&&r.get('activeVersion')===null&&Number.isSafeInteger(r.get('activationEpoch'))&&r.get('activationEpoch')>=0&&r.get('activationEpoch')<1000000&&r.get('archived')!==true&&r.get('deletionLocked')!==true;
const draftExact=(r:DocumentSnapshot,d:DocumentSnapshot,scopeKey:string,revision:number,digest:string)=>r.get('draftRevision')===revision&&r.get('draftDigest')===digest&&d.exists&&d.get('kind')==='draft_snapshot'&&d.get('scopeKey')===scopeKey&&d.get('revision')===revision&&d.get('publicationEnabled')===false&&d.get('executionEnabled')===false&&d.get('digest')===digest&&hash(d.get('graph'))===digest&&hash(r.get('draftGraph'))===digest;
const ownerCurrent=(a:DocumentSnapshot,role:string)=>a.get('status')==='active'&&a.get('role')===role;
const scopeKeyFor=(scope:Scope)=>hash(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
function checkOwnerScope(uid:string,role:string,scope:Scope){
 if(!uid||uid.includes('/')||uid.length>128||!['owner','super_admin'].includes(role))throw denied();
 if(scope?.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(scope.phoneNumberId))throw held('Account scope requires review.');
}
/** Configuration-only publish. Video bytes are reviewed outside Firestore txn;
 * exact actor, current draft, asset record revision and publication CAS are
 * rechecked inside the committing transaction. No provider upload or execution. */
export async function publishVisualWorkflowReview(db:Firestore,uid:string,role:string,scope:Scope,input:PublishRequest,reader?:VideoObjectReader,providerAccess?:()=>string){
 checkOwnerScope(uid,role,scope);
 const v2=input?.expectedRuntimeDigest!==undefined,business=input?.expectedCapability===BUSINESS_RUNTIME_CAPABILITY,crm=input?.expectedCapability===VISUAL_CRM_RUNTIME_CAPABILITY,checkout=input?.expectedCapability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY,address=input?.expectedCapability===VISUAL_ADDRESS_RUNTIME_CAPABILITY||checkout,capability=business?BUSINESS_RUNTIME_CAPABILITY:crm?VISUAL_CRM_RUNTIME_CAPABILITY:checkout?VISUAL_CHECKOUT_RUNTIME_CAPABILITY:address?VISUAL_ADDRESS_RUNTIME_CAPABILITY:v2?VISUAL_VIDEO_RUNTIME_CAPABILITY:VISUAL_RUNTIME_CAPABILITY;
 if(!input||checkout&&!visualCheckoutConfigurationReviewAvailable()||v2&&(crm||business)||address&&(!v2||!visualAddressRuntimeAvailable()||!providerAccess)||input.expectedCapability!==undefined&&!crm&&!business&&!address||Object.keys(input).length!==(address?7:v2||crm||business?6:5)||!uuid(input.workflowId)||!uuid(input.requestId)||
    !Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>999999||
    !isHash(input.expectedDigest)||v2&&!isHash(input.expectedRuntimeDigest)||!Number.isSafeInteger(input.expectedPublicationVersion)||
    input.expectedPublicationVersion<0||input.expectedPublicationVersion>=999999)throw invalid();
 const scopeKey=scopeKeyFor(scope),ref=db.collection('automationWorkflows').doc(input.workflowId),actor=db.doc('users/'+uid);
 const publicationNumber=input.expectedPublicationVersion+1;
 const version=ref.collection('versions').doc('published-'+publicationNumber),draft=ref.collection('versions').doc('draft-'+input.expectedRevision),receipt=ref.collection('receipts').doc(hash([uid,input.requestId]));
 // Preserve exact historical v1 receipt fingerprint.
 const fingerprint=hash(['visual-publication-review-v1',scopeKey,input.workflowId,input.expectedRevision,input.expectedDigest,input.expectedPublicationVersion,capability,...(v2?[input.expectedRuntimeDigest]:[])]);
 const safeVersion=(p:DocumentSnapshot)=>{
  if(!p.exists||p.get('kind')!=='published_review'||p.get('scopeKey')!==scopeKey||p.get('sourceDraftRevision')!==input.expectedRevision||p.get('publicationVersion')!==publicationNumber||p.get('digest')!==input.expectedDigest||p.get('capability')!==capability||p.get('executionEnabled')!==false||hash(p.get('graph'))!==input.expectedDigest)return false;
  const manifest=readVisualRuntimeManifest(p.get('graph'),capability,p.get('videoAssets'),scope,p.get('formAssets'),p.get('productPrice'));
  return !!manifest&&(v2?p.get('runtimeDigest')===input.expectedRuntimeDigest&&manifest.runtimeDigest===input.expectedRuntimeDigest:p.get('runtimeDigest')===undefined);
 };
 let pins:VisualVideoPin[]|undefined,forms:VisualAddressPin[]|undefined,product:ProductPricePin|undefined;
 if(v2){
  const pre=await db.runTransaction(async tx=>{
   const [a,r,d,p,prior]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(draft),tx.get(version),tx.get(receipt)]);
   if(!ownerCurrent(a,role))throw denied();if(!rootOff(r,scope,scopeKey))throw held('Draft scope or runtime state changed.');
   if(prior.exists){if(prior.get('fingerprint')!==fingerprint||!safeVersion(p))throw held('Publication receipt integrity needs review.');return null;}
   if(p.exists||r.get('publishedDraftRevision')===input.expectedRevision||r.get('publicationVersion')!==input.expectedPublicationVersion||!draftExact(r,d,scopeKey,input.expectedRevision,input.expectedDigest))throw held('Draft changed or integrity needs review.');
   const reviewed=reviewVisualRuntime(d.get('graph'),capability);if(!reviewed.graph||reviewed.issues.length||hash(reviewed.graph)!==input.expectedDigest)throw held('Runtime capability validation failed.');
   return reviewed.graph;
  });
  if(pre){pins=await pinVideoNodes(db,uid,role,scope,pre,reader);if(address)forms=await pinAddressNodes(scope,pre,providerAccess!);if(checkout){const pin=await pinVisualCheckoutProduct(db,pre);if(!pin)throw held('Exact Product Master standard online price and floor require review.');product=pin;}const manifest=readVisualRuntimeManifest(pre,capability,pins,scope,forms,product);if(!manifest||manifest.runtimeDigest!==input.expectedRuntimeDigest)throw held('MP4 review changed. Reopen the saved configuration.');}
 }
 return db.runTransaction(async tx=>{
  const [a,r,d,p,prior]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(draft),tx.get(version),tx.get(receipt)]);
  if(!ownerCurrent(a,role))throw denied();
  if(!rootOff(r,scope,scopeKey))throw held('Draft scope or runtime state changed.');
  if(prior.exists){if(prior.get('fingerprint')!==fingerprint||!safeVersion(p))throw held('Publication receipt integrity needs review.');return {id:ref.id,draftRevision:input.expectedRevision,publicationVersion:publicationNumber,executionEnabled:false as const,replayed:true};}
  if(p.exists||r.get('publishedDraftRevision')===input.expectedRevision||r.get('publicationVersion')!==input.expectedPublicationVersion||!draftExact(r,d,scopeKey,input.expectedRevision,input.expectedDigest))throw held('Draft changed or integrity needs review.');
  const manifest=readVisualRuntimeManifest(d.get('graph'),capability,pins,scope,forms,product);
  if(!manifest||hash(manifest.graph)!==input.expectedDigest||v2&&manifest.runtimeDigest!==input.expectedRuntimeDigest)throw held('Runtime capability validation failed.');
  for(const pin of manifest.videoAssets)if(!workflowVideoRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+pin.binding.id)),pin.binding))throw held('MP4 reference changed. Reopen the saved configuration.');
  if(manifest.productPrice&&!sameProductPricePin(manifest.productPrice,await pinVisualCheckoutProduct(db,manifest.graph,tx)))throw held('Product Master price changed. Reopen review.');
  const stamp=FieldValue.serverTimestamp();
  tx.create(version,{schemaVersion:1,kind:'published_review',scopeKey,sourceDraftRevision:input.expectedRevision,publicationVersion:publicationNumber,
    graph:manifest.graph,digest:input.expectedDigest,capability,limits:VISUAL_RUNTIME_LIMITS,publicationEnabled:false,executionEnabled:false,createdAt:stamp,createdBy:uid,
    ...(v2?{videoAssets:manifest.videoAssets,runtimeDigest:manifest.runtimeDigest}:{}),...(address?{formAssets:manifest.formAssets}:{}),...(checkout?{productPrice:manifest.productPrice}:{})});
  const clearV2=!v2&&r.get('publishedRuntimeDigest')!==undefined;
  tx.update(ref,{publicationVersion:publicationNumber,publishedDraftRevision:input.expectedRevision,publishedDigest:input.expectedDigest,updatedAt:stamp,updatedBy:uid,
    ...(v2?{publishedRuntimeDigest:manifest.runtimeDigest}:clearV2?{publishedRuntimeDigest:FieldValue.delete()}:{} )});
  tx.create(receipt,{fingerprint,publicationVersion:publicationNumber,createdAt:stamp,actorUid:uid});
  return {id:ref.id,draftRevision:input.expectedRevision,publicationVersion:publicationNumber,executionEnabled:false as const,replayed:false};
 });
}

/** Read-only exact revision review; v2 additionally resolves the private asset
 * proof and returns only its aggregate digest. The next explicit publish CAS
 * re-resolves every pin; no bytes or storage paths are exposed to the browser. */
export async function reviewVisualWorkflowPublication(db:Firestore,uid:string,role:string,scope:Scope,workflowId:string,expectedRevision:number,reader?:VideoObjectReader,providerAccess?:()=>string){
 checkOwnerScope(uid,role,scope);
 if(!uuid(workflowId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<1||expectedRevision>999999)throw invalid();
 const scopeKey=scopeKeyFor(scope),ref=db.collection('automationWorkflows').doc(workflowId),actor=db.doc('users/'+uid),draft=ref.collection('versions').doc('draft-'+expectedRevision);
 const snapshot=async()=>db.runTransaction(async tx=>{
  const [a,r,d]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(draft)]);
  if(!ownerCurrent(a,role))throw denied();
  const publicationVersion=r.get('publicationVersion'),digest=r.get('draftDigest');
  if(!rootOff(r,scope,scopeKey)||!Number.isSafeInteger(publicationVersion)||publicationVersion<0||publicationVersion>=999999||!isHash(digest)||!draftExact(r,d,scopeKey,expectedRevision,digest))throw held('Draft scope, revision or integrity changed. Reopen it.');
  const g=parseGraph(d.get('graph')),capability=g?capabilityFor(g):VISUAL_RUNTIME_CAPABILITY;
  const reviewed=reviewVisualRuntime(d.get('graph'),capability),issues=[...reviewed.issues];
  if(r.get('publishedDraftRevision')===expectedRevision)issues.push('This draft revision is already published.');
  return {graph:reviewed.graph,result:{id:ref.id,draftRevision:expectedRevision,digest,publicationVersion,capability,issues,executionEnabled:false as const}};
 });
 const before=await snapshot(),result=before.result;
 if(!pinnedCapability(result.capability)||!before.graph||result.issues.length)return result;
 let pins:VisualVideoPin[],forms:VisualAddressPin[]|undefined,product:ProductPricePin|undefined;try{pins=await pinVideoNodes(db,uid,role,scope,before.graph,reader);if([VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(result.capability)){if(!providerAccess||!visualAddressRuntimeAvailable())throw held('Native form runtime unavailable.');forms=await pinAddressNodes(scope,before.graph,providerAccess);}if(result.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY){const pin=await pinVisualCheckoutProduct(db,before.graph);if(!pin)return {...result,issues:['Exact Product Master standard online price, MRP and minimum floor require review.']};product=pin;}}catch(e){if(e instanceof HttpsError&&e.code==='permission-denied')throw e;return {...result,issues:[[VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(result.capability)?'Native form or saved video is unavailable, not published, or changed. Reconnect the exact form.':'Saved MP4 is unavailable or changed. Select a valid registered video.']};}
 const manifest=readVisualRuntimeManifest(before.graph,result.capability,pins,scope,forms,product);
 if(!manifest)throw held('MP4 review integrity needs attention.');
 // No write; ensure exact asset record remained current after byte reads.
 await db.runTransaction(async tx=>{
  const [a,r,d]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(draft)]);
  if(!ownerCurrent(a,role))throw denied();
  if(!rootOff(r,scope,scopeKey)||!draftExact(r,d,scopeKey,expectedRevision,result.digest)||r.get('publicationVersion')!==result.publicationVersion||r.get('publishedDraftRevision')===expectedRevision)throw held('Draft changed. Reopen review.');
  if(manifest.productPrice&&!sameProductPricePin(manifest.productPrice,await pinVisualCheckoutProduct(db,manifest.graph,tx)))throw held('Product Master price changed. Reopen review.');
  for(const p of pins)if(!workflowVideoRecordStillMatches(await tx.get(db.doc('whatsappMedia/'+p.binding.id)),p.binding))throw held('MP4 reference changed. Reopen review.');
 });
 return {...result,runtimeDigest:manifest.runtimeDigest,...(manifest.productPrice?{productPrice:{productId:manifest.productPrice.productId,name:manifest.productPrice.name,mrpPaise:manifest.productPrice.mrpPaise,standardOnlinePaise:manifest.productPrice.standardOnlinePaise}}:{})};
}
