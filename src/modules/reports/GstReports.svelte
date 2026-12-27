<script lang="ts">
  import RecordPager from '../shared/RecordPager.svelte';
  import {onDestroy} from 'svelte';
  import { gstIssuedDocuments, documentCsvCell, type IssuedDocumentRow } from './gstIssuedDocuments';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type Raw = { id: string; data: Record<string, any> };
  type Line = {
    productId?: string; productName?: string; name?: string; sku?: string; hsn?: string;
    gstRate?: number; quantity?: number; unit?: string; unitPrice?: number; lineTotal?: number;
    unitCost?: number; taxableValue?: number; taxAmount?: number;
  };
  type TaxRow = {
    id: string; date: string; documentNo: string; documentType: string; party: string;
    gstin: string; placeStateCode: string; placeState: string; channel: string;
    product: string; sku: string; hsn: string; quantity: number; unit: string;
    rate: number; taxable: number; cgst: number; sgst: number; igst: number;
    tax: number; total: number; itcEligible?: boolean; itcAmount?: number; source: string;
  };
  type HsnRow = { hsn: string; description: string; uqc: string; quantity: number; rate: number; taxable: number; cgst: number; sgst: number; igst: number; totalTax: number; total: number };
  type Tab = 'overview' | 'outward' | 'creditNotes' | 'inward' | 'hsn' | 'gstr3b' | 'documents';

  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const monthStart = () => `${today().slice(0, 7)}-01`;
  const num = (v: unknown) => Number(v ?? 0) || 0;
  const round = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(n) ? n : 0);
  const dateText = (v: unknown, fallback = '') => {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
    if (v && typeof (v as { toDate?: () => Date }).toDate === 'function') return (v as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return fallback || today();
  };
  const fmtDate = (v: string) => {
    if (!v) return '—';
    const [y, m, d] = v.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-IN');
  };
  const escapeCsv = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

  let loading = $state(true);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let tab = $state<Tab>('overview');
  let fromDate = $state(monthStart());
  let toDate = $state(today());
  let search = $state('');
  let outwardRows = $state<TaxRow[]>([]);
  let issuedRows=$state<IssuedDocumentRow[]>([]),issuedServerVerified=$state(false),issuedOwnerUid=$state('');
  let gstLoadEpoch=0;onDestroy(()=>{gstLoadEpoch++;issuedRows=[];issuedServerVerified=false;issuedOwnerUid='';});
  const filteredIssued=$derived(issuedRows.filter(r=>r.issueDate&&(!fromDate||r.issueDate>=fromDate)&&(!toDate||r.issueDate<=toDate)&&(!search.trim()||[r.invoiceNo,r.channel,r.status,r.cancellationId,r.originalInvoiceNo,r.replacementInvoiceNo].join(' ').toLowerCase().includes(search.trim().toLowerCase()))));
  const undatedIssued=$derived(issuedRows.filter(r=>!r.issueDate||!r.invoiceNo).length);
  const cancelledIssued=$derived(filteredIssued.filter(r=>r.status==='cancelled').length);
  const uncertainIssued=$derived(filteredIssued.filter(r=>r.duplicate||r.linkStatus==='Link requires review'||!['completed','cancelled'].includes(r.status)).length);
  function exportIssuedDocuments(){
    if(!authorized||!issuedServerVerified||!issuedOwnerUid||issuedOwnerUid!==auth?.currentUser?.uid)return;
    downloadCsv('gst-documents-issued-history.csv', [['Issue date','Invoice number','Channel','Status','Cancelled on','Cancellation reference','Linked replacement invoice','Original invoice','Link review','Duplicate number'],...filteredIssued.map(r=>[r.issueDate,r.invoiceNo,r.channel,r.status,r.cancelledAt,r.cancellationId,r.replacementInvoiceNo,r.originalInvoiceNo,r.linkStatus,r.duplicate?'Review':''].map(documentCsvCell))]);
  }
  let creditRows = $state<TaxRow[]>([]);
  let purchaseRows = $state<TaxRow[]>([]);
  let purchaseReturnRows = $state<TaxRow[]>([]);
  let expenseRows = $state<TaxRow[]>([]);
  let sellerGstin = $state('29ABAFD3264A1ZV');
  let sellerStateCode = $state('29');
  let sellerStateName = $state('Karnataka');
  let sourceCounts = $state({ sales: 0, salesReturns: 0, purchases: 0, purchaseReturns: 0, expenses: 0 });
  let buildWarnings = $state<string[]>([]);

  const matchesPeriod = (r: TaxRow) => (!fromDate || r.date >= fromDate) && (!toDate || r.date <= toDate);
  const matchesSearch = (r: TaxRow) => !search.trim() || `${r.documentNo} ${r.party} ${r.gstin} ${r.product} ${r.sku} ${r.hsn} ${r.source}`.toLowerCase().includes(search.trim().toLowerCase());
  const filteredOutward = $derived(outwardRows.filter(r => matchesPeriod(r) && matchesSearch(r)));
  const filteredCredits = $derived(creditRows.filter(r => matchesPeriod(r) && matchesSearch(r)));
  const filteredPurchases = $derived(purchaseRows.filter(r => matchesPeriod(r) && matchesSearch(r)));
  const filteredPurchaseReturns = $derived(purchaseReturnRows.filter(r => matchesPeriod(r) && matchesSearch(r)));
  const filteredExpenses = $derived(expenseRows.filter(r => matchesPeriod(r) && matchesSearch(r)));

  let gstPage=$state(1);const gstPageSize=25;
  const inwardDisplay=$derived([...filteredPurchases.map(row=>({kind:'purchase' as const,row})),...filteredPurchaseReturns.map(row=>({kind:'return' as const,row})),...filteredExpenses.map(row=>({kind:'expense' as const,row}))]);
  function currentGSTPage(total:number){return Math.min(gstPage,Math.max(1,Math.ceil(total/gstPageSize)));}
  function pageGST<T>(rows:T[]){const n=currentGSTPage(rows.length);return rows.slice((n-1)*gstPageSize,n*gstPageSize);}
  $effect(()=>{void search;void fromDate;void toDate;void tab;gstPage=1;});
  const outwardTaxable = $derived(round(filteredOutward.reduce((s, r) => s + r.taxable, 0)));
  const outwardTax = $derived(round(filteredOutward.reduce((s, r) => s + r.tax, 0)));
  const creditTaxable = $derived(round(filteredCredits.reduce((s, r) => s + r.taxable, 0)));
  const creditTax = $derived(round(filteredCredits.reduce((s, r) => s + r.tax, 0)));
  const netTaxableOutward = $derived(round(outwardTaxable - creditTaxable));
  const netOutputTax = $derived(round(outwardTax - creditTax));
  const b2bRows = $derived(filteredOutward.filter(r => !!r.gstin));
  const b2cRows = $derived(filteredOutward.filter(r => !r.gstin));
  const b2bValue = $derived(round(b2bRows.reduce((s, r) => s + r.total, 0)));
  const b2cValue = $derived(round(b2cRows.reduce((s, r) => s + r.total, 0)));
  const purchaseTaxable = $derived(round(filteredPurchases.reduce((s, r) => s + r.taxable, 0)));
  const purchaseTax = $derived(round(filteredPurchases.reduce((s, r) => s + r.tax, 0)));
  const purchaseReturnTaxable = $derived(round(filteredPurchaseReturns.reduce((s, r) => s + r.taxable, 0)));
  const purchaseReturnTax = $derived(round(filteredPurchaseReturns.reduce((s, r) => s + r.tax, 0)));
  const netPurchaseTax = $derived(round(purchaseTax - purchaseReturnTax));
  const expenseGst = $derived(round(filteredExpenses.reduce((s, r) => s + r.tax, 0)));
  const expensePotentialItc = $derived(round(filteredExpenses.filter(r => r.itcEligible).reduce((s, r) => s + num(r.itcAmount), 0)));
  const outputCgst = $derived(round(filteredOutward.reduce((s, r) => s + r.cgst, 0) - filteredCredits.reduce((s, r) => s + r.cgst, 0)));
  const outputSgst = $derived(round(filteredOutward.reduce((s, r) => s + r.sgst, 0) - filteredCredits.reduce((s, r) => s + r.sgst, 0)));
  const outputIgst = $derived(round(filteredOutward.reduce((s, r) => s + r.igst, 0) - filteredCredits.reduce((s, r) => s + r.igst, 0)));
  const unknownPlaceTax = $derived(round(filteredOutward.filter(r => r.placeStateCode === '').reduce((s, r) => s + r.tax, 0) - filteredCredits.filter(r => r.placeStateCode === '').reduce((s, r) => s + r.tax, 0)));
  const expensePotentialNet = $derived(round(netOutputTax - expensePotentialItc));

  function splitTax(taxable: number, rate: number, taxType: string, stateCode: string) {
    const tax = round(taxable * rate / 100);
    const type = taxType.toLowerCase();
    if (type === 'inter' || type === 'interstate' || (stateCode && stateCode !== sellerStateCode)) return { cgst: 0, sgst: 0, igst: tax };
    if (type === 'same' || type === 'intra' || type === 'intrastate' || stateCode === sellerStateCode) {
      const cgst = round(tax / 2);
      return { cgst, sgst: round(tax - cgst), igst: 0 };
    }
    return { cgst: 0, sgst: 0, igst: 0 };
  }

  function makeRow(partial: Partial<TaxRow> & Pick<TaxRow, 'id' | 'date' | 'documentNo' | 'documentType' | 'source'>): TaxRow {
    return {
      id: partial.id, date: partial.date, documentNo: partial.documentNo, documentType: partial.documentType,
      party: partial.party ?? '', gstin: partial.gstin ?? '', placeStateCode: partial.placeStateCode ?? '',
      placeState: partial.placeState ?? '', channel: partial.channel ?? '', product: partial.product ?? '',
      sku: partial.sku ?? '', hsn: partial.hsn ?? '', quantity: num(partial.quantity), unit: partial.unit ?? 'pcs',
      rate: num(partial.rate), taxable: round(num(partial.taxable)), cgst: round(num(partial.cgst)),
      sgst: round(num(partial.sgst)), igst: round(num(partial.igst)), tax: round(num(partial.tax)),
      total: round(num(partial.total)), itcEligible: partial.itcEligible ?? false,
      itcAmount: round(num(partial.itcAmount)), source: partial.source
    };
  }

  function buildRows(input: { sales: Raw[]; salesReturns: Raw[]; purchases: Raw[]; purchaseReturns: Raw[]; expenses: Raw[]; products: Raw[]; }) {
    const productById = new Map(input.products.map(p => [p.id, p.data]));
    const saleById = new Map(input.sales.map(s => [s.id, s.data]));
    const outward: TaxRow[] = [];
    const credits: TaxRow[] = [];
    const purchases: TaxRow[] = [];
    const purchaseReturns: TaxRow[] = [];
    const expenses: TaxRow[] = [];
    const warnings: string[] = [];

    // OUTWARD SUPPLIES: the POS stores GST-inclusive line totals.
    for (const docRow of input.sales) {
      const sale = docRow.data;
      if (String(sale.status ?? 'completed').toLowerCase() !== 'completed') continue;
      const items = Array.isArray(sale.items) ? sale.items as Line[] : [];
      const saleDate = dateText(sale.saleDate, dateText(sale.createdAt));
      const stateCode = String(sale.customerStateCode ?? '').trim();
      const placeState = String(sale.customerState ?? (stateCode === '29' ? 'Karnataka' : ''));
      const gstin = String(sale.customerGstin ?? '').trim().toUpperCase();
      if (!stateCode) warnings.push(`${String(sale.invoiceNo ?? docRow.id)}: recipient place-of-supply state is missing.`);
      if (!items.length) warnings.push(`${String(sale.invoiceNo ?? docRow.id)}: no invoice item lines; not included in item-level outward summary.`);
      for (let i = 0; i < items.length; i++) {
        const line = items[i];
        const product = productById.get(String(line.productId ?? '')) ?? {};
        const qty = num(line.quantity);
        const rate = num(line.gstRate ?? product.gstRate);
        const gross = num(line.lineTotal ?? qty * num(line.unitPrice));
        if (gross <= 0) continue;
        const taxable = rate > 0 ? round(gross / (1 + rate / 100)) : round(gross);
        const tax = round(gross - taxable);
        const taxSplit = splitTax(taxable, rate, stateCode && stateCode !== sellerStateCode ? 'inter' : stateCode ? 'same' : '', stateCode);
        outward.push(makeRow({
          id: `${docRow.id}-${i}`, date: saleDate, documentNo: String(sale.invoiceNo ?? docRow.id),
          documentType: gstin ? 'B2B invoice' : 'B2C invoice', party: String(sale.customerName ?? 'Walk-in customer'),
          gstin, placeStateCode: stateCode, placeState, channel: String(sale.channel ?? 'store').toUpperCase(),
          product: String(line.productName ?? product.name ?? 'Product'), sku: String(line.sku ?? product.sku ?? ''),
          hsn: String(line.hsn ?? product.hsnCode ?? product.hsn ?? ''), quantity: qty, unit: String(line.unit ?? product.unit ?? 'pcs'),
          rate, taxable, cgst: taxSplit.cgst, sgst: taxSplit.sgst, igst: taxSplit.igst, tax,
          total: gross, source: 'Sales invoice'
        }));
      }
    }

    // CUSTOMER CREDIT NOTES / SALES RETURNS: values are stored GST-exclusive plus tax.
    for (const docRow of input.salesReturns) {
      const ret = docRow.data;
      const sale = saleById.get(String(ret.saleId ?? '')) ?? {};
      const stateCode = String(sale.customerStateCode ?? '').trim();
      const rate = num(ret.gstRate);
      const taxable = num(ret.taxableAmount) || (rate > 0 ? round(num(ret.totalAmount) / (1 + rate / 100)) : num(ret.totalAmount));
      const tax = num(ret.taxAmount) || round(num(ret.totalAmount) - taxable);
      const split = splitTax(taxable, rate, String(ret.taxType ?? ''), stateCode);
      credits.push(makeRow({
        id: docRow.id, date: dateText(ret.returnDate, dateText(ret.createdAt)),
        documentNo: String(ret.creditNoteNo ?? ret.returnNo ?? docRow.id), documentType: 'Sales credit note',
        party: String(ret.customerName ?? sale.customerName ?? 'Customer'), gstin: String(sale.customerGstin ?? ''),
        placeStateCode: stateCode, placeState: String(sale.customerState ?? ''),
        channel: String(sale.channel ?? 'store').toUpperCase(), product: String(ret.productName ?? 'Returned product'),
        sku: String(ret.sku ?? ''), hsn: String(ret.hsn ?? productById.get(String(ret.productId ?? ''))?.hsnCode ?? ''),
        quantity: num(ret.quantity), unit: String(ret.unit ?? 'pcs'), rate, taxable, cgst: split.cgst, sgst: split.sgst,
        igst: split.igst, tax, total: num(ret.totalAmount), source: 'Sales return / credit note'
      }));
    }

    // PURCHASE INVOICES: line unitCost is GST-exclusive.
    for (const docRow of input.purchases) {
      const inv = docRow.data;
      if (String(inv.status ?? 'active') === 'void') continue;
      const items = Array.isArray(inv.items) ? inv.items as Line[] : [];
      const date = dateText(inv.invoiceDate, dateText(inv.createdAt));
      const type = String(inv.taxType ?? 'same');
      if (items.length) {
        for (let i = 0; i < items.length; i++) {
          const line = items[i];
          const qty = num(line.quantity);
          const rate = num(line.gstRate);
          const taxable = num(line.taxableValue) || round(qty * num(line.unitCost));
          const tax = num(line.taxAmount) || round(taxable * rate / 100);
          if (taxable <= 0 && tax <= 0) continue;
          const split = splitTax(taxable, rate, type, '');
          purchases.push(makeRow({
            id: `${docRow.id}-${i}`, date, documentNo: String(inv.supplierInvoiceNo ?? inv.purchaseNo ?? docRow.id),
            documentType: 'Purchase invoice', party: String(inv.supplierName ?? 'Supplier'), gstin: String(inv.supplierGstin ?? ''),
            product: String(line.productName ?? 'Purchased product'), sku: String(line.sku ?? ''), hsn: String(line.hsn ?? ''),
            quantity: qty, unit: String(line.unit ?? 'pcs'), rate, taxable, cgst: split.cgst, sgst: split.sgst,
            igst: split.igst, tax, total: round(taxable + tax), source: 'Supplier purchase invoice'
          }));
        }
      } else if (num(inv.taxableTotal) > 0 || num(inv.totalAmount) > 0) {
        const taxable = num(inv.taxableTotal);
        const cgst = num(inv.cgstTotal), sgst = num(inv.sgstTotal), igst = num(inv.igstTotal);
        purchases.push(makeRow({
          id: docRow.id, date, documentNo: String(inv.supplierInvoiceNo ?? inv.purchaseNo ?? docRow.id),
          documentType: 'Purchase invoice', party: String(inv.supplierName ?? 'Supplier'), gstin: String(inv.supplierGstin ?? ''),
          taxable, cgst, sgst, igst, tax: round(cgst + sgst + igst), total: num(inv.totalAmount), source: 'Supplier purchase invoice'
        }));
      }
    }

    // SUPPLIER DEBIT NOTES reduce the inward tax values.
    for (const docRow of input.purchaseReturns) {
      const ret = docRow.data;
      const rate = num(ret.gstRate);
      const taxable = num(ret.taxableAmount);
      const tax = num(ret.taxAmount);
      const split = splitTax(taxable, rate, String(ret.taxType ?? ''), '');
      purchaseReturns.push(makeRow({
        id: docRow.id, date: dateText(ret.returnDate, dateText(ret.createdAt)),
        documentNo: String(ret.debitNoteNo ?? ret.returnNo ?? docRow.id), documentType: 'Supplier debit note',
        party: String(ret.supplierName ?? 'Supplier'), gstin: String(ret.supplierGstin ?? ''),
        product: String(ret.productName ?? 'Returned product'), sku: String(ret.sku ?? ''), hsn: String(ret.hsn ?? ''),
        quantity: num(ret.quantity), unit: String(ret.unit ?? 'pcs'), rate, taxable, cgst: split.cgst, sgst: split.sgst,
        igst: split.igst, tax, total: num(ret.totalAmount), source: 'Purchase return / supplier debit note'
      }));
    }

    // OPERATING EXPENSES. ITC eligibility is only the flag entered in the expense register.
    for (const docRow of input.expenses) {
      const exp = docRow.data;
      const taxable = num(exp.taxableAmount);
      const tax = num(exp.gstAmount);
      if (taxable <= 0 && tax <= 0) continue;
      const rate = num(exp.gstRate);
      const stateCode = String(exp.vendorStateCode ?? '');
      const split = splitTax(taxable, rate, stateCode && stateCode !== sellerStateCode ? 'inter' : stateCode ? 'same' : '', stateCode);
      expenses.push(makeRow({
        id: docRow.id, date: dateText(exp.expenseDate, dateText(exp.createdAt)),
        documentNo: String(exp.supplierInvoiceNo ?? exp.expenseNo ?? docRow.id), documentType: 'Expense invoice / receipt',
        party: String(exp.vendorName ?? exp.category ?? 'Expense vendor'), gstin: String(exp.vendorGstin ?? ''),
        placeStateCode: stateCode, placeState: '', product: String(exp.description ?? exp.category ?? 'Expense'),
        rate, taxable, cgst: split.cgst, sgst: split.sgst, igst: split.igst, tax,
        total: num(exp.totalAmount), itcEligible: Boolean(exp.itcEligible), itcAmount: num(exp.itcAmount),
        source: 'Operating expense'
      }));
    }

    return { outward, credits, purchases, purchaseReturns, expenses, warnings };
  }

  function hsnSummary(rows: TaxRow[], reductions: TaxRow[] = []): HsnRow[] {
    const map = new Map<string, HsnRow>();
    for (const r of [...rows.map(r => ({ row: r, sign: 1 })), ...reductions.map(r => ({ row: r, sign: -1 }))]) {
      const row = r.row;
      const sign = r.sign;
      const item = row;
      const key = `${item.hsn || 'HSN missing'}|${item.rate}`;
      const prior = map.get(key) ?? { hsn: item.hsn || 'HSN missing', description: item.product, uqc: item.unit || 'pcs', quantity: 0, rate: item.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0, total: 0 };
      prior.quantity = round(prior.quantity + sign * item.quantity);
      prior.taxable = round(prior.taxable + sign * item.taxable);
      prior.cgst = round(prior.cgst + sign * item.cgst);
      prior.sgst = round(prior.sgst + sign * item.sgst);
      prior.igst = round(prior.igst + sign * item.igst);
      prior.totalTax = round(prior.totalTax + sign * item.tax);
      prior.total = round(prior.total + sign * item.total);
      if (!prior.description && item.product) prior.description = item.product;
      map.set(key, prior);
    }
    return [...map.values()].sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate);
  }

  const outwardHsn = $derived(hsnSummary(filteredOutward, filteredCredits));
  const inwardHsn = $derived(hsnSummary(filteredPurchases, filteredPurchaseReturns));
  const noHsnCount = $derived(filteredOutward.filter(r => !r.hsn).length);
  const missingPlaceCount = $derived(new Set(filteredOutward.filter(r => !r.placeStateCode).map(r => r.documentNo)).size);
  const registeredRecipientCount = $derived(new Set(filteredOutward.filter(r => r.gstin).map(r => r.documentNo)).size);
  const unregisteredInvoiceCount = $derived(new Set(filteredOutward.filter(r => !r.gstin).map(r => r.documentNo)).size);

  function downloadCsv(filename: string, rows: unknown[][]) {
    const csv = rows.map(row => row.map(escapeCsv).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = filename; anchor.click();
    URL.revokeObjectURL(url);
  }
  function exportRows(name: 'outward' | 'b2b' | 'credit' | 'inward' | 'expenses' | 'hsn') {
    const header = ['Date', 'Document No', 'Document Type', 'Party', 'GSTIN', 'Place State Code', 'Channel', 'Product', 'SKU', 'HSN/SAC', 'Qty', 'Unit', 'GST Rate %', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total GST', 'Invoice Total', 'Source'];
    const rowsFor = (rows: TaxRow[]) => rows.map(r => [r.date, r.documentNo, r.documentType, r.party, r.gstin, r.placeStateCode, r.channel, r.product, r.sku, r.hsn, r.quantity, r.unit, r.rate, r.taxable, r.cgst, r.sgst, r.igst, r.tax, r.total, r.source]);
    if (name === 'outward') downloadCsv('gst-outward-supplies.csv', [header, ...rowsFor(filteredOutward)]);
    if (name === 'b2b') downloadCsv('gst-b2b-invoices.csv', [header, ...rowsFor(b2bRows)]);
    if (name === 'credit') downloadCsv('gst-sales-credit-notes.csv', [header, ...rowsFor(filteredCredits)]);
    if (name === 'inward') downloadCsv('gst-inward-purchases.csv', [header, ...rowsFor([...filteredPurchases, ...filteredPurchaseReturns])]);
    if (name === 'expenses') downloadCsv('gst-expense-itc-register.csv', [header, ...rowsFor(filteredExpenses)]);
    if (name === 'hsn') {
      const h = ['HSN/SAC', 'Description', 'UQC', 'Quantity', 'GST Rate %', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total GST', 'Invoice Value'];
      downloadCsv('gst-hsn-summary.csv', [h, ...outwardHsn.map(r => [r.hsn, r.description, r.uqc, r.quantity, r.rate, r.taxable, r.cgst, r.sgst, r.igst, r.totalTax, r.total])]);
    }
  }

  async function load() {
    const epoch=++gstLoadEpoch,uid=auth?.currentUser?.uid??'',current=()=>epoch===gstLoadEpoch&&auth?.currentUser?.uid===uid;
    issuedRows=[];issuedServerVerified=false;issuedOwnerUid='';
    if (!db || !auth?.currentUser) { authorized = false; loading = false; error = 'Sign in with an active WELLWITH OS account assigned to this module.'; return; }
    loading = true; error = ''; notice = '';issuedRows=[];issuedServerVerified=false;
    try {
      const profile = await getDoc(doc(db, 'users', uid));
      if(!current())return;
      if (!profile.exists() || !canAccessModule(profile.data().role, 'gstReports') || profile.data().status !== 'active') throw new Error('Your assigned role does not have access to GST Reports.');
      authorized = true;
      const names = ['sales', 'salesReturns', 'purchaseInvoices', 'supplierDebitNotes', 'expenses', 'products'];
      const snaps = await Promise.all(names.map(name => getDocs(collection(db!, name))));
      const raw = (i: number): Raw[] => snaps[i].docs.map(d => ({ id: d.id, data: d.data() }));
      const settings = await getDoc(doc(db, 'businessSettings', 'invoice'));
      if(!current())return;
      if (settings.exists()) {
        const v = settings.data();
        sellerGstin = String(v.gstin ?? sellerGstin);
        sellerStateCode = String(v.stateCode ?? '29');
        sellerStateName = String(v.stateName ?? 'Karnataka');
      }
      issuedRows=gstIssuedDocuments(raw(0));issuedOwnerUid=uid;issuedServerVerified=snaps[0].metadata?.fromCache===false;
      const built = buildRows({ sales: raw(0), salesReturns: raw(1), purchases: raw(2), purchaseReturns: raw(3), expenses: raw(4), products: raw(5) });
      buildWarnings = built.warnings;
      outwardRows = built.outward.sort((a, b) => a.date.localeCompare(b.date) || a.documentNo.localeCompare(b.documentNo));
      creditRows = built.credits.sort((a, b) => a.date.localeCompare(b.date) || a.documentNo.localeCompare(b.documentNo));
      purchaseRows = built.purchases.sort((a, b) => a.date.localeCompare(b.date) || a.documentNo.localeCompare(b.documentNo));
      purchaseReturnRows = built.purchaseReturns.sort((a, b) => a.date.localeCompare(b.date) || a.documentNo.localeCompare(b.documentNo));
      expenseRows = built.expenses.sort((a, b) => a.date.localeCompare(b.date) || a.documentNo.localeCompare(b.documentNo));
      sourceCounts = { sales: raw(0).length, salesReturns: raw(1).length, purchases: raw(2).length, purchaseReturns: raw(3).length, expenses: raw(4).length };
      if (built.warnings.length) notice = `${built.warnings.length} source data item(s) need GST classification review. See the review panel below.`;
    } catch (e) {
      if(!current())return;authorized = false;issuedRows=[];issuedServerVerified=false;issuedOwnerUid='';
      error = e instanceof Error ? e.message : 'Unable to load GST records.';
    } finally { if(current())loading = false; }
  }

  function clearFilters() { fromDate = ''; toDate = ''; search = ''; }
  function setMonthToDate() { fromDate = monthStart(); toDate = today(); }
  function setFinancialYear() { const d = new Date(); const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; fromDate = `${startYear}-04-01`; toDate = today(); }

  if (auth) observeComponentAuth(auth, () => void load());
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
  import './GstReports.css';
</script>
<svelte:head><title>GST Reports · WELLWITH OS</title></svelte:head>
<div class="gst-reports-module">
<div class="page-heading">
  <div><p class="eyebrow">FINANCE & COMPLIANCE</p><h1>GST Reports</h1><p class="muted">Outward supplies, credit notes, inward tax register, HSN summary and GSTR-3B workpaper.</p></div>
  <button class="secondary" onclick={load} disabled={loading}>↻ Refresh</button>
</div>
{#if error}<div class="message error">{error}</div>{/if}
{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}
  <section class="panel empty">Loading sales, returns, purchases and expense tax records…</section>
{:else if !authorized}
  <section class="panel empty">GST Reports access unavailable. Check your assigned role and Firestore rules.</section>
{:else}
  <section class="panel filter-panel">
    <div class="period-buttons"><button class="text-button" onclick={setMonthToDate}>Month to date</button><button class="text-button" onclick={setFinancialYear}>Financial year</button><button class="text-button" onclick={clearFilters}>Clear filters</button></div>
    <label>From<input type="date" bind:value={fromDate}/></label>
    <label>To<input type="date" bind:value={toDate}/></label>
    <input class="search" aria-label="Search GST report" bind:value={search} placeholder="Search invoice, GSTIN, party, product or HSN…"/>
    <span class="period-note">Seller GSTIN: <b>{sellerGstin || 'Not configured'}</b> · State: {sellerStateName} ({sellerStateCode})</span>
  </section>

  <div class="metric-grid">
    <div class="metric-card"><span>Taxable outward supplies</span><strong>{money(netTaxableOutward)}</strong><small>After sales credit notes</small></div>
    <div class="metric-card"><span>Net output GST</span><strong>{money(netOutputTax)}</strong><small>After sales credit notes</small></div>
    <div class="metric-card"><span>Supplier input GST · review</span><strong>{money(netPurchaseTax)}</strong><small>Not marked eligible until verified</small></div>
    <div class="metric-card"><span>Expense GST marked ITC</span><strong>{money(expensePotentialItc)}</strong><small>Eligibility flag from Expense Register</small></div>
  </div>

  <nav class="tabs gst-tabs" aria-label="GST report sections">
    {#each [['overview','Overview'],['outward','Outward supplies'],['creditNotes','Credit notes'],['inward','Inward supplies'],['hsn','HSN summary'],['gstr3b','GSTR-3B workpaper'],['documents','Issued documents']] as item}
      <button class:active={tab===item[0]} aria-pressed={tab===item[0]} onclick={()=>tab=item[0] as Tab}>{item[1]}</button>
    {/each}
  </nav>

  {#if tab === 'overview'}
    <div class="report-grid">
      <section class="panel">
        <div class="panel-title"><div><h2>Outward supplies</h2><p>Completed POS invoices, less sales returns and credit notes.</p></div><button class="secondary" onclick={()=>exportRows('outward')}>Export CSV</button></div>
        <div class="summary-list"><div><span>B2B invoice value</span><b>{money(b2bValue)}</b></div><div><span>B2C invoice value</span><b>{money(b2cValue)}</b></div><div><span>Taxable value after returns</span><b>{money(netTaxableOutward)}</b></div><div><span>Output GST after returns</span><b>{money(netOutputTax)}</b></div></div>
        <p class="hint">B2B is classified using customer GSTIN presence. B2C is classified where no GSTIN is saved. Confirm customer registration and place of supply before filing.</p>
      </section>
      <section class="panel">
        <div class="panel-title"><div><h2>Inward supplies & ITC review</h2><p>Supplier invoices, supplier debit notes and recorded operating expenses.</p></div><button class="secondary" onclick={()=>exportRows('inward')}>Export CSV</button></div>
        <div class="summary-list"><div><span>Purchase taxable value</span><b>{money(purchaseTaxable)}</b></div><div><span>Input GST on supplier invoices</span><b>{money(purchaseTax)}</b></div><div><span>Supplier return tax reversal</span><b>{money(purchaseReturnTax)}</b></div><div><span>Net supplier input GST · review</span><b>{money(netPurchaseTax)}</b></div><div><span>Expense GST marked ITC</span><b>{money(expensePotentialItc)}</b></div></div>
        <p class="hint">Supplier invoices do not yet contain an explicit ITC eligibility or GSTR-2B match field. Their GST is shown for review, not treated as confirmed eligible ITC.</p>
      </section>
    </div>
    <section class="panel">
      <div class="panel-title"><div><h2>Source data coverage</h2><p>Live Firestore source collections loaded for the selected period.</p></div></div>
      <div class="source-grid"><div><b>{sourceCounts.sales}</b><span>Sales documents</span></div><div><b>{sourceCounts.salesReturns}</b><span>Sales returns</span></div><div><b>{sourceCounts.purchases}</b><span>Supplier invoices</span></div><div><b>{sourceCounts.purchaseReturns}</b><span>Supplier debit notes</span></div><div><b>{sourceCounts.expenses}</b><span>Operating expenses</span></div><div><b>{noHsnCount}</b><span>Outward lines without HSN</span></div><div><b>{missingPlaceCount}</b><span>Invoices missing place of supply</span></div><div><b>{registeredRecipientCount}</b><span>B2B invoices</span></div><div><b>{unregisteredInvoiceCount}</b><span>B2C invoices</span></div></div>
    </section>
    {#if noHsnCount || missingPlaceCount || buildWarnings.length}
      <section class="panel warning-panel"><h2>Data quality review</h2><p>These are data completeness checks, not errors in a filed return.</p>{#if noHsnCount}<div class="warning-line">{noHsnCount} outward line(s) have no HSN/SAC in the sale record or Product Master.</div>{/if}{#if missingPlaceCount}<div class="warning-line">{missingPlaceCount} outward invoice(s) have no customer state code. Confirm place of supply before classifying CGST/SGST or IGST.</div>{/if}</section>
    {/if}
  {:else if tab === 'documents'}
    <section class="panel" aria-label="Issued invoice number history">
      <div class="panel-title"><div><h2>Issued invoice number history</h2><p>Document numbers by original issue date. Cancelled numbers remain visible and are not reused. This is a review register, not a filed GST return.</p></div><button class="secondary" onclick={exportIssuedDocuments} disabled={!issuedServerVerified||!issuedOwnerUid||issuedOwnerUid!==auth?.currentUser?.uid}>Export dated documents</button></div>
      <div class="summary-list"><div><span>Matching dated records</span><b>{filteredIssued.length}</b></div><div><span>Cancelled documents retained</span><b>{cancelledIssued}</b></div><div><span>Link, duplicate or status review</span><b>{uncertainIssued}</b></div><div><span>Missing original issue date or number (all loaded records)</span><b>{undatedIssued}</b></div></div>
      {#if !issuedServerVerified}<p class="hint">Server completeness not verified. Refresh online before exporting.</p>{/if}
      <p class="hint">Cancelled invoice numbers have no taxable amount in this register. Check undated records, numbering gaps and duplicates against your accountant's documents-issued workpaper; no gaps are guessed.</p>
      <RecordPager page={currentGSTPage(filteredIssued.length)} pageSize={gstPageSize} total={filteredIssued.length} onPage={(next)=>gstPage=next} label="issued documents"/>
      <div class="table-wrap"><table><thead><tr><th>Issue date</th><th>Invoice number</th><th>Channel</th><th>Status</th><th>Cancelled on</th><th>Cancellation reference</th><th>Linked invoice</th><th>Review</th></tr></thead><tbody>
      {#each pageGST(filteredIssued) as r (r.id)}<tr><td>{fmtDate(r.issueDate)}</td><td><b>{r.invoiceNo||'Missing number'}</b></td><td>{r.channel||'Review'}</td><td>{r.status}</td><td>{fmtDate(r.cancelledAt)}</td><td>{r.cancellationId||'—'}</td><td>{r.replacementInvoiceNo||r.originalInvoiceNo||'—'}</td><td>{[r.linkStatus,r.duplicate?'Duplicate invoice number':''].filter(Boolean).join(' · ')||'—'}</td></tr>{:else}<tr><td colspan="8" class="empty-cell">No dated invoice records for the selected period.</td></tr>{/each}
      </tbody></table></div>
      <RecordPager page={currentGSTPage(filteredIssued.length)} pageSize={gstPageSize} total={filteredIssued.length} onPage={(next)=>gstPage=next} label="issued documents"/>
    </section>
  {:else if tab === 'outward'}
    <section class="panel">
      <div class="panel-title"><div><h2>Outward supplies register</h2><p>Invoice line level, GST-inclusive POS pricing decomposed into taxable value and tax.</p></div><button class="secondary" onclick={()=>exportRows('outward')}>Export outward CSV</button></div>
      <RecordPager page={currentGSTPage(filteredOutward.length)} pageSize={gstPageSize} total={filteredOutward.length} onPage={(next)=>gstPage=next} label="outward lines"/><p class="register-scroll-hint">Swipe table to see tax columns. Export includes every matching line.</p>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Invoice</th><th>Recipient</th><th>GSTIN</th><th>Place</th><th>Channel</th><th>HSN</th><th>Rate</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total</th></tr></thead><tbody>
        {#each pageGST(filteredOutward) as r (r.id)}<tr><td>{fmtDate(r.date)}</td><td><b>{r.documentNo}</b><small>{r.documentType}</small></td><td>{r.party}</td><td>{r.gstin||'B2C'}</td><td>{r.placeStateCode||'Review'} {r.placeState}</td><td>{r.channel}</td><td>{r.hsn||'Missing'}</td><td>{r.rate}%</td><td class="num">{money(r.taxable)}</td><td class="num">{money(r.cgst)}</td><td class="num">{money(r.sgst)}</td><td class="num">{money(r.igst)}</td><td class="num">{money(r.total)}</td></tr>{:else}<tr><td colspan="13" class="empty-cell">No outward supply lines for this period.</td></tr>{/each}
      </tbody></table></div>
      <RecordPager page={currentGSTPage(filteredOutward.length)} pageSize={gstPageSize} total={filteredOutward.length} onPage={(next)=>gstPage=next} label="outward lines"/>
      <div class="table-total"><span>Taxable {money(outwardTaxable)} · GST {money(outwardTax)}</span><b>Invoice value {money(filteredOutward.reduce((s,r)=>s+r.total,0))}</b></div>
      <div class="export-row"><button class="secondary" onclick={()=>exportRows('b2b')}>Export B2B CSV</button><span>B2B invoices: {new Set(b2bRows.map(r=>r.documentNo)).size} · B2C invoices: {new Set(b2cRows.map(r=>r.documentNo)).size}</span></div>
    </section>
  {:else if tab === 'creditNotes'}
    <section class="panel">
      <div class="panel-title"><div><h2>Sales credit notes</h2><p>Customer sales returns reduce taxable outward supplies and output GST.</p></div><button class="secondary" onclick={()=>exportRows('credit')}>Export CSV</button></div>
      <RecordPager page={currentGSTPage(filteredCredits.length)} pageSize={gstPageSize} total={filteredCredits.length} onPage={(next)=>gstPage=next} label="credit lines"/><p class="register-scroll-hint">Swipe table to see tax columns. Export includes every matching line.</p>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Credit note</th><th>Customer</th><th>GSTIN</th><th>Original channel</th><th>HSN</th><th>Rate</th><th class="num">Taxable reduction</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total</th></tr></thead><tbody>
        {#each pageGST(filteredCredits) as r (r.id)}<tr><td>{fmtDate(r.date)}</td><td><b>{r.documentNo}</b></td><td>{r.party}</td><td>{r.gstin||'B2C'}</td><td>{r.channel}</td><td>{r.hsn||'Missing'}</td><td>{r.rate}%</td><td class="num">{money(r.taxable)}</td><td class="num">{money(r.cgst)}</td><td class="num">{money(r.sgst)}</td><td class="num">{money(r.igst)}</td><td class="num">{money(r.total)}</td></tr>{:else}<tr><td colspan="12" class="empty-cell">No sales credit notes for this period.</td></tr>{/each}
      </tbody></table></div>
      <RecordPager page={currentGSTPage(filteredCredits.length)} pageSize={gstPageSize} total={filteredCredits.length} onPage={(next)=>gstPage=next} label="credit lines"/>
      <div class="table-total"><span>Taxable reductions {money(creditTaxable)} · GST reversals {money(creditTax)}</span><b>Credit note value {money(filteredCredits.reduce((s,r)=>s+r.total,0))}</b></div>
    </section>
  {:else if tab === 'inward'}
    <section class="panel">
      <div class="panel-title"><div><h2>Inward supplies & expense ITC register</h2><p>Supplier tax invoices, supplier returns and paid operating expenses.</p></div><button class="secondary" onclick={()=>exportRows('inward')}>Export purchase CSV</button><button class="secondary" onclick={()=>exportRows('expenses')}>Export expense CSV</button></div>
      <RecordPager page={currentGSTPage(inwardDisplay.length)} pageSize={gstPageSize} total={inwardDisplay.length} onPage={(next)=>gstPage=next} label="inward lines"/><p class="register-scroll-hint">Swipe table to see tax columns. Export includes every matching line.</p>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Document</th><th>Supplier / Vendor</th><th>GSTIN</th><th>HSN/SAC</th><th>Rate</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">GST</th><th>ITC status</th></tr></thead><tbody>
        {#each pageGST(inwardDisplay) as entry (`${entry.kind}:${entry.row.id}`)}{@const r=entry.row}{#if entry.kind==='purchase'}<tr><td>{fmtDate(r.date)}</td><td><b>{r.documentNo}</b><small>{r.documentType}</small></td><td>{r.party}</td><td>{r.gstin||'—'}</td><td>{r.hsn||'—'}</td><td>{r.rate}%</td><td class="num">{money(r.taxable)}</td><td class="num">{money(r.cgst)}</td><td class="num">{money(r.sgst)}</td><td class="num">{money(r.igst)}</td><td class="num">{money(r.tax)}</td><td><span class="status review">Pending review</span></td></tr>{:else if entry.kind==='return'}<tr class="negative-row"><td>{fmtDate(r.date)}</td><td><b>{r.documentNo}</b><small>{r.documentType}</small></td><td>{r.party}</td><td>{r.gstin||'—'}</td><td>{r.hsn||'—'}</td><td>{r.rate}%</td><td class="num">-{money(r.taxable)}</td><td class="num">-{money(r.cgst)}</td><td class="num">-{money(r.sgst)}</td><td class="num">-{money(r.igst)}</td><td class="num">-{money(r.tax)}</td><td><span class="status review">Reverse / match credit note</span></td></tr>{:else}<tr><td>{fmtDate(r.date)}</td><td><b>{r.documentNo}</b><small>{r.product}</small></td><td>{r.party}</td><td>{r.gstin||'—'}</td><td>—</td><td>{r.rate}%</td><td class="num">{money(r.taxable)}</td><td class="num">{money(r.cgst)}</td><td class="num">{money(r.sgst)}</td><td class="num">{money(r.igst)}</td><td class="num">{money(r.tax)}</td><td><span class:eligible={r.itcEligible} class="status">{r.itcEligible?'Marked ITC':'Not marked ITC'}</span></td></tr>{/if}{/each}
        {#if !filteredPurchases.length && !filteredPurchaseReturns.length && !filteredExpenses.length}<tr><td colspan="12" class="empty-cell">No inward tax records for this period.</td></tr>{/if}
      </tbody></table></div>
      <RecordPager page={currentGSTPage(inwardDisplay.length)} pageSize={gstPageSize} total={inwardDisplay.length} onPage={(next)=>gstPage=next} label="inward lines"/>
      <p class="hint">“Pending review” is intentional: supplier invoice ITC must be checked against the original tax invoice, GSTIN validity, receipt of goods/services, blocked-credit rules and GSTR-2B. The module does not claim these amounts are eligible.</p>
    </section>
  {:else if tab === 'hsn'}
    <div class="report-grid">
      <section class="panel"><div class="panel-title"><div><h2>Outward HSN summary</h2><p>Net sales lines after sales credit-note reductions.</p></div><button class="secondary" onclick={()=>exportRows('hsn')}>Export CSV</button></div><div class="table-wrap"><table><thead><tr><th>HSN</th><th>Description</th><th>UQC</th><th>Qty</th><th>Rate</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">GST</th></tr></thead><tbody>{#each outwardHsn as r}<tr><td>{r.hsn}</td><td>{r.description}</td><td>{r.uqc}</td><td>{r.quantity}</td><td>{r.rate}%</td><td class="num">{money(r.taxable)}</td><td class="num">{money(r.cgst)}</td><td class="num">{money(r.sgst)}</td><td class="num">{money(r.igst)}</td><td class="num">{money(r.totalTax)}</td></tr>{:else}<tr><td colspan="10" class="empty-cell">No outward HSN lines.</td></tr>{/each}</tbody></table></div></section>
      <section class="panel"><div class="panel-title"><div><h2>Inward HSN summary</h2><p>Supplier purchase invoice lines after debit-note reductions.</p></div></div><div class="table-wrap"><table><thead><tr><th>HSN</th><th>Description</th><th>UQC</th><th>Qty</th><th>Rate</th><th class="num">Taxable</th><th class="num">GST</th></tr></thead><tbody>{#each inwardHsn as r}<tr><td>{r.hsn}</td><td>{r.description}</td><td>{r.uqc}</td><td>{r.quantity}</td><td>{r.rate}%</td><td class="num">{money(r.taxable)}</td><td class="num">{money(r.totalTax)}</td></tr>{:else}<tr><td colspan="7" class="empty-cell">No inward HSN lines.</td></tr>{/each}</tbody></table></div></section>
    </div>
    {#if noHsnCount}<section class="panel warning-panel"><b>{noHsnCount} outward invoice line(s) have missing HSN/SAC.</b><p>Check Product Master HSN codes. Future POS invoices now save the HSN on each line; older sales will use the current Product Master HSN if available.</p></section>{/if}
  {:else if tab === 'gstr3b'}
    <section class="panel">
      <div class="panel-title"><div><h2>GSTR-3B working summary</h2><p>Period-wise internal computation aid. Not a GST portal filing or return validation.</p></div></div>
      <h3>3.1(a) Outward taxable supplies (working)</h3>
      <div class="tax-grid"><div><span>Net taxable value</span><b>{money(netTaxableOutward)}</b></div><div><span>IGST</span><b>{money(outputIgst)}</b></div><div><span>CGST</span><b>{money(outputCgst)}</b></div><div><span>SGST / UTGST</span><b>{money(outputSgst)}</b></div><div><span>Unclassified place-of-supply tax</span><b class:negative={unknownPlaceTax>0}>{money(unknownPlaceTax)}</b></div><div><span>Total net output tax</span><b>{money(netOutputTax)}</b></div></div>
      <h3>4. Input tax credit — review buckets</h3>
      <div class="tax-grid"><div><span>Supplier invoice GST · pending GSTR-2B review</span><b>{money(netPurchaseTax)}</b></div><div><span>Expense GST marked potentially eligible</span><b>{money(expensePotentialItc)}</b></div><div><span>Expense GST not marked ITC</span><b>{money(expenseGst-expensePotentialItc)}</b></div><div><span>Supplier debit-note GST reversal</span><b>{money(purchaseReturnTax)}</b></div></div>
      <div class="estimate"><span>Illustrative output tax less expense-marked ITC only</span><strong>{money(expensePotentialNet)}</strong><small>Excludes supplier invoice ITC until each invoice is verified against GSTR-2B and eligibility requirements. Does not include other reversals, RCM, advances, previous-period adjustments or payment ledger credits.</small></div>
      <p class="hint">Use this as a preparation worksheet only. Reconcile outward invoices and credit notes with GSTR-1, supplier ITC with GSTR-2B, and actual tax liability / cash ledger with the GST portal before filing.</p>
    </section>
  {/if}

  <section class="disclaimer"><b>GST compliance boundary:</b> These are internal workings generated from WELLWITH OS records. They are not JSON/Excel files certified for portal upload, do not validate GSTINs or GSTR-2B matching, and do not determine legal ITC eligibility. Verify HSN/SAC, tax rates, place of supply, invoice classifications, credit-note reporting periods and applicable GST rules with your accountant before filing.</section>
{/if}
</div>
