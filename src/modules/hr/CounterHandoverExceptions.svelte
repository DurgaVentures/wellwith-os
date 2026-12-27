<script lang="ts">
 import {onMount,untrack} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {observeComponentAuth} from '../../services/firebase/componentAuth';
 type Exception={date:string;staffName:string;reason:string;siteName:string|null;createdAt:number|null};
 type Status={version:1;manager:boolean;exceptions:Exception[];more:boolean;counterState:string};
 let {roleLabel}:{roleLabel:string}=$props();
 const allowed=(role:string)=>['Owner','Super Admin','Manager','Accounts'].includes(role);
 let activeUid=$state(auth?.currentUser?.uid??''),loadedUid=$state(''),loadedRole=$state(''),status=$state<Status|null>(null),busy=$state(false),error=$state('');
 let generation=0;
 function invalidate(){generation++;loadedUid='';loadedRole='';status=null;error='';busy=false;}
 if(auth)observeComponentAuth(auth,user=>{const next=user?.uid??'';if(next!==activeUid){invalidate();activeUid=next;}});
 async function refresh(){const uid=activeUid,role=roleLabel;if(!uid||auth?.currentUser?.uid!==uid||!allowed(role)||!functions||busy)return;
  const seq=++generation;busy=true;error='';
  const current=()=>seq===generation&&activeUid===uid&&auth?.currentUser?.uid===uid&&roleLabel===role&&allowed(role);
  try{const r=await httpsCallable<{action:string},Status>(functions,'recordStaffAttendance')({action:'get_counter_status'});if(current()){status=r.data.version===1&&r.data.manager?r.data:null;loadedUid=uid;loadedRole=role;}}
  catch{if(current()){status=null;error='Counter handover alerts unavailable. Refresh.';loadedUid=uid;loadedRole=role;}}finally{if(current())busy=false;}}
 $effect(()=>{void activeUid;void roleLabel;untrack(()=>{invalidate();if(activeUid&&allowed(roleLabel))void refresh();});return()=>{generation++;};});
 onMount(()=>{const visible=()=>{if(document.visibilityState==='visible'&&allowed(roleLabel)&&activeUid===auth?.currentUser?.uid)void refresh();};const timer=setInterval(visible,60000);document.addEventListener('visibilitychange',visible);return()=>{generation++;clearInterval(timer);document.removeEventListener('visibilitychange',visible);};});
 const visibleResult=$derived(allowed(roleLabel)&&loadedRole===roleLabel&&loadedUid===activeUid&&activeUid===auth?.currentUser?.uid);
</script>
{#if visibleResult&&(status?.manager&&(status.exceptions.length||status.counterState==='unavailable')||error)}
<section class="handover-alert" aria-label="Store drawer handover exceptions">
 <div class="top"><h2>Store counter handover</h2><button type="button" onclick={refresh} disabled={busy}>↻ Refresh</button></div>
 {#if error}<p role="alert">{error}</p>{:else if status?.counterState==='unavailable'}<p>Drawer control requires Accounts review.</p>{:else}
 <p>Staff punched out with an exception. The Store drawer remains open. Count the actual cash at the counter and use the manager close. Finance checks remain separate.</p>
 {#each status?.exceptions??[] as row}<article><b>{row.staffName} · {row.date}</b><small>{row.siteName??'Authorized attendance'} · Pending handover</small><p>{row.reason}</p></article>{/each}
 {#if status?.more}<p>More recorded exceptions exist. Review the current drawer audit.</p>{/if}{/if}
</section>
{/if}
<style>
.handover-alert{padding:13px;border:1px solid #e8d3a8;border-radius:13px;background:#fff8eb;color:#6c4a17;margin:0 0 12px;overflow-wrap:anywhere}.top{display:flex;align-items:center;justify-content:space-between;gap:10px}.top h2{font-size:14px;margin:0}.handover-alert p{font-size:12px;margin:7px 0;line-height:1.4}.handover-alert article{background:#fff;border-radius:9px;padding:10px;margin-top:7px;display:grid;gap:3px}.handover-alert small{font-size:10px}.handover-alert button{padding:8px;border:1px solid #dfc88e;background:#fff;border-radius:9px;color:#6c4a17;white-space:nowrap}
</style>
