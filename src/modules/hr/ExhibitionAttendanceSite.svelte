<script lang="ts">
  import { onMount } from 'svelte';
  import { collection,getDocsFromServer,doc,getDocFromServer } from 'firebase/firestore';
  import { httpsCallable } from 'firebase/functions';
  import { auth,db,functions } from '../../services/firebase/client';
  import { indiaAttendanceDate } from './attendanceDate';
  type EventOption={id:string;eventName:string;startDate:string;endDate:string};
  let {lockedEvent}:{lockedEvent?:EventOption}=$props();
  let eventId=$state(''),events=$state<EventOption[]>([]);
  type Change = {eventId?:string;action:'saveExhibitionAttendanceSite';requestId:string;expectedVersion:string|null;enabled:boolean;siteName:string;latitude:number;longitude:number;radiusMeters:number;activeFrom:string;activeThrough:string};
  let siteName=$state('Exhibition'), latitude=$state(''), longitude=$state(''), radius=$state('150'), activeFrom=$state(indiaAttendanceDate()), activeThrough=$state(indiaAttendanceDate());
  let enabled=$state(false), version=$state<string|null|undefined>(undefined), busy=$state(false), locating=$state(false), loading=$state(true), message=$state(''), error=$state(''), owner=$state('');
  let attempt=$state<Change|null>(null);
  let loadedState=$state<{enabled:boolean;siteName:string;activeFrom:string;activeThrough:string}|null>(null);
  let requestNumber=0;
  const activeToday=$derived(Boolean(loadedState?.enabled&&loadedState.activeFrom<=indiaAttendanceDate()&&loadedState.activeThrough>=indiaAttendanceDate()));
  async function load(){
    if(!db||!auth?.currentUser||attempt||busy)return;
    const uid=auth.currentUser.uid;owner=uid; const generation=++requestNumber;
    loading=true;version=undefined;error='';
    try{
      if(lockedEvent){eventId=lockedEvent.id;events=[lockedEvent];}
      const rows=lockedEvent?null:await getDocsFromServer(collection(db,'exhibitionEvents')).catch(()=>null);
      if(auth?.currentUser?.uid!==uid||generation!==requestNumber)return;
      if(rows)events=rows.docs.filter(d=>d.data().stockScopeVersion===1&&['active','draft','planned','upcoming'].includes(d.data().status)).map(d=>({id:d.id,eventName:String(d.data().eventName??d.id),startDate:String(d.data().startDate??''),endDate:String(d.data().endDate??'')}));
      const selected=events.find(e=>e.id===eventId);
      const snap=await getDocFromServer(eventId?doc(db,'exhibitionAttendanceSites',eventId):doc(db,'attendanceSettings','exhibition'));
      if(auth?.currentUser?.uid!==uid||generation!==requestNumber)return;
      if(!snap.exists()){version=null;loadedState=null;enabled=false;siteName=selected?.eventName??'Exhibition';latitude='';longitude='';radius='150';activeFrom=selected?.startDate??indiaAttendanceDate();activeThrough=selected?.endDate??indiaAttendanceDate();return;}
      const row=snap.data();const stamp=row.updatedAt;
      if(!Number.isInteger(stamp?.seconds)||!Number.isInteger(stamp?.nanoseconds)){error='The existing site has no valid revision. Ask HR administration to review.';return;}
      version=`${stamp.seconds}:${stamp.nanoseconds}`;enabled=row.enabled===true;siteName=String(row.siteName??'Exhibition');latitude=String(row.latitude??'');longitude=String(row.longitude??'');radius=String(row.radiusMeters??'150');activeFrom=String(row.activeFrom??indiaAttendanceDate());activeThrough=String(row.activeThrough??indiaAttendanceDate());
      loadedState={enabled,siteName,activeFrom,activeThrough};
    }catch(e){if(auth?.currentUser?.uid===uid&&generation===requestNumber)error=e instanceof Error?e.message:'Unable to load Exhibition GPS settings.';}
    finally{if(generation===requestNumber)loading=false;}
  }
  async function useLocation(){
    if(locating||busy||loading||attempt)return;
    if(!navigator.geolocation){error='Location is unavailable on this device. Enter the exhibition coordinates manually.';return;}
    locating=true;error='';message='';
    try{
      const p=await new Promise<GeolocationPosition>((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:15000,maximumAge:0}));
      latitude=p.coords.latitude.toFixed(7);longitude=p.coords.longitude.toFixed(7);
      message=`Location fetched (± ${Math.round(p.coords.accuracy)} metres). ${p.coords.accuracy>50?'Move to an open area and retry before saving.':'Confirm you are at the exhibition site.'}`;
    }catch{error='Could not fetch location. Check browser/device permission or enter coordinates manually.';}finally{locating=false;}
  }
  async function save(){
    if(!functions||!auth?.currentUser||owner!==auth.currentUser.uid||busy||loading||locating||version===undefined)return;
    if(!attempt){
      if(!siteName.trim()||![latitude,longitude,radius].every(v=>v!==null&&v!==undefined&&String(v).trim()!=='')){error='Enter site name and all GPS details.';return;}
      const lat=Number(latitude),lon=Number(longitude),rad=Number(radius);
      if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isFinite(rad)||rad<25||rad>2000||!activeFrom||!activeThrough||activeFrom>activeThrough){error='Enter valid coordinates, radius of 25–2,000 metres and exhibition dates.';return;}
      attempt={...(eventId?{eventId}:{}),action:'saveExhibitionAttendanceSite',requestId:crypto.randomUUID(),expectedVersion:version,enabled,siteName:siteName.trim(),latitude:lat,longitude:lon,radiusMeters:rad,activeFrom,activeThrough};
    }
    const sent=$state.snapshot(attempt),uid=auth.currentUser.uid;busy=true;error='';message='';
    try{
      await httpsCallable<Change,{requestId:string;replayed:boolean}>(functions,'manageHrRecords')(sent);
      if(auth?.currentUser?.uid!==uid)return;
      attempt=null;busy=false;await load();message=sent.enabled?'Exhibition attendance area saved. Staff can punch in or out there during the authorized dates.':'Exhibition attendance area disabled; store attendance remains enabled.';
    }catch(e){
      if(auth?.currentUser?.uid!==uid)return;
      const code=(e as {code?:string})?.code??'';
      if(['functions/failed-precondition','functions/already-exists','functions/invalid-argument','functions/permission-denied','functions/unauthenticated'].includes(code)){attempt=null;error=e instanceof Error?e.message:'Unable to save. Reload and review the settings.';}
      else error='Save result is uncertain. Retry the exact same change to verify it.';
    }finally{busy=false;}
  }
  onMount(()=>{void load();return()=>{requestNumber++;};});
