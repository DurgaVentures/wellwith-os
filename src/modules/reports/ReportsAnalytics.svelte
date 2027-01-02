<script lang="ts">
  import {onMount,untrack} from 'svelte';
  import {verifiedStaffSession,type StaffSessionReader,type VerifiedStaffSession} from '../../services/firebase/verifiedStaffSession';
  import {reportDirectoryCountCache} from '../../services/firebase/displayReadCache';
  import {counterExpenseDuplicateVoid} from '../../../functions/src/expenses/counterExpenseDuplicateVoid';
  import RecordPager from '../shared/RecordPager.svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDocFromServer, getDocs, getDocsFromServer, limit, query } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { customerAcquisitionSegment, normalizeIndianMobile } from '../../services/customerIdentity';

  type RawDoc = { id: string; data: Record<string, unknown> };
  type SaleItem = { productId: string; sku: string; productName: string; category: string; subcategory: string; quantity: number; lineTotal: number; gstRate: number };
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
  type Tab = 'overview' | 'crm' | 'sales' | 'customers' | 'inventory' | 'profitability' | 'finance' | 'marketing';
  type CrmReport = 'summary' | 'telecaller' | 'sources' | 'lost' | 'followups';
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

  let {readStaffSession}:{readStaffSession?:StaffSessionReader}=$props();
  const crmRoles=['super_admin','owner','manager','marketing'];
  let reportEpoch=0,crmEpoch=0,profitEpoch=0,customerEpoch=0,reportAccess:VerifiedStaffSession|null=null;
  let profitLoading=$state(false),profitLoaded=$state(false),profitError=$state(''),profitLoadedAt=$state('');
  let crmLoading=$state(false),crmLoaded=$state(false),crmError=$state(''),crmCapped=$state(false),crmLoadedAt=$state(''),coreLoadedAt=$state('');
  let loading = $state(true);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let fromDate = $state(monthStart());
  let toDate = $state(today());
  let activeTab = $state<Tab>('overview');
  let activeCrmReport = $state<CrmReport>('summary');
  let sales = $state<Sale[]>([]);
  let customerRecords = $state<CustomerRecord[]>([]);
  let customerLoaded=$state(false),customerLoading=$state(false),customerError=$state(''),directoryCheckedAt=$state(''),directoryReused=$state(false);
  function mapCustomers(rows:RawDoc[]):CustomerRecord[]{return rows.map(({id,data})=>({
    id, name:s(data.name), mobile:s(data.mobile), mobileNormalized:s(data.mobileNormalized || data.mobile),
    acquisitionChannel:s(data.acquisitionChannel || data.acquisitionSource), lastInvoiceNo:s(data.lastInvoiceNo), type:s(data.type || 'retail'),
    status:s(data.status || 'active'), createdAt:dateFromUnknown(data.createdAt)
  }));}
  function resetCustomers(){customerEpoch++;customerRecords=[];customerLoaded=false;customerLoading=false;customerError='';directoryCheckedAt='';directoryReused=false;}
  async function loadCustomers(){
    const access=reportAccess,epoch=reportEpoch;
    if(!db||!authorized||loading||activeTab!=='customers'||customerLoaded||customerLoading)return;
    if(!access||!sessionMatches(access)){customerError='Verified online customer report access is unavailable. Reconnect and refresh.';return;}
    const generation=++customerEpoch;
    const current=()=>reportEpoch===epoch&&customerEpoch===generation&&authorized&&activeTab==='customers'&&sessionMatches(access);
    customerLoading=true;customerError='';
    try{
      const snap=await getDocsFromServer(query(collection(db,'customers'),limit(5000)));
      if(!current())return;
      if(snap.metadata.fromCache!==false||snap.metadata.hasPendingWrites!==false)throw Error('Current server customer records could not be confirmed.');
      customerRecords=mapCustomers(snap.docs.map(d=>({id:d.id,data:d.data() as Record<string,unknown>})));
      const count=customerRecords.filter(x=>x.status==='active').length;
      if(count!==customersCount)reportDirectoryCountCache.clear();
      customersCount=count;customerLoaded=true;
    }catch(e){if(current()){reportDirectoryCountCache.clear();customerRecords=[];customerError=e instanceof Error?e.message:'Customer report records unavailable.';}}
    finally{if(current())customerLoading=false;}
  }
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
    const dayDiff = (a:string,b:string) => Math.round((new Date(`${b}T00:00:00`).getTime()-new Date(`${a}T00:00:00`).getTime())/86400000);
    const cadenceRows = [...byCustomer.entries()].flatMap(([key, rows]) => {
      const dates = [...new Set(rows.map(row=>row.date).filter(Boolean))].sort();
      if (dates.length < 2) return [];
      const gaps = dates.slice(1).map((date,index)=>dayDiff(dates[index],date)).filter(gap=>gap>0);
      if (!gaps.length) return [];
      const averageGap = Math.round(gaps.reduce((sum,gap)=>sum+gap,0)/gaps.length);
      const lastDate = dates[dates.length-1];
      const expectedDate = new Date(`${lastDate}T00:00:00`); expectedDate.setDate(expectedDate.getDate()+averageGap);
      const expected = toDay(expectedDate);
      const daysUntilDue = dayDiff(today(), expected);
      return [{key,name:rows[0]?.customerName || 'Customer',orders:dates.length,averageGap,lastDate,expectedDate:expected,daysUntilDue,lifetimeValue:round(rows.reduce((sum,row)=>sum+row.total,0)),status:daysUntilDue < -14 ? 'Overdue' : daysUntilDue <= 14 ? 'Due soon' : 'Not due'}];
    }).sort((a,b)=>a.daysUntilDue-b.daysUntilDue).slice(0,50);
    const productAffinityMap = new Map<string,{product:string;sku:string;customers:Set<string>;units:number;revenue:number}>();
    for (const sale of completedAll) {
      const customerKey = keyForSale(sale);
      if (!customerKey) continue;
      for (const item of sale.items) {
        const productKey = item.productId || item.sku || item.productName;
        if (!productKey) continue;
        const row = productAffinityMap.get(productKey) ?? {product:item.productName || 'Unknown product',sku:item.sku || '',customers:new Set<string>(),units:0,revenue:0};
        row.customers.add(customerKey); row.units += item.quantity; row.revenue += item.lineTotal;
        productAffinityMap.set(productKey,row);
      }
    }
    const productAffinity = [...productAffinityMap.values()].map(row=>({product:row.product,sku:row.sku,customers:row.customers.size,units:row.units,revenue:round(row.revenue)})).sort((a,b)=>b.customers-a.customers || b.revenue-a.revenue).slice(0,15);
    const topCustomers = lastPurchase.sort((a,b)=>b.value-a.value).slice(0,20);
    const dueSoon = cadenceRows.filter(row=>row.status==='Due soon');
    const overdueReorders = cadenceRows.filter(row=>row.status==='Overdue');
    return { activeCustomers:activeCustomers.length, periodCustomers:periodCustomers.size, repeatCustomers,
      repeatRate:byCustomer.size ? repeatCustomers/byCustomer.size*100 : 0, active30, lapsed60, noPurchase,
      segmentRows, lapsedRows, topCustomers, cadenceRows, dueSoon, overdueReorders, productAffinity,
      lifetimeCustomerSales:lastPurchase.reduce((sum,row)=>sum+row.value,0) };
  });

  const categoryPerformance = $derived.by(() => {
    const categoryByProduct = new Map(products.map(product => [product.id, product.category || 'Uncategorised']));
    const map = new Map<string, { category: string; units: number; salesValue: number; returnsValue: number }>();
    for (const sale of completedSales) for (const item of sale.items) {
      const category = item.category || categoryByProduct.get(item.productId) || 'Uncategorised';
      const row = map.get(category) ?? { category, units: 0, salesValue: 0, returnsValue: 0 };
      row.units += item.quantity; row.salesValue += item.lineTotal; map.set(category, row);
    }
    for (const ret of periodSalesReturns) {
      const category = categoryByProduct.get(ret.productId) || 'Uncategorised';
      const row = map.get(category) ?? { category, units: 0, salesValue: 0, returnsValue: 0 };
      row.units -= ret.quantity; row.returnsValue += ret.totalAmount; map.set(category, row);
    }
    return [...map.values()].map(row => ({ ...row, units: Math.max(0, row.units), netValue: round(row.salesValue - row.returnsValue) }))
      .sort((a,b) => b.netValue-a.netValue);
  });

  const subcategoryPerformance = $derived.by(() => {
    const categoryByProduct = new Map(products.map(product => [product.id, { category: product.category || 'Uncategorised', subcategory: '' }]));
    const map = new Map<string, { category: string; subcategory: string; units: number; salesValue: number }>();
    for (const sale of completedSales) for (const item of sale.items) {
      const master = categoryByProduct.get(item.productId);
      const category = item.category || master?.category || 'Uncategorised';
      const subcategory = item.subcategory || '';
      if (!subcategory) continue;
      const key = category + '::' + subcategory;
      const row = map.get(key) ?? { category, subcategory, units: 0, salesValue: 0 };
      row.units += item.quantity; row.salesValue += item.lineTotal; map.set(key, row);
    }
    return [...map.values()].sort((a,b) => b.salesValue-a.salesValue);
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
  const profitability = $derived.by(() => {
    const batchCost = new Map(batches.map(batch => [batch.id, Math.max(0, batch.unitCost)]));
    const saleById = new Map(completedSales.map(sale => [sale.id, sale]));
    const costBySaleProduct = new Map<string, { cost:number; units:number; matched:number }>();
    const costByProduct = new Map<string, { cost:number; units:number; matched:number }>();
    const movementRows = movements.filter(row => s(row.data.type) === 'sales_out' && inRange(s(row.data.movementDate), fromDate, toDate));
    let matchedMovementUnits = 0; let unmatchedMovementUnits = 0; let cogs = 0;
    for (const movement of movementRows) {
      const sale = saleById.get(s(movement.data.sourceId));
      if (!sale) continue;
      const qty = Math.max(0, n(movement.data.quantity));
      const unitCost = batchCost.get(s(movement.data.batchId));
      const productId = s(movement.data.productId);
      const saleKey = `${sale.id}::${productId}`;
      const productRow = costByProduct.get(productId) ?? {cost:0,units:0,matched:0};
      if (unitCost === undefined || !productId || qty <= 0) { unmatchedMovementUnits += qty; continue; }
      const lineCost = qty * unitCost;
      cogs += lineCost; matchedMovementUnits += qty;
      productRow.cost += lineCost; productRow.units += qty; productRow.matched += qty;
      costByProduct.set(productId,productRow);
      const saleRow = costBySaleProduct.get(saleKey) ?? {cost:0,units:0,matched:0};
      saleRow.cost += lineCost; saleRow.units += qty; saleRow.matched += qty;
      costBySaleProduct.set(saleKey,saleRow);
    }
    const soldLines = completedSales.flatMap(sale => sale.items.map(item => {
      const key = `${sale.id}::${item.productId}`;
      const cost = costBySaleProduct.get(key);
      const taxableRevenue = item.gstRate > 0 ? item.lineTotal / (1 + item.gstRate / 100) : item.lineTotal;
      const allocatedCost = cost && cost.units > 0 ? cost.cost * (item.quantity / cost.units) : 0;
      return {productId:item.productId,product:item.productName || 'Unknown product',sku:item.sku,units:item.quantity,taxableRevenue,cost:allocatedCost,covered:Boolean(cost && cost.units >= item.quantity),margin:taxableRevenue-allocatedCost};
    }));
    const productMap = new Map<string,{product:string;sku:string;units:number;taxableRevenue:number;cost:number;coveredUnits:number;uncoveredUnits:number}>();
    for (const line of soldLines) {
      const key = line.productId || line.sku || line.product;
      const row = productMap.get(key) ?? {product:line.product,sku:line.sku,units:0,taxableRevenue:0,cost:0,coveredUnits:0,uncoveredUnits:0};
      row.units += line.units; row.taxableRevenue += line.taxableRevenue;
      if(line.covered){row.cost += line.cost;row.coveredUnits += line.units;} else row.uncoveredUnits += line.units;
      productMap.set(key,row);
    }
    const productRows = [...productMap.values()].map(row=>({ ...row, taxableRevenue:round(row.taxableRevenue),cost:round(row.cost),grossContribution:round(row.taxableRevenue-row.cost),marginPercent:row.taxableRevenue>0?(row.taxableRevenue-row.cost)/row.taxableRevenue*100:0 })).sort((a,b)=>b.grossContribution-a.grossContribution);
    const channelMap = new Map<string,{channel:string;revenue:number;cost:number;units:number;uncoveredUnits:number}>();
    for (const sale of completedSales) {
      const row=channelMap.get(sale.channel)??{channel:sale.channel.toUpperCase(),revenue:0,cost:0,units:0,uncoveredUnits:0};
      for(const item of sale.items){const key=`${sale.id}::${item.productId}`;const cost=costBySaleProduct.get(key);const covered=Boolean(cost&&cost.units>=item.quantity);row.revenue += item.gstRate>0?item.lineTotal/(1+item.gstRate/100):item.lineTotal;row.units+=item.quantity;if(covered)row.cost += cost!.cost*(item.quantity/cost!.units);else row.uncoveredUnits+=item.quantity;}
      channelMap.set(sale.channel,row);
    }
    const channelRows=[...channelMap.values()].map(row=>({...row,revenue:round(row.revenue),cost:round(row.cost),grossContribution:round(row.revenue-row.cost),marginPercent:row.revenue>0?(row.revenue-row.cost)/row.revenue*100:0})).sort((a,b)=>b.grossContribution-a.grossContribution);
    const returnedValue = periodSalesReturns.reduce((sum,row)=>sum+row.taxableAmount,0);
    const soldUnits = completedSales.reduce((sum,sale)=>sum+sale.items.reduce((q,item)=>q+item.quantity,0),0);
    const uncoveredUnits = Math.max(0,soldUnits-matchedMovementUnits);
    return {cogs:round(cogs),matchedMovementUnits,unmatchedMovementUnits,uncoveredUnits,soldUnits,coverage:soldUnits?Math.min(100,matchedMovementUnits/soldUnits*100):0,productRows,channelRows,returnedValue:round(returnedValue),grossContribution:round(productRows.reduce((sum,row)=>sum+row.taxableRevenue-row.cost,0))};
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

  function resetCrm(){
    crmEpoch++;crmLeads=[];crmLoading=false;crmLoaded=false;crmError='';crmCapped=false;crmLoadedAt='';
  }
  function resetProfit(){profitEpoch++;movements=[];profitLoading=false;profitLoaded=false;profitError='';profitLoadedAt='';}
  function invalidateReports(message:string){
    reportEpoch++;reportAccess=null;resetCrm();resetProfit();resetCustomers();reportDirectoryCountCache.clear();authorized=false;loading=false;crmMetricsAvailable=false;payrollMetricsAvailable=false;coreLoadedAt='';error=message;
    sales=[];salesReturns=[];products=[];batches=[];movements=[];expenses=[];purchases=[];purchaseReturns=[];customerRecords=[];campaigns=[];payrollEntries=[];payrollTestEntries=[];voidedRunIds=new Set();customersCount=0;suppliersCount=0;activeEmployeesCount=0;
  }
  const sessionMatches=(access:VerifiedStaffSession|null)=>!!access&&navigator.onLine&&auth?.currentUser?.uid===access.uid&&(!readStaffSession||readStaffSession()?.uid===access.uid&&readStaffSession()?.role===access.role);
  const reportTime=()=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date());
  async function standaloneRole(uid:string){
    if(!db)return null;
    const p=await getDocFromServer(doc(db,'users',uid));
    return verifiedStaffSession(null,uid,p.exists()?p.data():null,p.metadata,navigator.onLine);
  }
  async function loadCrm(){
    const access=reportAccess,epoch=reportEpoch;
    if(!db||!authorized||loading||!crmMetricsAvailable||activeTab!=='crm'||crmLoaded||crmLoading)return;
    if(!access||!sessionMatches(access)||!crmRoles.includes(access.role)){crmError='Verified online CRM report access is unavailable. Reconnect and refresh.';return;}
    const generation=++crmEpoch;
    const current=()=>reportEpoch===epoch&&crmEpoch===generation&&authorized&&activeTab==='crm'&&sessionMatches(access);
    crmLoading=true;crmError='';
    try{
      // Standalone fallback proves the exact role before and after a protected
      // read. The real shell uses its live verified-session reader instead.
      if(!readStaffSession){const fresh=await standaloneRole(access.uid);if(!current())return;if(fresh?.role!==access.role)throw Error('CRM reporting access changed. Refresh reports.');}
      const leadSnapshot=await getDocsFromServer(query(collection(db,'leads'),limit(5000)));
      if(!current())return;
      if(!readStaffSession){const fresh=await standaloneRole(access.uid);if(!current())return;if(fresh?.role!==access.role)throw Error('CRM reporting access changed. Refresh reports.');}
      if(leadSnapshot.metadata.fromCache!==false||leadSnapshot.metadata.hasPendingWrites!==false)throw Error('Current server lead records could not be confirmed.');
      crmLeads = leadSnapshot.docs.map(d => { const data=d.data(); return {
        id:d.id, leadNo:s(data.leadNo || d.id), name:s(data.name), mobile:s(data.mobile), source:s(data.source),
        stage:s(data.stage || 'new'), priority:s(data.priority || 'normal'), assignedTo:s(data.assignedTo), assignedToUid:s(data.assignedToUid),
        followUpDate:s(data.followUpDate), createdAt:dateFromUnknown(data.createdAt), lostReason:s(data.lostReason), estimatedValue:n(data.estimatedValue)
      }; });

      crmCapped=leadSnapshot.docs.length>=5000;crmLoadedAt=reportTime();crmLoaded=true;
    }catch(e){if(current()){crmLeads=[];crmError=e instanceof Error?e.message:'CRM report data unavailable.';}}
    finally{if(current())crmLoading=false;}
  }
  async function loadProfit(){
    const access=reportAccess,epoch=reportEpoch;
    if(!db||!authorized||loading||activeTab!=='profitability'||profitLoaded||profitLoading)return;
    if(!access||!sessionMatches(access)){profitError='Verified online profitability report access is unavailable. Reconnect and refresh.';return;}
    const generation=++profitEpoch;
    const current=()=>reportEpoch===epoch&&profitEpoch===generation&&authorized&&activeTab==='profitability'&&sessionMatches(access);
    profitLoading=true;profitError='';movements=[];
    try{
      // Retain the exact existing first-5,000 collection query and matching
      // rules; never paint provisional zero COGS or export until it is verified.
      if(!readStaffSession){const fresh=await standaloneRole(access.uid);if(!current())return;if(fresh?.role!==access.role)throw Error('Profitability reporting access changed. Refresh reports.');}
      const snap=await getDocsFromServer(query(collection(db,'inventoryMovements'),limit(5000)));
      if(!current())return;
      if(!readStaffSession){const fresh=await standaloneRole(access.uid);if(!current())return;if(fresh?.role!==access.role)throw Error('Profitability reporting access changed. Refresh reports.');}
      if(snap.metadata.fromCache!==false||snap.metadata.hasPendingWrites!==false)throw Error('Current server inventory movement records could not be confirmed.');
      movements=snap.docs.map(d=>({id:d.id,data:d.data() as Record<string,unknown>}));
      profitLoadedAt=reportTime();profitLoaded=true;
    }catch(e){if(current()){movements=[];profitError=e instanceof Error?e.message:'Profitability movement data unavailable.';}}
    finally{if(current())profitLoading=false;}
  }
  function selectTab(tab:Tab){
    if(activeTab==='customers'&&tab!=='customers'&&customerLoading){customerEpoch++;customerLoading=false;}
    if(activeTab==='crm'&&tab!=='crm'&&crmLoading)resetCrm();
    if(activeTab==='profitability'&&tab!=='profitability'&&profitLoading)resetProfit();
    activeTab=tab;
    if(tab==='customers'&&!customerLoaded&&!customerLoading)void loadCustomers();
    if(tab==='crm'&&!crmLoaded&&!crmLoading)void loadCrm();
    if(tab==='profitability'&&!profitLoaded&&!profitLoading)void loadProfit();
  }

  async function load(force=false) {
    const epoch=++reportEpoch,uid=auth?.currentUser?.uid;reportAccess=null;resetCrm();resetProfit();resetCustomers();authorized=false;coreLoadedAt='';
    if(force)reportDirectoryCountCache.clear();
    loading = true; error = ''; notice = '';
    const shared=readStaffSession?.();
    const current=()=>reportEpoch===epoch&&auth?.currentUser?.uid===uid&&navigator.onLine&&(!readStaffSession||readStaffSession()===shared);
    if (!db || !uid || !navigator.onLine) { invalidateReports('Sign in and connect online with an active WELLWITH OS account assigned to Reports & Analytics.'); return; }
    try {
      const access=await standaloneRole(uid!);
      if(!current())return;
      if(!access||!canAccessModule(access.role,'reports')||(readStaffSession&&(!shared||shared.uid!==access.uid||shared.role!==access.role)))throw Error('Verified active Reports & Analytics access is unavailable.');
      const includePayroll=access.role==='super_admin'||access.role==='owner';
      const includeCrm=crmRoles.includes(access.role);
      payrollMetricsAvailable = includePayroll;
      crmMetricsAvailable = includeCrm;
      const names = [
        'sales', 'salesReturns', 'products', 'inventoryBatches',
        'expenses', 'purchaseInvoices', 'purchaseReturns', 'customers', 'suppliers',
        'marketingCampaigns'
      ];
      if (includePayroll) names.push('hrRecords');
      // Do not cache transaction, payroll, price or stock records. Only exact
      // active-directory counts may survive one short, verified-session reopen.
      const revision=reportDirectoryCountCache.revision();
      let cached=force||!shared?null:reportDirectoryCountCache.get(shared);
      const directoryName=(name:string)=>name==='customers'||name==='suppliers';
      const snapshots=await Promise.all(names.map(name=>cached&&directoryName(name)?Promise.resolve(null):directoryName(name)?getDocsFromServer(query(collection(db!,name),limit(5000))):getDocs(query(collection(db!,name),limit(5000)))));
      if(!current())return;
      // If a mutation or expiry invalidated the count while the other reports
      // were loading, fetch the two exact directory queries instead.
      if(cached&&(!shared||revision!==reportDirectoryCountCache.revision()||!reportDirectoryCountCache.get(shared))){
        const [customers,suppliers]=await Promise.all(['customers','suppliers'].map(name=>getDocsFromServer(query(collection(db!,name),limit(5000)))));
        if(!current())return;
        snapshots[names.indexOf('customers')]=customers;snapshots[names.indexOf('suppliers')]=suppliers;cached=null;
      }
      const rows = (name: string): RawDoc[] => snapshots[names.indexOf(name)]?.docs.map(d => ({ id: d.id, data: d.data() as Record<string, unknown> })) ?? [];
      const saleRows = rows('sales');
      sales = saleRows.map(({ id, data }) => ({
        id, invoiceNo: s(data.invoiceNo || id), date: s(data.saleDate) || dateFromUnknown(data.createdAt),
        channel: s(data.channel || 'store'), status: s(data.status || 'unknown'), customerName: s(data.customerName), customerId:s(data.customerId), customerMobile:s(data.customerMobile),
        paymentMode: s(data.paymentMode), total: n(data.total ?? data.subtotal), paidAmount: n(data.paidAmount),
        balanceDue: n(data.balanceDue), customerCreditBalance: n(data.customerCreditBalance), sourceLeadAssignedToUid:s(data.sourceLeadAssignedToUid),
        items: Array.isArray(data.items) ? (data.items as Record<string, unknown>[]).map(item => ({
          productId: s(item.productId), sku: s(item.sku), productName: s(item.productName), category: s(item.category), subcategory: s(item.subcategory), quantity: n(item.quantity),
          lineTotal: n(item.lineTotal ?? n(item.unitPrice) * n(item.quantity)), gstRate: n(item.gstRate)
        })) : []
      }));
      salesReturns = rows('salesReturns').map(({ id, data }) => ({
        id, date: s(data.returnDate) || dateFromUnknown(data.createdAt), saleId: s(data.saleId), invoiceNo: s(data.invoiceNo),
        productId: s(data.productId), productName: s(data.productName), sku: s(data.sku), quantity: n(data.quantity),
        taxableAmount: n(data.taxableAmount), totalAmount: n(data.totalAmount), restockStatus: s(data.restockStatus), batchId: s(data.batchId)
      }));
      products = rows('products').map(({ id, data }) => ({ id, sku: s(data.sku), name: s(data.name), category: s(data.category || 'Uncategorised'), reorderLevel: n(data.reorderLevel), status: s(data.status || 'active') }));
      batches = rows('inventoryBatches').map(({ id, data }) => ({ id, productId: s(data.productId), productName: s(data.productName), sku: s(data.sku), batchNo: s(data.batchNo), expiryDate: s(data.expiryDate), remainingQty: n(data.remainingQty), unitCost: n(data.unitCost), status: s(data.status || 'active') }));
      expenses = rows('expenses').filter(r=>!counterExpenseDuplicateVoid(r.data)).map(({ id, data }) => ({ id, date: s(data.expenseDate) || dateFromUnknown(data.createdAt), expenseNo: s(data.expenseNo || id), category: s(data.category || 'Other'), description: s(data.description), taxableAmount: n(data.taxableAmount), gstAmount: n(data.gstAmount), totalAmount: n(data.totalAmount), itcEligible: Boolean(data.itcEligible), paymentMode: s(data.paymentMode) }));
      purchases = rows('purchaseInvoices').map(({ id, data }) => {
        const balance = n(data.balanceDue);
        const ret = n(data.purchaseReturnAmount);
        return { id, date: s(data.invoiceDate) || dateFromUnknown(data.createdAt), purchaseNo: s(data.purchaseNo || id), supplierName: s(data.supplierName), totalAmount: n(data.totalAmount), balanceDue: balance, netBalanceDue: data.netBalanceDue === undefined ? balance - ret : n(data.netBalanceDue), status: s(data.status || 'active') };
      });
      purchaseReturns = rows('purchaseReturns').map(({ id, data }) => ({ id, date: s(data.returnDate) || dateFromUnknown(data.createdAt), supplierName: s(data.supplierName), totalAmount: n(data.totalAmount), quantity: n(data.quantity) }));
      if(cached){customersCount=cached.customers;suppliersCount=cached.suppliers;directoryCheckedAt=cached.loadedAt;directoryReused=true;}
      else{
        const customerSnap=snapshots[names.indexOf('customers')],supplierSnap=snapshots[names.indexOf('suppliers')];
        if(customerSnap?.metadata.fromCache!==false||customerSnap.metadata.hasPendingWrites!==false||supplierSnap?.metadata.fromCache!==false||supplierSnap.metadata.hasPendingWrites!==false)throw Error('Current server directory counts could not be confirmed.');
        customerRecords=mapCustomers(rows('customers'));customerLoaded=true;
        customersCount=customerRecords.filter(x=>x.status==='active').length;
        suppliersCount=rows('suppliers').filter(x=>s(x.data.status||'active')==='active').length;
        directoryCheckedAt=reportTime();
        if(shared&&customerSnap.docs.length<5000&&supplierSnap.docs.length<5000)reportDirectoryCountCache.put(shared,{customers:customersCount,suppliers:suppliersCount,loadedAt:directoryCheckedAt},revision);
      }
      campaigns = rows('marketingCampaigns').map(({ id, data }) => ({ id, name: s(data.name), platform: s(data.platform), status: s(data.status), startDate: s(data.startDate), endDate: s(data.endDate), spend: n(data.spend), revenue: n(data.revenue), conversations: n(data.conversations), leads: n(data.leads), orders: n(data.orders), clicks: n(data.clicks), impressions: n(data.impressions) }));
      const hrRows = includePayroll ? rows('hrRecords') : [];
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
      reportAccess=access;coreLoadedAt=reportTime();authorized=true;
      if(activeTab==='crm'&&!includeCrm)activeTab='overview';
    } catch (e) {
      if(current()){reportDirectoryCountCache.clear();authorized=false;error=e instanceof Error?e.message:'Unable to load reporting data.';}
    } finally {if(current())loading=false;}
    if(current()&&authorized&&activeTab==='customers')void loadCustomers();
    if(current()&&authorized&&activeTab==='crm')void loadCrm();
    if(current()&&authorized&&activeTab==='profitability')void loadProfit();
  }

  function resetDates() { fromDate = monthStart(); toDate = today(); }
  function exportCsv() {
    if(!authorized||loading||!sessionMatches(reportAccess)||(activeTab==='customers'&&(!customerLoaded||customerLoading))||(activeTab==='crm'&&(!crmLoaded||crmLoading||crmCapped))||(activeTab==='profitability'&&(!profitLoaded||profitLoading)))return;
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
        [], ['Lapsed customer','Last purchase','Completed invoices','Lifetime sales'], ...customerAnalytics.lapsedRows.map(x=>[x.name,x.lastDate,x.count,x.value]),
        [], ['Repeat-purchase customer','Orders','Average gap days','Last purchase','Estimated next purchase','Status','Lifetime sales'], ...customerAnalytics.cadenceRows.map(x=>[x.name,x.orders,x.averageGap,x.lastDate,x.expectedDate,x.status,x.lifetimeValue]),
        [], ['Product','SKU','Distinct customers','Units','Lifetime sales'], ...customerAnalytics.productAffinity.map(x=>[x.product,x.sku,x.customers,x.units,x.revenue]),
        [], ['Top customer','Completed invoices','Lifetime sales'], ...customerAnalytics.topCustomers.map(x=>[x.name,x.count,x.value])];
    } else if (activeTab === 'inventory') {
      filename = 'wellwith-inventory-report';
      rows = [['Product', 'SKU', 'Available units', 'Expired units', 'Batches', 'Stock value', 'Reorder level'], ...stockRows.map(x => [x.name, x.sku, x.units, x.expiredUnits, x.batches, x.value, x.reorderLevel])];
    } else if (activeTab === 'profitability') {
      filename = 'wellwith-pos-profitability';
      rows = [['Product','SKU','Units sold','Taxable sales value before returns','Matched batch cost','Indicative gross contribution','Margin %','Cost-covered units','Cost-uncovered units'], ...profitability.productRows.map(x=>[x.product,x.sku,x.units,x.taxableRevenue,x.cost,x.grossContribution,x.marginPercent,x.coveredUnits,x.uncoveredUnits]), [], ['Channel','Taxable sales value','Matched batch cost','Indicative gross contribution','Margin %','Units without matched cost'], ...profitability.channelRows.map(x=>[x.channel,x.revenue,x.cost,x.grossContribution,x.marginPercent,x.uncoveredUnits]), [], ['Metric','Value'], ['Matched stock-out units',profitability.matchedMovementUnits], ['Units without matched batch cost',profitability.uncoveredUnits], ['Recorded sales return taxable value (not netted from contribution)',profitability.returnedValue]];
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

  $effect(()=>{if(readStaffSession){const session=readStaffSession();untrack(()=>{if(session)void load();else invalidateReports('Verified online Reports & Analytics access is unavailable. Reconnect or sign in again.');});}});
  if(!readStaffSession){if(auth)observeComponentAuth(auth,user=>{if(user)void load();else invalidateReports('Sign in with an active account assigned to Reports & Analytics.');});else invalidateReports('Firebase Authentication is not configured.');}
  onMount(()=>{const offline=()=>invalidateReports('Connect online and refresh to review Reports & Analytics.');window.addEventListener('offline',offline);return()=>{reportEpoch++;crmEpoch++;profitEpoch++;customerEpoch++;window.removeEventListener('offline',offline);};});
  import './ReportsAnalytics.css';
  // These limits apply to displayed rows only, never report calculations or CSV exports.
  let reportPages=$state<Record<string,number>>({});const reportPageSize=20;
  const sortedReportSales=$derived(completedSales.slice().sort((a,b)=>b.date.localeCompare(a.date)));
  function currentReportPage(key:string,total:number){return Math.min(reportPages[key]??1,Math.max(1,Math.ceil(total/reportPageSize)));}
  function displayReportRows<T>(key:string,rows:T[]){const n=currentReportPage(key,rows.length);return rows.slice((n-1)*reportPageSize,n*reportPageSize);}
  function setReportPage(key:string,next:number){reportPages={...reportPages,[key]:next};}
  $effect(()=>{void fromDate;void toDate;void activeTab;reportPages={};});
</script>
<svelte:head><title>Reports & Analytics · WELLWITH OS</title></svelte:head>
<div class="reports-analytics-module">
<div class="page-heading">
  <div><p class="eyebrow">MANAGEMENT</p><h1>Reports & Analytics</h1><p class="muted">One reporting view across sales, stock, finance, campaigns and people.</p></div>
  <button class="secondary" onclick={()=>void load(true)} disabled={loading}>{loading ? 'Loading…' : '↻ Refresh'}</button>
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
    <button class="secondary" onclick={exportCsv} disabled={(activeTab==='customers'&&(!customerLoaded||customerLoading))||(activeTab==='crm'&&(!crmLoaded||crmLoading||crmCapped))||(activeTab==='profitability'&&(!profitLoaded||profitLoading))}>Export {activeTab === 'overview' ? 'summary' : activeTab} CSV</button>
  </section>

  <nav class="tabs reports-tabs" aria-label="Reporting sections">
    <button class:active={activeTab === 'overview'} aria-pressed={activeTab === 'overview'} onclick={()=>selectTab('overview')}>Overview</button>
    {#if crmMetricsAvailable}<button class:active={activeTab === 'crm'} aria-pressed={activeTab === 'crm'} onclick={()=>selectTab('crm')}>CRM performance</button>{/if}
    <button class:active={activeTab === 'sales'} aria-pressed={activeTab === 'sales'} onclick={()=>selectTab('sales')}>Sales & products</button>
    <button class:active={activeTab === 'customers'} aria-pressed={activeTab === 'customers'} onclick={()=>selectTab('customers')}>Customers & retention</button>
    <button class:active={activeTab === 'inventory'} aria-pressed={activeTab === 'inventory'} onclick={()=>selectTab('inventory')}>Inventory</button>
    <button class:active={activeTab === 'profitability'} aria-pressed={activeTab === 'profitability'} onclick={()=>selectTab('profitability')}>POS profitability</button>
    <button class:active={activeTab === 'finance'} aria-pressed={activeTab === 'finance'} onclick={()=>selectTab('finance')}>Finance</button>
    <button class:active={activeTab === 'marketing'} aria-pressed={activeTab === 'marketing'} onclick={()=>selectTab('marketing')}>Marketing & people</button>
  </nav>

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
        <p class="hint">Directory counts checked {directoryCheckedAt} IST{directoryReused?' · recent snapshot':''}. Transaction and stock sources are loaded separately on every visit.</p><div class="health-grid"><div><small>Active customers</small><b>{integer(customersCount)}</b></div><div><small>Active suppliers</small><b>{integer(suppliersCount)}</b></div><div><small>Low-stock products</small><b>{integer(lowStockCount)}</b></div><div><small>Expired stock units</small><b>{integer(expiredStockUnits)}</b></div><div><small>Regular payroll payable</small><b>{payrollMetricsAvailable ? money(payrollDue) : 'Restricted'}</b></div><div><small>Test payroll entries</small><b>{payrollMetricsAvailable ? integer(testPayrollInPeriod.length) : 'Restricted'}</b></div></div>
      </section>
    </div>
  {:else if activeTab === 'crm'}
    {#if !crmMetricsAvailable}<section class="panel"><p class="empty">CRM performance reports are restricted to management roles.</p></section>{:else if crmLoading}<section class="panel" role="status">Loading CRM lead evidence…</section>{:else if !crmLoaded}<section class="panel"><p role="status">{crmError||"CRM lead evidence has not been loaded."}</p><button class="secondary" onclick={()=>void loadCrm()}>Retry CRM report</button></section>{:else}
      <p class="hint">Lead snapshot loaded {crmLoadedAt} IST · Sales attribution snapshot loaded {coreLoadedAt} IST. These are separate source snapshots.</p>{#if crmCapped}<div class="dev-banner" role="status"><b>LIMITED SOURCE COVERAGE</b><span>The first 5,000 lead records were loaded. Additional records may exist; CRM totals are partial and CSV export is disabled.</span></div>{/if}
      <div class="crm-summary-strip">
        <div><span>Leads</span><b>{integer(periodLeads.length)}</b></div>
        <div><span>Converted</span><b>{integer(crmConverted.length)} <small>{crmConversionRate.toFixed(1)}%</small></b></div>
        <div><span>Open</span><b>{integer(crmOpenLeads.length)}</b></div>
        <div><span>Overdue</span><b class:warning-number={crmOverdue.length > 0}>{integer(crmOverdue.length)}</b></div>
      </div>
      <div class="report-launcher" aria-label="CRM reports">
        <button class:active={activeCrmReport === 'summary'} onclick={() => activeCrmReport = 'summary'}><span class="report-icon">▦</span><span>Summary</span></button>
        <button class:active={activeCrmReport === 'telecaller'} onclick={() => activeCrmReport = 'telecaller'}><span class="report-icon">♧</span><span>Telecaller</span></button>
        <button class:active={activeCrmReport === 'sources'} onclick={() => activeCrmReport = 'sources'}><span class="report-icon">⌁</span><span>Lead Sources</span></button>
        <button class:active={activeCrmReport === 'lost'} onclick={() => activeCrmReport = 'lost'}><span class="report-icon">⊘</span><span>Lost Leads</span></button>
        <button class:active={activeCrmReport === 'followups'} onclick={() => activeCrmReport = 'followups'}><span class="report-icon">◷</span><span>Follow-ups</span><i>{integer(crmOverdue.length)}</i></button>
      </div>
      {#if activeCrmReport === 'summary'}
        <div class="metric-grid compact-grid">
          <div class="metric-card"><span>Unassigned open leads</span><strong>{integer(crmUnassigned.length)}</strong></div>
          <div class="metric-card"><span>Lost leads</span><strong>{integer(crmLost.length)}</strong></div>
          <div class="metric-card"><span>Estimated open pipeline</span><strong>{money(crmOpenLeads.reduce((sum,x)=>sum+x.estimatedValue,0))}</strong><small>Estimated values, not booked revenue</small></div>
          <div class="metric-card"><span>Lead records loaded</span><strong>{integer(crmLeads.length)}</strong><small>Maximum 5,000 source records</small></div>
        </div>
        <section class="panel report-panel"><div class="panel-title"><div><h2>CRM summary</h2><p>Lead creation date controls the selected period. Overdue count is a live snapshot.</p></div></div><div class="snapshot-grid two"><div class="snapshot-row"><span>Conversion rate</span><b>{crmConversionRate.toFixed(1)}%</b></div><div class="snapshot-row"><span>Open pipeline</span><b>{integer(crmOpenLeads.length)}</b></div><div class="snapshot-row"><span>Unassigned open leads</span><b>{integer(crmUnassigned.length)}</b></div><div class="snapshot-row"><span>Overdue follow-ups</span><b>{integer(crmOverdue.length)}</b></div></div></section>
      {:else if activeCrmReport === 'telecaller'}
        <section class="panel report-panel"><div class="panel-title"><div><h2>Telecaller performance</h2><p>Lead ownership and stage outcomes for leads created in the selected period. Revenue is attributed only where source-lead attribution exists.</p></div></div><RecordPager page={currentReportPage("telecallers",crmByTelecaller.length)} pageSize={reportPageSize} total={crmByTelecaller.length} onPage={(next)=>setReportPage("telecallers",next)} label="telecallers"/><div class="table-wrap"><table><thead><tr><th>Telecaller</th><th class="num">Assigned</th><th class="num">Converted</th><th class="num">Lost</th><th class="num">Open</th><th class="num">Conversion</th><th class="num">Attributed sales</th></tr></thead><tbody>{#each displayReportRows("telecallers",crmByTelecaller) as row (row.uid)}<tr><td><b>{row.name}</b></td><td class="num">{integer(row.assigned)}</td><td class="num">{integer(row.converted)}</td><td class="num">{integer(row.lost)}</td><td class="num">{integer(row.open)}</td><td class="num">{row.conversionRate.toFixed(1)}%</td><td class="num">{money(row.revenue)}</td></tr>{:else}<tr><td colspan="7" class="empty-cell">No leads in this date range.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("telecallers",crmByTelecaller.length)} pageSize={reportPageSize} total={crmByTelecaller.length} onPage={(next)=>setReportPage("telecallers",next)} label="telecallers"/></section>
      {:else if activeCrmReport === 'sources'}
        <section class="panel report-panel"><div class="panel-title"><div><h2>Lead source conversion</h2><p>Compare lead volume and conversion by acquisition source.</p></div></div><RecordPager page={currentReportPage("crmSources",crmBySource.length)} pageSize={reportPageSize} total={crmBySource.length} onPage={(next)=>setReportPage("crmSources",next)} label="sources"/><div class="table-wrap"><table><thead><tr><th>Source</th><th class="num">Leads</th><th class="num">Converted</th><th class="num">Lost</th><th class="num">Conversion</th></tr></thead><tbody>{#each displayReportRows("crmSources",crmBySource) as row}<tr><td>{row.source}</td><td class="num">{row.leads}</td><td class="num">{row.converted}</td><td class="num">{row.lost}</td><td class="num">{row.conversionRate.toFixed(1)}%</td></tr>{:else}<tr><td colspan="5" class="empty-cell">No source data in this period.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("crmSources",crmBySource.length)} pageSize={reportPageSize} total={crmBySource.length} onPage={(next)=>setReportPage("crmSources",next)} label="sources"/></section>
      {:else if activeCrmReport === 'lost'}
        <section class="panel report-panel"><div class="panel-title"><div><h2>Lost lead analysis</h2><p>Reasons captured when leads are marked lost.</p></div></div>{#each crmLostReasons as row}<div class="snapshot-row"><span>{row.reason}</span><b>{integer(row.count)}</b></div>{:else}<p class="empty-small">No lost leads in the selected period.</p>{/each}</section>
      {:else if activeCrmReport === 'followups'}
        <section class="panel report-panel"><div class="panel-title"><div><h2>Follow-up recovery list</h2><p>Open leads whose follow-up date has passed. This live exception list is independent of the selected creation period.</p></div></div><div class="table-wrap"><table><thead><tr><th>Lead</th><th>Mobile</th><th>Assigned to</th><th>Follow-up date</th><th>Stage</th><th>Priority</th></tr></thead><tbody>{#each crmOverdue.slice(0,100) as row (row.id)}<tr><td><b>{row.name}</b><small>{row.leadNo}</small></td><td>{row.mobile}</td><td>{row.assignedTo || 'Unassigned'}</td><td>{row.followUpDate}</td><td>{row.stage}</td><td>{row.priority}</td></tr>{:else}<tr><td colspan="6" class="empty-cell">No overdue follow-ups found.</td></tr>{/each}</tbody></table></div><p class="hint">Maximum 100 visible rows. Reports use up to 5,000 loaded lead records.</p></section>
      {/if}
    {/if}
  {:else if activeTab === 'sales'}
    <div class="metric-grid compact-grid"><div class="metric-card"><span>Completed invoices</span><strong>{integer(completedSales.length)}</strong></div><div class="metric-card"><span>Net sales value</span><strong>{money(netSales)}</strong></div><div class="metric-card"><span>Units net of returns</span><strong>{integer(Math.max(0, productPerformance.reduce((sum, x) => sum + x.units, 0)))}</strong></div><div class="metric-card"><span>Average invoice</span><strong>{money(avgInvoice)}</strong></div></div>
    <section class="panel"><div class="panel-title"><div><h2>Sales by category</h2><p>Net sales and units grouped by the category recorded on each invoice line. Older invoices use the current Product Master category where no historical snapshot exists.</p></div></div><RecordPager page={currentReportPage("categories",categoryPerformance.length)} pageSize={reportPageSize} total={categoryPerformance.length} onPage={(next)=>setReportPage("categories",next)} label="categories"/><div class="table-wrap"><table><thead><tr><th>Category</th><th class="num">Net units</th><th class="num">Gross sales</th><th class="num">Returns</th><th class="num">Net sales</th></tr></thead><tbody>{#each displayReportRows("categories",categoryPerformance) as row}<tr><td><b>{row.category}</b></td><td class="num">{integer(row.units)}</td><td class="num">{money(row.salesValue)}</td><td class="num">{money(row.returnsValue)}</td><td class="num"><b>{money(row.netValue)}</b></td></tr>{:else}<tr><td colspan="5" class="empty-cell">No category sales in this period.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("categories",categoryPerformance.length)} pageSize={reportPageSize} total={categoryPerformance.length} onPage={(next)=>setReportPage("categories",next)} label="categories"/></section>
    <section class="panel"><div class="panel-title"><div><h2>Sales by subcategory</h2><p>Detailed product mix using the subcategory saved on each invoice line. Older invoices without a subcategory snapshot are excluded from this breakdown.</p></div></div><RecordPager page={currentReportPage("subcategories",subcategoryPerformance.length)} pageSize={reportPageSize} total={subcategoryPerformance.length} onPage={(next)=>setReportPage("subcategories",next)} label="subcategories"/><div class="table-wrap"><table><thead><tr><th>Category</th><th>Subcategory</th><th class="num">Units</th><th class="num">Sales value</th></tr></thead><tbody>{#each displayReportRows("subcategories",subcategoryPerformance) as row}<tr><td>{row.category}</td><td><b>{row.subcategory}</b></td><td class="num">{integer(row.units)}</td><td class="num"><b>{money(row.salesValue)}</b></td></tr>{:else}<tr><td colspan="4" class="empty-cell">No subcategory sales recorded in this period.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("subcategories",subcategoryPerformance.length)} pageSize={reportPageSize} total={subcategoryPerformance.length} onPage={(next)=>setReportPage("subcategories",next)} label="subcategories"/></section>
    <section class="panel"><div class="panel-title"><div><h2>Top products</h2><p>Sales less recorded credit-note quantities and values.</p></div></div><RecordPager page={currentReportPage("products",productPerformance.length)} pageSize={reportPageSize} total={productPerformance.length} onPage={(next)=>setReportPage("products",next)} label="products"/><div class="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th class="num">Net units</th><th class="num">Gross sales</th><th class="num">Returns</th><th class="num">Net value</th></tr></thead><tbody>
      {#each displayReportRows("products",productPerformance) as row (row.productId)}<tr><td><b>{row.name}</b></td><td>{row.sku || '—'}</td><td class="num">{integer(row.units)}</td><td class="num">{money(row.salesValue)}</td><td class="num">{money(row.returnsValue)}</td><td class="num"><b>{money(row.netValue)}</b></td></tr>{:else}<tr><td colspan="6" class="empty-cell">No product sales in this period.</td></tr>{/each}
    </tbody></table></div><RecordPager page={currentReportPage("products",productPerformance.length)} pageSize={reportPageSize} total={productPerformance.length} onPage={(next)=>setReportPage("products",next)} label="products"/></section>
    <section class="panel"><div class="panel-title"><div><h2>Sales invoices</h2><p>Completed invoices in the selected period.</p></div></div><RecordPager page={currentReportPage("sales",sortedReportSales.length)} pageSize={reportPageSize} total={sortedReportSales.length} onPage={(next)=>setReportPage("sales",next)} label="sales invoices"/><div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Channel</th><th>Payment</th><th class="num">Units</th><th class="num">Total</th></tr></thead><tbody>
      {#each displayReportRows("sales",sortedReportSales) as sale (sale.id)}<tr><td><b>{sale.invoiceNo}</b></td><td>{sale.date}</td><td>{sale.customerName || 'Walk-in customer'}</td><td>{sale.channel.toUpperCase()}</td><td>{sale.paymentMode}</td><td class="num">{integer(sale.items.reduce((sum,item)=>sum+item.quantity,0))}</td><td class="num"><b>{money(sale.total)}</b></td></tr>{:else}<tr><td colspan="7" class="empty-cell">No completed invoices in this period.</td></tr>{/each}
    </tbody></table></div><RecordPager page={currentReportPage("sales",sortedReportSales.length)} pageSize={reportPageSize} total={sortedReportSales.length} onPage={(next)=>setReportPage("sales",next)} label="sales invoices"/></section>
  {:else if activeTab === 'customers'}
    {#if customerLoading}<section class="panel" role="status">Loading customer report records…</section>{:else if !customerLoaded}<section class="panel"><p role="status">{customerError||'Customer report records have not been loaded.'}</p><button class="secondary" onclick={()=>void loadCustomers()}>Retry customer report</button></section>{:else}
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
    <section class="panel"><div class="panel-title"><div><h2>Customer acquisition segments</h2><p>Original acquisition classification from Customer Master; sales values are selected-period completed invoices matched by customer ID or normalized mobile.</p></div><span class="snapshot-tag">CHANNEL VIEW</span></div><RecordPager page={currentReportPage("segments",customerAnalytics.segmentRows.length)} pageSize={reportPageSize} total={customerAnalytics.segmentRows.length} onPage={(next)=>setReportPage("segments",next)} label="segments"/><div class="table-wrap"><table><thead><tr><th>Acquisition segment</th><th class="num">Customers</th><th class="num">Invoices in period</th><th class="num">Sales value in period</th></tr></thead><tbody>
      {#each displayReportRows("segments",customerAnalytics.segmentRows) as row}<tr><td><b>{row.segment.toUpperCase()}</b></td><td class="num">{integer(row.customers)}</td><td class="num">{integer(row.orders)}</td><td class="num"><b>{money(row.revenue)}</b></td></tr>{/each}
    </tbody></table></div><RecordPager page={currentReportPage("segments",customerAnalytics.segmentRows.length)} pageSize={reportPageSize} total={customerAnalytics.segmentRows.length} onPage={(next)=>setReportPage("segments",next)} label="segments"/><p class="hint">Acquisition segment is not the same as transaction channel. A Store-acquired customer who buys at an Exhibition remains in the Store acquisition segment.</p></section>
    <section class="panel"><div class="panel-title"><div><h2>Customers to re-engage</h2><p>Identified customers whose latest completed invoice is at least 60 days old. This is a prioritisation list, not proof that the customer has churned.</p></div><span class="snapshot-tag">60+ DAYS</span></div><RecordPager page={currentReportPage("lapsed",customerAnalytics.lapsedRows.length)} pageSize={reportPageSize} total={customerAnalytics.lapsedRows.length} onPage={(next)=>setReportPage("lapsed",next)} label="customers"/><div class="table-wrap"><table><thead><tr><th>Customer</th><th>Last purchase</th><th class="num">Completed invoices</th><th class="num">Lifetime sales</th></tr></thead><tbody>
      {#each displayReportRows("lapsed",customerAnalytics.lapsedRows) as row}<tr><td><b>{row.name}</b></td><td>{row.lastDate}</td><td class="num">{integer(row.count)}</td><td class="num"><b>{money(row.value)}</b></td></tr>{:else}<tr><td colspan="4" class="empty-cell">No identified customers currently meet the 60-day re-engagement rule.</td></tr>{/each}
    </tbody></table></div><RecordPager page={currentReportPage("lapsed",customerAnalytics.lapsedRows.length)} pageSize={reportPageSize} total={customerAnalytics.lapsedRows.length} onPage={(next)=>setReportPage("lapsed",next)} label="customers"/><p class="hint">Only completed sales are included. Records without customerId or a valid customer mobile are excluded from customer-level repeat and recency calculations. The report is limited to the latest 5,000 source records loaded by the existing reporting query.</p></section>
    <section class="panel"><div class="panel-title"><div><h2>Repeat-purchase timing</h2><p>Estimated next purchase date from each customer's average gap between distinct completed-sale dates. Use this as a calling priority, not a guaranteed reorder prediction.</p></div><span class="snapshot-tag">BUYING CYCLE</span></div><div class="metric-grid compact-grid"><div class="metric-card"><span>Potentially overdue</span><strong>{integer(customerAnalytics.overdueReorders.length)}</strong><small>More than 14 days past estimated date</small></div><div class="metric-card"><span>Due soon</span><strong>{integer(customerAnalytics.dueSoon.length)}</strong><small>Within 14 days before/after estimate</small></div></div><RecordPager page={currentReportPage("cadence",customerAnalytics.cadenceRows.length)} pageSize={reportPageSize} total={customerAnalytics.cadenceRows.length} onPage={(next)=>setReportPage("cadence",next)} label="customers"/><div class="table-wrap"><table><thead><tr><th>Customer</th><th class="num">Orders</th><th class="num">Avg. gap</th><th>Last purchase</th><th>Estimated next purchase</th><th>Status</th><th class="num">Lifetime sales</th></tr></thead><tbody>{#each displayReportRows("cadence",customerAnalytics.cadenceRows) as row (row.key)}<tr><td><b>{row.name}</b></td><td class="num">{integer(row.orders)}</td><td class="num">{integer(row.averageGap)} days</td><td>{row.lastDate}</td><td>{row.expectedDate}</td><td>{row.status}</td><td class="num"><b>{money(row.lifetimeValue)}</b></td></tr>{:else}<tr><td colspan="7" class="empty-cell">At least two distinct completed-sale dates per customer are needed to estimate buying cycles.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("cadence",customerAnalytics.cadenceRows.length)} pageSize={reportPageSize} total={customerAnalytics.cadenceRows.length} onPage={(next)=>setReportPage("cadence",next)} label="customers"/><p class="hint">Rows are capped at 50. Duplicate invoices on the same date count as one purchase date for interval estimation. Customers with only one purchase are excluded.</p></section>
    <section class="panel"><div class="panel-title"><div><h2>Products customers buy</h2><p>Lifetime product affinity from completed invoice line items, ranked by distinct identified customers.</p></div></div><RecordPager page={currentReportPage("affinity",customerAnalytics.productAffinity.length)} pageSize={reportPageSize} total={customerAnalytics.productAffinity.length} onPage={(next)=>setReportPage("affinity",next)} label="products"/><div class="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th class="num">Customers</th><th class="num">Units</th><th class="num">Sales value</th></tr></thead><tbody>{#each displayReportRows("affinity",customerAnalytics.productAffinity) as row}<tr><td><b>{row.product}</b></td><td>{row.sku || '—'}</td><td class="num">{integer(row.customers)}</td><td class="num">{integer(row.units)}</td><td class="num"><b>{money(row.revenue)}</b></td></tr>{:else}<tr><td colspan="5" class="empty-cell">No identified product purchase data is available.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("affinity",customerAnalytics.productAffinity.length)} pageSize={reportPageSize} total={customerAnalytics.productAffinity.length} onPage={(next)=>setReportPage("affinity",next)} label="products"/></section>
    <section class="panel"><div class="panel-title"><div><h2>Top customers by lifetime sales</h2><p>Ranked using loaded completed invoices; customer identity is matched using customer ID or normalized mobile.</p></div></div><RecordPager page={currentReportPage("topCustomers",customerAnalytics.topCustomers.length)} pageSize={reportPageSize} total={customerAnalytics.topCustomers.length} onPage={(next)=>setReportPage("topCustomers",next)} label="customers"/><div class="table-wrap"><table><thead><tr><th>Customer</th><th class="num">Completed invoices</th><th class="num">Lifetime sales</th></tr></thead><tbody>{#each displayReportRows("topCustomers",customerAnalytics.topCustomers) as row}<tr><td><b>{row.name}</b></td><td class="num">{integer(row.count)}</td><td class="num"><b>{money(row.value)}</b></td></tr>{:else}<tr><td colspan="3" class="empty-cell">No identified customer sales.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("topCustomers",customerAnalytics.topCustomers.length)} pageSize={reportPageSize} total={customerAnalytics.topCustomers.length} onPage={(next)=>setReportPage("topCustomers",next)} label="customers"/></section>
    {/if}
  {:else if activeTab === 'inventory'}
    <div class="metric-grid compact-grid"><div class="metric-card"><span>Available units</span><strong>{integer(totalStockUnits)}</strong><small>Expired units excluded</small></div><div class="metric-card"><span>Stock value</span><strong>{money(totalStockValue)}</strong><small>Remaining quantity × batch cost</small></div><div class="metric-card"><span>Low-stock products</span><strong>{integer(lowStockCount)}</strong></div><div class="metric-card"><span>Expired units</span><strong>{integer(expiredStockUnits)}</strong></div></div>
    <section class="panel"><div class="panel-title"><div><h2>Stock by product</h2><p>Current snapshot. Inventory quantities are not affected by date filters.</p></div></div><RecordPager page={currentReportPage("stock",stockRows.length)} pageSize={reportPageSize} total={stockRows.length} onPage={(next)=>setReportPage("stock",next)} label="products"/><div class="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th class="num">Available</th><th class="num">Expired</th><th class="num">Batches</th><th class="num">Reorder level</th><th class="num">Stock value</th><th>Status</th></tr></thead><tbody>
      {#each displayReportRows("stock",stockRows) as row (row.productId)}<tr><td><b>{row.name}</b></td><td>{row.sku || '—'}</td><td class="num">{integer(row.units)}</td><td class="num">{integer(row.expiredUnits)}</td><td class="num">{integer(row.batches)}</td><td class="num">{integer(row.reorderLevel)}</td><td class="num">{money(row.value)}</td><td>{row.reorderLevel > 0 && row.units <= row.reorderLevel ? 'Low stock' : row.expiredUnits > 0 ? 'Expiry stock present' : 'Available'}</td></tr>{:else}<tr><td colspan="8" class="empty-cell">No inventory batches or products found.</td></tr>{/each}
    </tbody></table></div><RecordPager page={currentReportPage("stock",stockRows.length)} pageSize={reportPageSize} total={stockRows.length} onPage={(next)=>setReportPage("stock",next)} label="products"/></section>
  {:else if activeTab === 'profitability'}
    {#if profitLoading}<section class="panel empty" role="status">Loading verified inventory movements for profitability…</section>
    {:else if profitError}<section class="panel"><p role="alert">{profitError}</p><button class="secondary" onclick={loadProfit}>Retry profitability report</button></section>
    {:else if !profitLoaded}<section class="panel empty">Profitability movement data is not verified. <button class="secondary" onclick={loadProfit}>Load profitability report</button></section>
    {:else}
    <p class="hint">Core report records loaded {coreLoadedAt} IST · inventory movements loaded {profitLoadedAt} IST. Separate source snapshots, not a simultaneous accounting close.</p>
    <div class="dev-banner"><b>COST BASIS</b><span>COGS is matched to POS sales_out inventory movements and their recorded batch unit costs. Revenue is GST-exclusive where an item GST rate is recorded. Figures are before sales returns and operating expenses. Unmatched units are excluded from cost and contribution is therefore incomplete.</span></div>
    <div class="metric-grid">
      <div class="metric-card"><span>Taxable sales value</span><strong>{money(profitability.productRows.reduce((sum,x)=>sum+x.taxableRevenue,0))}</strong><small>Completed POS invoices · before returns</small></div>
      <div class="metric-card"><span>Matched batch COGS</span><strong>{money(profitability.cogs)}</strong><small>Recorded batch unit cost × stock-out quantity</small></div>
      <div class="metric-card"><span>Indicative gross contribution</span><strong>{money(profitability.grossContribution)}</strong><small>Taxable sales less matched batch cost only</small></div>
      <div class="metric-card"><span>Cost coverage</span><strong>{profitability.coverage.toFixed(1)}%</strong><small>{integer(profitability.matchedMovementUnits)} of {integer(profitability.soldUnits)} units matched</small></div>
    </div>
    <section class="panel"><div class="panel-title"><div><h2>Product profitability</h2><p>Products with missing batch-cost links are shown with uncovered units; their contribution is not complete.</p></div></div><RecordPager page={currentReportPage("profitProducts",profitability.productRows.length)} pageSize={reportPageSize} total={profitability.productRows.length} onPage={(next)=>setReportPage("profitProducts",next)} label="products"/><div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Units</th><th class="num">Taxable sales</th><th class="num">Matched cost</th><th class="num">Indicative contribution</th><th class="num">Margin</th><th class="num">Cost coverage</th></tr></thead><tbody>{#each displayReportRows("profitProducts",profitability.productRows) as row}<tr><td><b>{row.product}</b><small>{row.sku}</small></td><td class="num">{integer(row.units)}</td><td class="num">{money(row.taxableRevenue)}</td><td class="num">{money(row.cost)}</td><td class="num"><b>{money(row.grossContribution)}</b></td><td class="num">{row.marginPercent.toFixed(1)}%</td><td class="num">{integer(row.coveredUnits)} / {integer(row.units)}<small>{integer(row.uncoveredUnits)} unmatched</small></td></tr>{:else}<tr><td colspan="7" class="empty-cell">No completed sales in this period.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("profitProducts",profitability.productRows.length)} pageSize={reportPageSize} total={profitability.productRows.length} onPage={(next)=>setReportPage("profitProducts",next)} label="products"/></section>
    <section class="panel"><div class="panel-title"><div><h2>Channel contribution</h2><p>Store, online, B2B and exhibition sales, based on recorded inventory allocations.</p></div></div><RecordPager page={currentReportPage("profitChannels",profitability.channelRows.length)} pageSize={reportPageSize} total={profitability.channelRows.length} onPage={(next)=>setReportPage("profitChannels",next)} label="channels"/><div class="table-wrap"><table><thead><tr><th>Channel</th><th class="num">Taxable sales</th><th class="num">Matched cost</th><th class="num">Contribution</th><th class="num">Margin</th><th class="num">Unmatched units</th></tr></thead><tbody>{#each displayReportRows("profitChannels",profitability.channelRows) as row}<tr><td><b>{row.channel}</b></td><td class="num">{money(row.revenue)}</td><td class="num">{money(row.cost)}</td><td class="num"><b>{money(row.grossContribution)}</b></td><td class="num">{row.marginPercent.toFixed(1)}%</td><td class="num">{integer(row.uncoveredUnits)}</td></tr>{:else}<tr><td colspan="6" class="empty-cell">No channel data.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("profitChannels",profitability.channelRows.length)} pageSize={reportPageSize} total={profitability.channelRows.length} onPage={(next)=>setReportPage("profitChannels",next)} label="channels"/></section>
    <section class="panel"><div class="panel-title"><div><h2>Cost reconciliation & limitations</h2><p>Use these controls before treating the report as a financial result.</p></div></div><div class="snapshot-grid two"><div class="snapshot-row"><span>Units sold</span><b>{integer(profitability.soldUnits)}</b></div><div class="snapshot-row"><span>Units with matched batch cost</span><b>{integer(profitability.matchedMovementUnits)}</b></div><div class="snapshot-row"><span>Units without matched cost</span><b>{integer(profitability.uncoveredUnits)}</b></div><div class="snapshot-row"><span>Sales returns taxable value</span><b>{money(profitability.returnedValue)}</b></div></div><p class="hint">This is an indicative gross-contribution report, not statutory gross profit. It uses current stored batch unit costs against historical stock-out movements; if batch costs were edited after a sale, historical COGS may differ. Sales returns are disclosed separately and not netted because return-to-stock cost reversal is not yet reconciled here. Operating expenses, freight, packaging, discounts allocation and payment fees are excluded. Movements are limited to the first 5,000 loaded records.</p></section>
    {/if}
  {:else if activeTab === 'finance'}
    <div class="metric-grid compact-grid"><div class="metric-card"><span>Operating expenses</span><strong>{money(expenseTotal)}</strong><small>Paid expense records</small></div><div class="metric-card"><span>Expense taxable value</span><strong>{money(expenseTaxable)}</strong></div><div class="metric-card"><span>Net purchases</span><strong>{money(netPurchases)}</strong></div><div class="metric-card"><span>Regular salary payable</span><strong>{payrollMetricsAvailable ? money(payrollDue) : 'Restricted'}</strong><small>{payrollMetricsAvailable ? 'Test payroll excluded' : 'Owner / Super Admin only'}</small></div></div>
    <div class="overview-grid">
      <section class="panel"><div class="panel-title"><div><h2>Expense register summary</h2><p>Paid expense entries by category.</p></div></div><RecordPager page={currentReportPage("expenses",expenseGroups.length)} pageSize={reportPageSize} total={expenseGroups.length} onPage={(next)=>setReportPage("expenses",next)} label="categories"/><div class="table-wrap"><table><thead><tr><th>Category</th><th class="num">Entries</th><th class="num">Amount</th></tr></thead><tbody>{#each displayReportRows("expenses",expenseGroups) as group}<tr><td>{group.category}</td><td class="num">{group.count}</td><td class="num">{money(group.amount)}</td></tr>{:else}<tr><td colspan="3" class="empty-cell">No expense entries in this period.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("expenses",expenseGroups.length)} pageSize={reportPageSize} total={expenseGroups.length} onPage={(next)=>setReportPage("expenses",next)} label="categories"/></section>
      <section class="panel"><div class="panel-title"><div><h2>Purchase activity</h2><p>Supplier invoices less debit notes in the period.</p></div></div><div class="snapshot-row"><span>Purchase invoices</span><b>{money(purchaseGross)}</b></div><div class="snapshot-row"><span>Purchase returns</span><b>{money(purchaseReturnTotal)}</b></div><div class="snapshot-row total"><span>Net purchases</span><b>{money(netPurchases)}</b></div><div class="snapshot-row"><span>Supplier payments are tracked in Supplier Ledger</span><b>{integer(purchasePeriod.length)} invoices</b></div></section>
    </div>
    <section class="panel"><div class="panel-title"><div><h2>Current receivables and payables</h2><p>Outstanding account balances as currently recorded in customer and supplier source documents.</p></div><span class="snapshot-tag">AS OF NOW</span></div><div class="snapshot-grid two"><div class="snapshot-row"><span>Customer invoice receivables</span><b>{money(receivables)}</b></div><div class="snapshot-row"><span>Customer credits</span><b>{money(customerCredit)}</b></div><div class="snapshot-row"><span>Supplier payables</span><b>{money(supplierPayables)}</b></div><div class="snapshot-row"><span>Supplier credits</span><b>{money(supplierCredits)}</b></div></div><p class="hint">This operational snapshot is not a substitute for the Trial Balance or General Ledger in Books & Accounts.</p></section>
  {:else if activeTab === 'marketing'}
    <div class="metric-grid compact-grid"><div class="metric-card"><span>Campaign spend</span><strong>{money(campaignSpend)}</strong><small>Cumulative values for campaigns overlapping this period</small></div><div class="metric-card"><span>Attributed revenue</span><strong>{money(campaignRevenue)}</strong><small>Manually attributed</small></div><div class="metric-card"><span>Blended ROAS</span><strong>{campaignROAS.toFixed(2)}x</strong></div><div class="metric-card"><span>Conversations / leads</span><strong>{integer(campaignConversations + campaignLeads)}</strong><small>{integer(campaignConversations)} conversations · {integer(campaignLeads)} leads</small></div></div>
    <section class="panel"><div class="panel-title"><div><h2>Campaign performance</h2><p>Campaign metrics are cumulative manual inputs, not daily platform breakdowns.</p></div></div><RecordPager page={currentReportPage("campaigns",campaignsInPeriod.length)} pageSize={reportPageSize} total={campaignsInPeriod.length} onPage={(next)=>setReportPage("campaigns",next)} label="campaigns"/><div class="table-wrap"><table><thead><tr><th>Campaign</th><th>Platform</th><th>Status</th><th class="num">Spend</th><th class="num">Revenue</th><th class="num">Orders</th><th class="num">Conversations</th><th class="num">ROAS</th></tr></thead><tbody>{#each displayReportRows("campaigns",campaignsInPeriod) as c (c.id)}<tr><td><b>{c.name}</b><small>{c.startDate} – {c.endDate || 'Ongoing'}</small></td><td>{c.platform}</td><td>{c.status}</td><td class="num">{money(c.spend)}</td><td class="num">{money(c.revenue)}</td><td class="num">{integer(c.orders)}</td><td class="num">{integer(c.conversations)}</td><td class="num">{c.spend > 0 ? `${(c.revenue / c.spend).toFixed(2)}x` : '—'}</td></tr>{:else}<tr><td colspan="8" class="empty-cell">No campaigns overlap this date range.</td></tr>{/each}</tbody></table></div><RecordPager page={currentReportPage("campaigns",campaignsInPeriod.length)} pageSize={reportPageSize} total={campaignsInPeriod.length} onPage={(next)=>setReportPage("campaigns",next)} label="campaigns"/></section>
    <section class="panel"><div class="panel-title"><div><h2>Payroll and salary payments</h2><p>Regular payroll only; development test payroll is shown separately.</p></div></div>{#if payrollMetricsAvailable}<div class="snapshot-grid two"><div class="snapshot-row"><span>Regular processed net payroll</span><b>{money(payrollNet)}</b></div><div class="snapshot-row"><span>Regular salary payments recorded</span><b>{money(payrollPaid)}</b></div><div class="snapshot-row"><span>Regular salary payable</span><b>{money(payrollDue)}</b></div><div class="snapshot-row"><span>Test payroll entries excluded</span><b>{integer(testPayrollInPeriod.length)}</b></div></div><p class="hint">Salary payments are displayed from HR & Payroll records. V1 does not create corresponding cash/bank journal entries in Books & Accounts.</p>{:else}<p class="hint">Payroll figures are restricted to Owner and Super Admin. They are not included in this role's report.</p>{/if}</section>
  {/if}
  <div class="source-footer">Read-only report generated from live Firestore subledgers. Date-range activity and current balance snapshots are labelled separately. {activeTab==='profitability'&&profitLoaded ? (movements.length ? `${integer(movements.length)} inventory movements loaded for source coverage.` : 'No inventory movement records found in the verified query.') : 'Inventory movement source is loaded only for POS profitability.'}</div>
{/if}
</div>
