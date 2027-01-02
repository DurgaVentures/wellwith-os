<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { onMount,onDestroy } from 'svelte';
  import { doc, getDocFromServer } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth, db, functions } from '../../services/firebase/client';
  import OwnAttendanceHistory from './OwnAttendanceHistory.svelte';
  import StaffCounterExpenses from '../expenses/StaffCounterExpenses.svelte';
  import { indiaAttendanceDate } from './attendanceDate';
  import { canAccessModule, type AppRole, type ModuleKey } from '../../permissions/rbac';

  type Site={siteId:'store'|'exhibition';siteName:string};
  type ShiftSession = { id:string; employeeId:string; staffUid:string; employeeName:string; date:string; checkInAt?:any; checkOutAt?:any; checkInLocation?:{latitude:number;longitude:number;accuracy:number}; checkOutLocation?:{latitude:number;longitude:number;accuracy:number};checkInSite?:Site|null;checkOutSite?:Site|null;status:'checked_in'|'completed'; };
  type TodayStatus={date:string;shouldRemind:boolean;status:string;siteNames:string[]};
  type CounterStatus={eventId?:string;version:1;ownDrawerShiftId:string|null;counterState:'open'|'closed'|'unavailable'};
  type PunchAttempt={action:'check_out';date:string;location:{latitude:number;longitude:number;accuracy:number}|null;counterProtocolVersion:1;requestId:string;counterException:{drawerShiftId:string;reason:string}|null};
  let counter=$state<CounterStatus|null>(null),counterPrompt=$state<string|null>(null),exceptionReason=$state(''),pendingPunch=$state<PunchAttempt|null>(null),punchRecoveryBlocked=$state(false);
  const attemptKey=(uid:string)=>'wellwith:staff-counter-punch:'+uid;
  const validSavedDate=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v&&v<=today();
  function recoverPunch(uid:string){pendingPunch=null;punchRecoveryBlocked=false;try{const raw=sessionStorage.getItem(attemptKey(uid));if(raw){const p=JSON.parse(raw) as PunchAttempt;if(p.action!=='check_out'||!validSavedDate(p.date)||p.counterProtocolVersion!==1||typeof p.requestId!=='string')throw Error('Invalid saved punch');pendingPunch=p;}}catch{punchRecoveryBlocked=true;}}
  async function fetchCounter(uid:string){if(!functions)return null;const seq=generation;try{const r=await httpsCallable<{action:string},CounterStatus>(functions,'recordStaffAttendance')({action:'get_counter_status'});if(auth?.currentUser?.uid===uid&&seq===generation&&r.data.version===1){counter=r.data;return r.data;}}catch{/* Final versioned punch verifies drawer ownership independently. */}if(auth?.currentUser?.uid===uid&&seq===generation)counter=null;return null;}
  function clearExactPunch(uid:string,attempt:PunchAttempt){const key=attemptKey(uid);if(sessionStorage.getItem(key)!==JSON.stringify(attempt))throw Error('Saved punch differs from confirmed attempt. Review the saved result before continuing.');sessionStorage.removeItem(key);}
  async function commitPunch(attempt:PunchAttempt,uid:string,seq:number){
    if(!functions||auth?.currentUser?.uid!==uid||generation!==seq)throw Error('Account or attendance view changed. Sign in again to recover the saved punch.');
    const call=httpsCallable<PunchAttempt,{action?:string;status?:string;siteName?:string|null;counterExceptionRecorded?:boolean;counterState?:string;replayed?:boolean}>(functions,'recordStaffAttendance');
    const result=(await call(attempt)).data;if(result.action!=='check_out'||result.status!=='completed'||!['open','closed','unavailable'].includes(result.counterState??'')||typeof result.counterExceptionRecorded!=='boolean')throw Error('Attendance response did not confirm the counter protocol. Refresh and ask HR to verify before retrying.');
    if(auth?.currentUser?.uid!==uid||generation!==seq)return;
    let markerWarning=false;try{clearExactPunch(uid,attempt);}catch{markerWarning=true;}
    pendingPunch=null;counterPrompt=null;exceptionReason='';await load();if(markerWarning&&auth?.currentUser?.uid===uid)punchRecoveryBlocked=true;
    if(auth?.currentUser?.uid===uid)notice=(attempt.date===today()?'Punch out recorded':'Saved punch out for '+attempt.date+' confirmed')+(result.siteName?' at '+result.siteName:'')+(result.counterExceptionRecorded?'. Manager handover exception saved; the drawer was open at punch-out and needs separate review.':'.')+(result.counterState==='unavailable'?' Counter status was unavailable; manager must verify separately.':'')+(markerWarning?' The saved attempt could not be safely cleared. Ask HR to verify it; do not repeat the punch.':'');
  }
  async function punchOut(withException=false){
    if(!auth?.currentUser||!employee||busy||punchRecoveryBlocked)return;
    const uid=auth.currentUser.uid,seq=generation,workday=today();busy=true;error='';notice='';
    let attempt:PunchAttempt|null=null;
    const current=()=>auth?.currentUser?.uid===uid&&generation===seq;
    try{
      if(pendingPunch){attempt=pendingPunch;await commitPunch(attempt,uid,seq);return;}
      const status=await fetchCounter(uid),own=status?.ownDrawerShiftId??null;
      if(!current())throw Error('Account changed. Sign in again.');
      if(!withException&&own){counterPrompt=own;return;}
      if(withException&&(!counterPrompt||exceptionReason.trim().length<12||exceptionReason.trim().length>1000))throw Error('Enter a detailed reason (12–1,000 characters).');
      if(withException&&status&&own!==counterPrompt){counterPrompt=own;exceptionReason='';throw Error('Store drawer changed. Review and punch out again.');}
      const location=await validatedLocation();if(!current())throw Error('Account changed. Sign in again.');
      if(today()!==workday)throw Error('India work date changed. Ask HR to review the previous date.');
      attempt={action:'check_out',date:workday,location,counterProtocolVersion:1,requestId:crypto.randomUUID(),counterException:withException?{drawerShiftId:counterPrompt!,reason:exceptionReason.trim()}:null};
      try{if(sessionStorage.getItem(attemptKey(uid)))throw Error('Existing saved punch');sessionStorage.setItem(attemptKey(uid),JSON.stringify(attempt));}catch{throw Error('Unable to safely save the punch attempt. Refresh the browser and recover any saved result first.');}
      pendingPunch=attempt;await commitPunch(attempt,uid,seq);
    }catch(e){
      if(!current())return;
      const details=(e as {details?:{notApplied?:boolean;handoverRequired?:boolean;drawerShiftId?:string}})?.details;
      if(details?.notApplied&&attempt){try{clearExactPunch(uid,attempt);pendingPunch=null;}catch{punchRecoveryBlocked=true;}if(details.handoverRequired&&details.drawerShiftId)counterPrompt=details.drawerShiftId;else{counterPrompt=null;exceptionReason='';}}
      error=e instanceof Error?e.message:'Unable to record attendance.';
    }finally{busy=false;}
  }

  let {ownHistoryEnabled=false,onNavigate = (key:ModuleKey)=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key}}))}: {ownHistoryEnabled?:boolean;onNavigate?:(key:ModuleKey)=>void}=$props();
  const shortcuts: {key:ModuleKey; icon:string; label:string; description:string}[] = [
    {key:'payslips',icon:'▤',label:'Payslips',description:'View salary slips'},
    {key:'wallet',icon:'₹',label:'Staff wallet',description:'View your wallet'},
    {key:'leaveRequests',icon:'◷',label:'Leave',description:'Request & track leave'},
    {key:'attendanceCorrections',icon:'↺',label:'Punch correction',description:'Request a missed punch fix'},
    {key:'holidayCalendar',icon:'▦',label:'Holidays',description:'Company calendar'},
    {key:'announcements',icon:'◉',label:'Announcements',description:'Team updates'}
  ];
  let shift = $state<ShiftSession|null>(null);
  let siteNames = $state<string[]>([]);
  let generation=0;let loadedDate='';
  type LunchSession = { id:string; employeeId:string; staffUid:string; employeeName:string; date:string; allowanceMinutes:number; lunchStartedAt?:any; lunchEndedAt?:any; startedBy:string; endedBy?:string; status:'on_break'|'completed'; createdAt?:any };
  let session = $state<LunchSession|null>(null);
  let employee = $state<{id:string;name:string;allowance:number;gpsRequired:boolean}|null>(null);
  let role = $state<AppRole|null>(null);
  let loading = $state(true); let busy = $state(false); let error = $state(''); let notice = $state(''); let now = $state(Date.now());
  const today = indiaAttendanceDate;
  const sessionId = (uid:string,date:string) => `${uid}_${date.replaceAll('-','')}`;
  const asDate = (v:any):Date|null => v?.toDate ? v.toDate() : null;
  const shiftId = sessionId;
  const shiftIn = $derived(asDate(shift?.checkInAt));
  const shiftOut = $derived(asDate(shift?.checkOutAt));
  async function currentLocation() { if(!navigator.geolocation) throw new Error('This device does not provide GPS location. Enable location services and try again.'); return await new Promise<GeolocationPosition>((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,()=>reject(new Error('Location permission is required to punch attendance. Enable location access and try again.')),{enableHighAccuracy:true,timeout:15000,maximumAge:0})); }
  async function validatedLocation() { if(!employee?.gpsRequired)return null; const pos=await currentLocation(); const {latitude,longitude,accuracy}=pos.coords; if(accuracy>100)throw new Error('GPS accuracy is too low. Move to an open area and try again.'); return {latitude,longitude,accuracy}; }
  async function recordAttendance(action:'check_in'|'check_out'|'start_lunch'|'end_lunch',location:{latitude:number;longitude:number;accuracy:number}|null=null) { if(!functions)throw new Error('Attendance service is unavailable.');const call=httpsCallable<unknown,{siteName?:string|null}>(functions,'recordStaffAttendance');return (await call({action,date:today(),location})).data; }
  async function punch(action:'check_in'|'check_out') { if(action==='check_out'){await punchOut();return;}if(!db||!auth?.currentUser||!employee||busy)return; const uid=auth.currentUser.uid; busy=true;error='';notice=''; try { const location=await validatedLocation(); if(auth?.currentUser?.uid!==uid)throw new Error('Account changed. Sign in and try again.'); const result=await recordAttendance(action,location); await load(); if(auth?.currentUser?.uid===uid)notice='Punch in recorded'+(result.siteName?' at '+result.siteName:'')+'.'; } catch(e){error=e instanceof Error?e.message:'Unable to record attendance.';} finally{busy=false;} }
  const started = $derived(asDate(session?.lunchStartedAt));
  const ended = $derived(asDate(session?.lunchEndedAt));
  const elapsed = $derived(started ? Math.max(0,Math.floor(((ended?.getTime()??now)-started.getTime())/60000)) : 0);
  const overdue = $derived(Boolean(session?.status==='on_break' && elapsed>=(session?.allowanceMinutes??0)));
  const timeLabel = (v:Date|null) => v ? v.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'}) : '—';
  const durationLabel = (mins:number) => `${Math.floor(mins/60)}h ${mins%60}m`;

  async function load() {
    const seq=++generation;
    loading=true; error=''; notice=''; employee=null; shift=null; session=null; role=null; siteNames=[];counter=null;counterPrompt=null;exceptionReason='';pendingPunch=null;punchRecoveryBlocked=false;
    const uid=auth?.currentUser?.uid; const firestore=db;
    const current=()=>seq===generation&&auth?.currentUser?.uid===uid;
    try {
      if(!firestore||!uid) throw new Error('Sign in with your staff account first.');
      const profile=await getDocFromServer(doc(firestore,'users',uid));
      if(!current())return;
      if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'staffAttendance')) throw new Error('Your active account is not authorised for staff attendance.');
      role=profile.data().role as AppRole;
      const staffProfile=await getDocFromServer(doc(firestore,'staffAttendanceProfiles',uid));
      if(!current())return;
      if(!staffProfile.exists()||staffProfile.data().status!=='active') throw new Error('Your login is not linked to an active employee record. Ask HR or Super Admin to link it.');
      const workday=today();
      const [shiftSnap,lunchSnap]=await Promise.all([getDocFromServer(doc(firestore,'staffShiftSessions',shiftId(uid,workday))),getDocFromServer(doc(firestore,'staffLunchSessions',sessionId(uid,workday)))]);
      if(!current())return;
      employee={id:String(staffProfile.data().employeeId),name:String(staffProfile.data().employeeName??'Staff'),allowance:Math.min(1440,Math.max(0,Number(staffProfile.data().lunchAllowanceMinutes??60))),gpsRequired:staffProfile.data().gpsRequired!==false};
      shift=shiftSnap.exists()?({id:shiftSnap.id,...shiftSnap.data()} as ShiftSession):null;
      session=lunchSnap.exists()?({id:lunchSnap.id,...lunchSnap.data()} as LunchSession):null;
      now=Date.now();loadedDate=workday;recoverPunch(uid);void fetchCounter(uid);
      if(functions&&employee.gpsRequired) hGetSites(seq,uid);
    } catch(e) { if(current()){error=e instanceof Error?e.message:'Unable to load attendance.';session=null;employee=null;shift=null;siteNames=[];} }
    finally { if(current())loading=false; }
  }
  async function hGetSites(seq:number,uid:string){
    if(!functions)return;
    try{const overview=await httpsCallable<unknown,TodayStatus>(functions,'recordStaffAttendance')({action:'get_today_status'}); if(seq===generation&&auth?.currentUser?.uid===uid&&overview.data.date===today())siteNames=overview.data.siteNames??[];}catch{/* A temporarily unavailable status check never bypasses server punch validation. */}
  }
  async function startLunch() {
    if(!db||!auth?.currentUser||!employee||busy) return;
    busy=true;error='';notice='';
    try { await recordAttendance('start_lunch');await load();notice='Lunch break started. Remember to resume when you return.'; }
    catch(e){error=e instanceof Error?e.message:'Unable to start lunch.';} finally{busy=false;}
  }
  async function endLunch() {
    if(!db||!auth?.currentUser||!session||session.status!=='on_break'||busy) return;
    busy=true;error='';notice='';
    try { await recordAttendance('end_lunch');await load();notice='Lunch break ended and recorded.'; }
    catch(e){error=e instanceof Error?e.message:'Unable to end lunch.';} finally{busy=false;}
  }
  if(auth) observeComponentAuth(auth,()=>{void load();}); else {loading=false;error='Firebase Authentication is not configured.';}
  const refreshClock=()=>{now=Date.now();if(loadedDate&&loadedDate!==today()&&!loading&&!busy)void load();};
  const clock = setInterval(refreshClock,30000);
  onMount(()=>{const visible=()=>{if(document.visibilityState==='visible')refreshClock();};document.addEventListener('visibilitychange',visible);return()=>document.removeEventListener('visibilitychange',visible);});
  onDestroy(()=>{generation++;clearInterval(clock);});
