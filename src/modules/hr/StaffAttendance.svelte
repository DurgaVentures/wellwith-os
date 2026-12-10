<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { onDestroy } from 'svelte';
  import { collection, doc, getDoc, getDocs, limit, query, runTransaction, serverTimestamp, where } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';

  type ShiftSession = { id:string; employeeId:string; staffUid:string; employeeName:string; date:string; checkInAt?:any; checkOutAt?:any; checkInLocation?:{latitude:number;longitude:number;accuracy:number}; checkOutLocation?:{latitude:number;longitude:number;accuracy:number}; status:'checked_in'|'completed'; };
  type Geofence = { latitude:number; longitude:number; radiusMeters:number };
  let shift = $state<ShiftSession|null>(null);
  let geofence = $state<Geofence|null>(null);
  type LunchSession = { id:string; employeeId:string; staffUid:string; employeeName:string; date:string; allowanceMinutes:number; lunchStartedAt?:any; lunchEndedAt?:any; startedBy:string; endedBy?:string; status:'on_break'|'completed'; createdAt?:any };
  let session = $state<LunchSession|null>(null);
  let employee = $state<{id:string;name:string;allowance:number;gpsRequired:boolean}|null>(null);
  let role = $state<AppRole|null>(null);
  let loading = $state(true); let busy = $state(false); let error = $state(''); let notice = $state(''); let now = $state(Date.now());
  const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const sessionId = (uid:string,date:string) => `${uid}_${date.replaceAll('-','')}`;
  const asDate = (v:any):Date|null => v?.toDate ? v.toDate() : null;
  const shiftId = sessionId;
  const shiftIn = $derived(asDate(shift?.checkInAt));
  const shiftOut = $derived(asDate(shift?.checkOutAt));
  const haversine = (a:number,b:number,c:number,d:number) => { const rad=(v:number)=>v*Math.PI/180; const x=rad(c-a),y=rad(d-b); const h=Math.sin(x/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(y/2)**2; return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h)); };
  async function currentLocation() { if(!navigator.geolocation) throw new Error('This device does not provide GPS location. Enable location services and try again.'); return await new Promise<GeolocationPosition>((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,()=>reject(new Error('Location permission is required to punch attendance. Enable location access and try again.')),{enableHighAccuracy:true,timeout:15000,maximumAge:0})); }
  async function validatedLocation() { if(!employee?.gpsRequired) return null; if(!geofence) throw new Error('The store attendance location has not been configured by HR. Please contact the administrator.'); const pos=await currentLocation(); const {latitude,longitude,accuracy}=pos.coords; if(accuracy>100) throw new Error('GPS accuracy is too low. Move to an open area and try again.'); const distance=haversine(latitude,longitude,geofence.latitude,geofence.longitude); if(distance>geofence.radiusMeters) throw new Error(`You are outside the permitted attendance area (${Math.round(distance)} m away).`); return {latitude,longitude,accuracy}; }
  async function punch(action:'check_in'|'check_out') { if(!db||!auth?.currentUser||!employee||busy)return; busy=true;error='';notice=''; const uid=auth.currentUser.uid; const id=shiftId(uid,today()); const ref=doc(db,'staffShiftSessions',id); try { const location=await validatedLocation(); await runTransaction(db,async tx=>{ const snap=await tx.get(ref); const data=snap.exists()?snap.data():null; if(action==='check_in'){ if(data) throw new Error('Attendance has already been started for today. Contact HR if a correction is needed.'); tx.set(ref,{employeeId:employee!.id,staffUid:uid,employeeName:employee!.name,date:today(),status:'checked_in',checkInAt:serverTimestamp(),checkInLocation:location,createdAt:serverTimestamp()}); } else { if(!data||data.status!=='checked_in'||data.staffUid!==uid) throw new Error('No open check-in was found for today.'); tx.update(ref,{status:'completed',checkOutAt:serverTimestamp(),checkOutLocation:location}); } }); notice=action==='check_in'?'Check-in recorded. Have a productive day.':'Check-out recorded. Have a good day.'; await load(); } catch(e){error=e instanceof Error?e.message:'Unable to record attendance.';} finally{busy=false;} }
  const started = $derived(asDate(session?.lunchStartedAt));
  const ended = $derived(asDate(session?.lunchEndedAt));
  const elapsed = $derived(started ? Math.max(0,Math.floor(((ended?.getTime()??now)-started.getTime())/60000)) : 0);
  const overdue = $derived(Boolean(session?.status==='on_break' && elapsed>=(session?.allowanceMinutes??0)));
  const timeLabel = (v:Date|null) => v ? v.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}) : '—';
  const durationLabel = (mins:number) => `${Math.floor(mins/60)}h ${mins%60}m`;

  async function load() {
    loading=true; error=''; notice='';
    try {
      if(!db||!auth?.currentUser) throw new Error('Sign in with your staff account first.');
      const uid=auth.currentUser.uid; const profile=await getDoc(doc(db,'users',uid));
      if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'staffAttendance')) throw new Error('Your active account is not authorised for staff attendance.');
      role=profile.data().role as AppRole;
      const staffProfile=await getDoc(doc(db,'staffAttendanceProfiles',uid));
      if(!staffProfile.exists()||staffProfile.data().status!=='active') throw new Error('Your login is not linked to an active employee record. Ask HR or Super Admin to link it.');
      employee={id:String(staffProfile.data().employeeId),name:String(staffProfile.data().employeeName??'Staff'),allowance:Math.min(1440,Math.max(0,Number(staffProfile.data().lunchAllowanceMinutes??60))),gpsRequired:staffProfile.data().gpsRequired!==false};
      const geoSnap=await getDoc(doc(db,'attendanceSettings','store')); geofence=geoSnap.exists()?({latitude:Number(geoSnap.data().latitude),longitude:Number(geoSnap.data().longitude),radiusMeters:Number(geoSnap.data().radiusMeters??150)}):null;
      const shiftSnap=await getDoc(doc(db,'staffShiftSessions',shiftId(uid,today()))); shift=shiftSnap.exists()?({id:shiftSnap.id,...shiftSnap.data()} as ShiftSession):null;
      const id=sessionId(uid,today()); const snap=await getDoc(doc(db,'staffLunchSessions',id));
      session=snap.exists()?({id:snap.id,...snap.data()} as LunchSession):null;
      now=Date.now();
    } catch(e) { error=e instanceof Error?e.message:'Unable to load attendance.'; session=null; employee=null; shift=null; geofence=null; }
    finally { loading=false; }
  }
  async function startLunch() {
    if(!db||!auth?.currentUser||!employee||busy) return;
    busy=true;error='';notice=''; const uid=auth.currentUser.uid; const id=sessionId(uid,today()); const ref=doc(db,'staffLunchSessions',id);
    try { await runTransaction(db,async tx=>{ const snap=await tx.get(ref); if(snap.exists()&&snap.data().status==='on_break') throw new Error('Your lunch break is already running.'); if(snap.exists()) throw new Error('A lunch session is already recorded for today. Contact HR if it needs correction.'); tx.set(ref,{employeeId:employee!.id,staffUid:uid,employeeName:employee!.name,date:today(),allowanceMinutes:employee!.allowance,lunchStartedAt:serverTimestamp(),startedBy:uid,status:'on_break',createdAt:serverTimestamp()}); }); notice='Lunch break started. Remember to resume when you return.'; await load(); }
    catch(e){error=e instanceof Error?e.message:'Unable to start lunch.';} finally{busy=false;}
  }
  async function endLunch() {
    if(!db||!auth?.currentUser||!session||session.status!=='on_break'||busy) return;
    busy=true;error='';notice=''; const uid=auth.currentUser.uid; const ref=doc(db,'staffLunchSessions',session.id);
    try { await runTransaction(db,async tx=>{ const snap=await tx.get(ref); if(!snap.exists()||snap.data().status!=='on_break') throw new Error('No active lunch break was found. Refresh and try again.'); if(snap.data().staffUid!==uid) throw new Error('You cannot end another staff member’s lunch break.'); tx.update(ref,{lunchEndedAt:serverTimestamp(),endedBy:uid,status:'completed'}); }); notice='Lunch break ended and recorded.'; await load(); }
    catch(e){error=e instanceof Error?e.message:'Unable to end lunch.';} finally{busy=false;}
  }
  if(auth) observeComponentAuth(auth,()=>{void load();}); else {loading=false;error='Firebase Authentication is not configured.';}
  const refreshClock=()=>{now=Date.now();};
  const clock = setInterval(refreshClock,30000);
  onDestroy(()=>clearInterval(clock));
