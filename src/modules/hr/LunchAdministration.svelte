<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { onDestroy } from 'svelte';
  import { collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type LunchRecord = { id:string; staffUid:string; employeeId:string; employeeName:string; date:string; allowanceMinutes:number; lunchStartedAt?:any; lunchEndedAt?:any; status:'on_break'|'completed'; startedBy:string; endedBy?:string };
  let records = $state<LunchRecord[]>([]);
  let selectedId = $state('');
  let startTime = $state('');
  let endTime = $state('');
  let reason = $state('');
  let loading = $state(true);
  let saving = $state(false);
  let authorised = $state(false);
  let error = $state('');
  let notice = $state('');
  const selected = $derived(records.find(r=>r.id===selectedId) ?? null);
  const asDate = (v:any):Date|null => v?.toDate ? v.toDate() : null;
  const toInput = (v:any) => { const d=asDate(v); return d ? `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}` : ''; };
  const localTimestamp = (date:string,time:string) => { const [h,m]=time.split(':').map(Number); const d=new Date(`${date}T00:00:00`); d.setHours(h,m,0,0); return Timestamp.fromDate(d); };
  function choose(id:string) { selectedId=id; const r=records.find(x=>x.id===id); if(r){startTime=toInput(r.lunchStartedAt);endTime=toInput(r.lunchEndedAt);reason='';} }
  async function load() {
    loading=true;error='';
    try {
      if(!db||!auth?.currentUser) throw new Error('Sign in with your Super Admin account.');
      const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
      if(!profile.exists()||profile.data().status!=='active'||profile.data().role!=='super_admin') throw new Error('Only an active Super Admin can access lunch corrections.');
      authorised=true;
      const snap=await getDocs(query(collection(db,'staffLunchSessions'),orderBy('date','desc'),limit(250)));
      records=snap.docs.map(d=>({id:d.id,...d.data()} as LunchRecord));
      if(selectedId&&!records.some(r=>r.id===selectedId)) selectedId='';
      if(!selectedId&&records.length) choose(records[0].id);
    } catch(e) { authorised=false;error=e instanceof Error?e.message:'Unable to load lunch records.'; }
    finally { loading=false; }
  }
  async function saveCorrection() {
    error='';notice='';
    if(!db||!auth?.currentUser||!authorised||!selected||saving) return;
    if(!reason.trim()) { error='Enter a correction reason for the audit trail.';return; }
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)|| (endTime&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime))) { error='Enter valid 24-hour times.';return; }
    if(selected.status==='completed'&&!endTime) { error='A completed lunch record must have an end time.';return; }
    if(endTime&&endTime<startTime) { error='End time cannot be earlier than start time.';return; }
    const uid=auth.currentUser.uid; const newStart=localTimestamp(selected.date,startTime); const newEnd=endTime?localTimestamp(selected.date,endTime):null;
    const correctionRef=doc(collection(db,'staffLunchCorrections'));
    const sessionRef=doc(db,'staffLunchSessions',selected.id);
    saving=true;
    try {
      const batch=writeBatch(db);
      batch.update(sessionRef,{lunchStartedAt:newStart,lunchEndedAt:newEnd,status:newEnd?'completed':'on_break',lastCorrectionId:correctionRef.id,correctedAt:serverTimestamp(),correctedBy:uid});
      batch.set(correctionRef,{sessionId:selected.id,staffUid:selected.staffUid,employeeId:selected.employeeId,employeeName:selected.employeeName,date:selected.date,oldLunchStartedAt:selected.lunchStartedAt??null,oldLunchEndedAt:selected.lunchEndedAt??null,newLunchStartedAt:newStart,newLunchEndedAt:newEnd,reason:reason.trim(),correctedBy:uid,createdAt:serverTimestamp()});
      await batch.commit();
      notice='Lunch timestamps corrected. The previous values and reason were retained in the audit log.';
      reason='';await load();choose(selected.id);
    } catch(e) { error=e instanceof Error?e.message:'Unable to save correction. Check Firestore rules and try again.'; }
    finally { saving=false; }
  }
  let unsubscribe:(()=>void)|undefined;
  if(auth) unsubscribe=observeComponentAuth(auth,()=>void load()); else {loading=false;error='Firebase Authentication is not configured.';}
  onDestroy(()=>unsubscribe?.());
