<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { onDestroy } from 'svelte';
  import { collection, doc, getDoc, getDocs, limit, query, runTransaction, serverTimestamp, where } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';

  type LunchSession = { id:string; employeeId:string; staffUid:string; employeeName:string; date:string; allowanceMinutes:number; lunchStartedAt?:any; lunchEndedAt?:any; startedBy:string; endedBy?:string; status:'on_break'|'completed'; createdAt?:any };
  let session = $state<LunchSession|null>(null);
  let employee = $state<{id:string;name:string;allowance:number;gpsRequired:boolean}|null>(null);
  let role = $state<AppRole|null>(null);
  let loading = $state(true); let busy = $state(false); let error = $state(''); let notice = $state(''); let now = $state(Date.now());
  const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const sessionId = (uid:string,date:string) => `${uid}_${date.replaceAll('-','')}`;
  const asDate = (v:any):Date|null => v?.toDate ? v.toDate() : null;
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
      const id=sessionId(uid,today()); const snap=await getDoc(doc(db,'staffLunchSessions',id));
      session=snap.exists()?({id:snap.id,...snap.data()} as LunchSession):null;
      now=Date.now();
    } catch(e) { error=e instanceof Error?e.message:'Unable to load attendance.'; session=null; employee=null; }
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
  <header><div><p class="eyebrow">STAFF SELF-SERVICE</p><h1>My Attendance</h1><p>Start lunch when you leave. Resume when you return.</p></div><button class="refresh" onclick={load} disabled={loading}>↻ Refresh</button></header>
  {#if error}<p class="message error">{error}</p>{/if}{#if notice}<p class="message">{notice}</p>{/if}
  {#if loading}<div class="panel">Loading your attendance…</div>{:else if employee}
    <div class="panel profile"><div><small>EMPLOYEE</small><h2>{employee.name}</h2><span>Lunch allowance: {employee.allowance} minutes (maximum 180)</span></div><div class="today">{today()}</div></div>
    <div class="panel lunch"><small>TODAY'S LUNCH BREAK</small>
      {#if !session}
        <h2>Not started</h2>
        <p>Your lunch session has not been recorded today.</p>
        <button class="primary" onclick={startLunch} disabled={busy}>Start lunch break</button>
      {:else}
        <div class="state" class:overdue={overdue}>
          <h2>{session.status==='on_break'?'Lunch break in progress':'Lunch break completed'}</h2>
          <strong>{durationLabel(elapsed)}</strong>
          <p>Started: {timeLabel(started)} · Resumed: {timeLabel(ended)}</p>
          {#if overdue}
            <p class="warning">Allowance exceeded. Your break remains open until you press Resume.</p>
          {/if}
          {#if session.status==='on_break'}
            <button class="primary" onclick={endLunch} disabled={busy}>Resume work</button>
          {:else}
            <p class="done">Today's lunch record is complete.</p>
          {/if}
        </div>
      {/if}
    </div>
    <p class="footnote">The allowance is a reminder threshold, not an automatic cut-off. The system never closes your lunch break automatically. If you forget to resume or a timestamp is incorrect, contact HR or Super Admin for a recorded correction.</p>
  {/if}
</section>
<style>
.attendance-page{display:grid;gap:14px;color:#26372d}header{display:flex;justify-content:space-between;align-items:center}header h1{margin:0;color:#20392a;font-size:23px}header p{margin:5px 0 0;color:#78857c;font-size:12px}.eyebrow{font-size:10px;font-weight:800;letter-spacing:.12em;color:#718078}.refresh,.primary{border:1px solid #cbd8cd;border-radius:8px;padding:10px 14px;background:#fff;color:#315d45;font-weight:700;cursor:pointer}.primary{background:#315d45;color:white;border-color:#315d45}.primary:disabled,.refresh:disabled{opacity:.5;cursor:wait}.panel{background:white;border:1px solid #e4ebe4;border-radius:12px;padding:18px}.profile{display:flex;justify-content:space-between;align-items:center}.profile small,.lunch>small{font-size:10px;color:#7b887e;font-weight:800;letter-spacing:.1em}.profile h2{margin:5px 0;color:#20392a}.profile span,.lunch p{font-size:12px;color:#78857c}.today{font-weight:700;color:#526357}.lunch h2{color:#20392a}.state strong{font-size:30px;color:#315d45}.state.overdue strong{color:#a45b24}.warning{color:#a45b24!important;background:#fff5e9;padding:10px;border-radius:8px}.done{color:#247445!important}.message{padding:10px;border-radius:8px;background:#f2f5f1;color:#526357;font-size:12px}.message.error{background:#fff0ed;color:#a43e2e}.footnote{font-size:11px;color:#7b887e;line-height:1.6}@media(max-width:600px){.profile{align-items:flex-start;gap:10px}.today{font-size:11px}}
</style>
