/** Versioned graph configuration, deliberately disconnected from all message,
 * consent, enrollment, CRM, payment and order executors. Publication != activation. */
import {createHash,randomBytes} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {validateGraphDraft,type GraphDraft} from './workflowGraphModel.js';
import {projectWorkflowTemplateButtons} from './workflowTemplateButtons.js';
export const GRAPH_EXECUTION_ENABLED=false;
const ACCESS_TOKEN=defineSecret('WHATSAPP_ACCESS_TOKEN'), PHONE_NUMBER_ID=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const ROOT='whatsappGraphConfigurations', REVIEWS='whatsappGraphConfigurationReviews', RECEIPTS='whatsappGraphConfigurationReceipts';
const MAX_VERSION=1000000, TTL=300000;
type Row=Record<string,any>;
type Scope={accountId:string;phoneNumberId:string};
type Proof={scope:Scope;templates:Array<{id:string;name:string;language:string;componentDigest:string}>;digest:string};
type ProofReader=(graph:GraphDraft)=>Promise<Proof>;
const exact=(x:Row,keys:string[])=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(x)&&!['__proto__','constructor','prototype','source'].includes(x);
const version=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<MAX_VERSION;
const providerId=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{0,39}$/.test(x);
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const canonical=(x:any):string=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const hash=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex');
const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message);};
const actor=(a:Row|undefined)=>a?.status==='active'&&['owner','super_admin'].includes(a.role);
const stamp=()=>FieldValue.serverTimestamp();
function draft(input:unknown,graphId:string):GraphDraft{
 if(!validateGraphDraft(input,'owner').ok||!(input as GraphDraft).template||(input as GraphDraft).id!==graphId||canonical(input).length>48000)throw new HttpsError('invalid-argument','Check the bounded workflow draft.');
 return JSON.parse(canonical(input)) as GraphDraft;
}
function proofValid(p:Proof){
 return !!p&&providerId(p.scope?.accountId)&&providerId(p.scope?.phoneNumberId)&&Array.isArray(p.templates)&&p.templates.length>0&&p.templates.length<=8&&p.templates.every(t=>providerId(t.id)&&typeof t.name==='string'&&typeof t.language==='string'&&hex(t.componentDigest))&&p.digest===hash({scope:p.scope,templates:p.templates});
}
function state(h:Row|undefined){return {revision:h?.revision??0,publicationVersion:h?.publicationVersion??0,epoch:h?.epoch??0,state:h?.state??'draft',draft:h?.draft??null,publishedDraftDigest:h?.publishedDraftDigest??null,executionEnabled:false,customerEnrollmentEnabled:false};}
function validHead(h:Row|undefined,graphId:string){
 return !h||h.schema===1&&h.graphId===graphId&&version(h.revision)&&version(h.publicationVersion)&&version(h.epoch)&&h.revision>0&&['draft','published_configuration','paused'].includes(h.state)&&h.executionEnabled===false&&hash(draft(h.draft,graphId))===h.draftDigest;
}
/** Server-only exact current WABA GET reader. Client cannot select scope or
 * provide template verification. No pagination guess, no provider mutations. */
