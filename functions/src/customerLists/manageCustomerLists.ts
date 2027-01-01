import {customerCrmSegment} from './customerCrmSegment.js';
/** Saved dynamic customer list definitions, not copied CRM identities.
 * Only current Owner/Super Admin profiles can use this protected callable. */
import {createHash} from 'node:crypto';
import {getFirestore,type Firestore,type DocumentSnapshot,type Transaction} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {readBroadcastResultRows,RESULT_GROUPS,recordedBroadcastResultRevision,selectBroadcastResultRecords,broadcastFailureCategory,validateRecordedBroadcastRows} from '../whatsapp/exhibitionBroadcastResultRows.js';
import {BROADCAST_MAX_RECIPIENTS,type RecipientRecord} from '../whatsapp/exhibitionBroadcastModel.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const clean=(v:unknown,max=150)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
const owner=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const pageSize=25,scanCap=5000,definitionCap=100,allDeliveriesCampaignCap=100;
const ALL_DELIVERED='all_delivered';
const stageOptions=['new','contacted','follow_up','converted','lost'];
const customerStatuses=['all','active','inactive'];
const segments=['all','store','exhibition','online','b2b'];
type Group=keyof typeof RESULT_GROUPS;
type Filter={kind:'broadcast';campaignId:'latest'|string;group:Group;deliveryState?:string;reason?:string}|{kind:'customers';status:string;channel:string;exhibitionId?:string;excludeBroadcastDate?:string}|{kind:'leads';stage:string};
const istDay=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&v>='2020-01-01'&&v<='2099-12-31'&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const failureKeys=['undeliverable','marketing_limit','marketing_optout','marketing_experiment','business_block','billing','rate_limit','temporary','template','media','authorization','window','invalid_number','no_account','other'];
function filterOf(raw:any):Filter|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 if(raw.kind==='broadcast'&&Object.keys(raw).every(k=>['kind','campaignId','group','deliveryState','reason'].includes(k))&&(raw.campaignId==='latest'||raw.campaignId===ALL_DELIVERED||hex(raw.campaignId))&&typeof raw.group==='string'&&Object.hasOwn(RESULT_GROUPS,raw.group)){
  const group=raw.group as Group;if(raw.campaignId===ALL_DELIVERED&&(group!=='delivered'||raw.deliveryState!==undefined||raw.reason!==undefined))return null;if(raw.deliveryState!==undefined&&(typeof raw.deliveryState!=='string'||!(RESULT_GROUPS[group] as readonly string[]).includes(raw.deliveryState)))return null;
  if(raw.reason!==undefined&&(group!=='failed'||!failureKeys.includes(raw.reason)))return null;
  return {kind:'broadcast',campaignId:raw.campaignId,group,...(raw.deliveryState?{deliveryState:raw.deliveryState}:{}),...(raw.reason?{reason:raw.reason}:{})};
 }
 if(raw.kind==='customers'&&Object.keys(raw).every(k=>['kind','status','channel','exhibitionId','excludeBroadcastDate'].includes(k))&&customerStatuses.includes(raw.status)&&segments.includes(raw.channel)&&(raw.exhibitionId===undefined||id(raw.exhibitionId))&&(raw.excludeBroadcastDate===undefined||istDay(raw.excludeBroadcastDate)))return {kind:'customers',status:raw.status,channel:raw.channel,...(raw.exhibitionId?{exhibitionId:raw.exhibitionId}:{}),...(raw.excludeBroadcastDate?{excludeBroadcastDate:raw.excludeBroadcastDate}:{})};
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
  if(filter.kind==='broadcast'&&filter.campaignId!=='latest'&&filter.campaignId!==ALL_DELIVERED){const c=await tx.get(db.doc('whatsappBroadcastCampaigns/'+filter.campaignId));if(!c.exists||!['approved','stopped'].includes(c.get('state')))throw new HttpsError('failed-precondition','Selected broadcast unavailable.');}
  if(filter.kind==='customers'&&filter.exhibitionId){const e=await tx.get(db.doc('exhibitionEvents/'+filter.exhibitionId));if(!e.exists)throw new HttpsError('failed-precondition','Selected exhibition unavailable.');}
  if(prior.exists){const stored=filterOf(prior.get('filter'));if(!stored||JSON.stringify(stored)!==JSON.stringify(filter))throw new HttpsError('already-exists','Choose a different list name.');return {id:key,state:'saved',duplicate:true};}
  if(all.size>=definitionCap)throw new HttpsError('resource-exhausted','Saved list limit reached.');
  tx.create(ref,{name:label,filter,createdBy:uid,createdAt:Date.now()});return {id:key,state:'saved',duplicate:false};
 });
}
const cleanMobile=(v:unknown)=>{if(typeof v!=='string'||!/^[+0-9 ()-]+$/.test(v.trim()))return '';const n=v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,'');return /^[6-9]\d{9}$/.test(n)?n:'';};
/** Aggregate recorded successful deliveries only, across all complete campaigns.
 * This is a live read-only list, not a membership grant or send audience. */
