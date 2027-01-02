<script lang="ts">
  import { onDestroy } from 'svelte';
  import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { canAccessModule } from '../../permissions/rbac';
  import {sameExhibitionLocation} from '../../../functions/src/exhibition/multiExhibitionPolicy';
  import {ALL_EXHIBITIONS,UNASSIGNED_EXHIBITION,buildExhibitionReportGroups} from './exhibitionReportGrouping';

  let {embedded=false}:{embedded?:boolean}=$props();
  type Event = { id:string; eventName:string; venue:string; city:string; state?:string; startDate:string; endDate:string; status:string; dailySalesTarget?:number; isPosConfig?:boolean };
  type Sale = { id:string; invoiceNo:string; exhibitionId?:string; exhibitionName?:string; channel:string; status:string; saleDate:string; createdAt?:any; originalSaleCreatedAt?:any; total:number; paidAmount?:number; paymentMode:string; paymentStatus?:string; paymentBreakdown?:{method:string;amount:number}[]; items:{productId?:string;productName?:string;sku?:string;quantity?:number;lineTotal?:number;isFree?:boolean}[] };
  type Expense = {id:string;expenseDate:string;businessUnit:string;exhibitionId?:string;exhibitionName?:string;totalAmount:number;description?:string;category?:string};
  let events = $state<Event[]>([]);
  let sales = $state<Sale[]>([]);
  let expenses = $state<Expense[]>([]);
  let selectedEventId = $state('');
  let loading = $state(true);
  let authorized = $state(false);
  let error = $state('');
  let lastUpdated = $state('');
  let targetDraft = $state('');
  let savingTarget = $state(false);
  let notice = $state('');
  let unsubEvents:(()=>void)|null = null;
  let unsubSales:(()=>void)|null = null;
  let unsubExpenses:(()=>void)|null = null;
  let unsubInvoiceSettings:(()=>void)|null = null;
  let deskEvents:Event[] = [];
  let posEvent:Event|null = null;
  let currentRole = $state('');
  let periodPreset = $state('event');
  let customStart = $state(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date()));
  let customEnd = $state(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date()));

  const money = (n:number) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(Number.isFinite(n)?n:0);
  const dateOf = (s:Sale) => {
    if (s.saleDate) return String(s.saleDate).slice(0,10);
    try { return s.createdAt?.toDate ? s.createdAt.toDate().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}) : ''; } catch { return ''; }
  };
  const selectedEvent = $derived(events.find(e=>e.id===selectedEventId) ?? null);
  const combined=$derived(selectedEventId===ALL_EXHIBITIONS);
  const historical=$derived(selectedEventId===UNASSIGNED_EXHIBITION||!!selectedEvent?.isPosConfig);
  const reportGroups=$derived(buildExhibitionReportGroups(events,sales,expenses));
  const selectedGroup=$derived(reportGroups.find(g=>g.id===(historical?UNASSIGNED_EXHIBITION:selectedEventId)));
  const eventSales=$derived(combined?reportGroups.flatMap(g=>g.sales):selectedGroup?.sales??[]);
  const allSelectedExpenses=$derived(combined?reportGroups.flatMap(g=>g.expenses):selectedGroup?.expenses??[]);
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());
  const shiftDate = (value:string,days:number) => { const d=new Date(value+'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10); };
  const selectedDates=$derived([...eventSales.map(dateOf),...allSelectedExpenses.map(e=>String(e.expenseDate??'').slice(0,10))].filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)).sort());
  const eventStart = $derived(combined||historical?selectedDates[0]??today:selectedEvent?.startDate??today);
  const eventEnd = $derived(combined||historical?selectedDates.at(-1)??today:selectedEvent?.endDate??today);
  const yesterday = $derived(shiftDate(today,-1));
  const rangeStart = $derived(periodPreset==='event'?eventStart:periodPreset==='custom'?customStart:periodPreset==='today'?today:periodPreset==='yesterday'?yesterday:shiftDate(today,-1));
  const rangeEnd = $derived(periodPreset==='event'?eventEnd:periodPreset==='custom'?customEnd:periodPreset==='yesterday'?yesterday:today);
  const inPeriod=(date:string)=>periodPreset==='event'&&(combined||historical)||date>=rangeStart&&date<=rangeEnd;
  const reportSales = $derived(eventSales.filter(s=>inPeriod(dateOf(s))));
  const todaySales = $derived(eventSales.filter(s=>dateOf(s)===today));
  const revenue = $derived(reportSales.reduce((n,s)=>n+(Number(s.total)||0),0));
  const todayRevenue = $derived(todaySales.reduce((n,s)=>n+(Number(s.total)||0),0));
  const bills = $derived(reportSales.length);
  const eventExpenses=$derived(allSelectedExpenses.filter(e=>inPeriod(String(e.expenseDate??'').slice(0,10))));
  const comparedGroups=$derived(buildExhibitionReportGroups(events,reportSales,eventExpenses));
  const unassignedGroup=$derived(reportGroups.find(g=>g.id===UNASSIGNED_EXHIBITION));
  const expenseTotal = $derived(eventExpenses.reduce((n,e)=>n+(Number(e.totalAmount)||0),0));
  const grossLessExpenses = $derived(revenue-expenseTotal);
  const units = $derived(reportSales.reduce((n,s)=>n+(s.items??[]).reduce((q,i)=>q+(Number(i.quantity)||0),0),0));
  const averageBill = $derived(bills?revenue/bills:0);
  const target = $derived(Math.max(0,Number(selectedEvent?.dailySalesTarget)||0));
  const targetPct = $derived(target?Math.min(100,Math.round(todayRevenue/target*100)):0);
  const productRows = $derived(reportSales.flatMap(s=>s.items??[]).reduce((rows,item)=>{
    const key=String(item.productId||item.sku||item.productName||'unknown');
    const existing=rows.find(r=>r.key===key);
    if(existing){existing.qty+=Number(item.quantity)||0;existing.revenue+=Number(item.lineTotal)||0;}
    else rows.push({key,name:String(item.productName||'Unknown product'),sku:String(item.sku||''),qty:Number(item.quantity)||0,revenue:Number(item.lineTotal)||0});
    return rows;
  },[] as {key:string;name:string;sku:string;qty:number;revenue:number}[]).sort((a,b)=>b.qty-a.qty));
  const paymentRows = $derived(reportSales.reduce((rows,s)=>{
    const parts=Array.isArray(s.paymentBreakdown)&&s.paymentBreakdown.length?s.paymentBreakdown:[{method:s.paymentMode||'Unspecified',amount:Number(s.paidAmount??(s.paymentStatus==='unpaid'?0:s.total))||0}];
    for(const p of parts){const key=String(p.method||'Other');const found=rows.find(x=>x.method===key);if(found)found.amount+=Number(p.amount)||0;else rows.push({method:key,amount:Number(p.amount)||0});}
    return rows;
  },[] as {method:string;amount:number}[]).sort((a,b)=>b.amount-a.amount));
  const hourRange = (hourSort:number) => {
    const start = new Date(Date.UTC(2020,0,1,hourSort));
    const end = new Date(Date.UTC(2020,0,1,hourSort+1));
    const format = new Intl.DateTimeFormat('en-IN',{hour:'numeric',hour12:true,timeZone:'UTC'});
    return format.format(start)+' – '+format.format(end);
  };
  // Aggregate the selected reporting period by clock hour, across all exhibition dates.
  const hourlyRows = $derived(reportSales.reduce((rows,s)=>{
    const at=s.originalSaleCreatedAt??s.createdAt;
    const d=at?.toDate?at.toDate():null;
    if(!d)return rows;
    const hour=new Intl.DateTimeFormat('en-IN',{hour:'numeric',hour12:true,timeZone:'Asia/Kolkata'}).format(d);
    const hourSort=Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hour12:false,timeZone:'Asia/Kolkata'}).format(d));
    const found=rows.find(x=>x.hourSort===hourSort);
    if(found){found.bills++;found.revenue+=Number(s.total)||0;}
    else rows.push({hour,hourSort,bills:1,revenue:Number(s.total)||0});
    return rows;
  },[] as {hour:string;hourSort:number;bills:number;revenue:number}[]).sort((a,b)=>a.hourSort-b.hourSort));
  const dailyRows = $derived(reportSales.reduce((rows,s)=>{
    const d=dateOf(s);if(!d)return rows;const found=rows.find(x=>x.date===d);if(found){found.revenue+=Number(s.total)||0;found.bills++;}else rows.push({date:d,revenue:Number(s.total)||0,bills:1});return rows;
  },[] as {date:string;revenue:number;bills:number}[]).sort((a,b)=>a.date.localeCompare(b.date)));
  const weekdayRows = $derived((()=>{
    const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    const rows=days.map((day,index)=>({day,index,revenue:0,bills:0,daysCount:0}));
    const seen=new Set<string>();
    for(const sale of reportSales){
      const date=dateOf(sale);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date))continue;
      const weekday=new Date(date+'T00:00:00Z').getUTCDay();
      const row=rows[weekday];if(!row)continue;
      row.revenue+=Number(sale.total)||0;
      row.bills++;
      if(!seen.has(date)){row.daysCount++;seen.add(date);}
    }
    // Compare like-for-like: average revenue per occurrence of each weekday.
    for(const row of rows) row.revenue=row.daysCount?row.revenue/row.daysCount:0;
    return rows;
  })());
  const bestWeekday = $derived(weekdayRows.filter(row=>row.daysCount>0).sort((a,b)=>b.revenue-a.revenue)[0]??null);
  const canSetTarget = $derived(!!selectedEvent&&['super_admin','owner','manager'].includes(currentRole) && !selectedEvent?.isPosConfig && selectedEvent?.status!=='closed');

  function subscribe() {
    if(!db||!auth?.currentUser)return;
    loading=true;error='';
    unsubEvents?.();unsubSales?.();unsubExpenses?.();unsubInvoiceSettings?.();
    const refreshEvents=()=>{
      const merged=[...deskEvents];
      if(posEvent && !deskEvents.some(e=>sameExhibitionLocation(e,posEvent!))) merged.push(posEvent);
      events=merged.sort((a,b)=>b.startDate.localeCompare(a.startDate));
      if(![ALL_EXHIBITIONS,UNASSIGNED_EXHIBITION].includes(selectedEventId)&&!events.some(e=>e.id===selectedEventId))selectedEventId=events.find(e=>e.status==='active'&&!e.isPosConfig)?.id??events.find(e=>!e.isPosConfig)?.id??ALL_EXHIBITIONS;
      targetDraft=String(events.find(e=>e.id===selectedEventId)?.dailySalesTarget??'');
      loading=false;
    };
    unsubEvents=onSnapshot(collection(db,'exhibitionEvents'),snap=>{
      deskEvents=snap.docs.map(d=>({id:d.id,...d.data()} as Event));
      refreshEvents();
    },e=>{error=e.message;loading=false;});
    unsubInvoiceSettings=onSnapshot(doc(db,'businessSettings','invoice'),snap=>{
      const raw=snap.exists()?snap.data().activeExhibition as Record<string,any>|undefined:undefined;
      if(raw?.enabled===true && String(raw.name??'').trim() && String(raw.startDate??'') && String(raw.endDate??'')){
        posEvent={id:'__pos_active_exhibition__',eventName:String(raw.name).trim(),venue:String(raw.venue??''),city:String(raw.city??''),state:String(raw.state??'Karnataka'),startDate:String(raw.startDate),endDate:String(raw.endDate),status:'active',isPosConfig:true};
      }else posEvent=null;
      refreshEvents();
    },e=>{error=e.message;loading=false;});
    unsubSales=onSnapshot(query(collection(db,'sales'),where('channel','==','exhibition')),snap=>{
      sales=snap.docs.map(d=>({id:d.id,...d.data()} as Sale));
      lastUpdated=new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    },e=>{error=e.message;});
    unsubExpenses=onSnapshot(query(collection(db,'expenses'),where('businessUnit','==','exhibition')),snap=>{
      expenses=snap.docs.map(d=>({id:d.id,...d.data()} as Expense));
      lastUpdated=new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    },e=>{error=e.message;});
  }
  async function init(){
    if(!db||!auth?.currentUser){loading=false;error='Sign in to view exhibition performance.';return;}
    try{
      const profile=await import('firebase/firestore').then(m=>m.getDoc(doc(db!,'users',auth!.currentUser!.uid)));
      if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'exhibitionAnalytics'))throw new Error('Your role does not have access to Exhibition Performance.');
      currentRole=String(profile.data().role??'');authorized=true;subscribe();
    }catch(e){error=e instanceof Error?e.message:'Unable to load exhibition dashboard.';loading=false;}
  }
  async function saveTarget(){
    if(!functions||!selectedEvent||!canSetTarget||savingTarget)return;
    const value=Number(targetDraft);
    if(!Number.isFinite(value)||value<0||value>100000000){error='Enter a valid daily target amount.';return;}
    savingTarget=true;error='';notice='';
    try{const result=await httpsCallable<{eventId:string;target:number},{saved:boolean}>(functions,'saveExhibitionDailyTarget')({eventId:selectedEvent.id,target:value});if(!result.data.saved)throw new Error('Daily target save could not be confirmed.');notice='Daily target saved.';}
    catch(e){error=e instanceof Error?e.message:'Unable to save target.';}
    finally{savingTarget=false;}
  }
  if(auth) observeComponentAuth(auth,()=>void init());
  else { loading=false; error='Firebase Authentication is not configured.'; }
  onDestroy(()=>{unsubEvents?.();unsubSales?.();unsubExpenses?.();unsubInvoiceSettings?.();});
