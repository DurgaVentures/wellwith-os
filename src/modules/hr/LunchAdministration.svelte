<script lang="ts">
 import { onDestroy } from 'svelte';
 import { observeComponentAuth } from '../../services/firebase/componentAuth';
 import { collection,doc,getDocFromServer,getDocsFromServer,query,where } from 'firebase/firestore';
 import { httpsCallable } from 'firebase/functions';
 import { auth,db,functions } from '../../services/firebase/client';
 import { indiaAttendanceDate } from './attendanceDate';
 import './HrVisualWorkspace.css';
 type Employee={id:string;name:string;code:string};
 type Effective={status:string;checkIn:string|null;checkOut:string|null;remarks:string};
 type Review={action:'review';employeeId:string;date:string;expected:string;employeeName:string;employeeCode:string;auditSummary:{attendanceCount:number|null;lunchLastCorrectionId:string|null};rawPunch:{checkIn:string|null;checkOut:string|null;status:string}|null;effectiveAttendance:Effective|null;punchSupported:boolean;actualLunch:{startTime:string|null;endTime:string|null;status:string;allowanceMinutes:number}|null;lunchSupported:boolean;defaultAllowanceMinutes:number|null;historicalEntry?:boolean;canCreateAttendance?:boolean;canEnterHistoricalLunch?:boolean;historicalLunch?:{startTime:string;endTime:string;source:string}|null};
 type Change={action:'saveAdminAttendanceCorrection'|'saveHistoricalAttendanceEntry';employeeId:string;date:string;requestId:string;expected:string;attendance:{status:string;checkIn:string;checkOut:string;remarks:string}|null;lunch:{startTime:string;endTime:string}|null;reason:string};
 let {historicalEntryEnabled=false}:{historicalEntryEnabled?:boolean}=$props();
 let historicalMode=$state(false);
 const statuses=['Present','Half day','Paid leave','Unpaid leave','Absent','Weekly off','Holiday'];
 let employees=$state<Employee[]>([]),selected=$state(''),date=$state(indiaAttendanceDate()),search=$state('');
 let review=$state<Review|null>(null),showEdit=$state(false),status=$state('Present'),checkIn=$state(''),checkOut=$state(''),remarks=$state(''),lunchStart=$state(''),lunchEnd=$state(''),reason=$state('');
 let uid=$state(''),authorized=$state(false),loading=$state(true),busy=$state(false),error=$state(''),notice=$state(''),pending=$state<Change|null>(null),recoveryBlocked=$state(false);
 let generation=0;
 const key=(user:string)=>'wellwith:admin-attendance-correction:v1:'+user;
 const current=(user:string,seq:number)=>auth?.currentUser?.uid===user&&seq===generation;
 const options=$derived(employees.filter(e=>e.id===selected||(e.name+' '+e.code).toLowerCase().includes(search.trim().toLowerCase())));
 const changeAttendance=$derived(Boolean(review?.canCreateAttendance||review?.punchSupported&&review.effectiveAttendance&&(status!==review.effectiveAttendance.status||checkIn!==(review.effectiveAttendance.checkIn??'')||checkOut!==(review.effectiveAttendance.checkOut??'')||remarks!==review.effectiveAttendance.remarks)));
 const changeLunch=$derived(Boolean(review?.historicalEntry?review.canEnterHistoricalLunch&&(lunchStart!==(review.historicalLunch?.startTime??'')||lunchEnd!==(review.historicalLunch?.endTime??'')):review?.lunchSupported&&review.actualLunch&&(lunchStart!==(review.actualLunch.startTime??'')||lunchEnd!==(review.actualLunch.endTime??''))));
 const toMins=(v:string)=>{const [h,m]=v.split(':').map(Number);return h*60+m;};
 const duration=(start:string|null|undefined,end:string|null|undefined)=>start&&end&&end>=start?String(toMins(end)-toMins(start))+' min':'—';
 const shown=(v:string|null|undefined)=>v===null?'Review required':v||'—';
 const resetReview=()=>{review=null;showEdit=false;reason='';error='';notice='';};
 function recover(user:string){
  pending=null;recoveryBlocked=false;
  try{const raw=sessionStorage.getItem(key(user));if(raw){const saved=JSON.parse(raw);if(!['saveAdminAttendanceCorrection','saveHistoricalAttendanceEntry'].includes(saved.action)||typeof saved.employeeId!=='string'||typeof saved.date!=='string'||typeof saved.requestId!=='string'||typeof saved.expected!=='string'||typeof saved.reason!=='string')throw Error('Invalid saved correction');pending=saved;selected=saved.employeeId;date=saved.date;historicalMode=saved.action==='saveHistoricalAttendanceEntry';}}
  catch{recoveryBlocked=true;}
 }
 async function load(){
  const seq=++generation,user=auth?.currentUser?.uid??'';
  authorized=false;loading=true;busy=false;uid=user;employees=[];selected='';error='';notice='';review=null;showEdit=false;reason='';pending=null;recoveryBlocked=false;
  if(!db||!user){loading=false;error='Sign in with Super Admin.';return;}
  try{
   const profile=await getDocFromServer(doc(db,'users',user));
   if(!current(user,seq))return;
   if(!profile.exists()||profile.data().status!=='active'||profile.data().role!=='super_admin')throw Error('Only active Super Admin can use this page.');
   const rows=await getDocsFromServer(query(collection(db,'hrRecords'),where('recordType','==','employee')));
   if(!current(user,seq))return;
   employees=rows.docs.map(d=>({id:d.id,name:String(d.data().name??''),code:String(d.data().employeeCode??'')})).filter(e=>e.name).sort((a,b)=>a.name.localeCompare(b.name));
   authorized=true;recover(user);
  }catch(e){if(current(user,seq))error=e instanceof Error?e.message:'Unable to load staff.';}
  finally{if(current(user,seq))loading=false;}
 }
 async function reviewDay(){
  if(!functions||!authorized||!selected||!date||pending||recoveryBlocked||busy)return;
  const user=uid,seq=generation,employeeId=selected,workDate=date;
  busy=true;resetReview();
  try{
   const useHistorical=historicalEntryEnabled&&historicalMode;
   const r=await httpsCallable<{action:string;employeeId:string;date:string},Review>(functions,'manageHrRecords')({action:useHistorical?'reviewHistoricalAttendanceEntry':'reviewAdminAttendanceCorrection',employeeId,date:workDate});
   if(!current(user,seq)||selected!==employeeId||date!==workDate||useHistorical&&!historicalEntryEnabled)return;
   if(r.data.action!=='review'||r.data.employeeId!==employeeId||r.data.date!==workDate||! /^[a-f0-9]{64}$/.test(r.data.expected))throw Error('Unexpected review response.');
   review=r.data;
   status=r.data.effectiveAttendance?.status??'Present';checkIn=r.data.effectiveAttendance?.checkIn??'';checkOut=r.data.effectiveAttendance?.checkOut??'';remarks=r.data.effectiveAttendance?.remarks??'';
   lunchStart=r.data.historicalLunch?.startTime??r.data.actualLunch?.startTime??'';lunchEnd=r.data.historicalLunch?.endTime??r.data.actualLunch?.endTime??'';
  }catch(e){if(current(user,seq))error=e instanceof Error?e.message:'Unable to load attendance.';}
  finally{if(current(user,seq))busy=false;}
 }
 async function commit(){
  if(!functions||!authorized||busy||recoveryBlocked||!historicalEntryEnabled&&(review?.historicalEntry||pending?.action==='saveHistoricalAttendanceEntry'))return;
  const user=uid,seq=generation;
  if(!pending){
   if(!review||(!changeAttendance&&!changeLunch)||reason.trim().length<8)return;
   const request:Change={action:review.historicalEntry?'saveHistoricalAttendanceEntry':'saveAdminAttendanceCorrection',employeeId:review.employeeId,date:review.date,expected:review.expected,requestId:crypto.randomUUID(),attendance:changeAttendance?{status,checkIn,checkOut,remarks}:null,lunch:changeLunch?{startTime:lunchStart,endTime:lunchEnd}:null,reason:reason.trim()};
   try{const raw=JSON.stringify(request);sessionStorage.setItem(key(user),raw);if(sessionStorage.getItem(key(user))!==raw)throw Error('Unable to recover request');pending=request;}
   catch{recoveryBlocked=true;error='Cannot securely save this correction for retry. No request was sent.';return;}
  }
  const request=pending;if(!request)return;
  busy=true;error='';notice='';
  try{
   const serialized=JSON.stringify(request);
   if(sessionStorage.getItem(key(user))!==serialized)throw Error('Saved request changed. Review before continuing.');
   const r=await httpsCallable<Change,{action:string;requestId:string;replayed:boolean;attendanceAuditId:string|null;lunchAuditId:string|null}>(functions,'manageHrRecords')(request);
   if(!current(user,seq))return;
   if(r.data.action!=='corrected'||r.data.requestId!==request.requestId||(!r.data.attendanceAuditId&&!r.data.lunchAuditId))throw Error('Saved result could not be confirmed. Retry same correction.');
   // Acknowledged result stays acknowledged even if local cleanup fails.
   notice='Correction saved and audited. Original device punch and GPS are unchanged.';
   if(sessionStorage.getItem(key(user))!==serialized)throw Error('Correction saved; the local retry record differs. Do not make a duplicate change.');
   sessionStorage.removeItem(key(user));pending=null;review=null;showEdit=false;reason='';
  }catch(e){
   if(current(user,seq)){
    const err=e as {message?:string;details?:{notApplied?:boolean}};
    if(err.details?.notApplied===true&&sessionStorage.getItem(key(user))===JSON.stringify(request)){
     sessionStorage.removeItem(key(user));pending=null;review=null;showEdit=false;
    }
    error=err.message??'Unable to confirm saved result. Retry same request.';
   }
  }finally{if(current(user,seq))busy=false;}
 }
 $effect(()=>{if(!historicalEntryEnabled){historicalMode=false;if(review?.historicalEntry){review=null;showEdit=false;reason='';}}});
 let unsubscribe:(()=>void)|undefined;
 if(auth)unsubscribe=observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is unavailable.';}
 onDestroy(()=>{generation++;unsubscribe?.();});
