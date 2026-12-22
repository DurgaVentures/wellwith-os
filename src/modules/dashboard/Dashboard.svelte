
<script lang="ts">
  import { onMount } from 'svelte';
  import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
  import { db } from '../../services/firebase/client';
  import CashierShiftPanel from '../pos/CashierShiftPanel.svelte';

  type RecentSale = {
    id: string;
    invoiceNo: string;
    customerName: string;
    channel: string;
    status: string;
    total: number;
    saleDate: string;
    createdAt?: unknown;
  };

  type HomeAction = 'menu' | 'dashboard' | 'whatsappInbox' | 'pos' | 'sales' | 'customers' | 'crm' | 'inventory' | 'products' | 'customerLedger' | 'reports' | 'fulfilment' | 'purchases' | 'supplierLedger' | 'hr' | 'books' | 'expenses';

  let { canViewSales = false, canViewCrm = false, canViewInventory = false, canViewCustomerLedger = false, canViewReports = false, canViewDispatch = false, canViewPurchases = false, canViewHr = false, canViewInventoryAudit = false, canViewBooks = false, canViewWhatsApp = false, onNavigate, showLegacyDashboard = true }: {
    canViewSales?: boolean;
    canViewCrm?: boolean;
    canViewInventory?: boolean;
    canViewCustomerLedger?: boolean;
    canViewReports?: boolean;
    canViewDispatch?: boolean;
    canViewPurchases?: boolean;
    canViewHr?: boolean;
    canViewInventoryAudit?: boolean;
    canViewBooks?: boolean;
    canViewWhatsApp?: boolean;
    onNavigate?: (key: HomeAction) => void;
    showLegacyDashboard?: boolean;
  } = $props();

  let recentSales = $state<RecentSale[]>([]);
  let salesLoading = $state(false);
  let salesError = $state('');
  let homeTab = $state<'transactions' | 'customers'>('transactions');
  type ActionAlert = { id:string; severity:'critical'|'warning'|'info'; title:string; detail:string; action:HomeAction; actionLabel:string };
  type SalesTrendPoint = { date:string; label:string; count:number; value:number };
  type SalesChannelPoint = { channel:string; count:number; value:number };
  type ProductInsight = { id:string; name:string; sku:string; soldQty:number; salesValue:number; currentStock:number; reorderLevel:number; status:'reorder'|'monitor'|'no-sales' };
  type PurchasePlanItem = { id:string; name:string; sku:string; currentStock:number; soldQty30d:number; targetStock:number; orderedQty:number; suggestedQty:number; unitCost:number; estimatedCost:number; supplierName:string };
  type OpenPurchaseLine = { productId:string; productName:string; supplierName:string; poNo:string; orderedQty:number; receivedQty:number; pendingQty:number; expectedDate:string };
  type SupplierPerformance = { supplierId:string; supplierName:string; spend90d:number; invoiceCount90d:number; openPOs:number; overduePOs:number; pendingUnits:number; outstandingPayable:number };
  type SupplierPriceComparison = { productId:string; productName:string; suppliers:{name:string;unitCost:number;date:string}[]; lowest:number; highest:number };
  type ExpiryRiskBatch = { id:string; productId:string; productName:string; sku:string; batchNo:string; expiryDate:string; daysToExpiry:number; remainingQty:number; unitCost:number; stockValue:number; supplier:string; dailyVelocity:number; estimatedSellThroughDays:number|null; rotationAction:string };
  type StockAgeBucket = { label:string; batchCount:number; units:number; value:number };
  type OpsSnapshot = { stockAgeBuckets:StockAgeBucket[]; stockAgeSampled:boolean; expiryRiskBatches:ExpiryRiskBatch[]; expiredBatchCount:number; expiryRiskValue:number; expiryRiskQty:number; supplierPerformance:SupplierPerformance[]; supplierPriceComparisons:SupplierPriceComparison[]; supplierAnalysisSampled:boolean; openPurchaseLines:OpenPurchaseLine[]; openPurchaseOrderCount:number; purchasePlan:PurchasePlanItem[]; purchasePlanSampled:boolean; productInsights:ProductInsight[]; productInsightsSampled:boolean; salesTrend:SalesTrendPoint[]; salesChannels:SalesChannelPoint[]; salesSampled:boolean; salesCount:number; salesValue:number; openDispatch:number; dispatchSampled:boolean; lowStock:number; lowStockSampled:boolean; supplierDue:number; supplierInvoices:number; supplierSampled:boolean; attendanceMarked:number; attendanceSampled:boolean; pendingShiftReview:number; missingExpenseReceipts:number; pendingExpenseReview:number; financeSampled:boolean; alerts:ActionAlert[]; loadedAt:string };
  let opsSnapshot = $state<OpsSnapshot | null>(null);
  let opsLoading = $state(false);
  let opsError = $state('');
  let inventoryControlExpanded = $state(true);
  let expiryRiskFilter = $state<'all'|'expired'|'urgent'|'30'|'90'>('all');

  const money = (value: number) => new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 2
  }).format(value || 0);

  function saleDate(sale: RecentSale): string {
    const value = sale.createdAt as { toDate?: () => Date } | undefined;
    if (value && typeof value.toDate === 'function') {
      return value.toDate().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });
    }
    return sale.saleDate || 'Date unavailable';
  }

  async function loadRecentSales() {
    if (!canViewSales || !db) return;
    salesLoading = true;
    salesError = '';
    try {
      const snapshot = await getDocs(query(collection(db, 'sales'), orderBy('createdAt', 'desc'), limit(5)));
      recentSales = snapshot.docs.map((record) => {
        const value = record.data();
        return {
          id: record.id,
          invoiceNo: String(value.invoiceNo ?? record.id),
          customerName: String(value.customerName ?? 'Walk-in customer'),
          channel: String(value.channel ?? 'store'),
          status: String(value.status ?? 'unknown'),
          total: Number(value.total ?? value.subtotal ?? 0),
          saleDate: String(value.saleDate ?? ''),
          createdAt: value.createdAt
        };
      });
    } catch (error) {
      salesError = error instanceof Error ? error.message : 'Unable to load recent transactions.';
    } finally {
      salesLoading = false;
    }
  }

  onMount(() => { void loadRecentSales(); });

  function localDateKey() { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }

  async function loadOperationsSnapshot() {
    if (!db || opsLoading) return;
    opsLoading=true; opsError='';
    try {
      const jobs: Promise<any>[] = [];
      const keys: string[] = [];
      if (canViewSales) { keys.push('sales'); jobs.push(getDocs(query(collection(db,'sales'),orderBy('createdAt','desc'),limit(200)))); }
      if (canViewDispatch) { keys.push('dispatch'); jobs.push(getDocs(query(collection(db,'dispatchOrders'),limit(200)))); }
      if (canViewInventoryAudit) { keys.push('products'); jobs.push(getDocs(query(collection(db,'products'),limit(500)))); keys.push('batches'); jobs.push(getDocs(query(collection(db,'inventoryBatches'),limit(500)))); }
      if (canViewPurchases) { keys.push('purchases'); jobs.push(getDocs(query(collection(db,'purchaseInvoices'),orderBy('invoiceDate','desc'),limit(200)))); keys.push('purchaseOrders'); jobs.push(getDocs(query(collection(db,'purchaseOrders'),limit(200)))); keys.push('poProgress'); jobs.push(getDocs(query(collection(db,'purchaseOrderLineProgress'),limit(1000)))); }
      if (canViewHr) { keys.push('attendance'); jobs.push(getDocs(query(collection(db,'hrRecords'),where('recordType','==','attendance'),limit(500)))); }
      if (canViewBooks) { keys.push('shifts'); jobs.push(getDocs(query(collection(db,'cashierShifts'),limit(100)))); keys.push('expenses'); jobs.push(getDocs(query(collection(db,'expenses'),limit(100)))); }
      const snapshots=await Promise.all(jobs); const data:Record<string,any>=Object.fromEntries(keys.map((key,index)=>[key,snapshots[index]]));
      const today=localDateKey();
      const sales=(data.sales?.docs??[]).map((d:any)=>d.data());
      const completedSales=sales.filter((v:any)=>String(v.status??'').toLowerCase()==='completed');
      const dateKeyForSale=(v:any) => {
        const raw=String(v.saleDate??'').slice(0,10);
        if (/^\\d{4}-\\d{2}-\\d{2}$/.test(raw)) return raw;
        const stamp=v.createdAt as {toDate?:()=>Date}|undefined;
        if (stamp && typeof stamp.toDate==='function') {
          const d=stamp.toDate();
          return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
        }
        return '';
      };
      const todaySales=completedSales.filter((v:any)=>dateKeyForSale(v)===today);
      const trendDates=Array.from({length:7},(_,index)=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-(6-index));return d;});
      const salesTrend:SalesTrendPoint[]=trendDates.map((d)=>{const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;const day=completedSales.filter((v:any)=>dateKeyForSale(v)===key);return {date:key,label:d.toLocaleDateString('en-IN',{weekday:'short'}),count:day.length,value:day.reduce((sum:number,v:any)=>sum+Number(v.total??v.subtotal??0),0)};});
      const channelTotals=new Map<string,{count:number;value:number}>();
      completedSales.forEach((v:any)=>{const channel=String(v.channel??'unspecified').trim().toLowerCase()||'unspecified';const current=channelTotals.get(channel)??{count:0,value:0};current.count+=1;current.value+=Number(v.total??v.subtotal??0);channelTotals.set(channel,current);});
      const salesChannels:SalesChannelPoint[]=Array.from(channelTotals.entries()).map(([channel,totals])=>({channel,count:totals.count,value:totals.value})).sort((a,b)=>b.value-a.value);
      const dispatch=(data.dispatch?.docs??[]).map((d:any)=>d.data());
      const openDispatch=dispatch.filter((v:any)=>!['delivered','completed','cancelled','returned'].includes(String(v.status??'pending').toLowerCase())).length;
      const products=(data.products?.docs??[]).map((d:any)=>({id:d.id,...d.data()}));
      const batches: Array<Record<string, any>>=(data.batches?.docs??[]).map((d:any)=>({id:d.id,...d.data()}));
      const todayDate=new Date(`${today}T00:00:00`);
      const thirtyDaysAgo=new Date(); thirtyDaysAgo.setHours(0,0,0,0); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate()-29);
      const thirtyDayKey=`${thirtyDaysAgo.getFullYear()}-${String(thirtyDaysAgo.getMonth()+1).padStart(2,'0')}-${String(thirtyDaysAgo.getDate()).padStart(2,'0')}`;
      const soldByProduct=new Map<string,{qty:number;value:number}>();
      completedSales.filter((v:any)=>{const key=dateKeyForSale(v);return key>=thirtyDayKey&&key<=today;}).forEach((sale:any)=>{
        (Array.isArray(sale.items)?sale.items:[]).forEach((item:any)=>{
          const productId=String(item.productId??''); if(!productId) return;
          const current=soldByProduct.get(productId)??{qty:0,value:0};
          current.qty+=Math.max(0,Number(item.quantity??item.qty??0));
          current.value+=Math.max(0,Number(item.lineTotal??(Number(item.quantity??item.qty??0)*Number(item.unitPrice??0))));
          soldByProduct.set(productId,current);
        });
      });
      const expiryRiskBatches:ExpiryRiskBatch[]=batches.filter((batch:Record<string,any>)=>String(batch.expiryDate??'').match(/^\\d{4}-\\d{2}-\\d{2}$/)&&Math.max(0,Number(batch.remainingQty??0))>0).map((batch:Record<string,any>)=>{
        const expiry=new Date(`${String(batch.expiryDate).slice(0,10)}T00:00:00`);
        const daysToExpiry=Math.floor((expiry.getTime()-todayDate.getTime())/86400000);
        const remainingQty=Math.max(0,Number(batch.remainingQty??0));
        const dailyVelocity=(soldByProduct.get(String(batch.productId??''))?.qty??0)/30;
        const estimatedSellThroughDays=dailyVelocity>0?Math.ceil(remainingQty/dailyVelocity):null;
        const rotationAction=daysToExpiry<0?'Expired — remove from sale and review':daysToExpiry<=30&&(estimatedSellThroughDays===null||estimatedSellThroughDays>daysToExpiry)?'Urgent — review transfer or markdown': 'FEFO — use oldest eligible batch first';
        return {id:String(batch.id),productId:String(batch.productId??''),productName:String(batch.productName??'Unnamed product'),sku:String(batch.sku??''),batchNo:String(batch.batchNo??''),expiryDate:String(batch.expiryDate),daysToExpiry,remainingQty,unitCost:Math.max(0,Number(batch.unitCost??0)),stockValue:remainingQty*Math.max(0,Number(batch.unitCost??0)),supplier:String(batch.supplier??''),dailyVelocity,estimatedSellThroughDays,rotationAction};
      }).filter((batch:ExpiryRiskBatch)=>batch.daysToExpiry<=90).sort((a:ExpiryRiskBatch,b:ExpiryRiskBatch)=>a.daysToExpiry-b.daysToExpiry);
      const expiredBatchCount=expiryRiskBatches.filter((batch)=>batch.daysToExpiry<0).length;
      const ageRanges=[{label:'0–30 days',min:0,max:30},{label:'31–90 days',min:31,max:90},{label:'91–180 days',min:91,max:180},{label:'Over 180 days',min:181,max:Number.MAX_SAFE_INTEGER}];
      const stockAgeBuckets:StockAgeBucket[]=ageRanges.map((range)=>{
        const matching=batches.filter((batch:any)=>{
          const received=String(batch.receivedDate??'').slice(0,10);
          if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(received)||Math.max(0,Number(batch.remainingQty??0))<=0) return false;
          const age=Math.floor((todayDate.getTime()-new Date(`${received}T00:00:00`).getTime())/86400000);
          return age>=range.min&&age<=range.max;
        });
        return {label:range.label,batchCount:matching.length,units:matching.reduce((sum:number,b:any)=>sum+Math.max(0,Number(b.remainingQty??0)),0),value:matching.reduce((sum:number,b:any)=>sum+Math.max(0,Number(b.remainingQty??0))*Math.max(0,Number(b.unitCost??0)),0)};
      });
      const stockAgeSampled=batches.length>=500;
      const expiryRiskValue=expiryRiskBatches.reduce((sum,batch)=>sum+batch.stockValue,0);
      const expiryRiskQty=expiryRiskBatches.reduce((sum,batch)=>sum+batch.remainingQty,0);
      const lowStock=products.filter((p:any)=>p.status==='active'&&Number(p.reorderLevel??0)>0&&batches.filter((b:any)=>b.productId===p.id&&b.status!=='expired'&&(!b.expiryDate||String(b.expiryDate)>=today)).reduce((sum:number,b:any)=>sum+Math.max(0,Number(b.remainingQty??0)),0)<=Number(p.reorderLevel)).length;
      const allProductInsights:ProductInsight[]=products.filter((product:any)=>product.status==='active').map((product:any)=>{
        const sold=soldByProduct.get(product.id)??{qty:0,value:0};
        const currentStock=batches.filter((batch:any)=>batch.productId===product.id&&batch.status!=='expired'&&(!batch.expiryDate||String(batch.expiryDate)>=today)).reduce((sum:number,batch:any)=>sum+Math.max(0,Number(batch.remainingQty??0)),0);
        const reorderLevel=Math.max(0,Number(product.reorderLevel??0));
        const status:ProductInsight['status']=reorderLevel>0&&currentStock<=reorderLevel?'reorder':sold.qty===0?'no-sales':'monitor';
        return {id:product.id,name:String(product.name??'Unnamed product'),sku:String(product.sku??''),soldQty:sold.qty,salesValue:sold.value,currentStock,reorderLevel,status};
      });
      const productInsights=allProductInsights.slice().sort((a,b)=>(a.status==='reorder'?0:1)-(b.status==='reorder'?0:1)||b.soldQty-a.soldQty||b.salesValue-a.salesValue).slice(0,12);
      const productInsightsSampled=(data.sales?.size??0)>=200||products.length>=500||batches.length>=500;
      const purchases=(data.purchases?.docs??[]).map((d:any)=>d.data());
      const supplierByProduct=new Map<string,string>();
      purchases.forEach((invoice:any)=>{
        const supplierName=String(invoice.supplierName??'').trim();
        if(!supplierName) return;
        (Array.isArray(invoice.items)?invoice.items:[]).forEach((line:any)=>{
          const productId=String(line.productId??'');
          if(productId&&!supplierByProduct.has(productId)) supplierByProduct.set(productId,supplierName);
        });
      });
      const purchaseOrders=(data.purchaseOrders?.docs??[]).map((d:any)=>({id:d.id,...d.data()}));
      const poProgress=new Map<string,number>((data.poProgress?.docs??[]).map((d:any)=>[d.id,Math.max(0,Number(d.data().receivedQty??0))]));
      const openPurchaseLines:OpenPurchaseLine[]=[];
      purchaseOrders.filter((po:any)=>['issued','partially_received'].includes(String(po.status??'').toLowerCase())).forEach((po:any)=>{
        (Array.isArray(po.items)?po.items:[]).forEach((line:any,index:number)=>{
          const productId=String(line.productId??'');
          if(!productId) return;
          const orderedQty=Math.max(0,Number(line.quantity??0));
          const receivedQty=Math.max(0,Number(poProgress.get(`${po.id}_${index}`)??line.receivedQty??0));
          const pendingQty=Math.max(0,orderedQty-receivedQty);
          if(pendingQty>0) openPurchaseLines.push({productId,productName:String(line.productName??''),supplierName:String(po.supplierName??''),poNo:String(po.poNo??po.id),orderedQty,receivedQty,pendingQty,expectedDate:String(po.expectedDate??'')});
        });
      });
      const orderedByProduct=new Map<string,number>();
      openPurchaseLines.forEach((line)=>orderedByProduct.set(line.productId,(orderedByProduct.get(line.productId)??0)+line.pendingQty));
      const purchasePlan:PurchasePlanItem[]=allProductInsights.map((product)=>{
        const dailyVelocity=product.soldQty/30;
        const targetStock=Math.max(product.reorderLevel,Math.ceil(dailyVelocity*30));
        const orderedQty=orderedByProduct.get(product.id)??0;
        const suggestedQty=Math.max(0,Math.ceil(targetStock-product.currentStock-orderedQty));
        const productRecord=products.find((item:any)=>item.id===product.id);
        const unitCost=Math.max(0,Number(productRecord?.purchaseCost??0));
        return {id:product.id,name:product.name,sku:product.sku,currentStock:product.currentStock,soldQty30d:product.soldQty,targetStock,orderedQty,suggestedQty,unitCost,estimatedCost:suggestedQty*unitCost,supplierName:supplierByProduct.get(product.id)??'Supplier not linked in loaded invoices'};
      }).filter((item)=>item.suggestedQty>0).sort((a,b)=>b.estimatedCost-a.estimatedCost||b.suggestedQty-a.suggestedQty);
      const purchasePlanSampled=productInsightsSampled||purchases.length>=200||purchaseOrders.length>=200||(data.poProgress?.size??0)>=1000;
      const supplierDue=purchases.reduce((sum:number,v:any)=>sum+Math.max(0,Number(v.netBalanceDue??v.balanceDue??0)),0);
      const supplierMap=new Map<string,SupplierPerformance>();
      const ninetyDaysAgo=new Date(); ninetyDaysAgo.setHours(0,0,0,0); ninetyDaysAgo.setDate(ninetyDaysAgo.getDate()-89);
      const ninetyDayKey=`${ninetyDaysAgo.getFullYear()}-${String(ninetyDaysAgo.getMonth()+1).padStart(2,'0')}-${String(ninetyDaysAgo.getDate()).padStart(2,'0')}`;
      purchases.forEach((invoice:any)=>{
        const supplierId=String(invoice.supplierId??invoice.supplierName??'unknown');
        const supplierName=String(invoice.supplierName??'Unnamed supplier');
        const row=supplierMap.get(supplierId)??{supplierId,supplierName,spend90d:0,invoiceCount90d:0,openPOs:0,overduePOs:0,pendingUnits:0,outstandingPayable:0};
        const date=String(invoice.invoiceDate??'').slice(0,10);
        if(date>=ninetyDayKey&&date<=today){row.spend90d+=Math.max(0,Number(invoice.totalAmount??0));row.invoiceCount90d+=1;}
        row.outstandingPayable+=Math.max(0,Number(invoice.netBalanceDue??invoice.balanceDue??0));
        supplierMap.set(supplierId,row);
      });
      purchaseOrders.forEach((po:any)=>{
        const status=String(po.status??'').toLowerCase();
        if(!['issued','partially_received'].includes(status)) return;
        const supplierId=String(po.supplierId??po.supplierName??'unknown');
        const supplierName=String(po.supplierName??'Unnamed supplier');
        const row=supplierMap.get(supplierId)??{supplierId,supplierName,spend90d:0,invoiceCount90d:0,openPOs:0,overduePOs:0,pendingUnits:0,outstandingPayable:0};
        row.openPOs+=1;
        if(String(po.expectedDate??'')&&String(po.expectedDate)<today) row.overduePOs+=1;
        (Array.isArray(po.items)?po.items:[]).forEach((line:any,index:number)=>{
          const ordered=Math.max(0,Number(line.quantity??0));
          const received=Math.max(0,Number(poProgress.get(`${po.id}_${index}`)??line.receivedQty??0));
          row.pendingUnits+=Math.max(0,ordered-received);
        });
        supplierMap.set(supplierId,row);
      });
      const supplierPerformance=[...supplierMap.values()].sort((a,b)=>b.overduePOs-a.overduePOs||b.pendingUnits-a.pendingUnits||b.spend90d-a.spend90d);
      const priceMap=new Map<string,Map<string,{name:string;unitCost:number;date:string}>>();
      purchases.forEach((invoice:any)=>{
        const date=String(invoice.invoiceDate??'').slice(0,10);
        (Array.isArray(invoice.items)?invoice.items:[]).forEach((line:any)=>{
          const productId=String(line.productId??''); const unitCost=Number(line.unitCost??0);
          if(!productId||!Number.isFinite(unitCost)||unitCost<=0) return;
          const supplierId=String(invoice.supplierId??invoice.supplierName??'unknown');
          const current=priceMap.get(productId)??new Map();
          const prior=current.get(supplierId);
          if(!prior||date>prior.date) current.set(supplierId,{name:String(invoice.supplierName??'Unnamed supplier'),unitCost,date});
          priceMap.set(productId,current);
        });
      });
      const supplierPriceComparisons:SupplierPriceComparison[]=[];
      priceMap.forEach((supplierPrices,productId)=>{
        const values=[...supplierPrices.values()];
        if(values.length<2) return;
        const product=products.find((item:any)=>item.id===productId);
        const costs=values.map(v=>v.unitCost);
        supplierPriceComparisons.push({productId,productName:String(product?.name??values[0].name),suppliers:values.sort((a,b)=>a.unitCost-b.unitCost),lowest:Math.min(...costs),highest:Math.max(...costs)});
      });
      supplierPriceComparisons.sort((a,b)=>(b.highest-b.lowest)-(a.highest-a.lowest));
      const supplierAnalysisSampled=purchases.length>=200||purchaseOrders.length>=200;
      const attendance=(data.attendance?.docs??[]).map((d:any)=>d.data()).filter((v:any)=>v.recordType==='attendance'&&String(v.date??'')===today);
      const shifts=(data.shifts?.docs??[]).filter((d:any)=>d.id!=='active-control').map((d:any)=>d.data());
      const expenses=(data.expenses?.docs??[]).map((d:any)=>d.data());
      const pendingShiftReview=shifts.filter((v:any)=>v.status==='pending_review').length;
      const missingExpenseReceipts=expenses.filter((v:any)=>['awaiting_document','legacy_unreviewed'].includes(String(v.reviewStatus??'legacy_unreviewed'))).length;
      const pendingExpenseReview=expenses.filter((v:any)=>v.reviewStatus==='pending_review').length;
      const financeSampled=shifts.length>=100||expenses.length>=100;
      const dispatchSampled=dispatch.length>=200;
      const lowStockSampled=products.length>=500||batches.length>=500;
      const supplierSampled=purchases.length>=200;
      const alerts:ActionAlert[]=[];
      if(lowStock>0) alerts.push({id:'low-stock',severity:'critical',title:`${lowStock} low-stock product${lowStock===1?'':'s'}`,detail:lowStockSampled?'Review inventory; the loaded sample may be incomplete.':'Products are at or below configured reorder levels.',action:'inventory',actionLabel:'Review stock'});
      if(openDispatch>0) alerts.push({id:'dispatch',severity:'warning',title:`${openDispatch} open dispatch record${openDispatch===1?'':'s'}`,detail:dispatchSampled?'Latest 200 records only; check the full dispatch queue.':'Orders remain outside delivered, completed, cancelled or returned status.',action:'fulfilment',actionLabel:'Open dispatch'});
      if(supplierDue>0) alerts.push({id:'supplier-due',severity:'warning',title:`${money(supplierDue)} supplier balance`,detail:supplierSampled?'Outstanding balance from latest 200 purchase invoices only.':'Purchase invoices with a positive recorded balance.',action:'purchases',actionLabel:'Review suppliers'});
      if(canViewBooks&&pendingShiftReview>0) alerts.push({id:'cash-shifts',severity:'critical',title:`${pendingShiftReview} cashier shift${pendingShiftReview===1?'':'s'} awaiting review`,detail:'Closed cash drawers need manager or Accounts reconciliation before handover.',action:'books',actionLabel:'Review cash shifts'});
      if(canViewBooks&&missingExpenseReceipts>0) alerts.push({id:'expense-receipts',severity:'warning',title:`${missingExpenseReceipts} expense${missingExpenseReceipts===1?'':'s'} missing receipts`,detail:'Supporting documents are missing or the expense is marked as legacy-unreviewed.',action:'expenses',actionLabel:'Review expenses'});
      if(canViewBooks&&pendingExpenseReview>0) alerts.push({id:'expense-review',severity:'info',title:`${pendingExpenseReview} expense${pendingExpenseReview===1?'':'s'} pending approval`,detail:'Supporting documents are attached and the expenses await reviewer action.',action:'expenses',actionLabel:'Review expenses'});
      opsSnapshot={stockAgeBuckets,stockAgeSampled,expiryRiskBatches,expiredBatchCount,expiryRiskValue,expiryRiskQty,supplierPerformance,supplierPriceComparisons,supplierAnalysisSampled,openPurchaseLines,openPurchaseOrderCount:purchaseOrders.filter((po:any)=>['issued','partially_received'].includes(String(po.status??'').toLowerCase())).length,purchasePlan,purchasePlanSampled,productInsights,productInsightsSampled,salesTrend,salesChannels,salesSampled:(data.sales?.size??0)>=200,salesCount:todaySales.length,salesValue:todaySales.reduce((sum:number,v:any)=>sum+Number(v.total??v.subtotal??0),0),openDispatch,dispatchSampled,lowStock,lowStockSampled,supplierDue,supplierInvoices:purchases.filter((v:any)=>Number(v.netBalanceDue??v.balanceDue??0)>0).length,supplierSampled,attendanceMarked:attendance.length,attendanceSampled:(data.attendance?.size??0)>=500,pendingShiftReview,missingExpenseReceipts,pendingExpenseReview,financeSampled,alerts,loadedAt:new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})};
    } catch(error) { opsError=error instanceof Error?error.message:'Unable to load the operational snapshot. Check module permissions and Firestore access.'; }
    finally { opsLoading=false; }
  }

  function go(key: HomeAction) { onNavigate?.(key); }
