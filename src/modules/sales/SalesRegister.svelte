<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, getDoc, getDocs, limit, orderBy, query, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type SaleItem = {
    productId?: string; sku?: string; productName?: string; unit?: string;
    quantity?: number; unitPrice?: number; masterUnitPrice?: number; lineTotal?: number; gstRate?: number; gstSnapshot?: Record<string, unknown>; isFree?: boolean; lineType?: string; saleUnit?: string; stockQuantity?: number; piecesPerPack?: number;
  };
  type Sale = {
    id: string; invoiceNo: string; channel: string; status: string; paymentMode: string;
    customerName: string; customerMobile: string; customerAddress?: string; customerState?: string; customerStateCode?: string; customerGstin?: string; items: SaleItem[];
    subtotal: number; total: number; currency: string; saleDate: string;
    createdAt?: unknown; createdBy: string;
    paymentTerminal?: { provider?: string; integrationStatus?: string; transactionReference?: string; rrn?: string; approvalCode?: string; cardLast4?: string; recordedAt?: unknown; recordedBy?: string };
  };

  let sales = $state<Sale[]>([]);
  let loading = $state(true);
  let authorized = $state(false);
  let error = $state('');
  let searchText = $state('');
  let channelFilter = $state('all');
  let paymentFilter = $state('all');
  let statusFilter = $state('all');
  let fromDate = $state('');
  let toDate = $state('');
  let selectedSale = $state<Sale | null>(null);
  let showDetails = $state(false);
  let showMobileFilters = $state(false);
  let canEditInvoices = $state(false);
  let editingInvoice = $state(false);
  let savingInvoice = $state(false);
  let editError = $state('');
  let editReason = $state('');
  let editChannel = $state<'store' | 'b2b' | 'online' | 'exhibition'>('store');
  let editCustomerName = $state('');
  let editCustomerMobile = $state('');
  let editCustomerAddress = $state('');
  let editCustomerState = $state('');
  let editCustomerStateCode = $state('');
  let editCustomerGstin = $state('');
  let editItems = $state<Array<SaleItem & { quantity: number; unitPrice: number; gstRate: number }>>([]);

  const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value || 0);
  const timestampDate = (value: unknown): Date | null => {
    if (value && typeof value === 'object' && 'toDate' in value && typeof (value as {toDate?: unknown}).toDate === 'function') {
      return (value as {toDate: () => Date}).toDate();
    }
    return null;
  };
  const displayDate = (sale: Sale) => {
    const date = timestampDate(sale.createdAt);
    if (date) return date.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    return sale.saleDate || '—';
  };
  const filteredSales = $derived(sales.filter(sale => {
    const term = searchText.trim().toLowerCase();
    const matchesSearch = !term || [sale.invoiceNo, sale.customerName, sale.customerMobile, sale.channel, ...sale.items.map(item => `${item.productName ?? ''} ${item.sku ?? ''}`)].join(' ').toLowerCase().includes(term);
    const matchesChannel = channelFilter === 'all' || sale.channel === channelFilter;
    const matchesPayment = paymentFilter === 'all' || sale.paymentMode === paymentFilter;
    const matchesStatus = statusFilter === 'all' || sale.status === statusFilter;
    const date = sale.saleDate || timestampDate(sale.createdAt)?.toISOString().slice(0, 10) || '';
    const matchesFrom = !fromDate || date >= fromDate;
    const matchesTo = !toDate || date <= toDate;
    return matchesSearch && matchesChannel && matchesPayment && matchesStatus && matchesFrom && matchesTo;
  }));
  const totalSales = $derived(filteredSales.reduce((sum, sale) => sum + Number(sale.total ?? sale.subtotal ?? 0), 0));
  const totalUnits = $derived(filteredSales.reduce((sum, sale) => sum + sale.items.reduce((n, item) => n + Number(item.quantity ?? 0), 0), 0));
  const completedCount = $derived(filteredSales.filter(sale => sale.status === 'completed').length);

  async function loadSales() {
    loading = true; error = '';
    canEditInvoices = false;
    if (!db || !auth?.currentUser) {
      authorized = false; loading = false; error = 'Sign in with an active WELLWITH OS account assigned to the Sales Register.'; return;
    }
    try {
      const profile = await Promise.race([
        getDoc(doc(db, 'users', auth.currentUser.uid)),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Unable to load your user permissions from Firestore. Check your connection and try Refresh again.')), 15000))
      ]);
      if (!profile.exists() || !canAccessModule(profile.data().role, 'sales') || profile.data().status !== 'active') {
        authorized = false; throw new Error('Your assigned role does not have access to Sales Register.');
      }
      authorized = true;
      const role = String(profile.data().role ?? '').trim().toLowerCase();
      canEditInvoices = ['super_admin', 'owner', 'manager'].includes(role);
      const snapshot = await Promise.race([
        getDocs(query(collection(db, 'sales'), orderBy('createdAt', 'desc'), limit(500))),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Sales Register is taking too long to connect to Firestore. Check your internet connection and Firestore status, then press Refresh.')), 15000))
      ]);
      sales = snapshot.docs.map(d => {
        const v = d.data();
        const items = Array.isArray(v.items) ? v.items.map((item: Record<string, unknown>) => ({
          productId: String(item.productId ?? ''), sku: String(item.sku ?? ''),
          productName: String(item.productName ?? ''), unit: String(item.unit ?? 'pcs'),
          quantity: Number(item.quantity ?? 0), unitPrice: Number(item.unitPrice ?? 0),
          lineTotal: Number(item.lineTotal ?? 0), gstRate: Number(item.gstRate ?? 0),
          masterUnitPrice: Number(item.masterUnitPrice ?? item.unitPrice ?? 0),
          gstSnapshot: item.gstSnapshot && typeof item.gstSnapshot === 'object' ? item.gstSnapshot as Record<string, unknown> : undefined,
          isFree: item.isFree === true, lineType: String(item.lineType ?? ''),
          saleUnit: String(item.saleUnit ?? ''), stockQuantity: Number(item.stockQuantity ?? item.quantity ?? 0),
          piecesPerPack: Number(item.piecesPerPack ?? 0)
        })) : [];
        return {
          id: d.id, invoiceNo: String(v.invoiceNo ?? d.id), channel: String(v.channel ?? 'store'),
          status: String(v.status ?? 'unknown'), paymentMode: String(v.paymentMode ?? '—'),
          customerName: String(v.customerName ?? ''), customerMobile: String(v.customerMobile ?? ''), customerAddress: String(v.customerAddress ?? ''), customerState: String(v.customerState ?? ''), customerStateCode: String(v.customerStateCode ?? ''), customerGstin: String(v.customerGstin ?? ''),
          items, subtotal: Number(v.subtotal ?? 0), total: Number(v.total ?? v.subtotal ?? 0),
          currency: String(v.currency ?? 'INR'), saleDate: String(v.saleDate ?? ''),
          createdAt: v.createdAt, createdBy: String(v.createdBy ?? ''),
          paymentTerminal: v.paymentTerminal && typeof v.paymentTerminal === 'object' ? {
            provider: String(v.paymentTerminal.provider ?? ''), integrationStatus: String(v.paymentTerminal.integrationStatus ?? ''),
            transactionReference: String(v.paymentTerminal.transactionReference ?? ''), rrn: String(v.paymentTerminal.rrn ?? ''),
            approvalCode: String(v.paymentTerminal.approvalCode ?? ''), cardLast4: String(v.paymentTerminal.cardLast4 ?? ''),
            recordedAt: v.paymentTerminal.recordedAt, recordedBy: String(v.paymentTerminal.recordedBy ?? '')
          } : undefined
        };
      });
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to load sales records.';
    } finally { loading = false; }
  }

  function openDetails(sale: Sale) { selectedSale = sale; showDetails = true; }
  function closeDetails() { showDetails = false; selectedSale = null; editingInvoice = false; editError = ''; }
  function beginEditInvoice() {
    if (!selectedSale || !canEditInvoices) return;
    editError = ''; editReason = '';
    editChannel = (['store','b2b','online','exhibition'].includes(selectedSale.channel) ? selectedSale.channel : 'store') as 'store' | 'b2b' | 'online' | 'exhibition';
    editCustomerName = selectedSale.customerName;
    editCustomerMobile = selectedSale.customerMobile;
    editCustomerAddress = selectedSale.customerAddress ?? '';
    editCustomerState = selectedSale.customerState ?? '';
    editCustomerStateCode = selectedSale.customerStateCode ?? '';
    editCustomerGstin = selectedSale.customerGstin ?? '';
    editItems = selectedSale.items.map(item => ({ ...item, quantity: Number(item.quantity ?? 0), unitPrice: Number(item.unitPrice ?? 0), gstRate: Number(item.gstRate ?? 0) }));
    editingInvoice = true;
  }
  function cancelEditInvoice() { editingInvoice = false; editError = ''; }
  async function saveInvoiceEdits() {
    if (!selectedSale || !db || !auth?.currentUser || !canEditInvoices || savingInvoice) return;
    if (!['store','b2b','online','exhibition'].includes(editChannel)) { editError = 'Select a valid sales channel.'; return; }
    if (editReason.trim().length < 8) { editError = 'Enter an edit reason of at least 8 characters.'; return; }
    if (!editCustomerName.trim()) { editError = 'Customer name is required.'; return; }
    if (editCustomerMobile.trim() && !/^[0-9+() -]{8,18}$/.test(editCustomerMobile.trim())) { editError = 'Enter a valid customer mobile number.'; return; }
    if (!editItems.length || editItems.some(item => !item.productId || !(Number(item.quantity) > 0) || !(Number(item.unitPrice) >= 0) || !(Number(item.gstRate) >= 0 && Number(item.gstRate) <= 100))) { editError = 'Check each invoice line. Product and quantity are locked; price and GST must be valid.'; return; }
    const newTotal = Math.round(editItems.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0) * 100) / 100;
    const oldTotal = Number(selectedSale.total ?? selectedSale.subtotal ?? 0);
    const hasFinancialChange = Math.abs(newTotal - oldTotal) > 0.009 || editItems.some((item, index) => Math.abs(Number(item.unitPrice) - Number(selectedSale!.items[index]?.unitPrice ?? 0)) > 0.0001 || Math.abs(Number(item.gstRate) - Number(selectedSale!.items[index]?.gstRate ?? 0)) > 0.0001);
    savingInvoice = true; editError = '';
    try {
      const saleRef = doc(db, 'sales', selectedSale.id);
      const auditRef = doc(collection(db, 'salesEditHistory'));
      await runTransaction(db, async tx => {
        const fresh = await tx.get(saleRef);
        if (!fresh.exists()) throw new Error('Invoice no longer exists. Refresh the register.');
        const current = fresh.data();
        if (String(current.invoiceNo ?? '') !== selectedSale!.invoiceNo || String(current.status ?? '') !== 'completed') throw new Error('Only the original completed invoice can be edited.');
        if (Number(current.creditNoteAmount ?? 0) > 0 || current.lastCreditNoteId || current.lastSalesReturnId) throw new Error('This invoice has a return or credit-note adjustment. Use the formal adjustment workflow instead.');
        const paid = Number(current.paidAmount ?? (['credit', 'cod'].includes(String(current.paymentMode ?? '').toLowerCase()) ? 0 : current.total ?? 0));
        if (hasFinancialChange && paid > 0) throw new Error('This invoice has a recorded payment. Customer details can be corrected, but changing its value requires a formal credit/debit adjustment.');
        const placeCode = String(editCustomerStateCode || current.customerStateCode || '29');
        if (paid > 0 && placeCode !== String(current.customerStateCode || '29')) throw new Error('GST place-of-supply cannot be changed after payment. Use a formal tax adjustment.');
        const intraState = placeCode === '29';
        const revisedItems = editItems.map(item => {
          const gross = Math.round(Number(item.quantity) * Number(item.unitPrice) * 100) / 100;
          const rate = Number(item.gstRate);
          const taxable = Math.round((rate > 0 ? gross / (1 + rate / 100) : gross) * 100) / 100;
          const tax = Math.round((gross - taxable) * 100) / 100;
          const cgst = rate > 0 && intraState ? Math.round(tax / 2 * 100) / 100 : 0;
          const sgst = rate > 0 && intraState ? Math.round((tax - cgst) * 100) / 100 : 0;
          const igst = rate > 0 && !intraState ? tax : 0;
          return { ...item, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice), lineTotal: gross, gstRate: rate, gstSnapshot: { calculation: 'inclusive', placeOfSupplyStateCode: placeCode, taxType: rate <= 0 ? 'none' : intraState ? 'cgst_sgst' : 'igst', taxableValue: taxable, cgst, sgst, igst, totalTax: tax, grossValue: gross } };
        });
        const gst = revisedItems.reduce((a, item) => { const g = item.gstSnapshot as unknown as Record<string, number>; a.taxableValue += g.taxableValue; a.cgst += g.cgst; a.sgst += g.sgst; a.igst += g.igst; a.totalTax += g.totalTax; return a; }, { taxableValue:0, cgst:0, sgst:0, igst:0, totalTax:0 });
        const calculatedTotal = Math.round(revisedItems.reduce((sum, item) => sum + Number(item.lineTotal ?? 0), 0) * 100) / 100;
        if (paid > 0 && hasFinancialChange) throw new Error('This invoice has a recorded payment. Its value cannot be changed here; use a formal credit/debit adjustment.');
        const updatedTotal = paid > 0 ? oldTotal : calculatedTotal;
        const finalItems = paid > 0 ? current.items : revisedItems;
        const before = { channel: current.channel ?? 'store', customerName: current.customerName ?? '', customerMobile: current.customerMobile ?? '', customerAddress: current.customerAddress ?? '', customerState: current.customerState ?? '', customerStateCode: current.customerStateCode ?? '', customerGstin: current.customerGstin ?? '', items: current.items ?? [], subtotal: current.subtotal ?? 0, total: current.total ?? 0, gstSnapshot: current.gstSnapshot ?? null };
        const after = { channel: editChannel, customerName: editCustomerName.trim(), customerMobile: editCustomerMobile.trim(), customerAddress: editCustomerAddress.trim(), customerState: editCustomerState.trim(), customerStateCode: placeCode, customerGstin: editCustomerGstin.trim(), items: finalItems, subtotal: updatedTotal, total: updatedTotal, gstSnapshot: paid > 0 ? (current.gstSnapshot ?? null) : { version: 1, calculation: 'inclusive', sellerStateCode: '29', placeOfSupplyStateCode: placeCode, taxType: gst.igst > 0 ? 'igst' : gst.cgst > 0 || gst.sgst > 0 ? 'cgst_sgst' : 'none', ...gst, grossValue: updatedTotal, capturedAt: serverTimestamp() } };
        tx.set(auditRef, { saleId: selectedSale!.id, invoiceNo: selectedSale!.invoiceNo, reason: editReason.trim(), before, after, createdAt: serverTimestamp(), createdBy: auth!.currentUser!.uid });
        tx.update(saleRef, { ...after, ...(hasFinancialChange ? { balanceDue: Math.max(0, updatedTotal - paid), netBalanceDue: Math.max(0, updatedTotal - paid), paymentStatus: updatedTotal <= paid ? 'paid' : paid > 0 ? 'partial' : 'unpaid' } : {}), lastEditHistoryId: auditRef.id, updatedAt: serverTimestamp(), updatedBy: auth!.currentUser!.uid });
      });
      await loadSales();
      const refreshed = sales.find(sale => sale.id === selectedSale!.id);
      if (refreshed) selectedSale = refreshed;
      editingInvoice = false; editReason = '';
    } catch (e) {
      editError = e instanceof Error ? e.message : 'Unable to save invoice correction.';
    } finally { savingInvoice = false; }
  }
  function clearFilters() { searchText = ''; channelFilter = 'all'; paymentFilter = 'all'; statusFilter = 'all'; fromDate = ''; toDate = ''; }
  function csvCell(value: unknown) { return `"${String(value ?? '').replace(/"/g, '""')}"`; }
  function exportCsv() {
    const rows: string[][] = [['Invoice', 'Date', 'Channel', 'Customer', 'Mobile', 'Payment mode', 'Payment provider', 'Terminal reference', 'RRN', 'Approval code', 'Card last 4', 'Payment recording status', 'Status', 'Items', 'Units', 'Subtotal', 'Total']];
    for (const sale of filteredSales) rows.push([
      sale.invoiceNo, sale.saleDate || displayDate(sale), sale.channel, sale.customerName, sale.customerMobile,
      sale.paymentMode, sale.paymentTerminal?.provider ?? '', sale.paymentTerminal?.transactionReference ?? '', sale.paymentTerminal?.rrn ?? '',
      sale.paymentTerminal?.approvalCode ?? '', sale.paymentTerminal?.cardLast4 ?? '', sale.paymentTerminal?.integrationStatus ?? '', sale.status,
      sale.items.map(item => `${item.productName} (${item.sku}) x ${item.quantity}`).join('; '),
      String(sale.items.reduce((n, item) => n + Number(item.quantity ?? 0), 0)), String(sale.subtotal), String(sale.total)
    ]);
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = url; link.download = `wellwith-sales-register-${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  }

  if (auth) observeComponentAuth(auth, () => { void loadSales(); });
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
</script>

<div class="page-heading">
  <div><p class="eyebrow">SALES & CUSTOMERS</p><h1>Sales Register</h1><p class="muted">Search invoices, review completed sales and export filtered records.</p></div>
  <button class="refresh-button" onclick={loadSales} disabled={loading}>{loading ? 'Loading…' : '↻ Refresh'}</button>
</div>

{#if error}<div class="sr-message error">{error}</div>{/if}
{#if authorized}
  <div class="sr-metrics">
    <div class="sr-metric"><span>Invoices shown</span><strong>{filteredSales.length}</strong></div>
    <div class="sr-metric"><span>Completed invoices</span><strong>{completedCount}</strong></div>
    <div class="sr-metric"><span>Units sold</span><strong>{totalUnits}</strong></div>
    <div class="sr-metric"><span>Sales value</span><strong>{money(totalSales)}</strong></div>
  </div>

  <section class="sr-panel">
    <button class="sr-mobile-filter-toggle" aria-expanded={showMobileFilters} onclick={() => showMobileFilters = !showMobileFilters}>
      <span>⌕</span> Filters {#if [channelFilter, paymentFilter, statusFilter].some(value => value !== 'all') || fromDate || toDate}<i class="sr-filter-active-dot"></i>{/if}
      <span class="sr-filter-chevron">{showMobileFilters ? '−' : '+'}</span>
    </button>
    <div class:sr-filters-expanded={showMobileFilters} class="sr-filter-area">
    <div class="sr-toolbar">
      <input aria-label="Search sales" bind:value={searchText} placeholder="Search invoice, customer, mobile, product or SKU…" />
      <select aria-label="Sales channel" bind:value={channelFilter}><option value="all">All channels</option><option value="store">Store</option><option value="b2b">B2B</option><option value="online">Online</option></select>
      <select aria-label="Payment mode" bind:value={paymentFilter}><option value="all">All payments</option><option>UPI</option><option>Cash</option><option>Card</option><option>Bank transfer</option></select>
      <select aria-label="Status" bind:value={statusFilter}><option value="all">All statuses</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="refunded">Refunded</option></select>
    </div>
    <div class="sr-toolbar sr-dates">
      <label>From <input type="date" bind:value={fromDate} /></label>
      <label>To <input type="date" bind:value={toDate} /></label>
      <button class="subtle-button" onclick={clearFilters}>Clear filters</button>
      <span class="toolbar-spacer"></span>
      <button class="export-button" onclick={exportCsv} disabled={filteredSales.length === 0}>Export CSV</button>
    </div>
    </div>

    {#if loading}
      <div class="sr-empty">Loading sales records…</div>
    {:else if !authorized}
      <div class="sr-empty">Sales Register access unavailable.</div>
    {:else if filteredSales.length === 0}
      <div class="sr-empty"><strong>No sales found</strong><span>Try changing your filters or complete a sale in Point of Sale.</span></div>
    {:else}
      <div class="sr-table-wrap">
        <table class="sr-table">
          <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Channel</th><th>Payment</th><th>Units</th><th>Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {#each filteredSales as sale (sale.id)}
              <tr>
                <td data-label="Invoice"><strong>{sale.invoiceNo}</strong></td>
                <td data-label="Date">{displayDate(sale)}</td>
                <td data-label="Customer"><strong>{sale.customerName || 'Walk-in customer'}</strong>{#if sale.customerMobile}<small>{sale.customerMobile}</small>{/if}</td>
                <td data-label="Channel"><span class="channel-pill">{sale.channel.toUpperCase()}</span></td>
                <td data-label="Payment">{sale.paymentMode}</td>
                <td data-label="Units">{sale.items.reduce((n, item) => n + Number(item.quantity ?? 0), 0)}</td>
                <td data-label="Total" class="amount">{money(sale.total)}</td>
                <td data-label="Status"><span class:status-complete={sale.status === 'completed'} class="status-pill">{sale.status}</span></td>
                <td data-label="Action"><button class="view-button" onclick={() => openDetails(sale)}>View</button></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="sr-mobile-sales-list" aria-label="Sales invoices">
        {#each filteredSales as sale (sale.id)}
          <button class="sr-mobile-sale-row" onclick={() => openDetails(sale)}>
            <span class="sr-mobile-sale-main">
              <strong>{sale.invoiceNo}</strong>
              <small>{sale.customerName || 'Walk-in customer'}{sale.saleDate ? ` · ${displayDate(sale)}` : ''}</small>
            </span>
            <strong class="sr-mobile-sale-amount">{money(sale.total)}</strong>
          </button>
        {/each}
      </div>
      <div class="sr-footnote">Showing {filteredSales.length} of up to 500 most recent Firestore sales records.</div>
    {/if}
  </section>
{/if}

{#if showDetails && selectedSale}
  <div class="sr-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeDetails(); }}>
    <dialog class="sr-drawer" open aria-label="Sale details">
      <div class="drawer-head"><div><p class="eyebrow">SALE DETAILS</p><h2>{selectedSale.invoiceNo}</h2><p class="muted">{displayDate(selectedSale)}</p></div><button class="close-button" onclick={closeDetails}>Close</button></div>
      {#if canEditInvoices && !editingInvoice}
        <div class="invoice-edit-toolbar"><button class="invoice-edit-button" onclick={beginEditInvoice}>✎ Edit invoice</button></div>
      {/if}
      {#if editingInvoice}
        <section class="invoice-edit-form">
          <div class="invoice-edit-warning"><strong>Controlled invoice correction</strong><span>Product and quantity changes, payment changes and invoice-number changes are locked. Channel corrections preserve the original invoice number, payment and stock movements. Price/GST changes are blocked when payment has already been recorded.</span></div>
          {#if editError}<p class="sr-message error">{editError}</p>{/if}
          <h3>Sales channel correction</h3>
          <label>Correct sales channel<select bind:value={editChannel}><option value="store">Store</option><option value="online">Online / D2C</option><option value="b2b">B2B</option><option value="exhibition">Exhibition</option></select></label>
          <p class="invoice-edit-hint">This corrects the channel used for reporting. The original invoice number, billed prices, payment records and stock movements remain unchanged.</p>
          <h3>Customer details</h3>
          <label>Customer name<input bind:value={editCustomerName} /></label>
          <label>Mobile<input bind:value={editCustomerMobile} inputmode="tel" /></label>
          <label>Address<textarea bind:value={editCustomerAddress} rows="2"></textarea></label>
          <div class="invoice-edit-grid">
            <label>State<input bind:value={editCustomerState} /></label>
            <label>State code<input bind:value={editCustomerStateCode} /></label>
          </div>
          <label>GSTIN<input bind:value={editCustomerGstin} /></label>
          <h3>Invoice items — price and GST correction</h3>
          {#each editItems as item, index}
            <div class="invoice-edit-line">
              <strong>{item.productName} <small>({item.sku})</small></strong>
              <div class="invoice-edit-grid">
                <label>Quantity (locked)<input value={item.quantity} disabled /></label>
                <label>Unit price<input type="number" min="0" step="0.01" bind:value={item.unitPrice} /></label>
                <label>GST %<input type="number" min="0" max="100" step="0.01" bind:value={item.gstRate} /></label>
                <label>Line total<input value={money(Number(item.quantity) * Number(item.unitPrice))} disabled /></label>
              </div>
            </div>
          {/each}
          <label>Reason for correction<textarea bind:value={editReason} rows="2" placeholder="Explain why this invoice needs correction (minimum 8 characters)"></textarea></label>
          <div class="invoice-edit-actions">
            <button class="close-button" onclick={cancelEditInvoice} disabled={savingInvoice}>Cancel</button>
            <button class="invoice-edit-save" onclick={saveInvoiceEdits} disabled={savingInvoice}>{savingInvoice ? 'Saving…' : 'Save correction'}</button>
          </div>
        </section>
      {:else}
      <div class="drawer-meta"><div><span>Customer</span><strong>{selectedSale.customerName || 'Walk-in customer'}</strong></div><div><span>Mobile</span><strong>{selectedSale.customerMobile || '—'}</strong></div><div><span>Channel</span><strong>{selectedSale.channel.toUpperCase()}</strong></div><div><span>Payment</span><strong>{selectedSale.paymentMode}</strong></div><div><span>Status</span><strong>{selectedSale.status}</strong></div></div>
      {#if selectedSale.paymentMode.toLowerCase() === 'card'}
        <section class="terminal-detail" aria-label="Card terminal payment details">
          <div class="terminal-detail-head"><div><p class="eyebrow">CARD PAYMENT TRACE</p><h3>Terminal details</h3></div><span class="terminal-status">{selectedSale.paymentTerminal?.integrationStatus === 'manual_terminal_confirmation' ? 'Manual terminal confirmation' : selectedSale.paymentTerminal ? 'Recorded' : 'No terminal details'}</span></div>
          {#if selectedSale.paymentTerminal}
            <div class="terminal-grid">
              <div><span>Provider</span><strong>{selectedSale.paymentTerminal.provider || '—'}</strong></div>
              <div><span>Transaction reference</span><strong class="terminal-ref">{selectedSale.paymentTerminal.transactionReference || '—'}</strong></div>
              <div><span>RRN</span><strong>{selectedSale.paymentTerminal.rrn || '—'}</strong></div>
              <div><span>Approval code</span><strong>{selectedSale.paymentTerminal.approvalCode || '—'}</strong></div>
              <div><span>Card last four</span><strong>{selectedSale.paymentTerminal.cardLast4 ? `•••• ${selectedSale.paymentTerminal.cardLast4}` : '—'}</strong></div>
              <div><span>Recorded by</span><strong>{selectedSale.paymentTerminal.recordedBy || '—'}</strong></div>
            </div>
            <p class="terminal-disclaimer">This is the terminal information manually recorded at POS. It is not independent confirmation of Paytm settlement.</p>
          {:else}
            <p class="terminal-disclaimer">No terminal reference was saved with this invoice. This may be a legacy card sale.</p>
          {/if}
        </section>
      {/if}
      <h3>Items</h3>
      <div class="sr-table-wrap"><table class="sr-table detail-table"><thead><tr><th>Product</th><th>SKU</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>
        {#each selectedSale.items as item, i (`${item.productId}-${i}`)}<tr><td>{item.productName}</td><td>{item.sku}</td><td>{item.quantity} {item.unit}</td><td>{money(Number(item.unitPrice ?? 0))}</td><td class="amount">{money(Number(item.lineTotal ?? 0))}</td></tr>{/each}
      </tbody></table></div>
      <div class="drawer-total"><span>Total</span><strong>{money(selectedSale.total)}</strong></div>
      <p class="drawer-note">This screen is read-only. Cancellations, refunds and stock reversals will be handled through controlled workflows in a later release.</p>
      {/if}
    </dialog>
  </div>
{/if}

<style>
  .terminal-detail{margin:8px 0 18px;padding:14px;border:1px solid #e4eae4;border-radius:10px;background:#f8faf7}.terminal-detail-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}.terminal-detail-head h3{margin:2px 0 0}.terminal-status{display:inline-flex;padding:5px 8px;border-radius:20px;background:#eaf2eb;color:#315d45;font-size:9px;font-weight:700}.terminal-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.terminal-grid span,.terminal-grid strong{display:block}.terminal-grid span{font-size:9px;color:#849087;margin-bottom:4px}.terminal-grid strong{font-size:11px;color:#2c3b31;overflow-wrap:anywhere}.terminal-ref{user-select:text}.terminal-disclaimer{margin:12px 0 0;padding-top:9px;border-top:1px solid #e5ebe4;color:#7a857d;font-size:9px;line-height:1.5}
  .refresh-button,.export-button,.subtle-button,.view-button,.close-button{border:1px solid #e4eae4;border-radius:8px;background:#fff;color:#315d45;padding:10px 13px;font-size:11px;font-weight:700}.refresh-button:disabled,.export-button:disabled{opacity:.5;cursor:not-allowed}
  .sr-message{padding:12px 14px;border-radius:8px;font-size:12px;margin-bottom:14px}.sr-message.error{background:#fff0ed;color:#b44532}
  .sr-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:15px}.sr-metric{background:#fff;border:1px solid #e8ece7;border-radius:10px;padding:15px}.sr-metric span{display:block;font-size:10px;color:#7a857d}.sr-metric strong{display:block;font:800 22px Manrope;margin-top:10px;overflow-wrap:anywhere}
  .sr-panel{background:#fff;border:1px solid #e8ece7;border-radius:11px;padding:17px}.sr-toolbar{display:grid;grid-template-columns:minmax(220px,1.8fr) repeat(3,minmax(130px,.7fr));gap:9px;margin-bottom:10px}.sr-toolbar input,.sr-toolbar select{min-width:0;width:100%;border:1px solid #e4eae4;border-radius:8px;padding:10px 11px;font:inherit;font-size:11px;background:#fff;color:#344239}.sr-dates{grid-template-columns:160px 160px auto 1fr auto;align-items:end;margin-bottom:15px}.sr-dates label{font-size:10px;color:#7a857d}.sr-dates label input{display:block;margin-top:5px}.toolbar-spacer{min-width:0}.export-button{background:#315d45;color:#fff;border-color:#315d45}
  .sr-table-wrap{width:100%;overflow:auto}.sr-table{width:100%;border-collapse:collapse;white-space:nowrap;font-size:10px}.sr-table th{text-align:left;background:#f7f9f6;color:#7a857d;font-weight:600;padding:11px 9px}.sr-table td{padding:13px 9px;border-top:1px solid #edf0ec;color:#47544b}.sr-table td strong{display:block;color:#26352b;font-weight:700}.sr-table td small{display:block;color:#8a948c;margin-top:4px}.amount{font-weight:700;color:#26352b!important}.channel-pill,.status-pill{display:inline-block;border-radius:20px;padding:5px 8px;background:#f0f3ef;color:#59675d;font-size:9px}.status-complete{background:#eaf4ec;color:#39734a}.view-button{padding:6px 9px}.sr-empty{min-height:170px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;color:#849087;font-size:11px;text-align:center}.sr-empty strong{font-size:13px;color:#35443a}.sr-footnote{font-size:10px;color:#8a948c;padding-top:12px}.sr-overlay{position:fixed;inset:0;background:#17241b66;z-index:20;display:flex;justify-content:flex-end}.sr-drawer{width:min(720px,100%);height:100%;overflow:auto;background:#fff;padding:26px;box-shadow:-12px 0 40px #17241b22}.drawer-head{display:flex;align-items:flex-start;justify-content:space-between;padding-bottom:18px;border-bottom:1px solid #e8ece7}.drawer-head h2{font:800 20px Manrope;margin:0}.drawer-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px;padding:20px 0}.drawer-meta span,.drawer-meta strong{display:block}.drawer-meta span{font-size:10px;color:#849087;margin-bottom:5px}.drawer-meta strong{font-size:12px;color:#2c3b31}.sr-drawer h3{font:700 14px Manrope;margin:10px 0}.drawer-total{display:flex;justify-content:space-between;padding:18px 0;border-top:1px solid #e8ece7;margin-top:10px;font-size:13px}.drawer-total strong{font:800 18px Manrope}.drawer-note{background:#f7f9f6;padding:12px;border-radius:8px;color:#7a857d;font-size:10px;line-height:1.5}
  @media(max-width:1000px){.sr-toolbar{grid-template-columns:1fr 1fr}.sr-dates{grid-template-columns:1fr 1fr auto}.toolbar-spacer{display:none}.sr-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
  .sr-mobile-sales-list{display:none}
  .sr-mobile-filter-toggle{display:none}
  @media(max-width:600px){
    .sr-panel{padding:9px;border-radius:9px}.sr-metrics{gap:6px;margin-bottom:8px}.sr-metric{padding:8px;border-radius:8px}.sr-metric span{font-size:9px}.sr-metric strong{font-size:16px;margin-top:5px}
    .sr-mobile-filter-toggle{display:flex;align-items:center;gap:7px;width:100%;min-height:38px;margin:0 0 8px;padding:7px 10px;border:1px solid #e4eae4;border-radius:8px;background:#f8faf7;color:#315d45;font-size:11px;font-weight:700;text-align:left}
    .sr-mobile-filter-toggle>span:first-child{font-size:17px}.sr-filter-chevron{margin-left:auto;font-size:16px}.sr-filter-active-dot{width:7px;height:7px;border-radius:50%;background:#d97706}
    .sr-filter-area{display:none}.sr-filter-area.sr-filters-expanded{display:block}.sr-toolbar,.sr-dates{grid-template-columns:1fr 1fr;gap:6px;margin-bottom:7px}.sr-toolbar input{grid-column:1/-1}.sr-dates label{min-width:0}.sr-dates .subtle-button,.sr-dates .export-button{grid-column:span 1;padding:8px 6px;font-size:10px}
    .sr-table-wrap{overflow:visible}.sr-table{display:block;min-width:0;white-space:normal}.sr-table thead{display:none}.sr-table tbody{display:grid;gap:7px}.sr-table tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 10px;padding:9px;border:1px solid #e8ece7;border-radius:8px;background:#fff}.sr-table tbody td{display:flex;flex-direction:column;gap:3px;min-width:0;padding:2px 0;border:0;font-size:10px;white-space:normal;overflow-wrap:anywhere}.sr-table tbody td::before{content:attr(data-label);font-size:8px;color:#89948b;font-weight:600;text-transform:uppercase;letter-spacing:.04em}.sr-table tbody td:first-child{grid-column:1}.sr-table tbody td:nth-child(3){grid-column:1/-1}.sr-table tbody td:nth-child(7){font-size:12px}.sr-table tbody td:last-child{align-items:flex-end;justify-content:flex-end;grid-column:2;grid-row:1}.sr-table td strong{font-size:11px}.sr-table td small{font-size:9px}.sr-table .view-button{min-height:30px;padding:5px 9px}
    .terminal-detail{padding:10px;margin:7px 0 12px}.terminal-grid{gap:9px}.terminal-grid strong{font-size:10px}.terminal-detail-head{align-items:flex-start;flex-direction:column;gap:6px}
    .sr-drawer{padding:13px}.drawer-meta{grid-template-columns:1fr 1fr;gap:9px;padding:12px 0}.drawer-meta strong{font-size:10px}.sr-drawer h3{font-size:12px}.sr-drawer .detail-table{display:table;min-width:480px}.sr-drawer .detail-table thead{display:table-header-group}.sr-drawer .detail-table tbody{display:table-row-group}.sr-drawer .detail-table tr{display:table-row;border:0;padding:0}.sr-drawer .detail-table td,.sr-drawer .detail-table th{display:table-cell;padding:7px 6px;white-space:nowrap}.sr-drawer .detail-table td::before{content:none}
  }

  @media(max-width:600px){
    .sr-mobile-sales-list{display:grid;gap:0;border:1px solid #e8ece7;border-radius:9px;overflow:hidden;background:#fff}
    .sr-mobile-sale-row{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:57px;padding:9px 11px;border:0;border-bottom:1px solid #edf0ec;background:#fff;text-align:left;cursor:pointer}
    .sr-mobile-sale-row:last-child{border-bottom:0}
    .sr-mobile-sale-main{display:grid;gap:4px;min-width:0}
    .sr-mobile-sale-main strong{font-size:10px;color:#26352b;overflow-wrap:anywhere}
    .sr-mobile-sale-main small{font-size:9px;color:#849087;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sr-mobile-sale-amount{flex:0 0 auto;font-size:12px;color:#26352b}
    .sr-table-wrap{display:none}
  }

  .invoice-edit-toolbar{display:flex;justify-content:flex-end;margin:10px 0}
  .invoice-edit-button,.invoice-edit-save{border:1px solid #315d45;border-radius:8px;background:#315d45;color:#fff;padding:9px 13px;font-size:12px;font-weight:700}
  .invoice-edit-form{display:grid;gap:12px;padding:12px;border:1px solid #dfe8df;border-radius:11px;background:#fbfdfb}
  .invoice-edit-form h3{margin:4px 0;font-size:13px}
  .invoice-edit-form label{display:grid;gap:5px;font-size:10px;font-weight:700;color:#526458}
  .invoice-edit-form input,.invoice-edit-form textarea{width:100%;min-width:0;border:1px solid #dce5dc;border-radius:7px;padding:9px;font:inherit;font-size:12px;background:#fff;color:#26372c}
  .invoice-edit-form input:disabled{background:#f0f3f0;color:#879188}
  .invoice-edit-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .invoice-edit-line{display:grid;gap:8px;padding:10px;border:1px solid #e4ebe4;border-radius:9px;background:#fff}
  .invoice-edit-line>strong{font-size:11px}.invoice-edit-line small{color:#879188;font-weight:400}
  .invoice-edit-warning{display:grid;gap:4px;padding:10px;border-radius:8px;background:#fff6e9;color:#76521e;font-size:10px;line-height:1.45}
  .invoice-edit-actions{display:flex;justify-content:flex-end;gap:8px}
</style>
