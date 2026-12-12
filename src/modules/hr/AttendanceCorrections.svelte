<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, query, where, writeBatch, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import type { AppRole } from '../../permissions/rbac';
  type RequestRow = { id:string; recordType:string; staffUid:string; employeeId:string; employeeName:string; employeeCode:string; date:string; requestedStatus:string; requestedCheckIn:string; requestedCheckOut:string; reason:string; status:'pending'|'approved'|'rejected'; createdAt?:any; decisionNote?:string };
  const statuses=['Present','Half day','Paid leave','Unpaid leave','Absent','Weekly off','Holiday'];
  let uid=$state(''); let role=$state<AppRole|null>(null); let employee=$state<{id:string;name:string;code:string}|null>(null);
  let rows=$state<RequestRow[]>([]); let mine=$state<RequestRow[]>([]); let loading=$state(true); let saving=$state(false); let error=$state(''); let notice=$state('');
  let date=$state(new Date().toISOString().slice(0,10)); let requestedStatus=$state('Present'); let checkIn=$state(''); let checkOut=$state(''); let reason=$state(''); let decisionNotes=$state<Record<string,string>>({});
  const isReviewer=$derived(role==='super_admin'||role==='owner'||role==='hr');
  async function load(){ if(!db||!auth?.currentUser)return; loading=true;error='';try{ uid=auth.currentUser.uid;const p=await getDoc(doc(db,'users',uid));if(!p.exists()||p.data().status!=='active')throw new Error('Your account is not active.');role=p.data().role as AppRole;const reviewer=['super_admin','owner','hr'].includes(String(p.data().role));
    if(!reviewer){const sp=await getDoc(doc(db,'staffAttendanceProfiles',uid));if(!sp.exists()||sp.data().status!=='active')throw new Error('Your login is not linked to an active employee profile.');employee={id:String(sp.data().employeeId),name:String(sp.data().employeeName??'Staff'),code:String(sp.data().employeeCode??'')};}
    const base=collection(db,'hrRecords'); if(reviewer){const s=await getDocs(query(base,where('recordType','==','attendanceCorrectionRequest')));rows=s.docs.map(d=>({id:d.id,...d.data()} as RequestRow)).sort((a,b)=>String(b.date).localeCompare(String(a.date)));}else{const s=await getDocs(query(base,where('recordType','==','attendanceCorrectionRequest'),where('staffUid','==',uid)));mine=s.docs.map(d=>({id:d.id,...d.data()} as RequestRow)).sort((a,b)=>String(b.date).localeCompare(String(a.date)));}
  }catch(e){error=e instanceof Error?e.message:'Unable to load correction requests.';}finally{loading=false;}}
  async function submit(){if(!db||!employee||saving)return; if(reason.trim().length<8){error='Explain the correction in at least 8 characters.';return;} if(checkIn&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(checkIn)){error='Enter check-in as HH:MM.';return;} if(checkOut&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(checkOut)){error='Enter check-out as HH:MM.';return;} saving=true;error='';notice='';try{const id=`attendanceCorrectionRequest_${uid}_${date.replaceAll('-','')}`;const ref=doc(db,'hrRecords',id);const existing=await getDoc(ref);if(existing.exists())throw new Error('A request already exists for this date. Contact HR if it needs further review.');const batch=writeBatch(db);batch.set(ref,{recordType:'attendanceCorrectionRequest',staffUid:uid,employeeId:employee.id,employeeName:employee.name,employeeCode:employee.code,date,requestedStatus,requestedCheckIn:checkIn,requestedCheckOut:checkOut,reason:reason.trim(),status:'pending',createdBy:uid,createdAt:serverTimestamp()});await batch.commit();notice='Correction request submitted to HR.';reason='';checkIn='';checkOut='';await load();}catch(e){error=e instanceof Error?e.message:'Unable to submit request. Check your connection and permissions.';}finally{saving=false;}}
  async function decide(r:RequestRow,approve:boolean){if(!db||saving)return;const note=(decisionNotes[r.id]??'').trim();if(note.length<8){error='Enter an HR decision note of at least 8 characters.';return;}saving=true;error='';notice='';try{const batch=writeBatch(db);const requestRef=doc(db,'hrRecords',r.id);if(approve){const attendanceSnap=await getDocs(query(collection(db,'hrRecords'),where('recordType','==','attendance'),where('employeeId','==',r.employeeId),where('date','==',r.date)));const existing=attendanceSnap.docs[0];const attendanceRef=existing?existing.ref:doc(collection(db,'hrRecords'));const old=existing?.data();const auditRef=doc(collection(db,'hrRecords'));const next={recordType:'attendance',employeeId:r.employeeId,employeeCode:r.employeeCode,employeeName:r.employeeName,date:r.date,status:r.requestedStatus,checkIn:r.requestedCheckIn,checkOut:r.requestedCheckOut,remarks:`Staff correction request approved: ${note}`,updatedAt:serverTimestamp(),updatedBy:uid};if(existing)batch.update(attendanceRef,next);else batch.set(attendanceRef,{...next,createdBy:uid});batch.set(auditRef,{recordType:'attendanceCorrection',attendanceId:attendanceRef.id,employeeId:r.employeeId,employeeCode:r.employeeCode,employeeName:r.employeeName,date:r.date,oldStatus:old?.status??'Absent',newStatus:r.requestedStatus,oldCheckIn:old?.checkIn??'',newCheckIn:r.requestedCheckIn,oldCheckOut:old?.checkOut??'',newCheckOut:r.requestedCheckOut,oldRemarks:old?.remarks??'',newRemarks:next.remarks,reason:`Staff request: ${r.reason} | HR decision: ${note}`,createdAt:serverTimestamp(),createdBy:uid});}
      batch.update(requestRef,{status:approve?'approved':'rejected',decisionNote:note,decidedBy:uid,decidedAt:serverTimestamp(),updatedAt:serverTimestamp()});await batch.commit();notice=approve?'Request approved and attendance updated.':'Request rejected.';await load();}catch(e){error=e instanceof Error?e.message:'Unable to process request. Check Firestore permissions.';}finally{saving=false;}}
  if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
  const stamp=(v:any)=>v?.toDate?v.toDate().toLocaleString('en-IN'):'—';
