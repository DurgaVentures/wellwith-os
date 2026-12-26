<script lang="ts">
  import { onMount } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { auth,functions } from '../../services/firebase/client';
  import { indiaAttendanceDate } from './attendanceDate';
  let {hidden=false,onOpen}:{hidden?:boolean;onOpen:()=>void}=$props();
  let show=$state(false);
  let key='';let lastChecked='';let generation=0;
  const dismissedThisMount=new Set<string>();
  function dismissed(storageKey:string){try{return localStorage.getItem(storageKey)==='yes'||dismissedThisMount.has(storageKey);}catch{return dismissedThisMount.has(storageKey);}}
  function remember(){if(key){dismissedThisMount.add(key);try{localStorage.setItem(key,'yes');}catch{/* Non-persistent browsers still dismiss for this view. */}}show=false;}
  async function check(){
    const uid=auth?.currentUser?.uid,date=indiaAttendanceDate();
    if(!uid||!functions)return;
    const storageKey=`wellwith:staff-punch-reminder:${uid}:${date}`;
    if(storageKey!==key){key=storageKey;show=false;}
    if(dismissed(storageKey)){show=false;return;}
    // Several visibility events on the same morning do not flood the API or prompt repeatedly.
    const now=new Date(),hour=Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:'Asia/Kolkata'}).format(now));
    if(hour<6||hour>=12){show=false;return;}
    const checkKey=`${storageKey}:${hour}`;
    if(lastChecked===checkKey)return;
    lastChecked=checkKey;const seq=++generation;
    try{
      const result=await httpsCallable<unknown,{date:string;status:string;shouldRemind:boolean}>(functions,'recordStaffAttendance')({action:'get_today_status'});
      if(seq!==generation||uid!==auth?.currentUser?.uid||key!==storageKey)return;
      show=result.data.date===date&&result.data.status==='not_started'&&result.data.shouldRemind===true&&!dismissed(storageKey);
    }catch{/* No prompt without server-confirmed workday status. Staff Portal remains available. */}
  }
  // Openings from a notification or backgrounded PWA are also checked; no continuous location request.
  onMount(()=>{
    void check();
    const onVisible=()=>{if(document.visibilityState==='visible')void check();};
    document.addEventListener('visibilitychange',onVisible);
    return()=>{generation++;document.removeEventListener('visibilitychange',onVisible);};
  });
  $effect(()=>{if(hidden&&show)remember();});
</script>
{#if show&&!hidden}
  <aside class="punch-nudge" aria-label="Morning attendance reminder" role="status">
    <span class="nudge-icon" aria-hidden="true">◷</span><div><strong>Good morning! Not punched in yet?</strong><p>Open Staff Portal to record today's attendance.</p></div>
    <button class="open" onclick={()=>{remember();onOpen();}}>Punch in</button><button class="later" onclick={remember} aria-label="Dismiss attendance reminder for today">Later</button>
  </aside>
{/if}
<style>
.punch-nudge{display:flex;align-items:center;gap:12px;padding:12px 14px;margin:0 0 12px;background:#eaf5eb;border:1px solid #cde2d0;border-radius:13px;color:#1f4f36;box-sizing:border-box;max-width:100%}.nudge-icon{width:36px;height:36px;display:grid;place-items:center;flex:0 0 36px;background:#d5eadb;border-radius:12px;font-size:21px}.punch-nudge>div{flex:1;min-width:0}.punch-nudge strong{font-size:13px;font-weight:800;line-height:1.3}.punch-nudge p{margin:4px 0 0;font-size:11px;color:#476750;line-height:1.35}.punch-nudge button{border:0;border-radius:9px;padding:9px 13px;min-height:40px;cursor:pointer;font:inherit;font-size:12px;font-weight:750}.punch-nudge button.open{background:#245b40;color:#fff}.punch-nudge button.later{background:#fff;color:#315c43;border:1px solid #d0e5d3}.punch-nudge button:focus-visible{outline:2px solid #315c43;outline-offset:2px}@media(max-width:480px){.punch-nudge{display:grid;grid-template-columns:32px minmax(0,1fr) auto;gap:8px;padding:10px}.nudge-icon{width:32px;height:32px}.punch-nudge .open{grid-column:2;justify-self:start}.punch-nudge .later{grid-column:3}.punch-nudge>div{grid-column:2/-1}.punch-nudge p{font-size:10px}}
</style>
