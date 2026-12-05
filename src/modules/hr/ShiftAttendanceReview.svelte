<script lang="ts">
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
<section class="review">
  <header><div><p class="eyebrow">FINANCE & PEOPLE · READ-ONLY REVIEW</p><h1>Shift-aware Attendance Review</h1><p>Compare recorded attendance with assigned shift schedules. No attendance or payroll records are changed.</p></div><button onclick={load} disabled={loading}>↻ Refresh</button></header>
  {#if error}<p class="message error">{error}</p>{/if}
  <div class="toolbar"><label>Attendance month<input type="month" bind:value={month}/></label><span>{monthRows.length} attendance records · {exceptionRows.length} records with review flags</span></div>
  {#if loading}<article>Loading attendance and schedules…</article>{:else}
    <div class="metrics"><article><small>RECORDED ATTENDANCE</small><strong>{monthRows.length}</strong></article><article><small>REVIEW FLAGS</small><strong>{exceptionRows.length}</strong></article><article><small>NO APPLICABLE SCHEDULE</small><strong>{noSchedule}</strong></article></div>
    <article class="integrity"><div class="integrity-head"><h2>Schedule history integrity</h2><strong>{scheduleIntegrity.length} issues</strong></div>{#if !scheduleIntegrity.length}<p class="clear">No structural issues detected in the loaded schedule audit records.</p>{:else}{#each scheduleIntegrity as issue}<div class="integrity-item"><b>{issue.employeeName} · {issue.issue}</b><p>{issue.detail}</p></div>{/each}{/if}<p class="footnote">This is a diagnostic check, not an automatic repair. Resolve discrepancies through an authorized, audited schedule correction.</p></article>
    {#if !monthRows.length}<article class="empty">No attendance records found for this month. Missing records are not automatically classified as absences.</article>{:else}
      <article class="table-wrap"><h2>Attendance comparison</h2><div class="scroll"><table><thead><tr><th>Date</th><th>Employee</th><th>Status</th><th>Assigned shift</th><th>Scheduled</th><th>Actual check-in</th><th>Actual check-out</th><th>Review findings</th></tr></thead><tbody>{#each reviewRows as r (r.id)}<tr><td>{r.date}</td><td><b>{r.employeeName}</b><small>{r.employeeCode}</small></td><td>{r.status}</td><td>{r.shift}</td><td>{r.scheduled}</td><td>{r.checkIn||'—'}</td><td>{r.checkOut||'—'}</td><td>{#if r.findings.length}{#each r.findings as f}<span class="flag">{f}</span>{/each}{:else}<span class="clear">No variance detected</span>{/if}</td></tr>{/each}</tbody></table></div></article>
    {/if}
    <p class="footnote">Review only: this module does not create absences, apply grace periods, calculate overtime, edit attendance, or change payroll. Historical comparisons use recorded schedule-change snapshots and their effective dates. If a historical schedule snapshot is unavailable, the date is flagged rather than guessed. Earlier dates are flagged as having no applicable schedule.</p>
  {/if}
</section>
<style>
.review{display:grid;gap:14px;color:#26372d}header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}h1{margin:0;color:#20392a;font-size:23px}h2{font-size:16px;margin:0 0 12px}.eyebrow{font-size:10px;font-weight:800;letter-spacing:.12em;color:#718078}header p{font-size:12px;color:#78857c}.toolbar{display:flex;justify-content:space-between;align-items:end;gap:12px;padding:14px;background:#fff;border:1px solid #e4ebe4;border-radius:10px}.toolbar label{display:grid;gap:5px;font-size:12px;font-weight:700}.toolbar span,.footnote,small{font-size:11px;color:#78857c}.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.integrity{display:grid;gap:10px}.integrity-head{display:flex;justify-content:space-between;align-items:center;gap:10px}.integrity-head h2{margin:0}.integrity-head strong{font-size:12px;color:#92551f}.integrity-item{padding:9px 10px;background:#fff4e8;border-radius:7px;color:#70451f}.integrity-item p{font-size:11px;margin:4px 0 0}.integrity .clear{margin:0}.metrics article,article{background:#fff;border:1px solid #e4ebe4;border-radius:10px;padding:14px}.metrics strong{display:block;font-size:25px;color:#20392a;margin-top:5px}.metrics small{font-weight:800;letter-spacing:.08em}.table-wrap{padding:16px}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;min-width:950px;font-size:12px}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #edf0ed;vertical-align:top}th{color:#657268;font-size:10px;text-transform:uppercase;letter-spacing:.05em}td small{display:block;margin-top:3px}.flag{display:block;background:#fff4e8;color:#92551f;padding:4px 7px;border-radius:5px;margin:2px 0;white-space:nowrap}.clear{color:#34734a}.message{padding:10px;background:#f2f5f1;border-radius:8px;font-size:12px}.error{background:#fff0ed;color:#a43e2e}.empty{color:#78857c}.footnote{line-height:1.6}@media(max-width:650px){header,.toolbar{flex-direction:column;align-items:stretch}.metrics{grid-template-columns:1fr}}
</style>
