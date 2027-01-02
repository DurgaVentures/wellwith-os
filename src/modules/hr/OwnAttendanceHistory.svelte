<script lang="ts">
 import {onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {indiaAttendanceDate} from './attendanceDate';
 type Row={date:string;status:string;checkIn:string;checkOut:string;lunchStart:string;lunchEnd:string;netMinutes:number|null;source:string;needsReview:boolean};
 type Page={month:string;offset:number;rows:Row[];nextOffset:number|null};
 let open=$state(false),month=$state(indiaAttendanceDate().slice(0,7)),page=$state<Page|null>(null),error=$state(''),busy=$state(false);
 let generation=0;
 const format=(n:number|null)=>n===null?'—':Math.floor(n/60)+'h '+n%60+'m';
 async function load(offset=0){
  const seq=++generation,uid=auth?.currentUser?.uid,requestedMonth=month;
  page=null;error='';busy=true;
  try{
   if(!uid||!functions)throw Error('Sign in with your staff account first.');
   const r=await httpsCallable<{month:string;offset:number},Page>(functions,'readOwnAttendanceHistory')({month:requestedMonth,offset});
   if(seq!==generation||auth?.currentUser?.uid!==uid||month!==requestedMonth)return;
   if(r.data.month!==requestedMonth||r.data.offset!==offset||!Array.isArray(r.data.rows))throw Error('Unexpected history response.');
   page=r.data;
  }catch(e){if(seq===generation&&auth?.currentUser?.uid===uid)error=e instanceof Error?e.message:'Unable to load attendance history.';}
  finally{if(seq===generation)busy=false;}
 }
 function close(){generation++;open=false;page=null;error='';busy=false;}
 function toggle(){if(open)close();else{open=true;void load();}}
 onDestroy(close);
</script>
<section class="history-panel">
 <header><div><p>YOUR ATTENDANCE</p><h2>Attendance history</h2></div><button onclick={toggle}>{open?'Hide':'View history'}</button></header>
 {#if open}
  <label>Month <input type="month" max={indiaAttendanceDate().slice(0,7)} bind:value={month} onchange={()=>load()} disabled={busy}/></label>
  <p class="hint">Your effective records only · India work dates · Missing records are not marked absent.</p>
  {#if busy}<p role="status">Loading your records…</p>{:else if error}<p role="alert">{error}</p>{:else if page}
   {#if !page.rows.length}<p>No matching work dates.</p>{/if}
   {#each page.rows as row (row.date)}
    <article><div class="day"><b>{row.date}</b><span>{row.status}</span></div>
     {#if row.needsReview}<small>Ask HR to review conflicting or incomplete source records.</small>
     {:else if row.status!=='Not recorded'}<dl><div><dt>In → Out</dt><dd>{row.checkIn||'—'} → {row.checkOut||'—'}</dd></div><div><dt>Lunch</dt><dd>{row.lunchStart||'—'} → {row.lunchEnd||'—'}</dd></div><div><dt>Less recorded lunch</dt><dd>{format(row.netMinutes)}</dd></div></dl><small>{row.source}</small>{/if}
    </article>
   {/each}
   <footer><button disabled={page.offset===0} onclick={()=>load(Math.max(0,(page?.offset??0)-7))}>← Newer</button><button onclick={()=>load(page?.offset??0)}>Refresh</button><button disabled={page.nextOffset===null} onclick={()=>load(page?.nextOffset??0)}>Older →</button></footer>
  {/if}
 {/if}
</section>
<style>
.history-panel{border:1px solid #e5ece6;background:#fff;border-radius:16px;padding:14px;display:grid;gap:9px}.history-panel header,footer,.day{display:flex;align-items:center;justify-content:space-between;gap:8px}.history-panel h2{font-size:17px;margin:2px 0}.history-panel header p{font-size:10px;font-weight:800;color:#78877e;letter-spacing:.08em;margin:0}.history-panel button{min-height:40px;border:1px solid #dbe8df;border-radius:8px;padding:7px 10px;background:#f4f8f5;color:#285e42;font-weight:700}.history-panel button:disabled{opacity:.45}.history-panel label{font-size:12px;font-weight:700;display:flex;align-items:center;gap:8px}.history-panel input{min-height:40px;border:1px solid #dbe8df;border-radius:8px;max-width:100%;padding:6px}.hint,article small{font-size:11px;color:#78877e;margin:0}.history-panel article{border:1px solid #e5ece6;border-radius:10px;padding:9px;display:grid;gap:6px}.day span{font-size:12px;font-weight:700}.history-panel dl{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin:0;font-size:12px}.history-panel dt{color:#78877e;font-size:10px}.history-panel dd{margin:2px 0;font-weight:700;overflow-wrap:anywhere}.history-panel p[role=alert]{color:#853b2d;font-size:12px}@media(max-width:370px){.history-panel dl{grid-template-columns:1fr 1fr}.history-panel footer button{padding:5px}.day{flex-wrap:wrap}}
</style>
