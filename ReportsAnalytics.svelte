<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { onAuthStateChanged } from 'firebase/auth';
  import { collection, doc, getDoc, getDocs, limit, query } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { customerAcquisitionSegment, normalizeIndianMobile } from '../../services/customerIdentity';

  type RawDoc = { id: string; data: Record<string, unknown> };
  type SaleItem = { productId: string; sku: string; productName: string; quantity: number; lineTotal: number; gstRate: number };
  type Sale = { id: string; invoiceNo: string; date: string; channel: string; status: string; customerName: string; customerId: string; customerMobile: string; paymentMode: string; total: number; paidAmount: number; balanceDue: number; customerCreditBalance: number; sourceLeadAssignedToUid: string; items: SaleItem[] };
  type ReturnRow = { id: string; date: string; saleId: string; invoiceNo: string; productId: string; productName: string; sku: string; quantity: number; taxableAmount: number; totalAmount: number; restockStatus: string; batchId: string };
  type Product = { id: string; sku: string; name: string; category: string; reorderLevel: number; status: string };
  type Batch = { id: string; productId: string; productName: string; sku: string; batchNo: string; expiryDate: string; remainingQty: number; unitCost: number; status: string };
  type Expense = { id: string; date: string; expenseNo: string; category: string; description: string; taxableAmount: number; gstAmount: number; totalAmount: number; itcEligible: boolean; paymentMode: string };
  type Purchase = { id: string; date: string; purchaseNo: string; supplierName: string; totalAmount: number; balanceDue: number; netBalanceDue: number; status: string };
  type PurchaseReturn = { id: string; date: string; supplierName: string; totalAmount: number; quantity: number };
  type Campaign = { id: string; name: string; platform: string; status: string; startDate: string; endDate: string; spend: number; revenue: number; conversations: number; leads: number; orders: number; clicks: number; impressions: number };
  type StockRow = { productId: string; name: string; sku: string; units: number; value: number; reorderLevel: number; batches: number; expiredUnits: number };
  type ProductRow = { productId: string; name: string; sku: string; units: number; salesValue: number; returnsValue: number };
  type ExpenseGroup = { category: string; amount: number; count: number };
  type PayrollEntry = { id: string; runId: string; month: string; employeeName: string; employeeCode: string; netPayable: number; paidAmount: number; balanceDue: number; testMode: boolean };

  type CustomerRecord = { id:string; name:string; mobile:string; mobileNormalized:string; acquisitionChannel:string; lastInvoiceNo:string; type:string; status:string; createdAt:string };
  type LeadRecord = { id:string; leadNo:string; name:string; mobile:string; source:string; stage:string; priority:string; assignedTo:string; assignedToUid:string; followUpDate:string; createdAt:string; lostReason:string; estimatedValue:number };
  type Tab = 'overview' | 'crm' | 'sales' | 'customers' | 'inventory' | 'finance' | 'marketing';
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const monthStart = () => `${today().slice(0, 7)}-01`;
  const n = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0;
  const s = (v: unknown) => String(v ?? '');
  const money = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(v) ? v : 0);
  const integer = (v: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Number.isFinite(v) ? v : 0);
  const round = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
  const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const dateFromUnknown = (v: unknown): string => {
    if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '';
    if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate?: unknown }).toDate === 'function') {
      try { return (v as { toDate: () => Date }).toDate().toISOString().slice(0, 10); } catch { return ''; }
    }
    return '';
  };
  const inRange = (date: string, from: string, to: string) => Boolean(date) && (!from || date >= from) && (!to || date <= to);

  let loading = $state(true);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let fromDate = $state(monthStart());
  let toDate = $state(today());
  let activeTab = $state<Tab>('overview');
  let sales = $state<Sale[]>([]);
  let customerRecords = $state<CustomerRecord[]>([]);
  let salesReturns = $state<ReturnRow[]>([]);
  let products = $state<Product[]>([]);
  let batches = $state<Batch[]>([]);
  let movements = $state<RawDoc[]>([]);
  let expenses = $state<Expense[]>([]);
  let purchases = $state<Purchase[]>([]);
  let purchaseReturns = $state<PurchaseReturn[]>([]);
  let campaigns = $state<Campaign[]>([]);
  let crmLeads = $state<LeadRecord[]>([]);
  let crmMetricsAvailable = $state(false);
  let customersCount = $state(0);
  let suppliersCount = $state(0);
  let activeEmployeesCount = $state(0);
  let payrollMetricsAvailable = $state(false);
  let payrollEntries = $state<PayrollEntry[]>([]);
  let payrollTestEntries = $state<PayrollEntry[]>([]);
  let voidedRunIds = $state<Set<string>>(new Set());

  const completedSales = $derived(sales.filter(x => x.status.toLowerCase() === 'completed' && inRange(x.date, fromDate, toDate)));
  const periodSalesReturns = $derived(salesReturns.filter(x => inRange(x.date, fromDate, toDate)));
  const grossSales = $derived(round(completedSales.reduce((sum, x) => sum + x.total, 0)));
  const salesReturnValue = $derived(round(periodSalesReturns.reduce((sum, x) => sum + x.totalAmount, 0)));
  const netSales = $derived(round(grossSales - salesReturnValue));
  const salesUnits = $derived(completedSales.reduce((sum, x) => sum + x.items.reduce((q, item) => q + item.quantity, 0), 0));
  const avgInvoice = $derived(completedSales.length ? grossSales / completedSales.length : 0);
  const periodExpenses = $derived(expenses.filter(x => inRange(x.date, fromDate, toDate) && (x.totalAmount > 0)));
  const expenseTotal = $derived(round(periodExpenses.reduce((sum, x) => sum + x.totalAmount, 0)));
  const expenseTaxable = $derived(round(periodExpenses.reduce((sum, x) => sum + x.taxableAmount, 0)));
  const purchasePeriod = $derived(purchases.filter(x => x.status === 'active' && inRange(x.date, fromDate, toDate)));
  const purchaseReturnPeriod = $derived(purchaseReturns.filter(x => inRange(x.date, fromDate, toDate)));
  const purchaseGross = $derived(round(purchasePeriod.reduce((sum, x) => sum + x.totalAmount, 0)));
  const purchaseReturnTotal = $derived(round(purchaseReturnPeriod.reduce((sum, x) => sum + x.totalAmount, 0)));
  const netPurchases = $derived(round(purchaseGross - purchaseReturnTotal));

  const periodLeads = $derived(crmLeads.filter(x => inRange(x.createdAt, fromDate, toDate)));
  const crmOpenLeads = $derived(periodLeads.filter(x => !['converted','lost'].includes(x.stage)));
  const crmConverted = $derived(periodLeads.filter(x => x.stage === 'converted'));
  const crmLost = $derived(periodLeads.filter(x => x.stage === 'lost'));
  const crmOverdue = $derived(crmLeads.filter(x => x.followUpDate && x.followUpDate < today() && !['converted','lost'].includes(x.stage)));
  const crmUnassigned = $derived(crmLeads.filter(x => !x.assignedToUid && !['converted','lost'].includes(x.stage)));
  const crmConversionRate = $derived(periodLeads.length ? crmConverted.length / periodLeads.length * 100 : 0);
  const crmByTelecaller = $derived.by(() => {
    const map = new Map<string, {uid:string; name:string; assigned:number; converted:number; lost:number; open:number; revenue:number}>();
    for (const lead of periodLeads) {
      const uid = lead.assignedToUid || 'unassigned';
      const row = map.get(uid) ?? { uid, name:lead.assignedTo || (uid === 'unassigned' ? 'Unassigned' : 'Unknown staff'), assigned:0, converted:0, lost:0, open:0, revenue:0 };
      row.assigned++;
      if (lead.stage === 'converted') row.converted++;
      else if (lead.stage === 'lost') row.lost++;
      else row.open++;
      map.set(uid,row);
    }
    for (const sale of completedSales) {
      const uid = sale.sourceLeadAssignedToUid;
      if (uid && map.has(uid)) map.get(uid)!.revenue += sale.total;
    }
    return [...map.values()].map(row=>({...row, conversionRate:row.assigned ? row.converted/row.assigned*100 : 0, revenue:round(row.revenue)})).sort((a,b)=>b.converted-a.converted || b.revenue-a.revenue);
  });
  const crmBySource = $derived.by(() => {
    const map = new Map<string,{source:string;leads:number;converted:number;lost:number}>();
    for (const lead of periodLeads) {
      const source = lead.source || 'Unspecified';
      const row = map.get(source) ?? {source,leads:0,converted:0,lost:0};
      row.leads++;
      if (lead.stage==='converted') row.converted++;
      if (lead.stage==='lost') row.lost++;
      map.set(source,row);
    }
    return [...map.values()].map(row=>({...row,conversionRate:row.leads?row.converted/row.leads*100:0})).sort((a,b)=>b.leads-a.leads);
  });
  const crmLostReasons = $derived.by(() => {
    const map = new Map<string,number>();
    for (const lead of crmLost) { const reason=lead.lostReason || 'Not specified'; map.set(reason,(map.get(reason)||0)+1); }
    return [...map.entries()].map(([reason,count])=>({reason,count})).sort((a,b)=>b.count-a.count);
  });

  const salesByChannel = $derived.by(() => {
    const map = new Map<string, number>();
    for (const sale of completedSales) map.set(sale.channel || 'store', (map.get(sale.channel || 'store') ?? 0) + sale.total);
    return [...map.entries()].map(([channel, value]) => ({ channel: channel.toUpperCase(), value: round(value), share: grossSales > 0 ? value / grossSales * 100 : 0 })).sort((a, b) => b.value - a.value);
  });

  const customerAnalytics = $derived.by(() => {
    const activeCustomers = customerRecords.filter(c => c.status === 'active');
    const keyForSale = (sale:Sale) => sale.customerId || normalizeIndianMobile(sale.customerMobile);
    const completedAll = sales.filter(x => x.status.toLowerCase() === 'completed');
    const byCustomer = new Map<string, Sale[]>();
    for (const sale of completedAll) {
      const key = keyForSale(sale);
      if (!key) continue;
      const rows = byCustomer.get(key) ?? [];
      rows.push(sale); byCustomer.set(key, rows);
    }
    const periodCustomers = new Set(completedSales.map(keyForSale).filter(Boolean));
    const repeatCustomers = [...byCustomer.values()].filter(rows => rows.length >= 2).length;
    const lastPurchase = [...byCustomer.entries()].map(([key, rows]) => ({
      key, count:rows.length, value:round(rows.reduce((sum,row)=>sum+row.total,0)),
      lastDate:(rows.map(row=>row.date).filter(Boolean).sort().slice(-1)[0]) ?? '',
      name:rows[0]?.customerName || 'Customer'
    }));
    const cutoff30 = new Date(); cutoff30.setDate(cutoff30.getDate()-30);
    const cutoff60 = new Date(); cutoff60.setDate(cutoff60.getDate()-60);
    const toDay = (d:Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const active30 = lastPurchase.filter(x => x.lastDate && x.lastDate >= toDay(cutoff30)).length;
    const lapsed60 = lastPurchase.filter(x => x.lastDate && x.lastDate < toDay(cutoff60)).length;
    const noPurchase = activeCustomers.filter(c => !byCustomer.has(c.id) && !(c.mobileNormalized && byCustomer.has(normalizeIndianMobile(c.mobileNormalized)))).length;
    const segmentRows = (['store','online','b2b','exhibition'] as const).map(segment => {
      const members = activeCustomers.filter(c => customerAcquisitionSegment({acquisitionChannel:c.acquisitionChannel,type:c.type,lastInvoiceNo:c.lastInvoiceNo}) === segment);
      const memberIds = new Set(members.flatMap(c => [c.id, normalizeIndianMobile(c.mobileNormalized || c.mobile)].filter(Boolean)));
      const salesForSegment = completedSales.filter(sale => memberIds.has(sale.customerId) || memberIds.has(normalizeIndianMobile(sale.customerMobile)));
      return {segment, customers:members.length, orders:salesForSegment.length, revenue:round(salesForSegment.reduce((sum,row)=>sum+row.total,0))};
    });
    const lapsedRows = lastPurchase.filter(x => x.lastDate && x.lastDate < toDay(cutoff60)).sort((a,b)=>a.lastDate.localeCompare(b.lastDate)).slice(0,20);
    return { activeCustomers:activeCustomers.length, periodCustomers:periodCustomers.size, repeatCustomers,
      repeatRate:byCustomer.size ? repeatCustomers/byCustomer.size*100 : 0, active30, lapsed60, noPurchase,
      segmentRows, lapsedRows, lifetimeCustomerSales:lastPurchase.reduce((sum,row)=>sum+row.value,0) };
  });

  const productPerformance = $derived.by(() => {
    const map = new Map<string, ProductRow>();
    for (const sale of completedSales) {
      for (const item of sale.items) {
        const id = item.productId || `${item.sku}-${item.productName}`;
        const row = map.get(id) ?? { productId: id, name: item.productName || 'Unknown product', sku: item.sku, units: 0, salesValue: 0, returnsValue: 0 };
        row.units += item.quantity;
        row.salesValue += item.lineTotal;
        map.set(id, row);
      }
    }
    for (const ret of periodSalesReturns) {
      const id = ret.productId || `${ret.sku}-${ret.productName}`;
      const row = map.get(id) ?? { productId: id, name: ret.productName || 'Returned product', sku: ret.sku, units: 0, salesValue: 0, returnsValue: 0 };
      row.units -= ret.quantity;
      row.returnsValue += ret.totalAmount;
      map.set(id, row);
    }
    return [...map.values()].map(row => ({ ...row, units: Math.max(0, row.units), salesValue: round(row.salesValue), returnsValue: round(row.returnsValue), netValue: round(row.salesValue - row.returnsValue) }))
      .sort((a, b) => b.units - a.units || b.netValue - a.netValue).slice(0, 12);
  });

  const expenseGroups = $derived.by(() => {
    const map = new Map<string, ExpenseGroup>();
    for (const expense of periodExpenses) {
      const key = expense.category || 'Other';
      const group = map.get(key) ?? { category: key, amount: 0, count: 0 };
      group.amount += expense.totalAmount;
      group.count += 1;
      map.set(key, group);
    }
    return [...map.values()].map(x => ({ ...x, amount: round(x.amount) })).sort((a, b) => b.amount - a.amount);
  });

  const stockRows = $derived.by(() => {
    const map = new Map<string, StockRow>();
    const todayValue = today();
    for (const batch of batches) {
      const row = map.get(batch.productId) ?? { productId: batch.productId, name: batch.productName || 'Unknown product', sku: batch.sku, units: 0, value: 0, reorderLevel: 0, batches: 0, expiredUnits: 0 };
      const qty = Math.max(0, batch.remainingQty);
      row.value += qty * batch.unitCost;
      row.batches += qty > 0 ? 1 : 0;
      if (batch.expiryDate && batch.expiryDate < todayValue) row.expiredUnits += qty;
      else row.units += qty;
      map.set(batch.productId, row);
    }
    for (const product of products) {
      const row = map.get(product.id) ?? { productId: product.id, name: product.name, sku: product.sku, units: 0, value: 0, reorderLevel: 0, batches: 0, expiredUnits: 0 };
      row.reorderLevel = product.reorderLevel;
      row.name = product.name || row.name;
      row.sku = product.sku || row.sku;
      map.set(product.id, row);
    }
    return [...map.values()].map(row => ({ ...row, value: round(row.value) })).sort((a, b) => (a.units - a.reorderLevel) - (b.units - b.reorderLevel));
  });
  const totalStockUnits = $derived(stockRows.reduce((sum, x) => sum + x.units, 0));
  const totalStockValue = $derived(round(stockRows.reduce((sum, x) => sum + x.value, 0)));
  const expiredStockUnits = $derived(stockRows.reduce((sum, x) => sum + x.expiredUnits, 0));
  const lowStockCount = $derived(stockRows.filter(x => x.reorderLevel > 0 && x.units <= x.reorderLevel).length);

  const receivables = $derived(round(sales.filter(x => x.status.toLowerCase() === 'completed').reduce((sum, x) => sum + Math.max(0, x.balanceDue), 0)));
  const customerCredit = $derived(round(sales.filter(x => x.status.toLowerCase() === 'completed').reduce((sum, x) => sum + Math.max(0, x.customerCreditBalance), 0)));
  const supplierPayables = $derived(round(purchases.filter(x => x.status === 'active').reduce((sum, x) => sum + Math.max(0, x.netBalanceDue), 0)));
  const supplierCredits = $derived(round(purchases.filter(x => x.status === 'active').reduce((sum, x) => sum + Math.max(0, -x.netBalanceDue), 0)));

  const campaignsInPeriod = $derived(campaigns.filter(c => (!c.startDate || c.startDate <= toDate) && (!c.endDate || c.endDate >= fromDate)));
  const campaignSpend = $derived(round(campaignsInPeriod.reduce((sum, c) => sum + c.spend, 0)));
  const campaignRevenue = $derived(round(campaignsInPeriod.reduce((sum, c) => sum + c.revenue, 0)));
  const campaignROAS = $derived(campaignSpend > 0 ? campaignRevenue / campaignSpend : 0);
  const campaignConversations = $derived(campaignsInPeriod.reduce((sum, c) => sum + c.conversations, 0));
  const campaignLeads = $derived(campaignsInPeriod.reduce((sum, c) => sum + c.leads, 0));

  const activePayrollEntries = $derived(payrollEntries.filter(p => p.month >= fromDate.slice(0, 7) && p.month <= toDate.slice(0, 7)));
  const payrollNet = $derived(round(activePayrollEntries.reduce((sum, p) => sum + p.netPayable, 0)));
  const payrollPaid = $derived(round(activePayrollEntries.reduce((sum, p) => sum + p.paidAmount, 0)));
  const payrollDue = $derived(round(activePayrollEntries.reduce((sum, p) => sum + Math.max(0, p.balanceDue), 0)));
  const testPayrollInPeriod = $derived(payrollTestEntries.filter(p => p.month >= fromDate.slice(0, 7) && p.month <= toDate.slice(0, 7)));
  const maxExpense = $derived(Math.max(1, ...expenseGroups.map(x => x.amount)));
  const periodLabel = $derived(`${fromDate || 'All dates'} to ${toDate || 'All dates'}`);

  async function load() {
    loading = true; error = ''; notice = '';
    if (!db || !auth?.currentUser) { authorized = false; loading = false; error = 'Sign in with an active WELLWITH OS account assigned to Reports & Analytics.'; return; }
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (!profile.exists() || !canAccessModule(profile.data().role, 'reports') || profile.data().status !== 'active') throw new Error('Your assigned role does not have access to this module.');
      authorized = true;
      const includePayroll = profile.data().role === 'super_admin' || profile.data().role === 'owner';
      const includeCrm = ['super_admin','owner','manager','marketing'].includes(String(profile.data().role));
      payrollMetricsAvailable = includePayroll;
      crmMetricsAvailable = includeCrm;
      const names = [
        'sales', 'salesReturns', 'products', 'inventoryBatches', 'inventoryMovements',
        'expenses', 'purchaseInvoices', 'purchaseReturns', 'customers', 'suppliers',
        'marketingCampaigns'
      ];
      if (includePayroll) names.push('hrRecords');
      const [snapshots, leadSnapshot] = await Promise.all([
        Promise.all(names.map(name => getDocs(query(collection(db!, name), limit(5000))))),
        includeCrm ? getDocs(query(collection(db!, 'leads'), limit(5000))) : Promise.resolve(null)
      ]);
      const rows = (index: number): RawDoc[] => snapshots[index]?.docs.map(d => ({ id: d.id, data: d.data() as Record<string, unknown> })) ?? [];
      crmLeads = leadSnapshot?.docs.map(d => { const data=d.data(); return {
        id:d.id, leadNo:s(data.leadNo || d.id), name:s(data.name), mobile:s(data.mobile), source:s(data.source),
        stage:s(data.stage || 'new'), priority:s(data.priority || 'normal'), assignedTo:s(data.assignedTo), assignedToUid:s(data.assignedToUid),
        followUpDate:s(data.followUpDate), createdAt:dateFromUnknown(data.createdAt), lostReason:s(data.lostReason), estimatedValue:n(data.estimatedValue)
      }; }) ?? [];
      const saleRows = rows(0);
      sales = saleRows.map(({ id, data }) => ({
        id, invoiceNo: s(data.invoiceNo || id), date: s(data.saleDate) || dateFromUnknown(data.createdAt),
        channel: s(data.channel || 'store'), status: s(data.status || 'unknown'), customerName: s(data.customerName), customerId:s(data.customerId), customerMobile:s(data.customerMobile),
        paymentMode: s(data.paymentMode), total: n(data.total ?? data.subtotal), paidAmount: n(data.paidAmount),
        balanceDue: n(data.balanceDue), customerCreditBalance: n(data.customerCreditBalance), sourceLeadAssignedToUid:s(data.sourceLeadAssignedToUid),
        items: Array.isArray(data.items) ? (data.items as Record<string, unknown>[]).map(item => ({
          productId: s(item.productId), sku: s(item.sku), productName: s(item.productName), quantity: n(item.quantity),
          lineTotal: n(item.lineTotal ?? n(item.unitPrice) * n(item.quantity)), gstRate: n(item.gstRate)
        })) : []
      }));
      salesReturns = rows(1).map(({ id, data }) => ({
        id, date: s(data.returnDate) || dateFromUnknown(data.createdAt), saleId: s(data.saleId), invoiceNo: s(data.invoiceNo),
        productId: s(data.productId), productName: s(data.productName), sku: s(data.sku), quantity: n(data.quantity),
        taxableAmount: n(data.taxableAmount), totalAmount: n(data.totalAmount), restockStatus: s(data.restockStatus), batchId: s(data.batchId)
      }));
      products = rows(2).map(({ id, data }) => ({ id, sku: s(data.sku), name: s(data.name), category: s(data.category || 'Uncategorised'), reorderLevel: n(data.reorderLevel), status: s(data.status || 'active') }));
      batches = rows(3).map(({ id, data }) => ({ id, productId: s(data.productId), productName: s(data.productName), sku: s(data.sku), batchNo: s(data.batchNo), expiryDate: s(data.expiryDate), remainingQty: n(data.remainingQty), unitCost: n(data.unitCost), status: s(data.status || 'active') }));
      movements = rows(4);
      expenses = rows(5).map(({ id, data }) => ({ id, date: s(data.expenseDate) || dateFromUnknown(data.createdAt), expenseNo: s(data.expenseNo || id), category: s(data.category || 'Other'), description: s(data.description), taxableAmount: n(data.taxableAmount), gstAmount: n(data.gstAmount), totalAmount: n(data.totalAmount), itcEligible: Boolean(data.itcEligible), paymentMode: s(data.paymentMode) }));
      purchases = rows(6).map(({ id, data }) => {
        const balance = n(data.balanceDue);
        const ret = n(data.purchaseReturnAmount);
        return { id, date: s(data.invoiceDate) || dateFromUnknown(data.createdAt), purchaseNo: s(data.purchaseNo || id), supplierName: s(data.supplierName), totalAmount: n(data.totalAmount), balanceDue: balance, netBalanceDue: data.netBalanceDue === undefined ? balance - ret : n(data.netBalanceDue), status: s(data.status || 'active') };
      });
      purchaseReturns = rows(7).map(({ id, data }) => ({ id, date: s(data.returnDate) || dateFromUnknown(data.createdAt), supplierName: s(data.supplierName), totalAmount: n(data.totalAmount), quantity: n(data.quantity) }));
      customerRecords = rows(8).map(({id,data}) => ({
        id, name:s(data.name), mobile:s(data.mobile), mobileNormalized:s(data.mobileNormalized || data.mobile),
        acquisitionChannel:s(data.acquisitionChannel || data.acquisitionSource), lastInvoiceNo:s(data.lastInvoiceNo), type:s(data.type || 'retail'),
        status:s(data.status || 'active'), createdAt:dateFromUnknown(data.createdAt)
      }));
      customersCount = customerRecords.filter(x => x.status === 'active').length;
      suppliersCount = rows(9).filter(x => s(x.data.status || 'active') === 'active').length;
      campaigns = rows(10).map(({ id, data }) => ({ id, name: s(data.name), platform: s(data.platform), status: s(data.status), startDate: s(data.startDate), endDate: s(data.endDate), spend: n(data.spend), revenue: n(data.revenue), conversations: n(data.conversations), leads: n(data.leads), orders: n(data.orders), clicks: n(data.clicks), impressions: n(data.impressions) }));
      const hrRows = includePayroll ? rows(11) : [];
      activeEmployeesCount = hrRows.filter(x => s(x.data.recordType) === 'employee' && s(x.data.status || 'active') === 'active').length;
      const voids = hrRows.filter(x => s(x.data.recordType) === 'payrollVoid').map(x => s(x.data.runId));
      voidedRunIds = new Set(voids);
      const mapPayroll = (row: RawDoc): PayrollEntry => ({
        id: row.id, runId: s(row.data.runId), month: s(row.data.month), employeeName: s(row.data.employeeName), employeeCode: s(row.data.employeeCode),
        netPayable: n(row.data.netPayable), paidAmount: n(row.data.paidAmount),
        balanceDue: row.data.balanceDue === undefined ? n(row.data.netPayable) - n(row.data.paidAmount) : n(row.data.balanceDue),
        testMode: Boolean(row.data.testMode)
      });
      const entries = hrRows.filter(x => s(x.data.recordType) === 'payrollEntry').map(mapPayroll).filter(x => !voidedRunIds.has(x.runId));
      payrollEntries = entries.filter(x => !x.testMode);
      payrollTestEntries = entries.filter(x => x.testMode);
    } catch (e) {
      authorized = false;
      error = e instanceof Error ? e.message : 'Unable to load reporting data.';
    } finally { loading = false; }
  }

  function resetDates() { fromDate = monthStart(); toDate = today(); }
  function exportCsv() {
    let rows: unknown[][] = [];
    let filename = 'wellwith-reports-overview';
    if (activeTab === 'crm') {
      filename = 'wellwith-crm-performance';
      rows = [['Lead No','Lead Name','Mobile','Created','Source','Stage','Priority','Assigned To','Follow-up','Lost Reason','Estimated Value'], ...periodLeads.map(x=>[x.leadNo,x.name,x.mobile,x.createdAt,x.source,x.stage,x.priority,x.assignedTo,x.followUpDate,x.lostReason,x.estimatedValue]), [], ['Telecaller','Assigned','Converted','Lost','Open','Conversion %','Attributed revenue'], ...crmByTelecaller.map(x=>[x.name,x.assigned,x.converted,x.lost,x.open,x.conversionRate.toFixed(1),x.revenue]), [], ['Lead source','Leads','Converted','Lost','Conversion %'], ...crmBySource.map(x=>[x.source,x.leads,x.converted,x.lost,x.conversionRate.toFixed(1)])];
    } else if (activeTab === 'sales') {
      filename = 'wellwith-sales-report';
      rows = [['Invoice', 'Date', 'Channel', 'Customer', 'Payment', 'Units', 'Gross sales', 'Status'], ...completedSales.map(x => [x.invoiceNo, x.date, x.channel, x.customerName, x.paymentMode, x.items.reduce((sum, item) => sum + item.quantity, 0), x.total, x.status])];
    } else if (activeTab === 'customers') {
      filename = 'wellwith-customer-retention';
      rows = [['Customer segment','Customers','Completed invoices in selected period','Sales value in selected period'], ...customerAnalytics.segmentRows.map(x => [x.segment,x.customers,x.orders,x.revenue]),
        [], ['Metric','Value'], ['Active customers',customerAnalytics.activeCustomers], ['Unique buying customers in selected period',customerAnalytics.periodCustomers], ['Repeat customers (2+ completed invoices lifetime)',customerAnalytics.repeatCustomers], ['Repeat customer rate',`${customerAnalytics.repeatRate.toFixed(1)}%`], ['Purchased in last 30 days',customerAnalytics.active30], ['No purchase in 60+ days',customerAnalytics.lapsed60], ['Active customer records with no linked sales',customerAnalytics.noPurchase],
        [], ['Lapsed customer','Last purchase','Completed invoices','Lifetime sales'], ...customerAnalytics.lapsedRows.map(x=>[x.name,x.lastDate,x.count,x.value])];
    } else if (activeTab === 'inventory') {
      filename = 'wellwith-inventory-report';
      rows = [['Product', 'SKU', 'Available units', 'Expired units', 'Batches', 'Stock value', 'Reorder level'], ...stockRows.map(x => [x.name, x.sku, x.units, x.expiredUnits, x.batches, x.value, x.reorderLevel])];
    } else if (activeTab === 'finance') {
      filename = 'wellwith-finance-report';
      rows = [['Expense date', 'Expense no', 'Category', 'Description', 'Taxable', 'GST', 'Total', 'Payment mode'], ...periodExpenses.map(x => [x.date, x.expenseNo, x.category, x.description, x.taxableAmount, x.gstAmount, x.totalAmount, x.paymentMode])];
    } else if (activeTab === 'marketing') {
      filename = 'wellwith-marketing-report';
      rows = [['Campaign', 'Platform', 'Status', 'Start', 'End', 'Recorded spend', 'Attributed revenue', 'Conversations', 'Leads', 'Orders', 'ROAS'], ...campaignsInPeriod.map(x => [x.name, x.platform, x.status, x.startDate, x.endDate, x.spend, x.revenue, x.conversations, x.leads, x.orders, x.spend > 0 ? x.revenue / x.spend : 0])];
    } else {
      filename = 'wellwith-management-summary';
      rows = [
        ['Metric', 'Value', 'Basis'],
        ['Gross sales', grossSales, 'Date range; completed invoices; GST-inclusive'],
        ['Sales returns', salesReturnValue, 'Date range; credit notes'],
        ['Net sales', netSales, 'Gross sales less sales returns'],
        ['Operating expenses', expenseTotal, 'Date range; paid expenses; GST-inclusive'],
        ['Net purchases', netPurchases, 'Purchase invoices less purchase returns'],
        ['Current stock value', totalStockValue, 'Current on-hand batch quantities × recorded batch unit cost'],
        ['Receivables', receivables, 'Current snapshot from sales balanceDue'],
        ['Customer credit balance', customerCredit, 'Current snapshot from sale customerCreditBalance'],
        ['Supplier payables', supplierPayables, 'Current snapshot from purchase invoice netBalanceDue'],
        ['Campaign spend', campaignSpend, 'Cumulative manually entered campaign metrics for overlapping campaigns'],
        ['Campaign attributed revenue', campaignRevenue, 'Cumulative manually attributed campaign metrics']
      ];
    }
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = `${filename}-${today()}.csv`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }

  if (auth) onAuthStateChanged(auth, user => { if (user) void load(); else { authorized = false; loading = false; error = 'Sign in with an active account assigned to Reports & Analytics.'; } });
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
</script>

