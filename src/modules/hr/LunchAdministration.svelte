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
<section class="admin-page">
  <header><div><p class="eyebrow">SUPER ADMIN · AUDITED CONTROL</p><h1>Lunch Corrections</h1><p>Correct a staff lunch record without erasing its previous values.</p></div><button class="secondary" onclick={load} disabled={loading}>↻ Refresh</button></header>
  {#if error}<p class="message error">{error}</p>{/if}{#if notice}<p class="message">{notice}</p>{/if}
  {#if loading}<div class="panel">Loading lunch records…</div>{:else if authorised}
    <div class="panel"><label>Lunch record<select value={selectedId} onchange={e=>choose(e.currentTarget.value)}><option value="">Select record</option>{#each records as r (r.id)}<option value={r.id}>{r.date} · {r.employeeName} · {r.status==='on_break'?'In progress':'Completed'}</option>{/each}</select></label>
    {#if selected}
      <div class="meta"><span><small>EMPLOYEE</small><b>{selected.employeeName}</b></span><span><small>DATE</small><b>{selected.date}</b></span><span><small>ALLOWANCE</small><b>{selected.allowanceMinutes} min</b></span></div>
      <div class="form-grid"><label>Corrected lunch start<input type="time" bind:value={startTime}/></label><label>Corrected lunch end<input type="time" bind:value={endTime}/><small>Leave blank only if the break is still in progress.</small></label></div>
      <label>Reason for correction *<textarea rows="3" bind:value={reason} placeholder="Example: Staff forgot to press Resume; verified with supervisor."></textarea></label>
      <button class="primary" onclick={saveCorrection} disabled={saving}>{saving?'Saving correction…':'Save audited correction'}</button>
    {:else}<p class="empty">No lunch records found in the latest 250 records.</p>{/if}</div>
    <p class="footnote">Every correction stores the previous timestamps, replacement timestamps, administrator UID, date and reason in an append-only audit record. Corrections do not automatically change payroll attendance or salary calculations.</p>
  {/if}
</section>
<style>
.admin-page{display:grid;gap:14px;color:#26372d}header{display:flex;justify-content:space-between;align-items:center;gap:12px}h1{margin:0;color:#20392a;font-size:23px}header p{margin:5px 0 0;color:#78857c;font-size:12px}.eyebrow{font-size:10px;font-weight:800;letter-spacing:.12em;color:#718078}.panel{background:white;border:1px solid #e4ebe4;border-radius:12px;padding:18px;display:grid;gap:16px}label{display:grid;gap:6px;font-size:12px;font-weight:700;color:#536358}input,select,textarea{width:100%;box-sizing:border-box;border:1px solid #d8e1d9;border-radius:8px;padding:10px;font:inherit;color:#26372d;background:white}label small,.footnote{font-size:11px;color:#7b887e;font-weight:400}.meta{display:flex;gap:28px;flex-wrap:wrap}.meta span{display:grid;gap:4px}.meta small{font-size:9px;color:#7b887e;letter-spacing:.1em}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.primary,.secondary{border:1px solid #cbd8cd;border-radius:8px;padding:10px 14px;background:#fff;color:#315d45;font-weight:700;cursor:pointer}.primary{background:#315d45;color:white;border-color:#315d45;justify-self:start}.primary:disabled,.secondary:disabled{opacity:.5}.message{padding:10px;border-radius:8px;background:#f2f5f1;color:#526357;font-size:12px}.message.error{background:#fff0ed;color:#a43e2e}.empty{color:#7b887e;font-size:12px}.footnote{line-height:1.6}@media(max-width:600px){.form-grid{grid-template-columns:1fr}header{align-items:flex-start}}
</style>
