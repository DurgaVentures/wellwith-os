// Browser-only adaptation of metaInsightsSnapshotPlan review-only reconciliation.
// Deliberately no storage, provider requests, tokens, mapping, or writes.
const fail=m=>{throw Error(m)};
const id=v=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const names=['campaign','adset','ad'];
const keys=new Set(['account_id','account_currency','date_start','date_stop','spend','impressions','clicks','actions',...names.flatMap(x=>[x+'_id',x+'_name'])]);
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const micros=v=>typeof v==='string'&&/^(0|[1-9]\d{0,15})(\.\d{1,6})?$/.test(v)?BigInt(v.split('.')[0])*1000000n+BigInt((v.split('.')[1]||'').padEnd(6,'0')):fail('Spend must be an exact decimal string, up to six decimal places.');
const count=v=>typeof v==='string'&&/^(0|[1-9]\d{0,14})$/.test(v)?BigInt(v):fail('Invalid impressions or clicks.');
const label=v=>typeof v==='string'&&v.length<=120&&!/[\x00-\x1f\x7f-\x9f]|https?:|@|EAA[A-Za-z0-9]|bearer\s|access[_ -]?token|[A-Za-z0-9_-]{40,}/i.test(v)?v:fail('Remove credentials, personal details or URLs from report names.');
const fmt=(n,scale)=>{const factor=10n**BigInt(scale),whole=(n/factor).toString(),frac=(n%factor).toString().padStart(scale,'0').replace(/0+$/,'');return whole+(frac?'.'+frac:'')};
export const exactINR=n=>'₹'+fmt(BigInt(n),6);
const integer=n=>BigInt(n).toLocaleString('en-IN');
const rounded=(num,den)=>den===0n?'—':fmt((num*2n+den)/(den*2n),2);
const stats=()=>({spend:0n,impressions:0n,clicks:0n});
const add=(a,b)=>{for(const k of Object.keys(a))a[k]+=b[k]};
const view=a=>({spend:exactINR(a.spend),impressions:integer(a.impressions),clicks:integer(a.clicks),ctr:a.impressions?rounded(a.clicks*10000n,a.impressions)+'%':'—',cpc:a.clicks?'₹'+rounded(a.spend,a.clicks*10000n):'—',cpm:a.impressions?'₹'+rounded(a.spend,a.impressions*10n):'—'});
function parse(raw,level,start,end){
 if(typeof raw!=='string'||raw.length>500000||!raw.trim()||/https?:|access[_ -]?token|bearer\s|EAA[A-Za-z0-9]{10,}|app_secret|client_secret|user_id/i.test(raw))fail('Only sanitized report JSON is allowed: no URLs, tokens, user IDs or credentials.');
 let p;try{p=JSON.parse(raw)}catch{fail('Invalid JSON. Paste the complete sanitized data response.')}
 if(!obj(p)||Object.keys(p).some(k=>k!=='data')||!Array.isArray(p.data)||p.data.length>3000)fail('Only a complete {"data":[...]} response is accepted. Do not paste paging links or partial pages.');
 const rows=[],seen=new Set(),hierarchy=new Map();let account=null;
 const depth=names.indexOf(level);
 for(const r of p.data){
  if(!obj(r)||Object.keys(r).some(k=>!keys.has(k))||!id(r.account_id)||r.account_currency!=='INR'||!day(r.date_start)||r.date_stop!==r.date_start||r.date_start<start||r.date_start>end)fail('Report account, INR currency or daily dates do not match.');
  if(account!==null&&account!==r.account_id)fail('Report mixes ad accounts.');account=r.account_id;
  const ids=[],labels=[];
  for(const [i,n] of names.entries()){
   if(i<=depth){if(!id(r[n+'_id']))fail('Missing selected report hierarchy.');ids.push(r[n+'_id']);labels.push(r[n+'_name']===undefined?n+' …'+r[n+'_id'].slice(-4):label(r[n+'_name']));}
   else if(r[n+'_id']!==undefined||r[n+'_name']!==undefined)fail('Rows mix report levels.');
  }
  const k=r.date_start+'|'+ids.join('|');if(seen.has(k))fail('Duplicate reporting row.');seen.add(k);
  for(let i=0;i<ids.length;i++){const entity=names[i]+'|'+ids[i],parent=ids.slice(0,i).join('|'),old=hierarchy.get(entity);if(old!==undefined&&old!==parent)fail('Inconsistent ad hierarchy.');hierarchy.set(entity,parent);}
  let actions=[];if(r.actions!==undefined){if(!Array.isArray(r.actions)||r.actions.length>100)fail('Invalid action data.');const actionNames=new Set();actions=r.actions.map(a=>{if(!obj(a)||Object.keys(a).some(k=>!['action_type','value'].includes(k))||typeof a.action_type!=='string'||! /^[a-zA-Z0-9_.:-]{1,120}$/.test(a.action_type)||actionNames.has(a.action_type))fail('Invalid or duplicate action type.');actionNames.add(a.action_type);return {type:a.action_type,value:micros(a.value)}})}
  rows.push({date:r.date_start,ids,labels,spend:micros(r.spend),impressions:count(r.impressions),clicks:count(r.clicks),actions});
 }
 return {rows,account};
}
export function reconcilePreview({start,end,level,accountRaw,detailRaw,complete},today=new Date(Date.now()+19800000).toISOString().slice(0,10)){
 if(!complete||!['account',...names].includes(level)||!day(start)||!day(end)||end<start||end>=today)fail('Confirm complete reports and choose completed daily dates.');
 const n=(Date.parse(end)-Date.parse(start))/86400000+1;if(n>31)fail('Select at most 31 days.');
 const dates=Array.from({length:n},(_,i)=>new Date(Date.parse(start)+i*86400000).toISOString().slice(0,10));
 const control=parse(accountRaw,'account',start,end),detail=level==='account'?control:parse(detailRaw,level,start,end);
 if(!control.account||detail.account!==null&&detail.account!==control.account||detail.account===null&&detail.rows.length!==0)fail('Account and detail reports must use the same ad account.');
 const total=stats(),days=[],groups=new Map(),actions=new Map();
 for(const date of dates){
  const c=control.rows.find(x=>x.date===date);if(!c)fail('Account report is missing a selected day. Totals withheld.');
  const d=stats();for(const r of detail.rows.filter(x=>x.date===date)){d.spend+=r.spend;d.impressions+=r.impressions;d.clicks+=r.clicks;}
  if(['spend','impressions','clicks'].some(k=>d[k]!==c[k]))fail('Account and detail do not reconcile for every day. Totals withheld.');
  add(total,d);days.push({date,...view(d)});
  for(const a of c.actions)actions.set(a.type,(actions.get(a.type)||0n)+a.value);
 }
 for(const r of detail.rows){const k=r.ids.join('|')||'account';let group=groups.get(k);if(!group){group={label:r.labels.join(' / ')||'Account',totals:stats()};groups.set(k,group);} group.totals.spend+=r.spend;group.totals.impressions+=r.impressions;group.totals.clicks+=r.clicks;}
 return {start,end,level,totals:view(total),days,groups:[...groups.values()].map(g=>({label:g.label,...view(g.totals)})),hierarchy:level==='ad'?makeHierarchy(detail.rows):[],actions:[...actions].map(([type,v])=>({type,value:fmt(v,6)}))};
}
/** Exact additive rollup of the already reconciled ad-level response.
 * IDs remain the identity; newest non-fallback name is shown per entity,
 * while a date-independent ID prevents renames creating duplicate rows.
 * Reach, frequency, attribution actions and CRM conversions are not inferred.
 */