</script>

<svelte:head><title>Exhibition Performance · WELLWITH OS</title></svelte:head>
<div class="heading" class:embedded><div>{#if !embedded}<p class="eyebrow">FIELD SALES INTELLIGENCE</p>{/if}{#if embedded}<h2>Performance</h2>{:else}<h1>Exhibition Performance</h1>{/if}{#if !embedded}<p class="muted">Live sales performance for each configured exhibition.</p>{/if}</div><div class="live"><i></i> LIVE {#if lastUpdated}<small>Updated {lastUpdated}</small>{/if}</div></div>
{#if error}<div class="alert" role="alert">{error}</div>{/if}{#if notice}<div class="notice" role="status">{notice}</div>{/if}
{#if loading}<section class="panel">Loading exhibition performance…</section>{:else if !authorized}<section class="panel">Exhibition dashboard access is unavailable.</section>{:else}
  <section class="toolbar panel report-filter" aria-label="Exhibition report filters">
    <div class="filter-grid"><label>Exhibition<select bind:value={selectedEventId} onchange={(e)=>{targetDraft=String(events.find(event=>event.id===e.currentTarget.value)?.dailySalesTarget??'');}}><option value={ALL_EXHIBITIONS}>All exhibitions · combined</option><option value={UNASSIGNED_EXHIBITION}>Unassigned / historical</option>{#each events.filter(e=>!e.isPosConfig) as event (event.id)}<option value={event.id}>{event.eventName} · {event.city} ({event.startDate} – {event.endDate})</option>{/each}</select></label>
    <label>Period<select bind:value={periodPreset}><option value="event">{combined||historical?"All recorded dates":"Entire exhibition"}</option><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="last2">Last 2 days</option><option value="custom">Custom date range</option></select></label>
    {#if periodPreset==='custom'}<label>From<input type="date" bind:value={customStart} min={eventStart} max={eventEnd}/></label><label>To<input type="date" bind:value={customEnd} min={customStart>eventStart?customStart:eventStart} max={eventEnd}/></label>{/if}</div>
    <div class="event-meta"><span><strong>{combined?'Combined exhibition performance':historical?'Unassigned / historical':selectedEvent?.venue}</strong><small>{combined?'Exact event totals plus separate historical bucket':historical?'No event inferred from names or dates':selectedEvent?.status?.toUpperCase()+' · '+selectedEvent?.city}</small></span><b class="report-dates">{rangeStart} to {rangeEnd}</b></div>
  </section>
  {#if selectedEvent||combined||historical}
    <div class="metrics">
      <article class="metric primary"><span>{periodPreset==='today'?"Today's revenue":"Revenue in selected period"}</span><strong>{money(revenue)}</strong><small>{bills} completed bills · {rangeStart} to {rangeEnd}</small></article>
      {#if periodPreset!=='today'}<article class="metric"><span>Today's revenue</span><strong>{money(todayRevenue)}</strong><small>{todaySales.length} bills today · target tracking</small></article>{/if}
      <article class="metric"><span>Average bill value</span><strong>{money(averageBill)}</strong><small>Revenue ÷ completed bills</small></article>
      <article class="metric"><span>Units sold</span><strong>{units.toLocaleString('en-IN')}</strong><small>{productRows.length} different products sold</small></article>
      <article class="metric"><span>Exhibition expenses</span><strong>{money(expenseTotal)}</strong><small>{eventExpenses.length} expense entries · selected period</small></article>
      <article class="metric primary"><span>Gross billed less linked expenses (not net profit)</span><strong>{money(grossLessExpenses)}</strong><small>Gross billed amount − recorded linked expenses</small></article>
    </div>
    {#if combined}<section class="panel"><h2>Exhibition comparison</h2><p class="muted">Every completed invoice and linked expense appears in exactly one row. Records without a known event ID remain separate.</p><div class="table-wrap"><table><thead><tr><th>Exhibition</th><th>Bills</th><th>Gross billed</th><th>Expenses</th><th>Billed less expenses</th></tr></thead><tbody>{#each comparedGroups as g (g.id)}<tr><td><strong>{g.eventName}</strong>{#if g.id!==UNASSIGNED_EXHIBITION}<small>{events.find(e=>e.id===g.id)?.venue} · {events.find(e=>e.id===g.id)?.city}</small>{/if}</td><td>{g.bills}</td><td>{money(g.revenue)}</td><td>{money(g.expenseTotal)}</td><td>{money(g.revenue-g.expenseTotal)}</td></tr>{/each}</tbody></table></div></section>{/if}
    {#if historical}<p class="notice" role="status">Historical records with missing or unknown exhibition IDs are not assigned to an event automatically.</p>{:else if !combined&&unassignedGroup&&(unassignedGroup.bills||unassignedGroup.expenses.length)}<p class="muted">{unassignedGroup.bills} historical bill(s) and {unassignedGroup.expenses.length} historical expense(s) remain separate in the Unassigned / historical report.</p>{/if}
    {#if !combined&&!historical}<details class="panel accordion target-accordion"><summary class="accordion-heading"><span class="accordion-label"><span class="eyebrow">DAILY SALES TARGET</span><strong>{target?money(todayRevenue)+" / "+money(target):"Set a daily target"}</strong><small>{target?targetPct+"% achieved":"Configure daily target"}</small></span><span class="accordion-chevron">⌄</span></summary><div class="accordion-content"><div class="target-panel"><div><p class="eyebrow">DAILY SALES TARGET</p><h2>{target?money(todayRevenue)+' / '+money(target):'Set a daily target'}</h2><p class="muted">{target?targetPct+'% achieved · '+money(Math.max(0,target-todayRevenue))+' remaining':'Configure a target to track daily progress.'}</p></div>{#if canSetTarget}<form onsubmit={(e)=>{e.preventDefault();void saveTarget();}}><label>Target (₹)<input type="number" min="0" step="500" bind:value={targetDraft} placeholder="e.g. 25000"/></label><button disabled={savingTarget}>{savingTarget?'Saving…':'Save target'}</button></form>{:else if selectedEvent?.isPosConfig}<p class="muted">Daily target editing is available for events created in Exhibition Desk.</p>{:else if selectedEvent?.status==='closed'}<p class="muted">Closed exhibition targets cannot be changed.</p>{/if}</div></details>
    {#if target}<div class="progress"><div style={'width:'+targetPct+'%'}></div></div>{/if}{/if}
    <div class="columns"><details class="panel accordion"><summary class="accordion-heading"><span class="accordion-label"><span class="eyebrow">PRODUCT MIX</span><strong>Best-selling products</strong><small>{productRows.length} SKUs</small></span><span class="accordion-chevron">⌄</span></summary><div class="accordion-content">{#if productRows.length}<div class="table-wrap"><table><thead><tr><th>Product</th><th>Units</th><th>Sales</th></tr></thead><tbody>{#each productRows.slice(0,12) as row (row.key)}<tr><td><strong>{row.name}</strong><small>{row.sku}</small></td><td>{row.qty}</td><td>{money(row.revenue)}</td></tr>{/each}</tbody></table></div>{:else}<p class="muted">No completed exhibition sales yet.</p>{/if}</div></details>
    <details class="panel accordion"><summary class="accordion-heading"><span class="accordion-label"><span class="eyebrow">PAYMENT COLLECTIONS</span><strong>Payment method split</strong></span><span class="accordion-chevron">⌄</span></summary><div class="accordion-content">{#if paymentRows.length}{#each paymentRows as row (row.method)}<div class="payment-row"><span>{row.method}</span><strong>{money(row.amount)}</strong><div class="bar"><i style={'width:'+(revenue?Math.min(100,row.amount/revenue*100):0)+'%'}></i></div></div>{/each}{:else}<p class="muted">No payment data yet.</p>{/if}</div></details></div>
    <div class="columns"><details class="panel accordion"><summary class="accordion-heading"><span class="accordion-label"><span class="eyebrow">HOURLY PERFORMANCE</span><strong>Revenue by hour</strong><small>Combined totals across exhibition dates</small></span><span class="accordion-chevron">⌄</span></summary><div class="accordion-content">{#if hourlyRows.length}{#each hourlyRows as row (row.hourSort)}<div class="hour-row"><span>{hourRange(row.hourSort)}</span><div class="hour-detail"><div class="bar"><i style={'width:'+Math.max(4,row.revenue/Math.max(1,...hourlyRows.map(x=>x.revenue))*100)+'%'}></i></div><small>{row.bills} {row.bills===1?'bill':'bills'}</small></div><strong>{money(row.revenue)}</strong></div>{/each}{:else}<p class="muted">No timestamped sales in this period.</p>{/if}</div></details>
    <details class="panel accordion"><summary class="accordion-heading"><span class="accordion-label"><span class="eyebrow">EVENT TREND</span><strong>Daily sales</strong><small>{dailyRows.length} days in selected period</small></span><span class="accordion-chevron">⌄</span></summary><div class="accordion-content">{#if dailyRows.length}{#each dailyRows as row (row.date)}<div class="daily-row"><span>{row.date}</span><strong>{money(row.revenue)}</strong><small>{row.bills} bills</small></div>{/each}{:else}<p class="muted">No completed sales recorded for this event.</p>{/if}</div></details></div>
    <details class="panel accordion weekday-accordion"><summary class="accordion-heading"><span class="accordion-label"><span class="eyebrow">WEEKDAY ANALYSIS</span><strong>Average revenue by weekday</strong><small>{bestWeekday?('Highest average: '+bestWeekday.day+' · '+money(bestWeekday.revenue)+' per day'):'No sales in selected period'}</small></span><span class="accordion-chevron">⌄</span></summary><div class="accordion-content">{#if bestWeekday}{#each weekdayRows as row (row.day)}<div class:weekday-best={row.day===bestWeekday.day && row.daysCount>0} class="weekday-row"><div class="weekday-name"><strong>{row.day}</strong>{#if row.day===bestWeekday.day && row.daysCount>0}<span class="weekday-tag">Highest</span>{/if}</div><div class="weekday-detail"><div class="bar"><i style={'width:'+(bestWeekday.revenue?Math.max(0,row.revenue/bestWeekday.revenue*100):0)+'%'}></i></div><small>Average per day · {row.daysCount} {row.daysCount===1?'occurrence':'occurrences'} · {row.bills} total bills</small></div><strong class="weekday-revenue">{money(row.revenue)}</strong></div>{/each}{:else}<p class="muted">No completed sales in this period.</p>{/if}</div></details>
    <p class="footnote">Sales are sourced from completed exhibition POS invoices. Event attribution uses the exact event ID; unassigned or unknown IDs remain separate, regardless of name or date. Gross billed less linked expenses is not net profit: it includes GST and does not account for returns, product cost or other actual expenses.</p>
  {/if}
{/if}

<style>
.heading{display:flex;justify-content:space-between;align-items:flex-end;gap:14px;margin-bottom:18px}.heading h1{margin:0;color:#263a2e;font-size:25px}.eyebrow{font-size:9px;letter-spacing:1.1px;font-weight:800;color:#718477;margin:0 0 6px}.muted{font-size:11px;color:#829087}.live{display:flex;align-items:center;gap:7px;color:#267348;font-size:10px;font-weight:800}.live i{width:7px;height:7px;background:#36a269;border-radius:50%;box-shadow:0 0 0 4px #e5f3e9}.live small{color:#89948d;font-weight:500}.panel{background:#fff;border:1px solid #e5ebe5;border-radius:12px;padding:16px;min-width:0}.alert,.notice{padding:11px 13px;border-radius:9px;margin-bottom:12px;font-size:11px}.alert{background:#fff1ef;color:#a43b2f}.notice{background:#edf7ef;color:#28683e}.toolbar{display:flex;align-items:end;justify-content:space-between;gap:14px;margin-bottom:14px}.toolbar label,.target-panel label{display:grid;gap:6px;font-size:10px;color:#536157;font-weight:700}.toolbar select,.target-panel input{min-width:230px;border:1px solid #dce4dc;border-radius:8px;padding:10px;background:#fff;color:#27382d}.event-meta{display:grid;text-align:right;gap:4px;font-size:10px;color:#738075}.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:11px;margin-bottom:13px}.metric{background:#fff;border:1px solid #e5ebe5;border-radius:12px;padding:15px;display:grid;gap:7px;min-width:0}.metric.primary{background:#f0f6f1;border-color:#dce9de}.metric span{font-size:10px;color:#6d7b70}.metric strong{font-size:22px;color:#2b4934;overflow-wrap:anywhere}.metric small{font-size:9px;color:#89948b}.period-panel{margin:0 0 13px}.period-heading{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px}.period-heading strong{font-size:12px;color:#344338}.period-heading>span{font-size:10px;color:#829087}.period-controls{display:flex;align-items:end;gap:10px;flex-wrap:wrap}.period-controls label{display:grid;gap:5px;font-size:10px;color:#536157;font-weight:700}.period-controls select,.period-controls input{border:1px solid #dce4dc;border-radius:8px;padding:9px;background:#fff;color:#27382d;font:inherit;min-width:150px}.target-panel{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:8px}.target-panel h2{font-size:18px;margin:0;color:#294332}.target-panel p{margin:5px 0 0}.target-panel form{display:flex;align-items:end;gap:8px}.target-panel button{background:#315d43;color:#fff;border:0;border-radius:8px;padding:10px 13px;font-size:10px;font-weight:700}.progress{height:7px;border-radius:9px;background:#e9eee9;overflow:hidden;margin:0 0 14px}.progress div{height:100%;background:#4b8c5e;border-radius:9px}.columns{display:grid;grid-template-columns:1fr 1fr;gap:13px;margin-top:13px}.panel-title{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}.panel-title h2{font-size:15px;color:#304236;margin:0}.panel-title>span{font-size:10px;color:#839087}.section-note{display:block;font-size:9px;color:#89948b;margin-top:4px}.accordion{padding:0;overflow:hidden}.accordion-heading{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;cursor:pointer;min-height:58px}.accordion-heading::-webkit-details-marker{display:none}.accordion-label{display:grid;gap:3px;min-width:0}.accordion-label .eyebrow{margin:0}.accordion-label strong{font-size:14px;color:#304236}.accordion-label small{font-size:9px;color:#89948b}.accordion-chevron{font-size:19px;color:#718477;transition:transform .18s ease}.accordion[open]>.accordion-heading{border-bottom:1px solid #edf1ed}.accordion[open]>.accordion-heading .accordion-chevron{transform:rotate(180deg)}.accordion-content{padding:14px 16px}.target-accordion{margin-bottom:10px}.target-accordion .accordion-content{padding-top:4px}.target-panel{display:flex;justify-content:space-between;align-items:center;gap:16px;margin:0}.target-panel h2{font-size:18px;margin:0;color:#294332}.target-panel p{margin:5px 0 0}.target-panel form{display:flex;align-items:end;gap:8px}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;font-size:10px}th{text-align:left;color:#849087;font-size:9px;font-weight:700;padding:8px;border-bottom:1px solid #edf0ed}td{padding:10px 8px;border-bottom:1px solid #f0f3f0;color:#536057}td strong{display:block;color:#344338}td small{display:block;color:#929b94;font-size:9px;margin-top:3px}.payment-row{display:grid;grid-template-columns:1fr auto;gap:6px 10px;padding:9px 0;border-bottom:1px solid #f0f3f0;font-size:10px}.payment-row strong{color:#344b39}.bar{height:6px;background:#edf1ed;border-radius:8px;overflow:hidden}.payment-row .bar{grid-column:1/-1}.bar i{display:block;height:100%;background:#6d9b78;border-radius:8px}.hour-row{display:grid;grid-template-columns:58px minmax(0,1fr) auto;align-items:center;gap:9px;padding:8px 0;font-size:10px;color:#667369}.hour-detail{display:grid;gap:5px}.hour-detail small{font-size:9px;color:#8a958d}.hour-row strong{text-align:right;white-space:nowrap;color:#344b39}.daily-row{display:grid;grid-template-columns:1fr auto auto;gap:12px;padding:9px 0;border-bottom:1px solid #f0f3f0;font-size:10px;color:#667369}.daily-row strong{color:#344b39}.daily-row small{color:#8a958d}.weekday-accordion{margin-top:13px}.weekday-row{display:grid;grid-template-columns:110px minmax(0,1fr) auto;align-items:center;gap:12px;padding:9px 8px;border-bottom:1px solid #f0f3f0;font-size:10px;color:#667369}.weekday-name{display:flex;align-items:center;gap:7px}.weekday-name strong{color:#46564a}.weekday-tag{font-size:8px;font-weight:800;color:#287347;background:#eaf4ec;padding:3px 6px;border-radius:5px}.weekday-detail{display:grid;gap:5px}.weekday-detail small{font-size:9px;color:#8a958d}.weekday-revenue{white-space:nowrap;color:#344b39}.weekday-best{background:#f2f7f2;border-radius:7px}.weekday-best .weekday-name strong,.weekday-best .weekday-revenue{color:#24653a}.footnote{font-size:9px;line-height:1.6;color:#8a958d;margin:13px 2px}.empty{text-align:center;padding:32px}.empty h2{font-size:17px;color:#344338}@media(max-width:760px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.columns{grid-template-columns:1fr}.toolbar,.target-panel{align-items:stretch;flex-direction:column}.period-heading{align-items:flex-start;flex-direction:column}.period-controls{align-items:stretch;flex-direction:column}.period-controls select,.period-controls input{width:100%;min-width:0}.toolbar select{width:100%;min-width:0}.event-meta{text-align:left}.target-panel form{align-items:stretch;flex-direction:column}.target-panel input{width:100%;min-width:0}.heading{align-items:flex-start;flex-direction:column}.metric strong{font-size:19px}}
.heading.embedded{margin:0 0 8px;gap:8px}.heading.embedded>div{flex:0 1 auto;min-width:0}.heading.embedded h1{font-size:18px}.toolbar{min-width:0}.toolbar select{max-width:100%;min-width:0}.event-meta{min-width:0;overflow-wrap:anywhere}
.heading,.heading.embedded{display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px;min-width:0}.heading h2{font-size:17px;letter-spacing:-.2px;margin:0;color:#294634}.live{gap:5px;flex-wrap:wrap;justify-content:flex-end;font-size:10px}.live small{font-size:10px}
.report-filter.toolbar{display:grid;gap:6px;margin:0 0 8px;padding:8px;border-color:#dce6df}.filter-grid{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:6px}.filter-grid label{display:grid;gap:3px;min-width:0;font-size:11px;color:#607166}.filter-grid select,.filter-grid input{box-sizing:border-box;width:100%;min-width:0;max-width:100%;min-height:38px;border:1px solid #dce6df;border-radius:8px;padding:6px 7px;background:white;color:#263a2e;font-size:13px;font:inherit}
.report-filter .event-meta{display:flex;align-items:flex-start;justify-content:space-between;gap:5px;flex-wrap:wrap;text-align:left;font-size:11px}.event-meta span{min-width:0}.event-meta strong,.event-meta small{display:block;overflow-wrap:anywhere;line-height:1.35}.event-meta small{font-size:10px}.event-meta .report-dates{font-size:10px;font-weight:650;color:#526458;white-space:normal;overflow-wrap:anywhere}
.metrics{gap:7px;margin:0 0 8px;grid-template-columns:repeat(4,minmax(0,1fr))}.metric{padding:9px;gap:4px;border-radius:10px;border-color:#dce6df}.metric.primary{background:#edf5ef;border-color:#cedfd2}.metric strong{font-size:clamp(17px,2.7vw,22px);line-height:1.15}.metric span{font-size:11px;line-height:1.25}.metric small{font-size:10px;line-height:1.35}
.columns{gap:8px;margin-top:8px}.accordion-heading{padding:10px 11px;min-height:46px;gap:8px}.accordion-label{gap:2px}.accordion-label strong{font-size:13px}.accordion-content{padding:10px 11px}.target-accordion{margin-bottom:8px}.weekday-accordion{margin-top:8px}
@media(max-width:760px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.filter-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.filter-grid label:first-child{grid-column:1/-1}.filter-grid:has(label:nth-child(3)) label:nth-child(2){grid-column:1/-1}.report-filter .event-meta{gap:4px}.metric strong{font-size:19px}}
@media(max-width:360px){.metric{padding:8px}.metric strong{font-size:17px}.metric small{font-size:9px}}
</style>