</script><section class="staff-workspace">
  <header class="topbar">
    <div class="brand"><span class="brand-mark">W</span><div><strong>WELLWITH</strong><small>STAFF PORTAL</small></div></div>
    <button class="refresh" onclick={load} disabled={loading} aria-label="Refresh attendance"><span class:spinning={loading}>↻</span></button>
  </header>
  {#if error}<div class="message error" role="alert"><span>!</span><p>{error}</p></div>{/if}
  {#if notice}<div class="message success" role="status"><span>✓</span><p>{notice}</p></div>{/if}
  {#if loading}
    <div class="loading-card"><div class="skeleton-line"></div><div class="skeleton-line short"></div><div class="skeleton-button"></div></div>
  {:else if employee}
    <header class="welcome">
      <div><p class="eyebrow">YOUR WORKDAY</p><h1>Good day, {employee.name.split(' ')[0]} <span>✦</span></h1><p class="date-line">{new Date().toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Kolkata'})}</p></div>
      <div class="avatar">{employee.name.slice(0,1).toUpperCase()}</div>
    </header>
    <section class="attendance-card">
      <div class="card-top"><span class="card-kicker">TODAY'S ATTENDANCE</span><span class="status-pill" class:active={shift?.status==='checked_in'} class:done={shift?.status==='completed'}><i></i>{!shift?'Not started':shift.status==='checked_in'?'On shift':'Completed'}</span></div>
      <div class="live-clock">{new Date(now).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'})}</div>
      <p class="clock-caption">{!shift?'Ready when you are. Start your workday by checking in.':shift.status==='checked_in'?'You are checked in. Have a productive day.':'Your attendance for today is complete.'}</p>
      <div class="punch-grid">
        <div class="punch-cell"><span class="punch-symbol">↗</span><div><small>PUNCH IN</small><strong>{timeLabel(shiftIn)}</strong>{#if shift?.checkInSite}<span class="site-name">{shift.checkInSite.siteName}</span>{/if}</div></div>
        <div class="punch-cell"><span class="punch-symbol">↙</span><div><small>PUNCH OUT</small><strong>{timeLabel(shiftOut)}</strong>{#if shift?.checkOutSite}<span class="site-name">{shift.checkOutSite.siteName}</span>{/if}</div></div>
      </div>
      {#if !shift}
        {#if pendingPunch}<div class="counter-prompt"><strong>Saved punch-out for {pendingPunch.date}</strong><p>Confirm the earlier result without creating a new attendance entry.</p><button class="secondary-action" onclick={()=>punchOut()} disabled={busy||punchRecoveryBlocked}>Confirm saved punch-out result →</button></div>{/if}
        {#if counter?.counterState==='unavailable'}<p class="counter-hint">Store counter status is unavailable. Attendance can still be recorded; a manager must verify the drawer separately.</p>{/if}
        {#if punchRecoveryBlocked}<p class="counter-hint">Saved attendance recovery is unavailable. Ask HR to review the earlier result; today’s punch in is still available.</p>{/if}
        <button class="primary-action" onclick={()=>punch('check_in')} disabled={busy}><span>{busy?'Please wait…':'Punch in'}</span><span>→</span></button>
      {:else if shift.status==='checked_in'}
        {#if counterPrompt&&!pendingPunch}
          <div class="counter-prompt"><strong>Your {counter?.eventId?'Exhibition':'Store'} counter is still open</strong><p>Close it with the actual cash, UPI and card checks. If you cannot count the drawer (for example, after moving to Exhibition), record the reason and punch out at your current authorized site. No cash changes automatically.</p><button class="secondary-action" onclick={()=>onNavigate(counter?.eventId?'pos':'dashboard')}>Go to {counter?.eventId?'Exhibition':'Store'} counter →</button><label>Unable to close? Tell the manager why<textarea rows="3" bind:value={exceptionReason} maxlength="1000" placeholder={'Explain why you cannot close the '+(counter?.eventId?'Exhibition':'Store')+' counter'}></textarea></label><button class="primary-action" disabled={busy||exceptionReason.trim().length<12} onclick={()=>punchOut(true)}>Punch out & record manager exception →</button><button class="counter-link" onclick={()=>{counterPrompt=null;exceptionReason='';}}>Back</button></div>
        {:else}
          <button class="primary-action" onclick={()=>punchOut()} disabled={busy||punchRecoveryBlocked}><span>{busy?'Please wait…':pendingPunch?'Retry saved punch out':'Punch out'}</span><span>→</span></button>
        {/if}
        {#if !counterPrompt&&!pendingPunch&&counter?.ownDrawerShiftId}<p class="counter-hint">You own the open {counter?.eventId?'Exhibition':'Store'} drawer. Close it before leaving, or record a manager exception.</p><button class="counter-link" onclick={()=>onNavigate(counter?.eventId?'pos':'dashboard')}>{counter?.eventId?'Exhibition':'Store'} counter →</button>{:else if !counterPrompt&&!pendingPunch&&counter?.counterState==='closed'&&shift.checkInSite?.siteId==='store'&&role&&canAccessModule(role,'pos')}<p class="counter-hint">Handling the Store counter today? Open it only if you are taking responsibility for the actual cash.</p><button class="counter-link" onclick={()=>onNavigate('dashboard')}>Optional: open Store counter →</button>{/if}
        {#if counter?.counterState==='unavailable'}<p class="counter-hint">Store counter status is unavailable. Attendance can still be recorded; a manager must verify the drawer separately.</p>{/if}
        {#if punchRecoveryBlocked}<p class="counter-hint">Saved attendance recovery is unavailable. Do not repeat an uncertain punch; ask HR to review.</p>{/if}
      {:else}
        <div class="complete-banner"><span>✓</span> Your shift is completed for today</div>{#if pendingPunch}<button class="primary-action" disabled={busy||punchRecoveryBlocked} onclick={()=>punchOut()}>Confirm saved punch-out result →</button>{/if}
      {/if}
      <div class="gps-info"><span>◎</span><p>{#if employee.gpsRequired}GPS verification enabled · Punch at Store or the authorized Exhibition area.{#if siteNames.length} Active: {siteNames.join(' · ')}.{/if}{:else}GPS verification is not required for your account{/if}</p></div>
    </section>
    <section class="lunch-panel">
      <div class="panel-heading">
        <div class="panel-icon lunch">☕</div><div class="panel-title"><h2>Lunch break</h2><p>Take time to recharge</p></div>
        <span class="status-pill lunch-status" class:lunch-active={session?.status==='on_break'}>{!session?'Not started':session.status==='on_break'?'On break':'Completed'}</span>
      </div>
      <div class="lunch-numbers">
        <div><strong>{session?elapsed:0}<small> min</small></strong><span>Used today</span></div>
        <div class="allowance"><strong>{employee.allowance}<small> min</small></strong><span>Daily allowance</span></div>
      </div>
      <div class="progress-track"><div class="progress-fill" class:overdue style="width:{Math.min(100,employee.allowance>0?(elapsed/employee.allowance)*100:0)}%"></div></div>
      {#if !session}
        <p class="helper">Your lunch break hasn't started yet.</p>
        <button class="secondary-action" onclick={startLunch} disabled={busy}><span>Start lunch break</span><span>→</span></button>
      {:else if session.status==='on_break'}
        <p class="helper">{overdue?'Your allowance has been reached. Resume when you return.':'Started at '+timeLabel(started)+'. Remember to resume when you return.'}</p>
        <button class="secondary-action" onclick={endLunch} disabled={busy}><span>{busy?'Please wait…':'Resume work'}</span><span>→</span></button>
      {:else}
        <p class="helper">Started {timeLabel(started)} · Resumed {timeLabel(ended)}. Your lunch record is complete.</p>
        <div class="complete-banner light"><span>✓</span> Lunch break recorded</div>
      {/if}
    </section>
    <section class="activity-panel">
      <div class="activity-head"><div><p class="eyebrow">YOUR DAY AT A GLANCE</p><h2>Today's activity</h2></div><span class="date-chip">{today().slice(5).replace('-',' / ')}</span></div>
      <div class="timeline">
        <div class="timeline-row" class:completed={Boolean(shiftIn)}><span class="timeline-icon">↗</span><div><strong>Arrived at work</strong><small>{shift?.checkInSite?.siteName??'Punch in'}</small></div><time>{timeLabel(shiftIn)}</time></div>
        <div class="timeline-row" class:completed={Boolean(started)}><span class="timeline-icon">☕</span><div><strong>Lunch break</strong><small>{session?.status==='completed'?'Break completed':session?.status==='on_break'?'Currently on break':'Not started'}</small></div><time>{timeLabel(started)}</time></div>
        <div class="timeline-row" class:completed={Boolean(ended)}><span class="timeline-icon">↻</span><div><strong>Back to work</strong><small>Resume</small></div><time>{timeLabel(ended)}</time></div>
        <div class="timeline-row last" class:completed={Boolean(shiftOut)}><span class="timeline-icon">↙</span><div><strong>Finished for today</strong><small>{shift?.checkOutSite?.siteName??'Punch out'}</small></div><time>{timeLabel(shiftOut)}</time></div>
      </div>
    </section>
    <div class="privacy-note"><span>◎</span><p>Your location is checked only when you punch in or out. It is never continuously tracked. GPS distance checks can be affected by device accuracy.</p></div>
  {/if}
  {#if ownHistoryEnabled&&employee&&!loading}<OwnAttendanceHistory/>{/if}
  {#if role}
    <section class="quick-panel" aria-label="Staff self-service"><div><p class="eyebrow">YOUR STAFF SERVICES</p><h2>Everything you need</h2></div><div class="quick-grid">{#each shortcuts.filter(item=>canAccessModule(role,item.key)) as item}<button type="button" onclick={()=>onNavigate(item.key)}><span class="quick-icon">{item.icon}</span><span class="quick-copy"><strong>{item.label}</strong><small>{item.description}</small></span><span class="quick-arrow">›</span></button>{/each}</div></section>
    {#if !loading&&canAccessModule(role,'staffAttendance')}<StaffCounterExpenses ownOnly={true}/>{/if}
  {/if}
</section>
<style>
.staff-workspace{--ink:#193b2b;--green:#285e42;--muted:#78877e;--line:#e5ece6;display:grid;gap:16px;max-width:700px;margin:0 auto;padding:4px 0 28px;color:var(--ink)}
.topbar{display:flex;justify-content:space-between;align-items:center;min-height:40px}.brand{display:flex;align-items:center;gap:9px}.brand-mark{display:grid;place-items:center;width:30px;height:30px;border-radius:10px;background:#214f38;color:#fff;font-size:15px;font-weight:850}.brand>div{display:grid;gap:1px}.brand strong{font-size:10px;letter-spacing:.14em;color:#355543}.brand small{font-size:8px;letter-spacing:.13em;color:#89968e}.refresh{width:38px;height:38px;border:1px solid var(--line);border-radius:12px;background:#fff;color:var(--green);font-size:21px;cursor:pointer}.refresh:disabled{opacity:.55}.spinning{display:inline-block;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
.welcome{display:flex;justify-content:space-between;align-items:center;padding:2px 2px 0}.eyebrow{margin:0 0 6px;font-size:9px;font-weight:850;letter-spacing:.15em;color:#89968e}.welcome h1{margin:0;color:var(--ink);font-size:clamp(24px,6vw,32px);letter-spacing:-.045em;font-weight:780}.welcome h1 span{font-size:.65em;color:#8aa98e}.date-line{margin:6px 0 0;color:var(--muted);font-size:12px}.avatar{display:grid;place-items:center;width:48px;height:48px;border:1px solid #dce9dd;border-radius:16px;background:#eaf2eb;color:var(--green);font-size:19px;font-weight:800}
.attendance-card{position:relative;overflow:hidden;padding:21px;border-radius:21px;background:linear-gradient(145deg,#24563c,#173d2c);color:#fff;box-shadow:0 12px 28px rgba(28,72,49,.12)}.attendance-card:after{content:"";position:absolute;width:210px;height:210px;border:1px solid rgba(255,255,255,.07);border-radius:50%;right:-100px;top:-120px;box-shadow:0 0 0 24px rgba(255,255,255,.025),0 0 0 50px rgba(255,255,255,.02);pointer-events:none}.card-top{position:relative;z-index:1;display:flex;justify-content:space-between;align-items:center;gap:10px}.card-kicker{font-size:9px;font-weight:850;letter-spacing:.15em;color:#c5d9ca}.status-pill{display:inline-flex;align-items:center;gap:6px;padding:6px 9px;border-radius:999px;background:#f0f3ef;color:#65756a;font-size:10px;font-weight:750;white-space:nowrap}.status-pill i{width:6px;height:6px;border-radius:50%;background:#a1aaa3}.status-pill.active{background:#e3f3e7;color:#285d3e}.status-pill.active i{background:#36a263}.status-pill.done{background:#e8f0eb;color:#315d45}.live-clock{position:relative;z-index:1;margin-top:19px;font-size:clamp(43px,12vw,58px);font-weight:760;letter-spacing:-.065em;line-height:1}.clock-caption{position:relative;z-index:1;margin:8px 0 18px;color:#d0e0d4;font-size:12px}.punch-grid{position:relative;z-index:1;display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:13px 0;border-top:1px solid rgba(255,255,255,.14);border-bottom:1px solid rgba(255,255,255,.14)}.punch-cell{display:flex;align-items:center;gap:9px}.punch-symbol{display:grid;place-items:center;width:30px;height:30px;border-radius:10px;background:rgba(255,255,255,.12);color:#d6e8da;font-size:16px}.punch-cell small,.punch-cell strong{display:block}.punch-cell small{font-size:8px;letter-spacing:.12em;color:#b6cdbd;font-weight:800}.punch-cell strong{margin-top:3px;font-size:13px;color:#fff}.primary-action{position:relative;z-index:1;display:flex;align-items:center;justify-content:space-between;width:100%;margin-top:15px;padding:14px 16px;border:0;border-radius:13px;background:#f4f7f2;color:#1d4a33;font:inherit;font-size:14px;font-weight:800;cursor:pointer}.primary-action:disabled,.secondary-action:disabled{opacity:.6;cursor:wait}.primary-action span:last-child{font-size:19px}.gps-info{position:relative;z-index:1;display:flex;gap:8px;margin-top:13px;color:#c4d7ca}.gps-info>span{font-size:15px}.gps-info p{margin:0;font-size:10px;line-height:1.45}
.lunch-panel,.activity-panel,.quick-panel{padding:18px;border:1px solid var(--line);border-radius:19px;background:#fff;box-shadow:0 5px 18px rgba(28,56,38,.035)}.panel-heading{display:flex;align-items:center;gap:10px}.panel-icon{display:grid;place-items:center;width:39px;height:39px;border-radius:13px;font-size:17px}.panel-icon.lunch{background:#fff3e5;color:#a76c2d}.panel-title{flex:1}.panel-title h2,.activity-head h2{margin:0;color:var(--ink);font-size:16px;letter-spacing:-.025em}.panel-title p{margin:3px 0 0;color:var(--muted);font-size:10px}.lunch-status{background:#f2f5f1}.lunch-status.lunch-active{background:#fff1dd;color:#9a6328}.lunch-numbers{display:flex;justify-content:space-between;align-items:flex-end;margin:18px 0 10px}.lunch-numbers>div{display:grid;gap:2px}.lunch-numbers strong{font-size:26px;letter-spacing:-.04em;color:var(--ink)}.lunch-numbers strong small{font-size:12px;font-weight:650;color:var(--muted)}.lunch-numbers span{font-size:10px;color:var(--muted)}.allowance{text-align:right}.progress-track{height:7px;border-radius:99px;background:#edf1ed;overflow:hidden}.progress-fill{height:100%;border-radius:inherit;background:linear-gradient(90deg,#78a783,#2f704b);transition:width .25s}.progress-fill.overdue{background:#c48749}.helper{margin:11px 0;color:var(--muted);font-size:11px;line-height:1.5}.secondary-action{display:flex;justify-content:space-between;align-items:center;width:100%;padding:12px 14px;border:1px solid #dce8de;border-radius:12px;background:#edf4ee;color:#285b3f;font:inherit;font-size:12px;font-weight:800;cursor:pointer}.secondary-action span:last-child{font-size:17px}.complete-banner{display:flex;align-items:center;gap:8px;padding:11px 13px;border-radius:11px;background:rgba(255,255,255,.12);color:#e2f0e5;font-size:11px;font-weight:700}.complete-banner>span{display:grid;place-items:center;width:19px;height:19px;border-radius:50%;background:#dff0e3;color:#245b40}.complete-banner.light{background:#edf5ee;color:#2e6746}
.activity-head{display:flex;align-items:flex-end;justify-content:space-between}.activity-head .eyebrow{margin-bottom:5px}.activity-head h2{font-size:18px}.date-chip{font-size:10px;color:var(--muted);font-weight:700}.timeline{margin-top:16px}.timeline-row{position:relative;display:grid;grid-template-columns:29px 1fr auto;align-items:center;gap:10px;min-height:53px}.timeline-row:not(.last):before{content:"";position:absolute;left:14px;top:34px;bottom:-18px;width:1px;background:#e4ebe5}.timeline-icon{position:relative;z-index:1;display:grid;place-items:center;width:29px;height:29px;border:1px solid #e4ebe5;border-radius:10px;background:#f6f8f5;color:#9aa69d;font-size:13px}.timeline-row.completed .timeline-icon{border-color:#d5e7d8;background:#e8f3e9;color:#39734d}.timeline-row strong,.timeline-row small{display:block}.timeline-row strong{font-size:11px;color:#3b5143}.timeline-row small{margin-top:3px;font-size:9px;color:#95a097}.timeline-row time{font-size:10px;font-weight:750;color:#77867c}.timeline-row.completed time{color:#315f43}.privacy-note{display:flex;gap:8px;margin:0 3px;color:#8b978f}.privacy-note>span{color:#64856c;font-size:14px}.privacy-note p{margin:0;font-size:10px;line-height:1.55}.message{display:flex;align-items:flex-start;gap:9px;padding:11px 13px;border-radius:12px;font-size:12px;line-height:1.45}.message>span{display:grid;place-items:center;flex:0 0 20px;height:20px;border-radius:50%;background:rgba(255,255,255,.65);font-weight:850}.message p{margin:0}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#edf6ee;color:#2f6946}.loading-card{padding:22px;border:1px solid var(--line);border-radius:18px;background:#fff}.skeleton-line,.skeleton-button{height:13px;margin-bottom:12px;border-radius:8px;background:#edf1ed}.skeleton-line.short{width:45%}.skeleton-button{height:44px;margin:22px 0 0}
@media(min-width:650px){.staff-workspace{gap:19px}.attendance-card{padding:25px}.lunch-panel,.activity-panel{padding:21px}.welcome h1{font-size:34px}}
@media(max-width:420px){.staff-workspace{gap:13px}.attendance-card{padding:17px;border-radius:18px}.lunch-panel,.activity-panel{padding:15px;border-radius:16px}.live-clock{font-size:44px}.panel-heading{gap:8px}.status-pill{font-size:9px;padding:5px 7px}}
.site-name{display:block;color:#d2e9db;font-size:10px;margin-top:3px;overflow-wrap:anywhere}.punch-cell>div{min-width:0}.quick-panel{display:grid;gap:12px}.quick-panel h2{margin:0;color:var(--ink);font-size:18px}.quick-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.quick-grid button{display:flex;min-width:0;align-items:center;text-align:left;gap:8px;border:1px solid #e1e9e3;border-radius:12px;background:#f9fbf9;padding:10px;color:#315c42;cursor:pointer;font:inherit}.quick-grid button:focus-visible{outline:2px solid #85b493;outline-offset:2px}.quick-icon{display:grid;place-items:center;width:32px;height:32px;flex-shrink:0;background:#e5f0e6;border-radius:10px;font-size:15px}.quick-copy{display:grid;min-width:0;gap:3px}.quick-copy strong{font-size:11px;line-height:1.35;overflow-wrap:anywhere}.quick-copy small{font-size:10px;line-height:1.25;color:#6b8171}.quick-arrow{margin-left:auto;color:#92a99a}@media(max-width:430px){.quick-grid{grid-template-columns:1fr}.quick-panel{padding:14px}}
.counter-prompt{margin-top:14px;padding:12px;border:1px solid #c1d7c7;border-radius:13px;background:#f5f8f4;color:#234933}.counter-prompt p,.counter-hint{font-size:11px;line-height:1.5;margin:8px 0}.counter-prompt label{display:grid;gap:6px;font-size:11px;font-weight:750;margin-top:12px}.counter-prompt textarea{width:100%;box-sizing:border-box;max-width:100%;font:inherit;padding:8px;border:1px solid #d8e5dc;border-radius:8px}.counter-link{margin-top:8px;padding:8px;border:0;border-radius:8px;background:#e7efe7;color:#245337;font:inherit;font-size:11px;font-weight:750;cursor:pointer}.counter-prompt .primary-action{color:white;background:#335f43}.counter-hint{color:#dce9df}@media(prefers-reduced-motion:reduce){.spinning,.progress-fill{animation:none;transition:none}}
</style>
