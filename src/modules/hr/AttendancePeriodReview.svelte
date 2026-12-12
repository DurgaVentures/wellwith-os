<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, query, orderBy, limit, serverTimestamp, writeBatch } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  type Row={id:string;recordType:string;date?:string;employeeId?:string;employeeName?:string;status?:string;checkIn?:string;checkOut?:string;joiningDate?:string;name?:string;statusEmployee?:string;staffUid?:string;requestStatus?:string;allowanceMinutes?:number;lunchStartedAt?:any;lunchEndedAt?:any;statusLunch?:string};
  type Signoff={id:string;month:string;reviewedThrough:string;recordType:string;status:string;reviewedBy:string;note:string;attendanceCount:number;missingPunchCount:number;missingAttendanceCount:number;unpaidLeaveCount:number;openLunchCount:number;overAllowanceCount:number;pendingCorrectionCount:number;employeeCount:number;createdAt?:any};
  type PeriodControl={id:string;month:string;status:'locked'|'open';revision:number;currentReviewId:string;lastReopenAuditId?:string;updatedAt?:any};
  let uid=$state('');let role=$state('');let month=$state(new Date().toISOString().slice(0,7));let loading=$state(true);let saving=$state(false);let error=$state('');let notice=$state('');let note=$state('');let rows=$state<Row[]>([]);let lunch=$state<Row[]>([]);let signoffs=$state<Signoff[]>([]);let controls=$state<PeriodControl[]>([]);let reopenReason=$state('');
  const reviewers=['super_admin','owner','hr'];
  const periodAttendance=$derived(rows.filter(r=>r.recordType==='attendance'&&String(r.date??'').startsWith(month)));
  const periodEmployees=$derived(rows.filter(r=>r.recordType==='employee'&&r.status!=='inactive'));
  const periodLunch=$derived(lunch.filter(r=>String(r.date??'').startsWith(month)));
  const pendingRequests=$derived(rows.filter(r=>r.recordType==='attendanceCorrectionRequest'&&String(r.date??'').startsWith(month)&&r.requestStatus==='pending'));
  const missingPunches=$derived(periodAttendance.filter(r=>r.status==='Present'&&(!r.checkIn||!r.checkOut)));
  const unpaidLeaveCount=$derived(periodAttendance.filter(r=>r.status==='Unpaid leave').length);
  const missingAttendanceCount=$derived(periodEmployees.reduce((total,e)=>{const start=String(e.joiningDate??'')>`${month}-01`?String(e.joiningDate):`${month}-01`;const monthLast=new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0).getDate();const end=month===new Date().toISOString().slice(0,7)?new Date().toISOString().slice(0,10):`${month}-${String(monthLast).padStart(2,'0')}`;if(start>end)return total;let count=0;for(let d=new Date(`${start}T00:00:00`),last=new Date(`${end}T00:00:00`);d<=last;d.setDate(d.getDate()+1)){const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;if(!periodAttendance.some(a=>a.employeeId===e.id&&a.date===key))count++;}return total+count;},0));
  const openLunch=$derived(periodLunch.filter(r=>r.statusLunch==='on_break'));
  const overLunch=$derived(periodLunch.filter(r=>r.statusLunch==='completed'&&r.lunchStartedAt&&r.lunchEndedAt&&r.allowanceMinutes!==undefined&&duration(r)>Number(r.allowanceMinutes)));
  const currentControl=$derived(controls.find(c=>c.month===month)??null);
  const monthPayrollLock=$derived(rows.find(r=>r.recordType==='payrollMonthLock'&&String((r as any).month)===month)??null);
  const monthPayrollVoided=$derived(!!monthPayrollLock&&String((monthPayrollLock as any).lastVoidRecordId??'')===`payrollVoid_${String((monthPayrollLock as any).runId??'')}`&&rows.some(r=>r.id===String((monthPayrollLock as any).lastVoidRecordId)&&r.recordType==='payrollVoid')); 
  const payrollBlocksReopen=$derived(!!monthPayrollLock&&!monthPayrollVoided);
  const currentSignoff=$derived(currentControl?.status==='locked'?signoffs.find(s=>s.id===currentControl.currentReviewId)??null:null);
  const latestHistoricalSignoff=$derived(signoffs.filter(s=>s.month===month).sort((a,b)=>String(b.id).localeCompare(String(a.id)))[0]??null);
  function duration(r:Row){const a=millis(r.lunchStartedAt),b=millis(r.lunchEndedAt);return a&&b?Math.max(0,Math.round((b-a)/60000)):0;}
  function millis(v:any){if(v?.toMillis)return v.toMillis();if(v?.seconds)return v.seconds*1000;return 0;}
  function stamp(v:any){return v?.toDate?v.toDate().toLocaleString('en-IN'):'—';}
  async function load(){if(!db||!auth?.currentUser){loading=false;error='Sign in to continue.';return;}loading=true;error='';try{uid=auth.currentUser.uid;const p=await getDoc(doc(db,'users',uid));if(!p.exists()||p.data().status!=='active'||!reviewers.includes(String(p.data().role)))throw new Error('Only active HR, Owner or Super Admin accounts can review attendance periods.');role=String(p.data().role);const [h,l]=await Promise.all([getDocs(collection(db,'hrRecords')),getDocs(query(collection(db,'staffLunchSessions'),orderBy('date','desc'),limit(500)))]);rows=h.docs.map(d=>{const x=d.data();return{id:d.id,...x,requestStatus:x.status} as Row;});lunch=l.docs.map(d=>{const x=d.data();return{id:d.id,...x,statusLunch:x.status} as Row;});signoffs=rows.filter(r=>r.recordType==='attendancePeriodReview').map(r=>({id:r.id,month:String((r as any).month),reviewedThrough:String((r as any).reviewedThrough??''),recordType:r.recordType,status:String((r as any).status),reviewedBy:String((r as any).reviewedBy),note:String((r as any).note??''),attendanceCount:Number((r as any).attendanceCount??0),missingPunchCount:Number((r as any).missingPunchCount??0),missingAttendanceCount:Number((r as any).missingAttendanceCount??0),unpaidLeaveCount:Number((r as any).unpaidLeaveCount??0),openLunchCount:Number((r as any).openLunchCount??0),overAllowanceCount:Number((r as any).overAllowanceCount??0),pendingCorrectionCount:Number((r as any).pendingCorrectionCount??0),employeeCount:Number((r as any).employeeCount??0),createdAt:(r as any).createdAt}));controls=rows.filter(r=>r.recordType==='attendancePeriodControl').map(r=>({id:r.id,month:String((r as any).month),status:(r as any).status==='open'?'open':'locked',revision:Number((r as any).revision??1),currentReviewId:String((r as any).currentReviewId??''),lastReopenAuditId:String((r as any).lastReopenAuditId??''),updatedAt:(r as any).updatedAt}));}catch(e){error=e instanceof Error?e.message:'Unable to load attendance review.';}finally{loading=false;}}
  async function signoff(){if(!db||!uid||saving)return;if(note.trim().length<8){error='Enter a review note of at least 8 characters.';return;}if(month>new Date().toISOString().slice(0,7)){error='A future attendance period cannot be signed off.';return;}const monthLastDay=new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0).getDate();const lastDate=`${month}-${String(monthLastDay).padStart(2,'0')}`;const reviewedThrough=month===new Date().toISOString().slice(0,7)?new Date().toISOString().slice(0,10):lastDate;if(month===new Date().toISOString().slice(0,7)&&reviewedThrough<lastDate){error=`Final sign-off is available only on the last day of the month (${lastDate}) so payroll cannot rely on a partial-month review.`;return;}if(pendingRequests.length){error='Resolve all pending staff correction requests before sign-off.';return;}if(openLunch.length){error='Resolve all open lunch sessions before sign-off.';return;}if(currentControl?.status==='locked'){error='This period is already locked. Reopen it with a reason before signing it off again.';return;}if(!currentControl&&latestHistoricalSignoff){error='A legacy sign-off exists. Use Reopen with reason to migrate it into the controlled lock workflow before re-signing.';return;}saving=true;error='';notice='';try{const batch=writeBatch(db);const controlRef=doc(db,'hrRecords',`attendancePeriodControl_${month}`);const revision=currentControl?.revision??1;const id=revision===1?`attendancePeriodReview_${month}`:`attendancePeriodReview_${month}_r${revision}`;const reviewRef=doc(db,'hrRecords',id);const review={recordType:'attendancePeriodReview',month,revision,reviewedThrough,status:'signed_off',reviewedBy:uid,note:note.trim(),attendanceCount:periodAttendance.length,missingPunchCount:missingPunches.length,missingAttendanceCount,unpaidLeaveCount,openLunchCount:openLunch.length,overAllowanceCount:overLunch.length,pendingCorrectionCount:pendingRequests.length,employeeCount:periodEmployees.length,createdAt:serverTimestamp(),createdBy:uid};batch.set(reviewRef,review);const controlPayload:any={recordType:'attendancePeriodControl',month,status:'locked',revision,currentReviewId:id,lockedBy:uid,lockedAt:serverTimestamp(),updatedBy:uid,updatedAt:serverTimestamp()};if(!currentControl)controlPayload.createdBy=uid;batch.set(controlRef,controlPayload,{merge:true});await batch.commit();notice='Attendance period signed off and locked. Firestore now blocks attendance writes until an authorised reopen.';note='';await load();}catch(e){error=e instanceof Error?e.message:'Unable to save attendance sign-off. Check Firestore rules.';}finally{saving=false;}}
  async function reopen(){if(!db||!uid||saving)return;const reason=reopenReason.trim();if(reason.length<8){error='Enter a reopen reason of at least 8 characters.';return;}if((currentControl&&currentControl.status!=='locked')||(!currentControl&&!latestHistoricalSignoff)){error='Only a signed-off period can be reopened.';return;}if(payrollBlocksReopen){error='An active payroll run exists for this month. Void the unpaid payroll run before reopening attendance.';return;}saving=true;error='';notice='';try{const batch=writeBatch(db);const controlRef=doc(db,'hrRecords',`attendancePeriodControl_${month}`);const auditRef=doc(collection(db,'hrRecords'));const previousReviewId=currentControl?.currentReviewId??latestHistoricalSignoff!.id;const previousRevision=currentControl?.revision??1;batch.set(auditRef,{recordType:'attendancePeriodReopen',month,controlId:controlRef.id,previousReviewId,previousRevision,newRevision:previousRevision+1,reason,reopenedBy:uid,reopenedAt:serverTimestamp(),createdAt:serverTimestamp(),createdBy:uid});const controlUpdate={recordType:'attendancePeriodControl',month,status:'open',revision:previousRevision+1,currentReviewId:previousReviewId,lastReopenAuditId:auditRef.id,reopenReason:reason,reopenedBy:uid,reopenedAt:serverTimestamp(),updatedBy:uid,updatedAt:serverTimestamp()};if(currentControl)batch.update(controlRef,controlUpdate);else batch.set(controlRef,{...controlUpdate,createdBy:uid});await batch.commit();reopenReason='';notice='Period reopened. Attendance corrections are enabled; payroll creation remains blocked until a new sign-off.';await load();}catch(e){error=e instanceof Error?e.message:'Unable to reopen period. Check Firestore rules.';}finally{saving=false;}}
  if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>