</script>
<section class="attendance-admin">
 <header><div><p class="kicker">HR OPERATIONS / SUPER ADMIN</p><h1>Staff attendance</h1><p class="muted">Review and correct one employee's workday. Authorised historical entry uses the original date.</p></div><button class="secondary" onclick={load} disabled={busy||loading}>↻ Refresh</button></header>
 {#if error}<div class="message bad" role="alert">{error}</div>{/if}
 {#if notice}<div class="message good" role="status">{notice}</div>{/if}
 {#if loading}<p role="status">Loading staff…</p>{:else if authorized}
  {#if pending}<article class="panel"><b>Saved correction awaiting confirmation</b><p class="muted">{pending.date}. Retry the exact request; no new correction will be created.</p><button class="primary" onclick={commit} disabled={busy||recoveryBlocked||pending.action==='saveHistoricalAttendanceEntry'&&!historicalEntryEnabled}>{busy?'Confirming…':'Confirm saved correction'}</button></article>{:else if recoveryBlocked}<p class="message bad">Saved correction requires review. Do not submit another edit in this tab.</p>{:else}
  <article class="panel chooser"><div class="filters"><label>Find staff<input type="search" bind:value={search} placeholder="Name or employee code" disabled={busy}/></label><label>Employee<select aria-label="Employee" bind:value={selected} onchange={resetReview} disabled={busy}><option value="">Select employee</option>{#each options as e (e.id)}<option value={e.id}>{e.name} · {e.code}</option>{/each}</select></label><label>Date<input type="date" bind:value={date} max={indiaAttendanceDate()} onchange={resetReview} disabled={busy}/></label><button class="primary" onclick={reviewDay} disabled={!selected||!date||busy||historicalMode&&date>=indiaAttendanceDate()}>{busy?'Checking…':'View attendance'}</button></div>{#if historicalEntryEnabled}<label class="historical-mode"><input type="checkbox" bind:checked={historicalMode} onchange={resetReview} disabled={busy}/> Enter missing historical attendance or lunch (past India workday only)</label>{/if}</article>
  {#if review}
  <article class="panel"><div class="row"><div><h2>{review.employeeName}</h2><p class="muted">{review.employeeCode} · {review.date} · India time</p></div><span class="badge">Open for review</span></div>
   <div class="summary"><div><small>Effective in</small><strong>{shown(review.effectiveAttendance?.checkIn)}</strong></div><div><small>Effective out</small><strong>{shown(review.effectiveAttendance?.checkOut)}</strong></div><div><small>Actual lunch</small><strong>{duration(review.historicalLunch?.startTime??review.actualLunch?.startTime,review.historicalLunch?.endTime??review.actualLunch?.endTime)}</strong></div><div><small>Attendance</small><strong>{review.effectiveAttendance?.status??'No record'}</strong></div></div>
   <details><summary>Original and effective records</summary><div class="detail-grid"><p><b>Device punch:</b> {shown(review.rawPunch?.checkIn)} → {shown(review.rawPunch?.checkOut)}<br/><small>Original GPS and action state are not edited.</small></p><p><b>Recorded lunch:</b> {shown(review.historicalLunch?.startTime??review.actualLunch?.startTime)} → {shown(review.historicalLunch?.endTime??review.actualLunch?.endTime)}<br/><small>Allowance at session: {review.actualLunch?.allowanceMinutes??'—'} min</small></p><p><b>Current default allowance:</b> {review.defaultAllowanceMinutes??'—'} min<br/><small>Manage future allowance in HR &amp; Payroll → Employees.</small>{#if !showEdit}<br/><button class="secondary" onclick={()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'hr'}}))}>Open HR &amp; Payroll</button>{/if}</p><p><b>Audit:</b> {review.auditSummary.attendanceCount??'Needs review'} punch/status correction(s)<br/><small>{review.auditSummary.lunchLastCorrectionId?'Lunch has an audited correction':'No lunch correction recorded'}</small></p></div></details>
   {#if !review.punchSupported&&!review.lunchSupported&&!review.canCreateAttendance&&!review.canEnterHistoricalLunch}<p class="message bad">No supported existing records to correct. Missing, duplicate or overnight punches need manual HR review.</p>{:else if !showEdit}<button class="primary" onclick={()=>showEdit=true}>{review.historicalEntry?'Enter historical record':'Edit attendance'}</button>{/if}
  </article>
  {#if showEdit}<article class="panel edit"><h2>{review.historicalEntry?'Audited original-date entry':'Audited correction'}</h2><p class="muted">Only enter verified times. Attendance status affects future reviewed payroll; no salary is recalculated here.</p>
    {#if review.punchSupported||review.canCreateAttendance}<div class="form-grid"><label>Status<select aria-label="Status" bind:value={status}>{#each statuses as value}<option>{value}</option>{/each}</select></label><label>Remarks<input bind:value={remarks} maxlength="500"/></label><label>Check-in<input type="time" bind:value={checkIn}/></label><label>Check-out<input type="time" bind:value={checkOut}/></label></div>{:else}<p class="muted">Punch correction unavailable for this record.</p>{/if}
    {#if review.historicalEntry?review.canEnterHistoricalLunch:review.lunchSupported}<div class="form-grid"><label>Lunch start<input type="time" bind:value={lunchStart}/></label><label>Lunch end<input type="time" bind:value={lunchEnd}/></label></div><p class="muted">Actual break: {duration(lunchStart,lunchEnd)} · {review.historicalEntry?'Historical effective record only; no GPS or live punch will be created.':'Stored allowance unchanged.'}</p>{:else}<p class="muted">No supported lunch record to amend.</p>{/if}
    <label>Reason for correction<textarea rows="2" bind:value={reason} maxlength="500" placeholder="Explain the verified correction (min. 8 characters)"></textarea></label><div class="actions"><button class="secondary" onclick={()=>showEdit=false} disabled={busy}>Cancel</button><button class="primary" onclick={commit} disabled={busy||reason.trim().length<8||(!changeAttendance&&!changeLunch)}>Save audited correction</button></div>
  </article>{/if}
  {/if}
  {/if}
 {/if}
</section>
<style>
.attendance-admin{max-width:1080px;margin:0 auto;display:grid;gap:12px;color:#243b2e}
header,.row{display:flex;justify-content:space-between;align-items:center;gap:10px;min-width:0}header>div,.row>div{min-width:0}.kicker{font-size:10px;font-weight:800;letter-spacing:.08em;color:#597064;margin:0 0 4px}h1{font-size:25px;letter-spacing:-.03em;margin:0}h2{font-size:17px;margin:0}.muted{font-size:12px;color:#5c7063;margin:4px 0;line-height:1.5}
.panel{background:#fff;border:1px solid #dae5dd;border-radius:12px;padding:12px;min-width:0;display:grid;gap:12px}.filters,.form-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;align-items:end}.form-grid{grid-template-columns:repeat(2,minmax(0,1fr))}label{display:grid;gap:4px;min-width:0;font-size:12px;font-weight:700}input,select,textarea{width:100%;min-width:0;box-sizing:border-box;min-height:44px;padding:9px;border:1px solid #c8d9ce;border-radius:8px;background:white;color:inherit;font:inherit}button{min-height:44px;padding:9px 12px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;white-space:normal}button:disabled{opacity:.55;cursor:not-allowed}.primary{background:#235b3c;color:white;border:1px solid #235b3c}.secondary{background:white;color:#235b3c;border:1px solid #c8d9ce}
.historical-mode{display:flex;align-items:center;gap:8px}.historical-mode input{width:20px;min-height:20px;flex:none}.summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.summary>div{background:#f0f6f1;border-radius:8px;padding:9px;min-width:0}.summary strong{display:block;font-size:17px;margin-top:4px;overflow-wrap:anywhere}.summary small{font-size:11px;color:#4b6153}.badge{border-radius:20px;background:#e3f0e5;color:#265f39;font-weight:700;font-size:11px;padding:5px 9px;white-space:nowrap}.detail-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.detail-grid p{font-size:12px;line-height:1.5;margin:2px 0}.detail-grid small{color:#5c7063}summary{font-size:13px;font-weight:700;padding:7px 0;cursor:pointer}.actions{display:flex;gap:8px;justify-content:flex-end}.message{font-size:13px;padding:10px;border-radius:8px;line-height:1.5}.bad{background:#fff1eb;color:#853b2d}.good{background:#edf6ef;color:#245b36}
@media(max-width:720px){.filters{grid-template-columns:1fr 1fr}.summary{grid-template-columns:1fr 1fr}.detail-grid{grid-template-columns:1fr}.actions{display:grid;grid-template-columns:1fr 1fr}.form-grid{grid-template-columns:1fr 1fr}.form-grid label:has(input[type=time]){min-width:0}.panel{padding:10px}header{align-items:start}h1{font-size:23px}}
@media(max-width:360px){.filters{grid-template-columns:1fr}.form-grid{grid-template-columns:1fr}.summary strong{font-size:15px}header button{padding:7px}}
</style>