async function readAllDeliveredList(db:Firestore,uid:string,claim:string,page:number,previous?:string){
 return db.runTransaction(async tx=>{
  const [actor,heads]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.collection('whatsappBroadcastCampaigns').where('state','in',['approved','stopped']).limit(allDeliveriesCampaignCap+1))]);
  if(!owner(actor.data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');
  if(heads.size>allDeliveriesCampaignCap)throw new HttpsError('resource-exhausted','Too many campaigns for a complete combined list.');
  const campaigns=heads.docs.sort((a,b)=>a.id.localeCompare(b.id));
  let totalRecorded=0;for(const h of campaigns){const n=h.get('count');if(!hex(h.id)||!Number.isSafeInteger(n)||n<0||n>BROADCAST_MAX_RECIPIENTS)throw new HttpsError('failed-precondition','Complete recorded campaign results unavailable.');totalRecorded+=n;}
  if(totalRecorded>scanCap)throw new HttpsError('resource-exhausted','Too many recorded recipients for a complete combined list.');
  type History={mobile:string;customerIds:Set<string>;campaignIds:Set<string>;read:boolean;lastAt:number};
  const contacts=new Map<string,History>(),revisions:string[][]=[];
  for(let offset=0;offset<campaigns.length;offset+=10){
   const batch=campaigns.slice(offset,offset+10),results=await Promise.all(batch.map(h=>tx.get(h.ref.collection('recipients').limit(Number(h.get('count'))+1))));
   for(let j=0;j<batch.length;j++){const h=batch[j],result=results[j];if(result.size!==h.get('count'))throw new HttpsError('failed-precondition','Complete recorded campaign results unavailable.');
    const rows=result.docs.map(d=>d.data() as RecipientRecord);const delivered=selectBroadcastResultRecords(rows,'delivered');revisions.push([h.id,recordedBroadcastResultRevision(rows)]);
    for(const r of delivered){let a=contacts.get(r.mobile);if(!a){a={mobile:r.mobile,customerIds:new Set(),campaignIds:new Set(),read:false,lastAt:0};contacts.set(r.mobile,a);}a.customerIds.add(r.customerId);a.campaignIds.add(h.id);a.read ||= r.state==='read';if(Number.isSafeInteger(r.providerStatusAt))a.lastAt=Math.max(a.lastAt,r.providerStatusAt!);}
   }
  }
  const all=[...contacts.values()].sort((a,b)=>b.lastAt-a.lastAt||a.mobile.localeCompare(b.mobile)),revision=hash(JSON.stringify(['all-delivered-live-v1',revisions,all.map(a=>[a.mobile,[...a.customerIds].sort(),[...a.campaignIds].sort(),a.read,a.lastAt])])),total=all.length;
  const base={revision,page,pageSize,total};if(previous&&previous!==revision||page>Math.max(1,Math.ceil(total/pageSize)))return {...base,state:'changed' as const,rows:[]};
  const slice=all.slice((page-1)*pageSize,page*pageSize);
  // Do not expose a historical number or name when ownership is ambiguous.
  const ids=[...new Set(slice.flatMap(a=>[...a.customerIds]))],profiles=ids.length?await tx.getAll(...ids.map(v=>db.doc('customers/'+v))):[],byId=new Map(profiles.map(d=>[d.id,d]));
  const rows=await Promise.all(slice.map(async a=>{
   const matches=[...a.customerIds].map(v=>byId.get(v)).filter(d=>d?.exists&&cleanMobile(d.get('mobile'))===a.mobile&&(d.get('mobileNormalized')===undefined||d.get('mobileNormalized')===null||d.get('mobileNormalized')===''||cleanMobile(d.get('mobileNormalized'))===a.mobile));
   const variants=[a.mobile,'91'+a.mobile,'+91'+a.mobile,'0'+a.mobile],owners=new Set<string>();
   const collisions=await Promise.all(['mobile','mobileNormalized','alternateMobile'].map(f=>tx.get(db.collection('customers').where(f,'in',variants).limit(3))));
   for(const q of collisions)for(const d of q.docs)owners.add(d.id);
   const matched=a.customerIds.size===1&&matches.length===1&&owners.size===1&&owners.has(matches[0]!.id)?matches[0]:undefined;
   return {id:hash('all-delivered:'+a.mobile),name:matched?clean(matched.get('name')):'',mobile:matched?a.mobile:null,mobileSuffix:a.mobile.slice(-4),identityMatched:!!matched,detail:a.campaignIds.size+' successful campaign'+(a.campaignIds.size===1?'':'s'),state:a.read?'read':'delivered',providerStatusAt:a.lastAt||null};
  }));
  return {...base,state:'ready' as const,rows};
 },{readOnly:true});
}
/** Remove all identities already included in approved/stopped campaigns created on an IST calendar date.
 * Queued, failed, held and uncertain rows are excluded as well as successful deliveries.
 * Unknown/incomplete campaign snapshots fail closed instead of inventing an unsent audience. */
