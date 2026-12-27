<script lang="ts">
  import HrPagedRows from "./HrPagedRows.svelte";
  import "./HrVisualWorkspace.css";
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
  import { getFunctions, httpsCallable } from 'firebase/functions';
  import { auth, db } from '../../services/firebase/client';

  type Employee = { id:string; name:string; employeeCode?:string; joiningDate?:string; status?:string };
  type Schedule = { id:string; recordType:'employeeSchedule'; employeeId:string; employeeName:string; shiftName:string; startTime:string; endTime:string; weeklyOffDays:number[]; effectiveFrom:string; notes:string; lastAuditId:string; updatedAt?:any; updatedBy?:string };
  type Audit = { id:string; recordType:string; employeeId:string; employeeName:string; action:string; reason:string; scheduleSnapshot:Record<string,unknown>; createdAt?:any; createdBy?:string };
  const days = [{n:0,label:'Sunday'},{n:1,label:'Monday'},{n:2,label:'Tuesday'},{n:3,label:'Wednesday'},{n:4,label:'Thursday'},{n:5,label:'Friday'},{n:6,label:'Saturday'}];
  let uid=$state(''); let role=$state(''); let employees=$state<Employee[]>([]); let schedules=$state<Schedule[]>([]); let audits=$state<Audit[]>([]);
  let selectedEmployee=$state(''); let shiftName=$state(''); let startTime=$state('09:00'); let endTime=$state('18:00'); let weeklyOffDays=$state<number[]>([]); let effectiveFrom=$state(new Date().toISOString().slice(0,10)); let notes=$state(''); let reason=$state(''); let loading=$state(true); let saving=$state(false); let error=$state(''); let notice=$state('');
  const selectedSchedule=$derived(schedules.find(s=>s.employeeId===selectedEmployee)??null);
  const unassignedEmployees=$derived(Math.max(0,employees.length-schedules.length));
  const auditedChanges=$derived(audits.length);
  function toggleDay(n:number){weeklyOffDays=weeklyOffDays.includes(n)?weeklyOffDays.filter(v=>v!==n):[...weeklyOffDays,n].sort((a,b)=>a-b);}
  function dateLabel(v:string){if(!v)return '—';const [y,m,d]=v.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString('en-IN');}
  async function load(){if(!db||!auth?.currentUser){loading=false;error='Sign in to continue.';return;}loading=true;error='';try{uid=auth.currentUser.uid;const profile=await getDoc(doc(db,'users',uid));if(!profile.exists()||profile.data().status!=='active'||!['super_admin','owner','hr'].includes(String(profile.data().role)))throw new Error('Only HR, Owner and Super Admin can manage employee schedules.');role=String(profile.data().role);const snap=await getDocs(query(collection(db,'hrRecords'),where('recordType','in',['employee','employeeSchedule','employeeScheduleAudit'])));const rows=snap.docs.map(d=>({id:d.id,...d.data()} as any));employees=rows.filter(r=>r.recordType==='employee').map(r=>({id:r.id,name:String(r.name??''),employeeCode:String(r.employeeCode??''),joiningDate:String(r.joiningDate??''),status:String(r.status??'active')})).sort((a,b)=>a.name.localeCompare(b.name));schedules=rows.filter(r=>r.recordType==='employeeSchedule') as Schedule[];audits=rows.filter(r=>r.recordType==='employeeScheduleAudit') as Audit[];if(!selectedEmployee)selectedEmployee=employees.find(e=>e.status==='active')?.id??employees[0]?.id??'';loadDraft();}catch(e){error=e instanceof Error?e.message:'Unable to load schedules.';}finally{loading=false;}}
  function loadDraft(){const s=schedules.find(x=>x.employeeId===selectedEmployee);if(s){shiftName=s.shiftName;startTime=s.startTime;endTime=s.endTime;weeklyOffDays=[...s.weeklyOffDays];effectiveFrom=s.effectiveFrom;notes=s.notes??'';reason='';}else{shiftName='';startTime='09:00';endTime='18:00';weeklyOffDays=[];effectiveFrom=employees.find(e=>e.id===selectedEmployee)?.joiningDate||new Date().toISOString().slice(0,10);notes='';reason='';}}
  async function save(){
    if(!db||!uid||saving)return;
    const employee=employees.find(e=>e.id===selectedEmployee);
    if(!employee){error='Select an employee.';return;}
    if(!shiftName.trim()||shiftName.trim().length>60){error='Enter a shift name (maximum 60 characters).';return;}
    if(!/^([01]\\d|2[0-3]):[0-5]\\d$/.test(startTime)||!/^([01]\\d|2[0-3]):[0-5]\\d$/.test(endTime)||startTime===endTime){error='Enter valid start and end times. Overnight shifts are not supported in this release.';return;}
    if(!effectiveFrom){error='Choose an effective date.';return;}
    if(reason.trim().length<8){error='Enter a change reason of at least 8 characters.';return;}
    if(weeklyOffDays.length>6){error='A schedule must have at least one working day.';return;}
    saving=true;error='';notice='';
    try{
      const functions=getFunctions(undefined,'asia-south1');
      const saveSchedule=httpsCallable(functions,'saveEmployeeSchedule');
      const result=await saveSchedule({
        employeeId:employee.id,
        shiftName:shiftName.trim(),
        startTime,
        endTime,
        weeklyOffDays:[...weeklyOffDays].sort((a,b)=>a-b),
        effectiveFrom,
        notes:notes.trim(),
        reason:reason.trim()
      });
      const data=result.data as {action?:string};
      notice=`Schedule ${data.action==='updated'?'updated':'created'} for ${employee.name}. Historical change evidence was recorded.`;
      reason='';
      await load();
    }catch(e){error=e instanceof Error?e.message:'Unable to save schedule.';}
    finally{saving=false;}
  }
  if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
  $effect(()=>{selectedEmployee; if(!loading)loadDraft();});