</script>
<section class="site-panel" aria-label="Exhibition GPS attendance area">
  <header><div><h2>Exhibition GPS area</h2><p>Configure each exhibition’s GPS area. Assigned staff use only their current event site or the Store.</p></div><span class:active={activeToday}>{loading?'Loading':activeToday?'Active today':'Not active'}</span></header>
  {#if error}<p class="site-message error" role="alert">{error}</p>{/if}
  {#if message}<p class="site-message" role="status">{message}</p>{/if}
  {#if lockedEvent}<p class="name"><strong>{lockedEvent.eventName}</strong> · {lockedEvent.startDate} – {lockedEvent.endDate}</p>{:else}<label class="name">Exhibition event <select bind:value={eventId} onchange={load} disabled={loading||busy||locating||!!attempt}><option value="">Legacy shared exhibition</option>{#each events as event}<option value={event.id}>{event.eventName} · {event.startDate}</option>{/each}</select></label>{/if}
  <label class="enable"><input type="checkbox" bind:checked={enabled} disabled={loading||busy||locating||!!attempt}/> Enable Exhibition punches during these dates</label>
  <div class="site-grid">
    <label class="name">Site name<input bind:value={siteName} maxlength="80" disabled={loading||busy||locating||!!attempt} placeholder="e.g. Mysuru Exhibition"/></label>
    <label>From<input type="date" bind:value={activeFrom} disabled={loading||busy||locating||!!attempt}/></label>
    <label>Through<input type="date" bind:value={activeThrough} disabled={loading||busy||locating||!!attempt}/></label>
    <label>Latitude<input type="number" step="any" bind:value={latitude} disabled={loading||busy||locating||!!attempt}/></label>
    <label>Longitude<input type="number" step="any" bind:value={longitude} disabled={loading||busy||locating||!!attempt}/></label>
    <label>Radius (m)<input type="number" min="25" max="2000" bind:value={radius} disabled={loading||busy||locating||!!attempt}/></label>
  </div>
  <div class="actions"><button type="button" onclick={useLocation} disabled={loading||busy||locating||!!attempt}>{locating?'Fetching…':'◎ Use my current GPS'}</button><button type="button" class="primary" onclick={save} disabled={loading||busy||locating||version===undefined||(!loadedState&&!enabled)}>{busy?'Saving…':attempt?'Retry same change':'Save Exhibition GPS'}</button><button type="button" onclick={load} disabled={loading||busy||locating||!!attempt}>Reload</button></div>
  <p class="hint">Set or change this only at an approved workplace. Store GPS settings are unchanged. Both punch locations and the matched site are recorded; no continuous location tracking.</p>
</section>
<style>
.site-panel{padding:18px;border:1px solid #dee8df;border-radius:17px;background:#fff;display:grid;gap:12px;min-width:0;color:#1d3929}.site-panel header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.site-panel h2{margin:0;font-size:16px}.site-panel p{margin:3px 0 0;font-size:12px;line-height:1.5;color:#687d6f}.site-panel header span{background:#f4f1ea;color:#795e30;padding:6px 9px;border-radius:999px;white-space:nowrap;font-size:10px;font-weight:700}.site-panel header span.active{background:#e3f2e7;color:#26754c}.site-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.site-grid label{display:grid;gap:5px;color:#4e6355;font-size:11px;font-weight:700;min-width:0}.site-grid input{width:100%;min-width:0;padding:10px;border:1px solid #dce7dd;border-radius:10px;font:inherit;color:#243b2c;box-sizing:border-box;background:#fff}.site-grid .name{grid-column:1/-1}.enable{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;padding:10px;border-radius:10px;background:#eef5ef}.enable input{width:18px;height:18px;accent-color:#245b40}.actions{display:flex;gap:8px;flex-wrap:wrap}.actions button{border:1px solid #dce7dd;background:#fff;color:#315f43;border-radius:10px;padding:10px 12px;min-height:40px;font:inherit;font-size:12px;font-weight:700;cursor:pointer}.actions button.primary{background:#245b40;color:#fff;border-color:#245b40}.actions button:disabled{opacity:.5;cursor:not-allowed}.site-panel .site-message{padding:9px 12px;background:#e6f4e9;border-radius:10px;color:#245b40}.site-panel .site-message.error{background:#fff0ed;color:#982e30}.site-panel .hint{font-size:11px}.site-grid input:focus-visible,.actions button:focus-visible{outline:2px solid #79ac88;outline-offset:2px}@media(max-width:640px){.site-panel{padding:13px}.site-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.site-panel header p{font-size:11px}.actions button{flex:1 1 auto}}@media(max-width:350px){.site-grid{grid-template-columns:1fr}}
</style>
