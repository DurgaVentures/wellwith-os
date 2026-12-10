<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { auth, db } from '../../services/firebase/client';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';
  import { addDoc, collection, doc, getDoc, getDocs, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';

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
      const approver = ['super_admin','owner','hr'].includes(profile.data().role);
      const link=await getDoc(doc(db,'staffAttendanceProfiles',uid));
      if(link.exists()&&link.data().status==='active'){
        staff={uid,employeeId:String(link.data().employeeId),name:String(link.data().employeeName??'Staff')};
      }else{
        staff=null;
      }
      if(!staff&&!approver)throw new Error('Your login is not linked to an active employee record. Ask HR to link it.');
      const ref=collection(db,'hrRecords');
      const snap=approver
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
    if(!reason.trim()||reason.trim().length<8){error='Please enter a reason of at least 8 characters.';return;}
    if(startDate<today()){error='Leave requests cannot start in the past. Contact HR for a correction.';return;}
    saving=true;
    try{
      await addDoc(collection(db,'hrRecords'),{
        recordType:'leaveRequest',staffUid:staff.uid,employeeId:staff.employeeId,employeeName:staff.name,
        leaveType,startDate,endDate,days,reason:reason.trim(),status:'pending',
        createdBy:staff.uid,createdAt:serverTimestamp()
      });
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
      await updateDoc(doc(db,'hrRecords',id),{status,decisionNote:decisionNote.trim(),decidedBy:auth.currentUser.uid,decidedAt:serverTimestamp(),updatedAt:serverTimestamp()});
      decisionId='';decisionNote='';notice=status==='approved'?'Leave request approved.':'Leave request rejected.';await load();
    }catch(e){error=e instanceof Error?e.message:'Unable to update leave request.';}
    finally{saving=false;}
  }

  if(auth)observeComponentAuth(auth,()=>{void load();});else{loading=false;error='Firebase Authentication is not configured.';}
</script>