async function priorDayCampaignMembers(db:Firestore,tx:Transaction,day:string){
 const start=Date.parse(day+'T00:00:00+05:30'),end=start+86400000;
 const heads=await tx.get(db.collection('whatsappBroadcastCampaigns').where('createdAt','>=',start).where('createdAt','<',end).limit(allDeliveriesCampaignCap+1));
 if(heads.size>allDeliveriesCampaignCap)throw new HttpsError('resource-exhausted','Too many campaigns to compute a complete exclusion.');
 const included=heads.docs.filter(h=>['approved','stopped'].includes(h.get('state'))).sort((a,b)=>a.id.localeCompare(b.id)),customerIds=new Set<string>(),mobiles=new Set<string>();
 let total=0;
 for(const h of included){const n=h.get('count');if(!hex(h.id)||!Number.isSafeInteger(n)||n<0||n>BROADCAST_MAX_RECIPIENTS)throw new HttpsError('failed-precondition','Complete recorded campaign results unavailable.');total+=n;}
 if(total>scanCap)throw new HttpsError('resource-exhausted','Too many campaign recipients to compute a complete exclusion.');
 for(let offset=0;offset<included.length;offset+=10){const batch=included.slice(offset,offset+10),results=await Promise.all(batch.map(h=>tx.get(h.ref.collection('recipients').limit(Number(h.get('count'))+1))));
  for(let j=0;j<batch.length;j++){const h=batch[j],q=results[j];if(q.size!==h.get('count'))throw new HttpsError('failed-precondition','Complete recorded campaign results unavailable.');
   const rows=q.docs.map(d=>d.data() as RecipientRecord);validateRecordedBroadcastRows(rows);
   for(const r of rows){customerIds.add(r.customerId);mobiles.add(r.mobile);}
  }
 }
 return {customerIds,mobiles};
}
/** The same directory selection powers rows and the private draft resolver. */
async function selectDirectory(db:Firestore,tx:Transaction,filter:Extract<Filter,{kind:'customers'|'leads'}>){
 const base=db.collection(filter.kind==='customers'?'customers':'leads');
 const q=filter.kind==='leads'?base.where('stage','==',filter.stage):filter.status==='all'?base:base.where('status','==',filter.status);
 const docs=await tx.get(q.limit(scanCap+1));
 if(docs.size>scanCap)throw new HttpsError('resource-exhausted','This list is too large. Choose a narrower filter.');
 if(filter.kind==='customers'&&filter.exhibitionId&&!((await tx.get(db.doc('exhibitionEvents/'+filter.exhibitionId))).exists))throw new HttpsError('failed-precondition','Selected exhibition unavailable.');
 const excluded=filter.kind==='customers'&&filter.excludeBroadcastDate?await priorDayCampaignMembers(db,tx,filter.excludeBroadcastDate):null;
 const selected=docs.docs.filter(d=>filter.kind==='leads'||(filter.channel==='all'||clean(d.get('crmSegmentChannel')).toLowerCase()===filter.channel)&&(!filter.exhibitionId||d.get('acquisitionEventId')===filter.exhibitionId)&&(!excluded||!excluded.customerIds.has(d.id)&&!['mobile','mobileNormalized','alternateMobile'].some(field=>excluded.mobiles.has(cleanMobile(d.get(field))))));
 const rows=selected.map(d=>{const a=cleanMobile(d.get('mobile')),b=cleanMobile(d.get('mobileNormalized'));return {id:d.id,name:clean(d.get('name')),mobile:a&&(!b||a===b)?a:null,status:clean(d.get(filter.kind==='leads'?'stage':'status'))||'unclassified',detail:clean(d.get(filter.kind==='leads'?'source':'crmSegmentChannel'))||'Unclassified'};}).sort((a,b)=>a.id.localeCompare(b.id));
 return {selected,rows,revision:hash(JSON.stringify(rows))};
}
async function readDirectory(db:Firestore,uid:string,claim:string,filter:Extract<Filter,{kind:'customers'|'leads'}>,page:number,previous?:string){
 return db.runTransaction(async tx=>{
  if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');
  const {rows,revision}=await selectDirectory(db,tx,filter),total=rows.length;
  if(previous&&previous!==revision||page>Math.max(1,Math.ceil(total/pageSize)))return {state:'changed',revision,page,pageSize,total,rows:[]};
  return {state:'ready',revision,page,pageSize,total,rows:rows.slice((page-1)*pageSize,page*pageSize)};
 },{readOnly:true});
}
type Candidate={customerId:string;mobile:string|null;sourceId:string;sourceHeld:boolean};
const currentRevision=(d:DocumentSnapshot)=>d.updateTime?hash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
/** Shared private audience resolver for a future exact seal/stage/send path.
 * It returns IDs/phones only to server callers. No permission is inferred
 * from status, prior delivery or list membership; no marketing/write action. */
