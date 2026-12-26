<script lang="ts">
  import RecordPager from '../shared/RecordPager.svelte';
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';

  type Member = {
    customerId: string; name: string; mobile: string; crmMobile: string; email: string;
    city: string; state: string; customerType: string; channel: string;
    signedUpAt: string; onboarding: string; lastUpdatedAt: string; mustChangePin: boolean;
  };
  let members = $state<Member[]>([]);
  let search = $state('');
  let loading = $state(true);
  let loadingMore = $state(false);
  let error = $state('');
  let cursor = $state<string | null>(null);
  let fromDate = $state('');
  let toDate = $state('');
  let pinFilter=$state<'all'|'active'|'change'>('all');
  let page=$state(1);
  let expanded=$state('');
  const pageSize=12;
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
      return textMatch && pinMatch && ((!fromDate && !toDate) || (timestamp > 0 && timestamp >= from && timestamp <= to));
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

  async function load(reset = true) {
    if (!functions || loadingMore) return;
    if (reset) { loading = true; error = ''; cursor = null; members = []; resetPage(); }
    else loadingMore = true;
    try {
      const call = httpsCallable(functions, 'listCustomerStoreMembers');
      const result = await call({ pageSize: 100, ...(reset || !cursor ? {} : { cursor }) });
      const data = result.data as { members?: Member[]; nextCursor?: string | null };
      const next = data.members ?? [];
      members = reset ? next : [...members, ...next];
      cursor = data.nextCursor ?? null;
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to load Online Store members.';
    } finally {
      loading = false;
      loadingMore = false;
    }
  }

  void load();
</script>

<svelte:head><title>Online Store Members · WELLWITH OS</title></svelte:head>
<section class="members-workspace">
  <header class="heading"><div><p class="eyebrow">ONLINE STORE</p><h1>Online Store Members</h1><p class="muted">PIN-registered customers · newest first</p></div><button class="refresh" onclick={()=>void load()} disabled={loading||loadingMore} aria-label="Refresh members">↻ Refresh</button></header>
  {#if error}<div class="alert error" role="alert">{error}</div>{/if}
  <div class="summary" aria-label="PIN account filters">
    <button class:chosen={pinFilter==='all'} aria-pressed={pinFilter==='all'} onclick={()=>setPin('all')}><span>Loaded accounts</span><strong>{members.length}</strong></button>
    <button class:chosen={pinFilter==='active'} aria-pressed={pinFilter==='active'} onclick={()=>setPin('active')}><span>PIN active</span><strong>{members.length-pinChanges}</strong></button>
    <button class:chosen={pinFilter==='change'} aria-pressed={pinFilter==='change'} onclick={()=>setPin('change')}><span>Change required</span><strong>{pinChanges}</strong></button>
  </div>
  <section class="panel member-register">
    <div class="toolbar"><input aria-label="Search Online Store members" placeholder="Search name, mobile, email or city…" bind:value={search} oninput={resetPage}/><div class="date-filters"><label>From <input aria-label="Signup date from" type="date" bind:value={fromDate} oninput={resetPage}/></label><label>To <input aria-label="Signup date to" type="date" bind:value={toDate} oninput={resetPage}/></label><button class="clear-filter" onclick={()=>{fromDate='';toDate='';resetPage();}}>Clear dates</button></div></div>
    <div class="list-caption"><span>{filtered.length} matching · {members.length} loaded</span><span>{cursor?'More registrations available':'All loaded'} · newest first (IST)</span></div>
    {#if loading}<div class="empty">Loading registered Online Store members…</div>
    {:else if !filtered.length}<div class="empty">{members.length?'No members match the filters.':'No PIN-configured Online Store accounts found.'}{#if cursor}<p>Search covers loaded members; load more to include older registrations.</p>{/if}</div>
    {:else}
      <RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={changePage} label="members"/>
      <div class="member-grid">{#each visible as member(member.customerId)}<article class="member-card" class:expanded={expanded===member.customerId}>
        <button class="member-summary" type="button" aria-label={`Account details for ${member.name||'Customer'} (${member.mobile})`} aria-expanded={expanded===member.customerId} onclick={()=>expanded=expanded===member.customerId?'':member.customerId}>
          <span class="member-avatar" aria-hidden="true">{(member.name||'Customer').trim().charAt(0).toUpperCase()}</span><span class="member-title"><strong>{member.name||'Customer'}</strong><small>+91 {member.mobile}</small><small>{dateTime(member.signedUpAt)}</small></span><span class="member-side"><span class="status" class:required={member.mustChangePin}>{member.mustChangePin?'PIN change required':'PIN active'}</span><span class="expand-icon" aria-hidden="true">{expanded===member.customerId?'−':'+'}</span></span>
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
 @media(max-width:980px){.member-grid{grid-template-columns:minmax(0,1fr)}.toolbar{grid-template-columns:minmax(0,1fr)}}@media(max-width:650px){.heading{flex-wrap:wrap}.heading h1{font-size:21px}.summary{gap:6px}.summary button{padding:9px 7px}.summary span{font-size:10px}.summary strong{font-size:19px}.member-register{padding:10px}.member-summary{gap:8px;padding:9px}.member-avatar{width:32px;height:32px}.date-filters{grid-template-columns:repeat(2,minmax(0,1fr))}.clear-filter{grid-column:1/-1;justify-self:end}.toolbar input{font-size:16px}.member-side{max-width:80px}.status{font-size:9px}}
</style>