<section class="period-page">
  <header class="page-header">
    <div><p class="eyebrow">HR CONTROL <span>/</span> MONTH-END GOVERNANCE</p><h1>Attendance period review</h1><p>Validate monthly attendance exceptions and control payroll sign-off.</p></div>
    <button class="refresh-button" onclick={load} disabled={loading}>↻ Refresh data</button>
  </header>
  {#if error}<div class="notice error" role="alert"><span>!</span>{error}</div>{/if}
  {#if notice}<div class="notice success" role="status"><span>✓</span>{notice}</div>{/if}
  {#if loading}
    <div class="loading-card">Loading attendance and lunch records…</div>
  {:else}
    <section class="period-toolbar">
      <label for="period-month">Review period<input id="period-month" type="month" bind:value={month}/></label>
      <div class="period-state"><small>PERIOD STATUS</small><span class:locked={currentSignoff} class:reopened={currentControl?.status==='open'}>{currentSignoff?'Locked · Signed off':currentControl?.status==='open'?'Reopened · Awaiting sign-off':'Not signed off'}</span></div>
    </section>
    <div class="section-heading"><div><p class="eyebrow">MONTHLY SNAPSHOT</p><h2>Attendance overview</h2></div><span class="subtle-label">{month}</span></div>
    <div class="stats-grid">
      <article class="stat-card"><span class="stat-icon">▤</span><div><small>ATTENDANCE RECORDS</small><strong>{periodAttendance.length}</strong><span>Entries in selected period</span></div></article>
      <article class="stat-card"><span class="stat-icon amber">◷</span><div><small>MISSING PUNCHES</small><strong>{missingPunches.length}</strong><span>Incomplete check-in/out</span></div></article>
      <article class="stat-card"><span class="stat-icon red">!</span><div><small>UNMARKED DAYS</small><strong>{missingAttendanceCount}</strong><span>Expected employee-day entries</span></div></article>
      <article class="stat-card"><span class="stat-icon">−</span><div><small>UNPAID LEAVE</small><strong>{unpaidLeaveCount}</strong><span>Recorded unpaid leave days</span></div></article>
      <article class="stat-card"><span class="stat-icon amber">◴</span><div><small>OPEN LUNCH SESSIONS</small><strong>{openLunch.length}</strong><span>Require resolution</span></div></article>
      <article class="stat-card"><span class="stat-icon amber">↗</span><div><small>LONG LUNCH SESSIONS</small><strong>{overLunch.length}</strong><span>Over configured allowance</span></div></article>
      <article class="stat-card"><span class="stat-icon red">⌁</span><div><small>PENDING CORRECTIONS</small><strong>{pendingRequests.length}</strong><span>Awaiting HR decision</span></div></article>
      <article class="stat-card"><span class="stat-icon green">♙</span><div><small>ACTIVE EMPLOYEES</small><strong>{periodEmployees.length}</strong><span>Included in review</span></div></article>
    </div>
    <section class="panel exceptions-panel">
      <div class="panel-heading"><div><p class="eyebrow">REVIEW QUEUE</p><h2>Exceptions requiring attention</h2></div><span class="count-pill">{missingPunches.length+openLunch.length+overLunch.length+pendingRequests.length} items</span></div>
      {#if !missingPunches.length&&!openLunch.length&&!overLunch.length&&!pendingRequests.length}
        <div class="clear-state"><span>✓</span><div><strong>No active exceptions found</strong><p>No missing punches, open or long lunch sessions, or pending correction requests are recorded for this period.</p></div></div>
      {:else}
        {#if missingPunches.length}
          <div class="exception-group"><div class="exception-title"><strong>Missing punches</strong><span>{missingPunches.length}</span></div>
            {#each missingPunches as r}<div class="exception-row"><div><strong>{r.employeeName}</strong><small>{r.date}</small></div><span>{r.checkIn?'Check-out missing':'Check-in missing'}{#if r.checkOut&&!r.checkIn} · {r.checkOut}{/if}</span></div>{/each}
          </div>
        {/if}
        {#if openLunch.length}
          <div class="exception-group"><div class="exception-title"><strong>Open lunch sessions</strong><span>{openLunch.length}</span></div>
            {#each openLunch as r}<div class="exception-row"><div><strong>{r.employeeName}</strong><small>{r.date}</small></div><span>Lunch still open</span></div>{/each}
          </div>
        {/if}
        {#if overLunch.length}
          <div class="exception-group"><div class="exception-title"><strong>Lunch over allowance</strong><span>{overLunch.length}</span></div>
            {#each overLunch as r}<div class="exception-row"><div><strong>{r.employeeName}</strong><small>{r.date}</small></div><span>{duration(r)} min / {r.allowanceMinutes} min allowed</span></div>{/each}
          </div>
        {/if}
        {#if pendingRequests.length}
          <div class="exception-group"><div class="exception-title"><strong>Pending correction requests</strong><span>{pendingRequests.length}</span></div>
            {#each pendingRequests as r}<div class="exception-row"><div><strong>{r.employeeName}</strong><small>{r.date}</small></div><span>Awaiting HR decision</span></div>{/each}
          </div>
        {/if}
      {/if}
    </section>
    <section class="panel signoff-panel">
      <div class="panel-heading"><div><p class="eyebrow">FINAL CONTROL</p><h2>Monthly sign-off</h2></div><span class:locked={currentSignoff} class="signoff-state">{currentSignoff?'Locked':currentControl?.status==='open'?'Reopened':'Awaiting review'}</span></div>
      {#if currentSignoff}
        <div class="signed-banner"><span>✓</span><div><strong>Attendance period signed off</strong><p>Signed off by {currentSignoff.reviewedBy} · {stamp(currentSignoff.createdAt)} · Revision {currentControl?.revision??1}</p></div></div>
        <div class="snapshot-box"><div class="snapshot-heading"><strong>Recorded review note</strong><span>Reviewed through {currentSignoff.reviewedThrough}</span></div><p>{currentSignoff.note}</p><div class="snapshot-counts"><span>{currentSignoff.attendanceCount} attendance records</span><span>{currentSignoff.missingPunchCount} missing punches</span><span>{currentSignoff.missingAttendanceCount} unmarked days</span><span>{currentSignoff.unpaidLeaveCount} unpaid leave</span><span>{currentSignoff.openLunchCount} open lunches</span><span>{currentSignoff.overAllowanceCount} long lunches</span><span>{currentSignoff.pendingCorrectionCount} pending requests</span></div></div>
        <p class="helper-copy">This is the active locked revision. Firestore rules block attendance creation and edits until an authorised user reopens the period.</p>
        <label class="form-field">Reason to reopen <span class="required">*</span><textarea rows="3" bind:value={reopenReason} placeholder="Explain why this signed-off period must be changed (minimum 8 characters)…"></textarea></label>
        {#if payrollBlocksReopen}<div class="notice error">An active payroll run exists. Void the unpaid run before reopening attendance.</div>{/if}
        <button class="danger-button" onclick={reopen} disabled={saving||payrollBlocksReopen}>{saving?'Reopening…':'Reopen period with audit'} <span>→</span></button>
      {:else if latestHistoricalSignoff&&!currentControl}
        <div class="legacy-banner"><strong>Legacy sign-off detected</strong><p>A legacy V8.4.0 sign-off exists. Firestore treats it as locked. Reopen it once to establish a controlled revision before making attendance changes.</p></div>
        <label class="form-field">Reason to migrate and reopen <span class="required">*</span><textarea rows="3" bind:value={reopenReason} placeholder="Explain why the legacy signed-off period must be reopened…"></textarea></label>
        {#if payrollBlocksReopen}<div class="notice error">An active payroll run exists. Void the unpaid run before reopening attendance.</div>{/if}
        <button class="danger-button" onclick={reopen} disabled={saving||payrollBlocksReopen}>{saving?'Reopening…':'Reopen legacy period with audit'} <span>→</span></button>
      {:else}
        <div class="review-guidance"><strong>{currentControl?.status==='open'?'Period reopened':'Before you sign off'}</strong><p>{#if currentControl?.status==='open'}Period reopened at revision {currentControl.revision}. Re-sign-off will create a new immutable review revision.{:else}Resolve all pending correction requests and open lunch sessions first. Missing attendance dates, missing punches, unpaid leave and long lunches must be documented in the review note. Missing attendance dates continue to block payroll.{/if}</p></div>
        <label class="form-field">HR review note <span class="required">*</span><textarea rows="4" bind:value={note} placeholder="Record checks performed, exception explanations and follow-up decisions…"></textarea><small>Enter at least 8 characters. This note is retained with the sign-off snapshot.</small></label>
        <button class="primary-button" onclick={signoff} disabled={saving||pendingRequests.length>0||openLunch.length>0||currentControl?.status==='locked'}>{saving?'Saving sign-off…':'Sign off attendance period'} <span>→</span></button>
      {/if}
    </section>
    <div class="audit-note"><span>⌑</span><div><strong>Attendance and payroll control</strong><p>Sign-off creates a dated review snapshot and locks attendance writes through Firestore rules. Reopening requires a reason and creates an audit record. Missing attendance dates remain a payroll blocker; shift schedules and lunch corrections do not independently change payroll calculations.</p></div></div>
  {/if}
</section>
<style>
.period-page{display:grid;gap:17px;max-width:1240px;margin:0 auto;color:#293b30}
.page-header{display:flex;justify-content:space-between;align-items:center;gap:16px}
.page-header h1{margin:0;color:#20392a;font-size:25px;font-weight:760;letter-spacing:-.035em}
.page-header>div>p:last-child{margin:6px 0 0;color:#7b887f;font-size:13px}
.eyebrow{margin:0 0 6px;color:#78877c;font-size:10px;font-weight:800;letter-spacing:.13em}.eyebrow span{color:#bac4bc;padding:0 4px}
.refresh-button{border:1px solid #dce6dd;border-radius:9px;padding:10px 14px;background:white;color:#315d45;font-size:12px;font-weight:750;cursor:pointer;white-space:nowrap}.refresh-button:disabled{opacity:.55}
.notice{padding:12px 14px;border-radius:9px;font-size:12px;line-height:1.5}.notice.error{background:#fff0ed;border:1px solid #f1d6d0;color:#a23f31}.notice.success{background:#edf6ef;border:1px solid #d9eadc;color:#326b43}
.loading-card{padding:35px;text-align:center;border:1px solid #e4ebe4;border-radius:13px;background:white;color:#78857c;font-size:13px}
.period-toolbar{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:14px 16px;background:#fff;border:1px solid #e4ebe4;border-radius:12px}
.period-toolbar label{display:flex;align-items:center;gap:12px;font-size:12px;font-weight:750;color:#536358}
input,textarea{box-sizing:border-box;border:1px solid #d9e2da;border-radius:9px;padding:10px 12px;background:white;color:#293b30;font:inherit;font-size:12px;outline:none}
input:focus,textarea:focus{border-color:#6b9676;box-shadow:0 0 0 3px #eaf2ec}
.period-state{display:grid;gap:5px;text-align:right}.period-state small{font-size:9px;letter-spacing:.1em;font-weight:800;color:#89958c}
.period-state span,.signoff-state{display:inline-flex;justify-content:center;border-radius:20px;padding:6px 10px;background:#f1f3f1;color:#66746a;font-size:10px;font-weight:800}
.period-state span.locked,.signoff-state.locked{background:#eaf4ec;color:#347149}.period-state span.reopened{background:#fff4e1;color:#926b2b}
.section-heading{display:flex;justify-content:space-between;align-items:end}.section-heading h2,.panel-heading h2{margin:0;color:#293d30;font-size:16px;font-weight:750}.subtle-label{font-size:11px;color:#7f8b82}
.stats-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.stat-card{display:flex;align-items:center;gap:11px;padding:14px;background:#fff;border:1px solid #e5ece5;border-radius:11px;min-width:0}
.stat-icon{width:36px;height:36px;display:grid;place-items:center;flex-shrink:0;border-radius:10px;background:#edf3ee;color:#3e6749;font-size:18px}
.stat-icon.amber{background:#fbf3e6;color:#a87932}.stat-icon.red{background:#fff0ed;color:#b45443}.stat-icon.green{background:#eaf5ed;color:#438257}
.stat-card>div{display:grid;gap:3px;min-width:0}.stat-card small{font-size:8px;letter-spacing:.08em;color:#839087;font-weight:850}.stat-card strong{font-size:23px;line-height:1.1;color:#263c2e}.stat-card>div>span{font-size:9px;color:#89948c;line-height:1.3}
.panel{padding:18px;background:white;border:1px solid #e4ebe4;border-radius:13px;display:grid;gap:14px}
.panel-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}.panel-heading .eyebrow{margin-bottom:4px}
.count-pill{padding:6px 9px;border-radius:20px;background:#f0f4f0;color:#637267;font-size:10px;font-weight:750;white-space:nowrap}
.clear-state{display:flex;align-items:center;gap:12px;padding:16px;border-radius:10px;background:#f1f7f2}.clear-state>span{width:32px;height:32px;display:grid;place-items:center;border-radius:50%;background:#dceee0;color:#3b784b;font-size:16px}.clear-state strong{font-size:12px;color:#3c6546}.clear-state p{margin:4px 0 0;font-size:11px;color:#7a887d;line-height:1.5}
.exception-group{display:grid;gap:0}.exception-title{display:flex;justify-content:space-between;align-items:center;padding:9px 10px;background:#f7f9f7;border-radius:8px}.exception-title strong{font-size:11px;color:#46594a}.exception-title span{font-size:10px;color:#68776c;font-weight:800}
.exception-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px;border-bottom:1px solid #eff2ef}.exception-row:last-child{border-bottom:0}.exception-row>div{display:grid;gap:3px;min-width:0}.exception-row strong{font-size:11px;color:#34483a}.exception-row small{font-size:10px;color:#87938a}.exception-row>span{font-size:10px;color:#956b32;text-align:right}
.signed-banner{display:flex;gap:11px;align-items:center;padding:13px;border:1px solid #dcebdd;background:#f0f7f1;border-radius:10px}.signed-banner>span{width:32px;height:32px;display:grid;place-items:center;border-radius:50%;background:#dceee0;color:#387449;font-weight:900}.signed-banner strong{font-size:12px;color:#356645}.signed-banner p{font-size:10px;color:#75877a;margin:4px 0 0}
.snapshot-box{padding:13px;border:1px solid #e9eee9;border-radius:10px}.snapshot-heading{display:flex;justify-content:space-between;gap:10px}.snapshot-heading strong{font-size:11px;color:#425547}.snapshot-heading span{font-size:10px;color:#87938a}.snapshot-box>p{font-size:11px;color:#647268;line-height:1.55}.snapshot-counts{display:flex;flex-wrap:wrap;gap:6px}.snapshot-counts span{padding:5px 7px;border-radius:6px;background:#f1f4f1;color:#637167;font-size:9px}
.helper-copy{margin:0;font-size:10px;line-height:1.55;color:#7c897f}
.legacy-banner,.review-guidance{padding:12px 13px;background:#f6f8f5;border:1px solid #e8eee7;border-radius:9px}.legacy-banner strong,.review-guidance strong{font-size:11px;color:#465b4b}.legacy-banner p,.review-guidance p{font-size:10px;color:#76847a;line-height:1.55;margin:5px 0 0}
.form-field{display:grid;gap:7px;font-size:11px;font-weight:750;color:#536358}.form-field small{font-size:10px;font-weight:400;color:#87938a}.required{color:#b44b3b}
.primary-button,.danger-button{justify-self:start;border:1px solid #315d45;border-radius:9px;padding:11px 15px;background:#315d45;color:white;font-size:11px;font-weight:800;cursor:pointer}.primary-button:disabled,.danger-button:disabled{opacity:.5;cursor:not-allowed}.primary-button span,.danger-button span{padding-left:9px}
.danger-button{background:#fff3f0;border-color:#f0d2cc;color:#9e4337}
.audit-note{display:flex;gap:12px;padding:14px 16px;border:1px solid #e2ebe3;border-radius:11px;background:#f8faf8}.audit-note>span{width:32px;height:32px;display:grid;place-items:center;border-radius:9px;background:#e9f1ea;color:#456c50;font-size:18px;flex-shrink:0}.audit-note strong{font-size:11px;color:#405847}.audit-note p{font-size:10px;color:#758278;line-height:1.6;margin:4px 0 0}
@media(max-width:900px){.stats-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:600px){.page-header{align-items:flex-start;flex-direction:column}.period-toolbar{align-items:flex-start;flex-direction:column}.period-toolbar label{align-items:flex-start;flex-direction:column}.period-state{text-align:left}.section-heading{align-items:flex-start}.stats-grid{gap:8px}.stat-card{padding:11px 9px;gap:8px}.stat-icon{width:31px;height:31px}.stat-card strong{font-size:20px}.exception-row{align-items:flex-start;flex-direction:column;gap:5px}.exception-row>span{text-align:left}.snapshot-heading{flex-direction:column;gap:4px}}

</style>
