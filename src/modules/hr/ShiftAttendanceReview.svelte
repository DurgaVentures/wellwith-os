<script lang="ts">
  import HrPagedRows from "./HrPagedRows.svelte";
  import "./HrVisualWorkspace.css";
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type Row = { id:string; recordType:string; employeeId:string; employeeName:string; employeeCode?:string; date:string; status:string; checkIn?:string; checkOut?:string };
  type Employee = { id:string; name:string; employeeCode?:string; status?:string };
  type Schedule = { id:string; employeeId:string; employeeName?:string; shiftName:string; startTime:string; endTime:string; weeklyOffDays:number[]; effectiveFrom:string; notes?:string; lastAuditId?:string; auditOrder:number };
  type ScheduleAudit = { id:string; employeeId:string; employeeName?:string; action:string; nextSnapshot?:{shiftName?:string;startTime?:string;endTime?:string;weeklyOffDays?:number[];effectiveFrom?:string;notes?:string}; previousSnapshot?:{shiftName?:string;startTime?:string;endTime?:string;weeklyOffDays?:number[];effectiveFrom?:string;notes?:string}|null; createdAt?:any }; 
  type Review = { id:string; employeeName:string; employeeCode:string; date:string; status:string; shift:string; scheduled:string; checkIn:string; checkOut:string; findings:string[] };
  const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
  const monthNow=()=>today().slice(0,7);
  const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  let month=$state(monthNow()); let uid=$state(''); let loading=$state(true); let error=$state(''); let employees=$state<Employee[]>([]); let attendance=$state<Row[]>([]); let schedules=$state<Schedule[]>([]); let scheduleAudits=$state<ScheduleAudit[]>([]);
  const monthRows=$derived(attendance.filter(a=>a.date?.startsWith(month)).sort((a,b)=>a.date.localeCompare(b.date)||a.employeeName.localeCompare(b.employeeName)));
  const reviewRows=$derived.by(()=>monthRows.map(a=>{
    const employee=employees.find(e=>e.id===a.employeeId); const schedule=applicableSchedule(a.employeeId,a.date);
    const findings:string[]=[]; let shift='No applicable schedule'; let scheduled='—';
    if(!schedule||a.date<schedule.effectiveFrom){findings.push('Schedule unavailable for this date');}
    else {
      shift=schedule.shiftName; scheduled=`${schedule.startTime}–${schedule.endTime}`;
      const weekday=new Date(`${a.date}T12:00:00`).getDay();
      if(schedule.weeklyOffDays?.includes(weekday)) findings.push('Attendance recorded on scheduled weekly off');
      if(a.status==='Present'||a.status==='Half day'){
        if(a.checkIn&&/^\d{2}:\d{2}$/.test(a.checkIn)&&a.checkIn>schedule.startTime) findings.push(`Late check-in by ${duration(timeDiff(schedule.startTime,a.checkIn))}`);
        if(a.checkOut&&/^\d{2}:\d{2}$/.test(a.checkOut)&&a.checkOut<schedule.endTime) findings.push(`Early check-out by ${duration(timeDiff(a.checkOut,schedule.endTime))}`);
        if(!a.checkIn) findings.push('Check-in missing'); if(!a.checkOut) findings.push('Check-out missing');
      }
    }
    return {id:a.id,employeeName:a.employeeName||employee?.name||'Unknown employee',employeeCode:a.employeeCode||employee?.employeeCode||'',date:a.date,status:a.status,shift,scheduled,checkIn:a.checkIn||'',checkOut:a.checkOut||'',findings};
  }));
  const exceptionRows=$derived(reviewRows.filter(r=>r.findings.length));
  const noSchedule=$derived(reviewRows.filter(r=>r.findings.includes('Schedule unavailable for this date')).length);
  const scheduleIntegrity=$derived.by(()=>{
    const findings:{employeeId:string;employeeName:string;issue:string;detail:string}[]=[];
    const employeeName=(id:string)=>employees.find(e=>e.id===id)?.name||schedules.find(x=>x.employeeId===id)?.employeeName||scheduleAudits.find(x=>x.employeeId===id)?.employeeName||id;
    const byEmployeeDate=new Map<string,ScheduleAudit[]>();
    for(const audit of scheduleAudits){
      const snapshot=audit.nextSnapshot;
      if(!snapshot||typeof snapshot.effectiveFrom!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(snapshot.effectiveFrom)){
        findings.push({employeeId:audit.employeeId,employeeName:employeeName(audit.employeeId),issue:'Incomplete schedule snapshot',detail:`Audit ${audit.id} has no valid next schedule snapshot or effective date.`});
        continue;
      }
      const key=`${audit.employeeId}::${snapshot.effectiveFrom}`;
      byEmployeeDate.set(key,[...(byEmployeeDate.get(key)||[]),audit]);
    }
    for(const [key,items] of byEmployeeDate){
      if(items.length<2)continue;
      const signatures=new Set(items.map(a=>JSON.stringify(a.nextSnapshot)));
      if(signatures.size>1){const employeeId=key.split('::')[0];findings.push({employeeId,employeeName:employeeName(employeeId),issue:'Conflicting effective-date entries',detail:`${items.length} audit snapshots have the same effective date (${key.split('::')[1]}) but different shift details.`});}
    }
    for(const current of schedules){
      const linked=scheduleAudits.find(a=>a.id===current.lastAuditId&&a.employeeId===current.employeeId&&a.nextSnapshot);
      if(!linked)findings.push({employeeId:current.employeeId,employeeName:current.employeeName||employeeName(current.employeeId),issue:'Current schedule audit link missing',detail:`Current schedule ${current.id} does not link to a matching schedule audit snapshot.`});
      else if(JSON.stringify(linked.nextSnapshot)!==JSON.stringify({shiftName:current.shiftName,startTime:current.startTime,endTime:current.endTime,weeklyOffDays:current.weeklyOffDays,effectiveFrom:current.effectiveFrom,notes:current.notes??''}))findings.push({employeeId:current.employeeId,employeeName:current.employeeName||employeeName(current.employeeId),issue:'Current schedule differs from linked audit',detail:'The current schedule fields do not match the snapshot referenced by lastAuditId.'});
    }
    return findings;
  });
  function applicableSchedule(employeeId:string,date:string):Schedule|undefined{
    const versions:Schedule[]=[];
    for(const audit of scheduleAudits){
      if(audit.employeeId!==employeeId||!audit.nextSnapshot)continue;
      const v=audit.nextSnapshot;
      if(typeof v.effectiveFrom==='string'&&typeof v.shiftName==='string'&&typeof v.startTime==='string'&&typeof v.endTime==='string') versions.push({id:audit.id,employeeId,shiftName:v.shiftName,startTime:v.startTime,endTime:v.endTime,weeklyOffDays:Array.isArray(v.weeklyOffDays)?v.weeklyOffDays:[],effectiveFrom:v.effectiveFrom,auditOrder:timestampOrder(audit.createdAt)});
    }
    const current=schedules.find(x=>x.employeeId===employeeId);
    if(current)versions.push({...current,auditOrder:Number.MAX_SAFE_INTEGER});
    return versions.filter(v=>v.effectiveFrom<=date).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom)||b.auditOrder-a.auditOrder)[0];
  }
  function timestampOrder(v:any):number{if(typeof v?.toMillis==='function')return v.toMillis();if(typeof v?.seconds==='number')return v.seconds*1000;return 0;}
  function minutes(v:string){const [h,m]=v.split(':').map(Number);return h*60+m;}
  function timeDiff(a:string,b:string){return Math.max(0,minutes(b)-minutes(a));}
  function duration(n:number){return `${Math.floor(n/60)}h ${n%60}m`;}
  async function load(){if(!db||!auth?.currentUser){loading=false;error='Sign in to continue.';return;}loading=true;error='';try{uid=auth.currentUser.uid;const p=await getDoc(doc(db,'users',uid));if(!p.exists()||p.data().status!=='active'||!['super_admin','owner','hr'].includes(String(p.data().role)))throw new Error('Only active HR, Owner or Super Admin accounts can review shift attendance.');const [e,a,s,h]=await Promise.all([getDocs(query(collection(db,'hrRecords'),where('recordType','==','employee'))),getDocs(query(collection(db,'hrRecords'),where('recordType','==','attendance'))),getDocs(query(collection(db,'hrRecords'),where('recordType','==','employeeSchedule'))),getDocs(query(collection(db,'hrRecords'),where('recordType','==','employeeScheduleAudit')))]);employees=e.docs.map(d=>({id:d.id,...d.data()} as Employee));attendance=a.docs.map(d=>({id:d.id,...d.data()} as Row));schedules=s.docs.map(d=>({id:d.id,...d.data()} as Schedule));scheduleAudits=h.docs.map(d=>({id:d.id,...d.data()} as ScheduleAudit));}catch(e){error=e instanceof Error?e.message:'Unable to load shift attendance review.';}finally{loading=false;}}
  if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>