</script>
<section class="schedules hr-visual">
  <header class="page-head"><div><p class="eyebrow">PEOPLE OPERATIONS <span>•</span> HR CONFIGURATION</p><h1>Shift schedules</h1><p>Assign employee shifts and weekly offs with a clear, auditable change history.</p></div><button class="refresh" onclick={load} disabled={loading} aria-label="Refresh schedules">↻ <span>Refresh</span></button></header>
  {#if error}<p class="message error">{error}</p>{/if}{#if notice}<p class="message">{notice}</p>{/if}
  {#if loading}<article>Loading employee schedules…</article>{:else if !employees.length}<article>No employee records found. Add employees in HR & Payroll first.</article>{:else}
    <section class="metrics" aria-label="Shift schedule overview">
      <article class="metric"><span class="metric-icon">♙</span><div><strong>{employees.length}</strong><span>Total employees</span></div></article>
      <article class="metric"><span class="metric-icon green">✓</span><div><strong>{schedules.length}</strong><span>Schedules assigned</span></div></article>
      <article class="metric"><span class="metric-icon amber">◷</span><div><strong>{unassignedEmployees}</strong><span>Awaiting schedule</span></div></article>
      <article class="metric"><span class="metric-icon violet">↺</span><div><strong>{auditedChanges}</strong><span>Recorded changes</span></div></article>
    </section>
    <div class="layout"><article class="editor"><h2>Schedule configuration</h2><label>Employee<select bind:value={selectedEmployee}><option value="">Select employee</option>{#each employees as e}<option value={e.id}>{e.name} · {e.employeeCode||e.id}</option>{/each}</select></label>
      {#if selectedEmployee}<p class="status">{selectedSchedule?'Existing schedule · changes are audited':'No schedule assigned yet'}</p>{/if}
      <label>Shift name<input bind:value={shiftName} maxlength="60" placeholder="e.g. Store opening shift"/></label>
      <div class="times"><label>Start time<input type="time" bind:value={startTime}/></label><label>End time<input type="time" bind:value={endTime}/></label></div>
      <p class="field-label">Weekly off days</p><div class="days">{#each days as day}<label class="day"><input type="checkbox" checked={weeklyOffDays.includes(day.n)} onchange={()=>toggleDay(day.n)}/>{day.label}</label>{/each}</div>
      <label>Effective from<input type="date" bind:value={effectiveFrom}/></label>
      <label>Notes (optional)<textarea rows="2" bind:value={notes} maxlength="500" placeholder="Location, rotation details or manager instructions"></textarea></label>
      <label>Reason for this change *<textarea rows="2" bind:value={reason} maxlength="500" placeholder="Minimum 8 characters; retained in schedule history"></textarea></label>
      <button class="primary" onclick={save} disabled={saving||!selectedEmployee}>{saving?'Saving…':selectedSchedule?'Save audited changes':'Assign schedule'}</button>
      <p class="muted">This release records the schedule but does not automatically mark weekly offs, change attendance, or calculate salary from shift hours.</p>
    </article>
    <article class="list"><h2>Current schedules</h2>{#if !schedules.length}<p class="muted">No employee schedules configured yet.</p>{:else}<HrPagedRows items={schedules} pageSize={8} label="Records">{#snippet children(pageRows)}{#each pageRows as s}<button class:chosen={selectedEmployee===s.employeeId} class="schedule" onclick={()=>selectedEmployee=s.employeeId}><strong>{s.employeeName}</strong><span>{s.shiftName} · {s.startTime}–{s.endTime}</span><small>Weekly off: {s.weeklyOffDays.map(n=>days[n].label).join(', ')||'Not set'} · Effective {dateLabel(s.effectiveFrom)}</small></button>{/each}{/snippet}</HrPagedRows>{/if}
      <h2 class="historyTitle">Recent change history</h2>{#if !audits.length}<p class="muted">No schedule changes recorded.</p>{:else}<HrPagedRows items={[...audits].sort((a,b)=>String(b.id).localeCompare(String(a.id))).slice(0,30)} pageSize={8} label="Records">{#snippet children(pageRows)}{#each pageRows as a}<div class="audit"><strong>{a.employeeName} · {a.action}</strong><p>{a.reason}</p><small>{a.createdBy} · {a.id}</small></div>{/each}{/snippet}</HrPagedRows>{/if}</article></div>
  {/if}
</section>
<style>
.schedules{--ink:#1d3929;--green:#245b40;--muted:#78877e;--line:#e5ece6;display:grid;gap:15px;max-width:1050px;margin:0 auto;padding:4px 0 32px;color:var(--ink)}
.page-head{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:4px 1px 7px}.eyebrow{font-size:9px;letter-spacing:.15em;font-weight:850;color:#89968e;margin:0 0 6px}.eyebrow span{color:#b7c4b9;padding:0 3px}h1{margin:0;color:#173b2b;font-size:clamp(24px,5vw,32px);letter-spacing:-.04em}.page-head p:not(.eyebrow){font-size:12px;color:var(--muted);margin:6px 0 0;line-height:1.5}.refresh{border:1px solid var(--line);border-radius:11px;padding:10px 13px;background:#fff;color:var(--green);font:inherit;font-size:11px;font-weight:750;white-space:nowrap}.refresh:disabled{opacity:.5}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.metric{display:flex;align-items:center;gap:11px;min-width:0;padding:14px;border:1px solid var(--line);border-radius:15px;background:linear-gradient(145deg,#fff,#fbfdfb)}.metric-icon{display:grid;place-items:center;width:36px;height:36px;flex:0 0 36px;border-radius:12px;background:#edf3fa;color:#4b7098;font-size:17px}.metric-icon.green{background:#edf5ee;color:#286044}.metric-icon.amber{background:#f7f2e8;color:#95783f}.metric-icon.violet{background:#f2eff8;color:#76619a}.metric div{display:grid;gap:3px;min-width:0}.metric strong{font-size:21px;line-height:1.1;letter-spacing:-.04em}.metric div span{font-size:10px;color:var(--muted);white-space:nowrap}
.layout{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(300px,.92fr);gap:14px;align-items:start}.editor,.list{background:#fff;border:1px solid var(--line);border-radius:17px;padding:18px;box-shadow:0 5px 18px rgba(28,56,38,.035)}h2{margin:0 0 15px;color:#20392a;font-size:16px;letter-spacing:-.02em}.editor label{display:grid;gap:6px;font-size:11px;font-weight:750;color:#53665a;margin:12px 0}.editor input,.editor select,.editor textarea{width:100%;box-sizing:border-box;min-width:0;border:1px solid #dfe7e0;border-radius:10px;padding:10px 11px;background:#fff;color:var(--ink);font:inherit;font-size:12px}.editor textarea{resize:vertical}.editor input:focus,.editor select:focus,.editor textarea:focus,.refresh:focus-visible,.primary:focus-visible,.schedule:focus-visible{outline:2px solid #8eb79a;outline-offset:2px}.times{display:grid;grid-template-columns:1fr 1fr;gap:11px}.field-label{font-size:11px;font-weight:750;margin:14px 0 7px;color:#53665a}.days{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.editor .day{display:flex;align-items:center;gap:8px;margin:0;padding:9px 10px;border:1px solid #edf1ed;border-radius:10px;background:#fafcf9;font-size:11px;font-weight:650}.day input{width:15px;height:15px;margin:0;accent-color:#245b40}.status{font-size:10px;color:#2f6a3e;background:#eef5ee;padding:9px 10px;border-radius:9px;margin:0 0 11px}.primary{width:100%;background:#245b40;color:#fff;border:0;border-radius:11px;padding:12px;font:inherit;font-size:11px;font-weight:800;margin-top:8px;cursor:pointer}.primary:disabled{opacity:.55}.muted,small{font-size:11px;color:var(--muted);line-height:1.5}.editor>.muted{margin:12px 0 0;padding:10px;border-radius:9px;background:#f7f9f6}
.schedule{display:grid;text-align:left;width:100%;gap:5px;margin:8px 0;padding:11px 12px;border:1px solid #e8eee8;border-radius:12px;background:#fff;cursor:pointer}.schedule:hover{border-color:#cbdccd;background:#fbfdfb}.schedule strong{font-size:12px;color:#20392a}.schedule span{font-size:11px;color:#425548}.schedule small{font-weight:450}.chosen{border-color:#477b55;background:#f2f7f2;box-shadow:inset 3px 0 #477b55}.historyTitle{margin-top:24px;padding-top:17px;border-top:1px solid #edf1ed}.audit{padding:11px 0;border-bottom:1px solid #edf1ed}.audit:last-child{border:0}.audit strong{font-size:11px;color:#314b39}.audit p{font-size:11px;color:#69776e;margin:5px 0;line-height:1.45}.audit small{overflow-wrap:anywhere;font-size:9px}
.message{padding:11px 13px;background:#edf6ed;border-radius:10px;font-size:11px;color:#2f6946}.error{background:#fff0ef;color:#9a322b}
@media(max-width:760px){.layout{grid-template-columns:1fr}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.page-head{align-items:flex-start}.refresh span{display:none}.editor,.list{padding:14px}.metric{padding:11px;gap:8px}.metric-icon{width:32px;height:32px;flex-basis:32px}.metric strong{font-size:19px}.metric div span{font-size:9px}.times{gap:8px}}
</style>
