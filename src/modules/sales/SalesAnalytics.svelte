<script lang="ts">
  import RecordPager from '../shared/RecordPager.svelte';
  import { onAuthStateChanged } from 'firebase/auth';
  import { onMount } from 'svelte';
  import { collection, doc, getDoc, getDocs, limit, orderBy, query } from 'firebase/firestore';
  import { canAccessModule } from '../../permissions/rbac';
  import { auth, db } from '../../services/firebase/client';

  type SaleItem = { productId: string; productName: string; sku: string; quantity: number; lineTotal: number; unitPrice: number; masterUnitPrice: number; saleUnit: string; piecesPerPack: number; isFree: boolean; gstRate: number; gstSnapshot?: { taxableValue?: number; cgst?: number; sgst?: number; igst?: number; totalTax?: number; grossValue?: number }; costSnapshot?: { unitCost?: number; lineCost?: number; source?: string } };
  type PaymentAllocation = { method: string; amount: number; reference?: string };
  type Sale = { id: string; invoiceNo: string; channel: string; status: string; paymentMode: string; paymentStatus: string; paidAmount: number; paymentBreakdown: PaymentAllocation[]; customerName: string; total: number; saleDate: string; createdAt?: unknown; items: SaleItem[] };
  type Aggregate = { label: string; amount: number; count: number; units?: number };

  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const monthStart = () => `${today().slice(0, 7)}-01`;
  const money = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number.isFinite(v) ? v : 0);
  const integer = (v: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(v || 0);
  const round = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
  const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const timestampDate = (v: unknown): Date | null => {
    if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate?: unknown }).toDate === 'function') {
      try { return (v as { toDate: () => Date }).toDate(); } catch { return null; }
    }
    return null;
  };
  const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const saleDate = (s: Sale) => s.saleDate?.slice(0, 10) || (timestampDate(s.createdAt) ? localDate(timestampDate(s.createdAt)!) : '');
  const recordedPaidAmount = (sale: Pick<Sale, 'paymentMode' | 'paymentStatus' | 'paidAmount' | 'total'>) => {
    const explicitPaid = Number(sale.paidAmount ?? 0);
    if (Number.isFinite(explicitPaid) && explicitPaid > 0) return round(Math.min(Number(sale.total) || 0, explicitPaid));
    const mode = String(sale.paymentMode ?? '').toLowerCase();
    const status = String(sale.paymentStatus ?? '').toLowerCase();
    return ['credit', 'cod'].includes(mode) || ['unpaid', 'partial', 'partially_paid'].includes(status) ? 0 : round(Number(sale.total) || 0);
  };

  let sales = $state<Sale[]>([]);
  let currentProductCosts = $state<Record<string, { purchaseCost: number; piecesPerPack: number }>>({});
  let loading = $state(true);
  let authorized = $state(false);
  let error = $state('');
  let fromDate = $state(monthStart());
  let toDate = $state(today());
  let lastLoadedAt = $state('');
  let selectedInvoiceId = $state('');
  let activeSection = $state('summary');

  function toggleSection(section: string) {
    activeSection = activeSection === section ? '' : section;
  }

  let billSearch=$state(''),billPage=$state(1);
  const billPageSize=12;
  const completedSales = $derived(sales.filter(s => s.status.toLowerCase() === 'completed' && saleDate(s) && (!fromDate||saleDate(s)>=fromDate)&&(!toDate||saleDate(s)<=toDate)));
  const grossSales = $derived(round(completedSales.reduce((sum, s) => sum + s.total, 0)));
  const totalUnits = $derived(completedSales.reduce((sum, s) => sum + s.items.reduce((n, i) => n + i.quantity, 0), 0));
  const averageBill = $derived(completedSales.length ? grossSales / completedSales.length : 0);
  const profitRows = $derived(completedSales.map(sale => {
    let cost = 0, hasUnknownCost = false, estimated = false;
    for (const item of sale.items) {
      const snapshot = item.costSnapshot;
      if (snapshot && Number.isFinite(Number(snapshot.lineCost))) cost += Number(snapshot.lineCost);
      else {
        const current = currentProductCosts[item.productId];
        if (!current || !Number.isFinite(current.purchaseCost) || current.purchaseCost <= 0) { hasUnknownCost = true; continue; }
        const divisor = item.saleUnit === 'piece' ? Math.max(1, item.piecesPerPack || current.piecesPerPack || 1) : 1;
        cost += item.quantity * current.purchaseCost / divisor;
        estimated = true;
      }
    }
    cost = round(cost);
    const profit = round(sale.total - cost);
    const paid = recordedPaidAmount(sale);
    const ratio = sale.total > 0 ? paid / sale.total : 0;
    return { ...sale, cost, profit, margin: sale.total > 0 ? profit / sale.total * 100 : 0, estimated, hasUnknownCost, paid, balance: round(Math.max(0, sale.total - paid)), realisedProfit: round(profit * ratio), costStatus: hasUnknownCost ? 'Incomplete cost' : estimated ? 'Estimated' : 'Recorded' };
  }));
  const filteredBills=$derived(profitRows.filter(row=>!billSearch.trim()||[row.invoiceNo,row.customerName,row.channel,row.paymentMode].join(' ').toLowerCase().includes(billSearch.trim().toLowerCase())));
  const currentBillPage=$derived(Math.min(billPage,Math.max(1,Math.ceil(filteredBills.length/billPageSize))));
  const visibleBills=$derived(filteredBills.slice((currentBillPage-1)*billPageSize,currentBillPage*billPageSize));
  $effect(()=>{void fromDate;void toDate;billPage=1;});
  const selectedProfitRow = $derived(profitRows.find(row => row.id === selectedInvoiceId) ?? null);
  const totalCost = $derived(round(profitRows.filter(r => !r.hasUnknownCost).reduce((sum, r) => sum + r.cost, 0)));
  const totalProfit = $derived(round(profitRows.filter(r => !r.hasUnknownCost).reduce((sum, r) => sum + r.profit, 0)));
  const realisedProfit = $derived(round(profitRows.filter(r => !r.hasUnknownCost).reduce((sum, r) => sum + r.realisedProfit, 0)));
  const estimatedBills = $derived(profitRows.filter(r => r.estimated).length);
  const incompleteCostBills = $derived(profitRows.filter(r => r.hasUnknownCost).length);
  const channels = $derived.by(() => aggregate(completedSales, s => s.channel || 'Other'));
  const paymentReport = $derived.by(() => {
    const map = new Map<string, { label: string; amount: number; invoiceIds: Set<string> }>();
    let splitInvoiceCount = 0;
    let splitAllocatedTotal = 0;
    const add = (method: string, amount: number, invoiceId: string) => {
      const value = round(Number(amount) || 0);
      if (value <= 0) return;
      const label = method.trim() || 'Not recorded';
      const row = map.get(label) ?? { label, amount: 0, invoiceIds: new Set<string>() };
      row.amount = round(row.amount + value);
      row.invoiceIds.add(invoiceId);
      map.set(label, row);
    };
    for (const sale of completedSales) {
      if (sale.paymentMode.toLowerCase() === 'split') {
        splitInvoiceCount += 1;
        if (sale.paymentBreakdown.length) {
          const perInvoice = new Map<string, number>();
          for (const allocation of sale.paymentBreakdown) {
            const method = allocation.method.trim() || 'Not recorded';
            perInvoice.set(method, round((perInvoice.get(method) || 0) + (Number(allocation.amount) || 0)));
          }
          for (const [method, amount] of perInvoice) {
            add(method, amount, sale.id);
            splitAllocatedTotal = round(splitAllocatedTotal + amount);
          }
        } else {
          add('Split (details unavailable)', recordedPaidAmount(sale), sale.id);
        }
      } else {
        add(sale.paymentMode || 'Not recorded', recordedPaidAmount(sale), sale.id);
      }
    }
    const rows = [...map.values()].map(row => ({ label: row.label, amount: round(row.amount), count: row.invoiceIds.size }))
      .sort((a, b) => b.amount - a.amount);
    return { rows, splitInvoiceCount, splitAllocatedTotal: round(splitAllocatedTotal), totalReceived: round(rows.reduce((sum, row) => sum + row.amount, 0)) };
  });
  const payments = $derived(paymentReport.rows);
  const totalOutstanding = $derived(round(profitRows.reduce((sum, row) => sum + row.balance, 0)));
  const products = $derived.by(() => {
    const map = new Map<string, Aggregate>();
    for (const sale of completedSales) for (const item of sale.items) {
      const label = item.productName || item.sku || 'Unnamed product';
      const row = map.get(label) ?? { label, amount: 0, count: 0, units: 0 };
      row.amount += item.lineTotal || item.unitPrice * item.quantity;
      row.count += 1;
      row.units = (row.units || 0) + item.quantity;
      map.set(label, row);
    }
    return [...map.values()].sort((a, b) => (b.units || 0) - (a.units || 0)).slice(0, 8).map(x => ({ ...x, amount: round(x.amount) }));
  });
  const daily = $derived.by(() => {
    const map = new Map<string, number>();
    for (const sale of completedSales) {
      const date = saleDate(sale);
      map.set(date, (map.get(date) || 0) + sale.total);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-14).map(([date, amount]) => ({ label: date.slice(5), amount: round(amount) }));
  });
  const maxChannel = $derived(Math.max(1, ...channels.map(x => x.amount)));
  const maxPayment = $derived(Math.max(1, ...payments.map(x => x.amount)));
  const maxProductUnits = $derived(Math.max(1, ...products.map(x => x.units || 0)));
  const maxDaily = $derived(Math.max(1, ...daily.map(x => x.amount)));

  function aggregate(rows: Sale[], key: (s: Sale) => string): Aggregate[] {
    const map = new Map<string, Aggregate>();
    for (const sale of rows) {
      const label = key(sale);
      const row = map.get(label) ?? { label, amount: 0, count: 0 };
      row.amount += sale.total;
      row.count += 1;
      map.set(label, row);
    }
    return [...map.values()].map(x => ({ ...x, amount: round(x.amount) })).sort((a, b) => b.amount - a.amount);
  }

  async function loadSales() {
    loading = true;
    error = '';
    if (!db || !auth?.currentUser) {
      authorized = false;
      loading = false;
      error = 'Sign in with an active WELLWITH OS account to view Sales Analytics.';
      return;
    }
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (!profile.exists() || profile.data().status !== 'active' || !canAccessModule(profile.data().role, 'posAnalytics')) {
        authorized = false;
        throw new Error('Your assigned role does not have access to Sales Analytics.');
      }
      authorized = true;
      const [snapshot, productSnapshot] = await Promise.all([
        getDocs(query(collection(db, 'sales'), orderBy('createdAt', 'desc'), limit(500))),
        getDocs(collection(db, 'products'))
      ]);
      currentProductCosts = Object.fromEntries(productSnapshot.docs.map(d => {
        const p = d.data();
        return [d.id, { purchaseCost: Number(p.purchaseCost ?? 0), piecesPerPack: Number(p.piecesPerPack ?? 0) }];
      }));
      sales = snapshot.docs.map(d => {
        const v = d.data();
        const items = Array.isArray(v.items) ? v.items.map((item: Record<string, unknown>) => ({
          productId: String(item.productId ?? ''), productName: String(item.productName ?? ''), sku: String(item.sku ?? ''),
          quantity: Number(item.quantity ?? 0), lineTotal: Number(item.lineTotal ?? 0), unitPrice: Number(item.unitPrice ?? 0), masterUnitPrice: Number(item.masterUnitPrice ?? item.unitPrice ?? 0),
          saleUnit: String(item.saleUnit ?? 'pack'), piecesPerPack: Number(item.piecesPerPack ?? 0), isFree: item.isFree === true, gstRate: Number(item.gstRate ?? 0),
          gstSnapshot: item.gstSnapshot && typeof item.gstSnapshot === 'object' ? item.gstSnapshot as SaleItem['gstSnapshot'] : undefined,
          costSnapshot: item.costSnapshot && typeof item.costSnapshot === 'object' ? item.costSnapshot as SaleItem['costSnapshot'] : undefined
        })) : [];
        return {
          id: d.id, invoiceNo: String(v.invoiceNo ?? d.id), channel: String(v.channel ?? 'other'),
          status: String(v.status ?? 'unknown'), paymentMode: String(v.paymentMode ?? 'Not recorded'),
          paymentStatus: String(v.paymentStatus ?? ''), paidAmount: Number(v.paidAmount ?? 0),
          paymentBreakdown: Array.isArray(v.paymentBreakdown) ? v.paymentBreakdown
            .filter((entry: unknown): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
            .map((entry: Record<string, unknown>) => ({ method: String(entry.method ?? ''), amount: Number(entry.amount ?? 0), reference: String(entry.reference ?? '') }))
            .filter((entry: PaymentAllocation) => entry.method.trim() && Number.isFinite(entry.amount) && entry.amount > 0) : [],
          customerName: String(v.customerName ?? ''), total: Number(v.total ?? v.subtotal ?? 0),
          saleDate: String(v.saleDate ?? ''), createdAt: v.createdAt, items
        };
      });
      lastLoadedAt = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to load sales analytics.';
    } finally {
      loading = false;
    }
  }

  function setPreset(days: number) {
    const end = new Date();
    const start = new Date(end);
    start.setDate(start.getDate() - days + 1);
    fromDate = localDate(start);
    toDate = localDate(end);
  }
  function clearDates() { fromDate = ''; toDate = ''; }
  function exportCsv() {
    const rows = [['Invoice', 'Date', 'Channel', 'Payment mode', 'Payment allocations', 'Customer', 'Status', 'Units', 'Sales', 'Product cost', 'Gross profit', 'Gross margin %', 'Paid', 'Balance', 'Realised profit', 'Cost status']];
    for (const sale of profitRows) {
      const allocations = sale.paymentBreakdown.map(item => `${item.method}: ${money(item.amount)}${item.reference ? ` [${item.reference}]` : ''}`).join(' | ');
      rows.push([sale.invoiceNo, saleDate(sale), sale.channel, sale.paymentMode, allocations, sale.customerName, sale.status, String(sale.items.reduce((n, i) => n + i.quantity, 0)), String(sale.total), sale.hasUnknownCost ? '' : String(sale.cost), sale.hasUnknownCost ? '' : String(sale.profit), sale.hasUnknownCost ? '' : String(round(sale.margin)), String(sale.paid), String(sale.balance), sale.hasUnknownCost ? '' : String(sale.realisedProfit), sale.costStatus]);
    }
    const blob = new Blob([`\uFEFF${rows.map(row => row.map(csvCell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `wellwith-sales-analytics-${today()}.csv`;
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  }

  onMount(() => {
    if (!auth) { loading = false; error = 'Firebase Authentication is not configured.'; return; }
    const unsubscribe = onAuthStateChanged(auth, () => { void loadSales(); });
    return unsubscribe;
  });
</script>

<svelte:head><title>Sales Analytics | WELLWITH OS</title></svelte:head>

<div class="sa-page">
  <header class="sa-heading">
    <div><p class="sa-eyebrow">SALES & CUSTOMERS</p><h1>Bill-wise Profit & Sales Analytics</h1><p>Review product cost, gross profit, margin and payment-realised profit for every invoice.</p></div>
    <div class="sa-actions"><button class="sa-secondary" onclick={loadSales} disabled={loading}>{loading ? 'Loading…' : '↻ Refresh'}</button><button class="sa-primary" onclick={exportCsv} disabled={!completedSales.length}>Export CSV</button></div>
  </header>

  {#if error}<div class="sa-alert">{error}</div>{/if}
  {#if authorized}
    <section class="sa-filter">
      <div class="sa-presets"><button onclick={() => setPreset(7)}>7 days</button><button onclick={() => setPreset(30)}>30 days</button><button onclick={() => setPreset(90)}>90 days</button><button onclick={() => { fromDate = monthStart(); toDate = today(); }}>This month</button><button onclick={clearDates}>All loaded</button></div>
      <label>From <input type="date" bind:value={fromDate} /></label><label>To <input type="date" bind:value={toDate} /></label>
      <span class="sa-updated">{lastLoadedAt ? `Updated ${lastLoadedAt} · latest 500 invoices` : 'Latest 500 invoices'}</span>
    </section>

    {#if loading}<div class="sa-empty">Loading sales data from Firestore…</div>
    {:else}
      <nav class="sa-section-nav" aria-label="Sales analytics reports">
        <button class:active={activeSection === 'summary'} aria-expanded={activeSection === 'summary'} onclick={() => toggleSection('summary')}>Overview</button>
        <button class:active={activeSection === 'bills'} aria-expanded={activeSection === 'bills'} onclick={() => toggleSection('bills')}>Bill-wise</button>
        <button class:active={activeSection === 'trend'} aria-expanded={activeSection === 'trend'} onclick={() => toggleSection('trend')}>Trend</button>
        <button class:active={activeSection === 'channels'} aria-expanded={activeSection === 'channels'} onclick={() => toggleSection('channels')}>Channels</button>
        <button class:active={activeSection === 'payments'} aria-expanded={activeSection === 'payments'} onclick={() => toggleSection('payments')}>Payments</button>
        <button class:active={activeSection === 'products'} aria-expanded={activeSection === 'products'} onclick={() => toggleSection('products')}>Products</button>
      </nav>
      {#if !activeSection}
        <p class="sa-section-hint">Select a report above to view it. Only one report is displayed at a time.</p>
      {/if}
      {#if activeSection === 'summary'}
        <section class="sa-kpis">
          <article><span>Net recorded sales*</span><strong>{money(grossSales)}</strong><small>Completed invoices in selected period</small></article>
          <article><span>Completed invoices</span><strong>{integer(completedSales.length)}</strong><small>Sales count</small></article>
          <article><span>Units sold</span><strong>{integer(totalUnits)}</strong><small>Across all products</small></article>
          <article><span>Average bill value</span><strong>{money(averageBill)}</strong><small>Sales value ÷ invoices</small></article>
        </section>
        <section class="sa-kpis sa-payment-kpis">
          <article><span>Payments received</span><strong>{money(paymentReport.totalReceived)}</strong><small>Actual amount allocated to payment methods</small></article>
          <article><span>Outstanding balance</span><strong>{money(totalOutstanding)}</strong><small>Unpaid amount on completed invoices</small></article>
          <article><span>Split-payment invoices</span><strong>{integer(paymentReport.splitInvoiceCount)}</strong><small>Invoices using multiple payment methods</small></article>
          <article><span>Split amount allocated</span><strong>{money(paymentReport.splitAllocatedTotal)}</strong><small>Sum of recorded split tenders</small></article>
        </section>
        <section class="sa-kpis sa-profit-kpis">
          <article><span>Product cost</span><strong>{money(totalCost)}</strong><small>Invoices with complete cost data</small></article>
          <article><span>Gross profit</span><strong>{money(totalProfit)}</strong><small>Sales less product cost</small></article>
          <article><span>Realised gross profit</span><strong>{money(realisedProfit)}</strong><small>Profit proportionate to payments received</small></article>
          <article><span>Estimated / incomplete bills</span><strong>{integer(estimatedBills)} / {integer(incompleteCostBills)}</strong><small>Estimates use today's Product Master cost</small></article>
        </section>
        <p class="sa-footnote">*Sales Analytics uses completed sales records only. This view reads the latest 500 invoices ordered by creation time; older invoices outside that window are not included. Sales returns and credit notes are not deducted here, so this is gross completed-sale value, not accounting net revenue.</p>
      {/if}
      {#if activeSection === 'bills'}
        <section class="sa-panel sa-wide">
          <div class="sa-panel-title"><div><h2>Bill-wise profit</h2><p>Historical invoices without cost snapshots use current Product Master purchase cost and are marked Estimated</p></div></div>
          <div class="sa-bill-toolbar"><input aria-label="Search bill-wise profit" placeholder="Search invoice, customer, channel or payment…" bind:value={billSearch} oninput={()=>billPage=1}/><span>{filteredBills.length} matching · {profitRows.length} in period</span></div>
          <RecordPager page={currentBillPage} pageSize={billPageSize} total={filteredBills.length} onPage={(next)=>billPage=next} label="invoices"/>
          <div class="sa-bill-grid">{#each visibleBills as row(row.id)}<article class="sa-bill-card"><button type="button" class="sa-bill-open" aria-label={'View bill details for '+row.invoiceNo} onclick={()=>selectedInvoiceId=row.id}><div><strong>{row.invoiceNo}</strong><small>{saleDate(row)} · {row.customerName||'Walk-in'}</small><small>{row.channel} · {row.paymentMode}</small></div><span class="sa-bill-value"><b>{money(row.total)}</b><span class:sa-estimated={row.estimated} class:sa-incomplete={row.hasUnknownCost}>{row.costStatus}</span><span aria-hidden="true" class="sa-bill-arrow">↗</span></span></button><dl class="sa-bill-figures"><div><dt>Product cost</dt><dd>{row.hasUnknownCost?'—':money(row.cost)}</dd></div><div><dt>Gross profit</dt><dd>{row.hasUnknownCost?'—':money(row.profit)}</dd></div><div><dt>Gross margin</dt><dd>{row.hasUnknownCost?'—':row.margin.toFixed(1)+'%'}</dd></div><div><dt>Paid</dt><dd>{money(row.paid)}</dd></div><div><dt>Outstanding</dt><dd>{money(row.balance)}</dd></div><div><dt>Realised profit</dt><dd>{row.hasUnknownCost?'—':money(row.realisedProfit)}</dd></div></dl></article>{/each}</div>
          {#if !filteredBills.length}<div class="sa-empty">No completed invoices match the selected period and search.</div>{/if}<RecordPager page={currentBillPage} pageSize={billPageSize} total={filteredBills.length} onPage={(next)=>billPage=next} label="invoices"/>
          <p class="sa-footnote">Gross profit = invoice sales value − product cost. Realised gross profit allocates gross profit in proportion to payment received. Operating expenses (rent, salaries, advertising, delivery and packaging) are excluded. Historical estimated values can change if Product Master costs are edited.</p>
        </section>
      {/if}
      {#if selectedProfitRow}
        <div class="sa-detail-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) selectedInvoiceId = ''; }}>
          <section class="sa-detail-modal" role="dialog" aria-modal="true" aria-labelledby="sa-detail-title">
            <header class="sa-detail-head"><div><p class="sa-eyebrow">BILL-WISE PROFIT BREAKDOWN</p><h2 id="sa-detail-title">{selectedProfitRow.invoiceNo}</h2><p>{saleDate(selectedProfitRow)} · {selectedProfitRow.customerName || 'Walk-in'} · {selectedProfitRow.channel}</p></div><button class="sa-secondary" onclick={() => selectedInvoiceId = ''}>Close</button></header>
            <div class="sa-detail-kpis">
              <div><small>Sales value</small><b>{money(selectedProfitRow.total)}</b></div>
              <div><small>Product cost</small><b>{selectedProfitRow.hasUnknownCost ? 'Incomplete' : money(selectedProfitRow.cost)}</b></div>
              <div><small>Gross profit</small><b>{selectedProfitRow.hasUnknownCost ? '—' : money(selectedProfitRow.profit)}</b></div>
              <div><small>Gross margin</small><b>{selectedProfitRow.hasUnknownCost ? '—' : selectedProfitRow.margin.toFixed(1) + '%'}</b></div>
            </div>
            <section class="sa-payment-detail">
              <div class="sa-panel-title"><div><h2>Payment allocation</h2><p>{selectedProfitRow.paymentMode} · {money(selectedProfitRow.paid)} received · {money(selectedProfitRow.balance)} outstanding</p></div></div>
              {#if selectedProfitRow.paymentBreakdown.length}
                <div class="sa-table-wrap"><table class="sa-profit-table sa-payment-table"><thead><tr><th>Method</th><th>Amount</th><th>Reference</th></tr></thead><tbody>
                  {#each selectedProfitRow.paymentBreakdown as allocation}<tr><td>{allocation.method}</td><td>{money(allocation.amount)}</td><td>{allocation.reference || '—'}</td></tr>{/each}
                </tbody></table></div>
              {:else if selectedProfitRow.paymentMode.toLowerCase() === 'split'}
                <p class="sa-footnote">This legacy Split invoice has no saved payment allocation details. Its method-level breakdown cannot be reconstructed safely.</p>
              {:else}
                <p class="sa-footnote">Recorded method: <b>{selectedProfitRow.paymentMode || 'Not recorded'}</b></p>
              {/if}
            </section>
            <div class="sa-table-wrap"><table class="sa-profit-table sa-line-table"><thead><tr><th>Product</th><th>Qty</th><th>Unit selling price</th><th>Discount</th><th>GST</th><th>Line sales</th><th>Unit cost</th><th>Line cost</th><th>Line gross profit</th></tr></thead><tbody>
              {#each selectedProfitRow.items as item}
                {@const current = currentProductCosts[item.productId]}
                {@const divisor = item.saleUnit === 'piece' ? Math.max(1, item.piecesPerPack || current?.piecesPerPack || 1) : 1}
                {@const unitCost = item.costSnapshot?.unitCost ?? (current?.purchaseCost ? current.purchaseCost / divisor : null)}
                {@const lineCost = item.costSnapshot?.lineCost ?? (unitCost !== null ? item.quantity * unitCost : null)}
                {@const discount = Math.max(0, item.masterUnitPrice * item.quantity - item.lineTotal)}
                {@const lineProfit = lineCost === null ? null : item.lineTotal - lineCost}
                <tr><td><b>{item.productName || item.sku}</b><small>{item.sku} · {item.saleUnit}{item.isFree ? ' · FREE' : ''}</small></td><td>{integer(item.quantity)}</td><td>{money(item.unitPrice)}</td><td>{money(discount)}</td><td>{item.gstRate}%<small>{money(item.gstSnapshot?.totalTax ?? 0)} tax</small></td><td>{money(item.lineTotal)}</td><td>{unitCost === null ? '—' : money(unitCost)}</td><td>{lineCost === null ? '—' : money(lineCost)}</td><td>{lineProfit === null ? '—' : money(lineProfit)}</td></tr>
              {/each}
            </tbody></table></div>
            <div class="sa-detail-footer"><span>Payment received: <b>{money(selectedProfitRow.paid)}</b></span><span>Balance due: <b>{money(selectedProfitRow.balance)}</b></span><span>Realised gross profit: <b>{selectedProfitRow.hasUnknownCost ? '—' : money(selectedProfitRow.realisedProfit)}</b></span><span>Cost basis: <b>{selectedProfitRow.costStatus}</b></span></div>
            <p class="sa-footnote">Line profit is line sales less product cost. Discount is derived from master unit price × quantity less the billed line total; where the invoice stores no explicit discount, this is an inferred discount. GST is displayed from the saved tax snapshot and is included in the invoice sales value. Operating expenses are excluded.</p>
          </section>
        </div>
      {/if}
      {#if activeSection === 'trend'}
        <section class="sa-panel sa-wide"><div class="sa-panel-title"><div><h2>Daily sales trend</h2><p>Revenue by invoice date · latest 14 active days</p></div></div>
          {#if daily.length}<div class="sa-trend">{#each daily as point}<div class="sa-trend-col"><strong>{money(point.amount)}</strong><div class="sa-trend-track"><i style={`height:${Math.max(4, point.amount / maxDaily * 100)}%`}></i></div><small>{point.label}</small></div>{/each}</div>{:else}<div class="sa-empty">No completed sales in this date range.</div>{/if}
        </section>
      {/if}
      {#if activeSection === 'channels'}
        <section class="sa-panel"><div class="sa-panel-title"><div><h2>Sales by channel</h2><p>Revenue contribution</p></div></div>
          {#if channels.length}{#each channels as row}<div class="sa-bar-row"><div><b>{row.label}</b><span>{money(row.amount)} · {row.count} bills</span></div><div class="sa-bar"><i style={`width:${row.amount / maxChannel * 100}%`}></i></div></div>{/each}{:else}<div class="sa-empty">No channel data.</div>{/if}
        </section>
      {/if}
      {#if activeSection === 'payments'}
        <section class="sa-panel"><div class="sa-panel-title"><div><h2>Payment mix by method</h2><p>Actual collected amount · split invoices are allocated to each tender method</p></div></div>
          {#if payments.length}{#each payments as row}<div class="sa-bar-row"><div><b>{row.label}</b><span>{money(row.amount)} · {row.count} bills</span></div><div class="sa-bar payment"><i style={`width:${row.amount / maxPayment * 100}%`}></i></div></div>{/each}{:else}<div class="sa-empty">No payment data.</div>{/if}
        </section>
      {/if}
      {#if activeSection === 'products'}
        <section class="sa-panel sa-wide"><div class="sa-panel-title"><div><h2>Top products</h2><p>Ranked by units sold</p></div></div>
          {#if products.length}<div class="sa-products">{#each products as row, index}<div class="sa-product-row"><span class="sa-rank">{index + 1}</span><div class="sa-product-info"><b>{row.label}</b><div class="sa-bar"><i style={`width:${(row.units || 0) / maxProductUnits * 100}%`}></i></div></div><strong>{integer(row.units || 0)} units</strong><span>{money(row.amount)}</span></div>{/each}</div>{:else}<div class="sa-empty">No product movement in this date range.</div>{/if}
        </section>
      {/if}
      <p class="sa-footnote">*Sales Analytics uses completed sales records only. This view reads the latest 500 invoices ordered by creation time; older invoices outside that window are not included. Sales returns and credit notes are not deducted here, so this is gross completed-sale value, not accounting net revenue.</p>
    {/if}
  {/if}
</div>

<style>
  .sa-page{display:grid;gap:16px;color:#25312b}  .sa-section-nav{display:flex;gap:6px;flex-wrap:wrap;position:sticky;top:0;z-index:5;padding:7px;background:#f7f9f6;border:1px solid #e5ebe5;border-radius:10px}.sa-section-nav button{border:1px solid #dfe6df;background:#fff;border-radius:7px;padding:6px 10px;font-size:10px;font-weight:700;color:#425348;cursor:pointer}.sa-section-nav button.active{background:#304b3b;color:#fff;border-color:#304b3b}.sa-section-nav button:focus-visible{outline:2px solid #6e9274;outline-offset:2px}.sa-section-hint{margin:0;padding:18px 12px;text-align:center;border:1px dashed #dfe6df;border-radius:10px;color:#879188;font-size:11px}.sa-payment-detail{border:1px solid #e5ebe5;border-radius:10px;padding:12px;background:#fbfcfa}.sa-payment-table{min-width:0}.sa-payment-table th:first-child,.sa-payment-table td:first-child{text-align:left}.sa-payment-kpis article{border-color:#dfe9df}.sa-click-row{cursor:pointer}.sa-click-row:hover{background:#f7faf6}.sa-detail-backdrop{position:fixed;inset:0;z-index:1000;background:rgba(19,31,23,.52);display:grid;place-items:center;padding:16px}.sa-detail-modal{width:min(1180px,100%);max-height:90vh;overflow:auto;background:#fff;border-radius:14px;padding:18px;box-shadow:0 20px 70px rgba(0,0,0,.22);display:grid;gap:15px}.sa-detail-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}.sa-detail-head h2{margin:0;color:#2c4032;font-size:21px}.sa-detail-head p:not(.sa-eyebrow){margin:5px 0 0;color:#829087;font-size:11px}.sa-detail-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px}.sa-detail-kpis>div{background:#f7f9f6;border:1px solid #e8eee7;border-radius:9px;padding:11px;display:grid;gap:5px}.sa-detail-kpis small{font-size:10px;color:#77847a}.sa-detail-kpis b{font-size:16px;color:#304638}.sa-line-table{min-width:1000px}.sa-detail-footer{display:flex;gap:12px;flex-wrap:wrap;padding:12px;background:#f7f9f6;border-radius:9px;font-size:11px;color:#68766d}.sa-detail-footer b{color:#304638}@media(max-width:650px){.sa-detail-backdrop{padding:6px}.sa-detail-modal{padding:12px;max-height:94vh}.sa-detail-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.sa-detail-kpis b{font-size:14px}}.sa-table-wrap{overflow-x:auto}.sa-profit-table{width:100%;border-collapse:collapse;min-width:950px;font-size:10px}.sa-profit-table th,.sa-profit-table td{padding:10px 9px;border-bottom:1px solid #edf0ec;text-align:right;white-space:nowrap}.sa-profit-table th:first-child,.sa-profit-table td:first-child{text-align:left}.sa-profit-table th{color:#78857b;font-size:9px;background:#f8faf7}.sa-profit-table td b{display:block;color:#33473a}.sa-profit-table td small{display:block;color:#909a91;font-size:9px;margin-top:3px}.sa-profit-table td span{padding:4px 6px;border-radius:5px;background:#eef3ed;color:#48634e}.sa-profit-table td span.sa-estimated{background:#fff4df;color:#96651f}.sa-profit-table td span.sa-incomplete{background:#fff0ed;color:#a64b39}.sa-heading{display:flex;justify-content:space-between;align-items:flex-end;gap:16px}.sa-eyebrow{font-size:10px;letter-spacing:1.3px;font-weight:800;color:#a45d32;margin:0 0 6px}.sa-heading h1{font-size:25px;margin:0;color:#26362c}.sa-heading p:not(.sa-eyebrow){margin:5px 0 0;color:#778179;font-size:12px}.sa-actions{display:flex;gap:8px}.sa-actions button,.sa-presets button{border:1px solid #dfe6df;background:#fff;border-radius:8px;padding:9px 12px;font-size:11px;font-weight:700;color:#425348;cursor:pointer}.sa-actions button:disabled{opacity:.5;cursor:not-allowed}.sa-actions .sa-primary{background:#304b3b;color:white;border-color:#304b3b}.sa-filter{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:#fff;border:1px solid #e5ebe5;border-radius:11px;padding:11px}.sa-presets{display:flex;gap:5px;flex-wrap:wrap}.sa-presets button{padding:7px 9px;font-size:10px}.sa-filter label{display:flex;align-items:center;gap:6px;font-size:10px;color:#6e7b71;font-weight:700}.sa-filter input{border:1px solid #dfe6df;border-radius:7px;padding:7px;font:inherit;color:#34483a}.sa-updated{margin-left:auto;font-size:10px;color:#8a958c}.sa-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.sa-kpis article,.sa-panel{background:#fff;border:1px solid #e5ebe5;border-radius:12px;padding:14px;min-width:0}.sa-kpis article{display:grid;gap:6px}.sa-kpis span{font-size:10px;color:#77837a;font-weight:700}.sa-kpis strong{font-size:22px;letter-spacing:-.4px;color:#293b30}.sa-kpis small{font-size:10px;color:#9aa39b}.sa-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.sa-panel-title{display:flex;justify-content:space-between;align-items:center;margin-bottom:15px}.sa-panel-title h2{font-size:13px;margin:0;color:#314438}.sa-panel-title p{font-size:10px;margin:4px 0 0;color:#89948b}.sa-wide{grid-column:span 2}.sa-trend{display:flex;align-items:stretch;gap:9px;min-height:180px;padding-top:8px}.sa-trend-col{flex:1;min-width:0;display:grid;grid-template-rows:18px 1fr 16px;gap:5px;text-align:center}.sa-trend-col>strong{font-size:9px;color:#68766c;white-space:nowrap}.sa-trend-col>small{font-size:9px;color:#89948b}.sa-trend-track{height:125px;display:flex;align-items:flex-end;justify-content:center;background:#f5f7f4;border-radius:6px 6px 2px 2px;overflow:hidden}.sa-trend-track i{display:block;width:65%;min-height:4px;background:linear-gradient(180deg,#8aa88d,#3f684d);border-radius:5px 5px 0 0}.sa-bar-row{display:grid;gap:6px;margin:13px 0}.sa-bar-row>div:first-child{display:flex;justify-content:space-between;gap:8px}.sa-bar-row b{font-size:10px;color:#405247}.sa-bar-row span{font-size:9px;color:#879188;text-align:right}.sa-bar{height:7px;background:#f0f3ef;border-radius:9px;overflow:hidden}.sa-bar i{display:block;height:100%;background:#6e9274;border-radius:9px}.sa-bar.payment i{background:#c38a5c}.sa-products{display:grid;gap:12px}.sa-product-row{display:grid;grid-template-columns:24px minmax(100px,1fr) 70px 100px;align-items:center;gap:10px}.sa-rank{width:22px;height:22px;display:grid;place-items:center;border-radius:7px;background:#f1f5f0;color:#5d765f;font-size:10px;font-weight:800}.sa-product-info{display:grid;gap:6px;min-width:0}.sa-product-info b{font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sa-product-row>strong,.sa-product-row>span:last-child{text-align:right;font-size:10px;color:#69766d}.sa-footnote{font-size:10px;line-height:1.5;color:#8b968d;margin:0}.sa-empty{padding:28px 12px;text-align:center;color:#89948b;font-size:11px}.sa-alert{padding:12px;border:1px solid #f0d5c9;background:#fff7f3;color:#9b4c32;border-radius:9px;font-size:11px}@media(max-width:900px){.sa-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.sa-grid{grid-template-columns:1fr}.sa-wide{grid-column:auto}}@media(max-width:600px){.sa-heading{align-items:flex-start;flex-direction:column}.sa-actions{width:100%}.sa-actions button{flex:1}.sa-filter{align-items:flex-start}.sa-updated{width:100%;margin-left:0}.sa-trend{gap:4px}.sa-trend-col>strong{font-size:8px}.sa-product-row{grid-template-columns:22px minmax(70px,1fr) 55px 75px;gap:6px}.sa-product-row>strong,.sa-product-row>span:last-child{font-size:9px}}
.sa-page{gap:12px;min-width:0}.sa-heading{align-items:center;gap:9px}.sa-heading h1{font:800 27px Manrope,sans-serif;letter-spacing:-.04em;margin:0;color:#26392e}.sa-actions{flex-wrap:wrap;gap:6px}.sa-actions button{min-height:42px;font-size:12px;white-space:nowrap}.sa-filter{border-radius:14px;min-width:0}.sa-section-nav{gap:5px;border-radius:12px;padding:5px}.sa-section-nav button{min-height:42px;border-radius:9px;font-size:12px}.sa-kpis article,.sa-panel{border-radius:14px;min-width:0}.sa-kpis article strong{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.sa-bill-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.sa-bill-toolbar input{border:1px solid #dfe7df;border-radius:10px;padding:10px 12px;width:min(350px,100%);min-height:44px;min-width:0;font:inherit;font-size:14px}.sa-bill-toolbar>span{font-size:11px;color:#617268}.sa-bill-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;align-items:start}.sa-bill-card{border:1px solid #e0e9e0;border-radius:12px;background:#fff;overflow:hidden;min-width:0}.sa-bill-open{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;text-align:left;width:100%;min-width:0;padding:11px;border:0;background:#fff}.sa-bill-open>div{display:grid;gap:4px;min-width:0}.sa-bill-open>div strong{font-size:14px;color:#26392e;overflow-wrap:anywhere}.sa-bill-open>div small{color:#617268;font-size:11px;overflow-wrap:anywhere}.sa-bill-value{display:grid;justify-items:end;gap:5px;max-width:45%;text-align:right;min-width:0}.sa-bill-value>b{font-variant-numeric:tabular-nums;color:#315d45;overflow-wrap:anywhere;font-size:15px}.sa-bill-value>span:not(.sa-bill-arrow){font-size:10px;color:#315d45;background:#edf5ee;border-radius:7px;padding:5px 6px;text-align:center}.sa-bill-value>span.sa-estimated{background:#fff1da;color:#79561b}.sa-bill-value>span.sa-incomplete{background:#fff0ed;color:#943f32}.sa-bill-arrow{display:grid;place-items:center;width:24px;height:24px;border-radius:8px;background:#edf5ee;color:#315d45;font-size:17px}.sa-bill-figures{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;border-top:1px solid #e4ece5;background:#f8faf8;margin:0;padding:10px}.sa-bill-figures div{min-width:0}.sa-bill-figures dt{font-size:10px;color:#617268}.sa-bill-figures dd{margin:4px 0 0;font-size:12px;font-weight:700;color:#20382a;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
@media(max-width:950px){.sa-bill-grid{grid-template-columns:minmax(0,1fr)}.sa-heading h1{font-size:23px}.sa-heading{flex-wrap:wrap}.sa-section-nav{position:static}}@media(max-width:650px){.sa-heading h1{font-size:21px}.sa-section-nav button{font-size:11px;min-height:40px}.sa-bill-toolbar input{font-size:16px}.sa-bill-open{padding:9px}.sa-bill-figures{padding:9px;gap:6px}.sa-bill-figures dd{font-size:11px}}
</style>