</script>
<section class="attendance-page">
  <div class="attendance-topbar">
    <div class="brand-kicker"><span class="brand-dot"></span> WELLWITH TEAM</div>
    <button class="refresh" onclick={load} disabled={loading} aria-label="Refresh attendance"><span class:spinning={loading}>↻</span></button>
  </div>
  {#if error}<div class="message error" role="alert"><span class="message-icon">!</span><span>{error}</span></div>{/if}
  {#if notice}<div class="message success" role="status"><span class="message-icon">✓</span><span>{notice}</span></div>{/if}
  {#if loading}
    <div class="loading-card"><div class="skeleton-line"></div><div class="skeleton-line short"></div><div class="skeleton-button"></div></div>
  {:else if employee}
    <header class="welcome">
      <div class="welcome-copy">
        <p class="eyebrow">YOUR WORKDAY</p>
        <h1>Hello, {employee.name.split(' ')[0]} <span aria-hidden="true">✦</span></h1>
        <p class="date-line">{new Date().toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</p>
      </div>
      <div class="avatar" aria-label={employee.name}>{employee.name.slice(0,1).toUpperCase()}</div>
    </header>

    <section class="hero-card" aria-label="Today's attendance">
      <div class="hero-top">
        <span class="hero-label">TODAY'S ATTENDANCE</span>
        <span class="status-pill" class:status-active={shift?.status==='checked_in'} class:status-done={shift?.status==='completed'}>
          <span class="status-dot"></span>{!shift?'Not started':shift.status==='checked_in'?'On shift':'Completed'}
        </span>
      </div>
      <div class="hero-time">{new Date(now).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}</div>
      <p class="hero-caption">{!shift?'Your shift is waiting for you.':shift.status==='checked_in'?'You are checked in. Have a productive day.':'Your attendance for today is complete.'}</p>
      <div class="shift-times">
        <div><span class="time-icon">↗</span><span><small>CHECK IN</small><strong>{timeLabel(shiftIn)}</strong></span></div>
        <div class="time-divider"></div>
        <div><span class="time-icon">↙</span><span><small>CHECK OUT</small><strong>{timeLabel(shiftOut)}</strong></span></div>
      </div>
      {#if !shift}
        <button class="hero-action" onclick={()=>punch('check_in')} disabled={busy}><span>{busy?'Please wait…':'Check in'}</span><span class="action-arrow">→</span></button>
      {:else if shift.status==='checked_in'}
        <button class="hero-action" onclick={()=>punch('check_out')} disabled={busy}><span>{busy?'Please wait…':'Check out'}</span><span class="action-arrow">→</span></button>
      {:else}
        <div class="completed-note"><span>✓</span> Shift completed for today</div>
      {/if}
      <div class="gps-note"><span>◎</span><span>{#if employee.gpsRequired}GPS verification · Within {geofence?.radiusMeters??'configured'} metres of store{#if !geofence} · Location not configured{/if}{:else}GPS verification is not required for your account{/if}</span></div>
    </section>

    <section class="lunch-card">
      <div class="section-heading">
        <div class="section-icon lunch-icon">☕</div>
        <div class="section-heading-copy"><h2>Lunch break</h2><p>Your daily reset</p></div>
        <span class="status-pill lunch-pill" class:lunch-running={session?.status==='on_break'}>{!session?'Not started':session.status==='on_break'?'On break':'Completed'}</span>
      </div>
      <div class="lunch-metric">
        <div><strong>{session?elapsed:0}<small> min</small></strong><span>used today</span></div>
        <div class="allowance"><strong>{employee.allowance}<small> min</small></strong><span>daily allowance</span></div>
      </div>
      <div class="progress-track"><div class="progress-fill" class:progress-over={overdue} style="width:{Math.min(100,employee.allowance>0?(elapsed/employee.allowance)*100:0)}%"></div></div>
      {#if !session}
        <p class="lunch-helper">Your lunch break hasn't started yet.</p>
        <button class="secondary-action" onclick={startLunch} disabled={busy}><span>Start lunch break</span><span>→</span></button>
      {:else if session.status==='on_break'}
        <p class="lunch-helper">{overdue?'Your allowance has been reached. Resume when you return.':'Started at '+timeLabel(started)+'. Remember to resume when you return.'}</p>
        <button class="secondary-action" onclick={endLunch} disabled={busy}><span>{busy?'Please wait…':'Resume work'}</span><span>→</span></button>
      {:else}
        <p class="lunch-helper">Started {timeLabel(started)} · Resumed {timeLabel(ended)}. Your lunch record is complete.</p>
        <div class="completed-note light"><span>✓</span> Lunch break recorded</div>
      {/if}
    </section>

    <section class="activity-card">
      <div class="activity-heading"><div><p class="eyebrow">YOUR DAY AT A GLANCE</p><h2>Activity</h2></div><span class="activity-date">{today().slice(5).replace('-',' / ')}</span></div>
      <div class="timeline">
        <div class="timeline-item" class:timeline-complete={Boolean(shiftIn)}><span class="timeline-marker">↗</span><div><strong>Arrived at work</strong><small>Check-in</small></div><time>{timeLabel(shiftIn)}</time></div>
        <div class="timeline-item" class:timeline-complete={Boolean(started)}><span class="timeline-marker">☕</span><div><strong>Lunch break</strong><small>{session?.status==='completed'?'Break completed':session?.status==='on_break'?'Currently on break':'Not started'}</small></div><time>{timeLabel(started)}</time></div>
        <div class="timeline-item" class:timeline-complete={Boolean(ended)}><span class="timeline-marker">↻</span><div><strong>Back to work</strong><small>Resume</small></div><time>{timeLabel(ended)}</time></div>
        <div class="timeline-item last" class:timeline-complete={Boolean(shiftOut)}><span class="timeline-marker">↙</span><div><strong>Finished for today</strong><small>Check-out</small></div><time>{timeLabel(shiftOut)}</time></div>
      </div>
    </section>
    <p class="privacy-note"><span>◎</span> Your location is checked only when you punch in or out. It is never continuously tracked. GPS distance checks can be affected by device accuracy.</p>
  {/if}
</section>
<style>
.attendance-page{--ink:#183b2b;--green:#245b40;--green-deep:#173e2d;--muted:#78877e;--line:#e6ece7;--surface:#fff;display:grid;gap:17px;max-width:680px;margin:0 auto;padding:2px 0 28px;color:var(--ink)}
.attendance-topbar{display:flex;align-items:center;justify-content:space-between;min-height:34px}.brand-kicker{display:flex;align-items:center;gap:9px;font-size:10px;font-weight:850;letter-spacing:.16em;color:#718078}.brand-dot{width:8px;height:8px;border-radius:50%;background:#4e8a65;box-shadow:0 0 0 4px #e8f1e9}.refresh{width:38px;height:38px;border:1px solid var(--line);border-radius:13px;background:#fff;color:var(--green);font-size:21px;cursor:pointer}.refresh:disabled{opacity:.55}.spinning{display:inline-block;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
.welcome{display:flex;align-items:center;justify-content:space-between;padding:4px 2px 1px}.eyebrow{margin:0 0 7px;font-size:9px;font-weight:850;letter-spacing:.16em;color:#89968e}.welcome h1{margin:0;color:var(--ink);font-size:clamp(25px,6vw,32px);letter-spacing:-.045em;font-weight:780}.welcome h1 span{font-size:.65em;color:#8aa98e}.date-line{margin:6px 0 0;color:var(--muted);font-size:12px}.avatar{width:48px;height:48px;display:grid;place-items:center;border-radius:17px;background:#eaf2eb;color:var(--green);font-weight:800;font-size:19px;border:1px solid #dce9dd}
.hero-card{position:relative;overflow:hidden;padding:20px;border-radius:22px;background:linear-gradient(145deg,#214f38 0%,#173e2d 100%);color:#fff;box-shadow:0 12px 28px rgba(28,72,49,.13)}.hero-card:after{content:"";position:absolute;width:210px;height:210px;border:1px solid rgba(255,255,255,.07);border-radius:50%;right:-95px;top:-115px;box-shadow:0 0 0 24px rgba(255,255,255,.025),0 0 0 50px rgba(255,255,255,.02);pointer-events:none}.hero-top{display:flex;align-items:center;justify-content:space-between;gap:10px;position:relative;z-index:1}.hero-label{font-size:9px;font-weight:850;letter-spacing:.15em;color:#c5d9ca}.status-pill{display:inline-flex;align-items:center;gap:6px;padding:6px 9px;border-radius:999px;background:#f0f3ef;color:#65756a;font-size:10px;font-weight:750;white-space:nowrap}.status-pill .status-dot{width:6px;height:6px;border-radius:50%;background:#a1aaa3}.status-pill.status-active{background:#e3f3e7;color:#285d3e}.status-pill.status-active .status-dot{background:#36a263}.status-pill.status-done{background:#e8f0eb;color:#315d45}.hero-time{position:relative;z-index:1;margin-top:18px;font-size:clamp(43px,12vw,58px);font-weight:760;letter-spacing:-.065em;line-height:1}.hero-caption{position:relative;z-index:1;margin:8px 0 18px;color:#d0e0d4;font-size:12px}.shift-times{position:relative;z-index:1;display:flex;align-items:center;gap:16px;padding:13px 0;border-top:1px solid rgba(255,255,255,.14);border-bottom:1px solid rgba(255,255,255,.14)}.shift-times>div:not(.time-divider){display:flex;align-items:center;gap:9px;flex:1}.time-icon{display:grid;place-items:center;width:29px;height:29px;border-radius:10px;background:rgba(255,255,255,.12);color:#d6e8da;font-size:16px}.shift-times small,.shift-times strong{display:block}.shift-times small{font-size:8px;letter-spacing:.12em;color:#b6cdbd;font-weight:800}.shift-times strong{margin-top:3px;font-size:13px;color:#fff}.time-divider{width:1px;height:28px;background:rgba(255,255,255,.16)}.hero-action{position:relative;z-index:1;display:flex;align-items:center;justify-content:space-between;width:100%;margin-top:15px;padding:14px 16px;border:0;border-radius:14px;background:#f4f7f2;color:#1d4a33;font:inherit;font-size:14px;font-weight:800;cursor:pointer;transition:transform .15s,background .15s}.hero-action:active,.secondary-action:active{transform:scale(.99)}.hero-action:disabled,.secondary-action:disabled{opacity:.6;cursor:wait}.action-arrow{font-size:19px}.gps-note{position:relative;z-index:1;display:flex;align-items:flex-start;gap:8px;margin-top:13px;color:#c4d7ca;font-size:10px;line-height:1.45}.gps-note>span:first-child{font-size:15px;line-height:1}
.lunch-card,.activity-card{padding:18px;border:1px solid var(--line);border-radius:20px;background:var(--surface);box-shadow:0 5px 18px rgba(28,56,38,.035)}.section-heading{display:flex;align-items:center;gap:11px}.section-icon{display:grid;place-items:center;width:39px;height:39px;border-radius:13px;font-size:17px}.lunch-icon{background:#fff3e5;color:#a76c2d}.section-heading-copy{flex:1}.section-heading h2,.activity-heading h2{margin:0;color:var(--ink);font-size:16px;letter-spacing:-.025em}.section-heading p{margin:3px 0 0;color:var(--muted);font-size:10px}.lunch-pill{background:#f2f5f1}.lunch-pill.lunch-running{background:#fff1dd;color:#9a6328}.lunch-metric{display:flex;justify-content:space-between;align-items:flex-end;margin:18px 0 10px}.lunch-metric>div{display:grid;gap:2px}.lunch-metric strong{font-size:26px;letter-spacing:-.04em;color:var(--ink)}.lunch-metric strong small{font-size:12px;font-weight:650;color:var(--muted)}.lunch-metric span{font-size:10px;color:var(--muted)}.allowance{text-align:right}.progress-track{height:7px;border-radius:99px;background:#edf1ed;overflow:hidden}.progress-fill{height:100%;border-radius:inherit;background:linear-gradient(90deg,#78a783,#2f704b);transition:width .25s}.progress-fill.progress-over{background:#c48749}.lunch-helper{margin:11px 0;color:var(--muted);font-size:11px;line-height:1.5}.secondary-action{display:flex;align-items:center;justify-content:space-between;width:100%;padding:12px 14px;border:1px solid #dce8de;border-radius:13px;background:#edf4ee;color:#285b3f;font:inherit;font-size:12px;font-weight:800;cursor:pointer}.secondary-action span:last-child{font-size:17px}.completed-note{display:flex;align-items:center;gap:8px;padding:11px 13px;border-radius:12px;background:rgba(255,255,255,.12);color:#e2f0e5;font-size:11px;font-weight:700}.completed-note>span{display:grid;place-items:center;width:19px;height:19px;border-radius:50%;background:#dff0e3;color:#245b40}.completed-note.light{background:#edf5ee;color:#2e6746}.activity-heading{display:flex;align-items:flex-end;justify-content:space-between}.activity-heading .eyebrow{margin-bottom:5px}.activity-heading h2{font-size:18px}.activity-date{font-size:10px;color:var(--muted);font-weight:700}.timeline{margin-top:17px}.timeline-item{position:relative;display:grid;grid-template-columns:29px 1fr auto;align-items:center;gap:10px;min-height:53px}.timeline-item:not(.last):before{content:"";position:absolute;left:14px;top:34px;bottom:-18px;width:1px;background:#e4ebe5}.timeline-marker{position:relative;z-index:1;display:grid;place-items:center;width:29px;height:29px;border:1px solid #e4ebe5;border-radius:10px;background:#f6f8f5;color:#9aa69d;font-size:13px}.timeline-complete .timeline-marker{border-color:#d5e7d8;background:#e8f3e9;color:#39734d}.timeline-item strong,.timeline-item small{display:block}.timeline-item strong{font-size:11px;color:#3b5143}.timeline-item small{margin-top:3px;font-size:9px;color:#95a097}.timeline-item time{font-size:10px;font-weight:750;color:#77867c}.timeline-complete time{color:#315f43}.privacy-note{display:flex;gap:8px;margin:0 3px;color:#8b978f;font-size:10px;line-height:1.55}.privacy-note span{color:#64856c;font-size:14px}.message{display:flex;align-items:flex-start;gap:9px;padding:12px 14px;border-radius:13px;font-size:12px;line-height:1.45}.message-icon{display:grid;place-items:center;flex:0 0 20px;height:20px;border-radius:50%;background:rgba(255,255,255,.65);font-weight:850}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#edf6ee;color:#2f6946}.loading-card{padding:22px;border:1px solid var(--line);border-radius:20px;background:#fff}.skeleton-line,.skeleton-button{height:13px;margin-bottom:12px;border-radius:8px;background:#edf1ed}.skeleton-line.short{width:45%}.skeleton-button{height:44px;margin:22px 0 0}.privacy-note{padding-bottom:5px}
@media(min-width:650px){.attendance-page{gap:19px}.hero-card{padding:25px}.lunch-card,.activity-card{padding:21px}.welcome h1{font-size:34px}}
@media(max-width:390px){.attendance-page{gap:13px}.hero-card{padding:17px;border-radius:19px}.lunch-card,.activity-card{padding:15px;border-radius:17px}.hero-time{font-size:44px}.shift-times{gap:10px}.section-heading{gap:8px}.status-pill{font-size:9px;padding:5px 7px}}
@media(prefers-reduced-motion:reduce){.spinning{animation:none}.hero-action,.secondary-action,.progress-fill{transition:none}}
</style>