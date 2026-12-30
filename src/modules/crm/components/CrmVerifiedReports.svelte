<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../../services/firebase/client';
 type Bucket='fresh'|'interested'|'no_answer_1'|'no_answer_2'|'no_answer_3_plus'|'busy'|'won'|'lost'|'cold'|'unknown';
 type Staff={uid:string;name:string};
 type Row={id:string;name:string;leadNo:string;assignedTo:string;status:Bucket};
 type Hour={staffId:string|null;staffName:string;hour:number;attempts:number;manualReportedConnected:number;providerVerifiedConnected:number;connectionUnknown:number;manualTalkSeconds:number;knownTalkAttempts:number;unknownTalkAttempts:number};
 type Source={source:string;leads:number;won:number;confirmedRequests:number;completedInvoices:number;grossPaise:number|null;unknownAmountInvoices:number};
 type Ad={adId:string;leads:number;won:number;confirmedRequests:number;completedInvoices:number;grossPaise:number|null;spendMicros:number|null;grossRoas:number|null};
 type Cohort={total:number;won:number|null;wonRatio:number|null;confirmedRequests:number|null;completedInvoices:number|null;distributions:{status:Bucket;count:number}[];rows:Row[];sources:Source[]|null;ads:Ad[]|null;partialSalesLeadCount:number;metaStatus:string};
 type Report={activityDay:string;recordedTime:string;hourly:Hour[];callCount:number;excludedArchivedOrNonWhatsAppActivityCount:number;invalidActivityCount:number;cohort:Cohort|null;complete:boolean};
 let {uid,role,staff=[],onOpenLead=()=>{}}:{uid:string;role:string;staff?:Staff[];onOpenLead?:(id:string)=>void}=$props();
 const labels:Record<Bucket,string>={fresh:'Fresh',interested:'Interested',no_answer_1:'No Answer #1',no_answer_2:'No Answer #2',no_answer_3_plus:'No Answer #3+',busy:'Busy',won:'Won',lost:'Lost',cold:'Cold',unknown:'Unclassified'};
 const buckets:Bucket[]=['fresh','interested','no_answer_1','no_answer_2','no_answer_3_plus','busy','won','lost','cold'];
 const today=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
 const startDefault=()=>new Date(Date.now()+19800000-29*86400000).toISOString().slice(0,10);
 let activityDay=$state(today()),cohortStart=$state(startDefault()),cohortEnd=$state(today()),assigneeUid=$state(''),sourceFilter=$state('all'),includeMeta=$state(false);
 let report=$state<Report|null>(null),loadedKey=$state(''),loading=$state(false),error=$state(''),selected=$state<Bucket|null>(null),page=$state(1),epoch=0;
 const management=$derived(['super_admin','owner','manager','marketing'].includes(role));
 const metaAllowed=$derived(['owner','super_admin'].includes(role)&&!assigneeUid);
 const payload=$derived({activityDay,assigneeUid:management?assigneeUid:'',cohortEnd,cohortStart,includeCohort:management,includeMeta:management&&metaAllowed&&includeMeta,sourceFilter:management?sourceFilter:'all'});
 const inputKey=$derived(JSON.stringify([uid,role,payload]));
 const freshReport=$derived(loadedKey===inputKey?report:null);
 const cohort=$derived(freshReport?.cohort??null);
 const displayed=$derived((cohort?.rows??[]).filter(x=>!selected||x.status===selected));
 const currentPage=$derived(Math.max(1,Math.min(page,Math.ceil(displayed.length/25)||1)));
 const maxBucket=$derived(Math.max(1,...(cohort?.distributions??[]).filter(x=>x.status!=='unknown').map(x=>x.count)));
 const count=(b:Bucket)=>cohort?.distributions.find(x=>x.status===b)?.count??0;
 const number=(n:number|null|undefined)=>n===null||n===undefined?'Unavailable':n.toLocaleString('en-IN');
 const money=(n:number|null|undefined,divisor=100)=>n===null||n===undefined?'Unavailable':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n/divisor);
 const pct=(n:number|null)=>n===null?'Unavailable':(n*100).toFixed(1)+'%';
 const duration=(n:number)=>Math.floor(n/60)+'m '+(n%60)+'s';
 function pick(b:Bucket){selected=selected===b?null:b;page=1;}
 async function load(){
  if(!functions||!uid||auth?.currentUser?.uid!==uid||(!management&&role!=='telecaller')){error='Sign in with an authorized CRM role.';return;}
  if(cohortEnd<cohortStart||cohortEnd>today()||activityDay>today()){error='Choose a valid date range.';return;}
  const actor=uid,key=inputKey,stamp=++epoch,request={...payload};loading=true;error='';report=null;selected=null;page=1;loadedKey='';
  try{
   const result=await httpsCallable<typeof request,Report>(functions,'readCrmReporting')(request);
   if(stamp!==epoch||uid!==actor||auth?.currentUser?.uid!==actor||key!==inputKey)return;
   if(!result.data.complete||result.data.activityDay!==request.activityDay)throw Error('Incomplete report');
   report=result.data;loadedKey=key;
  }catch{if(stamp===epoch&&key===inputKey)error='Report could not be verified. Refresh or use a shorter date range; no figures are estimated.';}
  finally{if(stamp===epoch)loading=false;}
 }
 $effect(()=>{const actor=uid,r=role;epoch++;report=null;loadedKey='';loading=false;error='';selected=null;page=1;return()=>{void actor;void r;epoch++;};});