<svelte:head><title>Reports & Analytics · WELLWITH OS</title></svelte:head>

<div class="page-heading">
  <div><p class="eyebrow">MANAGEMENT</p><h1>Reports & Analytics</h1><p class="muted">One reporting view across sales, stock, finance, campaigns and people.</p></div>
  <button class="secondary" onclick={load} disabled={loading}>{loading ? 'Loading…' : '↻ Refresh'}</button>
</div>

{#if import.meta.env.DEV}
  <div class="dev-banner"><b>DEVELOPMENT DATA</b><span>Use these reports for testing and management review only. Verify source records before relying on financial figures externally. Test payroll is separated from regular payroll metrics.</span></div>
{/if}
{#if error}<div class="message error">{error}</div>{/if}
{#if loading}
  <section class="panel empty">Loading reports from Firestore…</section>
{:else if !authorized}
  <section class="panel empty">Reports access is unavailable. Check your assigned role and Firestore read permissions.</section>
{:else}
  <section class="filters panel">
    <label>From date<input type="date" bind:value={fromDate} /></label>
    <label>To date<input type="date" bind:value={toDate} min={fromDate} /></label>
    <button class="text-button" onclick={resetDates}>This month</button>
    <span class="filter-spacer"></span>
    <span class="period-label">{periodLabel}</span>
    <button class="secondary" onclick={exportCsv}>Export {activeTab === 'overview' ? 'summary' : activeTab} CSV</button>
  </section>

  <div class="tabs">
    <button class:active={activeTab === 'overview'} onclick={() => activeTab = 'overview'}>Overview</button>
    {#if crmMetricsAvailable}<button class:active={activeTab === 'crm'} onclick={() => activeTab = 'crm'}>CRM performance</button>{/if}
    <button class:active={activeTab === 'sales'} onclick={() => activeTab = 'sales'}>Sales & products</button>
    <button class:active={activeTab === 'customers'} onclick={() => activeTab = 'customers'}>Customers & retention</button>
    <button class:active={activeTab === 'inventory'} onclick={() => activeTab = 'inventory'}>Inventory</button>
    <button class:active={activeTab === 'finance'} onclick={() => activeTab = 'finance'}>Finance</button>
    <button class:active={activeTab === 'marketing'} onclick={() => activeTab = 'marketing'}>Marketing & people</button>
  </div>

  {#if activeTab === 'overview'}
    <div class="metric-grid">
      <div class="metric-card"><span>Gross sales</span><strong>{money(grossSales)}</strong><small>{completedSales.length} completed invoices · GST-inclusive</small></div>
      <div class="metric-card"><span>Sales returns</span><strong>{money(salesReturnValue)}</strong><small>{periodSalesReturns.length} return records</small></div>
      <div class="metric-card"><span>Net sales</span><strong>{money(netSales)}</strong><small>Gross sales less recorded returns</small></div>
      <div class="metric-card"><span>Operating expenses</span><strong>{money(expenseTotal)}</strong><small>{periodExpenses.length} paid expense entries · GST-inclusive</small></div>
    </div>
    <div class="metric-grid secondary-metrics">
      <div class="metric-card"><span>Units sold</span><strong>{integer(salesUnits)}</strong><small>Before returns</small></div>
      <div class="metric-card"><span>Average invoice</span><strong>{money(avgInvoice)}</strong><small>Based on completed invoices</small></div>
      <div class="metric-card"><span>Net purchases</span><strong>{money(netPurchases)}</strong><small>Invoices less supplier returns</small></div>
      <div class="metric-card"><span>Current inventory value</span><strong>{money(totalStockValue)}</strong><small>{integer(totalStockUnits)} non-expired units available</small></div>
    </div>
    <div class="overview-grid">
      <section class="panel">
        <div class="panel-title"><div><h2>Sales by channel</h2><p>Completed invoice values for the selected period.</p></div></div>
        {#if salesByChannel.length === 0}<div class="empty-small">No completed sales in this date range.</div>{:else}
          {#each salesByChannel as channel}
            <div class="bar-row"><div><span>{channel.channel}</span><b>{money(channel.value)}</b></div><div class="bar-track"><div class="bar-fill" style={`width:${Math.max(2, channel.share)}%`}></div></div><small>{channel.share.toFixed(1)}%</small></div>
          {/each}
        {/if}
      </section>
      <section class="panel">
        <div class="panel-title"><div><h2>Expense categories</h2><p>Paid operating expenses by category.</p></div></div>
        {#if expenseGroups.length === 0}<div class="empty-small">No expenses in this date range.</div>{:else}
          {#each expenseGroups.slice(0, 7) as group}
            <div class="bar-row"><div><span>{group.category}</span><b>{money(group.amount)}</b></div><div class="bar-track"><div class="bar-fill alt" style={`width:${Math.max(2, group.amount / maxExpense * 100)}%`}></div></div><small>{group.count} entries</small></div>
          {/each}
        {/if}
      </section>
    </div>
    <div class="snapshot-grid">
      <section class="panel">
        <div class="panel-title"><div><h2>Current account position</h2><p>Live subledger balances; not restricted to the date filter.</p></div><span class="snapshot-tag">AS OF NOW</span></div>
        <div class="snapshot-row"><span>Customer invoice receivables</span><b>{money(receivables)}</b></div>
        <div class="snapshot-row"><span>Customer credit balances</span><b>{money(customerCredit)}</b></div>
        <div class="snapshot-row"><span>Supplier payables</span><b>{money(supplierPayables)}</b></div>
        <div class="snapshot-row"><span>Supplier credit balances</span><b>{money(supplierCredits)}</b></div>
      </section>
      <section class="panel">
        <div class="panel-title"><div><h2>Operating health</h2><p>Current stock and payroll indicators.</p></div></div>
        <div class="health-grid"><div><small>Active customers</small><b>{integer(customersCount)}</b></div><div><small>Active suppliers</small><b>{integer(suppliersCount)}</b></div><div><small>Low-stock products</small><b>{integer(lowStockCount)}</b></div><div><small>Expired stock units</small><b>{integer(expiredStockUnits)}</b></div><div><small>Regular payroll payable</small><b>{payrollMetricsAvailable ? money(payrollDue) : 'Restricted'}</b></div><div><small>Test payroll entries</small><b>{payrollMetricsAvailable ? integer(testPayrollInPeriod.length) : 'Restricted'}</b></div></div>
      </section>
    </div>
  {:else if activeTab === 'crm'}
    {#if !crmMetricsAvailable}<section class="panel"><p class="empty">CRM performance reports are restricted to management roles.</p></section>{:else}
      <div class="metric-grid compact-grid">
        <div class="metric-card"><span>Leads created</span><strong>{integer(periodLeads.length)}</strong><small>Selected date range · max 5,000 loaded records</small></div>
        <div class="metric-card"><span>Converted leads</span><strong>{integer(crmConverted.length)}</strong><small>{crmConversionRate.toFixed(1)}% of leads created in period</small></div>
        <div class="metric-card"><span>Open pipeline</span><strong>{integer(crmOpenLeads.length)}</strong><small>Not converted or marked lost</small></div>
        <div class="metric-card"><span>Overdue follow-ups</span><strong>{integer(crmOverdue.length)}</strong><small>Current snapshot · due before today</small></div>
      </div>
      <div class="metric-grid secondary-metrics">
        <div class="metric-card"><span>Unassigned open leads</span><strong>{integer(crmUnassigned.length)}</strong></div>
        <div class="metric-card"><span>Lost leads</span><strong>{integer(crmLost.length)}</strong></div>
        <div class="metric-card"><span>Estimated open pipeline</span><strong>{money(crmOpenLeads.reduce((sum,x)=>sum+x.estimatedValue,0))}</strong><small>Estimated values only, not booked revenue</small></div>
        <div class="metric-card"><span>Lead data coverage</span><strong>{integer(crmLeads.length)}</strong><small>Records loaded for report calculations</small></div>
      </div>
      <section class="panel"><div class="panel-title"><div><h2>Telecaller performance</h2><p>Lead ownership and stage outcomes for leads created in the selected date range. Revenue is not attributed unless source-lead attribution is present.</p></div></div><div class="table-wrap"><table><thead><tr><th>Telecaller</th><th class="num">Assigned</th><th class="num">Converted</th><th class="num">Lost</th><th class="num">Open</th><th class="num">Conversion</th><th class="num">Attributed sales</th></tr></thead><tbody>{#each crmByTelecaller as row (row.uid)}<tr><td><b>{row.name}</b></td><td class="num">{integer(row.assigned)}</td><td class="num">{integer(row.converted)}</td><td class="num">{integer(row.lost)}</td><td class="num">{integer(row.open)}</td><td class="num">{row.conversionRate.toFixed(1)}%</td><td class="num">{money(row.revenue)}</td></tr>{:else}<tr><td colspan="7" class="empty-cell">No leads in this date range.</td></tr>{/each}</tbody></table></div></section>
      <div class="overview-grid">
        <section class="panel"><div class="panel-title"><div><h2>Lead source conversion</h2><p>Shows which sources generate converted leads.</p></div></div><div class="table-wrap"><table><thead><tr><th>Source</th><th class="num">Leads</th><th class="num">Converted</th><th class="num">Lost</th><th class="num">Conversion</th></tr></thead><tbody>{#each crmBySource as row}<tr><td>{row.source}</td><td class="num">{row.leads}</td><td class="num">{row.converted}</td><td class="num">{row.lost}</td><td class="num">{row.conversionRate.toFixed(1)}%</td></tr>{:else}<tr><td colspan="5" class="empty-cell">No source data in this period.</td></tr>{/each}</tbody></table></div></section>
        <section class="panel"><div class="panel-title"><div><h2>Lost lead reasons</h2><p>Reason captured when a lead is marked lost.</p></div></div>{#each crmLostReasons as row}<div class="snapshot-row"><span>{row.reason}</span><b>{integer(row.count)}</b></div>{:else}<p class="empty-small">No lost leads in the selected period.</p>{/each}</section>
      </div>
      <section class="panel"><div class="panel-title"><div><h2>Follow-up recovery list</h2><p>Open leads whose follow-up date has passed. This is a live exception list, not restricted to the selected creation period.</p></div></div><div class="table-wrap"><table><thead><tr><th>Lead</th><th>Mobile</th><th>Assigned to</th><th>Follow-up date</th><th>Stage</th><th>Priority</th></tr></thead><tbody>{#each crmOverdue.slice(0,100) as row (row.id)}<tr><td><b>{row.name}</b><small>{row.leadNo}</small></td><td>{row.mobile}</td><td>{row.assignedTo || 'Unassigned'}</td><td>{row.followUpDate}</td><td>{row.stage}</td><td>{row.priority}</td></tr>{:else}<tr><td colspan="6" class="empty-cell">No overdue follow-ups found.</td></tr>{/each}</tbody></table></div><p class="hint">Overdue list is capped at 100 visible rows. Lead reports use up to 5,000 source records; older records beyond this query limit are not included.</p></section>
    {/if}
  {:else if activeTab === 'sales'}
    <div class="metric-grid compact-grid"><div class="metric-card"><span>Completed invoices</span><strong>{integer(completedSales.length)}</strong></div><div class="metric-card"><span>Net sales value</span><strong>{money(netSales)}</strong></div><div class="metric-card"><span>Units net of returns</span><strong>{integer(Math.max(0, productPerformance.reduce((sum, x) => sum + x.units, 0)))}</strong></div><div class="metric-card"><span>Average invoice</span><strong>{money(avgInvoice)}</strong></div></div>
    <section class="panel"><div class="panel-title"><div><h2>Top products</h2><p>Sales less recorded credit-note quantities and values.</p></div></div><div class="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th class="num">Net units</th><th class="num">Gross sales</th><th class="num">Returns</th><th class="num">Net value</th></tr></thead><tbody>
      {#each productPerformance as row (row.productId)}<tr><td><b>{row.name}</b></td><td>{row.sku || '—'}</td><td class="num">{integer(row.units)}</td><td class="num">{money(row.salesValue)}</td><td class="num">{money(row.returnsValue)}</td><td class="num"><b>{money(row.netValue)}</b></td></tr>{:else}<tr><td colspan="6" class="empty-cell">No product sales in this period.</td></tr>{/each}
    </tbody></table></div></section>
    <section class="panel"><div class="panel-title"><div><h2>Sales invoices</h2><p>Completed invoices in the selected period.</p></div></div><div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Channel</th><th>Payment</th><th class="num">Units</th><th class="num">Total</th></tr></thead><tbody>
      {#each completedSales.slice().sort((a,b)=>b.date.localeCompare(a.date)) as sale (sale.id)}<tr><td><b>{sale.invoiceNo}</b></td><td>{sale.date}</td><td>{sale.customerName || 'Walk-in customer'}</td><td>{sale.channel.toUpperCase()}</td><td>{sale.paymentMode}</td><td class="num">{integer(sale.items.reduce((sum,item)=>sum+item.quantity,0))}</td><td class="num"><b>{money(sale.total)}</b></td></tr>{:else}<tr><td colspan="7" class="empty-cell">No completed invoices in this period.</td></tr>{/each}
    </tbody></table></div></section>
  {:else if activeTab === 'customers'}
    <div class="metric-grid">
      <div class="metric-card"><span>Active customer records</span><strong>{integer(customerAnalytics.activeCustomers)}</strong><small>Customer Master · active records</small></div>
      <div class="metric-card"><span>Buying customers in period</span><strong>{integer(customerAnalytics.periodCustomers)}</strong><small>Unique identified customers with completed invoices</small></div>
      <div class="metric-card"><span>Repeat customers</span><strong>{integer(customerAnalytics.repeatCustomers)}</strong><small>2 or more completed invoices in loaded history</small></div>
      <div class="metric-card"><span>Repeat customer rate</span><strong>{customerAnalytics.repeatRate.toFixed(1)}%</strong><small>Repeat buyers ÷ identified buyers with sales</small></div>
    </div>
    <div class="metric-grid secondary-metrics">
      <div class="metric-card"><span>Purchased in last 30 days</span><strong>{integer(customerAnalytics.active30)}</strong><small>Based on latest completed invoice date</small></div>
      <div class="metric-card"><span>No purchase for 60+ days</span><strong>{integer(customerAnalytics.lapsed60)}</strong><small>Potential re-engagement list</small></div>
      <div class="metric-card"><span>No linked sales found</span><strong>{integer(customerAnalytics.noPurchase)}</strong><small>Customer records without a matched completed sale</small></div>
      <div class="metric-card"><span>Identified lifetime sales</span><strong>{money(customerAnalytics.lifetimeCustomerSales)}</strong><small>Loaded completed sales with a customer identity</small></div>
    </div>
    <section class="panel"><div class="panel-title"><div><h2>Customer acquisition segments</h2><p>Original acquisition classification from Customer Master; sales values are selected-period completed invoices matched by customer ID or normalized mobile.</p></div><span class="snapshot-tag">CHANNEL VIEW</span></div><div class="table-wrap"><table><thead><tr><th>Acquisition segment</th><th class="num">Customers</th><th class="num">Invoices in period</th><th class="num">Sales value in period</th></tr></thead><tbody>
      {#each customerAnalytics.segmentRows as row}<tr><td><b>{row.segment.toUpperCase()}</b></td><td class="num">{integer(row.customers)}</td><td class="num">{integer(row.orders)}</td><td class="num"><b>{money(row.revenue)}</b></td></tr>{/each}
    </tbody></table></div><p class="hint">Acquisition segment is not the same as transaction channel. A Store-acquired customer who buys at an Exhibition remains in the Store acquisition segment.</p></section>
    <section class="panel"><div class="panel-title"><div><h2>Customers to re-engage</h2><p>Identified customers whose latest completed invoice is at least 60 days old. This is a prioritisation list, not proof that the customer has churned.</p></div><span class="snapshot-tag">60+ DAYS</span></div><div class="table-wrap"><table><thead><tr><th>Customer</th><th>Last purchase</th><th class="num">Completed invoices</th><th class="num">Lifetime sales</th></tr></thead><tbody>
      {#each customerAnalytics.lapsedRows as row}<tr><td><b>{row.name}</b></td><td>{row.lastDate}</td><td class="num">{integer(row.count)}</td><td class="num"><b>{money(row.value)}</b></td></tr>{:else}<tr><td colspan="4" class="empty-cell">No identified customers currently meet the 60-day re-engagement rule.</td></tr>{/each}
    </tbody></table></div><p class="hint">Only completed sales are included. Records without customerId or a valid customer mobile are excluded from customer-level repeat and recency calculations. The report is limited to the latest 5,000 source records loaded by the existing reporting query.</p></section>
  {:else if activeTab === 'inventory'}
    <div class="metric-grid compact-grid"><div class="metric-card"><span>Available units</span><strong>{integer(totalStockUnits)}</strong><small>Expired units excluded</small></div><div class="metric-card"><span>Stock value</span><strong>{money(totalStockValue)}</strong><small>Remaining quantity × batch cost</small></div><div class="metric-card"><span>Low-stock products</span><strong>{integer(lowStockCount)}</strong></div><div class="metric-card"><span>Expired units</span><strong>{integer(expiredStockUnits)}</strong></div></div>
    <section class="panel"><div class="panel-title"><div><h2>Stock by product</h2><p>Current snapshot. Inventory quantities are not affected by date filters.</p></div></div><div class="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th class="num">Available</th><th class="num">Expired</th><th class="num">Batches</th><th class="num">Reorder level</th><th class="num">Stock value</th><th>Status</th></tr></thead><tbody>
      {#each stockRows as row (row.productId)}<tr><td><b>{row.name}</b></td><td>{row.sku || '—'}</td><td class="num">{integer(row.units)}</td><td class="num">{integer(row.expiredUnits)}</td><td class="num">{integer(row.batches)}</td><td class="num">{integer(row.reorderLevel)}</td><td class="num">{money(row.value)}</td><td>{row.reorderLevel > 0 && row.units <= row.reorderLevel ? 'Low stock' : row.expiredUnits > 0 ? 'Expiry stock present' : 'Available'}</td></tr>{:else}<tr><td colspan="8" class="empty-cell">No inventory batches or products found.</td></tr>{/each}
    </tbody></table></div></section>
  {:else if activeTab === 'finance'}
    <div class="metric-grid compact-grid"><div class="metric-card"><span>Operating expenses</span><strong>{money(expenseTotal)}</strong><small>Paid expense records</small></div><div class="metric-card"><span>Expense taxable value</span><strong>{money(expenseTaxable)}</strong></div><div class="metric-card"><span>Net purchases</span><strong>{money(netPurchases)}</strong></div><div class="metric-card"><span>Regular salary payable</span><strong>{payrollMetricsAvailable ? money(payrollDue) : 'Restricted'}</strong><small>{payrollMetricsAvailable ? 'Test payroll excluded' : 'Owner / Super Admin only'}</small></div></div>
    <div class="overview-grid">
      <section class="panel"><div class="panel-title"><div><h2>Expense register summary</h2><p>Paid expense entries by category.</p></div></div><div class="table-wrap"><table><thead><tr><th>Category</th><th class="num">Entries</th><th class="num">Amount</th></tr></thead><tbody>{#each expenseGroups as group}<tr><td>{group.category}</td><td class="num">{group.count}</td><td class="num">{money(group.amount)}</td></tr>{:else}<tr><td colspan="3" class="empty-cell">No expense entries in this period.</td></tr>{/each}</tbody></table></div></section>
      <section class="panel"><div class="panel-title"><div><h2>Purchase activity</h2><p>Supplier invoices less debit notes in the period.</p></div></div><div class="snapshot-row"><span>Purchase invoices</span><b>{money(purchaseGross)}</b></div><div class="snapshot-row"><span>Purchase returns</span><b>{money(purchaseReturnTotal)}</b></div><div class="snapshot-row total"><span>Net purchases</span><b>{money(netPurchases)}</b></div><div class="snapshot-row"><span>Supplier payments are tracked in Supplier Ledger</span><b>{integer(purchasePeriod.length)} invoices</b></div></section>
    </div>
    <section class="panel"><div class="panel-title"><div><h2>Current receivables and payables</h2><p>Outstanding account balances as currently recorded in customer and supplier source documents.</p></div><span class="snapshot-tag">AS OF NOW</span></div><div class="snapshot-grid two"><div class="snapshot-row"><span>Customer invoice receivables</span><b>{money(receivables)}</b></div><div class="snapshot-row"><span>Customer credits</span><b>{money(customerCredit)}</b></div><div class="snapshot-row"><span>Supplier payables</span><b>{money(supplierPayables)}</b></div><div class="snapshot-row"><span>Supplier credits</span><b>{money(supplierCredits)}</b></div></div><p class="hint">This operational snapshot is not a substitute for the Trial Balance or General Ledger in Books & Accounts.</p></section>
  {:else if activeTab === 'marketing'}
    <div class="metric-grid compact-grid"><div class="metric-card"><span>Campaign spend</span><strong>{money(campaignSpend)}</strong><small>Cumulative values for campaigns overlapping this period</small></div><div class="metric-card"><span>Attributed revenue</span><strong>{money(campaignRevenue)}</strong><small>Manually attributed</small></div><div class="metric-card"><span>Blended ROAS</span><strong>{campaignROAS.toFixed(2)}x</strong></div><div class="metric-card"><span>Conversations / leads</span><strong>{integer(campaignConversations + campaignLeads)}</strong><small>{integer(campaignConversations)} conversations · {integer(campaignLeads)} leads</small></div></div>
    <section class="panel"><div class="panel-title"><div><h2>Campaign performance</h2><p>Campaign metrics are cumulative manual inputs, not daily platform breakdowns.</p></div></div><div class="table-wrap"><table><thead><tr><th>Campaign</th><th>Platform</th><th>Status</th><th class="num">Spend</th><th class="num">Revenue</th><th class="num">Orders</th><th class="num">Conversations</th><th class="num">ROAS</th></tr></thead><tbody>{#each campaignsInPeriod as c (c.id)}<tr><td><b>{c.name}</b><small>{c.startDate} – {c.endDate || 'Ongoing'}</small></td><td>{c.platform}</td><td>{c.status}</td><td class="num">{money(c.spend)}</td><td class="num">{money(c.revenue)}</td><td class="num">{integer(c.orders)}</td><td class="num">{integer(c.conversations)}</td><td class="num">{c.spend > 0 ? `${(c.revenue / c.spend).toFixed(2)}x` : '—'}</td></tr>{:else}<tr><td colspan="8" class="empty-cell">No campaigns overlap this date range.</td></tr>{/each}</tbody></table></div></section>
    <section class="panel"><div class="panel-title"><div><h2>Payroll and salary payments</h2><p>Regular payroll only; development test payroll is shown separately.</p></div></div>{#if payrollMetricsAvailable}<div class="snapshot-grid two"><div class="snapshot-row"><span>Regular processed net payroll</span><b>{money(payrollNet)}</b></div><div class="snapshot-row"><span>Regular salary payments recorded</span><b>{money(payrollPaid)}</b></div><div class="snapshot-row"><span>Regular salary payable</span><b>{money(payrollDue)}</b></div><div class="snapshot-row"><span>Test payroll entries excluded</span><b>{integer(testPayrollInPeriod.length)}</b></div></div><p class="hint">Salary payments are displayed from HR & Payroll records. V1 does not create corresponding cash/bank journal entries in Books & Accounts.</p>{:else}<p class="hint">Payroll figures are restricted to Owner and Super Admin. They are not included in this role's report.</p>{/if}</section>
  {/if}
  <div class="source-footer">Read-only report generated from live Firestore subledgers. Date-range activity and current balance snapshots are labelled separately. {movements.length ? `${integer(movements.length)} inventory movements loaded for source coverage.` : 'No inventory movement records loaded.'}</div>
{/if}

<style>
  .page-heading{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:17px}.page-heading h1{font:800 27px Manrope;margin:0;letter-spacing:-.04em}.eyebrow{font-size:10px;letter-spacing:.13em;color:#849087;font-weight:700;margin:0 0 7px}.muted{font-size:12px;color:#7a857d;margin:7px 0 0}.secondary{border:1px solid #dce5dc;background:#fff;color:#315d45;border-radius:8px;padding:9px 12px;font-size:10px;font-weight:700;cursor:pointer}.secondary:disabled{opacity:.55;cursor:not-allowed}
  .dev-banner{display:flex;gap:10px;align-items:flex-start;background:#fff8e9;border:1px solid #f0dfbd;color:#785a24;border-radius:9px;padding:10px 13px;margin-bottom:13px;font-size:10px;line-height:1.5}.dev-banner b{white-space:nowrap;font-size:9px;letter-spacing:.08em}.dev-banner span{color:#806f4e}
  .filters{display:flex;align-items:end;gap:9px;flex-wrap:wrap;margin-bottom:13px;padding:12px}.filters label{display:grid;gap:5px;min-width:135px;color:#68756b;font-size:10px}.filters input{border:1px solid #dfe6df;border-radius:7px;padding:9px;font:inherit;font-size:11px;color:#26352b;background:#fff}.filter-spacer{flex:1}.period-label{font-size:9px;color:#829087;white-space:nowrap;padding:8px}.text-button{border:0;background:none;color:#315d45;font-size:10px;font-weight:700;padding:9px;cursor:pointer}
  .tabs{display:flex;gap:6px;overflow:auto;margin:2px 0 14px;padding-bottom:3px}.tabs button{border:1px solid #e0e8e0;background:#fff;border-radius:7px;padding:9px 12px;font-size:10px;color:#617067;white-space:nowrap;cursor:pointer}.tabs button.active{background:#315d45;color:#fff;border-color:#315d45;font-weight:700}
  .metric-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:11px;margin-bottom:13px}.metric-card,.panel{background:#fff;border:1px solid #e5ebe5;border-radius:11px}.metric-card{padding:14px}.metric-card span,.metric-card small{display:block;color:#7a857d;font-size:10px}.metric-card strong{display:block;font:800 21px Manrope;margin:10px 0 5px;color:#26392e}.metric-card small{font-size:9px;line-height:1.4}.secondary-metrics{grid-template-columns:repeat(4,minmax(0,1fr))}.secondary-metrics .metric-card{padding:12px}.secondary-metrics .metric-card strong{font-size:17px}.compact-grid{margin-bottom:13px}
  .panel{padding:16px;margin-bottom:13px}.panel-title{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:14px}.panel-title h2{font:700 14px Manrope;margin:0;color:#26372d}.panel-title p{font-size:10px;color:#7a857d;margin:5px 0 0}.overview-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px}.snapshot-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px}.snapshot-grid.two{grid-template-columns:1fr 1fr;gap:8px}.snapshot-tag{font-size:8px;font-weight:800;letter-spacing:.08em;background:#eef3ee;color:#607565;padding:5px 7px;border-radius:5px;white-space:nowrap}.snapshot-row{display:flex;justify-content:space-between;gap:10px;padding:11px 2px;border-bottom:1px solid #edf1ed;font-size:10px;color:#66736a}.snapshot-row b{color:#26392e;text-align:right}.snapshot-row.total{font-weight:800;border-top:1px solid #dfe7df;border-bottom:0}.health-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.health-grid>div{background:#f5f8f4;border:1px solid #edf1ec;border-radius:8px;padding:10px}.health-grid small,.health-grid b{display:block}.health-grid small{font-size:9px;color:#7b887e}.health-grid b{font-size:14px;color:#273b2e;margin-top:5px}
  .bar-row{display:grid;grid-template-columns:minmax(0,1fr) 38% 62px;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #f0f2ef;font-size:10px}.bar-row>div:first-child{display:flex;justify-content:space-between;gap:8px;min-width:0}.bar-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#59675e}.bar-row b{white-space:nowrap;color:#26392e}.bar-row small{text-align:right;color:#89948c;font-size:9px;white-space:nowrap}.bar-track{height:7px;background:#edf2ed;border-radius:10px;overflow:hidden}.bar-fill{height:100%;background:#527e5e;border-radius:10px}.bar-fill.alt{background:#9aaf9d}.empty-small,.empty{padding:26px;text-align:center;font-size:10px;color:#819087}.table-wrap{overflow:auto;border:1px solid #e9eee8;border-radius:8px}table{width:100%;border-collapse:collapse;min-width:760px;font-size:10px;white-space:nowrap}th{text-align:left;background:#f5f7f4;padding:10px 8px;color:#657269;font-size:9px}td{padding:9px 8px;border-top:1px solid #edf1ec;color:#3b4a40;vertical-align:top}td b,td small{display:block}td small{font-size:9px;color:#849087;margin-top:3px}.num{text-align:right}.empty-cell{text-align:center;padding:22px;color:#879289}.hint{font-size:9px;line-height:1.5;color:#7d897f;margin:10px 0 0}.message{padding:10px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.source-footer{font-size:9px;color:#89948c;text-align:right;padding:4px 2px 10px}
  @media(max-width:1050px){.metric-grid,.secondary-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.overview-grid{grid-template-columns:1fr}}
  @media(max-width:700px){.page-heading h1{font-size:23px}.metric-card{padding:12px}.metric-card strong{font-size:18px}.snapshot-grid{grid-template-columns:1fr}.filters{align-items:stretch}.filters label{flex:1;min-width:120px}.period-label{display:none}.bar-row{grid-template-columns:minmax(0,1fr) 28% 55px}.dev-banner{display:block}.dev-banner span{display:block;margin-top:4px}}

/* v6.6.8 compact mobile analytics reports */
@media(max-width:700px){.panel{padding:10px;border-radius:9px;margin-bottom:9px}.panel-title{gap:7px;margin-bottom:9px}.panel-title h2{font-size:12px}.panel-title p{font-size:9px}.filters{gap:6px;padding:8px;margin-bottom:8px}.filters label{min-width:calc(50% - 8px);font-size:9px}.filters input{padding:8px;font-size:10px}.tabs{gap:4px;margin-bottom:9px}.tabs button{padding:7px 9px;font-size:9px}.metric-grid,.secondary-metrics{gap:6px;margin-bottom:8px}.metric-card{padding:8px}.metric-card span,.metric-card small{font-size:8px}.metric-card strong,.secondary-metrics .metric-card strong{font-size:15px;margin:5px 0 3px}.snapshot-grid,.snapshot-grid.two{gap:5px}.snapshot-row{padding:8px 1px;font-size:9px}.health-grid{gap:5px}.health-grid>div{padding:8px}.health-grid b{font-size:12px}.bar-row{gap:6px;padding:7px 0;font-size:9px}.table-wrap{max-width:100%;overscroll-behavior-x:contain}th,td{padding:7px 6px;font-size:8px}.hint,.source-footer{font-size:8px}}
</style>
