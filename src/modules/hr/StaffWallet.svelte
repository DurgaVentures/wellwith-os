<script lang="ts">
  import HrPagedRows from "./HrPagedRows.svelte";
  import "./HrVisualWorkspace.css";
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';

  type WalletTransaction = {
    id: string; staffUid: string; staffName: string; type: 'credit' | 'debit'; amount: number;
    source: string; sourceId: string; invoiceNo: string; description: string; createdAt?: unknown;
  };
  let transactions = $state<WalletTransaction[]>([]);
  let loading = $state(true); let authorized = $state(false); let error = $state(''); let notice = $state('');
  let currentUid = ''; let currentRole = $state<AppRole | null>(null); let search = $state('');
  const canViewAll = $derived(currentRole === 'super_admin' || currentRole === 'owner' || currentRole === 'hr');
  const visibleTransactions = $derived(transactions.filter(t => !search.trim() || `${t.staffName} ${t.staffUid} ${t.invoiceNo} ${t.description}`.toLowerCase().includes(search.trim().toLowerCase())));
  const totalCredits = $derived(visibleTransactions.filter(t => t.type === 'credit').reduce((sum,t)=>sum+t.amount,0));
  const totalDebits = $derived(visibleTransactions.filter(t => t.type === 'debit').reduce((sum,t)=>sum+t.amount,0));
  const balance = $derived(totalCredits-totalDebits);
  const money = (n:number) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n);
  function dateLabel(value:unknown) {
    if (value && typeof value === 'object' && 'toDate' in value && typeof (value as {toDate?:unknown}).toDate === 'function') return (value as {toDate:()=>Date}).toDate().toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'});
    return 'Date unavailable';
  }
  async function load() {
    loading=true; error=''; notice='';
    try {
      if (!db || !auth?.currentUser) throw new Error('Sign in with an active staff account to view the wallet.');
      const uid=auth.currentUser.uid; const profile=await getDoc(doc(db,'users',uid));
      if (!profile.exists() || profile.data().status !== 'active' || !canAccessModule(profile.data().role,'wallet')) throw new Error('Your account is not authorised to view the staff wallet.');
      currentUid=uid; currentRole=profile.data().role as AppRole; authorized=true;
      const walletQuery = canViewAll
        ? query(collection(db,'staffWalletTransactions'),limit(1000))
        : query(collection(db,'staffWalletTransactions'),where('staffUid','==',uid),limit(1000));
      const snap=await getDocs(walletQuery);
      transactions=snap.docs.map(d=>({id:d.id,...d.data()} as WalletTransaction)).sort((a,b)=>{
        const at=(a.createdAt as {toMillis?:()=>number}|undefined)?.toMillis?.()??0;
        const bt=(b.createdAt as {toMillis?:()=>number}|undefined)?.toMillis?.()??0;
        return bt-at;
      });
      if (snap.size===1000) notice='Showing the latest 1,000 wallet records. Ask Super Admin for a full historical reconciliation if your ledger exceeds this limit.';
    } catch(e) { authorized=false; transactions=[]; error=e instanceof Error?e.message:'Unable to load staff wallet.'; }
    finally { loading=false; }
  }
  if (auth) observeComponentAuth(auth,()=>{void load();});
  else { loading=false; error='Firebase Authentication is not configured.'; }
