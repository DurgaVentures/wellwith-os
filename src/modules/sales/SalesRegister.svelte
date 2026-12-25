<script lang="ts">
  import InvoicePeriod from './InvoicePeriod.svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, getDoc, getDocs, limit, orderBy, query, where, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { normalizeIndianMobile } from '../../services/customerIdentity';

  type SaleItem = {
    productId?: string; sku?: string; productName?: string; unit?: string; hsn?: string;
    quantity?: number; unitPrice?: number; masterUnitPrice?: number; lineTotal?: number; gstRate?: number; gstSnapshot?: Record<string, unknown>; isFree?: boolean; lineType?: string; saleUnit?: string; stockQuantity?: number; piecesPerPack?: number;
  };
  let { onEditInvoiceInPos = () => {} }: { onEditInvoiceInPos?: (sale: Sale) => void } = $props();
  type Sale = {
    id: string; invoiceNo: string; channel: string; status: string; paymentMode: string;
    customerName: string; customerMobile: string; customerId?: string; customerAddress?: string; customerState?: string; customerStateCode?: string; customerGstin?: string; items: SaleItem[];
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
  const channelTabs = [
    { id: 'all', label: 'All Sales', description: 'Every channel' },
    { id: 'store', label: 'Store', description: 'Retail counter' },
    { id: 'exhibition', label: 'Exhibition', description: 'Events & melas' },
    { id: 'b2b', label: 'B2B', description: 'Trade invoices' },
    { id: 'online', label: 'Online', description: 'Customer store' }
  ] as const;
  const channelSummaries = $derived(channelTabs.map(tab => {
    const records = tab.id === 'all' ? sales : sales.filter(sale => sale.channel === tab.id);
    return {
      ...tab,
      count: records.length,
      completed: records.filter(sale => sale.status === 'completed').length,
      value: records.reduce((sum, sale) => sum + Number(sale.total ?? sale.subtotal ?? 0), 0)
    };
  }));
  let paymentFilter = $state('all');
  let statusFilter = $state('all');
  let fromDate = $state('');
  let toDate = $state('');
  let selectedSale = $state<Sale | null>(null);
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
  import { canCorrectInvoice } from './invoiceCorrection';
  let canEditInvoices = $state(false);
  let canDeleteInvoices = $state(false);
  let invoiceRegisterRole = $state('');
  let waInvoiceResults = $state<Record<string,{busy:boolean;message:string;state?:string;requestId?:string}>>({});
  const canResend=(state?:string)=>['sent','delivered','read'].includes(state||'');
  function canSendRegisterInvoice(sale:Sale){
    return authorized&&!loading&&(['owner','super_admin','manager'].includes(invoiceRegisterRole)||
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
  let invoiceSettings = $state({ legalName: 'DURGA VENTURES', gstin: '29ABAFD3264A1ZV', address: 'SHOP NO 6, KADRI MALLIKATTA MARKET COMPLEX, BESIDE LIONS CLUB, KADRI, MANGALURU 575002', phone: '', stateCode: '29', stateName: 'Karnataka', invoiceFooter: 'Thank you for your business!' });
  let selectedTransferIds = $state<string[]>([]);
  let showTransferModal = $state(false);
  let transferringInvoices = $state(false);
  let transferError = $state('');
  let transferNotice = $state('');
  let transferReason = $state('Corrected sales channel: exhibition sale was mistakenly billed as store sale.');
  let transferExhibition = $state<{ id: string; name: string; venue: string; city: string; state: string; pincode: string; startDate: string; endDate: string } | null>(null);
  let transferFinancialYear = $state('');
  let transferPrefix = $state('EX-');
  let transferStartNumber = $state(0);
  let transferProgress = $state('');
  const selectedStoreSales = $derived(sales.filter(sale => selectedTransferIds.includes(sale.id) && sale.channel === 'store' && sale.status === 'completed'));
  function invoiceFinancialYear(dateValue: string) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? new Date(dateValue + 'T12:00:00+05:30') : new Date();
    const year = date.getFullYear(), month = date.getMonth() + 1;
    return month >= 4 ? year + '-' + String(year + 1).slice(-2) : (year - 1) + '-' + String(year).slice(-2);
  }
  function toggleTransferSelection(id: string, checked: boolean) {
    selectedTransferIds = checked ? [...new Set([...selectedTransferIds, id])] : selectedTransferIds.filter(value => value !== id);
  }
  function toggleVisibleStoreSales(checked: boolean) {
    const ids = eligibleStoreSales.map(sale => sale.id);
    selectedTransferIds = checked ? [...new Set([...selectedTransferIds, ...ids])] : selectedTransferIds.filter(id => !ids.includes(id));
  }
  async function openBulkTransfer() {
    transferError = ''; transferNotice = ''; transferProgress = '';
    if (!db) { transferError = 'Firebase is not connected. Refresh the Sales Register and try again.'; return; }
    if (!auth?.currentUser) { transferError = 'Your sign-in session is not active. Sign in again and retry.'; return; }
    if (!canEditInvoices) { transferError = 'Your role does not have permission to transfer invoices.'; return; }
    if (!selectedStoreSales.length) { transferError = 'Select at least one completed Store invoice before starting the transfer.'; return; }
    try {
      const todayIndia = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      const [eventsSnap, settingsSnap] = await Promise.all([
        getDocs(collection(db, 'exhibitionEvents')),
        getDoc(doc(db, 'businessSettings', 'invoice'))
      ]);
      const active = eventsSnap.docs.map(d => ({ id: d.id, ...d.data() }))
        .filter((event: Record<string, any>) => event.status === 'active' && String(event.startDate ?? '') <= todayIndia && String(event.endDate ?? '') >= todayIndia);
      if (active.length > 1) throw new Error('More than one exhibition is active today. Close the incorrect event before transferring invoices.');
      let event: Record<string, any>;
      if (active.length === 1) {
        event = active[0] as Record<string, any>;
      } else {
        // Match POS behaviour: when no exhibitionEvents record is active, use the
        // legacy Settings > Exhibition configuration stored in businessSettings/invoice.
        const cfg = settingsSnap.exists() ? settingsSnap.data() : {};
        const legacy = cfg.activeExhibition && typeof cfg.activeExhibition === 'object'
          ? cfg.activeExhibition as Record<string, any> : null;
        const startDate = String(legacy?.startDate ?? '');
        const endDate = String(legacy?.endDate ?? '');
        if (legacy?.enabled !== true || !startDate || !endDate || todayIndia < startDate || todayIndia > endDate) {
          throw new Error('No active exhibition is configured for today. Check Settings > Exhibition and ensure it is enabled and today is within its dates.');
        }
        event = {
          id: 'settings_active_exhibition',
          eventName: legacy.name,
          venue: legacy.venue,
          city: legacy.city,
          state: legacy.state,
          pincode: legacy.pincode,
          startDate,
          endDate
        };
      }
      if (!String(event.eventName ?? '').trim() || !String(event.state ?? '').trim()) throw new Error('The active exhibition is missing its name or state. Complete the exhibition details first.');
      const years = [...new Set(selectedStoreSales.map(sale => invoiceFinancialYear(sale.saleDate)))];
      if (years.length !== 1) throw new Error('Selected invoices belong to different financial years. Transfer them in separate batches.');
      transferFinancialYear = years[0];
      transferExhibition = {
        id: event.id, name: String(event.eventName), venue: String(event.venue ?? ''),
        city: String(event.city ?? ''), state: String(event.state), pincode: String(event.pincode ?? ''),
        startDate: String(event.startDate ?? ''), endDate: String(event.endDate ?? '')
      };
      const cfg = settingsSnap.exists() ? settingsSnap.data() : {};
      transferPrefix = String(cfg.exhibitionInvoicePrefix ?? 'EX-');
      const sequenceId = 'exhibition_' + transferFinancialYear.replace('-', '_');
      const sequenceSnap = await getDoc(doc(db, 'invoiceSequences', sequenceId));
      const lastNumber = sequenceSnap.exists() ? Number(sequenceSnap.data().lastNumber ?? 0) : 0;
      if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) throw new Error('The Exhibition invoice sequence is invalid. Ask Super Admin to review it.');
      transferStartNumber = lastNumber;
      const ordered = [...selectedStoreSales].sort((a,b) => (a.saleDate || '').localeCompare(b.saleDate || '') || a.id.localeCompare(b.id));
      transferProgress = ordered.map((sale,index) => sale.invoiceNo + ' → ' + transferPrefix + transferFinancialYear + '/' + String(lastNumber + index + 1).padStart(6,'0')).join('\n');
      showTransferModal = true;
    } catch (e) {
      transferError = e instanceof Error ? e.message : 'Unable to prepare the invoice transfer.';
    }
  }
  async function transferSelectedInvoices() {
    if (!db || !auth?.currentUser || !canEditInvoices || transferringInvoices || !transferExhibition || selectedStoreSales.length === 0) return;
    if (transferReason.trim().length < 8) { transferError = 'Enter a correction reason of at least 8 characters.'; return; }
    const firestore = db, uid = auth.currentUser.uid;
    const exhibition = transferExhibition;
    if (!exhibition) { transferError = 'Select an active exhibition before transferring invoices.'; return; }
    const ordered = [...selectedStoreSales].sort((a,b) => (a.saleDate || '').localeCompare(b.saleDate || '') || a.id.localeCompare(b.id));
    const sequenceId = 'exhibition_' + transferFinancialYear.replace('-', '_');
    const sequenceRef = doc(firestore, 'invoiceSequences', sequenceId);
    const successful: string[] = [];
    transferringInvoices = true; transferError = ''; transferNotice = '';
    try {
      await runTransaction(firestore, async tx => {
        const snap = await tx.get(sequenceRef);
        if (!snap.exists()) tx.set(sequenceRef, {
          series: 'exhibition', financialYear: transferFinancialYear, lastNumber: 0,
          lastInvoiceNo: '', lastSaleId: '', createdAt: serverTimestamp(),
          createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid
        });
        else if (snap.data().series !== 'exhibition' || snap.data().financialYear !== transferFinancialYear) throw new Error('The Exhibition invoice sequence metadata is inconsistent.');
      });
      await Promise.all(ordered.map(async sale => {
        const [returns, creditNotes] = await Promise.all([
          getDocs(query(collection(firestore, 'salesReturns'), where('saleId', '==', sale.id))),
          getDocs(query(collection(firestore, 'customerCreditNotes'), where('saleId', '==', sale.id)))
        ]);
        if (returns.size > 0 || creditNotes.size > 0) {
          throw new Error(sale.invoiceNo + ': return or credit-note history exists. This invoice requires manual review.');
        }
      }));
      for (let index = 0; index < ordered.length; index += 1) {
        const sale = ordered[index];
        transferProgress = 'Transferring ' + (index + 1) + ' of ' + ordered.length + ': ' + sale.invoiceNo;
        const saleRef = doc(firestore, 'sales', sale.id);
        const auditRef = doc(collection(firestore, 'salesEditHistory'));
        await runTransaction(firestore, async tx => {
          const [saleSnap, sequenceSnap, auditSnap] = await Promise.all([tx.get(saleRef), tx.get(sequenceRef), tx.get(auditRef)]);
          if (!saleSnap.exists()) throw new Error(sale.invoiceNo + ': invoice no longer exists.');
          if (!sequenceSnap.exists()) throw new Error('The Exhibition sequence disappeared. Refresh and retry.');
          if (auditSnap.exists()) throw new Error(sale.invoiceNo + ': a channel-transfer audit already exists. Manual review is required.');
          const current = saleSnap.data(), sequence = sequenceSnap.data();
          if (current.channel !== 'store' || current.status !== 'completed' || String(current.invoiceNo ?? '') !== sale.invoiceNo) throw new Error(sale.invoiceNo + ': it is no longer an unchanged completed Store invoice.');
          const customerId = String(current.customerId ?? '').trim();
          const customerMobile = normalizeIndianMobile(current.customerMobile ?? '');
          const customerIdRef = customerId ? doc(firestore, 'customers', customerId) : null;
          const customerMobileRef = customerMobile.length === 10 ? doc(firestore, 'customers', 'mobile_' + customerMobile) : null;
          const [customerIdSnap, customerMobileSnap] = await Promise.all([
            customerIdRef ? tx.get(customerIdRef) : Promise.resolve(null),
            customerMobileRef && customerMobileRef.id !== customerIdRef?.id ? tx.get(customerMobileRef) : Promise.resolve(null)
          ]);
          const idCustomerMobile = customerIdSnap?.exists()
            ? normalizeIndianMobile(customerIdSnap.data().mobileNormalized ?? customerIdSnap.data().mobile ?? '')
            : '';
          const idCustomerMatchesSale = Boolean(customerIdSnap?.exists())
            && (!customerMobile || !idCustomerMobile || idCustomerMobile === customerMobile);
          const customerRef = idCustomerMatchesSale ? customerIdRef : customerMobileRef;
          const customerSnap = idCustomerMatchesSale ? customerIdSnap : customerMobileSnap;
          if (current.lastCreditNoteId || current.lastSalesReturnId || Number(current.creditNoteAmount ?? 0) > 0) throw new Error(sale.invoiceNo + ': payment receipt, return or credit-note adjustments require manual review.');
          if (sequence.series !== 'exhibition' || sequence.financialYear !== transferFinancialYear || !Number.isSafeInteger(Number(sequence.lastNumber)) || Number(sequence.lastNumber) < 0) throw new Error('The Exhibition sequence is invalid. Refresh and retry.');
          const nextNumber = Number(sequence.lastNumber) + 1;
          if (nextNumber !== transferStartNumber + index + 1) throw new Error('The Exhibition sequence changed after preview. Reopen the transfer preview and confirm the updated numbers.');
          const nextInvoiceNo = transferPrefix + transferFinancialYear + '/' + String(nextNumber).padStart(6,'0');
          const after = {
            channel: 'exhibition', transactionChannel: 'exhibition',
            invoiceNo: nextInvoiceNo, invoiceSequenceId: sequenceId, invoiceSequenceNumber: nextNumber,
            exhibitionId: exhibition.id, exhibitionName: exhibition.name,
            exhibitionVenue: exhibition.venue, exhibitionCity: exhibition.city,
            exhibitionState: exhibition.state, exhibitionPincode: exhibition.pincode,
            exhibitionStartDate: exhibition.startDate, exhibitionEndDate: exhibition.endDate,
            lastEditHistoryId: auditRef.id
          };
          tx.set(auditRef, {
            saleId: sale.id, invoiceNo: String(current.invoiceNo),
            transferType: 'store_to_exhibition', reason: transferReason.trim(),
            before: {
              invoiceNo: String(current.invoiceNo), customerId: current.customerId ?? null,
              lastEditHistoryId: current.lastEditHistoryId ?? '',
              updatedAt: current.updatedAt ?? current.createdAt ?? null
            },
            after: {
              ...after, total: current.total ?? current.subtotal ?? 0,
              items: current.items ?? [], customerId: current.customerId ?? null,
              lastEditHistoryId: auditRef.id
            },
            stockMovementIds: [], createdAt: serverTimestamp(), createdBy: uid
          });
          tx.update(saleRef, { ...after, lastEditHistoryId: auditRef.id, updatedAt: serverTimestamp(), updatedBy: uid });
          if (customerRef && customerSnap?.exists()) {
            const customer = customerSnap.data();
            const saleTime = current.createdAt && typeof current.createdAt.toMillis === 'function' ? current.createdAt.toMillis() : 0;
            const lastTime = customer.lastPurchaseAt && typeof customer.lastPurchaseAt.toMillis === 'function' ? customer.lastPurchaseAt.toMillis() : 0;
            const isLatestPurchase = !lastTime || (saleTime && saleTime >= lastTime);
            tx.update(customerRef, {
              // CRM segment is an explicit operational assignment made by this
              // transfer. Original acquisitionChannel remains unchanged.
              crmSegmentChannel: 'exhibition',
              ...(isLatestPurchase ? {
                lastPurchaseChannel: 'exhibition',
                lastInvoiceNo: nextInvoiceNo,
                ...(current.createdAt ? { lastPurchaseAt: current.createdAt } : {})
              } : {}),
              updatedAt: serverTimestamp(),
              updatedBy: uid
            });
          }
          tx.update(sequenceRef, { lastNumber: nextNumber, lastInvoiceNo: nextInvoiceNo, lastSaleId: sale.id, updatedAt: serverTimestamp(), updatedBy: uid });
        });
        successful.push(sale.invoiceNo);
      }
      transferNotice = successful.length + ' invoice(s) transferred to Exhibition successfully. Original Store invoice numbers are preserved in the transfer audit; the Store sequence was not changed.';
      selectedTransferIds = selectedTransferIds.filter(id => !ordered.some(sale => sale.id === id));
      showTransferModal = false;
      await loadSales();
    } catch (e) {
      transferError = (e instanceof Error ? e.message : 'Invoice transfer failed.') + (successful.length ? ' ' + successful.length + ' invoice(s) were transferred before this error; refresh the register and retry only the remaining Store invoices.' : '');
      await loadSales();
    } finally {
      transferringInvoices = false;
      transferProgress = '';
    }
  }  const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value || 0);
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
  const eligibleStoreSales = $derived(filteredSales.filter(sale => sale.channel === 'store' && sale.status === 'completed'));
  const totalSales = $derived(filteredSales.reduce((sum, sale) => sum + Number(sale.total ?? sale.subtotal ?? 0), 0));
  const totalUnits = $derived(filteredSales.reduce((sum, sale) => sum + sale.items.reduce((n, item) => n + Number(item.quantity ?? 0), 0), 0));
  const completedCount = $derived(filteredSales.filter(sale => sale.status === 'completed').length);

  async function loadSales() {
    loading = true; error = '';
    canEditInvoices = false;
    canDeleteInvoices = false;
    invoiceRegisterRole = '';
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
      canEditInvoices = ['super_admin', 'owner', 'manager', 'cashier'].includes(role);
      canManageCustomerProfiles = ['super_admin', 'owner', 'manager'].includes(role);
      canDeleteInvoices = role === 'super_admin';
      invoiceRegisterRole = role;
      const [snapshot, invoiceConfig] = await Promise.all([
        Promise.race([
          getDocs(query(collection(db, 'sales'), orderBy('createdAt', 'desc'), limit(500))),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Sales Register is taking too long to connect to Firestore. Check your internet connection and Firestore status, then press Refresh.')), 15000))
        ]),
        getDoc(doc(db, 'businessSettings', 'invoice')).catch(() => null)
      ]);
      if (invoiceConfig?.exists()) invoiceSettings = { ...invoiceSettings, ...invoiceConfig.data() } as typeof invoiceSettings;
      sales = snapshot.docs.map(d => {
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


  function escapeBillHtml(value: unknown) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch));
  }
  function prepareBillForWhatsApp() {
    const sale = selectedSale;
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
    const date = sale.saleDate || displayDate(sale);
    const message = 'Hello ' + (sale.customerName || 'Customer') + ', thank you for shopping with Wellwith. Please find your bill ' + sale.invoiceNo + '.';
    const safeInvoiceFileName = 'BILL-' + String(sale.invoiceNo || 'invoice').replace(/[^a-zA-Z0-9_-]/g, '_') + '.pdf';
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeBillHtml(title)} - ${escapeBillHtml(sale.invoiceNo)}</title><style>
      *{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#202820;margin:0;padding:22px;background:#f4f6f3}.toolbar{max-width:900px;margin:0 auto 14px;display:flex;gap:8px;flex-wrap:wrap}.toolbar button,.toolbar a{border:0;border-radius:7px;padding:11px 14px;background:#315d45;color:#fff;font-weight:700;text-decoration:none;font-size:13px;cursor:pointer}.paper{max-width:900px;margin:auto;background:#fff;padding:28px;border:1px solid #e3e8e2}.head{display:flex;justify-content:space-between;gap:18px;border-bottom:2px solid #315d45;padding-bottom:14px}.head h1{font-size:20px;margin:0 0 7px}.head p,.meta p{font-size:11px;line-height:1.5;margin:3px 0}.title{font-size:18px;font-weight:800;white-space:nowrap}.meta{display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:18px 0}.meta b{display:block;font-size:11px;margin:3px 0}.items{width:100%;border-collapse:collapse;font-size:10px}.items th{text-align:left;background:#f0f4ef;padding:9px 6px}.items td{padding:9px 6px;border-bottom:1px solid #e7ebe6}.totals{width:min(330px,100%);margin:16px 0 16px auto}.totals div{display:flex;justify-content:space-between;padding:5px 0;font-size:11px}.grand{border-top:1px solid #315d45;margin-top:6px;padding-top:10px!important;font-size:14px!important;font-weight:800}.foot{display:flex;justify-content:space-between;border-top:1px solid #e1e7e0;padding-top:12px;font-size:10px}.muted{color:#68756b}@media(max-width:600px){body{padding:8px}.paper{padding:14px;overflow:auto}.items{min-width:620px}.head{gap:8px}.title{font-size:14px}}@media print{@page{size:A4;margin:12mm}body{padding:0;background:#fff}.toolbar{display:none}.paper{border:0;padding:0;max-width:none}.head,.meta,.items,.totals,.foot{break-inside:avoid}}
      </style></head><body><div class="toolbar"><button id="bill-back" type="button">← Back to Sales Register</button><button id="bill-print" type="button">Print Invoice</button><button id="bill-pdf" type="button">Download PDF</button><button id="bill-whatsapp-pdf" type="button">WhatsApp + PDF</button><span id="bill-status" role="status" aria-live="polite"></span></div><main class="paper"><header class="head"><div><h1>${escapeBillHtml(invoiceSettings.legalName)}</h1><p>${escapeBillHtml(invoiceSettings.address)}</p><p>GSTIN: ${escapeBillHtml(invoiceSettings.gstin)} ${invoiceSettings.phone ? ' · Phone: ' + escapeBillHtml(invoiceSettings.phone) : ''}</p></div><div class="title">${title}</div></header><section class="meta"><div><b>Invoice No.</b><p>${escapeBillHtml(sale.invoiceNo)}</p><b>Invoice date</b><p>${escapeBillHtml(date)}</p><b>Sales channel</b><p>${escapeBillHtml(sale.channel.toUpperCase())}</p></div><div><b>Bill to</b><p>${escapeBillHtml(sale.customerName || 'Customer')}</p><p>${escapeBillHtml(sale.customerAddress || '')}</p><p>Mobile: ${escapeBillHtml(sale.customerMobile || mobile)}</p>${sale.customerGstin ? '<p>GSTIN: ' + escapeBillHtml(sale.customerGstin) + '</p>' : ''}<b>Place of supply</b><p>${escapeBillHtml(sale.customerState || invoiceSettings.stateName)} (${escapeBillHtml(sale.customerStateCode || invoiceSettings.stateCode)})</p></div></section><table class="items"><thead><tr><th>#</th><th>Product</th><th>HSN</th><th>Qty</th><th>Rate</th><th>GST</th><th>Taxable</th><th>Total</th></tr></thead><tbody>${rows.map(r => '<tr><td>'+r.index+'</td><td>'+escapeBillHtml(r.name)+'<br><span class="muted">'+escapeBillHtml(r.sku)+'</span></td><td>'+escapeBillHtml(r.hsn || '—')+'</td><td>'+r.qty+' '+escapeBillHtml(r.unit)+'</td><td>'+fmt(r.rate)+'</td><td>'+r.gst+'%</td><td>'+fmt(r.taxable)+'</td><td>'+fmt(r.gross)+'</td></tr>').join('')}</tbody></table><section class="totals"><div><span>Taxable value</span><b>${fmt(taxableTotal)}</b></div>${sameState ? '<div><span>CGST</span><b>'+fmt(cgstTotal)+'</b></div><div><span>SGST</span><b>'+fmt(sgstTotal)+'</b></div>' : '<div><span>IGST</span><b>'+fmt(igstTotal)+'</b></div>'}<div class="grand"><span>Invoice total</span><b>${fmt(total)}</b></div></section><footer class="foot"><div><p>Payment mode: ${escapeBillHtml(sale.paymentMode)}</p><p>${escapeBillHtml(invoiceSettings.invoiceFooter || 'Thank you for your business!')}</p></div><div style="text-align:right">For ${escapeBillHtml(invoiceSettings.legalName)}<br><br>Authorised Signatory</div></footer></main></body></html>`;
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
      txt(M, H - 136, 9, 'Date: ' + date);
      txt(M, H - 153, 9, 'Channel: ' + sale.channel.toUpperCase());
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

  function openDetails(sale: Sale) { selectedSale = sale; billWhatsappMobile = normalizeIndianMobile(sale.customerMobile || ''); customerProfileNotice = ''; customerProfileError = ''; showDetails = true; }
  async function openCustomerProfileEditor() {
    const sale=selectedSale;
    if(!sale||!canManageCustomerProfiles||pendingName||nameRecoveryBlocked)return;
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
  function closeDetails() { showDetails = false; selectedSale = null; }
  function beginEditInvoice() { if (!selectedSale || !canCorrectInvoice(invoiceRegisterRole) || selectedSale.status !== "completed") return; const invoice = selectedSale; showDetails = false; selectedSale = null; onEditInvoiceInPos(invoice); }
  function openPermanentDelete() { if (!selectedSale || !canDeleteInvoices) return; deleteReason = ''; deleteError = ''; showDeleteConfirm = true; }
  function closePermanentDelete() { if (deletingInvoice) return; showDeleteConfirm = false; deleteReason = ''; deleteError = ''; }

  async function permanentlyDeleteInvoice() {
    const selected = selectedSale;
    if (!selected || !db || !auth?.currentUser || !canDeleteInvoices || deletingInvoice) return;
    if (deleteReason.trim().length < 8) { deleteError = 'Enter a reason of at least 8 characters.'; return; }
    const firestore = db;
    deletingInvoice = true; deleteError = '';
    try {
      const uid = auth.currentUser.uid;
      const saleRef = doc(firestore, 'sales', selected.id);
      const auditRef = doc(firestore, 'salesDeletionAudits', selected.id);
      const dispatchRef = doc(firestore, 'dispatchOrders', selected.id);
      const movementQuery = query(collection(firestore, 'inventoryMovements'), where('sourceId', '==', selected.id));
      const receiptQuery = query(collection(firestore, 'customerReceipts'), where('saleId', '==', selected.id));
      const returnQuery = query(collection(firestore, 'salesReturns'), where('saleId', '==', selected.id));
      const creditQuery = query(collection(firestore, 'customerCreditNotes'), where('saleId', '==', selected.id));
      const progressQuery = query(collection(firestore, 'salesReturnProgress'), where('saleId', '==', selected.id));
      const [movementSnap, receiptSnap, returnSnap, creditSnap, progressSnap] = await Promise.all([
        getDocs(movementQuery), getDocs(receiptQuery), getDocs(returnQuery), getDocs(creditQuery), getDocs(progressQuery)
      ]);
      await runTransaction(firestore, async tx => {
        const [saleSnap, auditSnap, dispatchSnap] = await Promise.all([
          tx.get(saleRef), tx.get(auditRef), tx.get(dispatchRef)
        ]);
        if (!saleSnap.exists()) throw new Error('Invoice no longer exists. Refresh the Sales Register.');
        if (auditSnap.exists()) throw new Error('A permanent-deletion audit already exists for this invoice.');
        const current = saleSnap.data();
        if (String(current.invoiceNo ?? '') !== selected.invoiceNo || current.status !== 'completed') throw new Error('Only the original completed invoice can be permanently deleted.');
        const mode = String(current.paymentMode ?? '').toLowerCase();
        const paid = Number(current.paidAmount ?? 0);
        if (!['credit', 'cod'].includes(mode) || paid !== 0 || !['unpaid', ''].includes(String(current.paymentStatus ?? 'unpaid').toLowerCase())) {
          throw new Error('This invoice is not an unpaid Credit/COD invoice. Paid or payment-uncertain invoices cannot be permanently deleted.');
        }
        if (current.lastReceiptId || receiptSnap.size > 0 || Number(current.creditNoteAmount ?? 0) > 0 || current.lastCreditNoteId || current.lastSalesReturnId || returnSnap.size > 0 || creditSnap.size > 0 || progressSnap.size > 0) {
          throw new Error('This invoice has payment, return or credit-note history. Use the formal adjustment workflow instead.');
        }
        if (dispatchSnap.exists()) throw new Error('A dispatch record exists for this invoice. Cancel or reconcile dispatch first.');
        if (current.sourceLeadId || current.sourceLeadCampaignId) throw new Error('This invoice is linked to CRM attribution. It cannot be deleted automatically.');
        const allMovements = movementSnap.docs.map(d => ({ id: d.id, ref: d.ref, data: d.data() }));
        if (allMovements.some(m => m.data.type !== 'sales_out' && m.data.type !== 'invoice_delete_reversal')) throw new Error('Unexpected inventory movements are linked to this invoice. Inventory review is required.');
        const originals = allMovements.filter(m => m.data.type === 'sales_out');
        if (!originals.length) throw new Error('No original POS stock movements were found. Safe stock restoration cannot be proven.');
        if (originals.length > 120) throw new Error('This invoice has too many stock movement rows for one safe atomic deletion. Ask management to review it manually.');
        if (new Set(originals.map(m => String(m.data.batchId ?? ''))).size !== originals.length) throw new Error('The invoice has repeated movements against the same batch. Manual inventory review is required before deletion.');
        const originalIds = new Set(originals.map(m => m.id));
        if (allMovements.some(m => m.data.type === 'invoice_delete_reversal' && originalIds.has(String(m.data.reversalOfMovementId ?? '')))) throw new Error('A stock reversal already exists for this invoice.');
        const expectedByProduct = new Map<string, number>();
        for (const item of Array.isArray(current.items) ? current.items : []) {
          const productId = String(item.productId ?? '');
          const quantity = Number(item.stockQuantity ?? item.quantity ?? 0);
          if (!productId || !Number.isFinite(quantity) || quantity <= 0) throw new Error('Invoice item stock details are incomplete. Safe stock restoration cannot be proven.');
          expectedByProduct.set(productId, (expectedByProduct.get(productId) ?? 0) + quantity);
        }
        const movedByProduct = new Map<string, number>();
        for (const movement of originals) {
          const data = movement.data;
          const productId = String(data.productId ?? '');
          const quantity = Number(data.quantity ?? 0);
          if (data.sourceId !== selected.id || data.sourceType !== 'pos_sale' || data.referenceNo !== selected.invoiceNo || !String(data.batchId ?? '') || !productId || !Number.isFinite(quantity) || quantity <= 0) {
            throw new Error(`Stock movement ${movement.id} is incomplete or does not match this invoice.`);
          }
          movedByProduct.set(productId, (movedByProduct.get(productId) ?? 0) + quantity);
        }
        for (const [productId, expected] of expectedByProduct) {
          if (Math.abs((movedByProduct.get(productId) ?? 0) - expected) > 0.0000001) throw new Error(`Stock movement quantity for product ${productId} does not match the invoice. Manual inventory review is required.`);        }
        for (const productId of movedByProduct.keys()) if (!expectedByProduct.has(productId)) throw new Error(`Unexpected stock movement for product ${productId}.`);
        const batchRefs = originals.map(m => ({ movement: m, inventoryRef: doc(firestore, 'inventoryBatches', String(m.data.batchId)), posRef: doc(firestore, 'posStockBatches', String(m.data.batchId)), reversalRef: doc(collection(firestore, 'inventoryMovements')) }));
        const batchSnaps = await Promise.all(batchRefs.flatMap(refs => [tx.get(refs.inventoryRef), tx.get(refs.posRef)]));
        const reversalIds = batchRefs.map(refs => refs.reversalRef.id);
        const sourceMovements = batchRefs.map((refs, index) => ({ sourceMovementId: refs.movement.id, reversalMovementId: refs.reversalRef.id, batchId: String(refs.movement.data.batchId), productId: String(refs.movement.data.productId), quantity: Number(refs.movement.data.quantity) }));
        tx.set(auditRef, { saleId: selected.id, invoiceNo: String(current.invoiceNo), reason: deleteReason.trim(), saleSnapshot: current, sourceMovements, sourceMovementIds: sourceMovements.map(m => m.sourceMovementId), reversalMovementIds: reversalIds, stockRestored: true, createdAt: serverTimestamp(), createdBy: uid });
        for (let i = 0; i < batchRefs.length; i++) {
          const refs = batchRefs[i];
          const inventorySnap = batchSnaps[i * 2];
          const posSnap = batchSnaps[i * 2 + 1];
          if (!inventorySnap.exists() || !posSnap.exists()) throw new Error(`Batch ${refs.movement.data.batchId} is missing from the inventory or POS stock ledger.`);
          const inventory = inventorySnap.data(), pos = posSnap.data();
          const qty = Number(refs.movement.data.quantity);
          if (String(inventory.productId ?? '') !== String(refs.movement.data.productId) || String(pos.productId ?? '') !== String(refs.movement.data.productId)) throw new Error(`Batch ${refs.movement.data.batchId} is linked to a different product.`);
          const inventoryQty = Number(inventory.remainingQty), posQty = Number(pos.remainingQty);
          if (!Number.isFinite(inventoryQty) || !Number.isFinite(posQty) || Math.abs(inventoryQty - posQty) > 0.0000001) throw new Error(`Batch ${refs.movement.data.batchId} stock ledgers do not match. Resolve the discrepancy before deletion.`);          const next = Math.round((inventoryQty + qty) * 100000000) / 100000000;
          const indiaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
          const expired = Boolean(inventory.expiryDate && String(inventory.expiryDate) < indiaToday);
          const status = expired ? 'expired' : 'active';
          tx.update(refs.inventoryRef, { remainingQty: next, status, lastMovementId: refs.reversalRef.id, lastSaleId: inventory.lastSaleId === selected.id ? '' : String(inventory.lastSaleId ?? ''), updatedAt: serverTimestamp(), updatedBy: uid });
          tx.update(refs.posRef, { remainingQty: next, status, lastMovementId: refs.reversalRef.id, lastSaleId: pos.lastSaleId === selected.id ? '' : String(pos.lastSaleId ?? ''), updatedAt: serverTimestamp() });
          tx.set(refs.reversalRef, { type: 'invoice_delete_reversal', batchId: String(refs.movement.data.batchId), productId: String(refs.movement.data.productId), quantity: qty, movementDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), referenceNo: String(current.invoiceNo), sourceType: 'invoice_delete', sourceId: selected.id, reversalOfMovementId: refs.movement.id, deletionAuditId: auditRef.id, note: `Stock restored after permanent deletion of ${current.invoiceNo}`, createdAt: serverTimestamp(), createdBy: uid });
        }
        tx.delete(saleRef);
      });
      showDeleteConfirm = false; showDetails = false; selectedSale = null; deleteReason = '';
      deleteNotice = `Invoice ${selected.invoiceNo} permanently deleted. Its invoice number remains consumed and stock was restored to the original batches.`;
      await loadSales();
    } catch (e) {
      deleteError = e instanceof Error ? e.message : 'Unable to permanently delete this invoice.';
    } finally { deletingInvoice = false; }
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
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = url; link.download = `wellwith-sales-register-${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  }

  if (auth) observeComponentAuth(auth, () => {waInvoiceResults={};const uid=auth?.currentUser?.uid;if(uid)restoreName(uid);else{pendingName=null;nameRecoveryBlocked=false;}void loadSales(); });
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
</script>

{#snippet srIcon(name:string)}
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    {#if name==='refresh'}<path d="M20 7v5h-5M20 12a8 8 0 1 0-2.3 5.7"/>
    {:else if name==='search'}<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>
    {:else if name==='filter'}<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="8" cy="7" r="2" fill="white"/><circle cx="16" cy="12" r="2" fill="white"/><circle cx="10" cy="17" r="2" fill="white"/>
    {:else if name==='receipt'}<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3ZM9 7h6M9 11h6M9 15h4"/>
    {:else if name==='edit'}<path d="m4 20 4-.8L20 7l-3-3L5 16l-1 4ZM15 6l3 3"/>
    {:else if name==='chat'}<path d="M20 11a8 8 0 0 1-8 8c-1.4 0-2.7-.3-3.8-.9L4 20l1.8-4.2A8 8 0 1 1 20 11Z"/><path d="M9 9h6M9 13h4"/>
    {:else if name==='person'}<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a7 7 0 0 1 14 0v2"/>
    {:else if name==='close'}<path d="m6 6 12 12M18 6 6 18"/>
    {:else}<path d="m9 6 6 6-6 6"/>{/if}
  </svg>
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
  <div><p class="eyebrow">SALES & CUSTOMERS</p><h1>Sales Register</h1><p class="muted">Search invoices, review completed sales and export filtered records.</p></div>
  <button class="refresh-button sr-refresh" onclick={loadSales} disabled={loading} aria-label="Refresh sales register" title="Refresh sales register">{@render srIcon('refresh')}<span>{loading ? 'Loading…' : 'Refresh'}</span></button>
</div>

{#if error}<div class="sr-message error">{error}</div>{/if}
{#if deleteNotice}<div class="sr-message success">{deleteNotice}</div>{/if}
{#if transferNotice}<div class="sr-message success">{transferNotice}</div>{/if}
{#if transferError && !showTransferModal}<div class="sr-message error" role="alert">{transferError}</div>{/if}

{#if authorized}
  {#if invoiceRegisterRole==='owner'}<InvoicePeriod />{/if}
  <nav class="sales-channel-tabs" aria-label="Sales channels">
    {#each channelSummaries as tab (tab.id)}
      <button type="button" class:active={channelFilter === tab.id} aria-pressed={channelFilter === tab.id} onclick={() => channelFilter = tab.id}>
        <span class="sales-channel-tab-copy"><strong>{tab.label}</strong><small>{tab.description}</small></span>
        <span class="sales-channel-tab-meta"><b>{tab.count}</b><small>{money(tab.value)}</small></span>
      </button>
    {/each}
  </nav>
  <details class="sr-mobile-summary">
    <summary><span class="sr-summary-label">Sales value <small>{filteredSales.length} invoices</small></span><strong>{money(totalSales)}</strong><span class="sr-summary-arrow">{@render srIcon('chevron')}</span></summary>
    <div class="sr-summary-expanded"><div>Completed <b>{completedCount}</b></div><div>Units sold <b>{totalUnits}</b></div><div>Invoices shown <b>{filteredSales.length}</b></div></div>
  </details>
  <div class="sr-metrics">
    <div class="sr-metric"><span>Invoices shown</span><strong>{filteredSales.length}</strong></div>
    <div class="sr-metric"><span>Completed invoices</span><strong>{completedCount}</strong></div>
    <div class="sr-metric"><span>Units sold</span><strong>{totalUnits}</strong></div>
    <div class="sr-metric"><span>Sales value</span><strong>{money(totalSales)}</strong></div>
  </div>

  <section class="sr-panel" class:sr-transfer-visible={showMobileFilters || selectedStoreSales.length > 0}>
    {#if canEditInvoices && eligibleStoreSales.length > 0}
      <details class="sr-transfer-options" class:sr-transfer-revealed={showMobileFilters || selectedStoreSales.length > 0}><summary>Transfer to Exhibition <span>{selectedStoreSales.length} selected</span></summary><div class="bulk-transfer-toolbar">
        <label><input type="checkbox" checked={eligibleStoreSales.length > 0 && eligibleStoreSales.every(sale => selectedTransferIds.includes(sale.id))} onchange={(event) => toggleVisibleStoreSales(event.currentTarget.checked)} /> Select visible completed Store invoices ({eligibleStoreSales.length})</label>
        <span>{selectedStoreSales.length} selected</span>
        <button class="invoice-edit-button" onclick={openBulkTransfer} disabled={!selectedStoreSales.length || transferringInvoices}>Transfer selected to Exhibition</button>
      </div></details>
    {/if}

    <div class="sr-search-row"><label class="sr-search-field">{@render srIcon('search')}<input aria-label="Search sales" bind:value={searchText} placeholder="Find invoice or customer" /></label>
    <button class="sr-mobile-filter-toggle" aria-expanded={showMobileFilters} onclick={() => showMobileFilters = !showMobileFilters}>
      {@render srIcon('filter')} <span>Filters</span> {#if [channelFilter, paymentFilter, statusFilter].some(value => value !== 'all') || fromDate || toDate}<i class="sr-filter-active-dot"></i>{/if}
      <span class="sr-filter-chevron" aria-hidden="true">{showMobileFilters ? '−' : '+'}</span>
    </button></div>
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
          <thead><tr><th>Select</th><th>Invoice</th><th>Date</th><th>Customer</th><th>Channel</th><th>Payment</th><th>Units</th><th>Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {#each filteredSales as sale (sale.id)}
              <tr>
                <td data-label="Select">{#if canEditInvoices && sale.channel === 'store' && sale.status === 'completed'}<input aria-label="Select invoice for Exhibition transfer" type="checkbox" checked={selectedTransferIds.includes(sale.id)} onchange={(event) => toggleTransferSelection(sale.id, event.currentTarget.checked)} />{/if}</td>
                <td data-label="Invoice"><strong>{sale.invoiceNo}</strong></td>
                <td data-label="Date">{displayDate(sale)}</td>
                <td data-label="Customer"><strong>{sale.customerName || 'Walk-in customer'}</strong>{#if sale.customerMobile}<small>{sale.customerMobile}</small>{/if}</td>
                <td data-label="Channel"><span class="channel-pill">{sale.channel.toUpperCase()}</span></td>
                <td data-label="Payment">{sale.paymentMode}</td>
                <td data-label="Units">{sale.items.reduce((n, item) => n + Number(item.quantity ?? 0), 0)}</td>
                <td data-label="Total" class="amount">{money(sale.total)}</td>
                <td data-label="Status"><span class:status-complete={sale.status === 'completed'} class="status-pill">{sale.status}</span></td>
                <td data-label="Action"><div class="register-row-actions"><button class="view-button" onclick={() => openDetails(sale)}>View</button>{@render registerWhatsApp(sale)}</div></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="sr-mobile-sales-list" aria-label="Sales invoices">
        {#each filteredSales as sale (sale.id)}
          <div class="sr-mobile-sale-wrap">{#if canEditInvoices && sale.channel === 'store' && sale.status === 'completed'}<input aria-label="Select invoice for Exhibition transfer" type="checkbox" checked={selectedTransferIds.includes(sale.id)} onchange={(event) => toggleTransferSelection(sale.id, event.currentTarget.checked)} />{/if}<button class="sr-mobile-sale-row" onclick={() => openDetails(sale)}>
            <span class="sr-mobile-sale-main">
              <strong>{sale.invoiceNo}</strong>
              <small>{sale.customerName || 'Walk-in customer'}</small>
              <small class="sr-mobile-date">{displayDate(sale)} · {sale.paymentMode}</small>
              <span class="sr-row-tags"><span class="channel-pill">{sale.channel}</span><span class:status-complete={sale.status === 'completed'} class="status-pill">{sale.status}</span></span>
            </span>
            <span class="sr-mobile-sale-end"><strong class="sr-mobile-sale-amount">{money(sale.total)}</strong>{@render srIcon('chevron')}</span>
          </button>{@render registerWhatsApp(sale)}</div>
        {/each}
      </div>
      <div class="sr-footnote">Showing {filteredSales.length} of up to 500 most recent Firestore sales records.</div>
    {/if}
  </section>
{/if}

{#if showTransferModal && transferExhibition}
  <div class="sr-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget && !transferringInvoices) showTransferModal = false; }}>
    <dialog class="sr-drawer sr-transfer-dialog" open aria-label="Transfer Store invoices to Exhibition">
      <div class="drawer-head"><div><p class="eyebrow">BULK CHANNEL CORRECTION</p><h2>Transfer to Exhibition</h2><p class="muted">{selectedStoreSales.length} selected Store invoice(s)</p></div><button class="close-button" onclick={() => { if (!transferringInvoices) showTransferModal = false; }}>Close</button></div>
      <div class="sr-transfer-summary"><div><span>Exhibition</span><strong>{transferExhibition.name}</strong></div><div><span>Venue</span><strong>{[transferExhibition.venue, transferExhibition.city, transferExhibition.state].filter(Boolean).join(', ')}</strong></div><div><span>Financial year</span><strong>{transferFinancialYear}</strong></div></div>
      <h3>Invoice number preview</h3><pre class="sr-transfer-preview">{transferProgress}</pre>
      <p class="sr-transfer-warning">Each invoice is transferred in its own atomic Firestore transaction. Payment evidence, GST values and stock movements remain unchanged. Original Store invoice numbers are retained in an append-only audit. The Store sequence is never decremented. Invoices with return or credit-note adjustments require manual review.</p>
      <label class="delete-reason-label">Correction reason<textarea bind:value={transferReason} rows="3" disabled={transferringInvoices}></textarea></label>
      {#if transferError}<div class="sr-message error">{transferError}</div>{/if}
      <div class="invoice-edit-actions"><button class="subtle-button" onclick={() => { if (!transferringInvoices) showTransferModal = false; }} disabled={transferringInvoices}>Cancel</button><button class="invoice-edit-save" onclick={transferSelectedInvoices} disabled={transferringInvoices || !selectedStoreSales.length}>{transferringInvoices ? 'Transferring…' : 'Confirm transfer (' + selectedStoreSales.length + ')'}</button></div>
    </dialog>
  </div>
{/if}

{#if showDetails && selectedSale}


  <div class="sr-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeDetails(); }}>
    <dialog class="sr-drawer sr-invoice-detail" open aria-label="Sale details">
      <div class="drawer-head"><div><p class="eyebrow">SALE DETAILS</p><h2>{selectedSale.invoiceNo}</h2><p class="muted">{displayDate(selectedSale)}</p></div><button class="close-button sr-icon-close" onclick={closeDetails} aria-label="Close invoice details" title="Close">{@render srIcon('close')}<span>Close</span></button></div>
      <div class="sale-detail-summary">
        <div class="sr-detail-person"><span>Customer</span><strong>{selectedSale.customerName || 'Walk-in customer'}</strong><small>{selectedSale.customerMobile || 'No mobile number'}</small></div>
        <div class="sr-detail-amount"><span>Invoice total</span><strong>{money(selectedSale.total)}</strong></div>
        <div class="sr-detail-tags"><span class="status-pill" class:status-complete={selectedSale.status === 'completed'}>{selectedSale.status}</span><span class="channel-pill">{selectedSale.channel}</span><span class="channel-pill">{selectedSale.paymentMode}</span></div>
      </div>
      {#if customerProfileNotice}<div class="sr-message success">{customerProfileNotice}</div>{/if}
      <div class="sale-detail-actions"><button class="invoice-edit-button view-bill-button" onclick={prepareBillForWhatsApp} disabled={selectedSale.status !== 'completed'}>{@render srIcon('receipt')}<span>View bill</span></button>{@render registerWhatsApp(selectedSale)}{#if canManageCustomerProfiles}<button class="invoice-edit-button" onclick={openCustomerProfileEditor} disabled={!!pendingName||nameRecoveryBlocked} aria-label="Edit Customer Details" title="Edit Customer Details">{@render srIcon('person')}<span>Customer</span></button>{/if}{#if canCorrectInvoice(invoiceRegisterRole) && selectedSale.status === 'completed'}<button class="invoice-edit-button" onclick={beginEditInvoice}>{@render srIcon('edit')}<span>Edit in POS</span></button>{/if}</div>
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
      {#if canDeleteInvoices && selectedSale.status === 'completed'}<details class="sr-more-actions"><summary>More actions</summary><p class="drawer-note">Permanent deletion is restricted to unpaid Credit/COD invoices with fully traceable stock movements and no linked payment, return, credit-note, CRM or dispatch records. The invoice number is never reused.</p><button class="invoice-delete-button" onclick={openPermanentDelete}>Delete permanently</button></details>{/if}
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

{#if showDeleteConfirm && selectedSale}
  <div class="sr-overlay sr-delete-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closePermanentDelete(); }}>
    <dialog class="sr-drawer sr-delete-dialog" open aria-label="Confirm permanent invoice deletion">
      <div class="drawer-head"><div><p class="eyebrow">IRREVERSIBLE ACTION</p><h2>Delete {selectedSale.invoiceNo} permanently?</h2></div><button class="close-button" onclick={closePermanentDelete} disabled={deletingInvoice}>Close</button></div>
      <p>This permanently removes the sales invoice document. The system will first verify that it is unpaid Credit/COD, has no linked receipts, returns, credit notes, CRM attribution or dispatch record, and has complete original stock movements.</p>
      <div class="drawer-meta"><div><span>Customer</span><strong>{selectedSale.customerName || 'Walk-in customer'}</strong></div><div><span>Invoice total</span><strong>{money(selectedSale.total)}</strong></div><div><span>Channel</span><strong>{selectedSale.channel.toUpperCase()}</strong></div><div><span>Invoice number</span><strong>{selectedSale.invoiceNo} (will not be reused)</strong></div></div>
      <label class="delete-reason-label">Reason for permanent deletion<textarea rows="3" bind:value={deleteReason} placeholder="Example: Wrong sales channel selected; invoice recreated under the correct channel."></textarea></label>
      {#if deleteError}<div class="sr-message error">{deleteError}</div>{/if}
      <div class="invoice-edit-toolbar"><button class="close-button" onclick={closePermanentDelete} disabled={deletingInvoice}>Cancel</button><button class="invoice-delete-button" onclick={permanentlyDeleteInvoice} disabled={deletingInvoice}>{deletingInvoice ? 'Checking and restoring stock…' : 'Confirm permanent deletion'}</button></div>
    </dialog>
  </div>
{/if}

<style>
  .register-row-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .register-wa-action{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:0}
  .register-wa-button{border:1px solid #b9e4ca;background:#e9f8ef;color:#136b37;font-size:11px;font-weight:700;border-radius:8px;padding:8px 10px;white-space:nowrap;cursor:pointer;min-height:34px}
  .register-wa-button:disabled{opacity:.55;cursor:wait}
  .register-wa-status{max-width:180px;white-space:normal;overflow-wrap:anywhere;font-size:10px;color:#526458;line-height:1.4}
  .sr-mobile-sale-wrap .register-wa-action{flex:0 0 auto;max-width:40%}
  .sr-mobile-sale-wrap .register-wa-button{min-height:40px;padding:7px}

  .terminal-detail{margin:8px 0 18px;padding:14px;border:1px solid #e4eae4;border-radius:10px;background:#f8faf7}.terminal-detail-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}.terminal-detail-head h3{margin:2px 0 0}.terminal-status{display:inline-flex;padding:5px 8px;border-radius:20px;background:#eaf2eb;color:#315d45;font-size:9px;font-weight:700}.terminal-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.terminal-grid span,.terminal-grid strong{display:block}.terminal-grid span{font-size:9px;color:#849087;margin-bottom:4px}.terminal-grid strong{font-size:11px;color:#2c3b31;overflow-wrap:anywhere}.terminal-ref{user-select:text}.terminal-disclaimer{margin:12px 0 0;padding-top:9px;border-top:1px solid #e5ebe4;color:#7a857d;font-size:9px;line-height:1.5}
  .invoice-delete-button{border:1px solid #e5b9b9;background:#fff4f4;color:#9b2c2c;border-radius:8px;padding:9px 12px;font-size:11px;font-weight:700;cursor:pointer}.invoice-delete-button:disabled{opacity:.55;cursor:not-allowed}.delete-reason-label{display:grid;gap:7px;margin:18px 0;font-size:11px;font-weight:700;color:#526158}.delete-reason-label textarea{width:100%;border:1px solid #dce5dc;border-radius:8px;padding:10px;font:inherit;font-size:12px;resize:vertical}.sr-delete-dialog{max-width:640px}.sr-delete-dialog>p{font-size:12px;line-height:1.6;color:#647168}
  .refresh-button,.export-button,.subtle-button,.view-button,.close-button{border:1px solid #e4eae4;border-radius:8px;background:#fff;color:#315d45;padding:10px 13px;font-size:11px;font-weight:700}.refresh-button:disabled,.export-button:disabled{opacity:.5;cursor:not-allowed}
  .sr-message{padding:12px 14px;border-radius:8px;font-size:12px;margin-bottom:14px}.sr-message.error{background:#fff0ed;color:#b44532}.sr-message.success{background:#edf7ef;color:#28613c}
  .sales-channel-tabs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:0 0 14px;padding:6px;border:1px solid #e4ebe3;border-radius:12px;background:#f5f8f4}
  .sales-channel-tabs>button{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;padding:11px 12px;border:1px solid transparent;border-radius:9px;background:transparent;color:#526357;text-align:left;cursor:pointer}
  .sales-channel-tabs>button:hover{background:#fff;border-color:#e5ece4}
  .sales-channel-tabs>button.active{background:#fff;border-color:#cfded0;color:#285b45;box-shadow:0 2px 7px rgba(24,59,38,.06)}
  .sales-channel-tab-copy,.sales-channel-tab-meta{display:grid;gap:4px;min-width:0}.sales-channel-tab-copy strong{font-size:11px;font-weight:750}.sales-channel-tab-copy small,.sales-channel-tab-meta small{font-size:9px;color:#849087}.sales-channel-tab-meta{text-align:right;flex:0 0 auto}.sales-channel-tab-meta b{font-size:13px;font-weight:800}
  .sr-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:15px}.sr-metric{background:#fff;border:1px solid #e8ece7;border-radius:10px;padding:15px}.sr-metric span{display:block;font-size:10px;color:#7a857d}.sr-metric strong{display:block;font:800 22px Manrope;margin-top:10px;overflow-wrap:anywhere}
  .sr-panel{background:#fff;border:1px solid #e8ece7;border-radius:11px;padding:17px}.sr-toolbar{display:grid;grid-template-columns:minmax(220px,1.8fr) repeat(3,minmax(130px,.7fr));gap:9px;margin-bottom:10px}.sr-toolbar input,.sr-toolbar select{min-width:0;width:100%;border:1px solid #e4eae4;border-radius:8px;padding:10px 11px;font:inherit;font-size:11px;background:#fff;color:#344239}.sr-dates{grid-template-columns:160px 160px auto 1fr auto;align-items:end;margin-bottom:15px}.sr-dates label{font-size:10px;color:#7a857d}.sr-dates label input{display:block;margin-top:5px}.toolbar-spacer{min-width:0}.export-button{background:#315d45;color:#fff;border-color:#315d45}
  .sr-table-wrap{width:100%;overflow:auto}.sr-table{width:100%;border-collapse:collapse;white-space:nowrap;font-size:10px}.sr-table th{text-align:left;background:#f7f9f6;color:#7a857d;font-weight:600;padding:11px 9px}.sr-table td{padding:13px 9px;border-top:1px solid #edf0ec;color:#47544b}.sr-table td strong{display:block;color:#26352b;font-weight:700}.sr-table td small{display:block;color:#8a948c;margin-top:4px}.amount{font-weight:700;color:#26352b!important}.channel-pill,.status-pill{display:inline-block;border-radius:20px;padding:5px 8px;background:#f0f3ef;color:#59675d;font-size:9px}.status-complete{background:#eaf4ec;color:#39734a}.view-button{padding:6px 9px}.sr-empty{min-height:170px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;color:#849087;font-size:11px;text-align:center}.sr-empty strong{font-size:13px;color:#35443a}.sr-footnote{font-size:10px;color:#8a948c;padding-top:12px}.sr-overlay{position:fixed;inset:0;background:#17241b66;z-index:20;display:flex;justify-content:flex-end}.sr-drawer{width:min(720px,100%);height:100%;overflow:auto;background:#fff;padding:26px;box-shadow:-12px 0 40px #17241b22}.drawer-head{display:flex;align-items:flex-start;justify-content:space-between;padding-bottom:18px;border-bottom:1px solid #e8ece7}.drawer-head h2{font:800 20px Manrope;margin:0}.drawer-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px;padding:20px 0}.drawer-meta span,.drawer-meta strong{display:block}.drawer-meta span{font-size:10px;color:#849087;margin-bottom:5px}.drawer-meta strong{font-size:12px;color:#2c3b31}.sr-drawer h3{font:700 14px Manrope;margin:10px 0}.sale-detail-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 18px;padding:18px 0;border-bottom:1px solid #e8ece7}.sale-detail-summary div{display:grid;gap:5px;min-width:0}.sale-detail-summary span{font-size:12px;color:#849087}.sale-detail-summary strong{font-size:14px;color:#26372d;overflow-wrap:anywhere}.sale-status{text-transform:capitalize}.sale-detail-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;padding:16px 0 20px}.view-bill-button{min-width:150px}.drawer-total{display:flex;justify-content:space-between;padding:18px 0;border-top:1px solid #e8ece7;margin-top:10px;font-size:13px}.drawer-total strong{font:800 18px Manrope}.drawer-note{background:#f7f9f6;padding:12px;border-radius:8px;color:#7a857d;font-size:10px;line-height:1.5}
  @media(max-width:1000px){.sales-channel-tabs{grid-template-columns:repeat(3,minmax(0,1fr))}.sr-toolbar{grid-template-columns:1fr 1fr}.sr-dates{grid-template-columns:1fr 1fr auto}.toolbar-spacer{display:none}.sr-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
  .sr-mobile-sales-list{display:none}
  .sr-mobile-filter-toggle{display:none}
  @media(max-width:600px){
    .sales-channel-tabs{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding:5px}.sales-channel-tabs>button{padding:8px}.sales-channel-tab-copy small{font-size:8px}.sr-panel{padding:9px;border-radius:9px}.sr-metrics{gap:6px;margin-bottom:8px}.sr-metric{padding:8px;border-radius:8px}.sr-metric span{font-size:9px}.sr-metric strong{font-size:16px;margin-top:5px}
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

  .bill-share-toolbar{justify-content:space-between;align-items:end;flex-wrap:wrap;padding:10px;border:1px solid #dfe8df;border-radius:9px;background:#f8fbf8}.bill-share-toolbar label{display:grid;gap:5px;min-width:190px;flex:1;font-size:10px;color:#647168}.bill-share-toolbar input{width:100%;border:1px solid #dce5dc;border-radius:7px;padding:9px;font:inherit;font-size:12px}
  .invoice-edit-toolbar{
display:flex;justify-content:flex-end;margin:10px 0}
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
  .bulk-transfer-toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:11px 12px;margin-bottom:12px;border:1px solid #dfe8df;border-radius:9px;background:#f8fbf8;font-size:11px;color:#526458}.bulk-transfer-toolbar label{display:flex;align-items:center;gap:7px}.bulk-transfer-toolbar span{font-weight:700}.bulk-transfer-toolbar button{margin-left:auto}.sr-transfer-summary{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:16px 0}.sr-transfer-summary span,.sr-transfer-summary strong{display:block}.sr-transfer-summary span{font-size:10px;color:#849087;margin-bottom:4px}.sr-transfer-summary strong{font-size:12px;color:#2c3b31}.sr-transfer-preview{white-space:pre-wrap;overflow-wrap:anywhere;padding:12px;border:1px solid #e4eae4;border-radius:8px;background:#f8faf7;font:11px/1.8 ui-monospace,monospace;color:#344239}.sr-transfer-warning{padding:11px;border-radius:8px;background:#fff6e9;color:#76521e;font-size:10px;line-height:1.5}.sr-transfer-dialog{max-width:680px}.sr-mobile-sale-wrap{display:flex;align-items:center;gap:8px;padding:0 8px;border-bottom:1px solid #edf0ec}.sr-mobile-sale-wrap .sr-mobile-sale-row{border-bottom:0}


  /* Modern register: one search, compact channel navigation, visible invoice detail items. */
  .sr-page-heading{margin-bottom:14px;gap:10px}
  .sr-page-heading h1{font-size:26px;line-height:1.15}
  .sr-refresh,.register-wa-button,.invoice-edit-button,.sr-icon-close{display:inline-flex;align-items:center;justify-content:center;gap:7px}
  .sr-refresh svg,.register-wa-button svg,.invoice-edit-button svg,.sr-icon-close svg{flex:none}
  .sr-refresh{min-height:40px;border-radius:12px;font-size:13px}
  .sales-channel-tabs{gap:6px;margin-bottom:10px;padding:5px;border-radius:14px;background:#f1f5f1}
  .sales-channel-tabs>button{border-radius:10px;min-height:56px}
  .sales-channel-tab-copy strong{font-size:13px}
  .sales-channel-tab-copy small,.sales-channel-tab-meta small{font-size:11px;color:#587064}
  .sales-channel-tab-meta b{font-size:14px;font-variant-numeric:tabular-nums}
  .sr-metrics{gap:10px;margin-bottom:12px}
  .sr-metric{padding:12px 14px;border-radius:12px}
  .sr-metric span{font-size:12px;color:#526858}
  .sr-metric strong{margin-top:5px;font-size:22px;font-variant-numeric:tabular-nums}
  .sr-mobile-summary{display:none}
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
    .sales-channel-tab-copy small,.sales-channel-tab-meta small{display:none}
    .sales-channel-tab-meta b{font-size:11px}
    .sr-metrics{display:none}
    .sr-mobile-summary{display:block;margin-bottom:9px;border:1px solid #dfe8e0;border-radius:12px;background:#fff}
    .sr-mobile-summary summary{display:flex;align-items:center;gap:10px;padding:9px 12px;min-height:48px;cursor:pointer;list-style:none}
    .sr-mobile-summary summary::-webkit-details-marker{display:none}
    .sr-summary-label{flex:1;font-size:11px;color:#526858}
    .sr-summary-label small{display:block;font-size:12px;font-weight:650;color:#263a2d;margin-top:2px}
    .sr-mobile-summary strong{font-size:18px;font-weight:800;white-space:nowrap;letter-spacing:-.025em;font-variant-numeric:tabular-nums}
    .sr-summary-arrow{display:flex;align-items:center;color:#537261}
    .sr-mobile-summary[open] .sr-summary-arrow{transform:rotate(90deg)}
    .sr-summary-expanded{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;padding:9px 12px;border-top:1px solid #e4ebe4;font-size:11px;color:#526858}
    .sr-summary-expanded b{display:block;font-size:14px;margin-top:3px;color:#263a2d}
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
  .sales-channel-tab-copy small{display:none}
  .sr-metrics{display:none}
  .sr-mobile-summary{display:block;margin-bottom:10px;border:1px solid #dfe8e0;border-radius:12px;background:#fff}
  .sr-mobile-summary summary{display:flex;align-items:center;gap:12px;padding:9px 13px;min-height:48px;cursor:pointer;list-style:none}
  .sr-mobile-summary summary::-webkit-details-marker{display:none}
  .sr-summary-label{flex:1;font-size:12px;color:#526858}
  .sr-summary-label small{display:block;font-size:12px;font-weight:650;color:#263a2d;margin-top:2px}
  .sr-mobile-summary strong{font-size:20px;font-weight:800;white-space:nowrap;font-variant-numeric:tabular-nums}
  .sr-summary-arrow{display:flex;align-items:center;color:#537261}
  .sr-mobile-summary[open] .sr-summary-arrow{transform:rotate(90deg)}
  .sr-summary-expanded{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;padding:10px 13px;border-top:1px solid #e4ebe4;font-size:12px;color:#526858}
  .sr-summary-expanded b{display:block;font-size:15px;margin-top:3px;color:#263a2d}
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
  @media(max-width:1000px){.sr-mobile-summary strong{font-size:18px}.sr-mobile-filter-toggle{padding:7px 10px;font-size:12px}}

</style>