</script>

<section class="corrections">
  <header class="page-head">
    <div><p class="eyebrow">PEOPLE OPERATIONS <span>•</span> HR CONTROL</p><h1>Attendance corrections</h1><p>Review staff-submitted changes before attendance records are updated.</p></div>
    <button class="refresh" onclick={load} disabled={loading}>↻ <span>Refresh</span></button>
  </header>
  {#if error}<p class="message error">{error}</p>{/if}{#if notice}<p class="message">{notice}</p>{/if}
  {#if loading}<article class="empty">Loading attendance correction records…</article>
  {:else if isReviewer}
    <section class="metrics" aria-label="Correction request summary">
      <article class="metric"><span class="metric-icon amber">◷</span><div><strong>{rows.filter(r=>r.status==='pending').length}</strong><span>Awaiting review</span></div></article>
      <article class="metric"><span class="metric-icon green">✓</span><div><strong>{rows.filter(r=>r.status==='approved').length}</strong><span>Approved</span></div></article>
      <article class="metric"><span class="metric-icon rose">×</span><div><strong>{rows.filter(r=>r.status==='rejected').length}</strong><span>Rejected</span></div></article>
      <article class="metric"><span class="metric-icon violet">▤</span><div><strong>{rows.length}</strong><span>Total requests</span></div></article>
    </section>
    <article class="workspace">
      <div class="section-head"><div><h2>Staff requests</h2><p>Approval updates the attendance record and creates an audit entry.</p></div><span class="count">{rows.filter(r=>r.status==='pending').length} pending</span></div>
      {#if rows.length===0}<div class="empty-state"><span class="empty-icon">✓</span><strong>All clear</strong><p>No attendance correction requests have been submitted.</p></div>{:else}
        {#each [...rows].sort((a,b)=>(a.status==='pending'?-1:0)-(b.status==='pending'?-1:0)||String(b.date).localeCompare(String(a.date))) as r (r.id)}
          <div class="request">
            <div class="request-head"><div class="person"><span class="avatar">{(r.employeeName||'S').slice(0,1).toUpperCase()}</span><div><strong>{r.employeeName}</strong><small>{r.employeeCode||'Employee'} · {r.date}</small></div></div><span class="status" class:pending={r.status==='pending'} class:approved={r.status==='approved'} class:rejected={r.status==='rejected'}>{r.status}</span></div>
            <div class="request-details"><div><small>Requested status</small><strong>{r.requestedStatus}</strong></div><div><small>Check-in</small><strong>{r.requestedCheckIn||'—'}</strong></div><div><small>Check-out</small><strong>{r.requestedCheckOut||'—'}</strong></div><div><small>Submitted</small><strong>{stamp(r.createdAt)}</strong></div></div>
            <div class="reason"><small>Staff explanation</small><p>{r.reason}</p></div>
            {#if r.status==='pending'}
              <label class="decision-label">HR decision note<textarea rows="2" bind:value={decisionNotes[r.id]} placeholder="Explain the approval or rejection (minimum 8 characters)"></textarea></label>
              <div class="actions"><button class="approve" disabled={saving} onclick={()=>decide(r,true)}>✓ Approve & update attendance</button><button class="reject" disabled={saving} onclick={()=>decide(r,false)}>Reject request</button></div>
            {:else}<div class="decision"><small>HR decision</small><p>{r.decisionNote??'No decision note recorded.'}</p></div>{/if}
          </div>
        {/each}
      {/if}
    </article>
  {:else if employee}
    <section class="metrics staff-metrics" aria-label="My correction request summary">
      <article class="metric"><span class="metric-icon blue">▤</span><div><strong>{mine.length}</strong><span>Requests submitted</span></div></article>
      <article class="metric"><span class="metric-icon amber">◷</span><div><strong>{mine.filter(r=>r.status==='pending').length}</strong><span>Awaiting HR</span></div></article>
      <article class="metric"><span class="metric-icon green">✓</span><div><strong>{mine.filter(r=>r.status==='approved').length}</strong><span>Approved</span></div></article>
      <article class="metric"><span class="metric-icon rose">×</span><div><strong>{mine.filter(r=>r.status==='rejected').length}</strong><span>Rejected</span></div></article>
    </section>
    <div class="staff-layout">
      <article class="editor">
        <div class="section-head"><div><h2>Submit a correction</h2><p>HR approval is required before your attendance is changed.</p></div></div>
        <div class="form">
          <label>Attendance date<input type="date" bind:value={date} max={new Date().toISOString().slice(0,10)}/></label>
          <label>Correct attendance status<select bind:value={requestedStatus}>{#each statuses as s}<option>{s}</option>{/each}</select></label>
          <label>Correct check-in<input type="time" bind:value={checkIn}/></label>
          <label>Correct check-out<input type="time" bind:value={checkOut}/></label>
          <label class="wide">Reason for correction<textarea rows="4" bind:value={reason} placeholder="Explain what happened and why the attendance record needs correction. Minimum 8 characters."></textarea></label>
          <button class="primary wide" onclick={submit} disabled={saving}>{saving?'Submitting…':'Submit request to HR'}</button>
        </div>
        <p class="helper">One request per employee per date. If a request already exists, contact HR for further review.</p>
      </article>
      <article class="history">
        <div class="section-head"><div><h2>My requests</h2><p>Track the review status of your submissions.</p></div></div>
        {#if mine.length===0}<div class="empty-state"><span class="empty-icon">▤</span><strong>No requests yet</strong><p>Your submitted correction requests will appear here.</p></div>{:else}
          {#each mine as r (r.id)}
            <div class="history-item"><div class="request-head"><strong>{r.date}</strong><span class="status" class:pending={r.status==='pending'} class:approved={r.status==='approved'} class:rejected={r.status==='rejected'}>{r.status}</span></div><p>{r.requestedStatus} · In {r.requestedCheckIn||'—'} · Out {r.requestedCheckOut||'—'}</p><small>{r.reason}</small>{#if r.decisionNote}<div class="decision"><small>HR decision</small><p>{r.decisionNote}</p></div>{/if}</div>
          {/each}
        {/if}
      </article>
    </div>
  {/if}
</section>
<style>
.corrections{--ink:#1d3929;--green:#245b40;--muted:#78877e;--line:#e5ece6;display:grid;gap:15px;max-width:1100px;margin:0 auto;padding:4px 0 32px;color:var(--ink)}
.page-head{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:4px 1px 7px}.eyebrow{font-size:9px;letter-spacing:.15em;font-weight:850;color:#89968e;margin:0 0 6px}.eyebrow span{color:#b7c4b9;padding:0 3px}h1{margin:0;color:#173b2b;font-size:clamp(24px,5vw,32px);letter-spacing:-.04em}.page-head p:not(.eyebrow){font-size:12px;color:var(--muted);margin:6px 0 0;line-height:1.5}.refresh{border:1px solid var(--line);border-radius:11px;padding:10px 13px;background:#fff;color:var(--green);font:inherit;font-size:11px;font-weight:750;white-space:nowrap}.refresh:disabled{opacity:.5}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.metric{display:flex;align-items:center;gap:11px;min-width:0;padding:14px;border:1px solid var(--line);border-radius:15px;background:linear-gradient(145deg,#fff,#fbfdfb)}.metric-icon{display:grid;place-items:center;width:36px;height:36px;flex:0 0 36px;border-radius:12px;background:#f7f2e8;color:#95783f;font-size:17px}.metric-icon.green{background:#edf5ee;color:#286044}.metric-icon.rose{background:#fbefed;color:#a45249}.metric-icon.violet{background:#f2eff8;color:#76619a}.metric-icon.blue{background:#edf3fa;color:#4b7098}.metric div{display:grid;gap:3px;min-width:0}.metric strong{font-size:21px;line-height:1.1;letter-spacing:-.04em}.metric div span{font-size:10px;color:var(--muted);white-space:nowrap}
.workspace,.editor,.history{background:#fff;border:1px solid var(--line);border-radius:17px;padding:18px;box-shadow:0 5px 18px rgba(28,56,38,.035)}.section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.section-head h2{margin:0;color:#20392a;font-size:16px;letter-spacing:-.02em}.section-head p{font-size:11px;color:var(--muted);margin:5px 0 0;line-height:1.45}.count{font-size:10px;font-weight:750;color:#8a641e;background:#fbf4e7;border-radius:20px;padding:7px 10px;white-space:nowrap}
.request{padding:16px 0;border-top:1px solid #edf1ed}.request-head{display:flex;justify-content:space-between;align-items:center;gap:12px}.person{display:flex;align-items:center;gap:10px}.avatar{display:grid;place-items:center;width:36px;height:36px;border-radius:12px;background:#edf5ee;color:#2f6845;font-size:13px;font-weight:850}.person div{display:grid;gap:3px}.person strong,.request-head>strong{font-size:12px;color:#20392a}.person small{font-size:10px;color:var(--muted)}.status{font-size:10px;text-transform:capitalize;padding:6px 10px;border-radius:20px;background:#f1f3f1;color:#65736a;font-weight:750}.status.pending{background:#fff3df;color:#98621b}.status.approved{background:#edf5ee;color:#286044}.status.rejected{background:#fbefed;color:#a45249}
.request-details{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin:13px 0}.request-details div{display:grid;gap:4px;padding:9px 10px;background:#f8faf8;border-radius:9px;min-width:0}.request-details small,.reason small,.decision small{font-size:9px;color:var(--muted);font-weight:750;text-transform:uppercase;letter-spacing:.06em}.request-details strong{font-size:11px;color:#354b3b;overflow-wrap:anywhere}.reason{padding:10px 12px;background:#f8faf8;border-radius:10px}.reason p,.decision p{font-size:11px;color:#536258;line-height:1.5;margin:5px 0 0;white-space:pre-wrap}.decision{margin-top:10px;padding:10px 12px;background:#f3f7f3;border-radius:9px}.decision-label{display:grid;gap:6px;margin:12px 0 8px;font-size:10px;font-weight:750;color:#53665a}.decision-label textarea,.form input,.form select,.form textarea{width:100%;box-sizing:border-box;min-width:0;border:1px solid #dfe7e0;border-radius:10px;padding:10px 11px;background:#fff;color:var(--ink);font:inherit;font-size:12px}.decision-label textarea,.form textarea{resize:vertical}.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.actions button{border-radius:9px;padding:10px 13px;font:inherit;font-size:10px;font-weight:800;cursor:pointer}.approve{background:#245b40;color:#fff;border:1px solid #245b40}.reject{background:#fff;color:#9b3e32;border:1px solid #efd5d1}.actions button:disabled{opacity:.5}
.staff-layout{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(300px,.95fr);gap:14px;align-items:start}.form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.form label{display:grid;gap:6px;font-size:10px;font-weight:750;color:#53665a}.wide{grid-column:1/-1}.primary{width:100%;background:#245b40;color:#fff;border:0;border-radius:11px;padding:12px;font:inherit;font-size:11px;font-weight:800;cursor:pointer}.primary:disabled{opacity:.55}.helper{margin:12px 0 0;padding:10px;background:#f7f9f6;border-radius:9px;font-size:10px;color:var(--muted);line-height:1.5}.history-item{padding:12px 0;border-top:1px solid #edf1ed}.history-item p{font-size:11px;color:#536258;margin:8px 0 5px}.history-item>small{font-size:10px;color:var(--muted);line-height:1.5}.empty-state{display:grid;justify-items:center;text-align:center;padding:32px 15px;color:var(--muted)}.empty-icon{display:grid;place-items:center;width:38px;height:38px;border-radius:13px;background:#edf5ee;color:#286044;font-size:18px;margin-bottom:10px}.empty-state strong{font-size:12px;color:#314b39}.empty-state p{font-size:11px;margin:5px 0 0}.empty{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px;color:var(--muted);font-size:12px}
.message{padding:11px 13px;background:#edf6ed;border-radius:10px;font-size:11px;color:#2f6946}.error{background:#fff0ef;color:#9a322b}
@media(max-width:760px){.staff-layout{grid-template-columns:1fr}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:520px){.page-head{align-items:flex-start}.refresh span{display:none}.workspace,.editor,.history{padding:14px}.request-details{grid-template-columns:repeat(2,minmax(0,1fr))}.form{grid-template-columns:1fr}.wide{grid-column:auto}.metric{padding:11px;gap:8px}.metric-icon{width:32px;height:32px;flex-basis:32px}.metric strong{font-size:19px}.metric div span{font-size:9px}}
</style>