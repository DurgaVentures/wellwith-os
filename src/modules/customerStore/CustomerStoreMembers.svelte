<script lang="ts">
  import WorkspaceIcon from "../../components/WorkspaceIcon.svelte";
  import {onMount,onDestroy,untrack} from 'svelte';
  import {canAccessModule} from '../../permissions/rbac';
  import type {VerifiedStaffSession} from '../../services/firebase/verifiedStaffSession';
  import {customerWorkspaceReadCache as customerCache,sameCustomerActor,customerReadDenied,shouldQuietlyRefresh,customerCheckedLabel,CUSTOMER_CACHE_TTL_MS} from '../../services/firebase/customerWorkspaceReadCache';
  import RecordPager from '../shared/RecordPager.svelte';
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';
  import type {StaffSessionReader} from '../../services/firebase/verifiedStaffSession';
  let {readStaffSession}:{readStaffSession?:StaffSessionReader}=$props();

  type Member = {
    customerId: string; name: string; mobile: string; crmMobile: string; email: string;
    city: string; state: string; customerType: string; channel: string;
    signedUpAt: string; onboarding: string; lastUpdatedAt: string; mustChangePin: boolean;
  };
  let members = $state<Member[]>([]);
  let search = $state('');
  let loading = $state(true);
  let loadingMore = $state(false);
  let refreshing=$state(false),checkedAt=$state(0),advancedOpen=$state(false),loadedMore=$state(false);
  let memberGeneration=0,actorSession:VerifiedStaffSession|null=null;
  let error = $state('');
  let cursor = $state<string | null>(null);
  let fromDate = $state('');
  let toDate = $state('');
  let pinFilter=$state<'all'|'active'|'change'>('all');
  let page=$state(1);
  let expanded=$state('');
  const pageSize=12;
  const MAX_PUSH_MEMBERS=1000;
  let pushStatus=$state<'unchecked'|'loading'|'ready'|'error'|'stale'>('unchecked');
  let pushOnly=$state(false);
  let pushMembers=$state<Record<string,number>>({});
  let checkedMs=$state(0);
  let checkedIdentity=$state('');
  let pushError=$state('');
  let pushGeneration=0;
  let expiryTimer:ReturnType<typeof setTimeout>|undefined;
  const pushIdentity=()=>{const session=readStaffSession?.();return session&&['owner','super_admin'].includes(session.role)?session.uid+':'+session.role:'';};
  const pushAuthorized=$derived(!!pushIdentity());
  const currentPushReady=$derived(pushStatus==='ready'&&!!checkedIdentity&&checkedIdentity===pushIdentity());
  const checkedCustomers=$derived(Object.keys(pushMembers).length);
  const checkedDevices=$derived(Object.values(pushMembers).reduce((a,b)=>a+b,0));
  const loadedEligible=$derived(members.filter(member=>Object.hasOwn(pushMembers,member.customerId)).length);
  function clearPush(state:typeof pushStatus='unchecked'){
    pushGeneration++;clearTimeout(expiryTimer);pushMembers={};checkedMs=0;checkedIdentity='';pushOnly=false;pushError='';pushStatus=state;resetPage();
  }
  $effect(()=>{
    // A verified session is supplied by AppShell and changes on sign-out, role change or offline.
    const identity=pushIdentity();
    clearPush();
    return ()=>{pushGeneration++;clearTimeout(expiryTimer);void identity;};
  });
  async function checkPush(){
    const identity=pushIdentity();
    if(!identity||!functions||pushStatus==='loading')return;
    clearPush('loading');const generation=pushGeneration;
    const stillCurrent=()=>generation===pushGeneration&&identity===pushIdentity();
    try{
      const result=await httpsCallable(functions,'manageCustomerStorePushCampaign')({action:'eligibleMembers'});
      if(!stillCurrent())return;
      const data=result.data as {state?:unknown;checkedMs?:unknown;members?:unknown;customers?:unknown;devices?:unknown};
      if(data?.state!=='complete'||typeof data.checkedMs!=='number'||!Number.isFinite(data.checkedMs)||data.checkedMs<=0||data.checkedMs>8640000000000000||!Array.isArray(data.members)||data.members.length>MAX_PUSH_MEMBERS)throw Error('Incomplete push eligibility result.');
      const map:Record<string,number>=Object.create(null);let total=0;
      for(const row of data.members){
        if(!row||typeof row.customerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(row.customerId)||Object.hasOwn(map,row.customerId)||!Number.isSafeInteger(row.devices)||row.devices<1||row.devices>MAX_PUSH_MEMBERS)throw Error('Incomplete push eligibility result.');
        map[row.customerId]=row.devices;total+=row.devices;
      }
      if(total>MAX_PUSH_MEMBERS||data.devices!==total||data.customers!==data.members.length)throw Error('Incomplete push eligibility result.');
      pushMembers=map;checkedMs=data.checkedMs;checkedIdentity=identity;pushStatus='ready';
      expiryTimer=setTimeout(()=>{if(stillCurrent())clearPush('stale');},5*60*1000);
    }catch{
      if(!stillCurrent())return;pushStatus='error';pushError='Push eligibility could not be verified. Try again.';
    }
  }
  const pinChanges=$derived(members.filter(member=>member.mustChangePin).length);
  function resetPage(){page=1;expanded='';}
  function setPin(next:typeof pinFilter){pinFilter=next;resetPage();}
  function changePage(next:number){page=next;expanded='';}
  const filtered = $derived([...members]
    .filter(member => {
      const textMatch = [member.name, member.mobile, member.crmMobile, member.email, member.city, member.customerType]
        .join(' ').toLowerCase().includes(search.trim().toLowerCase());
      const timestamp = member.signedUpAt ? new Date(member.signedUpAt).getTime() : 0;
      const from = fromDate ? new Date(`${fromDate}T00:00:00+05:30`).getTime() : Number.NEGATIVE_INFINITY;
      const to = toDate ? new Date(`${toDate}T23:59:59.999+05:30`).getTime() : Number.POSITIVE_INFINITY;
      const pinMatch=pinFilter==='all'||(pinFilter==='active'&&!member.mustChangePin)||(pinFilter==='change'&&member.mustChangePin);
      return textMatch && pinMatch && (!pushOnly||(currentPushReady&&Object.hasOwn(pushMembers,member.customerId))) && ((!fromDate && !toDate) || (timestamp > 0 && timestamp >= from && timestamp <= to));
    })
    .sort((a, b) => {
      const aTime = a.signedUpAt ? Date.parse(a.signedUpAt) : 0;
      const bTime = b.signedUpAt ? Date.parse(b.signedUpAt) : 0;
      return bTime - aTime || a.customerId.localeCompare(b.customerId);
    }));
  const currentPage=$derived(Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize))));
  const visible=$derived(filtered.slice((currentPage-1)*pageSize,currentPage*pageSize));
  const dateTime = (value: string) => value ? new Date(value).toLocaleString('en-IN', {
    day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:true,timeZone:'Asia/Kolkata'
  }) : 'Date unavailable';

  type MemberPage={members:Member[];cursor:string|null};
  function safeMemberPage(data:unknown):MemberPage{
    const response=data as {members?:unknown;nextCursor?:unknown};
    if(!Array.isArray(response?.members)||response.members.length>100)throw Error('Invalid member response. Refresh to review.');
    const items:Member[]=response.members.map(raw=>{
      if(!raw||typeof raw!=='object'||typeof raw.customerId!=='string'||!raw.customerId)throw Error('Invalid member response. Refresh to review.');
      const v=raw as Record<string,unknown>;
      // Explicit display fields only. Never retain a PIN, PIN hash, token or credential.
      return {customerId:String(v.customerId),name:String(v.name??''),mobile:String(v.mobile??''),crmMobile:String(v.crmMobile??''),email:String(v.email??''),city:String(v.city??''),state:String(v.state??''),customerType:String(v.customerType??''),channel:String(v.channel??''),signedUpAt:String(v.signedUpAt??''),onboarding:String(v.onboarding??''),lastUpdatedAt:String(v.lastUpdatedAt??''),mustChangePin:v.mustChangePin===true};
    });
    return {members:items,cursor:typeof response.nextCursor==='string'&&response.nextCursor.length<=4096&&response.nextCursor?response.nextCursor:null};
  }
  function applyPage(result:MemberPage,reset:boolean,at:number){
    members=reset?result.members:[...members,...result.members.filter(m=>!members.some(old=>old.customerId===m.customerId))];cursor=result.cursor;checkedAt=at;
    if(reset){loadedMore=false;resetPage();}else loadedMore=true;
  }
  function clearMemberRead(){memberGeneration++;members=[];cursor=null;checkedAt=0;loadingMore=false;refreshing=false;loadedMore=false;search='';fromDate='';toDate='';pinFilter='all';resetPage();clearPush();}
  async function load(reset=true,force=false){
    const session=readStaffSession?.()??null,generation=++memberGeneration;
    const current=()=>generation===memberGeneration&&(!readStaffSession||sameCustomerActor(session,readStaffSession?.()??null));
    if(!functions||readStaffSession&&(!session||!canAccessModule(session.role,'customerStoreMembers'))){clearMemberRead();loading=false;error='App accounts access unavailable. Sign in with an authorized staff account.';return;}
    if(reset){loading=members.length===0;refreshing=!loading;error='';}else loadingMore=true;
    try {
      const cached=reset&&session?customerCache.peek<MemberPage>(session,'members'):null;
      if(cached&&!loadedMore){applyPage(cached.value,true,cached.checkedAt);loading=false;refreshing=force||shouldQuietlyRefresh(cached.checkedAt);if(!refreshing)return;}
      const read=async()=>{const call=httpsCallable(functions!,'listCustomerStoreMembers');return safeMemberPage((await call({pageSize:100,...(!reset&&cursor?{cursor}:{})})).data);};
      const result=reset&&session?await customerCache.load(session,'members',read,force||!!cached):{value:await read(),checkedAt:Date.now()};
      if(!current())return;
      applyPage(result.value,reset,result.checkedAt);
    }catch(e){if(!current())return;if(customerReadDenied(e)||!checkedAt||Date.now()-checkedAt>=CUSTOMER_CACHE_TTL_MS){customerCache.invalidate();clearMemberRead();loading=false;}error=e instanceof Error?e.message:'Unable to load Online Store members.';}
    finally{if(current()){loading=false;refreshing=false;loadingMore=false;}}
  }
  if(untrack(()=>!!readStaffSession)){$effect(()=>{const session=readStaffSession?.()??null;untrack(()=>{
    if(sameCustomerActor(actorSession,session))return;
    actorSession=session;clearMemberRead();
    if(session&&canAccessModule(session.role,'customerStoreMembers'))void load();else{loading=false;error='App accounts access unavailable. Sign in with an authorized staff account.';}
  });});}else void load();
  onMount(()=>{const refreshOnFocus=()=>{if(!document.hidden&&!loading&&!refreshing&&!loadingMore&&!loadedMore&&checkedAt&&Date.now()-checkedAt>=CUSTOMER_CACHE_TTL_MS)void load(true,true);};window.addEventListener('focus',refreshOnFocus);document.addEventListener('visibilitychange',refreshOnFocus);return()=>{window.removeEventListener('focus',refreshOnFocus);document.removeEventListener('visibilitychange',refreshOnFocus);};});
  onDestroy(()=>{memberGeneration++;});