</script>

<div class="workspace-dashboard">
  <div class="dashboard-heading">
    <div>
      <span class="eyebrow">WORKSPACE</span>
      <h1>Dashboard</h1>
      <p>Your daily operations, in one place.</p>
    </div>
    <button class="all-modules-button" onclick={() => go('menu')}>
      <span aria-hidden="true">☷</span> All modules
    </button>
  </div>

  <section class="shift-section" aria-label="Cashier shift management">
    <div class="section-heading">
      <div><h2>Cash control</h2><p>Manage the active drawer and shift reconciliation.</p></div>
    </div>
    <CashierShiftPanel />
  </section>

  <section class="module-section" aria-labelledby="quick-actions-title">
    <div class="section-heading">
      <div><h2 id="quick-actions-title">Quick actions</h2><p>Start the tasks you use most often.</p></div>
    </div>
    <div class="module-grid quick-grid">
      <button class="module-card module-card-primary" onclick={() => go('pos')}>
        <span class="module-icon">＋</span><span class="module-copy"><b>New sale</b><small>Open point of sale</small></span><span class="module-arrow">↗</span>
      </button>
      {#if canViewWhatsApp}
        <button class="module-card module-card-whatsapp" onclick={() => go('whatsappInbox')}>
          <span class="module-icon">◉</span><span class="module-copy"><b>WhatsApp Inbox</b><small>Open customer messages</small></span><span class="module-arrow">↗</span>
        </button>
      {/if}
      {#if canViewSales}
        <button class="module-card" onclick={() => go('sales')}><span class="module-icon">▤</span><span class="module-copy"><b>Sales register</b><small>Invoices and transactions</small></span><span class="module-arrow">↗</span></button>
      {/if}
      <button class="module-card" onclick={() => go('customers')}><span class="module-icon">♙</span><span class="module-copy"><b>Customers</b><small>Customer directory</small></span><span class="module-arrow">↗</span></button>
    </div>
  </section>

  <section class="module-section" aria-labelledby="sales-title">
    <div class="section-heading"><div><h2 id="sales-title">Sales & customers</h2><p>Customer records, balances and lead management.</p></div></div>
    <div class="module-grid">
      <button class="module-card" onclick={() => go('customers')}><span class="module-icon">♙</span><span class="module-copy"><b>Customers</b><small>Customer directory</small></span><span class="module-arrow">↗</span></button>
      {#if canViewCustomerLedger}<button class="module-card" onclick={() => go('customerLedger')}><span class="module-icon">▧</span><span class="module-copy"><b>Customer ledger</b><small>Receivables and account history</small></span><span class="module-arrow">↗</span></button>{/if}
      {#if canViewCrm}<button class="module-card" onclick={() => go('crm')}><span class="module-icon">◎</span><span class="module-copy"><b>CRM & leads</b><small>Enquiries and follow-ups</small></span><span class="module-arrow">↗</span></button>{/if}
    </div>
  </section>

  <section class="module-section" aria-labelledby="inventory-title">
    <div class="section-heading"><div><h2 id="inventory-title">Inventory & supply</h2><p>Stock, products, purchasing and supplier accounts.</p></div></div>
    <div class="module-grid">
      {#if canViewInventory}<button class="module-card" onclick={() => go('inventory')}><span class="module-icon">◇</span><span class="module-copy"><b>Inventory</b><small>Stock levels and batches</small></span><span class="module-arrow">↗</span></button>{/if}
      <button class="module-card" onclick={() => go('products')}><span class="module-icon">▦</span><span class="module-copy"><b>Product master</b><small>Products and pricing</small></span><span class="module-arrow">↗</span></button>
      {#if canViewPurchases}<button class="module-card" onclick={() => go('purchases')}><span class="module-icon">🛒</span><span class="module-copy"><b>Purchases</b><small>Purchase invoices and orders</small></span><span class="module-arrow">↗</span></button>
      <button class="module-card" onclick={() => go('supplierLedger')}><span class="module-icon">₹</span><span class="module-copy"><b>Supplier ledger</b><small>Payables and supplier history</small></span><span class="module-arrow">↗</span></button>{/if}
    </div>
  </section>

  <section class="module-section" aria-labelledby="operations-title">
    <div class="section-heading"><div><h2 id="operations-title">Operations & finance</h2><p>Dispatch, reporting, people and financial controls.</p></div></div>
    <div class="module-grid">
      {#if canViewDispatch}<button class="module-card" onclick={() => go('fulfilment')}><span class="module-icon">⇢</span><span class="module-copy"><b>Dispatch</b><small>Orders and shipment tracking</small></span><span class="module-arrow">↗</span></button>{/if}
      {#if canViewReports}<button class="module-card" onclick={() => go('reports')}><span class="module-icon">▥</span><span class="module-copy"><b>Reports</b><small>Business performance</small></span><span class="module-arrow">↗</span></button>{/if}
      {#if canViewHr}<button class="module-card" onclick={() => go('hr')}><span class="module-icon">◷</span><span class="module-copy"><b>HR & attendance</b><small>Staff and attendance</small></span><span class="module-arrow">↗</span></button>{/if}
      {#if canViewBooks}<button class="module-card" onclick={() => go('books')}><span class="module-icon">▣</span><span class="module-copy"><b>Books</b><small>Cash and accounting</small></span><span class="module-arrow">↗</span></button>
      <button class="module-card" onclick={() => go('expenses')}><span class="module-icon">↗</span><span class="module-copy"><b>Expenses</b><small>Business expense records</small></span><span class="module-arrow">↗</span></button>{/if}
    </div>
  </section>

  <p class="dashboard-footer-note">Your access determines which modules are shown. Select a module to open its workspace.</p>
</div>

<style>
  .workspace-dashboard{width:100%;max-width:1120px;min-height:calc(100dvh - 110px);margin:0 auto;padding:22px 24px 36px;color:var(--text,#26372c)}
  .dashboard-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin:0 0 24px;padding:0 0 18px;border-bottom:1px solid var(--line,#e4eae4)}
  .eyebrow{font-size:10px;letter-spacing:.14em;font-weight:850;color:#6d8874}
  .dashboard-heading h1{margin:5px 0 4px;font-size:26px;line-height:1.15;font-weight:780;letter-spacing:-.035em}
  .dashboard-heading p,.section-heading p{margin:0;color:var(--muted,#7c8a80);font-size:12px}
  .all-modules-button{display:inline-flex;align-items:center;gap:8px;padding:10px 14px;border:1px solid var(--line,#dfe7df);border-radius:11px;background:var(--surface,#fff);color:var(--text,#314438);font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap}
  .all-modules-button:hover,.module-card:hover{border-color:#a9c0ad;background:#f7faf7;box-shadow:0 5px 16px rgba(33,68,45,.06);transform:translateY(-1px)}
  .shift-section,.module-section{margin:0 0 24px;min-width:0}
  .shift-section :global(*){box-sizing:border-box}
  .shift-section :global(input),.shift-section :global(select),.shift-section :global(button){max-width:100%}
  .section-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px}
  .section-heading h2{margin:0 0 3px;font-size:15px;line-height:1.25;font-weight:760;letter-spacing:-.015em}
  .section-heading p{font-size:11px}
  .module-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
  .quick-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
  .module-card{display:flex;align-items:center;gap:12px;min-width:0;min-height:76px;padding:14px;border:1px solid var(--line,#e2e9e1);border-radius:13px;background:var(--surface,#fff);color:var(--text,#314438);text-align:left;cursor:pointer;transition:background .16s ease,border-color .16s ease,box-shadow .16s ease,transform .16s ease}
  .module-card-primary{border-color:#c8d9cb;background:#f3f8f3}.module-card-whatsapp{border-color:#cfe2d2;background:#f1f8f1}.module-card-whatsapp .module-icon{background:#dff0e1;color:#246b3c}
  .module-icon{display:grid;place-items:center;flex:0 0 38px;width:38px;height:38px;border-radius:11px;background:#eaf2ea;color:#315d45;font-size:21px;font-weight:800}
  .module-card-primary .module-icon{background:#315d45;color:white}
  .module-copy{display:grid;gap:4px;min-width:0}
  .module-copy b{font-size:12px;line-height:1.2;font-weight:760}
  .module-copy small{font-size:10px;line-height:1.3;color:var(--muted,#829087)}
  .module-arrow{margin-left:auto;color:#93a398;font-size:15px;flex:0 0 auto}
  .dashboard-footer-note{margin:4px 0 0;padding-top:14px;border-top:1px solid var(--line,#e8ede8);color:var(--muted,#87948a);font-size:10px;text-align:center}
  @media(min-width:1200px){.workspace-dashboard{padding-left:30px;padding-right:30px}.module-grid{gap:12px}.module-card{min-height:82px;padding:16px}}
  @media(max-width:760px){.workspace-dashboard{padding:16px 14px 28px}.dashboard-heading{align-items:center;margin-bottom:20px}.dashboard-heading h1{font-size:23px}.module-grid,.quick-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.module-card{min-height:70px;padding:11px;gap:9px}.module-icon{flex-basis:34px;width:34px;height:34px;font-size:18px}.module-copy b{font-size:11px}.module-copy small{font-size:9px}}
  @media(max-width:390px){.workspace-dashboard{padding-left:10px;padding-right:10px}.dashboard-heading{align-items:flex-start}.all-modules-button{padding:8px 10px;font-size:10px}.module-grid,.quick-grid{gap:7px}.module-card{padding:9px}.module-copy small{display:none}}
</style>