</script>
<section class="report" aria-label="Verified CRM reports">
 <header><div><p class="eyebrow">WHATSAPP LEAD MANAGEMENT</p><h2>{management?'Verified CRM dashboard':'Your calling activity'}</h2><p>Actual recorded activities, confirmed order evidence and distinct invoice revenue.</p></div></header>
 <div class="filters">
  <label>Activity day (IST)<input type="date" max={today()} bind:value={activityDay}/></label>
  {#if management}
   <label>Lead created from<input type="date" max={today()} bind:value={cohortStart}/></label>
   <label>Lead created to<input type="date" max={today()} bind:value={cohortEnd}/></label>
   <label>Telecaller<select bind:value={assigneeUid}><option value="">All telecallers</option>{#each staff as member(member.uid)}<option value={member.uid}>{member.name}</option>{/each}</select></label>
   <label>WhatsApp source<select bind:value={sourceFilter}><option value="all">All WhatsApp leads</option><option value="meta_verified">Verified Meta Ads</option><option value="ad_unverified">Ad attribution unverified</option></select></label>
   {#if metaAllowed}<label class="checkbox"><input type="checkbox" bind:checked={includeMeta}/> Verify Meta spend</label>{/if}
  {/if}
  <button class="primary" onclick={()=>void load()} disabled={loading}>{loading?'Verifying…':'Load verified report'}</button>
 </div>
 <p class="hint">Calls: selected activity day and recorded actor. Status: current classification of unique WhatsApp leads created within the selected period and current assignee. Meta spend uses completed date periods, not individual staff allocation.</p>
 {#if error}<p class="error" role="alert">{error}</p>{/if}
 {#if loading}<p role="status">Checking recorded evidence…</p>{:else if !freshReport}<p class="hint">Load the report to view verified results. Changing a filter clears the displayed figures until reloaded.</p>{/if}
 {#if freshReport}
  {#if cohort}
   <div class="kpis">
    <div><span>WhatsApp leads</span><strong>{cohort.total}</strong></div>
    <div><span>Won leads</span><strong>{number(cohort.won)}</strong></div>
    <div><span>Conversion ratio</span><strong>{pct(cohort.wonRatio)}</strong><small>Unique Won ÷ unique leads</small></div>
    <div><span>Confirmed requests</span><strong>{number(cohort.confirmedRequests)}</strong><small>Separate from invoices</small></div>
    <div><span>Completed invoices</span><strong>{number(cohort.completedInvoices)}</strong></div>
   </div>
   {#if cohort.partialSalesLeadCount}<p role="alert" class="error">Order evidence incomplete for {cohort.partialSalesLeadCount} leads; conversion and linked sales totals unavailable.</p>{/if}
   <div class="chart-wrap">
    <h3>Lead status distribution</h3>
    <div class="chart" aria-label="Clickable nine-bucket lead status graph">
     {#each buckets as b(b)}
      <button aria-pressed={selected===b} class:chosen={selected===b} class:won={b==='won'} class:lost={b==='lost'} onclick={()=>pick(b)}><span class="bar-label">{labels[b]}</span><span class="track"><span style:width={(count(b)/maxBucket*100)+'%'}></span></span><strong>{count(b)}</strong></button>
     {/each}
    </div>
    <button class="unknown" aria-pressed={selected==='unknown'} onclick={()=>pick('unknown')}>Unclassified historical or incomplete evidence: {count('unknown')}</button>
    <p class="hint">Three missed calls do not automatically become Cold or Lost. Won requires a verified confirmed request or completed linked invoice. A generic answered call is not purchasing interest.</p>
   </div>
   <div class="details"><div class="section-head"><h3>{selected?labels[selected]:'All cohort leads'} ({displayed.length})</h3>{#if selected}<button onclick={()=>{selected=null;page=1;}}>Show all</button>{/if}</div>
    {#each displayed.slice((currentPage-1)*25,currentPage*25) as row(row.id)}
     <button class="lead" onclick={()=>onOpenLead(row.id)}><span><strong>{row.name||'Unnamed lead'}</strong><small>{row.leadNo} · {row.assignedTo||'Unassigned'}</small></span><span>{labels[row.status]} →</span></button>
    {:else}<p class="hint">No leads match this status and filter.</p>{/each}
    {#if displayed.length>25}<div class="pagination"><button onclick={()=>page=currentPage-1} disabled={currentPage===1}>Previous</button><span>{currentPage} of {Math.ceil(displayed.length/25)}</span><button onclick={()=>page=currentPage+1} disabled={currentPage*25>=displayed.length}>Next</button></div>{/if}
   </div>
   <div class="details"><h3>Source and order evidence</h3>
    {#each cohort.sources??[] as source(source.source)}<article class="summary"><strong>{source.source}</strong><span>{source.leads} unique leads · {source.won} won · {source.confirmedRequests} accepted requests · {source.completedInvoices} completed invoices</span><small>Gross billed: {money(source.grossPaise)}; not collected revenue.</small></article>{:else}<p class="hint">No complete source results.</p>{/each}
    <p class="hint">{cohort.metaStatus}</p>
    {#each cohort.ads??[] as ad(ad.adId)}<article class="summary"><strong>Verified ad {ad.adId}</strong><span>{ad.leads} leads · {ad.won} won · {ad.completedInvoices} invoices</span><small>Gross billed {money(ad.grossPaise)} · Meta spend {money(ad.spendMicros,1000000)} · Gross ROAS {ad.grossRoas===null?'Unavailable':ad.grossRoas.toFixed(2)+'×'}</small></article>{/each}
   </div>
  {/if}
  <div class="details">
   <h3>Hourly calling activity · {freshReport.activityDay} (IST)</h3><p class="hint">{freshReport.callCount} actual attempts. {freshReport.recordedTime}. Manual timing is staff-reported; no provider-verified timing is inferred.</p>
   {#if freshReport.invalidActivityCount}<p class="hint">{freshReport.invalidActivityCount} malformed activity records excluded.</p>{/if}
   {#each freshReport.hourly as row((row.staffId??'unknown')+':'+row.hour)}<article class="summary"><strong>{String(row.hour).padStart(2,'0')}:00 · {row.staffName}</strong><span>{row.attempts} calls · {row.manualReportedConnected} reported connected · {row.connectionUnknown} unknown connection</span><small>Manual talk: {duration(row.manualTalkSeconds)} · {row.unknownTalkAttempts} durations unavailable · {row.providerVerifiedConnected} provider-verified connections</small></article>{:else}<p class="hint">No verified call attempts on this day.</p>{/each}
  </div>
 {/if}
</section>
<style>
 .report{min-width:0;background:#fafaf9;border:1px solid #fed7aa;border-radius:14px;padding:16px;display:grid;gap:14px;color:#292524}
 header h2,h3,p{margin:0}header p,.hint,small{color:#57534e;font-size:.82rem;line-height:1.45}.eyebrow{font-weight:700;color:#9a3412;letter-spacing:.04em}.filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr));gap:10px;align-items:end}.filters label{display:grid;gap:4px;font-size:.78rem;font-weight:600;min-width:0}.filters input,.filters select{min-height:40px;width:100%;min-width:0;padding:7px;border:1px solid #d6d3d1;border-radius:8px;background:#fff;color:#292524}.filters .checkbox{display:flex;align-items:center;gap:6px}.checkbox input{width:auto;min-height:0}.filters .primary{height:40px;white-space:normal}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:8px}.kpis div,.summary{display:grid;gap:4px;border:1px solid #e7e5e4;background:white;padding:10px;border-radius:10px;min-width:0;overflow-wrap:anywhere}.kpis span,.summary span{font-size:.85rem}.kpis strong{font-size:1.25rem;line-height:1.1}.chart-wrap,.details{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:12px;min-width:0;display:grid;gap:8px}.chart{display:grid;gap:6px}.chart button{display:grid;grid-template-columns:minmax(90px,130px) minmax(0,1fr) 34px;align-items:center;gap:8px;min-height:33px;padding:5px 7px;border:1px solid transparent;border-radius:8px;background:#fff;color:#292524;text-align:left}.chart button:hover,.chart button.chosen,.unknown[aria-pressed=true]{background:#fff7ed;border-color:#fdba74}.bar-label{font-size:.78rem;overflow-wrap:anywhere}.track{min-width:0;display:block;background:#f5f5f4;border-radius:5px;height:13px}.track span{display:block;background:#c2410c;height:100%;border-radius:5px}.won .track span{background:#166534}.lost .track span{background:#991b1b}.unknown{font-size:.8rem;color:#292524;background:#f5f5f4;border:1px solid #e7e5e4;border-radius:7px;padding:9px;text-align:left}.section-head,.pagination{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.lead{display:flex;align-items:center;justify-content:space-between;gap:10px;text-align:left;background:#fff;border:1px solid #e7e5e4;border-radius:8px;padding:9px;color:#292524;min-width:0;overflow-wrap:anywhere}.lead>span:first-child{display:grid;gap:3px;min-width:0}.lead>span:last-child{font-size:.84rem;flex-shrink:0}.error{background:#fef2f2;color:#991b1b;padding:10px;border-radius:8px}.pagination button,.section-head button{background:#fff;color:#292524;border:1px solid #d6d3d1;padding:7px 10px;border-radius:8px}.pagination button:disabled{opacity:.45}@media(max-width:390px){.report{padding:10px}.chart-wrap,.details{padding:8px}.chart button{grid-template-columns:minmax(80px,104px) minmax(0,1fr) 24px;gap:4px}.lead>span:last-child{max-width:90px;flex-shrink:1}}
</style>
