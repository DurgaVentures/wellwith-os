<script lang="ts">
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

<section class="wallet-page">
  <header class="page-head"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>{canViewAll?'Staff Wallet Register':'My Staff Wallet'}</h1><p class="muted">A transparent, append-only record of staff incentives and wallet movements.</p></div><button class="refresh" onclick={load} disabled={loading}>{loading?'Loading…':'↻ Refresh'}</button></header>
  {#if error}<p class="message error">{error}</p>{/if}
  {#if notice}<p class="message">{notice}</p>{/if}
  {#if authorized}
    <div class="summary"><article><small>{canViewAll?'Net balance · filtered':'Available wallet balance'}</small><strong>{money(balance)}</strong></article><article><small>Credits</small><strong>{money(totalCredits)}</strong></article><article><small>Debits</small><strong>{money(totalDebits)}</strong></article></div>
    <div class="panel"><div class="toolbar"><div><h2>{canViewAll?'All staff transactions':'Transaction history'}</h2><p class="muted">{transactions.length} records loaded · newest first</p></div>{#if canViewAll}<input bind:value={search} placeholder="Search staff, UID or invoice…"/>{/if}</div>
      {#if loading}<p class="empty">Loading wallet transactions…</p>{:else if visibleTransactions.length}
        <div class="table-wrap"><table><thead><tr>{#if canViewAll}<th>Staff member</th>{/if}<th>Date</th><th>Details</th><th>Reference</th><th>Type</th><th class="amount">Amount</th></tr></thead><tbody>
          {#each visibleTransactions as item (item.id)}<tr>{#if canViewAll}<td><b>{item.staffName||'Staff'}</b><small>{item.staffUid}</small></td>{/if}<td>{dateLabel(item.createdAt)}</td><td>{item.description||'Wallet transaction'}</td><td>{item.invoiceNo||'—'}</td><td><span class="tag" class:credit={item.type==='credit'} class:debit={item.type==='debit'}>{item.type}</span></td><td class="amount" class:positive={item.type==='credit'} class:negative={item.type==='debit'}>{item.type==='credit'?'+':'−'}{money(item.amount)}</td></tr>{/each}
        </tbody></table></div>
      {:else}<p class="empty">No wallet transactions yet. Eligible dispatch incentives will appear here automatically.</p>{/if}
    </div>
    <p class="footnote">Dispatch incentive: ₹35 per eligible online order when its status is first changed to Dispatched. The credit is linked to the staff account performing that dispatch update and is protected against duplicate credits for the same sale. This release provides a read-only wallet register; payout and manual adjustment controls are not enabled.</p>
  {/if}
</section>

<style>
.wallet-page{display:grid;gap:14px;color:#26372d}.page-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.eyebrow{margin:0 0 5px;color:#718078;font-size:10px;font-weight:800;letter-spacing:.12em}.page-head h1{margin:0;font-size:22px;color:#20392a}.muted{color:#78857c;font-size:11px;margin:5px 0 0}.refresh{border:1px solid #cbd8cd;background:#fff;border-radius:8px;padding:9px 12px;color:#315d45;font-weight:700;cursor:pointer}.summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.summary article,.panel{background:#fff;border:1px solid #e4ebe4;border-radius:12px;padding:14px}.summary small,.summary strong{display:block}.summary small{font-size:10px;color:#78857c}.summary strong{font-size:21px;color:#20392a;margin-top:6px}.panel h2{font-size:14px;margin:0}.toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}.toolbar input{width:min(300px,100%);padding:9px;border:1px solid #dfe7de;border-radius:7px;font:inherit;font-size:12px}.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;min-width:650px}th,td{text-align:left;padding:10px 9px;border-bottom:1px solid #edf1ed;font-size:11px}th{font-size:9px;text-transform:uppercase;letter-spacing:.06em;color:#78857c}td small{display:block;color:#89948c;font-size:9px;margin-top:3px}.amount{text-align:right;font-variant-numeric:tabular-nums}.positive{color:#247445;font-weight:800}.negative{color:#a43e2e;font-weight:800}.tag{display:inline-block;padding:4px 7px;border-radius:20px;text-transform:capitalize;font-size:9px;font-weight:800}.tag.credit{background:#eaf4ed;color:#247445}.tag.debit{background:#fff0ed;color:#a43e2e}.empty{padding:18px;text-align:center;color:#7b887e;font-size:12px}.message{padding:10px;border-radius:8px;background:#f2f5f1;color:#526357;font-size:11px}.message.error{background:#fff0ed;color:#a43e2e}.footnote{font-size:10px;line-height:1.6;color:#7b887e;margin:0}@media(max-width:600px){.page-head{align-items:center}.page-head h1{font-size:18px}.summary{gap:6px}.summary article{padding:9px}.summary small{font-size:9px}.summary strong{font-size:16px}.toolbar{align-items:stretch;flex-direction:column}.toolbar input{width:auto}}
</style>
