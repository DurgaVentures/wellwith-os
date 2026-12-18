<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, runTransaction, setDoc, updateDoc, where, writeBatch, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import WarehouseMaster from './WarehouseMaster.svelte';

  type Tab = 'company' | 'billing' | 'exhibition' | 'printer' | 'operations' | 'lead-numbering' | 'warehouses';
  type Config = {
    legalName: string;
    gstin: string;
    registrationType: 'regular' | 'composition' | 'unregistered';
    address: string;
    phone: string;
    email: string;
    stateCode: string;
    stateName: string;
    storeInvoicePrefix: string;
    b2bInvoicePrefix: string;
    onlineInvoicePrefix: string;
    exhibitionInvoicePrefix: string;
    activeExhibition: { enabled: boolean; name: string; venue: string; city: string; state: string; pincode: string; startDate: string; endDate: string };
    invoiceFooter: string;
    printerConnection: 'serial' | 'system';
    printerPortLabel: string;
    printerBaudRate: number;
    printerPaperWidthMm: number;
    defaultPaymentMode: string;
    paymentMethods: string[];
    currency: 'INR';
    timeZone: string;
    financialYearStart: string;
  };

  const defaults: Config = {
    legalName: 'DURGA VENTURES',
    gstin: '29ABAFD3264A1ZV',
    registrationType: 'regular',
    address: 'SHOP NO 6, KADRI MALLIKATTA MARKET COMPLEX, BESIDE LIONS CLUB, KADRI, MANGALURU 575002',
    phone: '',
    email: '',
    stateCode: '29',
    stateName: 'Karnataka',
    storeInvoicePrefix: 'INV-',
    b2bInvoicePrefix: 'B2B-',
    onlineInvoicePrefix: 'ONL-',
    exhibitionInvoicePrefix: 'EX-',
    activeExhibition: { enabled: false, name: '', venue: '', city: '', state: 'Karnataka', pincode: '', startDate: '', endDate: '' },
    invoiceFooter: 'Thank you for your business!',
    printerConnection: 'serial',
    printerPortLabel: 'COM4',
    printerBaudRate: 9600,
    printerPaperWidthMm: 58,
    defaultPaymentMode: 'UPI',
    paymentMethods: ['UPI', 'Cash', 'Card', 'Bank transfer', 'Credit'],
    currency: 'INR',
    timeZone: 'Asia/Kolkata',
    financialYearStart: '04-01'
  };

  const paymentOptions = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque', 'Credit'];
  let form = $state<Config>({ ...defaults });
  let activeTab = $state<Tab>('company');
  let loading = $state(true);
  let saving = $state(false);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let loadedAt = $state('');
  let dirty = $state(false);
  let isSuperAdmin = $state(false);
  let leadSequenceLoading = $state(false);
  let leadSequenceSaving = $state(false);
  let nextLeadNumber = $state('');
  let currentNextLeadNumber = $state(1);
  let highestExistingLeadNumber = $state(0);
  let leadNumberError = $state('');
  let leadNumberNotice = $state('');
  let leadRenumbering = $state(false);
  let leadNumberMigrationActive = $state(false);
  let leadNumberMigrationStatus = $state('');
  let numericLeadCount = $state(0);
  type InvoiceSeries = 'store' | 'b2b' | 'online' | 'exhibition';
  type InvoiceSequenceRow = { channel: InvoiceSeries; label: string; financialYear: string; sequenceId: string; prefix: string; initialized: boolean; currentNext: number; highestRecorded: number; integrityNotice: string; integrityError: string; inputNext: string; loading: boolean; saving: boolean; error: string; notice: string };
  let invoiceSequenceRows = $state<InvoiceSequenceRow[]>([]);

  function toConfig(raw: Record<string, unknown>): Config {
    return {
      ...defaults,
      ...raw,
      legalName: String(raw.legalName ?? defaults.legalName),
      gstin: String(raw.gstin ?? defaults.gstin),
      registrationType: (raw.registrationType ?? defaults.registrationType) as Config['registrationType'],
      address: String(raw.address ?? defaults.address),
      phone: String(raw.phone ?? ''),
      email: String(raw.email ?? ''),
      stateCode: String(raw.stateCode ?? defaults.stateCode),
      stateName: String(raw.stateName ?? defaults.stateName),
      storeInvoicePrefix: String(raw.storeInvoicePrefix ?? defaults.storeInvoicePrefix),
      b2bInvoicePrefix: String(raw.b2bInvoicePrefix ?? defaults.b2bInvoicePrefix).toLowerCase() === 'b2b-' ? 'B2B-' : String(raw.b2bInvoicePrefix ?? defaults.b2bInvoicePrefix),
      onlineInvoicePrefix: String(raw.onlineInvoicePrefix ?? defaults.onlineInvoicePrefix),
      exhibitionInvoicePrefix: String(raw.exhibitionInvoicePrefix ?? defaults.exhibitionInvoicePrefix),
      activeExhibition: { ...defaults.activeExhibition, ...(raw.activeExhibition && typeof raw.activeExhibition === 'object' ? raw.activeExhibition as Config['activeExhibition'] : {}) },
      invoiceFooter: String(raw.invoiceFooter ?? defaults.invoiceFooter),
      printerConnection: (raw.printerConnection ?? defaults.printerConnection) as Config['printerConnection'],
      printerPortLabel: String(raw.printerPortLabel ?? defaults.printerPortLabel),
      printerBaudRate: Number(raw.printerBaudRate ?? defaults.printerBaudRate),
      printerPaperWidthMm: Number(raw.printerPaperWidthMm ?? defaults.printerPaperWidthMm),
      defaultPaymentMode: String(raw.defaultPaymentMode ?? defaults.defaultPaymentMode),
      paymentMethods: Array.isArray(raw.paymentMethods) ? raw.paymentMethods.map(String) : [...defaults.paymentMethods],
      currency: 'INR',
      timeZone: String(raw.timeZone ?? defaults.timeZone),
      financialYearStart: String(raw.financialYearStart ?? defaults.financialYearStart)
    };
  }

  async function load() {
    loading = true;
    error = '';
    notice = '';
    if (!db || !auth?.currentUser) {
      authorized = false;
      loading = false;
      error = 'Sign in with an active WELLWITH OS account assigned to this module.';
      return;
    }
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (!profile.exists() || !canAccessModule(profile.data().role, 'settings') || profile.data().status !== 'active') {
        throw new Error('Settings require an active Owner or Super Admin profile.');
      }
      isSuperAdmin = profile.data().role === 'super_admin';
      const snapshot = await getDoc(doc(db, 'businessSettings', 'invoice'));
      const existing = snapshot.exists() ? snapshot.data() : {};
      form = snapshot.exists() ? toConfig(existing) : { ...defaults };
      authorized = true;
      if (isSuperAdmin) { await Promise.all([loadLeadSequence(), loadInvoiceSequences()]); }
      loadedAt = new Date().toLocaleString('en-IN');
      const configKeys = ['registrationType', 'storeInvoicePrefix', 'b2bInvoicePrefix', 'onlineInvoicePrefix', 'exhibitionInvoicePrefix', 'activeExhibition', 'invoiceFooter', 'printerBaudRate', 'printerPaperWidthMm', 'printerPortLabel', 'paymentMethods', 'defaultPaymentMode', 'timeZone', 'financialYearStart'];
      dirty = !snapshot.exists() || configKeys.some(key => existing[key] === undefined);
    } catch (e) {
      authorized = false;
      error = e instanceof Error ? e.message : 'Unable to load business settings.';
    } finally {
      loading = false;
    }
  }

  function currentInvoiceFinancialYear(): string {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const year = Number(values.year), month = Number(values.month);
    return month >= 4 ? `${year}-${String(year + 1).slice(-2)}` : `${year - 1}-${String(year).slice(-2)}`;
  }

  async function loadInvoiceSequences() {
    if (!db || !isSuperAdmin) return;
    const financialYear = currentInvoiceFinancialYear();
    const series: Array<{channel: InvoiceSeries; label: string; prefix: string}> = [
      { channel: 'store', label: 'Store', prefix: form.storeInvoicePrefix },
      { channel: 'b2b', label: 'B2B', prefix: form.b2bInvoicePrefix },
      { channel: 'online', label: 'Online / D2C', prefix: form.onlineInvoicePrefix },
      { channel: 'exhibition', label: 'Exhibition', prefix: form.exhibitionInvoicePrefix }
    ];
    const rows = await Promise.all(series.map(async item => {
      const sequenceId = `${item.channel}_${financialYear.replace('-', '_')}`;
      const [snap, salesSnap] = await Promise.all([
        getDoc(doc(db!, 'invoiceSequences', sequenceId)),
        getDocs(query(collection(db!, 'sales'), where('channel', '==', item.channel)))
      ]);
      const lastNumber = snap.exists() ? Number(snap.data().lastNumber ?? 0) : 0;
      if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) throw new Error(`The ${item.label} invoice sequence is invalid. Do not change it until reviewed.`);

      // Reconcile the counter against actual sales before showing an editable next number.
      // This protects invoices created before sequence metadata was consistently populated.
      const escapedPrefix = item.prefix.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\  async function loadInvoiceSequences() {
    if (!db || !isSuperAdmin) return;
    const financialYear = currentInvoiceFinancialYear();
    const series: Array<{channel: InvoiceSeries; label: string; prefix: string}> = [
      { channel: 'store', label: 'Store', prefix: form.storeInvoicePrefix },
      { channel: 'b2b', label: 'B2B', prefix: form.b2bInvoicePrefix },
      { channel: 'online', label: 'Online / D2C', prefix: form.onlineInvoicePrefix },
      { channel: 'exhibition', label: 'Exhibition', prefix: form.exhibitionInvoicePrefix }
    ];
    const rows = await Promise.all(series.map(async item => {
      const sequenceId = `${item.channel}_${financialYear.replace('-', '_')}`;
      const snap = await getDoc(doc(db!, 'invoiceSequences', sequenceId));
      const lastNumber = snap.exists() ? Number(snap.data().lastNumber ?? 0) : 0;
      if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) throw new Error(`The ${item.label} invoice sequence is invalid. Do not change it until reviewed.`);
      const currentNext = lastNumber + 1;
      return { ...item, financialYear, sequenceId, initialized: snap.exists(), currentNext, inputNext: String(currentNext), loading: false, saving: false, error: '', notice: '' } satisfies InvoiceSequenceRow;
    }));
    invoiceSequenceRows = rows;
  }');
      const invoicePattern = new RegExp(`^${escapedPrefix}${financialYear}/(\\\\d{6})<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, runTransaction, setDoc, updateDoc, where, writeBatch, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import WarehouseMaster from './WarehouseMaster.svelte';

  type Tab = 'company' | 'billing' | 'exhibition' | 'printer' | 'operations' | 'lead-numbering' | 'warehouses';
  type Config = {
    legalName: string;
    gstin: string;
    registrationType: 'regular' | 'composition' | 'unregistered';
    address: string;
    phone: string;
    email: string;
    stateCode: string;
    stateName: string;
    storeInvoicePrefix: string;
    b2bInvoicePrefix: string;
    onlineInvoicePrefix: string;
    exhibitionInvoicePrefix: string;
    activeExhibition: { enabled: boolean; name: string; venue: string; city: string; state: string; pincode: string; startDate: string; endDate: string };
    invoiceFooter: string;
    printerConnection: 'serial' | 'system';
    printerPortLabel: string;
    printerBaudRate: number;
    printerPaperWidthMm: number;
    defaultPaymentMode: string;
    paymentMethods: string[];
    currency: 'INR';
    timeZone: string;
    financialYearStart: string;
  };

  const defaults: Config = {
    legalName: 'DURGA VENTURES',
    gstin: '29ABAFD3264A1ZV',
    registrationType: 'regular',
    address: 'SHOP NO 6, KADRI MALLIKATTA MARKET COMPLEX, BESIDE LIONS CLUB, KADRI, MANGALURU 575002',
    phone: '',
    email: '',
    stateCode: '29',
    stateName: 'Karnataka',
    storeInvoicePrefix: 'INV-',
    b2bInvoicePrefix: 'B2B-',
    onlineInvoicePrefix: 'ONL-',
    exhibitionInvoicePrefix: 'EX-',
    activeExhibition: { enabled: false, name: '', venue: '', city: '', state: 'Karnataka', pincode: '', startDate: '', endDate: '' },
    invoiceFooter: 'Thank you for your business!',
    printerConnection: 'serial',
    printerPortLabel: 'COM4',
    printerBaudRate: 9600,
    printerPaperWidthMm: 58,
    defaultPaymentMode: 'UPI',
    paymentMethods: ['UPI', 'Cash', 'Card', 'Bank transfer', 'Credit'],
    currency: 'INR',
    timeZone: 'Asia/Kolkata',
    financialYearStart: '04-01'
  };

  const paymentOptions = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque', 'Credit'];
  let form = $state<Config>({ ...defaults });
  let activeTab = $state<Tab>('company');
  let loading = $state(true);
  let saving = $state(false);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let loadedAt = $state('');
  let dirty = $state(false);
  let isSuperAdmin = $state(false);
  let leadSequenceLoading = $state(false);
  let leadSequenceSaving = $state(false);
  let nextLeadNumber = $state('');
  let currentNextLeadNumber = $state(1);
  let highestExistingLeadNumber = $state(0);
  let leadNumberError = $state('');
  let leadNumberNotice = $state('');
  let leadRenumbering = $state(false);
  let leadNumberMigrationActive = $state(false);
  let leadNumberMigrationStatus = $state('');
  let numericLeadCount = $state(0);
  type InvoiceSeries = 'store' | 'b2b' | 'online' | 'exhibition';
  type InvoiceSequenceRow = { channel: InvoiceSeries; label: string; financialYear: string; sequenceId: string; prefix: string; initialized: boolean; currentNext: number; highestRecorded: number; integrityNotice: string; integrityError: string; inputNext: string; loading: boolean; saving: boolean; error: string; notice: string };
  let invoiceSequenceRows = $state<InvoiceSequenceRow[]>([]);

  function toConfig(raw: Record<string, unknown>): Config {
    return {
      ...defaults,
      ...raw,
      legalName: String(raw.legalName ?? defaults.legalName),
      gstin: String(raw.gstin ?? defaults.gstin),
      registrationType: (raw.registrationType ?? defaults.registrationType) as Config['registrationType'],
      address: String(raw.address ?? defaults.address),
      phone: String(raw.phone ?? ''),
      email: String(raw.email ?? ''),
      stateCode: String(raw.stateCode ?? defaults.stateCode),
      stateName: String(raw.stateName ?? defaults.stateName),
      storeInvoicePrefix: String(raw.storeInvoicePrefix ?? defaults.storeInvoicePrefix),
      b2bInvoicePrefix: String(raw.b2bInvoicePrefix ?? defaults.b2bInvoicePrefix).toLowerCase() === 'b2b-' ? 'B2B-' : String(raw.b2bInvoicePrefix ?? defaults.b2bInvoicePrefix),
      onlineInvoicePrefix: String(raw.onlineInvoicePrefix ?? defaults.onlineInvoicePrefix),
      exhibitionInvoicePrefix: String(raw.exhibitionInvoicePrefix ?? defaults.exhibitionInvoicePrefix),
      activeExhibition: { ...defaults.activeExhibition, ...(raw.activeExhibition && typeof raw.activeExhibition === 'object' ? raw.activeExhibition as Config['activeExhibition'] : {}) },
      invoiceFooter: String(raw.invoiceFooter ?? defaults.invoiceFooter),
      printerConnection: (raw.printerConnection ?? defaults.printerConnection) as Config['printerConnection'],
      printerPortLabel: String(raw.printerPortLabel ?? defaults.printerPortLabel),
      printerBaudRate: Number(raw.printerBaudRate ?? defaults.printerBaudRate),
      printerPaperWidthMm: Number(raw.printerPaperWidthMm ?? defaults.printerPaperWidthMm),
      defaultPaymentMode: String(raw.defaultPaymentMode ?? defaults.defaultPaymentMode),
      paymentMethods: Array.isArray(raw.paymentMethods) ? raw.paymentMethods.map(String) : [...defaults.paymentMethods],
      currency: 'INR',
      timeZone: String(raw.timeZone ?? defaults.timeZone),
      financialYearStart: String(raw.financialYearStart ?? defaults.financialYearStart)
    };
  }

  async function load() {
    loading = true;
    error = '';
    notice = '';
    if (!db || !auth?.currentUser) {
      authorized = false;
      loading = false;
      error = 'Sign in with an active WELLWITH OS account assigned to this module.';
      return;
    }
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (!profile.exists() || !canAccessModule(profile.data().role, 'settings') || profile.data().status !== 'active') {
        throw new Error('Settings require an active Owner or Super Admin profile.');
      }
      isSuperAdmin = profile.data().role === 'super_admin';
      const snapshot = await getDoc(doc(db, 'businessSettings', 'invoice'));
      const existing = snapshot.exists() ? snapshot.data() : {};
      form = snapshot.exists() ? toConfig(existing) : { ...defaults };
      authorized = true;
      if (isSuperAdmin) { await Promise.all([loadLeadSequence(), loadInvoiceSequences()]); }
      loadedAt = new Date().toLocaleString('en-IN');
      const configKeys = ['registrationType', 'storeInvoicePrefix', 'b2bInvoicePrefix', 'onlineInvoicePrefix', 'exhibitionInvoicePrefix', 'activeExhibition', 'invoiceFooter', 'printerBaudRate', 'printerPaperWidthMm', 'printerPortLabel', 'paymentMethods', 'defaultPaymentMode', 'timeZone', 'financialYearStart'];
      dirty = !snapshot.exists() || configKeys.some(key => existing[key] === undefined);
    } catch (e) {
      authorized = false;
      error = e instanceof Error ? e.message : 'Unable to load business settings.';
    } finally {
      loading = false;
    }
  }

  function currentInvoiceFinancialYear(): string {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const year = Number(values.year), month = Number(values.month);
    return month >= 4 ? `${year}-${String(year + 1).slice(-2)}` : `${year - 1}-${String(year).slice(-2)}`;
  }

);
      const seenInvoiceNumbers = new Set<string>();
      const seenSequenceNumbers = new Set<number>();
      let highestRecorded = 0;
      let integrityError = '';
      for (const saleDoc of salesSnap.docs) {
        const sale = saleDoc.data();
        const invoiceNo = String(sale.invoiceNo ?? '').trim();
        if (invoiceNo) {
          if (seenInvoiceNumbers.has(invoiceNo)) integrityError = `Duplicate invoice number found in Sales Register: ${invoiceNo}. Resolve this before changing the sequence.`;
          seenInvoiceNumbers.add(invoiceNo);
        }
        if (sale.invoiceSequenceId === sequenceId) {
          const recordedNumber = Number(sale.invoiceSequenceNumber);
          if (!Number.isSafeInteger(recordedNumber) || recordedNumber < 1) {
            integrityError = `A sale linked to ${sequenceId} has an invalid sequence number. Resolve the record before changing the sequence.`;
          } else {
            if (seenSequenceNumbers.has(recordedNumber)) integrityError = `Sequence number ${recordedNumber} is assigned to more than one sale in ${item.label}. Resolve this before changing the sequence.`;
            seenSequenceNumbers.add(recordedNumber);
            highestRecorded = Math.max(highestRecorded, recordedNumber);
          }
        }
        const match = invoiceNo.match(invoicePattern);
        if (match) highestRecorded = Math.max(highestRecorded, Number(match[1]));
      }
      const currentNext = Math.max(lastNumber, highestRecorded) + 1;
      const integrityNotice = highestRecorded > lastNumber
        ? `Counter was behind recorded invoices. Next number is protected at ${currentNext}; saving it will advance the counter without renumbering existing bills.`
        : `Checked ${salesSnap.size} ${item.label.toLowerCase()} sales for duplicate invoice numbers and recorded sequence values.`;
      return { ...item, financialYear, sequenceId, initialized: snap.exists(), currentNext, highestRecorded, integrityNotice, integrityError, inputNext: String(currentNext), loading: false, saving: false, error: '', notice: '' } satisfies InvoiceSequenceRow;
    }));
    invoiceSequenceRows = rows;
  }

  function updateInvoiceSequenceInput(channel: InvoiceSeries, value: string) {
    invoiceSequenceRows = invoiceSequenceRows.map(row => row.channel === channel ? { ...row, inputNext: value, error: '', notice: '' } : row);
  }

  async function saveNextInvoiceNumber(channel: InvoiceSeries) {
    if (!db || !auth?.currentUser || !isSuperAdmin) return;
    const row = invoiceSequenceRows.find(item => item.channel === channel);
    if (!row || row.saving) return;
    const requested = Number(row.inputNext);
    if (!Number.isSafeInteger(requested) || requested < 1 || requested > 999999) {
      invoiceSequenceRows = invoiceSequenceRows.map(item => item.channel === channel ? { ...item, error: 'Enter a whole number between 1 and 999999.' } : item);
      return;
    }
    if (row.integrityError) {
      invoiceSequenceRows = invoiceSequenceRows.map(item => item.channel === channel ? { ...item, error: row.integrityError } : item);
      return;
    }
    if (requested < row.currentNext) {
      invoiceSequenceRows = invoiceSequenceRows.map(item => item.channel === channel ? { ...item, error: `Cannot move backwards or reuse a number. Minimum next number: ${row.currentNext}.` } : item);
      return;
    }
    invoiceSequenceRows = invoiceSequenceRows.map(item => item.channel === channel ? { ...item, saving: true, error: '', notice: '' } : item);
    const sequenceRef = doc(db, 'invoiceSequences', row.sequenceId);
    const uid = auth.currentUser.uid;
    try {
      if (!row.initialized) {
        await runTransaction(db, async tx => {
          const snap = await tx.get(sequenceRef);
          if (!snap.exists()) {
            tx.set(sequenceRef, {
              series: row.channel, financialYear: row.financialYear, lastNumber: 0,
              lastInvoiceNo: '', lastSaleId: '',
              createdAt: serverTimestamp(), createdBy: uid,
              updatedAt: serverTimestamp(), updatedBy: uid
            });
          }
        });
      }
      await runTransaction(db, async tx => {
        const snap = await tx.get(sequenceRef);
        if (!snap.exists()) throw new Error('Invoice sequence could not be initialized. Refresh and retry.');
        const data = snap.data();
        if (data.series !== row.channel || data.financialYear !== row.financialYear) throw new Error('The invoice sequence belongs to a different channel or financial year.');
        const currentLast = Number(data.lastNumber ?? 0);
        if (!Number.isSafeInteger(currentLast) || currentLast < 0) throw new Error('Stored invoice sequence is invalid.');
        const minimumNext = currentLast + 1;
        if (requested < minimumNext) throw new Error(`Another invoice was numbered while this page was open. Refresh; the next available number is ${minimumNext}.`);
        if (requested === minimumNext) return;
        tx.update(sequenceRef, {
          lastNumber: requested - 1,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
          lastManualAdjustmentAt: serverTimestamp(),
          lastManualAdjustmentBy: uid,
          lastManualAdjustmentFrom: minimumNext,
          lastManualAdjustmentTo: requested
        });
      });
      await loadInvoiceSequences();
      invoiceSequenceRows = invoiceSequenceRows.map(item => item.channel === channel ? { ...item, notice: `Next bill number set to ${item.prefix}${item.financialYear}/${String(requested).padStart(6, '0')}.` } : item);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Unable to update invoice sequence.';
      invoiceSequenceRows = invoiceSequenceRows.map(item => item.channel === channel ? { ...item, error: message } : item);
    } finally {
      invoiceSequenceRows = invoiceSequenceRows.map(item => item.channel === channel ? { ...item, saving: false } : item);
    }
  }

  function leadCreatedAtValue(value: unknown): number {
    if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as { toMillis?: unknown }).toMillis === 'function') {
      return (value as { toMillis: () => number }).toMillis();
    }
    if (typeof value === 'string' || typeof value === 'number') {
      const parsed = typeof value === 'number' ? value : Date.parse(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }

  async function loadLeadSequence() {
    if (!db || !isSuperAdmin) return;
    leadSequenceLoading = true;
    leadNumberError = '';
    leadNumberNotice = '';
    try {
      const sequenceRef = doc(db, 'invoiceSequences', 'crm_leads_permanent');
      const numericLeadQuery = query(
        collection(db, 'leads'),
        where('leadNo', '>=', 'LD-'),
        where('leadNo', '<=', 'LD-\uf8ff'),
        orderBy('leadNo', 'desc')
      );
      const [sequenceSnap, latestLeadSnap, numericLeadCountSnap] = await Promise.all([
        getDoc(sequenceRef),
        getDocs(query(numericLeadQuery, limit(1))),
        getCountFromServer(numericLeadQuery)
      ]);
      const sequenceData = sequenceSnap.exists() ? sequenceSnap.data() : {};
      const lastNumber = Number(sequenceData.lastNumber ?? 0);
      if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) throw new Error('The stored lead sequence is invalid. Do not change it until it is reviewed.');
      const latestLeadNo = String(latestLeadSnap.docs[0]?.data()?.leadNo ?? '');
      const latestMatch = latestLeadNo.match(/^LD-(\d+)$/);
      highestExistingLeadNumber = latestMatch ? Number(latestMatch[1]) : 0;
      numericLeadCount = numericLeadCountSnap.data().count;
      currentNextLeadNumber = Math.max(lastNumber + 1, highestExistingLeadNumber + 1);
      nextLeadNumber = String(currentNextLeadNumber);
      leadNumberMigrationActive = sequenceData.renumbering === true;
      const migration = sequenceData.leadNumberMigration && typeof sequenceData.leadNumberMigration === 'object'
        ? sequenceData.leadNumberMigration as Record<string, unknown>
        : {};
      leadNumberMigrationStatus = leadNumberMigrationActive
        ? `Migration interrupted or in progress · ${Number(migration.processed ?? 0)} of ${Number(migration.total ?? numericLeadCount)} processed. Resume to complete safely.`
        : migration.status === 'completed'
          ? `Last migration completed · ${Number(migration.total ?? numericLeadCount)} numeric LD leads renumbered.`
          : 'No migration currently running.';
    } catch (e) {
      leadNumberError = e instanceof Error ? e.message : 'Unable to load the lead number sequence.';
    } finally {
      leadSequenceLoading = false;
    }
  }

  async function saveNextLeadNumber() {
    if (!db || !auth?.currentUser || !isSuperAdmin) {
      leadNumberError = 'Only Super Admin can change the next lead number.';
      return;
    }
    if (leadNumberMigrationActive) {
      leadNumberError = 'Complete or resume the active lead renumbering before changing the sequence.';
      return;
    }
    leadNumberError = '';
    leadNumberNotice = '';
    const requested = Number(nextLeadNumber);
    if (!Number.isSafeInteger(requested) || requested < 1 || requested > 999999999) {
      leadNumberError = 'Enter a whole lead number between 1 and 999999999.';
      return;
    }
    if (requested < currentNextLeadNumber || requested <= highestExistingLeadNumber) {
      leadNumberError = `The next number cannot go backwards or reuse an existing number. Minimum allowed: ${Math.max(currentNextLeadNumber, highestExistingLeadNumber + 1)}.`;
      return;
    }
    leadSequenceSaving = true;
    const currentUid = auth.currentUser.uid;
    try {
      const sequenceRef = doc(db, 'invoiceSequences', 'crm_leads_permanent');
      await runTransaction(db, async tx => {
        const snap = await tx.get(sequenceRef);
        if (!snap.exists()) throw new Error('The permanent lead sequence has not been initialized. Create the first lead before changing this setting.');
        if (snap.data().renumbering === true) throw new Error('Lead renumbering is active. Resume or complete it first.');
        const currentLast = Number(snap.data().lastNumber ?? 0);
        const minimumNext = currentLast + 1;
        if (requested < minimumNext) throw new Error(`Another lead was numbered while this page was open. Refresh; the next available number is ${minimumNext}.`);
        if (requested === minimumNext) return;
        tx.update(sequenceRef, {
          lastNumber: requested - 1,
          updatedAt: serverTimestamp(),
          updatedBy: currentUid,
          lastManualAdjustmentAt: serverTimestamp(),
          lastManualAdjustmentBy: currentUid,
          lastManualAdjustmentFrom: minimumNext,
          lastManualAdjustmentTo: requested
        });
      });
      currentNextLeadNumber = requested;
      leadNumberNotice = `Next lead number saved: LD-${String(requested).padStart(6, '0')}.`;
      await loadLeadSequence();
    } catch (e) {
      leadNumberError = e instanceof Error ? e.message : 'Unable to update the next lead number.';
    } finally {
      leadSequenceSaving = false;
    }
  }

  async function renumberExistingLeads() {
    if (!db || !auth?.currentUser || !isSuperAdmin) {
      leadNumberError = 'Only Super Admin can renumber existing leads.';
      return;
    }
    if (leadRenumbering) return;
    leadNumberError = '';
    leadNumberNotice = '';
    const confirmed = window.confirm(
      'Renumber all existing numeric LD- leads from LD-000001 in creation-date order?\n\nThis changes the displayed leadNo on lead records only. Firestore document IDs, customers, invoices, assignments and activity/history records are preserved. Old IDs are retained in leadNoBeforeRenumbering. Exhibition IDs such as EXH-… are not changed. New LD lead creation will be paused until this migration completes.'
    );
    if (!confirmed) return;

    leadRenumbering = true;
    leadSequenceSaving = true;
    const currentUid = auth.currentUser.uid;
    const sequenceRef = doc(db, 'invoiceSequences', 'crm_leads_permanent');
    let migrationId = '';
    try {
      await runTransaction(db, async tx => {
        const snap = await tx.get(sequenceRef);
        if (!snap.exists()) throw new Error('The permanent lead sequence does not exist. Create or initialize the first lead before running a migration.');
        const data = snap.data();
        if (data.renumbering === true) {
          const existing = data.leadNumberMigration as Record<string, unknown> | undefined;
          if (!existing?.migrationId) throw new Error('The sequence is locked by an incomplete migration without a recovery ID. Escalate for manual review.');
          migrationId = String(existing.migrationId);
          return;
        }
        migrationId = `lead-renumber-${Date.now()}-${currentUid.slice(0, 8)}`;
        tx.update(sequenceRef, {
          renumbering: true,
          leadNumberMigration: {
            migrationId,
            status: 'running',
            startedAt: serverTimestamp(),
            startedBy: currentUid,
            processed: 0,
            total: 0,
            targetStart: 1
          },
          updatedAt: serverTimestamp(),
          updatedBy: currentUid
        });
      });

      // Fetch after acquiring the lock. The matching Firestore create rule blocks
      // new LD-series leads until the migration is marked complete.
      const migrationStateSnap = await getDoc(sequenceRef);
      const migrationState = migrationStateSnap.data()?.leadNumberMigration as Record<string, unknown> | undefined;
      const migrationStartedAt = migrationState?.startedAt ?? serverTimestamp();
      const migrationStartedBy = String(migrationState?.startedBy ?? currentUid);
      const leadsSnap = await getDocs(collection(db, 'leads'));
      const leads = leadsSnap.docs
        .filter(d => /^LD-\d+$/.test(String(d.data().leadNo ?? '')))
        .sort((a, b) => leadCreatedAtValue(a.data().createdAt) - leadCreatedAtValue(b.data().createdAt) || a.id.localeCompare(b.id));
      const total = leads.length;
      await updateDoc(sequenceRef, {
        leadNumberMigration: {
          migrationId, status: 'running', startedAt: migrationStartedAt, startedBy: migrationStartedBy,
          processed: 0, total, targetStart: 1, updatedAt: serverTimestamp()
        },
        updatedAt: serverTimestamp(), updatedBy: currentUid
      });

      const chunkSize = 400;
      for (let offset = 0; offset < total; offset += chunkSize) {
        const chunk = leads.slice(offset, offset + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach((lead, index) => {
          const oldLeadNo = String(lead.data().leadNo ?? '');
          const nextLeadNo = `LD-${String(offset + index + 1).padStart(6, '0')}`;
          batch.update(lead.ref, {
            leadNo: nextLeadNo,
            leadNoBeforeRenumbering: String(lead.data().leadNoBeforeRenumbering ?? oldLeadNo),
            leadNoRenumberedAt: serverTimestamp(),
            leadNoRenumberedBy: currentUid,
            leadNoMigrationId: migrationId
          });
        });
        await batch.commit();
        const processed = Math.min(offset + chunk.length, total);
        await updateDoc(sequenceRef, {
          leadNumberMigration: {
            migrationId, status: 'running', startedAt: migrationStartedAt, startedBy: migrationStartedBy,
            processed, total, targetStart: 1, updatedAt: serverTimestamp()
          },
          updatedAt: serverTimestamp(), updatedBy: currentUid
        });
        leadNumberMigrationStatus = `Renumbered ${processed} of ${total} numeric LD leads…`;
      }

      await updateDoc(sequenceRef, {
        lastNumber: total,
        renumbering: false,
        leadNumberMigration: {
          migrationId, status: 'completed', startedAt: migrationStartedAt, startedBy: migrationStartedBy,
          completedBy: currentUid, completedAt: serverTimestamp(),
          processed: total, total, targetStart: 1
        },
        updatedAt: serverTimestamp(), updatedBy: currentUid
      });
      leadNumberNotice = `Completed. ${total} numeric LD leads now run from LD-000001 to LD-${String(total).padStart(6, '0')}.`;
      await loadLeadSequence();
    } catch (e) {
      leadNumberError = `${e instanceof Error ? e.message : 'Lead renumbering failed.'} The migration lock has been left in place for safety. Refresh this panel and use Resume migration; do not manually edit the sequence.`;
      await loadLeadSequence();
    } finally {
      leadRenumbering = false;
      leadSequenceSaving = false;
    }
  }

  function validate(): string {
    if (!form.legalName.trim()) return 'Enter the legal business name.';
    if (!form.address.trim()) return 'Enter the registered business address.';
    if (!/^[0-9]{2}$/.test(form.stateCode.trim())) return 'State code must be a two-digit GST state code.';
    if (form.registrationType !== 'unregistered') {
      const gstin = form.gstin.trim().toUpperCase();
      if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return 'Enter a valid-format 15-character GSTIN, or change the registration type.';
      if (gstin.slice(0, 2) !== form.stateCode.trim()) return 'GSTIN state code does not match the business state code.';
    }
    const prefixes = [form.storeInvoicePrefix, form.b2bInvoicePrefix, form.onlineInvoicePrefix, form.exhibitionInvoicePrefix].map(v => v.trim());
    if (prefixes.some(v => !/^[A-Za-z0-9_-]{1,12}$/.test(v))) return 'Invoice prefixes must be 1–12 letters, numbers, hyphens or underscores.';
    if (new Set(prefixes.map(v => v.toUpperCase())).size !== 4) return 'Store, B2B, online and exhibition invoice prefixes must be unique.';
    if (form.activeExhibition.enabled) {
      const e = form.activeExhibition;
      if (!e.name.trim() || !e.venue.trim() || !e.city.trim() || !e.state.trim() || !/^\d{6}$/.test(e.pincode.trim())) return 'An active exhibition requires its name, venue, city, state and 6-digit PIN code.';
      if (!e.startDate || !e.endDate || e.endDate < e.startDate) return 'Enter valid exhibition start and end dates.';
    }
    if (![58, 80].includes(Number(form.printerPaperWidthMm))) return 'Thermal paper width must be 58 mm or 80 mm.';
    if (![1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(Number(form.printerBaudRate))) return 'Choose a supported serial baud rate.';
    if (!form.paymentMethods.length) return 'Enable at least one payment method.';
    if (!form.paymentMethods.includes(form.defaultPaymentMode)) return 'The default payment mode must be enabled.';
    if (!['Asia/Kolkata'].includes(form.timeZone)) return 'Unsupported timezone.';
    return '';
  }

  async function save() {
    error = '';
    notice = '';
    if (!db || !auth?.currentUser || !authorized) {
      error = 'An active WELLWITH OS profile with access to this module is required.';
      return;
    }
    const validation = validate();
    if (validation) {
      error = validation;
      return;
    }
    saving = true;
    try {
      const clean: Config = {
        ...form,
        legalName: form.legalName.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        address: form.address.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        stateCode: form.stateCode.trim(),
        stateName: form.stateName.trim(),
        storeInvoicePrefix: form.storeInvoicePrefix.trim(),
        b2bInvoicePrefix: form.b2bInvoicePrefix.trim(),
        onlineInvoicePrefix: form.onlineInvoicePrefix.trim(),
        exhibitionInvoicePrefix: form.exhibitionInvoicePrefix.trim(),
        activeExhibition: { ...form.activeExhibition, name: form.activeExhibition.name.trim(), venue: form.activeExhibition.venue.trim(), city: form.activeExhibition.city.trim(), state: form.activeExhibition.state.trim(), pincode: form.activeExhibition.pincode.trim() },
        printerPortLabel: form.printerPortLabel.trim(),
        paymentMethods: [...form.paymentMethods]
      };
      await setDoc(doc(db, 'businessSettings', 'invoice'), {
        ...clean,
        updatedAt: serverTimestamp(),
        updatedBy: auth.currentUser.uid
      }, { merge: true });
      form = clean;
      dirty = false;
      notice = 'Business settings saved. POS invoice prefixes, active exhibition and printer settings are updated; reload POS to apply them.';
      loadedAt = new Date().toLocaleString('en-IN');
    } catch (e) {
      error = e instanceof Error ? e.message : 'Unable to save business settings.';
    } finally {
      saving = false;
    }
  }

  function togglePayment(method: string) {
    form.paymentMethods = form.paymentMethods.includes(method)
      ? form.paymentMethods.filter(item => item !== method)
      : [...form.paymentMethods, method];
    if (!form.paymentMethods.includes(form.defaultPaymentMode)) {
      form.defaultPaymentMode = form.paymentMethods[0] ?? '';
    }
    dirty = true;
  }

  function resetDefaults() {
    form = { ...defaults, paymentMethods: [...defaults.paymentMethods] };
    dirty = true;
    error = '';
    notice = 'Defaults loaded into the form. Click Save changes to store them.';
  }

  if (auth) observeComponentAuth(auth, () => { void load(); });
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
  import './Settings.css';
</script>
<svelte:head><title>Settings · WELLWITH OS</title></svelte:head>
<div class="settings-module">
<div class="page-heading">
  <div><p class="eyebrow">ADMINISTRATION</p><h1>Settings</h1><p class="muted">Company identity, GST, invoices, printer and operating defaults.</p></div>
  <div class="head-actions"><span class="saved-label">{dirty ? 'Unsaved changes' : loadedAt ? `Loaded ${loadedAt}` : 'Firestore settings'}</span><button class="secondary" onclick={load} disabled={loading || saving}>↻ Refresh</button><button class="primary" onclick={save} disabled={loading || saving || !authorized || !dirty}>{saving ? 'Saving…' : 'Save changes'}</button></div>
</div>

{#if error}<div class="message error">{error}</div>{/if}
{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}
  <section class="panel">Loading business settings…</section>
{:else if !authorized}
  <section class="panel"><h2>Access required</h2><p class="muted">Sign in with an active Owner or Super Admin profile to manage business settings.</p></section>
{:else}
  <div class="settings-layout">
    <nav class="settings-nav" aria-label="Settings sections">
      <button class:active={activeTab==='company'} onclick={()=>activeTab='company'}><span>01</span><b>Company & GST</b><small>Legal identity and registration</small></button>
      <button class:active={activeTab==='billing'} onclick={()=>activeTab='billing'}><span>02</span><b>Billing & invoices</b><small>Prefixes and invoice footer</small></button>
      <button class:active={activeTab==='exhibition'} onclick={()=>activeTab='exhibition'}><span>03</span><b>Exhibition setup</b><small>Configure event once before billing</small></button>
      <button class:active={activeTab==='printer'} onclick={()=>activeTab='printer'}><span>04</span><b>Printer</b><small>Thermal printer configuration</small></button>
      <button class:active={activeTab==='operations'} onclick={()=>activeTab='operations'}><span>05</span><b>Operations</b><small>Payment and system defaults</small></button>
      <button class:active={activeTab==='warehouses'} onclick={()=>activeTab='warehouses'}><span>06</span><b>Warehouse master</b><small>Store, Online and Exhibition locations</small></button>
      {#if isSuperAdmin}<button class:active={activeTab==='lead-numbering'} onclick={()=>activeTab='lead-numbering'}><span>07</span><b>Lead numbering</b><small>Manage and safely renumber permanent lead IDs</small></button>{/if}
    </nav>

    <section class="panel settings-panel">
      {#if activeTab==='company'}
        <div class="section-head"><div><h2>Company profile & GST registration</h2><p>These details are reused on GST invoices, expense tax calculations and GST reports.</p></div><span class="status-chip">{form.registrationType === 'regular' ? 'GST regular' : form.registrationType === 'composition' ? 'Composition' : 'Unregistered'}</span></div>
        <div class="form-grid">
          <label class="wide">Legal business name *<input bind:value={form.legalName} oninput={()=>dirty=true} placeholder="Legal name as per GST registration"/></label>
          <label>GST registration type<select bind:value={form.registrationType} onchange={()=>dirty=true}><option value="regular">Regular</option><option value="composition">Composition</option><option value="unregistered">Unregistered</option></select></label>
          <label>GSTIN {form.registrationType==='unregistered'?'':'*'}<input bind:value={form.gstin} oninput={()=>dirty=true} maxlength="15" placeholder="15-character GSTIN" disabled={form.registrationType==='unregistered'}/></label>
          <label>State name<input bind:value={form.stateName} oninput={()=>dirty=true}/></label>
          <label>GST state code<input bind:value={form.stateCode} oninput={()=>dirty=true} maxlength="2"/></label>
          <label>Business phone<input bind:value={form.phone} oninput={()=>dirty=true} placeholder="Contact number"/></label>
          <label>Business email<input type="email" bind:value={form.email} oninput={()=>dirty=true} placeholder="Accounts / billing email"/></label>
          <label class="wide">Registered business address *<textarea rows="3" bind:value={form.address} oninput={()=>dirty=true}></textarea></label>
        </div>
        <div class="info-note">The existing GST registration details are prefilled: DURGA VENTURES · GSTIN 29ABAFD3264A1ZV · Karnataka (29).</div>
      {:else if activeTab==='billing'}
        <div class="section-head"><div><h2>Invoice configuration</h2><p>Set unique invoice prefixes for each sales channel. Existing invoices are not renumbered.</p></div></div>
        <div class="form-grid">
          <label>Store invoice prefix<input bind:value={form.storeInvoicePrefix} oninput={()=>dirty=true}/><small>Example: {form.storeInvoicePrefix}20261123-XXXX</small></label>
          <label>B2B invoice prefix<input bind:value={form.b2bInvoicePrefix} oninput={()=>dirty=true}/><small>Example: {form.b2bInvoicePrefix}20261123-XXXX</small></label>
          <label>Online / D2C invoice prefix<input bind:value={form.onlineInvoicePrefix} oninput={()=>dirty=true}/><small>Example: {form.onlineInvoicePrefix}20261123-XXXX</small></label>
          <label>Exhibition invoice prefix<input bind:value={form.exhibitionInvoicePrefix} oninput={()=>dirty=true}/><small>Example: {form.exhibitionInvoicePrefix}20261123-XXXX</small></label>
          <label>Currency<select bind:value={form.currency} disabled><option value="INR">INR — Indian Rupee (₹)</option></select></label>
          <label class="wide">Invoice footer / thank-you message<textarea rows="2" bind:value={form.invoiceFooter} oninput={()=>dirty=true} placeholder="Printed at the bottom of invoices where supported"></textarea></label>
        </div>
        <div class="info-note">Changing a prefix affects newly generated POS invoices after the POS page reloads. It does not change historical invoice numbers or GST records.</div>
        {#if isSuperAdmin}
          <div class="invoice-numbering-section">
            <div class="section-head"><div><h2>Next bill number</h2><p>Set the next number separately for each channel in financial year {currentInvoiceFinancialYear()}.</p></div><span class="status-chip">Super Admin only</span></div>
            {#if invoiceSequenceRows.length === 0}
              <p class="muted">Loading invoice sequences…</p>
            {:else}
              <div class="invoice-sequence-grid">
                {#each invoiceSequenceRows as row (row.channel)}
                  <article class="invoice-sequence-card">
                    <div><strong>{row.label}</strong><small>{row.financialYear} · {row.initialized ? 'Sequence initialized' : 'Not initialized yet'}</small></div>
                    <label>Current next bill number<input value={`${row.prefix}${row.financialYear}/${String(row.currentNext).padStart(6, '0')}`} disabled/></label>
                    <label>Set next sequence number<input type="number" min={row.currentNext} max="999999" step="1" value={row.inputNext} oninput={(event)=>updateInvoiceSequenceInput(row.channel, (event.currentTarget as HTMLInputElement).value)} /></label>
                    <p class="muted">{row.integrityNotice}</p>
                    {#if row.integrityError}<p class="message error">{row.integrityError}</p>{/if}
                    {#if row.error}<p class="message error">{row.error}</p>{/if}
                    {#if row.notice}<p class="message success">{row.notice}</p>{/if}
                    <button class="primary" onclick={()=>saveNextInvoiceNumber(row.channel)} disabled={row.saving || !!row.integrityError || Number(row.inputNext) < row.currentNext}>{row.saving ? 'Saving…' : 'Save next number'}</button>
                  </article>
                {/each}
              </div>
            {/if}
            <div class="info-note">Numbers can only move forward. Existing invoices are never renumbered and an already-used number cannot be reused. If a series has not been used in this financial year, saving initializes its counter safely. POS always allocates the final number inside the checkout transaction.</div>
            <div class="panel-footer"><button class="secondary" onclick={loadInvoiceSequences}>Refresh invoice sequences</button></div>
          </div>
        {/if}
      {:else if activeTab==='exhibition'}
        <div class="section-head"><div><h2>Exhibition setup</h2><p>Configure the event once before staff start billing. POS will show Exhibition only while this event is enabled and within its dates.</p></div><span class="status-chip">{form.activeExhibition.enabled ? 'Enabled' : 'Not active'}</span></div>
        <div class="field-block"><label class="payment-option"><input type="checkbox" bind:checked={form.activeExhibition.enabled} onchange={()=>dirty=true}/><span>Enable this exhibition for POS billing</span></label></div>
        <div class="form-grid">
          <label>Exhibition name *<input bind:value={form.activeExhibition.name} oninput={()=>dirty=true} placeholder="Bengaluru Cake Show 2026"/></label>
          <label>Venue *<input bind:value={form.activeExhibition.venue} oninput={()=>dirty=true} placeholder="Venue / exhibition grounds"/></label>
          <label>City *<input bind:value={form.activeExhibition.city} oninput={()=>dirty=true} placeholder="Bengaluru"/></label>
          <label>State *<input bind:value={form.activeExhibition.state} oninput={()=>dirty=true} placeholder="Karnataka"/></label>
          <label>PIN code *<input bind:value={form.activeExhibition.pincode} maxlength="6" inputmode="numeric" oninput={()=>dirty=true} placeholder="6-digit PIN"/></label>
          <label>Start date *<input type="date" bind:value={form.activeExhibition.startDate} oninput={()=>dirty=true}/></label>
          <label>End date *<input type="date" bind:value={form.activeExhibition.endDate} oninput={()=>dirty=true}/></label>
        </div>
        <div class="info-note">Staff do not enter event details on every bill. They select Exhibition in POS; the event details and EX- invoice prefix are attached automatically. Disable the event after it ends. This setting does not rewrite historical sales.</div>
      {:else if activeTab==='printer'}
        <div class="section-head"><div><h2>Thermal printer</h2><p>Saved device preferences for the 2-inch thermal printer connected through the Windows serial port.</p></div><span class="status-chip">{form.printerPaperWidthMm} mm</span></div>
        <div class="form-grid">
          <label>Connection type<input value="Serial / Web Serial (Chrome or Edge)" disabled/><small>System A4 printing remains available from the invoice print action.</small></label>
          <label>Paper width<select bind:value={form.printerPaperWidthMm} onchange={()=>dirty=true}><option value={58}>58 mm (2-inch)</option><option value={80}>80 mm (3-inch)</option></select></label>
          <label>Windows port label<input bind:value={form.printerPortLabel} oninput={()=>dirty=true} placeholder="COM4"/><small>Reference label only; browser device picker selects the serial port.</small></label>
          <label>Serial baud rate<select bind:value={form.printerBaudRate} onchange={()=>dirty=true}><option value={9600}>9600</option><option value={19200}>19200</option><option value={38400}>38400</option><option value={57600}>57600</option><option value={115200}>115200</option></select></label>
        </div>
        <div class="info-note"><b>Current printer setup:</b> 2-inch / 58 mm · COM4 · 9600 baud. Chrome/Edge Web Serial does not let a website force COM4 by its name; use the device picker and choose the serial device mapped to COM4.</div>
      {:else if activeTab==='warehouses'}
        <WarehouseMaster />
      {:else if activeTab==='lead-numbering' && isSuperAdmin}
        <div class="section-head"><div><h2>Permanent lead numbering</h2><p>Manage the next ID and perform a controlled renumbering of existing numeric LD-series leads.</p></div><span class="status-chip">Super Admin only</span></div>
        {#if leadNumberError}<div class="message error">{leadNumberError}</div>{/if}
        {#if leadNumberNotice}<div class="message success">{leadNumberNotice}</div>{/if}
        {#if leadSequenceLoading}
          <p class="muted">Loading lead sequence…</p>
        {:else}
          <div class="form-grid">
            <label>Current next lead ID<input value={`LD-${String(currentNextLeadNumber).padStart(6, '0')}`} disabled/></label>
            <label>Existing numeric LD leads<input value={String(numericLeadCount)} disabled/><small>Highest currently assigned: LD-{String(highestExistingLeadNumber).padStart(6, '0')}</small></label>
            <label>Set next lead number<input type="number" min={Math.max(currentNextLeadNumber, highestExistingLeadNumber + 1)} max="999999999" step="1" bind:value={nextLeadNumber} disabled={leadNumberMigrationActive}/><small>Example: enter 100 to make the next new lead LD-000100.</small></label>
          </div>
          <div class="info-note"><b>Safety rules:</b> Ordinary sequence edits can only move forward. Renumbering is a separate Super Admin migration: it changes only displayed numeric LD-series lead numbers, keeps Firestore document IDs and linked business records intact, and stores each old ID on its lead record. EXH-series IDs and historical activity snapshots are not rewritten. New LD-series creation is blocked while the migration lock is active.</div>
          <div class="info-note"><b>Migration status:</b> {leadNumberMigrationStatus}</div>
          {#if leadNumberMigrationActive}<div class="message error">The lead sequence is locked. Resume the migration to finish it before creating new LD-series leads.</div>{/if}
          <div class="panel-footer"><button class="secondary" onclick={loadLeadSequence} disabled={leadSequenceLoading || leadSequenceSaving}>Refresh sequence</button><button class="secondary" onclick={renumberExistingLeads} disabled={leadSequenceSaving || leadSequenceLoading || (numericLeadCount===0 && !leadNumberMigrationActive)}>{leadRenumbering ? 'Renumbering…' : leadNumberMigrationActive ? 'Resume migration' : 'Renumber existing LD leads'}</button><button class="primary" onclick={saveNextLeadNumber} disabled={leadSequenceSaving || leadSequenceLoading || leadNumberMigrationActive}>{leadSequenceSaving ? 'Saving…' : 'Save next lead number'}</button></div>
        {/if}
      {:else if activeTab==='operations'}
        <div class="section-head"><div><h2>Payment & operating defaults</h2><p>Choose payment methods that staff can select at the POS.</p></div></div>
        <div class="field-block"><b>Enabled POS payment methods</b><div class="payment-options">{#each paymentOptions as method}<label class="payment-option"><input type="checkbox" checked={form.paymentMethods.includes(method)} onchange={()=>togglePayment(method)}/><span>{method}</span></label>{/each}</div></div>
        <div class="form-grid">
          <label>Default payment mode<select bind:value={form.defaultPaymentMode} onchange={()=>dirty=true}>{#each form.paymentMethods as method}<option value={method}>{method}</option>{/each}</select></label>
          <label>Timezone<select bind:value={form.timeZone} onchange={()=>dirty=true}><option value="Asia/Kolkata">India Standard Time (Asia/Kolkata)</option></select></label>
          <label>Financial year begins<select bind:value={form.financialYearStart} onchange={()=>dirty=true}><option value="04-01">1 April</option><option value="01-01">1 January</option></select></label>
          <label>Currency<select value="INR" disabled><option>INR — Indian Rupee</option></select></label>
        </div>
        <div class="info-note">Payment options are stored here. POS payment selection will use the saved list after the next POS integration refresh. Salary and supplier payment modes remain controlled by their own workflows.</div>
      {/if}

      {#if activeTab !== 'lead-numbering' && activeTab !== 'warehouses'}<div class="panel-footer"><button class="secondary" onclick={resetDefaults} disabled={saving}>Load defaults</button><button class="primary" onclick={save} disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save changes'}</button></div>{/if}
    </section>
  </div>
{/if}
</div>