</script>
<section class="lunch-page">
  <header class="page-header">
    <div class="heading-copy">
      <p class="eyebrow">HR OPERATIONS <span> / </span> SUPER ADMIN</p>
      <h1>Lunch administration</h1>
      <p>Review lunch sessions and make traceable timestamp corrections.</p>
    </div>
    <button class="refresh-button" onclick={load} disabled={loading}><span>↻</span> Refresh records</button>
  </header>

  {#if error}<div class="notice error" role="alert"><span>!</span>{error}</div>{/if}
  {#if notice}<div class="notice success" role="status"><span>✓</span>{notice}</div>{/if}

  {#if loading}
    <div class="loading-card"><span class="loader"></span><span>Loading lunch records…</span></div>
  {:else if authorised}
    <div class="summary-grid">
      <article class="summary-card"><span class="summary-icon">▤</span><div><small>RECORDS LOADED</small><strong>{records.length}</strong><span>Latest 250 sessions</span></div></article>
      <article class="summary-card"><span class="summary-icon amber">◷</span><div><small>IN PROGRESS</small><strong>{records.filter(r=>r.status==='on_break').length}</strong><span>Lunch not yet ended</span></div></article>
      <article class="summary-card"><span class="summary-icon green">✓</span><div><small>COMPLETED</small><strong>{records.filter(r=>r.status==='completed').length}</strong><span>Completed sessions</span></div></article>
    </div>

    <div class="workspace">
      <section class="panel record-panel">
        <div class="panel-heading"><div><p class="eyebrow">STEP 1</p><h2>Select a lunch record</h2></div><span class="count-pill">{records.length} records</span></div>
        <label class="field-label" for="lunch-record">Employee and date</label>
        <select id="lunch-record" value={selectedId} onchange={e=>choose(e.currentTarget.value)}>
          <option value="">Select a record</option>
          {#each records as r (r.id)}
            <option value={r.id}>{r.date} · {r.employeeName} · {r.status==='on_break'?'In progress':'Completed'}</option>
          {/each}
        </select>
        {#if selected}
          <div class="selected-record">
            <div class="record-avatar">{selected.employeeName.trim().charAt(0).toUpperCase()}</div>
            <div class="record-identity"><strong>{selected.employeeName}</strong><span>{selected.employeeId || 'Employee ID unavailable'}</span></div>
            <span class:active={selected.status==='on_break'} class="status-pill">{selected.status==='on_break'?'In progress':'Completed'}</span>
          </div>
          <div class="record-details">
            <div><small>SESSION DATE</small><strong>{selected.date}</strong></div>
            <div><small>ALLOWANCE</small><strong>{selected.allowanceMinutes} min</strong></div>
            <div><small>SESSION ID</small><strong class="session-id">{selected.id}</strong></div>
          </div>
          <div class="guidance"><strong>Correction guidance</strong><p>Use verified times from the employee or supervisor. Leave the end time blank only while the lunch break is still active.</p></div>
        {:else}
          <div class="empty-state"><span>▤</span><strong>No lunch records available</strong><p>There are no records in the latest 250 sessions.</p></div>
        {/if}
      </section>

      <section class="panel correction-panel">
        <div class="panel-heading"><div><p class="eyebrow">STEP 2</p><h2>Correct timestamps</h2></div><span class="secure-label">⌑ Audited update</span></div>
        {#if selected}
          <div class="form-grid">
            <label class="form-field">Lunch start time<input type="time" bind:value={startTime}/><small>Corrected start time in 24-hour format.</small></label>
            <label class="form-field">Lunch end time<input type="time" bind:value={endTime}/><small>Leave blank if the break is still in progress.</small></label>
          </div>
          <label class="form-field reason-field">Reason for correction <span class="required">*</span><textarea rows="4" bind:value={reason} placeholder="Explain why this timestamp needs correction…"></textarea><small>This reason is saved with the audit record.</small></label>
          <div class="form-footer"><p>Previous values are retained. This action does not erase the original record.</p><button class="save-button" onclick={saveCorrection} disabled={saving}>{saving?'Saving…':'Save audited correction'} <span>→</span></button></div>
        {:else}
          <div class="empty-editor"><span>◷</span><strong>Select a lunch record first</strong><p>The correction form will appear here once a record is selected.</p></div>
        {/if}
      </section>
    </div>

    <div class="audit-note"><span class="audit-icon">⌑</span><div><strong>Audit and payroll integrity</strong><p>Each correction records the previous timestamps, replacement timestamps, administrator UID, date and reason in a separate audit entry. Lunch corrections do not automatically change payroll attendance or salary calculations.</p></div></div>
  {/if}
</section>
<style>
.lunch-page{display:grid;gap:18px;color:#26372d;max-width:1200px;margin:0 auto}
.page-header{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:2px 0 4px}
.heading-copy h1{margin:0;color:#20392a;font-size:25px;font-weight:750;letter-spacing:-.035em}
.heading-copy>p:last-child{margin:6px 0 0;color:#78857c;font-size:13px}
.eyebrow{margin:0 0 7px;color:#748278;font-size:10px;font-weight:800;letter-spacing:.13em}
.eyebrow span{color:#b4beb6;padding:0 4px}
.refresh-button{display:inline-flex;align-items:center;gap:8px;border:1px solid #dce6dd;border-radius:9px;padding:10px 14px;background:#fff;color:#315d45;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap}
.refresh-button span{font-size:17px}.refresh-button:disabled{opacity:.55}
.notice{display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border-radius:10px;font-size:12px;line-height:1.5}
.notice>span{font-weight:900}.notice.error{background:#fff1ee;color:#a43e2e;border:1px solid #f3d7d1}.notice.success{background:#edf6ef;color:#2d6943;border:1px solid #d8eadc}
.loading-card{min-height:150px;border:1px solid #e5ece5;border-radius:14px;background:#fff;display:flex;align-items:center;justify-content:center;gap:12px;color:#738177;font-size:13px}
.loader{width:17px;height:17px;border:2px solid #dce7de;border-top-color:#315d45;border-radius:50%;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
.summary-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.summary-card{display:flex;align-items:center;gap:13px;background:#fff;border:1px solid #e5ece5;border-radius:12px;padding:15px 16px;min-width:0}
.summary-icon{width:38px;height:38px;display:grid;place-items:center;border-radius:10px;background:#eef3ef;color:#315d45;font-size:19px;flex-shrink:0}
.summary-icon.amber{background:#fbf3e6;color:#a9772d}.summary-icon.green{background:#eaf5ed;color:#438257}
.summary-card>div{display:grid;gap:3px;min-width:0}.summary-card small{font-size:9px;letter-spacing:.1em;font-weight:800;color:#819087}.summary-card strong{font-size:23px;line-height:1.1;color:#243a2c}.summary-card>div>span{font-size:10px;color:#87938a}
.workspace{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:14px;align-items:start}
.panel{background:#fff;border:1px solid #e4ebe4;border-radius:13px;padding:18px;display:grid;gap:15px;min-width:0}
.panel-heading{display:flex;align-items:center;justify-content:space-between;gap:10px}.panel-heading .eyebrow{margin-bottom:4px}.panel-heading h2{font-size:15px;margin:0;color:#263b2e;font-weight:750}
.count-pill,.secure-label{border-radius:20px;padding:6px 9px;background:#f0f4f0;color:#627267;font-size:10px;font-weight:700;white-space:nowrap}.secure-label{background:#edf5ef;color:#39714c}
.field-label,.form-field{display:grid;gap:7px;font-size:11px;font-weight:750;color:#536358}
select,input,textarea{width:100%;box-sizing:border-box;border:1px solid #d9e2da;border-radius:9px;padding:11px 12px;font:inherit;font-size:12px;color:#26372d;background:#fff;outline:none;transition:border-color .15s,box-shadow .15s}
select:focus,input:focus,textarea:focus{border-color:#6b9676;box-shadow:0 0 0 3px #eaf2ec}
.selected-record{display:flex;align-items:center;gap:10px;padding:12px;background:#f7faf7;border:1px solid #e9efea;border-radius:10px;min-width:0}
.record-avatar{width:36px;height:36px;display:grid;place-items:center;border-radius:50%;background:#e5efe7;color:#315d45;font-size:14px;font-weight:800;flex-shrink:0}
.record-identity{display:grid;gap:3px;min-width:0;flex:1}.record-identity strong{font-size:12px;color:#2d4033}.record-identity span{font-size:10px;color:#849087}
.status-pill{border-radius:20px;padding:5px 8px;background:#edf4ee;color:#497354;font-size:9px;font-weight:800;white-space:nowrap}.status-pill.active{background:#fff4df;color:#956b27}
.record-details{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.record-details>div{display:grid;gap:5px;padding:10px;border:1px solid #edf1ed;border-radius:9px;min-width:0}.record-details small{font-size:9px;color:#849087;letter-spacing:.08em;font-weight:800}.record-details strong{font-size:12px;color:#34483a}.record-details .session-id{font-size:10px;overflow-wrap:anywhere}
.guidance{padding:11px 12px;background:#f4f7f4;border-radius:9px}.guidance strong{font-size:11px;color:#405847}.guidance p{font-size:10px;color:#748177;line-height:1.55;margin:5px 0 0}
.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.form-field small{font-size:10px;color:#87938a;font-weight:400;line-height:1.4}.reason-field{margin-top:1px}.required{color:#b64a38}
.form-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:4px}.form-footer p{font-size:10px;line-height:1.5;color:#849087;max-width:230px;margin:0}
.save-button{border:1px solid #315d45;border-radius:9px;padding:11px 14px;background:#315d45;color:white;font-size:11px;font-weight:750;cursor:pointer;white-space:nowrap}.save-button:disabled{opacity:.55}.save-button span{padding-left:8px}
.empty-state,.empty-editor{display:grid;justify-items:center;text-align:center;padding:25px 12px;color:#7c897f}.empty-state>span,.empty-editor>span{font-size:25px;color:#9aaa9d}.empty-state strong,.empty-editor strong{font-size:12px;color:#536358;margin-top:8px}.empty-state p,.empty-editor p{font-size:10px;margin:5px 0 0}
.audit-note{display:flex;gap:12px;padding:14px 16px;border:1px solid #e2ebe3;border-radius:11px;background:#f8faf8}.audit-icon{width:32px;height:32px;display:grid;place-items:center;border-radius:9px;background:#e9f1ea;color:#456c50;font-size:18px;flex-shrink:0}.audit-note strong{font-size:11px;color:#405847}.audit-note p{font-size:10px;color:#758278;line-height:1.6;margin:4px 0 0}
@media(max-width:760px){.workspace{grid-template-columns:1fr}.summary-grid{gap:8px}.summary-card{padding:12px 10px;gap:8px}.summary-icon{width:32px;height:32px}.summary-card strong{font-size:20px}}
@media(max-width:520px){.page-header{align-items:flex-start;flex-direction:column}.refresh-button{align-self:flex-start}.summary-grid{grid-template-columns:1fr}.summary-card{padding:12px 14px}.summary-card>div{grid-template-columns:1fr auto;align-items:center;column-gap:10px}.summary-card small{grid-column:1}.summary-card strong{grid-column:2;grid-row:1/3;font-size:24px}.summary-card>div>span{grid-column:1}.form-grid{grid-template-columns:1fr}.form-footer{align-items:stretch;flex-direction:column}.form-footer p{max-width:none}.save-button{width:100%}}
</style>
