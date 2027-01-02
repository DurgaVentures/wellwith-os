<script lang="ts">
 import {onDestroy} from 'svelte';
 import BulkWarehouseTransfer from '../inventory/BulkWarehouseTransfer.svelte';
 import {collection,getDocsFromServer,query,where,limit} from 'firebase/firestore';
 import ExhibitionActualProfit from './ExhibitionActualProfit.svelte';
 import {isDate} from '../../../functions/src/exhibition/exhibitionPredictorMath';
 import {auth,db} from '../../services/firebase/client';
 import {observeComponentAuth} from '../../services/firebase/componentAuth';
 import {exhibitionManagerSummary,eventPhase,reviewedManagerShift,type ManagerEvent,type ManagerSale,type ManagerExpense,type ManagerStock,type ManagerShift} from './exhibitionManagerSummary';
 type Section='overview'|'staff'|'stock'|'billing'|'finance'|'closing';
 let {events,selectedEventId='',section='overview',role,onSelectEvent,onOpenSection,createOpen=false,createDisabled=false,onToggleCreate}: {events:ManagerEvent[];selectedEventId?:string;section?:Section;role?:unknown;onSelectEvent:(id:string)=>void;onOpenSection:(section:Section)=>void;createOpen?:boolean;createDisabled?:boolean;onToggleCreate?:()=>void}=$props();
 const cap=1000;
 const day=(date:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
 let today=$state(day(new Date())),days=$state(1),uid=$state(''),epoch=0,loading=$state(false),error=$state(''),updated=$state('');
 let sales=$state<ManagerSale[]>([]),expenses=$state<ManagerExpense[]>([]),stock=$state<ManagerStock[]>([]);
 let complete=$state({sales:false,expenses:false,stocks:false});
 let settlement=$state<ManagerShift[]|null>(null),settlementError=$state(''),settlementLoading=$state(false);
 const cache=new Map<string,{at:number;sales:ManagerSale[];expenses:ManagerExpense[];stock:ManagerStock[];complete:typeof complete}>();
 const start=$derived(day(new Date(new Date(today+'T12:00:00+05:30').getTime()-(days-1)*86400000)));
 const exactEvent=$derived(events.find(e=>!e.isPosConfig&&e.id===selectedEventId));
 const rangeStart=$derived(exactEvent?.startDate??start);
 const rangeEnd=$derived(exactEvent&&exactEvent.endDate<today?exactEvent.endDate:today);
 const sameReportDay=$derived(rangeStart===today&&rangeEnd===today);
 const result=$derived(exhibitionManagerSummary(events,sales,expenses,stock,today,rangeStart,rangeEnd,complete,exactEvent?.id??''));
 const dateExceptions=$derived(exactEvent?sales.filter(s=>s.exhibitionId===exactEvent.id&&s.channel==='exhibition'&&s.status==='completed'&&(!isDate(s.saleDate)||s.saleDate<exactEvent.startDate||s.saleDate>exactEvent.endDate||s.saleDate>today)):[]);
 const exceptionGross=$derived(complete.sales&&dateExceptions.every(s=>typeof s.total==='number'&&Number.isFinite(s.total)&&s.total>=0)?Math.round(dateExceptions.reduce((n,s)=>n+(s.total??0),0)*100)/100:null);
 const selected=$derived(result.rows.find(r=>r.event?.id===selectedEventId));
 const cash=(n:number|null|undefined)=>n==null?'Unavailable':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n);
 const count=(n:number|null|undefined)=>n==null?'Unavailable':n.toLocaleString('en-IN');
 if(auth)observeComponentAuth(auth,user=>{epoch++;uid=user?.uid??'';cache.clear();sales=[];expenses=[];stock=[];complete={sales:false,expenses:false,stocks:false};updated='';settlement=null;});
 function assign(d:{at:number;sales:ManagerSale[];expenses:ManagerExpense[];stock:ManagerStock[];complete:typeof complete}){sales=d.sales;expenses=d.expenses;stock=d.stock;complete=d.complete;updated=new Date(d.at).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'});}
 async function load(actor:string,from:string,to:string,force=false,eventId=''){
  if(!db||!actor)return;const g=++epoch,key=actor+':'+from+':'+to+':'+eventId,cached=cache.get(key);
  if(!force&&cached&&Date.now()-cached.at<60000){assign(cached);loading=false;return;}
  loading=true;error='';complete={sales:false,expenses:false,stocks:false};sales=[];expenses=[];stock=[];updated='';
  const current=()=>epoch===g&&auth?.currentUser?.uid===actor;
  const read=async(name:string,field:string,range:boolean)=>{const base=collection(db!,name);const snap=await getDocsFromServer(range?(eventId?query(base,where('exhibitionId','==',eventId),limit(cap+1)):query(base,where(field,'>=',from),where(field,'<=',to),limit(cap+1))):query(base,where(field,'==','exhibition'),limit(cap+1)));return {rows:snap.docs.slice(0,cap).map(d=>({...d.data(),id:d.id})),complete:snap.size<=cap};};
  const rows=await Promise.allSettled([read('sales','saleDate',true),read('expenses','expenseDate',true),read('inventoryBatches','warehouseId',false)]);
  if(!current())return;
  const get=(i:number)=>rows[i].status==='fulfilled'?(rows[i] as PromiseFulfilledResult<{rows:any[];complete:boolean}>).value:{rows:[],complete:false};
  const a=get(0),b=get(1),c=get(2),d={at:Date.now(),sales:a.rows.filter(s=>s.channel==='exhibition'),expenses:b.rows.filter(s=>s.businessUnit==='exhibition'),stock:c.rows,complete:{sales:a.complete,expenses:b.complete,stocks:c.complete}};
  if(!a.complete||!b.complete||!c.complete)error='Some records could not be fully verified (read unavailable or bounded limit reached). Affected totals are unavailable; partial lists are labelled.';
  if(a.complete&&b.complete&&c.complete){if(cache.size>=3)cache.delete(cache.keys().next().value!);cache.set(key,d);}
  assign(d);loading=false;
 }
 $effect(()=>{const actor=uid,from=rangeStart,to=rangeEnd,id=exactEvent?.id??'';if(actor)void load(actor,from,to,false,id);});
 let cashEpoch=0;
 async function loadSettlement(actor:string,id:string){
  const g=++cashEpoch;settlement=null;settlementError='';settlementLoading=true;
  if(!db||!actor||!id){settlementLoading=false;return;}
  try{
   const snap=await getDocsFromServer(query(collection(db,'cashierShifts'),where('eventId','==',id),limit(cap+1)));
   if(g!==cashEpoch||auth?.currentUser?.uid!==actor)return;
   if(snap.size>cap){settlementError='Shift history exceeds the read limit.';return;}
   settlement=snap.docs.map(d=>({...d.data(),id:d.id} as ManagerShift)).filter(s=>s.eventId===id);
  }catch{if(g===cashEpoch)settlementError='Settlement history is not available to this session.';}
  finally{if(g===cashEpoch)settlementLoading=false;}
 }
 $effect(()=>{const actor=uid,id=selectedEventId,s=section;if(actor&&id&&(s==='finance'||s==='closing'))void loadSettlement(actor,id);else {cashEpoch++;settlement=null;settlementLoading=false;}});
 function refresh(){today=day(new Date());void load(uid,rangeStart,rangeEnd,true,exactEvent?.id??'');if(selectedEventId&&(section==='finance'||section==='closing'))void loadSettlement(uid,selectedEventId);}
 const financeAllowed=$derived(['owner','super_admin','manager'].includes(String(role??'')));
 let showComparison=$state(false);
 const tabs:Section[]=['overview','staff','stock','billing','finance','closing'];
 const labels:Record<Section,string>={overview:'Overview',staff:'Staff & Attendance',stock:'Stock',billing:'Billing History',finance:'Finance & Profit',closing:'Closing & Reconciliation'};
 const phases=['Live','Closing','Upcoming','Completed'];
 let filter=$state('All');
 const filtered=$derived(result.rows.filter(r=>filter==='All'||eventPhase(r.event!,today)===filter).sort((a,b)=>phases.indexOf(eventPhase(a.event!,today))-phases.indexOf(eventPhase(b.event!,today))));
 const transferAllowed=$derived(['super_admin','owner','manager','inventory_manager'].includes(String(role??'')));
 type TransferLot={id:string;productName:string;sku:string;batchNo:string;expiryDate:string;remainingQty:number;status:string;warehouseId?:string;warehouseType?:string;exhibitionId?:string;openingStockClosed?:boolean;openingStockClosedId?:string};
 let transferRows=$state<TransferLot[]>([]),showTransfer=$state(false),transferBusy=$state(false),transferError=$state(''),transferNotice=$state(''),transferEventId=$state('');
 let transferEpoch=0;let transferPending=$state(false);
 async function openTransfer(){
  if(!db||!uid||!selectedEventId||!transferAllowed||transferBusy)return;
  const g=++transferEpoch,actor=uid,id=selectedEventId;transferBusy=true;transferError='';
  try{const snap=await getDocsFromServer(query(collection(db,'inventoryBatches'),where('warehouseId','in',['store','exhibition','online']),limit(cap+1)));
   if(g!==transferEpoch||auth?.currentUser?.uid!==actor||selectedEventId!==id)return;
   if(snap.size>cap){transferError='Stock source exceeds the dashboard limit. Open Inventory for the full transfer workspace.';return;}
   transferRows=snap.docs.map(d=>({...d.data(),id:d.id} as TransferLot));transferEventId=id;showTransfer=true;
  }catch{if(g===transferEpoch)transferError='Transfer data unavailable. Use the existing Inventory workspace.';}
  finally{if(g===transferEpoch)transferBusy=false;}
 }
 $effect(()=>{const actor=uid,id=selectedEventId,s=section;if(!actor||s!=='stock'||id!==transferEventId){transferEpoch++;showTransfer=false;transferRows=[];transferBusy=false;}});
 const attendanceAllowed=$derived(['super_admin','owner','hr'].includes(String(role??'')));
 type Attendance={id:string;staffUid?:string;employeeName?:string;status?:string;checkInSite?:{eventId?:string};checkOutSite?:{eventId?:string}};
 let attendance=$state<Attendance[]|null>(null),attendanceLoading=$state(false),attendanceError=$state('');let attendanceEpoch=0;
 async function loadAttendance(actor:string,id:string,date:string){
  const g=++attendanceEpoch;attendance=null;attendanceError='';attendanceLoading=true;
  if(!db||!actor||!id){attendanceLoading=false;return;}
  try{const snap=await getDocsFromServer(query(collection(db,'staffShiftSessions'),where('date','==',date),limit(cap+1)));
   if(g!==attendanceEpoch||auth?.currentUser?.uid!==actor)return;
   if(snap.size>cap){attendanceError='Attendance exceeds the read limit.';return;}
   attendance=snap.docs.map(d=>({...d.data(),id:d.id} as Attendance)).filter(r=>r.checkInSite?.eventId===id||r.checkOutSite?.eventId===id);
  }catch{if(g===attendanceEpoch)attendanceError='Attendance records unavailable.';}
  finally{if(g===attendanceEpoch)attendanceLoading=false;}
 }
 $effect(()=>{const actor=uid,id=selectedEventId,s=section,date=today,allowed=attendanceAllowed;if(actor&&id&&s==='staff'&&allowed)void loadAttendance(actor,id,date);else{attendanceEpoch++;attendance=null;attendanceLoading=false;}});

 onDestroy(()=>{epoch++;cashEpoch++;attendanceEpoch++;transferEpoch++;cache.clear();});
</script>

<section class="manager-overview" aria-label="Exhibition manager overview">
 <header class="head"><div>{#if selected}<h2>{selected.event?.eventName}</h2><small>{[selected.event?.venue,selected.event?.city,selected.event?.status].filter(Boolean).join(' · ')}</small>{:else}<span class="list-label">All events</span>{/if}</div><div class="head-actions"><button onclick={refresh} disabled={loading||!uid}>Refresh</button>{#if onToggleCreate}<button class="primary" onclick={onToggleCreate} disabled={createDisabled}>{createOpen?'Hide form':'+ Add exhibition'}</button>{/if}</div></header>
 {#if selected}<button class="back" disabled={transferPending} onclick={()=>onSelectEvent('')}>← Back to all exhibitions</button><nav class="actions event-sections" aria-label="Event sections">{#each tabs as t}<button aria-pressed={section===t} disabled={transferPending&&section!==t} onclick={()=>onOpenSection(t)}>{labels[t]}</button>{/each}</nav>{/if}
 <div class="range">{#if exactEvent}<div><b>Exhibition dates</b><small>{exactEvent.startDate} – {exactEvent.endDate} · inclusive India business dates{#if today<exactEvent.startDate} · upcoming; no future sales included{:else if today<exactEvent.endDate} · through {today}{/if}</small></div>{:else}<label>Sales period <select bind:value={days}><option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select></label>{/if}<small>{updated?'Checked '+updated:'Awaiting verified records'}</small></div>
 {#if loading}<p role="status">Loading exhibition records…</p>{/if}
 {#if error}<p role="alert" class="warning">{error}</p>{/if}
 {#if exactEvent&&dateExceptions.length&&['overview','billing'].includes(section)}
 <details class="date-exceptions"><summary>{dateExceptions.length} linked invoice date exception(s) · {cash(exceptionGross)} billed · excluded from exhibition dates</summary><p>{complete.sales?'These completed invoices are linked to this event but are outside its dates or have an invalid date. No records changed.':'Partial exceptions only; source limits reached.'}</p><ul>{#each dateExceptions as row (row.id)}<li><span>{row.invoiceNo||row.id}<small>{row.saleDate||'Missing sale date'} · {isDate(row.saleDate)?row.saleDate>today?'After report date':'Outside exhibition dates':'Invalid sale date'}</small></span><b>{cash(row.total)}</b></li>{/each}</ul></details>
 {/if}
 {#if !selected||section==='overview'}
  <div class="metrics sales-summary" class:single={sameReportDay}><article><small>Today billed</small><strong>{cash(selected?selected.todaySales:result.combined.todaySales)}</strong><span>{count(selected?selected.todayBills:result.combined.todayBills)} bills</span></article>{#if !sameReportDay}<article><small>Period billed</small><strong>{cash(selected?selected.periodSales:result.combined.periodSales)}</strong><span>{count(selected?selected.periodBills:result.combined.periodBills)} bills</span></article>{/if}</div>
  {#if !selected}
   {#if financeAllowed}<button onclick={()=>showComparison=!showComparison}>{showComparison?'Hide profit comparison':'Compare exhibition P&L'}</button>{#if showComparison}<ExhibitionActualProfit {events} {role} onClose={()=>showComparison=false} onSelect={id=>{showComparison=false;onSelectEvent(id);onOpenSection('finance');}}/>{/if}{/if}
   <div class="actions status-filters" aria-label="Exhibition status">{#each ['All',...phases] as phase}<button aria-pressed={filter===phase} onclick={()=>filter=phase}>{phase}</button>{/each}</div><div class="cards">{#each filtered as row (row.event!.id)}<button class="event" onclick={()=>onSelectEvent(row.event!.id)}><span class="event-title"><strong>{row.event!.eventName}</strong><span class="phase" class:live={eventPhase(row.event!,today)==='Live'}>{eventPhase(row.event!,today)}</span></span><small>{row.event!.venue} · {row.event!.city} · {row.event!.startDate} – {row.event!.endDate}</small><div class="mini"><span>Today <b>{cash(row.todaySales)}</b></span>{#if !sameReportDay}<span>Period <b>{cash(row.periodSales)}</b></span>{/if}<span>Stock <b>{count(row.stockUnits)}</b></span><span>Staff <b>{count(row.staffCount)}</b></span><span>Expenses <b>{cash(row.recordedExpenses)}</b></span><span>Settlement <b>Open finance</b></span></div>{#if row.targetPct!==null}<small>{row.targetPct}% of daily target</small><progress max="100" value={Math.min(100,row.targetPct)}></progress>{/if}</button>{/each}</div>
   <p class="history">Unassigned / historical only: {cash(result.historical.periodSales)} · {count(result.historical.periodBills)} bills. Excluded from exact event totals.</p>
  {:else}<div class="metrics"><article><small>Saleable stock units</small><strong>{count(selected.stockUnits)}</strong></article><article><small>Assigned staff</small><strong>{count(selected.staffCount)}</strong></article><article><small>Recorded expenses</small><strong>{cash(selected.recordedExpenses)}</strong></article><article><small>Daily target</small><strong>{selected.targetPct===null?'Not available':selected.targetPct+'%'}</strong></article></div>{/if}
 {:else if section==='staff'}
  <h3>Assigned staff · {count(selected.staffCount)}</h3><p>Roster is recorded on this exact exhibition. For staff attendance and assignment changes use the event's management controls. Attendance is not inferred from the roster.</p>{#if !attendanceAllowed}<p>Attendance details require existing HR or owner access.</p>{:else if attendanceLoading}<p>Loading verified attendance…</p>{:else if attendanceError}<p class="warning">{attendanceError}</p>{:else if attendance}<h3>Today · exact event punches ({attendance.length})</h3><ul>{#each attendance as row (row.id)}<li><span>{row.employeeName||'Staff member'}<small>{row.checkInSite?.eventId===selectedEventId?'Check-in here':'Check-in elsewhere / unverified'} · {row.checkOutSite?.eventId===selectedEventId?'Check-out here':'No check-out here'}</small></span><b>{row.status}</b></li>{/each}</ul>{/if}
 {:else if section==='stock'}
  <h3>Saleable stock · {count(selected.stockUnits)} units</h3>
  {#if transferAllowed&&selected.event?.stockScopeVersion===1&&['active','closing','upcoming','planned','draft'].includes(selected.event?.status??'')}<button disabled={transferBusy||showTransfer} onclick={openTransfer}>{transferBusy?'Loading transfer stock…':'Transfer stock'}</button>{/if}
  {#if transferError}<p class="warning">{transferError}</p>{/if}{#if transferNotice}<p>{transferNotice}</p>{/if}
  {#if showTransfer&&uid&&transferEventId===selectedEventId}<BulkWarehouseTransfer batches={transferRows} {uid} events={events.filter(e=>!e.isPosConfig).map(e=>({...e,venue:e.venue??'',city:e.city??''}))} initialSource="exhibition" initialSourceEventId={transferEventId} onPending={(pending)=>transferPending=pending} onClose={()=>{showTransfer=false;transferPending=false;}} onComplete={async(message)=>{transferNotice=message;await load(uid,rangeStart,rangeEnd,true,exactEvent?.id??'');}}/>{/if}
 {#if !complete.stocks}<p>Partial list only.</p>{/if}<ul>{#each selected.stockRows as row (row.id)}<li><span>{row.productName||row.productId} <small>Batch {row.batchNo||'—'}</small></span><b>{row.remainingQty}</b></li>{/each}</ul>
 {:else if section==='billing'}
  <h3>Completed bills · {count(selected.periodBills)}</h3>{#if !complete.sales}<p>Partial list only.</p>{/if}<ul>{#each selected.saleRows as row (row.id)}<li><span>{row.invoiceNo||row.id} <small>{row.saleDate} · {row.paymentStatus||'Payment state unavailable'}</small></span><b>{cash(row.total)}</b></li>{/each}</ul>
 {:else if section==='finance'||section==='closing'}
  {#if section==='finance'}
    {#if financeAllowed}{#key selectedEventId}<ExhibitionActualProfit {events} eventId={selectedEventId} {role}/>{/key}{:else}<p>Finance &amp; Profit requires existing exhibition finance access.</p>{/if}
  {:else}
    <div class="metrics"><article><small>Period billed</small><strong>{cash(selected.periodSales)}</strong></article><article><small>Recorded paid amount</small><strong>{cash(selected.paid)}</strong></article><article><small>Recorded expense amount</small><strong>{cash(selected.recordedExpenses)}</strong></article></div>
  {/if}
  <h3>Cash settlement records</h3>{#if settlementLoading}<p>Loading exact event shifts…</p>{:else if settlementError}<p class="warning">{settlementError}</p>{:else if settlement}<ul>{#each settlement as shift (shift.id)}<li><span>{shift.status||'Unknown'}<small>{reviewedManagerShift(shift)?'Recorded reviewed drawer':'Not confirmed as reviewed'}</small></span>{#if reviewedManagerShift(shift)}<span>Closing {cash(shift.closingCash)}<small>Expected {cash(shift.expectedCash)} · variance {cash(shift.variance)}</small></span>{:else}<span>Review pending</span>{/if}</li>{/each}</ul>{#if settlement.length===0}<p>No exact linked shift records.</p>{/if}{/if}
  <p>Recorded drawer values are not bank settlement or net profit. Closing eligibility is validated by the existing closure action.</p>
 {/if}
</section>
<style>
 .range>div{display:grid;gap:3px;min-width:0;font-size:12px}.date-exceptions{padding:8px;background:#fff7ed;border-radius:8px;min-width:0;font-size:12px}.date-exceptions summary{cursor:pointer;font-weight:700;overflow-wrap:anywhere}.date-exceptions p{margin:6px 0}.manager-overview{display:grid;gap:10px;color:#292524;min-width:0;padding:10px}.head,.range,.event-title,li{display:flex;justify-content:space-between;align-items:center;gap:8px}.head h2{margin:0;font-size:19px}.eyebrow{font-size:10px;font-weight:800;letter-spacing:.08em;color:#c2410c;margin:0}.head small,.range small,small{font-size:11px;color:#78716c}.range label{display:flex;gap:8px;align-items:center;font-size:12px}.range select,button{border:1px solid #e7e5e4;border-radius:8px;background:#fff;padding:8px;font:inherit;color:inherit}button{cursor:pointer;font-size:12px;font-weight:700}.metrics,.mini{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.metrics article,.event{display:grid;gap:5px;background:#fff7ed;border:1px solid #fed7aa;padding:10px;border-radius:10px;text-align:left;min-width:0}.metrics strong{font-size:18px;overflow-wrap:anywhere}.metrics span,.mini span{font-size:11px}.cards{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))}.event{background:#fff;border-color:#e7e5e4;min-width:0}.event-title span{font-size:10px;text-transform:uppercase;color:#c2410c}.mini b{display:block;overflow-wrap:anywhere}.history,.warning{background:#fff7ed;padding:8px;border-radius:8px;font-size:12px}.actions{display:flex;flex-wrap:wrap;gap:6px}.actions button[aria-pressed="true"]{background:#fff7ed;border-color:#c2410c;color:#9a3412}.back{justify-self:start}.manager-overview p,.manager-overview h3{margin:0;font-size:13px}.manager-overview ul{display:grid;gap:4px;list-style:none;margin:0;padding:0}.manager-overview li{padding:8px;background:#fff;border-bottom:1px solid #e7e5e4;font-size:12px}.manager-overview li small{display:block}progress{width:100%;height:6px;accent-color:#c2410c}

 .manager-overview{padding:0;gap:8px;color:#263a2e}.head{min-width:0;flex-wrap:wrap;gap:6px}.head>div:first-child{min-width:0;flex:1}.head h2{font-size:18px;letter-spacing:-.3px;overflow-wrap:anywhere}.head small{display:block;margin-top:3px;overflow-wrap:anywhere}.list-label{font-size:13px;font-weight:700;color:#526458}
 .head-actions{display:flex;align-items:center;gap:5px;flex-wrap:wrap;justify-content:flex-end}.head-actions button{font-size:11px;min-height:38px;padding:6px 9px;white-space:nowrap}.manager-overview button{border-color:#dce6df;color:#314c39}.manager-overview button:focus-visible{outline:2px solid #315d45;outline-offset:1px}.manager-overview button.primary{background:#315d45;color:white;border-color:#315d45}.manager-overview button:disabled{opacity:.55;cursor:not-allowed}
 .manager-overview>.range{background:white;border:1px solid #dce6df;border-radius:9px;padding:6px 8px;flex-wrap:wrap}.range label{gap:6px}.range select{min-width:0;max-width:100%;padding:6px 7px;min-height:36px}.range small,.head small,small{color:#66796d}
 .metrics,.mini{gap:6px}.metrics article{background:white;border-color:#dce6df;gap:3px;padding:9px}.metrics strong{font-size:clamp(18px,4vw,23px);color:#284c36}.sales-summary article:first-child{background:#edf5ef;border-color:#cedfd2}.sales-summary.single{grid-template-columns:minmax(0,1fr)}.sales-summary.single article{grid-template-columns:1fr auto;align-items:center}.sales-summary.single article small{grid-column:1;grid-row:1}.sales-summary.single article span{grid-column:1;grid-row:2}.sales-summary.single article strong{grid-column:2;grid-row:1 / 3;text-align:right}
 .status-filters{gap:3px;background:#f0f4f0;border:1px solid #dce6df;border-radius:9px;padding:3px;display:flex;flex-wrap:nowrap;overflow:auto}.status-filters button{flex:1 1 auto;min-width:0;min-height:36px;white-space:nowrap;padding:5px;font-size:11px;background:transparent;border-color:transparent}.status-filters button[aria-pressed=true],.event-sections button[aria-pressed=true]{background:#fff;border-color:#bfd2c3;color:#27563b}
 .event-sections{display:flex;flex-wrap:nowrap;gap:4px;overflow:auto;max-width:100%;padding:3px 1px}.event-sections button{white-space:nowrap;min-height:38px;flex:0 0 auto;padding:6px 9px;font-size:11px}.back{min-height:34px;padding:5px 8px}
 .cards{gap:7px;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))}.event{gap:6px;border-color:#dce6df;padding:9px;border-radius:10px;background:white}.event-title{align-items:flex-start;gap:5px}.event-title strong{font-size:14px;overflow-wrap:anywhere;min-width:0}.event-title .phase{background:#f1f4f1;color:#526458;padding:3px 6px;border-radius:999px;font-size:9px;white-space:nowrap}.event-title .phase.live{background:#e5f4e9;color:#257145}.event>small{line-height:1.4;overflow-wrap:anywhere}
 .mini{grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid #edf2ed;padding-top:7px}.mini span{color:#6b7b70;min-width:0;font-size:10px}.mini b{color:#314635;font-size:12px;margin-top:3px;line-height:1.25;font-variant-numeric:tabular-nums}
 .history{background:#f1f5f1;color:#66796d;font-size:11px}.warning,.date-exceptions{background:#fff7ed;color:#765625}.manager-overview li{border-color:#e4ece4}.manager-overview progress{accent-color:#477e5b}
 @media(min-width:760px){.status-filters{width:max-content}.status-filters button{padding:5px 12px}.sales-summary.single article{max-width:460px}.metrics:not(.sales-summary){grid-template-columns:repeat(auto-fit,minmax(130px,1fr))}}
 @media(max-width:360px){.head-actions button{padding:5px 7px;font-size:10px}.mini{gap:4px}.mini b{font-size:11px}.status-filters button{font-size:10px;padding-inline:3px}}
 </style>
