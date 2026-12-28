<script lang="ts">
  import { onMount } from 'svelte';
  import { canAccessModule, isInventoryProjectionViewer } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import {
    addDoc, collection, doc, getDoc, getDocs, query, where, runTransaction, serverTimestamp, writeBatch, updateDoc
  } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { isValidStockMovementQuantity } from './stockMovementValidation.mjs';
  import { buildSalesIntelligence } from './salesIntelligence.mjs';
  import OpeningStock from './OpeningStock.svelte';
  import BulkWarehouseTransfer from './BulkWarehouseTransfer.svelte';

  type Product = { id: string; sku: string; name: string; unit: string; purchaseCost: number; reorderLevel: number; batchTracking: boolean; expiryTracking: boolean; status: string };
  type SupplierOption = { id: string; name: string; supplierCode: string; status: string };
  type Movement = { id: string; type: string; batchId:string; productId:string; productName: string; sku: string; batchNo: string; quantity: number; movementDate: string; referenceNo: string; sourceType:string; sourceId:string; sourceDocumentNo:string; note: string; createdBy: string };
  type Batch = {
    id: string; productId: string; productName: string; sku: string; batchNo: string;
    mfgDate: string; expiryDate: string; receivedDate: string; supplier: string;
    referenceNo: string; quantityReceived: number; remainingQty: number; unitCost: number;
    status: string; warehouseId?:string; warehouseType?:string; warehouseName?:string; exhibitionId?:string; openingStockClosed?:boolean;
    purchaseInvoiceId?:string; purchaseNo?:string; supplierInvoiceNo?:string; goodsReceiptId?:string; receiptNo?:string;
  };

  let products = $state<Product[]>([]);
  let suppliers = $state<SupplierOption[]>([]);
  let batches = $state<Batch[]>([]);
  let warehouseMaster=$state<Record<string,any>>({});
  function manualIssueWarehouse(channel:string):string|null{
    const gate=warehouseMaster.channelIsolation;
    if(gate===undefined)return null;
    if(!gate||typeof gate!=='object'||Array.isArray(gate)||gate.version!==1||gate.status!=='active')throw new Error('Warehouse isolation configuration requires review.');
    const target=channel==='b2b'?gate.b2bWarehouse:channel;
    if(!['store','online','exhibition'].includes(target))throw new Error('Warehouse policy is not yet configured for this issue.');
    const loc=warehouseMaster.locations?.[target];if(loc?.id!==target||loc?.type!==target||loc?.status!=='active')throw new Error('Required warehouse is inactive or needs review.');
    return target;
  }
  const legacyReceiveBlocked=()=>warehouseMaster.channelIsolation!==undefined;
  const legacyReceiveMessage='Warehouse isolation is active. Use Purchases for new supplier bills, or ask Inventory management for approved stock adjustments; legacy unassigned Receive is disabled.';
  let movements = $state<Movement[]>([]);
  let movementsLoaded=$state(false),movementsLoading=$state(false),movementsError=$state('');
  let rtoLoaded=$state(false),rtoLoading=$state(false),rtoError=$state('');
  let dataGeneration=0, dataUid='', disposed=false;
  let movementRead:Promise<boolean>|null=null,rtoRead:Promise<void>|null=null;
  const sameLoad=(generation:number,uid:string)=>!disposed&&dataGeneration===generation&&auth?.currentUser?.uid===uid;
  const coreReady=()=>authorized&&!loading&&!!dataUid&&auth?.currentUser?.uid===dataUid;
  const canReadSecondary=()=>coreReady()&&!isReadOnlyStockViewer;
  function resetSecondary(){
    movementRead=null;rtoRead=null;movements=[];movementsLoaded=false;movementsLoading=false;movementsError='';
    rtoOrders=[];rtoLoaded=false;rtoLoading=false;rtoError='';selectedRto=null;selectedRtoAllocations=[];
    intelligenceSales=[];intelligencePurchases=[];intelligenceLoaded=false;intelligenceLoading=false;intelligenceError='';
  }
  let intelligenceSales = $state<IntelligenceSale[]>([]);
  let intelligencePurchases = $state<IntelligencePurchase[]>([]);
  let intelligenceLoaded = $state(false);
  let intelligenceLoading = $state(false);
  let intelligenceError = $state('');
  type IntelligenceSaleItem = { productId?:string; quantity?:number; stockQuantity?:number; saleUnit?:string; piecesPerPack?:number; isFree?:boolean; lineType?:string };
  type IntelligenceSale = { id:string; invoiceNo:string; saleDate:string; status:string; items:IntelligenceSaleItem[] };
  type IntelligencePurchaseItem = { productId?:string; unitCost?:number; quantity?:number };
  type IntelligencePurchase = { id:string; invoiceDate:string; supplierId:string; supplierName:string; status:string; items:IntelligencePurchaseItem[] };
  type PosStockProjection = { id:string; productId:string; batchNo:string; remainingQty:number; status:string; warehouseId?:string; warehouseType?:string; expiryDate?:string; exhibitionId?:string; openingStockClosed?:boolean };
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
  let showBulkTransfer=$state(false),bulkTransferPending=$state(false),bulkTransferUid=$state('');
  type BulkWarehouse='store'|'exhibition'|'online';
  let bulkTransferSource=$state<BulkWarehouse>('store');
  function restoreBulkTransfer(uid:string){
    if(bulkTransferUid!==uid){showBulkTransfer=false;bulkTransferPending=false;bulkTransferUid=uid;}
    try{if(localStorage.getItem('wellwith:warehouse-bulk-transfer:'+uid)){bulkTransferPending=true;showBulkTransfer=true;activeInventoryPanel='warehouses';}}catch{bulkTransferPending=true;showBulkTransfer=true;}
  }
  function bulkMarkerExists(){const uid=auth?.currentUser?.uid;if(!uid)return false;try{return !!localStorage.getItem('wellwith:warehouse-bulk-transfer:'+uid);}catch{return true;}}
  function syncBulkMarker(e:StorageEvent){const uid=auth?.currentUser?.uid;if(!uid||e.key!=='wellwith:warehouse-bulk-transfer:'+uid||!canReconcileRto)return;if(bulkMarkerExists())restoreBulkTransfer(uid);else if(!showBulkTransfer)bulkTransferPending=false;}
  function openBulkTransfer(){
    if(!coreReady())return;
    if(!canReconcileRto||!auth?.currentUser)return;
    if(pendingWarehouseTransfer||pendingManualIssue||transferRecoveryBlocked||issueRecoveryBlocked||stockTransferSaving){error='Resolve the pending stock operation before starting a bulk transfer.';return;}
    bulkTransferUid=auth.currentUser.uid;bulkTransferSource=['store','exhibition','online'].includes(warehouseFilter)?warehouseFilter as BulkWarehouse:'store';showBulkTransfer=true;showStockTransfer=false;
  }

  type TransferPayload={action:'warehouse_transfer';transferId:string;sourceBatchId:string;destination:string;quantity:number;movementDate:string;note:string};
  let pendingWarehouseTransfer=$state<{uid:string;payload:TransferPayload}|null>(null);
  let transferRecoveryBlocked=$state(false);
  const transferKey=(uid:string)=>'wellwith:warehouse-transfer:'+uid;
  function exposeWarehouseRetry(){
    if(!pendingWarehouseTransfer)return;
    const p=pendingWarehouseTransfer.payload;
    stockTransferForm={batchId:p.sourceBatchId,destination:p.destination,quantity:String(p.quantity),movementDate:p.movementDate,note:p.note};
    activeInventoryPanel='warehouses';showStockTransfer=true;
  }
  function restoreWarehouseTransfer(uid:string){
    if(pendingWarehouseTransfer?.uid===uid)return;
    pendingWarehouseTransfer=null;transferRecoveryBlocked=false;showStockTransfer=false;
    try{
      const raw=sessionStorage.getItem(transferKey(uid));if(!raw)return;
      const parsed=JSON.parse(raw),p=parsed?.payload;
      if(parsed.uid!==uid||!p||p.action!=='warehouse_transfer'||typeof p.transferId!=='string'||!p.transferId||typeof p.sourceBatchId!=='string'||!p.sourceBatchId||!['store','exhibition','online'].includes(p.destination)||!Number.isSafeInteger(p.quantity)||p.quantity<=0||typeof p.movementDate!=='string'||typeof p.note!=='string')throw new Error('Invalid recovery marker');
      pendingWarehouseTransfer={uid,payload:p};exposeWarehouseRetry();
    }catch{transferRecoveryBlocked=true;error='Warehouse transfer recovery is unavailable. Review the ledger before another transfer.';}
  }
  function clearWarehouseTransfer(uid:string){sessionStorage.removeItem(transferKey(uid));pendingWarehouseTransfer=null;transferRecoveryBlocked=false;}

  let showStockTransfer = $state(false);
  let stockTransferForm = $state({batchId:'',destination:'exhibition',quantity:'',movementDate:new Date().toISOString().slice(0,10),note:''});

  type ManualIssuePayload={requestId:string;productId:string;quantity:number;movementDate:string;channel:string;referenceNo:string;note:string};
  let pendingManualIssue=$state<{uid:string;payload:ManualIssuePayload}|null>(null);
  let issueRecoveryBlocked=$state(false);
  const issueKey=(uid:string)=>'wellwith:manual-stock-issue:'+uid;
  function exposeManualIssueRetry(){
    if(!pendingManualIssue)return;
    const p=pendingManualIssue.payload;
    issueForm={productId:p.productId,quantity:p.quantity,movementDate:p.movementDate,channel:p.channel,referenceNo:p.referenceNo,note:p.note};
    setInventoryPanel('issue');
  }
  function restoreManualIssue(uid:string){
    if(pendingManualIssue?.uid===uid)return;
    pendingManualIssue=null;issueRecoveryBlocked=false;
    try{
      const raw=sessionStorage.getItem(issueKey(uid));if(!raw)return;
      const p=JSON.parse(raw);
      const v=p?.payload;
      if(p.uid!==uid||!v||typeof v.requestId!=='string'||!v.requestId||typeof v.productId!=='string'||!v.productId||!Number.isSafeInteger(v.quantity)||v.quantity<=0||typeof v.movementDate!=='string'||!['store','b2b','online'].includes(v.channel)||typeof v.referenceNo!=='string'||typeof v.note!=='string')throw new Error('Invalid issue recovery');
      pendingManualIssue={uid,payload:v};exposeManualIssueRetry();
    }catch{issueRecoveryBlocked=true;error='Stock issue recovery is unavailable. Review the ledger before another issue.';}
  }
  function clearManualIssue(uid:string){sessionStorage.removeItem(issueKey(uid));pendingManualIssue=null;issueRecoveryBlocked=false;}
  let currentRole = $state('');
  const canReconcileRto = $derived(['super_admin','owner','manager','inventory_manager'].includes(currentRole));
  let loading = $state(true);
  let saving = $state(false);
  let authorized = $state(false);
  const isReadOnlyStockViewer = $derived(isInventoryProjectionViewer(currentRole));
  let error = $state('');
  let notice = $state('');
  let search = $state('');
  let statusFilter = $state('all');
  let activeInventoryPanel = $state('');
  let inventoryMoreOpen = $state(false);
  const toolLabels:Record<string,string>={receive:'Receive',issue:'Issue',reorder:'Reorder',intelligence:'Intelligence',expiry:'Expiry & ageing',history:'History',count:'Stock count',audit:'Audit',operations:'Returns & approvals'};
  let warehouseFilter = $state('store');
  let warehouseSearch = $state('');
  let showMovementHistory = $state(false);
  let showStockHealth = $state(false);
  let showReorderPlanner = $state(false);
  let showStockCount = $state(false);
  let stockCountRows = $state<{batchId:string;productId:string;productName:string;sku:string;batchNo:string;expectedQty:number;countedQty:string}[]>([]);
  let stockCountSessionId = $state('');
  let stockCountUpdatedAt=$state<number|null>(null);
  let stockCountLastSaveRequestId=$state('');
  let stockCountDate=$state(new Date().toISOString().slice(0,10));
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
  const transferSourceBatch = $derived(batches.find(b => b.id === stockTransferForm.batchId));
  const totalUnits = $derived(batches.reduce((sum, b) => sum + (batchStatus(b) === 'depleted' || batchStatus(b) === 'expired' ? 0 : Math.max(0, b.remainingQty)), 0));
  function warehouseKey(batch:Batch) {
    const raw=String(batch.warehouseType||batch.warehouseId||'').toLowerCase().replace(/[^a-z]/g,'');
    if(raw.includes('exhibition')) return 'exhibition';
    if(raw.includes('online')||raw.includes('ecommerce')||raw.includes('ecom')) return 'online';
    if(raw==='store'||raw.includes('storewarehouse')||raw==='physicalstore') return 'store';
    return 'unassigned';
  }
  const warehouseBatchRows = $derived(batches.filter(b=>warehouseKey(b)===warehouseFilter && b.remainingQty>0)
    .filter(b=>{const q=warehouseSearch.trim().toLowerCase();return !q||[b.productName,b.sku,b.batchNo,b.supplier].some(v=>v.toLowerCase().includes(q));})
    .sort((a,b)=>a.productName.localeCompare(b.productName)||(a.expiryDate||'9999').localeCompare(b.expiryDate||'9999')));
  const warehouseTotals = $derived.by(()=>{
    const keys=['store','exhibition','online','unassigned'] as const;
    const result:Record<string,{units:number;value:number;batches:number;expiredUnits:number}>={};
    for(const key of keys){
      const rows=batches.filter(b=>warehouseKey(b)===key&&b.remainingQty>0);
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

  async function ensureMovements():Promise<boolean>{
    if(!db||!canReadSecondary())return false;
    if(movementsLoaded)return true;
    if(movementRead)return movementRead;
    const generation=dataGeneration,uid=dataUid;
    movementsLoading=true;movementsError='';
    const work=(async()=>{
      try{
        const movementSnap=await getDocs(collection(db!,'inventoryMovements'));
        if(!sameLoad(generation,uid)||!canReadSecondary())return false;
        const nextMovements = movementSnap.docs.map(d => { const v = d.data(); return { id: d.id, type: String(v.type ?? ''), batchId:String(v.batchId ?? ''), productId:String(v.productId ?? ''), productName: String(v.productName ?? ''), sku: String(v.sku ?? ''), batchNo: String(v.batchNo ?? ''), quantity: Number(v.quantity ?? 0), movementDate: String(v.movementDate ?? ''), referenceNo: String(v.referenceNo ?? ''), sourceType:String(v.sourceType??''), sourceId:String(v.sourceId??''), sourceDocumentNo:String(v.sourceDocumentNo??''), note: String(v.note ?? '') , createdBy: String(v.createdBy ?? '') }; }).sort((a,b) => b.movementDate.localeCompare(a.movementDate));
        movements=nextMovements;movementsLoaded=true;return true;
      }catch(e){
        if(sameLoad(generation,uid))movementsError=e instanceof Error?e.message:'Movement history unavailable.';
        return false;
      }finally{
        if(sameLoad(generation,uid)){movementsLoading=false;movementRead=null;}
      }
    })();
    movementRead=work;
    return work;
  }

  async function loadRtoOrders(){
    if(!db||!canReadSecondary()||!canReconcileRto||rtoLoaded)return;
    if(rtoRead)return rtoRead;
    const generation=dataGeneration,uid=dataUid;
    rtoLoading=true;rtoError='';
    const work=(async()=>{
      try{
        if(!await ensureMovements())throw new Error('Original stock movement evidence is unavailable. Retry before reviewing returned shipments.');
        if(!sameLoad(generation,uid)||!canReadSecondary())return;
        const rtoSnap=await getDocs(query(collection(db!,'dispatchOrders'),where('status','==','returned')));
        if(!sameLoad(generation,uid)||!canReadSecondary())return;
        const rtoCandidates = rtoSnap.docs.map(d => { const v=d.data(); return {
          id:d.id, saleId:String(v.saleId ?? d.id), invoiceNo:String(v.invoiceNo ?? d.id),
          recipientName:String(v.recipientName ?? ''), rtoReason:String(v.rtoReason ?? ''),
          rtoStatus:String(v.rtoStatus ?? 'not_started'), rtoReceivedCondition:String(v.rtoReceivedCondition ?? ''),
          rtoStockDisposition:String(v.rtoStockDisposition ?? '')
        }; }).filter(r => ['received','inspected','closed'].includes(r.rtoStatus));
        // Keep an RTO in the queue only while at least one original sales-out
        // movement still has an unreconciled quantity. RTO stage "closed" alone
        // does not mean inventory reconciliation is complete.
        const sourceRows=[...movements];
        const remainingRtoOrders = await Promise.all(rtoCandidates.map(async order => {
          const sourceMovements = sourceRows.filter(m => m.type === 'sales_out' && m.referenceNo === order.invoiceNo);
          if (sourceMovements.length === 0) return false;
          const remainingChecks = await Promise.all(sourceMovements.map(async movement => {
            if(!sameLoad(generation,uid)||!canReadSecondary())return false;
            const progress = await getDoc(doc(db!, 'rtoStockReceiptProgress', movement.id));
            const receivedQty = progress.exists() ? Number(progress.data().receivedQty ?? 0) : 0;
            return Math.max(0, Number(movement.quantity ?? 0) - receivedQty) > 0;
          }));
          return remainingChecks.some(Boolean);
        }));

        if(!sameLoad(generation,uid)||!canReadSecondary())return;
        rtoOrders=rtoCandidates.filter((_,index)=>remainingRtoOrders[index]);rtoLoaded=true;
      }catch(e){
        if(sameLoad(generation,uid))rtoError=e instanceof Error?e.message:'Returned shipment evidence unavailable.';
      }finally{
        if(sameLoad(generation,uid)){rtoLoading=false;rtoRead=null;}
      }
    })();
    rtoRead=work;
    return work;
  }

  async function loadData() {
    const generation=++dataGeneration,uid=auth?.currentUser?.uid??'';
    const sameAccount=!!uid&&dataUid===uid&&authorized;
    resetSecondary();
    error = '';
    if (!sameAccount){
      authorized=false;currentRole='';dataUid='';products=[];batches=[];suppliers=[];posStockProjection=[];pendingStockCounts=[];warehouseMaster={};
      setInventoryPanel('');
    }
    if (!db || !uid) {
      authorized = false; loading = false;
      error = 'Sign in with an active account assigned to Inventory access.';
      return;
    }
    loading = true;
    try {
      const profile = await getDoc(doc(db!, 'users', uid));
      if(!sameLoad(generation,uid))return;
      if (!profile.exists() || !canAccessModule(profile.data().role, 'inventory') || profile.data().status !== 'active') {
        throw new Error('Your assigned role does not have access to Inventory.');
      }
      const role=String(profile.data().role??''),readOnly=isInventoryProjectionViewer(role);
      if(currentRole&&currentRole!==role){authorized=false;currentRole='';setInventoryPanel('');}
      // Keep the original complete operational stock prerequisites together.
      // Only historical movements and returned-shipment review are deferred.
      const nextWarehouse=(await getDoc(doc(db!,'businessSettings','warehouseLocations'))).data()??{};
      if(!sameLoad(generation,uid))return;
      let nextCounts:typeof pendingStockCounts=[];
      if (['super_admin','owner','manager'].includes(role)) {
        const countSnap=await getDocs(query(collection(db!,'inventoryCounts'),where('status','==','submitted')));
        if(!sameLoad(generation,uid))return;
        nextCounts=countSnap.docs.map(d=>({id:d.id,countDate:String(d.data().countDate??''),createdBy:String(d.data().createdBy??''),remarks:String(d.data().remarks??''),lines:Array.isArray(d.data().lines)?d.data().lines:[]}));
      }
      const productSnap=await getDocs(collection(db!,'products'));
      if(!sameLoad(generation,uid))return;
      const nextProducts = productSnap.docs.map(d => {
        const v = d.data();
        return {
          id: d.id, sku: String(v.sku ?? ''), name: String(v.name ?? ''),
          unit: String(v.unit ?? 'pcs'), purchaseCost: readOnly ? 0 : Number(v.purchaseCost ?? 0),
          reorderLevel: Number(v.reorderLevel ?? 0), batchTracking: v.batchTracking !== false,
          expiryTracking: v.expiryTracking === true, status: String(v.status ?? 'active')
        };
      }).filter(p => p.status === 'active').sort((a,b) => a.name.localeCompare(b.name));


      let nextBatches:Batch[]=[],nextSuppliers:SupplierOption[]=[],nextProjection:PosStockProjection[]=[];
      if (readOnly) {
        // Quantity-only roles never request sensitive ledger, suppliers, movement or RTO data.
        const posStockSnap=await getDocs(collection(db!,'posStockBatches'));
        if(!sameLoad(generation,uid))return;
        nextBatches = posStockSnap.docs.map(d => {
          const v = d.data();
          return {
            id: d.id, productId: String(v.productId ?? ''), productName: String(v.productName ?? ''),
            sku: String(v.sku ?? ''), batchNo: String(v.batchNo ?? ''), mfgDate: '',
            expiryDate: String(v.expiryDate ?? ''), receivedDate: String(v.receivedDate ?? ''),
            supplier: '', referenceNo: '', quantityReceived: 0, remainingQty: Number(v.remainingQty ?? 0),
            unitCost: 0, status: String(v.status ?? 'active'), warehouseId:String(v.warehouseId??''), warehouseType:String(v.warehouseType??''), warehouseName:String(v.warehouseName??''),exhibitionId:String(v.exhibitionId??''),openingStockClosed:'openingStockClosedId' in v
          };
        }).sort((a,b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));

      } else {
        const [batchSnap,supplierSnap]=await Promise.all([
          getDocs(collection(db!,'inventoryBatches')),getDocs(collection(db!,'suppliers'))
        ]);
        if(!sameLoad(generation,uid))return;
        nextSuppliers = supplierSnap.docs.map(d => ({ id:d.id, name:String(d.data().name ?? ''), supplierCode:String(d.data().supplierCode ?? ''), status:String(d.data().status ?? 'active') })).filter(s => s.status === 'active').sort((a,b) => a.name.localeCompare(b.name));
        nextBatches = batchSnap.docs.map(d => {
          const v = d.data();
          return {
            id: d.id, productId: String(v.productId ?? ''), productName: String(v.productName ?? ''),
            sku: String(v.sku ?? ''), batchNo: String(v.batchNo ?? ''),
            mfgDate: String(v.mfgDate ?? ''), expiryDate: String(v.expiryDate ?? ''),
            receivedDate: String(v.receivedDate ?? ''), supplier: String(v.supplier ?? ''),
            referenceNo: String(v.referenceNo ?? ''), quantityReceived: Number(v.quantityReceived ?? 0),
            remainingQty: Number(v.remainingQty ?? 0), unitCost: Number(v.unitCost ?? 0),
            status: String(v.status ?? 'active'), warehouseId:String(v.warehouseId??''), warehouseType:String(v.warehouseType??''),
            warehouseName:String(v.warehouseName??''), purchaseInvoiceId:String(v.purchaseInvoiceId??''),
            purchaseNo:String(v.purchaseNo??''), supplierInvoiceNo:String(v.supplierInvoiceNo??''),
            goodsReceiptId:String(v.goodsReceiptId??''), receiptNo:String(v.receiptNo??''),exhibitionId:String(v.exhibitionId??''),openingStockClosed:'openingStockClosedId' in v
          };
        }).sort((a,b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));

        // The POS mirror is also a prerequisite for isolated manual issue.
        const posStockSnap=await getDocs(collection(db!,'posStockBatches'));
        if(!sameLoad(generation,uid))return;
        nextProjection = posStockSnap.docs.map(d => { const v=d.data(); return {id:d.id,productId:String(v.productId??''),batchNo:String(v.batchNo??''),remainingQty:Number(v.remainingQty??0),status:String(v.status??''),warehouseId:String(v.warehouseId??''),warehouseType:String(v.warehouseType??''),expiryDate:String(v.expiryDate??''),exhibitionId:String(v.exhibitionId??''),openingStockClosed:'openingStockClosedId' in v}; });
      }
      if(!sameLoad(generation,uid))return;
      if(currentRole&&currentRole!==role)setInventoryPanel('');
      currentRole=role;dataUid=uid;warehouseMaster=nextWarehouse;
      products=nextProducts;batches=nextBatches;suppliers=nextSuppliers;posStockProjection=nextProjection;pendingStockCounts=nextCounts;
      authorized=true;
      if (!readOnly) restorePendingCount(uid);
      if(canReconcileRto){restoreWarehouseTransfer(uid);restoreBulkTransfer(uid);}else{pendingWarehouseTransfer=null;transferRecoveryBlocked=false;showStockTransfer=false;showBulkTransfer=false;bulkTransferPending=false;}
      if(['super_admin','owner','manager'].includes(role))restoreManualIssue(uid);else{pendingManualIssue=null;issueRecoveryBlocked=false;}
      if (!form.productId && products.length) form.productId = products[0].id;
    } catch (e) {
      if(sameLoad(generation,uid)){authorized=false;currentRole='';dataUid='';error=e instanceof Error?e.message:'Unable to load inventory.';}
    } finally { if(sameLoad(generation,uid))loading=false; }
    if(!sameLoad(generation,uid)||!canReadSecondary())return;
    if(activeInventoryPanel==='history'||activeInventoryPanel==='audit')await ensureMovements();
    else if(activeInventoryPanel==='operations')await loadRtoOrders();
    else if(activeInventoryPanel==='intelligence')await loadStockIntelligence();
  }

  const legacyExhibitionCandidates = $derived(batches.filter(b => b.remainingQty > 0 && b.status !== 'depleted' && b.warehouseType !== 'exhibition' && !b.warehouseId && !b.warehouseType));
  const legacyExhibitionUnits = $derived(legacyExhibitionCandidates.reduce((n,b)=>n+b.remainingQty,0));
  async function transferLegacyStockToExhibition() {
    if(!coreReady())return;
    error=''; notice=''; warehouseTransferResult='';
    if(bulkTransferPending||bulkMarkerExists()){error='Recover the pending bulk transfer before moving legacy stock.';return;}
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
    if(!coreReady())return;
    error='';notice='';
    if(stockTransferSaving)return;
    if(bulkTransferPending||bulkMarkerExists()){restoreBulkTransfer(auth?.currentUser?.uid??'');showBulkTransfer=true;activeInventoryPanel='warehouses';error='Recover the pending bulk transfer before starting another.';return;}
    if(pendingManualIssue){exposeManualIssueRetry();error='Resolve the pending stock issue before a transfer.';return;}
    if(pendingWarehouseTransfer){exposeWarehouseRetry();error='Retry the previous transfer before starting another one.';return;}
    if(transferRecoveryBlocked){error='Warehouse transfer recovery is unavailable. Review the ledger.';return;}
    stockTransferForm={batchId:batch.id,destination:warehouseKey(batch)==='store'?'exhibition':'store',quantity:String(batch.remainingQty),movementDate:today,note:''};
    showStockTransfer=true;
  }
  async function transferWarehouseStock() {
    if(!coreReady())return;
    error='';notice='';
    if(!db||!functions||!auth?.currentUser||!canReconcileRto||stockTransferSaving){error='An authorized Inventory Manager, Manager, Owner or Super Admin account is required.';return;}
    if(transferRecoveryBlocked||pendingManualIssue||bulkTransferPending||bulkMarkerExists()){error='Resolve the pending stock operation before another transfer.';return;}
    const uid=auth.currentUser.uid;
    let pending=pendingWarehouseTransfer;
    const recovering=Boolean(pending);
    if(pending&&pending.uid!==uid){error='Sign in as the original operator to recover this transfer.';return;}
    if(!pending){
      const selected=batches.find(b=>b.id===stockTransferForm.batchId);
      const destination=stockTransferForm.destination,quantity=Number(stockTransferForm.quantity);
      if(!selected||!['store','exhibition','online'].includes(destination)){error='Select a valid source batch and destination warehouse.';return;}
      if(warehouseKey(selected)==='unassigned'){error='Assign this legacy batch to a warehouse before transferring it.';return;}
      if(warehouseKey(selected)===destination){error='Source and destination warehouses must be different.';return;}
      if(!Number.isFinite(quantity)||quantity<=0||quantity>selected.remainingQty||!Number.isInteger(quantity)){error='Enter a whole quantity greater than zero and no more than '+selected.remainingQty+'.';return;}
      if(!stockTransferForm.movementDate){error='Transfer date is required.';return;}
      const payload:TransferPayload={action:'warehouse_transfer',transferId:doc(collection(db,'warehouseTransfers')).id,sourceBatchId:selected.id,destination,quantity,movementDate:stockTransferForm.movementDate,note:stockTransferForm.note.trim()};
      pending={uid,payload};
      try{sessionStorage.setItem(transferKey(uid),JSON.stringify(pending));pendingWarehouseTransfer=pending;}
      catch{transferRecoveryBlocked=true;error='Unable to save recovery state. No transfer was submitted.';return;}
    }
    stockTransferSaving=true;
    try {
      const p=pending.payload;
      const r=await httpsCallable<TransferPayload,{transferId:string;status:string;quantity?:number;destinationBatchId?:string;alreadyProcessed?:boolean}>(functions,'manageInventoryTransactions')(p);
      if(auth?.currentUser?.uid!==uid)return;
      if(r.data.transferId!==p.transferId||r.data.status!=='completed')throw new Error('Transfer outcome not confirmed.');
      const names:Record<string,string>={store:'Store Warehouse',exhibition:'Exhibition Warehouse',online:'Online Orders Warehouse'};
      const selected=batches.find(b=>b.id===p.sourceBatchId);
      clearWarehouseTransfer(uid);
      notice='Transferred '+p.quantity+' units'+(selected?' of '+selected.productName:'')+' to '+names[p.destination]+'.';
      showStockTransfer=false;await loadData();
    }catch(e){
      if(auth?.currentUser?.uid!==uid)return;
      const code=(e as {code?:string})?.code??'';
      if(['functions/failed-precondition','functions/not-found'].includes(code)||(!recovering&&code==='functions/invalid-argument')){
        try{clearWarehouseTransfer(uid);error=e instanceof Error?e.message:'No transfer recorded for this request. Refresh stock.';}
        catch{error='Unable to clear recovery state. Retry the same request.';}
      }else error='Warehouse transfer outcome not confirmed. Retry this exact saved request; do not create another transfer.';
    }finally{stockTransferSaving=false;}
  }

  async function openRtoReconciliation(order:RtoOrder) {
    if(!canReadSecondary()||!rtoLoaded||!movementsLoaded||!canReconcileRto)return;
    const generation=dataGeneration,uid=dataUid;
    error=''; notice=''; selectedRto=order; selectedRtoAllocations=[];
    try {
      const sourceMovements=movements.filter(m=>m.type==='sales_out' && m.referenceNo===order.invoiceNo);
      const allocations:RtoAllocation[]=[];
      for (const movement of sourceMovements) {
        const batch=batches.find(b=>b.id===movement.batchId)??null;
        const progressSnap=await getDoc(doc(db!,'rtoStockReceiptProgress',movement.id));
        if(!sameLoad(generation,uid)||!canReadSecondary()||selectedRto?.id!==order.id)return;
        const already=progressSnap.exists()?Number(progressSnap.data().receivedQty??0):0;
        const remaining=Math.max(0,Number(movement.quantity??0)-already);
        if (remaining>0) allocations.push({movement,batch,remaining});
      }
      selectedRtoAllocations=allocations;
      rtoDraft={movementId:allocations[0]?.movement.id??'',quantity:1,disposition:'quarantine',receivedDate:today,remarks:''};
      if (!allocations.length) notice='No un-reconciled original stock allocations remain for this RTO order.';
    } catch(e) { if(sameLoad(generation,uid)&&selectedRto?.id===order.id){selectedRto=null;error=e instanceof Error?e.message:'Unable to load original sale stock allocations.';} }
  }

  async function reconcileRtoStock() {
    error=''; notice='';
    if(!db||!auth?.currentUser||!selectedRto||!canReconcileRto||!canReadSecondary()||!rtoLoaded||!movementsLoaded||rtoSaving){error='An authorized Inventory Manager, Manager, Owner or Super Admin account is required.';return;}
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
        if(rtoDraft.disposition==='saleable'&&('openingStockClosedId' in batch||'openingStockClosedId' in posSnap.data()))throw new Error('Original stock was closed during opening-stock cutover. Use quarantine or ask Inventory to review a new receiving batch. Nothing was posted.');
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
    if (!db || !canReadSecondary()) { intelligenceError='Refresh inventory before loading intelligence.'; return; }
    if (!['super_admin','owner','manager','inventory_manager','accounts'].includes(currentRole)) {
      intelligenceError='Your role can view stock availability but cannot access sales and purchase-cost intelligence.';
      return;
    }
    const generation=dataGeneration,uid=dataUid;
    intelligenceLoading=true; intelligenceError='';
    try {
      if(!await ensureMovements())throw new Error('Movement history unavailable. Retry before reviewing inventory intelligence.');
      if(!sameLoad(generation,uid)||!canReadSecondary())return;
      const [salesSnap,purchaseSnap]=await Promise.all([
        getDocs(query(collection(db!,'sales'),where('saleDate','>=',dateBeforeDays(89)))),
        getDocs(query(collection(db!,'purchaseInvoices'),where('invoiceDate','>=',dateBeforeDays(365))))
      ]);
      if(!sameLoad(generation,uid)||!canReadSecondary())return;
      intelligenceSales=salesSnap.docs.map(d=>{const v=d.data();return{id:d.id,invoiceNo:String(v.invoiceNo??d.id),saleDate:String(v.saleDate??''),status:String(v.status??''),items:Array.isArray(v.items)?v.items as IntelligenceSaleItem[]:[]};});
      intelligencePurchases=purchaseSnap.docs.map(d=>{const v=d.data();return{id:d.id,invoiceDate:String(v.invoiceDate??''),supplierId:String(v.supplierId??''),supplierName:String(v.supplierName??''),status:String(v.status??''),items:Array.isArray(v.items)?v.items as IntelligencePurchaseItem[]:[]};});
      intelligenceLoaded=true;
    } catch (loadError) {
      if(sameLoad(generation,uid))intelligenceError=loadError instanceof Error?loadError.message:'Unable to load sales and purchase history for inventory intelligence.';
    } finally {
      if(sameLoad(generation,uid))intelligenceLoading=false;
    }
  }

  function setInventoryPanel(panel: string) {
    inventoryMoreOpen = false;
    activeInventoryPanel = panel;
    showReceive = panel === 'receive'; showIssue = panel === 'issue';
    showReorderPlanner = panel === 'reorder'; showStockHealth = panel === 'expiry';
    showMovementHistory = panel === 'history'; showStockCount = panel === 'count';
    if(panel==='history'||panel==='audit')void ensureMovements();
    else if(panel==='operations')void loadRtoOrders();
  }
  function toggleInventoryPanel(panel: string) { setInventoryPanel(activeInventoryPanel === panel ? '' : panel); }

  function openReceive() {
    if(!coreReady())return;
    if(legacyReceiveBlocked()){error=legacyReceiveMessage;return;}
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
    if(!coreReady())return;
    error = ''; notice = '';
    if(legacyReceiveBlocked()){error=legacyReceiveMessage;return;}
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
      warehouseMaster=(await getDoc(doc(db!,'businessSettings','warehouseLocations'))).data()??{};
      if(legacyReceiveBlocked())throw new Error(legacyReceiveMessage);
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
    if(!coreReady())return;
    if(issuing)return;
    if(pendingManualIssue){exposeManualIssueRetry();return;}
    if(!['super_admin','owner','manager'].includes(currentRole)){error='An active management role is required for manual stock issue.';return;}
    if(pendingWarehouseTransfer||bulkTransferPending||bulkMarkerExists()||issueRecoveryBlocked){error='Resolve the pending stock operation before another issue.';return;}
    setInventoryPanel('issue');
    error='';notice='';
    issueForm={productId:products[0]?.id??'',quantity:1,movementDate:today,channel:'store',referenceNo:'',note:''};showIssue=true;
  }
  async function issueStock() {
    if(!coreReady())return;
    error='';notice='';
    if(!db||!functions||!auth?.currentUser||!authorized||issuing||!['super_admin','owner','manager'].includes(currentRole)){error='An active management role is required for manual stock issue.';return;}
    if(issueRecoveryBlocked||pendingWarehouseTransfer||bulkTransferPending||bulkMarkerExists()){error='Resolve the pending stock operation before another issue.';return;}
    const uid=auth.currentUser.uid;
    let pending=pendingManualIssue;
    const recovering=Boolean(pending);
    if(pending&&pending.uid!==uid){error='The original operator must recover this stock issue.';return;}
    if(!pending){
      const product=products.find(p=>p.id===issueForm.productId),qty=Number(issueForm.quantity);
      if(!product){error='Select a product.';return;}
      if(!Number.isSafeInteger(qty)||qty<=0){error='Quantity must be a whole number greater than zero.';return;}
      if(!issueForm.movementDate){error='Movement date is required.';return;}
      let target:string|null;try{target=manualIssueWarehouse(issueForm.channel);}catch(e){error=e instanceof Error?e.message:'Warehouse policy requires review.';return;}
      const available=batches.filter(b=>{
        if(b.productId!==product.id||b.remainingQty<=0||b.status!=='active'||b.expiryDate&&b.expiryDate<issueForm.movementDate)return false;
        if(!target)return true;
        const p=posStockProjection.find(x=>x.id===b.id);
        return b.warehouseId===target&&b.warehouseType===target&&!b.exhibitionId&&!b.openingStockClosed&&p?.warehouseId===target&&p.warehouseType===target&&p.productId===b.productId&&p.status==='active'&&p.expiryDate===b.expiryDate&&p.remainingQty===b.remainingQty&&!p.exhibitionId&&!p.openingStockClosed;
      }).reduce((sum,b)=>sum+b.remainingQty,0);
      if(available<qty){error=`Insufficient saleable stock. Available: ${available} ${product.unit}. Expired batches are excluded.`;return;}
      pending={uid,payload:{requestId:crypto.randomUUID(),productId:product.id,quantity:qty,movementDate:issueForm.movementDate,channel:issueForm.channel,referenceNo:issueForm.referenceNo.trim(),note:issueForm.note.trim()}};
      try{sessionStorage.setItem(issueKey(uid),JSON.stringify(pending));pendingManualIssue=pending;}
      catch{issueRecoveryBlocked=true;error='Stock issue not submitted: recovery storage unavailable.';return;}
    }
    issuing=true;
    try{
      const r=await httpsCallable<ManualIssuePayload,{issued:boolean;replayed:boolean;quantity:number;productName:string;requestId:string}>(functions,'issueManualStock')(pending.payload);
      if(auth?.currentUser?.uid!==uid)return;
      if(!r.data.issued||r.data.requestId!==pending.payload.requestId||r.data.quantity!==pending.payload.quantity)throw new Error('Stock issue outcome not confirmed.');
      clearManualIssue(uid);setInventoryPanel('');notice=`Issued ${r.data.quantity} units of ${r.data.productName} using FEFO batch allocation.`;await loadData();
    }catch(e){
      if(auth?.currentUser?.uid!==uid)return;
      const code=(e as {code?:string})?.code??'';
      if(['functions/failed-precondition','functions/not-found','functions/resource-exhausted'].includes(code)||(!recovering&&code==='functions/invalid-argument')){
        try{clearManualIssue(uid);error=e instanceof Error?e.message:'Stock issue not applied. Refresh inventory.';}catch{error='Unable to clear recovery state. Retry the same issue.';}
      }else error='Stock issue outcome not confirmed. Retry the exact saved request; do not create another issue.';
    }finally{issuing=false;}
  }


  function startPhysicalCount() {
    if(!coreReady())return;
    if(pendingCountAction||stockCountSaving||countRecoveryUnavailable)return;
    stockCountUpdatedAt=null;stockCountLastSaveRequestId='';stockCountDate=today;
    error=''; notice=''; stockCountSessionId=''; stockCountSessionStatus='draft'; stockCountRemarks='';
    stockCountRows=batches.filter(b=>b.remainingQty>0).map(b=>({batchId:b.id,productId:b.productId,productName:b.productName,sku:b.sku,batchNo:b.batchNo,expectedQty:b.remainingQty,countedQty:''}));
    setInventoryPanel('count');
    showStockCount=true;
    if(!stockCountRows.length) error='There are no positive-quantity batches to count.';
  }

  type CountRequest={uid:string;name:'saveInventoryCount'|'approveInventoryCount';payload:Record<string,unknown>;status:'draft'|'submitted'|'approved'};
  let pendingCountAction=$state<CountRequest|null>(null);
  let countRecoveryUnavailable=$state(false);
  let priorCountUnknown=$state(false);
  const countKey=(uid:string)=>'wellwith:stock-count-action:'+uid;
  function restorePendingCount(uid:string){
    if(pendingCountAction?.uid===uid)return;
    pendingCountAction=null;
    try{
      const raw=sessionStorage.getItem(countKey(uid));if(!raw){countRecoveryUnavailable=false;return;}
      const p=JSON.parse(raw) as CountRequest;
      if(p.uid!==uid||!p.payload||!['saveInventoryCount','approveInventoryCount'].includes(p.name)||!['draft','submitted','approved'].includes(p.status))throw Error('Invalid recovery state');
      pendingCountAction=p;priorCountUnknown=true;countRecoveryUnavailable=false;
    }catch{countRecoveryUnavailable=true;error='Count recovery unavailable. New count actions are blocked until storage is restored.';}
  }
  function retainCountAction(p:CountRequest){
    try{
      if(sessionStorage.getItem(countKey(p.uid))!==null){restorePendingCount(p.uid);error='Resolve the previous count request first.';return false;}
      sessionStorage.setItem(countKey(p.uid),JSON.stringify(p));pendingCountAction=p;priorCountUnknown=false;return true;
    }catch{countRecoveryUnavailable=true;error='Unable to retain safe retry data. Count was not sent.';return false;}
  }
  function clearCountAction(uid:string){sessionStorage.removeItem(countKey(uid));pendingCountAction=null;priorCountUnknown=false;}

  async function saveStockCount(submitForReview:boolean){
    if(!coreReady())return;
    if(stockCountSaving||pendingCountAction||countRecoveryUnavailable||!functions||!auth?.currentUser||!canReconcileRto)return;
    if(!stockCountRows.length){error='No stock lines are available for this count.';return;}
    const incomplete=stockCountRows.filter(r=>r.countedQty.trim()==='');
    if(incomplete.length){error=`Enter counted quantity for all ${incomplete.length} remaining batch line(s).`;return;}
    if(stockCountRows.some(r=>!Number.isSafeInteger(Number(r.countedQty))||Number(r.countedQty)<0)){error='Counted quantities must be whole numbers and cannot be negative.';return;}
    if(submitForReview&&!stockCountRemarks.trim()){error='Add count remarks before submitting for review.';return;}
    const status=submitForReview?'submitted':'draft',requestId=crypto.randomUUID();
    const payload:Record<string,unknown>={status,requestId,countDate:stockCountDate,lines:stockCountRows.map(r=>({batchId:r.batchId,expectedQty:r.expectedQty,countedQty:Number(r.countedQty)})),remarks:stockCountRemarks.trim()};
    if(stockCountSessionId){if(stockCountUpdatedAt===null||!stockCountLastSaveRequestId){error='Draft version unavailable. Refresh and review the count.';return;}payload.countId=stockCountSessionId;payload.expectedUpdatedAt=stockCountUpdatedAt;payload.expectedLastSaveRequestId=stockCountLastSaveRequestId;}
    if(retainCountAction({uid:auth.currentUser.uid,name:'saveInventoryCount',payload,status}))await submitCountAction();
  }
  function reviewPendingStockCount(session:{id:string;countDate:string;createdBy:string;remarks:string;lines:any[]}) {
    if(!coreReady())return;
    if(stockCountSaving||pendingCountAction)return;
    stockCountUpdatedAt=null;stockCountLastSaveRequestId='';stockCountDate=session.countDate;
    stockCountSessionId=session.id;stockCountSessionStatus='submitted';stockCountRemarks=session.remarks;stockCountRows=session.lines.map(l=>({batchId:String(l.batchId),productId:String(l.productId),productName:String(l.productName),sku:String(l.sku),batchNo:String(l.batchNo),expectedQty:Number(l.expectedQty),countedQty:String(l.countedQty)}));showStockCount=true;error='';notice='';
  }

  async function approveStockCount(){
    if(!coreReady())return;
    if(stockCountSaving||pendingCountAction||countRecoveryUnavailable||!functions||!auth?.currentUser||!canApproveStockCount||!stockCountSessionId||stockCountSessionStatus!=='submitted')return;
    if(retainCountAction({uid:auth.currentUser.uid,name:'approveInventoryCount',payload:{countId:stockCountSessionId},status:'approved'}))await submitCountAction();
  }
  async function submitCountAction(){
    if(!coreReady())return;
    if(stockCountSaving||!pendingCountAction)return;
    if(!functions||!auth?.currentUser||auth.currentUser.uid!==pendingCountAction.uid||!authorized){error='Sign in using the account that started this count.';return;}
    const p=$state.snapshot(pendingCountAction) as CountRequest,hadUnknown=priorCountUnknown;
    stockCountSaving=true;error='';notice='';
    try{
      const submit=httpsCallable<Record<string,unknown>,{id:string;status:string;updatedAt?:number}>(functions,p.name);
      const r=(await submit($state.snapshot(p.payload))).data;
      if(!r?.id||r.status!==p.status)throw new Error('Count confirmation unavailable.');
      if(auth?.currentUser?.uid!==p.uid)return;
      clearCountAction(p.uid);
      if(p.status==='approved'){
        stockCountSessionStatus='approved';showStockCount=false;pendingStockCounts=pendingStockCounts.filter(x=>x.id!==r.id);await loadData();
        notice='Physical stock count approved. Variances have been posted to inventory and stock history.';
      }else{
        stockCountSessionId=r.id;stockCountSessionStatus=p.status;stockCountUpdatedAt=r.updatedAt??null;stockCountLastSaveRequestId=String(p.payload.requestId??'');
        stockCountDate=String(p.payload.countDate??today);stockCountRemarks=String(p.payload.remarks??'');
        const savedLines:unknown=p.payload.lines;
        if(Array.isArray(savedLines))stockCountRows=savedLines.map((l:any)=>{const b=batches.find(x=>x.id===l.batchId);return {batchId:String(l.batchId),productId:b?.productId??'',productName:b?.productName??'Review current batch',sku:b?.sku??'',batchNo:b?.batchNo??String(l.batchId),expectedQty:Number(l.expectedQty),countedQty:String(l.countedQty)};});
        setInventoryPanel('count');

        notice=p.status==='submitted'?'Physical count submitted for manager approval. No stock has changed.':'Physical count draft saved. No stock has changed.';
      }
    }catch(e){
      if(auth?.currentUser?.uid!==p.uid)return;
      const code=(e as {code?:string})?.code;
      if(!hadUnknown&&['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/permission-denied','functions/unauthenticated','functions/resource-exhausted'].includes(code??'')){
        try{clearCountAction(p.uid);error=e instanceof Error?e.message:'Count action not confirmed. Review current stock.';}catch{priorCountUnknown=true;error='Unable to clear recovery state.';}
      }else{priorCountUnknown=true;error='Count action outcome not confirmed. Retry the same request.';}
    }finally{stockCountSaving=false;}
  }

  onMount(()=>{window.addEventListener('storage',syncBulkMarker);return()=>{disposed=true;dataGeneration++;window.removeEventListener('storage',syncBulkMarker);};});
  if (auth) observeComponentAuth(auth, () => { if(bulkTransferUid!==auth?.currentUser?.uid){bulkTransferUid='';bulkTransferPending=false;showBulkTransfer=false;}if(pendingCountAction&&pendingCountAction.uid!==auth?.currentUser?.uid)pendingCountAction=null;if(pendingWarehouseTransfer&&pendingWarehouseTransfer.uid!==auth?.currentUser?.uid){pendingWarehouseTransfer=null;showStockTransfer=false;transferRecoveryBlocked=false;}if(pendingManualIssue&&pendingManualIssue.uid!==auth?.currentUser?.uid){pendingManualIssue=null;issueRecoveryBlocked=false;} void loadData(); });
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
  import './Inventory.css';
</script>
<div class="inventory-module">
<div class="page-heading inventory-heading">
  <div class="inventory-title"><h1>Inventory</h1><span class="inventory-subtitle">{isReadOnlyStockViewer ? 'Stock availability · read-only' : 'Stock, warehouses & movements'}</span></div>
  {#if authorized}<div class="inventory-nav" aria-label="Inventory sections">
    <button class:active={activeInventoryPanel===''} onclick={()=>setInventoryPanel('')}>Stock</button>
    <button class:active={activeInventoryPanel==='warehouses'} onclick={()=>{setInventoryPanel('warehouses');warehouseFilter='store';}}>Warehouses</button>
    {#if !isReadOnlyStockViewer}
      {#if ['super_admin','owner'].includes(currentRole)}<button class:active={activeInventoryPanel==='opening'} onclick={()=>setInventoryPanel('opening')}>Opening stock</button>{/if}
      <button class="inventory-more-button" class:active={!!toolLabels[activeInventoryPanel]} aria-expanded={inventoryMoreOpen} aria-controls="inventory-tools" onclick={()=>inventoryMoreOpen=!inventoryMoreOpen}>{toolLabels[activeInventoryPanel]??'More'} <span aria-hidden="true">▾</span></button>
    {/if}
  </div>
  {#if !isReadOnlyStockViewer && inventoryMoreOpen}<div id="inventory-tools" class="inventory-tools" aria-label="Inventory tools">
      <button class:active={activeInventoryPanel==='receive'} onclick={openReceive} disabled={!authorized || products.length===0}>＋ Receive</button>
      <button class:active={activeInventoryPanel==='issue'} onclick={openIssue} disabled={!authorized || products.length===0 || !['super_admin','owner','manager'].includes(currentRole)}>− Issue</button>
      <button class:active={activeInventoryPanel==='reorder'} onclick={()=>toggleInventoryPanel('reorder')}>Reorder</button>
      {#if ['super_admin','owner','manager','inventory_manager','accounts'].includes(currentRole)}
        <button class:active={activeInventoryPanel==='intelligence'} onclick={()=>void loadStockIntelligence()} disabled={!authorized || loading}>Intelligence</button>
      {/if}
      <button class:active={activeInventoryPanel==='expiry'} onclick={()=>toggleInventoryPanel('expiry')}>Expiry & ageing</button>
      <button class:active={activeInventoryPanel==='history'} onclick={()=>toggleInventoryPanel('history')}>History</button>
      <button class:active={activeInventoryPanel==='count'} onclick={startPhysicalCount}>Stock count</button>
      <button class:active={activeInventoryPanel==='audit'} onclick={()=>toggleInventoryPanel('audit')}>Audit</button>
      {#if canApproveStockCount || canReconcileRto}<button class:active={activeInventoryPanel==='operations'} onclick={()=>toggleInventoryPanel('operations')}>Returns & approvals</button>{/if}
    </div>{/if}{/if}
</div>
{#if !authorized}<section class="panel" aria-live="polite">{#if loading}<p>Loading verified inventory…</p>{:else}<p>Inventory unavailable. {error}</p><button class="secondary-action" onclick={loadData}>Retry</button>{/if}</section>{:else}
{#if loading}<div class="message" role="status">Refreshing inventory. The previous complete stock snapshot remains visible.</div>{/if}
{#if activeInventoryPanel==='opening' && authorized && !loading && ['super_admin','owner'].includes(currentRole)}<OpeningStock {products} {batches} reload={loadData}/>{/if}
{#if authorized && pendingManualIssue}<div class="panel"><p>One stock issue outcome is unconfirmed. Retry the saved request before creating another.</p><button class="secondary-action" onclick={exposeManualIssueRetry} disabled={issuing}>Review pending issue</button></div>{/if}
{#if authorized && canReconcileRto && pendingWarehouseTransfer}<div class="panel"><p>One warehouse transfer outcome is unconfirmed. Retry the saved request before creating another.</p><button class="secondary-action" onclick={exposeWarehouseRetry} disabled={stockTransferSaving}>Review pending transfer</button></div>{/if}
{#if authorized && canReconcileRto && !isReadOnlyStockViewer && activeInventoryPanel==='audit'}
<section class="panel">
  <div class="panel-title"><div><h2>Legacy stock → Exhibition Warehouse</h2><p>Assign already-received, unassigned GRN stock without creating a purchase or changing quantities.</p></div><span class="status-pill">{legacyExhibitionCandidates.length} batches · {legacyExhibitionUnits} units</span></div>
  {#if legacyExhibitionCandidates.length}
    <p class="muted">Transfers the remaining quantity of every eligible unassigned legacy batch. Existing warehouse-assigned, depleted, zero-quantity, or mismatched batches are excluded.</p>
    <div class="table-scroll"><table class="batch-table"><thead><tr><th>Product</th><th>Batch</th><th>GRN / reference</th><th>Remaining units</th></tr></thead><tbody>
      {#each legacyExhibitionCandidates as b (b.id)}<tr><td><strong>{b.productName}</strong><small>{b.sku}</small></td><td>{b.batchNo||'—'}</td><td>{b.receiptNo||b.goodsReceiptId||b.referenceNo||b.purchaseNo||'Legacy GRN'}</td><td>{b.remainingQty}</td></tr>{/each}
    </tbody></table></div>
    <button class="primary-action" onclick={transferLegacyStockToExhibition} disabled={loading||warehouseTransferSaving}>{warehouseTransferSaving?'Transferring…':('Transfer all '+legacyExhibitionUnits+' remaining units to Exhibition Warehouse')}</button>
  {:else}<p class="muted">No eligible unassigned legacy stock was found.</p>{/if}
  {#if warehouseTransferResult}<p class="success-message">{warehouseTransferResult}</p>{/if}
</section>
{/if}
{#if activeInventoryPanel==='operations' && authorized && canApproveStockCount}
<section class="panel"><div class="panel-title"><div><h2>Pending physical counts</h2><p>Submitted counts awaiting manager review and approval</p></div></div>{#if pendingStockCounts.length===0}<div class="empty">No submitted counts awaiting approval.</div>{:else}<div class="table-wrap"><table><thead><tr><th>Count date</th><th>Batch lines</th><th>Remarks</th><th></th></tr></thead><tbody>{#each pendingStockCounts as session (session.id)}<tr><td>{session.countDate}</td><td>{session.lines.length}</td><td>{session.remarks||'—'}</td><td><button class="secondary-action" onclick={()=>reviewPendingStockCount(session)} disabled={loading}>Review count</button></td></tr>{/each}</tbody></table></div>{/if}</section>
{/if}
{#if activeInventoryPanel==='operations' && authorized && canReconcileRto}
  <section class="panel rto-reconcile-panel">
    <div class="section-head"><div><h2>RTO stock reconciliation</h2><p class="muted">Returned shipments marked Received at store or later. Stock changes only after an authorized receipt.</p></div>{#if rtoLoaded}<span class="rto-count">{rtoOrders.length} eligible</span>{/if}</div>
    {#if rtoLoading}<div class="empty" role="status">Loading original movement and returned shipment evidence…</div>{:else if !rtoLoaded}<div class="empty">{rtoError||"Returned shipment evidence not loaded."}<button class="secondary-action" onclick={()=>void loadRtoOrders()}>Retry returned shipments</button></div>{:else if rtoOrders.length===0}<div class="empty">No eligible RTO shipments awaiting stock reconciliation.</div>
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
{#if activeInventoryPanel==='warehouses' && authorized}
<section class="panel warehouse-stock-panel">
  <div class="panel-title"><div><h2>Warehouse stock</h2><p>Live batch balances by assigned warehouse.</p></div><button class="secondary-action" onclick={loadData}>Refresh</button></div>
  {#if canReconcileRto}<div class="product-toolbar"><button class="primary-action" onclick={openBulkTransfer} disabled={loading||showBulkTransfer||!!pendingWarehouseTransfer||!!pendingManualIssue||transferRecoveryBlocked||issueRecoveryBlocked}>{bulkTransferPending?"Recover bulk transfer":"＋ Bulk transfer"}</button></div>{/if}
  {#if showBulkTransfer&&canReconcileRto&&bulkTransferUid}{#key bulkTransferUid}<BulkWarehouseTransfer {batches} uid={bulkTransferUid} initialSource={bulkTransferSource} blocked={loading||!!pendingWarehouseTransfer||!!pendingManualIssue||transferRecoveryBlocked||issueRecoveryBlocked||stockTransferSaving} onPending={(v)=>bulkTransferPending=v} onComplete={async(message)=>{notice=message;await loadData();if(error)throw new Error(error);}} onClose={()=>showBulkTransfer=false}/>{/key}{/if}
  <div class="warehouse-tabs" role="tablist" aria-label="Warehouse stock">
    <button class:active={warehouseFilter==='store'} onclick={()=>warehouseFilter='store'}>Store <strong>{warehouseTotals.store.units}</strong></button>
    <button class:active={warehouseFilter==='exhibition'} onclick={()=>warehouseFilter='exhibition'}>Exhibition <strong>{warehouseTotals.exhibition.units}</strong></button>
    <button class:active={warehouseFilter==='online'} onclick={()=>warehouseFilter='online'} >Online Orders <strong>{warehouseTotals.online.units}</strong></button>
    <button class:active={warehouseFilter==='unassigned'} onclick={()=>warehouseFilter='unassigned'}>Unassigned <strong>{warehouseTotals.unassigned.units}</strong></button>
  </div>
  <div class="warehouse-kpis">
    <div><span>Available units</span><strong>{warehouseTotals[warehouseFilter].units}</strong></div>
    {#if !isReadOnlyStockViewer}<div><span>Stock value at cost</span><strong>₹{warehouseTotals[warehouseFilter].value.toLocaleString('en-IN',{maximumFractionDigits:2})}</strong></div>{/if}
    <div><span>Active batch records</span><strong>{warehouseTotals[warehouseFilter].batches}</strong></div>
    <div><span>Expired units</span><strong>{warehouseTotals[warehouseFilter].expiredUnits}</strong></div>
  </div>
  {#if warehouseFilter==='unassigned' && warehouseTotals.unassigned.units>0}<p class="message warning-message">These batches do not have a recognized warehouse assignment. Review their source records before allocating them. They are not counted as Store, Exhibition or Online Orders stock.</p>{/if}
  <div class="product-toolbar"><input class="product-search" bind:value={warehouseSearch} placeholder="Search product, SKU or batch…" /></div>
  {#if warehouseBatchRows.length===0}
    <div class="empty-state">No remaining batches are assigned to this warehouse.</div>
  {:else}
    <div class="table-scroll"><table class="batch-table"><thead><tr><th>Product / SKU</th><th>Batch</th><th>Available</th><th>Expiry</th>{#if !isReadOnlyStockViewer}<th>Unit cost</th><th>Stock value</th>{/if}<th>Status</th>{#if canReconcileRto}<th>Action</th>{/if}</tr></thead><tbody>
      {#each warehouseBatchRows as b (b.id)}
        <tr><td><strong>{b.productName}</strong><small>{b.sku}</small></td><td>{b.batchNo||'—'}</td><td><strong>{batchStatus(b)==='expired'?0:b.remainingQty} {products.find(p=>p.id===b.productId)?.unit??'units'}</strong>{#if batchStatus(b)==='expired'}<small>{b.remainingQty} expired</small>{/if}</td><td>{b.expiryDate||'—'}</td>{#if !isReadOnlyStockViewer}<td>₹{b.unitCost.toFixed(2)}</td><td>₹{(b.remainingQty*b.unitCost).toLocaleString('en-IN',{maximumFractionDigits:2})}</td>{/if}<td><span class="status-pill" class:danger={batchStatus(b)==='expired'} class:warning={batchStatus(b)==='near expiry'}>{batchStatus(b)}</span></td>{#if canReconcileRto}<td><button class="secondary-action" onclick={()=>openWarehouseTransfer(b)} disabled={batchStatus(b)==='expired'||b.remainingQty<=0}>Transfer</button></td>{/if}</tr>
      {/each}
    </tbody></table></div>
  {/if}
  <div class="table-footer">Showing {warehouseBatchRows.length} batches · {isReadOnlyStockViewer ? 'Stock availability projection' : 'Batch ledger source: Firestore inventoryBatches'}.</div>
  {#if showStockTransfer && canReconcileRto}
    <div class="warehouse-transfer-form">
      <div class="intelligence-section-head"><div><h3>Transfer stock between warehouses</h3><p>Stock moves as a linked batch split. Original batch, expiry, supplier and unit cost are preserved.</p></div><button class="text-button" onclick={()=>showStockTransfer=false} disabled={stockTransferSaving||!!pendingWarehouseTransfer}>Close</button></div>
      <div class="inventory-form-grid">
        <label><span>Product / batch</span><input value={transferSourceBatch ? transferSourceBatch.productName+' · '+(transferSourceBatch.batchNo||transferSourceBatch.id) : 'Source batch '+stockTransferForm.batchId+' (not in current stock list)'} disabled /></label>
        <label><span>Available in source</span><input value={transferSourceBatch ? String(transferSourceBatch.remainingQty) : 'Not available'} disabled /></label>
        <label><span>Destination warehouse *</span><select bind:value={stockTransferForm.destination} disabled={stockTransferSaving||!!pendingWarehouseTransfer}><option value="store">Store Warehouse</option><option value="exhibition">Exhibition Warehouse</option><option value="online">Online Orders Warehouse</option></select></label>
        <label><span>Quantity to transfer *</span><input type="number" min="1" step="1" bind:value={stockTransferForm.quantity} disabled={stockTransferSaving||!!pendingWarehouseTransfer} /></label>
        <label><span>Transfer date *</span><input type="date" bind:value={stockTransferForm.movementDate} disabled={stockTransferSaving||!!pendingWarehouseTransfer} /></label>
        <label><span>Reason / note</span><input bind:value={stockTransferForm.note} disabled={stockTransferSaving||!!pendingWarehouseTransfer} placeholder="Optional transfer note" /></label>
      </div>
      <p class="form-hint">The source batch will decrease and a linked batch will be created in the destination warehouse. Total company stock remains unchanged. This action is recorded in stock history.</p>
      <div class="actions"><button class="primary-action" onclick={transferWarehouseStock} disabled={loading||stockTransferSaving||transferRecoveryBlocked}>{stockTransferSaving?'Transferring…':pendingWarehouseTransfer?'Retry saved transfer':'Confirm stock transfer'}</button><button class="secondary-action" onclick={()=>showStockTransfer=false} disabled={stockTransferSaving||!!pendingWarehouseTransfer}>Cancel</button></div>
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

{#if !activeInventoryPanel}<div class="inventory-metrics">
  <div><span>Total available units</span><strong>{totalUnits.toLocaleString('en-IN')}</strong></div>
  {#if !isReadOnlyStockViewer}<div><span>Stock value</span><strong>₹{stockValue.toLocaleString('en-IN',{maximumFractionDigits:2})}</strong></div>{/if}
  <div><span>Low-stock products</span><strong>{lowStock}</strong></div>
  <div><span>Near expiry · 90 days</span><strong>{nearExpiry}</strong></div>
  <div><span>Expired batches</span><strong>{expired}</strong></div>
</div>{/if}

{#if activeInventoryPanel==='audit' && authorized && !isReadOnlyStockViewer}
<section class="panel inventory-audit-panel">
  <div class="panel-title"><div><h2>Inventory consistency checks</h2><p>Read-only comparison of the inventory batch ledger, POS stock projection and movement references. This does not recalculate stock from historical movements.</p></div>{#if movementsLoaded}<span class="status-pill" class:danger={projectionDriftRows.length+orphanPosProjectionRows.length+movementIntegrityRows.length>0}>{projectionDriftRows.length+orphanPosProjectionRows.length+movementIntegrityRows.length===0?'No detected exceptions':'Review required'}</span>{/if}</div>
  {#if movementsLoading}<div class="empty-state" role="status">Loading movement evidence for consistency checks…</div>{:else if !movementsLoaded}<div class="empty-state">{movementsError||'Movement evidence unavailable.'}<button class="secondary-action" onclick={()=>void ensureMovements()}>Retry audit evidence</button></div>{:else}
  <div class="stock-health-summary"><div><span>Batch / POS quantity mismatches</span><strong>{projectionDriftRows.length}</strong></div><div><span>Orphan POS projections</span><strong>{orphanPosProjectionRows.length}</strong></div><div><span>Movement record exceptions</span><strong>{movementIntegrityRows.length}</strong></div><div><span>Movements inspected</span><strong>{movements.length}</strong></div></div>
  {#if projectionDriftRows.length===0 && orphanPosProjectionRows.length===0 && movementIntegrityRows.length===0}<p class="empty">No mismatches or invalid movement references were detected in the records currently loaded.</p>{:else}
    {#if projectionDriftRows.length>0}<h3>Batch and POS projection differences</h3><div class="table-scroll"><table class="batch-table"><thead><tr><th>Product</th><th>Batch</th><th>Inventory quantity</th><th>POS quantity</th><th>Difference</th></tr></thead><tbody>{#each projectionDriftRows as row (row.batch.id)}<tr><td>{row.batch.productName}<small>{row.batch.sku}</small></td><td>{row.batch.batchNo}</td><td>{row.batch.remainingQty}</td><td>{posStockProjection.find(x=>x.id===row.batch.id)?.remainingQty??'—'}</td><td>{row.reasons.join('; ')}</td></tr>{/each}</tbody></table></div>{/if}
    {#if orphanPosProjectionRows.length>0}<h3>POS projections without an inventory batch</h3><div class="table-scroll"><table class="batch-table"><thead><tr><th>Projection ID</th><th>Product ID</th><th>Batch</th><th>POS quantity</th><th>Issue</th></tr></thead><tbody>{#each orphanPosProjectionRows.slice(0,100) as row (row.id)}<tr><td>{row.id}</td><td>{row.productId}</td><td>{row.batchNo||'—'}</td><td>{row.remainingQty}</td><td>Inventory batch not found</td></tr>{/each}</tbody></table></div>{#if orphanPosProjectionRows.length>100}<p class="hint">Showing first 100 of {orphanPosProjectionRows.length} orphan projections.</p>{/if}{/if}
    {#if movementIntegrityRows.length>0}<h3>Movement record exceptions</h3><div class="table-scroll"><table class="batch-table"><thead><tr><th>Date</th><th>Movement</th><th>Product</th><th>Batch ID</th><th>Quantity</th><th>Exception</th></tr></thead><tbody>{#each movementIntegrityRows.slice(0,100) as row (row.movement.id)}<tr><td>{row.movement.movementDate||'—'}</td><td>{row.movement.type||'Unknown'}</td><td>{row.movement.productName||row.movement.productId||'—'}</td><td>{row.movement.batchId||'Missing'}</td><td>{String(row.movement.quantity)}</td><td>{row.reasons.join('; ')}</td></tr>{/each}</tbody></table></div>{#if movementIntegrityRows.length>100}<p class="hint">Showing first 100 of {movementIntegrityRows.length} movement exceptions.</p>{/if}{/if}
    <p class="hint">Investigate each exception against the original invoice, receipt, return or adjustment before correcting stock. This report does not automatically change quantities.</p>
  {/if}{/if}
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
  <div class="panel-title"><div><h2>Physical stock count</h2><p>Count each batch physically. Expected stock is a snapshot; no inventory changes occur until an authorized manager approves the submitted count.</p></div><button class="text-button" onclick={()=>setInventoryPanel('')} disabled={!!pendingCountAction||stockCountSaving}>Close</button></div>
  <div class="stock-count-progress" aria-label={`Count progress ${stockCountProgress}%`}><div class="stock-count-progress-label"><strong>{stockCountedLines} of {stockCountRows.length} batches counted</strong><span>{stockCountProgress}% complete</span></div><div class="stock-count-progress-track"><span style={`width:${stockCountProgress}%`}></span></div></div>
  <div class="stock-health-summary stock-count-kpis"><div><span>Batch lines</span><strong>{stockCountRows.length}</strong></div><div><span>Counted</span><strong>{stockCountedLines}</strong></div><div><span>Still to count</span><strong>{stockCountIncompleteLines}</strong></div><div><span>Variance lines</span><strong>{stockCountRows.filter(r=>r.countedQty.trim()!==''&&Number(r.countedQty)!==r.expectedQty).length}</strong></div><div><span>Net unit variance</span><strong class:count-positive={stockCountNetVariance>0} class:count-negative={stockCountNetVariance<0}>{stockCountNetVariance>0?'+':''}{stockCountNetVariance}</strong><small>{stockCountAbsoluteVariance} total units difference</small></div></div>
  {#if stockCountIncompleteLines>0 && stockCountSessionStatus==='draft'}<p class="count-guidance">Enter a physical quantity for every batch before submitting. Blank values are not treated as zero.</p>{/if}
  {#if stockCountRows.length}<div class="table-wrap stock-count-table-wrap"><table class="stock-count-table"><thead><tr><th>Product / SKU</th><th>Batch</th><th>System qty</th><th>Physical count</th><th>Variance</th></tr></thead><tbody>{#each stockCountRows as line,i (line.batchId)}<tr><td><strong>{line.productName}</strong><small>{line.sku}</small></td><td>{line.batchNo}</td><td>{line.expectedQty}</td><td><input aria-label={`Physical counted quantity for ${line.productName}, batch ${line.batchNo}`} type="number" min="0" step="1" inputmode="numeric" value={line.countedQty} disabled={stockCountSessionStatus==='submitted'||!!pendingCountAction||stockCountSaving} oninput={e=>{stockCountRows[i].countedQty=e.currentTarget.value;stockCountRows=[...stockCountRows];}} /></td><td>{line.countedQty.trim()===''?'—':Number(line.countedQty)-line.expectedQty}</td></tr>{/each}</tbody></table></div>{/if}
  <label class="count-remarks">Count remarks *<textarea rows="3" bind:value={stockCountRemarks} disabled={stockCountSessionStatus==='submitted'||!!pendingCountAction||stockCountSaving} placeholder="Who counted, area/shelf, recount notes…"></textarea></label>
  {#if stockCountSessionStatus==='draft'}<div class="actions"><button class="secondary-action" onclick={()=>saveStockCount(false)} disabled={stockCountSaving||!!pendingCountAction||countRecoveryUnavailable}>Save draft</button><button class="primary-action" onclick={()=>saveStockCount(true)} disabled={stockCountSaving||!!pendingCountAction||countRecoveryUnavailable}>Submit for approval</button></div>{:else if stockCountSessionStatus==='submitted'}<p class="hint">Submitted and locked for counting. Review variances before approval. Approval will update batch stock, POS stock and stock history together.</p>{#if canApproveStockCount}<div class="actions"><button class="primary-action" onclick={approveStockCount} disabled={stockCountSaving||!!pendingCountAction||countRecoveryUnavailable}>Approve & post variances</button></div>{/if}{/if}
</section>
{/if}

{#if error}<div class="message error-message">{error}</div>{/if}
{#if notice}<div class="message success-message">{notice}</div>{/if}
{#if pendingCountAction}<div class="message error-message">Count action awaiting confirmation. <button class="primary-action" onclick={submitCountAction} disabled={stockCountSaving}>Retry same count action</button></div>{/if}

{#if showIssue}
  <section class="panel receive-panel">
    <div class="panel-title"><div><h2>Issue stock</h2><p>Stock is deducted from earliest-expiry eligible batches first (FEFO).</p></div><button class="text-button" onclick={()=>setInventoryPanel('')}>Close</button></div>
    <div class="inventory-form-grid">
      <label><span>Product *</span><select bind:value={issueForm.productId} disabled={issuing||!!pendingManualIssue}><option value="">Select product</option>{#each products as p}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label>
      <label><span>Quantity to issue *</span><input type="number" min="1" step="1" bind:value={issueForm.quantity} disabled={issuing||!!pendingManualIssue} /></label>
      <label><span>Issue date *</span><input type="date" bind:value={issueForm.movementDate} disabled={issuing||!!pendingManualIssue} /></label>
      <label><span>Sales channel *</span><select bind:value={issueForm.channel} disabled={issuing||!!pendingManualIssue}><option value="store">Store</option><option value="b2b">B2B</option><option value="online">Online / D2C</option></select></label>
      <label><span>Invoice / reference number</span><input bind:value={issueForm.referenceNo} disabled={issuing||!!pendingManualIssue} placeholder="Invoice number" /></label>
      <label><span>Note</span><input bind:value={issueForm.note} disabled={issuing||!!pendingManualIssue} placeholder="Optional reason / note" /></label>
    </div>
    <p class="form-hint">Expired stock is excluded. If the requested quantity spans multiple batches, each deduction is recorded separately in movement history. This is a manual issue workflow and is not yet connected to POS invoices.</p>
    <div class="form-actions"><button class="secondary-action" onclick={()=>setInventoryPanel('')} disabled={issuing||!!pendingManualIssue}>Cancel</button><button class="primary-action" onclick={issueStock} disabled={loading||issuing||issueRecoveryBlocked}>{issuing ? 'Issuing…' : pendingManualIssue?'Retry saved issue':'Confirm stock issue'}</button></div>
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
    <div class="form-actions"><button class="secondary-action" onclick={()=>setInventoryPanel('')}>Cancel</button><button class="primary-action" onclick={receiveStock} disabled={loading||saving}>{saving ? 'Recording…' : 'Save inward stock'}</button></div>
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
{#if !activeInventoryPanel}<section class="panel batch-panel inventory-batches">
  <div class="panel-title"><div><h2>Stock batches</h2><p>Search and filter your current stock.</p></div><span class="status-pill">{batches.length} batches</span></div>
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
    <div class="inventory-stock-cards">{#each filtered as b (b.id)}<article class="inventory-stock-card"><div class="inventory-stock-top"><div><strong>{b.productName}</strong><small>{b.sku} · {b.batchNo||'No batch'}</small></div><span class="status-pill" class:warning={batchStatus(b)==='near expiry'} class:danger={batchStatus(b)==='expired'} class:muted-pill={batchStatus(b)==='depleted'}>{batchStatus(b)}</span></div><div class="inventory-stock-details"><div><small>Available</small><b>{b.remainingQty.toLocaleString('en-IN',{maximumFractionDigits:3})} {products.find(p=>p.id===b.productId)?.unit??'units'}</b></div><div><small>Expiry</small><b>{b.expiryDate||'—'}</b></div>{#if !isReadOnlyStockViewer}<div><small>Unit cost</small><b>₹{b.unitCost.toFixed(2)}</b></div><div><small>Stock value</small><b>₹{(b.remainingQty*b.unitCost).toLocaleString('en-IN',{maximumFractionDigits:2})}</b></div><div><small>MFG</small><b>{b.mfgDate||'—'}</b></div><div><small>Received</small><b>{b.quantityReceived.toLocaleString('en-IN',{maximumFractionDigits:3})}</b></div>{/if}</div></article>{/each}</div>
    <div class="table-scroll inventory-stock-table"><table class="batch-table">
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
</section>{/if}
{#if !isReadOnlyStockViewer && showMovementHistory}<section class="panel batch-panel movement-history-panel">
  <div class="panel-title"><div><h2>Inventory timeline & history</h2><p>Search and review recorded stock movements, including receipts, issues, sales and RTO reconciliation.</p></div><button class="text-button" onclick={()=>setInventoryPanel('')}>Close history</button></div>
  {#if movementsLoading}<div class="empty-state" role="status">Loading movement history…</div>{:else if !movementsLoaded}<div class="empty-state">{movementsError||"Movement history not loaded."}<button class="secondary-action" onclick={()=>void ensureMovements()}>Retry movement history</button></div>{:else}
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
  <div class="table-footer">Showing {filteredMovements.length} matching records · Maximum 250 displayed records · Append-only movement log.</div>{/if}
</section>{/if}
{#if !isReadOnlyStockViewer && activeInventoryPanel==='audit'}<section class="panel inventory-note"><strong>Stock integrity</strong><p>Inventory batches are the stock ledger; POS batches are a restricted saleable-stock projection. Reconciliation is read-only and never repairs missing or mismatched records automatically. Stock corrections must be supported by an approved source transaction.</p></section>{/if}
{/if}
</div>

