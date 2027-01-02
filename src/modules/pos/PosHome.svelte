<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import InvoiceConsentAtCheckout from './InvoiceConsentAtCheckout.svelte';
  import {sameExhibitionLocation,resolveExhibitionForStaff,isExhibitionLive,exhibitionManagementRoles,type EventContext} from '../../../functions/src/exhibition/multiExhibitionPolicy';
  type CrmBillPrefill = { leadId?: string; leadNo?: string; assignedToUid?: string; assignedToName?: string; campaignId?:string; campaignCode?:string; campaignName?:string; customerId: string; name: string; mobile: string; alternateMobile?:string; email?: string; customerType?: 'retail' | 'b2b' | 'online'; source: string; interest?: string; address?:string; city?:string; state?:string; pincode?:string; postOffice?:string;exhibitionId?:string };
  let { prefill = null, invoiceEdit = null, onPrefillConsumed = () => {}, onInvoiceEditConsumed = () => {}, onInvoiceEditSaved = () => {}, onNavigate = () => {} }: { prefill?: CrmBillPrefill | null; invoiceEdit?: Record<string, any> | null; onPrefillConsumed?: () => void; onInvoiceEditConsumed?: () => void; onInvoiceEditSaved?: () => void; onNavigate?: (key: 'dashboard' | 'pos' | 'sales' | 'customers' | 'inventory' | 'reports') => void } = $props();
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import {
    addDoc, collection, deleteDoc, doc, getDoc, getDocFromServer, getDocs, getDocsFromServer, query, where, runTransaction, setDoc,
    serverTimestamp, Timestamp, type DocumentReference
  } from 'firebase/firestore';
  import { app, auth, db, functions } from '../../services/firebase/client';
  import { connectFunctionsEmulator, httpsCallable } from 'firebase/functions';
  import { checkoutStorageKey, currencyPaise, finishCheckoutAttempt, prepareCheckoutAttempt, readPendingCheckout, checkoutFingerprint, eligibleStoreCashIntent, hasForeignPendingCheckout, clearDefinitivelyRejectedCheckout, type AtomicIntent, type CheckoutReceipt, type CheckoutStatus } from './atomicCheckoutAttempt';
  import { normalizeIndianMobile } from '../../services/customerIdentity';
  import { createConnectivityMonitor, type ConnectivityState } from '../../services/offline/connectivityMonitor';
  import { enqueueOfflineOrder, getOfflineOrderQueue, getOfflineSaleDocumentId, updateOfflineOrder, type OfflineQueuedOrder } from '../../services/offline/offlineOrderQueue';

  type Product = {
    id: string; sku: string; name: string; category: string; subcategory: string; unit: string; gstRate: number; hsn: string; imageUrl: string;
    retailPrice: number; b2bPrice: number; onlinePrice: number; purchaseCost?: number;
    piecesPerPack: number; piecePrice: number;
    barcode: string; status: string;
  };
  type Batch = {
    id: string; productId: string; batchNo: string; remainingQty: number;
    expiryDate: string; receivedDate: string; status: string; warehouseId?:unknown; warehouseType?:unknown; exhibitionId?:unknown;
  };
  type CartLine = { product: Product; qty: number; masterPrice: number; unitPrice: number; isFree?: boolean; saleUnit: 'pack' | 'piece'; previousPriceContext?:string; previousAppliedPrice?:number };
  type Customer = { id: string; name: string; mobile: string; alternateMobile?: string; type: string; gstin: string; billingAddress: string; shippingAddress: string; city: string; state: string; stateCode: string; pincode?: string; postOffice?: string; status: string };
  type CrmLeadOption = { id:string; leadNo:string; assignedToUid:string; assignedToName:string; campaignId:string; campaignCode:string; campaignName:string; customerId:string; name:string; mobile:string; alternateMobile:string; email:string; customerType:string; source:string; interest:string; address:string; city:string; state:string; pincode:string; postOffice:string; stage:string };
  type Channel = 'store' | 'b2b' | 'online' | 'exhibition';
  const OPEN_CRM_STAGES = new Set(['new', 'contacted', 'follow_up']);
  const isOpenCrmStage = (stage: unknown) => OPEN_CRM_STAGES.has(String(stage ?? '').trim().toLowerCase());
  type SplitTender = { method: 'Cash' | 'UPI' | 'Card' | 'Bank transfer'; amount: number; reference: string };

  let products = $state<Product[]>([]);
  let batches = $state<Batch[]>([]);
  let warehouseMaster=$state<Record<string,any>>({});
  function requiredPosWarehouse(master:Record<string,any>,saleChannel:Channel):string|null{
    const gate=master?.channelIsolation;
    if(gate===undefined)return null;
    if(!gate||typeof gate!=='object'||Array.isArray(gate)||gate.version!==1||gate.status!=='active')throw new Error('Warehouse isolation configuration requires review.');
    const target=saleChannel==='b2b'?gate.b2bWarehouse:saleChannel;
    if(!['store','online','exhibition'].includes(target))throw new Error('Warehouse policy is not yet configured for this sale.');
    const location=master.locations?.[target];if(location?.id!==target||location?.type!==target||location?.status!=='active')throw new Error('Required warehouse is inactive or needs review.');
    return target;
  }
  function posWarehouseEligible(b:Record<string,unknown>,target:string|null,eventId?:string,scoped=false){
    if(scoped)return target==='exhibition'&&!!eventId&&b.warehouseId===target&&b.warehouseType===target&&b.status==='active'&&b.exhibitionId===eventId;
    if(!target)return true;
    return b.warehouseId===target&&b.warehouseType===target&&b.status==='active'&&(!b.exhibitionId||target==='exhibition'&&b.exhibitionId===eventId);
  }
  let customers = $state<Customer[]>([]);
  let crmLeads = $state<CrmLeadOption[]>([]);
  let crmSearchReady=$state(false),crmSearchLoading=$state(false),crmSearchError=$state(''),crmSearchEpoch=0;
  let cart = $state<CartLine[]>([]);
  type HeldBill = { id: string; eventId?:string; createdAtMs?:number; channel: Channel; customerName: string; customerMobile: string; createdBy: string; createdByName: string; createdAt?: any; cart: Array<{ productId: string; qty: number; masterPrice: number; unitPrice: number; isFree?: boolean; saleUnit: 'pack' | 'piece' }> };
  let heldBills = $state<HeldBill[]>([]);
  let holdingBill = $state(false);
  let resumingHeldBillId = $state('');
  let queryText = $state('');
  let cameraScannerOpen = $state(false);
  let cameraScannerError = $state('');
  let cameraScannerMessage = $state('Point the rear camera at a product barcode.');
  let scannerVideo: HTMLVideoElement | null = $state(null);
  let scannerStream: MediaStream | null = null;
  let scannerFrame = 0;
  let scannerBusy = false;
  let scannerLastCode = '';
  let scannerLastSeenAt = 0;
  let scannerAddedCount = $state(0);
  type DetectedBarcode = { rawValue?: string };
  type BarcodeDetectorLike = {
    detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]>;
  };
  type BarcodeDetectorConstructor = {
    new (options?: { formats?: string[] }): BarcodeDetectorLike;
    getSupportedFormats?: () => Promise<string[]>;
  };
  let productCategory = $state('All');
  let mobileCartOpen = $state(false);
  let channel = $state<Channel>('store'); // internal placeholder, not selected
  let channelChosen=$state(false);
  let previewEpoch=0, actorEpoch=0, loadEpoch=0;
  let blockedPrefill:CrmBillPrefill|null=null, blockedInvoiceEdit:Record<string,any>|null=null;
  const sameActor=(uid:string|undefined,epoch:number)=>!!uid&&auth?.currentUser?.uid===uid&&actorEpoch===epoch;
  function resetBillChoices(){checkingExhibitionStock=false;exhibitionStockReviewFailed=false;channelChosen=false;paymentMode='';paymentConfirmed=false;mobileCartOpen=false;checkoutOpen=false;invoiceConsentChoice=null;nextInvoicePreview='';invoicePreviewError='';invoicePreviewLoading=false;++previewEpoch;cardTerminalTxnRef='';cardTerminalRrn='';cardTerminalApprovalCode='';cardTerminalLast4='';splitTenders=[{method:'Cash',amount:0,reference:''},{method:'UPI',amount:0,reference:''}];stopCameraBarcodeScanner();}
  let customerName = $state('');
  let showCustomerDetails = $state(false);
  let customerMobile = $state('');
  let customerAlternateMobile = $state('');
  let customerSearch = $state('');
  let selectedCustomerId = $state('');
  let quickCustomerBusy=$state(false), quickCustomerError=$state('');
  let quickCustomerDestroyed=false;
  const quickCustomerValid=$derived(!!customerName.trim()&&customerName.trim().length<=200&&customerMobile.trim().length<=30&&/^\+?[0-9 ()-]+$/.test(customerMobile.trim())&&/^[6-9]\d{9}$/.test(normalizeIndianMobile(customerMobile)));
  async function saveQuickCustomer(){
    if(!channelChosen||quickCustomerBusy||!quickCustomerValid||!authorized||!functions||!db||connectivityState!=='online'||editingExistingInvoice||walkInSale||selectedCustomerId||selectedCrmLeadId||saving)return;
    const uid=auth?.currentUser?.uid;if(!uid)return;
    const name=customerName.trim(),mobile=normalizeIndianMobile(customerMobile),currentChannel=channel;
    const sameContext=()=>!quickCustomerDestroyed&&auth?.currentUser?.uid===uid&&channelChosen&&channel===currentChannel&&!editingExistingInvoice&&!walkInSale&&!selectedCustomerId&&!selectedCrmLeadId&&customerName.trim()===name&&normalizeIndianMobile(customerMobile)===mobile;
    quickCustomerBusy=true;quickCustomerError='';
    try{
      const result=(await httpsCallable<{action:'posQuickSave';name:string;mobile:string;channel:Channel},{saved:boolean;customerId:string;created:boolean}>(functions,'saveCustomerMaster')({action:'posQuickSave',name,mobile,channel:currentChannel})).data;
      if(!sameContext())return;
      if(result?.saved!==true||!result.customerId)throw Error('Customer save was not confirmed. Try again.');
      const snap=await getDocFromServer(doc(db,'customers',result.customerId));
      if(!sameContext())return;
      const v=snap.data();
      if(!snap.exists()||!v||String(v.status??'active')!=='active'||normalizeIndianMobile(v.mobile)!==mobile)throw Error('Customer saved but unavailable for selection. Try again.');
      const customer:Customer={id:snap.id,name:String(v.name??''),mobile:String(v.mobile??''),alternateMobile:String(v.alternateMobile??''),type:String(v.type??'retail'),gstin:String(v.gstin??''),billingAddress:String(v.billingAddress??''),shippingAddress:String(v.shippingAddress??''),city:String(v.city??''),state:String(v.state??''),stateCode:String(v.stateCode??''),pincode:String(v.pincode??''),postOffice:String(v.postOffice??''),status:'active'};
      // Keep the current bill's delivery details if manually entered; customer
      // master data remains unchanged on an existing customer match.
      const entered={address:shippingAddress,city:shippingCity,state:shippingState,pincode:shippingPincode,postOffice:shippingPostOffice,alternate:customerAlternateMobile};
      customers=[...customers.filter(c=>c.id!==customer.id),customer].sort((a,b)=>a.name.localeCompare(b.name));
      chooseCustomer(customer);customerMobile=mobile;
      shippingAddress=entered.address||shippingAddress;shippingCity=entered.city||shippingCity;shippingState=entered.state||shippingState;shippingPincode=entered.pincode||customer.pincode||'';shippingPostOffice=entered.postOffice||customer.postOffice||'';customerAlternateMobile=entered.alternate||customerAlternateMobile;
      notice=result.created?'Customer saved and selected for this bill.':'Existing customer selected. No duplicate created.';
    }catch(e){if(sameContext())quickCustomerError=e instanceof Error?e.message:'Unable to save customer. Try again.';}
    finally{quickCustomerBusy=false;}
  }

  type PriorPrice={price:number;source:'wellwith'|'vyapar';originalPrice:number;basis?:'invoice'|'paid_order'|'history'};
  type ActualPrice={productId:string;unit:'pack'|'piece';unitLabel:string;pricePaise:number;source:'wellwith'|'vyapar';reviewRequired:boolean};
  let previousPrices=$state<Record<string,PriorPrice>>({}),actualPrices=$state<ActualPrice[]>([]),previousPriceContext=$state(''),previousPriceUid=$state(''),previousPriceBusy=$state(false),previousPriceError=$state('');
  let previousPriceEpoch=0;
  function clearAppliedPriorPrices(){
    untrack(()=>{if(cart.some(r=>r.previousPriceContext)){cart=cart.map(r=>r.previousPriceContext?{...r,unitPrice:r.unitPrice===r.previousAppliedPrice?(r.isFree?0:r.masterPrice):r.unitPrice,previousPriceContext:undefined,previousAppliedPrice:undefined}:r);}});
  }
  async function loadPriorPrices(customerId:string,selectedChannel:Channel,edit:boolean){
    const epoch=++previousPriceEpoch,uid=auth?.currentUser?.uid;clearAppliedPriorPrices();previousPrices={};actualPrices=[];previousPriceContext='';previousPriceUid='';previousPriceError='';previousPriceBusy=false;
    if(!customerId||edit||!uid||!functions)return;
    previousPriceBusy=true;
    try{const result=(await httpsCallable<{customerId:string;channel:Channel},{prices:Record<string,PriorPrice>;actualPrices?:ActualPrice[];lookupStatus?:'complete'|'review'|'unavailable';message?:string}>(functions,'getPreviousPurchasePrices')({customerId,channel:selectedChannel})).data;
      if(epoch===previousPriceEpoch&&auth?.currentUser?.uid===uid){
        if(!result.lookupStatus||result.lookupStatus==='unavailable'){previousPriceError=result.message||'Previous prices unavailable. Review history or retry.';return;}
        previousPrices=result.prices??{};actualPrices=Array.isArray(result.actualPrices)?result.actualPrices:[];previousPriceContext=customerId+':'+selectedChannel;previousPriceUid=uid;
        previousPriceError=result.lookupStatus==='review'?(result.message||'Some previous prices require review.'):'';
      }
    }catch{if(epoch===previousPriceEpoch&&auth?.currentUser?.uid===uid)previousPriceError='Previous prices unavailable. Review history or retry.';}finally{if(epoch===previousPriceEpoch)previousPriceBusy=false;}
  }
  function priorContextMatches(){return channelChosen&&!editingExistingInvoice&&previousPriceUid===auth?.currentUser?.uid&&previousPriceContext===selectedCustomerId+':'+channel;}
  function priorPrice(productId:string,saleUnit:'pack'|'piece'){
    if(!priorContextMatches()||saleUnit!=='pack')return null;
    const p=previousPrices[productId];return p&&Number.isFinite(p.price)&&p.price>0&&p.price<=10000000?p:null;
  }
  function actualPrice(productId:string,saleUnit:'pack'|'piece'){
    if(!priorContextMatches())return null;
    const p=actualPrices.find(r=>r.productId===productId&&r.unit===saleUnit);return p&&Number.isSafeInteger(p.pricePaise)&&p.pricePaise>0?p:null;
  }
  function priorCheckoutWarning(){
    if(!selectedCustomerId||editingExistingInvoice)return '';
    if(previousPriceBusy||previousPriceError)return 'Previous selling price could not be verified. Review the master or manually entered prices before completing this bill. You can continue using the displayed prices if intended.';
    if(cart.some(r=>!r.isFree&&actualPrice(r.product.id,r.saleUnit)?.reviewRequired))return 'A previous selling price requires review. Check the entered prices before completing; you can continue if intended.';
    if(cart.some(r=>!r.isFree&&r.saleUnit==='piece'&&actualPrice(r.product.id,'piece')))return 'Loose-piece previous prices are not automatically applied. Confirm the displayed prices are intentional before completing.';
    return '';
  }
  function adoptPriorPrice(row:CartLine){const p=priorPrice(row.product.id,row.saleUnit);if(p&&!row.isFree&&!editingExistingInvoice){changeSellingPrice(row.product.id,String(p.price));cart=cart.map(r=>r.product.id===row.product.id?{...r,previousPriceContext,previousAppliedPrice:p.price}:r);}}
  $effect(()=>{const context=selectedCustomerId+':'+channel,edit=editingExistingInvoice;untrack(()=>{if(!edit&&cart.some(r=>r.previousPriceContext&&r.previousPriceContext!==context)){cart=cart.map(r=>r.previousPriceContext&&r.previousPriceContext!==context?{...r,unitPrice:r.unitPrice===r.previousAppliedPrice? (r.isFree?0:r.masterPrice):r.unitPrice,previousPriceContext:undefined,previousAppliedPrice:undefined}:r);}});void loadPriorPrices(channelChosen?selectedCustomerId:'',channel,edit);});
  let selectedCrmLeadId = $state('');
  let walkInSale = $state(false);
  let shippingAddress = $state('');
  let shippingCity = $state('');
  let shippingState = $state('');
  let shippingPincode = $state('');
  let shippingPostOffice = $state('');
  let paymentMode = $state('');
  let splitTenders = $state<SplitTender[]>([{ method: 'Cash', amount: 0, reference: '' }, { method: 'UPI', amount: 0, reference: '' }]);
  let cardTerminalProvider = $state('Paytm EDC');
  let cardTerminalTxnRef = $state('');
  let cardTerminalRrn = $state('');
  let cardTerminalApprovalCode = $state('');
  let cardTerminalLast4 = $state('');
  let paymentMethods = $state(['UPI', 'Cash', 'Card', 'Bank transfer', 'Credit']);
  const creditDueDefault = new Date();
  creditDueDefault.setDate(creditDueDefault.getDate() + 14);
  let creditDueDate = $state(creditDueDefault.toISOString().slice(0, 10));
  let loading = $state(true);
  let saving = $state(false);
  let checkoutOpen = $state(false);
  let invoiceConsentChoice=$state<{priorRevision:number}|null>(null);
  type InvoicePermissionAttempt={saleId:string;requestId:string;priorRevision:number;attested:true;scope?:'single'};
  let invoicePermissionRetry=$state<InvoicePermissionAttempt|null>(null),invoicePermissionRetryBusy=$state(false);
  let invoicePermissionNotice=$state('');
  function invoicePermissionStorageKey(uid:string,saleId:string){return 'wellwith:invoice-consent:'+uid+':'+saleId;}
  function refreshInvoicePermissionRecovery(){
    invoicePermissionRetry=null;const uid=auth?.currentUser?.uid;if(!uid)return;
    try{const prefix='wellwith:invoice-consent:'+uid+':';for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(!key?.startsWith(prefix))continue;const value=JSON.parse(localStorage.getItem(key)??'null') as InvoicePermissionAttempt|null;if(value&&value.saleId===key.slice(prefix.length)&&typeof value.requestId==='string'&&Number.isSafeInteger(value.priorRevision)&&value.attested===true&&(value.scope===undefined||value.scope==='single')){invoicePermissionRetry=value;break;}}}catch{/* Billing remains independent of delivery recovery. */}
  }
  async function readInvoicePermission(customerId:string|null){
    if(!functions)throw Error('Invoice permission unavailable.');const r=await httpsCallable(functions,'manageWhatsAppInvoiceDelivery')({action:'permissionStatus',input:{customerId}});return r.data;
  }
  async function recordInvoicePermission(attempt:InvoicePermissionAttempt){
    const uid=auth?.currentUser?.uid;if(!uid||!functions)return ' Invoice delivery permission was not recorded; billing is unchanged.';
    const key=invoicePermissionStorageKey(uid,attempt.saleId);
    try{localStorage.setItem(key,JSON.stringify(attempt));}catch{/* Exact attempt retained in memory for this screen. */}
    invoicePermissionRetry=attempt;invoicePermissionRetryBusy=true;
    try{const {scope,...input}=attempt;const r=await httpsCallable(functions,'manageWhatsAppInvoiceDelivery')({action:scope==='single'?'recordInPersonInvoiceOnce':'recordInPersonPermission',input});if((r.data as {recorded?:boolean})?.recorded!==true)throw Error('Permission not confirmed.');try{localStorage.removeItem(key);}catch{}invoicePermissionRetry=null;refreshInvoicePermissionRecovery();return '';}
    catch(e){const code=String((e as {code?:unknown}|null)?.code??'');if(['functions/invalid-argument','functions/failed-precondition','functions/permission-denied'].includes(code)){try{localStorage.removeItem(key);}catch{}invoicePermissionRetry=null;refreshInvoicePermissionRecovery();return ' Sale recorded. WhatsApp invoice permission needs review: '+(e instanceof Error?e.message:'permission not recorded')+'. Do not bill again.';}return ' Sale recorded. WhatsApp invoice permission is not confirmed. Retry permission only, not the bill.';}
    finally{invoicePermissionRetryBusy=false;}
  }
  async function retryInvoicePermission(){if(!invoicePermissionRetry||invoicePermissionRetryBusy)return;invoicePermissionNotice=await recordInvoicePermission(invoicePermissionRetry);}
  let paymentConfirmed = $state(false);
  let authorized = $state(false);
  let pendingReceipt = $state(false);
  let checkingReceipt = $state(false);
  const storeCashProduction = import.meta.env.PROD && app?.options.projectId === 'wellwithosnew';
  const storeCashDemo = import.meta.env.DEV && import.meta.env.MODE === 'atomic-pos-store-cash-demo' && import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true' && ['localhost','127.0.0.1'].includes(location.hostname) && app?.options.projectId?.startsWith('demo-');
  const storeCashUi = storeCashProduction || storeCashDemo;
  let currentRole = $state('');
  let isTelecaller = $state(false);
  let error = $state('');
  let notice = $state('');
  let lastInvoice = $state('');
  let saleConfirmation=$state('');
  let saleConfirmationTimer:ReturnType<typeof setTimeout>|undefined;
  function clearSaleConfirmation(){
    if(saleConfirmationTimer!==undefined)clearTimeout(saleConfirmationTimer);
    saleConfirmationTimer=undefined;saleConfirmation='';
  }
  function showSaleConfirmation(invoiceNo:string){
    clearSaleConfirmation();saleConfirmation=invoiceNo;
    saleConfirmationTimer=setTimeout(clearSaleConfirmation,4500);
  }

  let invoicePrefixes = $state({ store: 'INV-', b2b: 'B2B-', online: 'ONL-', exhibition: 'EX-' });
  let nextInvoicePreview = $state('');
  let invoicePreviewLoading = $state(false);
  let invoicePreviewError = $state('');
  let connectivityState = $state<ConnectivityState>('connecting');
  let offlineOrders = $state<OfflineQueuedOrder[]>([]);
  let offlineQueueSaving = $state(false);
  let offlineQueueError = $state('');
  let offlineSyncQueueId = '';
  let offlineQueuedByUid = '';
  let offlineQueuedByName = '';
  let offlineSyncRunnerActive = $state(false);
  const pendingOfflineOrders = $derived(offlineOrders.filter(order => order.status !== 'synced'));
  let connectivityMonitor: ReturnType<typeof createConnectivityMonitor> | null = null;
  let offlineSyncRetryInterval: ReturnType<typeof setInterval> | null = null;
  function startConnectivityMonitor() {
    if (!db || connectivityMonitor) return;
    connectivityMonitor = createConnectivityMonitor({
      probe: async () => { await getDocFromServer(doc(db!, 'businessSettings', 'invoice')); },
      onStateChange: (state) => { connectivityState = state; if (state === 'online') { void refreshOfflineOrderQueue(); void syncQueuedOfflineOrders(); } },
      intervalMs: 8_000,
      timeoutMs: 3_500,
      recoverySuccesses: 2
    });
    connectivityMonitor.start();
    if (!offlineSyncRetryInterval) {
      offlineSyncRetryInterval = setInterval(() => {
        if (connectivityState === 'online' && pendingOfflineOrders.some(order => order.status === 'pending' || order.status === 'syncing')) {
          void syncQueuedOfflineOrders();
        }
      }, 15_000);
    }
  }
  type ActiveExhibition = { id?: string; stockScopeVersion?:number; name: string; venue: string; city: string; state: string; pincode: string; startDate: string; endDate: string };
  function sameLegacyExhibition(event: Record<string, unknown>, legacy: Record<string, unknown> | null): boolean {
    if(!legacy||!String(legacy.name??'').trim())return false;
    if(event.stockScopeVersion!==1)return String(event.eventName??'').trim().toLowerCase()===String(legacy.name??'').trim().toLowerCase()&&event.startDate===legacy.startDate&&event.endDate===legacy.endDate;
    return sameExhibitionLocation({eventName:String(event.eventName??''),venue:String(event.venue??''),city:String(event.city??''),state:String(event.state??'Karnataka'),startDate:String(event.startDate??''),endDate:String(event.endDate??'')},{eventName:String(legacy.name??''),venue:String(legacy.venue??''),city:String(legacy.city??''),state:String(legacy.state??'Karnataka'),startDate:String(legacy.startDate??''),endDate:String(legacy.endDate??'')});
  }
  let activeExhibition = $state<ActiveExhibition | null>(null);
  let eventOptions=$state<ActiveExhibition[]>([]),hasScopedEvents=$state(false),resumedExhibitionHeldId=$state(''),eventDrawerId=$state(''),eventDrawerReady=$state(false);
  let exhibitionSelectionError = $state('');
  const canonicalExpo=(v:any):any=>Array.isArray(v)?v.map(canonicalExpo):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonicalExpo(v[k])])):v;
  const sameExpoIntent=(a:unknown,b:unknown)=>JSON.stringify(canonicalExpo(a))===JSON.stringify(canonicalExpo(b));
  type ExpoAttempt={attemptId:string;uid:string;eventId:string;drawerId:string;requestId:string;fingerprint:string;status:'prepared'|'committed'|'cancelled';intent:Record<string,any>;invoiceNo?:string;stockAllocationRequiredVersion?:number;stockReviewRequired?:boolean;createdAt?:unknown};
  let expoAttempt=$state<ExpoAttempt|null>(null),expoRecovering=$state(false),expoRecoveryError=$state(''),expoMarkerEventId=$state(''),expoWorkingUid=$state('');
  const expoPending=()=>expoAttempt?.status==='prepared'||!!expoMarkerEventId;
  const expoPaymentKey=(uid:string)=>'wellwith-exhibition-payment-attempt-v1:'+uid;
  const expoWorkingKey=(uid:string)=>'wellwith-exhibition-working-bill-v1:'+uid;
  async function expoIntentDigest(v:unknown){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(canonicalExpo(v))));return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('');}
  function expoIntent(){
    return {eventId:activeExhibition?.id??'',drawerId:eventDrawerId,heldBillId:resumedExhibitionHeldId,requestedSaleDate:selectedSaleDate,amountPaise:Math.round(subtotal*100),paymentMode,paymentConfirmed,
      bill:{customerName:customerName.trim(),customerMobile:customerMobile.trim(),alternateMobile:customerAlternateMobile.trim(),customerId:selectedCustomerId||'',walkInSale,saleDateReason:saleDateReason.trim(),creditDueDate,
        cart:cart.map(row=>({productId:row.product.id,qty:row.qty,masterPrice:row.masterPrice,unitPrice:row.unitPrice,isFree:row.isFree===true,saleUnit:row.saleUnit})),
        card:{provider:cardTerminalProvider,transaction:cardTerminalTxnRef,rrn:cardTerminalRrn,approval:cardTerminalApprovalCode,last4:cardTerminalLast4},splitTenders:splitTenders.map(t=>({method:t.method,amount:Number(t.amount),reference:t.reference??''}))}};
  }
  function restoreExpoBill(v:Record<string,any>){
        const event=eventOptions.find(e=>e.id===v.eventId);if(!event)throw Error('Your original exhibition is not currently assigned. Ask management to reconcile it.');
        const b=v.bill;
        const restored:CartLine[]=b.cart.map((l:any)=>{const product=products.find(p=>p.id===l.productId);if(!product)throw Error('An original bill product changed. Ask management to reconcile payment.');return {...l,product};});
        resetBillChoices();activeExhibition=event;channel='exhibition';channelChosen=true;cart=restored;customerName=b.customerName;customerMobile=b.customerMobile;customerAlternateMobile=b.alternateMobile;selectedCustomerId=b.customerId;walkInSale=b.walkInSale;selectedSaleDate=v.requestedSaleDate;saleDateReason=b.saleDateReason;creditDueDate=b.creditDueDate;paymentMode=v.paymentMode;paymentConfirmed=v.paymentConfirmed;splitTenders=b.splitTenders;cardTerminalProvider=b.card.provider;cardTerminalTxnRef=b.card.transaction;cardTerminalRrn=b.card.rrn;cardTerminalApprovalCode=b.card.approval;cardTerminalLast4=b.card.last4;resumedExhibitionHeldId=v.heldBillId??'';checkoutOpen=window.innerWidth>=768;mobileCartOpen=window.innerWidth<768;exhibitionSelectionError='';notice='Original bill restored. Do not collect payment again; complete this same payment record.';
  }
  async function recoverExhibitionAttempt(restore=false){
    if(!functions||!auth?.currentUser||expoRecovering||!hasScopedEvents)return;
    const uid=auth.currentUser.uid,epoch=actorEpoch;expoRecovering=true;expoRecoveryError='';
    try{
      const localKey=expoPaymentKey(uid),local=localStorage.getItem(localKey),marker=local?JSON.parse(local):null;const requestId=marker?.requestId;expoMarkerEventId=marker?.eventId??'';
      let status=(await httpsCallable<{action:'status';requestId?:string},{status:'none'}|ExpoAttempt>(functions,'manageExhibitionPosAttempt')({action:'status'})).data;
      if(status.status==='none'&&requestId)status=(await httpsCallable<{action:'status';requestId?:string},{status:'none'}|ExpoAttempt>(functions,'manageExhibitionPosAttempt')({action:'status',requestId})).data;
      if(!sameActor(uid,epoch))return;
      if(status.status==='none'){expoAttempt=null;if(requestId){expoRecoveryError='The previous request was not recorded. Retry the original bill only after checking the payment; do not collect again.';if(restore){const raw=sessionStorage.getItem(expoWorkingKey(uid));if(!raw)throw Error('Original local bill unavailable. Review payment with management before retrying.');const saved=JSON.parse(raw);if(saved.uid!==uid||await expoIntentDigest(saved.intent)!==marker.fingerprint)throw Error('Original bill differs from the pending payment.');restoreExpoBill(saved.intent);}}return;}if(status.status==='cancelled'){expoAttempt=null;expoMarkerEventId='';localStorage.removeItem(localKey);return;}
      if(status.uid!==uid||!status.attemptId||!status.eventId||!status.fingerprint)throw Error('Original exhibition receipt not confirmed.');
      expoAttempt=status;
      if(status.status==='committed'){
        const receipt=(await httpsCallable<{action:'acknowledge';attemptId:string},{status:string;invoiceNo:string}>(functions,'manageExhibitionPosAttempt')({action:'acknowledge',attemptId:status.attemptId})).data;
        if(!sameActor(uid,epoch))return;if(receipt.status!=='committed'||!receipt.invoiceNo)throw Error('Original invoice not confirmed.');
        if(cart.length&&channel==='exhibition'&&activeExhibition?.id===status.eventId){cart=[];clearCustomer();resetBillChoices();}
        expoAttempt=null;expoMarkerEventId='';localStorage.removeItem(localKey);sessionStorage.removeItem(expoWorkingKey(uid));lastInvoice=receipt.invoiceNo;notice='Original exhibition invoice '+receipt.invoiceNo+' already recorded. Do not collect payment again.';sessionStorage.removeItem('wellwith-exhibition-held-claim-v1:'+uid);resumedExhibitionHeldId='';
      }else if(restore){
        restoreExpoBill(status.intent);
      }else expoRecoveryError='A previous exhibition bill is awaiting confirmation. Recover this original bill before a new sale.';
    }catch(e){if(sameActor(uid,epoch))expoRecoveryError=e instanceof Error?e.message:'Unable to verify exhibition receipt. Do not collect payment again.';}
    finally{if(sameActor(uid,epoch))expoRecovering=false;}
  }
  async function prepareExpoAttempt(uid:string,epoch:number):Promise<ExpoAttempt>{
    if(!functions||!sameActor(uid,epoch))throw Error('Checkout session changed.');
    const v=expoIntent(),key=expoPaymentKey(uid),fingerprint=await expoIntentDigest(v);
    let requestId=expoAttempt?.requestId;
    if(!requestId){const raw=localStorage.getItem(key);if(raw){const saved=JSON.parse(raw);if(saved.uid!==uid||saved.eventId!==v.eventId||saved.fingerprint!==fingerprint)throw Error('Previous exhibition payment requires recovery.');requestId=saved.requestId;}else{requestId=crypto.randomUUID();sessionStorage.setItem(expoWorkingKey(uid),JSON.stringify({uid,intent:v}));localStorage.setItem(key,JSON.stringify({uid,requestId,eventId:v.eventId,fingerprint}));}}
    if(typeof requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(requestId))throw Error('Original payment request ID requires review.');expoMarkerEventId=v.eventId;
    const r=(await httpsCallable<{action:'prepare';requestId:string;intent:Record<string,any>},ExpoAttempt>(functions,'manageExhibitionPosAttempt')({action:'prepare',requestId,intent:v})).data;
    if(!sameActor(uid,epoch)||r.uid!==uid||r.eventId!==v.eventId||r.drawerId!==v.drawerId||r.requestId!==requestId||!sameExpoIntent(r.intent,v)||!r.attemptId||!r.fingerprint)throw Error('Original exhibition payment attempt could not be verified.');
    expoAttempt=r;return r;
  }

  function restoreWorkingExpo(uid:string){
    if(expoWorkingUid===uid)return;expoWorkingUid=uid;
    try{const raw=sessionStorage.getItem(expoWorkingKey(uid));if(!raw||cart.length||localStorage.getItem(expoPaymentKey(uid)))return;const saved=JSON.parse(raw);if(saved.uid!==uid||!saved.intent?.bill?.cart?.length)return;restoreExpoBill(saved.intent);notice='Unfinished exhibition bill restored at the original event.';}catch(e){expoRecoveryError=e instanceof Error?e.message:'Unfinished bill requires review.';}
  }
  $effect(()=>{
    const uid=auth?.currentUser?.uid??'';
    if(!uid||expoWorkingUid!==uid||loading||!authorized||expoPending()||saving||offlineSyncRunnerActive)return;
    try{if(scopeExhibition()&&cart.length)sessionStorage.setItem(expoWorkingKey(uid),JSON.stringify({uid,intent:expoIntent()}));else if(!resumedExhibitionHeldId)sessionStorage.removeItem(expoWorkingKey(uid));}catch{expoRecoveryError='Browser recovery storage unavailable. Keep the same bill open.';}
  });
  const scopeExhibition=()=>channel==='exhibition'&&activeExhibition?.stockScopeVersion===1;
  function selectExhibition(id:string){
    if(!authorized||saving||loading||cart.length||resumedExhibitionHeldId||expoPending()||editingExistingInvoice||heldPending()||resumingHeldBillId||offlineSyncRunnerActive)return;
    const event=eventOptions.find(e=>e.id===id);
    if(!event){exhibitionSelectionError='Select an authorized exhibition.';return;}
    activeExhibition=event;eventDrawerId='';eventDrawerReady=false;exhibitionSelectionError='';paymentConfirmed=false;
  }
  let editingExistingInvoice = $state(false);
  let invoiceEditSale = $state<Record<string, any> | null>(null);
  let invoiceEditExhibition = $state<ActiveExhibition | null>(null);
  let invoiceEditCustomerAddress = $state('');
  let invoiceEditCustomerState = $state('');
  let invoiceEditCustomerStateCode = $state('');
  let invoiceEditCustomerGstin = $state('');
  let invoiceEditReason = $state('');
  let invoiceEditSaving = $state(false);
  let invoiceEditError = $state('');

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const earliestBackdate = (() => { const date = new Date(`${today}T00:00:00Z`); date.setUTCDate(date.getUTCDate() - 30); return date.toISOString().slice(0, 10); })();
  const exhibitionSaleDateEnd = (() => { const date = new Date(`${today}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + 1); return date.toISOString().slice(0, 10); })();
  let selectedSaleDate = $state(today);
  let saleDateReason = $state('');
  function selectSaleDateOffset(daysAgo: number) {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - daysAgo);
    selectedSaleDate = date.toISOString().slice(0, 10);
  }
  const INDIA_STATE_CODES: Record<string, string> = {
    'andhra pradesh': '37', 'arunachal pradesh': '12', 'assam': '18', 'bihar': '10',
    'chhattisgarh': '22', 'goa': '30', 'gujarat': '24', 'haryana': '06',
    'himachal pradesh': '02', 'jharkhand': '20', 'karnataka': '29', 'kerala': '32',
    'madhya pradesh': '23', 'maharashtra': '27', 'manipur': '14', 'meghalaya': '17',
    'mizoram': '15', 'nagaland': '13', 'odisha': '21', 'punjab': '03',
    'rajasthan': '08', 'sikkim': '11', 'tamil nadu': '33', 'telangana': '36',
    'tripura': '16', 'uttar pradesh': '09', 'uttarakhand': '05', 'west bengal': '19',
    'andaman and nicobar islands': '35', 'chandigarh': '04',
    'dadra and nagar haveli and daman and diu': '26', 'delhi': '07',
    'jammu and kashmir': '01', 'ladakh': '38', 'lakshadweep': '31', 'puducherry': '34'
  };
  const resolveStateCode = (state: string, fallback = '') => INDIA_STATE_CODES[state.trim().toLowerCase()] ?? fallback;
  const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
  const priceFor = (p: Product) => channel === 'b2b' ? p.b2bPrice : channel === 'online' ? p.onlinePrice : p.retailPrice;
  const productCategories = $derived(['All', ...new Set(products.map(p => p.category).filter(Boolean).sort((a,b) => a.localeCompare(b)))]);
  const filteredProducts = $derived(products.filter(p => (!queryText.trim() || `${p.name} ${p.sku} ${p.barcode} ${p.category} ${p.subcategory}`.toLowerCase().includes(queryText.trim().toLowerCase())) && (productCategory === 'All' || p.category === productCategory)));
  const subtotal = $derived(cart.reduce((sum, row) => sum + row.qty * row.unitPrice, 0));
  const includedGst = $derived(cart.reduce((sum, row) => {
    const gross = row.qty * row.unitPrice;
    const rate = Math.max(0, Number(row.product.gstRate) || 0);
    return sum + (rate > 0 ? Math.round((gross - gross / (1 + rate / 100)) * 100) / 100 : 0);
  }, 0));
  const cartUnits = $derived(cart.reduce((sum, row) => sum + row.qty, 0));
  const selectedCustomer = $derived(customers.find(c => c.id === selectedCustomerId) ?? null);
  // Resolve a typed mobile number directly against active Customer Master records,
  // even when the cashier does not use the separate customer search field.
  const matchingMobileCustomer = $derived.by(() => {
    const normalized = normalizeIndianMobile(customerMobile);
    if (selectedCustomerId || selectedCrmLeadId || normalized.length !== 10) return null;
    return customers.find(c => c.status === 'active' && normalizeIndianMobile(c.mobile) === normalized) ?? null;
  });
  // Customer Master is the canonical identity for repeat purchases. Never hide an
  // existing customer merely because an open CRM lead is linked to that customer.
  const matchingCustomers = $derived(customers.filter(c => c.status === 'active' && customerSearch.trim() && `${c.name} ${c.mobile} ${c.gstin}`.toLowerCase().includes(customerSearch.trim().toLowerCase())).slice(0, 7));
  // Show only unlinked CRM leads separately; linked leads must not obscure or duplicate
  // the canonical Customer Master result used for reorder billing.
  const matchingCrmLeads = $derived(crmLeads.filter(l => customerSearch.trim() && !customers.some(c => c.id === l.customerId) && `${l.name} ${l.mobile} ${l.leadNo}`.toLowerCase().includes(customerSearch.trim().toLowerCase())).slice(0,7));
  const invoicePrefix = $derived(channel === 'store' ? invoicePrefixes.store : channel === 'b2b' ? invoicePrefixes.b2b : channel === 'exhibition' ? invoicePrefixes.exhibition : invoicePrefixes.online);
  function currentInvoiceFinancialYear() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const year = Number(values.year), month = Number(values.month);
    return month >= 4 ? `${year}-${String(year + 1).slice(-2)}` : `${year - 1}-${String(year).slice(-2)}`;
  }
  async function refreshNextInvoicePreview() {
    const epoch=++previewEpoch;
    if (!db || !channelChosen) {nextInvoicePreview='';invoicePreviewError='';invoicePreviewLoading=false;return;}
    const selectedChannel = channel;
    const financialYear = currentInvoiceFinancialYear();
    const sequenceId = `${selectedChannel}_${financialYear.replace('-', '_')}`;
    invoicePreviewLoading = true;
    invoicePreviewError = '';
    nextInvoicePreview = '';
    try {
      const sequenceSnap = await getDoc(doc(db, 'invoiceSequences', sequenceId));
      if(epoch!==previewEpoch||!channelChosen||selectedChannel!==channel)return;
      const lastNumber = sequenceSnap.exists() ? Number(sequenceSnap.data().lastNumber ?? 0) : 0;
      if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) throw new Error('Invoice sequence is invalid. Ask Super Admin to review it.');
      const prefix = selectedChannel === 'store' ? invoicePrefixes.store : selectedChannel === 'b2b' ? invoicePrefixes.b2b : selectedChannel === 'exhibition' ? invoicePrefixes.exhibition : invoicePrefixes.online;
      nextInvoicePreview = `${prefix}${financialYear}/${String(lastNumber + 1).padStart(6, '0')}`;
    } catch (e) {
      if(epoch!==previewEpoch||!channelChosen||selectedChannel!==channel)return;
      invoicePreviewError = e instanceof Error ? e.message : 'Unable to load the next invoice number.';
      nextInvoicePreview = '';
    } finally {
      if(epoch===previewEpoch&&selectedChannel===channel)invoicePreviewLoading=false;
    }
  }

  async function refreshOfflineOrderQueue() {
    try {
      offlineOrders = await getOfflineOrderQueue();
    } catch (queueError) {
      offlineQueueError = queueError instanceof Error ? queueError.message : 'Unable to read the offline order queue.';
    }
  }

  async function queueCurrentOrder() {
    if(expoPending()){offlineQueueError='Recover your original exhibition payment first.';return;}
    if (offlineQueueSaving || !auth?.currentUser || !authorized || heldPending()) return;
    if(channel==='exhibition'){offlineQueueError='Exhibition billing requires a connection. Keep this bill and reconnect before confirming payment.';return;}
    if(!channelChosen||!paymentChosen){offlineQueueError='Choose the sales channel and payment method first.';return;}
    if (hasPendingStoreCash()) { offlineQueueError = 'Reconcile the previous POS receipt before saving another order to the queue.'; return; }
    if (editingExistingInvoice || appliedCrmLeadId) {
      offlineQueueError = 'Invoice corrections and CRM-attributed bills must be completed online.';
      return;
    }
    if (!cart.length) {
      offlineQueueError = 'Add at least one product before queueing this order.';
      return;
    }
    if (cart.some(row => row.qty <= 0 || !Number.isFinite(row.qty) || row.unitPrice < 0 || !Number.isFinite(row.unitPrice) || (row.unitPrice === 0 && row.isFree !== true))) {
      offlineQueueError = 'Check product quantities and prices before queueing.';
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedSaleDate) || selectedSaleDate < earliestBackdate || selectedSaleDate > today) {
      offlineQueueError = 'Select a valid sale date before queueing.';
      return;
    }
    if (customerMobile.trim() && !/^[0-9+\-\s]{8,15}$/.test(customerMobile.trim())) {
      offlineQueueError = 'Enter a valid customer mobile number or leave it blank.';
      return;
    }
    if (paymentMode === 'Credit' && (!creditDueDate || creditDueDate < today)) {
      offlineQueueError = 'Select a valid credit due date.';
      return;
    }
    if (channel === 'online' && (!customerName.trim() || !customerMobile.trim() || !shippingAddress.trim() || !shippingCity.trim() || !shippingState.trim() || !/^\d{6}$/.test(shippingPincode) || !resolveStateCode(shippingState))) {
      offlineQueueError = 'Complete and validate the online recipient and delivery address before queueing.';
      return;
    }
    if (paymentMode !== 'Cash' && paymentMode !== 'Credit' && paymentMode.toLowerCase() !== 'cod') {
      offlineQueueError = 'For offline queueing, use Cash, Credit or COD. Verify UPI, card and bank payments online before recording them.';
      return;
    }
    if (paymentMode === 'Credit' && !selectedCustomerId) {
      offlineQueueError = 'Credit orders must be linked to a saved customer before queueing.';
      return;
    }
    offlineQueueSaving = true;
    offlineQueueError = '';
    try {
      const payload = {
        version: 1,
        saleDate: selectedSaleDate,
        channel,
        cart: cart.map(row => ({
          product: { ...row.product, purchaseCost: Number(row.product.purchaseCost ?? 0) },
          qty: row.qty,
          masterPrice: row.masterPrice,
          unitPrice: row.unitPrice,
          isFree: row.isFree === true,
          saleUnit: row.saleUnit
        })),
        customer: {
          name: customerName.trim(),
          mobile: customerMobile.trim(),
          alternateMobile: customerAlternateMobile.trim(),
          customerId: selectedCustomerId,
          walkInSale
        },
        shipping: {
          address: shippingAddress.trim(),
          city: shippingCity.trim(),
          state: shippingState.trim(),
          pincode: shippingPincode.trim(),
          postOffice: shippingPostOffice.trim()
        },
        payment: {
          mode: paymentMode,
          creditDueDate,
          cashAttestedOffline: paymentMode === 'Cash'
        },
        saleDateReason: saleDateReason.trim(),
        exhibition: null,
        queuedByName: auth.currentUser.displayName || ''
      };
      await enqueueOfflineOrder({ createdByUid: auth.currentUser.uid, channel, payload });
      await refreshOfflineOrderQueue();
      cart = [];
      clearCustomer();
      checkoutOpen = false;
      mobileCartOpen = false;
      resetBillChoices();
      notice = 'Order saved to this device’s queue. It is not an invoice yet; stock and invoice number are confirmed only after server sync.';
    } catch (queueError) {
      offlineQueueError = queueError instanceof Error ? queueError.message : 'Unable to save this order offline. Your current bill has been kept.';
    } finally {
      offlineQueueSaving = false;
    }
  }

  async function syncQueuedOfflineOrders() {
    const syncingUid = auth?.currentUser?.uid, syncEpoch=actorEpoch;
    if (offlineSyncRunnerActive || connectivityState !== 'online' || !authorized || !syncingUid || !db || saving || editingExistingInvoice || hasPendingStoreCash() || heldPending()) return;
    offlineSyncRunnerActive = true;
    try {
      const queue = await getOfflineOrderQueue();
      for (const order of queue) {
        if (!sameActor(syncingUid,syncEpoch)||connectivityState !== 'online' || !navigator.onLine) break;
        if (order.status === 'synced' || order.status === 'blocked') continue;
        // Any currently authenticated, authorized staff member may sync the local queue.
        // Keep the original queue creator as audit metadata; Firestore records the
        // current staff member as the actor who actually commits the sale.
        const payload = order.payload as any;
        const previous: Record<string, any> = {
          channel, channelChosen, cart, customerName, customerMobile, customerAlternateMobile, selectedCustomerId,
          selectedCrmLeadId, appliedCrmLeadId, appliedCrmLeadNo, appliedCrmAssignedToUid, appliedCrmAssignedToName, customerSearch,
          appliedCrmCampaignId, appliedCrmCampaignCode, appliedCrmCampaignName,
          walkInSale, shippingAddress, shippingCity, shippingState, shippingPincode, shippingPostOffice,
          paymentMode, creditDueDate, activeExhibition, exhibitionSelectionError, selectedSaleDate, paymentConfirmed,
          checkoutOpen, mobileCartOpen, lastInvoice, error, notice, saving, saleDateReason,
          cardTerminalTxnRef, cardTerminalRrn, cardTerminalApprovalCode, cardTerminalLast4, splitTenders
        };
        try {
          offlineSyncQueueId = order.id;
          offlineQueuedByUid = order.createdByUid;
          offlineQueuedByName = String(payload.queuedByName ?? '');
          saving = true;
          await updateOfflineOrder(order.id, { status: 'syncing', attempts: order.attempts + 1, lastError: '' });
          if(!sameActor(syncingUid,syncEpoch))throw Error('Staff account changed. Retry the same queued order.');
          selectedCrmLeadId = '';
          appliedCrmLeadId = '';
          appliedCrmLeadNo = '';
          appliedCrmAssignedToUid = '';
          appliedCrmAssignedToName = '';
          appliedCrmCampaignId = '';
          appliedCrmCampaignCode = '';
          appliedCrmCampaignName = '';
          channel = order.channel;channelChosen=['store','online','b2b','exhibition'].includes(channel);
          cart = Array.isArray(payload.cart) ? payload.cart.map((row: any) => ({
            product: row.product,
            qty: Number(row.qty),
            masterPrice: Number(row.masterPrice),
            unitPrice: Number(row.unitPrice),
            isFree: row.isFree === true,
            saleUnit: row.saleUnit === 'piece' ? 'piece' : 'pack'
          })) : [];
          customerName = String(payload.customer?.name ?? '');
          customerMobile = String(payload.customer?.mobile ?? '');
          customerAlternateMobile = String(payload.customer?.alternateMobile ?? '');
          selectedCustomerId = String(payload.customer?.customerId ?? '');
          walkInSale = payload.customer?.walkInSale === true;
          shippingAddress = String(payload.shipping?.address ?? '');
          shippingCity = String(payload.shipping?.city ?? '');
          shippingState = String(payload.shipping?.state ?? '');
          shippingPincode = String(payload.shipping?.pincode ?? '');
          shippingPostOffice = String(payload.shipping?.postOffice ?? '');
          paymentMode = String(payload.payment?.mode ?? '');
          creditDueDate = String(payload.payment?.creditDueDate ?? creditDueDate);
          activeExhibition = payload.exhibition ?? null;
          exhibitionSelectionError = '';
          selectedSaleDate = String(payload.saleDate ?? today);
          saleDateReason = String(payload.saleDateReason ?? '');
          paymentConfirmed = paymentMode === 'Cash';
          checkoutOpen = false;
          mobileCartOpen = false;
          lastInvoice = '';
          error = '';
          notice = '';
          await completeSale();
          if(!sameActor(syncingUid,syncEpoch))throw Error('Staff account changed. Verify the queued receipt before retrying.');
          if (error) throw new Error(error);
          if (!lastInvoice) throw new Error('Firestore did not confirm an invoice number for this queued order.');
          await updateOfflineOrder(order.id, {
            status: 'synced',
            serverSaleId: getOfflineSaleDocumentId(order.id),
            invoiceNo: lastInvoice,
            lastError: ''
          });
        } catch (syncError) {
          const message = syncError instanceof Error ? syncError.message : 'Unknown synchronization error.';
          const permanent = /only .* saleable units remain|not authorized|permission-denied|insufficient permissions|inactive staff|no active exhibition|event is closed|invalid product/i.test(message);
          await updateOfflineOrder(order.id, { status: permanent ? 'blocked' : 'pending', lastError: message });
          // Preserve FIFO order; do not process later sales around a conflict.
          break;
        } finally {
          offlineSyncQueueId = '';
          offlineQueuedByUid = '';
          offlineQueuedByName = '';
          if(sameActor(syncingUid,syncEpoch)){
          channel = previous.channel;channelChosen=previous.channelChosen;
          cart = previous.cart;
          selectedCrmLeadId = previous.selectedCrmLeadId;
          customerSearch = previous.customerSearch;
          appliedCrmLeadId = previous.appliedCrmLeadId;
          appliedCrmLeadNo = previous.appliedCrmLeadNo;
          appliedCrmAssignedToUid = previous.appliedCrmAssignedToUid;
          appliedCrmAssignedToName = previous.appliedCrmAssignedToName;
          appliedCrmCampaignId = previous.appliedCrmCampaignId;
          appliedCrmCampaignCode = previous.appliedCrmCampaignCode;
          appliedCrmCampaignName = previous.appliedCrmCampaignName;
          customerName = previous.customerName;
          customerMobile = previous.customerMobile;
          customerAlternateMobile = previous.customerAlternateMobile;
          selectedCustomerId = previous.selectedCustomerId;
          walkInSale = previous.walkInSale;
          shippingAddress = previous.shippingAddress;
          shippingCity = previous.shippingCity;
          shippingState = previous.shippingState;
          shippingPincode = previous.shippingPincode;
          shippingPostOffice = previous.shippingPostOffice;
          paymentMode = previous.paymentMode;
          creditDueDate = previous.creditDueDate;
          activeExhibition = previous.activeExhibition;
          exhibitionSelectionError = previous.exhibitionSelectionError;
          selectedSaleDate = previous.selectedSaleDate;
          paymentConfirmed = previous.paymentConfirmed;
          checkoutOpen = previous.checkoutOpen;
          mobileCartOpen = previous.mobileCartOpen;
          lastInvoice = previous.lastInvoice;
          error = previous.error;
          notice = previous.notice;
          saving = previous.saving;
          saleDateReason = previous.saleDateReason;
          cardTerminalTxnRef = previous.cardTerminalTxnRef;
          cardTerminalRrn = previous.cardTerminalRrn;
          cardTerminalApprovalCode = previous.cardTerminalApprovalCode;
          cardTerminalLast4 = previous.cardTerminalLast4;
          splitTenders = previous.splitTenders;
          void refreshNextInvoicePreview();
          await refreshOfflineOrderQueue();
          }else{saving=false;}
        }
      }
    } catch (syncError) {
      offlineQueueError = syncError instanceof Error ? syncError.message : 'Unable to process the offline order queue.';
    } finally {
      offlineSyncRunnerActive = false;
    }
  }

  const channelPaymentMethods = $derived(channel === 'online' ? [...paymentMethods.filter(m => m.toLowerCase() !== 'cod'), 'COD'] : paymentMethods.filter(m => m.toLowerCase() !== 'cod'));

  const paymentChosen=$derived(!!paymentMode&&(paymentMode==='Split'||channelPaymentMethods.includes(paymentMode)||(!!offlineSyncQueueId&&channel==='online'&&paymentMode.toLowerCase()==='cod')));
  const paymentIsUnpaid = $derived(paymentMode === 'Credit' || paymentMode.toLowerCase() === 'cod');
  const splitPaidTotal = $derived(Math.round(splitTenders.reduce((sum, tender) => sum + (Number(tender.amount) || 0), 0) * 100) / 100);
  const splitHasValidRows = $derived(splitTenders.length >= 2 && splitTenders.every(t => Number.isFinite(Number(t.amount)) && Number(t.amount) > 0));
  const splitIsBalanced = $derived(splitHasValidRows && Math.round(splitPaidTotal * 100) === Math.round(subtotal * 100));
  function setSplitPayment(enabled: boolean) {
    if(!channelChosen||expoPending())return;
    paymentMode = enabled ? 'Split' : '';
    splitTenders = [{ method: 'Cash', amount: enabled ? Math.round(subtotal * 100) / 100 : 0, reference: '' }, { method: 'UPI', amount: 0, reference: '' }];
    paymentConfirmed = false;
    cardTerminalTxnRef = ''; cardTerminalRrn = ''; cardTerminalApprovalCode = ''; cardTerminalLast4 = '';
  }
  function updateSplitTender(index: number, patch: Partial<SplitTender>) {
    if(expoPending())return;
    splitTenders = splitTenders.map((tender, i) => i === index ? { ...tender, ...patch } : tender);
    paymentConfirmed = false;
  }
  function addSplitTender() {
    if(expoPending())return;
    if (splitTenders.length >= 4) return;
    splitTenders = [...splitTenders, { method: 'UPI', amount: 0, reference: '' }];
  }
  function removeSplitTender(index: number) {
    if(expoPending())return;
    if (splitTenders.length <= 2) return;
    splitTenders = splitTenders.filter((_, i) => i !== index);
    paymentConfirmed = false;
  }
  const invoiceEditPaid = $derived(editingExistingInvoice && invoiceEditSale ? (
    Number(invoiceEditSale.paidAmount ?? 0) > 0
    || ['paid', 'partial', 'partially_paid'].includes(String(invoiceEditSale.paymentStatus ?? '').toLowerCase())
    || !['credit', 'cod'].includes(String(invoiceEditSale.paymentMode ?? '').toLowerCase())
  ) : false);
  async function openCheckout() {
    if(!channelChosen){error='Choose sales channel first.';return;}
    if(!editingExistingInvoice&&!paymentChosen){error='Choose payment method first.';return;}
    if (!cart.length) { error = 'Add at least one product to the bill.'; return; }
    error = '';
    if(!await refreshExhibitionCartStock())return;
    if(!expoPending()){paymentConfirmed = false; saleDateReason = '';}
    mobileCartOpen = false;
    invoiceConsentChoice=null;checkoutOpen = true;
  }
  function closeCheckout() {
    if (saving || invoiceEditSaving) return;
    checkoutOpen = false;
    invoiceConsentChoice=null;if(!expoPending())paymentConfirmed = false;
  }
  function changePaymentMode(next: string) {
    if(expoPending())return;
    if(!editingExistingInvoice&&(!channelChosen||!channelPaymentMethods.includes(next)))return;
    paymentMode = next;
    paymentConfirmed = false;
    if (next.toLowerCase() !== 'card') { cardTerminalTxnRef = ''; cardTerminalRrn = ''; cardTerminalApprovalCode = ''; cardTerminalLast4 = ''; }
  }
  function changeGstRate(productId: string, rawValue: string) {
    if (editingExistingInvoice && Number(invoiceEditSale?.paidAmount ?? (['credit', 'cod'].includes(String(invoiceEditSale?.paymentMode ?? '').toLowerCase()) ? 0 : invoiceEditSale?.total ?? 0)) > 0) { invoiceEditError = 'GST changes are locked on invoices with recorded payment.'; return; }
    const rate = Number(rawValue);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) { invoiceEditError = 'Enter a GST rate between 0 and 100.'; return; }
    cart = cart.map(row => row.product.id === productId ? { ...row, product: { ...row.product, gstRate: rate } } : row);
  }
  function changeSaleUnit(productId: string, nextUnit: 'pack' | 'piece') {
    if(!channelChosen){error='Choose sales channel first.';return;}
    if (editingExistingInvoice && Number(invoiceEditSale?.paidAmount ?? (['credit', 'cod'].includes(String(invoiceEditSale?.paymentMode ?? '').toLowerCase()) ? 0 : invoiceEditSale?.total ?? 0)) > 0) { invoiceEditError = 'Unit changes are locked on invoices with recorded payment.'; return; }
    const row = cart.find(item => item.product.id === productId);
    if (!row || row.saleUnit === nextUnit) return;
    const pieces = Number(row.product.piecesPerPack);
    if (!Number.isInteger(pieces) || pieces < 2 || (nextUnit === 'piece' && Number(row.product.piecePrice) <= 0)) { invoiceEditError = 'Pack/piece conversion is not configured for this product.'; return; }
    const nextQty = nextUnit === 'piece' ? row.qty * pieces : row.qty / pieces;
    if (!Number.isInteger(nextQty)) { invoiceEditError = 'This quantity cannot be converted exactly. Adjust the quantity before changing the unit.'; return; }
    const nextPrice = nextUnit === 'piece' ? Number(row.product.piecePrice) : priceFor(row.product);
    cart = cart.map(item => item.product.id === productId ? { ...item, saleUnit: nextUnit, qty: nextQty, masterPrice: nextPrice, unitPrice: item.isFree ? 0 : nextPrice,previousPriceContext:undefined,previousAppliedPrice:undefined } : item);
  }

  let appliedCrmLeadId = $state('');
  let appliedCrmLeadNo = $state('');
  let appliedCrmAssignedToUid = $state('');
  let appliedCrmAssignedToName = $state('');
  let appliedCrmCampaignId = $state('');
  let appliedCrmCampaignCode = $state('');
  let appliedCrmCampaignName = $state('');
  $effect(() => {
    const incoming = prefill;
    if (!incoming || incoming===blockedPrefill || loading || !authorized || (incoming.leadId && appliedCrmLeadId === incoming.leadId)) return;
    appliedCrmLeadId = incoming.leadId || '';
    selectedCrmLeadId = incoming.leadId || '';
    appliedCrmLeadNo = incoming.leadNo || '';
    appliedCrmAssignedToUid = incoming.assignedToUid || '';
    appliedCrmAssignedToName = incoming.assignedToName || '';
    appliedCrmCampaignId = incoming.campaignId || '';
    appliedCrmCampaignCode = incoming.campaignCode || '';
    appliedCrmCampaignName = incoming.campaignName || '';
    if(incoming.source==='Exhibition'&&incoming.exhibitionId){const exact=eventOptions.find(e=>e.id===incoming.exhibitionId);if(!exact){error='The selected visitor belongs to a different or inactive exhibition.';onPrefillConsumed();return;}if(activeExhibition?.id!==exact.id){activeExhibition=exact;eventDrawerId='';eventDrawerReady=false;exhibitionSelectionError='';}}
    resetBillChoices();channel = incoming.source === 'Exhibition' ? 'exhibition' : 'online';
    cart = [];
    customerName = incoming.name;
    customerMobile = incoming.mobile;
    customerAlternateMobile = incoming.alternateMobile ?? '';
    shippingAddress = incoming.address ?? ''; shippingCity = incoming.city ?? ''; shippingState = incoming.state ?? ''; shippingPincode = incoming.pincode ?? ''; shippingPostOffice = incoming.postOffice ?? '';
    customerSearch = incoming.name;
    selectedCustomerId = '';
    const normalized = normalizeIndianMobile(incoming.mobile);
    const existing = customers.find(c => c.id === incoming.customerId || normalizeIndianMobile(c.mobile) === normalized);
    if (existing) { chooseCustomer(existing); if (incoming.leadId) { appliedCrmLeadId = incoming.leadId; appliedCrmLeadNo = incoming.leadNo || ''; appliedCrmAssignedToUid = incoming.assignedToUid || ''; appliedCrmAssignedToName = incoming.assignedToName || ''; appliedCrmCampaignId = incoming.campaignId || ''; appliedCrmCampaignCode = incoming.campaignCode || ''; appliedCrmCampaignName = incoming.campaignName || ''; selectedCrmLeadId = incoming.leadId; } if (incoming.alternateMobile) customerAlternateMobile = incoming.alternateMobile; }
    error = '';
    notice = incoming.source === 'Exhibition' ? 'Exhibition customer loaded. Choose Exhibition before adding products.' : `CRM lead ${incoming.leadNo || ''} loaded. Choose Online before adding products and confirm the delivery address.`;
    onPrefillConsumed();
  });

  $effect(() => {
    const incoming = invoiceEdit;
    if (!incoming || incoming===blockedInvoiceEdit || loading || !authorized || invoiceEditSale?.id === incoming.id) return;
    const uid=auth?.currentUser?.uid, epoch=actorEpoch;let active=true;
    void (async () => {
      if (!db || !auth?.currentUser) throw new Error('Sign in before editing an invoice.');
      const saleSnapshot = await getDoc(doc(db, 'sales', String(incoming.id)));
      if (!active || !sameActor(uid,epoch)) return;
      if (!saleSnapshot.exists()) throw new Error('The selected invoice no longer exists. Refresh Sales Register.');
      const sale = { ...saleSnapshot.data(), id: saleSnapshot.id } as Record<string, any>;
      if (!authorized || !['super_admin', 'owner', 'manager'].includes(currentRole)) throw new Error('Your role cannot correct invoices.');
      if (String(sale.status ?? '') !== 'completed') throw new Error('Only completed invoices can be edited.');
      if (Number(sale.creditNoteAmount ?? 0) > 0 || sale.lastCreditNoteId || sale.lastSalesReturnId) throw new Error('This invoice has a return or credit-note adjustment. Use the formal adjustment workflow instead.');

      invoiceEditSale = sale;
      editingExistingInvoice = true;
      channelChosen=['store','b2b','online','exhibition'].includes(String(sale.channel));
      channel = (channelChosen?sale.channel:'store') as Channel;void refreshNextInvoicePreview();
      selectedCustomerId = String(sale.customerId ?? '');
      const savedCustomer = customers.find(customer => customer.id === selectedCustomerId);
      customerName = String(sale.customerName ?? savedCustomer?.name ?? '');
      customerMobile = String(sale.customerMobile ?? savedCustomer?.mobile ?? '');
      customerAlternateMobile = String(sale.customerAlternateMobile ?? savedCustomer?.alternateMobile ?? '');
      customerSearch = savedCustomer?.name ?? '';
      showCustomerDetails = !selectedCustomerId;
      invoiceEditCustomerAddress = String(['online', 'exhibition'].includes(String(sale.channel)) ? (savedCustomer?.billingAddress ?? '') : (sale.customerAddress ?? savedCustomer?.billingAddress ?? ''));
      invoiceEditCustomerState = String(['online', 'exhibition'].includes(String(sale.channel)) ? (savedCustomer?.state ?? '') : (sale.customerState ?? savedCustomer?.state ?? ''));
      invoiceEditCustomerStateCode = String(['online', 'exhibition'].includes(String(sale.channel)) ? (savedCustomer?.stateCode ?? '') : (sale.customerStateCode ?? savedCustomer?.stateCode ?? ''));
      invoiceEditCustomerGstin = String(sale.customerGstin ?? savedCustomer?.gstin ?? '');
      shippingAddress = String(sale.shippingAddress ?? '');
      shippingCity = String(sale.shippingCity ?? '');
      shippingState = String(sale.shippingState ?? '');
      shippingPincode = String(sale.shippingPincode ?? '');
      shippingPostOffice = String(sale.shippingPostOffice ?? '');
      const savedPaymentMode = String(sale.paymentMode ?? 'Credit');
      paymentMode = savedPaymentMode.toLowerCase() === 'cod' ? 'COD' : savedPaymentMode.toLowerCase() === 'credit' ? 'Credit' : savedPaymentMode;
      creditDueDate = String(sale.dueDate ?? creditDueDate);
      const terminal = sale.paymentTerminal && typeof sale.paymentTerminal === 'object' ? sale.paymentTerminal : {};
      cardTerminalProvider = String(terminal.provider ?? 'Paytm EDC');
      cardTerminalTxnRef = String(terminal.transactionReference ?? '');
      cardTerminalRrn = String(terminal.rrn ?? '');
      cardTerminalApprovalCode = String(terminal.approvalCode ?? '');
      cardTerminalLast4 = String(terminal.cardLast4 ?? '');
      invoiceEditExhibition = sale.exhibitionName ? {
        id: String(sale.exhibitionId ?? ''),
        name: String(sale.exhibitionName ?? ''),
        venue: String(sale.exhibitionVenue ?? ''),
        city: String(sale.exhibitionCity ?? ''),
        state: String(sale.exhibitionState ?? ''),
        pincode: String(sale.exhibitionPincode ?? ''),
        startDate: String(sale.exhibitionStartDate ?? ''),
        endDate: String(sale.exhibitionEndDate ?? '')
      } : null;

      cart = (Array.isArray(sale.items) ? sale.items : []).map((item: Record<string, any>) => {
        const productId = String(item.productId ?? '');
        const master = products.find(product => product.id === productId);
        const saleUnit = item.saleUnit === 'piece' ? 'piece' : 'pack';
        const savedPiecesPerPack = Number(item.piecesPerPack ?? master?.piecesPerPack ?? 0);
        const product: Product = {
          id: productId,
          sku: String(item.sku ?? master?.sku ?? ''),
          name: String(item.productName ?? master?.name ?? item.sku ?? productId),
          category: String(item.category ?? master?.category ?? 'Uncategorised'),
          subcategory: String(item.subcategory ?? master?.subcategory ?? ''),
          unit: String(item.unit ?? master?.unit ?? 'pcs'),
          gstRate: Number(item.gstRate ?? master?.gstRate ?? 0),
          hsn: String(item.hsn ?? master?.hsn ?? ''),
          imageUrl: String(master?.imageUrl ?? ''),
          retailPrice: Number(master?.retailPrice ?? item.masterUnitPrice ?? item.unitPrice ?? 0),
          b2bPrice: Number(master?.b2bPrice ?? item.masterUnitPrice ?? item.unitPrice ?? 0),
          onlinePrice: Number(master?.onlinePrice ?? item.masterUnitPrice ?? item.unitPrice ?? 0),
          piecesPerPack: savedPiecesPerPack,
          piecePrice: Number(master?.piecePrice ?? item.masterUnitPrice ?? item.unitPrice ?? 0),
          barcode: String(master?.barcode ?? ''),
          status: String(master?.status ?? 'inactive')
        };
        return {
          product,
          qty: Number(item.quantity ?? 0),
          masterPrice: Number(item.masterUnitPrice ?? item.unitPrice ?? 0),
          unitPrice: Number(item.unitPrice ?? 0),
          isFree: item.isFree === true || item.lineType === 'free_item',
          saleUnit
        } as CartLine;
      }).filter((row: CartLine) => row.product.id && row.qty > 0);
      invoiceEditReason = '';
      invoiceEditError = '';
      error = '';
      notice = '';
      checkoutOpen = false;
      mobileCartOpen = false;
      onInvoiceEditConsumed();
    })().catch((editError) => {
      if (active&&sameActor(uid,epoch)) invoiceEditError = editError instanceof Error ? editError.message : 'Unable to load the invoice for editing.';
    });
    return () => { active = false; };
  });

  function cancelExistingInvoiceEdit() {
    editingExistingInvoice = false;
    resetBillChoices();
    invoiceEditSale = null;
    cart = [];
    selectedCustomerId = '';
    customerSearch = '';
    invoiceEditExhibition = null;
    invoiceEditError = '';
    invoiceEditReason = '';
    checkoutOpen = false;
    onInvoiceEditSaved();
  }

  function invoiceLineSignature(items: Array<Record<string, any>>) {
    return JSON.stringify(items.map(item => ({
      productId: String(item.productId ?? ''),
      quantity: Number(item.quantity ?? 0),
      unitPrice: Number(item.unitPrice ?? 0),
      gstRate: Number(item.gstRate ?? 0),
      isFree: item.isFree === true || item.lineType === 'free_item',
      saleUnit: item.saleUnit === 'piece' ? 'piece' : 'pack'
    })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  }

  async function saveExistingInvoiceEdit() {
    if(heldPending()){error='Confirm the saved held-bill request first.';return;}
    if (hasPendingStoreCash()) { error = 'Reconcile the previous POS receipt before editing another invoice.'; return; }
    const sale = invoiceEditSale;
    const firestore = db;
    if (!channelChosen || !editingExistingInvoice || !authorized || loading || !sale || !firestore || !auth?.currentUser || invoiceEditSaving) return;
    const uid=auth.currentUser.uid, editActorEpoch=actorEpoch;
    const requireEditActor=()=>{if(!sameActor(uid,editActorEpoch)||!channelChosen||!editingExistingInvoice||invoiceEditSale?.id!==sale.id)throw new Error('Staff account changed. Check Sales Register before retrying.');};
    if (!['super_admin', 'owner', 'manager'].includes(currentRole)) { invoiceEditError = 'Your role cannot correct invoices.'; return; }
    if (!['store', 'b2b', 'online', 'exhibition'].includes(channel)) { invoiceEditError = 'Select a valid sales channel.'; return; }
    if (invoiceEditReason.trim().length < 8) { invoiceEditError = 'Enter a correction reason of at least 8 characters.'; return; }
    if (!customerName.trim()) { invoiceEditError = 'Customer name is required.'; return; }
    if (customerMobile.trim() && !/^[0-9+() -]{8,18}$/.test(customerMobile.trim())) { invoiceEditError = 'Enter a valid customer mobile number.'; return; }
    if (!cart.length || cart.some(row => !row.product.id || !(row.qty > 0) || !Number.isFinite(row.unitPrice) || row.unitPrice < 0 || (row.unitPrice === 0 && row.isFree !== true) || !Number.isFinite(row.product.gstRate) || row.product.gstRate < 0 || row.product.gstRate > 100)) {
      invoiceEditError = 'Check the bill lines, quantities, selling prices and GST rates.';
      return;
    }
    if (channel === 'online') {
      if (!customerName.trim() || !customerMobile.trim() || !shippingAddress.trim() || !shippingCity.trim() || !shippingState.trim() || !/^\d{6}$/.test(shippingPincode)) {
        invoiceEditError = 'Complete the recipient name, mobile, delivery address, city, state and 6-digit PIN.';
        return;
      }
      if (!resolveStateCode(shippingState)) { invoiceEditError = 'Enter a recognised Indian state for GST place-of-supply.'; return; }

    }
    const exhibition = channel === 'exhibition' ? (invoiceEditExhibition ?? activeExhibition) : null;
    if (channel === 'exhibition' && !exhibition) { invoiceEditError = 'Select an active exhibition before changing this invoice to the Exhibition channel.'; return; }
    if (channel === 'exhibition' && !resolveStateCode(exhibition!.state)) { invoiceEditError = 'The exhibition state is not recognised for GST place-of-supply.'; return; }

    const originalItems = Array.isArray(sale.items) ? sale.items as Array<Record<string, any>> : [];
    const nextItemsForCompare = cart.map(row => ({
      productId: row.product.id,
      quantity: row.qty,
      stockQuantity: row.qty * (row.saleUnit === 'piece' ? 1 / Math.max(1, row.product.piecesPerPack) : 1),
      piecesPerPack: row.product.piecesPerPack,
      unitPrice: row.unitPrice,
      gstRate: row.product.gstRate,
      isFree: row.isFree === true,
      saleUnit: row.saleUnit
    }));
    const lineChanged = invoiceLineSignature(originalItems) !== invoiceLineSignature(nextItemsForCompare);
    const stockSignature = (items: Array<Record<string, any>>) => items.map(item => {
      const productId = String(item.productId ?? item.id ?? '');
      const piecesPerPack = Math.max(1, Number(item.piecesPerPack ?? 1));
      const quantity = Number(item.stockQuantity ?? (Number(item.quantity ?? item.qty ?? 0) * (String(item.saleUnit ?? 'pack') === 'piece' ? 1 / piecesPerPack : 1)));
      return productId + ':' + (Math.round(quantity * 100000000) / 100000000);
    }).sort().join('|');
    const stockChanged = stockSignature(originalItems) !== stockSignature(nextItemsForCompare);
    const oldTotal = Number(sale.total ?? sale.subtotal ?? 0);
    const newTotal = Math.round(cart.reduce((sum, row) => sum + row.qty * row.unitPrice, 0) * 100) / 100;
    const paidStatus = ['paid', 'partial', 'partially_paid'].includes(String(sale.paymentStatus ?? '').toLowerCase());
    const paidAmount = Number(sale.paidAmount ?? 0);
    const paid = paidAmount > 0 ? paidAmount : ((paidStatus || !['credit', 'cod'].includes(String(sale.paymentMode ?? '').toLowerCase())) ? oldTotal : 0);
    if (paymentMode === 'Credit' && paid === 0 && !/^\d{4}-\d{2}-\d{2}$/.test(creditDueDate)) { invoiceEditError = 'Enter a valid credit due date.'; return; }
    const originalPaymentMode = String(sale.paymentMode ?? 'Credit');
    if (paid > 0 && (lineChanged || Math.abs(newTotal - oldTotal) > 0.009)) {
      invoiceEditError = 'This invoice has recorded payment. Product, quantity, price and GST changes are blocked; use a formal credit/debit adjustment.';
      return;
    }
    if (paid > 0 && paymentMode !== originalPaymentMode) { invoiceEditError = 'Payment method is locked because payment evidence already exists.'; return; }
    if (paid === 0 && !['credit', 'cod'].includes(paymentMode.toLowerCase())) {
      invoiceEditError = 'An unpaid invoice can only remain Credit or COD here. To record money received, use the receipt/payment workflow.';
      return;
    }

    const unchangedCustomerState = invoiceEditCustomerState.trim() === String(sale.customerState ?? '').trim();
    const resolvedCustomerStateCode = resolveStateCode(invoiceEditCustomerState, '');
    const manualStateCode = /^\d{2}$/.test(invoiceEditCustomerStateCode) ? invoiceEditCustomerStateCode : '';
    const placeCode = channel === 'online'
      ? resolveStateCode(shippingState, '')
      : channel === 'exhibition' && exhibition
        ? resolveStateCode(exhibition.state, '')
        : (resolvedCustomerStateCode || (unchangedCustomerState ? String(sale.customerStateCode ?? '') : manualStateCode));
    if (!placeCode || !/^\d{2}$/.test(placeCode)) { invoiceEditError = 'A valid Indian state name and two-digit state code are required to calculate GST.'; return; }
    if (paid > 0 && placeCode !== String(sale.customerStateCode ?? '29')) {
      invoiceEditError = 'GST place-of-supply cannot be changed after payment. Use a formal tax adjustment.';
      return;
    }
    const originalCustomerId = String(sale.customerId ?? '');
    if (originalCustomerId && selectedCustomerId !== originalCustomerId) {
      invoiceEditError = 'An invoice already linked to a Customer Master record cannot be reassigned. Edit that linked customer instead.';
      return;
    }
    if (!originalCustomerId && sale.sourceLeadId && selectedCustomerId) {
      invoiceEditError = 'This invoice has CRM lead attribution. Link the customer through its original lead rather than selecting an unrelated Customer Master record.';
      return;
    }
    if (!originalCustomerId && selectedCustomerId && paid > 0) {
      invoiceEditError = 'A paid invoice cannot be linked to a different Customer Master record.';
      return;
    }
    const targetCustomerId = originalCustomerId || (paid === 0 ? String(selectedCustomerId ?? '') : '');
    const normalizedMobile = normalizeIndianMobile(customerMobile);
    if ((targetCustomerId || channel === 'online' || channel === 'exhibition') && normalizedMobile.length !== 10) {
      invoiceEditError = 'Use a valid 10-digit Indian mobile number for this linked customer or channel.';
      return;
    }
    if (targetCustomerId && normalizedMobile.length === 10 && customers.some(customer => customer.id !== targetCustomerId && normalizeIndianMobile(customer.mobile) === normalizedMobile)) {
      invoiceEditError = 'This mobile number is already linked to another customer. Resolve the duplicate in Customer Master before saving.';
      return;
    }

    invoiceEditSaving = true;
    invoiceEditError = '';
    let billingStep = 'preparing invoice correction';
    try {
      const saleRef = doc(firestore, 'sales', String(sale.id));
      const auditRef = doc(collection(firestore, 'salesEditHistory'));
      const candidateProductIds = [...new Set(cart.map(row => row.product.id))];
      const [returnQuery, creditNoteQuery, candidateQueries, movementQuery] = await Promise.all([
        getDocs(query(collection(firestore, 'salesReturns'), where('saleId', '==', String(sale.id)))),
        getDocs(query(collection(firestore, 'customerCreditNotes'), where('saleId', '==', String(sale.id)))),
        stockChanged
          ? Promise.all(candidateProductIds.map(productId => getDocs(query(collection(firestore, 'posStockBatches'), where('productId', '==', productId)))))
          : Promise.resolve([]),
        stockChanged
          ? getDocs(query(collection(firestore, 'inventoryMovements'), where('sourceId', '==', String(sale.id))))
          : Promise.resolve(null)
      ]);
      const returnRefs = returnQuery.docs.map(snapshot => doc(firestore, 'salesReturns', snapshot.id));
      const creditNoteRefs = creditNoteQuery.docs.map(snapshot => doc(firestore, 'customerCreditNotes', snapshot.id));
      const candidateIdsByProduct = new Map<string, string[]>();
      const posRefs = new Map<string, DocumentReference>();
      const inventoryRefs = new Map<string, DocumentReference>();
      for (let i = 0; i < candidateProductIds.length; i += 1) {
        const productId = candidateProductIds[i];
        const ids = (candidateQueries[i]?.docs ?? []).map(snapshot => snapshot.id);
        candidateIdsByProduct.set(productId, ids);
        for (const id of ids) {
          posRefs.set(id, doc(firestore, 'posStockBatches', id));
          inventoryRefs.set(id, doc(firestore, 'inventoryBatches', id));
        }
      }
      const movementSnapshots = (movementQuery?.docs ?? []).filter(snapshot => {
        const data = snapshot.data();
        const type = String(data.type ?? '');
        const isInvoiceEditAdjustment = type === 'physical_count_adjustment' && data.sourceType === 'pos_invoice_edit';
        return (['sales_out', 'sales_edit_out', 'sales_edit_in'].includes(type) || isInvoiceEditAdjustment)
          && String(data.sourceId ?? '') === String(sale.id)
          && String(data.batchId ?? '');
      });
      const movementRefs = movementSnapshots.map(snapshot => doc(firestore, 'inventoryMovements', snapshot.id));
      for (const snapshot of movementSnapshots) {
        const batchId = String(snapshot.data().batchId);
        posRefs.set(batchId, doc(firestore, 'posStockBatches', batchId));
        inventoryRefs.set(batchId, doc(firestore, 'inventoryBatches', batchId));
      }
      const batchIds = [...inventoryRefs.keys()];

      const customerRef = targetCustomerId ? doc(firestore, 'customers', targetCustomerId) : null;
      const dispatchRef = doc(firestore, 'dispatchOrders', String(sale.id));
      const currentCart = cart.map(row => ({ ...row, product: { ...row.product } }));
      const currentChannel = channel;
      const currentName = customerName.trim();
      const currentMobile = customerMobile.trim();
      const currentAlternateMobile = customerAlternateMobile.trim();
      const currentAddress = invoiceEditCustomerAddress.trim();
      const currentState = channel === 'online' ? shippingState.trim() : channel === 'exhibition' && exhibition ? exhibition.state : invoiceEditCustomerState.trim();
      const currentStateCode = placeCode;
      const currentCustomerState = invoiceEditCustomerState.trim();
      const currentCustomerStateCode = resolveStateCode(invoiceEditCustomerState, invoiceEditCustomerStateCode) || invoiceEditCustomerStateCode;
      const currentGstin = invoiceEditCustomerGstin.trim();
      const currentShipping = {
        shippingAddress: shippingAddress.trim(), shippingCity: shippingCity.trim(),
        shippingState: shippingState.trim(), shippingPincode: shippingPincode.trim(),
        shippingPostOffice: shippingPostOffice.trim()
      };
      const shippingMetadata = { shippingPostOfficeType: '', shippingPostOfficeDeliveryStatus: '', shippingPostOfficeCircle: '', shippingPostOfficeRegion: '', shippingPostOfficeDivision: '' };
      const currentPaymentMode = paymentMode;
      const currentDueDate = paymentMode === 'Credit' ? creditDueDate : '';
      const currentExhibition = exhibition;
      requireEditActor();await runTransaction(firestore, async tx => {
        requireEditActor();const currentWarehouse=await tx.get(doc(firestore,'businessSettings','warehouseLocations'));
        if(currentWarehouse.data()?.channelIsolation!==undefined&&(stockChanged||currentChannel!==String(sale.channel??'store')))throw new Error('Warehouse stock is isolated. Quantity, products or channel cannot be changed using the legacy invoice editor. Use the approved correction workflow; customer and other non-stock corrections remain available.');
        billingStep = 'reading the original invoice document';
        const freshSaleSnapshot = await tx.get(saleRef);
        if (!freshSaleSnapshot.exists()) throw new Error('Invoice no longer exists. Refresh Sales Register.');
        billingStep = 'validating the original invoice version';
        const current = freshSaleSnapshot.data();
        if (String(current.invoiceNo ?? '') !== String(sale.invoiceNo) || String(current.status ?? '') !== 'completed') throw new Error('Only the original completed invoice can be edited.');
        if (Number(current.creditNoteAmount ?? 0) > 0 || current.lastCreditNoteId) throw new Error('This invoice has an existing credit note or return balance. Use the Returns / Credit Note workflow instead of editing it.');
        const versionValue = (value: any) => value && typeof value.toMillis === 'function' ? value.toMillis() : value == null ? '' : String(value);
        if (String(current.lastEditHistoryId ?? '') !== String(sale.lastEditHistoryId ?? '')
          || versionValue(current.updatedAt ?? current.createdAt ?? null) !== versionValue(sale.updatedAt ?? sale.createdAt ?? null)) {
          throw new Error('This invoice was changed by another user after you opened it. Cancel and reopen the invoice before editing.');
        }
        if (Number(current.creditNoteAmount ?? 0) > 0 || current.lastCreditNoteId || current.lastSalesReturnId) throw new Error('This invoice has a return or credit-note adjustment. Use the formal adjustment workflow instead.');
        const freshPaidAmount = Number(current.paidAmount ?? 0);
        const freshPaidStatus = ['paid', 'partial', 'partially_paid'].includes(String(current.paymentStatus ?? '').toLowerCase());
        const freshPaid = freshPaidAmount > 0 ? freshPaidAmount : ((freshPaidStatus || !['credit', 'cod'].includes(String(current.paymentMode ?? '').toLowerCase())) ? Number(current.total ?? 0) : 0);
        if (freshPaid !== paid || (freshPaid > 0 && (lineChanged || Math.abs(newTotal - Number(current.total ?? 0)) > 0.009))) throw new Error('Payment state changed or this paid invoice cannot accept financial edits. Reopen it and use the formal adjustment workflow.');

        const protectedAdjustmentRefs = [...returnRefs, ...creditNoteRefs];
        const protectedAdjustmentSnapshots = [];
        for (const ref of protectedAdjustmentRefs) {
          billingStep = 'checking linked sales returns and credit notes';
          protectedAdjustmentSnapshots.push(await tx.get(ref));
        }
        const movementSnapshotsInTransaction = [];
        for (const ref of movementRefs) {
          billingStep = 'reading original inventory movement records';
          movementSnapshotsInTransaction.push(await tx.get(ref));
        }
        const inventorySnapshots = [];
        for (const id of batchIds) {
          billingStep = 'reading inventory batch ' + id;
          inventorySnapshots.push(await tx.get(inventoryRefs.get(id)!));
        }
        const posSnapshots = [];
        for (const id of batchIds) {
          billingStep = 'reading POS stock batch ' + id;
          posSnapshots.push(await tx.get(posRefs.get(id)!));
        }
        if (protectedAdjustmentSnapshots.some(snapshot => snapshot.exists())) {
          throw new Error('This invoice already has a sales return or credit note. Use the Returns / Credit Note workflow; editing the original bill is blocked to protect GST and stock history.');
        }
        billingStep = 'reading linked customer record';
        const customerSnapshot = customerRef ? await tx.get(customerRef) : null;
        if (customerRef && !customerSnapshot?.exists()) throw new Error('The selected Customer Master record no longer exists. Refresh the customer list and try again.');
        if (!originalCustomerId && customerSnapshot?.exists() && String(customerSnapshot.data().status ?? 'active') !== 'active') {
          throw new Error('Only active Customer Master records can be linked to an unpaid invoice.');
        }
        const originalSaleChannel = String(current.channel ?? 'store');
        const needsDispatchRead = originalSaleChannel === 'online' || currentChannel === 'online';
        billingStep = needsDispatchRead
          ? 'reading linked dispatch order (original channel: ' + originalSaleChannel + ', edited channel: ' + currentChannel + ', document: dispatchOrders/' + String(sale.id) + ')'
          : 'skipping dispatch read for non-online invoice';
        const dispatchSnapshot = needsDispatchRead ? await tx.get(dispatchRef) : null;

        const batchData = new Map<string, Record<string, any>>();
        const posData = new Map<string, Record<string, any>>();
        for (let i = 0; i < batchIds.length; i += 1) {
          if (inventorySnapshots[i].exists()) batchData.set(batchIds[i], inventorySnapshots[i].data() as Record<string, any>);
          if (posSnapshots[i].exists()) posData.set(batchIds[i], posSnapshots[i].data() as Record<string, any>);
        }

        const oldAllocations = new Map<string, Map<string, number>>();
        const expectedOld = new Map<string, number>();
        if (stockChanged) {
          billingStep = 'verifying original FEFO stock movement history';
          for (const snapshot of movementSnapshotsInTransaction) {
            if (!snapshot.exists()) throw new Error('An original stock movement is missing. Stock changes are blocked until inventory history is reconciled.');
            const movement = snapshot.data();
            const productId = String(movement.productId ?? '');
            const batchId = String(movement.batchId ?? '');
            const quantity = Number(movement.quantity ?? 0);
            if (!productId || !batchId || !(quantity > 0)) throw new Error('An original stock movement is incomplete. Stock changes are blocked.');
            const productAllocations = oldAllocations.get(productId) ?? new Map<string, number>();
            const previous = Number(productAllocations.get(batchId) ?? 0);
            const isInvoiceEditAdjustment = movement.type === 'physical_count_adjustment' && movement.sourceType === 'pos_invoice_edit';
            const isStockIn = (isInvoiceEditAdjustment && movement.stockDirection === 'in') || movement.type === 'sales_edit_in';
            const next = previous + (isStockIn ? -quantity : quantity);
            if (next < -0.0000001) throw new Error('Original stock movement history has an invalid reversal. Contact inventory management.');
            productAllocations.set(batchId, Math.max(0, next));
            oldAllocations.set(productId, productAllocations);
          }

          for (const item of originalItems) {
            const productId = String(item.productId ?? '');
            if (!productId) throw new Error('An original invoice line has no product ID. Stock changes are blocked.');
            const quantity = Number(item.quantity ?? 0);
            const factor = item.saleUnit === 'piece' ? 1 / Math.max(1, Number(item.piecesPerPack ?? 1)) : 1;
            const stockQuantity = Number(item.stockQuantity ?? quantity * factor);
            expectedOld.set(productId, Number(expectedOld.get(productId) ?? 0) + stockQuantity);
          }
          for (const [productId, expected] of expectedOld) {
            const allocated = [...(oldAllocations.get(productId)?.values() ?? [])].reduce((sum, value) => sum + value, 0);
            if (Math.abs(allocated - expected) > 0.0000001) throw new Error('Stock movement history does not match the original invoice for ' + productId + '. Correct inventory history before changing products or quantities.');
          }
        }

        const desiredByProduct = new Map<string, number>();
        for (const row of currentCart) desiredByProduct.set(row.product.id, Number(desiredByProduct.get(row.product.id) ?? 0) + row.qty * (row.saleUnit === 'piece' ? 1 / Math.max(1, row.product.piecesPerPack) : 1));

        const batchDeltas = new Map<string, { productId: string; delta: number; productName: string; sku: string }>();
        const addBatchDelta = (batchId: string, productId: string, delta: number, productName: string, sku: string) => {
          const previous = batchDeltas.get(batchId);
          batchDeltas.set(batchId, { productId, delta: Number(previous?.delta ?? 0) + delta, productName, sku });
        };

        if (stockChanged) {
          const allProductIds = new Set<string>([...expectedOld.keys(), ...desiredByProduct.keys()]);
          for (const productId of allProductIds) {
            const oldByBatch = oldAllocations.get(productId) ?? new Map<string, number>();
            const oldTotal = [...oldByBatch.values()].reduce((sum, value) => sum + value, 0);
            const desired = Number(desiredByProduct.get(productId) ?? 0);
            const product = currentCart.find(row => row.product.id === productId)?.product
              ?? products.find(item => item.id === productId);
            const productName = product?.name ?? originalItems.find(item => String(item.productId) === productId)?.productName ?? productId;
            const sku = product?.sku ?? originalItems.find(item => String(item.productId) === productId)?.sku ?? '';

            if (desired < oldTotal - 0.0000001) {
              let restore = oldTotal - desired;
              const originalBatchIds = [...oldByBatch.keys()].sort((a, b) => {
                const aData = batchData.get(a) ?? {};
                const bData = batchData.get(b) ?? {};
                return String(bData.expiryDate ?? '9999-12-31').localeCompare(String(aData.expiryDate ?? '9999-12-31'))
                  || String(bData.receivedDate ?? '').localeCompare(String(aData.receivedDate ?? ''));
              });
              for (const batchId of originalBatchIds) {
                if (restore <= 0.0000001) break;
                const availableToRestore = Number(oldByBatch.get(batchId) ?? 0);
                const take = Math.min(availableToRestore, restore);
                if (take <= 0) continue;
                if (!batchData.has(batchId) || !posData.has(batchId)) throw new Error('Original batch ' + batchId + ' is missing from inventory or POS stock. Cannot safely restore it.');
                const originalBatch = batchData.get(batchId)!;
                const originalPosBatch = posData.get(batchId)!;
                const originalExpiry = String(originalBatch.expiryDate ?? '');
                const originalStatus = String(originalBatch.status ?? 'active');
                const originalPosStatus = String(originalPosBatch.status ?? originalStatus);
                if (!['active', 'depleted'].includes(originalStatus) || !['active', 'depleted'].includes(originalPosStatus) || (originalExpiry && originalExpiry < today)) {
                  throw new Error('Original batch ' + String(originalBatch.batchNo ?? batchId) + ' is expired, quarantined or unavailable. Its quantity cannot be returned to saleable stock; use the inventory adjustment workflow.');
                }
                addBatchDelta(batchId, productId, take, productName, sku);
                restore -= take;
              }
              if (restore > 0.0000001) throw new Error('Unable to map the full stock reduction to its original batches.');
            } else if (desired > oldTotal + 0.0000001) {
              let needed = desired - oldTotal;
              const candidates = (candidateIdsByProduct.get(productId) ?? []).map(id => ({
                id, inventory: batchData.get(id), pos: posData.get(id)
              })).filter(candidate => candidate.inventory && candidate.pos)
                .sort((a, b) => String(a.inventory!.expiryDate ?? '9999-12-31').localeCompare(String(b.inventory!.expiryDate ?? '9999-12-31'))
                  || String(a.inventory!.receivedDate ?? '').localeCompare(String(b.inventory!.receivedDate ?? '')));
              for (const candidate of candidates) {
                if (needed <= 0.0000001) break;
                const inventory = candidate.inventory!;
                const pos = candidate.pos!;
                const expiry = String(inventory.expiryDate ?? '');
                const currentQty = Number(inventory.remainingQty ?? 0);
                if (String(inventory.productId ?? '') !== productId || String(pos.productId ?? '') !== productId) continue;
                if (Math.abs(currentQty - Number(pos.remainingQty ?? 0)) > 0.0000001) throw new Error('Inventory and POS stock disagree for batch ' + candidate.id + '. Reconcile the batch before editing this invoice.');
                if (currentQty <= 0 || String(inventory.status ?? 'active') !== 'active' || String(pos.status ?? inventory.status ?? 'active') !== 'active' || (expiry && expiry < today)) continue;
                const take = Math.min(currentQty, needed);
                if (take > 0) {
                  addBatchDelta(candidate.id, productId, -take, productName, sku);
                  needed -= take;
                }
              }
              if (needed > 0.0000001) throw new Error(productName + ': insufficient saleable stock for the revised invoice. Available stock was rechecked.');
            }
          }
        }

        requireEditActor();
        const placeOfSupplyCode = placeCode;
        const intraState = placeOfSupplyCode === '29';
        const revisedLines = currentCart.map(row => {
          const gross = Math.round(row.qty * row.unitPrice * 100) / 100;
          const rate = Math.max(0, Number(row.product.gstRate) || 0);
          const taxable = Math.round((rate > 0 ? gross / (1 + rate / 100) : gross) * 100) / 100;
          const tax = Math.round((gross - taxable) * 100) / 100;
          const cgst = rate > 0 && intraState ? Math.round(tax / 2 * 100) / 100 : 0;
          const sgst = rate > 0 && intraState ? Math.round((tax - cgst) * 100) / 100 : 0;
          const igst = rate > 0 && !intraState ? tax : 0;
          const stockQuantity = row.qty * (row.saleUnit === 'piece' ? 1 / Math.max(1, row.product.piecesPerPack) : 1);
          return {
            productId: row.product.id, sku: row.product.sku, productName: row.product.name, category: row.product.category, subcategory: row.product.subcategory, hsn: row.product.hsn,
            unit: row.saleUnit === 'piece' ? 'piece' : row.product.unit, quantity: row.qty,
            stockQuantity: Math.round(stockQuantity * 100000000) / 100000000,
            saleUnit: row.saleUnit, piecesPerPack: row.saleUnit === 'piece' ? row.product.piecesPerPack : null,
            masterUnitPrice: row.masterPrice, unitPrice: row.unitPrice,
            isFree: row.isFree === true, lineType: row.isFree === true ? 'free_item' : 'sale',
            lineTotal: gross, gstRate: rate,
            gstSnapshot: {
              calculation: 'inclusive', placeOfSupplyStateCode: placeOfSupplyCode,
              taxType: rate <= 0 ? 'none' : intraState ? 'cgst_sgst' : 'igst',
              taxableValue: taxable, cgst, sgst, igst, totalTax: tax, grossValue: gross
            }
          };
        });
        const gst = revisedLines.reduce((summary, item) => {
          const snapshot = item.gstSnapshot;
          summary.taxableValue += Number(snapshot.taxableValue ?? 0);
          summary.cgst += Number(snapshot.cgst ?? 0);
          summary.sgst += Number(snapshot.sgst ?? 0);
          summary.igst += Number(snapshot.igst ?? 0);
          summary.totalTax += Number(snapshot.totalTax ?? 0);
          return summary;
        }, { taxableValue: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0 });
        const revisedTotal = paid > 0 ? oldTotal : newTotal;
        const revisedItems = paid > 0 ? current.items : revisedLines;
        const gstSnapshot = paid > 0 ? (current.gstSnapshot ?? null) : {
          version: 1, calculation: 'inclusive', sellerStateCode: '29',
          placeOfSupplyStateCode: placeOfSupplyCode,
          taxType: gst.igst > 0 ? 'igst' : gst.cgst > 0 || gst.sgst > 0 ? 'cgst_sgst' : 'none',
          ...gst, grossValue: revisedTotal, capturedAt: serverTimestamp()
        };
        const customerAddressValue = currentChannel === 'online'
          ? [currentShipping.shippingAddress, currentShipping.shippingCity, currentShipping.shippingState, currentShipping.shippingPincode].filter(Boolean).join(', ')
          : currentChannel === 'exhibition' && currentExhibition
            ? [currentExhibition.venue, currentExhibition.city, currentExhibition.state, currentExhibition.pincode].filter(Boolean).join(', ')
            : currentAddress;
        const after = {
          channel: currentChannel, transactionChannel: currentChannel,
          customerName: currentName, customerMobile: currentMobile,
          customerAlternateMobile: currentAlternateMobile,
          customerAddress: customerAddressValue,
          customerState: currentState, customerStateCode: currentStateCode,
          customerGstin: currentGstin,
          customerType: currentChannel === 'b2b' ? 'b2b' : currentChannel === 'online' ? 'online' : String(customerSnapshot?.data()?.type ?? current.customerType ?? 'retail'),
          customerId: targetCustomerId || null,
          items: revisedItems, subtotal: revisedTotal, total: revisedTotal, gstSnapshot,
          paymentMode: paid > 0 ? current.paymentMode : currentPaymentMode,
          dueDate: paid > 0 ? (current.dueDate ?? '') : currentDueDate,
          ...(currentChannel === 'online' ? currentShipping : {
            shippingAddress: '', shippingCity: '', shippingState: '',
            shippingPincode: '', shippingPostOffice: ''
          }),
          ...shippingMetadata,
          exhibitionId: currentChannel === 'exhibition' && currentExhibition ? (currentExhibition.id ?? '') : '',
          exhibitionName: currentChannel === 'exhibition' && currentExhibition ? currentExhibition.name : '',
          exhibitionVenue: currentChannel === 'exhibition' && currentExhibition ? currentExhibition.venue : '',
          exhibitionCity: currentChannel === 'exhibition' && currentExhibition ? currentExhibition.city : '',
          exhibitionState: currentChannel === 'exhibition' && currentExhibition ? currentExhibition.state : '',
          exhibitionPincode: currentChannel === 'exhibition' && currentExhibition ? currentExhibition.pincode : '',
          exhibitionStartDate: currentChannel === 'exhibition' && currentExhibition ? currentExhibition.startDate : '',
          exhibitionEndDate: currentChannel === 'exhibition' && currentExhibition ? currentExhibition.endDate : ''
        };

        const stockMovementIds: string[] = [];
        for (const [batchId, change] of batchDeltas) {
          if (Math.abs(change.delta) <= 0.0000001) continue;
          const inventory = batchData.get(batchId);
          const pos = posData.get(batchId);
          if (!inventory || !pos) throw new Error('Batch ' + batchId + ' is missing from inventory or POS stock.');
          const currentQty = Number(inventory.remainingQty ?? 0);
          if (Math.abs(currentQty - Number(pos.remainingQty ?? 0)) > 0.0000001) throw new Error('Inventory and POS stock disagree for batch ' + batchId + '.');
          const roundedNextQty = Math.round((currentQty + change.delta) * 100000000) / 100000000;
          if (roundedNextQty < -0.0000001) throw new Error('The stock balance for batch ' + batchId + ' would become negative.');
          const nextQty = Math.max(0, roundedNextQty);
          const actualDelta = Math.round((nextQty - currentQty) * 100000000) / 100000000;
          if (Math.abs(actualDelta) <= 0.0000001) continue;
          const expiry = String(inventory.expiryDate ?? '');
          const expired = Boolean(expiry && expiry < today);
          const status = expired ? 'expired' : nextQty <= 0 ? 'depleted' : 'active';
          const movementRef = doc(collection(firestore!, 'inventoryMovements'));
          const movementType = 'physical_count_adjustment';
          stockMovementIds.push(movementRef.id);
          tx.set(movementRef, {
            type: movementType, channel: currentChannel, batchId,
            productId: change.productId, productName: change.productName, sku: change.sku,
            batchNo: String(inventory.batchNo ?? ''),
            quantity: Math.abs(actualDelta), stockDirection: actualDelta > 0 ? 'in' : 'out',
            movementDate: today,
            referenceNo: String(current.invoiceNo), sourceType: 'pos_invoice_edit',
            sourceId: String(sale.id), sourceDocumentNo: String(current.invoiceNo),
            editHistoryId: auditRef.id,
            note: 'Invoice correction: ' + invoiceEditReason.trim(),
            createdAt: serverTimestamp(), createdBy: uid
          });
          tx.update(inventoryRefs.get(batchId)!, {
            remainingQty: nextQty, status, lastMovementId: movementRef.id,
            lastSaleId: String(sale.id), updatedAt: serverTimestamp(), updatedBy: uid
          });
          tx.update(posRefs.get(batchId)!, {
            remainingQty: nextQty, status, lastMovementId: movementRef.id,
            lastSaleId: String(sale.id), updatedAt: serverTimestamp()
          });
        }

        let dispatchUpdate: Record<string, any> | null = null;
        let dispatchHistoryRef: DocumentReference | null = null;
        let dispatchAudit: Record<string, any> | null = null;
        if (dispatchSnapshot?.exists()) {
          const dispatch = dispatchSnapshot.data();
          const dispatchStatus = String(dispatch.status ?? 'pending');
          const oldChannel = String(current.channel ?? 'store');
          if (oldChannel === 'online' && currentChannel !== 'online') {
            if (!['pending', 'packed', 'cancelled'].includes(dispatchStatus) || String(dispatch.trackingNumber ?? '').trim()) {
              throw new Error('This online order has entered fulfilment or has a tracking number. Cancel or resolve the shipment in Fulfilment before changing its sales channel.');
            }
            if (dispatchStatus !== 'cancelled') {
              dispatchUpdate = { status: 'cancelled', updatedAt: serverTimestamp(), updatedBy: uid, lastInvoiceEditHistoryId: auditRef.id };
              dispatchHistoryRef = doc(collection(firestore!, 'dispatchOrders', String(sale.id), 'statusHistory'));
              dispatchAudit = {
                dispatchOrderId: String(sale.id),
                before: { status: dispatchStatus, recipientName: dispatch.recipientName ?? '', recipientMobile: dispatch.recipientMobile ?? '', addressLine: dispatch.addressLine ?? '', city: dispatch.city ?? '', state: dispatch.state ?? '', pincode: dispatch.pincode ?? '', postOffice: dispatch.postOffice ?? '', codAmount: dispatch.codAmount ?? 0 },
                after: { ...dispatchUpdate, status: 'cancelled' }
              };
            }
          } else if (oldChannel === 'online' && currentChannel === 'online' && dispatchStatus !== 'cancelled') {
            const dispatchAddressChanged =
              String(dispatch.recipientName ?? '') !== currentName
              || String(dispatch.recipientMobile ?? '') !== currentMobile
              || String(dispatch.addressLine ?? '') !== currentShipping.shippingAddress
              || String(dispatch.city ?? '') !== currentShipping.shippingCity
              || String(dispatch.state ?? '') !== currentShipping.shippingState
              || String(dispatch.pincode ?? '') !== currentShipping.shippingPincode
              || String(dispatch.postOffice ?? '') !== currentShipping.shippingPostOffice
              || String(dispatch.postOfficeType ?? '') !== String(shippingMetadata.shippingPostOfficeType ?? '')
              || String(dispatch.postOfficeDeliveryStatus ?? '') !== String(shippingMetadata.shippingPostOfficeDeliveryStatus ?? '')
              || String(dispatch.postOfficeCircle ?? '') !== String(shippingMetadata.shippingPostOfficeCircle ?? '')
              || String(dispatch.postOfficeRegion ?? '') !== String(shippingMetadata.shippingPostOfficeRegion ?? '')
              || String(dispatch.postOfficeDivision ?? '') !== String(shippingMetadata.shippingPostOfficeDivision ?? '');
            const targetCodAmount = paid > 0 ? Number(dispatch.codAmount ?? 0) : currentPaymentMode.toLowerCase() === 'cod' ? revisedTotal : 0;
            const codAmountChanged = Math.abs(Number(dispatch.codAmount ?? 0) - targetCodAmount) > 0.009;
            const financialChange = Math.abs(Number(current.total ?? 0) - revisedTotal) > 0.009
              || currentPaymentMode !== String(current.paymentMode ?? '');
            if (['dispatched', 'in_transit', 'delivered', 'returned'].includes(dispatchStatus)
              && (dispatchAddressChanged || codAmountChanged || financialChange)) {
              throw new Error('This order has already progressed through dispatch. Recipient, delivery address and COD amount cannot be changed here; resolve the shipment with the courier/dispatch team first.');
            }
            if (dispatchAddressChanged || codAmountChanged) {
              dispatchUpdate = {
                recipientName: currentName, recipientMobile: currentMobile,
                addressLine: currentShipping.shippingAddress, city: currentShipping.shippingCity,
                state: currentShipping.shippingState, pincode: currentShipping.shippingPincode,
                postOffice: currentShipping.shippingPostOffice,
                postOfficeType: shippingMetadata.shippingPostOfficeType,
                postOfficeDeliveryStatus: shippingMetadata.shippingPostOfficeDeliveryStatus,
                postOfficeCircle: shippingMetadata.shippingPostOfficeCircle,
                postOfficeRegion: shippingMetadata.shippingPostOfficeRegion,
                postOfficeDivision: shippingMetadata.shippingPostOfficeDivision,
                codAmount: targetCodAmount,
                updatedAt: serverTimestamp(), updatedBy: uid,
                lastInvoiceEditHistoryId: auditRef.id
              };
              dispatchAudit = {
                dispatchOrderId: String(sale.id),
                before: {
                  status: dispatchStatus, recipientName: dispatch.recipientName ?? '',
                  recipientMobile: dispatch.recipientMobile ?? '', addressLine: dispatch.addressLine ?? '',
                  city: dispatch.city ?? '', state: dispatch.state ?? '', pincode: dispatch.pincode ?? '',
                  postOffice: dispatch.postOffice ?? '', codAmount: dispatch.codAmount ?? 0
                },
                after: {
                  status: dispatchStatus, recipientName: currentName, recipientMobile: currentMobile,
                  addressLine: currentShipping.shippingAddress, city: currentShipping.shippingCity,
                  state: currentShipping.shippingState, pincode: currentShipping.shippingPincode,
                  postOffice: currentShipping.shippingPostOffice, codAmount: targetCodAmount
                }
              };
            }
          }
        }

        const before = {
          invoiceNo: current.invoiceNo, createdBy: current.createdBy ?? '',
          sourceLeadId: current.sourceLeadId ?? '', acquisitionSource: current.acquisitionSource ?? '',
          lastEditHistoryId: Object.prototype.hasOwnProperty.call(current, 'lastEditHistoryId') ? current.lastEditHistoryId : '',
          updatedAt: Object.prototype.hasOwnProperty.call(current, 'updatedAt') ? current.updatedAt : (current.createdAt ?? null),
          channel: current.channel ?? 'store',
          customerId: current.customerId ?? null, customerName: current.customerName ?? '',
          customerMobile: current.customerMobile ?? '', customerAlternateMobile: current.customerAlternateMobile ?? '',
          customerAddress: current.customerAddress ?? '', customerState: current.customerState ?? '',
          customerStateCode: current.customerStateCode ?? '', customerGstin: current.customerGstin ?? '',
          shippingAddress: current.shippingAddress ?? '', shippingCity: current.shippingCity ?? '',
          shippingState: current.shippingState ?? '', shippingPincode: current.shippingPincode ?? '',
          shippingPostOffice: current.shippingPostOffice ?? '',
          shippingPostOfficeType: current.shippingPostOfficeType ?? '',
          shippingPostOfficeDeliveryStatus: current.shippingPostOfficeDeliveryStatus ?? '',
          shippingPostOfficeCircle: current.shippingPostOfficeCircle ?? '',
          shippingPostOfficeRegion: current.shippingPostOfficeRegion ?? '',
          shippingPostOfficeDivision: current.shippingPostOfficeDivision ?? '',
          paymentMode: current.paymentMode ?? '', paidAmount: current.paidAmount ?? 0,
          dueDate: current.dueDate ?? '', items: current.items ?? [],
          subtotal: current.subtotal ?? 0, total: current.total ?? 0,
          gstSnapshot: current.gstSnapshot ?? null
        };
        const afterAudit = { ...after, lastEditHistoryId: auditRef.id };
        tx.set(auditRef, {
          saleId: String(sale.id), invoiceNo: String(current.invoiceNo),
          reason: invoiceEditReason.trim(), before, after: afterAudit,
          stockMovementIds, dispatchChange: dispatchAudit,
          createdAt: serverTimestamp(), createdBy: uid
        });
        tx.update(saleRef, {
          ...after,
          ...(paid > 0 ? {} : {
            ...(Object.prototype.hasOwnProperty.call(current, 'paidAmount') ? { paidAmount: 0 } : {}),
            balanceDue: revisedTotal, netBalanceDue: revisedTotal, paymentStatus: 'unpaid'
          }),
          lastEditHistoryId: auditRef.id,
          updatedAt: serverTimestamp(), updatedBy: uid
        });
        if (dispatchUpdate) tx.update(dispatchRef, dispatchUpdate);
        if (dispatchHistoryRef) tx.set(dispatchHistoryRef, {
          eventType: 'status', status: 'cancelled',
          previousStatus: String(dispatchSnapshot?.data()?.status ?? 'pending'),
          message: 'Cancelled because the invoice sales channel was corrected away from Online.',
          actorUid: uid, actorName: auth?.currentUser?.displayName || auth?.currentUser?.email || 'Management',
          createdAt: serverTimestamp(), invoiceNo: String(current.invoiceNo)
        });

        if (customerRef && customerSnapshot?.exists()) {
          const savedCustomer = customerSnapshot.data();
          const customerPatch: Record<string, unknown> = {
            name: currentName, mobile: currentMobile,
            mobileNormalized: normalizedMobile || String(savedCustomer.mobileNormalized ?? ''),
            alternateMobile: currentAlternateMobile,
            gstin: currentGstin,
            updatedAt: serverTimestamp(), updatedBy: uid
          };
          if (currentChannel === 'online') {
            customerPatch.shippingAddress = currentShipping.shippingAddress;
            customerPatch.city = currentShipping.shippingCity;
            customerPatch.state = currentShipping.shippingState;
            customerPatch.stateCode = currentStateCode;
            customerPatch.pincode = currentShipping.shippingPincode;
            customerPatch.postOffice = currentShipping.shippingPostOffice;
          } else {
            customerPatch.billingAddress = currentAddress;
            if (currentCustomerState) customerPatch.state = currentCustomerState;
            if (currentCustomerStateCode) customerPatch.stateCode = currentCustomerStateCode;
          }
          if (!originalCustomerId) {
            if (String(savedCustomer.lastInvoiceNo ?? '') !== String(current.invoiceNo)) {
              customerPatch.totalOrders = Number(savedCustomer.totalOrders ?? 0) + 1;
            }
            if (!savedCustomer.lastInvoiceNo) {
              customerPatch.lastPurchaseAt = current.createdAt ?? serverTimestamp();
              customerPatch.lastInvoiceNo = current.invoiceNo;
              customerPatch.lastPurchaseChannel = currentChannel;
            } else if (String(savedCustomer.lastInvoiceNo) === String(current.invoiceNo)) {
              customerPatch.lastPurchaseChannel = currentChannel;
            }
          } else if (String(savedCustomer.lastInvoiceNo ?? '') === String(current.invoiceNo)) {
            customerPatch.lastPurchaseChannel = currentChannel;
          }
          tx.update(customerRef, customerPatch);
        }
      });

      if(!sameActor(uid,editActorEpoch))return;
      notice = 'Invoice ' + sale.invoiceNo + ' corrected. Original invoice identity and payment evidence were preserved; stock movements were reconciled where required.';
      editingExistingInvoice = false;
      invoiceEditSale = null;
      invoiceEditExhibition = null;
      cart = [];
      checkoutOpen = false;
      resetBillChoices();
      onInvoiceEditSaved();
    } catch (saveError) {
      if(!sameActor(uid,editActorEpoch))return;
      const errorMessage = saveError instanceof Error ? saveError.message : 'Unknown Firestore error.';
      const errorCode = saveError && typeof saveError === 'object' && 'code' in saveError
        ? String((saveError as { code?: unknown }).code ?? '')
        : '';
      const diagnostic = errorCode ? ' [' + errorCode + ']' : '';
      invoiceEditError = 'Invoice correction failed while ' + billingStep + ': ' + errorMessage + diagnostic;
      console.error('[WELLWITH OS] Invoice correction failed', {
        step: billingStep,
        code: errorCode || 'unknown',
        message: errorMessage,
        saleId: String(sale.id),
        invoiceNo: String(sale.invoiceNo ?? '')
      });
    } finally {
      invoiceEditSaving = false;
    }
  }

  // Only a server-prepared, already-paid exact original receipt can retain the
  // old stock-shortage recovery semantics. Never permit this for a new cart.
  function legacyPaidExhibitionRecovery(){return channel==='exhibition'&&scopeExhibition()&&expoAttempt?.status==='prepared'&&expoAttempt.stockAllocationRequiredVersion===undefined&&expoAttempt.createdAt!==undefined&&expoAttempt.intent.paymentConfirmed===true&&!['credit','cod'].includes(String(expoAttempt.intent.paymentMode).toLowerCase())&&sameExpoIntent(expoAttempt.intent,expoIntent());}
  function hasExhibitionCartShortage(){return channel==='exhibition'&&!editingExistingInvoice&&cart.some(row=>row.qty*stockFactor(row)>availableFor(row.product.id)+0.0000001);}
  function exhibitionStockBlocked(){return hasExhibitionCartShortage()&&!legacyPaidExhibitionRecovery();}
  const shortageMessage=()=>legacyPaidExhibitionRecovery()?'Original paid bill recovery only. Do not collect payment again.':'Insufficient exhibition stock. Reduce the quantity or transfer stock before collecting payment.';
  let checkingExhibitionStock=$state(false),exhibitionStockReviewFailed=$state(false);
  async function refreshExhibitionCartStock(){
    if(channel!=='exhibition'||editingExistingInvoice||expoPending())return true;
    if(!db||!auth?.currentUser||checkingExhibitionStock)return false;
    const uid=auth.currentUser.uid,epoch=actorEpoch,eventId=activeExhibition?.id??'',ids=[...new Set(cart.map(r=>r.product.id))];
    checkingExhibitionStock=true;exhibitionStockReviewFailed=false;
    try{
      const rows=await Promise.all(ids.map(id=>getDocsFromServer(query(collection(db!, 'posStockBatches'),where('productId','==',id)))));
      const master=await getDocFromServer(doc(db,'businessSettings','warehouseLocations'));
      if(!sameActor(uid,epoch)||channel!=='exhibition'||(activeExhibition?.id??'')!==eventId||ids.join('|')!==[...new Set(cart.map(r=>r.product.id))].join('|')){if(sameActor(uid,epoch)&&channel==='exhibition'){exhibitionStockReviewFailed=true;error='Bill changed during live stock review. Reopen payment after checking the cart.';}return false;}
      warehouseMaster=master.data()??{};
      batches=[...batches.filter(b=>!ids.includes(b.productId)),...rows.flatMap(s=>s.docs.map(d=>{const v=d.data();return {id:d.id,productId:String(v.productId??''),batchNo:String(v.batchNo??''),remainingQty:Number(v.remainingQty??0),expiryDate:String(v.expiryDate??''),receivedDate:String(v.receivedDate??''),status:String(v.status??'active'),warehouseId:v.warehouseId,warehouseType:v.warehouseType,exhibitionId:v.exhibitionId};}))];
      if(exhibitionStockBlocked()){error=shortageMessage();return false;}return true;
    }catch{if(sameActor(uid,epoch)){exhibitionStockReviewFailed=true;error='Unable to verify live exhibition stock. Reconnect and retry before collecting payment.';}return false;}
    finally{if(sameActor(uid,epoch))checkingExhibitionStock=false;}
  }
  async function openMobileCart(){if(checkingExhibitionStock||!auth?.currentUser)return;const uid=auth.currentUser.uid,epoch=actorEpoch,originalChannel=channel,eventId=activeExhibition?.id??'';await refreshExhibitionCartStock();if(sameActor(uid,epoch)&&channel===originalChannel&&(activeExhibition?.id??'')===eventId&&cart.length)mobileCartOpen=true;}

  function canAddProduct(product: Product, saleUnit: 'pack' | 'piece' = 'pack') {
    if (expoPending() || !channelChosen || loading || !authorized || (editingExistingInvoice && invoiceEditPaid) || (saleUnit === 'piece' ? Number(product.piecePrice) <= 0 : priceFor(product) <= 0)) return false;
    const existing = cart.find(row => row.product.id === product.id);
    if (existing && existing.saleUnit !== saleUnit) return false;

    const currentStock = existing ? existing.qty * stockFactor(existing) : 0;
    const requestedStock = saleUnit === 'piece' ? 1 / Math.max(1, Number(product.piecesPerPack) || 1) : 1;
    return currentStock + requestedStock <= availableFor(product.id) + 0.0000001;
  }

  function availableFor(productId: string, stockChannel:Channel=channel) {
    let target:string|null;
    try{target=requiredPosWarehouse(warehouseMaster,stockChannel);}catch{return 0;}
    const onHand = batches.filter(b => posWarehouseEligible(b,target,activeExhibition?.id,stockChannel==='exhibition'&&activeExhibition?.stockScopeVersion===1)&&b.productId === productId && b.remainingQty > 0 && (stockChannel==='exhibition'?b.status==='active':b.status !== 'expired') && (!b.expiryDate || b.expiryDate >= today))
      .reduce((sum, b) => sum + b.remainingQty, 0);
    if (!editingExistingInvoice || !invoiceEditSale) return onHand;
    const original = Array.isArray(invoiceEditSale.items) ? invoiceEditSale.items as Array<Record<string, any>> : [];
    const originalQty = original.filter(item => String(item.productId ?? '') === productId).reduce((sum, item) => {
      const piecesPerPack = Math.max(1, Number(item.piecesPerPack ?? products.find(product => product.id === productId)?.piecesPerPack ?? 1));
      const stockFactor = item.saleUnit === 'piece' ? 1 / piecesPerPack : 1;
      const quantity = Number(item.stockQuantity ?? Number(item.quantity ?? 0) * stockFactor);
      return sum + quantity;
    }, 0);
    return onHand + originalQty;
  }

  function lineQty(productId: string) {
    const row = cart.find(item => item.product.id === productId);
    return row ? row.qty / (row.saleUnit === 'piece' ? Math.max(1, row.product.piecesPerPack) : 1) : 0;
  }

  function stockFactor(row: CartLine) { return row.saleUnit === 'piece' ? Math.round((1 / row.product.piecesPerPack) * 100000000) / 100000000 : 1; }
  function displayUnit(row: CartLine) { return row.saleUnit === 'piece' ? 'piece' : row.product.unit; }

  async function loadData() {
    const epoch=++loadEpoch,actor=actorEpoch;
    crmSearchEpoch++;crmSearchReady=false;crmSearchLoading=false;crmSearchError='';crmLeads=[];
    loading = true; error = '';
    if (!db || !auth?.currentUser) {
      authorized = false; loading = false;
      error = 'Sign in with an active WELLWITH OS staff account.';
      return;
    }
    const currentUid=auth.currentUser.uid;const current=()=>sameActor(currentUid,actor)&&epoch===loadEpoch;
    try {
      const profile = await getDoc(doc(db, 'users', currentUid));
      if(!current())return;
      if (!profile.exists() || profile.data().status !== 'active' || !canAccessModule(profile.data().role, 'pos')) {
        authorized = false;
        isTelecaller = false;
        throw new Error('An active WELLWITH OS staff profile is required to use POS.');
      }
      currentRole = String(profile.data().role ?? '');
      isTelecaller = profile.data().role === 'telecaller';
authorized = true;
      hasPendingStoreCash();
      startConnectivityMonitor();
      void refreshHeldBills();

      // CRM lead suggestions are not billing prerequisites. Read that collection
      // only when staff searches, with the same role scope and filtering.
      const exhibitionSnapPromise = getDocs(collection(db, 'exhibitionEvents'));
      const [productSnap, batchSnap, customerSnap, settingsSnap, exhibitionSnap, warehouseSnap] = await Promise.all([
        getDocs(collection(db, 'products')),
        getDocs(collection(db, 'posStockBatches')),
        getDocs(collection(db, 'customers')),
        getDoc(doc(db, 'businessSettings', 'invoice')),
        exhibitionSnapPromise,
        getDoc(doc(db,'businessSettings','warehouseLocations'))
      ]);
      if(!current())return;warehouseMaster=warehouseSnap.data()??{};
      const cfg = settingsSnap.exists() ? settingsSnap.data() : {};
      invoicePrefixes = {
        store: String(cfg.storeInvoicePrefix ?? 'INV-'),
        b2b: String(cfg.b2bInvoicePrefix ?? 'B2B-').toLowerCase() === 'b2b-' ? 'B2B-' : String(cfg.b2bInvoicePrefix ?? 'B2B-'),
        online: String(cfg.onlineInvoicePrefix ?? 'ONL-'),
        exhibition: String(cfg.exhibitionInvoicePrefix ?? 'EX-')
      };
      await refreshNextInvoicePreview();
      if(!current())return;
      if (Array.isArray(cfg.paymentMethods) && cfg.paymentMethods.length) {
        paymentMethods = cfg.paymentMethods.map(String);
      }
      // Fresh bills require operator-selected payment, not configuration defaults.

      // Canonical event source: exhibitionEvents. The legacy businessSettings
      // event remains a temporary fallback for backward compatibility only.
      const eventToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      type EventRecord = EventContext & {eventName?:string;venue?:string;city?:string;state?:string;pincode?:string;stockScopeVersion?:number};
      const configuredEvents: EventRecord[] = (exhibitionSnap?.docs ?? []).map(d => ({ id:d.id,...d.data() } as EventRecord));
      hasScopedEvents=configuredEvents.some(e=>e.stockScopeVersion===1);if(hasScopedEvents)void refreshHeldBills();
      const currentEvents=configuredEvents.filter(e=>isExhibitionLive(e,eventToday));
      const asOption=(e:EventRecord):ActiveExhibition=>({id:e.id,name:String(e.eventName??''),venue:String(e.venue??''),city:String(e.city??''),state:String(e.state??''),pincode:String(e.pincode??''),startDate:e.startDate,endDate:e.endDate,...(e.stockScopeVersion===1?{stockScopeVersion:1}:{})});
      // Single pre-migration event without an assignment stays legacy-compatible.
      // Managed scoped events never use shared stock or unassigned staff.
      const eligible=currentEvents.length===1&&currentEvents[0].staffUids===undefined&&currentEvents[0].stockScopeVersion!==1
        ? currentEvents : currentEvents.filter(e=>resolveExhibitionForStaff([e],currentUid,currentRole,eventToday).eligibleIds.includes(e.id)&&e.stockScopeVersion===1);
      eventOptions=eligible.map(asOption);
      const pinned=!!activeExhibition?.id&&(cart.length>0||!!resumingHeldBillId||!!offlineSyncQueueId);
      const selected=eventOptions.find(e=>e.id===activeExhibition?.id);
      if(pinned&&!selected){exhibitionSelectionError='The original exhibition is no longer authorized or active. Keep this bill for review; do not move it to another event.';eventDrawerId='';eventDrawerReady=false;}
      else if(selected){activeExhibition=selected;exhibitionSelectionError='';}
      else if(eventOptions.length===1){activeExhibition=eventOptions[0];exhibitionSelectionError='';eventDrawerId='';eventDrawerReady=false;}
      else if(currentEvents.length){activeExhibition=null;eventDrawerId='';eventDrawerReady=false;exhibitionSelectionError=eventOptions.length?'Select your exhibition before adding products.':currentEvents.length>1&&currentEvents.every(e=>e.stockScopeVersion!==1)?'More than one exhibition is active today. Ask management to close the incorrect event before exhibition billing.':'No active exhibition is assigned to you.';}
      else {
        const legacy=cfg.activeExhibition, eventData=legacy&&typeof legacy==='object'?legacy as Record<string,unknown>:null;
        const eventStart=String(eventData?.startDate??''),eventEnd=String(eventData?.endDate??'');
        const alreadyManaged=configuredEvents.some(event=>sameLegacyExhibition(event as unknown as Record<string,unknown>,eventData));
        activeExhibition=!alreadyManaged&&eventData?.enabled===true&&eventStart&&eventEnd&&eventToday>=eventStart&&eventToday<=eventEnd?{name:String(eventData.name??''),venue:String(eventData.venue??''),city:String(eventData.city??''),state:String(eventData.state??''),pincode:String(eventData.pincode??''),startDate:eventStart,endDate:eventEnd}:null;
        exhibitionSelectionError='';eventDrawerId='';eventDrawerReady=false;
      }
      products = productSnap.docs.map(d => {
        const v = d.data();
        return {
          id: d.id, sku: String(v.sku ?? ''), name: String(v.name ?? ''), category: String(v.category ?? 'General'), subcategory: String(v.subcategory ?? ''), imageUrl: String(v.imageUrl ?? ''),
          unit: String(v.unit ?? 'pcs'), gstRate: Number(v.gstRate ?? 0), hsn: String(v.hsnCode ?? v.hsn ?? ''),
          retailPrice: Number(v.retailPrice ?? 0), b2bPrice: Number(v.b2bPrice ?? 0),
          onlinePrice: Number(v.onlinePrice ?? 0), purchaseCost: Number(v.purchaseCost ?? 0), piecesPerPack: Number(v.piecesPerPack ?? 0), piecePrice: Number(v.piecePrice ?? 0), barcode: String(v.barcode ?? ''),
          status: String(v.status ?? 'active')
        };
      }).filter(p => p.status === 'active').sort((a,b) => a.name.localeCompare(b.name));
      batches = batchSnap.docs.map(d => {
        const v = d.data();
        return {
          id: d.id, productId: String(v.productId ?? ''), batchNo: String(v.batchNo ?? ''),
          remainingQty: Number(v.remainingQty ?? 0), expiryDate: String(v.expiryDate ?? ''),
          receivedDate: String(v.receivedDate ?? ''), status: String(v.status ?? 'active'),warehouseId:v.warehouseId,warehouseType:v.warehouseType,exhibitionId:v.exhibitionId
        };
      });
      customers = customerSnap.docs.map(d => {
        const v = d.data();
        return { id:d.id, name:String(v.name ?? ''), mobile:String(v.mobile ?? ''), alternateMobile:String(v.alternateMobile ?? ''), type:String(v.type ?? 'retail'),
          gstin:String(v.gstin ?? ''), billingAddress:String(v.billingAddress ?? ''), shippingAddress:String(v.shippingAddress ?? ''),
          city:String(v.city ?? ''), state:String(v.state ?? ''), stateCode:String(v.stateCode ?? ''), status:String(v.status ?? 'active') };
      }).filter(c => c.status === 'active').sort((a,b) => a.name.localeCompare(b.name));

      if(hasScopedEvents&&!expoAttempt){restoreWorkingExpo(currentUid);void recoverExhibitionAttempt();try{const claim=JSON.parse(sessionStorage.getItem('wellwith-exhibition-held-claim-v1:'+currentUid)??'null');if(claim?.heldBillId&&claim.eventId&&!cart.length&&!localStorage.getItem('wellwith-exhibition-payment-attempt-v1:'+currentUid))void resumeHeldBill({id:claim.heldBillId,eventId:claim.eventId,channel:'exhibition'} as HeldBill);}catch{error='Previous exhibition held bill requires recovery.';}}

    } catch (e) {
      if(current())error=e instanceof Error?e.message:'Unable to load POS data.';
    } finally {if(current())loading=false;}
  }

  async function loadCrmSuggestions(){
    if(!db||!authorized||loading||crmSearchReady||crmSearchLoading||!canAccessModule(currentRole,'crm'))return;
    const uid=auth?.currentUser?.uid,actor=actorEpoch,epoch=loadEpoch,attempt=++crmSearchEpoch,role=currentRole;
    if(!uid)return;
    const current=()=>sameActor(uid,actor)&&epoch===loadEpoch&&attempt===crmSearchEpoch&&currentRole===role&&authorized;
    crmSearchLoading=true;crmSearchError='';
    try{
      const scope=role==='telecaller'?query(collection(db,'leads'),where('assignedToUid','==',uid)):query(collection(db,'leads'));
      const leadSnap=await getDocs(scope);if(!current())return;
      crmLeads = leadSnap.docs.map(d => {
        const v = d.data();
        return { id:d.id, leadNo:String(v.leadNo ?? d.id), assignedToUid:String(v.assignedToUid ?? ''), assignedToName:String(v.assignedTo ?? ''),
          campaignId:String(v.campaignId ?? ''), campaignCode:String(v.campaignCode ?? ''), campaignName:String(v.campaignName ?? ''),
          customerId:String(v.customerId ?? ''), name:String(v.name ?? ''), mobile:String(v.mobile ?? ''), alternateMobile:String(v.alternateMobile ?? ''),
          email:String(v.email ?? ''), customerType:String(v.customerType ?? 'online'), source:String(v.source ?? ''), interest:String(v.interest ?? ''),
          address:String(v.address ?? ''), city:String(v.city ?? ''), state:String(v.state ?? ''), pincode:String(v.pincode ?? ''), postOffice:String(v.postOffice ?? ''), stage:String(v.stage ?? 'new') };
      }).filter(l => isOpenCrmStage(l.stage) && (!isTelecaller || l.assignedToUid === uid));
      crmSearchReady=true;
    }catch(e){if(current())crmSearchError=e instanceof Error?e.message:'CRM suggestions unavailable.';}
    finally{if(current())crmSearchLoading=false;}
  }
  $effect(()=>{if(channelChosen&&customerSearch.trim()&&authorized&&!loading&&!editingExistingInvoice&&!walkInSale&&!selectedCustomerId&&!selectedCrmLeadId&&!crmSearchReady&&!crmSearchLoading&&!crmSearchError&&canAccessModule(currentRole,'crm'))untrack(()=>void loadCrmSuggestions());});

  async function refreshHeldBills() {
    if (!db || !authorized) return;
    const uid=auth?.currentUser?.uid,epoch=actorEpoch;
    try {
      if(hasScopedEvents&&functions){const result=(await httpsCallable<{action:'listForStaff'},{bills:HeldBill[]}>(functions,'saveHeldPosBill')({action:'listForStaff'})).data;if(!sameActor(uid,epoch))return;if(!Array.isArray(result.bills))throw Error('Held list was not confirmed.');heldBills=result.bills.sort((a,b)=>(a.createdAtMs??0)-(b.createdAtMs??0));}
      else {const snap = await getDocs(query(collection(db, 'posHeldBills'), where('status', '==', 'held')));
      if(!sameActor(uid,epoch))return;heldBills = snap.docs.map(d => ({ id: d.id, ...d.data() } as HeldBill)).sort((a,b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));}
    } catch (e) {if(sameActor(uid,epoch))error=e instanceof Error?e.message:'Unable to load held bills.';}
  }
  type HeldDraft={channel:Channel;eventId?:string;priorHeldId?:string;customerName:string;customerMobile:string;customerId:string;walkInSale:boolean;shippingAddress:string;shippingCity:string;shippingState:string;shippingPincode:string;shippingPostOffice:string;cart:NonNullable<HeldBill['cart']>};
  type HeldRequest={requestId:string;bill:HeldDraft};
  let pendingHeld=$state<{uid:string;payload:HeldRequest}|null>(null);
  let heldRecoveryBlocked=$state(false);
  const heldKey=(uid:string)=>'wellwith-pos-held-v1:'+uid;
  const heldPending=()=>!!pendingHeld||heldRecoveryBlocked||holdingBill;
  function heldSnapshot():HeldDraft{return {channel,...(scopeExhibition()&&activeExhibition?.id?{eventId:activeExhibition.id,...(resumedExhibitionHeldId?{priorHeldId:resumedExhibitionHeldId}:{})}:{}),customerName:customerName.trim(),customerMobile:customerMobile.trim(),customerId:selectedCustomerId||'',walkInSale,shippingAddress,shippingCity,shippingState,shippingPincode,shippingPostOffice,cart:cart.map(row=>({productId:row.product.id,qty:row.qty,masterPrice:row.masterPrice,unitPrice:row.unitPrice,isFree:row.isFree===true,saleUnit:row.saleUnit}))};}
  function restoreHeld(uid:string){
    pendingHeld=null;heldRecoveryBlocked=false;
    try{const raw=sessionStorage.getItem(heldKey(uid));if(!raw)return;const p=JSON.parse(raw) as {uid:string;payload:HeldRequest};
      if(p?.uid!==uid||!p.payload||typeof p.payload.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.payload.requestId)||!p.payload.bill||!Array.isArray(p.payload.bill.cart)||p.payload.bill.cart.length<1||p.payload.bill.cart.length>200)throw new Error('Invalid held bill marker');
      pendingHeld=p;
    }catch{heldRecoveryBlocked=true;}
  }
  async function holdCurrentBill(){
    if(expoPending()){error='Recover your original exhibition payment before holding a bill.';return;}
    if(!channelChosen||!functions||!auth?.currentUser||!authorized||!cart.length||editingExistingInvoice||heldPending()||saving||offlineSyncRunnerActive||resumingHeldBillId)return;
    if(hasPendingStoreCash()){error='Reconcile the previous POS receipt before holding this bill.';return;}
    const uid=auth.currentUser.uid,p={uid,payload:{requestId:crypto.randomUUID(),bill:heldSnapshot()}};
    try{sessionStorage.setItem(heldKey(uid),JSON.stringify(p));}
    catch{error='Bill not held: browser recovery storage unavailable. Current cart is unchanged.';return;}
    pendingHeld=p;await submitHeld();
  }
  async function submitHeld(){
    if(!functions||!authorized||!pendingHeld||holdingBill||saving||loading||offlineSyncRunnerActive||auth?.currentUser?.uid!==pendingHeld.uid)return;
    if(hasPendingStoreCash()){error='Reconcile the previous POS receipt before holding this bill.';return;}
    const p=$state.snapshot(pendingHeld);holdingBill=true;error='';notice='';
    try{
      const result=await httpsCallable<HeldRequest,{saved:boolean;heldBillId:string;available:boolean}>(functions,'saveHeldPosBill')(p.payload);
      if(!result.data.saved||!result.data.heldBillId||typeof result.data.available!=='boolean')throw new Error('Held bill not confirmed.');
      sessionStorage.removeItem(heldKey(p.uid));if(auth?.currentUser?.uid!==p.uid)return;
      pendingHeld=null;
      const same=!editingExistingInvoice&&JSON.stringify(heldSnapshot())===JSON.stringify(p.payload.bill);
      if(p.payload.bill.priorHeldId){sessionStorage.removeItem('wellwith-exhibition-held-claim-v1:'+p.uid);resumedExhibitionHeldId='';}
      if(same){cart=[];customerName='';customerMobile='';customerAlternateMobile='';customerSearch='';selectedCustomerId='';selectedCrmLeadId='';walkInSale=false;shippingAddress='';shippingCity='';shippingState='';shippingPincode='';shippingPostOffice='';mobileCartOpen=false;resetBillChoices();}
      await refreshHeldBills();
      notice=result.data.available?'Bill held. No invoice number used and no stock deducted.':'Previous bill was held but is no longer in the held list. Check with the team before recreating it.';
      if(cart.length&&!same)notice+=' Current cart was kept unchanged.';
    }catch(e){
      if(auth?.currentUser?.uid!==p.uid)return;
      const c=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/already-exists','functions/resource-exhausted'].includes(c??'')){try{sessionStorage.removeItem(heldKey(p.uid));pendingHeld=null;error=e instanceof Error?e.message:'Bill not held. Review the cart.';}catch{error='Unable to clear the saved held-bill request. Retry unchanged.';}}
      else error='Held bill outcome not confirmed. Retry the same saved request.';
    }finally{holdingBill=false;}
  }
  async function resumeHeldBill(held: HeldBill) {
    if (!db || !auth?.currentUser || !authorized || resumingHeldBillId || heldPending() || heldDiscardPending()) return;
    if (hasPendingStoreCash()) { error = 'Reconcile the previous POS receipt before resuming a different bill.'; return; }
    if (cart.length) { error = 'Hold or clear the current bill before resuming another bill.'; return; }
    const uid=auth.currentUser.uid,epoch=actorEpoch;resumingHeldBillId=held.id;error='';
    try {
      let data:Record<string,any>;
      if(held.eventId){
        if(!functions||connectivityState!=='online')throw Error('Reconnect to resume this exhibition bill.');
        const event=eventOptions.find(e=>e.id===held.eventId);if(!event)throw Error('Original exhibition is no longer assigned or active.');
        const key='wellwith-exhibition-held-claim-v1:'+uid;
        const stored=sessionStorage.getItem(key);let claim:{action:'claimExhibition';eventId:string;heldBillId:string;requestId:string};
        if(stored){claim=JSON.parse(stored);if(claim.heldBillId!==held.id||claim.eventId!==held.eventId)throw Error('Recover the previously claimed exhibition bill first.');}
        else{claim={action:'claimExhibition',eventId:held.eventId,heldBillId:held.id,requestId:crypto.randomUUID()};sessionStorage.setItem(key,JSON.stringify(claim));}
        const result=(await httpsCallable<typeof claim,{heldBillId:string;eventId:string;draft:Record<string,any>}>(functions,'saveHeldPosBill')(claim)).data;
        if(!sameActor(uid,epoch))return;
        if(result.heldBillId!==held.id||result.eventId!==held.eventId||result.draft?.eventId!==held.eventId)throw Error('Held bill claim not confirmed.');
        data=result.draft;activeExhibition=event;eventDrawerId='';eventDrawerReady=false;exhibitionSelectionError='';
      }else{
        const snap=await getDoc(doc(db,'posHeldBills',held.id));if(!sameActor(uid,epoch))return;
        if(!snap.exists()||snap.data().status!=='held')throw Error('This held bill is no longer available. Refresh the list.');
        data=snap.data();if(data.channel==='exhibition'&&hasScopedEvents)throw Error('This older held exhibition bill has no event ID. Ask management to review it before billing.');
      }
      const restored: CartLine[] = (Array.isArray(data.cart) ? data.cart : []).map((line: any) => {
        const product = products.find(p => p.id === String(line.productId));
        if (!product || product.status !== 'active') throw new Error('A product in this bill is no longer active.');
        const saleUnit = line.saleUnit === 'piece' ? 'piece' : 'pack';
        const qty = Number(line.qty), unitPrice = Number(line.unitPrice), masterPrice = Number(line.masterPrice);
        if (!Number.isInteger(qty) || qty <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(masterPrice)) throw new Error('A saved bill line is invalid.');
        if (saleUnit === 'piece' && (!Number.isInteger(product.piecesPerPack) || product.piecesPerPack < 2)) throw new Error(product.name + ' no longer supports piece billing.');
        return { product, qty, masterPrice, unitPrice, isFree: line.isFree === true, saleUnit };
      });
      if (!restored.length) throw new Error('This held bill contains no products.');
      if(!['store','online','b2b','exhibition'].includes(String(data.channel)))throw new Error('The held bill has no recognised sales channel. Review before resuming.');
      for (const row of restored) if (!held.eventId&&row.qty * stockFactor(row) > availableFor(row.product.id,data.channel as Channel) + 0.0000001) throw new Error('Insufficient current stock for ' + row.product.name + '. Refresh inventory before resuming.');
      resetBillChoices();channel=data.channel;channelChosen=true;void refreshNextInvoicePreview();cart = restored; customerName = String(data.customerName ?? ''); customerMobile = String(data.customerMobile ?? ''); selectedCustomerId = String(data.customerId ?? ''); selectedCrmLeadId = ''; walkInSale = data.walkInSale === true; shippingAddress = String(data.shippingAddress ?? ''); shippingCity = String(data.shippingCity ?? ''); shippingState = String(data.shippingState ?? ''); shippingPincode = String(data.shippingPincode ?? ''); shippingPostOffice = String(data.shippingPostOffice ?? '');
      if(!held.eventId)await deleteDoc(doc(db, 'posHeldBills', held.id));else resumedExhibitionHeldId=held.id;if(!sameActor(uid,epoch))return;heldBills = heldBills.filter(item => item.id !== held.id); notice = 'Bill resumed. Review customer details and prices before checkout.';
    } catch (e) {if(sameActor(uid,epoch))error=e instanceof Error?e.message:'Unable to resume held bill.';} finally { resumingHeldBillId = ''; }
  }
  // Discard remains a shared POS draft action. Its own recovery marker contains
  // only opaque draft ID, reviewed version and request ID, never customer/cart.
  type HeldDiscardRequest={action:'discard';heldBillId:string;eventId?:string;version:string;requestId:string};
  type PendingHeldDiscard={uid:string;payload:HeldDiscardRequest};
  let pendingHeldDiscard=$state<PendingHeldDiscard|null>(null),heldDiscardBusy=$state(false),heldDiscardBlocked=$state(false),heldDiscardError=$state('');
  let heldDiscardEpoch=0;
  const heldDiscardKey=(uid:string)=>'wellwith-pos-held-discard-v1:'+uid;
  const heldDiscardPending=()=>heldDiscardBusy||!!pendingHeldDiscard||heldDiscardBlocked;
  const heldDiscardId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
  const heldDiscardVersion=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  function restoreHeldDiscard(uid?:string){
    heldDiscardEpoch++;pendingHeldDiscard=null;heldDiscardBusy=false;heldDiscardBlocked=false;heldDiscardError='';
    if(!uid)return;
    try{const raw=sessionStorage.getItem(heldDiscardKey(uid));if(!raw)return;
      const p=JSON.parse(raw) as PendingHeldDiscard;
      if(!p||Object.keys(p).sort().join(',')!=='payload,uid'||p.uid!==uid||!p.payload||!['action,heldBillId,requestId,version','action,eventId,heldBillId,requestId,version'].includes(Object.keys(p.payload).sort().join(','))||p.payload.action!=='discard'||!heldDiscardId(p.payload.heldBillId)||!heldDiscardVersion(p.payload.version)||typeof p.payload.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(p.payload.requestId))throw new Error('Invalid discard recovery marker.');
      pendingHeldDiscard=p;
    }catch{heldDiscardBlocked=true;}
  }
  function discardSession(uid:string,epoch:number){return auth?.currentUser?.uid===uid&&heldDiscardEpoch===epoch;}
  function canSubmitHeldDiscard(){return !!functions&&!!auth?.currentUser&&authorized&&canAccessModule(currentRole,'pos')&&!loading&&!saving&&connectivityState==='online'&&!resumingHeldBillId&&!heldPending();}
  function clearHeldDiscard(p:PendingHeldDiscard){
    // Do not erase a different marker that another session restored or saved.
    if(sessionStorage.getItem(heldDiscardKey(p.uid))!==JSON.stringify(p))throw new Error('Discard recovery marker changed.');
    sessionStorage.removeItem(heldDiscardKey(p.uid));pendingHeldDiscard=null;
  }
  async function submitHeldDiscard(){
    if(!functions||!canSubmitHeldDiscard()||heldDiscardBusy||heldDiscardBlocked||!pendingHeldDiscard||pendingHeldDiscard.uid!==auth?.currentUser?.uid)return;
    const p=$state.snapshot(pendingHeldDiscard),epoch=heldDiscardEpoch;
    heldDiscardBusy=true;heldDiscardError='';
    try{
      const r=(await httpsCallable<HeldDiscardRequest,{heldBillId:string;discarded:boolean;replayed:boolean}>(functions,'saveHeldPosBill')(p.payload)).data;
      if(!discardSession(p.uid,epoch))return;
      if(r?.discarded!==true||r.heldBillId!==p.payload.heldBillId||typeof r.replayed!=='boolean')throw new Error('Discard not confirmed.');
      clearHeldDiscard(p);heldBills=heldBills.filter(item=>item.id!==p.payload.heldBillId);notice='Held bill discarded.';
    }catch(e){
      if(!discardSession(p.uid,epoch))return;
      const code=(e as {code?:string})?.code;
      // A definitive fresh stale/missing rejection means this request did not
      // commit (the backend checks its receipt first). No automatic re-review.
      if(['functions/not-found','functions/failed-precondition'].includes(code??'')){
        try{clearHeldDiscard(p);heldDiscardError='Held bill changed or is no longer available. Refresh and review before discarding.';
          await refreshHeldBills();
        }
        catch{heldDiscardError='Unable to clear discard recovery. Retry the same request.';}
      }else heldDiscardError='Discard outcome not confirmed. Retry the same saved request.';
    }finally{if(discardSession(p.uid,epoch))heldDiscardBusy=false;}
  }
  async function discardHeldBill(held: HeldBill) {
    if(!functions||!canSubmitHeldDiscard()||heldDiscardPending())return;
    const uid=auth!.currentUser!.uid,epoch=heldDiscardEpoch;
    heldDiscardBusy=true;heldDiscardError='';
    try{
      const reviewed=(await httpsCallable<{action:'reviewDiscard';heldBillId:string;eventId?:string},{heldBillId:string;version:string}>(functions,'saveHeldPosBill')({action:'reviewDiscard',heldBillId:held.id,...(held.eventId?{eventId:held.eventId}:{})})).data;
      if(!discardSession(uid,epoch)||!canSubmitHeldDiscard())return;
      if(reviewed?.heldBillId!==held.id||!heldDiscardVersion(reviewed.version))throw new Error('Held bill review was unavailable.');
      if(!confirm('Discard this held bill? No invoice or stock movement will be created.'))return;
      if(!discardSession(uid,epoch)||!canSubmitHeldDiscard())return;
      const p:PendingHeldDiscard={uid,payload:{action:'discard',heldBillId:held.id,version:reviewed.version,requestId:crypto.randomUUID(),...(held.eventId?{eventId:held.eventId}:{})}};
      try{sessionStorage.setItem(heldDiscardKey(uid),JSON.stringify(p));}
      catch{heldDiscardBlocked=true;heldDiscardError='Discard not sent: recovery storage is unavailable.';return;}
      pendingHeldDiscard=p;
    }catch(e){if(discardSession(uid,epoch))heldDiscardError=e instanceof Error?e.message:'Unable to review held bill.';}
    finally{if(discardSession(uid,epoch))heldDiscardBusy=false;}
    if(discardSession(uid,epoch)&&pendingHeldDiscard)await submitHeldDiscard();
  }

  function chooseCustomer(customer: Customer) {
    walkInSale = false;
    selectedCrmLeadId = '';
    appliedCrmLeadId = ''; appliedCrmLeadNo = ''; appliedCrmAssignedToUid = ''; appliedCrmAssignedToName = ''; appliedCrmCampaignId = ''; appliedCrmCampaignCode = ''; appliedCrmCampaignName = '';
    selectedCustomerId = customer.id;
    customerName = customer.name;
    customerMobile = customer.mobile;
    customerAlternateMobile = customer.alternateMobile ?? '';
    customerSearch = customer.name;
    shippingAddress = customer.shippingAddress || customer.billingAddress || '';
    shippingCity = customer.city || '';
    shippingState = customer.state || '';
    shippingPincode = '';
    shippingPostOffice = '';
    error = '';
  }

  function chooseInvoiceEditCustomer(customer: Customer) {
    if (invoiceEditPaid || invoiceEditSale?.customerId) return;
    chooseCustomer(customer);
    invoiceEditCustomerAddress = customer.billingAddress ?? '';
    invoiceEditCustomerState = customer.state ?? '';
    invoiceEditCustomerStateCode = customer.stateCode ?? '';
    invoiceEditCustomerGstin = customer.gstin ?? '';
    invoiceEditError = '';
  }

  function clearInvoiceEditCustomer() {
    if (invoiceEditSale?.customerId || invoiceEditPaid) return;
    selectedCustomerId = '';
    customerSearch = '';
    customerName = '';
    customerMobile = '';
    customerAlternateMobile = '';
    invoiceEditCustomerAddress = '';
    invoiceEditCustomerState = '';
    invoiceEditCustomerStateCode = '';
    invoiceEditCustomerGstin = '';
    shippingAddress = '';
    shippingCity = '';
    shippingState = '';
    shippingPincode = '';
    shippingPostOffice = '';
  }

  function chooseCrmLead(lead: CrmLeadOption) {
    walkInSale = false;
    selectedCrmLeadId = lead.id;
    appliedCrmLeadId = lead.id;
    appliedCrmLeadNo = lead.leadNo;
    appliedCrmAssignedToUid = lead.assignedToUid;
    appliedCrmAssignedToName = lead.assignedToName;
    appliedCrmCampaignId = lead.campaignId;
    appliedCrmCampaignCode = lead.campaignCode;
    appliedCrmCampaignName = lead.campaignName;
    if(isTelecaller&&channel!=='online')resetBillChoices();
    selectedCustomerId = '';
    customerName = lead.name;
    customerMobile = lead.mobile;
    customerAlternateMobile = lead.alternateMobile || '';
    customerSearch = lead.name;
    shippingAddress = lead.address || '';
    shippingCity = lead.city || '';
    shippingState = lead.state || '';
    shippingPincode = lead.pincode || '';
    shippingPostOffice = lead.postOffice || '';
    error = '';
    notice = `CRM opportunity ${lead.leadNo} selected. Add products and complete the bill using the selected sales channel.`;
  }

  function startWalkInSale() {
    selectedCustomerId = '';
    selectedCrmLeadId = '';
    appliedCrmLeadId = ''; appliedCrmLeadNo = ''; appliedCrmAssignedToUid = ''; appliedCrmAssignedToName = ''; appliedCrmCampaignId = ''; appliedCrmCampaignCode = ''; appliedCrmCampaignName = '';
    customerName = '';
    customerMobile = '';
    customerAlternateMobile = '';
    customerSearch = '';
    shippingAddress = '';
    shippingCity = '';
    shippingState = '';
    shippingPincode = '';
    shippingPostOffice = '';
    walkInSale = true;
    showCustomerDetails = false;
    error = '';
    notice = 'Walk-in sale selected. No Customer Master record or CRM follow-up will be created.';
  }

  function clearCustomer() {
    quickCustomerError='';
    walkInSale = false;
    selectedCustomerId = '';
    selectedCrmLeadId = '';
    appliedCrmLeadId = ''; appliedCrmLeadNo = ''; appliedCrmAssignedToUid = ''; appliedCrmAssignedToName = ''; appliedCrmCampaignId = ''; appliedCrmCampaignCode = ''; appliedCrmCampaignName = '';
    customerName = '';
    customerMobile = '';
    customerAlternateMobile = '';
    customerSearch = '';
    shippingAddress = '';
    shippingCity = '';
    shippingState = '';
    shippingPincode = '';
    shippingPostOffice = '';
  }

  function handleShippingPinInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    shippingPincode = input.value.replace(/\D/g, '').slice(0, 6);
    shippingPostOffice = '';
  }

  function stopCameraBarcodeScanner() {
    if (scannerFrame) cancelAnimationFrame(scannerFrame);
    scannerFrame = 0;
    scannerBusy = false;
    scannerLastCode = '';
    scannerLastSeenAt = 0;
    if (scannerStream) {
      scannerStream.getTracks().forEach(track => track.stop());
      scannerStream = null;
    }
    if (scannerVideo) scannerVideo.srcObject = null;
    cameraScannerOpen = false;
  }

  async function scanCameraFrame(detector: BarcodeDetectorLike) {
    if (!cameraScannerOpen || !scannerVideo || scannerBusy) {
      if (cameraScannerOpen) scannerFrame = requestAnimationFrame(() => scanCameraFrame(detector));
      return;
    }
    if (!channelChosen||!authorized)return;
    const uid=auth?.currentUser?.uid,epoch=actorEpoch,choice=previewEpoch;
    if (scannerVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      scannerBusy = true;
      try {
        const results=await detector.detect(scannerVideo);
        if(!sameActor(uid,epoch)||!cameraScannerOpen||!channelChosen||choice!==previewEpoch)return;
        const raw = results.find(item => typeof item.rawValue === 'string' && item.rawValue.trim())?.rawValue?.trim();
        const now = Date.now();
        if (raw) {
          const normalized = raw.toLowerCase();
          // A barcode held in view is processed once. It becomes eligible again
          // only after it leaves the camera frame for a short interval.
          if (normalized !== scannerLastCode) {
            scannerLastCode = normalized;
            scannerLastSeenAt = now;
            const matched = products.find(product =>
              String(product.barcode ?? '').trim().toLowerCase() === normalized
              || String(product.sku ?? '').trim().toLowerCase() === normalized
            );
            if (matched) {
              const previousQty = cart.find(row => row.product.id === matched.id)?.qty ?? 0;
              addProduct(matched);
              const nextQty = cart.find(row => row.product.id === matched.id)?.qty ?? 0;
              if (nextQty > previousQty) {
                scannerAddedCount += 1;
                cameraScannerMessage = `Added ${matched.name}. ${scannerAddedCount} scan${scannerAddedCount === 1 ? '' : 's'} added this session. Move the barcode away, then scan the next product.`;
              } else {
                cameraScannerMessage = error || `Could not add ${matched.name}. Check its price and available stock.`;
              }
            } else {
              cameraScannerMessage = `Barcode ${raw} was scanned, but no matching Product Master barcode or SKU was found.`;
            }
          } else {
            scannerLastSeenAt = now;
          }
        } else if (scannerLastCode && now - scannerLastSeenAt > 700) {
          scannerLastCode = '';
          cameraScannerMessage = 'Ready for the next barcode.';
        }
      } catch {
        cameraScannerError = 'The camera could not read this barcode. Adjust the distance and lighting, then try again.';
        stopCameraBarcodeScanner();
        return;
      } finally {
        scannerBusy = false;
      }
    }
    if (cameraScannerOpen) scannerFrame = requestAnimationFrame(() => scanCameraFrame(detector));
  }

  async function startCameraBarcodeScanner() {
    if(!channelChosen||loading||!authorized){error='Choose sales channel first.';return;}
    const uid=auth?.currentUser?.uid,epoch=actorEpoch,choice=previewEpoch;
    const same=()=>sameActor(uid,epoch)&&channelChosen&&choice===previewEpoch;
    cameraScannerError = '';
    cameraScannerMessage = 'Scan products one after another. Move each barcode out of view before scanning the next.';
    scannerAddedCount = 0;
    scannerLastCode = '';
    scannerLastSeenAt = 0;
    const browserWindow = window as Window & { BarcodeDetector?: BarcodeDetectorConstructor };
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraScannerError = 'Camera access is unavailable. Open WELLWITH OS over HTTPS or localhost on a supported browser.';
      cameraScannerOpen = true;
      return;
    }
    if (!browserWindow.BarcodeDetector) {
      cameraScannerError = 'This browser does not support native barcode scanning. Use Chrome on Android or a Bluetooth barcode scanner.';
      cameraScannerOpen = true;
      return;
    }
    try {
      const requestedFormats = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
      const browserFormats = browserWindow.BarcodeDetector.getSupportedFormats
        ? await browserWindow.BarcodeDetector.getSupportedFormats()
        : requestedFormats;
      const supportedFormats = requestedFormats.filter(format => browserFormats.includes(format));
      if (!supportedFormats.length) throw new Error('This browser does not support common retail barcode formats.');
      const detector = new browserWindow.BarcodeDetector({ formats: supportedFormats });
      if(!same())return;
      const stream=await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      if(!same()){stream.getTracks().forEach(track=>track.stop());return;}
      scannerStream=stream;cameraScannerOpen=true;
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      if (!scannerVideo) throw new Error('Camera preview could not be initialized.');
      scannerVideo.srcObject = scannerStream;
      await scannerVideo.play();
      scannerFrame = requestAnimationFrame(() => scanCameraFrame(detector));
    } catch (scanError) {
      if(!same())return;
      const detail = scanError instanceof Error ? scanError.message : '';
      cameraScannerError = detail.toLowerCase().includes('permission')
        ? 'Camera permission was denied. Allow camera access in your browser settings and try again.'
        : `Unable to start the camera${detail ? `: ${detail}` : '.'}`;
      stopCameraBarcodeScanner();
      cameraScannerOpen = true;
    }
  }

  onDestroy(() => {
    crmSearchEpoch++;
    clearSaleConfirmation();
    heldDiscardEpoch++;
    quickCustomerDestroyed=true;
    window.removeEventListener('storage',handleStoreCashStorage);
    stopCameraBarcodeScanner();
    connectivityMonitor?.stop();
    connectivityMonitor = null;
    if (offlineSyncRetryInterval) clearInterval(offlineSyncRetryInterval);
    offlineSyncRetryInterval = null;
    document.removeEventListener('visibilitychange', handleOfflineResume);
  });

  function handleProductSearchKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    if(!channelChosen){event.preventDefault();error='Choose sales channel first.';return;}
    const scanned = queryText.trim().toLowerCase();
    if (!scanned) return;
    const exactMatch = products.find(product =>
      String(product.barcode ?? '').trim().toLowerCase() === scanned
      || String(product.sku ?? '').trim().toLowerCase() === scanned
    );
    if (exactMatch) {
      event.preventDefault();
      addProduct(exactMatch);
      queryText = '';
    }
  }

  function addProduct(product: Product, saleUnit: 'pack' | 'piece' = 'pack') {
    if(expoPending()){error='Recover the original exhibition bill before changing its items or payment.';return;}
    if(!channelChosen||loading||!authorized){error='Choose sales channel first.';return;}
    const editPaid = editingExistingInvoice && Number(invoiceEditSale?.paidAmount ?? (['credit', 'cod'].includes(String(invoiceEditSale?.paymentMode ?? '').toLowerCase()) ? 0 : invoiceEditSale?.total ?? 0)) > 0;
    if (editPaid) { invoiceEditError = 'Product and quantity changes are locked on invoices with recorded payment.'; return; }
    error = ''; notice = '';
    const piecesPerPack = Number(product.piecesPerPack) || 0;
    if (saleUnit === 'piece' && (!Number.isInteger(piecesPerPack) || piecesPerPack < 2 || Number(product.piecePrice) <= 0)) { error = `Individual piece selling is not configured for ${product.name}. Set pieces per pack and piece price in Product Master.`; return; }
    const price = saleUnit === 'piece' ? Number(product.piecePrice) : priceFor(product);
    if (price <= 0) { error = `A ${channel} price is not configured for ${product.name}. Update Product Master first.`; return; }
    const available = availableFor(product.id);
    const existing = cart.find(row => row.product.id === product.id);
    if (existing && existing.saleUnit !== saleUnit) { error = `Remove the existing ${existing.saleUnit} line for ${product.name} before adding it in ${saleUnit} units.`; return; }
    const currentStock = existing ? existing.qty * stockFactor(existing) : 0;
    const requestedStock = saleUnit === 'piece' ? 1 / piecesPerPack : 1;
    if (currentStock + requestedStock > available + 0.0000001) { error = `Insufficient stock for ${product.name}. Available: ${saleUnit === 'piece' ? Math.floor(available * piecesPerPack) + ' pieces' : available + ' ' + product.unit}.`; return; }
    if (existing) cart = cart.map(row => row.product.id === product.id ? { ...row, qty: row.qty + 1 } : row);
    else {const p=priorPrice(product.id,saleUnit);cart = [...cart, { product, qty: 1, masterPrice: price, unitPrice:p?.price??price, saleUnit,...(p?{previousPriceContext,previousAppliedPrice:p.price}:{}) }];}
  }

  function changeSellingPrice(productId: string, rawValue: string) {
    if(expoPending()){error='Recover the original exhibition bill before changing its items or payment.';return;}
    if (editingExistingInvoice && Number(invoiceEditSale?.paidAmount ?? (['credit', 'cod'].includes(String(invoiceEditSale?.paymentMode ?? '').toLowerCase()) ? 0 : invoiceEditSale?.total ?? 0)) > 0) { invoiceEditError = 'Price changes are locked on invoices with recorded payment.'; return; }
    const value = Number(rawValue);
    if (!Number.isFinite(value) || value <= 0 || value > 10000000) { error = 'Enter a valid selling price greater than zero.'; return; }
    cart = cart.map(row => row.product.id === productId ? { ...row, isFree: false, unitPrice: Math.round(value * 100) / 100,previousPriceContext:undefined,previousAppliedPrice:undefined } : row);
    error = '';
  }

  function toggleFreeItem(productId: string) {
    if(expoPending()){error='Recover the original exhibition bill before changing its items or payment.';return;}
    if (editingExistingInvoice && Number(invoiceEditSale?.paidAmount ?? (['credit', 'cod'].includes(String(invoiceEditSale?.paymentMode ?? '').toLowerCase()) ? 0 : invoiceEditSale?.total ?? 0)) > 0) { invoiceEditError = 'Free-item changes are locked on invoices with recorded payment.'; return; }
    cart = cart.map(row => row.product.id === productId
      ? { ...row, isFree: !row.isFree, unitPrice: row.isFree ? row.masterPrice : 0,previousPriceContext:undefined,previousAppliedPrice:undefined }
      : row);
    error = '';
  }

  function changeQty(productId: string, next: number) {
    if(expoPending()){error='Recover the original exhibition bill before changing its items or payment.';return;}
    if (editingExistingInvoice && Number(invoiceEditSale?.paidAmount ?? (['credit', 'cod'].includes(String(invoiceEditSale?.paymentMode ?? '').toLowerCase()) ? 0 : invoiceEditSale?.total ?? 0)) > 0) { invoiceEditError = 'Product and quantity changes are locked on invoices with recorded payment.'; return; }
    const row = cart.find(item => item.product.id === productId);
    if (!row) return;
    if(!channelChosen&&next>row.qty){error='Choose sales channel first.';return;}
    if (next <= 0) {cart=cart.filter(item=>item.product.id!==productId);if(!cart.length&&!editingExistingInvoice){resetBillChoices();mobileCartOpen=false;checkoutOpen=false;}return;}
    if ((channel!=='exhibition'||next>row.qty) && next * stockFactor(row) > availableFor(productId) + 0.0000001) { const available = row.saleUnit === 'piece' ? Math.floor(availableFor(productId) * row.product.piecesPerPack) + ' pieces' : availableFor(productId) + ' ' + row.product.unit; error = `Only ${available} available.`; return; }
    cart = cart.map(item => item.product.id === productId ? { ...item, qty: next } : item);
    error = '';
  }

  function changeChannel(next: Channel) {
    if(expoPending()||resumedExhibitionHeldId){error='Complete or hold the original exhibition bill before switching channels.';return;}
    if(!authorized||loading||saving||offlineSyncRunnerActive||invoiceEditSaving||resumingHeldBillId||quickCustomerBusy)return;
    if(isTelecaller&&appliedCrmLeadId&&next!=='online'){error='Select a Customer Master customer for Store or Exhibition billing. Assigned CRM opportunities remain Online.';return;}
    if (next === 'exhibition' && exhibitionSelectionError && !invoiceEditExhibition) { error = exhibitionSelectionError; return; }
    if (next === 'exhibition' && !activeExhibition && !invoiceEditExhibition) { error = 'No active exhibition is configured. Ask management to create and activate an event in Exhibition Desk.'; return; }
    if(channelChosen&&channel!==next&&!editingExistingInvoice)resetBillChoices();
    channel=next;channelChosen=true;
    void refreshNextInvoicePreview();
    paymentConfirmed = false;
    const originalPaidAmount = Number(invoiceEditSale?.paidAmount ?? 0);
    const originalPaidStatus = ['paid', 'partial', 'partially_paid'].includes(String(invoiceEditSale?.paymentStatus ?? '').toLowerCase());
    const originalPaid = originalPaidAmount > 0 ? originalPaidAmount : ((originalPaidStatus || !['credit', 'cod'].includes(String(invoiceEditSale?.paymentMode ?? '').toLowerCase())) ? Number(invoiceEditSale?.total ?? 0) : 0);
    if (!editingExistingInvoice || originalPaid <= 0) {
      cart = cart.map(row => { const price = row.saleUnit === 'piece' ? row.product.piecePrice : priceFor(row.product); return { ...row, masterPrice: price, unitPrice: row.isFree ? 0 : price }; });
    }
    error = '';
  }

  // Demo-only actual POS entry point. The production writer remains unchanged.
  // Require a development build, explicit emulator setup, demo project and
  // localhost to rule out accidentally running this path against live data.
  let atomicDemoFunctionsConnected = false;
  async function completeAtomicDemoCheckout() {
    if (!import.meta.env.DEV || import.meta.env.MODE !== 'atomic-pos-demo' ||
        import.meta.env.VITE_USE_FIREBASE_EMULATOR !== 'true' ||
        !['localhost','127.0.0.1'].includes(location.hostname) ||
        !app?.options.projectId?.startsWith('demo-') || !auth?.currentUser || !functions) {
      error = 'Atomic POS demo requires authenticated local Firebase emulators.'; return;
    }
    if (offlineSyncQueueId) { error = 'Demo checkout does not process existing offline queues.'; return; }
    if (!atomicDemoFunctionsConnected) {
      connectFunctionsEmulator(functions, '127.0.0.1', 15101);
      atomicDemoFunctionsConnected = true;
    }
    const modes = ['Cash','UPI','Card','Bank transfer','Cheque','Split','COD','Credit'];
    if (!modes.includes(paymentMode)) { error = 'Unsupported demo payment mode.'; return; }
    const normalized = normalizeIndianMobile(customerMobile);
    const matched = selectedCustomerId
      ? customers.find(c => c.id === selectedCustomerId)
      : (normalized.length === 10 ? customers.find(c => normalizeIndianMobile(c.mobile) === normalized) : undefined);
    if (selectedCustomerId && !matched) { error = 'Saved customer is unavailable. Refresh before checkout.'; return; }
    if ((customerName.trim() || customerMobile.trim()) && !matched && (normalized.length !== 10 || !customerName.trim())) {
      error = 'This demo needs the complete name and ten-digit mobile for a new customer.'; return;
    }
    const customer = matched
      ? { id:matched.id,mobile:normalizeIndianMobile(matched.mobile) }
      : (normalized.length === 10 && customerName.trim() ? {id:'mobile_'+normalized,mobile:normalized,name:customerName.trim(),alternateMobile:customerAlternateMobile.trim()} : undefined);
    if (customer && customer.mobile.length !== 10) { error = 'Customer mobile requires review.'; return; }
    saving = true;
    const key=checkoutStorageKey(auth.currentUser.uid);
    try {
      const intent: AtomicIntent = {
        offline:false, channel,eventId:channel === 'exhibition' ? (activeExhibition?.id || '') : null,
        saleDate:selectedSaleDate, paymentMode:paymentMode as AtomicIntent['paymentMode'],paymentConfirmed,
        ...(saleDateReason.trim() ? {saleDateReason:saleDateReason.trim()} : {}),
        ...(customer ? {customer} : {}),
        ...(appliedCrmLeadId ? {leadId:appliedCrmLeadId} : {}),
        ...(paymentMode === 'Credit' ? {dueDate:creditDueDate} : {}),
        ...(paymentMode === 'Split' ? {tenders:splitTenders.map(t=>({method:t.method,paise:currencyPaise(Number(t.amount)),reference:t.reference.trim()}))} : {}),
        ...(channel === 'online' ? {shipping:{address:shippingAddress.trim(),city:shippingCity.trim(),state:shippingState.trim(),pincode:shippingPincode.trim(),postOffice:shippingPostOffice.trim()}} : {}),
        lines:cart.map(row=>({productId:row.product.id,quantity:row.qty,saleUnit:row.saleUnit,expectedPaise:currencyPaise(row.masterPrice),finalPaise:currencyPaise(row.unitPrice),isFree:row.isFree===true})),
      };
      const pending=readPendingCheckout(localStorage,key);
      if (pending && pending.fingerprint !== await checkoutFingerprint(intent)) {
        const check=httpsCallable<{statusRequestId:string},CheckoutStatus>(functions,'walkInCheckout');
        const status=(await check({statusRequestId:pending.requestId})).data;
        if (status.status !== 'committed') {
          throw new Error('An earlier checkout may still be in progress. Retry the original bill; do not submit a different one.');
        }
        finishCheckoutAttempt(localStorage,key,pending.requestId,status);
        notice='Previous bill '+status.invoiceNo+' was already recorded. Current cart is unchanged; review and confirm to submit a new bill.';
        return;
      }
      const attempt=await prepareCheckoutAttempt(localStorage,key,intent);
      const call=httpsCallable<typeof attempt,CheckoutReceipt>(functions,'walkInCheckout');
      const result=(await call(attempt)).data;
      if (!result?.invoiceNo || !result?.saleId) throw new Error('Checkout outcome is not confirmed.');
      lastInvoice=result.invoiceNo;
      checkoutOpen=false; paymentConfirmed=false;
      selectedSaleDate=today; saleDateReason='';
      cardTerminalTxnRef=''; cardTerminalRrn=''; cardTerminalApprovalCode=''; cardTerminalLast4='';
      splitTenders=[{method:'Cash',amount:0,reference:''},{method:'UPI',amount:0,reference:''}];
      cart=[]; clearCustomer(); resetBillChoices();
      appliedCrmLeadId=''; appliedCrmLeadNo=''; appliedCrmAssignedToUid=''; appliedCrmAssignedToName=''; appliedCrmCampaignId=''; appliedCrmCampaignCode=''; appliedCrmCampaignName='';
      finishCheckoutAttempt(localStorage,key,attempt.requestId,result);
      notice='Demo sale completed. Invoice '+result.invoiceNo+(result.warning ? ' · '+result.warning : '');
      await refreshNextInvoicePreview();
      await loadData();
    } catch (e) {
      error=e instanceof Error ? e.message : 'Checkout outcome unknown. Retry the same bill only; do not use another writer.';
    } finally { saving=false; }
  }

  function hasPendingStoreCash() {
    if (!storeCashUi || !auth?.currentUser) { pendingReceipt=false; return false; }
    try {
      const uid=auth.currentUser.uid;
      pendingReceipt=hasForeignPendingCheckout(localStorage,uid) || !!readPendingCheckout(localStorage,checkoutStorageKey(uid));
    } catch { pendingReceipt=true; }
    return pendingReceipt;
  }

  function storeCashIntent(forReceiptComparison=false): AtomicIntent|null {
    if (!channelChosen || !storeCashUi || !functions || !auth?.currentUser ||
        (!forReceiptComparison && (!navigator.locks || connectivityState !== 'online' || !navigator.onLine)) || offlineSyncQueueId || editingExistingInvoice ||
        !walkInSale || selectedCustomerId || selectedCrmLeadId || appliedCrmLeadId ||
        customerName.trim() || customerMobile.trim() || customerAlternateMobile.trim() ||
        saleDateReason.trim() || channel !== 'store' || paymentMode !== 'Cash') return null;
    // Do not silently change any legacy shortage/exception workflow. Only
    // positive stock proven by this screen qualifies for the first cutover.
    if (!forReceiptComparison && cart.some(row=>row.qty>availableFor(row.product.id)+0.0000001)) return null;
    try {
      const intent:AtomicIntent={offline:false,channel:'store',eventId:null,saleDate:selectedSaleDate,
        paymentMode:'Cash',paymentConfirmed:forReceiptComparison?true:paymentConfirmed,lines:cart.map(row=>({productId:row.product.id,quantity:row.qty,
          saleUnit:row.saleUnit,expectedPaise:currencyPaise(row.masterPrice),finalPaise:currencyPaise(row.unitPrice),isFree:row.isFree===true}))};
      const currentIndiaDate=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
      return eligibleStoreCashIntent(intent,forReceiptComparison?selectedSaleDate:currentIndiaDate)?intent:null;
    } catch { return null; }
  }

  function clearCommittedStoreCash(receipt:CheckoutReceipt) {
    lastInvoice=receipt.invoiceNo; checkoutOpen=false; mobileCartOpen=false; paymentConfirmed=false;
    selectedSaleDate=today; saleDateReason='';
    cardTerminalTxnRef=''; cardTerminalRrn=''; cardTerminalApprovalCode=''; cardTerminalLast4='';
    splitTenders=[{method:'Cash',amount:0,reference:''},{method:'UPI',amount:0,reference:''}];
    cart=[]; clearCustomer(); resetBillChoices();
    showSaleConfirmation(receipt.invoiceNo);
  }

  function connectStoreCashDemo() {
    if (storeCashDemo && functions && !atomicDemoFunctionsConnected) {
      connectFunctionsEmulator(functions,'127.0.0.1',15101);atomicDemoFunctionsConnected=true;
    }
  }

  async function reconcileStoreCashReceipt() {
    if (!storeCashUi || !functions || !auth?.currentUser || checkingReceipt) return;
    const uid=auth.currentUser.uid;
    checkingReceipt=true;
    try {
      if (hasForeignPendingCheckout(localStorage,uid)) throw new Error('Another operator has an unresolved POS receipt on this device. Sign in as that operator to reconcile it.');
      const key=checkoutStorageKey(uid);
      const pending=readPendingCheckout(localStorage,key);
      if (!pending) { pendingReceipt=false; return; }
      connectStoreCashDemo();
      const call=httpsCallable<{statusRequestId:string},CheckoutStatus>(functions,'storeCashCheckout');
      const status=(await call({statusRequestId:pending.requestId})).data;
      if (auth.currentUser?.uid!==uid) throw new Error('Sign in as the original operator to reconcile this receipt.');
      if (status.status!=='committed') throw new Error('Previous checkout is not confirmed. Retry only the original bill; do not submit a different bill.');
      const intent=storeCashIntent(true);
      const same=!!intent && pending.fingerprint===await checkoutFingerprint(intent);
      finishCheckoutAttempt(localStorage,key,pending.requestId,status); hasPendingStoreCash();
      if (same) { clearCommittedStoreCash(status); }
      else { lastInvoice=status.invoiceNo; checkoutOpen=false; paymentConfirmed=false; notice='Previous bill '+status.invoiceNo+' was already recorded. Review the current cart before confirming any new bill.'; }
      error='';
      await loadData();
    } catch(e) { error=e instanceof Error?e.message:'Receipt verification unavailable. Do not submit a new bill.'; }
    finally { checkingReceipt=false; hasPendingStoreCash(); }
  }

  async function withCheckoutLock(action:()=>Promise<void>) {
    if (!storeCashUi || !navigator.locks) { await action(); return; }
    try {
      await navigator.locks.request('wellwith.pos.checkout.v1',{ifAvailable:true},async lock=>{
        if (!lock) { error='Another checkout is active on this device. Wait for it to finish.';return; }
        await action();
      });
    } catch(e) { error=e instanceof Error?e.message:'Unable to verify the checkout lock. Do not submit another bill.'; }
  }

  async function completeScopedStoreCash(intent:AtomicIntent) {
    if (!functions || !auth?.currentUser) {error='POS checkout service unavailable.';return;}
    const uid=auth.currentUser.uid,key=checkoutStorageKey(uid);
    saving=true;
    let requestId='', newAttempt=false;
    try {
      connectStoreCashDemo();
      const prior=readPendingCheckout(localStorage,key);
      newAttempt=!prior;
      const payload=await prepareCheckoutAttempt(localStorage,key,intent);
      requestId=payload.requestId;hasPendingStoreCash();
      if(auth.currentUser?.uid!==uid)throw Error('Staff account changed. Reconcile as the original operator.');
      const call=httpsCallable<typeof payload,CheckoutReceipt>(functions,'storeCashCheckout');
      const receipt=(await call(payload)).data;
      if (auth.currentUser?.uid!==uid) throw new Error('Your account changed before receipt confirmation. Reconcile as the original operator.');
      finishCheckoutAttempt(localStorage,key,requestId,receipt);
      hasPendingStoreCash();clearCommittedStoreCash(receipt);
      await loadData();
    } catch(e) {
      const code=String((e as {code?:string})?.code??'');
      // A first, definitive pre-commit rejection can safely allow a corrected
      // checkout. An earlier or ambiguous request keeps its marker forever
      // until reconciled, with no fallback to the legacy writer.
      if (newAttempt && requestId && ['functions/failed-precondition','functions/invalid-argument','functions/permission-denied','functions/unauthenticated'].includes(code)) {
        try { clearDefinitivelyRejectedCheckout(localStorage,key,requestId); }
        catch { /* A changed marker remains blocked. */ }
      }
      error=e instanceof Error?e.message:'Checkout outcome unknown. Retry the same bill only.';
    } finally { saving=false; hasPendingStoreCash(); }
  }

  async function completeSale() {
    const uid=auth?.currentUser?.uid,epoch=actorEpoch;
    await withCheckoutLock(async()=>{if(sameActor(uid,epoch))await completeSaleInternal();});
  }

  async function completeSaleInternal() {
    if(quickCustomerBusy){error='Wait for the customer to finish saving.';return;}
    if(heldPending()){error='Confirm the saved held-bill request first.';return;}

    let billingStep = 'validating bill';
    error = ''; notice = '';
    if (!db || !auth?.currentUser || !authorized) { error = 'An active WELLWITH OS staff profile is required to create a sale.'; return; }
    const billingUid=auth.currentUser.uid,billingActorEpoch=actorEpoch;
    const requireBillingActor=()=>{if(!sameActor(billingUid,billingActorEpoch)||!channelChosen||!paymentChosen)throw Error('Staff account or bill choice changed. Check Sales Register before retrying.');};
    const scopedIntent=storeCashIntent();
    if (hasPendingStoreCash()) {
      if (offlineSyncQueueId) { error='Reconcile the previous POS receipt before syncing other orders.'; return; }
      try {
        const uid=auth.currentUser.uid;
        if (hasForeignPendingCheckout(localStorage,uid)) { await reconcileStoreCashReceipt(); return; }
        const pending=readPendingCheckout(localStorage,checkoutStorageKey(uid));
        if (!scopedIntent || !pending || pending.fingerprint!==await checkoutFingerprint(scopedIntent)) { await reconcileStoreCashReceipt(); return; }
      } catch(e) { error=e instanceof Error?e.message:'Previous checkout must be reconciled.';return; }
    }
    if(expoPending()&&(!scopeExhibition()||(expoAttempt?.eventId??expoMarkerEventId)!==activeExhibition?.id)){error='Recover your original exhibition payment before another bill.';return;}
    if(expoRecovering){error='Checking original exhibition payment. Please wait.';return;}
    if(!channelChosen||!paymentChosen){error='Choose the sales channel and payment method first.';return;}
    if(isTelecaller&&appliedCrmLeadId&&channel!=='online'){error='Assigned CRM opportunities remain Online.';return;}
    if (appliedCrmLeadId) {
      try {
        billingStep = 'verifying the CRM lead';
        const leadSnapshot = await getDoc(doc(db, 'leads', appliedCrmLeadId));
        if (!leadSnapshot.exists() || !isOpenCrmStage(leadSnapshot.data().stage) || (isTelecaller && leadSnapshot.data().assignedToUid !== auth.currentUser.uid)) {
          error = 'This CRM opportunity is no longer open or assigned to you. Refresh CRM and select an active opportunity before billing.'; return;
        }
        // Firestore security rules are not filters. Telecallers may read only
        // online sales attributed to their own UID, so the duplicate-check query
        // must include the same constraints as canReadAttributedCrmSale().
        // Manager/owner roles retain the broader sourceLeadId lookup.
        const priorSalesQuery = isTelecaller
          ? query(
              collection(db, 'sales'),
              where('channel', '==', 'online'),
              where('sourceLeadAssignedToUid', '==', auth.currentUser.uid),
              where('sourceLeadId', '==', appliedCrmLeadId)
            )
          : query(collection(db, 'sales'), where('sourceLeadId', '==', appliedCrmLeadId));
        billingStep = 'checking for an existing invoice for this CRM lead';
        const priorSales = await getDocs(priorSalesQuery);
        if (!priorSales.empty) { error = `This CRM lead already has a bill (${String(priorSales.docs[0].data().invoiceNo ?? 'invoice recorded')}). Duplicate billing is blocked.`; return; }
      } catch (leadError) {
        error = leadError instanceof Error ? `Unable to verify the CRM enquiry: ${leadError.message}` : 'Unable to verify the CRM enquiry. Refresh CRM and try again.';
        return;
      }
    }
    if (!cart.length) { error = 'Add at least one product to the bill.'; return; }
    if (!paymentIsUnpaid && !paymentConfirmed) { error = 'Confirm that the customer payment has actually been received before completing this sale.'; return; }
    if (paymentMode === 'Split') {
      if (splitTenders.length < 2 || splitTenders.some(t => !Number.isFinite(Number(t.amount)) || Number(t.amount) <= 0)) { error = 'Enter a positive amount for each split payment method.'; return; }
      if (!splitIsBalanced) { error = 'Split payments must total exactly ' + money(subtotal) + '. Current allocation: ' + money(splitPaidTotal) + '.'; return; }
    }
    if (cart.some(row => row.qty <= 0 || row.unitPrice < 0 || !Number.isFinite(row.unitPrice) || (row.unitPrice === 0 && row.isFree !== true))) { error = 'Check product quantities and selling prices. Zero-price lines must be marked as free items.'; return; }
    if (customerMobile.trim() && !/^[0-9+\-\s]{8,15}$/.test(customerMobile.trim())) { error = 'Enter a valid customer mobile number or leave it blank.'; return; }
    if (paymentMode === 'Credit' && !selectedCustomerId) { error = 'Credit sales need a saved customer. Select an existing customer or use Save customer in the POS customer details.'; return; }
    if (paymentMode === 'Credit' && (!creditDueDate || creditDueDate < today)) { error = 'Select a valid credit due date.'; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedSaleDate) || selectedSaleDate < earliestBackdate || selectedSaleDate > (channel === 'exhibition' ? exhibitionSaleDateEnd : today)) { error = `Sale date must be between ${earliestBackdate} and ${channel==='exhibition'?exhibitionSaleDateEnd:today}.`; return; }
    if (channel === 'exhibition') {
      if(!offlineSyncQueueId&&(connectivityState!=='online'||!navigator.onLine)){error='Exhibition billing requires an online connection. Reconnect before confirming.';return;}
      if(scopeExhibition()&&(!eventDrawerReady||!eventDrawerId)){error='An exhibition cash drawer must be open before completing a bill.';return;}
      if (exhibitionSelectionError) { error = exhibitionSelectionError; return; }
      if(!expoPending()&&(exhibitionStockBlocked()||exhibitionStockReviewFailed)){error=exhibitionStockReviewFailed?'Refresh live exhibition stock before collecting payment.':shortageMessage();return;}
      if (!activeExhibition) { error = 'No active exhibition is configured. Ask management to create and activate an event in Exhibition Desk.'; return; }
      // Anonymous walk-in exhibition sales are valid; CRM follow-up is only for identified customers.
      if (!resolveStateCode(activeExhibition.state)) { error = 'The configured exhibition state is not recognised for GST place-of-supply. Correct it in the Exhibition workspace before billing.'; return; }
      // Older clients may keep an unmatched legacy event selected while management imports/closes it.
      // Revalidate against the server immediately before the legacy writer; the callable checks atomically.
      if (!activeExhibition.id && !offlineSyncQueueId) {
        const selected = activeExhibition;
        try {
          const managed = await getDocsFromServer(query(collection(db, 'exhibitionEvents'), where('startDate', '==', selected.startDate)));
          if (managed.docs.some(d => sameLegacyExhibition(d.data(), selected))) {
            error = 'This exhibition is now managed in the Exhibition workspace. Refresh POS to use its current status before billing.'; return;
          }
        } catch (e) { error = 'Unable to verify the legacy exhibition. Refresh POS while online before billing.'; return; }
      }
    }
    if (channel === 'online') {
      if (!customerName.trim() || !customerMobile.trim()) { error = 'Enter the online recipient name and mobile number.'; return; }
      if (!shippingAddress.trim() || !shippingCity.trim() || !shippingState.trim()) { error = 'Complete the online delivery address, city and state.'; return; }
      if (!/^\d{6}$/.test(shippingPincode)) { error = 'Enter a valid 6-digit delivery PIN code.'; return; }
      if (!resolveStateCode(shippingState)) { error = 'Enter a recognised Indian state or union territory name so the invoice applies the correct place-of-supply GST treatment.'; return; }
    }

    if(!sameActor(billingUid,billingActorEpoch)||!channelChosen||!paymentChosen)return;
    if (import.meta.env.MODE === 'atomic-pos-demo') { await completeAtomicDemoCheckout(); return; }
    if (scopedIntent) { await completeScopedStoreCash(scopedIntent); return; }

    // Capture only an explicit staff-recorded customer yes. This is NOT part
    // of sale/payment mutation and must never block or repeat the invoice.
    const invoiceAttestation=invoiceConsentChoice&&!offlineSyncQueueId&&(checkoutOpen||mobileCartOpen)&&!editingExistingInvoice&&!walkInSale&&!paymentIsUnpaid&&connectivityState==='online'&&selectedSaleDate===today&&['store','exhibition'].includes(channel)&&!!customerName.trim()&&/^[6-9]\d{9}$/.test(normalizeIndianMobile(customerMobile))
      ? {requestId:crypto.randomUUID(),priorRevision:invoiceConsentChoice.priorRevision,attested:true as const,scope:'single' as const}:null;
    saving = true;
    try {
      // CRM-originated checkouts use a deterministic sale document ID. This is the
      // idempotency boundary: concurrent tabs and retries for the same lead cannot
      // create two invoices or deduct stock twice. Non-CRM walk-in sales retain auto IDs.
      const eventAttempt=scopeExhibition()?await prepareExpoAttempt(billingUid,billingActorEpoch):null;
      if(eventAttempt?.status==='committed'){await recoverExhibitionAttempt();return;}
      if(eventAttempt&&eventAttempt.status!=='prepared')throw Error('This payment attempt is no longer available.');
      if(eventAttempt?.stockReviewRequired===true)throw Error('Original payment recorded for recovery, but exhibition stock is insufficient or uncertain. Transfer stock or ask management to reconcile. Do not collect again.');
      const saleRef = eventAttempt?doc(db,'sales',eventAttempt.attemptId):offlineSyncQueueId
        ? doc(db, 'sales', getOfflineSaleDocumentId(offlineSyncQueueId))
        : appliedCrmLeadId
          ? doc(db, 'sales', `crm_${appliedCrmLeadId}`)
          : doc(collection(db, 'sales'));
      const indiaDateParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(new Date());
      const indiaParts = Object.fromEntries(indiaDateParts.map(part => [part.type, part.value]));
      const indiaYear = Number(indiaParts.year);
      const indiaMonth = Number(indiaParts.month);
      const financialYear = indiaMonth >= 4
        ? `${indiaYear}-${String(indiaYear + 1).slice(-2)}`
        : `${indiaYear - 1}-${String(indiaYear).slice(-2)}`;
      const sequenceId = `${channel}_${financialYear.replace('-', '_')}`;
      const sequenceRef = doc(db, 'invoiceSequences', sequenceId);
      let invoiceNo = '';

      // Firestore client transactions can read document references, not queries.
      // Discover candidate batch references first, then re-read every candidate
      // inside the transaction so concurrent deductions are detected and retried.
      const allowLegacyPaidShortage=legacyPaidExhibitionRecovery();
      const batchRefsByProduct = new Map<string, Array<{ id: string; ref: DocumentReference }>>();
      for (const row of cart) {
        billingStep = `loading saleable stock for ${row.product.name}`;
        const batchQuery = query(collection(db, 'posStockBatches'), where('productId', '==', row.product.id));
        const snap = channel==='exhibition' ? await getDocsFromServer(batchQuery) : await getDocs(batchQuery);
        batchRefsByProduct.set(row.product.id, snap.docs.map(d => ({
          id: d.id,
          ref: doc(db!, 'posStockBatches', d.id)
        })));
      }

      // Resolve a saved customer before entering the transaction. New records use a
      // deterministic mobile-based document ID so concurrent checkouts cannot create duplicates.
      const normalizedMobile = normalizeIndianMobile(customerMobile);
      const matchedCustomer = selectedCustomerId
        ? customers.find(c => c.id === selectedCustomerId) ?? null
        : (normalizedMobile.length === 10 ? customers.find(c => normalizeIndianMobile(c.mobile) === normalizedMobile) ?? null : null);
      const shouldSaveCustomer = Boolean(matchedCustomer || (customerName.trim() && normalizedMobile.length === 10));
      const customerRef = shouldSaveCustomer
        ? doc(db, 'customers', matchedCustomer?.id ?? `mobile_${normalizedMobile}`)
        : null;
      const resolvedCustomerId = customerRef?.id ?? null;
      const crmAssignmentRef = doc(db, 'businessSettings', 'crmAssignment');

      billingStep = 'initializing the invoice sequence';
      // Create an empty counter before checkout if this channel/FY is used for
      // the first time. Keeping initialization separate avoids a circular
      // Firestore rules dependency between sequence creation and sale creation.
      requireBillingActor();await runTransaction(db, async tx => {
        requireBillingActor();const existingSequence=await tx.get(sequenceRef);
        requireBillingActor();
        if (!existingSequence.exists()) {
          const uid = auth!.currentUser!.uid;
          tx.set(sequenceRef, {
            series: channel, financialYear, lastNumber: 0,
            lastInvoiceNo: '', lastSaleId: '',
            createdAt: serverTimestamp(), createdBy: uid,
            updatedAt: serverTimestamp(), updatedBy: uid
          });
        }
      });

      billingStep = 'starting the stock and invoice transaction';
      requireBillingActor();await runTransaction(db, async tx => {
        requireBillingActor();
        // Idempotency check must precede invoice allocation and every stock read/write.
        // If the previous commit succeeded but its response was lost, return its invoice
        // without consuming another sequence number or deducting stock a second time.
        if(eventAttempt){const [receipt,priorSale]=await Promise.all([tx.get(doc(db!,'exhibitionPosAttempts',eventAttempt.attemptId)),tx.get(saleRef)]);if(priorSale.exists()){if(receipt.get('status')!=='committed'||receipt.get('invoiceNo')!==priorSale.get('invoiceNo')||receipt.get('fingerprint')!==eventAttempt.fingerprint)throw Error('Existing exhibition invoice needs review.');invoiceNo=String(priorSale.get('invoiceNo'));return;}if(receipt.get('status')!=='prepared'||receipt.get('uid')!==billingUid||receipt.get('fingerprint')!==eventAttempt.fingerprint)throw Error('Original payment attempt changed.');}
        if (offlineSyncQueueId) {
          const priorQueuedSale = await tx.get(saleRef);
          if (priorQueuedSale.exists()) {
            invoiceNo = String(priorQueuedSale.data().invoiceNo ?? '');
            if (!invoiceNo) throw new Error('Existing queued sale has no invoice number; manual review is required.');
            return;
          }
        }
        if (channel === 'exhibition' && activeExhibition && !activeExhibition.id) {
          // Recheck each transaction attempt. Web SDK cannot transactionally read a query,
          // so a simultaneously-created canonical record can still race this legacy writer.
          const selected = activeExhibition;
          const latestSettings = await tx.get(doc(db!, 'businessSettings', 'invoice'));
          const legacy = latestSettings.data()?.activeExhibition;
          const eventToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
          if (legacy?.enabled !== true || legacy.startDate !== selected.startDate || legacy.endDate !== selected.endDate ||
              String(legacy.name ?? '').trim().toLowerCase() !== selected.name.trim().toLowerCase() ||
              eventToday < selected.startDate || eventToday > selected.endDate)
            throw new Error('The legacy exhibition has changed. Refresh POS before billing.');
          const managed = await getDocsFromServer(query(collection(db!, 'exhibitionEvents'), where('startDate', '==', selected.startDate)));
          if (managed.docs.some(d => sameLegacyExhibition(d.data(), selected)))
            throw new Error('This exhibition is now managed in the Exhibition workspace. Refresh POS before billing.');
        }
        if(channel==='exhibition'&&activeExhibition?.id){
          const eid=activeExhibition.id,ev=(await tx.get(doc(db!,'exhibitionEvents',eid))).data() as (EventContext&{stockScopeVersion?:number;eventName?:string;venue?:string;city?:string;state?:string})|undefined;
          const indiaToday=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
          if(!ev||!isExhibitionLive({...ev,id:eid},indiaToday)||selectedSaleDate<ev.startDate||selectedSaleDate>ev.endDate||ev.eventName!==activeExhibition.name||ev.venue!==activeExhibition.venue||ev.city!==activeExhibition.city||ev.state!==activeExhibition.state)throw Error('Exhibition changed or closed. Review this original bill before retrying.');
          if(ev.stockScopeVersion===1){
            if(!scopeExhibition()||!resolveExhibitionForStaff([{...ev,id:eid}],billingUid,currentRole,indiaToday,eid).eligibleIds.includes(eid))throw Error('You are not assigned to this exhibition. Keep the original bill for review.');
            // The shared counter control is transactionally pinned. The prepared intent and sale rules
            // verify the exact open shift server-side without exposing another cashier's shift record.
            const ctrl=(await tx.get(doc(db!,'exhibitionCashierControls',eid))).data();
            if(!eventDrawerId||ctrl?.eventId!==eid||ctrl?.activeShiftId!==eventDrawerId||ctrl?.status!=='open')throw Error('The exhibition drawer changed. Refresh before billing.');
          }
        }
        // Allocate the invoice number inside the same transaction as the sale.
        // Concurrent checkouts contend on this per-channel, per-financial-year counter.
        const sequenceSnap = await tx.get(sequenceRef);
        if (!sequenceSnap.exists()) {
          throw new Error('Invoice sequence was not initialized. Refresh POS and retry.');
        }
        const previousSequenceNumber = Number(sequenceSnap.data().lastNumber ?? 0);
        if (!Number.isSafeInteger(previousSequenceNumber) || previousSequenceNumber < 0) {
          throw new Error('Invoice sequence is invalid. Ask an administrator to investigate before billing.');
        }
        const nextSequenceNumber = previousSequenceNumber + 1;
        invoiceNo = `${invoicePrefix}${financialYear}/${String(nextSequenceNumber).padStart(6, '0')}`;

        // All transaction reads must happen before writes. The deterministic CRM
        // sale reference is checked inside the transaction, not only by the earlier
        // UI query, so simultaneous checkouts serialize safely in Firestore.
        if (appliedCrmLeadId) {
          const existingCrmSale = await tx.get(saleRef);
          if (existingCrmSale.exists()) {
            const existingInvoice = String(existingCrmSale.data().invoiceNo ?? 'invoice already recorded');
            throw new Error(`This CRM lead has already been billed (${existingInvoice}). Duplicate billing and stock deduction are blocked.`);
          }
        }
        billingStep = 'reading the customer record';
        const customerSnapshot = customerRef ? await tx.get(customerRef) : null;
        const appliedCrmLeadRef = appliedCrmLeadId ? doc(db!, 'leads', appliedCrmLeadId) : null;
        billingStep = 'reading the selected CRM opportunity';
        const appliedCrmLeadSnapshot = appliedCrmLeadRef ? await tx.get(appliedCrmLeadRef) : null;
        if (appliedCrmLeadId && (!appliedCrmLeadSnapshot?.exists()
          || String(appliedCrmLeadSnapshot.data().stage ?? '') === 'lost'
          || String(appliedCrmLeadSnapshot.data().stage ?? '') === 'converted'
          || (isTelecaller && appliedCrmLeadSnapshot.data().assignedToUid !== auth!.currentUser!.uid))) {
          throw new Error('This CRM opportunity is no longer open or assigned to you. Refresh CRM and select an active opportunity before billing.');
        }
        billingStep = 'reading CRM assignment settings';
        const crmAssignmentSnapshot = await tx.get(crmAssignmentRef);
        const crmAssignment = crmAssignmentSnapshot.exists() ? crmAssignmentSnapshot.data() : {};
        const defaultAssigneeUid = crmAssignment.enabled === true && typeof crmAssignment.defaultAssigneeUid === 'string' ? crmAssignment.defaultAssigneeUid : '';
        const defaultAssigneeName = crmAssignment.enabled === true ? String(crmAssignment.defaultAssigneeName ?? '') : '';
        const currentWarehouse=await tx.get(doc(db!,'businessSettings','warehouseLocations'));
        const target=requiredPosWarehouse(currentWarehouse.data()??{},channel);
        const candidatesByProduct = new Map<string, Array<{ id: string; ref: DocumentReference; data: Record<string, unknown> }>>();
        for (const row of cart) {
          billingStep = `rechecking stock for ${row.product.name}`;
          const refs = batchRefsByProduct.get(row.product.id) ?? [];
          const snapshots = await Promise.all(refs.map(item => tx.get(item.ref)));
          const eligible = snapshots
            .filter(snapshot => snapshot.exists())
            .map(snapshot => ({
              id: snapshot.id,
              ref: snapshot.ref,
              data: snapshot.data() as Record<string, unknown>
            }))
            .filter(b => posWarehouseEligible(b.data,target,activeExhibition?.id,scopeExhibition())&&Number(b.data.remainingQty ?? 0) > 0 && (channel==='exhibition'?String(b.data.status??'')==='active':String(b.data.status ?? 'active') !== 'expired') && (!String(b.data.expiryDate ?? '') || String(b.data.expiryDate) >= today))
            .sort((a,b) => String(a.data.expiryDate || '9999-12-31').localeCompare(String(b.data.expiryDate || '9999-12-31')) || String(a.data.receivedDate || '').localeCompare(String(b.data.receivedDate || '')));
          candidatesByProduct.set(row.product.id, eligible);
        }

        const allocations: Array<{ row: CartLine; batch: { id: string; ref: DocumentReference; data: Record<string, unknown> }; take: number; movementRef: DocumentReference }> = [];
        const exhibitionStockShortages = new Map<string, number>();
        for (const row of cart) {
          let needed = row.qty * stockFactor(row);
          const candidates = candidatesByProduct.get(row.product.id) ?? [];
          const available = candidates.reduce((sum,b) => sum + Number(b.data.remainingQty ?? 0), 0);
          if (available+(channel==='exhibition'?0.0000001:0) < needed && !allowLegacyPaidShortage) throw new Error(`${row.product.name}: only ${available} saleable units remain. ${channel==='exhibition'&&expoPending()?'Keep this original payment pending; restock or ask management to reconcile it. Do not collect again.':'Refresh POS and retry.'}`);
          for (const batch of candidates) {
            if (needed <= 0) break;
            const take = Math.min(Number(batch.data.remainingQty ?? 0), needed);
            if (take > 0) {
              allocations.push({ row, batch, take, movementRef: doc(collection(db!, 'inventoryMovements')) });
              needed -= take;
            }
          }
          if (needed > 0.0000001) exhibitionStockShortages.set(row.product.id, Math.round(needed * 100000000) / 100000000);
        }

        requireBillingActor();
        // All transaction reads are complete; writes begin here.
        if (customerRef && customerSnapshot) {
          billingStep = 'saving the customer record';
          const uid = auth!.currentUser!.uid;
          const customerType = channel === 'b2b' ? 'b2b' : channel === 'online' ? 'online' : (matchedCustomer?.type ?? 'retail');
          const customerData = {
            name: customerName.trim() || matchedCustomer?.name || '',
            mobile: customerMobile.trim() || matchedCustomer?.mobile || '',
            mobileNormalized: normalizedMobile || matchedCustomer?.mobile.replace(/\D/g, '') || '',
            alternateMobile: customerAlternateMobile.trim() || matchedCustomer?.alternateMobile || '',
            type: customerType,
            email: '', gstin: matchedCustomer?.gstin ?? '',
            billingAddress: matchedCustomer?.billingAddress ?? '',
            shippingAddress: channel === 'online' ? shippingAddress.trim() : (matchedCustomer?.shippingAddress ?? ''),
            city: channel === 'online' ? shippingCity.trim() : (matchedCustomer?.city ?? ''),
            state: channel === 'online' ? shippingState.trim() : (matchedCustomer?.state ?? ''),
            stateCode: channel === 'online' ? resolveStateCode(shippingState, matchedCustomer?.stateCode ?? '') : (matchedCustomer?.stateCode ?? ''),
            pincode: channel === 'online' ? shippingPincode.trim() : '',
            postOffice: channel === 'online' ? shippingPostOffice.trim() : '',
            notes: matchedCustomer ? '' : 'Created automatically from POS checkout.',
            status: 'active', ...(customerSnapshot.exists() ? {} : { acquisitionChannel: channel, acquisitionSource: channel === 'exhibition' ? 'exhibition' : channel === 'online' ? 'online' : channel === 'b2b' ? 'b2b' : 'store', ...(channel === 'exhibition' && activeExhibition ? { acquisitionEventId: activeExhibition.id ?? '', acquisitionEventName: activeExhibition.name, acquisitionEventCity: activeExhibition.city } : {}) }),
            lastPurchaseAt: serverTimestamp(), lastPurchaseChannel: channel,
            lastInvoiceNo: invoiceNo,
            totalOrders: Number(customerSnapshot.exists() ? customerSnapshot.data().totalOrders ?? 0 : 0) + 1,
            updatedAt: serverTimestamp(), updatedBy: uid
          };
          if (customerSnapshot.exists()) {
            // POS checkout records purchase history only. Customer contact and address
            // fields are intentionally left untouched here; staff must edit those
            // through Customer Master under its own role permissions.
            tx.update(customerRef, {
              lastPurchaseAt: serverTimestamp(), lastPurchaseChannel: channel,
              lastInvoiceNo: invoiceNo, totalOrders: customerData.totalOrders,
              updatedAt: serverTimestamp(), updatedBy: uid
            });
          } else {
            tx.set(customerRef, { ...customerData, createdAt: serverTimestamp(), createdBy: uid });
          }
        }
        // Close a CRM opportunity only in the same atomic transaction that records
        // its invoice and stock deductions. Invoice channel and telecaller attribution
        // remain separate from the customer's original acquisition channel.
        if (appliedCrmLeadRef && appliedCrmLeadSnapshot?.exists()) {
          const crmLead = appliedCrmLeadSnapshot.data();
          if(currentRole==='cashier'&&(!resolvedCustomerId||normalizeIndianMobile(String(crmLead.mobile??''))!==normalizedMobile||(crmLead.customerId&&crmLead.customerId!==resolvedCustomerId)))throw new Error('CRM lead and customer identity do not match. Review before billing.');
          if (!['converted', 'lost'].includes(String(crmLead.stage ?? ''))) {
            const convertedInvoices = Array.isArray(crmLead.convertedInvoiceNos) ? crmLead.convertedInvoiceNos.map(String) : [];
            tx.update(appliedCrmLeadRef, {
              stage:'converted', convertedAt:serverTimestamp(), convertedBy:auth!.currentUser!.uid,
              ...(currentRole==='cashier'?{customerId:resolvedCustomerId}:{}),
              convertedInvoiceNos:convertedInvoices.includes(invoiceNo) ? convertedInvoices : [...convertedInvoices, invoiceNo],
              latestInvoiceNo:invoiceNo, updatedAt:serverTimestamp(), updatedBy:auth!.currentUser!.uid
            });
          }
        }

        for (const allocation of allocations) {
          billingStep = `deducting stock for ${allocation.row.product.name}`;
          const current = Number(allocation.batch.data.remainingQty ?? 0);
          const next = Math.max(0, Math.round((current - allocation.take) * 100000000) / 100000000);
          billingStep = `updating inventory batch ${allocation.batch.id}`;
          tx.update(doc(db!, 'inventoryBatches', allocation.batch.id), {
            remainingQty: next, status: next <= 0 ? 'depleted' : 'active',
            lastMovementId: allocation.movementRef.id, lastSaleId: saleRef.id,
            updatedAt: serverTimestamp(), updatedBy: auth!.currentUser!.uid
          });
          billingStep = `updating POS stock projection ${allocation.batch.id}`;
          tx.update(allocation.batch.ref, { remainingQty: next, status: next <= 0 ? 'depleted' : 'active', lastMovementId: allocation.movementRef.id, lastSaleId: saleRef.id, updatedAt: serverTimestamp() });
          billingStep = `recording the stock movement for ${allocation.row.product.name}`;
          tx.set(allocation.movementRef, {
            type: 'sales_out', channel, batchId: allocation.batch.id,
            ...(scopeExhibition()?{exhibitionId:activeExhibition!.id,warehouseId:'exhibition',warehouseType:'exhibition'}:{}),
            productId: allocation.row.product.id, productName: allocation.row.product.name,
            sku: allocation.row.product.sku, batchNo: String(allocation.batch.data.batchNo ?? ''),
            quantity: current - next, movementDate: selectedSaleDate, referenceNo: invoiceNo, sourceType:'pos_sale', sourceId:saleRef.id, sourceDocumentNo:invoiceNo,
            note: `POS ${channel} sale`, createdAt: serverTimestamp(), createdBy: auth!.currentUser!.uid
          });
        }
        const salePlaceStateCode = channel === 'online'
          ? resolveStateCode(shippingState, matchedCustomer?.stateCode ?? '')
          : channel === 'exhibition' && activeExhibition
            ? resolveStateCode(activeExhibition.state)
            : (matchedCustomer?.stateCode || resolveStateCode(matchedCustomer?.state ?? 'Karnataka', '29'));
        const intraStateSale = salePlaceStateCode === '29';
        // Firestore may retry this callback. Never retain invoice lines from an abandoned attempt.
        const saleLines: Array<Record<string, unknown>> = [];
        for (const row of cart) {
          const lineGross = Math.round(row.qty * row.unitPrice * 100) / 100;
          const gstRate = Math.max(0, Number(row.product.gstRate) || 0);
          const taxableValue = Math.round((gstRate > 0 ? lineGross / (1 + gstRate / 100) : lineGross) * 100) / 100;
          const taxAmount = Math.round((lineGross - taxableValue) * 100) / 100;
          saleLines.push({
            productId: row.product.id, sku: row.product.sku, productName: row.product.name, category: row.product.category, subcategory: row.product.subcategory, hsn: row.product.hsn,
            unit: row.saleUnit === 'piece' ? 'piece' : row.product.unit, quantity: row.qty, stockQuantity: row.qty * stockFactor(row), saleUnit: row.saleUnit, piecesPerPack: row.saleUnit === 'piece' ? row.product.piecesPerPack : null, masterUnitPrice: row.masterPrice, unitPrice: row.unitPrice,
            ...(allowLegacyPaidShortage ? { stockFulfilment: { status: (exhibitionStockShortages.get(row.product.id) ?? 0) > 0 ? 'shortage_pending' : 'stock_fulfilled', allocatedFromStock: Math.round((row.qty * stockFactor(row) - (exhibitionStockShortages.get(row.product.id) ?? 0)) * 100000000) / 100000000, pendingQuantity: exhibitionStockShortages.get(row.product.id) ?? 0 } } : {}),
            isFree: row.isFree === true, lineType: row.isFree === true ? 'free_item' : 'sale',
            lineTotal: lineGross, gstRate,
            // Immutable bill-time product-cost snapshot for historical profit reporting.
            costSnapshot: {
              unitCost: Math.round((Number(row.product.purchaseCost || 0) / (row.saleUnit === 'piece' ? Math.max(1, Number(row.product.piecesPerPack || 1)) : 1)) * 10000) / 10000,
              lineCost: Math.round((row.qty * Number(row.product.purchaseCost || 0) / (row.saleUnit === 'piece' ? Math.max(1, Number(row.product.piecesPerPack || 1)) : 1)) * 100) / 100,
              source: 'product_master_at_sale'
            },
            gstSnapshot: {
              calculation: 'inclusive',
              placeOfSupplyStateCode: salePlaceStateCode,
              taxType: gstRate <= 0 ? 'none' : intraStateSale ? 'cgst_sgst' : 'igst',
              taxableValue,
              cgst: gstRate > 0 && intraStateSale ? Math.round(taxAmount / 2 * 100) / 100 : 0,
              sgst: gstRate > 0 && intraStateSale ? Math.round((taxAmount - Math.round(taxAmount / 2 * 100) / 100) * 100) / 100 : 0,
              igst: gstRate > 0 && !intraStateSale ? taxAmount : 0,
              totalTax: taxAmount,
              grossValue: lineGross
            }
          });
        }
        type GstSummary = { taxableValue:number; cgst:number; sgst:number; igst:number; totalTax:number };
        const saleGstSummary = saleLines.reduce<GstSummary>((summary, line) => {
          const snapshot = line.gstSnapshot as GstSummary;
          summary.taxableValue += snapshot.taxableValue;
          summary.cgst += snapshot.cgst;
          summary.sgst += snapshot.sgst;
          summary.igst += snapshot.igst;
          summary.totalTax += snapshot.totalTax;
          return summary;
        }, { taxableValue:0, cgst:0, sgst:0, igst:0, totalTax:0 });
        billingStep = 'updating the invoice sequence';
        // Update only the mutable counter fields. set() would replace the
        // document and remove createdAt/createdBy, which the Firestore rule
        // intentionally protects by allowing only the counter fields to change.
        tx.update(sequenceRef, {
          lastNumber: nextSequenceNumber,
          lastInvoiceNo: invoiceNo,
          lastSaleId: saleRef.id,
          updatedAt: serverTimestamp(),
          updatedBy: auth!.currentUser!.uid
        });
        billingStep = 'creating the sales invoice';
        tx.set(saleRef, {
          invoiceNo, invoiceSequenceId: sequenceId, invoiceSequenceNumber: nextSequenceNumber,
          channel, transactionChannel: channel, status: 'completed', paymentMode,
          ...(eventAttempt?{cashierShiftId:eventDrawerId,exhibitionScopeVersion:1,exhibitionAttemptId:eventAttempt.attemptId,exhibitionAttemptFingerprint:eventAttempt.fingerprint,...(resumedExhibitionHeldId?{exhibitionHeldBillId:resumedExhibitionHeldId}:{})}:{}),
          ...(allowLegacyPaidShortage ? { stockOverride: { type: 'exhibition_overstock', date: selectedSaleDate, expiresOn: exhibitionSaleDateEnd, enabled: true, note: 'Original paid exhibition recovery; legacy pre-policy shortage remains pending fulfilment.' }, stockFulfilmentStatus: exhibitionStockShortages.size > 0 ? 'shortage_pending' : 'stock_fulfilled', stockShortageLines: [...exhibitionStockShortages.entries()].map(([productId, quantity]) => ({ productId, quantity })) } : {}),
          ...(offlineSyncQueueId ? { offlineQueueId: offlineSyncQueueId, offlineQueuedByUid, offlineQueuedByName } : {}),
          ...(paymentMode === 'Split' ? { paymentBreakdown: splitTenders.map(t => ({ method: t.method, amount: Math.round(Number(t.amount) * 100) / 100, ...(t.reference.trim() ? { reference: t.reference.trim() } : {}) })) } : {}),
          ...(channel === 'exhibition' && activeExhibition ? { acquisitionSource: 'exhibition', exhibitionId: activeExhibition.id ?? '', exhibitionName: activeExhibition.name, exhibitionVenue: activeExhibition.venue, exhibitionCity: activeExhibition.city, exhibitionState: activeExhibition.state, exhibitionPincode: activeExhibition.pincode, exhibitionStartDate: activeExhibition.startDate, exhibitionEndDate: activeExhibition.endDate } : {}),
          paymentStatus: paymentMode === 'Credit' || paymentMode.toLowerCase() === 'cod' ? 'unpaid' : 'paid',
          paidAmount: paymentMode === 'Credit' || paymentMode.toLowerCase() === 'cod' ? 0 : subtotal,
          balanceDue: paymentMode === 'Credit' || paymentMode.toLowerCase() === 'cod' ? subtotal : 0,
          dueDate: paymentMode === 'Credit' ? creditDueDate : '',
          customerId: resolvedCustomerId,
          customerType: channel === 'b2b' ? 'b2b' : channel === 'online' ? 'online' : (matchedCustomer?.type ?? 'retail'),
          customerName: customerName.trim() || 'Walk-in Customer', customerMobile: customerMobile.trim(), customerAlternateMobile: customerAlternateMobile.trim(),
          customerGstin: matchedCustomer?.gstin ?? '',
          customerAddress: channel === 'online'
            ? [shippingAddress.trim(), shippingCity.trim(), shippingState.trim(), shippingPincode.trim()].filter(Boolean).join(', ')
            : channel === 'exhibition' && activeExhibition
              ? [activeExhibition.venue, activeExhibition.city, activeExhibition.state, activeExhibition.pincode].filter(Boolean).join(', ')
              : (matchedCustomer ? [matchedCustomer.billingAddress, matchedCustomer.city, matchedCustomer.state, matchedCustomer.stateCode].filter(Boolean).join(', ') : ''),
          customerState: channel === 'online' ? shippingState.trim() : channel === 'exhibition' && activeExhibition ? activeExhibition.state : (matchedCustomer?.state ?? 'Karnataka'),
          customerStateCode: channel === 'online'
            ? resolveStateCode(shippingState, matchedCustomer?.stateCode ?? '')
            : channel === 'exhibition' && activeExhibition
              ? resolveStateCode(activeExhibition.state)
              : (matchedCustomer?.stateCode || resolveStateCode(matchedCustomer?.state ?? 'Karnataka', '29')),
          ...(channel === 'online' ? {
            shippingAddress: shippingAddress.trim(), shippingCity: shippingCity.trim(), shippingState: shippingState.trim(),
            shippingPincode: shippingPincode.trim(), shippingPostOffice: shippingPostOffice.trim()
          } : {}),
          items: saleLines, subtotal, total: subtotal, currency: 'INR',
          gstSnapshot: {
            version: 1, calculation: 'inclusive', sellerStateCode: '29',
            placeOfSupplyStateCode: salePlaceStateCode,
            taxType: saleGstSummary.igst > 0 ? 'igst' : saleGstSummary.cgst > 0 || saleGstSummary.sgst > 0 ? 'cgst_sgst' : 'none',
            ...saleGstSummary, grossValue: subtotal, capturedAt: serverTimestamp()
          },
          ...(appliedCrmLeadId ? { source: 'crm', sourceLeadId: appliedCrmLeadId, sourceLeadNo: appliedCrmLeadNo, sourceLeadAssignedToUid: appliedCrmAssignedToUid, sourceLeadAssignedToName: appliedCrmAssignedToName, sourceLeadAttributionCapturedAt: serverTimestamp(), ...(appliedCrmCampaignId ? {sourceLeadCampaignId:appliedCrmCampaignId,sourceLeadCampaignCode:appliedCrmCampaignCode,sourceLeadCampaignName:appliedCrmCampaignName} : {}) } : {}),
          ...(channel === 'exhibition' && resolvedCustomerId && normalizedMobile.length === 10 && customerName.trim() ? {
            crmFollowUp: {
              sourceChannel:'exhibition', dueAt:Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
              status:'pending', assignedToUid:defaultAssigneeUid || auth!.currentUser!.uid,
              assignedToName:defaultAssigneeUid ? defaultAssigneeName : (auth!.currentUser!.displayName || 'POS Team'),
              productSummary:cart.map(row => row.product.name).join(', ').slice(0, 500),
              saleTotal:subtotal, createdAt:serverTimestamp(), createdBy:auth!.currentUser!.uid, callHistory:[]
            }
          } : {}),
          saleDate: selectedSaleDate,
          invoiceIssueDate: today, invoiceIssuedAt: serverTimestamp(),
          ...(selectedSaleDate < today ? { saleDateBackdated: true, ...(saleDateReason.trim() ? { saleDateReason: saleDateReason.trim() } : {}), saleDateChangedAt: serverTimestamp(), saleDateChangedBy: auth!.currentUser!.uid } : { saleDateBackdated: false }),
          createdAt: serverTimestamp(), createdBy: auth!.currentUser!.uid
        });
        if(eventAttempt){tx.update(doc(db!,'exhibitionPosAttempts',eventAttempt.attemptId),{status:'committed',saleId:saleRef.id,invoiceNo,committedAt:serverTimestamp()});if(resumedExhibitionHeldId)tx.update(doc(db!,'exhibitionHeldBills',resumedExhibitionHeldId),{status:'completed',saleId:saleRef.id,invoiceNo,completedAt:serverTimestamp()});}
      });

      if(!sameActor(billingUid,billingActorEpoch))return;
      billingStep = 'refreshing POS after the sale';
      if(eventAttempt&&functions){const ack=(await httpsCallable<{action:'acknowledge';attemptId:string},{status:string;invoiceNo:string}>(functions,'manageExhibitionPosAttempt')({action:'acknowledge',attemptId:eventAttempt.attemptId})).data;if(ack.status!=='committed'||ack.invoiceNo!==invoiceNo)throw Error('Invoice committed but recovery acknowledgement not confirmed.');localStorage.removeItem(expoPaymentKey(billingUid));sessionStorage.removeItem(expoWorkingKey(billingUid));sessionStorage.removeItem('wellwith-exhibition-held-claim-v1:'+billingUid);resumedExhibitionHeldId='';expoAttempt=null;expoMarkerEventId='';}
      lastInvoice = invoiceNo;
      await refreshNextInvoicePreview();
      if(!sameActor(billingUid,billingActorEpoch))return;
      checkoutOpen = false;
      paymentConfirmed = false;
      selectedSaleDate = today;
      saleDateReason = '';
      cardTerminalTxnRef = ''; cardTerminalRrn = ''; cardTerminalApprovalCode = ''; cardTerminalLast4 = '';
      splitTenders = [{ method: 'Cash', amount: 0, reference: '' }, { method: 'UPI', amount: 0, reference: '' }];

      if(!sameActor(billingUid,billingActorEpoch))return;
      if(invoiceAttestation)void recordInvoicePermission({saleId:saleRef.id,...invoiceAttestation}).then(message=>{invoicePermissionNotice=message;});
      invoiceConsentChoice=null;
      if(!offlineSyncQueueId)showSaleConfirmation(invoiceNo);
      cart = []; clearCustomer(); resetBillChoices();
      appliedCrmLeadId = ''; appliedCrmLeadNo = ''; appliedCrmAssignedToUid = ''; appliedCrmAssignedToName = ''; appliedCrmCampaignId=''; appliedCrmCampaignCode=''; appliedCrmCampaignName='';
      await loadData();
    } catch (e) {
      if(!sameActor(billingUid,billingActorEpoch))return;
      const detail = e instanceof Error ? e.message : 'Unknown Firestore error';
      const code = typeof e === 'object' && e !== null && 'code' in e ? String((e as { code?: unknown }).code ?? '') : '';
      error = `Billing failed while ${billingStep}: ${detail}${code ? ` (${code})` : ''}`;
    } finally {
      saving = false;
      if (!offlineSyncQueueId && connectivityState === 'online') void syncQueuedOfflineOrders();
    }
  }

  void refreshOfflineOrderQueue();
  let billActorUid:string|undefined,actorInitialized=false;
  if (auth) observeComponentAuth(auth, () => {const uid=auth?.currentUser?.uid;if(!actorInitialized||billActorUid!==uid){if(actorInitialized){blockedPrefill=prefill;blockedInvoiceEdit=invoiceEdit;}actorInitialized=true;++actorEpoch;++loadEpoch;crmSearchEpoch++;crmSearchReady=false;crmSearchLoading=false;crmSearchError='';billActorUid=uid;authorized=false;currentRole='';isTelecaller=false;resetBillChoices();cart=[];clearCustomer();checkoutOpen=false;mobileCartOpen=false;editingExistingInvoice=false;invoiceEditSale=null;invoiceEditExhibition=null;invoiceEditReason='';invoiceEditError='';invoiceEditCustomerAddress='';invoiceEditCustomerState='';invoiceEditCustomerStateCode='';invoiceEditCustomerGstin='';showCustomerDetails=false;queryText='';customers=[];crmLeads=[];heldBills=[];products=[];batches=[];activeExhibition=null;eventOptions=[];hasScopedEvents=false;resumedExhibitionHeldId='';expoAttempt=null;expoMarkerEventId='';expoWorkingUid='';expoRecoveryError='';eventDrawerId='';eventDrawerReady=false;lastInvoice='';clearSaleConfirmation();notice='';}if(uid)restoreHeld(uid);else{pendingHeld=null;heldRecoveryBlocked=false;}restoreHeldDiscard(uid);refreshInvoicePermissionRecovery();void loadData().then(() => { void syncQueuedOfflineOrders(); }); void refreshOfflineOrderQueue(); });
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
  const handleOfflineResume = () => { if (document.visibilityState === 'visible') { hasPendingStoreCash(); void syncQueuedOfflineOrders(); } };
  const handleStoreCashStorage = () => { hasPendingStoreCash(); };
  window.addEventListener('storage',handleStoreCashStorage);
  document.addEventListener('visibilitychange', handleOfflineResume);
  import './PosHome.css';
</script>
<div class="pos-home-module">
{#if pendingHeld}<div class="pos-message error" role="status">Held bill awaiting confirmation. <button type="button" onclick={submitHeld} disabled={holdingBill||saving||loading||!authorized||connectivityState!=='online'}>{holdingBill?'Checking…':'Retry same held bill'}</button>{#if error}<p>{error}</p>{/if}</div>{/if}
{#if heldRecoveryBlocked}<div class="pos-message error" role="alert">Saved held-bill recovery marker unavailable. Check with the team before recreating or billing this cart.</div>{/if}
{#if pendingHeldDiscard}<div class="pos-message error" role="status">Held bill discard awaiting confirmation. <button type="button" onclick={submitHeldDiscard} disabled={heldDiscardBusy||heldDiscardBlocked||!canSubmitHeldDiscard()}>{heldDiscardBusy?'Checking…':'Retry same discard'}</button>{#if heldDiscardError}<p>{heldDiscardError}</p>{/if}</div>
{:else if heldDiscardBlocked}<div class="pos-message error" role="alert">Held draft recovery unavailable. No further held draft can be resumed or discarded on this session. {heldDiscardError}</div>
{:else if heldDiscardError}<div class="pos-message error" role="alert">{heldDiscardError}</div>{/if}
<div class="pos-page" inert={!!pendingHeld||heldRecoveryBlocked}>
  <div class="pos-heading-row">
    <div class="pos-title"><span class="pos-title-icon" aria-hidden="true">▣</span><div><h1>{editingExistingInvoice ? 'Edit invoice' : 'POS'} <small>{editingExistingInvoice ? invoiceEditSale?.invoiceNo : 'Quick billing'}</small></h1></div></div>
    <div class="pos-heading-meta"><span class="catalogue-status">{loading ? 'Loading…' : `${products.length} ${products.length===1?'product':'products'}`}</span>
      {#if authorized}<span class="pos-connectivity-status" class:online={connectivityState === 'online'} class:offline={connectivityState === 'offline'} class:connecting={connectivityState === 'connecting'} role="status" aria-live="polite" title={connectivityState === 'online' ? 'Firebase is connected' : connectivityState === 'offline' ? 'Firebase is offline. Record sales manually and enter them when reconnected.' : 'Checking Firebase connection'}><span class="pos-connectivity-dot" aria-hidden="true"></span><span>{connectivityState === 'online' ? 'Online' : connectivityState === 'offline' ? 'Offline' : 'Connecting'}</span></span>{/if}
      {#if pendingOfflineOrders.length > 0}<span class="pos-connectivity-status">{pendingOfflineOrders.length} queued order{pendingOfflineOrders.length === 1 ? '' : 's'}</span>{/if}
    </div>
  </div>

{#if invoiceEditError}<div class="pos-message error">{invoiceEditError}</div>{/if}
{#if pendingReceipt}<div class="pos-message error">A previous POS checkout needs receipt confirmation. <button type="button" disabled={checkingReceipt || saving || connectivityState !== 'online'} onclick={() => void withCheckoutLock(reconcileStoreCashReceipt)}>{checkingReceipt ? 'Checking…' : 'Check previous receipt'}</button></div>{/if}
{#if invoicePermissionRetry}<div class="pos-message warning"><strong>WhatsApp invoice permission needs confirmation.</strong> Billing is already recorded. <button type="button" disabled={invoicePermissionRetryBusy||connectivityState!=='online'} onclick={()=>void retryInvoicePermission()}>{invoicePermissionRetryBusy?'Checking…':'Retry permission only'}</button></div>{/if}
{#if invoicePermissionNotice}<div class="pos-message warning" role="status">{invoicePermissionNotice}</div>{/if}
{#if error}<div class="pos-message error">{error}</div>{/if}
{#if (expoRecoveryError||expoPending())&&!mobileCartOpen&&!checkoutOpen}<div class="pos-message warning"><strong>Exhibition payment recovery</strong><p>{expoRecoveryError||'Complete the original bill only. Do not collect payment again.'}</p><button class="secondary" onclick={()=>recoverExhibitionAttempt(true)} disabled={expoRecovering||saving}>Recover original bill</button></div>{/if}
{#if offlineQueueError}<div class="pos-message error">{offlineQueueError}</div>{/if}
{#if pendingOfflineOrders.length > 0}<div class="pos-message offline-prepared-note"><strong>Offline order queue · {pendingOfflineOrders.length} waiting</strong>{#each pendingOfflineOrders as order (order.id)}<div>{order.channel.toUpperCase()} · {new Date(order.createdAt).toLocaleString('en-IN')} · {order.status === 'blocked' ? 'Needs review: ' + order.lastError : order.status === 'syncing' ? 'Syncing…' : 'Waiting to sync'}</div>{/each}</div>{/if}
{#if notice}<div class="pos-message success">{notice}</div>{/if}
{#if saleConfirmation}<div class="pos-sale-confirmation" role="status"><span aria-hidden="true">✓</span><strong>Invoice {saleConfirmation} saved</strong><button type="button" aria-label="Dismiss invoice confirmation" onclick={clearSaleConfirmation}>×</button></div>{/if}
{#if hasExhibitionCartShortage()&&!mobileCartOpen&&!checkoutOpen}<div class="pos-message warning pos-shortage-notice" role="status">{shortageMessage()}</div>{/if}

{#if editingExistingInvoice && invoiceEditSale}
<div class="pos-message success invoice-edit-mode-banner"><strong>Editing {invoiceEditSale.invoiceNo}</strong> · This is the original POS bill. Product, quantity and price changes will reconcile stock against the original FEFO batches. Invoice number and payment evidence are never replaced.</div>
{/if}
<div class="pos-channel-bar panel">
  <div class="channel-field"><span class="compact-channel-label">{channelChosen?'Channel':'Choose sales channel *'}</span>
    <div class="channel-switch" role="group" aria-label="Sales channel">
      {#if eventOptions.length>1&&!channelChosen&&!cart.length}<label class="event-switch">Select exhibition<select aria-label="Choose exhibition" value={activeExhibition?.id??''} onchange={e=>selectExhibition(e.currentTarget.value)}><option value="">Choose event</option>{#each eventOptions as event}<option value={event.id}>{event.name} · {event.city}</option>{/each}</select></label>{/if}
      <button type="button" class:active={channelChosen&&channel==='store'} aria-pressed={channelChosen&&channel==='store'} disabled={!authorized||loading||saving||offlineSyncRunnerActive||invoiceEditSaving||!!resumingHeldBillId||quickCustomerBusy} onclick={() => changeChannel('store')}>▣ <span>Store</span></button>
      <button type="button" class:active={channelChosen&&channel==='online'} aria-pressed={channelChosen&&channel==='online'} disabled={!authorized||loading||saving||offlineSyncRunnerActive||invoiceEditSaving||!!resumingHeldBillId||quickCustomerBusy} onclick={() => changeChannel('online')}>▤ <span>Online</span></button>
      <button type="button" class:active={channelChosen&&channel==='b2b'} aria-pressed={channelChosen&&channel==='b2b'} disabled={!authorized||loading||saving||offlineSyncRunnerActive||invoiceEditSaving||!!resumingHeldBillId||quickCustomerBusy} onclick={() => changeChannel('b2b')}>▣ <span>B2B</span></button>
      <button type="button" class:active={channelChosen&&channel==='exhibition'} aria-pressed={channelChosen&&channel==='exhibition'} disabled={!authorized||loading||saving||offlineSyncRunnerActive||invoiceEditSaving||!!resumingHeldBillId||quickCustomerBusy||(!activeExhibition&&!invoiceEditExhibition)} onclick={() => changeChannel('exhibition')}>⌂ <span>Exhibition</span></button>
    </div>
    {#if !editingExistingInvoice}
      <div class="next-invoice-preview pos-invoice-meta" aria-live="polite">
        <label class="pos-sale-date-compact">
          <span class="pos-meta-label">SALE DATE</span>
          <input type="date" aria-label="Actual sale date" bind:value={selectedSaleDate} min={earliestBackdate} max={channel === 'exhibition' ? exhibitionSaleDateEnd : today} />
        </label>
        <div class="pos-next-bill">
          <span class="pos-meta-label">NEXT BILL · PREVIEW</span>
          <strong>{!channelChosen?'Choose channel':invoicePreviewLoading ? 'Checking…' : nextInvoicePreview || 'Unavailable'}</strong>
          <small>{invoicePreviewError || 'Confirmed on save'}</small>
        </div>
      </div>
    {:else}
      <div class="next-invoice-preview invoice-edit-preview">
        <div class="invoice-preview-pair">
          <span>Original invoice number</span>
          <strong>{invoiceEditSale?.invoiceNo}</strong>
          <small>Preserved permanently during this correction</small>
        </div>
        <div class="invoice-preview-pair">
          <span>Next number in selected channel</span>
          <strong>{!channelChosen?'Choose channel':invoicePreviewLoading ? 'Checking…' : nextInvoicePreview || 'Unavailable'}</strong>
          <small>{invoicePreviewError || 'Preview only · this correction will not reserve or consume this number'}</small>
        </div>
      </div>
    {/if}
  </div>
  {#if channelChosen}<section class="customer-card">
  <div class="customer-card-heading"><span>♙</span><div><strong>{editingExistingInvoice ? 'Invoice customer details' : 'Customer'}</strong>{#if editingExistingInvoice}<small>Original CRM attribution is preserved</small>{/if}</div></div>
  {#if editingExistingInvoice}
    {#if !invoiceEditSale?.customerId && !invoiceEditPaid}
      <label class="customer-search-label">Link an existing Customer Master record
        <input bind:value={customerSearch} placeholder="Search name or mobile…" disabled={!!selectedCustomerId}/>
      </label>
      {#if selectedCustomer}
        <div class="selected-customer">
          <div><strong>{selectedCustomer.name}</strong><small>{selectedCustomer.mobile} · {selectedCustomer.type.toUpperCase()}{selectedCustomer.gstin ? ` · GSTIN ${selectedCustomer.gstin}` : ''}</small></div>
          <button type="button" onclick={clearInvoiceEditCustomer}>Clear link</button>
        </div>
      {:else if customerSearch.trim()}
        <div class="customer-search-results">
          {#each matchingCustomers as customer (customer.id)}
            <button type="button" class="customer-result" onclick={() => chooseInvoiceEditCustomer(customer)}>
              <strong>{customer.name}</strong><small>{customer.mobile} · {customer.type.toUpperCase()}{customer.gstin ? ` · GSTIN ${customer.gstin}` : ''}</small>
            </button>
          {/each}
          {#if matchingCustomers.length === 0}<p class="muted">No active customer matches. You can keep this invoice as a walk-in customer.</p>{/if}
        </div>
      {/if}
    {/if}
    <div class="manual-customer invoice-edit-customer-grid">
      <label>Customer name<input bind:value={customerName}/></label>
      <label>Mobile<input bind:value={customerMobile} inputmode="tel"/></label>
      <label>Alternate mobile<input bind:value={customerAlternateMobile} inputmode="tel"/></label>
      {#if channel !== 'online'}
        <label class="invoice-edit-address">Billing address<textarea bind:value={invoiceEditCustomerAddress} rows="2"></textarea></label>
      {/if}
      <label>State<input bind:value={invoiceEditCustomerState}/></label>
      <label>State code<input bind:value={invoiceEditCustomerStateCode} maxlength="2" inputmode="numeric" disabled={invoiceEditPaid}/></label>
      <label>GSTIN<input bind:value={invoiceEditCustomerGstin}/></label>
    </div>
    {#if invoiceEditSale?.customerId}<small class="muted">Linked Customer Master record is preserved. Its mutable contact/address fields will be updated; acquisition source and purchase count remain unchanged.</small>{/if}
  {:else}
  {#if walkInSale}
    <div class="selected-customer walk-in-customer">
      <div><strong>Walk-in sale</strong><small>No customer record or CRM follow-up.</small></div>
      <button type="button" class="walk-in-edit-button" onclick={() => walkInSale = false}>＋ Add details</button>
    </div>
  {:else}
  {#if !selectedCustomerId && !selectedCrmLeadId}<label class="customer-search-label"><span class="sr-only">Find existing customer</span>
    <input bind:value={customerSearch} placeholder="Search name or mobile…" />
  </label>{/if}
  {#if selectedCrmLeadId}
    <div class="selected-customer"><div><strong>{customerName}</strong><small>{customerMobile} · CRM lead {appliedCrmLeadNo} · Online</small></div><button type="button" onclick={clearCustomer}>Change</button></div>
  {:else if selectedCustomer}
    <div class="selected-customer"><div><strong>{selectedCustomer.name}</strong><small>{selectedCustomer.mobile} · {selectedCustomer.type.toUpperCase()}{selectedCustomer.gstin ? ` · GSTIN ${selectedCustomer.gstin}` : ''}</small></div><button type="button" onclick={clearCustomer}>Change</button></div>
  {:else if channel === 'b2b' || channel === 'online' || showCustomerDetails}
    <div class="manual-customer">
      <label>Customer name <input bind:value={customerName} placeholder="Walk-in / one-time customer" disabled={quickCustomerBusy} oninput={()=>quickCustomerError=''} /></label>
      <label>Customer mobile
        <input bind:value={customerMobile} placeholder="Optional" inputmode="tel" autocomplete="tel" disabled={quickCustomerBusy} oninput={()=>quickCustomerError=''} />
      </label>
      <div class="quick-customer-action">
        <button type="button" class="quick-customer-save" disabled={!quickCustomerValid||quickCustomerBusy||saving||!authorized||connectivityState!=='online'} onclick={()=>void saveQuickCustomer()}>{quickCustomerBusy?'Saving…':matchingMobileCustomer?'Use saved customer':'＋ Save customer'}</button>
        {#if quickCustomerError}<small role="alert">{quickCustomerError}</small>{:else if connectivityState!=='online'}<small>Connect to the internet to save a customer.</small>{/if}
      </div>
      {#if matchingMobileCustomer}
        <div class="customer-search-results" role="status">
          <p>Existing customer found for this mobile number:</p>
          <button type="button" class="customer-result" onclick={() => chooseCustomer(matchingMobileCustomer!)}>
            <strong>{matchingMobileCustomer.name}</strong>
            <span>{matchingMobileCustomer.mobile} · {matchingMobileCustomer.type.toUpperCase()}</span>
            <small>Select existing customer</small>
          </button>
        </div>
      {:else if normalizeIndianMobile(customerMobile).length === 10 && !selectedCustomerId}
        <p class="muted" role="status">Save customer to use this record for repeat or credit billing.</p>
      {/if}
      <label>Alternate mobile <input bind:value={customerAlternateMobile} placeholder="Optional" inputmode="tel" /></label>
    </div>
    {#if channel === 'store' || channel === 'exhibition'}<button type="button" class="customer-details-toggle" onclick={() => showCustomerDetails = false}>Hide optional customer details</button>{/if}
  {:else}
    <div class="customer-quick-actions">
      <button type="button" class="customer-details-toggle" onclick={() => showCustomerDetails = true}>＋ Add details</button>
      <button type="button" class="customer-details-toggle walk-in-action" onclick={startWalkInSale}>Walk-in sale</button>
    </div>
  {/if}
  {#if !selectedCustomerId && !selectedCrmLeadId && customerSearch.trim()}
    <div class="customer-search-results">
      {#each matchingCustomers as customer (customer.id)}
        <button type="button" onclick={() => chooseCustomer(customer)}><strong>{customer.name}</strong><span>{customer.mobile} · {customer.type.toUpperCase()}</span></button>
      {/each}
      {#each matchingCrmLeads as lead (lead.id)}
        <button type="button" class="crm-lead-result" onclick={() => chooseCrmLead(lead)}><strong>{lead.name}</strong><span>{lead.mobile} · CRM {lead.leadNo} · {lead.stage.toUpperCase()}</span></button>
      {/each}
      {#if crmSearchLoading}<p role="status">Loading CRM suggestions…</p>{:else if crmSearchError}<p role="alert">CRM suggestions unavailable. <button type="button" onclick={()=>void loadCrmSuggestions()}>Retry</button></p>{:else if matchingCustomers.length===0 && matchingCrmLeads.length===0 && (!canAccessModule(currentRole,'crm')||crmSearchReady)}<p>No matching customer or CRM lead found. Check the name/mobile, or save a customer profile. WhatsApp enquiries enter CRM from incoming messages.</p>{/if}
    </div>
  {/if}
  {/if}

  {/if}
  </section>{/if}
</div>

{#if channelChosen&&channel === 'online'}
  <section class="panel shipping-panel">
    <div class="shipping-heading"><div><h2>Online delivery details</h2><p>Enter the recipient's delivery address. These details will be saved with the sale and carried into Dispatch & Fulfilment.</p></div><span class="shipping-tag">Shipping address</span></div>
    <div class="shipping-grid">
      <label class="shipping-wide">Full delivery address *
        <textarea rows="2" bind:value={shippingAddress} placeholder="House / flat, street, area, landmark"></textarea>
      </label>
      <label>City / town *
        <input bind:value={shippingCity} placeholder="City or town" />
      </label>
      <label>State *
        <input bind:value={shippingState} placeholder="State" />
      </label>
      <label>Alternate mobile<input bind:value={customerAlternateMobile} placeholder="Optional contact number" /></label>
      <label>PIN code *
        <input value={shippingPincode} oninput={handleShippingPinInput} maxlength="6" inputmode="numeric" placeholder="6-digit PIN" autocomplete="postal-code" />
      </label>
      <label>Area / locality (optional)<input bind:value={shippingPostOffice} placeholder="Neighbourhood or delivery locality" /></label>
    </div>
  </section>
{/if}

{#if channelChosen&&channel === 'exhibition'}
  {#if eventOptions.length>1&&!cart.length&&!editingExistingInvoice}<label class="event-switch">Exhibition<select aria-label="Exhibition for this bill" value={activeExhibition?.id??''} onchange={e=>selectExhibition(e.currentTarget.value)} disabled={saving||loading||heldPending()}><option value="">Choose exhibition</option>{#each eventOptions as event}<option value={event.id}>{event.name} · {event.city}</option>{/each}</select></label>{/if}
  {#if scopeExhibition()&&activeExhibition?.id}{#key activeExhibition.id}<details class="event-drawer"><summary>Exhibition drawer · {eventDrawerReady?'Open':'Open drawer to bill'}</summary>{#await import('./CashierShiftPanel.svelte')}<small>Loading drawer…</small>{:then module}{@const Drawer=module.default}<Drawer eventId={activeExhibition.id} eventName={activeExhibition.name} onShiftAccessChange={(ready,id)=>{eventDrawerReady=ready;eventDrawerId=ready?(id??''):'';}}/>{:catch}<small>Drawer unavailable. Reconnect before billing.</small>{/await}</details>{/key}{/if}
  <div class="pos-message success">Exhibition: <strong>{(invoiceEditExhibition ?? activeExhibition)?.name}</strong>{#if (invoiceEditExhibition ?? activeExhibition)?.venue} · {(invoiceEditExhibition ?? activeExhibition)?.venue}{/if}{#if (invoiceEditExhibition ?? activeExhibition)?.city} · {(invoiceEditExhibition ?? activeExhibition)?.city}{/if}{#if editingExistingInvoice} · Original event attribution preserved unless explicitly corrected{/if}</div>
{/if}

<details class="panel mobile-held-bills-panel">
  <summary class="held-bills-heading"><strong>Held bills</strong><span>{heldBills.length} waiting <i aria-hidden="true">⌄</i></span></summary>
  {#if heldBills.length === 0}
    <small>No bills on hold.</small>
  {:else}
    {#each heldBills as held (held.id)}
      <div class="held-bill-row">
        <div><strong>{held.customerName || 'Walk-in customer'}</strong><small>{held.channel.toUpperCase()}{#if held.eventId} · {eventOptions.find(e=>e.id===held.eventId)?.name??'Original exhibition'}{/if} · {held.createdByName || 'POS staff'} · {held.cart?.length ?? 0} product lines</small></div>
        <div class="held-bill-actions">
          <button type="button" onclick={() => resumeHeldBill(held)} disabled={!!resumingHeldBillId || cart.length > 0 || heldDiscardPending()}>{resumingHeldBillId === held.id ? 'Resuming…' : 'Resume'}</button>
          <button type="button" class="held-bill-discard" aria-label="Discard held bill" onclick={() => discardHeldBill(held)} disabled={!canSubmitHeldDiscard()||heldDiscardPending()}>×</button>
        </div>
      </div>
    {/each}
  {/if}
</details>

<div class="pos-layout">
  <section class="panel product-panel">
    <div class="panel-title"><div><h2>Select products</h2><p>Search, scan or tap a product.</p></div></div>
    {#if previousPriceBusy||previousPriceError}<div class="previous-price-state" role="status">{previousPriceBusy?'Checking previous prices…':previousPriceError}{#if !previousPriceBusy&&selectedCustomerId}<button type="button" onclick={()=>loadPriorPrices(selectedCustomerId,channel,editingExistingInvoice)}>Retry</button>{/if}</div>{/if}
    <div class="product-search-row">
      <input class="search-input" bind:value={queryText} onkeydown={handleProductSearchKeydown} placeholder="Search product or enter barcode…" autocomplete="off" inputmode="search" aria-label="Search products or enter barcode" disabled={!channelChosen||loading||!authorized} />
      <button type="button" class="camera-scan-button" onclick={startCameraBarcodeScanner} disabled={!channelChosen||loading||!authorized||(editingExistingInvoice && invoiceEditPaid)} aria-label="Scan barcode using camera" title="Scan barcode using camera">▣ <span>Scan</span></button>
    </div>
    <div class="product-categories" role="group" aria-label="Filter product category">
      {#each productCategories as category}
        <button type="button" class:active={productCategory === category} onclick={() => productCategory = category}>{category}</button>
      {/each}
    </div>
    {#if loading}
      <div class="cart-empty">Loading products and stock…</div>
    {:else if !authorized}
      <div class="cart-empty">POS access unavailable. Check authentication and Firestore permissions.</div>
    {:else if !channelChosen}
      <div class="cart-empty" role="status">Choose sales channel to see products and stock.</div>
    {:else if filteredProducts.length === 0}
      <div class="cart-empty">No active products found.</div>
    {:else}
      <div class="product-list product-grid">
        {#each filteredProducts as product (product.id)}
          <div class="product-row">
            {#if product.imageUrl}
              <img class="product-thumb product-image" src={product.imageUrl} alt={product.name} loading="lazy" />
            {:else}
              <div class="product-thumb product-placeholder">W</div>
            {/if}
            <div class="product-info product-info-add" role="button" tabindex="0"
              aria-label={'Add ' + product.name + ' to current bill'}
              aria-disabled={!canAddProduct(product)}
              onclick={() => { if (canAddProduct(product)) addProduct(product); }}
              onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (canAddProduct(product)) addProduct(product); } }}>
              <strong>{product.name}</strong><small>{product.sku} · {product.piecesPerPack > 1 ? Math.floor(availableFor(product.id) * product.piecesPerPack) + ' pieces / ' + availableFor(product.id) + ' packs' : availableFor(product.id) + ' ' + product.unit} available</small>
            </div>
            <div class="product-price">{money(priceFor(product))}{#if actualPrice(product.id,'pack')}<small class="product-previous-price">Last billed {money(actualPrice(product.id,'pack')!.pricePaise/100)}</small>{/if}</div>
            <button class="add-symbol" onclick={() => addProduct(product)} disabled={!canAddProduct(product)}>+</button>
            {#if product.piecesPerPack > 1 && product.piecePrice > 0}<button class="piece-add-button" onclick={() => addProduct(product, 'piece')} disabled={!canAddProduct(product, 'piece')}>+ 1 pc · {money(product.piecePrice)}</button>{/if}
          </div>
        {/each}
      </div>
    {/if}
    <div class="pos-footnote">Prices and availability follow the selected channel and existing stock rules.</div>
  </section>

  <section class="panel cart-panel">
    <div class="panel-title">
      <div><h2>{editingExistingInvoice ? 'Revised invoice' : 'Current bill'}</h2><p>{!channelChosen?'Choose sales channel':channel === 'store' ? 'Shop sale' : channel === 'b2b' ? 'Business-to-business sale' : channel === 'exhibition' ? 'Exhibition sale · ' + ((invoiceEditExhibition ?? activeExhibition)?.name ?? '') : 'Online / D2C sale'}</p></div>
      <span class="tag">{cartUnits} units</span>
    </div>

    {#if !editingExistingInvoice}
      <details class="held-bills-panel">
        <summary class="held-bills-heading"><strong>Held bills</strong><span>{heldBills.length} waiting <i aria-hidden="true">⌄</i></span></summary>
        {#if heldBills.length === 0}
          <small>No bills on hold.</small>
        {:else}
          {#each heldBills as held (held.id)}
            <div class="held-bill-row">
              <div><strong>{held.customerName || 'Walk-in customer'}</strong><small>{held.channel.toUpperCase()}{#if held.eventId} · {eventOptions.find(e=>e.id===held.eventId)?.name??'Original exhibition'}{/if} · {held.createdByName || 'POS staff'} · {held.cart?.length ?? 0} product lines</small></div>
              <div class="held-bill-actions">
                <button type="button" onclick={() => resumeHeldBill(held)} disabled={!!resumingHeldBillId || cart.length > 0 || heldDiscardPending()}>{resumingHeldBillId === held.id ? 'Resuming…' : 'Resume'}</button>
                <button type="button" class="held-bill-discard" aria-label="Discard held bill" onclick={() => discardHeldBill(held)} disabled={!canSubmitHeldDiscard()||heldDiscardPending()}>×</button>
              </div>
            </div>
          {/each}
        {/if}
      </details>
    {/if}
    {#if cart.length === 0}
      <div class="cart-empty">Add products to begin a bill.</div>
    {:else}
      {#each cart as row (row.product.id)}
        <div class="cart-row">
          <div class="cart-line-info">
            <strong>{row.product.name}{row.isFree ? ' · FREE ITEM' : ''}</strong>
            <small>Master price: {money(row.masterPrice)} · {row.qty} {displayUnit(row)}</small>
            {#if !row.isFree&&actualPrice(row.product.id,row.saleUnit)}
              {@const last=actualPrice(row.product.id,row.saleUnit)!}
              <div class="previous-actual-price"><small>Last billed: {money(last.pricePaise/100)} / {last.unitLabel} · {last.source==='vyapar'?'Vyapar':'WELLWITH'}</small>{#if last.reviewRequired}<small>Price requires review before reuse.</small>{:else if row.saleUnit==='piece'}<small>Loose-piece price: review manually; no automatic price.</small>{/if}</div>
            {/if}
            {#if !row.isFree&&priorPrice(row.product.id,row.saleUnit)}
              {@const p=priorPrice(row.product.id,row.saleUnit)!}
              <div class="previous-unit-price"><small>Suggested next price: {money(p.price)}{p.basis==='paid_order'?' · captured order':p.basis==='history'?' · Vyapar': ' · repeat purchase'}{p.price!==p.originalPrice?' · current floor':p.basis==='invoice'&&actualPrice(row.product.id,row.saleUnit)&&p.originalPrice!==actualPrice(row.product.id,row.saleUnit)!.pricePaise/100?' · promotion base':''}</small><button type="button" disabled={row.unitPrice===p.price} onclick={()=>adoptPriorPrice(row)}>{row.unitPrice===p.price?'✓ Applied':'Use suggested price'}</button></div>
            {/if}
            <div class="invoice-edit-line-fields">
              <label class="line-selling-price">Selling price (₹)
                <input type="number" min="0" max="10000000" step="0.01" value={row.unitPrice}
                  disabled={row.isFree === true || (editingExistingInvoice && invoiceEditPaid)}
                  oninput={(e) => changeSellingPrice(row.product.id, e.currentTarget.value)}
                  aria-label={'Selling price for ' + row.product.name} />
              </label>
              {#if editingExistingInvoice}
                <label>GST %
                  <input type="number" min="0" max="100" step="0.01" value={row.product.gstRate}
                    disabled={invoiceEditPaid}
                    oninput={(e) => changeGstRate(row.product.id, e.currentTarget.value)}
                    aria-label={'GST rate for ' + row.product.name} />
                </label>
                {#if row.product.piecesPerPack > 1}
                  <label>Sale unit
                    <select value={row.saleUnit} disabled={!channelChosen||invoiceEditPaid}
                      onchange={(e) => changeSaleUnit(row.product.id, e.currentTarget.value as 'pack' | 'piece')}>
                      <option value="pack">{row.product.unit} / pack</option>
                      <option value="piece">Individual piece</option>
                    </select>
                  </label>
                {/if}
              {/if}
            </div>
            <div class="free-item-actions">
              <button type="button" class:active={row.isFree === true} disabled={editingExistingInvoice && invoiceEditPaid}
                onclick={() => toggleFreeItem(row.product.id)}>{row.isFree ? '✓ Free item — restore price' : 'Free item'}</button>
            </div>
            <div class="qty-controls">
              <button type="button" disabled={editingExistingInvoice && invoiceEditPaid} onclick={() => changeQty(row.product.id, row.qty - 1)}>−</button>
              <span>{row.qty}</span>
              <button type="button" disabled={!channelChosen||(editingExistingInvoice && invoiceEditPaid)} onclick={() => changeQty(row.product.id, row.qty + 1)}>+</button>
              <button type="button" class="remove-line" disabled={editingExistingInvoice && invoiceEditPaid} onclick={() => changeQty(row.product.id, 0)}>Remove</button>
            </div>
          </div>
          <strong>{money(row.qty * row.unitPrice)}</strong>
        </div>
      {/each}
    {/if}
    {#if cart.length > 0}
      {#if !editingExistingInvoice}<button type="button" class="hold-bill-button" onclick={holdCurrentBill} disabled={holdingBill || saving || !authorized}>{holdingBill ? 'Holding bill…' : 'Ⅱ Hold this bill'}</button>{/if}
      <div class="cart-adjustments">
        <div class="cart-total"><span>{editingExistingInvoice ? 'Revised invoice total · GST inclusive' : 'Bill total · GST inclusive'}</span><strong>{money(subtotal)}</strong></div>
        <div class="cart-tax-row"><span>GST included in total</span><strong>{money(includedGst)}</strong></div>
        {#if editingExistingInvoice}
          <div class="cart-payment-heading">Existing payment record</div>
          {#if invoiceEditPaid}
            <div class="checkout-payment-status paid">
              <strong>{invoiceEditSale?.paymentMode} · {money(Number(invoiceEditSale?.paidAmount ?? invoiceEditSale?.total ?? 0))} recorded</strong>
              <span>Payment mode, amount and terminal evidence are locked. This correction will not create, alter or reverse a payment.</span>
            </div>
          {:else}
            <label class="cart-payment-select">Unpaid settlement method
              <select bind:value={paymentMode}>
                <option value="Credit">Credit</option>
                <option value="COD">COD</option>
              </select>
            </label>
            {#if paymentMode === 'Credit'}
              <label class="cart-payment-select">Credit due date
                <input type="date" bind:value={creditDueDate} />
              </label>
            {/if}
            <div class="checkout-payment-status unpaid">
              <strong>{paymentMode === 'COD' ? 'Collect on delivery' : 'Credit sale'}</strong>
              <span>{money(subtotal)} will remain outstanding. No payment receipt is being recorded in this correction.</span>
            </div>
          {/if}
        {:else}
          <div class="cart-payment-heading">Payment mode <span>*</span></div>
          <div class="cart-payment-options" role="group" aria-label="Payment mode">
            {#each channelPaymentMethods.filter(m => ['Cash','UPI','Card','Bank transfer'].includes(m)) as method}
              <button type="button" class:active={paymentMode === method} aria-label={method} aria-pressed={paymentMode===method} onclick={() => changePaymentMode(method)}>{method === 'Cash' ? '▣' : method === 'UPI' ? '◈' : method === 'Card' ? '▤' : '⌂'} <span>{method === 'Bank transfer' ? 'Bank' : method}</span></button>
            {/each}
          </div>
          <label class="cart-payment-select">Other payment methods
            <select value={paymentMode} onchange={(e) => { if (e.currentTarget.value === 'Split') setSplitPayment(true); else changePaymentMode(e.currentTarget.value); }}>{#if paymentMode!=='Split' && !channelPaymentMethods.filter(m=>!['Cash','UPI','Card','Bank transfer'].includes(m)).includes(paymentMode)}<option value={paymentMode} disabled>Choose another method</option>{/if}<option value="Split">Split payment</option>{#each channelPaymentMethods.filter(m=>!['Cash','UPI','Card','Bank transfer'].includes(m)) as method}<option value={method}>{method}</option>{/each}</select>
          </label>
          {#if paymentMode === 'Split'}
            <div class="split-payment-editor">
              <div class="split-payment-heading"><strong>Split payment allocation</strong><span>{money(splitPaidTotal)} / {money(subtotal)}</span></div>
              {#each splitTenders as tender, i}
                <div class="split-payment-row">
                  <label>Method
                    <select value={tender.method} onchange={(e) => updateSplitTender(i, { method: e.currentTarget.value as SplitTender['method'], reference: '' })}>
                      <option value="Cash">Cash</option><option value="UPI">UPI</option><option value="Card">Card</option><option value="Bank transfer">Bank transfer</option>
                    </select>
                  </label>
                  <label>Amount (₹)
                    <input type="number" min="0.01" step="0.01" value={tender.amount || ''} oninput={(e) => updateSplitTender(i, { amount: Number(e.currentTarget.value) })} />
                  </label>
                  {#if tender.method === 'UPI' || tender.method === 'Bank transfer'}
                    <label class="split-reference">Reference (optional)
                      <input value={tender.reference} maxlength="64" oninput={(e) => updateSplitTender(i, { reference: e.currentTarget.value })} placeholder="Transaction reference" />
                    </label>
                  {/if}
                  {#if splitTenders.length > 2}<button type="button" class="split-remove" onclick={() => removeSplitTender(i)} aria-label="Remove payment row">×</button>{/if}
                </div>
              {/each}
              <div class="split-payment-footer">
                <button type="button" onclick={addSplitTender} disabled={splitTenders.length >= 4}>＋ Add payment method</button>
                <strong class:split-balanced={splitIsBalanced} class:split-unbalanced={!splitIsBalanced}>{splitIsBalanced ? 'Fully allocated' : !splitHasValidRows ? 'Enter both amounts' : 'Difference: ' + money(subtotal - splitPaidTotal)}</strong>
              </div>
              <p class="split-payment-hint">Divide the bill between payment methods. The total must match the bill exactly.</p>
            </div>
          {/if}
          {#if paymentMode === 'Credit'}
            <label class="cart-payment-select">Credit due date
              <input type="date" bind:value={creditDueDate} min={today} />
            </label>
          {/if}
        {/if}
      </div>
    {:else}
      <div class="cart-total"><span>Total</span><strong>{money(subtotal)}</strong></div>
    {/if}
    {#if editingExistingInvoice}
      <label class="invoice-edit-reason">Reason for correction *
        <textarea bind:value={invoiceEditReason} rows="3" placeholder="Explain why this original invoice needs correction (minimum 8 characters)"></textarea>
      </label>
      <div class="invoice-edit-actions">
        <button type="button" class="checkout-cancel" onclick={cancelExistingInvoiceEdit} disabled={invoiceEditSaving}>Cancel editing</button>
        <button type="button" class="checkout-confirm" onclick={openCheckout} disabled={invoiceEditSaving || loading || !authorized || !channelChosen || cart.length === 0}>Review correction</button>
      </div>
    {:else}
      <button class="primary-button" onclick={openCheckout} disabled={saving || loading || !authorized || !channelChosen || !paymentChosen || cart.length === 0}>Review bill &amp; payment</button>
      {#if lastInvoice}<p class="last-invoice">Last completed invoice: <strong>{lastInvoice}</strong></p>{/if}
    {/if}
    <p class="prototype-note">{editingExistingInvoice ? 'The original invoice number is retained. Stock changes are reconciled against the original batch movements in one Firestore transaction.' : 'Sale record, batch deductions and movement history are committed in one Firestore transaction. No payment gateway is connected.'}</p>
  </section>
</div>

{#snippet invoiceConsentPanel()}
      {#if !editingExistingInvoice&&channelChosen&&paymentChosen&&['store','exhibition'].includes(channel)}
        {#if walkInSale||!customerName.trim()||!(/^[6-9]\d{9}$/.test(normalizeIndianMobile(customerMobile)))}
          <div class="checkout-wa-unavailable" role="status"><strong>WhatsApp invoice</strong><small>Add the customer's name and valid mobile number to enable WhatsApp invoice permission.</small></div>
        {:else if paymentIsUnpaid||selectedSaleDate!==today||connectivityState!=='online'}
          <div class="checkout-wa-unavailable" role="status"><strong>WhatsApp invoice</strong><small>{paymentIsUnpaid?'Available for fully paid bills.':selectedSaleDate!==today?'Available for today’s original invoice.':'Invoice permission unavailable while offline.'} You can complete billing normally.</small></div>
        {:else}
          {#key channel+':'+selectedCustomerId+':'+normalizeIndianMobile(customerMobile)}
            <InvoiceConsentAtCheckout customerId={selectedCustomerId||null} read={readInvoicePermission} onChange={value=>invoiceConsentChoice=value}/>
          {/key}
        {/if}
      {/if}
{/snippet}

{#if cart.length > 0 && !checkoutOpen && !mobileCartOpen}
  <div class="mobile-bill-bar" aria-live="polite">
    {#if !editingExistingInvoice}
      <button type="button" class="mobile-cart-peek" onclick={openMobileCart} aria-expanded={false}>
        <span>🛒 {cartUnits} {cartUnits === 1 ? 'item' : 'items'}</span><strong>{money(subtotal)}</strong><span class="cart-chevron">⌃</span>
      </button>
    {:else}
      <div class="mobile-cart-peek"><span>Editing {invoiceEditSale?.invoiceNo}</span><strong>{money(subtotal)}</strong></div>
    {/if}
    <button type="button" class="mobile-checkout-button" onclick={editingExistingInvoice ? openCheckout : openMobileCart}
      disabled={saving || invoiceEditSaving || loading || !authorized || !channelChosen}>{editingExistingInvoice ? 'Review correction' : 'Checkout'}</button>
  </div>
{/if}
{#if !editingExistingInvoice && mobileCartOpen && cart.length > 0 && !checkoutOpen}
  <div class="mobile-cart-scrim" role="presentation" onclick={() => mobileCartOpen = false}></div>
  <section class="mobile-cart-drawer" role="dialog" aria-modal="true" aria-label="Current bill and payment">
    <div class="mobile-drawer-handle"><span></span></div>
    <div class="mobile-drawer-heading">
      <div><strong>Current bill</strong><small>{cartUnits} {cartUnits === 1 ? 'item' : 'items'} · {channel.toUpperCase()} sale</small></div>
      <button type="button" onclick={() => mobileCartOpen = false} aria-label="Close cart">×</button>
    </div>
    <div class="mobile-drawer-content">
      {#if previousPriceBusy||previousPriceError}<div class="previous-price-state" role="status">{previousPriceBusy?'Checking previous prices…':previousPriceError}{#if !previousPriceBusy&&selectedCustomerId}<button type="button" onclick={()=>loadPriorPrices(selectedCustomerId,channel,false)}>Retry</button>{/if}</div>{/if}
      <div class="mobile-cart-lines">
        {#each cart as row (row.product.id)}
          <div class="mobile-cart-line">
            <div class="mobile-cart-line-main"><strong>{row.product.name}{row.isFree ? ' · FREE ITEM' : ''}</strong><small>Master price: {money(row.masterPrice)} · {row.qty} {displayUnit(row)}</small>{#if !row.isFree&&actualPrice(row.product.id,row.saleUnit)}
              {@const last=actualPrice(row.product.id,row.saleUnit)!}
              <div class="previous-actual-price"><small>Last billed: {money(last.pricePaise/100)} / {last.unitLabel} · {last.source==='vyapar'?'Vyapar':'WELLWITH'}</small>{#if last.reviewRequired}<small>Price requires review before reuse.</small>{:else if row.saleUnit==='piece'}<small>Loose-piece price: review manually; no automatic price.</small>{/if}</div>
            {/if}
            {#if !row.isFree&&priorPrice(row.product.id,row.saleUnit)}
              {@const p=priorPrice(row.product.id,row.saleUnit)!}
              <div class="previous-unit-price"><small>Suggested next price: {money(p.price)}{p.basis==='paid_order'?' · captured order':p.basis==='history'?' · Vyapar': ' · repeat purchase'}{p.price!==p.originalPrice?' · current floor':p.basis==='invoice'&&actualPrice(row.product.id,row.saleUnit)&&p.originalPrice!==actualPrice(row.product.id,row.saleUnit)!.pricePaise/100?' · promotion base':''}</small><button type="button" disabled={row.unitPrice===p.price} onclick={()=>adoptPriorPrice(row)}>{row.unitPrice===p.price?'✓ Applied':'Use suggested price'}</button></div>
            {/if}<label class="line-selling-price">Selling price (₹) <input type="number" min="0.01" max="10000000" step="0.01" value={row.unitPrice} disabled={row.isFree === true} oninput={(e) => changeSellingPrice(row.product.id, e.currentTarget.value)} aria-label={`Selling price for ${row.product.name}`} /></label>
            <div class="free-item-actions"><button type="button" class:active={row.isFree === true} onclick={() => toggleFreeItem(row.product.id)}>{row.isFree ? '✓ Free item — restore price' : 'Free item'}</button></div></div>
            <strong class="mobile-line-total">{money(row.qty * row.unitPrice)}</strong>
            <div class="qty-controls"><button type="button" onclick={() => changeQty(row.product.id, row.qty - 1)} aria-label="Decrease quantity">−</button><span>{row.qty}</span><button type="button" disabled={!channelChosen} onclick={() => changeQty(row.product.id, row.qty + 1)} aria-label="Increase quantity">+</button><button type="button" class="remove-line" onclick={() => changeQty(row.product.id, 0)}>Remove</button></div>
          </div>
        {/each}
      </div>
      <div class="mobile-bill-summary-card">
        <div><span>Bill total · GST inclusive</span><strong>{money(subtotal)}</strong></div>
        <small>GST included: {money(includedGst)}</small>
      </div>
      <details class="mobile-sale-date"><summary>Sale date <strong>{selectedSaleDate}</strong> <span aria-hidden="true">⌄</span></summary><label class="cart-payment-select mobile-payment-select">Actual sale date<input type="date" aria-label="Actual sale date" bind:value={selectedSaleDate} min={earliestBackdate} max={today} /></label></details>
      <div class="mobile-payment-section">
        <div class="cart-payment-heading">Select payment method <span>*</span></div>
        <div class="cart-payment-options mobile-payment-options" role="group" aria-label="Select payment method">
          {#each channelPaymentMethods.filter(m => ['Cash','UPI','Card','Bank transfer'].includes(m)) as method}
            <button type="button" class:active={paymentMode === method} aria-label={method} aria-pressed={paymentMode === method} onclick={() => changePaymentMode(method)}>{method === 'Cash' ? '▣' : method === 'UPI' ? '◈' : method === 'Card' ? '▤' : '⌂'} <span>{method === 'Bank transfer' ? 'Bank' : method}</span></button>
          {/each}
        </div>
        <label class="cart-payment-select mobile-payment-select">Other payment methods
          <select value={paymentMode} onchange={(e) => { if (e.currentTarget.value === 'Split') setSplitPayment(true); else changePaymentMode(e.currentTarget.value); }}>{#if paymentMode!=='Split' && !channelPaymentMethods.filter(m=>!['Cash','UPI','Card','Bank transfer'].includes(m)).includes(paymentMode)}<option value={paymentMode} disabled>Choose another method</option>{/if}<option value="Split">Split payment</option>{#each channelPaymentMethods.filter(m=>!['Cash','UPI','Card','Bank transfer'].includes(m)) as method}<option value={method}>{method}</option>{/each}</select>
        </label>
        {#if paymentMode === 'Credit'}
          <label class="cart-payment-select mobile-payment-select">Credit due date
            <input type="date" bind:value={creditDueDate} min={today} />
          </label>
        {/if}
        {#if paymentMode === 'Split'}
          <div class="split-payment-editor mobile-split-payment-editor">
            <div class="split-payment-heading"><strong>Split payment allocation</strong><span>{money(splitPaidTotal)} / {money(subtotal)}</span></div>
            {#each splitTenders as tender, i}
              <div class="split-payment-row">
                <label>Method
                  <select value={tender.method} onchange={(e) => updateSplitTender(i, { method: e.currentTarget.value as SplitTender['method'], reference: '' })}>
                    <option value="Cash">Cash</option><option value="UPI">UPI</option><option value="Card">Card</option><option value="Bank transfer">Bank transfer</option>
                  </select>
                </label>
                <label>Amount (₹)
                  <input type="number" min="0" step="0.01" value={tender.amount} oninput={(e) => updateSplitTender(i, { amount: Number(e.currentTarget.value) })} />
                </label>
                {#if tender.method !== 'Cash'}
                  <label class="split-reference">Reference (optional)
                    <input value={tender.reference} maxlength="64" oninput={(e) => updateSplitTender(i, { reference: e.currentTarget.value })} placeholder="Transaction reference" />
                  </label>
                {/if}
                {#if splitTenders.length > 2}<button type="button" class="split-remove" onclick={() => removeSplitTender(i)} aria-label="Remove payment row">×</button>{/if}
              </div>
            {/each}
            <div class="split-payment-footer">
              <button type="button" onclick={addSplitTender} disabled={splitTenders.length >= 4}>＋ Add payment method</button>
              <strong class:split-balanced={splitIsBalanced} class:split-unbalanced={!splitIsBalanced}>{splitIsBalanced ? 'Fully allocated' : 'Difference: ' + money(subtotal - splitPaidTotal)}</strong>
            </div>
          </div>
        {/if}
        {#if !paymentChosen}
          <p class="mobile-payment-hint" role="status">Choose payment method before confirming.</p>
        {:else if !paymentIsUnpaid}
          <label class="payment-confirm-check mobile-payment-confirm-check">
            <input type="checkbox" bind:checked={paymentConfirmed} disabled={expoPending()||checkingExhibitionStock||exhibitionStockBlocked()||channel==='exhibition'&&exhibitionStockReviewFailed} />
            <span>I have received and verified the full payment of <strong>{money(subtotal)}</strong>{paymentMode === 'Split' ? ' across the selected payment methods' : paymentMode.toLowerCase() === 'card' ? ' on the physical terminal' : ' through ' + paymentMode}.</span>
          </label>
        {:else}
          <div class="checkout-payment-status unpaid"><strong>{paymentMode.toLowerCase() === 'cod' ? 'Collect on delivery' : 'Credit sale'}</strong><span>{money(subtotal)} will remain outstanding{paymentMode === 'Credit' ? ' · Due ' + creditDueDate : ''}.</span></div>
        {/if}
        {#if hasExhibitionCartShortage()}<div class="pos-message warning pos-shortage-notice" role="status">{shortageMessage()}</div>{/if}
        <p class="mobile-payment-hint">Confirming records the sale and deducts stock. No automatic payment verification is connected.</p>
        {#if error}<div class="pos-message error mobile-checkout-error" role="alert">{error}</div>{/if}
        {#if expoRecoveryError||expoPending()}<div class="pos-message warning" role="status"><strong>Exhibition payment recovery</strong><p>{expoRecoveryError||'Complete the original invoice only. Do not collect payment again.'}</p><button type="button" class="secondary" onclick={()=>recoverExhibitionAttempt(true)} disabled={expoRecovering||saving}>Recover original bill</button></div>{/if}
      </div>
    </div>
    <div class="mobile-drawer-footer">
      {#if !editingExistingInvoice}
        <button type="button" class="hold-bill-button" onclick={holdCurrentBill} disabled={holdingBill || saving || loading || !authorized || cart.length === 0}>
          {holdingBill ? 'Holding bill…' : 'Ⅱ Hold this bill'}
        </button>
      {/if}
      {#if connectivityState === 'offline'&&channel!=='exhibition'}
        <button type="button" class="hold-bill-button" onclick={queueCurrentOrder} disabled={offlineQueueSaving || saving || loading || !authorized}>
          {offlineQueueSaving ? 'Saving to queue…' : 'Save order to offline queue'}
        </button>
      {/if}
      {@render invoiceConsentPanel()}
      {#if priorCheckoutWarning()}<div class="previous-price-state previous-checkout-warning" role="alert">{priorCheckoutWarning()}</div>{/if}
      <button class="primary-button" onclick={completeSale}
        disabled={saving || loading || checkingExhibitionStock || channel==='exhibition'&&!expoPending()&&exhibitionStockReviewFailed || exhibitionStockBlocked()&&!expoPending() || !authorized || !channelChosen || !paymentChosen || cart.length === 0 || (!paymentIsUnpaid && (!paymentConfirmed || (paymentMode === 'Split' && !splitIsBalanced)))}>
        {saving ? 'Saving sale…' : expoPending()?'Retry original invoice':'Confirm & complete sale'} <span>· {money(subtotal)}</span>
      </button>
    </div>
  </section>
{/if}

{#if cameraScannerOpen}
  <div class="camera-scanner-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) stopCameraBarcodeScanner(); }}>
    <section class="camera-scanner-sheet" role="dialog" aria-modal="true" aria-labelledby="camera-scanner-title">
      <div class="camera-scanner-header">
        <div><h2 id="camera-scanner-title">Continuous product scanning</h2><p>Scan each product in sequence. Move one barcode out of view before presenting the next.</p></div>
        <button type="button" aria-label="Close scanner" onclick={stopCameraBarcodeScanner}>×</button>
      </div>
      {#if scannerStream}
        <div class="camera-preview-frame">
          <video bind:this={scannerVideo} autoplay muted playsinline></video>
          <div class="camera-target-frame"></div>
        </div>
      {/if}
      {#if cameraScannerError}
        <div class="camera-scanner-feedback error">{cameraScannerError}</div>
      {:else}
        <div class="camera-scanner-feedback">
          <strong>{scannerAddedCount} product scan{scannerAddedCount === 1 ? '' : 's'} added</strong>
          <span>{cameraScannerMessage}</span>
        </div>
      {/if}
      <div class="camera-scanner-actions">
        <button type="button" class="camera-scanner-cancel" onclick={stopCameraBarcodeScanner}>Close scanner</button>
        {#if cameraScannerError && cameraScannerError.includes('permission')}
          <button type="button" class="camera-scanner-retry" onclick={startCameraBarcodeScanner}>Try again</button>
        {/if}
      </div>
    </section>
  </div>
{/if}

{#if checkoutOpen}
  <div class="checkout-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeCheckout(); }}>
    <section class="checkout-sheet" role="dialog" aria-modal="true" aria-labelledby="checkout-title">
      <div class="checkout-sheet-header">
        <div><p class="eyebrow">{editingExistingInvoice ? 'INVOICE CORRECTION REVIEW' : 'FINAL BILL REVIEW'}</p><h2 id="checkout-title">{editingExistingInvoice ? 'Review invoice correction' : 'Confirm checkout'}</h2></div>
        <button type="button" class="checkout-close" aria-label="Close checkout" onclick={closeCheckout} disabled={saving || invoiceEditSaving}>×</button>
      </div>
      <div class="checkout-meta">
        <span>{channel === 'store' ? 'Store sale' : channel === 'b2b' ? 'B2B sale' : channel === 'online' ? 'Online / D2C sale' : 'Exhibition sale'}</span>
        <span>{cartUnits} {cartUnits === 1 ? 'item' : 'items'}</span>
      </div>
      {#if editingExistingInvoice}
        <div class="invoice-edit-mode-banner">
          <strong>Updating original invoice {invoiceEditSale?.invoiceNo}</strong>
          <span>No new invoice will be created and the original invoice number/sequence will not change.</span>
        </div>
      {/if}
      {#if priorCheckoutWarning()}<div class="previous-price-state previous-checkout-warning" role="alert">{priorCheckoutWarning()}</div>{/if}
      <div class="checkout-lines">
        {#each cart as row (row.product.id)}
          <div class="checkout-line"><div><strong>{row.product.name}{row.isFree ? ' · FREE ITEM' : ''}</strong><small>{row.qty} {displayUnit(row)} × {money(row.unitPrice)}</small></div><strong>{money(row.qty * row.unitPrice)}</strong></div>
        {/each}
      </div>
      <div class="checkout-total"><span>{editingExistingInvoice ? 'Revised invoice total' : 'Amount payable'}</span><strong>{money(subtotal)}</strong></div>
      <div class="checkout-payment-card">
        {#if editingExistingInvoice}
          <div class="checkout-payment-row"><span>Payment record</span><strong>{invoiceEditSale?.paymentMode}</strong></div>
          {#if invoiceEditPaid}
            <div class="checkout-payment-status paid">
              <strong>{money(Number(invoiceEditSale?.paidAmount ?? invoiceEditSale?.total ?? 0))} already recorded</strong>
              <span>Existing payment amount, method and terminal evidence remain unchanged. Financial line changes are blocked.</span>
            </div>
          {:else}
            <div class="checkout-payment-status unpaid">
              <strong>{paymentMode === 'COD' || paymentMode.toLowerCase() === 'cod' ? 'Collect on delivery' : 'Credit sale'}</strong>
              <span>{money(subtotal)} remains outstanding. Method: {paymentMode}{paymentMode === 'Credit' && creditDueDate ? ' · Due ' + creditDueDate : ''}.</span>
            </div>
          {/if}
        {:else}
          <div class="checkout-payment-row"><span>Payment method</span><strong>{paymentMode}</strong></div>
          {#if paymentMode === 'Split'}
            <div class="checkout-payment-status paid"><strong>Split payment · {money(splitPaidTotal)} received</strong>{#each splitTenders as tender}<span>{tender.method}: {money(tender.amount)}{tender.reference ? ' · ' + tender.reference : ''}</span>{/each}</div>
            <label class="payment-confirm-check"><input type="checkbox" bind:checked={paymentConfirmed} disabled={expoPending()||checkingExhibitionStock||exhibitionStockBlocked()||channel==='exhibition'&&exhibitionStockReviewFailed} /><span>I have received and verified the full payment of <strong>{money(subtotal)}</strong> across the selected payment methods.</span></label>
          {:else if paymentIsUnpaid}
            <div class="checkout-payment-status unpaid"><strong>{paymentMode.toLowerCase() === 'cod' ? 'Collect on delivery' : 'Credit sale'}</strong><span>{money(subtotal)} will remain outstanding{paymentMode === 'Credit' ? ' · Due ' + creditDueDate : ''}.</span></div>
          {:else}
            <div class="checkout-payment-status paid"><strong>Record as paid</strong><span>Verify receipt of {money(subtotal)} through {paymentMode} before confirming.</span></div>
            <label class="payment-confirm-check"><input type="checkbox" bind:checked={paymentConfirmed} disabled={expoPending()||checkingExhibitionStock||exhibitionStockBlocked()||channel==='exhibition'&&exhibitionStockReviewFailed} /><span>I have received and verified the full payment of <strong>{money(subtotal)}</strong>{paymentMode.toLowerCase() === 'card' ? ' on the physical terminal' : ''}.</span></label>
          {/if}
        {/if}
      </div>
      {#if error}<div class="pos-message error checkout-error" role="alert">{error}</div>{/if}
      {#if hasExhibitionCartShortage()}<div class="pos-message warning pos-shortage-notice" role="status">{shortageMessage()}</div>{/if}
      {#if expoRecoveryError||expoPending()}<div class="pos-message warning" role="status"><strong>Exhibition payment recovery</strong><p>{expoRecoveryError||'Complete the original invoice only. Do not collect payment again.'}</p><button type="button" class="secondary" onclick={()=>recoverExhibitionAttempt(true)} disabled={expoRecovering||saving}>Recover original bill</button></div>{/if}
      {#if editingExistingInvoice && invoiceEditError}<div class="pos-message error checkout-error" role="alert">{invoiceEditError}</div>{/if}
      {@render invoiceConsentPanel()}
      <p class="checkout-safety-note">{editingExistingInvoice ? 'Saving applies the validated differences to the original sale, linked stock batches, customer record and append-only correction audit in one Firestore transaction.' : 'Confirming records the sale and deducts stock atomically. No payment gateway or automatic UPI verification is connected.'}</p>
      <div class="checkout-actions">
        {#if connectivityState === 'offline' && channel!=='exhibition' && !editingExistingInvoice}
          <button type="button" class="checkout-cancel" onclick={queueCurrentOrder} disabled={offlineQueueSaving || saving}>{offlineQueueSaving ? 'Saving to queue…' : 'Save to offline queue'}</button>
        {/if}
        <button type="button" class="checkout-cancel" onclick={closeCheckout} disabled={saving || invoiceEditSaving}>Back to bill</button>
        <button type="button" class="checkout-confirm" onclick={editingExistingInvoice ? saveExistingInvoiceEdit : completeSale}
          disabled={saving || invoiceEditSaving || checkingExhibitionStock || channel==='exhibition'&&!expoPending()&&exhibitionStockReviewFailed || exhibitionStockBlocked()&&!expoPending() || (!editingExistingInvoice && (!channelChosen || !paymentChosen || (!paymentIsUnpaid && (!paymentConfirmed || (paymentMode === 'Split' && !splitIsBalanced)))))}>
          {editingExistingInvoice ? (invoiceEditSaving ? 'Saving correction…' : 'Save correction to original invoice') : (saving ? 'Saving sale…' : expoPending()?'Retry original invoice':'Confirm & complete sale')}
        </button>
      </div>
    </section>
  </div>
{/if}
</div>
</div>


<style>
.previous-unit-price{display:grid;gap:3px;padding:6px 0}.previous-unit-price small{color:#315d45;font-weight:650}.previous-unit-price button{justify-self:start;border:1px solid #96b29d;background:#e9f4ec;border-radius:6px;color:#255039;padding:6px 8px;font-size:11px;min-height:32px}
  .checkout-wa-unavailable{display:grid;gap:3px;border:1px solid #dce9db;background:#f8faf7;border-radius:10px;padding:10px;color:#526656;font-size:12px}.checkout-wa-unavailable small{font-size:11px;color:#718071;line-height:1.4}
  .held-bills-panel{margin:0 0 14px;padding:12px;border:1px solid #dce8df;border-radius:13px;background:#f7faf7}.held-bills-heading{display:flex;justify-content:space-between;gap:8px;margin-bottom:8px;color:#244c34}.held-bills-heading span,.held-bills-panel small{color:#6e7c72;font-size:11px}.held-bill-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 0;border-top:1px solid #e4ece5}.held-bill-row>div:first-child{display:grid;gap:3px;min-width:0}.held-bill-row strong{font-size:12px}.held-bill-row small{overflow-wrap:anywhere}.held-bill-actions{display:flex;gap:5px;flex-shrink:0}.held-bill-actions button,.hold-bill-button{border:1px solid #cbdccf;border-radius:8px;background:#fff;color:#176b3d;padding:8px 11px;font-size:12px;font-weight:750}.held-bill-actions .held-bill-discard{color:#a33;border-color:#ead5d5}.hold-bill-button{width:100%;margin:8px 0 12px;background:#eff7f0}.held-bill-actions button:disabled,.hold-bill-button:disabled{opacity:.55}
  .pos-invoice-meta {
    display: grid !important;
    grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.25fr);
    align-items: stretch;
    gap: 12px;
    padding: 14px !important;
    border: 1px solid #dce8df;
    border-radius: 16px;
    background: #f5f9f6;
  }
  .pos-sale-date-compact,
  .pos-next-bill {
    display: flex !important;
    min-width: 0;
    flex-direction: column;
    justify-content: center;
    gap: 8px;
    padding: 12px;
    border: 1px solid #e0e9e2;
    border-radius: 12px;
    background: #fff;
  }
  .pos-meta-label {
    color: #66766b;
    font-size: 10px;
    font-weight: 800;
    letter-spacing: .065em;
    line-height: 1.3;
  }
  .pos-sale-date-compact input[type="date"] {
    display: block;
    box-sizing: border-box;
    width: 100% !important;
    min-width: 0;
    max-width: 100%;
    height: 42px;
    margin: 0;
    padding: 8px 6px;
    border: 1px solid #dce6de;
    border-radius: 8px;
    background: #f8faf8;
    color: #203c2d;
    font: inherit;
    font-size: 13px;
    font-weight: 700;
    text-align: left;
    color-scheme: light;
  }
  .pos-next-bill strong {
    overflow-wrap: anywhere;
    color: #176b3d;
    font-size: clamp(15px, 3.6vw, 20px);
    line-height: 1.2;
    letter-spacing: -.025em;
  }
  .pos-next-bill small {
    color: #78857b;
    font-size: 10px;
    line-height: 1.35;
  }
  @media (max-width: 390px) {
    .pos-invoice-meta { grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); gap: 8px; padding: 10px !important; }
    .pos-sale-date-compact, .pos-next-bill { padding: 9px; }
    .pos-sale-date-compact input[type="date"] { font-size: 11px; }
  }
  .previous-actual-price{display:grid;gap:2px;margin:4px 0;min-width:0;overflow-wrap:anywhere}
  .previous-actual-price small{color:#344054;font-size:.74rem;line-height:1.35}
  .previous-price-state{font-size:.76rem;padding:8px;border-radius:8px;background:#f1f5f9;color:#334155;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;overflow-wrap:anywhere}
  .previous-checkout-warning{background:#fff8e1;border:1px solid #eed9a1;color:#6b4913}
  .previous-price-state button{border:1px solid #cbd5e1;background:white;border-radius:8px;padding:5px 10px;cursor:pointer}
  .quick-customer-action{grid-column:1/-1;display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
  .quick-customer-save{min-height:40px;padding:8px 14px;border:1px solid #176b3d;border-radius:10px;background:#176b3d;color:white;font:inherit;font-weight:700;cursor:pointer}
  .quick-customer-save:disabled{opacity:.55;cursor:not-allowed}
  .quick-customer-action small{font-size:.76rem;color:#a33a31;overflow-wrap:anywhere}
  .product-previous-price{display:block;font-size:.68rem;font-weight:500;line-height:1.25;color:#64748b;white-space:normal}
</style>