function makeHierarchy(rows){
 const roots=new Map();
 for(const r of rows){
  let bucket=roots;
  for(let i=0;i<r.ids.length;i++){
   const id=r.ids[i],key=r.ids.slice(0,i+1).join('|'),fallback=names[i]+' …'+id.slice(-4);
   let node=bucket.get(id);if(!node){node={id,key,kind:names[i],label:fallback,labelDate:'',stats:stats(),children:new Map()};bucket.set(id,node);}
   const candidate=r.labels[i];if(candidate!==fallback&&(r.date>node.labelDate||r.date===node.labelDate&&candidate<node.label)){node.label=candidate;node.labelDate=r.date;}
   add(node.stats,r);bucket=node.children;
  }
 }
 const output=n=>({id:n.id,key:n.key,kind:n.kind,label:n.label,...view(n.stats),sort:{spend:n.stats.spend.toString(),impressions:n.stats.impressions.toString(),clicks:n.stats.clicks.toString()},children:[...n.children.values()].map(output)});
 return [...roots.values()].map(output);
}
export function sortHierarchy(a,b,sort='spend'){
 if(sort==='name'){const n=a.label.localeCompare(b.label,'en');return n||a.id.localeCompare(b.id);}
 const metric=['spend','impressions','clicks'].includes(sort)?sort:'spend';
 const x=BigInt(a.sort[metric]),y=BigInt(b.sort[metric]);return x===y?a.id.localeCompare(b.id):x>y?-1:1;
}
/** Search preserves parent totals over full cohort; only display branches change.
 * A parent matching search exposes its entire descendant subtree. */
export function visibleHierarchy(nodes,query='',sort='spend'){
 const q=String(query).trim().toLocaleLowerCase('en');
 const visit=(row,showAll=false)=>{
  const match=!q||showAll||row.label.toLocaleLowerCase('en').includes(q)||row.id.includes(q);
  const children=row.children.map(x=>visit(x,match)).filter(Boolean).sort((a,b)=>sortHierarchy(a,b,sort));
  return match||children.length?{...row,children}:null;
 };
 return nodes.map(x=>visit(x)).filter(Boolean).sort((a,b)=>sortHierarchy(a,b,sort));
}
export function syntheticReport(level='campaign'){
 const start='2026-01-01',end='2026-01-02',control=[],detail=[];
 for(const [i,date] of [start,end].entries()){
  const base={account_id:'10001',account_currency:'INR',date_start:date,date_stop:date},s=100+i*50;
  control.push({...base,spend:String(s),impressions:'1000',clicks:'20',actions:[{action_type:'lead',value:'2'},{action_type:'link_click',value:'18'}]});
  if(level!=='account')for(const k of [1,2]){const x={...base,spend:String(s/2),impressions:'500',clicks:'10'};for(const [ix,name] of names.entries())if(ix<=names.indexOf(level)){x[name+'_id']=String((ix+1)*100+k);x[name+'_name']='Sample '+name+' '+k;}detail.push(x);}
 }
 return {start,end,level,complete:true,accountRaw:JSON.stringify({data:control}),detailRaw:JSON.stringify({data:detail})};
}
