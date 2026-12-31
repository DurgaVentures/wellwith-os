import {getFirestore,type Firestore} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const token=defineSecret('META_ADS_READ_TOKEN');
export const META_ACCOUNT='948979444888034';
const ROOT='https://graph.facebook.com/v27.0/';
const LEVELS=['account','campaign','adset','ad'] as const;
type Level=typeof LEVELS[number];
type Input={start:string;end:string;level:Level};
type Row=Record<string,unknown>;
const OWNER=new Set(['owner','super_admin']);
const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message);};
const deny=()=>{throw new HttpsError('permission-denied','Active Owner or Super Admin access required.');};
const obj=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const day=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const decimals=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9]\d{0,15})(\.\d{1,6})?$/.test(v);
const counts=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9]\d{0,14})$/.test(v);
const micros=(v:string)=>BigInt(v.split('.')[0])*1000000n+BigInt((v.split('.')[1]||'').padEnd(6,'0'));
const todayIST=(now:number)=>new Date(now+19800000).toISOString().slice(0,10);
const maxPages=10,maxRows=1000,maxBytes=1_000_000;
function inputOf(v:unknown,now:number):Input{
 if(!obj(v)||Object.keys(v).sort().join(',')!=='end,level,start'||!day(v.start)||!day(v.end)||!LEVELS.includes(v.level as Level)||v.end<v.start||v.end>=todayIST(now)||(Date.parse(v.end)-Date.parse(v.start))/86400000>=31)throw new HttpsError('invalid-argument','Choose a completed date range of at most 31 days.');
 return{start:v.start,end:v.end,level:v.level as Level};
}
function exactStats(row:Row):[bigint,bigint,bigint]{
 if(!decimals(row.spend)||!counts(row.impressions)||!counts(row.clicks))return fail('Meta returned invalid reporting metrics.');
 return[micros(row.spend),BigInt(row.impressions),BigInt(row.clicks)];
}
function cleanName(v:unknown):string|undefined{
 return typeof v==='string'&&v.length>0&&v.length<=120&&!/[\x00-\x1f\x7f-\x9f]|https?:|@|EAA[A-Za-z0-9]|bearer\s|access[_ -]?token|[A-Za-z0-9_-]{40,}/i.test(v)?v:undefined;
}
function cleanRows(rows:unknown[],input:Input,level:Level):Row[]{
 const names=['campaign','adset','ad'],depth=names.indexOf(level),seen=new Set<string>(),parents=new Map<string,string>();
 return rows.map(raw=>{
  if(!obj(raw)||raw.account_id!==META_ACCOUNT||raw.account_currency!=='INR'||!day(raw.date_start)||raw.date_stop!==raw.date_start||raw.date_start<input.start||raw.date_start>input.end)return fail('Meta returned a different account, currency or date.');
  exactStats(raw);
  const row:Row={account_id:META_ACCOUNT,account_currency:'INR',date_start:raw.date_start,date_stop:raw.date_stop,spend:raw.spend,impressions:raw.impressions,clicks:raw.clicks};
  const ids:string[]=[];
  for(const [i,n] of names.entries()){if(i<=depth){const value=raw[n+'_id'];if(!id(value))return fail('Meta returned incomplete reporting hierarchy.');ids.push(value);row[n+'_id']=value;const name=cleanName(raw[n+'_name']);if(name!==undefined)row[n+'_name']=name;}else if(raw[n+'_id']!==undefined||raw[n+'_name']!==undefined)return fail('Meta returned a different report level.');}
  const k=raw.date_start+'|'+ids.join('|');if(seen.has(k))return fail('Meta returned duplicate reporting rows.');seen.add(k);
  if(ids.length){const current=ids[ids.length-1],parent=ids.slice(0,-1).join('|');if(parents.has(current)&&parents.get(current)!==parent)return fail('Meta returned inconsistent reporting hierarchy.');parents.set(current,parent);}
  if(level==='account'&&raw.actions!==undefined){if(!Array.isArray(raw.actions)||raw.actions.length>100)return fail('Meta returned invalid action metrics.');const seenTypes=new Set<string>();row.actions=raw.actions.map(a=>{if(!obj(a)||typeof a.action_type!=='string'||!/^[a-zA-Z0-9_.:-]{1,120}$/.test(a.action_type)||seenTypes.has(a.action_type)||!decimals(a.value))return fail('Meta returned invalid action metrics.');seenTypes.add(a.action_type);return{action_type:a.action_type,value:a.value};});}
  return row;
 });
}
async function openMetaReadSession(secret:string,fetcher:typeof fetch){
 if(typeof secret!=='string'||secret.length<16||secret.length>4096||/\s/.test(secret))return fail('Meta Ads read-only connection secret is not configured.');
 const signal=AbortSignal.timeout(45000);
 async function get(path:string,params:Record<string,string>):Promise<Row>{
  const url=new URL(ROOT+path);for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
  try{
   const response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+secret,Accept:'application/json'},redirect:'error',signal});
   if(response.status===401||response.status===403)return fail('Meta rejected the read-only credential or account access.');
   if(response.status===429)throw new HttpsError('resource-exhausted','Meta Ads temporarily rate-limited the report. Try later.');
   if(!response.ok||!response.body)return fail('Meta Ads report is unavailable. Verify the connection and try later.');
   const reader=response.body.getReader(),decoder=new TextDecoder();let raw='',bytes=0;
   try{for(;;){const r=await reader.read();if(r.done)break;bytes+=r.value.byteLength;if(bytes>maxBytes){await reader.cancel();return fail('Meta report exceeded the safe response limit. Shorten the date range.');}raw+=decoder.decode(r.value,{stream:true});}raw+=decoder.decode();}finally{reader.releaseLock();}
   let v:unknown;try{v=JSON.parse(raw);}catch{return fail('Meta returned an invalid response.');}
   if(!obj(v)||v.error!==undefined)return fail('Meta rejected the report. Verify credential access and try later.');
   return v;
  }catch(e){if(e instanceof HttpsError)throw e;return fail('Meta Ads connection unavailable or timed out. Try later.');}
 }
 // Verify explicit permission proof. Do not use /debug_token with a credential in a URL.
 const permission=await get('me/permissions',{limit:'100'});
 if(!Array.isArray(permission.data)||permission.data.length>100||obj(permission.paging)&&permission.paging.next!==undefined)return fail('Meta credential permissions could not be fully verified.');
 const granted=new Set<string>(),seenPermissions=new Set<string>();
 for(const p of permission.data){if(!obj(p)||typeof p.permission!=='string'||!['granted','declined','expired'].includes(String(p.status))||seenPermissions.has(p.permission))return fail('Meta credential permissions could not be verified.');seenPermissions.add(p.permission);if(p.status==='granted')granted.add(p.permission);}
 // The owner verified a separate Employee with Analyze/View performance on this account only.
 // Meta preselected the following additional app scopes; owner explicitly reviewed this exact set.
 // These scopes are never used by this fixed GET-only reader. A narrower exact pair remains accepted.
 const scopeKey=Array.from(granted).sort().join(',');
 const narrow='ads_read,public_profile';
 const reviewedEmployee='ads_read,business_management,public_profile,whatsapp_business_management,whatsapp_business_messaging';
 if(scopeKey!==narrow&&scopeKey!==reviewedEmployee)return fail('Meta credential scopes do not match the reviewed dedicated token. Do not grant ads_management.');
 const account=await get('act_'+META_ACCOUNT,{fields:'id,account_id,currency,timezone_name'});
 if(account.id!=='act_'+META_ACCOUNT||account.account_id!==META_ACCOUNT||account.currency!=='INR'||account.timezone_name!=='Asia/Kolkata')return fail('Verified Meta ad account, INR or Asia/Kolkata timezone did not match.');

 return get;
}
export async function fetchMetaAdsReport(secret:string,request:unknown,fetcher:typeof fetch=fetch,now=Date.now()){
 const input=inputOf(request,now),get=await openMetaReadSession(secret,fetcher);
 async function collect(level:Level){
  const hierarchy=['campaign','adset','ad'].slice(0,['campaign','adset','ad'].indexOf(level)+1);
  const fields=['account_id','account_currency','date_start','date_stop','spend','impressions','clicks',...(level==='account'?['actions']:[]),...hierarchy.flatMap(n=>[n+'_id',n+'_name'])].join(',');
  const params={level,fields,time_increment:'1',limit:'100',time_range:JSON.stringify({since:input.start,until:input.end})};
  let after:string|undefined;const seen=new Set<string>(),rows:unknown[]=[];
  for(let n=0;n<maxPages;n++){
   const page=await get('act_'+META_ACCOUNT+'/insights',{...params,...(after?{after}:{})});
   if(!Array.isArray(page.data)||page.data.length>100||rows.length+page.data.length>maxRows)return fail('Meta report exceeded the safe row limit. Shorten the date range.');
   rows.push(...page.data);
   if(page.paging===undefined)return cleanRows(rows,input,level);
   if(!obj(page.paging))return fail('Meta report paging could not be verified.');
   if(page.paging.next===undefined)return cleanRows(rows,input,level);
   // Never follow provider next URLs: they may contain credentials or a different host.
   if(!obj(page.paging.cursors)||typeof page.paging.cursors.after!=='string'||! /^[A-Za-z0-9_+.=\/-]{1,1024}$/.test(page.paging.cursors.after)||seen.has(page.paging.cursors.after))return fail('Meta report paging could not be verified.');
   after=page.paging.cursors.after;seen.add(after);
  }
  return fail('Meta report has additional pages. Shorten the date range; partial totals withheld.');
 }
 const accountRows=await collect('account');
 const detailRows=input.level==='account'?accountRows:await collect(input.level);
 // Exact daily control: never mix silently omitted dates, count/amount disagreements or rounded figures.
 for(let next=Date.parse(input.start);next<=Date.parse(input.end);next+=86400000){
  const date=new Date(next).toISOString().slice(0,10),control=accountRows.filter(r=>r.date_start===date);
  if(control.length!==1)return fail('Meta account report is missing a completed day. Totals withheld.');
  const total:[bigint,bigint,bigint]=[0n,0n,0n];
  for(const row of detailRows.filter(r=>r.date_start===date)){const x=exactStats(row);for(let i=0;i<3;i++)total[i]+=x[i];}
  if(exactStats(control[0]).some((x,i)=>x!==total[i]))return fail('Meta account and detail totals disagree. Totals withheld.');
 }
 const accountRaw=JSON.stringify({data:accountRows}),detailRaw=input.level==='account'?'':JSON.stringify({data:detailRows});
 if(accountRaw.includes(secret)||detailRaw.includes(secret))return fail('Meta returned invalid reporting metadata.');
 if(accountRaw.length>500000||detailRaw.length>500000)return fail('Meta report exceeded the safe projection limit. Shorten the date range.');
 return{source:'meta_ads_read_only' as const,accountId:META_ACCOUNT,currency:'INR',timezone:'Asia/Kolkata',start:input.start,end:input.end,level:input.level,complete:true,accountRaw,detailRaw,checkedAtMs:Date.now()};
}