<section class="leave-page">
  <header class="page-head">
    <div><p class="eyebrow">WELLWITH TEAM</p><h1>Leave management</h1><p class="sub">Request time off and track HR decisions.</p></div>
    <button class="refresh" onclick={load} disabled={loading} aria-label="Refresh">↻</button>
  </header>
  {#if error}<div class="alert error" role="alert">{error}</div>{/if}
  {#if notice}<div class="alert success" role="status">{notice}</div>{/if}
  {#if loading}
    <div class="panel loading">Loading your leave information…</div>
  {:else}
    {#if staff}
    <div class="summary">
      <div><strong>{ownRequests.length}</strong><span>My requests</span></div>
      <div><strong>{ownRequests.filter(r=>r.status==='pending').length}</strong><span>Awaiting decision</span></div>
      <div><strong>{history.length}</strong><span>Decided</span></div>
    </div>
    <section class="panel">
      <div class="panel-title"><div><h2>Apply for leave</h2><p>Submit a request for HR review.</p></div></div>
      <form onsubmit={(e)=>{e.preventDefault();void submitRequest();}}>
        <label>Leave type<select bind:value={leaveType}>{#each leaveTypes as t}<option value={t}>{t}</option>{/each}</select></label>
        <div class="date-grid">
          <label>From<input type="date" bind:value={startDate} min={today()}/></label>
          <label>To<input type="date" bind:value={endDate} min={startDate}/></label>
        </div>
        <div class="days-preview"><strong>{days}</strong><span>{days===1?'calendar day':'calendar days'} requested</span></div>
        <label>Reason<textarea bind:value={reason} rows="3" maxlength="500" placeholder="Briefly explain why you need leave…"></textarea></label>
        <button class="primary" type="submit" disabled={saving||days<1}>{saving?'Submitting…':'Submit leave request'} <span>→</span></button>
      </form>
      <p class="policy-note">Leave balances and paid/unpaid treatment are confirmed by HR. Submitting a request does not automatically approve leave.</p>
    </section>

    {/if}

    {#if isApprover}
      <section class="panel">
        <div class="panel-title"><div><h2>Pending approvals</h2><p>{pending.length} request(s) need review.</p></div></div>
        {#if pending.length===0}<p class="empty">No pending leave requests.</p>{:else}
          <div class="request-list">
            {#each pending as r}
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
            {/each}
          </div>
        {/if}
      </section>
    {/if}

    {#if staff}
    <section class="panel">
      <div class="panel-title"><div><h2>My requests</h2><p>Your submitted leave applications.</p></div></div>
      {#if ownRequests.length===0}<p class="empty">No leave requests yet.</p>{:else}
        <div class="request-list">
          {#each ownRequests as r}
            <article class="request compact">
              <div class="request-top"><div><strong>{r.leaveType}</strong><small>{fmt(r.startDate)} – {fmt(r.endDate)} · {r.days} day(s)</small></div><span class="pill" class:pending={r.status==='pending'} class:approved={r.status==='approved'} class:rejected={r.status==='rejected'}>{r.status}</span></div>
              <p class="reason">{r.reason}</p>
              {#if r.decisionNote}<p class="decision-note">HR note: {r.decisionNote}</p>{/if}
              <small class="submitted">Submitted {stamp(r.createdAt)}</small>
            </article>
          {/each}
        </div>
      {/if}
    </section>
    {/if}
    {/if}
    {#if isApprover && !staff}
      <p class="policy-note">You can review and approve team leave requests. Link your login to an employee record if you also need to submit personal leave requests.</p>
    {/if}
  {/if}
</section>

<style>
.leave-page{--ink:#183b2b;--green:#245b40;--muted:#78877e;--line:#e6ece7;display:grid;gap:16px;max-width:760px;margin:0 auto;padding:4px 0 30px;color:var(--ink)}
.page-head{display:flex;justify-content:space-between;align-items:center}.eyebrow{font-size:9px;letter-spacing:.16em;font-weight:850;color:#89968e;margin:0 0 5px}.page-head h1{font-size:clamp(25px,6vw,32px);letter-spacing:-.04em;margin:0}.sub{font-size:12px;color:var(--muted);margin:5px 0 0}.refresh{width:38px;height:38px;border:1px solid var(--line);border-radius:13px;background:#fff;color:var(--green);font-size:21px}.summary{display:grid;grid-template-columns:repeat(3,1fr);gap:9px}.summary>div{display:grid;gap:3px;padding:13px;border:1px solid var(--line);border-radius:15px;background:#fff}.summary strong{font-size:22px}.summary span{font-size:10px;color:var(--muted)}.panel{padding:18px;border:1px solid var(--line);border-radius:19px;background:#fff;box-shadow:0 5px 18px rgba(28,56,38,.035)}.panel-title{display:flex;justify-content:space-between;align-items:center;margin-bottom:15px}.panel-title h2{font-size:16px;margin:0}.panel-title p{font-size:10px;color:var(--muted);margin:4px 0 0}.panel form{display:grid;gap:13px}label{display:grid;gap:6px;font-size:11px;font-weight:750;color:#53665a}input,select,textarea{width:100%;box-sizing:border-box;border:1px solid #dfe7e0;border-radius:11px;padding:11px 12px;background:#fff;color:var(--ink);font:inherit;font-size:13px;min-width:0}textarea{resize:vertical;line-height:1.45}.date-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.days-preview{display:flex;align-items:center;gap:9px;padding:10px 12px;border-radius:11px;background:#f1f6f1}.days-preview strong{font-size:20px}.days-preview span{font-size:11px;color:var(--muted)}.primary{display:flex;justify-content:space-between;align-items:center;border:0;border-radius:12px;padding:13px 15px;background:#245b40;color:#fff;font:inherit;font-size:12px;font-weight:800}.primary:disabled{opacity:.55}.policy-note{font-size:10px;line-height:1.5;color:#89968e;margin:12px 0 0}.request-list{display:grid;gap:10px}.request{padding:13px;border:1px solid #e8eee8;border-radius:14px;background:#fcfdfb}.request-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.request-top strong,.request-top small{display:block}.request-top strong{font-size:13px}.request-top small{margin-top:4px;font-size:10px;color:var(--muted)}.pill{padding:5px 8px;border-radius:99px;background:#eef1ee;color:#66746a;font-size:9px;font-weight:800;text-transform:capitalize;white-space:nowrap}.pill.pending{background:#fff3df;color:#95621e}.pill.approved{background:#e9f4eb;color:#2e7045}.pill.rejected{background:#fff0ed;color:#a43e2e}.date-range{font-size:11px;margin:12px 0 5px}.reason{font-size:11px;line-height:1.5;color:#627168;margin:5px 0}.review{width:100%;padding:10px;margin-top:8px;border:1px solid #dce8de;border-radius:10px;background:#eff5ef;color:#285b3f;font:inherit;font-size:11px;font-weight:800}.request label{margin-top:10px}.decision-actions{display:flex;gap:7px;margin-top:9px}.decision-actions button{flex:1;border:0;border-radius:9px;padding:10px 6px;font:inherit;font-size:10px;font-weight:800}.approve{background:#e8f4e9;color:#2c7044}.reject{background:#fff0ed;color:#a43e2e}.cancel{background:#f1f3f1;color:#647168}.decision-note{padding:8px 10px;border-left:2px solid #9dbda3;background:#f4f8f4;font-size:10px;color:#52665a}.submitted{font-size:9px;color:#929d95}.empty{font-size:11px;color:var(--muted);padding:10px 0}.alert{padding:11px 13px;border-radius:12px;font-size:11px;line-height:1.45}.alert.error{background:#fff0ed;color:#a43e2e}.alert.success{background:#edf6ee;color:#2f6946}.loading{font-size:12px;color:var(--muted)}
@media(max-width:420px){.panel{padding:15px}.summary>div{padding:11px}.date-grid{gap:8px}}
</style>
