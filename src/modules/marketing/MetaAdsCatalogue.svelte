<script lang="ts">
 import {onDestroy} from 'svelte';
 import {auth,functions} from '../../services/firebase/client';
 import {httpsCallable} from 'firebase/functions';
 import type {HierarchyRow} from './metaDevelopmentReport.mjs';
 type Row={id:string;kind:'campaign'|'adset'|'ad';name?:string;campaignId?:string;adsetId?:string;configured_status?:string;effective_status?:string;objective?:string;optimization_goal?:string;daily_budget?:string;lifetime_budget?:string;start_time?:string;stop_time?:string;end_time?:string};
 let {historical=[],historicalLoaded=false}:{historical?:HierarchyRow[];historicalLoaded?:boolean}=$props();
 let rows=$state<Row[]>([]),busy=$state(false),checked=$state(0),error=$state(''),search=$state(''),expanded=$state<string[]>([]);let epoch=0;
 onDestroy(()=>epoch++);
 const kindLabel={campaign:'Campaign',adset:'Ad set',ad:'Ad'};
 const id=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{0,31}$/.test(x);
 const enumOk=(x:unknown)=>x===undefined||typeof x==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(x);
 const amount=(x:unknown)=>x===undefined||typeof x==='string'&&/^(0|[1-9]\d{0,14})$/.test(x);
 const dateOk=(x:unknown)=>x===undefined||typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})$/.test(x)&&Number.isFinite(Date.parse(x));
 const nameOk=(x:unknown)=>x===undefined||typeof x==='string'&&x.length>0&&x.length<=120&&!/[\x00-\x1f\x7f-\x9f]|https?:|@|EAA[A-Za-z0-9]|bearer\s|access[_ -]?token|[A-Za-z0-9_-]{40,}/i.test(x);
 const display=(x?:string)=>x?x.replaceAll('_',' '):'Not reported';
 const budget=(x?:string)=>{if(x===undefined)return 'Not reported';const n=BigInt(x);return n===0n?'Not configured': '₹'+(n/100n).toLocaleString('en-IN')+'.'+(n%100n).toString().padStart(2,'0');};
 const date=(x?:string)=>x?new Date(x).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}):'Not reported';
 const checkedLabel=$derived(checked?new Date(checked).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'})+' IST':'');
 const byHistorical=$derived.by(()=>{const m=new Map<string,HierarchyRow>();function walk(xs:HierarchyRow[]){for(const r of xs){m.set(r.kind+'|'+r.id,r);walk(r.children);}}walk(historical);return m;});
 const tree=$derived.by(()=>{const out:{r:Row;depth:number}[]=[];const q=search.trim().toLowerCase();const match=(r:Row)=>!q||r.id.includes(q)||(r.name??'').toLowerCase().includes(q)||(r.effective_status??'').toLowerCase().includes(q);
 const adsBySet=new Map<string,Row[]>(),setsByCamp=new Map<string,Row[]>();for(const r of rows){if(r.kind==='ad'){const a=adsBySet.get(r.adsetId!)??[];a.push(r);adsBySet.set(r.adsetId!,a);}if(r.kind==='adset'){const a=setsByCamp.get(r.campaignId!)??[];a.push(r);setsByCamp.set(r.campaignId!,a);}}
 for(const c of rows.filter(r=>r.kind==='campaign')){const sets=setsByCamp.get(c.id)??[];const matchedSets=sets.filter(s=>match(c)||match(s)||(adsBySet.get(s.id)??[]).some(match));if(!match(c)&&!matchedSets.length)continue;out.push({r:c,depth:0});if(q||expanded.includes('campaign|'+c.id))for(const s of matchedSets){out.push({r:s,depth:1});if(q||expanded.includes('adset|'+s.id))for(const a of (adsBySet.get(s.id)??[]).filter(a=>match(c)||match(s)||match(a)))out.push({r:a,depth:2});}}
 return out;});
 let shown=$state(80);
 function toggle(r:Row){const k=r.kind+'|'+r.id;expanded=expanded.includes(k)?expanded.filter(x=>x!==k):[...expanded,k];}
 async function refresh(){if(!functions||!auth?.currentUser?.uid||busy)return;const user=auth.currentUser.uid,g=++epoch;busy=true;error='';
 try{const x=(await httpsCallable(functions,'readMetaAdsInsights',{timeout:65000})({action:'catalogue'})).data as Record<string,unknown>;
 if(g!==epoch||auth?.currentUser?.uid!==user)return;
 if(x.source!=='meta_ads_catalogue_read_only'||x.accountId!=='948979444888034'||x.currency!=='INR'||x.timezone!=='Asia/Kolkata'||x.complete!==true||x.coverage!=='provider_default_edges'||!Number.isSafeInteger(x.checkedAtMs)||Number(x.checkedAtMs)<1||!Array.isArray(x.rows)||x.rows.length>3000)throw Error('unverified');
 const allowed=['id','kind','name','campaignId','adsetId','configured_status','effective_status','objective','optimization_goal','daily_budget','lifetime_budget','start_time','stop_time','end_time'];
 const seen=new Set<string>();const list:Row[]=x.rows.map((r:any)=>{if(!r||Object.keys(r).some(k=>!allowed.includes(k))||!id(r.id)||!['campaign','adset','ad'].includes(r.kind)||r.kind!=='campaign'&&!id(r.campaignId)||r.kind==='ad'&&!id(r.adsetId)||!nameOk(r.name)||!enumOk(r.configured_status)||!enumOk(r.effective_status)||!enumOk(r.objective)||!enumOk(r.optimization_goal)||!amount(r.daily_budget)||!amount(r.lifetime_budget)||!dateOk(r.start_time)||!dateOk(r.stop_time)||!dateOk(r.end_time)||seen.has(r.kind+'|'+r.id))throw Error('unverified');seen.add(r.kind+'|'+r.id);return r;});
 const campaigns=new Set(list.filter(r=>r.kind==='campaign').map(r=>r.id)),sets=new Map(list.filter(r=>r.kind==='adset').map(r=>[r.id,r.campaignId]));
 if(list.some(r=>r.kind!=='campaign'&&!campaigns.has(r.campaignId!)||r.kind==='ad'&&sets.get(r.adsetId!)!==r.campaignId))throw Error('unverified');
 rows=list;checked=Number(x.checkedAtMs);shown=80;expanded=[];
 }catch{if(g===epoch&&auth?.currentUser?.uid===user)error='Current campaign details unavailable. The historical report is unchanged.';}finally{if(g===epoch)busy=false;}}
</script>
<section class="catalogue" aria-label="Current Meta campaign details">
 <header><div><h3>Current campaign details</h3><p>Separate from selected historical report · INR / IST</p></div><button type="button" onclick={refresh} disabled={busy}>{busy?'Checking…':'Refresh campaign details'}</button></header>
 {#if error}<p role="alert" class="error">{error}{#if checked} Last verified snapshot retained.{/if}</p>{/if}
 {#if checked}
 <p class="note">Checked {checkedLabel}. Current Meta default catalogue; archived/deleted entities may be excluded. Budget is configuration, not spend. Do not add campaign and ad set budgets.</p>
 <label>Find campaign, ad set, ad or status<input type="search" bind:value={search} oninput={()=>shown=80} placeholder="Name, ID or status" /></label>
 {#each tree.slice(0,shown) as {r,depth} (r.kind+'|'+r.id)}
 <article style:--depth={depth}>
 <div class="heading">{#if r.kind!=='ad'}<button type="button" aria-label={(expanded.includes(r.kind+'|'+r.id)?'Collapse ':'Expand ')+(r.name??r.id)} aria-expanded={!!search.trim()||expanded.includes(r.kind+'|'+r.id)} disabled={!!search.trim()} onclick={()=>toggle(r)}>{search.trim()||expanded.includes(r.kind+'|'+r.id)?'−':'+'}</button>{/if}<div><small>{kindLabel[r.kind]} · ID {r.id}</small><strong>{r.name??'Name unavailable'}</strong></div><span class="badge">{display(r.effective_status)}</span></div>
 <div class="fields"><div><small>Configured status</small><b>{display(r.configured_status)}</b></div>{#if r.kind!=='ad'}<div><small>{r.kind==='campaign'?'Objective':'Optimization'}</small><b>{display(r.kind==='campaign'?r.objective:r.optimization_goal)}</b></div><div><small>Daily budget</small><b>{budget(r.daily_budget)}</b></div><div><small>Lifetime budget</small><b>{budget(r.lifetime_budget)}</b></div><div><small>Start (IST)</small><b>{date(r.start_time)}</b></div><div><small>End (IST)</small><b>{date(r.kind==='campaign'?r.stop_time:r.end_time)}</b></div>{/if}
 <div><small>Selected period spend</small><b>{byHistorical.get(r.kind+'|'+r.id)?.spend??'—'}</b></div><div><small>Selected period report</small><b>{byHistorical.has(r.kind+'|'+r.id)?'Report row present':historicalLoaded?'No report row':'Load verified ad report'}</b></div></div>
 </article>
 {/each}
 {#if !tree.length}<p class="note">No matching current catalogue entities.</p>{/if}
 {#if tree.length>shown}<button type="button" onclick={()=>shown+=80}>Show more ({tree.length-shown} remaining)</button>{/if}
 {:else}<p class="note">Refresh to view current names, statuses, objectives, budgets and schedules for the verified account. Nothing is changed in Meta.</p>{/if}
</section>
<style>
 .catalogue{display:grid;gap:10px;border:1px solid #fed7aa;background:#fafaf9;border-radius:14px;padding:12px;color:#292524;min-width:0;container-type:inline-size}
 header,.heading{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}h3,p{margin:0}h3{font-size:16px}header p,.note,.error{font-size:12px;line-height:1.4;color:#57534e}.error{color:#9a3412}
 button{border:1px solid #d6d3d1;background:#fff;color:#292524;border-radius:8px;padding:7px 10px;min-height:34px;font:inherit;font-size:12px;cursor:pointer}button:disabled{opacity:.55;cursor:default}button:focus-visible,input:focus-visible{outline:2px solid #c2410c}
 label{display:grid;gap:4px;font-size:12px;font-weight:700}input{min-width:0;max-width:100%;padding:8px;border:1px solid #d6d3d1;border-radius:8px;font:inherit}
 article{display:grid;gap:8px;min-width:0;margin-inline-start:calc(var(--depth)*6px);padding:9px;border:1px solid #e7e5e4;border-radius:8px;background:#fff}.heading{justify-content:flex-start}.heading>div{flex:1;min-width:100px;display:grid;gap:2px}.heading>div strong{overflow-wrap:anywhere}.heading small,.fields small{font-size:10px;color:#57534e;overflow-wrap:anywhere}.badge{font-size:10px;padding:4px 6px;border-radius:999px;background:#fff7ed;color:#9a3412;border:1px solid #fed7aa;overflow-wrap:anywhere;max-width:100%}.fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.fields div{display:grid;gap:2px;min-width:0}.fields b{font-size:12px;overflow-wrap:anywhere}
 @container(min-width:680px){.fields{grid-template-columns:repeat(4,minmax(0,1fr))}.heading{flex-wrap:nowrap}}
</style>
