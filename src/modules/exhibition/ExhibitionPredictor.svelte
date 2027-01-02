<script lang="ts">
 import {onDestroy} from 'svelte';
 import {collection,doc,getDoc,getDocs,query,limit} from 'firebase/firestore';
 import {httpsCallable} from 'firebase/functions';
 import {auth,db,functions} from '../../services/firebase/client';
 import {observeComponentAuth} from '../../services/firebase/componentAuth';
 import {canAccessModule} from '../../permissions/rbac';
 import {buildForecast,observedBasis,planningCost,eventDays,isDate,isPlan,type Plan,type EventPeriod,type Evidence} from '../../../functions/src/exhibition/exhibitionPredictorMath';
 import {summarizeEventToDate,rentThrough,remainingSalesForDay} from './predictorEventToDate';
 type ExpoEvent=EventPeriod&{eventName:string;status:string};
 type Saved={version:number;plan:Plan;eventStartDate:string;eventEndDate:string};
 type View={event:ExpoEvent;saved:Saved|null;evidence:Evidence;planPeriodMatches:boolean};
 type Draft=Record<keyof Plan,string>;
 type Pending={action:'save';eventId:string;eventStartDate:string;eventEndDate:string;expectedVersion:number;plan:Plan;requestId:string};
 const rupees=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2});
 const money=(v:number|null|undefined)=>v==null?'Unknown':rupees.format(v/100);
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const emptyDraft=(nights=0):Draft=>({rentTotalPaise:'0',rentPaidPaise:'0',transportPaise:'0',hotelPerNightPaise:'0',hotelNights:String(nights),otherFixedPaise:'0',otherDailyPaise:'0',desiredProfitTotalPaise:'0',marginBasisPoints:''});
 const fields:{key:keyof Plan;label:string;hint?:string}[]=[
  {key:'rentTotalPaise',label:'Agreed stall rent (₹)'},{key:'rentPaidPaise',label:'Rent already paid (₹)',hint:'Planning record only'},
  {key:'transportPaise',label:'Total transport (₹)'},{key:'hotelPerNightPaise',label:'Hotel per night (₹)'},{key:'hotelNights',label:'Hotel nights',hint:'Defaults to event days; adjust actual nights'},
  {key:'otherFixedPaise',label:'Other one-time costs (₹)'},{key:'otherDailyPaise',label:'Other cost per day (₹)'},{key:'desiredProfitTotalPaise',label:'Desired total event profit (₹)',hint:'Optional; zero = break even'},
  {key:'marginBasisPoints',label:'Optional margin estimate (%)',hint:'Only when no matched sold-cost evidence; leave blank to save costs without a sales target'}
 ];
 function fromPlan(p:Plan):Draft{return Object.fromEntries(fields.map(f=>[f.key,f.key==='hotelNights'?String(p[f.key]):f.key==='marginBasisPoints'&&p[f.key]===0?'':String(p[f.key]/100)])) as Draft;}
 function toPlan(d:Draft):Plan|null{
  const p=Object.fromEntries(fields.map(f=>{const v=d[f.key].trim();if(f.key==='marginBasisPoints'&&!v)return [f.key,0];const valid=f.key==='hotelNights'?/^\d+$/.test(v):/^\d+(?:\.\d{1,2})?$/.test(v);return [f.key,valid?Math.round(Number(v)*(f.key==='hotelNights'?1:100)):NaN];}));
  return isPlan(p)?p:null;
 }
 let events=$state<ExpoEvent[]>([]),selected=$state(''),asOf=$state(today()),view=$state<View|null>(null),draft=$state<Draft>(emptyDraft()),baseline=$state<Draft>(emptyDraft()),boundVersion=$state(0),conflict=$state(false);
 let activeTab=$state<'overview'|'plan'|'daily'>('overview'),dayPage=$state(0),showFuture=$state(false),expandedDay=$state('');
 let uid=$state(''),authorized=$state(false),loading=$state(true),loadingView=$state(false),saving=$state(false),error=$state(''),notice=$state(''),lastRefresh=$state(''),pending=$state<Pending|null>(null),recoveryBlocked=$state(false);
 let generation=0,alive=true;
 const parsed=$derived(toPlan(draft));
 const dirty=$derived(JSON.stringify(draft)!==JSON.stringify(baseline));
 const forecast=$derived(view&&parsed?buildForecast(view.event,parsed,view.evidence,true):null);
 const cumulative=$derived(view?summarizeEventToDate(view.event,view.evidence,forecast,today()):null);
 const marginBasis=$derived(view?observedBasis(view.event,{marginBasisPoints:parsed?.marginBasisPoints??0},view.evidence):null);
 const observed=$derived(marginBasis?.source==='observed'||marginBasis?.source==='observed-partial');
 const fallbackInvalid=$derived(Boolean(draft.marginBasisPoints.trim()&&(!/^\d+(?:\.\d{1,2})?$/.test(draft.marginBasisPoints.trim())||Number(draft.marginBasisPoints)>100)));
 const visibleFields=$derived(fields.filter(f=>f.key!=='marginBasisPoints'||!observed||fallbackInvalid));
 const percent=(value:number|null|undefined)=>value==null?'Not available':new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(value)+'%';
 const canSave=$derived(Boolean(authorized&&view&&view.event.status!=='closed'&&parsed&&(!view.saved||dirty||!view.planPeriodMatches)&&!pending&&!conflict&&!recoveryBlocked&&!loadingView&&!saving));
 const showPreview=$derived(Boolean(view&&(!view.saved||dirty||!view.planPeriodMatches)));
 const focusDate=$derived(view?(asOf<view.event.startDate?view.event.startDate:asOf>view.event.endDate?view.event.endDate:asOf):'');
 const dailyFocus=$derived(forecast?.rows.find(r=>r.date===focusDate));
 const cumulativeRent=$derived(parsed&&cumulative?rentThrough(parsed.rentTotalPaise,cumulative.totalDays,cumulative.elapsed):null);
 const cumulativeProductCost=$derived(cumulative?.recordedCost??cumulative?.estimatedCost??null);
 const cumulativeGrossProfit=$derived(cumulative?.net!=null&&cumulativeProductCost!=null?cumulative.net-cumulativeProductCost:null);
 const focusIndex=$derived(forecast?.rows.findIndex(r=>r.date===focusDate)??-1);
 function rentForDay(date:string):number|null{
  const rows=forecast?.rows??[],i=rows.findIndex(r=>r.date===date);if(!parsed||i<0)return null;
  const a=rentThrough(parsed.rentTotalPaise,rows.length,i),b=rentThrough(parsed.rentTotalPaise,rows.length,i+1);return a===null||b===null?null:b-a;
 }
 const focusRent=$derived(focusIndex>=0?rentForDay(focusDate):null);
 const focusRemaining=$derived(remainingSalesForDay(dailyFocus?.planningProfit,forecast));
 const focusEvidence=$derived(view?.evidence.complete?view.evidence.days.find(d=>d.date===focusDate):undefined);
 const dailyRows=$derived((forecast?.rows??[]).filter(r=>showFuture?r.date>asOf:r.date<=asOf).slice().sort((a,b)=>showFuture?a.date.localeCompare(b.date):b.date.localeCompare(a.date)));
 const pageCount=$derived(Math.max(1,Math.ceil(dailyRows.length/7)));
 const pageIndex=$derived(Math.min(dayPage,pageCount-1));
 const visibleDays=$derived(dailyRows.slice(pageIndex*7,pageIndex*7+7));
 const shortDate=(date:string)=>new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'));
 function resetDaily(){dayPage=0;showFuture=false;expandedDay='';}
 const key=(eventId:string)=>'wellwith.exhibition.predictor.pending.v1.'+uid+'.'+eventId;
 function exactMarker(request:Pending):boolean{
  try{return sessionStorage.getItem(key(request.eventId))===JSON.stringify(request);}catch{return false;}
 }
 function stopRecovery(message:string){recoveryBlocked=true;error=message;}
 function restorePending(eventId:string){
  pending=null;recoveryBlocked=false;
  try{const raw=sessionStorage.getItem(key(eventId));if(!raw)return;const v=JSON.parse(raw) as Pending;
   if(Object.keys(v).sort().join(',')!=='action,eventEndDate,eventId,eventStartDate,expectedVersion,plan,requestId'||v.action!=='save'||v.eventId!==eventId||typeof v.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v.requestId)||!isDate(v.eventStartDate)||!isDate(v.eventEndDate)||!isPlan(v.plan)||!Number.isSafeInteger(v.expectedVersion)||v.expectedVersion<0||v.expectedVersion>=1000000)throw Error();
   pending=v;
  }catch{recoveryBlocked=true;error='Saved request recovery unavailable. Do not submit another plan until this browser storage is resolved.';}
 }
 async function init(){
  const g=++generation;authorized=false;loading=true;loadingView=false;saving=false;view=null;events=[];selected='';draft=emptyDraft();baseline=emptyDraft();boundVersion=0;conflict=false;activeTab='overview';resetDaily();pending=null;error='';notice='';lastRefresh='';recoveryBlocked=false;
  uid=auth?.currentUser?.uid??'';
  if(!uid||!db||!functions){loading=false;error='Sign in to access Exhibition Predictor.';return;}
  const actor=uid;
  try{
   const profile=(await getDoc(doc(db,'users',actor))).data();
   if(!alive||g!==generation||actor!==auth?.currentUser?.uid)return;
   if(profile?.status!=='active'||!['owner','super_admin','manager'].includes(profile.role)||!canAccessModule(profile.role,'exhibition')||!canAccessModule(profile.role,'exhibitionAnalytics'))throw Error('Exhibition management access is required.');
   const snap=await getDocs(query(collection(db,'exhibitionEvents'),limit(301)));
   if(!alive||g!==generation||actor!==auth?.currentUser?.uid)return;
   if(snap.size>300)throw Error('Too many exhibition records. Request a bounded event picker before continuing.');
   events=snap.docs.flatMap(d=>{const e=d.data();return typeof e.eventName==='string'&&e.isPosConfig!==true&&['active','closed','planned','draft','upcoming'].includes(e.status)&&eventDays(e.startDate,e.endDate).length?[{id:d.id,eventName:e.eventName,startDate:e.startDate,endDate:e.endDate,status:String(e.status??'')}]:[];}).sort((a,b)=>b.startDate.localeCompare(a.startDate));
   authorized=true;selected=events.find(e=>e.status==='active'&&e.startDate<=today()&&e.endDate>=today())?.id??events[0]?.id??'';
   if(selected){restorePending(selected);await loadView(true);}
  }catch(e){if(alive&&g===generation){authorized=false;error=e instanceof Error?e.message:'Unable to load Exhibition Predictor.';}}
  finally{if(alive&&g===generation)loading=false;}
 }
 async function loadView(replaceDraft=false){
  if(!functions||!authorized||!selected||saving)return;
  const g=++generation,actor=uid,eventId=selected,date=asOf,oldVersion=boundVersion,wasDirty=dirty;
  loading=false;loadingView=true;view=null;lastRefresh='';if(!recoveryBlocked)error='';
  try{
   const r=(await httpsCallable<{action:'load';eventId:string;asOf:string},View>(functions,'manageExhibitionPredictor')({action:'load',eventId,asOf:date})).data;
   if(!alive||g!==generation||actor!==auth?.currentUser?.uid||eventId!==selected||date!==asOf)return;
   if(r.event.id!==eventId||r.evidence.asOf!==date)throw Error('The event response does not match the selected review.');
   view=r;lastRefresh=new Date().toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'});
   // Retain unsaved input across date/refresh, even if another device changed
   // the server plan. A conflicting version must be reloaded explicitly.
   if(replaceDraft||!wasDirty){baseline=r.saved?fromPlan(r.saved.plan):emptyDraft(eventDays(r.event.startDate,r.event.endDate).length);draft={...baseline};boundVersion=r.saved?.version??0;conflict=false;}
   else if((r.saved?.version??0)!==oldVersion){notice='Another device changed the plan. Keep or reload the saved version explicitly.';conflict=true;activeTab='plan';}
   if(pending){draft=fromPlan(pending.plan);activeTab='plan';}
  }catch(e){if(alive&&g===generation){view=null;error=notice.startsWith('Plan save confirmed')?'Plan save confirmed, but latest evidence could not refresh. Use Refresh; do not submit it again.':e instanceof Error?e.message:'Could not refresh event evidence.';}}
  finally{if(alive&&g===generation)loadingView=false;}
 }
 function resolveConflict(keep:boolean){if(!view)return;baseline=view.saved?fromPlan(view.saved.plan):emptyDraft(eventDays(view.event.startDate,view.event.endDate).length);boundVersion=view.saved?.version??0;if(!keep)draft={...baseline};conflict=false;notice=keep?'Draft retained against the current version. Review before saving.':'Saved version loaded.';}
 function selectEvent(e:ExpoEvent){
  if(saving)return;selected=e.id;draft=emptyDraft();baseline=emptyDraft();boundVersion=0;conflict=false;activeTab='overview';resetDaily();view=null;notice='';restorePending(selected);void loadView(true);
 }
 function pickEvent(e:EventTarget|null){const id=(e as HTMLSelectElement).value;const next=events.find(x=>x.id===id);if(!next)return;if(dirty&&!pending&&!window.confirm('Discard unsaved planning changes and switch exhibition?')){(e as HTMLSelectElement).value=selected;return;}selectEvent(next);}
 async function submit(){
  if(!canSave||!view||!parsed)return;
  const p:Pending={action:'save',eventId:selected,eventStartDate:view.event.startDate,eventEndDate:view.event.endDate,expectedVersion:view.saved?.version??0,plan:parsed,requestId:crypto.randomUUID()};
  try{if(sessionStorage.getItem(key(selected))!==null){restorePending(selected);stopRecovery('A separate recovery marker exists. No new plan was submitted. Reload the exhibition to resolve the saved request.');return;}sessionStorage.setItem(key(selected),JSON.stringify(p));pending=p;if(!exactMarker(p))throw Error();}catch{stopRecovery('Cannot preserve a safe request retry. Plan was not submitted.');return;}
  await retry();
 }
 async function retry(){
  if(!functions||!authorized||!pending||saving||loadingView||recoveryBlocked||uid!==auth?.currentUser?.uid||pending.eventId!==selected)return;
  if(!exactMarker(pending)){stopRecovery('Saved request marker differs. No retry was submitted. Resolve this recovery marker first.');return;}
  const actor=uid,eventId=selected,request=pending;const g=++generation;
  saving=true;error='';notice='';
  try{
   const result=(await httpsCallable<Pending,{saved:boolean;version:number;plan:Plan;eventStartDate:string;eventEndDate:string}>(functions,'manageExhibitionPredictor')(request)).data;
   if(!result.saved||result.version!==request.expectedVersion+1||!isPlan(result.plan)||fields.some(f=>result.plan[f.key]!==request.plan[f.key])||result.eventStartDate!==request.eventStartDate||result.eventEndDate!==request.eventEndDate)throw Error('Plan save outcome could not be verified.');
   if(!alive||g!==generation||actor!==auth?.currentUser?.uid||eventId!==selected)return;
   notice='Plan save confirmed · version '+result.version+'.';
   if(!exactMarker(request)){stopRecovery('Server save is confirmed but local recovery marker differs. Do not submit another plan; use Refresh to see the saved version.');return;}
   try{sessionStorage.removeItem(key(eventId));}catch{stopRecovery('Server save is confirmed but local marker could not be cleared. Do not create another plan; refresh to review.');return;}
   pending=null;saving=false;await loadView(true);
  }catch(e){
   if(!alive||g!==generation||actor!==auth?.currentUser?.uid||eventId!==selected)return;
   const code=(e as {code?:string}).code??'';
   if(['functions/aborted','functions/failed-precondition','functions/invalid-argument'].includes(code)){
    try{if(!exactMarker(request)){stopRecovery('Recovery marker differs; no replacement plan was submitted. Resolve the saved request first.');return;}sessionStorage.removeItem(key(eventId));pending=null;error='Plan was not saved. Refresh to review the current version before trying again.';view=null;}catch{recoveryBlocked=true;error='Unable to clear request recovery marker. Retry the same request.';}
   }else error='Plan outcome not confirmed. Retry the same saved request; do not create another.';
  }finally{if(alive&&g===generation)saving=false;}
 }
 const stop=auth?observeComponentAuth(auth,()=>void init()):undefined;
 if(!auth){loading=false;error='Authentication is unavailable.';}
 onDestroy(()=>{alive=false;generation++;stop?.();});