export function graphProofReader(scope:Scope,token:string,fetcher:typeof fetch=fetch):ProofReader{
 return async graph=>{
  if(!providerId(scope.accountId)||!providerId(scope.phoneNumberId)||!token)fail('Configured WhatsApp account needs review.');
  const asks=new Map<string,{id:string;name:string;language:string;bodyCount?:number}>();
  const t=graph.template!;asks.set(t.id+'|'+t.language,{id:t.id,name:t.name,language:t.language});
  for(const n of graph.nodes)if(n.kind==='send_template'){
   const c=n.config,k=c.templateId+'|'+c.language,old=asks.get(k);
   if(old&&(old.name!==c.templateName||old.bodyCount!==undefined&&old.bodyCount!==c.bodyVariableCount))fail('Conflicting template references.');
   asks.set(k,{id:c.templateId,name:c.templateName,language:c.language,bodyCount:c.bodyVariableCount});
  }
  if(asks.size>8)fail('Review at most eight distinct templates per graph.');
  const templates:Proof['templates']=[];
  for(const a of asks.values()){
   const url=new URL('https://graph.facebook.com/v27.0/'+scope.accountId+'/message_templates');
   url.searchParams.set('name',a.name);url.searchParams.set('fields','id,name,status,language,components');url.searchParams.set('limit','100');
   let result:Row;
   try{
    const response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok||!response.body)throw Error('bad response');
    const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
    try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>192000){await reader.cancel();throw Error('response too large');}chunks.push(r.value);}}finally{reader.releaseLock();}
    result=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   }catch{ return fail('Could not verify current approved template metadata.'); }
   if(!Array.isArray(result.data)||result.data.length>100||result.paging?.next)fail('Template catalogue is incomplete; review cannot continue.');
   const rows=result.data.filter((r:Row)=>String(r?.id)===a.id&&r?.name===a.name&&r?.language===a.language);
   if(rows.length!==1||rows[0].status!=='APPROVED'||!Array.isArray(rows[0].components)||rows[0].components.length>16)fail('Exact approved template is unavailable.');
   const components=rows[0].components,project=projectWorkflowTemplateButtons(rows[0].status,components);
   if(project.buttonMetadataState==='unavailable')fail('Template button metadata is unavailable.');
   if(a.id===t.id&&a.language===t.language&&canonical(project.workflowButtons)!==canonical(t.buttons))fail('Template buttons changed; reload the catalogue.');
   if(a.bodyCount!==undefined){
    const bodies=components.filter((x:Row)=>x?.type==='BODY');
    if(bodies.length!==1||typeof bodies[0].text!=='string')fail('Template body requires review.');
    const found=Array.from((bodies[0].text as string).matchAll(/\{\{\s*(\d+)\s*\}\}/g),m=>Number(m[1])),unique=[...new Set(found)].sort((a,b)=>a-b);
    if(/[{}]/.test(bodies[0].text.replace(/\{\{\s*\d+\s*\}\}/g,''))||unique.length!==a.bodyCount||unique.some((v,i)=>v!==i+1))fail('Template variables changed or are unsupported.');
   }
   templates.push({id:a.id,name:a.name,language:a.language,componentDigest:hash(components)});
  }
  templates.sort((a,b)=>(a.id+'|'+a.language).localeCompare(b.id+'|'+b.language));
  const p={scope:{...scope},templates};return {...p,digest:hash(p)};
 };
}
/** Testable transaction boundary. The callable alone supplies the trusted
 * provider reader. All effects limited to private configuration metadata. */