export async function resolveListBroadcastAudience(db:Firestore,tx:Transaction,uid:string,claim:string,raw:unknown,expectedRevision:unknown,expectedCampaign?:unknown){
 const filter=filterOf(raw);
 if(!filter||!hex(expectedRevision)||expectedCampaign!==undefined&&!hex(expectedCampaign))throw new HttpsError('invalid-argument','Refresh the list before creating a broadcast.');
 if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');
 let candidates:Candidate[]=[],revision:string,campaignId:string|undefined;
 if(filter.kind==='broadcast'){
  if(filter.campaignId===ALL_DELIVERED)throw new HttpsError('failed-precondition','Combined delivery history is a read-only list, not a send audience.');
  campaignId=filter.campaignId;
  if(campaignId==='latest'){
   const offers=await tx.get(db.collection('whatsappBroadcastCampaigns').orderBy('createdAt','desc').limit(100));
   campaignId=campaignChoices(offers.docs)[0]?.id;
  }
  if(!campaignId||campaignId!==expectedCampaign)throw new HttpsError('failed-precondition','Selected broadcast changed. Refresh the list.');
  const ref=db.doc('whatsappBroadcastCampaigns/'+campaignId);
  const [head,docs]=await Promise.all([tx.get(ref),tx.get(ref.collection('recipients').limit(BROADCAST_MAX_RECIPIENTS+1))]);
  if(!head.exists||!['approved','stopped'].includes(head.get('state'))||docs.size>BROADCAST_MAX_RECIPIENTS||head.get('count')!==docs.size)throw new HttpsError('failed-precondition','Complete recorded campaign results unavailable.');
  const records=docs.docs.map(d=>d.data() as RecipientRecord);
  const subset=selectBroadcastResultRecords(records,filter.group,filter.reason,filter.deliveryState);
  revision=recordedBroadcastResultRevision(records);
  // Failed/pending/held are for review, never automatic retry. Known opt-out,
  // invalid/no-account, uncertain/pending, undeliverable and provider marketing
  // suppression must be held for policy review in any future sender.
  candidates=subset.map(r=>({customerId:r.customerId,mobile:r.mobile,sourceId:r.recipientId,sourceHeld:filter.group==='pending'||filter.group==='held'||filter.group==='failed'&&['marketing_optout','marketing_limit','marketing_experiment','undeliverable','invalid_number','no_account','business_block'].includes(broadcastFailureCategory(r))}));
 }else{
  if(expectedCampaign!==undefined)throw new HttpsError('invalid-argument','Unexpected campaign.');
  const selected=await selectDirectory(db,tx,filter);revision=selected.revision;
  const byId=new Map(selected.selected.map(d=>[d.id,d]));
  candidates=selected.rows.map(r=>({customerId:filter.kind==='customers'?r.id:(id(byId.get(r.id)?.get('customerId'))?byId.get(r.id)!.get('customerId') as string:''),mobile:r.mobile,sourceId:r.id,sourceHeld:filter.kind==='leads'&&filter.stage==='lost'}));
 }
 if(revision!==expectedRevision)throw new HttpsError('failed-precondition','The selected list changed. Refresh and review again.');
 // Scan current identities only, not customer history or full profiles; exact
 // primary and normalized phone, alternate collisions fail closed.
 const directory=await tx.get(db.collection('customers').select('status','mobile','mobileNormalized','alternateMobile').limit(scanCap+1));
 if(directory.size>scanCap)throw new HttpsError('resource-exhausted','Customer identity review requires a narrower verified source.');
 const byId=new Map(directory.docs.map(d=>[d.id,d])),owners=new Map<string,Set<string>>();
 for(const d of directory.docs)for(const field of ['mobile','mobileNormalized','alternateMobile']){
  const n=cleanMobile(d.get(field));if(!n)continue;const ids=owners.get(n)??new Set<string>();ids.add(d.id);owners.set(n,ids);
 }
 const matched=new Map<string,{customerId:string;mobile:string;customerRevision:string;sourceHeld:boolean}>();
 let identityHeld=0,inactiveHeld=0,duplicateRows=0;
 for(const c of candidates){
  const d=byId.get(c.customerId),m=c.mobile;
  const rawNormalized=d?.get('mobileNormalized'),hasNormalized=rawNormalized!==undefined&&rawNormalized!==null&&String(rawNormalized).trim()!=='';
  if(!m||!id(c.customerId)||!d||cleanMobile(d.get('mobile'))!==m||hasNormalized&&cleanMobile(rawNormalized)!==m||owners.get(m)?.size!==1||!owners.get(m)?.has(c.customerId)||!currentRevision(d)){identityHeld++;continue;}
  if(d.get('status')!=='active'){inactiveHeld++;continue;}
  const prior=matched.get(m);if(prior){duplicateRows++;prior.sourceHeld=prior.sourceHeld||c.sourceHeld;continue;}
  matched.set(m,{customerId:c.customerId,mobile:m,customerRevision:currentRevision(d),sourceHeld:c.sourceHeld});
 }
 const identities=[...matched.values()].sort((a,b)=>a.customerId.localeCompare(b.customerId));
 const digest=hash(JSON.stringify(['list-broadcast-review-v1',uid,filter,campaignId??null,revision,identities]));
 return {filter,revision,campaignId,digest,selectedCount:candidates.length,identityHeld,inactiveHeld,duplicateRows,identities,deliveryPolicyHeld:identities.filter(x=>x.sourceHeld).length};
}
/** Exact active Customer Master audience for the customer-wide campaign.
 * Store/Exhibition/Online are exclusive CRM segments; Leads and B2B never
 * become this audience. Reuse the ordinary directory/identity resolver. */
