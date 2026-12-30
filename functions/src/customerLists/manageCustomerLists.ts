/** Saved dynamic customer list definitions, not copied CRM identities.
 * Only current Owner/Super Admin profiles can use this protected callable. */
import {createHash} from 'node:crypto';
import {getFirestore,type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {readBroadcastResultRows,RESULT_GROUPS} from '../whatsapp/exhibitionBroadcastResultRows.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const clean=(v:unknown,max=150)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
const owner=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const pageSize=25,scanCap=5000,definitionCap=100;
const stageOptions=['new','contacted','follow_up','converted','lost'];
const customerStatuses=['all','active','inactive'];
const segments=['all','store','exhibition','online','b2b'];
type Group=keyof typeof RESULT_GROUPS;
type Filter={kind:'broadcast';campaignId:'latest'|string;group:Group;deliveryState?:string;reason?:string}|{kind:'customers';status:string;channel:string;exhibitionId?:string}|{kind:'leads';stage:string};
const failureKeys=['undeliverable','marketing_limit','marketing_optout','marketing_experiment','business_block','billing','rate_limit','temporary','template','media','authorization','window','invalid_number','no_account','other'];
function filterOf(raw:any):Filter|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 if(raw.kind==='broadcast'&&Object.keys(raw).every(k=>['kind','campaignId','group','deliveryState','reason'].includes(k))&&(raw.campaignId==='latest'||hex(raw.campaignId))&&typeof raw.group==='string'&&Object.hasOwn(RESULT_GROUPS,raw.group)){
  const group=raw.group as Group;if(raw.deliveryState!==undefined&&(typeof raw.deliveryState!=='string'||!(RESULT_GROUPS[group] as readonly string[]).includes(raw.deliveryState)))return null;
  if(raw.reason!==undefined&&(group!=='failed'||!failureKeys.includes(raw.reason)))return null;
  return {kind:'broadcast',campaignId:raw.campaignId,group,...(raw.deliveryState?{deliveryState:raw.deliveryState}:{}),...(raw.reason?{reason:raw.reason}:{})};
 }
 if(raw.kind==='customers'&&Object.keys(raw).every(k=>['kind','status','channel','exhibitionId'].includes(k))&&customerStatuses.includes(raw.status)&&segments.includes(raw.channel)&&(raw.exhibitionId===undefined||id(raw.exhibitionId)))return {kind:'customers',status:raw.status,channel:raw.channel,...(raw.exhibitionId?{exhibitionId:raw.exhibitionId}:{})};
 if(raw.kind==='leads'&&Object.keys(raw).every(k=>['kind','stage'].includes(k))&&stageOptions.includes(raw.stage))return {kind:'leads',stage:raw.stage};
 return null;
}
const campaignChoices=(docs:DocumentSnapshot[])=>docs.filter(d=>hex(d.id)&&['approved','stopped'].includes(d.get('state'))).map(d=>({id:d.id,name:clean(d.get('templateName')),createdAt:Number(d.get('createdAt')??0),count:Number(d.get('count')??0)}));
const defCollection='customerListDefinitions';
async function readMenu(db:Firestore,uid:string,claim:string){
 return db.runTransaction(async tx=>{
  const [actor,defs,campaigns,events]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.collection(defCollection).limit(definitionCap+1)),tx.get(db.collection('whatsappBroadcastCampaigns').orderBy('createdAt','desc').limit(100)),tx.get(db.collection('exhibitionEvents').limit(51))]);
  if(!owner(actor.data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');
  if(defs.size>definitionCap||events.size>50)throw new HttpsError('resource-exhausted','List workspace needs bounded review.');
  const saved=defs.docs.map(d=>({id:d.id,name:clean(d.get('name'),60),filter:filterOf(d.get('filter')),createdAt:Number(d.get('createdAt')??0)}));
  if(saved.some(d=>!hex(d.id)||!d.name||!d.filter))throw new HttpsError('failed-precondition','A saved definition requires review.');
  return {saved:saved.sort((a,b)=>a.name.localeCompare(b.name)),campaigns:campaignChoices(campaigns.docs),campaignsLimited:campaigns.size===100,exhibitions:events.docs.map(d=>({id:d.id,name:clean(d.get('eventName')),startDate:clean(d.get('startDate'),10),endDate:clean(d.get('endDate'),10)}))};
 },{readOnly:true});
}
async function saveDefinition(db:Firestore,uid:string,claim:string,name:unknown,raw:unknown){
 const label=clean(name,61),filter=filterOf(raw);
 if(!filter||typeof name!=='string'||label!==name.trim()||label.length<2||label.length>60)throw new HttpsError('invalid-argument','Enter a list name and valid filters.');
 const key=hash(label.toLocaleLowerCase('en-IN')),ref=db.doc(defCollection+'/'+key);
 return db.runTransaction(async tx=>{
  const [actor,prior,all]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(db.collection(defCollection).limit(definitionCap+1))]);
  if(!owner(actor.data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');
  if(filter.kind==='broadcast'&&filter.campaignId!=='latest'){const c=await tx.get(db.doc('whatsappBroadcastCampaigns/'+filter.campaignId));if(!c.exists||!['approved','stopped'].includes(c.get('state')))throw new HttpsError('failed-precondition','Selected broadcast unavailable.');}
  if(filter.kind==='customers'&&filter.exhibitionId){const e=await tx.get(db.doc('exhibitionEvents/'+filter.exhibitionId));if(!e.exists)throw new HttpsError('failed-precondition','Selected exhibition unavailable.');}
  if(prior.exists){const stored=filterOf(prior.get('filter'));if(!stored||JSON.stringify(stored)!==JSON.stringify(filter))throw new HttpsError('already-exists','Choose a different list name.');return {id:key,state:'saved',duplicate:true};}
  if(all.size>=definitionCap)throw new HttpsError('resource-exhausted','Saved list limit reached.');
  tx.create(ref,{name:label,filter,createdBy:uid,createdAt:Date.now()});return {id:key,state:'saved',duplicate:false};
 });
}
const cleanMobile=(v:unknown)=>{if(typeof v!=='string'||!/^[+0-9 ()-]+$/.test(v.trim()))return '';const n=v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,'');return /^[6-9]\d{9}$/.test(n)?n:'';};
async function readDirectory(db:Firestore,uid:string,claim:string,filter:Extract<Filter,{kind:'customers'|'leads'}>,page:number,previous?:string){
 return db.runTransaction(async tx=>{
  const base=db.collection(filter.kind==='customers'?'customers':'leads');
  const q=filter.kind==='leads'?base.where('stage','==',filter.stage):filter.status==='all'?base:base.where('status','==',filter.status);
  const [actor,docs]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(q.limit(scanCap+1))]);
  if(!owner(actor.data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');
  if(docs.size>scanCap)throw new HttpsError('resource-exhausted','This list is too large. Choose a narrower filter.');
  if(filter.kind==='customers'&&filter.exhibitionId&&!((await tx.get(db.doc('exhibitionEvents/'+filter.exhibitionId))).exists))throw new HttpsError('failed-precondition','Selected exhibition unavailable.');
  const selected=docs.docs.filter(d=>filter.kind==='leads'||(filter.channel==='all'||clean(d.get('crmSegmentChannel')).toLowerCase()===filter.channel)&&(!filter.exhibitionId||d.get('acquisitionEventId')===filter.exhibitionId));
  const rows=selected.map(d=>{const a=cleanMobile(d.get('mobile')),b=cleanMobile(d.get('mobileNormalized'));return {id:d.id,name:clean(d.get('name')),mobile:a&&(!b||a===b)?a:null,status:clean(d.get(filter.kind==='leads'?'stage':'status'))||'unclassified',detail:clean(d.get(filter.kind==='leads'?'source':'crmSegmentChannel'))||'Unclassified'};}).sort((a,b)=>a.id.localeCompare(b.id));
  const revision=hash(JSON.stringify(rows));const total=rows.length;
  if(previous&&previous!==revision||page>Math.max(1,Math.ceil(total/pageSize)))return {state:'changed',revision,page,pageSize,total,rows:[]};
  return {state:'ready',revision,page,pageSize,total,rows:rows.slice((page-1)*pageSize,page*pageSize)};
 },{readOnly:true});
}
export const manageCustomerLists=onCall({region:'asia-south1',timeoutSeconds:120,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore(),claim=String(request.auth?.token?.role??''),requireOwner=async()=>{if(!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');};await requireOwner();
 const i=request.data??{};
 if(i.action==='menu'){const result=await readMenu(db,uid,claim);await requireOwner();return result;}
 if(i.action==='save')return saveDefinition(db,uid,claim,i.name,i.filter);
 if(i.action!=='rows')throw new HttpsError('invalid-argument','Select a list.');
 const filter=filterOf(i.filter),page=Number(i.page);
 if(!filter||!Number.isSafeInteger(i.page)||page<1||page>Math.ceil(scanCap/pageSize)||i.revision!==undefined&&!hex(i.revision))throw new HttpsError('invalid-argument','Select valid list filters.');
 if(filter.kind==='broadcast'){
  let campaignId=filter.campaignId;
  if(campaignId==='latest'){const menu=await readMenu(db,uid,claim);const latest=menu.campaigns[0]?.id;if(!latest)return {state:'empty',rows:[],total:0,page:1,pageSize};campaignId=latest;}
  // A moving "latest" list cannot page across a different campaign.
  if(i.campaignId!==undefined&&i.campaignId!==campaignId)return {state:'changed',rows:[],total:0,page:1,pageSize};
  const res=await readBroadcastResultRows(db,uid,claim,{campaignId,group:filter.group,page,reason:filter.reason,deliveryState:filter.deliveryState,revision:i.revision});await requireOwner();return res;
 }
 const res=await readDirectory(db,uid,claim,filter,page,i.revision);await requireOwner();return res;
});
