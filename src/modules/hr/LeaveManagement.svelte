<script lang="ts">
  import HrPagedRows from "./HrPagedRows.svelte";
  import "./HrVisualWorkspace.css";
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { auth, db } from '../../services/firebase/client';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';
  import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
  import { getFunctions, httpsCallable } from 'firebase/functions';

  type LeaveType = 'Casual leave' | 'Sick leave' | 'Paid leave' | 'Unpaid leave' | 'Week-off swap';
  type LeaveRequest = { id:string; recordType?:string; staffUid:string; employeeId:string; employeeName:string; leaveType:LeaveType; startDate:string; endDate:string; days:number; reason:string; status:'pending'|'approved'|'rejected'; decisionNote?:string; createdAt?:any; decidedAt?:any };
  const leaveTypes:LeaveType[] = ['Casual leave','Sick leave','Paid leave','Unpaid leave','Week-off swap'];
  const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const daysBetween = (a:string,b:string) => { if(!a||!b||a>b)return 0; const [y1,m1,d1]=a.split('-').map(Number); const [y2,m2,d2]=b.split('-').map(Number); return Math.floor((Date.UTC(y2,m2-1,d2)-Date.UTC(y1,m1-1,d1))/86400000)+1; };
  const fmt = (s:string) => { const [y,m,d]=s.split('-').map(Number); return new Date(y,m-1,d).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}); };
  const stamp = (v:any) => v?.toDate ? v.toDate().toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}) : 'Just now';

  let role = $state<AppRole|null>(null);
  let staff = $state<{uid:string;employeeId:string;name:string}|null>(null);
  let requests = $state<LeaveRequest[]>([]);
  let loading = $state(true); let saving = $state(false); let error = $state(''); let notice = $state('');
  let leaveType = $state<LeaveType>('Casual leave'); let startDate = $state(today()); let endDate = $state(today()); let reason = $state('');
  let decisionId = $state(''); let decisionNote = $state('');
  const isApprover = $derived(role==='super_admin'||role==='owner'||role==='hr');
  const days = $derived(daysBetween(startDate,endDate));
  const pending = $derived(requests.filter(r=>r.status==='pending'));
  const ownRequests = $derived(requests.filter(r=>r.staffUid===staff?.uid).sort((a,b)=>b.startDate.localeCompare(a.startDate)));
  const history = $derived(ownRequests.filter(r=>r.status!=='pending'));
  function clearMessages(){error='';notice='';}

  async function load(){
    loading=true;error='';
    try{
      if(!db||!auth?.currentUser)throw new Error('Sign in with your staff account first.');
      const uid=auth.currentUser.uid;
      const profile=await getDoc(doc(db,'users',uid));
      if(!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'leaveRequests'))throw new Error('Your account is not authorised for leave management.');
      role=profile.data().role as AppRole;
      const link=await getDoc(doc(db,'staffAttendanceProfiles',uid));
      if(link.exists()&&link.data().status==='active'){
        staff={uid,employeeId:String(link.data().employeeId),name:String(link.data().employeeName??'Staff')};
      }else if(isApprover){
        // HR approvers can manage requests without being registered as an employee.
        staff=null;
      }else{
        throw new Error('Your login is not linked to an active employee record. Ask HR to link it.');
      }
      const ref=collection(db,'hrRecords');
      const snap=isApprover
        ? await getDocs(query(ref,where('recordType','==','leaveRequest')))
        : await getDocs(query(ref,where('recordType','==','leaveRequest'),where('staffUid','==',uid)));
      requests=snap.docs.map(d=>({id:d.id,...d.data()} as LeaveRequest)).filter(r=>r.recordType==='leaveRequest').sort((a,b)=>b.startDate.localeCompare(a.startDate));
    }catch(e){error=e instanceof Error?e.message:'Unable to load leave requests.';requests=[];staff=null;}
    finally{loading=false;}
  }

  async function submitRequest(){
    clearMessages();
    if(!db||!auth?.currentUser||!staff||saving)return;
    if(days<1){error='Choose a valid date range.';return;}
    if(reason.trim().length<8){error='Please enter a reason of at least 8 characters.';return;}
    if(startDate<today()){error='Leave requests cannot start in the past. Contact HR for a correction.';return;}
    saving=true;
    try{
      const submit=httpsCallable(getFunctions(undefined,'asia-south1'),'manageHrRecords');
      await submit({action:'submitLeaveRequest',leaveType,startDate,endDate,reason:reason.trim()});
      reason='';startDate=today();endDate=today();notice='Leave request submitted to HR.';await load();
    }catch(e){error=e instanceof Error?e.message:'Unable to submit leave request.';}
    finally{saving=false;}
  }

  async function decide(id:string,status:'approved'|'rejected'){
    clearMessages();
    if(!db||!auth?.currentUser||!isApprover||saving)return;
    if(decisionNote.trim().length<8){error='Add a decision note of at least 8 characters.';return;}
    saving=true;
    try{
      const decideRequest=httpsCallable(getFunctions(undefined,'asia-south1'),'manageHrRecords');
      await decideRequest({action:'decideLeaveRequest',id,status,decisionNote:decisionNote.trim()});
      decisionId='';decisionNote='';notice=status==='approved'?'Leave request approved.':'Leave request rejected.';await load();
    }catch(e){error=e instanceof Error?e.message:'Unable to update leave request.';}
    finally{saving=false;}
  }

  if(auth)observeComponentAuth(auth,()=>{void load();});else{loading=false;error='Firebase Authentication is not configured.';}