</script>
<section class="predictor" aria-label="Exhibition Predictor">
 <header class="compact-head"><div><h2>Predictor</h2><p class="forecast-label">Forecast · not accounting</p></div><button class="refresh" onclick={()=>void loadView()} disabled={!authorized||!selected||loadingView||saving}>↻ Refresh</button></header>
 {#if error}<p class="alert" role="alert">{error}</p>{/if}{#if notice}<p class="notice" role="status">{notice}</p>{/if}
 {#if loading}<p>Loading exhibitions…</p>{:else if !authorized}<p>Exhibition management access is unavailable.</p>
 {:else if !events.length}<p>No configured exhibition found. Create or import the event under Events first.</p>
 {:else}
 <div class="controls panel"><label>Exhibition<select aria-label="Exhibition" value={selected} onchange={e=>pickEvent(e.currentTarget)} disabled={saving||loadingView}>{#each events as e}<option value={e.id}>{e.eventName} · {e.startDate}</option>{/each}</select></label><label>Review through (India date)<input type="date" max={today()} value={asOf} onchange={e=>{asOf=e.currentTarget.value;resetDaily();void loadView();}} disabled={saving||loadingView}/></label></div>
 <div class="segments" role="group" aria-label="Predictor section">
  <button aria-pressed={activeTab==='overview'} onclick={()=>activeTab='overview'}>Overview</button><button aria-pressed={activeTab==='plan'} onclick={()=>activeTab='plan'}>Plan{#if dirty||pending}<span class="dot" aria-label="Unsaved changes"></span>{/if}</button><button aria-pressed={activeTab==='daily'} onclick={()=>activeTab='daily'}>Daily</button>
 </div>
 {#if pending}<div class="alert" role="status">Plan save awaiting confirmation. <button onclick={()=>void retry()} disabled={saving||loadingView||recoveryBlocked}>Retry same plan</button></div>{/if}
 {#if loadingView}<p>Checking exact event sales and credits…</p>{:else if view}
 {#if conflict}<div class="alert">The saved plan changed. <button onclick={()=>resolveConflict(false)}>Load saved plan</button> <button onclick={()=>resolveConflict(true)}>Keep my unsaved draft</button></div>{/if}
 {#if !view.planPeriodMatches}<p class="alert">Event dates changed. <button onclick={()=>activeTab='plan'}>Review plan</button></p>{/if}
 {#if activeTab==='overview'&&cumulative}
 <section class="panel event-progress" aria-label="Event-to-date results">
 <div class="panel-head"><div><h3>{view.event.eventName}</h3><small>{cumulative.through?view.event.startDate+' – '+cumulative.through:'Event not started'}</small></div><span class="badge">{showPreview?'Draft preview':'Saved plan v'+view.saved?.version}</span></div>
 <div class="progress-info"><b>{cumulative.elapsed} of {cumulative.totalDays} days</b><small>{cumulative.remaining} remaining</small></div>
 <div class="progress-line" role="progressbar" aria-label="Elapsed event days" aria-valuemin={0} aria-valuemax={cumulative.totalDays} aria-valuenow={cumulative.elapsed}><span style:width={(cumulative.totalDays?100*cumulative.elapsed/cumulative.totalDays:0)+'%'}></span></div>
 <div class="event-profit"><div><small>{cumulative.estimated?'Estimated cumulative profit / loss':'Cumulative provisional profit / loss'}</small><strong class:negative={(cumulative.profit??0)<0}>{money(cumulative.profit)}</strong><b>{cumulative.profit===null?'Not enough evidence':cumulative.profit<0?'Loss to recover':cumulative.profit>0?'Profit to date':'Break even'}</b></div><div class="margin" aria-label="Calculated product margin"><small>Product margin</small><strong>{percent(marginBasis?.percent)}</strong><small>{observed?marginBasis?.source==='observed-partial'?'Partial · provisional':'Provisional':marginBasis?.source==='manual'?'Manual estimate':'No matched sales'}</small></div></div>
 {#if !cumulative.complete}<p class="alert">{view.evidence.reason||'Event evidence is incomplete; profit unavailable.'}</p>
 {:else if cumulative.estimated}<p class="evidence-note">Recorded-cost P/L: Unknown.{#if cumulative.masterFallbackBills} Current Product Master cost estimated for {cumulative.masterFallbackBills} bill(s).{/if}{#if cumulative.missingDays} {cumulative.missingDays} days estimated at the available margin.{/if}</p>
 {:else if cumulative.missingDays}<p class="evidence-note">{#if cumulative.masterFallbackBills}Current Product Master costs used for {cumulative.masterFallbackBills} bill(s). {/if}{cumulative.missingDays} days missing GST or cost evidence; profit unavailable.</p>
 {:else}<p class="evidence-note">Recorded invoice costs; actual lot costs not verified.</p>{/if}
 {#if observed&&(marginBasis?.numerator??0)<=0}<p class="alert">Measured margin is zero or negative. No positive recovery target.</p>{/if}
 <div class="profit-breakdown" aria-label="Exhibition profit calculation">
 <div><span>Sales (excl. GST)</span><b>{money(cumulative.net)}</b></div>
 <div><span>− Product cost</span><b>{money(cumulativeProductCost)}</b></div>
 <div class="subtotal"><span>= Product profit</span><b class:negative={(cumulativeGrossProfit??0)<0}>{money(cumulativeGrossProfit)}</b></div>
 <div><span>− Rent to date <small>of {money(parsed?.rentTotalPaise)}</small></span><b>{money(cumulativeRent)}</b></div>
 <div><span>− Other expenses to date</span><b>{money(cumulative.allocated!=null&&cumulativeRent!=null?cumulative.allocated-cumulativeRent:null)}</b></div>
 <div class="subtotal net"><span>= Net profit / loss</span><b class:negative={(cumulative.profit??0)<0}>{money(cumulative.profit)}</b></div>
 </div>
 {#if cumulative.profit===null&&marginBasis?.matchedBills}<small>Checked {marginBasis.matchedBills}/{marginBasis.knownBills} bills · matched product profit {money(marginBasis.matchedSalesPaise-marginBasis.matchedCostPaise)} before expenses.</small>{/if}
 <div class="event-recovery" aria-label="Exhibition sales targets">
 <div><small>More sales to break even overall</small><strong>{money(cumulative.totalRemainingRecovery)}</strong></div>
 <div><small>Average per remaining day to break even</small><strong>{money(cumulative.averageRecovery)}</strong></div>
 {#if cumulative.nextDate}<div><small>Next-day break-even / recovery target</small><strong>{money(cumulative.nextRecovery)}</strong></div>{/if}
 {#if dailyFocus&&focusDate<=asOf}<div><small>More sales on selected day</small><strong>{money(focusRemaining)}</strong></div>{/if}
 </div>
 {#if cumulative.totalRemainingRecovery===null}<p class="evidence-note">Total recovery target needs complete sales and cost evidence.</p>{/if}
 <div class="overview-footer"><button onclick={()=>activeTab='plan'}>{view.saved?'Edit plan':'Enter costs'}</button><button onclick={()=>activeTab='daily'}>View days</button></div>
 <details class="evidence"><summary>Details &amp; forecast <span>⌄</span></summary> {#if cumulative.goalDelta!==null}<div class="coach"><div class="panel-head"><b>What to do next</b><small>GST-exclusive targets</small></div><p>{cumulative.estimated?'Estimated: ':''}{cumulative.goalDelta<0?'Behind profit goal by '+money(-cumulative.goalDelta):cumulative.goalDelta>0?'Ahead of profit goal by '+money(cumulative.goalDelta):'On the cumulative profit goal'}.{#if cumulative.dailyPace!==null} Pace {money(cumulative.dailyPace)}/day{/if}{#if cumulative.multiplier!==null} · aim for {new Intl.NumberFormat('en-IN',{maximumFractionDigits:1}).format(cumulative.multiplier)}× pace{/if}.</p>{#if cumulative.atCurrentPace!==null}<p><strong>At this pace: {money(cumulative.atCurrentPace)}</strong> estimated event profit/loss.</p>{/if}</div>{/if}
<p class="hint">Total billed (incl. GST): {money(cumulative.gross)} · Total agreed rent: {money(parsed?.rentTotalPaise)} · Total planned expenses: {money(forecast?.totalCost)}.</p>
 <div class="detail-grid"><div><small>Total bills / gross credits</small><b>{cumulative.bills??'Unknown'} / {money(cumulative.credits)}</b></div><div><small>Estimated total product cost</small><b>{money(cumulative.estimatedCost??cumulative.recordedCost)}</b></div>{#if parsed?.desiredProfitTotalPaise&&cumulative.nextDate}<div><small>Next-day sales to recover loss</small><b>{money(cumulative.nextRecovery)}</b></div><div><small>Average per remaining day to break even overall</small><b>{money(cumulative.averageRecovery)}</b></div>{/if}<div><small>Recorded-cost P/L</small><b>{money(cumulative.recordedProfit)}</b></div><div><small>Linked recorded expenses (separate)</small><b>{money(view.evidence.linkedExpensesPaise)}</b></div></div>
 {#if observed}<p class="hint">Matched {marginBasis?.matchedBills} of {marginBasis?.knownBills} known bills across {marginBasis?.matchedDays} sold days (partial days included for margin only). GST-exclusive net {money(marginBasis?.matchedSalesPaise)} less planning costs {money(marginBasis?.matchedCostPaise)}.{#if marginBasis?.masterFallbackBills} Current Product Master costs estimated for {marginBasis.masterFallbackBills} bill(s); historical saved costs are retained where available.{/if}{#if cumulative.estimated} Matched invoices retain their individual planning costs; only unmatched positive net sales use the weighted margin.{/if}</p>{:else}<p class="hint">No eligible matched positive net sales yet. Optional plan estimate may be used; actual profit is not verified.</p>{/if}
 <p class="hint">Only exact event-tagged sales; older untagged bills excluded. {view.evidence.excludedRows} other/cancelled or ineligible linked records excluded. {view.evidence.notesThroughAsOf} credits through {asOf} ({view.evidence.postEventNotes} after event end). Planned expenses are not recorded payments or added to linked recorded expenses. Forecast assumes the same margin and completed-day sales pace, excluding today's partial sales. No further sales on a partial review day are included. Refreshed {lastRefresh} IST.</p></details>
 </section>
 {:else if activeTab==='plan'}
 <section class="panel plan-panel"><div class="panel-head"><div><h3>Event plan</h3><small>{view.event.startDate} – {view.event.endDate} · {eventDays(view.event.startDate,view.event.endDate).length} days</small></div><span class="badge">{view.saved?'Saved plan v'+view.saved.version:'Not saved'}{dirty?' · Unsaved edits':''}</span></div>
 <div class="form-grid">{#each visibleFields as f}<label class:wide={f.key==='marginBasisPoints'}>{f.label}<input aria-label={f.label} inputmode={f.key==='hotelNights'?'numeric':'decimal'} type="text" bind:value={draft[f.key]} disabled={saving||Boolean(pending)||view.event.status==='closed'} placeholder={f.key==='marginBasisPoints'?'Optional':'0'}/>{#if f.hint}<small>{f.hint}</small>{/if}</label>{/each}</div>
 {#if !parsed}<p class="alert">Check invalid plan amounts or optional margin estimate before saving.</p>{/if}
 <div class="event-grid plan-totals" aria-label="Plan totals"><div><small>Total planned expense</small><strong>{money(forecast?.totalCost)}</strong></div><div><small>Rent remaining (plan)</small><strong>{money(forecast?.rentRemaining)}</strong></div></div>
 <details class="evidence"><summary>Plan notes <span>⌄</span></summary><p class="hint">Rent paid is a planning amount, not a payment entry. Total agreed rent stays in the cost estimate. Costs and desired profit are evenly allocated over the full event's calendar days. Matching sale costs calculate margin automatically; a manual estimate is optional only if unavailable.</p></details>
 <div class="save-bar"><button class="primary" onclick={()=>void submit()} disabled={!canSave}>{saving?'Saving…':'Save plan'}</button>{#if view.event.status==='closed'}<small>Closed event is read-only.</small>{:else if dirty}<small>Unsaved changes</small>{/if}</div></section>
 {:else if activeTab==='daily'}
 <section class="panel daily-panel"><div class="panel-head"><div><h3>{focusDate?shortDate(focusDate):'Selected day'}</h3><small>Daily performance · planning costs</small></div><span class="badge">{focusEvidence?focusEvidence.billCount+' bills':focusDate>asOf?'Future':'Evidence unavailable'}</span></div>
 <div class="profit-breakdown selected-day" aria-label="Selected day results"><div><span>Sales (excl. GST)</span><b>{money(focusEvidence?.netSalesPaise)}</b></div><div><span>− Product cost</span><b>{money(focusEvidence?planningCost(focusEvidence):null)}</b></div><div class="subtotal"><span>= Product profit</span><b>{money(focusEvidence?.netSalesPaise!=null&&planningCost(focusEvidence)!=null?focusEvidence.netSalesPaise-planningCost(focusEvidence)!:null)}</b></div><div><span>− Rent per day</span><b>{money(focusRent)}</b></div><div><span>− Other expenses per day</span><b>{money(dailyFocus&&focusRent!=null?dailyFocus.cost-focusRent:null)}</b></div><div class="subtotal net"><span>{focusEvidence?.masterFallbackBills?'Estimated profit / loss':'Net profit / loss'}</span><b class:negative={(dailyFocus?.planningProfit??0)<0}>{money(dailyFocus?.planningProfit)}</b></div></div>
 <div class="event-recovery" aria-label="Selected day sales target"><div><small>More sales to break even today</small><strong>{money(focusRemaining)}</strong></div><div><small>Daily break-even sales</small><strong>{money(dailyFocus?.breakEven)}</strong></div></div>
 {#if dailyFocus}<div class="detail-grid"><div><small>Break-even sales</small><b>{money(dailyFocus.breakEven)}</b></div><div><small>Planned sales target</small><b>{money(dailyFocus.salesTarget)}</b></div></div>
 {#if dailyFocus.dayRecoveryTarget===null}<p class="evidence-note">Recovery unavailable: earlier GST or product cost evidence is incomplete. See Overview for estimated event recovery.</p>
 {:else}<div class="detail-grid recovery-grid"><div><small>Sales to recover earlier loss</small><b>{money(dailyFocus.dayRecoveryTarget)}</b></div><div><small>Remaining sales on selected day</small><b>{money(dailyFocus.remainingRecoverySales)}</b></div>{#if parsed?.desiredProfitTotalPaise}<div><small>Sales to recover desired-profit gap</small><b>{money(dailyFocus.dayGoalRecoveryTarget)}</b></div><div><small>Remaining sales toward profit goal</small><b>{money(dailyFocus.remainingGoalSales)}</b></div>{/if}</div>{/if}{:else}<p class="evidence-note">Enter a valid plan to calculate daily results.</p>{/if}
 <small>Saved invoice costs or current Product Master estimates less allocated planned expense; pending stock costs are estimates only and actual lot costs are not verified. Credits through {asOf}.</small></section>
 <section class="panel day-list" aria-label="Daily performance"><div class="panel-head"><h3>{showFuture?'Future days':'Elapsed days'} <small>{dailyRows.length}</small></h3><button onclick={()=>{showFuture=!showFuture;dayPage=0;expandedDay='';}}>{showFuture?'Elapsed days':`Future (${forecast?.rows.filter(r=>r.date>asOf).length??0})`}</button></div>
 {#if !visibleDays.length}<p class="hint">No days available in this view.</p>
 {:else}<div class="daily-labels" aria-hidden="true"><small>Date · bills</small><small>{showFuture?'Sales target':'Net sales'}</small><small>{showFuture?'Allocated costs':'Provisional P/L'}</small></div>
 {#each visibleDays as row (row.date)}
 <article class="day"><button class="day-row" aria-label={`Details for ${row.date}`} aria-expanded={expandedDay===row.date} onclick={()=>expandedDay=expandedDay===row.date?'':row.date}><span><b>{shortDate(row.date)}</b><small>{row.actual?row.actual.billCount+' bills'+(row.actual.masterFallbackBills?' · Est.':''):row.date>asOf?'Future':'Unknown'}</small></span><b>{money(showFuture?row.salesTarget:row.actual?.netSalesPaise)}</b><b class:negative={!showFuture&&(row.planningProfit??0)<0}>{money(showFuture?row.cost:row.planningProfit)}</b><span aria-hidden="true">{expandedDay===row.date?'−':'+'}</span></button>
 {#if expandedDay===row.date}<div class="detail-grid row-details"><div><small>Rent per day</small><b>{money(rentForDay(row.date))}</b></div><div><small>Other daily expenses</small><b>{money(rentForDay(row.date)!=null?row.cost-rentForDay(row.date)!:null)}</b></div><div><small>Product cost (planning)</small><b>{money(row.actual?planningCost(row.actual):null)}</b></div><div><small>Product profit before expenses</small><b>{money(row.actual?.netSalesPaise!=null&&planningCost(row.actual)!=null?row.actual.netSalesPaise-planningCost(row.actual)!:null)}</b></div><div><small>More sales for daily break-even</small><b>{money(remainingSalesForDay(row.planningProfit,forecast))}</b></div><div><small>Desired profit</small><b>{money(row.goal)}</b></div><div><small>Net sales target</small><b>{money(row.salesTarget)}</b></div>{#if row.dayRecoveryTarget!==null}<div><small>Recover earlier loss target</small><b>{money(row.dayRecoveryTarget)}</b></div>{/if}{#if row.actual}<div><small>Gross billed · GST included</small><b>{money(row.actual.grossPaise)}</b></div><div><small>GST / linked gross credits</small><b>{money(row.actual.gstPaise)} / {money(row.actual.creditGrossPaise)}</b></div><div><small>Saved invoice costs</small><b>{money(row.actual.savedCostPaise)}</b></div>{#if row.actual.masterFallbackBills}<div><small>Planning cost · includes current Product Master estimate</small><b>{money(planningCost(row.actual))}</b></div>{/if}{/if}</div>{#if row.actual?.issues.length}<p class="evidence-note">{row.actual.issues.join(' · ')}</p>{/if}{/if}</article>
 {/each}
 <div class="page-controls"><button disabled={pageIndex===0} onclick={()=>{dayPage=pageIndex-1;expandedDay='';}}>‹ Previous</button><small>{pageIndex*7+1}–{Math.min((pageIndex+1)*7,dailyRows.length)} of {dailyRows.length}</small><button disabled={pageIndex+1>=pageCount} onclick={()=>{dayPage=pageIndex+1;expandedDay='';}}>Next ›</button></div>{/if}
 </section>
 {/if}
 {/if}
 {/if}
</section>
<style>
.profit-breakdown{background:white;border:1px solid #dbe6dd;border-radius:10px;display:grid;padding:3px 11px;font-size:13px}.profit-breakdown>div{display:flex;align-items:center;justify-content:space-between;gap:9px;padding:6px 0;border-bottom:1px solid #eff3ef}.profit-breakdown>div:last-child{border:0}.profit-breakdown b{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}.profit-breakdown .subtotal{font-weight:700;color:#315d45;border-top:1px solid #dceade}.profit-breakdown .net{font-size:16px;padding:9px 0}.profit-breakdown .negative{color:#a73522}

.predictor{display:grid;gap:8px;min-width:0;color:#263c2e}.predictor header,.panel-head,.page-controls,.progress-info{display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap}.predictor h2,.predictor h3,.predictor p{margin:0}.predictor h2{font-size:clamp(20px,4vw,26px)}.predictor h3{font-size:15px}.predictor small,.hint,.evidence-note{font-size:11px;line-height:1.4;color:#64756a}.predictor .eyebrow{font-size:10px;font-weight:750;letter-spacing:.07em}.panel{border:1px solid #dfe8e0;border-radius:12px;padding:10px;background:white;min-width:0;overflow-wrap:anywhere}.controls,.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.controls label,.form-grid label{display:grid;align-content:start;gap:3px;min-width:0;font-size:12px;font-weight:650}.wide{grid-column:1/-1}.predictor input,.predictor select{font:inherit;box-sizing:border-box;min-width:0;width:100%;max-width:100%;min-height:44px;border:1px solid #c9dacd;border-radius:8px;background:#fff;color:#263c2e;padding:7px}.predictor button{font:inherit;font-size:12px;font-weight:700;padding:8px 12px;border:1px solid #cdded0;background:#f1f6f1;color:#315d45;border-radius:8px;min-height:44px;cursor:pointer}.predictor button:disabled{opacity:.55;cursor:not-allowed}.predictor button.primary,.segments button[aria-pressed=true]{background:#315d45;color:white;border-color:#315d45}.predictor .badge{font-size:10px;font-weight:650;padding:4px 7px;background:#eaf3ec;border-radius:999px;color:#315d45}.segments{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;background:#edf4ee;padding:4px;border-radius:10px}.segments button{padding:5px;white-space:nowrap;border-color:transparent}.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#d4a54e;margin-left:5px}.event-progress{display:grid;gap:7px;background:#f4faf5;border-color:#c4dacb}.progress-info{font-size:12px}.progress-line{height:4px;background:#dae9dd;border-radius:999px;overflow:hidden}.progress-line>span{display:block;height:100%;background:#477e5b;border-radius:999px}.event-profit{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(0,1fr);gap:8px;align-items:center;padding:8px;background:white;border:1px solid #dfe8e0;border-radius:9px}.event-profit>div{display:grid;gap:3px;min-width:0}.event-profit strong{font-size:clamp(23px,5vw,36px);line-height:1.12;color:#315d45;overflow-wrap:anywhere}.event-profit b{font-size:12px}.event-profit .margin{border-left:1px solid #dfe8e0;padding-left:8px}.event-profit .margin strong{font-size:clamp(18px,4vw,25px)}.negative,.event-profit strong.negative{color:#a73522}.event-grid,.event-recovery,.overview-footer,.detail-grid{display:grid;gap:5px;grid-template-columns:repeat(2,minmax(0,1fr))}.event-grid>div,.event-recovery>div{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere;padding:7px;border:1px solid #dfe8e0;border-radius:8px;background:white}.event-grid strong,.event-recovery strong{font-size:clamp(15px,3vw,20px);line-height:1.15}.event-recovery>div{background:#315d45;color:white}.event-recovery small{color:#e5f4e6}.coach{display:grid;gap:3px;border-radius:8px;background:#e7f1e9;padding:8px;font-size:12px;line-height:1.4}.coach strong{color:#315d45}.overview-footer button{background:white}.evidence{border-top:1px solid #dfe8e0;padding-top:3px}.evidence summary{cursor:pointer;font-size:12px;font-weight:700;color:#315d45;list-style:none;display:flex;justify-content:space-between;align-items:center;min-height:40px}.evidence summary::-webkit-details-marker{display:none}.evidence[open] summary span{transform:rotate(180deg)}.evidence p{margin:6px 0}.detail-grid{padding:5px 0}.detail-grid>div{display:grid;gap:2px;min-width:0;overflow-wrap:anywhere}.detail-grid b{font-size:13px}.alert,.notice,.evidence-note{padding:6px 8px;border-radius:8px;font-size:11px}.alert{background:#fff1eb;color:#8c352a}.notice{background:#eaf5eb;color:#315d45}.evidence-note{background:#fdf7e9;color:#765823}.plan-panel,.daily-panel,.day-list{display:grid;gap:7px}.form-grid{margin:4px 0}.plan-totals{background:#f5f9f5;border-radius:8px}.save-bar{position:sticky;bottom:0;z-index:1;display:flex;gap:8px;align-items:center;background:white;padding:7px 0}.save-bar button{flex:1}.day{border-top:1px solid #dfe8e0}.daily-labels,.day-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) 14px;gap:4px;align-items:center;text-align:left}.daily-labels{padding:3px 5px}.predictor button.day-row{width:100%;min-height:44px;background:white;border:0;padding:5px;white-space:normal;color:#263c2e;font-size:12px;border-radius:5px}.day-row>span:first-child{display:grid;gap:1px}.day-row b,.day-row small{overflow-wrap:anywhere;min-width:0}.day-row[aria-expanded=true]{background:#edf5ef}.row-details{padding:8px}.page-controls{margin-top:4px}.page-controls button{padding:6px 9px}.selected-day{margin:2px 0}
@media(min-width:760px){.event-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.event-grid.plan-totals,.event-grid.selected-day{grid-template-columns:repeat(2,minmax(0,1fr))}.form-grid,.detail-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.wide{grid-column:auto}.event-profit{grid-template-columns:minmax(0,3fr) minmax(0,1fr)}}
@media(max-width:450px){.controls{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}.controls label{font-size:10px}.panel{padding:8px}.predictor input,.predictor select{font-size:13px}.controls input{padding:5px}.form-grid label{font-size:11px}.form-grid small{font-size:10px}.event-profit .margin{padding-left:6px}.predictor .badge{font-size:10px}.predictor .event-progress{gap:6px}}

.predictor{gap:7px}.predictor .compact-head{flex-wrap:nowrap;align-items:center;gap:6px}.predictor .compact-head>div{min-width:0}.predictor .compact-head h2{font-size:17px;letter-spacing:-.2px}.forecast-label{font-size:10px;color:#65796b;line-height:1.3;font-weight:650;margin-top:3px!important}.predictor .compact-head .refresh{flex:0 0 auto;background:white;font-size:11px;min-height:38px;padding:5px 9px;white-space:nowrap}
.predictor .controls{padding:7px 8px;gap:6px;border-radius:10px}.predictor .controls label{font-size:11px;gap:3px}.predictor .controls input,.predictor .controls select{min-height:38px;padding:6px 7px;font-size:13px}
.predictor .segments{gap:3px;padding:3px;border:1px solid #dce6df;background:#f0f4f0;border-radius:9px}.predictor .segments button{min-height:36px;padding:5px 6px;font-size:11px;border-color:transparent;background:transparent;color:#526458}.predictor .segments button[aria-pressed=true]{background:white;border-color:#bfd2c3;color:#27563b;box-shadow:0 1px 2px #1f3c2712}
.predictor .event-progress{background:#edf5ef;border-color:#cedfd2}.predictor .event-profit{padding:8px;gap:6px}.predictor .event-profit strong{font-size:clamp(22px,4.5vw,31px)}.predictor .evidence-note{line-height:1.4}
@media(max-width:390px){.predictor .controls{grid-template-columns:minmax(0,1.05fr) minmax(0,1fr)}.predictor .controls label{font-size:10px}.predictor .controls input,.predictor .controls select{font-size:12px;padding:5px 4px}.predictor .event-profit .margin strong{font-size:18px}}
</style>