type CatalogueKind='campaign'|'adset'|'ad';
const catalogueRequest=(v:unknown)=>obj(v)&&Object.keys(v).length===1&&v.action==='catalogue';
const enumValue=(v:unknown):v is string=>typeof v==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(v);
const isoDate=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})$/.test(v)&&day(v.slice(0,10))&&Number.isFinite(Date.parse(v));
const fieldsByKind={
 campaign:['id','account_id','name','objective','configured_status','effective_status','daily_budget','lifetime_budget','start_time','stop_time'],
 adset:['id','account_id','campaign_id','name','optimization_goal','configured_status','effective_status','daily_budget','lifetime_budget','start_time','end_time'],
 ad:['id','account_id','campaign_id','adset_id','name','configured_status','effective_status']
} as const;
const edges={campaign:'campaigns',adset:'adsets',ad:'ads'} as const;
function cleanCatalogueRow(r:unknown,kind:CatalogueKind):Row{
 if(!obj(r)||!id(r.id)||r.account_id!==META_ACCOUNT||kind!=='campaign'&&!id(r.campaign_id)||kind==='ad'&&!id(r.adset_id))return fail('Meta campaign catalogue contains an invalid account or hierarchy.');
 const row:Row={id:r.id,kind};
 const name=cleanName(r.name);if(name!==undefined)row.name=name;
 if(kind!=='campaign')row.campaignId=r.campaign_id;
 if(kind==='ad')row.adsetId=r.adset_id;
 for(const field of ['configured_status','effective_status',...(kind==='campaign'?['objective']:kind==='adset'?['optimization_goal']:[])]){
  if(r[field]===undefined||r[field]===null)continue;if(!enumValue(r[field]))return fail('Meta campaign catalogue contains an invalid status or objective.');row[field]=r[field];
 }
 if(kind!=='ad'){
  for(const field of ['daily_budget','lifetime_budget']){if(r[field]===undefined||r[field]===null)continue;if(!counts(r[field]))return fail('Meta campaign catalogue contains invalid minor-unit budget.');row[field]=r[field];}
  for(const field of ['start_time',kind==='campaign'?'stop_time':'end_time']){if(r[field]===undefined||r[field]===null)continue;if(!isoDate(r[field]))return fail('Meta campaign catalogue contains an invalid schedule.');row[field]=r[field];}
 }
 return row;
}
export async function fetchMetaAdsCatalogue(secret:string,request:unknown,fetcher:typeof fetch=fetch,now=Date.now()){
 if(!catalogueRequest(request))throw new HttpsError('invalid-argument','Choose the current campaign catalogue.');
 const get=await openMetaReadSession(secret,fetcher);
 const byKind:Record<CatalogueKind,Row[]>={campaign:[],adset:[],ad:[]};
 for(const kind of ['campaign','adset','ad'] as const){
  let after:string|undefined;const seen=new Set<string>(),ids=new Set<string>();
  for(let n=0;n<maxPages;n++){
   const page=await get('act_'+META_ACCOUNT+'/'+edges[kind],{fields:fieldsByKind[kind].join(','),limit:'100',...(after?{after}:{})});
   if(!Array.isArray(page.data)||page.data.length>100||byKind[kind].length+page.data.length>maxRows)return fail('Meta campaign catalogue exceeded the safe row limit.');
   for(const raw of page.data){const row=cleanCatalogueRow(raw,kind);if(ids.has(String(row.id)))return fail('Meta campaign catalogue returned duplicate entities.');ids.add(String(row.id));byKind[kind].push(row);}
   if(page.paging===undefined)break;
   if(!obj(page.paging))return fail('Meta campaign catalogue paging could not be verified.');
   if(page.paging.next===undefined)break;
   if(n===maxPages-1)return fail('Meta campaign catalogue has additional pages. Current details withheld.');
   if(!obj(page.paging.cursors)||typeof page.paging.cursors.after!=='string'||!/^[A-Za-z0-9_+.=\/-]{1,1024}$/.test(page.paging.cursors.after)||seen.has(page.paging.cursors.after))return fail('Meta campaign catalogue paging could not be verified.');
   after=page.paging.cursors.after;seen.add(after);
  }
 }
 const campaigns=new Set(byKind.campaign.map(x=>x.id)),adsets=new Map(byKind.adset.map(x=>[x.id,x.campaignId]));
 // Unknown parents can reflect Meta's default excluded archived/deleted entities;
 // fail closed rather than attach to the wrong current campaign.
 if(byKind.adset.some(x=>!campaigns.has(x.campaignId))||byKind.ad.some(x=>!campaigns.has(x.campaignId)||adsets.get(x.adsetId)!==x.campaignId))return fail('Meta campaign catalogue hierarchy could not be fully verified.');
 const rows=[...byKind.campaign,...byKind.adset,...byKind.ad],raw=JSON.stringify(rows);
 if(raw.includes(secret)||raw.length>500000)return fail('Meta campaign catalogue exceeded the safe projection limit.');
 return {source:'meta_ads_catalogue_read_only' as const,accountId:META_ACCOUNT,currency:'INR',timezone:'Asia/Kolkata',complete:true,coverage:'provider_default_edges' as const,checkedAtMs:Date.now(),rows};
}

export async function readMetaInsightsAsOwner(db:Firestore,uid:string,role:string,request:unknown,readSecret:()=>string,fetcher:typeof fetch=fetch,now=Date.now()){
 if(!uid||!OWNER.has(role))deny();
 const catalogue=catalogueRequest(request),input=catalogue?request:inputOf(request,now),ref=db.doc('users/'+uid),before=await ref.get();
 if(!before.exists||before.get('status')!=='active'||before.get('role')!==role)deny();
 let secret:string;try{secret=readSecret().trim();}catch{return fail('Meta Ads read-only connection secret is not configured.');}
 const report=catalogue?await fetchMetaAdsCatalogue(secret,input,fetcher,now):await fetchMetaAdsReport(secret,input,fetcher,now);
 const after=await ref.get();
 if(!after.exists||after.get('status')!=='active'||after.get('role')!==role||!before.updateTime||!after.updateTime||!before.updateTime.isEqual(after.updateTime))deny();
 return report;
}
export const readMetaAdsInsights=onCall({region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[token],timeoutSeconds:60,maxInstances:2,concurrency:1},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 return readMetaInsightsAsOwner(getFirestore(),req.auth.uid,String(req.auth.token.role??''),req.data,()=>token.value());
});