</script>

<section class="leave-page hr-visual">
  <header class="page-head">
    <div><p class="eyebrow">{isApprover ? 'HR CONTROL CENTRE' : 'WELLWITH TEAM'}</p><h1>Leave management</h1><p class="sub">{isApprover ? 'Review team requests and record clear, auditable decisions.' : 'Request time off and keep track of every HR decision.'}</p></div>
    <div class="head-tools"><span class="role-tag">{isApprover ? 'HR approvals' : 'Employee portal'}</span><button class="refresh" onclick={load} disabled={loading} aria-label="Refresh">↻</button></div>
  </header>
  {#if error}<div class="alert error" role="alert">{error}</div>{/if}
  {#if notice}<div class="alert success" role="status">{notice}</div>{/if}
  {#if loading}
    <div class="panel loading">Loading your leave information…</div>
  {:else if staff || isApprover}
    {#if isApprover}
      <div class="summary admin-summary">
        <div class="metric-card"><span>All requests</span><strong>{requests.length}</strong><small>Submitted to HR</small></div>
        <div class="metric-card metric-pending"><span>Awaiting review</span><strong>{pending.length}</strong><small>Require a decision</small></div>
        <div class="metric-card metric-approved"><span>Approved</span><strong>{requests.filter(r=>r.status==='approved').length}</strong><small>Recorded decisions</small></div>
        <div class="metric-card metric-rejected"><span>Rejected</span><strong>{requests.filter(r=>r.status==='rejected').length}</strong><small>Recorded decisions</small></div>
      </div>
    {/if}
    {#if staff}
    <div class="summary employee-summary">
      <div class="metric-card"><span>My requests</span><strong>{ownRequests.length}</strong><small>All submissions</small></div>
      <div class="metric-card metric-pending"><span>Awaiting decision</span><strong>{ownRequests.filter(r=>r.status==='pending').length}</strong><small>With HR</small></div>
      <div class="metric-card metric-approved"><span>Decided</span><strong>{history.length}</strong><small>Completed reviews</small></div>
    </div>
    <section class="panel">
      <div class="panel-title"><div><p class="section-kicker">EMPLOYEE SELF-SERVICE</p><h2>Apply for leave</h2><p>Submit a request for HR review.</p></div><span class="section-icon">＋</span></div>
      <form onsubmit={(e)=>{e.preventDefault();void submitRequest();}}>
        <label>Leave type<select bind:value={leaveType}>{#each leaveTypes as t}<option value={t}>{t}</option>{/each}</select></label>
        <div class="date-grid">
          <label>From<input type="date" bind:value={startDate} min={today()}/></label>
          <label>To<input type="date" bind:value={endDate} min={startDate}/></label>
        </div>
        <div class="days-preview"><span class="days-number">{days}</span><span><strong>{days===1?'calendar day':'calendar days'}</strong><small>Requested duration</small></span></div>
        <label>Reason<textarea bind:value={reason} rows="3" maxlength="500" placeholder="Briefly explain why you need leave…"></textarea></label>
        <button class="primary" type="submit" disabled={saving||days<1}>{saving?'Submitting…':'Submit leave request'} <span>→</span></button>
      </form>
      <p class="policy-note">Leave balances and paid/unpaid treatment are confirmed by HR. Submitting a request does not automatically approve leave.</p>
    </section>
    {/if}

    {#if isApprover}
      <section class="panel">
        <div class="panel-title"><div><p class="section-kicker">DECISION QUEUE</p><h2>Pending approvals</h2><p>{pending.length} request(s) need review.</p></div><span class="queue-count">{pending.length} pending</span></div>
        {#if pending.length===0}<p class="empty">No pending leave requests.</p>{:else}
          <div class="request-list">
            <HrPagedRows items={pending} pageSize={8} label="Records">{#snippet children(pageRows)}{#each pageRows as r}
              <article class="request">
                <div class="request-top"><div><strong>{r.employeeName}</strong><small>{r.leaveType}</small></div><span class="pill pending">Pending</span></div>
                <p class="date-range">{fmt(r.startDate)} – {fmt(r.endDate)} <b>· {r.days} day(s)</b></p>
                <p class="reason">{r.reason}</p>
                {#if decisionId===r.id}
                  <label>Decision note<textarea bind:value={decisionNote} rows="2" maxlength="500" placeholder="Required for audit trail…"></textarea></label>
                  <div class="decision-actions"><button class="approve" onclick={()=>void decide(r.id,'approved')} disabled={saving}>Approve</button><button class="reject" onclick={()=>void decide(r.id,'rejected')} disabled={saving}>Reject</button><button class="cancel" onclick={()=>{decisionId='';decisionNote='';}}>Cancel</button></div>
                {:else}
                  <button class="review" onclick={()=>{decisionId=r.id;decisionNote='';}}>Review request →</button>
                {/if}
              </article>
            {/each}{/snippet}</HrPagedRows>
          </div>
        {/if}
      </section>
    {/if}

    {#if staff}
    <section class="panel">
      <div class="panel-title"><div><p class="section-kicker">REQUEST HISTORY</p><h2>My requests</h2><p>Your submitted leave applications.</p></div></div>
      {#if ownRequests.length===0}<p class="empty">No leave requests yet.</p>{:else}
        <div class="request-list">
          <HrPagedRows items={ownRequests} pageSize={8} label="Records">{#snippet children(pageRows)}{#each pageRows as r}
            <article class="request compact">
              <div class="request-top"><div><strong>{r.leaveType}</strong><small>{fmt(r.startDate)} – {fmt(r.endDate)} · {r.days} day(s)</small></div><span class="pill" class:pending={r.status==='pending'} class:approved={r.status==='approved'} class:rejected={r.status==='rejected'}>{r.status}</span></div>
              <p class="reason">{r.reason}</p>
              {#if r.decisionNote}<p class="decision-note">HR note: {r.decisionNote}</p>{/if}
              <small class="submitted">Submitted {stamp(r.createdAt)}</small>
            </article>
          {/each}{/snippet}</HrPagedRows>
        </div>
      {/if}
    </section>
    {/if}
  {/if}
</section>

<style>
.leave-page{--ink:#183b2b;--green:#245b40;--muted:#78877e;--line:#e6ece7;display:grid;gap:16px;max-width:980px;margin:0 auto;padding:4px 0 32px;color:var(--ink)}
.page-head{display:flex;justify-content:space-between;align-items:center;gap:16px}.eyebrow,.section-kicker{font-size:9px;letter-spacing:.16em;font-weight:850;color:#89968e;margin:0 0 6px}.page-head h1{font-size:clamp(26px,5vw,34px);letter-spacing:-.045em;margin:0;color:#173b29}.sub{font-size:12px;color:var(--muted);margin:6px 0 0;max-width:560px}.head-tools{display:flex;align-items:center;gap:9px}.role-tag,.queue-count{padding:8px 11px;border:1px solid #dfe9df;border-radius:999px;background:#f5f8f4;color:#45664e;font-size:10px;font-weight:800;white-space:nowrap}.refresh{width:39px;height:39px;border:1px solid var(--line);border-radius:13px;background:#fff;color:var(--green);font-size:21px;cursor:pointer}.refresh:disabled{opacity:.5}
.summary{display:grid;gap:10px}.admin-summary{grid-template-columns:repeat(4,minmax(0,1fr))}.employee-summary{grid-template-columns:repeat(3,minmax(0,1fr))}.metric-card{display:grid;gap:5px;padding:15px 16px;border:1px solid var(--line);border-radius:16px;background:linear-gradient(145deg,#fff,#fbfdfb);min-width:0}.metric-card>span{font-size:10px;font-weight:750;color:#78877e}.metric-card strong{font-size:27px;line-height:1.1;letter-spacing:-.04em;color:#1c3d2b;font-variant-numeric:tabular-nums}.metric-card small{font-size:9px;color:#9aa49c}.metric-pending{background:#fffaf1;border-color:#f0e5ce}.metric-pending strong{color:#96651f}.metric-approved{background:#f4faf4;border-color:#e0ece0}.metric-approved strong{color:#34704a}.metric-rejected{background:#fff7f5;border-color:#f1e2de}.metric-rejected strong{color:#a64b3e}
.panel{padding:20px;border:1px solid var(--line);border-radius:20px;background:#fff;box-shadow:0 7px 24px rgba(28,56,38,.045);min-width:0}.panel-title{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:17px}.panel-title h2{font-size:17px;letter-spacing:-.02em;margin:0;color:#1d3c2b}.panel-title p:not(.section-kicker){font-size:10px;color:var(--muted);margin:5px 0 0}.section-kicker{font-size:8px;color:#8b9b8e;margin-bottom:5px}.section-icon{display:grid;place-items:center;width:34px;height:34px;border-radius:11px;background:#edf5ed;color:#285d3e;font-size:20px}.panel form{display:grid;gap:14px}label{display:grid;gap:7px;font-size:11px;font-weight:750;color:#53665a}input,select,textarea{width:100%;box-sizing:border-box;border:1px solid #dfe7e0;border-radius:12px;padding:12px 13px;background:#fff;color:var(--ink);font:inherit;font-size:13px;min-width:0;outline:none;transition:border-color .15s,box-shadow .15s}input:focus,select:focus,textarea:focus{border-color:#6d9a76;box-shadow:0 0 0 3px rgba(75,128,85,.1)}textarea{resize:vertical;line-height:1.5}.date-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.days-preview{display:flex;align-items:center;gap:11px;padding:12px 14px;border:1px solid #e1ece1;border-radius:13px;background:#f4f8f3}.days-number{display:grid;place-items:center;min-width:38px;height:38px;border-radius:11px;background:#e3eee2;color:#285b3d;font-size:20px;font-weight:850;font-variant-numeric:tabular-nums}.days-preview>span:last-child{display:grid;gap:3px}.days-preview strong{font-size:11px;color:#315a3c}.days-preview small{font-size:9px;color:#819085}.primary{display:flex;justify-content:space-between;align-items:center;border:0;border-radius:12px;padding:13px 16px;background:#245b40;color:#fff;font:inherit;font-size:12px;font-weight:800;cursor:pointer;box-shadow:0 4px 10px rgba(36,91,64,.14)}.primary:disabled{opacity:.55;cursor:wait}.policy-note{font-size:10px;line-height:1.55;color:#89968e;margin:12px 0 0;padding:10px 12px;border-radius:10px;background:#f7f9f6}
.request-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}.request{padding:15px;border:1px solid #e8eee8;border-radius:15px;background:#fcfdfb;min-width:0;transition:border-color .15s,box-shadow .15s}.request:hover{border-color:#d6e3d7;box-shadow:0 5px 15px rgba(30,70,42,.04)}.request-top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}.request-top strong,.request-top small{display:block}.request-top strong{font-size:13px;color:#1d3d2b}.request-top small{margin-top:4px;font-size:10px;color:var(--muted)}.pill{padding:6px 9px;border-radius:99px;background:#eef1ee;color:#66746a;font-size:9px;font-weight:800;text-transform:capitalize;white-space:nowrap}.pill.pending{background:#fff3df;color:#95621e}.pill.approved{background:#e9f4eb;color:#2e7045}.pill.rejected{background:#fff0ed;color:#a43e2e}.date-range{font-size:11px;margin:13px 0 6px;color:#34523d}.date-range b{color:#718075;font-size:10px}.reason{font-size:11px;line-height:1.55;color:#627168;margin:6px 0}.review{width:100%;padding:11px;margin-top:9px;border:1px solid #dce8de;border-radius:11px;background:#eff5ef;color:#285b3f;font:inherit;font-size:11px;font-weight:800;cursor:pointer}.review:hover{background:#e5f0e5}.request label{margin-top:11px}.decision-actions{display:flex;gap:7px;margin-top:10px}.decision-actions button{flex:1;border:0;border-radius:10px;padding:11px 7px;font:inherit;font-size:10px;font-weight:800;cursor:pointer}.decision-actions button:disabled{opacity:.5}.approve{background:#e8f4e9;color:#2c7044}.reject{background:#fff0ed;color:#a43e2e}.cancel{background:#f1f3f1;color:#647168}.decision-note{padding:9px 11px;border-left:2px solid #9dbda3;background:#f4f8f4;font-size:10px;color:#52665a;border-radius:0 8px 8px 0}.submitted{font-size:9px;color:#929d95}.empty{font-size:11px;color:var(--muted);padding:12px 0}.alert{padding:12px 14px;border-radius:12px;font-size:11px;line-height:1.5}.alert.error{background:#fff0ed;color:#a43e2e}.alert.success{background:#edf6ee;color:#2f6946}.loading{font-size:12px;color:var(--muted);padding:20px;border:1px solid var(--line);border-radius:16px;background:#fff}
@media(max-width:760px){.admin-summary{grid-template-columns:repeat(2,minmax(0,1fr))}.request-list{grid-template-columns:1fr}}
@media(max-width:480px){.leave-page{gap:13px}.page-head{align-items:flex-start}.page-head h1{font-size:26px}.head-tools{gap:6px}.role-tag{font-size:9px;padding:7px 9px}.summary{gap:7px}.metric-card{padding:12px}.metric-card strong{font-size:23px}.metric-card>span{font-size:9px}.metric-card small{font-size:8px}.panel{padding:15px;border-radius:17px}.date-grid{gap:8px}.panel-title h2{font-size:16px}}
</style>