<section class="review hr-visual">
  <header class="page-header"><div><p class="eyebrow">HR CONTROL / ATTENDANCE ASSURANCE</p><h1>Shift-aware attendance review</h1><p>Compare recorded attendance with the shift schedule effective on each date. This is a read-only review.</p></div><button class="refresh" onclick={load} disabled={loading}>↻ Refresh data</button></header>
  {#if error}<div class="message error" role="alert">{error}</div>{/if}
  <div class="toolbar"><label>Review month<input type="month" bind:value={month}/></label><span>{monthRows.length} records in selected period</span></div>
  {#if loading}
    <div class="loading">Loading attendance and schedule history…</div>
  {:else}
    <div class="metrics">
      <article class="metric"><span class="metric-icon">▤</span><div><small>ATTENDANCE RECORDS</small><strong>{monthRows.length}</strong><p>Selected month</p></div></article>
      <article class="metric"><span class="metric-icon amber">!</span><div><small>REVIEW FLAGS</small><strong>{exceptionRows.length}</strong><p>Records with variances</p></div></article>
      <article class="metric"><span class="metric-icon red">◷</span><div><small>NO APPLICABLE SHIFT</small><strong>{noSchedule}</strong><p>Schedule not found for date</p></div></article>
    </div>
    <section class="panel">
      <div class="panel-head"><div><p class="eyebrow">DATA QUALITY</p><h2>Schedule history integrity</h2></div><span class="count">{scheduleIntegrity.length} issues</span></div>
      {#if !scheduleIntegrity.length}
        <div class="clear-state"><span>✓</span><div><strong>No structural issues detected</strong><p>Loaded current schedules and audit snapshots passed the available consistency checks.</p></div></div>
      {:else}
        <div class="integrity-list"><HrPagedRows items={scheduleIntegrity} pageSize={8} label="Records">{#snippet children(pageRows)}{#each pageRows as issue}<div class="integrity-item"><div><strong>{issue.employeeName}</strong><span>{issue.issue}</span></div><p>{issue.detail}</p></div>{/each}{/snippet}</HrPagedRows></div>
      {/if}
      <p class="footnote">Diagnostic only. Resolve discrepancies through an authorized, audited schedule correction; this review does not repair schedule records.</p>
    </section>
    <section class="panel table-panel">
      <div class="panel-head"><div><p class="eyebrow">MONTHLY COMPARISON</p><h2>Attendance against assigned shift</h2></div><span class="count">{reviewRows.length} rows</span></div>
      {#if !monthRows.length}
        <div class="empty-state"><strong>No attendance records for this month</strong><p>Missing records are not automatically classified as absences.</p></div>
      {:else}
        <HrPagedRows items={reviewRows} pageSize={8} label="Records">{#snippet children(pageRows)}<div class="table-scroll"><table><thead><tr><th>Date / employee</th><th>Attendance</th><th>Assigned shift</th><th>Scheduled hours</th><th>Actual punches</th><th>Review result</th></tr></thead><tbody>
          {#each pageRows as r (r.id)}
            <tr><td data-label="Date / employee"><strong>{r.date}</strong><span class="employee">{r.employeeName}</span>{#if r.employeeCode}<small>{r.employeeCode}</small>{/if}</td><td data-label="Attendance"><span class="status">{r.status}</span></td><td data-label="Assigned shift">{r.shift}</td><td data-label="Scheduled hours">{r.scheduled}</td><td data-label="Actual punches"><span class="punch">{r.checkIn||'—'}</span><span class="punch">{r.checkOut||'—'}</span></td><td data-label="Review result">{#if r.findings.length}<div class="flags">{#each r.findings as finding}<span class="flag">{finding}</span>{/each}</div>{:else}<span class="clear">No variance detected</span>{/if}</td></tr>
          {/each}
        </tbody></table></div>{/snippet}</HrPagedRows>
      {/if}
    </section>
    <div class="audit-note"><span>i</span><div><strong>Interpretation and limits</strong><p>Historical comparisons use recorded schedule-change snapshots and effective dates. When historical schedule evidence is unavailable, the date is flagged rather than guessed. This module does not create absences, apply grace periods, calculate overtime, edit attendance, or change payroll.</p></div></div>
  {/if}
</section>
<style>
.review{display:grid;gap:15px;max-width:1250px;margin:0 auto;color:#293b30}.page-header{display:flex;justify-content:space-between;align-items:center;gap:16px}.page-header h1{margin:0;color:#20392a;font-size:25px;font-weight:760;letter-spacing:-.035em}.page-header>div>p:last-child{margin:6px 0 0;color:#7b887f;font-size:12px;line-height:1.5}.eyebrow{margin:0 0 6px;color:#78877c;font-size:10px;font-weight:800;letter-spacing:.13em}.refresh{border:1px solid #dce6dd;border-radius:9px;padding:10px 14px;background:white;color:#315d45;font-size:12px;font-weight:750;cursor:pointer;white-space:nowrap}.refresh:disabled{opacity:.55}.message{padding:11px 13px;border-radius:9px;font-size:12px}.error{background:#fff0ed;color:#a23f31;border:1px solid #f1d6d0}.toolbar{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:13px 15px;background:#fff;border:1px solid #e4ebe4;border-radius:11px}.toolbar label{display:flex;align-items:center;gap:12px;font-size:12px;font-weight:750;color:#536358}.toolbar span{font-size:11px;color:#7f8b82}input{border:1px solid #d9e2da;border-radius:8px;padding:9px 11px;background:white;color:#293b30;font:inherit;font-size:12px}.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:11px}.metric{display:flex;align-items:center;gap:12px;padding:15px;background:#fff;border:1px solid #e5ece5;border-radius:11px}.metric-icon{width:38px;height:38px;display:grid;place-items:center;flex-shrink:0;border-radius:10px;background:#edf3ee;color:#3e6749;font-size:18px}.metric-icon.amber{background:#fbf3e6;color:#a87932}.metric-icon.red{background:#fff0ed;color:#b45443}.metric>div{display:grid;gap:3px}.metric small{font-size:9px;letter-spacing:.08em;color:#839087;font-weight:850}.metric strong{font-size:24px;line-height:1.1;color:#263c2e}.metric p{font-size:10px;color:#89948c;margin:0}.panel{display:grid;gap:13px;padding:17px;background:white;border:1px solid #e4ebe4;border-radius:12px}.panel-head{display:flex;justify-content:space-between;align-items:center;gap:12px}.panel-head h2{margin:0;color:#293d30;font-size:16px;font-weight:750}.panel-head .eyebrow{margin-bottom:4px}.count{padding:6px 9px;border-radius:20px;background:#f0f4f0;color:#637267;font-size:10px;font-weight:750;white-space:nowrap}.clear-state{display:flex;align-items:center;gap:11px;padding:13px;border-radius:9px;background:#f1f7f2}.clear-state>span{width:31px;height:31px;display:grid;place-items:center;border-radius:50%;background:#dceee0;color:#3b784b}.clear-state strong{font-size:12px;color:#3c6546}.clear-state p,.integrity-item p{margin:4px 0 0;font-size:10px;color:#7a887d;line-height:1.5}.integrity-list{display:grid;gap:8px}.integrity-item{padding:10px 12px;border-radius:8px;background:#fff6eb;border:1px solid #f3e7d5}.integrity-item>div{display:flex;flex-wrap:wrap;gap:7px;align-items:center}.integrity-item strong{font-size:11px;color:#634a2d}.integrity-item span{font-size:10px;color:#986a31;font-weight:750}.footnote{margin:0;font-size:10px;line-height:1.6;color:#839087}.table-panel{padding:0;overflow:hidden}.table-panel>.panel-head{padding:16px 17px 0}.table-scroll{overflow:auto}table{width:100%;min-width:980px;border-collapse:collapse;font-size:11px}th,td{text-align:left;padding:11px 10px;border-bottom:1px solid #edf1ed;vertical-align:top}th{background:#f8faf8;color:#738076;font-size:9px;letter-spacing:.08em;font-weight:850;text-transform:uppercase;white-space:nowrap}td>strong,td .employee{display:block;color:#34483a}td small{display:block;margin-top:3px;color:#8a958d;font-size:9px}.status{display:inline-flex;padding:5px 7px;border-radius:6px;background:#f0f4f0;color:#52665a;font-size:10px}.punch{display:block;color:#52665a;font-variant-numeric:tabular-nums}.flags{display:grid;gap:4px}.flag{display:inline-block;width:max-content;max-width:260px;padding:5px 7px;border-radius:5px;background:#fff4e8;color:#92551f;font-size:9px;line-height:1.4}.clear{color:#34734a;font-size:10px}.empty-state{padding:24px;text-align:center}.empty-state strong{font-size:12px;color:#4b5d50}.empty-state p{font-size:10px;color:#849087}.audit-note{display:flex;gap:11px;padding:13px 15px;border:1px solid #e2ebe3;border-radius:10px;background:#f8faf8}.audit-note>span{width:30px;height:30px;display:grid;place-items:center;border-radius:8px;background:#e9f1ea;color:#456c50;font-size:15px;flex-shrink:0}.audit-note strong{font-size:11px;color:#405847}.audit-note p{font-size:10px;color:#758278;line-height:1.6;margin:4px 0 0}.loading{padding:28px;text-align:center;border:1px solid #e4ebe4;border-radius:11px;background:#fff;color:#78857c;font-size:12px}
@media(max-width:760px){.metrics{grid-template-columns:1fr}.page-header{align-items:flex-start}.toolbar{align-items:flex-start;flex-direction:column}.toolbar label{align-items:flex-start;flex-direction:column}}
@media(max-width:520px){.page-header{flex-direction:column}.page-header h1{font-size:22px}.refresh{width:100%}}
</style>
