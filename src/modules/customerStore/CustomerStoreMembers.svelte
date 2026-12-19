<script lang="ts">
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
  const filtered = $derived([...members]
    .filter(member => {
      const textMatch = [member.name, member.mobile, member.crmMobile, member.email, member.city, member.customerType]
        .join(' ').toLowerCase().includes(search.trim().toLowerCase());
      const timestamp = member.signedUpAt ? new Date(member.signedUpAt).getTime() : 0;
      const from = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : Number.NEGATIVE_INFINITY;
      const to = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY;
      return textMatch && ((!fromDate && !toDate) || (timestamp > 0 && timestamp >= from && timestamp <= to));
    })
    .sort((a, b) => {
      const aTime = a.signedUpAt ? Date.parse(a.signedUpAt) : 0;
      const bTime = b.signedUpAt ? Date.parse(b.signedUpAt) : 0;
      return bTime - aTime || a.customerId.localeCompare(b.customerId);
    }));
  const dateTime = (value: string) => value ? new Date(value).toLocaleString('en-IN', {
    day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:true
  }) : 'Date unavailable';

  async function load(reset = true) {
    if (!functions || loadingMore) return;
    if (reset) { loading = true; error = ''; cursor = null; members = []; }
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
<div class="heading">
  <div>
    <p class="eyebrow">CUSTOMER STORE · PIN-REGISTERED ACCOUNTS</p>
    <h1>Online Store Members</h1>
    <p class="muted">Everyone with an active Online Store account and a configured PIN, including new online registrations and temporary PIN accounts awaiting a customer PIN change.</p>
  </div>
  <button class="refresh" onclick={() => void load()} disabled={loading || loadingMore}>↻ Refresh</button>
</div>

{#if error}<div class="alert error">{error}</div>{/if}
<div class="summary">
  <div><span>PIN accounts loaded</span><strong>{members.length}</strong></div>
  <div><span>Matching registrations</span><strong>{filtered.length}</strong></div>
</div>
<div class="toolbar">
  <input aria-label="Search Online Store members" placeholder="Search name, login mobile, email or city…" bind:value={search}/>
  <div class="date-filters">
    <label>From <input aria-label="Signup date from" type="date" bind:value={fromDate}/></label>
    <label>To <input aria-label="Signup date to" type="date" bind:value={toDate}/></label>
    <button class="clear-filter" onclick={() => { fromDate = ''; toDate = ''; }}>Clear dates</button>
  </div>
  <span>Newest signups first · Date and time (IST)</span>
</div>
<section class="panel">
  {#if loading}
    <div class="empty">Loading registered Online Store members…</div>
  {:else if !filtered.length}
    <div class="empty">{members.length ? 'No members match your search.' : 'No PIN-configured Online Store accounts found.'}</div>
  {:else}
    <div class="table-wrap">
      <table>
        <thead><tr><th>Customer</th><th>Login mobile</th><th>CRM mobile</th><th>Location</th><th>Type / Channel</th><th>Signed up (date &amp; time)</th><th>Account</th></tr></thead>
        <tbody>
          {#each filtered as member (member.customerId)}
            <tr>
              <td><strong>{member.name || 'Customer'}</strong>{#if member.email}<small>{member.email}</small>{/if}</td>
              <td class="mobile">+91 {member.mobile}</td>
              <td>{member.crmMobile || '—'}</td>
              <td>{[member.city, member.state].filter(Boolean).join(', ') || '—'}</td>
              <td><span class="type">{member.customerType.toUpperCase()}</span><small>{member.channel || '—'}</small></td>
              <td class="signup-time">{dateTime(member.signedUpAt)}</td>
              <td><span class="status">{member.mustChangePin ? 'PIN CHANGE REQUIRED' : 'PIN ACTIVE'}</span></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
  {#if cursor && !loading}
    <div class="more"><button class="refresh" onclick={() => void load(false)} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more members'}</button></div>
  {/if}
</section>

<style>
  .heading{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:18px}
  h1{font-size:25px;margin:3px 0 6px;color:#26382d}
  .eyebrow{font-size:9px;letter-spacing:1px;font-weight:800;color:#7a8a7e;margin:0 0 5px}
  .muted{font-size:11px;color:#839087;max-width:680px;line-height:1.5;margin:0}
  .refresh{border:1px solid #315d45;border-radius:8px;background:#fff;color:#315d45;padding:10px 14px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap}
  .refresh:disabled{opacity:.5;cursor:wait}
  .summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:12px}
  .summary>div{background:#fff;border:1px solid #e6ebe6;border-radius:9px;padding:13px 15px}
  .summary span{display:block;font-size:10px;color:#7d897f}.summary strong{display:block;font-size:21px;color:#26382d;margin-top:4px}
  .toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
  .toolbar{flex-wrap:wrap}
  .toolbar>input{width:min(360px,100%);border:1px solid #dfe6df;border-radius:8px;padding:11px 12px;font:inherit;font-size:12px;background:#fff}
  .toolbar span{font-size:10px;color:#7d897f}
  .date-filters{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .date-filters label{display:flex;align-items:center;gap:5px;color:#68756b;font-size:10px}
  .date-filters input{border:1px solid #dfe6df;border-radius:7px;padding:8px;font:inherit;font-size:11px;background:#fff}
  .clear-filter{border:0;background:transparent;color:#315d45;font-size:10px;font-weight:700;cursor:pointer}
  .signup-time{white-space:nowrap;font-variant-numeric:tabular-nums}
  .panel{background:#fff;border:1px solid #e6ebe6;border-radius:11px;overflow:hidden}
  .table-wrap{overflow:auto}
  table{width:100%;border-collapse:collapse;min-width:850px;font-size:11px}
  th{text-align:left;padding:12px 13px;background:#f7f9f6;color:#758178;font-size:9px;text-transform:uppercase;letter-spacing:.4px;white-space:nowrap}
  td{padding:13px;border-top:1px solid #edf0ec;color:#435047;vertical-align:middle}
  td strong,td small{display:block}td strong{color:#2d3b31;font-size:11px}td small{font-size:9px;color:#89938b;margin-top:4px}
  .mobile{font-weight:700;white-space:nowrap;color:#315d45}
  .type{display:inline-block;border-radius:20px;background:#eef3ed;color:#315d45;padding:4px 7px;font-size:8px;font-weight:800}
  .status{display:inline-block;border-radius:20px;background:#e8f4eb;color:#28613b;padding:5px 8px;font-size:8px;font-weight:800;white-space:nowrap}
  .empty{padding:42px 15px;text-align:center;color:#879289;font-size:11px}
  .more{display:flex;justify-content:center;padding:14px;border-top:1px solid #edf0ec}
  .alert{padding:11px 13px;border-radius:8px;font-size:12px;margin-bottom:12px}.alert.error{background:#fff0ed;color:#a43e2e}
  @media(max-width:650px){.heading{display:block}.heading .refresh{margin-top:12px}.summary{gap:7px}.summary>div{padding:10px}.summary strong{font-size:18px}.toolbar{display:block}.toolbar>input{box-sizing:border-box}.date-filters{margin-top:9px}.toolbar span{display:block;margin-top:7px}.panel{border-radius:8px}}
</style>