</script>
<section class="wallet-page hr-visual">
  <header class="page-head">
    <div><p class="eyebrow">PEOPLE · INCENTIVES</p><h1>{canViewAll?'Staff Wallet Register':'My Staff Wallet'}</h1><p class="muted">A clear ledger of staff incentives, credits and wallet movements.</p></div>
    <button class="refresh" onclick={load} disabled={loading}>{loading?'Loading…':'↻ Refresh'}</button>
  </header>
  {#if error}<div class="message error"><span>!</span>{error}</div>{/if}
  {#if notice}<div class="message"><span>i</span>{notice}</div>{/if}
  {#if authorized}
    <section class="summary">
      <article class="balance-card"><div class="metric-head"><span>{canViewAll?'NET · CURRENT FILTER':'AVAILABLE BALANCE'}</span><span class="wallet-icon">₹</span></div><strong>{money(balance)}</strong><small>{canViewAll?'Based on displayed ledger records':'Your recorded wallet balance'}</small></article>
      <article class="metric-card"><div class="metric-head"><span>TOTAL CREDITS</span><span class="metric-symbol credit-symbol">＋</span></div><strong>{money(totalCredits)}</strong><small>Incentives and wallet credits</small></article>
      <article class="metric-card"><div class="metric-head"><span>TOTAL DEBITS</span><span class="metric-symbol debit-symbol">−</span></div><strong>{money(totalDebits)}</strong><small>Recorded wallet deductions</small></article>
    </section>
    <section class="panel">
      <div class="toolbar"><div><p class="eyebrow">TRANSACTION LEDGER</p><h2>{canViewAll?'All staff transactions':'Your transaction history'}</h2><p class="muted">{visibleTransactions.length} records shown · newest first</p></div>
        {#if canViewAll}<label class="search-box"><span>⌕</span><input bind:value={search} placeholder="Search staff, UID or invoice…"/></label>{/if}
      </div>
      {#if loading}
        <div class="empty-state"><span class="loader"></span><p>Loading wallet records…</p></div>
      {:else if visibleTransactions.length}
        <HrPagedRows items={visibleTransactions} pageSize={8} label="Records">{#snippet children(pageRows)}<div class="table-wrap"><table><thead><tr>{#if canViewAll}<th>Staff member</th>{/if}<th>Date & time</th><th>Transaction details</th><th>Invoice reference</th><th>Type</th><th class="amount">Amount</th></tr></thead><tbody>
          {#each pageRows as item (item.id)}
            <tr>{#if canViewAll}<td data-label="Staff member"><b>{item.staffName||'Staff'}</b><small>{item.staffUid}</small></td>{/if}<td data-label="Date & time" class="date-cell">{dateLabel(item.createdAt)}</td><td data-label="Transaction details"><b class="description">{item.description||'Wallet transaction'}</b></td><td data-label="Invoice reference" class="reference">{item.invoiceNo||'—'}</td><td data-label="Type"><span class="tag" class:credit={item.type==='credit'} class:debit={item.type==='debit'}><span>{item.type==='credit'?'＋':'−'}</span>{item.type}</span></td><td data-label="Amount" class="amount" class:positive={item.type==='credit'} class:negative={item.type==='debit'}>{item.type==='credit'?'+':'−'}{money(item.amount)}</td></tr>
          {/each}
        </tbody></table></div>{/snippet}</HrPagedRows>
      {:else}
        <div class="empty-state"><span class="empty-icon">▤</span><h3>{search?'No matching transactions':'No wallet activity yet'}</h3><p>{search?'Try a different staff name, UID or invoice reference.':'Eligible dispatch incentives will appear here automatically.'}</p></div>
      {/if}
    </section>
    <aside class="policy-note"><span class="note-icon">i</span><div><strong>How dispatch incentives work</strong><p>₹35 is credited for each eligible online order when its status is first changed to Dispatched. The credit is linked to the staff account performing that update and protected against duplicate credits for the same sale.</p><small>This is a read-only wallet register. Payout and manual adjustment controls are not enabled.</small></div></aside>
  {/if}
</section>
<style>
.wallet-page{display:grid;gap:15px;color:#26372d}.page-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}.eyebrow{margin:0 0 5px;color:#7b897f;font-size:9px;font-weight:800;letter-spacing:.14em}.page-head h1{margin:0;color:#20392a;font-size:23px;letter-spacing:-.03em}.muted{margin:5px 0 0;color:#829087;font-size:10px}.refresh{border:1px solid #d8e2d8;background:#fff;border-radius:8px;padding:9px 12px;color:#315d45;font-size:11px;font-weight:750;cursor:pointer}.refresh:disabled{opacity:.6}.summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.summary article{min-width:0;padding:14px 15px;border:1px solid #e4ebe4;border-radius:12px;background:#fff}.balance-card{background:#294b36!important;border-color:#294b36!important;color:#fff}.metric-head{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#849087;font-size:8px;font-weight:850;letter-spacing:.1em}.balance-card .metric-head,.balance-card small{color:#d2e0d4}.wallet-icon,.metric-symbol{width:23px;height:23px;display:grid;place-items:center;border-radius:7px;font-size:12px;font-weight:800}.wallet-icon{background:#ffffff20;color:white}.credit-symbol{background:#eaf4ed;color:#28764a}.debit-symbol{background:#fff0ed;color:#a64c3b}.summary strong{display:block;margin:9px 0 4px;color:#20392a;font-size:20px;letter-spacing:-.03em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.balance-card strong{color:white}.summary small{color:#879289;font-size:9px}.panel{padding:16px;border:1px solid #e4ebe4;border-radius:13px;background:#fff}.toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:13px}.toolbar h2{margin:0;color:#20392a;font-size:14px}.search-box{display:flex;align-items:center;gap:7px;width:min(300px,100%);padding:0 10px;border:1px solid #dfe7de;border-radius:8px;color:#849087}.search-box input{width:100%;min-width:0;padding:9px 0;border:0;outline:0;background:transparent;color:#34483a;font:inherit;font-size:11px}.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;min-width:700px}th,td{text-align:left;padding:10px 9px;border-bottom:1px solid #edf1ed;font-size:10px}th{color:#829087;font-size:8px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}td{color:#46564b}td small{display:block;color:#89948c;font-size:8px;margin-top:3px}.description{font-weight:650;color:#34483a}.date-cell{white-space:nowrap;color:#728075}.reference{font-variant-numeric:tabular-nums}.amount{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.positive{color:#247445!important;font-weight:850}.negative{color:#a43e2e!important;font-weight:850}.tag{display:inline-flex;align-items:center;gap:4px;padding:5px 8px;border-radius:20px;text-transform:capitalize;font-size:8px;font-weight:850}.tag.credit{background:#eaf4ed;color:#247445}.tag.debit{background:#fff0ed;color:#a43e2e}.empty-state{display:grid;justify-items:center;gap:7px;padding:28px 14px;text-align:center;color:#829087}.empty-state>span{font-size:21px;color:#91a296}.empty-state h3{margin:0;color:#34483a;font-size:13px}.empty-state p{margin:0;font-size:10px}.loader{width:16px;height:16px;border:2px solid #dce6dc;border-top-color:#315d45;border-radius:50%;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}.policy-note{display:flex;gap:10px;padding:12px 14px;border:1px solid #e4ebe4;border-radius:11px;background:#f7f9f6}.note-icon{width:21px;height:21px;display:grid;place-items:center;flex:none;border-radius:50%;background:#e5eee5;color:#476b50;font-size:11px;font-weight:850}.policy-note strong{color:#405347;font-size:10px}.policy-note p{margin:4px 0;color:#748176;font-size:10px;line-height:1.55}.policy-note small{color:#929c93;font-size:9px}.message{display:flex;gap:8px;align-items:center;padding:10px 12px;border-radius:8px;background:#f2f5f1;color:#526357;font-size:10px}.message span{font-weight:900}.message.error{background:#fff0ed;color:#a43e2e}
@media(max-width:650px){.page-head{align-items:center}.page-head h1{font-size:19px}.summary{gap:6px}.summary article{padding:10px}.metric-head{font-size:7px}.summary strong{font-size:15px}.summary small{font-size:8px}.wallet-icon,.metric-symbol{width:19px;height:19px}.toolbar{align-items:stretch;flex-direction:column}.search-box{width:auto}.panel{padding:12px}}
</style>