export async function resolveCustomerMasterBroadcastAudience(db:Firestore,tx:Transaction,uid:string,claim:string){
 if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Active Owner required.');
 const f={kind:'customers' as const,status:'all',channel:'all'},selected=await selectDirectory(db,tx,f),a=await resolveListBroadcastAudience(db,tx,uid,claim,f,selected.revision);
 const channels=['store','exhibition','online'] as const,canonical=new Map(selected.selected.map(d=>[d.id,customerCrmSegment(d.data())])),source=selected.rows.filter(r=>channels.some(c=>canonical.get(r.id)===c)),byId=new Map(source.map(r=>[r.id,canonical.get(r.id)! as typeof channels[number]]));
 const identities=a.identities.filter(r=>byId.has(r.customerId)).map(r=>({...r,channel:byId.get(r.customerId)!})).sort((a,b)=>a.customerId.localeCompare(b.customerId));
 if(new Set(identities.map(x=>x.customerId)).size!==identities.length||new Set(identities.map(x=>x.mobile)).size!==identities.length)throw new HttpsError('failed-precondition','Customer Master identity changed.');
 const inactiveHeld=source.filter(r=>r.status==='inactive').length,statusHeld=source.filter(r=>!['active','inactive'].includes(r.status)).length,identityHeld=source.length-inactiveHeld-statusHeld-identities.length;
 if(identityHeld<0)throw new HttpsError('failed-precondition','Exact Customer Master status changed.');
 const sources=channels.map(channel=>({channel,selected:source.filter(r=>canonical.get(r.id)===channel).length}));
 return {identities,selectedCount:source.length,allCustomerSourceCount:selected.rows.length,excludedB2B: selected.rows.length-source.length,identityHeld,inactiveHeld,statusHeld,duplicateRows:0,sources,digest:hash(JSON.stringify(['customer-master-broadcast-v2',uid,a.digest,source.map(r=>[r.id,canonical.get(r.id),r.status]),identities]))};
}
async function reviewListBroadcastAudience(db:Firestore,uid:string,claim:string,i:any){
 const result=await db.runTransaction(tx=>resolveListBroadcastAudience(db,tx,uid,claim,i.filter,i.revision,i.campaignId),{readOnly:true});
 return {state:'review_only' as const,revision:result.revision,...(result.campaignId?{campaignId:result.campaignId}:{}),digest:result.digest,selectedCount:result.selectedCount,matchedCustomers:result.identities.length,identityHeld:result.identityHeld,inactiveHeld:result.inactiveHeld,duplicateRows:result.duplicateRows,deliveryPolicyHeld:result.deliveryPolicyHeld,sendEnabled:false,permissionVerified:false};
}
export const manageCustomerLists=onCall({region:'asia-south1',timeoutSeconds:120,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore(),claim=String(request.auth?.token?.role??''),requireOwner=async()=>{if(!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');};await requireOwner();
 const i=request.data??{};
 if(i.action==='menu'){const result=await readMenu(db,uid,claim);await requireOwner();return result;}
 if(i.action==='save')return saveDefinition(db,uid,claim,i.name,i.filter);
 if(i.action==='reviewBroadcastAudience'){const result=await reviewListBroadcastAudience(db,uid,claim,i);await requireOwner();return result;}
 if(i.action!=='rows')throw new HttpsError('invalid-argument','Select a list.');
 const filter=filterOf(i.filter),page=Number(i.page);
 if(!filter||!Number.isSafeInteger(i.page)||page<1||page>Math.ceil(scanCap/pageSize)||i.revision!==undefined&&!hex(i.revision))throw new HttpsError('invalid-argument','Select valid list filters.');
 if(filter.kind==='broadcast'){
  if(filter.campaignId===ALL_DELIVERED){if(i.campaignId!==undefined)throw new HttpsError('invalid-argument','Unexpected campaign.');const res=await readAllDeliveredList(db,uid,claim,page,i.revision);await requireOwner();return res;}
  let campaignId=filter.campaignId;
  if(campaignId==='latest'){const menu=await readMenu(db,uid,claim);const latest=menu.campaigns[0]?.id;if(!latest)return {state:'empty',rows:[],total:0,page:1,pageSize};campaignId=latest;}
  // A moving "latest" list cannot page across a different campaign.
  if(i.campaignId!==undefined&&i.campaignId!==campaignId)return {state:'changed',rows:[],total:0,page:1,pageSize};
  const res=await readBroadcastResultRows(db,uid,claim,{campaignId,group:filter.group,page,reason:filter.reason,deliveryState:filter.deliveryState,revision:i.revision});await requireOwner();return res;
 }
 const res=await readDirectory(db,uid,claim,filter,page,i.revision);await requireOwner();return res;
});
