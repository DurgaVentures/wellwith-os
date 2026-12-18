<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import {
    addDoc, collection, doc, getDoc, getDocs, query, where, runTransaction, serverTimestamp, writeBatch, updateDoc
  } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { isValidStockMovementQuantity } from './stockMovementValidation.mjs';
  import { buildSalesIntelligence } from './salesIntelligence.mjs';

  type Product = { id: string; sku: string; name: string; unit: string; purchaseCost: number; reorderLevel: number; batchTracking: boolean; expiryTracking: boolean; status: string };
  type SupplierOption = { id: string; name: string; supplierCode: string; status: string };
  type Movement = { id: string; type: string; batchId:string; productId:string; productName: string; sku: string; batchNo: string; quantity: number; movementDate: string; referenceNo: string; sourceType:string; sourceId:string; sourceDocumentNo:string; note: string; createdBy: string };
  type Batch = {
    id: string; productId: string; productName: string; sku: string; batchNo: string;
    mfgDate: string; expiryDate: string; receivedDate: string; supplier: string;
    referenceNo: string; quantityReceived: number; remainingQty: number; unitCost: number;
    status: string; warehouseId?:string; warehouseType?:string; warehouseName?:string; exhibitionId?:string; exhibitionName?:string;
    purchaseInvoiceId?:string; purchaseNo?:string; supplierInvoiceNo?:string; goodsReceiptId?:string; receiptNo?:string;
  };

  let products = $state<Product[]>([]);
  let suppliers = $state<SupplierOption[]>([]);
  let batches = $state<Batch[]>([]);
  let movements = $state<Movement[]>([]);
  let intelligenceSales = $state<IntelligenceSale[]>([]);
  let intelligencePurchases = $state<IntelligencePurchase[]>([]);
  let intelligenceLoaded = $state(false);
  let intelligenceLoading = $state(false);
  let intelligenceError = $state('');
  type IntelligenceSaleItem = { productId?:string; quantity?:number; stockQuantity?:number; saleUnit?:string; piecesPerPack?:number; isFree?:boolean; lineType?:string };
  type IntelligenceSale = { id:string; invoiceNo:string; saleDate:string; status:string; items:IntelligenceSaleItem[] };
  type IntelligencePurchaseItem = { productId?:string; unitCost?:number; quantity?:number };
  type IntelligencePurchase = { id:string; invoiceDate:string; supplierId:string; supplierName:string; status:string; items:IntelligencePurchaseItem[] };
  type PosStockProjection = { id:string; productId:string; batchNo:string; remainingQty:number; status:string };
  let posStockProjection = $state<PosStockProjection[]>([]);
  type RtoOrder = { id:string; saleId:string; invoiceNo:string; recipientName:string; rtoReason:string; rtoStatus:string; rtoReceivedCondition:string; rtoStockDisposition:string };
  type RtoAllocation = { movement:Movement; batch:Batch|null; remaining:number };
  let rtoOrders = $state<RtoOrder[]>([]);
  let selectedRto = $state<RtoOrder|null>(null);
  let selectedRtoAllocations = $state<RtoAllocation[]>([]);
  let rtoDraft = $state({movementId:'',quantity:1,disposition:'quarantine',receivedDate:new Date().toISOString().slice(0,10),remarks:''});
  let rtoSaving = $state(false);
  let warehouseTransferSaving = $state(false);
  let warehouseTransferResult = $state('');
  let stockTransferSaving = $state(false);
  let showStockTransfer = $state(false);
  let stockTransferForm = $state({batchId:'',destination:'exhibition',exhibitionId:'',quantity:'',movementDate:new Date().toISOString().slice(0,10),note:''});
  type ExhibitionOption = {id:string;eventName:string;venue:string;city:string;startDate:string;endDate:string;status:string;stockReconciliation?:Record<string,unknown>};
  let exhibitionOptions = $state<ExhibitionOption[]>([]);

  let currentRole = $state('');
  const canReconcileRto = $derived(['super_admin','owner','manager','inventory_manager'].includes(currentRole));
  let loading = $state(true);
  let saving = $state(false);
  let authorized = $state(false);
  let isTelecaller = $state(false);
  let isDispatch = $state(false);
  const isReadOnlyStockViewer = $derived(isTelecaller || isDispatch);
  let error = $state('');
  let notice = $state('');
  let search = $state('');
  let statusFilter = $state('all');
  let activeInventoryPanel = $state('');
  let warehouseFilter = $state('store');
  let warehouseSearch = $state('');
  let exhibitionStockFilter = $state('all');
  let showMovementHistory = $state(false);
  let showStockHealth = $state(false);
  let showReorderPlanner = $state(false);
  let showStockCount = $state(false);
  let stockCountRows = $state<{batchId:string;productId:string;productName:string;sku:string;batchNo:string;expectedQty:number;countedQty:string}[]>([]);
  let stockCountSessionId = $state('');
  let stockCountSessionStatus = $state('');
  let stockCountRemarks = $state('');
  let stockCountSaving = $state(false);
  let pendingStockCounts = $state<{id:string;countDate:string;createdBy:string;remarks:string;lines:any[]}[]>([]);
  const canApproveStockCount = $derived(['super_admin','owner','manager'].includes(currentRole));
  const stockCountedLines = $derived(stockCountRows.filter(r => r.countedQty.trim() !== '').length);
  const stockCountIncompleteLines = $derived(Math.max(0, stockCountRows.length - stockCountedLines));
  const stockCountNetVariance = $derived(stockCountRows.reduce((sum,r) => sum + (r.countedQty.trim() === '' ? 0 : Number(r.countedQty) - r.expectedQty), 0));
  const stockCountAbsoluteVariance = $derived(stockCountRows.reduce((sum,r) => sum + (r.countedQty.trim() === '' ? 0 : Math.abs(Number(r.countedQty) - r.expectedQty)), 0));
  const stockCountProgress = $derived(stockCountRows.length ? Math.round(stockCountedLines / stockCountRows.length * 100) : 0);
  let reorderSearch = $state('');
  let stockHealthFilter = $state('all');
  let movementView = $state<'timeline'|'table'>('timeline');
  let movementSearch = $state('');
  let movementTypeFilter = $state('all');
  let showReceive = $state(false);
  let showIssue = $state(false);
  let issuing = $state(false);
  let issueForm = $state({ productId: '', quantity: 1, movementDate: new Date().toISOString().slice(0, 10), channel: 'store', referenceNo: '', note: '' });
  let form = $state({
    productId: '', batchNo: '', mfgDate: '', expiryDate: '',
    receivedDate: new Date().toISOString().slice(0, 10), supplier: '', supplierId: '',
    referenceNo: '', quantity: 1, unitCost: 0
  });

  const today = new Date().toISOString().slice(0, 10);
  const nearExpiryDate = new Date();
  nearExpiryDate.setDate(nearExpiryDate.getDate() + 90);
  const nearExpiryLimit = nearExpiryDate.toISOString().slice(0, 10);
  const selectedProduct = $derived(products.find(p => p.id === form.productId));
  const totalUnits = $derived(batches.reduce((sum, b) => sum + (batchStatus(b) === 'depleted' || batchStatus(b) === 'expired' ? 0 : Math.max(0, b.remainingQty)), 0));
  function warehouseKey(batch:Batch) {
    const raw=String(batch.warehouseType||batch.warehouseId||'').toLowerCase().replace(/[^a-z]/g,'');
    if(raw.includes('exhibition')) return 'exhibition';
    if(raw.includes('online')||raw.includes('ecommerce')||raw.includes('ecom')) return 'online';
    if(raw==='store'||raw.includes('storewarehouse')||raw==='physicalstore') return 'store';
    return 'unassigned';
  }
  const exhibitionWarehouseEvents = $derived([...new Map(batches.filter(b=>warehouseKey(b)==='exhibition'&&b.exhibitionId).map(b=>[String(b.exhibitionId),{id:String(b.exhibitionId),name:String(b.exhibitionName??b.exhibitionId)}])).values()].sort((a,b)=>a.name.localeCompare(b.name)));
  const warehouseBatchRows = $derived(batches.filter(b=>warehouseKey(b)===warehouseFilter && b.remainingQty>0 && (warehouseFilter!=='exhibition'||exhibitionStockFilter==='all'||String(b.exhibitionId??'')===exhibitionStockFilter))
    .filter(b=>{const q=warehouseSearch.trim().toLowerCase();return !q||[b.productName,b.sku,b.batchNo,b.supplier].some(v=>v.toLowerCase().includes(q));})
    .sort((a,b)=>a.productName.localeCompare(b.productName)||(a.expiryDate||'9999').localeCompare(b.expiryDate||'9999')));
  const warehouseTotals = $derived.by(()=>{
    const keys=['store','exhibition','online','unassigned'] as const;
    const result:Record<string,{units:number;value:number;batches:number;expiredUnits:number}>={};
    for(const key of keys){
      const rows=batches.filter(b=>warehouseKey(b)===key&&b.remainingQty>0&&(key!=='exhibition'||exhibitionStockFilter==='all'||String(b.exhibitionId??'')===exhibitionStockFilter));
      result[key]={units:rows.reduce((n,b)=>n+(batchStatus(b)==='expired'?0:Math.max(0,b.remainingQty)),0),value:rows.reduce((n,b)=>n+Math.max(0,b.remainingQty)*Math.max(0,b.unitCost),0),batches:rows.length,expiredUnits:rows.filter(b=>batchStatus(b)==='expired').reduce((n,b)=>n+b.remainingQty,0)};
    }
    return result;
  });
  const warehouseComparisonRows = $derived(products.map(p=>{
    const rows=batches.filter(b=>b.productId===p.id&&b.remainingQty>0);
    const qty=(key:string)=>rows.filter(b=>warehouseKey(b)===key&&batchStatus(b)!=='expired').reduce((n,b)=>n+Math.max(0,b.remainingQty),0);
    return {id:p.id,name:p.name,sku:p.sku,unit:p.unit,store:qty('store'),exhibition:qty('exhibition'),online:qty('online'),unassigned:qty('unassigned'),total:qty('store')+qty('exhibition')+qty('online')+qty('unassigned')};
  }).filter(p=>p.total>0).sort((a,b)=>a.name.localeCompare(b.name)));
  const projectionDriftRows = $derived(batches.flatMap(b => { const p=posStockProjection.find(x=>x.id===b.id); if(!p)return [{batch:b,reasons:['missing POS projection']}]; const reasons:string[]=[]; if(p.productId!==b.productId)reasons.push('product link'); if(p.batchNo!==b.batchNo)reasons.push('batch number'); if(p.remainingQty!==b.remainingQty)reasons.push(`quantity ${p.remainingQty} vs ${b.remainingQty}`); if(p.status!==b.status && !(b.remainingQty<=0 && p.status==='depleted'))reasons.push(`status ${p.status} vs ${b.status}`); return reasons.length?[{batch:b,reasons}]:[]; }));
  const orphanPosProjectionRows = $derived(posStockProjection.filter(p=>!batches.some(b=>b.id===p.id)));
  const movementIntegrityRows = $derived(movements.flatMap(m => { const b=batches.find(x=>x.id===m.batchId); const reasons:string[]=[]; if(!m.batchId)reasons.push('missing batch link'); else if(!b)reasons.push('batch not found'); else if(m.productId && m.productId!==b.productId)reasons.push('product/batch mismatch'); if(!isValidStockMovementQuantity(m.quantity))reasons.push('invalid quantity'); return reasons.length?[{movement:m,reasons}]:[]; }));
  const stockValue = $derived(batches.reduce((sum, b) => sum + Math.max(0, b.remainingQty) * b.unitCost, 0));
  const lowStock = $derived(products.filter(p => p.status === 'active' && p.reorderLevel > 0 &&
    batches.filter(b => b.productId === p.id && b.status !== 'expired').reduce((s,b) => s + Math.max(0,b.remainingQty),0) <= p.reorderLevel).length);
  function availableForReorder(productId: string) {
    return batches.filter(b => b.productId === productId && b.status !== 'expired' && (!b.expiryDate || b.expiryDate >= today))
      .reduce((sum,b) => sum + Math.max(0,b.remainingQty),0);
  }
  const reorderRows = $derived(products.filter(p => p.status === 'active' && p.reorderLevel > 0)
    .map(p => { const available = availableForReorder(p.id); return { ...p, available, topUpToThreshold: Math.max(0,p.reorderLevel-available) }; })
    .filter(p => p.available <= p.reorderLevel && p.topUpToThreshold > 0)
    .filter(p => { const term = reorderSearch.trim().toLowerCase(); return !term || [p.name,p.sku].some(v => v.toLowerCase().includes(term)); })
    .sort((a,b) => (a.available/a.reorderLevel) - (b.available/b.reorderLevel)));
  const reorderProductCount = $derived(reorderRows.length);
  const reorderTopUpUnits = $derived(reorderRows.reduce((sum,p) => sum + p.topUpToThreshold,0));
  const nearExpiry = $derived(batches.filter(b => b.remainingQty > 0 && b.expiryDate && b.expiryDate >= today && b.expiryDate <= nearExpiryLimit).length);
  const expired = $derived(batches.filter(b => b.remainingQty > 0 && b.expiryDate && b.expiryDate < today).length);
  const filteredMovements = $derived(movements.filter(m => {
    const term = movementSearch.trim().toLowerCase();
    const matchesTerm = !term || [m.productName,m.sku,m.batchNo,m.referenceNo,m.note,m.createdBy].some(v => v.toLowerCase().includes(term));
    return matchesTerm && (movementTypeFilter === 'all' || m.type === movementTypeFilter);
  }).slice(0, 250));
  function dateBeforeDays(days:number) {
    const date=new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate()-days);
    return date.toISOString().slice(0,10);
  }
  function daysSince(dateValue: string) {
    if (!dateValue) return null;
    const parsed = new Date(`${dateValue}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return null;
    return Math.floor((new Date(`${today}T00:00:00`).getTime() - parsed.getTime()) / 86400000);
  }
  function expiryWindow(b: Batch) {
    if (b.remainingQty <= 0) return 'depleted';
    if (!b.expiryDate) return 'no expiry';
    const days = Math.ceil((new Date(`${b.expiryDate}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000);
    if (days < 0) return 'expired';
    if (days <= 30) return '0–30 days';
    if (days <= 60) return '31–60 days';
    if (days <= 90) return '61–90 days';
    return 'over 90 days';
  }
  function stockAge(b: Batch) {
    const days = daysSince(b.receivedDate);
    if (days === null) return 'unknown';
    if (days <= 30) return '0–30 days';
    if (days <= 60) return '31–60 days';
    if (days <= 90) return '61–90 days';
    return 'over 90 days';
  }
  const stockHealthRows = $derived(batches.filter(b => b.remainingQty > 0).map(b => ({
    ...b, expiryGroup: expiryWindow(b), ageGroup: stockAge(b),
    daysToExpiry: b.expiryDate ? Math.ceil((new Date(`${b.expiryDate}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000) : null,
    ageDays: daysSince(b.receivedDate)
  })).filter(b => stockHealthFilter === 'all' || b.expiryGroup === stockHealthFilter || b.ageGroup === stockHealthFilter)
    .sort((a,b) => (a.daysToExpiry ?? 999999) - (b.daysToExpiry ?? 999999)));
  const expiredStockUnits = $derived(batches.filter(b => b.remainingQty > 0 && b.expiryDate && b.expiryDate < today).reduce((sum,b) => sum + b.remainingQty,0));
  const expiring30Units = $derived(batches.filter(b => b.remainingQty > 0 && b.expiryDate && b.expiryDate >= today && b.expiryDate <= new Date(Date.now()+30*86400000).toISOString().slice(0,10)).reduce((sum,b) => sum + b.remainingQty,0));
  const aged90Units = $derived(batches.filter(b => b.remainingQty > 0 && (daysSince(b.receivedDate) ?? -1) > 90).reduce((sum,b) => sum + b.remainingQty,0));
  const salesIntelligence = $derived.by(() => buildSalesIntelligence(intelligenceSales, movements, dateBeforeDays(89), today));
  const salesDemandByProduct = $derived(salesIntelligence.byProduct);
  const salesVelocityRows = $derived.by(() => products.map(product => {
    const totals = salesDemandByProduct.get(product.id) ?? {gross7:0,gross30:0,gross90:0,paidGross90:0,freeGross90:0,returned7:0,returned30:0,returned90:0,net7:0,net30:0,net90:0,lastSaleDate:'',daily:[]};
    const dailyVelocity = totals.net90/90;
    const available = availableForReorder(product.id);
    const targetStock = Math.max(Math.max(0,product.reorderLevel),dailyVelocity*30);
    return {...product,sold7:totals.net7,sold30:totals.net30,sold90:totals.net90,free90:totals.freeGross90,returned90:totals.returned90,dailyVelocity,available,daysCover:dailyVelocity>0?available/dailyVelocity:null,recommendedQty:Math.max(0,Math.ceil(targetStock-available)),lastSaleDate:totals.lastSaleDate,daily:totals.daily};
  }).filter(row=>row.sold90>0||row.free90>0||row.returned90>0||(row.reorderLevel>0&&row.available<=row.reorderLevel))
    .sort((a,b)=>(a.daysCover??999999)-(b.daysCover??999999)||b.sold90-a.sold90).slice(0,100));
  const dailySalesRows = $derived(salesIntelligence.dailyRows);
  const unlinkedReturnMovements = $derived(salesIntelligence.unlinkedReturnMovements);
  const deadStockRows = $derived.by(() => products.map(product => {
    const totals = salesDemandByProduct.get(product.id) ?? {gross30:0,gross90:0,returned30:0,returned90:0,lastSaleDate:''};
    const agedBatches = batches.filter(batch => batch.productId===product.id && batch.remainingQty>0 && (daysSince(batch.receivedDate) ?? -1)>90);
    const agedUnits = agedBatches.reduce((sum,batch)=>sum+batch.remainingQty,0);
    const agedValue = agedBatches.reduce((sum,batch)=>sum+batch.remainingQty*batch.unitCost,0);
    return {id:product.id,name:product.name,sku:product.sku,unit:product.unit,agedUnits,agedValue,lastSaleDate:totals.lastSaleDate};
  }).filter(row => row.agedUnits>0 && (salesDemandByProduct.get(row.id)?.paidGross90 ?? 0)===0)
    .sort((a,b)=>b.agedValue-a.agedValue));
  const purchaseCostTrendRows = $derived.by(() => {
    const cutoff = dateBeforeDays(365);
    const grouped = new Map<string,Batch[]>();
    for (const batch of batches) {
      if (!batch.productId || !batch.receivedDate || batch.receivedDate<cutoff || !(batch.unitCost>0)) continue;
      const rows=grouped.get(batch.productId) ?? [];
      rows.push(batch); grouped.set(batch.productId,rows);
    }
    return products.flatMap(product => {
      const rows=(grouped.get(product.id) ?? []).sort((a,b)=>b.receivedDate.localeCompare(a.receivedDate));
      if (rows.length<2) return [];
      const latest=rows[0], previous=rows[1];
      const change=latest.unitCost-previous.unitCost;
      return [{id:product.id,name:product.name,sku:product.sku,latestCost:latest.unitCost,previousCost:previous.unitCost,change,changePct:previous.unitCost>0?change/previous.unitCost*100:0,latestDate:latest.receivedDate,latestSupplier:latest.supplier||'Not recorded',latestBatch:latest.batchNo,previousDate:previous.receivedDate}];
    }).sort((a,b)=>Math.abs(b.changePct)-Math.abs(a.changePct));
  });
  const supplierPriceComparisonRows = $derived.by(() => {
    const cutoff=dateBeforeDays(365);
    const grouped=new Map<string,Map<string,{supplierId:string;supplierName:string;unitCost:number;invoiceDate:string;invoiceNo:string}>>();
    for (const invoice of intelligencePurchases) {
      if (invoice.status!=='active' || !invoice.invoiceDate || invoice.invoiceDate<cutoff) continue;
      for (const item of invoice.items ?? []) {
        const productId=String(item.productId??'');
        const unitCost=Number(item.unitCost??0);
        const supplierId=String(invoice.supplierId||invoice.supplierName||'');
        if(!productId||!supplierId||!Number.isFinite(unitCost)||unitCost<=0) continue;
        const suppliersForProduct=grouped.get(productId)??new Map();
        const existing=suppliersForProduct.get(supplierId);
        if(!existing||invoice.invoiceDate>existing.invoiceDate) suppliersForProduct.set(supplierId,{supplierId,supplierName:invoice.supplierName||'Supplier',unitCost,invoiceDate:invoice.invoiceDate,invoiceNo:invoice.id});
        grouped.set(productId,suppliersForProduct);
      }
    }
    return products.flatMap(product=>{
      const entries=[...(grouped.get(product.id)?.values()??[])].sort((a,b)=>a.unitCost-b.unitCost);
      if(entries.length<2) return [];
      const low=entries[0], high=entries[entries.length-1];
      return [{id:product.id,name:product.name,sku:product.sku,low,high,supplierCount:entries.length,spread:high.unitCost-low.unitCost,spreadPct:low.unitCost>0?(high.unitCost-low.unitCost)/low.unitCost*100:0,entries}];
    }).sort((a,b)=>b.spreadPct-a.spreadPct);
  });
  const intelligenceMoney=(value:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(Number.isFinite(value)?value:0);
  const deadStockValue=$derived(deadStockRows.reduce((sum,row)=>sum+row.agedValue,0));
  const velocityProductsAtRisk=$derived(salesVelocityRows.filter(row=>row.daysCover!==null&&row.daysCover<=14).length);

  const filtered = $derived(batches.filter(b => {
    const term = search.trim().toLowerCase();
    const matches = !term || [b.productName,b.sku,b.batchNo,b.supplier,b.referenceNo].some(v => v.toLowerCase().includes(term));
    const status = batchStatus(b);
    return matches && (statusFilter === 'all' || status === statusFilter);
  }));

  function batchStatus(b: Batch) {
    if (b.remainingQty <= 0) return 'depleted';
    if (b.expiryDate && b.expiryDate < today) return 'expired';
    if (b.expiryDate && b.expiryDate <= nearExpiryLimit) return 'near expiry';
    return 'available';
  }

  async function loadData() {
    error = '';
    if (!db || !auth?.currentUser) {
      authorized = false; loading = false;
      error = 'Sign in with an active account assigned to Inventory access.';
      return;
    }
    loading = true;
    try {
      const profile = await getDoc(doc(db!, 'users', auth.currentUser.uid));
      if (!profile.exists() || !canAccessModule(profile.data().role, 'inventory') || profile.data().status !== 'active') {
        authorized = false;
        isTelecaller = false;
        isDispatch = false;
        currentRole = '';
        throw new Error('Your assigned role does not have access to Inventory.');
      }
      isTelecaller = profile.data().role === 'telecaller';
      isDispatch = profile.data().role === 'dispatch';
      currentRole = String(profile.data().role ?? '');
      authorized = true;
      if (['super_admin','owner','manager'].includes(currentRole)) {
        const countSnap = await getDocs(query(collection(db!, 'inventoryCounts'), where('status', '==', 'submitted')));
        pendingStockCounts = countSnap.docs.map(d => ({id:d.id,countDate:String(d.data().countDate??''),createdBy:String(d.data().createdBy??''),remarks:String(d.data().remarks??''),lines:Array.isArray(d.data().lines)?d.data().lines:[]}));
      } else pendingStockCounts = [];
      const productSnap = await getDocs(collection(db!, 'products'));
      products = productSnap.docs.map(d => {
        const v = d.data();
        return {
          id: d.id, sku: String(v.sku ?? ''), name: String(v.name ?? ''),
          unit: String(v.unit ?? 'pcs'), purchaseCost: Number(v.purchaseCost ?? 0),
          reorderLevel: Number(v.reorderLevel ?? 0), batchTracking: v.batchTracking !== false,
          expiryTracking: v.expiryTracking === true, status: String(v.status ?? 'active')
        };
      }).filter(p => p.status === 'active').sort((a,b) => a.name.localeCompare(b.name));

      if (isReadOnlyStockViewer) {
        // Telecallers see only the POS-safe stock projection: quantity, batch and expiry.
        // No supplier, purchase-cost, movement-history or stock-adjustment data is fetched.
        const posStockSnap = await getDocs(collection(db!, 'posStockBatches'));
        batches = posStockSnap.docs.map(d => {
          const v = d.data();
          return {
            id: d.id, productId: String(v.productId ?? ''), productName: String(v.productName ?? ''),
            sku: String(v.sku ?? ''), batchNo: String(v.batchNo ?? ''), mfgDate: '',
            expiryDate: String(v.expiryDate ?? ''), receivedDate: String(v.receivedDate ?? ''),
            supplier: '', referenceNo: '', quantityReceived: 0, remainingQty: Number(v.remainingQty ?? 0),
            unitCost: 0, status: String(v.status ?? 'active')
          };
        }).sort((a,b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));
        suppliers = [];
        movements = [];
        posStockProjection = [];
      } else {
        const [batchSnap, movementSnap, supplierSnap] = await Promise.all([
          getDocs(collection(db!, 'inventoryBatches')),
          getDocs(collection(db!, 'inventoryMovements')),
          getDocs(collection(db!, 'suppliers'))
        ]);
        suppliers = supplierSnap.docs.map(d => ({ id:d.id, name:String(d.data().name ?? ''), supplierCode:String(d.data().supplierCode ?? ''), status:String(d.data().status ?? 'active') })).filter(s => s.status === 'active').sort((a,b) => a.name.localeCompare(b.name));
        batches = batchSnap.docs.map(d => {
          const v = d.data();
          return {
            id: d.id, productId: String(v.productId ?? ''), productName: String(v.productName ?? ''),
            sku: String(v.sku ?? ''), batchNo: String(v.batchNo ?? ''),
            mfgDate: String(v.mfgDate ?? ''), expiryDate: String(v.expiryDate ?? ''),
            receivedDate: String(v.receivedDate ?? ''), supplier: String(v.supplier ?? ''),
            referenceNo: String(v.referenceNo ?? ''), quantityReceived: Number(v.quantityReceived ?? 0),
            remainingQty: Number(v.remainingQty ?? 0), unitCost: Number(v.unitCost ?? 0),
            status: String(v.status ?? 'active'), warehouseId:String(v.warehouseId??''), warehouseType:String(v.warehouseType??''),
            warehouseName:String(v.warehouseName??''), exhibitionId:String(v.exhibitionId??''), exhibitionName:String(v.exhibitionName??''), purchaseInvoiceId:String(v.purchaseInvoiceId??''),
            purchaseNo:String(v.purchaseNo??''), supplierInvoiceNo:String(v.supplierInvoiceNo??''),
            goodsReceiptId:String(v.goodsReceiptId??''), receiptNo:String(v.receiptNo??'')
          };
        }).sort((a,b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));
        // Reconciliation is deliberately read-only. Missing or orphaned POS
        // projections must be reviewed against source records before repair.
        const posStockSnap = await getDocs(collection(db!, 'posStockBatches'));
        posStockProjection = posStockSnap.docs.map(d => { const v=d.data(); return {id:d.id,productId:String(v.productId??''),batchNo:String(v.batchNo??''),remainingQty:Number(v.remainingQty??0),status:String(v.status??'')}; });
        movements = movementSnap.docs.map(d => { const v = d.data(); return { id: d.id, type: String(v.type ?? ''), batchId:String(v.batchId ?? ''), productId:String(v.productId ?? ''), productName: String(v.productName ?? ''), sku: String(v.sku ?? ''), batchNo: String(v.batchNo ?? ''), quantity: Number(v.quantity ?? 0), movementDate: String(v.movementDate ?? ''), referenceNo: String(v.referenceNo ?? ''), sourceType:String(v.sourceType??''), sourceId:String(v.sourceId??''), sourceDocumentNo:String(v.sourceDocumentNo??''), note: String(v.note ?? '') , createdBy: String(v.createdBy ?? '') }; }).sort((a,b) => b.movementDate.localeCompare(a.movementDate));
      }
      if (['super_admin','owner','manager','inventory_manager'].includes(String(profile.data().role))) {
        const rtoSnap = await getDocs(query(collection(db!, 'dispatchOrders'), where('status', '==', 'returned')));
        const rtoCandidates = rtoSnap.docs.map(d => { const v=d.data(); return {
          id:d.id, saleId:String(v.saleId ?? d.id), invoiceNo:String(v.invoiceNo ?? d.id),
          recipientName:String(v.recipientName ?? ''), rtoReason:String(v.rtoReason ?? ''),
          rtoStatus:String(v.rtoStatus ?? 'not_started'), rtoReceivedCondition:String(v.rtoReceivedCondition ?? ''),
          rtoStockDisposition:String(v.rtoStockDisposition ?? '')
        }; }).filter(r => ['received','inspected','closed'].includes(r.rtoStatus));
        // Keep an RTO in the queue only while at least one original sales-out
        // movement still has an unreconciled quantity. RTO stage "closed" alone
        // does not mean inventory reconciliation is complete.
        const remainingRtoOrders = await Promise.all(rtoCandidates.map(async order => {
          const sourceMovements = movements.filter(m => m.type === 'sales_out' && m.referenceNo === order.invoiceNo);
          if (sourceMovements.length === 0) return false;
          const remainingChecks = await Promise.all(sourceMovements.map(async movement => {
            const progress = await getDoc(doc(db!, 'rtoStockReceiptProgress', movement.id));
            const receivedQty = progress.exists() ? Number(progress.data().receivedQty ?? 0) : 0;
            return Math.max(0, Number(movement.quantity ?? 0) - receivedQty) > 0;
          }));
          return remainingChecks.some(Boolean);
        }));
        rtoOrders = rtoCandidates.filter((_, index) => remainingRtoOrders[index]);
      } else { rtoOrders = []; }
      if (!form.productId && products.length) form.productId = products[0].id;
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to load inventory.';
    } finally { loading = false; }
  }

  const legacyExhibitionCandidates = $derived(batches.filter(b => b.remainingQty > 0 && b.status !== 'depleted' && b.warehouseType !== 'exhibition' && !b.warehouseId && !b.warehouseType));
  const legacyExhibitionUnits = $derived(legacyExhibitionCandidates.reduce((n,b)=>n+b.remainingQty,0));
  async function transferLegacyStockToExhibition() {
    error=''; notice=''; warehouseTransferResult='';
    if(!db||!auth?.currentUser||!canReconcileRto||warehouseTransferSaving){error='An authorized Inventory Manager, Manager, Owner or Super Admin account is required.';return;}
    const candidates=[...legacyExhibitionCandidates];
    if(!candidates.length){notice='No unassigned legacy stock with remaining quantity was found.';return;}
    warehouseTransferSaving=true; let moved=0, units=0;
    try {
      const uid=auth.currentUser.uid;
      for(const batch of candidates) {
        const movementRef=doc(collection(db,'inventoryMovements'));
        const batchRef=doc(db,'inventoryBatches',batch.id); const posRef=doc(db,'posStockBatches',batch.id);
        await runTransaction(db,async tx=>{
          const [batchSnap,posSnap]=await Promise.all([tx.get(batchRef),tx.get(posRef)]);
          if(!batchSnap.exists()||!posSnap.exists())throw new Error('Batch '+(batch.batchNo||batch.id)+' is missing its paired POS stock record.');
          const current=batchSnap.data(), projection=posSnap.data(); const qty=Number(current.remainingQty??0);
          if(qty<=0||Number(projection.remainingQty??-1)!==qty)throw new Error('Batch '+(batch.batchNo||batch.id)+' has zero or mismatched stock.');
          if(String(current.warehouseId??'')||String(current.warehouseType??''))throw new Error('Batch '+(batch.batchNo||batch.id)+' is already warehouse-assigned.');
          if(String(projection.warehouseId??'')||String(projection.warehouseType??''))throw new Error('POS projection for '+(batch.batchNo||batch.id)+' is already assigned.');
          const movement={type:'warehouse_assignment',batchId:batch.id,productId:String(current.productId??''),productName:String(current.productName??''),sku:String(current.sku??''),batchNo:String(current.batchNo??''),quantity:0,movementDate:today,referenceNo:String(current.supplierInvoiceNo??current.referenceNo??current.purchaseNo??''),sourceType:'legacy_stock_allocation',sourceId:batch.id,sourceDocumentNo:String(current.receiptNo??current.goodsReceiptId??current.purchaseNo??''),note:'Assigned existing received stock to shared Exhibition Warehouse. Remaining quantity unchanged.',warehouseFrom:'Unassigned legacy stock',warehouseTo:'Exhibition Warehouse',createdBy:uid,createdAt:serverTimestamp()};
          tx.set(movementRef,movement);
          const assignment={warehouseId:'exhibition',warehouseType:'exhibition',warehouseName:'Exhibition Warehouse',exhibitionId:'',exhibitionName:'Shared Exhibition Warehouse',warehouseAssignedAt:serverTimestamp(),warehouseAssignedBy:uid,lastMovementId:movementRef.id,updatedAt:serverTimestamp()};
          tx.update(batchRef,{...assignment,updatedBy:uid}); tx.update(posRef,{...assignment});
        });
        moved++; units+=batch.remainingQty;
      }
      warehouseTransferResult='Transferred '+units+' remaining units across '+moved+' batches to Exhibition Warehouse.'; notice=warehouseTransferResult; await loadData();
    } catch(e) { error=e instanceof Error?e.message:'Legacy stock transfer failed. Check the inventory audit before retrying.'; }
    finally { warehouseTransferSaving=false; }
  }
  function openWarehouseTransfer(batch:Batch) {
    error='';notice='';
    stockTransferForm={batchId:batch.id,destination:warehouseKey(batch)==='store'?'exhibition':'store',exhibitionId:'',quantity:String(batch.remainingQty),movementDate:today,note:''};
    exhibitionOptions=[];
    showStockTransfer=true;
    if(db) void getDocs(collection(db,'exhibitionEvents')).then(snap=>{exhibitionOptions=snap.docs.map(d=>({id:d.id,eventName:String(d.data().eventName??''),venue:String(d.data().venue??''),city:String(d.data().city??''),startDate:String(d.data().startDate??''),endDate:String(d.data().endDate??''),status:String(d.data().status??''),stockReconciliation:d.data().stockReconciliation as Record<string,unknown>|undefined})).filter(e=>e.status==='active'&&(!e.endDate||e.endDate>=today)&&e.stockReconciliation?.status!=='completed').sort((a,b)=>a.eventName.localeCompare(b.eventName));}).catch(e=>{error=e instanceof Error?e.message:'Unable to load exhibition events.';});
  }
  async function transferWarehouseStock() {
    error='';notice='';
    if(!db||!auth?.currentUser||!canReconcileRto||stockTransferSaving){error='An authorized Inventory Manager, Manager, Owner or Super Admin account is required.';return;}
    const selected=batches.find(b=>b.id===stockTransferForm.batchId);
    const destination=stockTransferForm.destination;
    const quantity=Number(stockTransferForm.quantity);
    const names:Record<string,string>={store:'Store Warehouse',exhibition:'Exhibition Warehouse',online:'Online Orders Warehouse'};
    if(!selected||!['store','exhibition','online'].includes(destination)){error='Select a valid source batch and destination warehouse.';return;}
    if(warehouseKey(selected)==='unassigned'){error='Assign this legacy batch to a warehouse before transferring it.';return;}
    const targetEvent=destination==='exhibition'?exhibitionOptions.find(e=>e.id===stockTransferForm.exhibitionId):undefined;
    if(destination==='exhibition'&&!targetEvent){error='Select the exhibition event receiving this stock.';return;}
    if(destination!=='exhibition'&&stockTransferForm.exhibitionId){error='Clear the exhibition selection for non-exhibition warehouses.';return;}
    if(warehouseKey(selected)===destination && !(destination==='exhibition' && String(selected.exhibitionId??'')!==targetEvent?.id)){error='Source and destination must be different warehouse allocations.';return;}
    if(!Number.isFinite(quantity)||quantity<=0||quantity>selected.remainingQty){error='Enter a quantity greater than zero and no more than '+selected.remainingQty+'.';return;}
    if(!Number.isInteger(quantity)){error='Transfer quantity must be a whole number.';return;}
    if(!stockTransferForm.movementDate){error='Transfer date is required.';return;}
    stockTransferSaving=true;
    try {
      const uid=auth.currentUser.uid;
      const transferRef=doc(collection(db,'warehouseTransfers'));
      const sourceMovementRef=doc(collection(db,'inventoryMovements'));
      const destinationMovementRef=doc(collection(db,'inventoryMovements'));
      const destinationBatchRef=doc(collection(db,'inventoryBatches'));
      await runTransaction(db,async tx=>{
        const sourceRef=doc(db!,'inventoryBatches',selected.id);
        const sourcePosRef=doc(db!,'posStockBatches',selected.id);
        const targetEventRef=targetEvent?doc(db!,'exhibitionEvents',targetEvent.id):null;
         const [sourceSnap,sourcePosSnap,eventSnap]=await Promise.all([tx.get(sourceRef),tx.get(sourcePosRef),targetEventRef?tx.get(targetEventRef):Promise.resolve(null)]);
        if(!sourceSnap.exists()||!sourcePosSnap.exists())throw new Error('Source batch or POS stock projection is missing.');
        const source=sourceSnap.data(),sourcePos=sourcePosSnap.data();
        const current=Number(source.remainingQty??0);
        if(current!==Number(sourcePos.remainingQty??-1)||current<quantity)throw new Error('Source stock changed or POS quantity does not match. Refresh and retry.');
         if(String(source.exhibitionId??'')!==String(selected.exhibitionId??'')||String(sourcePos.exhibitionId??'')!==String(source.exhibitionId??''))throw new Error('Source exhibition allocation changed or inventory and POS allocation differ. Refresh and retry.');
         if(targetEvent&&(!eventSnap?.exists()||String(eventSnap.data().status??'')!=='active'||String(eventSnap.data().eventName??'')!==targetEvent.eventName||eventSnap.data().stockReconciliation?.status==='completed'))throw new Error('The selected exhibition is no longer active for stock allocation. Refresh and select an active event.');
        const sourceKey=String(source.warehouseType??source.warehouseId??'').toLowerCase();
        if(sourceKey!==warehouseKey(selected))throw new Error('Source warehouse changed. Refresh and retry.');
        const next=current-quantity;
        const transferData={sourceBatchId:selected.id,destinationBatchId:destinationBatchRef.id,productId:selected.productId,productName:selected.productName,sku:selected.sku,batchNo:selected.batchNo,quantity,fromWarehouse:warehouseKey(selected),toWarehouse:destination,fromExhibitionId:String(source.exhibitionId??''),fromExhibitionName:String(source.exhibitionName??''),toExhibitionId:targetEvent?.id??'',toExhibitionName:targetEvent?.eventName??'',fromWarehouseName:String(source.warehouseName??names[warehouseKey(selected)]??'Unassigned'),toWarehouseName:names[destination],movementDate:stockTransferForm.movementDate,note:stockTransferForm.note.trim(),status:'completed',createdAt:serverTimestamp(),createdBy:uid,sourceMovementId:sourceMovementRef.id,destinationMovementId:destinationMovementRef.id};
        const movementBase={productId:selected.productId,productName:selected.productName,sku:selected.sku,batchNo:selected.batchNo,quantity,movementDate:stockTransferForm.movementDate,referenceNo:transferRef.id,sourceType:'warehouse_transfer',sourceId:transferRef.id,sourceDocumentNo:transferRef.id,warehouseFrom:transferData.fromWarehouseName,warehouseTo:names[destination],fromExhibitionId:transferData.fromExhibitionId,fromExhibitionName:transferData.fromExhibitionName,toExhibitionId:transferData.toExhibitionId,toExhibitionName:transferData.toExhibitionName,createdBy:uid,createdAt:serverTimestamp(),note:stockTransferForm.note.trim()||'Warehouse stock transfer'};
        tx.set(transferRef,transferData);
        tx.set(sourceMovementRef,{...movementBase,type:'warehouse_transfer_out',batchId:selected.id,relatedBatchId:destinationBatchRef.id});
        tx.set(destinationMovementRef,{...movementBase,type:'warehouse_transfer_in',batchId:destinationBatchRef.id,relatedBatchId:selected.id});
        tx.update(sourceRef,{remainingQty:next,status:next<=0?'depleted':'active',lastMovementId:sourceMovementRef.id,updatedAt:serverTimestamp(),updatedBy:uid});
        tx.update(sourcePosRef,{remainingQty:next,status:next<=0?'depleted':'active',lastMovementId:sourceMovementRef.id,updatedAt:serverTimestamp()});
        const destinationBatch={productId:source.productId,productName:source.productName,sku:source.sku,batchNo:source.batchNo,mfgDate:String(source.mfgDate??''),expiryDate:String(source.expiryDate??''),receivedDate:String(source.receivedDate??''),supplier:String(source.supplier??''),supplierId:String(source.supplierId??''),referenceNo:String(source.referenceNo??''),quantityReceived:quantity,remainingQty:quantity,unitCost:Number(source.unitCost??0),status:'active',initialMovementId:destinationMovementRef.id,createdAt:serverTimestamp(),createdBy:uid,updatedAt:serverTimestamp(),updatedBy:uid,warehouseId:destination,warehouseType:destination,warehouseName:names[destination],exhibitionId:targetEvent?.id??'',exhibitionName:targetEvent?.eventName??'',sourceBatchId:selected.id,sourceTransferId:transferRef.id};
        tx.set(destinationBatchRef,destinationBatch);
        tx.set(doc(db!,'posStockBatches',destinationBatchRef.id),{productId:source.productId,productName:source.productName,sku:source.sku,batchNo:source.batchNo,expiryDate:String(source.expiryDate??''),receivedDate:String(source.receivedDate??''),remainingQty:quantity,status:'active',lastMovementId:destinationMovementRef.id,warehouseId:destination,warehouseType:destination,warehouseName:names[destination],exhibitionId:targetEvent?.id??'',exhibitionName:targetEvent?.eventName??'',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
      });
      notice='Transferred '+quantity+' '+(products.find(p=>p.id===selected.productId)?.unit??'units')+' of '+selected.productName+' from '+(selected.warehouseName||warehouseKey(selected))+' to '+names[destination]+(targetEvent?' · '+targetEvent.eventName:'')+'.';
      showStockTransfer=false;await loadData();
    }catch(e){error=e instanceof Error?e.message:'Warehouse transfer failed. No transfer should be assumed until the ledger is refreshed.';}
    finally{stockTransferSaving=false;}
  }

  async function openRtoReconciliation(order:RtoOrder) {
    error=''; notice=''; selectedRto=order; selectedRtoAllocations=[];
    try {
      const sourceMovements=movements.filter(m=>m.type==='sales_out' && m.referenceNo===order.invoiceNo);
      const allocations:RtoAllocation[]=[];
      for (const movement of sourceMovements) {
        const batch=batches.find(b=>b.id===movement.batchId)??null;
        const progressSnap=await getDoc(doc(db!,'rtoStockReceiptProgress',movement.id));
        const already=progressSnap.exists()?Number(progressSnap.data().receivedQty??0):0;
        const remaining=Math.max(0,Number(movement.quantity??0)-already);
        if (remaining>0) allocations.push({movement,batch,remaining});
      }
      selectedRtoAllocations=allocations;
      rtoDraft={movementId:allocations[0]?.movement.id??'',quantity:1,disposition:'quarantine',receivedDate:today,remarks:''};
      if (!allocations.length) notice='No un-reconciled original stock allocations remain for this RTO order.';
    } catch(e) { selectedRto=null; error=e instanceof Error?e.message:'Unable to load original sale stock allocations.'; }
  }

  async function reconcileRtoStock() {
    error=''; notice='';
    if(!db||!auth?.currentUser||!selectedRto||!canReconcileRto||rtoSaving){error='An authorized Inventory Manager, Manager, Owner or Super Admin account is required.';return;}
    const rto=selectedRto;
    const allocation=selectedRtoAllocations.find(a=>a.movement.id===rtoDraft.movementId);
    if(!allocation||!allocation.batch){error='The original inventory batch could not be matched. No stock was changed.';return;}
    const allocationBatch=allocation.batch;
    const qty=Number(rtoDraft.quantity);
    if(!Number.isInteger(qty)||qty<=0||qty>allocation.remaining){error=`Enter a whole quantity from 1 to ${allocation.remaining}.`;return;}
    if(!rtoDraft.receivedDate){error='Receipt date is required.';return;}
    if(rtoDraft.disposition==='saleable' && rto.rtoStockDisposition!=='restock_after_check'){error='Dispatch must record “Restock after quality check” before inventory can approve saleable stock. Use quarantine otherwise.';return;}
    if(rtoDraft.disposition==='saleable' && !['sealed_intact','opened_intact'].includes(rto.rtoReceivedCondition)){error='Only intact products can be considered for saleable stock. Use quarantine.';return;}
    if(rtoDraft.disposition==='saleable' && allocationBatch.expiryDate && allocationBatch.expiryDate<today){error='The original batch is expired. It cannot be returned to saleable stock.';return;}
    rtoSaving=true;
    try {
      const uid=auth!.currentUser!.uid;
      const receiptRef=doc(collection(db!,'rtoStockReceipts'));
      const movementRef=doc(collection(db!,'inventoryMovements'));
      const progressRef=doc(db!,'rtoStockReceiptProgress',allocation.movement.id);
      const dispatchRef=doc(db!,'dispatchOrders',rto.id);
      const sourceRef=doc(db!,'inventoryMovements',allocation.movement.id);
      const batchRef=doc(db!,'inventoryBatches',allocationBatch.id);
      const posRef=doc(db!,'posStockBatches',allocationBatch.id);
      await runTransaction(db!,async tx=>{
        const [dispatchSnap,sourceSnap,batchSnap,posSnap,progressSnap]=await Promise.all([tx.get(dispatchRef),tx.get(sourceRef),tx.get(batchRef),tx.get(posRef),tx.get(progressRef)]);
        if(!dispatchSnap.exists()||!sourceSnap.exists()||!batchSnap.exists()||!posSnap.exists())throw new Error('The RTO order, original sale movement or stock batch is missing. Refresh and retry.');
        const dispatch=dispatchSnap.data(), source=sourceSnap.data(), batch=batchSnap.data();
        if(String(dispatch.status??'')!=='returned'||!['received','inspected','closed'].includes(String(dispatch.rtoStatus??'')))throw new Error('RTO must be marked Returned and Received at store or later before inventory reconciliation.');
        if(String(dispatch.rtoReceivedCondition??'')!==rto.rtoReceivedCondition)throw new Error('RTO inspection details changed. Refresh the RTO record.');
        if(String(source.type??'')!=='sales_out'||String(source.referenceNo??'')!==rto.invoiceNo||String(source.batchId??'')!==allocationBatch.id)throw new Error('Original stock-out allocation could not be verified.');
        const already=progressSnap.exists()?Number(progressSnap.data().receivedQty??0):0;
        const sourceQty=Number(source.quantity??0);
        if(already+qty>sourceQty)throw new Error(`Only ${Math.max(0,sourceQty-already)} units remain for RTO reconciliation.`);
        if(String(batch.productId??'')!==String(source.productId??''))throw new Error('Original batch and sale movement product do not match.');
        if(rtoDraft.disposition==='saleable' && batch.expiryDate && String(batch.expiryDate)<today)throw new Error('Expired stock cannot be returned to saleable inventory.');
        const currentQty=Number(batch.remainingQty??0), nextQty=currentQty+(rtoDraft.disposition==='saleable'?qty:0);
        tx.set(movementRef,{type:rtoDraft.disposition==='saleable'?'customer_return_in':'customer_return_quarantine',batchId:allocationBatch.id,batchNo:String(batch.batchNo??''),productId:String(source.productId??''),productName:String(source.productName??''),sku:String(source.sku??''),quantity:qty,availableStockEffect:rtoDraft.disposition==='saleable',referenceNo:rto.invoiceNo,sourceType:'rto_stock_receipt',sourceId:receiptRef.id,sourceDocumentNo:rto.invoiceNo,originalInvoiceNo:rto.invoiceNo,rtoReceiptId:receiptRef.id,sourceMovementId:allocation.movement.id,movementDate:rtoDraft.receivedDate,note:`RTO reconciliation · ${rtoDraft.disposition}${rtoDraft.remarks.trim()?` · ${rtoDraft.remarks.trim()}`:''}`,createdAt:serverTimestamp(),createdBy:uid});
        tx.set(receiptRef,{saleId:rto.saleId,invoiceNo:rto.invoiceNo,dispatchId:rto.id,sourceMovementId:allocation.movement.id,batchId:allocationBatch.id,batchNo:String(batch.batchNo??''),productId:String(source.productId??''),productName:String(source.productName??''),sku:String(source.sku??''),quantity:qty,receivedDate:rtoDraft.receivedDate,condition:String(dispatch.rtoReceivedCondition??''),disposition:rtoDraft.disposition,stockEffect:rtoDraft.disposition==='saleable'?'increased':'quarantine',inventoryMovementId:movementRef.id,remarks:rtoDraft.remarks.trim(),createdAt:serverTimestamp(),createdBy:uid});
        if(progressSnap.exists())tx.update(progressRef,{receivedQty:already+qty,lastReceiptId:receiptRef.id,lastReceiptQty:qty,updatedAt:serverTimestamp(),updatedBy:uid});
        else tx.set(progressRef,{saleId:rto.saleId,invoiceNo:rto.invoiceNo,sourceMovementId:allocation.movement.id,sourceQuantity:sourceQty,batchId:allocationBatch.id,productId:String(source.productId??''),receivedQty:qty,lastReceiptId:receiptRef.id,lastReceiptQty:qty,createdAt:serverTimestamp(),createdBy:uid,updatedAt:serverTimestamp(),updatedBy:uid});
        if(rtoDraft.disposition==='saleable'){
          tx.update(batchRef,{remainingQty:nextQty,status:'active',lastRtoReceiptId:receiptRef.id,lastMovementId:movementRef.id,updatedAt:serverTimestamp(),updatedBy:uid});
          tx.set(posRef,{productId:String(batch.productId??''),productName:String(batch.productName??''),sku:String(batch.sku??''),batchNo:String(batch.batchNo??''),expiryDate:String(batch.expiryDate??''),receivedDate:String(batch.receivedDate??''),remainingQty:nextQty,status:'active',lastMovementId:movementRef.id,updatedAt:serverTimestamp()},{merge:true});
        }
      });
      notice=`RTO reconciliation saved: ${qty} units ${rtoDraft.disposition==='saleable'?'returned to saleable stock':'placed in quarantine'}.`;
      selectedRto=null; await loadData();
    } catch(e){error=e instanceof Error?e.message:'Unable to reconcile RTO stock.';}
    finally{rtoSaving=false;}
  }


  async function loadStockIntelligence(force=false) {
    setInventoryPanel('intelligence');
    if (intelligenceLoading || (intelligenceLoaded && !force)) return;
    if (!db || !auth?.currentUser) { intelligenceError='Sign in before loading inventory intelligence.'; return; }
    if (!['super_admin','owner','manager','inventory_manager','accounts'].includes(currentRole)) {
      intelligenceError='Your role can view stock availability but cannot access sales and purchase-cost intelligence.';
      return;
    }
    intelligenceLoading=true; intelligenceError='';
    try {
      const [salesSnap,purchaseSnap]=await Promise.all([
        getDocs(query(collection(db!,'sales'),where('saleDate','>=',dateBeforeDays(89)))),
        getDocs(query(collection(db!,'purchaseInvoices'),where('invoiceDate','>=',dateBeforeDays(365))))
      ]);
      intelligenceSales=salesSnap.docs.map(d=>{const v=d.data();return{id:d.id,invoiceNo:String(v.invoiceNo??d.id),saleDate:String(v.saleDate??''),status:String(v.status??''),items:Array.isArray(v.items)?v.items as IntelligenceSaleItem[]:[]};});
      intelligencePurchases=purchaseSnap.docs.map(d=>{const v=d.data();return{id:d.id,invoiceDate:String(v.invoiceDate??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),status:String(v.status??''),items:Array.isArray(v.items)?v.items as IntelligencePurchaseItem[]:[]};});
      intelligenceLoaded=true;
    } catch (loadError) {
      intelligenceError=loadError instanceof Error?loadError.message:'Unable to load sales and purchase history for inventory intelligence.';
    } finally {
      intelligenceLoading=false;
    }
  }

  function setInventoryPanel(panel: string) {
    activeInventoryPanel = panel;
    showReceive = panel === 'receive'; showIssue = panel === 'issue';
    showReorderPlanner = panel === 'reorder'; showStockHealth = panel === 'expiry';
    showMovementHistory = panel === 'history'; showStockCount = panel === 'count';
  }
  function toggleInventoryPanel(panel: string) { setInventoryPanel(activeInventoryPanel === panel ? '' : panel); }

  function openReceive() {
    setInventoryPanel('receive');
    error = ''; notice = '';
    const p = products.find(p => p.id === form.productId) ?? products[0];
    form = {
      productId: p?.id ?? '', batchNo: '', mfgDate: '', expiryDate: '',
      receivedDate: today, supplier: '', supplierId: '', referenceNo: '', quantity: 1,
      unitCost: p?.purchaseCost ?? 0
    };
    showReceive = true;
  }

  async function receiveStock() {
    error = ''; notice = '';
    if (!db || !auth?.currentUser || !authorized) { error = 'An active WELLWITH OS profile with access to this module is required.'; return; }
    const p = products.find(p => p.id === form.productId);
    if (!p) { error = 'Select a product.'; return; }
    if (!form.batchNo.trim()) { error = 'Batch number is required.'; return; }
    if (!Number.isInteger(Number(form.quantity)) || Number(form.quantity) <= 0) { error = 'Quantity must be a whole number greater than zero.'; return; }
    if (!Number.isFinite(Number(form.unitCost)) || Number(form.unitCost) < 0) { error = 'Enter a valid purchase cost.'; return; }
    if (p.expiryTracking && !form.expiryDate) { error = 'Expiry date is required for this product.'; return; }
    if (form.mfgDate && form.expiryDate && form.expiryDate < form.mfgDate) { error = 'Expiry date cannot be earlier than manufacturing date.'; return; }
    if (form.expiryDate && form.expiryDate < today) { error = 'This batch is already expired. Record it through a separate stock adjustment workflow, not as saleable inward stock.'; return; }
    if (batches.some(b => b.productId === p.id && b.batchNo.toLowerCase() === form.batchNo.trim().toLowerCase())) {
      error = 'This batch number already exists for this product. Use the existing batch for additional inward stock; batch merging will be added through stock movements.';
      return;
    }
    saving = true;
    try {
      const batchRef = doc(collection(db!, 'inventoryBatches'));
      const movementRef = doc(collection(db!, 'inventoryMovements'));
      const writes = writeBatch(db);
      const payload = {
        productId: p.id, productName: p.name, sku: p.sku,
        initialMovementId: movementRef.id, batchNo: form.batchNo.trim(), mfgDate: form.mfgDate,
        expiryDate: form.expiryDate, receivedDate: form.receivedDate,
        supplier: form.supplier.trim(), supplierId: form.supplierId, referenceNo: form.referenceNo.trim(),
        quantityReceived: Number(form.quantity), remainingQty: Number(form.quantity),
        unitCost: Number(form.unitCost), status: 'active',
        createdAt: serverTimestamp(), createdBy: auth.currentUser.uid,
        updatedAt: serverTimestamp(), updatedBy: auth.currentUser.uid
      };
      writes.set(batchRef, payload);
      writes.set(doc(db!, 'posStockBatches', batchRef.id), { productId:p.id, productName:p.name, sku:p.sku, batchNo:form.batchNo.trim(), expiryDate:form.expiryDate, receivedDate:form.receivedDate, remainingQty:Number(form.quantity), status:'active', lastMovementId:movementRef.id, createdAt:serverTimestamp(), updatedAt:serverTimestamp() });
      writes.set(movementRef, {
        type: 'purchase_inward', batchId: batchRef.id, productId: p.id,
        productName: p.name, sku: p.sku, batchNo: form.batchNo.trim(),
        quantity: Number(form.quantity), unitCost: Number(form.unitCost),
        supplier: form.supplier.trim(), supplierId: form.supplierId, referenceNo: form.referenceNo.trim(),
        sourceType: 'manual_goods_receipt', sourceId: batchRef.id, sourceDocumentNo: form.referenceNo.trim(),
        movementDate: form.receivedDate, note: 'Initial batch receipt',
        createdAt: serverTimestamp(), createdBy: auth.currentUser.uid
      });
      await writes.commit();
      setInventoryPanel('');
      notice = `Received ${form.quantity} ${p.unit} of ${p.name} into batch ${form.batchNo.trim()}.`;
      await loadData();
    } catch (e) {
      error = e instanceof Error ? e.message : 'Could not receive stock.';
    } finally { saving = false; }
  }

  function openIssue() {
    setInventoryPanel('issue');
    error = ''; notice = '';
    issueForm = { productId: products[0]?.id ?? '', quantity: 1, movementDate: today, channel: 'store', referenceNo: '', note: '' };
    showIssue = true;
  }

  async function issueStock() {
    error = ''; notice = '';
    if (!db || !auth?.currentUser || !authorized) { error = 'An active WELLWITH OS profile with access to this module is required.'; return; }
    const product = products.find(p => p.id === issueForm.productId);
    const qty = Number(issueForm.quantity);
    if (!product) { error = 'Select a product.'; return; }
    if (!Number.isInteger(qty) || qty <= 0) { error = 'Quantity must be a whole number greater than zero.'; return; }
    if (!issueForm.movementDate) { error = 'Movement date is required.'; return; }
    const candidates = batches.filter(b => b.productId === product.id && b.remainingQty > 0 && b.status === 'active' && (!b.expiryDate || b.expiryDate >= issueForm.movementDate))
      .sort((a,b) => (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31') || a.receivedDate.localeCompare(b.receivedDate));
    const available = candidates.reduce((sum,b) => sum + b.remainingQty, 0);
    if (available < qty) { error = `Insufficient saleable stock. Available: ${available} ${product.unit}. Expired batches are excluded.`; return; }
    issuing = true;
    try {
      const refs = candidates.map(b => ({ batch: b, ref: doc(db!, 'inventoryBatches', b.id) }));
      const movementRefs = candidates.map(() => doc(collection(db!, 'inventoryMovements')));
      await runTransaction(db!, async (tx) => {
        const snapshots = [];
        for (const item of refs) snapshots.push(await tx.get(item.ref));
        let remaining = qty;
        const updates: { index: number; take: number; current: number }[] = [];
        for (let i = 0; i < refs.length && remaining > 0; i++) {
          const snap = snapshots[i];
          if (!snap.exists()) continue;
          const data = snap.data();
          const current = Number(data.remainingQty ?? 0);
          const expiry = String(data.expiryDate ?? '');
          if (current <= 0 || (expiry && expiry < issueForm.movementDate)) continue;
          const take = Math.min(current, remaining);
          updates.push({ index: i, take, current });
          remaining -= take;
        }
        if (remaining > 0) throw new Error('Stock changed during this operation. Refresh Inventory and try again.');
        for (const update of updates) {
          const item = refs[update.index];
          const snap = snapshots[update.index];
          const nextQty = update.current - update.take;
          tx.update(item.ref, { remainingQty: nextQty, status: nextQty <= 0 ? 'depleted' : 'active', lastMovementId: movementRefs[update.index].id, updatedAt: serverTimestamp(), updatedBy: auth!.currentUser!.uid });
          tx.set(doc(db!, 'posStockBatches', item.batch.id), { productId:product.id, productName:product.name, sku:product.sku, batchNo:item.batch.batchNo, expiryDate:item.batch.expiryDate, receivedDate:item.batch.receivedDate, remainingQty:nextQty, status:nextQty<=0?'depleted':'active', lastMovementId:movementRefs[update.index].id, updatedAt:serverTimestamp() }, { merge:true });
          tx.set(movementRefs[update.index], {
            type: 'manual_issue', channel: issueForm.channel, batchId: item.batch.id, productId: product.id,
            productName: product.name, sku: product.sku, batchNo: String(snap.data()?.batchNo ?? item.batch.batchNo),
            quantity: update.take, movementDate: issueForm.movementDate, referenceNo: issueForm.referenceNo.trim(), sourceType:'manual_stock_issue', sourceId:movementRefs[update.index].id, sourceDocumentNo:issueForm.referenceNo.trim(),
            note: issueForm.note.trim() || `Stock issued through ${issueForm.channel.toUpperCase()}`,
            createdAt: serverTimestamp(), createdBy: auth!.currentUser!.uid
          });
        }
      });
      setInventoryPanel('');
      notice = `Issued ${qty} ${product.unit} of ${product.name} using FEFO batch allocation.`;
      await loadData();
    } catch (e) { error = e instanceof Error ? e.message : 'Could not issue stock.'; }
    finally { issuing = false; }
  }


  function startPhysicalCount() {
    error=''; notice=''; stockCountSessionId=''; stockCountSessionStatus='draft'; stockCountRemarks='';
    stockCountRows=batches.filter(b=>b.remainingQty>0).map(b=>({batchId:b.id,productId:b.productId,productName:b.productName,sku:b.sku,batchNo:b.batchNo,expectedQty:b.remainingQty,countedQty:''}));
    setInventoryPanel('count');
    showStockCount=true;
    if(!stockCountRows.length) error='There are no positive-quantity batches to count.';
  }

  async function saveStockCount(submitForReview:boolean) {
    if(!db||!auth?.currentUser||!authorized||stockCountSaving)return;
    if(!stockCountRows.length){error='No stock lines are available for this count.';return;}
    const incomplete=stockCountRows.filter(r=>r.countedQty.trim()==='');
    if(incomplete.length){error=`Enter counted quantity for all ${incomplete.length} remaining batch line(s).`;return;}
    if(stockCountRows.some(r=>!Number.isInteger(Number(r.countedQty))||Number(r.countedQty)<0)){error='Counted quantities must be whole numbers and cannot be negative.';return;}
    if(submitForReview&&!stockCountRemarks.trim()){error='Add count remarks before submitting for review.';return;}
    stockCountSaving=true;error='';notice='';
    try{
      const payload={status:submitForReview?'submitted':'draft',countDate:today,lines:stockCountRows.map(r=>({...r,countedQty:Number(r.countedQty),variance:Number(r.countedQty)-r.expectedQty})),remarks:stockCountRemarks.trim(),updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid};
      if(stockCountSessionId) await updateDoc(doc(db!,'inventoryCounts',stockCountSessionId),payload);
      else {const ref=await addDoc(collection(db!,'inventoryCounts'),{...payload,createdAt:serverTimestamp(),createdBy:auth.currentUser.uid});stockCountSessionId=ref.id;}
      stockCountSessionStatus=payload.status;
      notice=submitForReview?'Physical count submitted for manager approval. No stock has changed.':'Physical count draft saved. No stock has changed.';
    }catch(e){error=e instanceof Error?e.message:'Unable to save physical count.';}
    finally{stockCountSaving=false;}
  }

  function reviewPendingStockCount(session:{id:string;countDate:string;createdBy:string;remarks:string;lines:any[]}) {
    stockCountSessionId=session.id;stockCountSessionStatus='submitted';stockCountRemarks=session.remarks;stockCountRows=session.lines.map(l=>({batchId:String(l.batchId),productId:String(l.productId),productName:String(l.productName),sku:String(l.sku),batchNo:String(l.batchNo),expectedQty:Number(l.expectedQty),countedQty:String(l.countedQty)}));showStockCount=true;error='';notice='';
  }

  async function approveStockCount(){
    if(!db||!auth?.currentUser||!canApproveStockCount||!stockCountSessionId||stockCountSessionStatus!=='submitted'||stockCountSaving)return;
    stockCountSaving=true;error='';notice='';
    try{
      const countRef=doc(db!,'inventoryCounts',stockCountSessionId);
      const movementRefs=stockCountRows.map(()=>doc(collection(db!,'inventoryMovements')));
      const batchRefs=stockCountRows.map(r=>doc(db!,'inventoryBatches',r.batchId));
      const posRefs=stockCountRows.map(r=>doc(db!,'posStockBatches',r.batchId));
      await runTransaction(db!,async tx=>{
        const countSnap=await tx.get(countRef);
        if(!countSnap.exists()||countSnap.data().status!=='submitted')throw new Error('Count session is no longer awaiting approval. Refresh and review again.');
        const snapshots=[];
        for(let i=0;i<batchRefs.length;i++){const b=await tx.get(batchRefs[i]);const p=await tx.get(posRefs[i]);snapshots.push({b,p});}
        const savedLines=Array.isArray(countSnap.data().lines)?countSnap.data().lines:[];
        if(savedLines.length!==stockCountRows.length)throw new Error('Count lines changed. Reload the session before approval.');
        const seenBatchIds=new Set<string>();
        for(let i=0;i<savedLines.length;i++){
          const line=savedLines[i],{b,p}=snapshots[i];
          const batchId=String(line.batchId??'');
          if(!batchId||seenBatchIds.has(batchId))throw new Error('This count contains a missing or duplicate batch line. Recreate the count before approval.');
          seenBatchIds.add(batchId);
          if(batchId!==stockCountRows[i].batchId||String(line.productId??'')!==stockCountRows[i].productId)throw new Error('Count line identities changed. Reload the session before approval.');
          if(!b.exists()||!p.exists())throw new Error(`Batch ${line.batchNo} is missing from inventory or POS stock.`);
          const batchData=b.data(),posData=p.data();
          if(String(batchData.productId??'')!==String(line.productId??'')||String(posData.productId??'')!==String(line.productId??''))throw new Error(`Product linkage mismatch for batch ${line.batchNo}. No stock was changed.`);
          if(String(batchData.batchNo??'')!==String(line.batchNo??''))throw new Error(`Batch number mismatch for ${line.batchNo}. No stock was changed.`);
          const current=Number(batchData.remainingQty??0), expected=Number(line.expectedQty), counted=Number(line.countedQty);
          if(!Number.isInteger(expected)||expected<0||current!==expected)throw new Error(`Stock for batch ${line.batchNo} changed after the count began. Recount this batch before approval.`);
          if(!Number.isInteger(counted)||counted<0)throw new Error(`Invalid counted quantity for batch ${line.batchNo}.`);
          if(Number(line.variance)!==counted-expected)throw new Error(`Variance calculation is inconsistent for batch ${line.batchNo}. Reopen and resubmit the count.`);
        }
        for(let i=0;i<savedLines.length;i++){
          const line=savedLines[i],{b}=snapshots[i],counted=Number(line.countedQty),expected=Number(line.expectedQty),variance=counted-expected;
          if(variance===0)continue;
          const batch=b.data()!;
          tx.update(batchRefs[i],{remainingQty:counted,status:counted<=0?'depleted':'active',lastMovementId:movementRefs[i].id,updatedAt:serverTimestamp(),updatedBy:auth!.currentUser!.uid});
          tx.set(posRefs[i],{productId:line.productId,productName:line.productName,sku:line.sku,batchNo:line.batchNo,expiryDate:String(batch.expiryDate??''),receivedDate:String(batch.receivedDate??''),remainingQty:counted,status:counted<=0?'depleted':'active',lastMovementId:movementRefs[i].id,updatedAt:serverTimestamp()},{merge:true});
          tx.set(movementRefs[i],{type:'physical_count_adjustment',batchId:line.batchId,batchNo:line.batchNo,productId:line.productId,productName:line.productName,sku:line.sku,quantity:Math.abs(variance),movementDate:today,referenceNo:stockCountSessionId,sourceType:'physical_stock_count',sourceId:stockCountSessionId,sourceDocumentNo:stockCountSessionId,note:`Physical count ${variance>0?'surplus':'shortage'} · expected ${expected}, counted ${counted} · ${String(countSnap.data().remarks??'')}`,createdAt:serverTimestamp(),createdBy:auth!.currentUser!.uid});
        }
        tx.update(countRef,{status:'approved',approvedAt:serverTimestamp(),approvedBy:auth!.currentUser!.uid,approvedVarianceLines:savedLines.filter((l:any)=>Number(l.variance)!==0).length});
      });
      notice='Physical stock count approved. Variances have been posted to inventory and stock history.';showStockCount=false;pendingStockCounts=pendingStockCounts.filter(x=>x.id!==stockCountSessionId);await loadData();
    }catch(e){error=e instanceof Error?e.message:'Unable to approve physical stock count.';}
    finally{stockCountSaving=false;}
  }

  if (auth) observeComponentAuth(auth, () => { void loadData(); });
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
  import './Inventory.css';
</script>
<div class="inventory-module">
<div class="page-heading inventory-heading">
  <div><p class="eyebrow">INVENTORY & SUPPLY</p><h1>Inventory</h1><p class="muted">{isDispatch ? 'Read-only stock availability for dispatch planning. Stock adjustments and financial details are restricted.' : isTelecaller ? 'Read-only stock availability for customer enquiries and online orders.' : 'Batch-wise stock, inward receipts and expiry visibility.'}</p></div>
  <div class="inventory-nav" aria-label="Inventory sections">
    <button class:active={activeInventoryPanel===''} onclick={()=>setInventoryPanel('')}>Stock</button>
    {#if !isReadOnlyStockViewer}<button class:active={activeInventoryPanel==='warehouses'} onclick={()=>{setInventoryPanel('warehouses');warehouseFilter='store';}}>Warehouses</button>{/if}
    {#if !isReadOnlyStockViewer}
      <button class:active={activeInventoryPanel==='receive'} onclick={openReceive} disabled={!authorized || products.length===0}>＋ Receive</button>
      <button class:active={activeInventoryPanel==='issue'} onclick={openIssue} disabled={!authorized || products.length===0}>− Issue</button>
      <button class:active={activeInventoryPanel==='reorder'} onclick={()=>toggleInventoryPanel('reorder')}>Reorder</button>
      {#if ['super_admin','owner','manager','inventory_manager','accounts'].includes(currentRole)}
        <button class:active={activeInventoryPanel==='intelligence'} onclick={()=>void loadStockIntelligence()} disabled={!authorized || loading}>Intelligence</button>
      {/if}
      <button class:active={activeInventoryPanel==='expiry'} onclick={()=>toggleInventoryPanel('expiry')}>Expiry & ageing</button>
      <button class:active={activeInventoryPanel==='history'} onclick={()=>toggleInventoryPanel('history')}>History</button>
      <button class:active={activeInventoryPanel==='count'} onclick={startPhysicalCount}>Stock count</button>
      <button class:active={activeInventoryPanel==='audit'} onclick={()=>toggleInventoryPanel('audit')}>Audit</button>
      {#if (canApproveStockCount && pendingStockCounts.length>0) || (canReconcileRto && rtoOrders.length>0)}<button class:active={activeInventoryPanel==='operations'} onclick={()=>toggleInventoryPanel('operations')}>Returns & approvals</button>{/if}
    {/if}
  </div>
</div>

{#if authorized && canReconcileRto && !isReadOnlyStockViewer}
<section class="panel">
  <div class="panel-title"><div><h2>Legacy stock → Exhibition Warehouse</h2><p>Assign already-received, unassigned GRN stock without creating a purchase or changing quantities.</p></div><span class="status-pill">{legacyExhibitionCandidates.length} batches · {legacyExhibitionUnits} units</span></div>
  {#if legacyExhibitionCandidates.length}
    <p class="muted">Transfers the remaining quantity of every eligible unassigned legacy batch. Existing warehouse-assigned, depleted, zero-quantity, or mismatched batches are excluded.</p>
    <div class="table-scroll"><table class="batch-table"><thead><tr><th>Product</th><th>Batch</th><th>GRN / reference</th><th>Remaining units</th></tr></thead><tbody>
      {#each legacyExhibitionCandidates as b (b.id)}<tr><td><strong>{b.productName}</strong><small>{b.sku}</small></td><td>{b.batchNo||'—'}</td><td>{b.receiptNo||b.goodsReceiptId||b.referenceNo||b.purchaseNo||'Legacy GRN'}</td><td>{b.remainingQty}</td></tr>{/each}
    </tbody></table></div>
    <button class="primary-action" onclick={transferLegacyStockToExhibition} disabled={warehouseTransferSaving}>{warehouseTransferSaving?'Transferring…':('Transfer all '+legacyExhibitionUnits+' remaining units to Exhibition Warehouse')}</button>
  {:else}<p class="muted">No eligible unassigned legacy stock was found.</p>{/if}
  {#if warehouseTransferResult}<p class="success-message">{warehouseTransferResult}</p>{/if}
</section>
{/if}
{#if activeInventoryPanel==='operations' && authorized && canApproveStockCount && pendingStockCounts.length>0}
<section class="panel"><div class="panel-title"><div><h2>Pending physical counts</h2><p>Submitted counts awaiting manager review and approval</p></div></div><div class="table-wrap"><table><thead><tr><th>Count date</th><th>Batch lines</th><th>Remarks</th><th></th></tr></thead><tbody>{#each pendingStockCounts as session (session.id)}<tr><td>{session.countDate}</td><td>{session.lines.length}</td><td>{session.remarks||'—'}</td><td><button class="secondary-action" onclick={()=>reviewPendingStockCount(session)}>Review count</button></td></tr>{/each}</tbody></table></div></section>
{/if}
{#if activeInventoryPanel==='operations' && authorized && canReconcileRto && rtoOrders.length > 0}
  <section class="panel rto-reconcile-panel">
    <div class="section-head"><div><h2>RTO stock reconciliation</h2><p class="muted">Returned shipments marked Received at store or later. Stock changes only after an authorized receipt.</p></div><span class="rto-count">{rtoOrders.length} eligible</span></div>
    {#if rtoOrders.length===0}<div class="empty">No eligible RTO shipments awaiting stock reconciliation.</div>
    {:else}<div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Recipient</th><th>RTO reason</th><th>Condition</th><th>RTO stage</th><th></th></tr></thead><tbody>
      {#each rtoOrders as r (r.id)}<tr><td><strong>{r.invoiceNo}</strong></td><td>{r.recipientName||'—'}</td><td>{r.rtoReason.replaceAll('_',' ')||'—'}</td><td>{r.rtoReceivedCondition.replaceAll('_',' ')||'Not inspected'}</td><td>{r.rtoStatus.replaceAll('_',' ')}</td><td><button class="secondary-action" onclick={()=>openRtoReconciliation(r)}>Reconcile stock</button></td></tr>{/each}
    </tbody></table></div>{/if}
    {#if selectedRto}<div class="rto-reconcile-form"><div class="section-head"><div><h3>{selectedRto.invoiceNo} · Returned stock</h3><p class="muted">Uses original sale batch allocations and prevents over-receipt.</p></div><button class="secondary-action" onclick={()=>selectedRto=null}>Close</button></div>
      {#if selectedRtoAllocations.length===0}<p class="hint">No remaining original stock allocation is available, or its movement is missing.</p>
      {:else}<div class="form-grid">
        <label class="wide">Original product / batch<select bind:value={rtoDraft.movementId}>{#each selectedRtoAllocations as a (a.movement.id)}<option value={a.movement.id}>{a.movement.productName} · {a.movement.sku} · Batch {a.movement.batchNo} · Remaining {a.remaining}</option>{/each}</select></label>
        <label>Receipt quantity<input type="number" min="1" step="1" max={selectedRtoAllocations.find(a=>a.movement.id===rtoDraft.movementId)?.remaining??1} bind:value={rtoDraft.quantity}/><small>Maximum: {selectedRtoAllocations.find(a=>a.movement.id===rtoDraft.movementId)?.remaining??0}</small></label>
        <label>Stock disposition<select bind:value={rtoDraft.disposition}><option value="quarantine">Quarantine – do not add to available stock</option><option value="saleable">Saleable – add to original batch</option></select></label>
        <label>Receipt date<input type="date" bind:value={rtoDraft.receivedDate}/></label>
        <label class="wide">Inspection remarks<textarea rows="2" bind:value={rtoDraft.remarks} placeholder="Physical count and inspection notes…"></textarea></label>
      </div>
      <p class="hint">Recorded parcel condition: {selectedRto.rtoReceivedCondition.replaceAll('_',' ')}. Damaged/missing parcels cannot be marked saleable. Saleable receipts update inventory and POS stock together.</p>
      <div class="actions"><button class="primary-action" onclick={reconcileRtoStock} disabled={rtoSaving}>{rtoSaving?'Recording…':'Confirm RTO stock receipt'}</button></div>{/if}
    </div>{/if}
  </section>
{/if}
{#if activeInventoryPanel==='warehouses' && authorized && !isReadOnlyStockViewer}
<section class="panel warehouse-stock-panel">
  <div class="panel-title"><div><h2>Warehouse stock</h2><p>Live batch balances by assigned warehouse. This is a read-only view; it does not move or adjust stock.</p></div><button class="secondary-action" onclick={loadData}>Refresh</button></div>
  <div class="warehouse-tabs" role="tablist" aria-label="Warehouse stock">
    <button class:active={warehouseFilter==='store'} onclick={()=>warehouseFilter='store'}>Store <strong>{warehouseTotals.store.units}</strong></button>
    <button class:active={warehouseFilter==='exhibition'} onclick={()=>warehouseFilter='exhibition'}>Exhibition <strong>{warehouseTotals.exhibition.units}</strong></button>
    <button class:active={warehouseFilter==='online'} onclick={()=>warehouseFilter='online'} >Online Orders <strong>{warehouseTotals.online.units}</strong></button>
    <button class:active={warehouseFilter==='unassigned'} onclick={()=>warehouseFilter='unassigned'}>Unassigned <strong>{warehouseTotals.unassigned.units}</strong></button>
  </div>
  <div class="warehouse-kpis">
    <div><span>Available units</span><strong>{warehouseTotals[warehouseFilter].units}</strong></div>
    <div><span>Stock value at cost</span><strong>₹{warehouseTotals[warehouseFilter].value.toLocaleString('en-IN',{maximumFractionDigits:2})}</strong></div>
    <div><span>Active batch records</span><strong>{warehouseTotals[warehouseFilter].batches}</strong></div>
    <div><span>Expired units</span><strong>{warehouseTotals[warehouseFilter].expiredUnits}</strong></div>
  </div>
  {#if warehouseFilter==='unassigned' && warehouseTotals.unassigned.units>0}<p class="message warning-message">These batches do not have a recognized warehouse assignment. Review their source records before allocating them. They are not counted as Store, Exhibition or Online Orders stock.</p>{/if}
  {#if warehouseFilter==='exhibition'}<div class="product-toolbar"><select bind:value={exhibitionStockFilter}><option value="all">All exhibition allocations</option>{#each exhibitionWarehouseEvents as event (event.id)}<option value={event.id}>{event.name}</option>{/each}<option value="">Shared / unallocated exhibition stock</option></select></div>{/if}<div class="product-toolbar"><input class="product-search" bind:value={warehouseSearch} placeholder="Search product, SKU or batch…" /></div>
  {#if warehouseBatchRows.length===0}
    <div class="empty-state">No remaining batches are assigned to this warehouse.</div>
  {:else}
    <div class="table-scroll"><table class="batch-table"><thead><tr><th>Product / SKU</th><th>Batch</th>{#if warehouseFilter==='exhibition'}<th>Event allocation</th>{/if}<th>Available</th><th>Expiry</th><th>Unit cost</th><th>Stock value</th><th>Status</th><th>Action</th></tr></thead><tbody>
      {#each warehouseBatchRows as b (b.id)}
        <tr><td><strong>{b.productName}</strong><small>{b.sku}</small></td><td>{b.batchNo||'—'}</td>{#if warehouseFilter==='exhibition'}<td>{b.exhibitionName||'Shared / unallocated'}</td>{/if}<td><strong>{batchStatus(b)==='expired'?0:b.remainingQty} {products.find(p=>p.id===b.productId)?.unit??'units'}</strong>{#if batchStatus(b)==='expired'}<small>{b.remainingQty} expired</small>{/if}</td><td>{b.expiryDate||'—'}</td><td>₹{b.unitCost.toFixed(2)}</td><td>₹{(b.remainingQty*b.unitCost).toLocaleString('en-IN',{maximumFractionDigits:2})}</td><td><span class="status-pill" class:danger={batchStatus(b)==='expired'} class:warning={batchStatus(b)==='near expiry'}>{batchStatus(b)}</span></td><td><button class="secondary-action" onclick={()=>openWarehouseTransfer(b)} disabled={batchStatus(b)==='expired'||b.remainingQty<=0}>Transfer</button></td></tr>
      {/each}
    </tbody></table></div>
  {/if}
  <div class="table-footer">Showing {warehouseBatchRows.length} batches · Batch ledger source: Firestore inventoryBatches.</div>
  {#if showStockTransfer}
    <div class="warehouse-transfer-form">
      <div class="intelligence-section-head"><div><h3>Transfer stock between warehouses</h3><p>Stock moves as a linked batch split. Exhibition transfers must be assigned to a specific active event. Original batch, expiry, supplier and unit cost are preserved.</p></div><button class="text-button" onclick={()=>showStockTransfer=false}>Close</button></div>
      <div class="inventory-form-grid">
        <label><span>Product / batch</span><input value={selectedProduct?.name??batches.find(b=>b.id===stockTransferForm.batchId)?.productName??''} disabled /></label>
        <label><span>Available in source</span><input value={String(batches.find(b=>b.id===stockTransferForm.batchId)?.remainingQty??0)} disabled /></label>
        <label><span>Destination warehouse *</span><select bind:value={stockTransferForm.destination} onchange={()=>stockTransferForm.exhibitionId=''}><option value="store">Store Warehouse</option><option value="exhibition">Exhibition Warehouse</option><option value="online">Online Orders Warehouse</option></select></label>
        {#if stockTransferForm.destination==='exhibition'}<label><span>Allocate to exhibition *</span><select bind:value={stockTransferForm.exhibitionId}><option value="">Select event</option>{#each exhibitionOptions as event (event.id)}<option value={event.id}>{event.eventName} · {event.city}</option>{/each}</select>{#if exhibitionOptions.length===0}<small>No active exhibitions available. Create/activate an event in Exhibition Desk first.</small>{/if}</label>{/if}
        <label><span>Quantity to transfer *</span><input type="number" min="1" step="1" bind:value={stockTransferForm.quantity} /></label>
        <label><span>Transfer date *</span><input type="date" bind:value={stockTransferForm.movementDate} /></label>
        <label><span>Reason / note</span><input bind:value={stockTransferForm.note} placeholder="Optional transfer note" /></label>
      </div>
      <p class="form-hint">The source batch will decrease and a linked batch will be created in the destination warehouse. Total company stock remains unchanged. This action is recorded in stock history.</p>
      <div class="actions"><button class="primary-action" onclick={transferWarehouseStock} disabled={stockTransferSaving}>{stockTransferSaving?'Transferring…':'Confirm stock transfer'}</button><button class="secondary-action" onclick={()=>showStockTransfer=false} disabled={stockTransferSaving}>Cancel</button></div>
    </div>
  {/if}
  <div class="intelligence-section"><div class="intelligence-section-head"><div><h3>Product-wise warehouse comparison</h3><p>Available, non-expired quantities across all warehouse assignments.</p></div></div>
    {#if warehouseComparisonRows.length===0}<div class="empty-state">No remaining stock is recorded.</div>{:else}
      <div class="table-scroll"><table class="batch-table"><thead><tr><th>Product / SKU</th><th>Store</th><th>Exhibition</th><th>Online Orders</th><th>Unassigned</th><th>Total</th></tr></thead><tbody>
        {#each warehouseComparisonRows as row (row.id)}<tr><td><strong>{row.name}</strong><small>{row.sku}</small></td><td>{row.store} {row.unit}</td><td>{row.exhibition} {row.unit}</td><td>{row.online} {row.unit}</td><td>{row.unassigned} {row.unit}</td><td><strong>{row.total} {row.unit}</strong></td></tr>{/each}
      </tbody></table></div>
    {/if}
  </div>
</section>
{/if}

<div class="inventory-metrics">
  <div><span>Total available units</span><strong>{totalUnits.toLocaleString('en-IN')}</strong></div>
  {#if !isReadOnlyStockViewer}<div><span>Stock value</span><strong>₹{stockValue.toLocaleString('en-IN',{maximumFractionDigits:2})}</strong></div>{/if}
  <div><span>Low-stock products</span><strong>{lowStock}</strong></div>
  <div><span>Near expiry · 90 days</span><strong>{nearExpiry}</strong></div>
  <div><span>Expired batches</span><strong>{expired}</strong></div>
</div>


{#if activeInventoryPanel==='audit' && authorized && !isReadOnlyStockViewer}
<section class="panel inventory-audit-panel">
  <div class="panel-title"><div><h2>Inventory consistency checks</h2><p>Read-only comparison of the inventory batch ledger, POS stock projection and movement references. This does not recalculate stock from historical movements.</p></div><span class="status-pill" class:danger={projectionDriftRows.length+orphanPosProjectionRows.length+movementIntegrityRows.length>0}>{projectionDriftRows.length+orphanPosProjectionRows.length+movementIntegrityRows.length===0?'No detected exceptions':'Review required'}</span></div>
  <div class="stock-health-summary"><div><span>Batch / POS quantity mismatches</span><strong>{projectionDriftRows.length}</strong></div><div><span>Orphan POS projections</span><strong>{orphanPosProjectionRows.length}</strong></div><div><span>Movement record exceptions</span><strong>{movementIntegrityRows.length}</strong></div><div><span>Movements inspected</span><strong>{movements.length}</strong></div></div>
  {#if projectionDriftRows.length===0 && orphanPosProjectionRows.length===0 && movementIntegrityRows.length===0}<p class="empty">No mismatches or invalid movement references were detected in the records currently loaded.</p>{:else}
    {#if projectionDriftRows.length>0}<h3>Batch and POS projection differences</h3><div class="table-scroll"><table class="batch-table"><thead><tr><th>Product</th><th>Batch</th><th>Inventory quantity</th><th>POS quantity</th><th>Difference</th></tr></thead><tbody>{#each projectionDriftRows as row (row.batch.id)}<tr><td>{row.batch.productName}<small>{row.batch.sku}</small></td><td>{row.batch.batchNo}</td><td>{row.batch.remainingQty}</td><td>{posStockProjection.find(x=>x.id===row.batch.id)?.remainingQty??'—'}</td><td>{row.reasons.join('; ')}</td></tr>{/each}</tbody></table></div>{/if}
    {#if orphanPosProjectionRows.length>0}<h3>POS projections without an inventory batch</h3><div class="table-scroll"><table class="batch-table"><thead><tr><th>Projection ID</th><th>Product ID</th><th>Batch</th><th>POS quantity</th><th>Issue</th></tr></thead><tbody>{#each orphanPosProjectionRows.slice(0,100) as row (row.id)}<tr><td>{row.id}</td><td>{row.productId}</td><td>{row.batchNo||'—'}</td><td>{row.remainingQty}</td><td>Inventory batch not found</td></tr>{/each}</tbody></table></div>{#if orphanPosProjectionRows.length>100}<p class="hint">Showing first 100 of {orphanPosProjectionRows.length} orphan projections.</p>{/if}{/if}
    {#if movementIntegrityRows.length>0}<h3>Movement record exceptions</h3><div class="table-scroll"><table class="batch-table"><thead><tr><th>Date</th><th>Movement</th><th>Product</th><th>Batch ID</th><th>Quantity</th><th>Exception</th></tr></thead><tbody>{#each movementIntegrityRows.slice(0,100) as row (row.movement.id)}<tr><td>{row.movement.movementDate||'—'}</td><td>{row.movement.type||'Unknown'}</td><td>{row.movement.productName||row.movement.productId||'—'}</td><td>{row.movement.batchId||'Missing'}</td><td>{String(row.movement.quantity)}</td><td>{row.reasons.join('; ')}</td></tr>{/each}</tbody></table></div>{#if movementIntegrityRows.length>100}<p class="hint">Showing first 100 of {movementIntegrityRows.length} movement exceptions.</p>{/if}{/if}
    <p class="hint">Investigate each exception against the original invoice, receipt, return or adjustment before correcting stock. This report does not automatically change quantities.</p>
  {/if}
</section>
{/if}

{#if showReorderPlanner}
  <section class="panel reorder-panel">
    <div class="panel-title"><div><h2>Low-stock reorder planner</h2><p>Products at or below their configured reorder threshold. Suggested top-up restores stock to the threshold only; it is not a sales forecast or purchase order.</p></div><button class="text-button" onclick={()=>setInventoryPanel('')}>Close</button></div>
    <div class="stock-health-summary">
      <div><span>Products requiring review</span><strong>{reorderProductCount}</strong></div>
      <div><span>Total top-up to threshold</span><strong>{reorderTopUpUnits.toLocaleString('en-IN')} units</strong></div>
      <div><span>Purchase orders created</span><strong>0</strong></div>
    </div>
    <div class="product-toolbar"><input bind:value={reorderSearch} placeholder="Search product or SKU…" /></div>
    {#if reorderRows.length === 0}
      <div class="empty">No active products are at or below their configured reorder threshold.</div>
    {:else}
      <div class="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th>Available stock</th><th>Reorder threshold</th><th>Top-up to threshold</th><th>Stock level</th></tr></thead><tbody>
        {#each reorderRows as p (p.id)}
          <tr><td><strong>{p.name}</strong></td><td>{p.sku}</td><td>{p.available} {p.unit}</td><td>{p.reorderLevel} {p.unit}</td><td><strong>{p.topUpToThreshold} {p.unit}</strong></td><td><span class="status-pill danger">Reorder review</span></td></tr>
        {/each}
      </tbody></table></div>
    {/if}

    <div class="table-footer">Uses active batch quantities and excludes expired stock. This view does not create purchase orders or change inventory.</div>
  </section>
{/if}

{#if activeInventoryPanel==='intelligence' && authorized && !isReadOnlyStockViewer}
<section class="panel intelligence-panel">
  <div class="panel-title">
    <div><h2>Inventory & purchase intelligence</h2><p>Read-only analysis of completed sales, customer-return movements, stock batches and recorded purchase invoices.</p></div>
    <div class="intelligence-actions"><button class="secondary-action" onclick={()=>void loadStockIntelligence(true)} disabled={intelligenceLoading}>{intelligenceLoading?'Refreshing…':'Refresh data'}</button><button class="text-button" onclick={()=>setInventoryPanel('')}>Close</button></div>
  </div>
  {#if intelligenceLoading}
    <div class="empty-state">Loading the last 90 days of completed sales and 12 months of purchase-cost history…</div>
  {:else if intelligenceError}
    <div class="message error-message">{intelligenceError}</div>
  {:else if !intelligenceLoaded}
    <div class="empty-state">Select Refresh data to load sales and purchase history.</div>
  {:else}
    <div class="intelligence-summary">
      <div><span>Products with ≤14 days' cover</span><strong>{velocityProductsAtRisk}</strong></div>
      <div><span>90-day net units consumed</span><strong>{Math.round(salesVelocityRows.reduce((sum,row)=>sum+row.sold90,0)*100)/100}</strong></div>
      <div><span>Aged dead-stock value</span><strong>{intelligenceMoney(deadStockValue)}</strong></div>
      <div><span>Products with supplier comparisons</span><strong>{supplierPriceComparisonRows.length}</strong></div>
    </div>

    <section class="intelligence-section">
      <div class="intelligence-section-head"><div><h3>SKU sales velocity & stock consumption</h3><p>Net stock-unit consumption by original invoice date. Returns are matched to their original completed invoice; free items are shown separately and included in stock consumption.</p></div><span>7 / 30 / 90 days</span></div>
      {#if salesVelocityRows.length===0}<div class="empty-state">No completed sales or configured reorder exceptions were found in the last 90 days.</div>
      {:else}
        <div class="table-wrap"><table><thead><tr><th>Product / SKU</th><th>Consumed · 7d</th><th>Consumed · 30d</th><th>Consumed · 90d</th><th>Free · 90d</th><th>Returned · 90d</th><th>Stock</th><th>Daily avg.</th><th>Cover</th><th>Suggested top-up</th><th>Last sale</th></tr></thead><tbody>
          {#each salesVelocityRows as row (row.id)}<tr><td><strong>{row.name}</strong><small>{row.sku}</small></td><td>{Math.round(row.sold7*100)/100}</td><td>{Math.round(row.sold30*100)/100}</td><td>{Math.round(row.sold90*100)/100}</td><td>{Math.round(row.free90*100)/100}</td><td>{Math.round(row.returned90*100)/100}</td><td>{row.available} {row.unit}</td><td>{Math.round(row.dailyVelocity*100)/100}</td><td>{row.daysCover===null?'No demand':Math.round(row.daysCover*10)/10+' d'}</td><td><strong>{row.recommendedQty} {row.unit}</strong></td><td>{row.lastSaleDate||'—'}</td></tr>{/each}
        </tbody></table></div>
      {/if}
      <p class="intelligence-footnote">Quantities use the product's inventory stock unit, including POS loose-piece conversions. The 7-, 30- and 90-day windows include today and contain exactly that number of calendar days. The 90-day average includes zero-sale days. Suggested top-up targets the greater of the configured reorder threshold or 30 days of average demand, less currently available non-expired stock; review before ordering.</p>
    </section>
    <section class="intelligence-section">
      <div class="intelligence-section-head"><div><h3>Daily sales by SKU · last 14 days</h3><p>Expand a product to inspect daily net units, free units and returns. Returns are assigned to the original invoice date.</p></div><span>14 days</span></div>
      {#if unlinkedReturnMovements>0}<div class="message warning-message">{unlinkedReturnMovements} customer-return movement(s) could not be linked to a completed sales invoice and were excluded. Reconcile these before relying on reorder figures.</div>{/if}
      {#if salesVelocityRows.length===0}<div class="empty-state">No SKU-level daily activity is available for this period.</div>
      {:else}
        <div class="table-wrap"><table><thead><tr><th>Product / SKU</th><th>14-day net units</th><th>Daily detail</th></tr></thead><tbody>
          {#each salesVelocityRows as row (row.id)}<tr><td><strong>{row.name}</strong><small>{row.sku}</small></td><td>{Math.round(row.daily.reduce((sum,day)=>sum+day.net,0)*100)/100} {row.unit}</td><td><details class="daily-detail"><summary>View 14 days</summary><div class="table-wrap"><table><thead><tr><th>Date</th><th>Net consumed</th><th>Free units</th><th>Returns</th></tr></thead><tbody>{#each row.daily as day (day.date)}<tr><td>{day.date}</td><td>{Math.round(day.net*100)/100}</td><td>{Math.round(day.free*100)/100}</td><td>{Math.round(day.returned*100)/100}</td></tr>{/each}</tbody></table></div></details></td></tr>{/each}
        </tbody></table></div>
      {/if}
    </section>
    <section class="intelligence-section">
      <div class="intelligence-section-head"><div><h3>Daily store consumption · last 14 days</h3><p>All active SKUs combined, including free items and net of matched customer returns.</p></div><span>14 days</span></div>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Gross units</th><th>Free units</th><th>Returns</th><th>Net units consumed</th><th>Active SKUs</th></tr></thead><tbody>
        {#each dailySalesRows as day (day.date)}<tr><td>{day.date}</td><td>{Math.round(day.gross*100)/100}</td><td>{Math.round(day.free*100)/100}</td><td>{Math.round(day.returned*100)/100}</td><td><strong>{Math.round(day.net*100)/100}</strong></td><td>{day.skuCount}</td></tr>{/each}
      </tbody></table></div>
    </section>

    <section class="intelligence-section">
      <div class="intelligence-section-head"><div><h3>Dead-stock watch</h3><p>Stock received over 90 days ago with no recorded completed sale for that product in the last 90 days. Value uses remaining batch quantity × recorded unit cost.</p></div><span>{deadStockRows.length} products</span></div>
      {#if deadStockRows.length===0}
        <div class="empty-state">No aged stock without recent sales was identified.</div>
      {:else}
        <div class="table-wrap"><table><thead><tr><th>Product</th><th>Aged stock</th><th>Stock value at cost</th><th>Last sale</th></tr></thead><tbody>
          {#each deadStockRows as row (row.id)}
            <tr><td><strong>{row.name}</strong><small>{row.sku}</small></td><td>{row.agedUnits} {row.unit}</td><td><strong>{intelligenceMoney(row.agedValue)}</strong></td><td>{row.lastSaleDate||'No sale in 90 days'}</td></tr>
          {/each}
        </tbody></table></div>
      {/if}
    </section>

    <section class="intelligence-section">
      <div class="intelligence-section-head"><div><h3>Batch-wise purchase-cost trend</h3><p>Latest two recorded batch unit costs received within the last 12 months. This is a historical comparison, not a price recommendation.</p></div><span>{purchaseCostTrendRows.length} products</span></div>
      {#if purchaseCostTrendRows.length===0}
        <div class="empty-state">At least two recorded batch costs per product are needed to show a trend.</div>
      {:else}
        <div class="table-wrap"><table><thead><tr><th>Product</th><th>Previous cost</th><th>Latest cost</th><th>Change</th><th>Latest batch / supplier</th><th>Received</th></tr></thead><tbody>
          {#each purchaseCostTrendRows as row (row.id)}
            <tr><td><strong>{row.name}</strong><small>{row.sku}</small></td><td>{intelligenceMoney(row.previousCost)}</td><td>{intelligenceMoney(row.latestCost)}</td><td class:cost-up={row.change>0} class:cost-down={row.change<0}>{row.change>0?'+':''}{intelligenceMoney(row.change)} ({row.changePct>0?'+':''}{row.changePct.toFixed(1)}%)</td><td>{row.latestBatch||'—'}<small>{row.latestSupplier}</small></td><td>{row.latestDate}</td></tr>
          {/each}
        </tbody></table></div>
      {/if}
    </section>

    <section class="intelligence-section">
      <div class="intelligence-section-head"><div><h3>Supplier price comparison</h3><p>Latest recorded purchase-invoice unit cost per supplier, for each product, over the last 12 months.</p></div><span>{supplierPriceComparisonRows.length} products</span></div>
      {#if supplierPriceComparisonRows.length===0}
        <div class="empty-state">No products have purchase invoices from at least two suppliers in the last 12 months.</div>
      {:else}
        <div class="table-wrap"><table><thead><tr><th>Product</th><th>Lowest supplier cost</th><th>Highest supplier cost</th><th>Price spread</th><th>Suppliers compared</th></tr></thead><tbody>
          {#each supplierPriceComparisonRows as row (row.id)}
            <tr><td><strong>{row.name}</strong><small>{row.sku}</small></td><td>{row.low.supplierName}<small>{intelligenceMoney(row.low.unitCost)} · {row.low.invoiceDate}</small></td><td>{row.high.supplierName}<small>{intelligenceMoney(row.high.unitCost)} · {row.high.invoiceDate}</small></td><td>{intelligenceMoney(row.spread)}<small>{row.spreadPct.toFixed(1)}% above lowest</small></td><td>{row.supplierCount}</td></tr>
          {/each}
        </tbody></table></div>
      {/if}
    </section>
    <p class="intelligence-footnote">Sales velocity subtracts recorded customer returns (restocked and quarantined) within the same period. Purchase-cost comparisons use the unit costs recorded on batch and purchase-invoice lines. No stock, invoice, supplier or purchase-order records are changed by this report.</p>
  {/if}
</section>
{/if}

{#if showStockCount}
<section class="panel stock-count-panel">
  <div class="panel-title"><div><h2>Physical stock count</h2><p>Count each batch physically. Expected stock is a snapshot; no inventory changes occur until an authorized manager approves the submitted count.</p></div><button class="text-button" onclick={()=>setInventoryPanel('')}>Close</button></div>
  <div class="stock-count-progress" aria-label={`Count progress ${stockCountProgress}%`}><div class="stock-count-progress-label"><strong>{stockCountedLines} of {stockCountRows.length} batches counted</strong><span>{stockCountProgress}% complete</span></div><div class="stock-count-progress-track"><span style={`width:${stockCountProgress}%`}></span></div></div>
  <div class="stock-health-summary stock-count-kpis"><div><span>Batch lines</span><strong>{stockCountRows.length}</strong></div><div><span>Counted</span><strong>{stockCountedLines}</strong></div><div><span>Still to count</span><strong>{stockCountIncompleteLines}</strong></div><div><span>Variance lines</span><strong>{stockCountRows.filter(r=>r.countedQty.trim()!==''&&Number(r.countedQty)!==r.expectedQty).length}</strong></div><div><span>Net unit variance</span><strong class:count-positive={stockCountNetVariance>0} class:count-negative={stockCountNetVariance<0}>{stockCountNetVariance>0?'+':''}{stockCountNetVariance}</strong><small>{stockCountAbsoluteVariance} total units difference</small></div></div>
  {#if stockCountIncompleteLines>0 && stockCountSessionStatus==='draft'}<p class="count-guidance">Enter a physical quantity for every batch before submitting. Blank values are not treated as zero.</p>{/if}
  {#if stockCountRows.length}<div class="table-wrap stock-count-table-wrap"><table class="stock-count-table"><thead><tr><th>Product / SKU</th><th>Batch</th><th>System qty</th><th>Physical count</th><th>Variance</th></tr></thead><tbody>{#each stockCountRows as line,i (line.batchId)}<tr><td><strong>{line.productName}</strong><small>{line.sku}</small></td><td>{line.batchNo}</td><td>{line.expectedQty}</td><td><input aria-label={`Physical counted quantity for ${line.productName}, batch ${line.batchNo}`} type="number" min="0" step="1" inputmode="numeric" value={line.countedQty} disabled={stockCountSessionStatus==='submitted'} oninput={e=>{stockCountRows[i].countedQty=e.currentTarget.value;stockCountRows=[...stockCountRows];}} /></td><td>{line.countedQty.trim()===''?'—':Number(line.countedQty)-line.expectedQty}</td></tr>{/each}</tbody></table></div>{/if}
  <label class="count-remarks">Count remarks *<textarea rows="3" bind:value={stockCountRemarks} disabled={stockCountSessionStatus==='submitted'} placeholder="Who counted, area/shelf, recount notes…"></textarea></label>
  {#if stockCountSessionStatus==='draft'}<div class="actions"><button class="secondary-action" onclick={()=>saveStockCount(false)} disabled={stockCountSaving}>Save draft</button><button class="primary-action" onclick={()=>saveStockCount(true)} disabled={stockCountSaving}>Submit for approval</button></div>{:else if stockCountSessionStatus==='submitted'}<p class="hint">Submitted and locked for counting. Review variances before approval. Approval will update batch stock, POS stock and stock history together.</p>{#if canApproveStockCount}<div class="actions"><button class="primary-action" onclick={approveStockCount} disabled={stockCountSaving}>Approve & post variances</button></div>{/if}{/if}
</section>
{/if}

{#if error}<div class="message error-message">{error}</div>{/if}
{#if notice}<div class="message success-message">{notice}</div>{/if}

{#if showIssue}
  <section class="panel receive-panel">
    <div class="panel-title"><div><h2>Issue stock</h2><p>Stock is deducted from earliest-expiry eligible batches first (FEFO).</p></div><button class="text-button" onclick={()=>setInventoryPanel('')}>Close</button></div>
    <div class="inventory-form-grid">
      <label><span>Product *</span><select bind:value={issueForm.productId}><option value="">Select product</option>{#each products as p}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label>
      <label><span>Quantity to issue *</span><input type="number" min="1" step="1" bind:value={issueForm.quantity} /></label>
      <label><span>Issue date *</span><input type="date" bind:value={issueForm.movementDate} /></label>
      <label><span>Sales channel *</span><select bind:value={issueForm.channel}><option value="store">Store</option><option value="b2b">B2B</option><option value="online">Online / D2C</option></select></label>
      <label><span>Invoice / reference number</span><input bind:value={issueForm.referenceNo} placeholder="Invoice number" /></label>
      <label><span>Note</span><input bind:value={issueForm.note} placeholder="Optional reason / note" /></label>
    </div>
    <p class="form-hint">Expired stock is excluded. If the requested quantity spans multiple batches, each deduction is recorded separately in movement history. This is a manual issue workflow and is not yet connected to POS invoices.</p>
    <div class="form-actions"><button class="secondary-action" onclick={()=>setInventoryPanel('')}>Cancel</button><button class="primary-action" onclick={issueStock} disabled={issuing}>{issuing ? 'Issuing…' : 'Confirm stock issue'}</button></div>
  </section>
{/if}

{#if showReceive}
  <section class="panel receive-panel">
    <div class="panel-title"><div><h2>Receive new batch</h2><p>Each batch is recorded separately. Existing batches are not overwritten.</p></div><button class="text-button" onclick={()=>setInventoryPanel('')}>Close</button></div>
    <div class="inventory-form-grid">
      <label><span>Product *</span><select bind:value={form.productId} onchange={() => { const p = selectedProduct; if (p) form.unitCost = p.purchaseCost; }}><option value="">Select product</option>{#each products as p}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label>
      <label><span>Batch number *</span><input bind:value={form.batchNo} placeholder="Enter manufacturer batch number" /></label>
      <label><span>Quantity received *</span><input type="number" min="1" step="1" bind:value={form.quantity} /></label>
      <label><span>Manufacturing date</span><input type="date" bind:value={form.mfgDate} /></label>
      <label><span>Expiry date{selectedProduct?.expiryTracking ? ' *' : ''}</span><input type="date" bind:value={form.expiryDate} /></label>
      <label><span>Received date *</span><input type="date" bind:value={form.receivedDate} /></label>
      <label><span>Purchase cost per unit (₹) *</span><input type="number" min="0" step="0.01" bind:value={form.unitCost} /></label>
      <label><span>Supplier</span><select value={form.supplierId} onchange={e => { form.supplierId = e.currentTarget.value; form.supplier = suppliers.find(s => s.id === form.supplierId)?.name ?? ''; }}><option value="">Select supplier (optional)</option>{#each suppliers as s}<option value={s.id}>{s.name} · {s.supplierCode}</option>{/each}</select></label>
      <label><span>Invoice / reference number</span><input bind:value={form.referenceNo} placeholder="Supplier invoice number" /></label>
    </div>
    {#if selectedProduct}<p class="form-hint">Unit: {selectedProduct.unit} · Product reorder level: {selectedProduct.reorderLevel} · Batch tracking: {selectedProduct.batchTracking ? 'On' : 'Off'} · Expiry tracking: {selectedProduct.expiryTracking ? 'On' : 'Off'}</p>{/if}
    <div class="form-actions"><button class="secondary-action" onclick={()=>setInventoryPanel('')}>Cancel</button><button class="primary-action" onclick={receiveStock} disabled={saving}>{saving ? 'Recording…' : 'Save inward stock'}</button></div>
  </section>
{/if}

{#if showStockHealth}
<section class="panel batch-panel stock-health-panel">
  <div class="panel-title"><div><h2>Stock expiry & ageing report</h2><p>Read-only risk view based on remaining quantity, expiry date and received date. No stock is changed by this report.</p></div><button class="text-button" onclick={()=>setInventoryPanel('')}>Close report</button></div>
  <div class="stock-health-summary">
    <div><span>Expired stock · units</span><strong class:danger-text={expiredStockUnits > 0}>{expiredStockUnits}</strong></div>
    <div><span>Expiring in 30 days · units</span><strong>{expiring30Units}</strong></div>
    <div><span>Stock held over 90 days · units</span><strong>{aged90Units}</strong></div>
  </div>
  <div class="product-toolbar"><select bind:value={stockHealthFilter}><option value="all">All stock risks</option><option value="expired">Expired</option><option value="0–30 days">0–30 days</option><option value="31–60 days">31–60 days</option><option value="61–90 days">61–90 days</option><option value="over 90 days">Over 90 days</option><option value="no expiry">No expiry date</option><option value="unknown">Received date unknown</option></select></div>
  {#if stockHealthRows.length === 0}
    <div class="empty-state">No stock batches match this report filter.</div>
  {:else}
    <div class="table-scroll"><table class="batch-table"><thead><tr><th>Product / SKU</th><th>Batch</th><th>Available</th><th>Expiry</th><th>Expiry window</th><th>Received</th><th>Stock age</th></tr></thead><tbody>
      {#each stockHealthRows as b (b.id)}
        <tr><td><strong>{b.productName}</strong><small>{b.sku}</small></td><td>{b.batchNo || '—'}</td><td><strong>{b.remainingQty} {products.find(p => p.id === b.productId)?.unit ?? 'units'}</strong></td><td>{b.expiryDate || 'Not recorded'}</td><td><span class="status-pill" class:danger={b.expiryGroup==='expired'} class:warning={b.expiryGroup==='0–30 days'||b.expiryGroup==='31–60 days'}>{b.expiryGroup}{b.daysToExpiry !== null && b.daysToExpiry >= 0 ? ` · ${b.daysToExpiry}d` : ''}</span></td><td>{b.receivedDate || '—'}</td><td>{b.ageGroup}{b.ageDays !== null ? ` · ${b.ageDays}d` : ''}</td></tr>
      {/each}
    </tbody></table></div>
  {/if}
  <div class="table-footer">Showing {stockHealthRows.length} stock batches · Read-only report · No automatic stock adjustment</div>
</section>
{/if}
<section class="panel batch-panel">
  <div class="product-toolbar">
    <input class="product-search" bind:value={search} placeholder={isReadOnlyStockViewer ? 'Search product, SKU or batch…' : 'Search product, SKU, batch, supplier…'} />
    <select bind:value={statusFilter}><option value="all">All batches</option><option value="available">Available</option><option value="near expiry">Near expiry</option><option value="expired">Expired</option><option value="depleted">Depleted</option></select>
    <button class="secondary-action" onclick={loadData}>Refresh</button>
  </div>
  {#if loading}
    <div class="empty-state">Loading batch inventory…</div>
  {:else if !authorized}
    <div class="empty-state"><strong>Inventory unavailable</strong><span>Check your sign-in and Firestore permissions.</span></div>
  {:else if batches.length === 0}
    <div class="empty-state"><strong>No stock batches recorded</strong><span>Receive your first batch to establish opening inventory. Product Master quantities are not treated as stock.</span></div>
  {:else if filtered.length === 0}
    <div class="empty-state"><strong>No matching batches</strong><span>Change your search or status filter.</span></div>
  {:else}
    <div class="table-scroll"><table class="batch-table">
      <thead><tr><th>Product / SKU</th><th>Batch</th>{#if !isReadOnlyStockViewer}<th>MFG</th>{/if}<th>Expiry</th>{#if !isReadOnlyStockViewer}<th>Received</th>{/if}<th>Available</th>{#if !isReadOnlyStockViewer}<th>Unit cost</th><th>Stock value</th>{/if}<th>Status</th></tr></thead>
      <tbody>{#each filtered as b (b.id)}
        <tr>
          <td><strong>{b.productName}</strong><small>{b.sku}</small></td><td>{b.batchNo}</td>
          {#if !isReadOnlyStockViewer}<td>{b.mfgDate || '—'}</td>{/if}<td>{b.expiryDate || '—'}</td>{#if !isReadOnlyStockViewer}<td>{b.quantityReceived}</td>{/if}
          <td><strong>{b.remainingQty} {products.find(p => p.id === b.productId)?.unit ?? 'units'}</strong></td>{#if !isReadOnlyStockViewer}<td>₹{b.unitCost.toFixed(2)}</td>
          <td>₹{(b.remainingQty * b.unitCost).toLocaleString('en-IN',{maximumFractionDigits:2})}</td>{/if}
          <td><span class="status-pill" class:warning={batchStatus(b)==='near expiry'} class:danger={batchStatus(b)==='expired'} class:muted-pill={batchStatus(b)==='depleted'}>{batchStatus(b)}</span></td>
        </tr>
      {/each}</tbody>
    </table></div>
  {/if}
  <div class="table-footer">Showing {filtered.length} of {batches.length} batches · Firestore-backed</div>
</section>
{#if !isReadOnlyStockViewer && showMovementHistory}<section class="panel batch-panel movement-history-panel">
  <div class="panel-title"><div><h2>Inventory timeline & history</h2><p>Search and review recorded stock movements, including receipts, issues, sales and RTO reconciliation.</p></div><button class="text-button" onclick={()=>setInventoryPanel('')}>Close history</button></div>
  <div class="movement-toolbar">
    <input class="product-search" bind:value={movementSearch} placeholder="Search product, SKU, batch, invoice or remarks…" />
    <select bind:value={movementTypeFilter}><option value="all">All movement types</option>{#each [...new Set(movements.map(m => m.type).filter(Boolean))].sort() as t}<option value={t}>{t.replace(/_/g,' ')}</option>{/each}</select>
    <div class="movement-view-switch"><button class:active={movementView==='timeline'} onclick={() => movementView='timeline'}>Timeline</button><button class:active={movementView==='table'} onclick={() => movementView='table'}>Table</button></div>
  </div>
  {#if filteredMovements.length === 0}
    <div class="empty-state">No stock movements match this filter.</div>
  {:else if movementView === 'timeline'}
    <div class="movement-timeline">{#each filteredMovements as m (m.id)}
      <article class="movement-event"><div class="movement-event-rail"><span class="movement-dot" class:out={m.type==='sales_out'||m.type==='manual_issue'||m.type==='supplier_return'}></span></div><div class="movement-event-content"><div class="movement-event-top"><strong>{m.productName} <small>{m.sku}</small></strong><span class="status-pill" class:danger={m.type==='sales_out'||m.type==='manual_issue'}>{m.type.replace(/_/g,' ')}</span></div><p><b>{m.type==='sales_out'||m.type==='manual_issue'||m.type==='supplier_return'?'−':'+'}{m.quantity}</b> units · Batch {m.batchNo||'—'} · {m.movementDate||'Date unavailable'}</p><div class="movement-event-meta">Source: {(m.sourceType||'legacy / unclassified').replace(/_/g,' ')} · {m.sourceDocumentNo||m.referenceNo||'No document reference'}{m.sourceId?` · Record ${m.sourceId}`:''}{m.note ? ` · ${m.note}` : ''}</div></div></article>
    {/each}</div>
  {:else}
    <div class="table-scroll"><table class="batch-table"><thead><tr><th>Date</th><th>Movement</th><th>Product / SKU</th><th>Batch</th><th>Quantity</th><th>Source</th><th>Source record</th><th>Note</th></tr></thead><tbody>
      {#each filteredMovements as m (m.id)}<tr><td>{m.movementDate || '—'}</td><td><span class="status-pill" class:danger={m.type === 'sales_out'}>{m.type.replace(/_/g,' ')}</span></td><td><strong>{m.productName}</strong><small>{m.sku}</small></td><td>{m.batchNo || '—'}</td><td>{m.type === 'sales_out' ? '−' : '+'}{m.quantity}</td><td>{m.sourceDocumentNo || m.referenceNo || '—'}</td><td>{m.sourceType ? m.sourceType.replace(/_/g,' ') : 'Legacy'}{m.sourceId ? ` · ${m.sourceId}` : ''}</td><td>{m.note || '—'}</td></tr>{/each}
    </tbody></table></div>
  {/if}
  <div class="table-footer">Showing {filteredMovements.length} matching records · Maximum 250 loaded records · Append-only movement log.</div>
</section>{/if}
{#if !isReadOnlyStockViewer}<section class="panel inventory-note"><strong>Stock integrity</strong><p>Inventory batches are the stock ledger; POS batches are a restricted saleable-stock projection. Reconciliation is read-only and never repairs missing or mismatched records automatically. Stock corrections must be supported by an approved source transaction.</p></section>{/if}
</div>