</script>

<svelte:head><title>Online Store Members · WELLWITH OS</title></svelte:head>
<section class="members-workspace">
  <header class="heading"><div><h1>App accounts</h1><p class="muted">PIN-registered · newest first {#if checkedAt}· {customerCheckedLabel(checkedAt)}{/if}{#if refreshing} · Updating…{/if}</p></div><button class="refresh" onclick={()=>{clearPush();void load(true,true);}} disabled={loading||loadingMore||refreshing} aria-label="Refresh members" title="Refresh members"><WorkspaceIcon name="refresh" size={19}/></button></header>
  {#if error}<div class="alert error" role="alert">{error}</div>{/if}
  <div class="summary" aria-label="PIN account filters">
    <button class:chosen={pinFilter==='all'} aria-pressed={pinFilter==='all'} onclick={()=>setPin('all')}><span>Loaded accounts</span><strong>{members.length}</strong></button>
    <button class:chosen={pinFilter==='active'} aria-pressed={pinFilter==='active'} onclick={()=>setPin('active')}><span>PIN active</span><strong>{members.length-pinChanges}</strong></button>
    <button class:chosen={pinFilter==='change'} aria-pressed={pinFilter==='change'} onclick={()=>setPin('change')}><span>Change required</span><strong>{pinChanges}</strong></button>
  </div>
  <section class="panel member-register">
    <div class="toolbar"><input aria-label="Search Online Store members" placeholder="Search name, mobile, email or city…" bind:value={search} oninput={resetPage}/><button type="button" class="refresh filter-toggle" aria-expanded={advancedOpen} onclick={()=>advancedOpen=!advancedOpen}>Filters {#if !!fromDate||!!toDate||pushOnly}· active{/if}</button></div>
 <div class="advanced-member-filters" hidden={!advancedOpen}><div class="date-filters"><label>From <input aria-label="Signup date from" type="date" bind:value={fromDate} oninput={resetPage}/></label><label>To <input aria-label="Signup date to" type="date" bind:value={toDate} oninput={resetPage}/></label><button class="clear-filter" onclick={()=>{fromDate='';toDate='';resetPage();}}>Clear dates</button></div>  {#if pushAuthorized}
    <section class="push-eligibility" aria-label="Push notification eligibility">
      <div class="push-title"><strong>Push notification eligibility</strong><button class="refresh" type="button" onclick={()=>void checkPush()} disabled={pushStatus==='loading'}>{pushStatus==='loading'?'Checking…':currentPushReady?'Refresh push status':'Check push status'}</button></div>
      {#if currentPushReady}
        <p aria-live="polite"><strong>{checkedCustomers} eligible · {checkedDevices} active devices</strong> · checked {dateTime(new Date(checkedMs).toISOString())}</p>
        {#if loadedEligible!==checkedCustomers}<p>{checkedCustomers-loadedEligible} eligible account{checkedCustomers-loadedEligible===1?' is':'s are'} not in the loaded member list.{cursor?' Load more members.':''}</p>{/if}
        <button class="push-filter" class:chosen={pushOnly} aria-pressed={pushOnly} onclick={()=>{pushOnly=!pushOnly;resetPage();}}>✓ Eligible only</button>
      {:else if pushStatus==='error'}<p role="alert">{pushError}</p>
      {:else if pushStatus==='stale'}<p role="status">Push status expired. Check again for current eligibility.</p>
      {:else}<p role="status">{pushStatus==='loading'?'Verifying current consent and active device registration…':'Check current offer notification consent and active devices. This does not send messages.'}</p>{/if}
    </section>
  {/if}
</div>
    <div class="list-caption"><span>{filtered.length} matching · {members.length} loaded</span><span>{cursor?'More registrations available':'All loaded'} · newest first (IST)</span></div>
    {#if loading}<div class="empty">Loading registered Online Store members…</div>
    {:else if !filtered.length}<div class="empty">{members.length?'No members match the filters.':'No PIN-configured Online Store accounts found.'}{#if cursor}<p>Search covers loaded members; load more to include older registrations.</p>{/if}</div>
    {:else}
      <RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={changePage} label="members"/>
      <div class="member-grid">{#each visible as member(member.customerId)}<article class="member-card" class:expanded={expanded===member.customerId}>
        <button class="member-summary" type="button" aria-label={`Account details for ${member.name||'Customer'} (${member.mobile})`} aria-expanded={expanded===member.customerId} onclick={()=>expanded=expanded===member.customerId?'':member.customerId}>
          <span class="member-avatar" aria-hidden="true">{(member.name||'Customer').trim().charAt(0).toUpperCase()}</span><span class="member-title"><strong>{member.name||'Customer'}</strong><small>+91 {member.mobile}</small><small>{dateTime(member.signedUpAt)}</small>{#if currentPushReady&&Object.hasOwn(pushMembers,member.customerId)}<span class="push-tick" aria-label={'Push eligible, '+pushMembers[member.customerId]+' active devices'}>✓ Push eligible · {pushMembers[member.customerId]} {pushMembers[member.customerId]===1?'device':'devices'}</span>{/if}</span><span class="member-side"><span class="status" class:required={member.mustChangePin}>{member.mustChangePin?'PIN change required':'PIN active'}</span><span class="expand-icon" aria-hidden="true">{expanded===member.customerId?'−':'+'}</span></span>
        </button>
        {#if expanded===member.customerId}<dl class="member-details"><div><dt>CRM mobile</dt><dd>{member.crmMobile||'—'}</dd></div><div><dt>Type / channel</dt><dd>{member.customerType.toUpperCase()} · {member.channel||'—'}</dd></div><div><dt>Location</dt><dd>{[member.city,member.state].filter(Boolean).join(', ')||'—'}</dd></div><div><dt>Email</dt><dd>{member.email||'—'}</dd></div></dl>{/if}
      </article>{/each}</div>
      <RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={changePage} label="members"/>
    {/if}
    {#if cursor&&!loading}<div class="more"><button class="refresh" onclick={()=>void load(false)} disabled={loadingMore}>{loadingMore?'Loading…':'Load more members'}</button></div>{/if}
  </section>
</section>
<style>
 .members-workspace{min-width:0}.heading{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px}.heading h1{font:800 27px Manrope,sans-serif;margin:0;color:#26382d;letter-spacing:-.04em}.eyebrow{font-size:10px;letter-spacing:1px;font-weight:800;color:#718075;margin:0 0 5px}.muted{font-size:11px;color:#6a786d;line-height:1.45;margin:3px 0 0}.refresh{border:1px solid #dce7df;border-radius:10px;background:#fff;color:#315d45;padding:10px 13px;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;min-height:42px}.refresh:disabled{opacity:.5;cursor:wait}.summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin-bottom:12px}.summary button{background:#fff;border:1px solid #e0e9e0;border-radius:14px;padding:12px;text-align:left;min-width:0}.summary button.chosen{border-color:#497b5d;background:#edf5ee}.summary span{display:block;color:#617268;font-size:11px}.summary strong{display:block;color:#274d36;font-size:22px;margin-top:3px;font-variant-numeric:tabular-nums}.member-register{border:1px solid #e0e9e0;border-radius:14px;padding:15px;background:#fff;min-width:0}.toolbar{display:grid;grid-template-columns:minmax(180px,1fr) minmax(300px,auto);align-items:end;gap:10px;margin-bottom:10px}.toolbar>input,.date-filters input{border:1px solid #dfe6df;border-radius:10px;padding:10px;background:#fff;font:inherit;font-size:13px;min-width:0;min-height:42px;width:100%}.date-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr)) auto;align-items:end;gap:6px;min-width:0}.date-filters label{display:grid;gap:4px;color:#68756b;font-size:11px;margin:0;min-width:0}.clear-filter{border:0;background:#f0f5f1;border-radius:8px;color:#315d45;font-size:11px;padding:7px;font-weight:700;cursor:pointer;min-height:42px}.list-caption{color:#617268;font-size:11px;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}.member-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;align-items:start}.member-card{border:1px solid #e0e9e0;border-radius:13px;background:#fff;min-width:0}.member-card.expanded{border-color:#7eaa8a}.member-summary{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:start;width:100%;text-align:left;padding:11px;border:0;background:transparent;min-width:0}.member-avatar{width:35px;height:35px;border-radius:10px;background:#edf5ee;color:#315d45;display:grid;place-items:center;font:800 15px Manrope,sans-serif}.member-title{display:grid;gap:5px;min-width:0}.member-title strong{font-size:13px;color:#26382d;line-height:1.3;overflow-wrap:anywhere}.member-title small{color:#617268;font-size:11px;overflow-wrap:anywhere}.member-side{display:grid;gap:8px;justify-items:end;max-width:95px}.status{background:#e8f4eb;color:#28613b;font-size:10px;font-weight:700;padding:5px 7px;border-radius:8px;line-height:1.25;text-align:center}.status.required{background:#fff1da;color:#775418}.expand-icon{width:25px;height:25px;display:grid;place-items:center;background:#eef4ef;border-radius:8px;color:#315d45;font-size:19px}.member-details{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0;padding:10px 12px 13px;border-top:1px solid #edf1ed;background:#f8faf8;border-radius:0 0 12px 12px}.member-details div{min-width:0}.member-details dt{color:#617268;font-size:10px}.member-details dd{margin:4px 0 0;font-size:11px;overflow-wrap:anywhere;color:#26382d}.empty{padding:30px 10px;text-align:center;color:#617268;font-size:12px}.more{display:flex;justify-content:center;margin-top:12px;padding:10px;border-top:1px solid #edf0ec}.alert{padding:11px 13px;border-radius:8px;font-size:12px;margin-bottom:12px}.alert.error{background:#fff0ed;color:#a43e2e}
 .push-eligibility{background:#f8faf8;border:1px solid #dce7df;border-radius:12px;padding:10px 12px;margin-bottom:12px;min-width:0}.push-title{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;color:#315d45;font-size:13px}.push-eligibility p{font-size:11px;color:#617268;margin:6px 0;overflow-wrap:anywhere}.push-filter{min-height:44px;border:1px solid #cddfd1;background:#fff;color:#315d45;border-radius:9px;padding:7px 10px;font-size:12px;font-weight:700}.push-filter.chosen{background:#e4f3e7;border-color:#43855c}.push-tick{font-size:11px;color:#24633b;font-weight:700;overflow-wrap:anywhere}
 @media(max-width:980px){.member-grid{grid-template-columns:minmax(0,1fr)}.toolbar{grid-template-columns:minmax(0,1fr)}}@media(max-width:650px){.heading{flex-wrap:wrap}.heading h1{font-size:21px}.summary{gap:6px}.summary button{padding:9px 7px}.summary span{font-size:10px}.summary strong{font-size:19px}.member-register{padding:10px}.member-summary{gap:8px;padding:9px}.member-avatar{width:32px;height:32px}.date-filters{grid-template-columns:repeat(2,minmax(0,1fr))}.clear-filter{grid-column:1/-1;justify-self:end}.toolbar input{font-size:16px}.member-side{max-width:80px}.status{font-size:9px}}
.advanced-member-filters[hidden]{display:none}.advanced-member-filters{display:grid;gap:8px;margin-bottom:8px}.advanced-member-filters .push-eligibility{margin:0}.toolbar{grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:7px;margin-bottom:8px}.filter-toggle{padding:8px 10px}.member-register{padding:10px}.summary{gap:6px;margin-bottom:8px}.summary button{padding:8px 10px}.member-summary{padding:8px;gap:7px}.member-title{gap:3px}.member-avatar{width:31px;height:31px}.member-grid{gap:6px}.status{padding:4px 6px}.members-workspace .heading{margin-bottom:8px}
 @media(max-width:650px){.summary button{padding:7px 6px}.summary strong{font-size:18px}.toolbar>input{font-size:16px}.toolbar{grid-template-columns:minmax(0,1fr) auto}.filter-toggle{font-size:11px}}

.members-workspace .heading{align-items:center;flex-wrap:wrap;gap:5px;margin:0 0 4px}
.members-workspace .heading>div{min-width:0;flex:1 1 8rem}.members-workspace .heading h1{font-size:1.2rem;line-height:1.12}.members-workspace .heading .muted{font-size:.69rem;line-height:1.2;margin:3px 0 0;overflow-wrap:anywhere}
.members-workspace .heading .refresh{display:inline-grid;place-items:center;flex:none;min-width:44px;min-height:44px;padding:4px}
.members-workspace .summary{grid-template-columns:repeat(auto-fit,minmax(min(100%,4.1rem),1fr));gap:4px;margin:0 0 5px}.members-workspace .summary button{min-height:44px;padding:4px 5px;line-height:1.15}.members-workspace .summary button span{font-size:.69rem;overflow-wrap:anywhere}.members-workspace .summary button strong{font-size:1rem;margin:2px 0 0}
.members-workspace .member-register{padding:6px;border:0;background:transparent}.members-workspace .toolbar{margin-bottom:4px}
.members-workspace .member-register :global(.ww2-pager){padding:0;margin:0;gap:3px;font-size:.69rem}
.members-workspace .member-register :global(.ww2-pager-range){flex:1;min-width:0}
.members-workspace .member-register :global(.ww2-pager-controls){gap:3px}
.members-workspace .list-caption{font-size:.69rem}

</style>
