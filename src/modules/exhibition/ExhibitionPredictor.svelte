<script lang="ts">
 import {onDestroy} from 'svelte';
 import {collection,doc,getDoc,getDocs,query,limit} from 'firebase/firestore';
 import {httpsCallable} from 'firebase/functions';
 import {auth,db,functions} from '../../services/firebase/client';
 import {observeComponentAuth} from '../../services/firebase/componentAuth';
 import {canAccessModule} from '../../permissions/rbac';
 import {buildForecast,observedBasis,eventDays,isDate,isPlan,type Plan,type EventPeriod,type Evidence} from '../../../functions/src/exhibition/exhibitionPredictorMath';
 import {summarizeEventToDate} from './predictorEventToDate';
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
 let events=$state<ExpoEvent[]>([]),selected=$state(''),asOf=$state(today()),view=$state<View|null>(null),draft=$state<Draft>(emptyDraft()),baseline=$state<Draft>(emptyDraft()),boundVersion=$state(0),conflict=$state(false),showPlan=$state(true);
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
 const focusEvidence=$derived(view?.evidence.complete?view.evidence.days.find(d=>d.date===focusDate):undefined);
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
  const g=++generation;authorized=false;loading=true;loadingView=false;saving=false;view=null;events=[];selected='';draft=emptyDraft();baseline=emptyDraft();boundVersion=0;conflict=false;showPlan=true;pending=null;error='';notice='';lastRefresh='';recoveryBlocked=false;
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
   if(replaceDraft||!wasDirty){baseline=r.saved?fromPlan(r.saved.plan):emptyDraft(eventDays(r.event.startDate,r.event.endDate).length);draft={...baseline};boundVersion=r.saved?.version??0;conflict=false;if(replaceDraft)showPlan=!r.saved||!r.planPeriodMatches;}
   else if((r.saved?.version??0)!==oldVersion){notice='Another device changed the plan. Keep or reload the saved version explicitly.';conflict=true;showPlan=true;}
   if(pending){draft=fromPlan(pending.plan);showPlan=true;}
  }catch(e){if(alive&&g===generation){view=null;error=notice.startsWith('Plan save confirmed')?'Plan save confirmed, but latest evidence could not refresh. Use Refresh; do not submit it again.':e instanceof Error?e.message:'Could not refresh event evidence.';}}
  finally{if(alive&&g===generation)loadingView=false;}
 }
 function resolveConflict(keep:boolean){if(!view)return;baseline=view.saved?fromPlan(view.saved.plan):emptyDraft(eventDays(view.event.startDate,view.event.endDate).length);boundVersion=view.saved?.version??0;if(!keep)draft={...baseline};conflict=false;notice=keep?'Draft retained against the current version. Review before saving.':'Saved version loaded.';}
 function selectEvent(e:ExpoEvent){
  if(saving)return;selected=e.id;draft=emptyDraft();baseline=emptyDraft();boundVersion=0;conflict=false;showPlan=true;view=null;notice='';restorePending(selected);void loadView(true);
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
 <header><div><p class="eyebrow">FORECAST · NOT ACCOUNTING</p><h2>Predictor</h2><p>Plan once. Track event progress and recovery.</p></div><button class="refresh" onclick={()=>void loadView()} disabled={!authorized||!selected||loadingView||saving}>↻ Refresh</button></header>
 {#if error}<p class="alert" role="alert">{error}</p>{/if}{#if notice}<p class="notice" role="status">{notice}</p>{/if}
 {#if loading}<p>Loading exhibitions…</p>{:else if !authorized}<p>Exhibition management access is unavailable.</p>
 {:else if !events.length}<p>No configured exhibition found. Create or import the event under Events first.</p>
 {:else}
 <div class="controls panel"><label>Exhibition<select aria-label="Exhibition" value={selected} onchange={e=>pickEvent(e.currentTarget)} disabled={saving||loadingView}>{#each events as e}<option value={e.id}>{e.eventName} · {e.startDate} to {e.endDate}</option>{/each}</select></label><label>Review through (India date)<input type="date" max={today()} value={asOf} onchange={e=>{asOf=e.currentTarget.value;void loadView();}} disabled={saving||loadingView}/></label></div>
 {#if pending}<div class="alert" role="status">Plan save awaiting confirmation. <button onclick={()=>void retry()} disabled={saving||loadingView||recoveryBlocked}>Retry same plan</button></div>{/if}
 {#if loadingView}<p>Checking exact event sales and credits…</p>{:else if view}
 {#if cumulative}
 <section class="panel event-progress" aria-label="Event-to-date results"><div class="panel-head"><div><p class="eyebrow">EVENT TO DATE</p><h3>{view.event.eventName}</h3><small>{cumulative.through?view.event.startDate+' – '+cumulative.through:'Event not started'} · {cumulative.elapsed} of {cumulative.totalDays} days · {cumulative.remaining} remaining</small></div><span class="badge">{showPreview?'Draft plan preview':'Saved plan'}</span></div>
 <div class="progress-line" role="progressbar" aria-label="Elapsed event days" aria-valuemin={0} aria-valuemax={cumulative.totalDays} aria-valuenow={cumulative.elapsed}><span style:width={(cumulative.totalDays?100*cumulative.elapsed/cumulative.totalDays:0)+'%'}></span></div>
 <div class="event-profit"><small>{cumulative.estimated?'Estimated cumulative profit / loss':'Cumulative provisional profit / loss'}</small><strong class:negative={(cumulative.profit??0)<0}>{money(cumulative.profit)}</strong><b>{cumulative.profit===null?'Not enough matched evidence':cumulative.profit<0?'Loss to recover':cumulative.profit>0?'Profit to date':'Break even'}</b><small>{cumulative.estimated?'Recorded-cost P/L: Unknown · estimates include only missing-cost days at the available margin.':cumulative.profit===null?'Needs complete net sales, recorded costs and valid plan.':'Saved invoice costs less allocated planned expenses; actual lot costs are not verified.'}</small></div>
 <div class="event-grid"><div><small>Total gross billed · GST included</small><strong>{money(cumulative.gross)}</strong><small>{cumulative.bills??'Unknown'} bills · credits {money(cumulative.credits)}</small></div><div><small>Total net sales · GST/credits excluded</small><strong>{money(cumulative.net)}</strong></div><div><small>{cumulative.recordedCost===null?'Matched recorded product cost':'Recorded product cost'}</small><strong>{money(cumulative.recordedCost??cumulative.matchedCost)}</strong>{#if cumulative.estimated}<small>Estimated total product cost {money(cumulative.estimatedCost)}</small>{:else if cumulative.recordedCost===null}<small>Complete product cost unknown</small>{/if}</div><div><small>Allocated planned expense to date</small><strong>{money(cumulative.allocated)}</strong></div></div>
 {#if !cumulative.complete}<p class="alert">{view.evidence.reason||'Event evidence is incomplete; cumulative sales and profit cannot be estimated.'}</p>{:else if cumulative.missingDays}<p class="hint">{cumulative.missingDays} elapsed days have missing saved costs.{#if cumulative.estimated} Those positive-net days use {percent(marginBasis?.percent)} {observed?'weighted recorded margin':'manual estimate'}; matched days retain their own costs.{:else} Cumulative estimate unavailable without sufficient net sales and margin evidence.{/if}</p>{/if}
 {#if cumulative.nextDate}<div class="event-recovery"><div><small>{cumulative.estimated?'Estimated ':''}next-day sales to recover loss · {cumulative.nextDate}</small><strong>{money(cumulative.nextRecovery)}</strong></div><div><small>{cumulative.estimated?'Estimated ':''}average sales per remaining day to break even overall</small><strong>{money(cumulative.averageRecovery)}</strong></div>{#if parsed?.desiredProfitTotalPaise}<div><small>Next-day sales toward desired-profit goal</small><strong>{money(cumulative.nextGoal)}</strong></div><div><small>Average per remaining day to reach event profit goal</small><strong>{money(cumulative.averageGoal)}</strong></div>{/if}</div><p class="hint">Targets are GST-exclusive; include future allocated expenses. Remaining-day averages account for the cumulative profit or loss. {cumulative.estimated?'Based on estimated cumulative profit/loss. ':''}As-of date includes partial day sales.</p>{/if}
 {#if cumulative.goalDelta!==null}<div class="coach"><b>What to do next</b><p>{cumulative.estimated?'Estimated: ':''}{cumulative.goalDelta<0?'Behind the cumulative profit goal by '+money(-cumulative.goalDelta):cumulative.goalDelta>0?'Ahead of the cumulative profit goal by '+money(cumulative.goalDelta):'On the cumulative profit goal'}.{#if cumulative.requiredAverage!==null} Aim for {money(cumulative.requiredAverage)} net sales per remaining day{parsed?.desiredProfitTotalPaise?' toward your profit goal':' to break even over the whole event'}.{/if}{#if cumulative.dailyPace!==null} Completed-day pace: {money(cumulative.dailyPace)}/day ({cumulative.completedDays} days, excluding today's partial sales).{/if}{#if cumulative.multiplier!==null} Required pace is {new Intl.NumberFormat('en-IN',{maximumFractionDigits:1}).format(cumulative.multiplier)}× that pace.{/if}</p>{#if cumulative.atCurrentPace!==null}<p><strong>At this pace: {money(cumulative.atCurrentPace)}</strong> estimated end-event profit/loss, assuming the same sales mix and no further sales on the review day if still in progress.</p>{/if}</div>{/if}
 <p class="hint">Exact event-tagged sales only · credits through {asOf} · refreshed {lastRefresh} IST. Planned expenses are not recorded payments.</p></section>
 {/if}
 <section class="panel margin-summary" aria-label="Calculated product margin"><div class="panel-head"><div><h3>Calculated product margin</h3><span class="margin-value">{percent(marginBasis?.percent)}</span></div><span class="badge">{observed?marginBasis?.source==='observed-partial'?'Partial · provisional':'Automatic · provisional':marginBasis?.source==='manual'?'Manual fallback':'No matched sales'}</span></div>
 {#if observed}<p class="hint">Weighted GST-exclusive net sales {money(marginBasis?.matchedSalesPaise)} less saved invoice costs {money(marginBasis?.matchedCostPaise)}. Matched {marginBasis?.matchedBills} of {marginBasis?.knownBills} known bills across {marginBasis?.matchedDays} sold days.{#if marginBasis?.unmatchedDays} {marginBasis.unmatchedDays} elapsed days lack matching evidence and are excluded.{/if} Saved billed costs are provisional, not verified actual lot costs.</p>
 {#if (marginBasis?.numerator??0)<=0}<p class="alert">Measured margin is zero or negative. No positive recovery target at this sales mix; manual fallback is not used.</p>{/if}
 {:else}<p class="hint">No eligible positive net sales with matching costs yet. Save your costs now; optionally enter a planning estimate for targets until matching sales arrive.</p>{/if}</section>
 <div class="panel plan-panel"><div class="panel-head"><div><h3>Event plan</h3><small>{view.event.startDate} – {view.event.endDate} · {eventDays(view.event.startDate,view.event.endDate).length} days</small></div><div class="actions"><span class="badge">{showPreview?'Draft preview':view.saved?'Saved plan v'+view.saved.version:'Not saved'}</span>{#if view.saved}<button onclick={()=>showPlan=!showPlan} disabled={saving||Boolean(pending)}>{showPlan?'Hide plan':view.event.status==='closed'?'View plan':'Edit plan'}</button>{/if}</div></div>
 {#if conflict}<div class="alert">The saved plan changed. <button onclick={()=>resolveConflict(false)}>Load saved plan</button> <button onclick={()=>resolveConflict(true)}>Keep my unsaved draft</button></div>{/if}
 {#if !view.planPeriodMatches}<p class="alert">Event dates changed. Review costs for the new dates and save again.</p>{/if}
 {#if showPlan||!view.saved||conflict}
 <div class="form-grid">{#each visibleFields as f}<label class:wide={f.key==='marginBasisPoints'}>{f.label}<input aria-label={f.label} inputmode={f.key==='hotelNights'?'numeric':'decimal'} type="text" bind:value={draft[f.key]} disabled={saving||Boolean(pending)||view.event.status==='closed'} placeholder={f.key==='marginBasisPoints'?'Optional':'0'}/>{#if f.hint}<small>{f.hint}</small>{/if}</label>{/each}</div>
 <p class="hint">Rent paid is a manually recorded planning amount, not a payment entry. Total agreed rent stays in the cost estimate. Matching sale costs calculate margin automatically. A manual estimate is optional only when evidence is unavailable.</p>
 <div class="actions"><button class="primary" onclick={()=>void submit()} disabled={!canSave}>{saving?'Saving…':'Save plan'}</button>{#if view.event.status==='closed'}<small>Closed event is read-only.</small>{/if}</div>{:else if parsed}<div class="day-grid plan-summary"><div><small>Agreed rent / paid</small><b>{money(parsed.rentTotalPaise)} / {money(parsed.rentPaidPaise)}</b></div><div><small>Product margin for forecast</small><b>{percent(marginBasis?.percent)}</b></div><div><small>Desired event profit</small><b>{money(parsed.desiredProfitTotalPaise)}</b></div></div>{/if}</div>
 {#if !parsed}<p class="hint">Check invalid plan amounts or optional margin estimate before saving.</p>{:else if forecast}
 <div class="metrics" aria-label="Plan totals"><div><small>Total allocated expense</small><strong>{money(forecast.totalCost)}</strong></div><div><small>Rent remaining (plan)</small><strong>{money(forecast.rentRemaining)}</strong></div><div><small>{dailyFocus?.date??''} break-even sales</small><strong>{money(dailyFocus?.breakEven)}</strong></div><div><small>{dailyFocus?.date??''} planned sales target</small><strong>{money(dailyFocus?.salesTarget)}</strong><small>Desired profit {money(dailyFocus?.goal)}</small></div></div>
 <p class="hint">All targets are GST-exclusive sales, not gross billed amount. Total agreed costs and desired profit are allocated evenly over the full event's calendar days.</p>
 <div class="panel recovery"><div class="panel-head"><div><h3>{dailyFocus?.date??'Selected day'} · Daily recovery</h3><small>Based on earlier known days only</small></div><span class="badge">Estimate</span></div>
 <div class="recovery-grid"><div class="highlight"><small>Sales to recover earlier loss</small><strong>{money(dailyFocus?.dayRecoveryTarget)}</strong></div><div><small>Remaining sales on selected day</small><strong>{money(dailyFocus?.remainingRecoverySales)}</strong></div><div><small>Sales to recover desired-profit gap</small><strong>{money(dailyFocus?.dayGoalRecoveryTarget)}</strong></div><div><small>Remaining sales toward profit goal</small><strong>{money(dailyFocus?.remainingGoalSales)}</strong></div></div><p class="hint">Recovery uses earlier days' matched billed costs; missing cost makes recovery unknown. Remaining uses the selected day's own matched contribution. For future days, no sales have been counted.</p></div>
 <div class="metrics selected-day" aria-label="Selected day results"><div><small>{focusDate} · GST-exclusive net sales</small><strong>{money(focusEvidence?.netSalesPaise)}</strong><small>Credits through {asOf}</small></div><div><small>Provisional profit / loss · saved billed costs</small><strong class:negative={(dailyFocus?.savedCostProfit??0)<0}>{money(dailyFocus?.savedCostProfit)}</strong><small>Less allocated planned expense; actual lot cost not verified</small></div></div>
 <div class="panel"><h3>Daily performance</h3><p class="hint">Canonical event ID only. Older sales without that ID are not counted or assumed zero; no name/date matching. Completeness applies to exact event-tagged records only. Linked recorded expense amount {money(view.evidence.linkedExpensesPaise)} (shown separately; not added to planned costs). {view.evidence.excludedRows} other/cancelled or ineligible linked records excluded. {view.evidence.notesThroughAsOf} credits through review date, including {view.evidence.postEventNotes} after event end. Refreshed {lastRefresh} IST.</p>
 {#each forecast.rows as row (row.date)}<article class="day"><div class="day-head"><b>{row.date}</b><span>{row.actual?row.actual.billCount+' bills':row.date>asOf?'Future':'Evidence unavailable'}</span></div><div class="day-grid"><div><small>Allocated costs</small><b>{money(row.cost)}</b></div><div><small>Desired profit</small><b>{money(row.goal)}</b></div><div><small>Net sales target</small><b>{money(row.salesTarget)}</b></div>{#if row.dayRecoveryTarget!==null}<div><small>Recover earlier loss target</small><b>{money(row.dayRecoveryTarget)}</b></div>{/if}{#if row.actual}<div><small>Gross billed · GST included</small><b>{money(row.actual.grossPaise)}</b></div><div><small>GST / linked gross credits</small><b>{money(row.actual.gstPaise)} / {money(row.actual.creditGrossPaise)}</b></div><div><small>Net sales · after GST/credits</small><b>{money(row.actual.netSalesPaise)}</b></div><div><small>Provisional P/L · saved invoice costs less planned expense</small><b class:negative={(row.savedCostProfit??0)<0}>{money(row.savedCostProfit)}</b></div>{/if}</div>{#if row.actual?.issues.length}<p class="hint">{row.actual.issues.join(' · ')}</p>{/if}</article>{/each}
 </div>
 {/if}
 {/if}
 {/if}
</section>
<style>
.predictor{display:grid;gap:10px;min-width:0;color:#263c2e}.predictor header,.panel-head,.day-head,.actions{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}.predictor h2,.predictor h3,.predictor p{margin:0}.predictor header h2{font-size:clamp(21px,4vw,28px)}.predictor header p,.hint,small{font-size:12px;color:#64756a;line-height:1.45}.predictor .eyebrow{font-size:10px;font-weight:800;letter-spacing:.08em}.panel{border:1px solid #dfe8e0;border-radius:12px;padding:12px;background:white;min-width:0;overflow-wrap:anywhere}.controls,.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.controls label,.form-grid label{display:grid;align-content:start;gap:4px;min-width:0;font-size:12px;font-weight:650}.wide{grid-column:1/-1}.predictor input,.predictor select{font:inherit;box-sizing:border-box;min-width:0;width:100%;max-width:100%;min-height:44px;border:1px solid #c9dacd;border-radius:8px;background:#fff;color:#263c2e;padding:8px}.predictor button{font:inherit;font-size:12px;font-weight:700;padding:10px 14px;border:1px solid #cdded0;background:#f1f6f1;color:#315d45;border-radius:8px;min-height:44px;cursor:pointer}.predictor button:disabled{opacity:.55;cursor:not-allowed}.predictor button.primary{background:#315d45;color:white}.predictor .badge{font-size:11px;font-weight:700;padding:5px 8px;background:#eef4ee;border-radius:999px;color:#315d45}.form-grid{margin:10px 0}.actions{margin-top:9px}.metrics,.recovery-grid,.day-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.metrics>div,.recovery-grid>div{display:grid;gap:5px;border:1px solid #dfe8e0;border-radius:10px;padding:10px;background:#f5f9f5;min-width:0;overflow-wrap:anywhere}.metrics strong,.recovery-grid strong{font-size:clamp(17px,3vw,23px)}.recovery-grid{margin:10px 0}.recovery-grid>.highlight{background:#315d45;color:white}.highlight small{color:#e5f4e6}.negative{color:#a73522}.day{padding:10px 0;border-top:1px solid #e1ebe3;min-width:0}.day-head span{font-size:11px;color:#64756a}.day-grid{margin:8px 0}.day-grid>div{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere}.day-grid b{font-size:14px}.alert,.notice{padding:8px;border-radius:8px;font-size:12px}.alert{background:#fff1eb;color:#8c352a}.notice{background:#eaf5eb;color:#315d45}@media(min-width:760px){.metrics{grid-template-columns:repeat(4,minmax(0,1fr))}.form-grid,.recovery-grid,.day-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.wide{grid-column:auto}}.margin-value{display:block;font-size:clamp(25px,5vw,33px);font-weight:750;color:#315d45;margin:5px 0}.margin-summary{background:#eef7ef}.metrics.selected-day{grid-template-columns:repeat(2,minmax(0,1fr))}.selected-day>div{background:#eaf5ed}@media(max-width:450px){.controls{grid-template-columns:1fr}.panel{padding:9px}.form-grid,.metrics,.recovery-grid,.day-grid{gap:6px}.predictor input,.predictor select{font-size:14px}.day-grid small,.form-grid small{font-size:11px}}
.event-progress{background:#f4faf5;border-color:#c4dacb;display:grid;gap:10px}.progress-line{height:5px;background:#dae9dd;border-radius:999px;overflow:hidden}.progress-line>span{display:block;height:100%;background:#477e5b;border-radius:999px}.event-profit{display:grid;gap:4px;padding:12px;background:white;border:1px solid #dfe8e0;border-radius:10px}.event-profit strong{font-size:clamp(28px,6vw,42px);line-height:1.1;color:#315d45;overflow-wrap:anywhere}.event-profit strong.negative{color:#a73522}.event-profit b{font-size:13px}.event-grid,.event-recovery{display:grid;gap:6px;grid-template-columns:repeat(2,minmax(0,1fr))}.event-grid>div,.event-recovery>div{display:grid;gap:4px;min-width:0;overflow-wrap:anywhere;padding:9px;border:1px solid #dfe8e0;border-radius:9px;background:white}.event-grid strong,.event-recovery strong{font-size:clamp(16px,3vw,22px)}.event-recovery>div{background:#315d45;color:white}.event-recovery small{color:#e5f4e6}@media(min-width:760px){.event-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.event-recovery{grid-template-columns:repeat(2,minmax(0,1fr))}}
.coach{display:grid;gap:5px;border-radius:9px;background:#e7f1e9;padding:10px;font-size:12px;line-height:1.5}.coach p{font-size:12px}.coach strong{color:#315d45}
</style>
