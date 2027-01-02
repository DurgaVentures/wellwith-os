<script lang="ts">
 import {onDestroy,untrack} from 'svelte';
 import {collection,doc,getDocFromServer,getDocsFromServer,query,where,limit} from 'firebase/firestore';
 import {auth,db} from '../../services/firebase/client';
 import {observeComponentAuth} from '../../services/firebase/componentAuth';
 import {eventDays,type Raw} from '../../../functions/src/exhibition/exhibitionPredictorMath';
 import {exhibitionPnl,type ExhibitionPnl,type PnlSources} from './exhibitionPnl';
 import {historicalMasterEligible,masterEstimateCohort,masterRequests,estimateHistoricalMaster,type HistoricalMasterEstimate} from './historicalMasterEstimate';
 import type {ManagerEvent} from './exhibitionManagerSummary';
 let {events,eventId='',role,onClose,onSelect}:{events:ManagerEvent[];eventId?:string;role?:unknown;onClose?:()=>void;onSelect?:(id:string)=>void}=$props();
 const permitted=$derived(['owner','super_admin','manager'].includes(String(role??'')));
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const cap=3000;
 const money=(n:number|null|undefined)=>n==null?'Unavailable':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n/100);
 const quantity=(n:number)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:6}).format(n);
 const pct=(n:number|null|undefined)=>n==null?'—':n.toFixed(2)+'%';
 let uid=$state(''),busy=$state(false),reports=$state<Record<string,ExhibitionPnl>>({}),masterEstimates=$state<Record<string,HistoricalMasterEstimate>>({}),masterErrors=$state<Record<string,string>>({}),errors=$state<Record<string,string>>({}),date=$state(''),daily=$state(false),edit=$state(false),generation=0,expensePending=$state(false);
 const canonical=$derived(events.filter(e=>!e.isPosConfig));
 const focus=$derived(canonical.find(e=>e.id===eventId));
 const report=$derived(eventId?reports[eventId]:null);
 const masterEstimate=$derived(eventId?masterEstimates[eventId]:null);
 if(auth)observeComponentAuth(auth,user=>{generation++;uid=user?.uid??'';reports={};masterEstimates={};masterErrors={};errors={};busy=false;edit=false;expensePending=false;});
 function raw(s:any):Raw{return {id:s.id,data:s.data()};}
 async function rows(name:string,...filters:ReturnType<typeof where>[]):Promise<Raw[]>{
  const snap=await getDocsFromServer(query(collection(db!,name),...filters,limit(cap+1)));
  if(snap.size>cap)throw Error('Source read limit exceeded. No partial profit shown.');
  return snap.docs.map(raw);
 }
 async function related(name:string,field:string,ids:string[]){
  const out:Raw[]=[];
  for(let i=0;i<ids.length;i+=30){
   out.push(...await rows(name,where(field,'in',ids.slice(i,i+30))));
   if(out.length>cap)throw Error('Linked source read limit exceeded. No partial profit shown.');
  }
  return out;
 }
 async function loadOne(e:ManagerEvent,asOf:string,ids:Set<string>,current:()=>boolean,productById:Map<string,Raw|null>,productBySku:Map<string,Raw[]>){
  if(!eventDays(e.startDate,e.endDate).length)throw Error('Exhibition dates need review.');
  const end=e.endDate<asOf?e.endDate:asOf;
  const [sales,expenses,rangeSales,rangeExpenses]=await Promise.all([rows('sales',where('exhibitionId','==',e.id)),rows('expenses',where('exhibitionId','==',e.id)),...(end>=e.startDate?[rows('sales',where('saleDate','>=',e.startDate),where('saleDate','<=',end)),rows('expenses',where('expenseDate','>=',e.startDate),where('expenseDate','<=',end))]:[Promise.resolve([] as Raw[]),Promise.resolve([] as Raw[])])]);
  if(!current())throw Error('Report selection changed.');
  const saleIds=sales.filter(s=>s.data.channel==='exhibition'&&s.data.exhibitionId===e.id).map(s=>s.id);
  const [credits,movements]=await Promise.all([related('customerCreditNotes','saleId',saleIds),related('inventoryMovements','sourceId',saleIds)]);
  if(!current())throw Error('Report selection changed.');
  const batchIds=[...new Set(movements.map(r=>r.data.batchId).filter((id):id is string=>typeof id==='string'&&!!id&&!id.includes('/')))];
  const batches:Raw[]=[];
  for(let i=0;i<batchIds.length;i+=30){
   const snaps=await Promise.all(batchIds.slice(i,i+30).map(id=>getDocFromServer(doc(db!,'inventoryBatches',id))));
   batches.push(...snaps.filter(s=>s.exists()).map(raw));
   if(!current())throw Error('Report selection changed.');
  }
  const sources:PnlSources={sales,expenses,rangeSales,rangeExpenses,credits,movements,batches};
  const actual=exhibitionPnl(e,asOf,sources,ids);
  let estimate:HistoricalMasterEstimate|null=null,estimateError='';
  if(historicalMasterEligible(e,asOf)&&actual.cogs===null&&actual.valid&&actual.bills){
   try{
    const cohort=masterEstimateCohort(e,asOf,sales,actual),ids=cohort.map(r=>r.id);
    // Targeted, bounded return evidence reads; no historical inventory re-scan.
    const [returns,progress]=await Promise.all([related('salesReturns','saleId',ids),related('salesReturnProgress','saleId',ids)]);
    if(!current())throw Error('Report selection changed.');
    const returned=new Set([...credits,...returns,...progress].map(r=>r.data.saleId));
    const remaining=cohort.filter(r=>!returned.has(r.id));
    const req=masterRequests(remaining);
    if(req.ids.length+req.skus.length>500)throw Error('Product lookup limit exceeded. Estimate unavailable.');
    const missingIds=req.ids.filter(id=>!productById.has(id)),missingSkus=req.skus.filter(sku=>!productBySku.has(sku));
    for(let i=0;i<missingIds.length;i+=30){
     const snaps=await Promise.all(missingIds.slice(i,i+30).map(id=>getDocFromServer(doc(db!,'products',id))));
     for(const snap of snaps)productById.set(snap.id,snap.exists()?raw(snap):null);
     if(!current())throw Error('Report selection changed.');
    }
    for(let i=0;i<missingSkus.length;i+=30){
     const group=missingSkus.slice(i,i+30),matched=await rows('products',where('sku','in',group));
     for(const sku of group)productBySku.set(sku,matched.filter(r=>r.data.sku===sku));
     if(!current())throw Error('Report selection changed.');
    }
    const masters=new Map<string,Raw>();
    for(const r of [...req.ids.map(id=>productById.get(id)),...req.skus.flatMap(sku=>productBySku.get(sku)??[])])if(r)masters.set(r.id,r);
    estimate=estimateHistoricalMaster(e,asOf,sales,actual,[...masters.values()],credits,returns,progress);
   }catch(e){if(current())estimateError=e instanceof Error?e.message:'Current Product Master or return evidence unavailable.';}
  }
  return {actual,estimate,estimateError};
 }
 async function load(){
  if(!db||!uid||!permitted||busy)return;
  const actor=uid,g=++generation,asOf=today(),targets=eventId?canonical.filter(e=>e.id===eventId):canonical.filter(e=>e.startDate<=asOf);
  busy=true;reports={};masterEstimates={};masterErrors={};errors={};date=asOf;
  const current=()=>g===generation&&auth?.currentUser?.uid===actor;
  try{
   const productById=new Map<string,Raw|null>(),productBySku=new Map<string,Raw[]>();
   for(const e of targets){
    if(!current())return;
    try{const r=await loadOne(e,asOf,new Set(canonical.map(e=>e.id)),current,productById,productBySku);if(current()){reports={...reports,[e.id]:r.actual};if(r.estimate)masterEstimates={...masterEstimates,[e.id]:r.estimate};if(r.estimateError)masterErrors={...masterErrors,[e.id]:r.estimateError};}}
    catch(err){if(current())errors={...errors,[e.id]:err instanceof Error?err.message:'Evidence unavailable'};}
   }
  }finally{if(current())busy=false;}
 }
 $effect(()=>{const actor=uid,id=eventId,allowed=permitted;if(actor&&id&&allowed){generation++;busy=false;reports={};masterEstimates={};masterErrors={};errors={};daily=false;edit=false;expensePending=false;untrack(()=>void load());}else{generation++;busy=false;reports={};masterEstimates={};masterErrors={};errors={};}});
 onDestroy(()=>{generation++;});
 const csv=(v:unknown)=>'"'+String(v??'').replaceAll('"','""').replace(/^[=+\-@]/,"'$&")+'"';
 function download(){
  const lines=[['Exhibition','Date / total','Bills','Gross incl GST INR','Credits incl GST INR','Net revenue excl GST INR','Recorded batch COGS INR','Gross profit INR','Recorded operating expenses INR','Net profit on recorded expenses INR','Margin %','Basis'],...canonical.filter(e=>reports[e.id]).flatMap(e=>{const r=reports[e.id],a=(n:number|null)=>n===null?'Unavailable':(n/100).toFixed(2),line=(label:string,d:typeof r|typeof r.days[number])=>[e.eventName,label,d.bills,a(d.gross),a(d.credits),a(d.revenue),a(d.cogs),a(d.grossProfit),a(d.expenses),a(d.netProfit),d.margin===null?'Unavailable':d.margin.toFixed(2),'Recorded evidence only; not final tax or settlement close'+(r.exceptionRows.length?'; '+r.exceptionRows.length+' linked exception(s), in-date cohort only and full net profit withheld':'')];const m=masterEstimates[e.id];return [line('Full event through '+date,r),...(m?[[e.eventName,'CURRENT PRODUCT MASTER IN-DATE ESTIMATE',m.coveredBills,a(m.coveredMasterSellingPaise),'Unavailable','Not GST-reconciled',a(m.coveredMasterCostPaise),a(m.coveredSpreadPaise),a(m.recordedExpensesPaise),a(m.inDateEstimatePaise),'Not accounting margin','Master selling less purchase cost on exact covered historical quantities; not actual or GST-exclusive profit; '+m.coveredBills+' of '+m.eligibleBills+' invoices']]:[]),...(eventId?r.days.map(d=>line(d.date,d)):[]),...r.exceptionRows.map(x=>[e.eventName,'EXCLUDED: '+x.invoiceNo+' · '+x.date+' · '+x.id,1,a(x.gross),'Unavailable','Unavailable','Unavailable','Unavailable','Unavailable','Unavailable','Unavailable',x.reason])];})];
  const url=URL.createObjectURL(new Blob([lines.map(row=>row.map(csv).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='WELLWITH-exhibition-pnl-'+date+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
</script>
{#if permitted}
<section class="pnl" aria-label="Exhibition profit and loss">
 <header><div><h3>{focus?'Full event profit & loss':'Exhibition profit comparison'}</h3><small>Actual linked evidence · {date||'on demand'}</small></div><div class="buttons">{#if !eventId&&onClose}<button onclick={onClose}>Close</button>{/if}<button onclick={load} disabled={busy||!uid||expensePending}>{busy?'Loading…':eventId?'Refresh P&L':'Load all completed / live events'}</button>{#if Object.keys(reports).length&&!busy}<button onclick={download}>Download CSV</button>{/if}</div></header>
 {#if focus}<button class="primary" onclick={()=>edit=!edit} disabled={busy||expensePending}>{edit?'Hide expense form':'＋ Add expense'}</button>
   {#if edit}{#await import('../expenses/Expenses.svelte')}<p>Opening existing expense entry…</p>{:then module}{@const Entry=module.default}<Entry exhibitionEntry={focus} onEntrySaved={()=>{edit=false;expensePending=false;void load();}} onEntryPending={p=>expensePending=p}/>{:catch}<p>Expense entry unavailable. Use Expenses.</p>{/await}{/if}
 {/if}
 {#if busy}<p role="status">Checking invoice, credit, inventory movement and expense evidence…</p>{/if}
 {#if focus&&errors[eventId]}<p class="warning" role="alert">{errors[eventId]}</p>{/if}
 {#if report}
  <p class="basis">{focus?.startDate} – {focus?.endDate} · {report.bills??'Unavailable'} exact linked in-date completed bills. Credits through {date}.</p>
  {#if !report.valid}<p class="warning">{report.reason}</p>{/if}
  {#if report.exceptionRows.length}<div class="warning"><b>{report.exceptionRows.length} exact linked invoice exception(s) · {money(report.exceptionGross)} billed</b><p>Excluded from the displayed date cohort. Full event net profit is withheld until these links or dates are reviewed; no records have been changed.</p></div><details><summary>Review invoice exceptions</summary><ul>{#each report.exceptionRows as e (e.id)}<li><span>{e.invoiceNo}<small>{e.date} · {e.reason}</small><small>Record ID: {e.id}</small></span><b>{money(e.gross)}</b></li>{/each}</ul></details>{/if}
  {#if !report.expenseComplete}<p class="warning">{report.expenseReason}</p>{/if}
  {#if report.revenue===null&&report.valid}<p class="warning">GST or linked credit evidence is missing or inconsistent. Net sales and affected profit are unavailable.</p>{/if}
  <div class="metrics"><article><small>In-date net sales (excl GST, after credits)</small><b>{money(report.revenue)}</b><span>In-date gross invoices {money(report.gross)} · credits {money(report.credits)}</span></article><article><small>Recorded batch cost sold</small><b>{money(report.cogs)}</b><span>Exact sale-out movements; no master-price estimate</span></article><article><small>Gross profit</small><b>{money(report.grossProfit)}</b></article><article><small>Recorded operating expenses</small><b>{money(report.expenses)}</b><span>{report.expenseCount} entries · paid and unpaid</span></article><article class="net"><small>Net profit on recorded expenses</small><b>{money(report.netProfit)}</b><span>Margin {pct(report.margin)}</span></article></div>
  {#if report.unknownSales||report.unknownExpenses}<p class="warning">{report.unknownSales} unassigned / legacy bills and {report.unknownExpenses} unassigned expenses overlap these dates. They are not attributed to this event. Full net profit withheld until links are reviewed.</p>{/if}
  {#if report.heldCostDays}<p class="warning">{report.heldCostDays} day(s) have missing batch movements, cost, adjustments, shortage or return-cost evidence. Actual cost and affected profit are unavailable.</p>{/if}
  {#if report.rejectedExpenses}<p class="warning">{report.rejectedExpenses} rejected expense record(s) need review.</p>{/if}
  {#if !report.expenseCount}<p class="warning">No linked expenses recorded. Zero recorded expense is not evidence the event had no costs.</p>{:else if report.pendingExpenses}<p class="warning">{report.pendingExpenses} recorded expense(s) not yet approved · {money(report.pendingExpenseTotal)} operating amount. Included provisionally.</p>{/if}
  {#if report.capitalExpenses}<p>{report.capitalExpenses} capital expense(s) excluded from operating cost; depreciation not inferred.</p>{/if}
  {#if report.postEventCredits}<p>{report.postEventCredits} post-event credit note(s) included against the original invoice cohort.</p>{/if}
  {#if masterEstimate}
   <section class="master-estimate" aria-label="Historical Product Master profit estimate">
    <div class="estimate-header"><h3>Historical Product Master profit estimate</h3><span>Illustrative · current prices</span></div>
    <p>Requested estimate: sold quantity × (today’s Retail / loose-piece selling price − Purchase cost), less linked recorded expenses. Free goods have zero selling value. Only the older in-date invoice cohort is used.</p>
    <div class="metrics"><article><small>Master selling value · covered bills</small><b>{money(masterEstimate.coveredMasterSellingPaise)}</b></article><article><small>Master purchase cost · covered bills</small><b>{money(masterEstimate.coveredMasterCostPaise)}</b></article><article><small>Estimated product price spread</small><b>{money(masterEstimate.coveredSpreadPaise)}</b></article><article><small>Recorded event operating expenses</small><b>{money(masterEstimate.recordedExpensesPaise)}</b></article><article class="net"><small>Estimated in-date profit on stored Master prices</small><b>{money(masterEstimate.inDateEstimatePaise)}</b><span>Not GST-reconciled or actual batch profit</span></article></div>
    <p>{masterEstimate.coveredBills} of {masterEstimate.eligibleBills} in-date bills covered · {masterEstimate.freeLines} free item line(s) costed · {masterEstimate.heldBills} bill(s) held.</p>
    {#if masterEstimate.verifiedAliasLines}<p>{masterEstimate.verifiedAliasLines} historical product line(s) matched by verified unchanged Product Master IDs and exact legacy aliases. Original invoices and Master records remain unchanged.</p>{/if}
    {#if masterEstimate.unavailableReason}<p class="warning">{masterEstimate.unavailableReason}</p>{/if}
    {#if !masterEstimate.complete}<p class="warning">Full in-date estimate withheld: only the covered product spread is shown. Unmatched quantities, returns, expenses or ambiguous links are not guessed.</p>{/if}
    {#if masterEstimate.productRows.length}<details><summary>Product breakdown · {masterEstimate.productRows.length} SKUs</summary><ul>{#each masterEstimate.productRows as p (p.id)}<li><span>{p.name}<small>{p.sku} · {quantity(p.packs)} pack/unit{p.pieces?' + '+quantity(p.pieces)+' loose pieces':''}{p.freeLines?' · '+p.freeLines+' free line(s)':''}</small><small>Master retail {money(p.retailPaise)} · purchase {money(p.purchaseCostPaise)}{p.pieces?' · loose price '+money(p.piecePricePaise):''}</small><small>Selling {money(p.sellingPaise)} · cost {money(p.costPaise)}</small></span><b>{money(p.spreadPaise)}</b></li>{/each}</ul></details>{/if}
    {#if masterEstimate.identityReviews.length}<details><summary>Review unmatched historical products · {masterEstimate.identityReviews.length}</summary><p>Read-only saved product lines. Counts are per identity; some bills may have multiple lines. Candidate suggestions only use the Master rows already loaded for this report; the full catalogue has not been searched. Nothing is remapped.</p><ul>{#each masterEstimate.identityReviews as identity (identity.key)}<li><span>{identity.name||'Saved name missing'}<small>Saved SKU: {identity.sku||'Missing'} · unit {identity.unit||'Missing'} · sale unit {identity.saleUnit||'Not recorded'} · pieces/pack {identity.piecesPerPack??'Not recorded'}</small><small>Saved product ID: {identity.productId||'Missing'}</small>{#if identity.candidate}<small>Candidate only: {identity.candidate.name||'Name missing'} · SKU {identity.candidate.sku||'Missing'} · unit {identity.candidate.unit||'Missing'} · pieces/pack {identity.candidate.piecesPerPack??'Not recorded'}</small><small>{identity.candidate.kind} · ID {identity.candidate.id}</small>{:else}<small>{identity.candidateAmbiguous?'Multiple loaded candidates; do not infer a match.':'No matching row among the Master rows already loaded.'}</small>{/if}</span><b>{identity.bills} bills · qty {identity.quantity===null?'Unavailable':quantity(identity.quantity)}</b></li>{/each}</ul></details>{/if}
    {#if Object.keys(masterEstimate.heldReasons).length}<details><summary>Why bills are held</summary><ul>{#each Object.entries(masterEstimate.heldReasons) as [reason,n]}<li>{reason}<b>{n}</b></li>{/each}</ul></details>{/if}
    <small>Current Retail and piece prices follow POS GST-inclusive pricing; Purchase cost is used as entered, with no confirmed common tax basis. This is the requested stored-price calculation, not GST-exclusive accounts or historical transaction prices. Karavali and later use actual batch evidence only.</small>
   </section>
  {:else if masterErrors[eventId]}<p class="warning">Historical Product Master estimate unavailable: {masterErrors[eventId]}</p>{/if}
  <p class="basis">Recorded operating result only. Unrecorded costs, shared expenses and any unverified adjustments are not inferred. Not final accounting or bank settlement.</p>
  <button aria-expanded={daily} onclick={()=>daily=!daily}>{daily?'Hide daily breakdown':'Show daily breakdown'}</button>
  {#if daily}<div class="daily">{#each report.days as d}<article><b>{d.date}{d.outside?' · pre/post-event expense':''}</b><div><span>Net sales</span><strong>{money(d.revenue)}</strong><span>Batch COGS</span><strong>{money(d.cogs)}</strong><span>Gross profit</span><strong>{money(d.grossProfit)}</strong><span>Expenses</span><strong>{money(d.expenses)}</strong><span>Recorded net profit</span><strong>{money(d.netProfit)} · {pct(d.margin)}</strong></div></article>{/each}</div>{/if}
  <h3>Linked expense register</h3><ul>{#each report.expenseRows as e (e.id)}<li><span>{e.description||e.category||'Recorded expense'}<small>{e.date} · {e.category} · {e.review}{e.capital?' · capital':''}</small></span><b>{money(e.recorded)}</b></li>{:else}<li>No linked expenses recorded</li>{/each}</ul>
 {:else if !eventId}
  {#each canonical.filter(e=>e.startDate<=(date||today())) as e (e.id)}
   {@const r=reports[e.id]}
   <article class="comparison"><header><b>{e.eventName}</b><button onclick={()=>onSelect?.(e.id)} disabled={busy}>Open event</button></header><small>{e.startDate} – {e.endDate}</small>{#if errors[e.id]}<p class="warning">{errors[e.id]}</p>{:else if r}<div><span>Net sales <b>{money(r.revenue)}</b></span><span>Net profit <b>{money(r.netProfit)}</b></span><span>Expenses <b>{money(r.expenses)}</b></span><span>Margin <b>{pct(r.margin)}</b></span></div>{#if masterEstimates[e.id]}<small>Historical Master estimate (not GST-reconciled): {money(masterEstimates[e.id].inDateEstimatePaise)}</small>{/if}{#if r.exceptionRows.length||!r.expenseComplete||r.unknownSales||r.unknownExpenses||!r.expenseCount||r.heldCostDays||r.pendingExpenses||r.rejectedExpenses}<small>Incomplete or unreviewed evidence. Open event for details.</small>{/if}{:else}<small>Not loaded</small>{/if}</article>
  {/each}
 {/if}
</section>
{/if}
<style>
 .pnl{display:grid;gap:9px;min-width:0;color:#292524}.pnl header,.buttons,li{display:flex;gap:8px;justify-content:space-between;align-items:center;flex-wrap:wrap}.pnl h3,.pnl p{margin:0;font-size:13px}.pnl small,.pnl span,.basis{font-size:11px;color:#78716c}.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.metrics article,.comparison,.daily article{padding:10px;border:1px solid #e7e5e4;border-radius:10px;background:white;display:grid;gap:5px;min-width:0}.metrics b{font-size:17px;overflow-wrap:anywhere}.metrics .net{grid-column:1/-1;background:#fff7ed;border-color:#fed7aa}.net b{font-size:22px}.warning{padding:8px;border-radius:8px;background:#fff7ed}.pnl button{border:1px solid #e7e5e4;border-radius:8px;background:white;color:#292524;min-height:40px;font:inherit;font-weight:700;padding:8px;font-size:12px}.pnl button.primary{background:#c2410c;color:white;border-color:#c2410c}.pnl button:disabled{opacity:.6}.daily{display:grid;gap:6px}.daily article div{display:grid;grid-template-columns:1fr auto;gap:4px;font-size:12px}.comparison div{display:grid;grid-template-columns:1fr 1fr;gap:6px}.comparison div b{display:block}.pnl ul{display:grid;gap:4px;list-style:none;margin:0;padding:0}.pnl li{border-bottom:1px solid #e7e5e4;padding:8px}.pnl li small{display:block}.pnl li span{min-width:0;overflow-wrap:anywhere}.master-estimate{display:grid;gap:8px;background:#fafaf9;border:1px solid #e7e5e4;border-radius:12px;padding:9px;min-width:0}.estimate-header{display:flex;justify-content:space-between;align-items:center;gap:5px;flex-wrap:wrap}.estimate-header span{background:#fef3c7;color:#92400e;padding:4px 7px;border-radius:7px;font-weight:700}.pnl details{border:1px solid #e7e5e4;border-radius:8px;padding:8px;min-width:0}.pnl summary{font-size:12px;font-weight:700;cursor:pointer}.warning b{font-size:12px;overflow-wrap:anywhere}
</style>
