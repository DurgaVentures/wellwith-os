<script lang="ts">
  import { thermalReceiptHtml, createThermalReceiptPng } from './thermalReceipt.mjs';
  import InvoicePeriod from './InvoicePeriod.svelte';
  import { onDestroy, untrack } from 'svelte';
  import { indiaSaleWindow, summarizeSales, formatRegisterMoney, type RegisterMetricRow, type RegisterSummary } from './salesRegisterMetrics.mjs';
  import { canAccessModule } from '../../permissions/rbac';
  import {dashboardDisplayReadCache} from '../../services/firebase/displayReadCache';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, getDoc, getDocFromServer, getDocs, getDocsFromServer, onSnapshot, limit, startAfter, orderBy, documentId, query, where, doc, runTransaction, serverTimestamp, type QuerySnapshot, type DocumentData } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { normalizeIndianMobile } from '../../services/customerIdentity';

  type SaleItem = {
    productId?: string; sku?: string; productName?: string; unit?: string; hsn?: string;
    quantity?: number; unitPrice?: number; masterUnitPrice?: number; lineTotal?: number; gstRate?: number; gstSnapshot?: Record<string, unknown>; isFree?: boolean; lineType?: string; saleUnit?: string; stockQuantity?: number; piecesPerPack?: number;
  };
  let { onEditInvoiceInPos = () => {}, safeMode=false, safeTotalsEnabled=false }: { onEditInvoiceInPos?: (sale: Sale) => void; safeMode?:boolean; safeTotalsEnabled?:boolean } = $props();
  type Sale = {
    id: string; invoiceNo: string; channel: string; status: string; paymentMode: string;
    customerName: string; customerMobile: string; customerId?: string; customerAddress?: string; customerState?: string; customerStateCode?: string; customerGstin?: string; items: SaleItem[];
    subtotal: number; total: number; currency: string; saleDate: string; invoiceIssueDate?: string;
    createdAt?: unknown; createdBy: string; safeUnits?:number|null; safeAmountKnown?:boolean; replacementInvoiceNo?: string; replacesInvoiceNo?: string;
    paymentTerminal?: { provider?: string; integrationStatus?: string; transactionReference?: string; rrn?: string; approvalCode?: string; cardLast4?: string; recordedAt?: unknown; recordedBy?: string };
  };

  let sales = $state<Sale[]>([]);
  let safeNextPage=$state<number|null>(null),safeCapped=$state(false),safeHistoryCapped=$state(false),safeHistoryScope=$state('');
  type SafeSalesRow={invoiceNo:string|null;date:string;channel:string;status:string;paymentMode:string;totalPaise:number|null;units?:number|null};
  type SafeSalesPage={rows:SafeSalesRow[];nextPage:number|null;capped:boolean;verifiedAt:string;examined:number;scopeFrom:string;scopeTo:string;scopeLimited:boolean};
  type SafeSalesSummary={summaryByChannel:Record<string,RegisterSummary>;complete:boolean;verifiedAt:string;examined:number};
  const pageSize=50, registerLimit=500;
  let renderLimit=$state(pageSize);
  let registerComplete=$state(false), registerMoreLoading=$state(false), registerPartialError=$state('');
  let summaryWindow=$state(indiaSaleWindow());
  let summaryByChannel=$state<Record<string,RegisterSummary>|null>(null);
  let summaryLoading=$state(false), summaryError=$state('');
  let todayByChannel=$state<Record<string,RegisterSummary>|null>(null),todayLoading=$state(false),todayError=$state('');
  let todayVerifiedAt=$state(''),monthVerifiedAt=$state(''),headVerifiedAt=$state('');
  let registerFresh=$state(false), olderWanted=$state(false);
  let verifiedUid='',verifiedRole='',verifiedHead:Sale[]=[];
  let headSnapshot:QuerySnapshot<DocumentData>|null=null,headRevision=0;
  let stopHead:(()=>void)|undefined,headTimer:ReturnType<typeof setTimeout>|undefined;
  let summaryTimer:ReturnType<typeof setTimeout>|undefined,todayTimer:ReturnType<typeof setTimeout>|undefined;
  let olderVerifiedAt=$state(''),todayRefreshPending=$state(false),monthRefreshPending=$state(false);
  let todayEpoch=0;
  let loadEpoch=0;
  let summaryEpoch=0;
  let invoiceConfigReady=$state(false);
  const isCurrent=(epoch:number,uid:string)=>loadEpoch===epoch&&auth?.currentUser?.uid===uid;
  function bounded<T>(promise:Promise<T>, message:string):Promise<T>{
    return new Promise<T>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error(message)),15000);
      promise.then(v=>{clearTimeout(timer);resolve(v);},e=>{clearTimeout(timer);reject(e);});
    });
  }
  let dateTimer: ReturnType<typeof setInterval>|undefined;
  onDestroy(()=>{historyAttempt++;loadEpoch++;summaryEpoch++;todayEpoch++;headRevision++;detailEpoch++;transferEpoch++;stopHead?.();if(headTimer)clearTimeout(headTimer);if(summaryTimer)clearTimeout(summaryTimer);if(todayTimer)clearTimeout(todayTimer);if(dateTimer)clearInterval(dateTimer);verifiedHead=[];verifiedUid='';verifiedRole='';});
  let loading = $state(true);
  let authorized = $state(false);
  let error = $state('');
  let searchText = $state('');
  let channelFilter = $state('all');
  const currentSummary=$derived(todayByChannel?.[channelFilter]??null);
  const currentMonth=$derived(summaryByChannel?.[channelFilter]??null);
  const channelTabs = [
    { id: 'all', label: 'All Sales', description: 'Every channel' },
    { id: 'store', label: 'Store', description: 'Retail counter' },
    { id: 'exhibition', label: 'Exhibition', description: 'Events & melas' },
    { id: 'b2b', label: 'B2B', description: 'Trade invoices' },
    { id: 'online', label: 'Online', description: 'Customer store' }
  ] as const;
  let paymentFilter = $state('all');
  let statusFilter = $state('all');
  let fromDate = $state('');
  let toDate = $state('');
  let selectedSale = $state<Sale | null>(null);
  let detailVerified=$state(false),detailLoading=$state(false),detailError=$state(''),detailEpoch=0;
  let showDetails = $state(false);
  let canManageCustomerProfiles = $state(false);
  let showCustomerProfileEditor = $state(false);
  let customerProfileName = $state('');
  let customerProfileMobile = $state('');
  let savingCustomerProfile = $state(false);
  let customerProfileError = $state('');
  let customerProfileNotice = $state('');
  type NameReview={saleId:string;invoiceNo:string;customerId:string;name:string;mobile:string;version:string};
  type NameRequest={action:'save';saleId:string;invoiceNo:string;name:string;version:string;requestId:string};
  let nameReview=$state<NameReview|null>(null),nameReviewBusy=$state(false);
  let pendingName=$state<{uid:string;payload:NameRequest}|null>(null),nameRecoveryBlocked=$state(false);
  const nameKey=(uid:string)=>'wellwith-invoice-customer-name-v1:'+uid;
  function restoreName(uid:string){
    pendingName=null;nameRecoveryBlocked=false;
    try{const raw=sessionStorage.getItem(nameKey(uid));if(!raw)return;
      const p=JSON.parse(raw) as {uid:string;payload:NameRequest},d=p?.payload;
      if(p?.uid!==uid||!d||d.action!=='save'||typeof d.saleId!=='string'||typeof d.invoiceNo!=='string'||typeof d.name!=='string'||typeof d.version!=='string'||!/^[a-f0-9]{64}$/.test(d.version)||typeof d.requestId!=='string')throw Error('Invalid name correction marker');
      pendingName=p;
    }catch{nameRecoveryBlocked=true;}
  }
  let showMobileFilters = $state(false);
  let canEditInvoices = $state(false);
  let canDeleteInvoices = $state(false);
  let invoiceRegisterRole = $state('');
  let waInvoiceResults = $state<Record<string,{busy:boolean;message:string;state?:string;requestId?:string}>>({});
  const canResend=(state?:string)=>['sent','delivered','read'].includes(state||'');
  function canSendRegisterInvoice(sale:Sale){
    return !safeMode&&authorized&&registerFresh&&!loading&&(!showDetails||selectedSale?.id!==sale.id||detailVerified)&&(['owner','super_admin','manager'].includes(invoiceRegisterRole)||
      (invoiceRegisterRole==='cashier'&&sale.createdBy===auth?.currentUser?.uid))&&
      sale.status==='completed'&&['store','exhibition'].includes(sale.channel)&&!!sale.customerId&&
      /^[6-9]\d{9}$/.test(normalizeIndianMobile(sale.customerMobile||''));
  }
  function registerInvoiceMessage(result:{queued?:boolean;reason?:string;state?:string;resend?:boolean}){
    if(result.queued)return result.resend?'Another copy queued.':'Queued for WhatsApp delivery.';
    if(result.reason==='already-recorded'||result.reason==='resend-pending'){
      if(result.state==='sent')return 'Sent · resend available';
      if(result.state==='delivered'||result.state==='read')return 'Delivered · resend available';
      if(['ready_for_delivery','claimed','sending'].includes(result.state||''))return 'Queued or sending.';
      return 'Delivery needs review.';
    }
    const reasons:Record<string,string>={
      'permission':'Invoice permission not recorded or expired.',
      'original-not-sent':'Original delivery must be confirmed first.',
      'proof':'Invoice permission needs review.',
      'stop':'Customer opted out. No invoice sent.',
      'identity':'Customer mobile identity needs review.',
      'invoice-changed':'Invoice details changed. Refresh and review.',
      'delivery-disabled':'Automatic invoice delivery is disabled.',
      'outside-delivery-window':'Older invoice requires separate review.',
      'settlement-review':'Only fully paid eligible invoices can be sent.',
      'original-reserved':'Original invoice already reserved. No duplicate sent.',
      'sale-updated':'Invoice has changed and requires separate review.',
      'edited-invoice':'Edited invoice requires separate review.',
      'not-final':'Invoice must be completed.',
      'disabled':'Invoice permission is disabled or not valid for this sale.'
    };
    return reasons[result.reason||'']||'Invoice needs review. No message queued.';
  }
  async function sendRegisterInvoice(sale:Sale){
    if(!canSendRegisterInvoice(sale)||!functions||waInvoiceResults[sale.id]?.busy)return;
    const uid=auth?.currentUser?.uid,mobile=normalizeIndianMobile(sale.customerMobile||'');
    if(!uid||!sale.customerId)return;
    const previous=waInvoiceResults[sale.id],requestId=previous?.requestId||(canResend(previous?.state)?crypto.randomUUID():undefined);
    waInvoiceResults[sale.id]={busy:true,message:'',requestId};
    try{
      const result=await httpsCallable(functions,'manageWhatsAppInvoiceDelivery')({action:requestId?'queueSalesRegisterResend':'queueSalesRegisterInvoice',input:{saleId:sale.id,invoiceNo:sale.invoiceNo,customerId:sale.customerId,mobile,...(requestId?{requestId}:{})}});
      if(auth?.currentUser?.uid!==uid)return;
      const data=result.data as {queued?:boolean;reason?:string;state?:string;resend?:boolean};
      waInvoiceResults[sale.id]={busy:false,message:registerInvoiceMessage(data),state:data.queued?'ready_for_delivery':data.state};
    }catch{
      // An uncertain response retries the same resend request, not a new copy.
      if(auth?.currentUser?.uid===uid)waInvoiceResults[sale.id]={busy:false,requestId,message:'Not confirmed. Check again.'};
    }
  }
  let showDeleteConfirm = $state(false);
  let deleteReason = $state('');
  let deletingInvoice = $state(false);
  let deleteError = $state('');
  let deleteNotice = $state('');
  let billWhatsappMobile = $state('');
  const defaultInvoiceSettings = { legalName: 'DURGA VENTURES', gstin: '29ABAFD3264A1ZV', address: 'SHOP NO 6, KADRI MALLIKATTA MARKET COMPLEX, BESIDE LIONS CLUB, KADRI, MANGALURU 575002', phone: '', stateCode: '29', stateName: 'Karnataka', invoiceFooter: 'Thank you for your business!' };
  let invoiceSettings = $state({...defaultInvoiceSettings});
  // The existing read-only review is the source of truth for the separately
  // authorized server-side replacement. Never mutate the original number.
  let selectedTransferIds = $state<string[]>([]);
  let showTransferModal = $state(false);
  let transferringInvoices = $state(false);
  let transferError = $state('');
  let transferEpoch=0;
  let transferNotice=$state('');
  type ReplacementInput={eventId:string;saleId:string;invoiceNo:string;reviewDigest:string;transferConfirmed:true};
  let pendingTransfer=$state.raw<ReplacementInput|null>(null);
  type ReplacementTarget={lotIssues?:string[];originReason?:string;independentOpeningEvidence?:{state:string;reviewOnly:boolean}|null;mfgDate?:string;expiryDate?:string;receivedDate?:string;batchId:string;batchNo:string;before:number|null;after:number|null;unitCost:number|null;costDifference:number|null;origin:string;mirrorMatches:boolean;hasBalance:boolean;eligibleTransfer:boolean;combinedAvailable:boolean;combinedAfter:number|null;transferIds:string[]};
  type ReplacementRow={invoiceNo:string;productName:string;batchNo:string;expiryDate:string;quantity:number;source:{mfgDate?:string;expiryDate?:string;receivedDate?:string;batchId:string;before:number;after:number;unitCost:number};targets:ReplacementTarget[]};
  type ReplacementReview={readOnly:boolean;event:{id:string;name:string};numbering:{nextCandidate:string;numberReserved:boolean};periodOpen:boolean;invoiceReviews:{saleId:string;invoiceNo:string;total:number;paymentMode:string;gstPreserved:boolean;recordedWhatsAppEvidence:boolean;delivery?:{state:string;recordedState?:string;verifiedProviderBinding:boolean};issuedPdfEvidence?:{state:string;downloadVerified:false};blockers:string[];transferBlockers:string[]}[];rows:ReplacementRow[];allRowsHaveUniqueTransferredCandidate:boolean;allRecordsReadyForSeparateApproval:boolean;allRecordsReadyForTransfer:boolean;reviewDigest:string};
  let replacementReview=$state<ReplacementReview|null>(null);
  let correctionEvents=$state<{id:string;label:string}[]>([]),correctionEventId=$state('');
  let transferSelectedNumbers=$state<string[]>([]);
  const canReviewExhibitionCorrection=$derived(authorized&&['owner','super_admin','manager'].includes(invoiceRegisterRole));
  const selectedStoreSales = $derived(sales.filter(sale => selectedTransferIds.includes(sale.id) && sale.channel === 'store' && sale.status === 'completed'));
  function toggleTransferSelection(id: string, checked: boolean) {
    if (!registerComplete||!canReviewExhibitionCorrection||transferringInvoices) return;
    if(checked&&selectedTransferIds.length>=10&&!selectedTransferIds.includes(id)){transferError='Review up to 10 invoices at a time.';return;}
    transferError='';selectedTransferIds = checked ? [...new Set([...selectedTransferIds, id])] : selectedTransferIds.filter(value => value !== id);
  }
  function toggleVisibleStoreSales(checked: boolean) {
    if (!registerComplete||!canReviewExhibitionCorrection||transferringInvoices) return;
    const ids = eligibleStoreSales.map(sale => sale.id);
    const next=checked ? [...new Set([...selectedTransferIds, ...ids])] : selectedTransferIds.filter(id => !ids.includes(id));
    if(next.length>10){transferError='Select up to 10 specific Store invoices to review.';return;}
    transferError='';selectedTransferIds=next;
  }
  function closeTransferReview(){correctionEvents=[];correctionEventId='';transferEpoch++;showTransferModal=false;transferringInvoices=false;replacementReview=null;transferError='';pendingTransfer=null;}
  function dismissTransferReview(){if(!transferringInvoices)closeTransferReview();}
  const canReplaceStoreInvoice=$derived(authorized&&invoiceRegisterRole==='super_admin');
  async function startChannelCorrection(sale:Sale){
    if(!canReplaceStoreInvoice||!detailVerified||!registerComplete||sale.status!=='completed'||sale.channel!=='store'||(historyDetail&&!sales.some(s=>s.id===sale.id)))return;
    selectedTransferIds=[sale.id];closeDetails();await openBulkTransfer();
  }
  async function confirmChannelCorrection(){
    const uid=auth?.currentUser?.uid,r=replacementReview;
    if(!uid||!functions||!canReplaceStoreInvoice||!registerFresh||!registerComplete||transferringInvoices||!r||r.invoiceReviews.length!==1||!r.allRecordsReadyForTransfer)return;
    if(!pendingTransfer){
      const i=r.invoiceReviews[0];
      pendingTransfer={saleId:i.saleId,invoiceNo:i.invoiceNo,eventId:r.event.id,reviewDigest:r.reviewDigest,transferConfirmed:true};
    }
    const payload=pendingTransfer,epoch=transferEpoch;
    const current=()=>transferEpoch===epoch&&auth?.currentUser?.uid===uid&&canReplaceStoreInvoice;
    transferringInvoices=true;transferError='';
    try{
      const {data:result}=await httpsCallable<ReplacementInput,{saved:boolean;originalInvoiceNo:string;replacementInvoiceNo:string;replacementSaleId:string}>(functions,'replaceStoreInvoiceWithExhibition')(payload);
      if(!current())return;
      if(!result?.saved||result.originalInvoiceNo!==payload.invoiceNo||!result.replacementInvoiceNo||!result.replacementSaleId)throw Error('Replacement outcome not confirmed.');
      transferNotice=payload.invoiceNo+' cancelled and replaced by '+result.replacementInvoiceNo+'. Store restored, Exhibition deducted; existing payment retained.';
      pendingTransfer=null;dashboardDisplayReadCache.clear();await loadSales();
    }catch(e){
      if(current()){
        const code=(e as {code?:string})?.code;
        transferError=(e instanceof Error?e.message:'Replacement not confirmed.')+' '+(code==='functions/failed-precondition'||code==='functions/invalid-argument'||code==='functions/permission-denied'?'No new correction confirmed. Close and refresh to review records.':'Outcome uncertain. Retry the same correction or refresh the original invoice to check its replacement link.');
      }
    }finally{if(current())transferringInvoices=false;}
  }
  async function openBulkTransfer(chosenEventId?:string) {
    transferError='';replacementReview=null;pendingTransfer=null;
    if(!chosenEventId){correctionEvents=[];correctionEventId='';}
    if(!db||!functions||!auth?.currentUser||!canReviewExhibitionCorrection||!registerComplete||transferringInvoices){transferError='Connect with an active management account and refresh the register before reviewing.';return;}
    if(!selectedStoreSales.length||selectedStoreSales.length>10){transferError='Select 1–10 completed Store invoices.';return;}
    const uid=auth.currentUser.uid,epoch=++transferEpoch;
    const current=()=>transferEpoch===epoch&&auth?.currentUser?.uid===uid&&canReviewExhibitionCorrection;
    const invoices=selectedStoreSales.map(sale=>({saleId:sale.id,invoiceNo:sale.invoiceNo})).sort((a,b)=>a.invoiceNo.localeCompare(b.invoiceNo));
    transferSelectedNumbers=invoices.map(s=>s.invoiceNo);showTransferModal=true;transferringInvoices=true;
    try{
      const day=indiaDay(new Date());
      const events=await getDocsFromServer(query(collection(db,'exhibitionEvents'),where('status','==','active'),limit(51)));
      if(!current())return;
      const active=events.docs.filter(event=>event.data().isPosConfig!==true&&String(event.data().startDate??'')<=day&&String(event.data().endDate??'')>=day);
      if(events.size>50||!active.length)throw Error('No unambiguous current canonical exhibition. Review Exhibition settings.');
      const eligible=active.length===1?active:active.filter(event=>event.data().stockScopeVersion===1&&!event.data().closedAt&&!event.data().closedBy&&!event.data().reconciledAt);
      correctionEvents=eligible.map(event=>({id:event.id,label:[event.data().eventName||event.id,event.data().venue,event.data().city,event.id].filter(Boolean).join(' · ')}));
      if(!eligible.length)throw Error('No current exhibition with exact event-specific stock. Review Exhibition settings.');
      if(active.length>1&&!chosenEventId)return;
      const picked=eligible.find(event=>event.id===(chosenEventId||eligible[0].id));
      if(!picked)throw Error('Selected exhibition is no longer eligible. Close and review again.');
      correctionEventId=picked.id;
      const {data:r}=await httpsCallable<{eventId:string;invoices:{saleId:string;invoiceNo:string}[]},ReplacementReview>(functions,'reviewExhibitionStockCorrection')({eventId:picked.id,invoices});
      if(!current())return;
      if(r?.readOnly!==true||r.numbering?.numberReserved!==false||r.event?.id!==picked.id||!Array.isArray(r.invoiceReviews)||r.invoiceReviews.length!==invoices.length||!Array.isArray(r.rows)||!Array.isArray(r.invoiceReviews)||!invoices.every(s=>r.invoiceReviews.some(i=>i.invoiceNo===s.invoiceNo))||typeof r.reviewDigest!=='string')throw Error('Read-only review could not be verified. Refresh and try again.');
      replacementReview=r;
    }catch(e){if(current())transferError=e instanceof Error?e.message:'Review unavailable.';}
    finally{if(current())transferringInvoices=false;}
  }
  const targetStatus=(t:ReplacementTarget,unique:boolean)=>!t.mirrorMatches?'Stock and POS mirror need review · not eligible':!t.hasBalance?'Insufficient stock · not eligible':t.eligibleTransfer&&!t.combinedAvailable?'Combined selected quantity exceeds available stock · not eligible':t.origin==='linked-source-transfer'&&t.eligibleTransfer&&t.combinedAvailable?(unique?'Verified prior transfer · candidate':'Multiple verified transfer candidates · review required'):t.origin==='independent-lot'?(t.eligibleTransfer&&t.combinedAvailable?'Verified opening lot · candidate':'Independent opening lot · not eligible'):t.origin==='independent-transfer-root'?'Transfer not linked to original lot · not eligible':'Transfer ancestry invalid or later than sale · not eligible';
  const correctionEvidenceLabels:Record<string,string> = {
    'inventory-last-movement-missing-initial-matches-mirror':'Inventory has only its initial movement; POS references that same movement. Exact movement history still needs review.',
    'last-movement-mirror-mismatch':'Inventory and POS latest movement references differ.',
    'quantity-mismatch-or-invalid':'Inventory / POS quantity differs or is invalid.',
    'transfer-after-sale':'This recorded transfer occurred after the original sale.',
    'paired-movement-after-sale':'A recorded transfer movement occurred after the original sale.',
    'verified-prior-source-transfer':'Prior transfer ancestry matches original lot.',
    'no-recorded-transfer-ancestry':'No recorded transfer ancestry for this lot.',
    'verified-independent-opening-lot':'Independent opening receipt verified.',
    'opening-evidence-conflict':'Opening-stock evidence has a timing, identity or cost conflict.',
    'not-proven':'Independent opening receipt not verified.',
    'original-pdf-metadata-verified':'Original PDF metadata verified. The exact sent PDF will be preserved when you confirm. If unavailable, no transfer is made.',
    'exact-original-pdf-evidence-needs-review':'Exact published invoice PDF evidence needs finance review.',
    'delivery-bound-proof-incomplete':'Recorded message identity or delivery requires finance review.',
    'owner-review-required':'Owner review required for an issued invoice.',
    'read':'Read by customer','delivered':'Delivered to customer','sent':'Accepted for sending by provider',
    'provider-binding-needs-review':'Recorded provider state needs identity verification','ready_for_delivery':'Queued for delivery','claimed':'Preparing delivery',
    'held':'Delivery held','sending':'Delivery in progress','uncertain':'Provider outcome uncertain','rejected':'Rejected','failed':'Delivery failed','no-original-record':'No original delivery record'
  };
  const evidenceLabel=(code:string)=>correctionEvidenceLabels[code]??code.replaceAll('-',' ');
  const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value || 0);
  const timestampDate = (value: unknown): Date | null => {
    if (value && typeof value === 'object' && 'toDate' in value && typeof (value as {toDate?: unknown}).toDate === 'function') {
      return (value as {toDate: () => Date}).toDate();
    }
    return null;
  };
  const indiaDay = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit' }).format(date);
  const displayBusinessDay = (day: string) => new Date(day+'T00:00:00Z').toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'});
  const recordedAt = (sale: Sale) => timestampDate(sale.createdAt)?.toLocaleString('en-IN', { day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata' }) || sale.invoiceIssueDate || '—';
  const wasDateDifferent = (sale: Sale) => {
    const date = timestampDate(sale.createdAt);
    return Boolean(sale.saleDate && (sale.invoiceIssueDate || (date ? indiaDay(date) : '')) && sale.saleDate !== (sale.invoiceIssueDate || (date ? indiaDay(date) : '')));
  };
  const displayDate = (sale: Sale) => safeMode ? (sale.saleDate ? displayBusinessDay(sale.saleDate) : '—') : wasDateDifferent(sale) ? displayBusinessDay(sale.saleDate) + ' · actual sale' : timestampDate(sale.createdAt) ? recordedAt(sale) : sale.saleDate || '—';
  type SearchFilters={term:string;channel:string;payment:string;status:string;from:string;to:string};
  function currentSearchFilters():SearchFilters {
    return {term:searchText.trim().toLowerCase(),channel:channelFilter,payment:paymentFilter,status:statusFilter,from:fromDate,to:toDate};
  }
  function matchesRegisterFilters(sale:Sale, filters:SearchFilters){
    const {term,channel,payment,status,from,to}=filters;
    const matchesSearch = !term || (safeMode?[sale.invoiceNo,sale.channel]:[sale.invoiceNo, sale.customerName, sale.customerMobile, sale.channel, ...sale.items.map(item => `${item.productName ?? ''} ${item.sku ?? ''}`)]).join(' ').toLowerCase().includes(term);
    const date = sale.saleDate || timestampDate(sale.createdAt)?.toISOString().slice(0, 10) || '';
    return matchesSearch && (channel==='all'||sale.channel===channel) && (payment==='all'||sale.paymentMode===payment) && (status==='all'||sale.status===status) && (!from||date>=from) && (!to||date<=to);
  }
  const filteredSales=$derived.by(()=>{const filters=currentSearchFilters();return sales.filter(sale=>matchesRegisterFilters(sale,filters));});
  // Historical lookup is deliberately separate: never add rows to the latest-500
  // register, summaries, bulk correction selection or CSV export.
  const historyPageSize=100;
  let historyAttempt=0;
  let historyActive=$state(false),historyLoading=$state(false),historyError=$state('');
  let historyReadAt=$state(''),historyFound=$state<Sale[]>([]);
  let historyCursor=$state<string|null>(null),historyNext=$state<string|null>(null);
  let historyStarts=$state<(string|null)[]>([null]),historyPageIndex=$state(0);
  let historyExamined=$state(0),historyFinished=$state(false),historyPageReady=$state(false);
  let historyUnreviewable=$state<number[]>([]);
  let historyKey=$state(''),historyDetail=$state(false),historyNotice=$state('');
  function resetHistory(notice=''){
    historyNotice=notice;safeHistoryCapped=false;safeHistoryScope='';historyAttempt++;historyActive=false;historyLoading=false;historyError='';historyReadAt='';historyFound=[];
    historyCursor=null;historyNext=null;historyStarts=[null];historyPageIndex=0;historyExamined=0;
    historyFinished=false;historyPageReady=false;historyKey='';historyUnreviewable=[];
  }
  $effect(()=>{
    const key=JSON.stringify(currentSearchFilters()),fresh=registerFresh,access=authorized;
    untrack(()=>{if(historyActive&&(!fresh||!access||historyKey!==key))resetHistory(!fresh||!access?'Historical search cleared because connection or access changed.':'Historical search cleared because filters changed.');});
  });
  class HistoricalAccessError extends Error{}
  function historyAccessLost(e:unknown){return e instanceof HistoricalAccessError||['permission-denied','unauthenticated','firestore/permission-denied','firestore/unauthenticated'].includes(String((e as {code?:unknown})?.code??''));}
  async function verifyHistoryRole(uid:string,role:string){
    if(safeMode||!db)throw Error('Operational invoice detail is not available.');
    const profile=await bounded(getDocFromServer(doc(db,'users',uid)),'Could not verify your current access.');
    if(profile.metadata.fromCache||profile.metadata.hasPendingWrites||!profile.exists()||profile.data().status!=='active'||!canAccessModule(profile.data().role,'sales')||String(profile.data().role??'').trim().toLowerCase()!==role){
      throw new HistoricalAccessError('Your assigned role needs to be verified again. Refresh the register.');
    }
  }
  async function readHistoryPage(cursor:string|null,index:number){
    if(safeMode){await readSafeHistoryPage(index);return;}
    const uid=auth?.currentUser?.uid??'',epoch=loadEpoch,role=invoiceRegisterRole,filters=currentSearchFilters(),key=JSON.stringify(filters);
    if(!db||!uid||!authorized||!registerFresh||historyLoading||registerMoreLoading||!historyActive||key!==historyKey)return;
    const attempt=++historyAttempt;
    const current=()=>isCurrent(epoch,uid)&&historyAttempt===attempt&&authorized&&registerFresh&&invoiceRegisterRole===role&&JSON.stringify(currentSearchFilters())===key;
    historyLoading=true;historyError='';historyPageReady=false;historyFound=[];historyReadAt='';historyFinished=false;historyNext=null;
    historyCursor=cursor;historyPageIndex=index;historyExamined=index*historyPageSize;
    try{
      await verifyHistoryRole(uid,role);
      if(!current())return;
      const ordered=query(collection(db,'sales'),orderBy(documentId(),'asc'));
      const page=await bounded(getDocsFromServer(cursor===null?query(ordered,limit(historyPageSize)):query(ordered,startAfter(cursor),limit(historyPageSize))),'Historical search took too long. Retry this page.');
      if(!current())return;
      if(page.metadata.fromCache||page.metadata.hasPendingWrites)throw Error('Historical invoices were not confirmed by the server.');
      if(new Set(page.docs.map(row=>row.id)).size!==page.size||(cursor!==null&&page.docs.some(row=>row.id===cursor)))throw Error('Historical cursor changed. Restart the search.');
      const matches:Sale[]=[];let unreviewable=0;
      for(const row of page.docs){
        try{
          const sale=decodeSale(row);
          const date=sale.saleDate||timestampDate(sale.createdAt)?.toISOString().slice(0,10)||'';
          if((filters.from||filters.to)&&(!date||!/^\d{4}-\d{2}-\d{2}$/.test(date))){unreviewable++;continue;}
          if(matchesRegisterFilters(sale,filters))matches.push(sale);
        }catch{unreviewable++;}
      }
      historyFound=matches;historyUnreviewable=[...historyUnreviewable.slice(0,index),unreviewable];
      historyExamined=index*historyPageSize+page.size;historyReadAt=verifiedTime();historyPageReady=true;
      historyFinished=page.size<historyPageSize;historyNext=historyFinished?null:page.docs[page.docs.length-1].id;
      historyStarts=historyStarts.slice(0,index+1);
    }catch(e){if(current()){if(historyAccessLost(e)){void loadSales();return;}historyError=e instanceof Error?e.message:'Unable to verify historical invoices.';historyFound=[];historyPageReady=false;}}
    finally{if(current())historyLoading=false;}
  }
  function startHistory(){
    if(!authorized||!registerFresh||registerMoreLoading)return;
    resetHistory();historyActive=true;historyKey=JSON.stringify(currentSearchFilters());void readHistoryPage(null,0);
  }
  function continueHistory(){
    if(!historyPageReady||historyNext===null||historyLoading)return;
    const next=historyNext,index=historyPageIndex+1;
    historyStarts=[...historyStarts.slice(0,index),next];void readHistoryPage(next,index);
  }
  async function openHistoricalDetail(sale:Sale){
    if(safeMode)return;
    const uid=auth?.currentUser?.uid??'',epoch=loadEpoch,role=invoiceRegisterRole,attempt=historyAttempt,key=historyKey;
    const current=()=>isCurrent(epoch,uid)&&historyActive&&historyAttempt===attempt&&authorized&&registerFresh&&historyKey===key&&JSON.stringify(currentSearchFilters())===key&&invoiceRegisterRole===role;
    if(!current()||!historyPageReady||historyLoading)return;
    historyLoading=true;historyError='';
    try{
      await verifyHistoryRole(uid,role);
      if(!current())return;
      // The row reflects an earlier read. Always verify its exact current document.
      openDetails(sale,true);
    }catch(e){if(current()){if(historyAccessLost(e)){void loadSales();return;}historyError=e instanceof Error?e.message:'Unable to verify current access.';historyFound=[];historyPageReady=false;}}
    finally{if(current())historyLoading=false;}
  }
  const visibleSales=$derived(filteredSales.slice(0,renderLimit));
  const loadedRegisterValue=$derived(filteredSales.filter(sale=>sale.status==='completed'&&(!safeMode||sale.safeAmountKnown)).reduce((sum,sale)=>sum+Number(sale.total??sale.subtotal??0),0));
  const safeUnknownAmounts=$derived(safeMode?filteredSales.filter(sale=>sale.status==='completed'&&!sale.safeAmountKnown).length:0);
  const rowAmount=(sale:Sale)=>safeMode&&!sale.safeAmountKnown?'—':money(sale.total);
  const rowUnits=(sale:Sale)=>safeMode?(sale.safeUnits??'—'):sale.items.reduce((n,item)=>n+Number(item.quantity??0),0);
  $effect(()=>{const filtered=!!(searchText.trim()||channelFilter!=='all'||paymentFilter!=='all'||statusFilter!=='all'||fromDate||toDate);renderLimit=pageSize;if(filtered)olderWanted=true;});
  $effect(()=>{if(!safeMode&&olderWanted&&authorized&&registerFresh&&headSnapshot&&!registerComplete&&!registerMoreLoading&&!registerPartialError){void loadRemainingSales(headSnapshot,loadEpoch,auth?.currentUser?.uid??'',headRevision);}});
  $effect(()=>{if(safeMode&&olderWanted&&authorized&&registerFresh&&safeNextPage!==null&&!registerMoreLoading&&!registerPartialError)untrack(()=>{void loadSafeOlder();});});
  const eligibleStoreSales = $derived(filteredSales.filter(sale => sale.channel === 'store' && sale.status === 'completed'));

  function safeSale(row:SafeSalesRow,index:number):Sale{
    const known=typeof row.totalPaise==='number'&&Number.isSafeInteger(row.totalPaise)&&row.totalPaise>=0;
    return {id:'safe-row-'+index,invoiceNo:row.invoiceNo||'—',saleDate:row.date||'',channel:row.channel,status:row.status,paymentMode:row.paymentMode,customerName:'',customerMobile:'',items:[],subtotal:known?Number(row.totalPaise)/100:NaN,total:known?Number(row.totalPaise)/100:NaN,currency:'INR',createdBy:'',safeUnits:typeof row.units==='number'&&Number.isFinite(row.units)&&row.units>=0?row.units:null,safeAmountKnown:known};
  }
  function safeReadTime(stamp:string){
    const t=new Date(stamp);if(!Number.isFinite(t.getTime()))throw Error('Sales response is not verified.');
    return t.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  }
  async function requestSafePage(page:number,filters:SearchFilters):Promise<SafeSalesPage>{
    if(!functions)throw Error('Sales Register is not connected.');
    const result=await bounded(httpsCallable(functions,'readGeneralSalesRegister')({action:'list',page,from:filters.from,to:filters.to,channel:filters.channel,payment:filters.payment,status:filters.status,term:filters.term}),'Sales Register is taking longer. Refresh to verify.');
    const data=result.data as SafeSalesPage;
    if(!data||!Array.isArray(data.rows)||data.rows.length>pageSize||typeof data.capped!=='boolean'||!Number.isSafeInteger(data.examined)||data.examined<0||(data.nextPage!==null&&data.nextPage!==page+1))throw Error('Sales response is not verified.');
    safeReadTime(data.verifiedAt);return data;
  }
  const emptySafeFilters:SearchFilters={term:'',channel:'all',payment:'all',status:'all',from:'',to:''};
  function safeAccessLost(e:unknown){return ['permission-denied','unauthenticated','functions/permission-denied','functions/unauthenticated'].includes(String((e as {code?:unknown})?.code??''));}
  function revokeSafeRegister(){
    loadEpoch++;summaryEpoch++;todayEpoch++;historyAttempt++;clearVerifiedRegister();safeNextPage=null;safeCapped=false;authorized=false;setRegisterFresh(false);registerComplete=false;registerMoreLoading=false;todayLoading=false;summaryLoading=false;loading=false;error='Sales Register access is no longer authorized.';
  }
  async function loadSafeRegister(){
    const epoch=++loadEpoch,uid=auth?.currentUser?.uid??'';
    stopHead?.();stopHead=undefined;clearVerifiedRegister();safeNextPage=null;safeCapped=false;registerComplete=false;registerMoreLoading=false;olderWanted=!!(searchText.trim()||channelFilter!=='all'||paymentFilter!=='all'||statusFilter!=='all'||fromDate||toDate);renderLimit=pageSize;registerPartialError='';todayError='';summaryError='';summaryLoading=false;todayLoading=false;summaryEpoch++;todayEpoch++;
    selectedTransferIds=[];closeDetails();invoiceRegisterRole='';setRegisterFresh(false);authorized=false;loading=true;error='';
    if(!uid||!functions){loading=false;error='Sign in with an active WELLWITH OS account to view sales.';return;}
    try{
      const result=await requestSafePage(0,emptySafeFilters);if(!isCurrent(epoch,uid)||!safeMode)return;
      sales=result.rows.map((r,i)=>safeSale(r,i));safeNextPage=result.nextPage;safeCapped=result.capped;registerComplete=result.nextPage===null;headVerifiedAt=safeReadTime(result.verifiedAt);authorized=true;setRegisterFresh(true);loading=false;updateSummaryWindow();
      if(safeTotalsEnabled)refreshTotals(epoch,uid);
    }catch(e){if(isCurrent(epoch,uid)){clearVerifiedRegister();authorized=false;setRegisterFresh(false);loading=false;error=safeAccessLost(e)?'Sales Register access is not available for this account.':'Could not verify the Sales Register. Refresh to try again.';}}
  }
  async function loadSafeOlder(){
    const epoch=loadEpoch,uid=auth?.currentUser?.uid??'';
    if(!uid||!authorized||!registerFresh||registerMoreLoading||safeNextPage===null)return;
    registerMoreLoading=true;registerPartialError='';
    try{
      // Same bounded latest-500 contract as the legacy register. Explicit load
      // older only, one server policy check per page; no background raw listener.
      let next:number|null=safeNextPage;
      while(next!==null&&next<10&&isCurrent(epoch,uid)&&authorized){
        const page=await requestSafePage(next,emptySafeFilters);if(!isCurrent(epoch,uid)||!authorized)return;
        sales=[...sales,...page.rows.map((r,i)=>safeSale(r,next!*pageSize+i))];next=page.nextPage;safeNextPage=next;safeCapped=page.capped;olderVerifiedAt=safeReadTime(page.verifiedAt);
      }
      if(isCurrent(epoch,uid))registerComplete=safeNextPage===null;
    }catch(e){if(isCurrent(epoch,uid)){if(safeAccessLost(e)){revokeSafeRegister();return;}registerPartialError='Some invoices could not be verified. Retry older invoices.';}}
    finally{if(isCurrent(epoch,uid))registerMoreLoading=false;}
  }
  async function readSafeHistoryPage(index:number){
    const uid=auth?.currentUser?.uid??'',epoch=loadEpoch,filters=currentSearchFilters(),key=JSON.stringify(filters);
    if(!uid||!authorized||!registerFresh||historyLoading||registerMoreLoading||!historyActive||historyKey!==key||index<0||index>=10)return;
    const attempt=++historyAttempt,current=()=>isCurrent(epoch,uid)&&historyAttempt===attempt&&authorized&&registerFresh&&JSON.stringify(currentSearchFilters())===key;
    historyLoading=true;historyError='';historyPageReady=false;historyFound=[];historyReadAt='';historyFinished=false;historyNext=null;
    historyCursor=String(index);historyPageIndex=index;
    try{
      const page=await requestSafePage(index,filters);if(!current())return;
      historyFound=page.rows.map((r,i)=>safeSale(r,index*pageSize+i));historyReadAt=safeReadTime(page.verifiedAt);historyExamined=index*pageSize+page.examined;safeHistoryCapped=page.capped;safeHistoryScope=page.scopeLimited?'Date search bounded to '+page.scopeFrom+' through '+page.scopeTo+'. Other dates were not examined.':'';historyPageReady=true;historyFinished=page.nextPage===null;historyNext=page.nextPage===null?null:String(page.nextPage);
      historyStarts=historyStarts.slice(0,index+1);
    }catch(e){if(current()){if(safeAccessLost(e)){revokeSafeRegister();return;}historyError='Unable to verify safe invoice search. Retry this page or narrow date filters.';historyFound=[];}}
    finally{if(current())historyLoading=false;}
  }
  async function loadSafeSummary(epoch:number,uid:string,todayOnly:boolean){
    if(!functions||!safeTotalsEnabled||!authorized||!isCurrent(epoch,uid))return;
    const w=updateSummaryWindow(),shared=w.monthStart===w.today,attempt=todayOnly?++todayEpoch:++summaryEpoch;
    const current=()=>isCurrent(epoch,uid)&&authorized&&safeTotalsEnabled&&(todayOnly?todayEpoch:summaryEpoch)===attempt&&indiaSaleWindow().today===w.today;
    if(todayOnly||shared){todayLoading=true;todayError='';todayByChannel=null;todayVerifiedAt='';}
    if(!todayOnly||shared){summaryLoading=true;summaryError='';summaryByChannel=null;monthVerifiedAt='';}
    try{
      const result=await bounded(httpsCallable(functions,'readGeneralSalesRegister')({action:'summary',from:todayOnly?w.today:w.monthStart,to:w.today}),'Totals are taking longer. Retry totals.');
      if(!current())return;const data=result.data as SafeSalesSummary;
      if(!data?.complete||!data.summaryByChannel)throw Error('Totals exceed the verified read limit or are incomplete.');
      const stamp=safeReadTime(data.verifiedAt);
      if(todayOnly||shared){todayByChannel=data.summaryByChannel;todayVerifiedAt=stamp;}
      if(!todayOnly||shared){summaryByChannel=data.summaryByChannel;monthVerifiedAt=stamp;}
    }catch(e){if(current()){const message=safeAccessLost(e)?'Totals are not enabled for this account.':'Totals could not be fully verified. Retry totals.';if(todayOnly||shared)todayError=message;if(!todayOnly||shared)summaryError=message;}}
    finally{if(current()){if(todayOnly||shared)todayLoading=false;if(!todayOnly||shared)summaryLoading=false;}}
  }
  function decodeRegister(snapshot: QuerySnapshot<DocumentData>): Sale[]{return snapshot.docs.map(decodeSale);}
  function decodeSale(d:{id:string;data:()=>DocumentData}):Sale{
        const v = d.data();
        const items = Array.isArray(v.items) ? v.items.map((item: Record<string, unknown>) => ({
          productId: String(item.productId ?? ''), sku: String(item.sku ?? ''),
          productName: String(item.productName ?? ''), unit: String(item.unit ?? 'pcs'), hsn: String(item.hsn ?? ''),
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
          customerName: String(v.customerName ?? ''), customerMobile: String(v.customerMobile ?? ''), customerId: String(v.customerId ?? ''), customerAddress: String(v.customerAddress ?? ''), customerState: String(v.customerState ?? ''), customerStateCode: String(v.customerStateCode ?? ''), customerGstin: String(v.customerGstin ?? ''),
          items, subtotal: Number(v.subtotal ?? 0), total: Number(v.total ?? v.subtotal ?? 0),
          currency: String(v.currency ?? 'INR'), saleDate: String(v.saleDate ?? ''), invoiceIssueDate: String(v.invoiceIssueDate ?? ''),
          createdAt: v.createdAt, createdBy: String(v.createdBy ?? ''), replacementInvoiceNo: String(v.replacementInvoiceNo??''), replacesInvoiceNo: String(v.replacesInvoiceNo??''),
          paymentTerminal: v.paymentTerminal && typeof v.paymentTerminal === 'object' ? {
            provider: String(v.paymentTerminal.provider ?? ''), integrationStatus: String(v.paymentTerminal.integrationStatus ?? ''),
            transactionReference: String(v.paymentTerminal.transactionReference ?? ''), rrn: String(v.paymentTerminal.rrn ?? ''),
            approvalCode: String(v.paymentTerminal.approvalCode ?? ''), cardLast4: String(v.paymentTerminal.cardLast4 ?? ''),
            recordedAt: v.paymentTerminal.recordedAt, recordedBy: String(v.paymentTerminal.recordedBy ?? '')
          } : undefined
        };
  }
  const verifiedTime=()=>new Date().toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  function updateSummaryWindow(){
    const window=indiaSaleWindow();
    if(summaryWindow.today!==window.today){todayByChannel=null;todayVerifiedAt='';}
    if(summaryWindow.monthStart!==window.monthStart){summaryByChannel=null;monthVerifiedAt='';}
    summaryWindow=window;
    return window;
  }
  async function readSummaryRange(window:ReturnType<typeof indiaSaleWindow>,todayOnly:boolean,stillCurrent:()=>boolean){
    const firestore=db;if(!firestore)return null;
    const rows:RegisterMetricRow[]=[],seen=new Set<string>();
    const dateQuery=query(collection(firestore,'sales'),where('saleDate','>=',todayOnly?window.today:window.monthStart),where('saleDate','<=',window.today),orderBy('saleDate','asc'));
    let page=await bounded(getDocsFromServer(query(dateQuery,limit(250))),todayOnly?'Today’s summary is taking longer. Retry totals.':'Monthly summary is taking longer. Retry totals.');
    while(stillCurrent()){
      if(page.metadata.fromCache||page.metadata.hasPendingWrites)throw Error('Only confirmed server totals are shown. Reconnect and retry.');
      for(const row of page.docs){if(seen.has(row.id))throw Error('Sales changed while reading totals. Retry to verify.');seen.add(row.id);const v=row.data();rows.push({status:v.status,saleDate:v.saleDate,channel:v.channel,total:v.total,subtotal:v.subtotal,paymentMode:v.paymentMode,paidAmount:v.paidAmount,netBalanceDue:v.netBalanceDue,balanceDue:v.balanceDue,creditNoteAmount:v.creditNoteAmount,paymentBreakdown:v.paymentBreakdown});}
      if(page.size<250)return summarizeSales(rows,window);
      page=await bounded(getDocsFromServer(query(dateQuery,startAfter(page.docs[page.docs.length-1]),limit(250))),todayOnly?'Today’s summary is taking longer. Retry totals.':'Monthly summary is taking longer. Retry totals.');
    }
    return null;
  }
  async function loadRegisterSummary(epoch:number,uid:string,todayOnly=false){
    if(safeMode){await loadSafeSummary(epoch,uid,todayOnly);return;}
    if(!db||!authorized||!isCurrent(epoch,uid))return;
    const window=updateSummaryWindow(),shared=window.monthStart===window.today;
    const attempt=todayOnly?++todayEpoch:++summaryEpoch;
    const stillCurrent=()=>isCurrent(epoch,uid)&&authorized&&(todayOnly?todayEpoch:summaryEpoch)===attempt&&indiaSaleWindow().today===window.today;
    if(todayOnly||shared){todayLoading=true;todayError='';}if(!todayOnly||shared){summaryLoading=true;summaryError='';}
    try{
      const result=await readSummaryRange(window,todayOnly,stillCurrent);
      if(result&&stillCurrent()){
        if(todayOnly||shared){todayByChannel=result;todayVerifiedAt=verifiedTime();}
        if(!todayOnly||shared){summaryByChannel=result;monthVerifiedAt=verifiedTime();}
      }
    }catch(e){if(stillCurrent()){if(todayOnly||shared)todayError=e instanceof Error?e.message:'Today’s totals unavailable.';if(!todayOnly||shared)summaryError=e instanceof Error?e.message:'Monthly totals unavailable.';}}
    finally{if(stillCurrent()){if(todayOnly||shared){todayLoading=false;if(todayRefreshPending)scheduleSummary(epoch,uid,true);}if(!todayOnly||shared){summaryLoading=false;if(!shared&&monthRefreshPending)scheduleSummary(epoch,uid,false);}}}
  }
  function refreshTotals(epoch:number,uid:string){const w=indiaSaleWindow();void loadRegisterSummary(epoch,uid,true);if(w.today!==w.monthStart)void loadRegisterSummary(epoch,uid);}
  function scheduleSummary(epoch:number,uid:string,todayOnly:boolean){
    if(!isCurrent(epoch,uid)||!authorized)return;
    const shared=indiaSaleWindow().today===indiaSaleWindow().monthStart;
    if(todayOnly||shared){todayRefreshPending=true;if(shared)monthRefreshPending=true;
      if(!todayTimer&&!todayLoading)todayTimer=setTimeout(()=>{todayTimer=undefined;if(!isCurrent(epoch,uid)||!authorized||todayLoading)return;todayRefreshPending=false;if(indiaSaleWindow().today===indiaSaleWindow().monthStart)monthRefreshPending=false;void loadRegisterSummary(epoch,uid,true);},500);
    }else{monthRefreshPending=true;if(!summaryTimer&&!summaryLoading)summaryTimer=setTimeout(()=>{summaryTimer=undefined;if(!isCurrent(epoch,uid)||!authorized||summaryLoading)return;monthRefreshPending=false;void loadRegisterSummary(epoch,uid);},30000);}
  }
  function scheduleTotals(epoch:number,uid:string){scheduleSummary(epoch,uid,true);if(indiaSaleWindow().today!==indiaSaleWindow().monthStart)scheduleSummary(epoch,uid,false);}
  function requestOlder(){if(safeMode){void loadSafeOlder();return;}olderWanted=true;registerPartialError='';if(headSnapshot&&registerFresh&&!registerComplete&&!registerMoreLoading)void loadRemainingSales(headSnapshot,loadEpoch,auth?.currentUser?.uid??'',headRevision);}
  async function loadRemainingSales(first:QuerySnapshot<DocumentData>,epoch:number,uid:string,revision:number){
    if(!db||!isCurrent(epoch,uid)||headRevision!==revision||!registerFresh||registerMoreLoading)return;
    if(first.size<pageSize){registerComplete=true;return;}
    registerMoreLoading=true;registerPartialError='';
    const current=()=>isCurrent(epoch,uid)&&headRevision===revision&&registerFresh;
    try{
      const more=await bounded(getDocsFromServer(query(collection(db,'sales'),orderBy('createdAt','desc'),startAfter(first.docs[first.docs.length-1]),limit(registerLimit-pageSize))),'Remaining invoices are taking longer. Retry older invoices.');
      if(!current())return;
      if(more.metadata.fromCache||more.metadata.hasPendingWrites)throw Error('Older invoices could not be verified from the server.');
      const merged=new Map(verifiedHead.map(s=>[s.id,s]));
      for(const sale of decodeRegister(more)){if(merged.has(sale.id))throw Error('The register changed while loading older invoices. Retry.');merged.set(sale.id,sale);}
      sales=[...merged.values()];registerComplete=true;olderVerifiedAt=verifiedTime();
    }catch(e){if(current())registerPartialError=e instanceof Error?e.message:'Some invoices could not be loaded.';}
    finally{if(current())registerMoreLoading=false;}
  }
  function setRegisterFresh(value:boolean){
    registerFresh=value;
    canEditInvoices=!safeMode&&value&&['super_admin','owner','manager','cashier'].includes(invoiceRegisterRole);
    canManageCustomerProfiles=!safeMode&&value&&['super_admin','owner','manager'].includes(invoiceRegisterRole);
    canDeleteInvoices=!safeMode&&value&&invoiceRegisterRole==='super_admin';
  }
  function clearVerifiedRegister(){
    resetHistory();
    sales=[];verifiedHead=[];verifiedUid='';verifiedRole='';headVerifiedAt='';olderVerifiedAt='';todayByChannel=null;summaryByChannel=null;todayVerifiedAt='';monthVerifiedAt='';
  }
  async function loadSales() {
    if(safeMode){await loadSafeRegister();return;}
    resetHistory();
    const epoch=++loadEpoch,uid=auth?.currentUser?.uid??'';
    const retain=uid!==''&&uid===verifiedUid;
    stopHead?.();stopHead=undefined;if(headTimer)clearTimeout(headTimer);if(summaryTimer)clearTimeout(summaryTimer);if(todayTimer)clearTimeout(todayTimer);summaryTimer=undefined;todayTimer=undefined;todayRefreshPending=false;monthRefreshPending=false;
    headRevision++;headSnapshot=null;
    loading=true;error='';authorized=false;setRegisterFresh(false);invoiceRegisterRole='';
    if(!retain){clearVerifiedRegister();clearFilters();olderWanted=false;deleteNotice='';transferNotice='';dateCorrectionNotice='';customerProfileNotice='';customerProfileError='';}else sales=verifiedHead;
    selectedTransferIds=[];closeTransferReview();closeDetails();showDateCorrection=false;dateReview=null;pendingDateRequest=null;showDuplicateReview=false;duplicateReview=null;duplicateRequest=null;duplicateConfirmed=false;renderLimit=pageSize;
    showDeleteConfirm=false;showCustomerProfileEditor=false;
    registerComplete=false;registerMoreLoading=false;registerPartialError='';olderVerifiedAt='';
    summaryEpoch++;todayEpoch++;summaryLoading=false;todayLoading=false;summaryError='';todayError='';
    invoiceConfigReady=false;invoiceSettings={...defaultInvoiceSettings};
    if(!db||!uid){loading=false;error='Sign in with an active WELLWITH OS account assigned to the Sales Register.';return;}
    try{
      const profile=await bounded(getDocFromServer(doc(db,'users',uid)),'Unable to verify your role. Check your connection and try Refresh again.');
      if(!isCurrent(epoch,uid))return;
      if(profile.metadata.fromCache||profile.metadata.hasPendingWrites||!profile.exists()||!canAccessModule(profile.data().role,'sales')||profile.data().status!=='active')throw Error('Your assigned role does not have verified access to Sales Register.');
      const role=String(profile.data().role??'').trim().toLowerCase();
      if(retain&&verifiedRole!==role){clearVerifiedRegister();clearFilters();olderWanted=false;}
      authorized=true;invoiceRegisterRole=role;updateSummaryWindow();
      // Show this account's previously verified in-memory head only after reauthorization.
      registerPartialError=sales.length?'Refreshing from server. Showing the last verified recent invoices.':'Waiting for server-confirmed invoices.';
      loading=sales.length===0;
      refreshTotals(epoch,uid);
      const firestore=db;
      void bounded(getDoc(doc(firestore,'businessSettings','invoice')),'Print settings unavailable.')
        .then(cfg=>{if(isCurrent(epoch,uid)&&cfg.exists())invoiceSettings={...defaultInvoiceSettings,...cfg.data()} as typeof invoiceSettings;})
        .catch(()=>{}).finally(()=>{if(isCurrent(epoch,uid))invoiceConfigReady=true;});
      headTimer=setTimeout(()=>{if(isCurrent(epoch,uid)&&!registerFresh){loading=false;registerPartialError='Server confirmation is taking longer. Reconnect or Refresh.';}},15000);
      let firstServer=true;
      stopHead=onSnapshot(query(collection(firestore,'sales'),orderBy('createdAt','desc'),limit(pageSize)),{includeMetadataChanges:true},snapshot=>{
        if(!isCurrent(epoch,uid))return;
        if(snapshot.metadata.fromCache||snapshot.metadata.hasPendingWrites){
          headRevision++;headSnapshot=null;setRegisterFresh(false);detailEpoch++;detailVerified=false;detailLoading=false;registerComplete=false;registerMoreLoading=false;olderVerifiedAt='';loading=false;
          sales=verifiedHead;registerPartialError='Waiting for server confirmation. Only previously verified recent invoices are shown.';return;
        }
        if(headTimer)clearTimeout(headTimer);
        // A server-confirmed metadata-only notification does not alter the head,
        // older cursor, invoice detail or financial totals. Reconnect after a
        // stale snapshot still takes the full verification path below.
        if(!firstServer&&registerFresh&&snapshot.docChanges({includeMetadataChanges:false}).length===0)return;
        // Rebuild the entire ordered head; removed rows never linger or append out of order.
        headRevision++;headSnapshot=snapshot;verifiedHead=decodeRegister(snapshot);verifiedUid=uid;verifiedRole=role;headVerifiedAt=verifiedTime();
        sales=verifiedHead;loading=false;registerMoreLoading=false;olderVerifiedAt='';registerComplete=snapshot.size<pageSize;registerPartialError='';setRegisterFresh(true);
        if(selectedSale&&!showTransferModal&&!showDateCorrection&&!showDuplicateReview&&!showCustomerProfileEditor&&!showDeleteConfirm){const fresh=verifiedHead.find(s=>s.id===selectedSale?.id);if(fresh){detailEpoch++;selectedSale=fresh;billWhatsappMobile=normalizeIndianMobile(fresh.customerMobile||'');detailVerified=true;detailLoading=false;detailError='';}else void verifySelectedDetail(selectedSale.id);}
        if(olderWanted&&!registerComplete)void loadRemainingSales(snapshot,epoch,uid,headRevision);
        if(!firstServer){dashboardDisplayReadCache.clear();scheduleTotals(epoch,uid);}firstServer=false;
      },err=>{
        if(!isCurrent(epoch,uid))return;
        if(headTimer)clearTimeout(headTimer);headRevision++;headSnapshot=null;loading=false;setRegisterFresh(false);registerComplete=false;registerMoreLoading=false;
        if(err.code==='permission-denied'||err.code==='unauthenticated'){clearVerifiedRegister();authorized=false;summaryEpoch++;todayEpoch++;if(summaryTimer)clearTimeout(summaryTimer);if(todayTimer)clearTimeout(todayTimer);summaryTimer=undefined;todayTimer=undefined;todayRefreshPending=false;monthRefreshPending=false;closeDetails();showCustomerProfileEditor=false;showDateCorrection=false;showDuplicateReview=false;showDeleteConfirm=false;closeTransferReview();error='Sales Register access is no longer authorized.';}
        else registerPartialError='Live connection interrupted. Refresh to verify the register.';
      });
    }catch(e){
      if(isCurrent(epoch,uid)){error=e instanceof Error?e.message:'Unable to load sales records.';authorized=false;clearVerifiedRegister();loading=false;}
    }
  }


  function escapeBillHtml(value: unknown) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch));
  }
  function prepareBillForWhatsApp() {
    const sale = selectedSale;
    if(!registerFresh||!detailVerified)return;
    if (!invoiceConfigReady) { error='Invoice print settings are still loading.'; return; }
    if (!sale || sale.status !== 'completed') { error = 'Only completed sales can be shared as a bill.'; return; }
    const mobile = normalizeIndianMobile(billWhatsappMobile || sale.customerMobile || '');
    if (mobile.length !== 10) { billWhatsappMobile = ''; }
    else billWhatsappMobile = mobile;
    const sameState = String(sale.customerStateCode || invoiceSettings.stateCode || '29') === String(invoiceSettings.stateCode || '29');
    const rows = sale.items.map((item, index) => {
      const snap = item.gstSnapshot || {};
      const gross = Number(snap.grossValue ?? item.lineTotal ?? (Number(item.quantity || 0) * Number(item.unitPrice || 0)));
      const rate = Number(item.gstRate || 0);
      const taxable = Number(snap.taxableValue ?? (rate > 0 ? gross / (1 + rate / 100) : gross));
      const tax = Number(snap.totalTax ?? (gross - taxable));
      const taxType = String(snap.taxType ?? '');
      const isIgst = taxType === 'igst' || (!taxType && !sameState);
      const cgst = Number(snap.cgst ?? (!isIgst ? tax / 2 : 0));
      const sgst = Number(snap.sgst ?? (!isIgst ? tax / 2 : 0));
      const igst = Number(snap.igst ?? (isIgst ? tax : 0));
      return { index: index + 1, name: item.productName || 'Item', sku: item.sku || '', hsn: item.hsn || String(snap.hsn ?? ''), qty: Number(item.quantity || 0), unit: item.unit || '', rate: Number(item.unitPrice || 0), gst: rate, taxable, cgst, sgst, igst, gross };
    });
    const fmt = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(Number.isFinite(n) ? n : 0);
    const taxableTotal = rows.reduce((n, r) => n + r.taxable, 0);
    const cgstTotal = rows.reduce((n, r) => n + r.cgst, 0);
    const sgstTotal = rows.reduce((n, r) => n + r.sgst, 0);
    const igstTotal = rows.reduce((n, r) => n + r.igst, 0);
    const total = rows.reduce((n, r) => n + r.gross, 0);
    const title = sale.channel === 'exhibition' ? 'GST TAX INVOICE' : 'SALE INVOICE';
    const date = sale.invoiceIssueDate || sale.saleDate || displayDate(sale);
    const actualSaleDate = sale.saleDate && sale.saleDate!==date ? sale.saleDate : '';
    const message = 'Hello ' + (sale.customerName || 'Customer') + ', thank you for shopping with Wellwith. Please find your bill ' + sale.invoiceNo + '.';
    const safeInvoiceFileName = 'BILL-' + String(sale.invoiceNo || 'invoice').replace(/[^a-zA-Z0-9_-]/g, '_') + '.pdf';
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeBillHtml(title)} - ${escapeBillHtml(sale.invoiceNo)}</title><style>
      *{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#202820;margin:0;padding:22px;background:#f4f6f3}.toolbar{max-width:900px;margin:0 auto 14px;display:flex;gap:8px;flex-wrap:wrap}.toolbar button,.toolbar a{border:0;border-radius:7px;padding:11px 14px;background:#315d45;color:#fff;font-weight:700;text-decoration:none;font-size:13px;cursor:pointer}.paper{max-width:900px;margin:auto;background:#fff;padding:28px;border:1px solid #e3e8e2}.head{display:flex;justify-content:space-between;gap:18px;border-bottom:2px solid #315d45;padding-bottom:14px}.head h1{font-size:20px;margin:0 0 7px}.head p,.meta p{font-size:11px;line-height:1.5;margin:3px 0}.title{font-size:18px;font-weight:800;white-space:nowrap}.meta{display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:18px 0}.meta b{display:block;font-size:11px;margin:3px 0}.items{width:100%;border-collapse:collapse;font-size:10px}.items th{text-align:left;background:#f0f4ef;padding:9px 6px}.items td{padding:9px 6px;border-bottom:1px solid #e7ebe6}.totals{width:min(330px,100%);margin:16px 0 16px auto}.totals div{display:flex;justify-content:space-between;padding:5px 0;font-size:11px}.grand{border-top:1px solid #315d45;margin-top:6px;padding-top:10px!important;font-size:14px!important;font-weight:800}.foot{display:flex;justify-content:space-between;border-top:1px solid #e1e7e0;padding-top:12px;font-size:10px}.muted{color:#68756b}@media(max-width:600px){body{padding:8px}.paper{padding:14px;overflow:auto}.items{min-width:620px}.head{gap:8px}.title{font-size:14px}}@media print{@page{size:A4;margin:12mm}body{padding:0;background:#fff}.toolbar{display:none}.paper{border:0;padding:0;max-width:none}.head,.meta,.items,.totals,.foot{break-inside:avoid}}
      </style></head><body><div class="toolbar"><button id="bill-back" type="button">← Back to Sales Register</button><button id="bill-print" type="button">Print A4</button><button id="bill-thermal" type="button">Print 58 mm</button><button id="bill-pdf" type="button">Download PDF</button><button id="bill-whatsapp-pdf" type="button">WhatsApp + PDF</button><span id="bill-status" role="status" aria-live="polite"></span></div><main class="paper"><header class="head"><div><h1>${escapeBillHtml(invoiceSettings.legalName)}</h1><p>${escapeBillHtml(invoiceSettings.address)}</p><p>GSTIN: ${escapeBillHtml(invoiceSettings.gstin)} ${invoiceSettings.phone ? ' · Phone: ' + escapeBillHtml(invoiceSettings.phone) : ''}</p></div><div class="title">${title}</div></header><section class="meta"><div><b>Invoice No.</b><p>${escapeBillHtml(sale.invoiceNo)}</p><b>Invoice date</b><p>${escapeBillHtml(date)}</p>${actualSaleDate?'<b>Actual sale date</b><p>'+escapeBillHtml(actualSaleDate)+'</p>':''}<b>Sales channel</b><p>${escapeBillHtml(sale.channel.toUpperCase())}</p></div><div><b>Bill to</b><p>${escapeBillHtml(sale.customerName || 'Customer')}</p><p>${escapeBillHtml(sale.customerAddress || '')}</p><p>Mobile: ${escapeBillHtml(sale.customerMobile || mobile)}</p>${sale.customerGstin ? '<p>GSTIN: ' + escapeBillHtml(sale.customerGstin) + '</p>' : ''}<b>Place of supply</b><p>${escapeBillHtml(sale.customerState || invoiceSettings.stateName)} (${escapeBillHtml(sale.customerStateCode || invoiceSettings.stateCode)})</p></div></section><table class="items"><thead><tr><th>#</th><th>Product</th><th>HSN</th><th>Qty</th><th>Rate</th><th>GST</th><th>Taxable</th><th>Total</th></tr></thead><tbody>${rows.map(r => '<tr><td>'+r.index+'</td><td>'+escapeBillHtml(r.name)+'<br><span class="muted">'+escapeBillHtml(r.sku)+'</span></td><td>'+escapeBillHtml(r.hsn || '—')+'</td><td>'+r.qty+' '+escapeBillHtml(r.unit)+'</td><td>'+fmt(r.rate)+'</td><td>'+r.gst+'%</td><td>'+fmt(r.taxable)+'</td><td>'+fmt(r.gross)+'</td></tr>').join('')}</tbody></table><section class="totals"><div><span>Taxable value</span><b>${fmt(taxableTotal)}</b></div>${sameState ? '<div><span>CGST</span><b>'+fmt(cgstTotal)+'</b></div><div><span>SGST</span><b>'+fmt(sgstTotal)+'</b></div>' : '<div><span>IGST</span><b>'+fmt(igstTotal)+'</b></div>'}<div class="grand"><span>Invoice total</span><b>${fmt(total)}</b></div></section><footer class="foot"><div><p>Payment mode: ${escapeBillHtml(sale.paymentMode)}</p><p>${escapeBillHtml(invoiceSettings.invoiceFooter || 'Thank you for your business!')}</p></div><div style="text-align:right">For ${escapeBillHtml(invoiceSettings.legalName)}<br><br>Authorised Signatory</div></footer></main></body></html>`;
    const thermalData={title,invoiceNo:sale.invoiceNo,date,actualSaleDate,channel:sale.channel.toUpperCase(),legalName:invoiceSettings.legalName,address:invoiceSettings.address,gstin:invoiceSettings.gstin,phone:invoiceSettings.phone,customerName:sale.customerName||'Customer',customerAddress:sale.customerAddress||'',mobile:sale.customerMobile||mobile,customerGstin:sale.customerGstin,placeOfSupply:(sale.customerState||invoiceSettings.stateName)+' ('+(sale.customerStateCode||invoiceSettings.stateCode)+')',paymentMode:sale.paymentMode,footer:invoiceSettings.invoiceFooter||'Thank you for your business!',rows,taxableTotal,cgstTotal,sgstTotal,igstTotal,total,sameState};
    const thermalHtml=thermalReceiptHtml(thermalData);
    const preview = window.open('', '_blank');
    if (!preview) { error = 'Your browser blocked the bill preview. Allow pop-ups for WELLWITH OS and try again.'; return; }
    preview.document.open();
    preview.document.write(html);
    preview.document.close();
    const backButton = preview.document.getElementById('bill-back');
    backButton?.addEventListener('click', () => {
      if (preview.opener && !preview.opener.closed) { preview.close(); preview.opener.focus(); }
      else preview.history.back();
    });
    const buildBillPdf = () => {
      // Vector/text PDF: no SVG foreignObject or canvas dependency (iOS Safari safe). // Validation trigger.
      const ascii = (value: unknown) => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '?');
      const esc = (value: unknown) => ascii(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
      const fmtPdf = (value: number) => 'Rs. ' + Number(value || 0).toFixed(2);
      const ops: string[] = [];
      const txt = (x: number, y: number, size: number, value: unknown, bold = false) => ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf 1 0 0 1 ' + x + ' ' + y + ' Tm (' + esc(value) + ') Tj ET');
      const rule = (x1: number, y1: number, x2: number, y2: number) => ops.push(x1 + ' ' + y1 + ' m ' + x2 + ' ' + y2 + ' l S');
      const W = 595, M = 34, H = Math.max(842, 570 + rows.length * 27);
      ops.push('0.19 0.36 0.27 RG 1 w');
      txt(M, H - 48, 20, invoiceSettings.legalName, true);
      txt(M, H - 66, 8, invoiceSettings.address);
      txt(M, H - 80, 8, 'GSTIN: ' + invoiceSettings.gstin + (invoiceSettings.phone ? ' Phone: ' + invoiceSettings.phone : ''));
      txt(405, H - 50, 13, title, true);
      rule(M, H - 94, W - M, H - 94);
      txt(M, H - 119, 9, 'Invoice No: ' + sale.invoiceNo, true);
      txt(M, H - 136, 9, 'Invoice date: ' + date);
      if(actualSaleDate) txt(M,H - 153,9,'Actual sale date: '+actualSaleDate);
      txt(M, H - (actualSaleDate?170:153), 9, 'Channel: ' + sale.channel.toUpperCase());
      txt(310, H - 119, 9, 'Bill to: ' + (sale.customerName || 'Customer'), true);
      txt(310, H - 136, 8, sale.customerAddress || '');
      txt(310, H - 151, 8, 'Mobile: ' + (sale.customerMobile || mobile));
      txt(310, H - 166, 8, 'Place of supply: ' + (sale.customerState || invoiceSettings.stateName) + ' (' + (sale.customerStateCode || invoiceSettings.stateCode) + ')');
      let y = H - 202;
      ops.push('0.94 0.96 0.94 rg ' + M + ' ' + (y - 7) + ' ' + (W - M * 2) + ' 22 re f 0 0 0 rg');
      txt(M + 4, y, 8, '#', true); txt(62, y, 8, 'Product', true); txt(300, y, 8, 'HSN', true);
      txt(365, y, 8, 'Qty', true); txt(410, y, 8, 'Rate', true); txt(485, y, 8, 'Total', true);
      y -= 25;
      rows.forEach((r, i) => {
        txt(M + 4, y, 8, String(i + 1)); txt(62, y, 8, ascii(r.name).slice(0, 37));
        txt(300, y, 7, r.hsn || '-'); txt(365, y, 8, String(r.qty) + ' ' + r.unit);
        txt(410, y, 8, fmtPdf(r.rate)); txt(485, y, 8, fmtPdf(r.gross));
        y -= 27;
        if (i < rows.length - 1) { ops.push('0.85 0.88 0.85 RG 0.5 w'); rule(M, y + 14, W - M, y + 14); ops.push('0 0 0 RG'); }
      });
      y -= 12; rule(360, y, W - M, y); y -= 19;
      txt(370, y, 9, 'Taxable value'); txt(485, y, 9, fmtPdf(taxableTotal), true); y -= 17;
      if (sameState) { txt(370, y, 9, 'CGST'); txt(485, y, 9, fmtPdf(cgstTotal)); y -= 17; txt(370, y, 9, 'SGST'); txt(485, y, 9, fmtPdf(sgstTotal)); y -= 17; }
      else { txt(370, y, 9, 'IGST'); txt(485, y, 9, fmtPdf(igstTotal)); y -= 17; }
      rule(360, y + 6, W - M, y + 6);
      txt(370, y - 13, 12, 'Invoice total', true); txt(485, y - 13, 12, fmtPdf(total), true);
      y -= 50; rule(M, y, W - M, y);
      txt(M, y - 18, 8, 'Payment mode: ' + sale.paymentMode);
      txt(M, y - 34, 8, invoiceSettings.invoiceFooter || 'Thank you for your business!');
      txt(405, y - 18, 8, 'For ' + invoiceSettings.legalName, true); txt(405, y - 42, 8, 'Authorised Signatory');
      const stream = ops.join('\n'), enc = new TextEncoder();
      const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
        '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
        '6 0 obj\n<< /Length ' + enc.encode(stream).length + ' >>\nstream\n' + stream + '\nendstream\nendobj\n'
      ];
      let pdf = '%PDF-1.4\n';
      const offsets = [0];
      for (const obj of objects) {
        offsets.push(enc.encode(pdf).length);
        pdf += obj;
      }
      const xref = enc.encode(pdf).length;
      pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
      for (let i = 1; i <= objects.length; i++) pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
      pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
      return new Blob([enc.encode(pdf)], { type: 'application/pdf' });
    };
    const downloadBillPdf = (blob: Blob) => {
      const url = URL.createObjectURL(blob);
      // iOS Safari handles PDF saving from its native document viewer more reliably than
      // the HTML download attribute. Keep the blob URL alive while that viewer is open.
      if (/iPad|iPhone|iPod/i.test(preview.navigator.userAgent)) {
        preview.location.href = url;
        return;
      }
      const link = preview.document.createElement('a');
      link.href = url;
      link.download = safeInvoiceFileName;
      preview.document.body.appendChild(link);
      link.click();
      link.remove();
      preview.setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    preview.document.getElementById('bill-print')?.addEventListener('click', () => {
      preview.focus();
      preview.print();
    });
    preview.document.getElementById('bill-thermal')?.addEventListener('click', () => {
      const receipt = preview.open('', '_blank');
      if (!receipt) { const status=preview.document.getElementById('bill-status'); if(status)status.textContent='Allow pop-ups to open the 58 mm receipt.'; return; }
      receipt.document.open();receipt.document.write(thermalHtml);receipt.document.close();
      receipt.document.getElementById('thermal-print')?.addEventListener('click',()=>{receipt.focus();receipt.print();});
      const download=receipt.document.getElementById('thermal-download') as HTMLButtonElement|null;
      const share=receipt.document.getElementById('thermal-share') as HTMLButtonElement|null;
      const status=receipt.document.getElementById('thermal-status');
      if(!download||!share||!status)return;
      status.textContent='Preparing receipt image…';
      void createThermalReceiptPng(thermalData,receipt.document).then(blob=>{
        if(receipt.closed)return;
        const file=new File([blob as Blob],safeInvoiceFileName.replace(/\.pdf$/i,'-58mm.png'),{type:'image/png'});
        const shareData={files:[file]};
        download.disabled=false;
        const nav=receipt.navigator;
        let canShare=false;try{canShare=typeof nav.share==='function'&&typeof nav.canShare==='function'&&nav.canShare(shareData);}catch{/* Download remains available. */}
        share.hidden=!canShare;share.disabled=!canShare;
        status.textContent='Use an installed printer app that accepts images, or select the printer in the normal print dialog.';
        download.addEventListener('click',()=>{
          const url=URL.createObjectURL(file);const link=receipt.document.createElement('a');link.href=url;link.download=file.name;receipt.document.body.appendChild(link);link.click();link.remove();receipt.setTimeout(()=>URL.revokeObjectURL(url),60000);
        });
        share.addEventListener('click',()=>{void nav.share(shareData).catch(e=>{if(e?.name!=='AbortError')status.textContent='Unable to share the image. Download or print the receipt instead.';});});
      }).catch(e=>{status.textContent=e instanceof Error?e.message:'Image unavailable; use Print 58 mm.';});
    });
    preview.document.getElementById('bill-pdf')?.addEventListener('click', () => {
      const status = preview.document.getElementById('bill-status');
      try {
        downloadBillPdf(buildBillPdf());
        if (status) status.textContent = 'PDF prepared. On iPhone or iPad, use the PDF viewer share button to save or send it.';
      } catch (e) {
        if (status) status.textContent = e instanceof Error ? e.message : 'Unable to create the PDF bill.';
      }
    });
    preview.document.getElementById('bill-whatsapp-pdf')?.addEventListener('click', () => {
      const status = preview.document.getElementById('bill-status');
      const button = preview.document.getElementById('bill-whatsapp-pdf');
      if (!status || !button) return;
      if (mobile.length !== 10) {
        status.textContent = 'A valid 10-digit customer mobile number is required. Update the customer number before sharing.';
        return;
      }
      (button as HTMLButtonElement).disabled = true;
      status.textContent = 'Opening the customer WhatsApp chat and preparing the PDF…';
      try {
        const blob = buildBillPdf();
        const whatsappUrl = 'https://wa.me/91' + mobile + '?text=' + encodeURIComponent(message);
        // wa.me can target a specific customer number and prefill the message.
        // WhatsApp does not allow a web link to silently attach a local PDF file.
        const chat = preview.open(whatsappUrl, '_blank');
        downloadBillPdf(blob);
        status.textContent = chat
          ? 'Customer WhatsApp chat opened. The PDF is ready; attach it in that chat and tap Send.'
          : 'The browser blocked the WhatsApp tab. Allow pop-ups, then retry. The PDF is ready to attach.';
      } catch (e) {
        status.textContent = e instanceof Error ? e.message : 'Unable to prepare the invoice PDF.';
      } finally {
        (button as HTMLButtonElement).disabled = false;
      }
    });
    error = '';
  }

  async function verifySelectedDetail(id:string){
    if(safeMode)return;
    const uid=auth?.currentUser?.uid??'',epoch=loadEpoch,attempt=++detailEpoch;
    detailVerified=false;detailError='';detailLoading=true;
    const current=()=>isCurrent(epoch,uid)&&detailEpoch===attempt&&selectedSale?.id===id&&authorized&&registerFresh;
    if(!db||!uid||!registerFresh){detailLoading=false;return;}
    try{
      const snap=await bounded(getDocFromServer(doc(db,'sales',id)),'Invoice details took too long. Close and reopen to retry.');
      if(!current())return;
      if(!snap.exists()||snap.metadata.fromCache||snap.metadata.hasPendingWrites)throw Error('This invoice could not be verified. Refresh the register.');
      const fresh=decodeSale(snap);selectedSale=fresh;billWhatsappMobile=normalizeIndianMobile(fresh.customerMobile||'');detailVerified=true;
    }catch(e){if(current())detailError=e instanceof Error?e.message:'Unable to verify invoice details.';}
    finally{if(current())detailLoading=false;}
  }
  function openDetails(sale: Sale, historical=false) {
    if(safeMode)return;
    historyDetail=historical;detailEpoch++;selectedSale=sale;billWhatsappMobile=normalizeIndianMobile(sale.customerMobile||'');customerProfileNotice='';customerProfileError='';showDetails=true;detailError='';detailLoading=false;
    detailVerified=!historical&&registerFresh&&verifiedHead.some(r=>r.id===sale.id);
    if(registerFresh&&!detailVerified)void verifySelectedDetail(sale.id);
  }
  async function openCustomerProfileEditor() {
    const sale=selectedSale;
    if(!sale||!detailVerified||!canManageCustomerProfiles||pendingName||nameRecoveryBlocked)return;
    customerProfileName=sale.customerName||'';
    customerProfileMobile=normalizeIndianMobile(sale.customerMobile)||'';
    customerProfileError='';customerProfileNotice='';nameReview=null;showCustomerProfileEditor=true;
    await refreshNameReview();
  }
  async function refreshNameReview(){
    const sale=selectedSale,uid=auth?.currentUser?.uid;
    if(!functions||!sale||!uid||nameReviewBusy||pendingName||nameRecoveryBlocked)return;
    nameReviewBusy=true;customerProfileError='';nameReview=null;
    try{
      const r=(await httpsCallable(functions,'saveInvoiceCustomerName')({action:'preview',saleId:sale.id,invoiceNo:sale.invoiceNo})).data as Omit<NameReview,'saleId'|'invoiceNo'>;
      if(auth?.currentUser?.uid!==uid||selectedSale?.id!==sale.id||!showCustomerProfileEditor)return;
      if(!r.customerId||!r.version||!r.name||r.mobile!==normalizeIndianMobile(sale.customerMobile))throw Error('Customer review unavailable. Refresh.');
      nameReview={...r,saleId:sale.id,invoiceNo:sale.invoiceNo};customerProfileName=r.name;
    }catch(e){if(auth?.currentUser?.uid===uid&&selectedSale?.id===sale.id)customerProfileError=e instanceof Error?e.message:'Could not review customer name.';}
    finally{nameReviewBusy=false;}
  }
  function closeCustomerProfileEditor() { if (!savingCustomerProfile&&!pendingName) { showCustomerProfileEditor=false;customerProfileError='';nameReview=null;} }
  async function submitName(){
    if(!functions||!canManageCustomerProfiles||!pendingName||savingCustomerProfile||pendingName.uid!==auth?.currentUser?.uid)return;
    const p=$state.snapshot(pendingName);savingCustomerProfile=true;customerProfileError='';customerProfileNotice='';
    try{
      const r=(await httpsCallable<NameRequest,{saved:boolean;replayed:boolean}>(functions,'saveInvoiceCustomerName')(p.payload)).data;
      if(!r?.saved)throw Error('Name correction not confirmed.');
      sessionStorage.removeItem(nameKey(p.uid));if(auth?.currentUser?.uid!==p.uid)return;
      pendingName=null;showCustomerProfileEditor=false;nameReview=null;customerProfileNotice='Customer Master name updated. The issued invoice remains unchanged.';
    }catch(e){
      if(auth?.currentUser?.uid!==p.uid)return;
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists'].includes(code??'')){
       try{sessionStorage.removeItem(nameKey(p.uid));pendingName=null;nameReview=null;customerProfileError=e instanceof Error?e.message:'Name correction not applied; refresh and review.';}catch{customerProfileError='Unable to clear the recovery marker. Retry unchanged.';}
      }else customerProfileError='Name correction outcome not confirmed. Retry the same saved request.';
    }finally{savingCustomerProfile=false;}
  }
  async function saveCustomerProfile() {
    const sale = selectedSale;
    if (!sale || !db || !auth?.currentUser || !canManageCustomerProfiles || savingCustomerProfile||nameReviewBusy||pendingName||nameRecoveryBlocked) return;
    const name = customerProfileName.trim();
    const mobile = normalizeIndianMobile(customerProfileMobile);
    customerProfileError = ''; customerProfileNotice = '';
    if (!name) { customerProfileError = 'Enter the customer name.'; return; }
    if (mobile.length !== 10) { customerProfileError = 'Enter a valid 10-digit Indian mobile number.'; return; }
    // Same normalized phone means name-only correction. Never silently fall
    // back to client writes when the callable refuses or is unavailable.
    if(mobile===normalizeIndianMobile(sale.customerMobile)){
      if(!functions||!nameReview||nameReview.saleId!==sale.id||nameReview.invoiceNo!==sale.invoiceNo||nameReview.mobile!==mobile){customerProfileError='Refresh and review the current customer name before saving.';return;}
      const uid=auth.currentUser.uid,payload:NameRequest={action:'save',saleId:sale.id,invoiceNo:sale.invoiceNo,name,version:nameReview.version,requestId:crypto.randomUUID()};
      try{sessionStorage.setItem(nameKey(uid),JSON.stringify({uid,payload}));}catch{nameRecoveryBlocked=true;customerProfileError='Name correction not sent: recovery storage unavailable.';return;}
      pendingName={uid,payload};await submitName();return;
    }
    // Existing identity-changing mobile correction remains unchanged.
    savingCustomerProfile = true;
    try {
      const firestore = db, uid = auth.currentUser.uid;
      const oldMobile = normalizeIndianMobile(sale.customerMobile);
      const customerId = String(sale.customerId ?? '').trim();
      const customerRef = doc(firestore, 'customers', customerId || ('mobile_' + oldMobile));
      const duplicateSnap = await getDocs(query(collection(firestore, 'customers'), where('mobileNormalized', '==', mobile), limit(5)));
      if (duplicateSnap.docs.some(d => d.id !== customerRef.id)) throw new Error('This mobile number already belongs to another customer. Open that customer record instead.');
      const auditRef = doc(collection(firestore, 'customerProfileEditHistory'));
      await runTransaction(firestore, async tx => {
        const [customerSnap, auditSnap] = await Promise.all([tx.get(customerRef), tx.get(auditRef)]);
        if (!customerSnap.exists()) throw new Error('Customer Master record not found. Sync or create the customer record before editing this profile.');
        if (auditSnap.exists()) throw new Error('Unable to create a unique customer profile audit. Retry.');
        const current = customerSnap.data();
        const currentMobile = normalizeIndianMobile(String(current.mobileNormalized ?? current.mobile ?? ''));
        if (oldMobile && currentMobile && currentMobile !== oldMobile) throw new Error('The customer mobile number changed in another session. Refresh the Sales Register and retry.');
        tx.update(customerRef, { name, mobile: customerProfileMobile.trim(), mobileNormalized: mobile, updatedAt: serverTimestamp(), updatedBy: uid });
        tx.set(auditRef, {
          customerId: customerRef.id, invoiceNo: sale.invoiceNo, saleId: sale.id,
          before: { name: String(current.name ?? ''), mobile: String(current.mobile ?? ''), mobileNormalized: currentMobile || oldMobile },
          after: { name, mobile: customerProfileMobile.trim(), mobileNormalized: mobile },
          createdAt: serverTimestamp(), createdBy: uid
        });
      });
      customerProfileNotice = 'Customer Master updated. This invoice remains unchanged as an historical invoice snapshot.';
      showCustomerProfileEditor = false;
    } catch (e) {
      customerProfileError = e instanceof Error ? e.message : 'Unable to update the customer profile.';
    } finally { savingCustomerProfile = false; }
  }
  type DuplicateReview={invoiceNo:string;version:string;proof:string;periodAuditId:string;product:string;beforeQty:number;afterQty:number;total:number;paid:number;oldTax:number;newTax:number;taxable:number;cgst:number;sgst:number;cost:number;batchNo:string;stockChange:number;readOnly:boolean};
  type DuplicateRequest={action:'duplicateSave';invoiceNo:string;saleId:string;version:string;proof:string;periodAuditId:string;reason:string;ownerAuthorized:true;neverDistributedConfirmed:true};
  let showDuplicateReview=$state(false),duplicateBusy=$state(false),duplicateError=$state(''),duplicateReview=$state<DuplicateReview|null>(null),duplicateRequest=$state<DuplicateRequest|null>(null),duplicateConfirmed=$state(false);
  const canReviewDuplicate=(sale:Sale)=>registerFresh&&detailVerified&&['owner','super_admin'].includes(invoiceRegisterRole)&&sale.invoiceNo==='EX-2026-27/000514'&&sale.status==='completed'&&sale.items.length===2;
  async function openDuplicateReview(){
   const sale=selectedSale,uid=auth?.currentUser?.uid;if(!sale||!uid||!functions||!canReviewDuplicate(sale)||duplicateBusy)return;
   showDuplicateReview=true;duplicateBusy=true;duplicateError='';duplicateReview=null;duplicateConfirmed=false;duplicateRequest=null;
   try{const r=(await httpsCallable(functions,'correctInvoice')({action:'duplicateReview',saleId:sale.id,invoiceNo:sale.invoiceNo})).data as DuplicateReview;
    if(auth?.currentUser?.uid!==uid||selectedSale?.id!==sale.id||!showDuplicateReview)return;
    if(r.invoiceNo!==sale.invoiceNo||!r.readOnly||r.total!==750||r.paid!==750||r.beforeQty!==2||r.afterQty!==1||r.stockChange!==0||!r.version||!r.proof||!r.periodAuditId)throw Error('Exact correction could not be verified.');duplicateReview=r;
   }catch(e){if(auth?.currentUser?.uid===uid&&selectedSale?.id===sale.id)duplicateError=e instanceof Error?e.message:'Review failed.';}finally{duplicateBusy=false;}
  }
  function closeDuplicateReview(){if(duplicateBusy||duplicateRequest)return;showDuplicateReview=false;duplicateReview=null;duplicateError='';duplicateConfirmed=false;}
  async function saveDuplicateReview(){
   const sale=selectedSale,uid=auth?.currentUser?.uid,r=duplicateReview;if(!sale||!uid||!functions||!r||duplicateBusy||!duplicateConfirmed&&!duplicateRequest)return;
   const payload=duplicateRequest??{action:'duplicateSave' as const,saleId:sale.id,invoiceNo:sale.invoiceNo,version:r.version,proof:r.proof,periodAuditId:r.periodAuditId,reason:'Confirmed one bottle sold and paid; duplicate row from POS transaction retry.',ownerAuthorized:true as const,neverDistributedConfirmed:true as const};
   duplicateRequest=payload;duplicateBusy=true;duplicateError='';
   try{const v=(await httpsCallable(functions,'correctInvoice')(payload)).data as {saved:boolean;invoiceNo:string;retainedPayment:number;retainedQuantity:number;stockChange:number};
    if(v.saved!==true||v.invoiceNo!==payload.invoiceNo||v.retainedPayment!==750||v.retainedQuantity!==1||v.stockChange!==0)throw Error('Exact correction receipt not confirmed. Refresh before any retry.');
    if(auth?.currentUser?.uid!==uid)return;duplicateRequest=null;showDuplicateReview=false;duplicateReview=null;duplicateConfirmed=false;dateCorrectionNotice='EX514 duplicate line repaired. Original ₹750 payment and stock deduction retained.';showDetails=false;selectedSale=null;dashboardDisplayReadCache.clear();await loadSales();
   }catch(e){if(auth?.currentUser?.uid===uid)duplicateError=(e instanceof Error?e.message:'Correction not confirmed.')+' Retry the same request or refresh the register to inspect the saved invoice.';}finally{duplicateBusy=false;}
  }
  type DateReview={version:string;saleDate:string;issueDate:string;earliestDate:string;latestDate:string;invoiceNo:string;periodAuditId:string;deliveryProofDigest?:string;deliveryState?:'delivered'|'read'};
  type DateRequest={action:'dateSave';saleId:string;invoiceNo:string;version:string;originalSaleDate:string;saleDate:string;periodAuditId:string;reason:string;actualSaleConfirmed:true;ownerAuthorized:true;deliveredOriginalConfirmed?:true;deliveryProofDigest?:string};
  let showDateCorrection=$state(false), dateCorrectionBusy=$state(false), dateCorrectionError=$state(''), dateCorrectionNotice=$state('');
  let dateReview=$state<DateReview|null>(null), newSaleDate=$state(''), dateCorrectionReason=$state(''), actualSaleConfirmed=$state(false), ownerAuthorized=$state(false), deliveredOriginalConfirmed=$state(false), pendingDateRequest=$state<DateRequest|null>(null);
  const canCorrectSaleDate=(sale:Sale)=>registerFresh&&detailVerified&&invoiceRegisterRole==='owner'&&sale.status==='completed'&&sale.channel==='store'&&['upi','card'].includes(sale.paymentMode.toLowerCase())&&!wasDateDifferent(sale);
  async function openDateCorrection(){
    const sale=selectedSale, uid=auth?.currentUser?.uid;
    if(!sale||!uid||!functions||!canCorrectSaleDate(sale)||dateCorrectionBusy)return;
    showDateCorrection=true;dateCorrectionBusy=true;dateCorrectionError='';dateReview=null;pendingDateRequest=null;
    newSaleDate=sale.saleDate;dateCorrectionReason='';actualSaleConfirmed=false;ownerAuthorized=false;deliveredOriginalConfirmed=false;
    try {
      const response=(await httpsCallable(functions,'correctInvoice')({action:'dateReview',saleId:sale.id,invoiceNo:sale.invoiceNo})).data as DateReview;
      if(auth?.currentUser?.uid!==uid||selectedSale?.id!==sale.id||!showDateCorrection)return;
      if(response.invoiceNo!==sale.invoiceNo||!response.version||!response.periodAuditId||response.saleDate!==sale.saleDate)throw Error('Invoice changed. Refresh the sales register.');
      dateReview=response;newSaleDate=response.saleDate;
    }catch(e){if(auth?.currentUser?.uid===uid&&selectedSale?.id===sale.id)dateCorrectionError=e instanceof Error?e.message:'Could not review actual sale date.';}
    finally{dateCorrectionBusy=false;}
  }
  async function reviewDeliveredDate(){
    const sale=selectedSale,uid=auth?.currentUser?.uid;
    if(!sale||!uid||!functions||!canCorrectSaleDate(sale)||dateCorrectionBusy||dateReview)return;
    dateCorrectionBusy=true;dateCorrectionError='';
    try{
      const response=(await httpsCallable(functions,'manageWhatsAppInvoiceDelivery',{timeout:120000})({action:'ownerReviewDeliveredInvoiceDate',input:{saleId:sale.id,invoiceNo:sale.invoiceNo}})).data as DateReview;
      if(auth?.currentUser?.uid!==uid||selectedSale?.id!==sale.id||!showDateCorrection)return;
      if(response.invoiceNo!==sale.invoiceNo||!response.version||!response.periodAuditId||response.saleDate!==sale.saleDate||
         !/^[a-f0-9]{64}$/.test(response.deliveryProofDigest??'')||!['delivered','read'].includes(response.deliveryState??''))throw Error('Original delivery proof not confirmed. Review again.');
      dateReview=response;newSaleDate=response.saleDate;deliveredOriginalConfirmed=false;
    }catch(e){if(auth?.currentUser?.uid===uid&&selectedSale?.id===sale.id)dateCorrectionError=e instanceof Error?e.message:'The original delivered invoice PDF could not be verified.';}
    finally{dateCorrectionBusy=false;}
  }
  function closeDateCorrection(){if(dateCorrectionBusy)return;showDateCorrection=false;dateCorrectionError='';dateReview=null;pendingDateRequest=null;}
  async function saveDateCorrection(){
    const sale=selectedSale,uid=auth?.currentUser?.uid;
    if(!sale||!uid||!functions||!dateReview||dateCorrectionBusy)return;
    if(!pendingDateRequest&&(!actualSaleConfirmed||!ownerAuthorized||(!!dateReview.deliveryProofDigest&&!deliveredOriginalConfirmed)||dateCorrectionReason.trim().length<12||newSaleDate===dateReview.saleDate||newSaleDate<dateReview.earliestDate||newSaleDate>dateReview.latestDate)){dateCorrectionError='Choose a different true sale date and attest the reason (12+ characters).';return;}
    const payload=pendingDateRequest||{action:'dateSave' as const,saleId:sale.id,invoiceNo:sale.invoiceNo,version:dateReview.version,originalSaleDate:dateReview.saleDate,saleDate:newSaleDate,periodAuditId:dateReview.periodAuditId,reason:dateCorrectionReason.trim(),actualSaleConfirmed:true as const,ownerAuthorized:true as const,...(dateReview.deliveryProofDigest?{deliveryProofDigest:dateReview.deliveryProofDigest,deliveredOriginalConfirmed:true as const}:{})};
    pendingDateRequest=payload;dateCorrectionBusy=true;dateCorrectionError='';
    try{
      const {action,...input}=payload;
      const response=payload.deliveryProofDigest
        ?await httpsCallable(functions,'manageWhatsAppInvoiceDelivery',{timeout:120000})({action:'ownerSaveDeliveredInvoiceDate',input})
        :await httpsCallable(functions,'correctInvoice')(payload);
      const result=response.data as {saved:boolean;saleDate:string;invoiceNo:string;originalPdfArchived?:boolean};
      if(payload.deliveryProofDigest&&result.originalPdfArchived!==true)throw Error('Original PDF archive confirmation missing. Review before retrying.');
      if(!result.saved||result.saleDate!==payload.saleDate||result.invoiceNo!==sale.invoiceNo)throw Error('Date correction not confirmed.');
      if(auth?.currentUser?.uid!==uid)return;
      pendingDateRequest=null;showDateCorrection=false;dateReview=null;
      dateCorrectionNotice='Actual sale date corrected on '+sale.invoiceNo+' to '+displayBusinessDay(payload.saleDate)+'. Issue timestamp and payment/stock evidence retained.'+(payload.deliveryProofDigest?' Original delivered PDF preserved; no message sent.':'');
      dashboardDisplayReadCache.clear();await loadSales();
    }catch(e){
      if(auth?.currentUser?.uid===uid){dateCorrectionError=(e instanceof Error?e.message:'Not confirmed.')+' If connection was interrupted, retry this exact request or refresh the invoice before taking any further action.';}
    }finally{dateCorrectionBusy=false;}
  }
  function closeDetails() { historyDetail=false;detailEpoch++;detailVerified=false;detailLoading=false;detailError='';showDetails=false;selectedSale=null; }
  function beginEditInvoice() { if (!selectedSale || !detailVerified || selectedSale.status!=='completed' || !canEditInvoices) return; const invoice = selectedSale; showDetails = false; selectedSale = null; onEditInvoiceInPos(invoice); }
  let cancellationAttested=$state(false);
  function openPermanentDelete(){if(!selectedSale||!detailVerified||!canDeleteInvoices)return;deleteReason='';deleteError='';cancellationAttested=false;showDeleteConfirm=true;}
  function closePermanentDelete(){if(deletingInvoice)return;showDeleteConfirm=false;deleteReason='';deleteError='';cancellationAttested=false;}
  async function permanentlyDeleteInvoice(){
    const selected=selectedSale;
    if(!selected||!functions||!auth?.currentUser||!canDeleteInvoices||deletingInvoice)return;
    if(deleteReason.trim().length<12||!cancellationAttested){deleteError='Confirm that no supply/payment occurred and enter a specific reason (12+ characters).';return;}
    deletingInvoice=true;deleteError='';
    try{
      const result=await httpsCallable(functions,'cancelUnpaidInvoice')({saleId:selected.id,invoiceNo:selected.invoiceNo,reason:deleteReason.trim(),neverSupplied:true});
      if(!(result.data as {cancelled?:boolean})?.cancelled)throw new Error('Cancellation could not be confirmed. Refresh the Sales Register.');
      showDeleteConfirm=false;showDetails=false;selectedSale=null;deleteReason='';cancellationAttested=false;
      deleteNotice=`Invoice ${selected.invoiceNo} cancelled. Original number retained; verified stock reversal recorded.`;
      dashboardDisplayReadCache.clear();await loadSales();
    }catch(e){deleteError=e instanceof Error?e.message:'Unable to cancel this invoice. No duplicate operation will be attempted.';}finally{deletingInvoice=false;}
  }
  function clearFilters() { searchText = ''; channelFilter = 'all'; paymentFilter = 'all'; statusFilter = 'all'; fromDate = ''; toDate = ''; }
  function csvCell(value: unknown) { return `"${String(value ?? '').replace(/"/g, '""')}"`; }
  function exportCsv() {
    if(safeMode||!registerComplete)return;
    const rows: string[][] = [['Invoice', 'Date', 'Channel', 'Customer', 'Mobile', 'Payment mode', 'Payment provider', 'Terminal reference', 'RRN', 'Approval code', 'Card last 4', 'Payment recording status', 'Status', 'Items', 'Units', 'Subtotal', 'Total']];
    for (const sale of filteredSales) rows.push([
      sale.invoiceNo, sale.saleDate || displayDate(sale), sale.channel, sale.customerName, sale.customerMobile,
      sale.paymentMode, sale.paymentTerminal?.provider ?? '', sale.paymentTerminal?.transactionReference ?? '', sale.paymentTerminal?.rrn ?? '',
      sale.paymentTerminal?.approvalCode ?? '', sale.paymentTerminal?.cardLast4 ?? '', sale.paymentTerminal?.integrationStatus ?? '', sale.status,
      sale.items.map(item => `${item.productName} (${item.sku}) x ${item.quantity}`).join('; '),
      String(sale.items.reduce((n, item) => n + Number(item.quantity ?? 0), 0)), String(sale.subtotal), String(sale.total)
    ]);
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = url; link.download = `wellwith-sales-register-${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  }

  if (auth) observeComponentAuth(auth, () => {waInvoiceResults={};const uid=auth?.currentUser?.uid;if(uid&&!safeMode)restoreName(uid);else{pendingName=null;nameRecoveryBlocked=false;}void loadSales(); });
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
  $effect(()=>{if(safeMode&&!safeTotalsEnabled){todayEpoch++;summaryEpoch++;todayByChannel=null;summaryByChannel=null;todayVerifiedAt='';monthVerifiedAt='';todayLoading=false;summaryLoading=false;todayError='';summaryError='';}});
  dateTimer=setInterval(()=>{const uid=auth?.currentUser?.uid;if(authorized&&uid&&indiaSaleWindow().today!==summaryWindow.today)refreshTotals(loadEpoch,uid);},60000);
</script>

{#snippet srIcon(name:string)}
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    {#if name==='refresh'}<path d="M20 7v5h-5M20 12a8 8 0 1 0-2.3 5.7"/>
    {:else if name==='search'}<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>
    {:else if name==='history'}<path d="M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2"/>
    {:else if name==='filter'}<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="8" cy="7" r="2" fill="white"/><circle cx="16" cy="12" r="2" fill="white"/><circle cx="10" cy="17" r="2" fill="white"/>
    {:else if name==='receipt'}<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3ZM9 7h6M9 11h6M9 15h4"/>
    {:else if name==='edit'}<path d="m4 20 4-.8L20 7l-3-3L5 16l-1 4ZM15 6l3 3"/>
    {:else if name==='chat'}<path d="M20 11a8 8 0 0 1-8 8c-1.4 0-2.7-.3-3.8-.9L4 20l1.8-4.2A8 8 0 1 1 20 11Z"/><path d="M9 9h6M9 13h4"/>
    {:else if name==='person'}<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a7 7 0 0 1 14 0v2"/>
    {:else if name==='close'}<path d="m6 6 12 12M18 6 6 18"/>
    {:else}<path d="m9 6 6 6-6 6"/>{/if}
  </svg>
{/snippet}
{#snippet srReadBadge(label:string,verified:string,pending:boolean,stale:boolean,review:boolean=false)}
  <span class="sr-read-badge" class:sr-read-fresh={!!verified&&!pending&&!stale&&!review} class:sr-read-pending={pending||stale||review}>
    <span class="sr-read-dot" aria-hidden="true"></span><b>{label}</b><span>{pending?(verified?'Updating':'Loading'):!verified?'Unverified':stale?'Stale':review?'Review':'Verified'}</span>
  </span>
{/snippet}
{#snippet registerWhatsApp(sale:Sale)}
  {#if canSendRegisterInvoice(sale)}
    <div class="register-wa-action">
      <button type="button" class="register-wa-button" title="Send or explicitly resend the same invoice PDF using WhatsApp Cloud API" aria-label={(canResend(waInvoiceResults[sale.id]?.state)?'Resend WhatsApp invoice ':'WhatsApp invoice ')+sale.invoiceNo} disabled={waInvoiceResults[sale.id]?.busy} onclick={()=>void sendRegisterInvoice(sale)}>{@render srIcon('chat')}<span>{waInvoiceResults[sale.id]?.busy?'Checking…':waInvoiceResults[sale.id]?.requestId?'Check':canResend(waInvoiceResults[sale.id]?.state)?'Resend':waInvoiceResults[sale.id]?.state?'Check':'WhatsApp'}</span></button>
      {#if waInvoiceResults[sale.id]?.message}<small class="register-wa-status" role="status">{waInvoiceResults[sale.id].message}</small>{/if}
    </div>
  {/if}
{/snippet}

{#if pendingName}<div class="sr-message error" role="status">Customer name correction awaiting confirmation. <button class="invoice-edit-button" onclick={submitName} disabled={savingCustomerProfile||loading||!canManageCustomerProfiles}>Retry same name correction</button>{#if customerProfileError}<p>{customerProfileError}</p>{/if}</div>{/if}
{#if nameRecoveryBlocked}<div class="sr-message error" role="alert">Name correction recovery unavailable. No customer profile changes can be sent from this tab.</div>{/if}
{#if customerProfileNotice&&!showDetails}<div class="sr-message success" role="status">{customerProfileNotice}</div>{/if}
<div class="page-heading sr-page-heading">
  <div><p class="eyebrow">SALES & CUSTOMERS</p><h1>Sales Register</h1><p class="muted">{safeMode?'Search invoices and review completed sales. Customer details and restricted invoice actions are not shown.':'Search invoices, review completed sales and export filtered records.'}</p></div>
  <button class="refresh-button sr-refresh" onclick={loadSales} disabled={loading} aria-label="Refresh sales register" title="Refresh sales register">{@render srIcon('refresh')}<span>{loading ? 'Loading…' : 'Refresh'}</span></button>
</div>

{#if error}<div class="sr-message error">{error}</div>{/if}
{#if deleteNotice}<div class="sr-message success">{deleteNotice}</div>{/if}
{#if transferNotice}<div class="sr-message success" role="status">{transferNotice}</div>{/if}
{#if dateCorrectionNotice}<div class="sr-message success" role="status">{dateCorrectionNotice}</div>{/if}

{#if transferError && !showTransferModal}<div class="sr-message error" role="alert">{transferError}</div>{/if}

{#if authorized}
  {#if invoiceRegisterRole==='owner'}<InvoicePeriod />{/if}
  <nav class="sales-channel-tabs" aria-label="Sales channels">
    {#each channelTabs as tab (tab.id)}
      <button type="button" class:active={channelFilter === tab.id} aria-pressed={channelFilter === tab.id} onclick={() => channelFilter = tab.id}>
        <span class="sales-channel-tab-copy"><strong>{tab.id==='all'?'All':tab.label}</strong></span>
      </button>
    {/each}
  </nav>
  <section class="sr-kpi-strip" aria-label="Today and this month sales">
    <details class="sr-status-disclosure sr-totals-status">
      <summary>
        <span class="sr-status-sr-only">Sales totals verification details</span>
        <span class="sr-kpi-value" class:sr-kpi-unverified={!todayVerifiedAt||todayLoading||todayRefreshPending||!!todayError||!registerFresh||!!currentSummary?.invalidCount}>
          {@render srReadBadge('Today',todayVerifiedAt,todayLoading||todayRefreshPending,!!todayError||!registerFresh,!!currentSummary?.invalidCount)}
          <strong>{currentSummary?formatRegisterMoney(currentSummary.todayGross):'—'}</strong><small>{currentSummary?currentSummary.todayCount+' invoices':todayLoading?'Loading sales…':'Unavailable'}</small>
        </span>
        <span class="sr-kpi-value" class:sr-kpi-unverified={!monthVerifiedAt||summaryLoading||monthRefreshPending||!!summaryError||!registerFresh||!!currentMonth?.invalidCount}>
          {@render srReadBadge('This month',monthVerifiedAt,summaryLoading||monthRefreshPending,!!summaryError||!registerFresh,!!currentMonth?.invalidCount)}
          <strong>{currentMonth?formatRegisterMoney(currentMonth.monthGross):'—'}</strong><small>{summaryWindow.monthLabel}</small>
        </span>
        <span class="sr-status-info" aria-hidden="true">i</span>
      </summary>
    <div class="sr-status-detail">
      <p><b>Today:</b> {todayVerifiedAt?'Last verified '+todayVerifiedAt+' IST':'Not yet verified'}{todayLoading||todayRefreshPending?' · updating':''}.</p>
      <p><b>Month:</b> {monthVerifiedAt?'Last verified '+monthVerifiedAt+' IST':'Not yet verified'}{summaryLoading||monthRefreshPending?' · updating':''}.</p>
      <p>Paged totals are verified as of these read times, not a single atomic snapshot. Refresh to check corrections outside the recent list. Updating, stale or unverified badges do not indicate current totals.</p>
    </div>
    </details>
  </section>
  {#if safeMode&&!safeTotalsEnabled}<p class="sr-summary-warning">Totals are not enabled for this account.</p>{/if}
  {#if todayError||summaryError}<div class="sr-summary-warning" role="status">{todayError} {summaryError} <button class="subtle-button" onclick={()=>{const uid=auth?.currentUser?.uid;if(uid)refreshTotals(loadEpoch,uid);}}>Retry totals</button></div>{/if}
  {#if currentMonth?.invalidCount}<p class="sr-summary-warning">Month: {currentMonth.invalidCount} completed invoice amounts require review.</p>{/if}
  {#if currentSummary}
    {#if currentSummary.invalidCount}<p class="sr-summary-warning">Known totals only · {currentSummary.invalidCount} completed invoice amounts require review.</p>{/if}
    <section class="sr-tender-card" aria-label="Today's payment split">
      <div class="sr-tender-heading"><strong>Today’s payment split</strong><span>Due {formatRegisterMoney(currentSummary.due)}</span></div>
      <div class="sr-tender-grid">
        <div><small>Cash</small><b>{formatRegisterMoney(currentSummary.cash)}</b></div>
        <div><small>UPI</small><b>{formatRegisterMoney(currentSummary.upi)}</b></div>
        <div><small>Card</small><b>{formatRegisterMoney(currentSummary.card)}</b></div>
        <div><small>Other</small><b>{formatRegisterMoney(currentSummary.other)}</b></div>
      </div>
      {#if currentSummary.unclassified || currentSummary.unknownPaidCount}
      <details class="sr-unclassified">
        <summary><span>Unclassified <b>{formatRegisterMoney(currentSummary.unclassified)}</b>{currentSummary.unknownPaidCount?' · '+currentSummary.unknownPaidCount+' to review':''}</span><span class="sr-status-info" aria-hidden="true">i</span></summary>
        <p>Unclassified collections {formatRegisterMoney(currentSummary.unclassified)}{currentSummary.unknownPaidCount?' · '+currentSummary.unknownPaidCount+' payment records need review':''}. Invoice tender only; deferred receipt methods are not inferred.</p>
      </details>
      {/if}
    </section>
  {:else}
    <section class="sr-tender-card sr-summary-placeholder" aria-label="Today's payment split">{todayLoading?'Loading today’s payment split…':'Payment split unavailable.'}</section>
  {/if}
  <section class="sr-panel" class:sr-transfer-visible={showMobileFilters || selectedStoreSales.length > 0}>
    {#if canReviewExhibitionCorrection && eligibleStoreSales.length > 0}
      <details class="sr-transfer-options" class:sr-transfer-revealed={showMobileFilters || selectedStoreSales.length > 0}><summary>Review incorrect Store billing <span>{selectedStoreSales.length} selected</span></summary><div class="bulk-transfer-toolbar">
        <label><input type="checkbox" disabled={!registerComplete} checked={eligibleStoreSales.length > 0 && eligibleStoreSales.every(sale => selectedTransferIds.includes(sale.id))} onchange={(event) => toggleVisibleStoreSales(event.currentTarget.checked)} /> Select visible Store invoices ({eligibleStoreSales.length})</label>
        <span>{selectedStoreSales.length} selected</span>
        <button class="invoice-edit-button" onclick={()=>openBulkTransfer()} disabled={!registerComplete||!selectedStoreSales.length || transferringInvoices}>Review Exhibition replacement</button>
      </div></details>
    {/if}

    <div class="sr-search-row"><label class="sr-search-field">{@render srIcon('search')}<input aria-label="Search sales" bind:value={searchText} placeholder={safeMode?'Invoice number':'Invoice or customer'} /></label>
    <button class="sr-mobile-filter-toggle" aria-expanded={showMobileFilters} onclick={() => showMobileFilters = !showMobileFilters}>
      {@render srIcon('filter')} <span>Filters</span> {#if [channelFilter, paymentFilter, statusFilter].some(value => value !== 'all') || fromDate || toDate}<i class="sr-filter-active-dot"></i>{/if}
      <span class="sr-filter-chevron" aria-hidden="true">{showMobileFilters ? '−' : '+'}</span>
    </button>
    {#if !historyActive}
      <button type="button" class="sr-history-trigger" aria-label={safeMode?'Search invoice history':'Search full invoice history'} aria-describedby="sr-history-search-help" title={safeMode?'Search safe invoice history · 50 records per request':'Search full invoice history · 100 records per request'} onclick={startHistory} disabled={!registerFresh||registerMoreLoading}>{@render srIcon('history')}<span>History</span></button>
      <span id="sr-history-search-help" class="sr-status-sr-only">{safeMode?'Search safe invoice summaries using current filters; up to 500 examined records.':'Optional search including older and undated invoices. Searches 100 records per request.'}</span>
    {/if}</div>
    {#if !historyActive&&historyNotice}<p class="sr-history-notice" role="status">{historyNotice}</p>{/if}
    <div class:sr-filters-expanded={showMobileFilters} class="sr-filter-area">
    <div class="sr-toolbar">
      <select aria-label="Sales channel" bind:value={channelFilter}><option value="all">All channels</option><option value="store">Store</option><option value="b2b">B2B</option><option value="online">Online</option><option value="exhibition">Exhibition</option></select>
      <select aria-label="Payment mode" bind:value={paymentFilter}><option value="all">All payments</option><option>UPI</option><option>Cash</option><option>Card</option><option>Bank transfer</option></select>
      <select aria-label="Status" bind:value={statusFilter}><option value="all">All statuses</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="refunded">Refunded</option></select>
    </div>
    <div class="sr-toolbar sr-dates">
      <label>From <input type="date" bind:value={fromDate} /></label>
      <label>To <input type="date" bind:value={toDate} /></label>
      <button class="subtle-button" onclick={clearFilters}>Clear filters</button>
      <span class="toolbar-spacer"></span>
      <button class="export-button" onclick={exportCsv} disabled={safeMode||!registerComplete||filteredSales.length === 0} aria-label="Export CSV" title={safeMode?'Invoice export is restricted':'Export matching invoices from the latest 500 only'}>Export CSV · latest 500</button>
    </div>
    </div>

    {#if historyActive}<div class="sr-history-panel">
        <div class="sr-history-title"><strong>Historical invoice search</strong><button class="subtle-button" onclick={()=>resetHistory('Historical search canceled. No complete result is claimed.')}>Cancel / clear</button></div>
        <p class="sr-history-caption">{safeMode?'Current filters · 50 records per request · at most 500 examined. Invoice number search only; narrow date filters for older dates.':'Current filters · 100 records per request · document order, not date order. Separate from recent invoice export and totals.'}</p>
        <div role="status" class="sr-history-progress">
          {#if historyLoading}Checking the server…{:else if historyError}Partial search · {historyError}{:else if historyPageReady}
            {historyFinished?(safeHistoryCapped?'Search reached the 500-record limit':'Search reached the end'):'Partial search · more records available'} · {historyExamined} examined · {historyFound.length} matching this page.
            Last page verified {historyReadAt} IST. Pages are read separately, not a single atomic snapshot.
            {#if historyUnreviewable.reduce((sum,n)=>sum+n,0)}<b>{historyUnreviewable.reduce((sum,n)=>sum+n,0)} records could not be evaluated. Results are incomplete; clear date filters to check undated invoices.</b>{/if}
          {:else}Historical search is not verified.{/if}
        </div>
        {#if historyPageReady}
          {#if safeMode&&safeHistoryScope}<p class="sr-history-caption">{safeHistoryScope}</p>{/if}
          <div class="sr-history-results">
            {#each historyFound as sale (sale.id)}
              <button class="sr-history-row" onclick={()=>openHistoricalDetail(sale)} disabled={safeMode||historyLoading||!registerFresh}><span><strong>{sale.invoiceNo}</strong><small>{safeMode?'Restricted':sale.customerName||'Walk-in customer'} · {sale.channel} · {sale.status}</small><small>{displayDate(sale)}</small></span><b>{rowAmount(sale)}</b></button>
            {/each}
          </div>
          {#if !historyFound.length}<small>No matches on this page.{historyFinished?' End of scan.':' Continue to check the next page.'}</small>{/if}
        {/if}
        <div class="sr-history-actions">
          <button class="subtle-button" disabled={historyLoading||historyPageIndex===0} onclick={()=>void readHistoryPage(historyStarts[historyPageIndex-1]??null,historyPageIndex-1)}>Previous page</button>
          {#if historyError}<button class="subtle-button" disabled={historyLoading} onclick={()=>void readHistoryPage(historyCursor,historyPageIndex)}>Retry page</button>{/if}
          <button class="subtle-button" disabled={historyLoading||!historyPageReady||historyFinished} onclick={continueHistory}>Continue search</button>
        </div>
    </div>{/if}
    <div class="sr-list-controls">
    <details class="sr-status-disclosure sr-list-status">
      <summary><span class="sr-status-sr-only">Invoice list verification details</span><span class="sr-status-badges">
        {@render srReadBadge('Recent',headVerifiedAt,loading,!registerFresh)}
        {#if olderVerifiedAt||registerMoreLoading}{@render srReadBadge('Older',olderVerifiedAt,registerMoreLoading,!registerComplete||!registerFresh||!!registerPartialError)}
        {:else}<span class="sr-read-badge"><b>Older</b><span>{registerComplete?'Not needed':'Not loaded'}</span></span>{/if}
      </span><span class="sr-status-info" aria-hidden="true">i</span></summary>
      <div class="sr-status-detail"><p><b>Recent:</b> {headVerifiedAt?'Last server verification '+headVerifiedAt+' IST':'Not yet verified'}.</p>
        <p><b>Older:</b> {olderVerifiedAt?'Last verified '+olderVerifiedAt+' IST':registerComplete?'Recent query completed without another page.':'Older invoices not yet verified.'}</p>
        <p>{safeMode?'Search and filters use up to the latest 500 verified safe invoices. No customer data, invoice export or operational actions are available. Refresh or load older invoices to verify changes.':'Search, filters, transfer and export use up to the latest 500 verified invoices. Older records are as of their read time, not a live feed. Load older invoices or Refresh to check changes.'}</p>
      </div>
    </details>
    {#if registerFresh&&!registerComplete&&!registerMoreLoading}<button class="sr-load-more sr-older-trigger" aria-label={registerPartialError?'Retry older invoices':'Load older invoices · up to 500'} title="Load up to the latest 500 records" onclick={requestOlder}>{registerPartialError?'Retry older':'Load older'}</button>{/if}
    </div>
    {#if registerMoreLoading}<div class="sr-list-progress" role="status">Loading older invoices · {sales.length} loaded. Search limited · export/transfer paused.</div>{/if}
    {#if registerPartialError}<div class="sr-summary-warning" role="status">{registerPartialError} Search limited · export/transfer paused.</div>{/if}
    {#if loading}
      <div class="sr-empty">Loading sales records…</div>
    {:else if !authorized}
      <div class="sr-empty">Sales Register access unavailable.</div>
    {:else if filteredSales.length === 0}
      <div class="sr-empty"><strong>{registerComplete?'No sales found in latest 500':'No matching loaded invoices yet'}</strong><span>Try changing your filters or complete a sale in Point of Sale.</span></div>
    {:else}
      <div class="sr-table-wrap">
        <table class="sr-table">
          <thead><tr><th>Select</th><th>Invoice</th><th>Date</th><th>Customer</th><th>Channel</th><th>Payment</th><th>Units</th><th>Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {#each visibleSales as sale (sale.id)}
              <tr>
                <td data-label="Select">{#if canReviewExhibitionCorrection && sale.channel === 'store' && sale.status === 'completed'}<input aria-label="Select invoice for Exhibition review" type="checkbox" disabled={!registerComplete} checked={selectedTransferIds.includes(sale.id)} onchange={(event) => toggleTransferSelection(sale.id, event.currentTarget.checked)} />{/if}</td>
                <td data-label="Invoice"><strong>{sale.invoiceNo}</strong></td>
                <td data-label="Date">{displayDate(sale)}</td>
                <td data-label="Customer"><strong>{safeMode?'Restricted':sale.customerName || 'Walk-in customer'}</strong>{#if !safeMode&&sale.customerMobile}<small>{sale.customerMobile}</small>{/if}</td>
                <td data-label="Channel"><span class="channel-pill">{sale.channel.toUpperCase()}</span></td>
                <td data-label="Payment">{sale.paymentMode}</td>
                <td data-label="Units">{rowUnits(sale)}</td>
                <td data-label="Total" class="amount">{rowAmount(sale)}</td>
                <td data-label="Status"><span class:status-complete={sale.status === 'completed'} class="status-pill">{sale.status}</span></td>
                <td data-label="Action"><div class="register-row-actions"><button class="view-button" disabled={safeMode} title={safeMode?'Invoice details restricted':'View invoice'} onclick={() => openDetails(sale)}>View</button>{@render registerWhatsApp(sale)}</div></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="sr-mobile-sales-list" aria-label="Sales invoices">
        {#each visibleSales as sale (sale.id)}
          <div class="sr-mobile-sale-wrap">{#if canReviewExhibitionCorrection && sale.channel === 'store' && sale.status === 'completed'}<label class="sr-mobile-select"><input aria-label="Select invoice for Exhibition review" type="checkbox" disabled={!registerComplete} checked={selectedTransferIds.includes(sale.id)} onchange={(event) => toggleTransferSelection(sale.id, event.currentTarget.checked)} /></label>{/if}<button class="sr-mobile-sale-row" disabled={safeMode} title={safeMode?'Invoice details restricted':'View invoice'} onclick={() => openDetails(sale)}>
            <span class="sr-mobile-sale-main">
              <strong>{sale.invoiceNo}</strong>
              <small class="sr-mobile-customer">{safeMode?'Restricted':sale.customerName || 'Walk-in customer'}</small>
              <span class="sr-row-tags"><span class="channel-pill">{sale.channel}</span><span class:status-complete={sale.status === 'completed'} class="status-pill">{sale.status}</span><small class="sr-mobile-date">{displayDate(sale)} · {sale.paymentMode}</small></span>
            </span>
            <span class="sr-mobile-sale-end"><strong class="sr-mobile-sale-amount">{rowAmount(sale)}</strong>{@render srIcon('chevron')}</span>
          </button>{@render registerWhatsApp(sale)}</div>
        {/each}
      </div>
      {#if visibleSales.length<filteredSales.length}<button class="sr-load-more" onclick={()=>renderLimit+=pageSize}>Show more invoices · {filteredSales.length-visibleSales.length} remaining</button>{/if}
      <div class="sr-footnote">Showing {visibleSales.length} of {filteredSales.length} matching loaded invoices · {registerComplete?'max 500 verified':'older not verified'}{#if safeMode&&safeCapped} · 500-record limit reached{/if}. {#if !safeMode||safeTotalsEnabled}Completed value {money(loadedRegisterValue)}.{#if safeUnknownAmounts} Known amounts only · {safeUnknownAmounts} to review.{/if}{/if}</div>
    {/if}
  </section>
{/if}

{#if showTransferModal}
  <div class="sr-overlay sr-replacement-overlay" role="presentation" onclick={(event)=>{if(event.target===event.currentTarget)dismissTransferReview();}}>
    <dialog class="sr-drawer sr-transfer-dialog" open aria-label="Review Exhibition invoice replacement">
      <div class="drawer-head"><div><p class="eyebrow">READ-ONLY CORRECTION REVIEW</p><h2>Review Exhibition replacement</h2><p class="muted">{transferSelectedNumbers.length} selected invoice(s)</p></div><button class="close-button" onclick={dismissTransferReview} disabled={transferringInvoices}>Close</button></div>
      <div class="sr-transfer-warning"><b>No changes are made.</b> The original INV numbers remain permanently in history. The transfer creates one EX invoice and preserves the original INV and payment history.</div>
      {#if correctionEvents.length>0&&!replacementReview&&!transferringInvoices}
        <label>Destination exhibition<select aria-label="Destination exhibition" bind:value={correctionEventId}><option value="">Choose exact exhibition…</option>{#each correctionEvents as event (event.id)}<option value={event.id}>{event.label}</option>{/each}</select></label>
        <button class="sr-action" disabled={!correctionEventId} onclick={()=>openBulkTransfer(correctionEventId)}>Review selected exhibition</button>
      {/if}
      {#if transferringInvoices}<p role="status">Checking exact invoice, stock and finance evidence…</p>{/if}
      {#if transferError}<div class="sr-message error" role="alert">{transferError}</div>{/if}
      {#if replacementReview}
        <div class="sr-transfer-summary"><div><span>Exhibition</span><strong>{replacementReview.event.name}</strong></div><div><span>Accounting & GST</span><strong>{replacementReview.periodOpen?'Owner-verified open':'Owner review needed'}</strong></div><div><span>Possible next EX number</span><strong>{replacementReview.numbering.nextCandidate}</strong><small>Not reserved · may change</small></div><div><span>Stock allocation</span><strong>Review quantities below</strong></div></div>
        {#each replacementReview.invoiceReviews as invoice (invoice.invoiceNo)}
          <section class="sr-review-card"><h3>{invoice.invoiceNo}</h3><p class="muted">{money(invoice.total)} · {invoice.paymentMode} · original number retained</p><p>{invoice.gstPreserved?'GST snapshot verified for Karnataka':'GST evidence needs review'} · {invoice.recordedWhatsAppEvidence?'Existing WhatsApp evidence':'No recorded WhatsApp delivery evidence'}</p>{#if invoice.delivery}<p>{evidenceLabel(invoice.delivery.state)}{invoice.delivery.recordedState?' · recorded '+evidenceLabel(invoice.delivery.recordedState):''}</p>{/if}{#if invoice.issuedPdfEvidence&&invoice.issuedPdfEvidence.state!=='not-applicable-or-unresolved'}<small>{evidenceLabel(invoice.issuedPdfEvidence.state)}</small>{/if}<small>{invoice.recordedWhatsAppEvidence?'Original delivery history will be retained. Send the new EX bill to the customer and tell them it supersedes this bill.':'Original INV will remain in history.'} No replacement occurs without explicit confirmation.</small>
          {#if invoice.transferBlockers?.length}<ul class="sr-review-blockers">{#each invoice.transferBlockers as blocker}<li>{blocker}</li>{/each}</ul>{:else}<p class="sr-review-ok">Recorded invoice evidence passed.</p>{/if}</section>
        {/each}
        {#each replacementReview.rows as row,idx (idx)}
          <section class="sr-review-card"><h3>{row.productName} · {row.quantity} unit(s)</h3><p class="muted">{row.invoiceNo} · Batch {row.batchNo} · expiry {row.expiryDate}</p>
          <div class="sr-review-stock"><span>Original Store lot <small>Proposed restoration · {money(row.source.unitCost)}/unit{row.source.mfgDate?' · Mfg '+row.source.mfgDate:''}</small></span><strong>{row.source.before} → {row.source.after}</strong></div>
          {#if row.targets.length===0}<p class="sr-transfer-warning">No matching Exhibit lot was found. Do not adjust stock.</p>{/if}
          {#each row.targets as target (target.batchId)}
            {@const unique=row.targets.filter(t=>t.eligibleTransfer&&t.combinedAvailable).length===1}
            <div class="sr-review-stock"><span>Exhibition lot · {target.batchNo}<small>{targetStatus(target,unique)}</small>{#each target.lotIssues??[] as code}<small>{evidenceLabel(code)}</small>{/each}{#if target.originReason}<small>{evidenceLabel(target.originReason)}</small>{/if}{#if target.independentOpeningEvidence}<small>{evidenceLabel(target.independentOpeningEvidence.state)}</small>{/if}{#if target.mfgDate&&target.expiryDate}<small>Mfg {target.mfgDate} · expiry {target.expiryDate}</small>{/if}<small>{target.unitCost===null?'Cost unknown':money(target.unitCost)+'/unit'}{target.costDifference===null?'':' · Cost difference '+money(target.costDifference)}</small></span><strong>{#if unique&&target.eligibleTransfer&&target.combinedAvailable&&target.combinedAfter!==null}{target.before??'—'} → {target.combinedAfter}{:else}{target.before??'—'} available{/if}</strong></div>
          {/each}
          </section>
        {/each}
        <div class="sr-transfer-warning">{replacementReview.allRecordsReadyForTransfer?'Ready to transfer. Check the stock quantities above.':'Transfer unavailable. Review the outstanding stock or invoice checks.'}</div>
        {#if canReplaceStoreInvoice&&replacementReview.invoiceReviews.length===1&&replacementReview.allRecordsReadyForTransfer}
          <section class="sr-review-card">
            <h3>Transfer to Exhibition</h3>
            <p class="muted">Cancel the original number, issue the linked EX bill, restore and deduct the reviewed batches. Payment and original sale date stay unchanged.</p>
            <button class="invoice-edit-button" onclick={confirmChannelCorrection} disabled={!registerFresh||!registerComplete||transferringInvoices}>{transferringInvoices?'Transferring…':pendingTransfer?'Retry transfer':'Transfer'}</button>
          </section>
        {:else if canReplaceStoreInvoice&&replacementReview.invoiceReviews.length>1}<p class="muted">Select one invoice to confirm a correction.</p>{/if}
      {/if}
      <div class="invoice-edit-actions"><button class="subtle-button" onclick={dismissTransferReview} disabled={transferringInvoices}>Close review</button></div>
    </dialog>
  </div>
{/if}

{#if showDetails && selectedSale && !showDateCorrection}


  <div class="sr-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeDetails(); }}>
    <dialog class="sr-drawer sr-invoice-detail" open aria-label="Sale details">
      <div class="drawer-head"><div><p class="eyebrow">SALE DETAILS</p><h2>{selectedSale.invoiceNo}</h2><p class="muted">{displayDate(selectedSale)}</p>{#if wasDateDifferent(selectedSale)}<p class="muted">Recorded / issued {recordedAt(selectedSale)}</p>{/if}</div><button class="close-button sr-icon-close" onclick={closeDetails} aria-label="Close invoice details" title="Close">{@render srIcon('close')}<span>Close</span></button></div>
      <div class="sale-detail-summary">
        <div class="sr-detail-person"><span>Customer</span><strong>{selectedSale.customerName || 'Walk-in customer'}</strong><small>{selectedSale.customerMobile || 'No mobile number'}</small></div>
        <div class="sr-detail-amount"><span>Invoice total</span><strong>{money(selectedSale.total)}</strong></div>
        <div class="sr-detail-tags"><span class="status-pill" class:status-complete={selectedSale.status === 'completed'}>{selectedSale.status}</span><span class="channel-pill">{selectedSale.channel}</span><span class="channel-pill">{selectedSale.paymentMode}</span></div>
      </div>
      {#if selectedSale.replacementInvoiceNo}<div class="sr-message success">Cancelled and replaced by {selectedSale.replacementInvoiceNo}. The original invoice number remains in history.</div>{/if}
      {#if selectedSale.replacesInvoiceNo}<div class="sr-message success">Replacement for cancelled invoice {selectedSale.replacesInvoiceNo}. Existing payment retained.</div>{/if}
      {#if customerProfileNotice}<div class="sr-message success">{customerProfileNotice}</div>{/if}
      {#if detailLoading}<p class="sr-list-progress" role="status">Checking this invoice with the server…</p>{:else if detailError||!detailVerified}<p class="sr-summary-warning" role="status">{detailError||'Invoice details are not currently verified. Reconnect or Refresh before taking action.'} {#if registerFresh}<button class="subtle-button" onclick={()=>selectedSale&&verifySelectedDetail(selectedSale.id)}>Retry details</button>{/if}</p>{/if}
      <div class="sale-detail-actions"><button class="invoice-edit-button view-bill-button" onclick={prepareBillForWhatsApp} disabled={!registerFresh||!detailVerified||!invoiceConfigReady||selectedSale.status !== 'completed'}>{@render srIcon('receipt')}<span>View bill</span></button>{@render registerWhatsApp(selectedSale)}{#if canManageCustomerProfiles}<button class="invoice-edit-button" onclick={openCustomerProfileEditor} disabled={!detailVerified||!!pendingName||nameRecoveryBlocked} aria-label="Edit Customer Details" title="Edit Customer Details">{@render srIcon('person')}<span>Customer</span></button>{/if}{#if canEditInvoices}<button class="invoice-edit-button" onclick={beginEditInvoice} disabled={!detailVerified||selectedSale.status!=='completed'}>{@render srIcon('edit')}<span>Edit in POS</span></button>{/if}</div>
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
      <h3 class="sr-items-heading">Items <span>{selectedSale.items.length}</span></h3>
      <div class="sr-table-wrap sr-detail-items-table"><table class="sr-table detail-table"><thead><tr><th>Product</th><th>SKU</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>
        {#each selectedSale.items as item, i (`${item.productId}-${i}`)}<tr><td>{item.productName}</td><td>{item.sku}</td><td>{item.quantity} {item.unit}</td><td>{money(Number(item.unitPrice ?? 0))}</td><td class="amount">{money(Number(item.lineTotal ?? 0))}</td></tr>{/each}
      </tbody></table></div>
      <div class="sr-mobile-detail-items" aria-label="Invoice items">
        {#each selectedSale.items as item,i (`${item.productId}-${i}`)}
          <div class="sr-detail-item"><span><strong>{item.productName || item.sku || 'Product'}</strong><small>{item.quantity} {item.unit || ''} × {money(Number(item.unitPrice ?? 0))}{item.sku?' · '+item.sku:''}</small></span><b>{money(Number(item.lineTotal ?? 0))}</b></div>
        {/each}
      </div>
      {#if !selectedSale.items.length}<p class="sr-empty-items">No item lines recorded.</p>{/if}
      <div class="drawer-total"><span>Total</span><strong>{money(selectedSale.total)}</strong></div>
      {#if selectedSale.status==='completed'&&(canDeleteInvoices||canCorrectSaleDate(selectedSale)||canReviewDuplicate(selectedSale))}
        <details class="sr-more-actions"><summary>More actions</summary>
          {#if canReviewDuplicate(selectedSale)}<p class="drawer-note">This exact invoice has a possible duplicate retry line. Review before any correction.</p><button class="invoice-edit-button" onclick={openDuplicateReview}>Review duplicate line</button>{/if}
          {#if canCorrectSaleDate(selectedSale)}<p class="drawer-note">Wrong business sale date? Correct only the actual sale date; issue date, payment and stock stay unchanged.</p><button class="invoice-edit-button" onclick={openDateCorrection}>Correct actual sale date</button>{/if}
          {#if canReplaceStoreInvoice&&selectedSale.channel==='store'}{#if !historyDetail||sales.some(s=>s.id===selectedSale?.id)}<p class="drawer-note">Wrong sales channel? Move this sale to Exhibition.</p><button class="invoice-edit-button" onclick={()=>selectedSale&&startChannelCorrection(selectedSale)} disabled={!detailVerified||!registerComplete}>Transfer to Exhibition</button>{:else}<p class="drawer-note">Exhibition transfer review uses the latest 500 verified invoices only. This historical result is outside that selection.</p>{/if}{/if}
          {#if canDeleteInvoices}<p class="drawer-note">Cancel a genuinely void, unpaid Credit/COD invoice. The original remains in the register. Paid or tax-locked invoices require formal adjustment.</p><button class="invoice-delete-button" onclick={openPermanentDelete} disabled={!detailVerified}>Cancel invoice</button>{/if}
        </details>
      {/if}
    </dialog>
  </div>
{/if}

{#if showCustomerProfileEditor && selectedSale}
  <div class="sr-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeCustomerProfileEditor(); }}>
    <dialog class="sr-drawer sr-delete-dialog" open aria-label="Edit customer master profile">
      <div class="drawer-head"><div><p class="eyebrow">CUSTOMER MASTER</p><h2>Edit Customer Details</h2></div><button class="close-button" onclick={closeCustomerProfileEditor} disabled={savingCustomerProfile||!!pendingName}>Close</button></div>
      <p class="muted">Changes update the central customer profile used by CRM and future transactions. The existing invoice and its issued bill details will not be rewritten.</p>
      <label class="delete-reason-label">Customer name<input bind:value={customerProfileName} disabled={nameReviewBusy||savingCustomerProfile||!!pendingName||nameRecoveryBlocked} maxlength="120" autocomplete="name" /></label>
      <label class="delete-reason-label">Mobile number<input bind:value={customerProfileMobile} disabled={nameReviewBusy||savingCustomerProfile||!!pendingName||nameRecoveryBlocked} inputmode="numeric" maxlength="10" autocomplete="tel" /></label>
      {#if nameReviewBusy}<p class="muted">Reviewing current CRM name…</p>{/if}{#if customerProfileError}<div class="sr-message error">{customerProfileError}</div>{/if}{#if !nameReview&&!nameReviewBusy&&!pendingName}<button class="refresh-button" onclick={refreshNameReview}>Refresh customer name</button>{/if}
      <div class="invoice-edit-toolbar"><button class="close-button" onclick={closeCustomerProfileEditor} disabled={savingCustomerProfile||!!pendingName}>Cancel</button><button class="invoice-edit-button" onclick={pendingName?submitName:saveCustomerProfile} disabled={savingCustomerProfile||nameReviewBusy||nameRecoveryBlocked}>{savingCustomerProfile ? 'Saving…' : pendingName?'Retry same name correction':'Save Customer Profile'}</button></div>
    </dialog>
  </div>
{/if}

{#if showDuplicateReview && selectedSale}
 <div class="sr-overlay sr-delete-overlay" role="presentation">
  <dialog class="sr-drawer sr-delete-dialog" open aria-label="Review exact duplicate invoice line">
   <div class="drawer-head"><div><p class="eyebrow">AUDITED DUPLICATE LINE REVIEW</p><h2>{selectedSale.invoiceNo}</h2></div><button class="close-button" onclick={closeDuplicateReview} disabled={duplicateBusy||!!duplicateRequest}>Close</button></div>
   {#if duplicateReview}
    <p>{duplicateReview.product}: 2 recorded rows → 1 sold bottle. Original batch {duplicateReview.batchNo}; one stock deduction already recorded.</p>
    <div class="drawer-meta"><div><span>Payment &amp; invoice total retained</span><strong>{money(duplicateReview.paid)}</strong></div><div><span>Recorded product cost after correction</span><strong>{money(duplicateReview.cost)}</strong></div><div><span>Taxable value</span><strong>{money(duplicateReview.taxable)}</strong></div><div><span>GST before → after</span><strong>{money(duplicateReview.oldTax)} → {money(duplicateReview.newTax)}</strong></div><div><span>CGST / SGST</span><strong>{money(duplicateReview.cgst)} / {money(duplicateReview.sgst)}</strong></div><div><span>Stock change</span><strong>None</strong></div></div>
    <label><input type="checkbox" bind:checked={duplicateConfirmed} disabled={duplicateBusy||!!duplicateRequest}/> I confirm one bottle was sold, ₹750 was received, the original invoice was never printed, downloaded, shared or issued externally, and I authorize this one correction in the verified open GST/accounting period.</label>
    <div class="invoice-edit-toolbar"><button class="close-button" onclick={closeDuplicateReview} disabled={duplicateBusy||!!duplicateRequest}>Cancel</button><button class="invoice-edit-button" onclick={saveDuplicateReview} disabled={duplicateBusy||(!duplicateConfirmed&&!duplicateRequest)}>{duplicateBusy?'Checking and saving…':duplicateRequest?'Retry exact correction':'Confirm exact correction'}</button></div>
   {:else if duplicateBusy}<p role="status">Verifying invoice, stock, payments and period…</p>{/if}
   {#if duplicateError}<div class="sr-message error" role="alert">{duplicateError}</div>{/if}
  </dialog>
 </div>
{/if}

{#if showDateCorrection && selectedSale}
  <div class="sr-overlay sr-delete-overlay" role="presentation" onclick={(event)=>{if(event.target===event.currentTarget)closeDateCorrection();}}>
    <dialog class="sr-drawer sr-delete-dialog" open aria-label="Correct actual sale date">
      <div class="drawer-head"><div><p class="eyebrow">AUDITED DATE CORRECTION</p><h2>{selectedSale.invoiceNo}</h2></div><button class="close-button" onclick={closeDateCorrection} disabled={dateCorrectionBusy}>Close</button></div>
      <p>Correct the true business sale date only. The original invoice issue date, recorded timestamp, customer, payment, GST amounts and stock movements are not changed; no new invoice or payment is created. Previously issued copies remain unchanged, and no WhatsApp message is sent.</p>
      {#if dateReview}
        {#if dateReview.deliveryProofDigest}<div role="status" class="sr-message success">Delivered original PDF verified. Saving will preserve the exact sent bytes privately; the earlier WhatsApp message will not be changed or resent.</div>{/if}
        <div class="drawer-meta"><div><span>Original sale date</span><strong>{dateReview.saleDate}</strong></div><div><span>Issue date (retained)</span><strong>{dateReview.issueDate}</strong></div><div><span>Invoice total (retained)</span><strong>{money(selectedSale.total)}</strong></div></div>
        <label class="delete-reason-label">Correct actual sale date<input aria-label="Correct actual sale date" type="date" bind:value={newSaleDate} min={dateReview.earliestDate} max={dateReview.latestDate} disabled={dateCorrectionBusy||!!pendingDateRequest}/></label>
        <label class="delete-reason-label">Correction reason<textarea rows="3" maxlength="500" bind:value={dateCorrectionReason} disabled={dateCorrectionBusy||!!pendingDateRequest} placeholder="Explain when the sale actually took place and why the original date was wrong."></textarea></label>
        <label><input type="checkbox" bind:checked={actualSaleConfirmed} disabled={dateCorrectionBusy||!!pendingDateRequest}/> I confirm this is the actual date of the sale, not a change to the invoice's issue or payment date.</label>
        <label><input type="checkbox" bind:checked={ownerAuthorized} disabled={dateCorrectionBusy||!!pendingDateRequest}/> As Owner, I authorize only this invoice and these dates in the verified open accounting and GST period. No other correction is enabled.</label>
        {#if dateReview.deliveryProofDigest}<label><input type="checkbox" bind:checked={deliveredOriginalConfirmed} disabled={dateCorrectionBusy||!!pendingDateRequest}/> I confirm the original delivered PDF stays unchanged. This is an internal business-date adjustment only; do not send another message.</label>{/if}
        <div class="invoice-edit-toolbar"><button class="close-button" onclick={closeDateCorrection} disabled={dateCorrectionBusy}>Cancel</button><button class="invoice-edit-button" onclick={saveDateCorrection} disabled={dateCorrectionBusy||(!pendingDateRequest&&(!actualSaleConfirmed||!ownerAuthorized||(!!dateReview.deliveryProofDigest&&!deliveredOriginalConfirmed)||newSaleDate===dateReview.saleDate||dateCorrectionReason.trim().length<12))}>{dateCorrectionBusy?'Checking and saving…':pendingDateRequest?'Retry same correction':'Confirm date correction'}</button></div>
      {:else if dateCorrectionBusy}<p role="status">Checking eligibility, accounting period and original document…</p>
      {:else if dateCorrectionError.includes('This invoice has WhatsApp delivery evidence')}
        <button class="invoice-edit-button" onclick={reviewDeliveredDate}>Review delivered invoice adjustment</button>
      {/if}
      {#if dateCorrectionError}<div class="sr-message error" role="alert">{dateCorrectionError}</div>{/if}
    </dialog>
  </div>
{/if}

{#if showDeleteConfirm && selectedSale}
  <div class="sr-overlay sr-delete-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closePermanentDelete(); }}>
    <dialog class="sr-drawer sr-delete-dialog" open aria-label="Confirm invoice cancellation">
      <div class="drawer-head"><div><p class="eyebrow">AUDITED CANCELLATION</p><h2>Cancel {selectedSale.invoiceNo}?</h2></div><button class="close-button" onclick={closePermanentDelete} disabled={deletingInvoice}>Close</button></div>
      <p>The issued invoice and its number will remain recorded. Cancellation is restricted to an unpaid, never-supplied sale in the current open accounting/GST period, with verified original stock movements and no linked dispatch, invoice delivery, receipt or adjustment. Paid or returned sales need the formal credit-note workflow.</p>
      <div class="drawer-meta"><div><span>Customer</span><strong>{selectedSale.customerName || 'Walk-in customer'}</strong></div><div><span>Invoice total</span><strong>{money(selectedSale.total)}</strong></div><div><span>Channel</span><strong>{selectedSale.channel.toUpperCase()}</strong></div><div><span>Invoice number</span><strong>{selectedSale.invoiceNo} (will not be reused)</strong></div></div>
      <label class="delete-reason-label">Cancellation reason<textarea rows="3" bind:value={deleteReason} placeholder="Example: Bill entered accidentally; no goods supplied or payment received."></textarea></label>
      <label><input type="checkbox" bind:checked={cancellationAttested} disabled={deletingInvoice}/> I confirm no goods were supplied and no payment was received.</label>
      {#if deleteError}<div class="sr-message error">{deleteError}</div>{/if}
      <div class="invoice-edit-toolbar"><button class="close-button" onclick={closePermanentDelete} disabled={deletingInvoice}>Cancel</button><button class="invoice-delete-button" onclick={permanentlyDeleteInvoice} disabled={deletingInvoice||!cancellationAttested}>{deletingInvoice ? 'Checking and restoring stock…' : 'Confirm cancellation'}</button></div>
    </dialog>
  </div>
{/if}

<style>
  .sr-history-panel{border:1px solid var(--border-color,#dbe3ec);border-radius:12px;padding:10px;margin:8px 0;display:grid;gap:8px;min-width:0}
  .sr-history-panel small,.sr-history-caption{color:var(--text-muted,#64748b);font-size:.78rem;overflow-wrap:anywhere;margin:0}
  .sr-history-title,.sr-history-actions{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap}
  .sr-history-panel button{min-height:44px}
  .sr-history-progress{font-size:.8rem;line-height:1.45;overflow-wrap:anywhere}
  .sr-history-results{display:grid;gap:4px}
  .sr-history-row{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;text-align:left;background:var(--surface,#fff);border:1px solid var(--border-color,#dbe3ec);border-radius:8px;padding:8px;color:inherit}
  .sr-history-row>span{min-width:0;display:grid;gap:3px;overflow-wrap:anywhere}
  .sr-history-row>b{flex-shrink:0}
  .register-row-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .register-wa-action{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:0}
  .register-wa-button{border:1px solid #b9e4ca;background:#e9f8ef;color:#136b37;font-size:11px;font-weight:700;border-radius:8px;padding:8px 10px;white-space:nowrap;cursor:pointer;min-height:34px}
  .register-wa-button:disabled{opacity:.55;cursor:wait}
  .register-wa-status{max-width:180px;white-space:normal;overflow-wrap:anywhere;font-size:10px;color:#526458;line-height:1.4}
  .sr-mobile-sale-wrap .register-wa-action{flex:0 0 auto;max-width:40%}
  .sr-mobile-sale-wrap .register-wa-button{min-height:40px;padding:7px}

  .terminal-detail{margin:8px 0 18px;padding:14px;border:1px solid #e4eae4;border-radius:10px;background:#f8faf7}.terminal-detail-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}.terminal-detail-head h3{margin:2px 0 0}.terminal-status{display:inline-flex;padding:5px 8px;border-radius:20px;background:#eaf2eb;color:#315d45;font-size:9px;font-weight:700}.terminal-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.terminal-grid span,.terminal-grid strong{display:block}.terminal-grid span{font-size:9px;color:#849087;margin-bottom:4px}.terminal-grid strong{font-size:11px;color:#2c3b31;overflow-wrap:anywhere}.terminal-ref{user-select:text}.terminal-disclaimer{margin:12px 0 0;padding-top:9px;border-top:1px solid #e5ebe4;color:#7a857d;font-size:9px;line-height:1.5}
  .invoice-delete-button{border:1px solid #e5b9b9;background:#fff4f4;color:#9b2c2c;border-radius:8px;padding:9px 12px;font-size:11px;font-weight:700;cursor:pointer}.invoice-delete-button:disabled{opacity:.55;cursor:not-allowed}.delete-reason-label{display:grid;gap:7px;margin:18px 0;font-size:11px;font-weight:700;color:#526158}.delete-reason-label input[type="date"],.delete-reason-label textarea{width:100%;border:1px solid #dce5dc;border-radius:8px;padding:10px;font:inherit;font-size:12px;resize:vertical}.sr-delete-dialog{max-width:640px}.sr-delete-dialog>p{font-size:12px;line-height:1.6;color:#647168}
  .refresh-button,.export-button,.subtle-button,.view-button,.close-button{border:1px solid #e4eae4;border-radius:8px;background:#fff;color:#315d45;padding:10px 13px;font-size:11px;font-weight:700}.refresh-button:disabled,.export-button:disabled{opacity:.5;cursor:not-allowed}
  .sr-message{padding:12px 14px;border-radius:8px;font-size:12px;margin-bottom:14px}.sr-message.error{background:#fff0ed;color:#b44532}.sr-message.success{background:#edf7ef;color:#28613c}
  .sales-channel-tabs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:0 0 14px;padding:6px;border:1px solid #e4ebe3;border-radius:12px;background:#f5f8f4}
  .sales-channel-tabs>button{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;padding:11px 12px;border:1px solid transparent;border-radius:9px;background:transparent;color:#526357;text-align:left;cursor:pointer}
  .sales-channel-tabs>button:hover{background:#fff;border-color:#e5ece4}
  .sales-channel-tabs>button.active{background:#fff;border-color:#cfded0;color:#285b45;box-shadow:0 2px 7px rgba(24,59,38,.06)}
  .sales-channel-tab-copy{display:grid;gap:4px;min-width:0}.sales-channel-tab-copy strong{font-size:11px;font-weight:750}
  .sr-panel{background:#fff;border:1px solid #e8ece7;border-radius:11px;padding:17px}.sr-toolbar{display:grid;grid-template-columns:minmax(220px,1.8fr) repeat(3,minmax(130px,.7fr));gap:9px;margin-bottom:10px}.sr-toolbar input,.sr-toolbar select{min-width:0;width:100%;border:1px solid #e4eae4;border-radius:8px;padding:10px 11px;font:inherit;font-size:11px;background:#fff;color:#344239}.sr-dates{grid-template-columns:160px 160px auto 1fr auto;align-items:end;margin-bottom:15px}.sr-dates label{font-size:10px;color:#7a857d}.sr-dates label input{display:block;margin-top:5px}.toolbar-spacer{min-width:0}.export-button{background:#315d45;color:#fff;border-color:#315d45}
  .sr-table-wrap{width:100%;overflow:auto}.sr-table{width:100%;border-collapse:collapse;white-space:nowrap;font-size:10px}.sr-table th{text-align:left;background:#f7f9f6;color:#7a857d;font-weight:600;padding:11px 9px}.sr-table td{padding:13px 9px;border-top:1px solid #edf0ec;color:#47544b}.sr-table td strong{display:block;color:#26352b;font-weight:700}.sr-table td small{display:block;color:#8a948c;margin-top:4px}.amount{font-weight:700;color:#26352b!important}.channel-pill,.status-pill{display:inline-block;border-radius:20px;padding:5px 8px;background:#f0f3ef;color:#59675d;font-size:9px}.status-complete{background:#eaf4ec;color:#39734a}.view-button{padding:6px 9px}.sr-empty{min-height:170px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;color:#849087;font-size:11px;text-align:center}.sr-empty strong{font-size:13px;color:#35443a}.sr-footnote{font-size:10px;color:#8a948c;padding-top:12px}.sr-overlay{position:fixed;inset:0;background:#17241b66;z-index:20;display:flex;justify-content:flex-end}.sr-drawer{width:min(720px,100%);height:100%;overflow:auto;background:#fff;padding:26px;box-shadow:-12px 0 40px #17241b22}.drawer-head{display:flex;align-items:flex-start;justify-content:space-between;padding-bottom:18px;border-bottom:1px solid #e8ece7}.drawer-head h2{font:800 20px Manrope;margin:0}.drawer-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px;padding:20px 0}.drawer-meta span,.drawer-meta strong{display:block}.drawer-meta span{font-size:10px;color:#849087;margin-bottom:5px}.drawer-meta strong{font-size:12px;color:#2c3b31}.sr-drawer h3{font:700 14px Manrope;margin:10px 0}.sale-detail-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 18px;padding:18px 0;border-bottom:1px solid #e8ece7}.sale-detail-summary div{display:grid;gap:5px;min-width:0}.sale-detail-summary span{font-size:12px;color:#849087}.sale-detail-summary strong{font-size:14px;color:#26372d;overflow-wrap:anywhere}.sale-detail-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;padding:16px 0 20px}.view-bill-button{min-width:150px}.drawer-total{display:flex;justify-content:space-between;padding:18px 0;border-top:1px solid #e8ece7;margin-top:10px;font-size:13px}.drawer-total strong{font:800 18px Manrope}.drawer-note{background:#f7f9f6;padding:12px;border-radius:8px;color:#7a857d;font-size:10px;line-height:1.5}
  @media(max-width:1000px){.sales-channel-tabs{grid-template-columns:repeat(3,minmax(0,1fr))}.sr-toolbar{grid-template-columns:1fr 1fr}.sr-dates{grid-template-columns:1fr 1fr auto}.toolbar-spacer{display:none}}
  .sr-mobile-sales-list{display:none}
  .sr-mobile-filter-toggle{display:none}
  @media(max-width:600px){
    .sales-channel-tabs{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding:5px}.sales-channel-tabs>button{padding:8px}.sr-panel{padding:9px;border-radius:9px}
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
  .invoice-edit-toolbar{
display:flex;justify-content:flex-end;margin:10px 0}
  .invoice-edit-button,.invoice-edit-save{border:1px solid #315d45;border-radius:8px;background:#315d45;color:#fff;padding:9px 13px;font-size:12px;font-weight:700}
  .invoice-edit-actions{display:flex;justify-content:flex-end;gap:8px}
  .bulk-transfer-toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:11px 12px;margin-bottom:12px;border:1px solid #dfe8df;border-radius:9px;background:#f8fbf8;font-size:11px;color:#526458}.bulk-transfer-toolbar label{display:flex;align-items:center;gap:7px}.bulk-transfer-toolbar span{font-weight:700}.bulk-transfer-toolbar button{margin-left:auto}.sr-transfer-summary{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:16px 0}.sr-transfer-summary span,.sr-transfer-summary strong{display:block}.sr-transfer-summary span{font-size:10px;color:#849087;margin-bottom:4px}.sr-transfer-summary strong{font-size:12px;color:#2c3b31}.sr-transfer-preview{white-space:pre-wrap;overflow-wrap:anywhere;padding:12px;border:1px solid #e4eae4;border-radius:8px;background:#f8faf7;font:11px/1.8 ui-monospace,monospace;color:#344239}.sr-transfer-warning{padding:11px;border-radius:8px;background:#fff6e9;color:#76521e;font-size:10px;line-height:1.5}.sr-transfer-dialog{max-width:680px;padding-bottom:calc(16px + env(safe-area-inset-bottom,0px))}.sr-replacement-overlay{z-index:45}.sr-transfer-dialog .invoice-edit-actions button{min-height:44px}.sr-review-card{border:1px solid #e4eae4;border-radius:12px;padding:12px;margin:10px 0;overflow-wrap:anywhere}.sr-review-card h3{margin:0 0 5px}.sr-review-card p{font-size:12px;margin:6px 0}.sr-review-card small{color:#626e65;font-size:11px}.sr-review-stock{display:flex;gap:12px;justify-content:space-between;align-items:center;border-top:1px solid #edf1ed;padding:10px 0;font-size:12px}.sr-review-stock small{display:block}.sr-review-stock strong{white-space:nowrap}.sr-review-blockers{background:#fff3e6;border-radius:8px;padding:10px 10px 10px 26px;font-size:12px;color:#775322}.sr-review-ok{color:#39734a;font-weight:650}.sr-mobile-sale-wrap{display:flex;align-items:center;gap:8px;padding:0 8px;border-bottom:1px solid #edf0ec}.sr-mobile-sale-wrap .sr-mobile-sale-row{border-bottom:0}


  /* Modern register: one search, compact channel navigation, visible invoice detail items. */
  .sr-page-heading{margin-bottom:14px;gap:10px}
  .sr-page-heading h1{font-size:26px;line-height:1.15}
  .sr-refresh,.register-wa-button,.invoice-edit-button,.sr-icon-close{display:inline-flex;align-items:center;justify-content:center;gap:7px}
  .sr-refresh svg,.register-wa-button svg,.invoice-edit-button svg,.sr-icon-close svg{flex:none}
  .sr-refresh{min-height:40px;border-radius:12px;font-size:13px}
  .sales-channel-tabs{gap:6px;margin-bottom:10px;padding:5px;border-radius:14px;background:#f1f5f1}
  .sales-channel-tabs>button{border-radius:10px;min-height:56px}
  .sales-channel-tab-copy strong{font-size:13px}
  .sr-panel{border-radius:14px;padding:14px}
  .sr-search-row{display:flex;gap:8px;margin-bottom:9px;align-items:center}
  .sr-search-field{display:flex;align-items:center;gap:8px;min-width:0;flex:1;padding:0 12px;border:1px solid #d9e5dc;border-radius:11px;background:#f8fbf9;color:#426451}
  .sr-search-field input{flex:1;min-width:0;min-height:44px;width:100%;border:0;outline:0;background:none;padding:10px 0;font-size:14px;color:#203c2b}
  .sr-search-field:focus-within{border-color:#4c8060;box-shadow:0 0 0 2px #a3c5ad44}
  .sr-toolbar:not(.sr-dates){grid-template-columns:repeat(3,minmax(0,1fr))}
  .sr-toolbar select,.sr-toolbar input{min-height:42px;font-size:13px;border-radius:10px}
  .sr-dates label{font-size:12px}
  .sr-transfer-options{border:1px solid #e0e8e1;border-radius:10px;margin-bottom:9px;background:#f8faf8}
  .sr-transfer-options summary{cursor:pointer;padding:8px 12px;color:#365b45;font-size:12px;font-weight:700;list-style:none}
  .sr-transfer-options summary::-webkit-details-marker{display:none}
  .sr-transfer-options summary::before{content:"›";display:inline-block;margin-right:6px}
  .sr-transfer-options[open] summary::before{transform:rotate(90deg)}
  .sr-transfer-options summary span{float:right;font-weight:500;color:#53695a}
  .sr-transfer-options .bulk-transfer-toolbar{border:0;margin-bottom:0;padding:8px 12px;font-size:12px}
  .sr-table th,.sr-table td{padding:10px 8px;font-size:12px;color:#33483a}
  .sr-table th{font-size:11px;color:#52695a}
  .sr-table tbody tr:hover{background:#f6faf7}
  .sr-table td small{font-size:11px;color:#587064}
  .channel-pill,.status-pill{font-size:11px;line-height:1.2;padding:4px 8px;text-transform:capitalize;font-weight:650}
  .status-complete{color:#23623c;background:#e4f3e8}
  .register-wa-button{font-size:12px;border-radius:10px;padding:7px 10px;min-height:40px}
  .view-button{min-height:40px;font-size:12px;border-radius:10px}
  .sr-footnote{font-size:12px;color:#587064}
  .sr-invoice-detail{padding:20px 22px;border:0;box-shadow:-10px 0 36px #18372a30}
  .sr-invoice-detail .drawer-head{align-items:flex-start;padding-bottom:12px;gap:10px}
  .sr-invoice-detail .drawer-head h2{font-size:20px;line-height:1.2;overflow-wrap:anywhere}
  .sr-icon-close{min-height:44px;border-radius:10px;font-size:12px}
  .sr-invoice-detail .sale-detail-summary{grid-template-columns:minmax(0,1fr) auto;gap:9px;padding:14px 0}
  .sr-detail-person small{font-size:12px;color:#526858}
  .sr-invoice-detail .sale-detail-summary span{font-size:11px;color:#526858}
  .sr-invoice-detail .sale-detail-summary strong{font-size:15px}
  .sr-invoice-detail .sr-detail-amount{justify-items:end;text-align:right}
  .sr-invoice-detail .sr-detail-amount strong{font-size:22px;font-variant-numeric:tabular-nums}
  .sr-invoice-detail .sr-detail-tags{display:flex;align-items:center;gap:5px;flex-wrap:wrap;grid-column:1/-1}
  .sr-invoice-detail .sr-detail-tags .status-complete{color:#23623c}
  .sr-invoice-detail .sale-detail-actions{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:12px 0}
  .sr-invoice-detail .sale-detail-actions button{width:100%;min-width:0;min-height:44px;font-size:12px;border-radius:10px;padding:8px;white-space:normal}
  .sr-invoice-detail .sale-detail-actions .invoice-edit-button:not(.view-bill-button){background:#fff;color:#315d45;border-color:#c7d8cb}
  .sr-invoice-detail .register-wa-action{align-items:stretch}
  .sr-items-heading{display:flex;gap:7px;align-items:center}
  .sr-items-heading span{font-size:11px;background:#e8eee9;color:#40604c;border-radius:12px;padding:3px 7px}
  .sr-mobile-detail-items{display:none}
  .sr-empty-items{font-size:13px;color:#526858}
  .sr-more-actions{margin-top:13px;border:1px solid #e4eae4;border-radius:10px;padding:10px 12px}
  .sr-more-actions summary{font-size:13px;font-weight:650;color:#506257;cursor:pointer}
  .sr-more-actions .invoice-delete-button{margin-top:6px}
  @media(max-width:1000px){
    .sr-page-heading{flex-wrap:nowrap;align-items:center;margin-bottom:9px}
    .sr-page-heading h1{font-size:21px;line-height:1.2}
    .sr-page-heading .eyebrow,.sr-page-heading .muted{display:none}
    .sr-refresh{width:44px;height:44px;min-width:44px;padding:0}
    .sr-refresh span{display:none}
    .sales-channel-tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin-bottom:8px;padding:3px;background:none;border:0;overscroll-behavior-x:contain}
    .sales-channel-tabs::-webkit-scrollbar{display:none}
    .sales-channel-tabs>button{flex:0 0 auto;min-height:40px;gap:5px;padding:7px 10px;border:1px solid #dfe8e0;background:#fff;white-space:nowrap}
    .sales-channel-tabs>button.active{background:#e4f1e7;border-color:#8bac95;color:#244d35}
    .sales-channel-tab-copy strong{font-size:12px}
    .sr-panel{padding:8px;border-radius:12px}
    .sr-transfer-options:not(.sr-transfer-revealed){display:none}
    .sr-search-row{margin-bottom:8px;gap:6px}
    .sr-search-field{padding:0 9px}
    .sr-search-field input{font-size:16px;min-height:44px}
    .sr-mobile-filter-toggle{display:flex;width:auto;min-width:44px;flex:none;min-height:44px;margin:0;padding:7px 10px;gap:5px;font-size:12px;border-radius:10px}
    .sr-filter-chevron{display:none}
    .sr-filter-area{display:none}
    .sr-filter-area.sr-filters-expanded{display:block}
    .sr-toolbar:not(.sr-dates){grid-template-columns:1fr 1fr}
    .sr-toolbar select,.sr-toolbar input{font-size:16px;min-height:44px;padding:8px}
    .sr-dates{grid-template-columns:1fr 1fr}
    .sr-dates .subtle-button,.sr-dates .export-button{min-height:44px;font-size:12px}
    .sr-mobile-sales-list{display:grid;gap:0;border-radius:10px}
    .sr-panel > .sr-table-wrap{display:none}
    .sr-mobile-sale-wrap{padding:7px 8px;gap:6px;min-height:76px}
    .sr-mobile-sale-wrap input[type=checkbox]{flex:none;width:20px;height:20px;margin:0;accent-color:#315d45}
    .sr-mobile-sale-row{flex:1;min-width:0;gap:6px;padding:3px 0;min-height:64px}
    .sr-mobile-sale-main{gap:3px;flex:1}
    .sr-mobile-sale-main strong{font-size:13px;line-height:1.3}
    .sr-mobile-sale-main small{font-size:12px;color:#526858;line-height:1.3}
    .sr-mobile-sale-main .sr-mobile-date{font-size:10px}
    .sr-row-tags{display:flex;gap:4px;flex-wrap:wrap;align-items:center}
    .sr-row-tags .channel-pill,.sr-row-tags .status-pill{font-size:10px;padding:3px 5px}
    .sr-mobile-sale-end{flex:none;display:flex;align-items:center;gap:3px}
    .sr-mobile-sale-amount{font-size:14px;white-space:nowrap;font-variant-numeric:tabular-nums}
    .sr-mobile-sale-end svg{width:12px;color:#658271}
    .sr-mobile-sale-wrap .register-wa-action{max-width:30%}
    .sr-mobile-sale-wrap .register-wa-button{min-height:44px;font-size:11px;padding:6px}
    .sr-mobile-sale-wrap .register-wa-button svg{width:16px}
    .sr-mobile-sale-wrap .register-wa-button span{max-width:62px;overflow:hidden;text-overflow:ellipsis}
    .sr-mobile-sale-wrap .register-wa-status{font-size:10px}
    .sr-invoice-detail{max-width:calc(100vw - 12px);width:100%;height:calc(100dvh - env(safe-area-inset-bottom,0px) - 12px);max-height:calc(100dvh - env(safe-area-inset-bottom,0px) - 12px);margin:6px auto;padding:14px;border-radius:16px;overflow-y:auto}
    .sr-overlay:has(.sr-invoice-detail){z-index:25}
    .sr-invoice-detail .drawer-head{gap:8px;padding-bottom:10px}
    .sr-invoice-detail .drawer-head h2{font-size:18px}
    .sr-invoice-detail .drawer-head .eyebrow{font-size:10px;margin-bottom:4px}
    .sr-invoice-detail .drawer-head .muted{font-size:12px;margin-top:5px}
    .sr-invoice-detail .sr-icon-close{width:44px;height:44px;padding:0;min-width:44px}
    .sr-invoice-detail .sr-icon-close span{display:none}
    .sr-invoice-detail .sale-detail-summary{padding:10px 0;gap:8px}
    .sr-invoice-detail .sr-detail-amount strong{font-size:19px}
    .sr-invoice-detail .sale-detail-summary strong{line-height:1.3}
    .sr-invoice-detail .sale-detail-actions{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;padding:12px 0 9px}
    .sr-invoice-detail .sale-detail-actions button{min-height:44px;gap:6px}
    .sr-invoice-detail .sr-detail-items-table{display:none}
    .sr-mobile-detail-items{display:grid;border:1px solid #e3ebe3;border-radius:11px;padding:0 10px;background:#fff}
    .sr-detail-item{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid #e8eee8}
    .sr-detail-item:last-child{border-bottom:0}
    .sr-detail-item>span{min-width:0;display:grid;gap:3px}
    .sr-detail-item strong{font-size:13px;color:#273d30;overflow-wrap:anywhere;line-height:1.3}
    .sr-detail-item small{font-size:12px;color:#526858;line-height:1.4;overflow-wrap:anywhere}
    .sr-detail-item b{font-size:14px;white-space:nowrap;color:#253d2e}
    .sr-invoice-detail .drawer-total{margin-top:10px;padding:10px 0;font-size:13px}
    .sr-invoice-detail .sr-more-actions{margin-top:8px}
    .sr-invoice-detail .sr-more-actions summary{min-height:32px;display:list-item}
  }
  @media(max-width:360px){
    .sr-mobile-sale-wrap .register-wa-button span{display:none}
    .sr-mobile-sale-wrap .register-wa-button{min-width:44px}
    .sr-mobile-sale-end svg{display:none}
    .sr-mobile-sale-amount{font-size:13px}
  }


  /* Keep the desktop register action-first, not dashboard-heavy. */
  .sr-page-heading .eyebrow,.sr-page-heading .muted{display:none}
  .sr-page-heading{margin-bottom:12px}
  .sr-page-heading h1{font-size:24px}
  .sales-channel-tabs>button{min-height:48px;padding:8px 11px}
  .sr-mobile-filter-toggle{display:inline-flex;align-items:center;gap:7px;width:auto;min-height:44px;padding:9px 13px;border:1px solid #d9e5dc;border-radius:11px;background:#f8fbf9;color:#315d45;font-size:13px;font-weight:700}
  .sr-filter-area{display:none}
  .sr-filter-area.sr-filters-expanded{display:block}
  .sr-transfer-options:not(.sr-transfer-revealed){display:none}
  @media(min-width:1001px){
    .sr-panel:not(.sr-transfer-visible) > .sr-table-wrap th:first-child,
    .sr-panel:not(.sr-transfer-visible) > .sr-table-wrap td:first-child{display:none}
    .sr-panel > .sr-table-wrap .sr-table{white-space:normal}
    .sr-panel > .sr-table-wrap .sr-table td:nth-child(2),.sr-panel > .sr-table-wrap .sr-table td:nth-child(8){white-space:nowrap}
    .sr-panel > .sr-table-wrap .sr-table th,.sr-panel > .sr-table-wrap .sr-table td{padding:9px 7px}
    .sr-panel > .sr-table-wrap .register-row-actions{flex-wrap:nowrap;gap:5px}
    .sr-panel > .sr-table-wrap .register-wa-button{white-space:nowrap}
  }
  @media(min-width:1001px) and (max-width:1450px){
    .sr-panel > .sr-table-wrap .sr-table th:nth-child(7),.sr-panel > .sr-table-wrap .sr-table td:nth-child(7){display:none}
    .sr-panel > .sr-table-wrap .register-wa-button span{display:none}
    .sr-panel > .sr-table-wrap .register-wa-button{width:40px;height:40px;padding:5px}
  }
  @media(max-width:1000px){.sr-mobile-filter-toggle{padding:7px 10px;font-size:12px}}


  /* Desktop shell used overflow-x:hidden, which creates a non-scrolling sticky ancestor.
     Clip horizontal overflow without a scroll container, only while this register is mounted. */
  @media(min-width:651px){
    :global(html:has(.sr-kpi-strip)),
    :global(body:has(.sr-kpi-strip)),
    :global(#app:has(.sr-kpi-strip)){overflow-x:clip;overflow-y:visible}
  }
  /* Pinned period summary. Uses the verified India calendar window, not list pages. */
  .sales-channel-tabs{margin-bottom:9px}
  .sales-channel-tabs>button{justify-content:center;min-height:40px}
  .sr-kpi-strip{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));position:sticky;top:70px;z-index:4;gap:0;border-radius:14px;padding:15px 13px;background:radial-gradient(ellipse at 15% 20%,#214f3b 0%,transparent 58%),#12352b;color:#d3ebdd;box-shadow:0 4px 13px #173d2b1a;margin-bottom:9px}
  .sr-kpi-strip>div{display:grid;min-width:0;gap:5px;padding:0 10px;align-content:center}
  .sr-kpi-strip>div+div{border-left:1px solid #527a64}
  .sr-kpi-strip span{font-size:11px;font-weight:700;letter-spacing:.08em}
  .sr-kpi-strip strong{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;color:#b7ffb1;font-size:clamp(17px,2.7vw,28px);letter-spacing:-.035em;line-height:1.25;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
  .sr-kpi-strip small{font-size:11px;line-height:1.2;color:#d3ebdd}
  .sr-tender-card{padding:11px 12px;border:1px solid #dfe8e0;border-radius:12px;background:white;margin-bottom:10px;min-width:0}
  .sr-tender-heading{display:flex;gap:8px;justify-content:space-between;align-items:center;font-size:13px;color:#223a2c}
  .sr-tender-heading>span{font-size:12px;font-weight:700;color:#965821;text-align:right;overflow-wrap:anywhere}
  .sr-tender-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0;margin-top:8px}
  .sr-tender-grid>div{display:grid;gap:4px;min-width:0;padding:0 9px;border-left:1px solid #e2ebe4}
  .sr-tender-grid>div:first-child{border:0;padding-left:0}
  .sr-tender-grid small{font-size:11px;color:#526858;display:flex;gap:5px;align-items:center}
  .sr-tender-grid small:before{content:'';display:block;flex:0 0 6px;height:6px;background:#39734a;border-radius:50%}
  .sr-tender-grid>div:nth-child(2) small:before{background:#1f7861}
  .sr-tender-grid>div:nth-child(3) small:before{background:#376c9a}
  .sr-tender-grid>div:nth-child(4) small:before{background:#796c9c}
  .sr-tender-grid b{font-size:16px;line-height:1.25;color:#20372a;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
  .sr-list-progress,.sr-summary-warning{display:block;font-size:11px;line-height:1.45;color:#5a7060;margin-top:8px}
  .sr-summary-warning{padding:9px;border-radius:8px;color:#885722;background:#fff6e9;margin:0 0 8px}
  .sr-summary-placeholder{font-size:12px;color:#526858}
  .sr-load-more{width:100%;border:1px solid #dce8de;border-radius:10px;color:#315d45;background:#f6faf7;font-weight:700;min-height:44px;font-size:13px;margin-top:9px}
  @media(max-width:1000px){
    .sales-channel-tabs{display:flex;overflow-x:auto;gap:6px;margin-bottom:8px}
    .sales-channel-tabs>button{flex:1 0 auto;min-height:40px;padding:7px 9px}
    .sales-channel-tabs strong{font-size:12px}
    .sr-kpi-strip{top:70px;padding:12px 7px;z-index:3}
    .sr-kpi-strip>div{padding:0 7px;gap:5px}
    .sr-kpi-strip strong{font-size:clamp(15px,4.7vw,23px)}
    .sr-kpi-strip span,.sr-kpi-strip small{font-size:10px}
    .sr-tender-card{padding:9px 10px;margin-bottom:9px}
    .sr-tender-grid>div{padding:0 6px}
    .sr-tender-grid b{font-size:clamp(11px,3.5vw,15px)}
    .sr-tender-grid small{font-size:10px}
    .sr-tender-heading strong,.sr-tender-heading>span{font-size:12px}
  }
  @media(max-width:650px){.sr-kpi-strip{top:calc(54px + env(safe-area-inset-top,0px));z-index:2}}
  /* Compact read-state disclosures retain every verification caveat on demand. */
  .sr-kpi-strip .sr-kpi-unverified strong{color:#f3dcad}
  .sr-status-disclosure{min-width:0;margin:0 0 7px}
  .sr-status-disclosure summary,.sr-unclassified summary{display:flex;align-items:center;justify-content:space-between;gap:6px;min-height:44px;cursor:pointer;list-style:none;min-width:0}
  .sr-status-disclosure summary::-webkit-details-marker,.sr-unclassified summary::-webkit-details-marker{display:none}
  .sr-status-disclosure summary:focus-visible,.sr-unclassified summary:focus-visible,.sr-mobile-select:focus-within{outline:2px solid #387853;outline-offset:2px;border-radius:7px}
  .sr-status-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
  .sr-status-badges{display:flex;flex-wrap:wrap;align-items:center;gap:5px;min-width:0}
  .sr-read-badge{display:inline-flex;align-items:center;gap:4px;padding:4px 7px;color:#4d6054;background:#f0f3f0;border:1px solid #e1e7e2;border-radius:8px;font-size:10px;line-height:1.2;white-space:nowrap}
  .sr-read-badge b{font-weight:700}.sr-read-badge .sr-read-dot{height:6px;width:6px;border-radius:50%;background:currentColor;flex:none}
  .sr-read-badge.sr-read-fresh{background:#edf6ef;color:#356a46;border-color:#dceddf}
  .sr-read-badge.sr-read-pending{background:#fff4e2;color:#85551f;border-color:#efdfc3}
  .sr-status-info{display:grid;place-items:center;flex:none;width:20px;height:20px;border:1px solid #b8c9bd;border-radius:50%;font-size:11px;font-weight:800;color:#526e5a;background:white}
  .sr-status-detail{padding:8px 10px;margin:0 0 7px;border:1px solid #e3ebe4;border-radius:9px;background:#f7faf7;font-size:11px;line-height:1.45;color:#526858;overflow-wrap:anywhere}
  .sr-status-detail p,.sr-unclassified p{margin:3px 0}
  .sr-unclassified{margin-top:4px;color:#795225;font-size:11px;line-height:1.4;border-top:1px solid #f0e8d9}
  .sr-unclassified summary{font-weight:600;min-height:44px}.sr-unclassified summary span:first-child{min-width:0;overflow-wrap:anywhere}
  .sr-unclassified b{font-variant-numeric:tabular-nums;color:#654619}
  .sr-unclassified p{padding:0 2px 5px}
  .sr-mobile-select{display:none}
  @media(max-width:1000px){
    .sr-kpi-strip{margin-bottom:0}
    .sr-status-disclosure{margin-bottom:5px}
    .sr-status-disclosure summary{min-height:44px}
    .sr-read-badge{padding:4px 6px}
     .sr-mobile-sale-wrap{display:grid;grid-template-columns:minmax(0,1fr) auto;min-height:64px;padding:3px 6px;gap:5px}
    .sr-panel.sr-transfer-visible .sr-mobile-sale-wrap:has(.sr-mobile-select){grid-template-columns:44px minmax(0,1fr) auto}
    .sr-mobile-sale-row{min-height:58px;padding:4px 0;gap:5px}
    .sr-panel.sr-transfer-visible .sr-mobile-select{display:grid;place-items:center;flex:none;width:44px;min-height:44px;cursor:pointer}
    .sr-mobile-sale-main{gap:3px}
    .sr-mobile-sale-main strong{font-size:13px;line-height:1.25;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}
    .sr-mobile-sale-main .sr-mobile-customer{font-size:11px;line-height:1.25;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}
    .sr-row-tags{gap:3px}
    .sr-row-tags .channel-pill,.sr-row-tags .status-pill{padding:2px 5px;font-size:10px}
    .sr-mobile-sale-main .sr-mobile-date{font-size:10px;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}
    .sr-mobile-sale-end svg{display:none}
    .sr-mobile-sale-wrap .register-wa-action{display:contents}
    .sr-mobile-sale-wrap .register-wa-button{width:44px;min-width:44px;min-height:44px;padding:6px;justify-content:center}
    .sr-mobile-sale-wrap .register-wa-button span{display:none}
    .sr-mobile-sale-wrap .register-wa-status{grid-column:1/-1;min-width:0;padding:0 3px 4px;overflow-wrap:anywhere}
  }

  /* Dense register overview: each operation retains a full 44px tap target. */
  .sr-page-heading{margin-bottom:5px}
  .sr-page-heading h1{font-size:21px;line-height:1.15;margin:0}
  .sr-refresh{min-width:44px;min-height:44px}
  .sales-channel-tabs{gap:4px;margin-bottom:5px;padding:3px}
  .sales-channel-tabs>button{min-height:44px;padding:5px 8px}
  .sr-kpi-strip{display:block;padding:3px 6px;margin-bottom:5px;border-radius:11px}
  .sr-kpi-strip .sr-totals-status{margin:0}
  .sr-kpi-strip:has(.sr-totals-status[open]){position:relative;top:auto}
  .sr-kpi-strip .sr-totals-status summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr)) 20px;gap:5px;min-height:44px;padding:0;align-items:center}
  .sr-kpi-strip .sr-kpi-value{display:grid;min-width:0;gap:1px;padding:0 4px;align-content:center;letter-spacing:0}
  .sr-kpi-strip .sr-kpi-value+.sr-kpi-value{border-left:1px solid #527a64;padding-left:8px}
  .sr-kpi-strip .sr-kpi-value strong{font-size:clamp(16px,3.8vw,20px);line-height:1.1;min-width:0;overflow-wrap:anywhere}
  .sr-kpi-strip .sr-kpi-value small{font-size:10px;line-height:1.15;overflow-wrap:anywhere}
  .sr-kpi-strip .sr-read-badge{justify-self:start;max-width:100%;font-size:10px;line-height:1.05;padding:2px 5px;letter-spacing:0;gap:3px}
  .sr-kpi-strip .sr-read-badge span{font-size:10px;line-height:1.05;letter-spacing:0;font-weight:500}
  .sr-kpi-strip .sr-status-detail{margin:4px 0 2px}
  .sr-tender-card{padding:6px 8px;margin-bottom:5px;border-radius:10px}
  .sr-tender-heading{font-size:12px;line-height:1.15}
  .sr-tender-heading>span{font-size:11px;line-height:1.15;min-width:0}
  .sr-tender-grid{margin-top:4px}
  .sr-tender-grid>div{gap:1px;padding:0 6px}
  .sr-tender-grid b{font-size:clamp(12px,3.5vw,16px);line-height:1.15;overflow-wrap:anywhere}
  .sr-tender-grid small{font-size:10px;line-height:1.15}
  .sr-panel{padding:8px}
  .sr-search-row{gap:5px;margin-bottom:4px;align-items:stretch}
  .sr-search-field{min-height:44px;padding:0 7px;gap:5px}
  .sr-search-field input{min-height:44px}
  .sr-search-row .sr-mobile-filter-toggle,.sr-history-trigger{display:inline-flex;min-width:44px;min-height:44px;margin:0;padding:5px 8px;gap:4px;align-items:center;justify-content:center;flex:none;border:1px solid #d9e5dc;border-radius:10px;background:#f8fbf9;color:#315d45;font-size:12px;font-weight:700;white-space:nowrap}
  .sr-history-trigger:disabled{opacity:.55;cursor:not-allowed}
  .sr-history-trigger:focus-visible{outline:2px solid #387853;outline-offset:2px}
  .sr-history-notice{margin:2px 0 4px;font-size:10px;line-height:1.25;color:#526858;overflow-wrap:anywhere}
  .sr-list-controls{display:flex;align-items:center;gap:5px;margin-bottom:4px;min-width:0}
  .sr-list-controls .sr-list-status{flex:1;min-width:0;margin:0}
  .sr-list-controls .sr-list-status summary{min-height:44px;gap:4px}
  .sr-list-controls .sr-status-badges{gap:3px}
  .sr-list-controls .sr-read-badge{padding:3px 5px;gap:3px}
  .sr-list-controls .sr-older-trigger{width:auto;min-width:84px;min-height:44px;margin:0;padding:5px 8px;flex:none;font-size:11px}
  .sr-list-controls:has(.sr-list-status[open]){flex-wrap:wrap}
  .sr-list-controls:has(.sr-list-status[open]) .sr-list-status{flex-basis:100%}
  @media(max-width:1000px){
    .sr-page-heading h1{font-size:20px}
    .sales-channel-tabs{gap:3px;padding:0 0 2px}
    .sales-channel-tabs>button{padding:5px 6px;min-width:44px}
    .sales-channel-tabs strong{font-size:11px}
    .sr-kpi-strip .sr-kpi-value strong{font-size:clamp(15px,4.6vw,19px)}
    .sr-kpi-strip .sr-kpi-value small{font-size:9px}
    .sr-tender-grid>div{padding:0 4px}
    .sr-search-field input{font-size:16px;padding:5px 0}
    .sr-search-row .sr-mobile-filter-toggle,.sr-history-trigger{padding:5px 6px;font-size:11px}
    .sr-search-row .sr-mobile-filter-toggle svg,.sr-history-trigger svg{width:16px;height:16px;flex:none}
  }
  @media(max-width:360px){
    .sr-search-row .sr-mobile-filter-toggle,.sr-history-trigger{gap:3px;padding:4px;min-width:44px}
    .sr-search-field{padding:0 5px;gap:3px}
    .sr-search-field svg{width:15px;flex:none}
    .sr-list-controls .sr-older-trigger{min-width:65px;padding:4px;font-size:10px}
    .sr-list-controls .sr-read-badge{padding:3px;font-size:9px;gap:2px}
  }
</style>