export async function manageGraphConfiguration(db:Firestore,uid:string,input:Row,readProof:ProofReader,clock:()=>number=Date.now){
 if(typeof uid!=='string'||!uid||uid.length>128||uid.includes('/'))throw new HttpsError('unauthenticated','Sign in first.');
 const operation=input?.action,graphId=input?.graphId;
 const user=db.doc('users/'+uid);
 if(operation==='list'){
  if(!exact(input,['action']))throw new HttpsError('invalid-argument','Invalid graph list request.');
  return db.runTransaction(async tx=>{const a=await tx.get(user);if(!actor(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');const rows=await tx.get(db.collection(ROOT).orderBy('updatedAt','desc').limit(51));return {configurations:rows.docs.slice(0,50).filter(x=>validHead(x.data(),x.id)).map(x=>({graphId:x.id,name:x.data().draft.name,revision:x.data().revision,state:x.data().state,publicationVersion:x.data().publicationVersion})),hasMore:rows.size>50,executionEnabled:false};});
 }
 if(!id(graphId)||!['status','save','review','publish','pause'].includes(operation))throw new HttpsError('invalid-argument','Choose a graph configuration action.');
 const head=db.doc(ROOT+'/'+graphId);
 if(!actor((await user.get()).data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');
 const keys=operation==='status'?['action','graphId']:['action','graphId','requestId','expectedRevision',...(operation==='save'?['draft']:operation==='publish'?['reviewToken','confirmed']:[])];
 if(!exact(input,keys)||operation!=='status'&&(!id(input.requestId)||!version(input.expectedRevision)))throw new HttpsError('invalid-argument','Invalid graph configuration request.');
 if(operation==='status')return db.runTransaction(async tx=>{const [u,h]=await Promise.all([tx.get(user),tx.get(head)]);if(!actor(u.data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');if(!validHead(h.data(),graphId))return fail('Stored configuration requires review.');return state(h.data());});
 const desired=operation==='save'?draft(input.draft,graphId):null;
 if(operation==='publish'&&(!hex(input.reviewToken)||input.confirmed!==true))throw new HttpsError('invalid-argument','Explicit configuration publication review required.');
 const bodyHash=hash({...input,...(desired?{draft:desired}:{})}),receipt=db.doc(RECEIPTS+'/'+hash([uid,graphId,input.requestId]));
 const replay=async()=>db.runTransaction(async tx=>{const [a,r]=await Promise.all([tx.get(user),tx.get(receipt)]);if(!actor(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');if(r.exists){if(r.data()?.bodyHash!==bodyHash)return fail('Request already used for different configuration.');return {...r.data()!.result,replayed:true};}return null;});
 const prior=await replay();if(prior)return prior;
 let proof:Proof|null=null,proofGraphDigest:string|null=null;
 if(operation==='review'||operation==='publish'){
  const initial=(await head.get()).data();
  if(!initial||!validHead(initial,graphId)||initial.revision!==input.expectedRevision||initial.state==='published_configuration')return fail('Refresh or pause the exact published configuration before review.');
  proofGraphDigest=initial.draftDigest;proof=await readProof(initial.draft);
  if(!proofValid(proof))return fail('Approved template evidence requires review.');
 }
 const now=clock(),token=randomBytes(32).toString('hex');
 if(!Number.isSafeInteger(now)||now<=0)return fail('Invalid review time.');
 return db.runTransaction(async tx=>{
  const [a,h,r]=await Promise.all([tx.get(user),tx.get(head),tx.get(receipt)]),old=h.data();
  if(!actor(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');
  if(r.exists){if(r.data()?.bodyHash!==bodyHash)return fail('Request already used for different configuration.');return {...r.data()!.result,replayed:true};}
  if(!validHead(old,graphId)||(old?.revision??0)!==input.expectedRevision)return fail('Configuration changed. Refresh before continuing.');
  const rev=input.expectedRevision+1;
  if(!version(rev))return fail('Configuration review limit reached.');
  let result:Row;
  if(operation==='save'){
   if(old?.state==='published_configuration')return fail('Pause before editing the published configuration.');
   const next={schema:1,graphId,revision:rev,publicationVersion:old?.publicationVersion??0,epoch:old?.epoch??0,state:old?.state??'draft',draft:desired!,draftDigest:hash(desired),publishedDraftDigest:old?.publishedDraftDigest??null,executionEnabled:false,updatedBy:uid,updatedAt:stamp()};
   tx.set(head,next);result=state(next);
  }else if(operation==='review'){
   if(!old||old.draftDigest!==proofGraphDigest||!proof)return fail('Draft changed during template verification.');
   const review=db.doc(REVIEWS+'/'+hash(token));
   tx.create(review,{schema:1,graphId,uid,revision:old.revision,draftDigest:old.draftDigest,proof,expiresAtMs:now+TTL,createdAt:stamp()});
   result={...state(old),reviewToken:token,expiresAtMs:now+TTL,approvedTemplateCount:proof.templates.length};
  }else if(operation==='publish'){
   const review=db.doc(REVIEWS+'/'+hash(input.reviewToken)),reviewed=(await tx.get(review)).data();
   if(!old||!proof||old.state==='published_configuration'||old.draftDigest!==proofGraphDigest||!reviewed||reviewed.uid!==uid||reviewed.graphId!==graphId||reviewed.revision!==old.revision||reviewed.draftDigest!==old.draftDigest||reviewed.proof?.digest!==proof.digest||reviewed.expiresAtMs<now||reviewed.usedAtMs)return fail('Review expired, changed or already applied.');
   const publicationVersion=old.publicationVersion+1,epoch=old.epoch+1;
   if(!version(publicationVersion)||!version(epoch))return fail('Publication review limit reached.');
   const immutable=head.collection('versions').doc(String(publicationVersion));
   tx.create(immutable,{schema:1,graphId,publicationVersion,epoch,draft:old.draft,draftDigest:old.draftDigest,proof,publishedBy:uid,publishedAt:stamp(),executionEnabled:false});
   tx.update(review,{usedAtMs:now});
   const next={...old,revision:rev,publicationVersion,epoch,state:'published_configuration',publishedDraftDigest:old.draftDigest,updatedBy:uid,updatedAt:stamp()};
   tx.set(head,next);result=state(next);
  }else{
   if(!old||old.state!=='published_configuration'||!version(old.epoch+1))return fail('No exact published configuration to pause.');
   const next={...old,revision:rev,epoch:old.epoch+1,state:'paused',updatedBy:uid,updatedAt:stamp()};
   tx.set(head,next);result=state(next);
  }
  tx.create(receipt,{schema:1,uid,graphId,bodyHash,result,createdAt:stamp()});
  return {...result,replayed:false};
 });
}
export const manageWhatsAppGraphConfigurations=onCall({region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[ACCESS_TOKEN,PHONE_NUMBER_ID]},async request=>{
 if(!request.auth?.uid)throw new HttpsError('unauthenticated','Sign in first.');
 return manageGraphConfiguration(getFirestore(),request.auth.uid,request.data,async graph=>graphProofReader({accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:PHONE_NUMBER_ID.value().trim()},ACCESS_TOKEN.value())(graph));
});
