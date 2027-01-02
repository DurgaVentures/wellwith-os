<script lang="ts">
  import {onMount,onDestroy,untrack} from 'svelte';
  import type {StaffSessionReader,VerifiedStaffSession} from '../../services/firebase/verifiedStaffSession';
  import {permissionDenied} from '../../services/firebase/verifiedStaffSession';
  import {customerWorkspaceReadCache as customerCache,sameCustomerActor,shouldQuietlyRefresh,customerCheckedLabel,CUSTOMER_CACHE_TTL_MS} from '../../services/firebase/customerWorkspaceReadCache';
  import {projectCustomerDirectory,type CustomerDirectoryRecord} from './customerDirectoryProjection';
  import WorkspaceIcon from '../../components/WorkspaceIcon.svelte';
  import RecordPager from '../shared/RecordPager.svelte';
  import PreviousPurchaseImport from './PreviousPurchaseImport.svelte';
  import PreviousPurchaseHistory from './PreviousPurchaseHistory.svelte';
  import LastActualSellingPrices from './LastActualSellingPrices.svelte';
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import {
    collection, doc, getDoc, getDocs, getDocsFromServer, query, serverTimestamp, setDoc, updateDoc,
    where, limit, runTransaction
  } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { customerAcquisitionSegment, customerCrmSegment, normalizeIndianMobile } from '../../services/customerIdentity';

  let {readStaffSession}:{readStaffSession?:StaffSessionReader}=$props();
  type CustomerSegment = 'store' | 'online' | 'b2b' | 'exhibition';
  type Customer = CustomerDirectoryRecord;
  type SaleSummary = { id: string; invoiceNo: string; saleDate: string; total: number; status: string; channel: string; paymentMode: string };
  type LeadSummary = { id:string; leadNo:string; source:string; stage:string; followUpDate:string; assignedTo:string; createdAt:string; estimatedValue:number };
  type CustomerForm = Omit<Customer, 'id' | 'mobileNormalized' | 'status' | 'acquisitionChannel' | 'crmSegmentChannel' | 'lastPurchaseChannel' | 'lastInvoiceNo'>;

  const emptyForm = (): CustomerForm => ({
    name: '', mobile: '', type: 'retail', email: '', gstin: '', billingAddress: '',
    shippingAddress: '', city: '', state: 'Karnataka', stateCode: '29', pincode: '', notes: ''
  });
  let customers = $state<Customer[]>([]);
  let selectedId = $state('');
  let activeSegment = $state<CustomerSegment>('store');
  let searchText = $state('');
  let customerPage=$state(1),purchasePage=$state(1),mobileDetail=$state(false);
  const customerPageSize=12,purchasePageSize=15;
  let purchaseLoadGeneration=0;
  let purchaseHistoryLoading=$state(false);
  let form = $state<CustomerForm>(emptyForm());
  let editingId = $state('');
  let showForm = $state(false);
  let purchases = $state<SaleSummary[]>([]);
  let linkedLeads = $state<LeadSummary[]>([]);
  let crmAccess = $state(false);
  let canReconcileChannels = $state(false);
  let loading = $state(true);
  let refreshing=$state(false),checkedAt=$state(0),moreOpen=$state(false);
  let directoryGeneration=0,actorSession:VerifiedStaffSession|null=null;
  let saving = $state(false);
  let syncingSales = $state(false);
  let error = $state('');
  let notice = $state('');
  let authorized = $state(false);
  let canImportPrevious = $state(false);
  let canViewActualPrices = $state(false);
  let canManageStoreAccess = $state(false);
  let storePinBusy = $state(false);
  let storePinMessage = $state('');
  let issuedTemporaryPin = $state('');
  let showOnlineMobileEditor = $state(false);
  let onlineStoreMobile = $state('');
  let updateHistoricalInvoices = $state(false);
  let updatingOnlineMobile = $state(false);
  let onlineMobileMessage = $state('');

  const selected = $derived(customers.find(c => c.id === selectedId) ?? null);
  function segmentOf(c: Customer): CustomerSegment { return customerCrmSegment(c); }
  function originalAcquisitionOf(c: Customer): CustomerSegment {
    return customerAcquisitionSegment({ acquisitionChannel:c.acquisitionChannel, type:c.type });
  }
  const segmentCounts = $derived({ store: customers.filter(c => segmentOf(c) === 'store').length, online: customers.filter(c => segmentOf(c) === 'online').length, b2b: customers.filter(c => segmentOf(c) === 'b2b').length, exhibition: customers.filter(c => segmentOf(c) === 'exhibition').length });
  const filtered = $derived(customers.filter(c => segmentOf(c) === activeSegment && `${c.name} ${c.mobile} ${c.gstin} ${c.city}`.toLowerCase().includes(searchText.trim().toLowerCase())));
  const currentCustomerPage=$derived(Math.min(customerPage,Math.max(1,Math.ceil(filtered.length/customerPageSize))));
  const visibleCustomers=$derived(filtered.slice((currentCustomerPage-1)*customerPageSize,currentCustomerPage*customerPageSize));
  const currentPurchasePage=$derived(Math.min(purchasePage,Math.max(1,Math.ceil(purchases.length/purchasePageSize))));
  const visiblePurchases=$derived(purchases.slice((currentPurchasePage-1)*purchasePageSize,currentPurchasePage*purchasePageSize));
  const completedPurchases = $derived(purchases.filter(p => p.status.toLowerCase() === 'completed'));
  const lifetimeValue = $derived(completedPurchases.reduce((sum,p) => sum + p.total, 0));
  const averageOrderValue = $derived(completedPurchases.length ? lifetimeValue / completedPurchases.length : 0);
  const lastPurchaseDate = $derived([...completedPurchases].sort((a,b)=>b.saleDate.localeCompare(a.saleDate))[0]?.saleDate ?? '—');
  const fmt = (n:number) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n);
  const digits = (v:string) => v.replace(/\D/g, '');
  function normalizedMobile(value:string) { return normalizeIndianMobile(value); }
  type MasterRequest={action:'create';requestId:string;profile:CustomerForm}|{action:'edit';requestId:string;customerId:string;before:CustomerForm;profile:CustomerForm};
  let masterBefore=$state<CustomerForm|null>(null);
  let pendingMaster=$state<{uid:string;payload:MasterRequest}|null>(null);
  let masterRecoveryBlocked=$state(false);
  const switchingBlocked=$derived(storePinBusy||updatingOnlineMobile||saving||!!pendingMaster||syncingSales);
  const masterKey=(uid:string)=>'wellwith-customer-master-v1:'+uid;
  function restoreMaster(uid:string){pendingMaster=null;masterRecoveryBlocked=false;masterBefore=null;showForm=false;editingId='';
    try{const raw=sessionStorage.getItem(masterKey(uid));if(!raw)return;const p=JSON.parse(raw) as {uid:string;payload:MasterRequest};const d=p?.payload;
      if(p?.uid!==uid||!d||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!d.profile||!(d.action==='create'||d.action==='edit'&&typeof d.customerId==='string'&&d.before))throw new Error('Invalid customer recovery marker');pendingMaster=p;
    }catch{masterRecoveryBlocked=true;}
  }
  async function startMaster(payload:MasterRequest){
    const uid=auth?.currentUser?.uid;if(!uid||!functions)return;
    const p={uid,payload};try{sessionStorage.setItem(masterKey(uid),JSON.stringify(p));}catch{masterRecoveryBlocked=true;error='Customer save not sent: recovery storage unavailable.';return;}
    pendingMaster=p;showForm=false;await submitMaster();
  }
  async function submitMaster(){
    if(!functions||!authorized||loading||saving||!pendingMaster||auth?.currentUser?.uid!==pendingMaster.uid)return;
    const p=$state.snapshot(pendingMaster);customerCache.invalidate();saving=true;error='';notice='';
    try{const r=(await httpsCallable<MasterRequest,{saved:boolean;customerId:string}>(functions,'saveCustomerMaster')(p.payload)).data;
      if(!r?.saved||!r.customerId)throw new Error('Customer save not confirmed.');
      sessionStorage.removeItem(masterKey(p.uid));if(auth?.currentUser?.uid!==p.uid)return;pendingMaster=null;masterBefore=null;selectedId=r.customerId;showForm=false;await invalidateAndReload();notice=p.payload.action==='create'?'Customer created successfully.':'Customer details updated.';
    }catch(e){if(auth?.currentUser?.uid!==p.uid)return;customerCache.invalidate();const c=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/not-found','functions/already-exists','functions/resource-exhausted'].includes(c??'')){try{sessionStorage.removeItem(masterKey(p.uid));pendingMaster=null;error=e instanceof Error?e.message:'Customer save not applied. Refresh and review.';}catch{error='Unable to clear saved customer request. Retry unchanged.';}}
      else error='Customer save outcome not confirmed. Retry the same saved request.';
    }finally{saving=false;}
  }
  function blankForm() { if(pendingMaster||masterRecoveryBlocked||saving||syncingSales)return;masterBefore=null; form = emptyForm(); editingId = ''; showForm = true; error = ''; notice = ''; }
  function editCustomer(c:Customer) {
    if(pendingMaster||masterRecoveryBlocked||saving||syncingSales)return;
    editingId = c.id;
    form = { name:c.name, mobile:c.mobile, type:c.type, email:c.email, gstin:c.gstin,
      billingAddress:c.billingAddress, shippingAddress:c.shippingAddress, city:c.city,
      state:c.state, stateCode:c.stateCode, pincode:c.pincode, notes:c.notes };
    masterBefore=$state.snapshot(form);showForm = true; error = ''; notice = '';
  }
  async function loadPurchases(customer:Customer) {
    if (!db) return;
    const generation=++purchaseLoadGeneration,uid=auth?.currentUser?.uid;
    const current=()=>generation===purchaseLoadGeneration&&selectedId===customer.id&&auth?.currentUser?.uid===uid;
    purchases=[];linkedLeads=[];purchasePage=1;purchaseHistoryLoading=true;
    try {
      const [byId, byMobile] = await Promise.all([
        getDocs(query(collection(db,'sales'), where('customerId','==',customer.id))),
        getDocs(query(collection(db,'sales'), where('customerMobile','==',customer.mobile)))
      ]);
      const combined = new Map<string,SaleSummary>();
      for (const snap of [byId,byMobile]) for (const d of snap.docs) {
        const v=d.data(); combined.set(d.id,{id:d.id,invoiceNo:String(v.invoiceNo??d.id),saleDate:String(v.saleDate??''),total:Number(v.total??0),status:String(v.status??'unknown'),channel:String(v.channel??''),paymentMode:String(v.paymentMode??'')});
      }
      if(!current())return;
      purchases = [...combined.values()].sort((a,b)=>b.saleDate.localeCompare(a.saleDate));
    } catch { if(current())purchases=[]; }
    // Lead history is optional by role. Cashier/customer-only roles do not
    // query the leads collection, so Customer CRM remains usable under RBAC.
    if (current()&&crmAccess) {
      try {
        const leadSnap = await getDocs(query(collection(db,'leads'), where('customerId','==',customer.id), limit(20)));
        if(!current())return;
        linkedLeads = leadSnap.docs.filter(d=>!String(d.data().leadNo??'').startsWith('PS-')).map(d=>({id:d.id,leadNo:String(d.data().leadNo??d.id.slice(0,8)),source:String(d.data().source??'Other'),stage:String(d.data().stage??'new'),followUpDate:String(d.data().followUpDate??''),assignedTo:String(d.data().assignedTo??''),createdAt:String(d.data().createdAt?.toDate?.()?.toLocaleDateString('en-IN')??''),estimatedValue:Number(d.data().estimatedValue??0)})).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
      } catch { if(current())linkedLeads=[]; }
    }
    if(current())purchaseHistoryLoading=false;
  }
  function applyDirectory(rows:Customer[]){
    customers=rows;
    if(selectedId&&!customers.some(c=>c.id===selectedId&&segmentOf(c)===activeSegment)){
      selectedId='';mobileDetail=false;purchaseLoadGeneration++;purchases=[];linkedLeads=[];purchaseHistoryLoading=false;
    }
    // Even on desktop the first row is not a user selection; never load
    // a customer's financial/CRM history until they open that profile.
  }
  function clearDirectoryRead(){
    directoryGeneration++;purchaseLoadGeneration++;customers=[];purchases=[];linkedLeads=[];selectedId='';mobileDetail=false;checkedAt=0;refreshing=false;authorized=false;purchaseHistoryLoading=false;
    crmAccess=false;canImportPrevious=false;canViewActualPrices=false;canManageStoreAccess=false;canReconcileChannels=false;
    clearCustomerDetailMessages();showForm=false;editingId='';masterBefore=null;moreOpen=false;searchText='';activeSegment='store';customerPage=1;purchasePage=1;form=emptyForm();notice='';
  }
  async function load(force=false) {
    const uid=auth?.currentUser?.uid,session=readStaffSession?.()??null,generation=++directoryGeneration;
    const current=()=>generation===directoryGeneration&&auth?.currentUser?.uid===uid&&(!readStaffSession||sameCustomerActor(session,readStaffSession()));
    error='';
    if(!db||!uid||readStaffSession&&!session){clearDirectoryRead();loading=false;authorized=false;error='Sign in online with an active WELLWITH OS account assigned to this module.';return;}
    loading=customers.length===0;refreshing=!loading;
    try {
      let role:string;
      if(session)role=session.role;
      else {const profile=await getDoc(doc(db,'users',uid));if(!profile.exists()||profile.data().status!=='active')throw Error('Your assigned role does not have access to this module.');role=String(profile.data().role??'');}
      if(!current())return;
      if(!canAccessModule(role,'customers'))throw Error('Your assigned role does not have access to this module.');
      authorized=true;
      canImportPrevious=['super_admin','owner'].includes(role);
      canViewActualPrices=['super_admin','owner','manager','accounts'].includes(role);
      canManageStoreAccess=['super_admin','owner','manager','cashier'].includes(role);
      crmAccess=canAccessModule(role,'crm');
      canReconcileChannels=['super_admin','owner','manager'].includes(role);
      const cached=session?customerCache.peek<Customer[]>(session,'directory'):null;
      if(cached){applyDirectory(cached.value);checkedAt=cached.checkedAt;loading=false;refreshing=force||shouldQuietlyRefresh(cached.checkedAt);}
      if(cached&&!force&&!refreshing)return;
      const read=async()=>{const snap=await (session?getDocsFromServer(collection(db!,'customers')):getDocs(collection(db!,'customers')));return snap.docs.map(d=>projectCustomerDirectory(d.id,d.data())).sort((a,b)=>a.name.localeCompare(b.name));};
      const result=session?await customerCache.load(session,'directory',read,!!cached||force):{value:await read(),checkedAt:Date.now()};
      if(!current())return;
      applyDirectory(result.value);checkedAt=result.checkedAt;
    } catch(e){
      if(!current())return;
      if(permissionDenied(e)||!checkedAt||Date.now()-checkedAt>=CUSTOMER_CACHE_TTL_MS){customerCache.invalidate();clearDirectoryRead();loading=false;}
      error=e instanceof Error?e.message:'Unable to load customers.';
    } finally{if(current()){loading=false;refreshing=false;}}
  }
  function invalidateAndReload(){customerCache.invalidate();return load(true);}
  async function syncHistoricalSalesCustomers() {
    if (!db || !auth?.currentUser || !authorized || syncingSales || pendingMaster || masterRecoveryBlocked || saving) return;
    customerCache.invalidate();syncingSales = true; error = ''; notice = '';
    try {
      const [salesSnap, customerSnap] = await Promise.all([
        getDocs(collection(db, 'sales')),
        getDocs(collection(db, 'customers'))
      ]);
      // Invoice-transfer history is restricted to management roles by Firestore rules.
      const transferHistorySnap = canReconcileChannels ? await getDocs(collection(db, 'salesEditHistory')) : null;
      const existingByMobile = new Map<string, string>();
      for (const d of customerSnap.docs) {
        const v = d.data();
        const mobile = normalizedMobile(String(v.mobileNormalized ?? v.mobile ?? ''));
        if (mobile.length === 10 && !existingByMobile.has(mobile)) existingByMobile.set(mobile, d.id);
      }
      const candidates = new Map<string, Record<string, unknown>>();
      for (const sale of salesSnap.docs) {
        const v = sale.data();
        const mobile = normalizedMobile(String(v.customerMobile ?? ''));
        const name = String(v.customerName ?? '').trim();
        if (mobile.length !== 10 || !name || existingByMobile.has(mobile)) continue;
        const channel = String(v.channel ?? 'store');
        candidates.set(mobile, {
          name, mobile: String(v.customerMobile ?? mobile), mobileNormalized: mobile,
          type: channel === 'b2b' ? 'b2b' : channel === 'online' ? 'online' : 'retail',
          email: '', gstin: String(v.customerGstin ?? ''), billingAddress: String(v.customerAddress ?? ''),
          shippingAddress: String(v.shippingAddress ?? ''), city: String(v.shippingCity ?? ''),
          state: String(v.shippingState ?? v.customerState ?? ''), stateCode: String(v.customerStateCode ?? ''),
          pincode: String(v.shippingPincode ?? ''), postOffice: String(v.shippingPostOffice ?? ''),
          notes: 'Imported from historical sales.', status: 'active', source: 'historical_sale_sync', acquisitionChannel: channel,
          lastPurchaseChannel: channel, lastInvoiceNo: String(v.invoiceNo ?? sale.id),
          totalOrders: 1, createdAt: serverTimestamp(), createdBy: auth.currentUser.uid,
          updatedAt: serverTimestamp(), updatedBy: auth.currentUser.uid
        });
      }
      // Reconcile latest transaction metadata independently from the CRM segment.
      // A completed invoice transfer explicitly changes the CRM segment, while
      // acquisitionChannel remains the immutable original acquisition channel.
      let reconciled = 0;
      let transferredSegments = 0;
      let ambiguousTransferMatches = 0;
      let unmatchedTransferAudits = 0;
      if (canReconcileChannels) {
        const latestByCustomer = new Map<string, { data: Record<string, any>; sortKey: number }>();
        for (const sale of salesSnap.docs) {
          const v = sale.data();
          if (String(v.status ?? '').toLowerCase() !== 'completed') continue;
          const channel = String(v.channel ?? '').toLowerCase();
          if (!['store','online','b2b','exhibition'].includes(channel)) continue;
          const mobile = normalizedMobile(String(v.customerMobile ?? ''));
          const keys = [
            String(v.customerId ?? '').trim(),
            mobile.length === 10 ? 'mobile_' + mobile : ''
          ].filter(Boolean);
          if (!keys.length) continue;
          const createdMs = typeof v.createdAt?.toMillis === 'function' ? v.createdAt.toMillis() : 0;
          const sortKey = createdMs || (Date.parse(String(v.saleDate ?? '')) || 0);
          for (const key of keys) {
            const prior = latestByCustomer.get(key);
            if (!prior || sortKey >= prior.sortKey) latestByCustomer.set(key, { data: v, sortKey });
          }
        }
        for (const customerDoc of customerSnap.docs) {
          const customer = customerDoc.data();
          const mobile = normalizedMobile(String(customer.mobileNormalized ?? customer.mobile ?? ''));
          const latest = latestByCustomer.get(customerDoc.id) || (mobile.length === 10 ? latestByCustomer.get('mobile_' + mobile) : undefined);
          if (!latest) continue;
          const sale = latest.data;
          const channel = String(sale.channel ?? '').toLowerCase();
          const invoiceNo = String(sale.invoiceNo ?? '');
          if (String(customer.lastPurchaseChannel ?? '').toLowerCase() === channel && String(customer.lastInvoiceNo ?? '') === invoiceNo) continue;
          await updateDoc(doc(db, 'customers', customerDoc.id), {
            lastPurchaseChannel: channel,
            lastInvoiceNo: invoiceNo,
            ...(sale.createdAt ? { lastPurchaseAt: sale.createdAt } : {}),
            updatedAt: serverTimestamp(),
            updatedBy: auth.currentUser.uid
          });
          reconciled += 1;
        }

        // Repair existing customer segments from the append-only invoice-transfer
        // audit, not by guessing from the customer's latest sale. This makes the
        // migration idempotent and leaves unrelated customers untouched.
        const customersById = new Map(customerSnap.docs.map(d => [d.id, d]));
        const customersByMobile = new Map<string, (typeof customerSnap.docs)[number][]>();
        for (const d of customerSnap.docs) {
          const v = d.data();
          const mobile = normalizedMobile(String(v.mobileNormalized ?? v.mobile ?? ''));
          if (mobile.length !== 10) continue;
          const matches = customersByMobile.get(mobile) ?? [];
          matches.push(d);
          customersByMobile.set(mobile, matches);
        }
        const salesById = new Map(salesSnap.docs.map(d => [d.id, d.data()]));
        const transferredCustomerIds = new Set<string>();
        for (const historyDoc of transferHistorySnap?.docs ?? []) {
          const h = historyDoc.data();
          if (String(h.transferType ?? '') !== 'store_to_exhibition') continue;
          const saleId = String(h.saleId ?? '');
          const sale = salesById.get(saleId);
          const customerId = String(h.after?.customerId ?? h.before?.customerId ?? sale?.customerId ?? '').trim();
          const direct = customerId ? customersById.get(customerId) : undefined;
          const mobile = normalizedMobile(String(sale?.customerMobile ?? ''));
          const directMobile = direct ? normalizedMobile(String(direct.data().mobileNormalized ?? direct.data().mobile ?? '')) : '';
          const directMatchesSale = Boolean(direct) && (mobile.length !== 10 || directMobile.length !== 10 || directMobile === mobile);
          const mobileMatches = mobile.length === 10 ? (customersByMobile.get(mobile) ?? []) : [];
          if (!directMatchesSale && mobileMatches.length > 1) ambiguousTransferMatches += 1;
          const matched = directMatchesSale ? direct : (mobileMatches.length === 1 ? mobileMatches[0] : (mobile.length !== 10 ? direct : undefined));
          if (matched) transferredCustomerIds.add(matched.id);
          else unmatchedTransferAudits += 1;
        }
        for (const customerId of transferredCustomerIds) {
          const customerDoc = customersById.get(customerId);
          if (!customerDoc || String(customerDoc.data().crmSegmentChannel ?? '').toLowerCase() === 'exhibition') continue;
          await updateDoc(doc(db, 'customers', customerId), {
            crmSegmentChannel: 'exhibition',
            updatedAt: serverTimestamp(),
            updatedBy: auth.currentUser.uid
          });
          transferredSegments += 1;
        }
      }
      let created = 0;
      for (const [mobile, data] of candidates) {
        const ref = doc(db, 'customers', `mobile_${mobile}`);
        const current = await getDoc(ref);
        if (!current.exists()) { await setDoc(ref, data); created += 1; }
      }
      notice = `Historical sales sync complete. ${created} customer record(s) added; ${reconciled} latest-sale record(s) reconciled; ${transferredSegments} customer CRM segment(s) corrected from exhibition-transfer history; ${ambiguousTransferMatches} ambiguous and ${unmatchedTransferAudits} unmatched transfer audit(s) require manual review. Original acquisition channels were preserved.`;
      await invalidateAndReload();
    } catch (e) {
      customerCache.invalidate();error = e instanceof Error ? e.message : 'Unable to sync historical sales customers.';
    } finally { syncingSales = false; }
  }

  async function saveCustomer() {
    if(pendingMaster||masterRecoveryBlocked||saving||loading||syncingSales)return;
    error='';notice='';
    if(!db||!auth?.currentUser||!authorized){error='An active WELLWITH OS profile with access to this module is required.';return;}
    const name=form.name.trim(); const mobile=normalizedMobile(form.mobile);
    if(!name){error='Enter the customer name.';return;}
    if(mobile.length!==10){error='Enter a valid 10-digit Indian mobile number.';return;}
    if(form.email.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())){error='Enter a valid email address.';return;}
    const gstin=form.gstin.trim().toUpperCase();
    if(gstin&&!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)){error='GSTIN should contain 15 valid-format characters.';return;}
    if(gstin&&form.stateCode.trim()&&gstin.slice(0,2)!==form.stateCode.trim()){error='GSTIN state code does not match the entered state code.';return;}
    const existing=customers.find(c=>c.id===editingId),clean={...$state.snapshot(form),name,mobile:form.mobile.trim(),gstin};
    if(!editingId){await startMaster({action:'create',requestId:crypto.randomUUID(),profile:clean});return;}
    if(existing?.status==='active'&&normalizedMobile(existing.mobileNormalized||existing.mobile)===mobile&&normalizedMobile(existing.mobile)===mobile){if(!masterBefore){error='Refresh and review the customer profile.';return;}await startMaster({action:'edit',requestId:crypto.randomUUID(),customerId:editingId,before:$state.snapshot(masterBefore),profile:clean});return;}
    // Existing exceptional mobile-identity and inactive-profile corrections remain unchanged; never a callable retry fallback.
    customerCache.invalidate();saving=true;
    try {
      // The in-memory directory is already loaded for this screen. Check it first
      // so legacy records with formatted mobile values are also detected.
      const localDuplicate=customers.find(c=>c.id!==editingId && normalizedMobile(c.mobileNormalized || c.mobile)===mobile);
      if(localDuplicate) throw new Error(`This mobile number already belongs to ${localDuplicate.name} (${localDuplicate.mobile}). Open that customer instead of creating a duplicate.`);
      const dup=await getDocs(query(collection(db,'customers'),where('mobileNormalized','==',mobile),limit(3)));
      const duplicate=dup.docs.find(d=>d.id!==editingId);
      if(duplicate) throw new Error('This mobile number already belongs to another customer. Select that customer instead of creating a duplicate.');
      const currentUid=auth.currentUser.uid;
      const payload={...form,name,mobile:form.mobile.trim(),mobileNormalized:mobile,gstin,status:'active',updatedAt:serverTimestamp(),updatedBy:currentUid};
      const canonicalRef=doc(db,'customers',`mobile_${mobile}`);
      if(editingId){
        const existingRef=doc(db,'customers',editingId);
        await runTransaction(db,async tx=>{
          const existingSnap=await tx.get(existingRef);
          if(!existingSnap.exists()) throw new Error('This customer record no longer exists. Refresh the directory and try again.');
          if(editingId!==canonicalRef.id){
            const canonicalSnap=await tx.get(canonicalRef);
            if(canonicalSnap.exists()) throw new Error('A customer record already exists for this mobile number. Select that record instead.');
          }
          tx.update(existingRef,payload);
        });
        selectedId=editingId;notice='Customer details updated.';
      }
      showForm=false;await invalidateAndReload();
    }catch(e){customerCache.invalidate();error=e instanceof Error?e.message:'Unable to save customer.';}finally{saving=false;}
  }

  async function manageStorePin(action: 'issuePin' | 'resetPin' | 'disable') {
    if (!selected || !functions || !canManageStoreAccess || storePinBusy || pendingMaster || masterRecoveryBlocked) return;
    const customerId=selected.id,uid=auth?.currentUser?.uid;
    customerCache.invalidate();storePinBusy = true; storePinMessage = ''; issuedTemporaryPin = ''; error = '';
    try {
      const call = httpsCallable(functions, 'manageCustomerStoreAccess');
      const result = await call({ action, customerId });
      if(auth?.currentUser?.uid===uid)customerCache.invalidate();
      if(auth?.currentUser?.uid!==uid||selectedId!==customerId)return;
      const data = result.data as { action: string; temporaryPin?: string };
      if (data.temporaryPin) {
        issuedTemporaryPin = data.temporaryPin;
        storePinMessage = action === 'issuePin' ? 'Customer store access created. Share this temporary PIN privately.' : 'PIN reset. Share the new temporary PIN privately.';
      } else {
        storePinMessage = 'Customer store access disabled.';
      }
    } catch (e) {
      if(auth?.currentUser?.uid===uid){customerCache.invalidate();if(selectedId===customerId)storePinMessage = e instanceof Error ? e.message : 'Unable to update customer store access.';}
    } finally { storePinBusy = false; }
  }


  async function updateOnlineStoreMobile() {
    if (!selected || !functions || !canManageStoreAccess || updatingOnlineMobile || pendingMaster || masterRecoveryBlocked) return;
    const mobile = normalizedMobile(onlineStoreMobile);
    if (mobile.length !== 10) { onlineMobileMessage = 'Enter a valid 10-digit Indian mobile number.'; return; }
    if (mobile === normalizedMobile(selected.mobile) && !updateHistoricalInvoices) {
      onlineMobileMessage = 'This matches the CRM number. No change was made.';
      return;
    }
    const customerId=selected.id,uid=auth?.currentUser?.uid;
    customerCache.invalidate();updatingOnlineMobile = true; onlineMobileMessage = ''; storePinMessage = ''; error = '';
    try {
      const call = httpsCallable(functions, 'updateCustomerStoreMobile');
      const result = await call({ customerId, mobile, updateInvoices: updateHistoricalInvoices });
      if(auth?.currentUser?.uid===uid)customerCache.invalidate();
      if(auth?.currentUser?.uid!==uid||selectedId!==customerId)return;
      const data = result.data as { updated?: boolean; updatedInvoices?: number; mobile?: string };
      onlineMobileMessage = 'Online Store login mobile updated to ' + (data.mobile ?? mobile) + '. ' +
        (updateHistoricalInvoices ? (data.updatedInvoices ?? 0) + ' linked invoice(s) corrected.' : 'Existing invoices were left unchanged.');
      showOnlineMobileEditor = false;
    } catch (e) {
      if(auth?.currentUser?.uid===uid){customerCache.invalidate();if(selectedId===customerId)onlineMobileMessage = e instanceof Error ? e.message : 'Unable to update the Online Store mobile number.';}
    } finally { updatingOnlineMobile = false; }
  }

  function clearCustomerDetailMessages(){issuedTemporaryPin='';storePinMessage='';showOnlineMobileEditor=false;onlineStoreMobile='';onlineMobileMessage='';updateHistoricalInvoices=false;}
  async function selectCustomer(id:string){if(switchingBlocked)return;clearCustomerDetailMessages();selectedId=id;mobileDetail=true;const c=customers.find(x=>x.id===id);if(c)await loadPurchases(c);else{purchaseLoadGeneration++;purchases=[];linkedLeads=[];purchaseHistoryLoading=false;}}
  async function selectSegment(segment: CustomerSegment) {
    if(switchingBlocked)return;clearCustomerDetailMessages();mobileDetail=false;customerPage=1;purchasePage=1;
    activeSegment = segment; searchText = '';
    selectedId='';purchaseLoadGeneration++;purchases=[];linkedLeads=[];purchaseHistoryLoading=false;
  }
  if(untrack(()=>!!readStaffSession)){
    $effect(()=>{
      const session=readStaffSession?.()??null;
      untrack(()=>{
        if(sameCustomerActor(actorSession,session))return;
        actorSession=session;clearDirectoryRead();pendingMaster=null;masterRecoveryBlocked=false;masterBefore=null;showForm=false;editingId='';
        if(session){restoreMaster(session.uid);void load();}else{loading=false;error='Sign in online to view customers.';}
      });
    });
  }else if(auth)observeComponentAuth(auth,()=>{const uid=auth?.currentUser?.uid;clearDirectoryRead();if(uid)restoreMaster(uid);else{pendingMaster=null;masterRecoveryBlocked=false;masterBefore=null;showForm=false;editingId='';}void load();});else{loading=false;error='Firebase Authentication is not configured.';}
  onMount(()=>{const refreshOnFocus=()=>{if(!document.hidden&&!loading&&!refreshing&&!switchingBlocked&&!showForm&&checkedAt&&Date.now()-checkedAt>=CUSTOMER_CACHE_TTL_MS)void load(true);};window.addEventListener('focus',refreshOnFocus);document.addEventListener('visibilitychange',refreshOnFocus);return()=>{window.removeEventListener('focus',refreshOnFocus);document.removeEventListener('visibilitychange',refreshOnFocus);};});
  onDestroy(()=>{directoryGeneration++;purchaseLoadGeneration++;});
</script>

<svelte:head><title>Customer Directory · WELLWITH OS</title></svelte:head>
<div class="customer-workspace"><header class="customer-header"><div><h1>Customers</h1><p class="muted">{customers.length} customers {#if checkedAt}· {customerCheckedLabel(checkedAt)}{/if}{#if refreshing} · Updating…{/if}</p></div><div class="heading-actions"><button class="secondary" aria-label="More" title="More customer tools" aria-expanded={moreOpen} onclick={()=>moreOpen=!moreOpen} disabled={!authorized||switchingBlocked}><WorkspaceIcon name="more" size={21}/></button><button class="primary" aria-label="Add customer" title="Add customer" onclick={blankForm} disabled={!authorized||loading||switchingBlocked||masterRecoveryBlocked}><WorkspaceIcon name="plus" size={19}/><span>Add</span></button></div></header>
{#if pendingMaster}<div class="message error">Customer save awaiting confirmation. <button class="primary" onclick={submitMaster} disabled={saving||loading||!authorized}>Retry same customer save</button></div>{/if}
{#if masterRecoveryBlocked}<div class="message error">Recovery storage unavailable. No customer changes can be sent from this tab.</div>{/if}
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading customer records…</div>{:else if !authorized}<div class="panel empty">Customer access is unavailable. Check your account and Firestore permissions.</div>{:else}
<div class="directory-more panel" hidden={!moreOpen}><button class="secondary" onclick={()=>load(true)} disabled={loading||refreshing||switchingBlocked}>↻ Refresh</button><button class="secondary" onclick={syncHistoricalSalesCustomers} disabled={switchingBlocked||loading||!authorized||masterRecoveryBlocked}>{syncingSales?'Syncing…':'↻ Sync past sales'}</button>{#if canImportPrevious}<PreviousPurchaseImport refresh={invalidateAndReload}/>{/if}</div>
<div class="master-layout" class:detail-active={mobileDetail&&!!selected}>
 <section class="panel list-panel">
<nav class="segment-tabs" aria-label="Customer acquisition channels">
 <button class:active={activeSegment==='store'} aria-label={'Store Customers '+segmentCounts.store} aria-pressed={activeSegment==='store'} disabled={switchingBlocked} onclick={()=>void selectSegment('store')}><WorkspaceIcon name="storefront" size={16}/><span class="segment-label">Store</span><span class="segment-count">{segmentCounts.store}</span></button>
 <button class:active={activeSegment==='online'} aria-label={'Online Customers '+segmentCounts.online} aria-pressed={activeSegment==='online'} disabled={switchingBlocked} onclick={()=>void selectSegment('online')}><WorkspaceIcon name="orders" size={16}/><span class="segment-label">Online</span><span class="segment-count">{segmentCounts.online}</span></button>
 <button class:active={activeSegment==='b2b'} aria-label={'B2B Customers '+segmentCounts.b2b} aria-pressed={activeSegment==='b2b'} disabled={switchingBlocked} onclick={()=>void selectSegment('b2b')}><WorkspaceIcon name="business" size={16}/><span class="segment-label">B2B</span><span class="segment-count">{segmentCounts.b2b}</span></button>
 <button class:active={activeSegment==='exhibition'} aria-label={'Exhibition Customers '+segmentCounts.exhibition} aria-pressed={activeSegment==='exhibition'} disabled={switchingBlocked} onclick={()=>void selectSegment('exhibition')}><WorkspaceIcon name="exhibition" size={16}/><span class="segment-label">Expo</span><span class="segment-count">{segmentCounts.exhibition}</span></button>
</nav><div class="list-head"><input aria-label="Search Customer Directory" bind:value={searchText} oninput={()=>customerPage=1} placeholder="Search name, mobile, GSTIN…"/><span class="list-caption" aria-live="polite">{filtered.length} matching</span></div>
  {#if filtered.length===0}<div class="empty">{customers.length?'No customers in this section match your search.':'No customers in this section yet.'}</div>{:else}
   <div class="customer-list">{#each visibleCustomers as c (c.id)}<button class="customer-row" class:selected={selectedId===c.id} onclick={()=>selectCustomer(c.id)} disabled={switchingBlocked}><span class="initial">{c.name.slice(0,1).toUpperCase()}</span><span class="customer-copy"><strong>{c.name}</strong><small>{c.mobile} · {segmentOf(c).toUpperCase()}</small></span><span class="row-arrow">›</span></button>{/each}</div><RecordPager page={currentCustomerPage} pageSize={customerPageSize} total={filtered.length} onPage={(next)=>customerPage=next} label="customers"/>
  {/if}
 </section>
 <section class="panel detail-panel" class:empty-profile={!selected}><button type="button" class="customer-back" onclick={()=>mobileDetail=false} disabled={switchingBlocked}>‹ Back to customers</button>
  {#if selected}
   <div class="detail-head"><div><p class="eyebrow">CUSTOMER PROFILE</p><h2>{selected.name}</h2><p class="muted">{selected.mobile} · {segmentOf(selected).toUpperCase()}</p></div><button class="secondary" onclick={()=>editCustomer(selected)} disabled={switchingBlocked||masterRecoveryBlocked}>Edit</button></div>
   <div class="stats inner-stats customer-360-stats"><div class="stat"><span>Completed orders</span><strong>{purchaseHistoryLoading?'…':completedPurchases.length}</strong></div><div class="stat"><span>Lifetime WELLWITH sales</span><strong>{purchaseHistoryLoading?'…':fmt(lifetimeValue)}</strong></div><div class="stat"><span>Average order value</span><strong>{purchaseHistoryLoading?'…':fmt(averageOrderValue)}</strong></div><div class="stat"><span>Last purchase</span><strong>{purchaseHistoryLoading?'…':lastPurchaseDate}</strong></div></div>
   <div class="profile-grid"><div><span>Email</span><b>{selected.email||'—'}</b></div><div><span>GSTIN</span><b>{selected.gstin||'—'}</b></div><div><span>Customer type</span><b>{selected.type.toUpperCase()}</b></div><div><span>Original acquisition channel</span><b>{originalAcquisitionOf(selected).toUpperCase()}</b></div><div><span>Latest transaction channel</span><b>{selected.lastPurchaseChannel ? selected.lastPurchaseChannel.toUpperCase() : 'NO PURCHASE YET'}</b></div><div><span>State</span><b>{selected.state||'—'} {selected.stateCode?`(${selected.stateCode})`:''}</b></div><div class="wide"><span>Billing address</span><b>{[selected.billingAddress,selected.city,selected.state,selected.pincode].filter(Boolean).join(', ')||'—'}</b></div><div class="wide"><span>Delivery address</span><b>{selected.shippingAddress||'Same as billing / not provided'}</b></div><div class="wide"><span>Notes</span><b>{selected.notes||'—'}</b></div></div>
   {#if crmAccess}<div class="history-head"><h3>CRM & Leads history</h3><span>{linkedLeads.length} linked lead{linkedLeads.length===1?'':'s'}</span></div>
   {#if purchaseHistoryLoading}<div class="empty compact">Loading linked records…</div>{:else if linkedLeads.length===0}<div class="empty compact">No linked CRM leads. New enquiries matched by mobile or converted from CRM will appear here.</div>{:else}<div class="table-wrap"><table><thead><tr><th>Lead</th><th>Source</th><th>Stage</th><th>Assigned to</th><th>Follow-up</th></tr></thead><tbody>{#each linkedLeads as lead (lead.id)}<tr><td>{lead.leadNo}</td><td>{lead.source}</td><td>{lead.stage.replaceAll('_',' ')}</td><td>{lead.assignedTo||'—'}</td><td>{lead.followUpDate||'—'}</td></tr>{/each}</tbody></table></div>{/if}{/if}

   {#if canManageStoreAccess}
   <div class="history-head"><h3>Customer reorder store access</h3><span>Mobile number + 4-digit PIN</span></div>
   <div class="store-access">
    <p class="muted">Issue a temporary PIN for this customer, reset a forgotten PIN, or disable store access.</p>
    <div class="store-access-actions">
     <button class="secondary" onclick={()=>void manageStorePin('issuePin')} disabled={storePinBusy}>{storePinBusy?'Please wait…':'Issue PIN'}</button>
     <button class="secondary" onclick={()=>void manageStorePin('resetPin')} disabled={storePinBusy}>Reset PIN</button>
     <button class="secondary" onclick={()=>void manageStorePin('disable')} disabled={storePinBusy}>Disable access</button>
    </div>
    {#if storePinMessage}<div class="message success">{storePinMessage}</div>{/if}
    {#if issuedTemporaryPin}<div class="temporary-pin"><span>Temporary PIN — show only to the customer</span><strong>{issuedTemporaryPin}</strong></div>{/if}
    <div class="online-mobile-tools">
     <button class="secondary" onclick={()=>{onlineStoreMobile=selected.mobile;updateHistoricalInvoices=false;showOnlineMobileEditor=!showOnlineMobileEditor;onlineMobileMessage='';}} disabled={updatingOnlineMobile}>Change Online Store mobile</button>
     {#if showOnlineMobileEditor}
      <div class="online-mobile-editor">
       <label>New Online Store login mobile<input bind:value={onlineStoreMobile} inputmode="tel" maxlength="14" placeholder="10-digit mobile number"/></label>
       <label class="invoice-correction"><input type="checkbox" bind:checked={updateHistoricalInvoices}/> Also correct the mobile number on all existing invoices linked to this customer</label>
       <p class="muted">The CRM mobile number stays unchanged. Invoice correction changes only the customer mobile field and writes an audit entry; invoice totals, GST, payments and stock are not changed.</p>
       <div class="store-access-actions"><button class="secondary" onclick={()=>showOnlineMobileEditor=false}>Cancel</button><button class="primary" onclick={()=>void updateOnlineStoreMobile()} disabled={updatingOnlineMobile}>{updatingOnlineMobile?'Updating…':'Save mobile correction'}</button></div>
      </div>
     {/if}
     {#if onlineMobileMessage}<div class="message success">{onlineMobileMessage}</div>{/if}
    </div>
   </div>
   {/if}

   {#key selected.id}{#if canViewActualPrices}<LastActualSellingPrices customerId={selected.id}/>{/if}<PreviousPurchaseHistory customerId={selected.id}/>{/key}
   <div class="history-head"><h3>Purchase history</h3><span>{purchases.length} records</span></div>
   {#if purchaseHistoryLoading}<div class="empty compact">Loading purchase history…</div>{:else if purchases.length===0}<div class="empty compact">No linked sales found. New POS sales selected against this customer will appear here.</div>{:else}<RecordPager page={currentPurchasePage} pageSize={purchasePageSize} total={purchases.length} onPage={(next)=>purchasePage=next} label="sales records"/><div class="table-wrap purchase-history-table"><table><thead><tr><th>Invoice</th><th>Date</th><th>Channel</th><th>Payment</th><th>Status</th><th class="right">Total</th></tr></thead><tbody>{#each visiblePurchases as p (p.id)}<tr><td data-label="Invoice">{p.invoiceNo}</td><td data-label="Date">{p.saleDate||'—'}</td><td data-label="Channel">{p.channel.toUpperCase()}</td><td data-label="Payment">{p.paymentMode}</td><td data-label="Status">{p.status}</td><td class="right" data-label="Total">{fmt(p.total)}</td></tr>{/each}</tbody></table></div><RecordPager page={currentPurchasePage} pageSize={purchasePageSize} total={purchases.length} onPage={(next)=>purchasePage=next} label="sales records"/>{/if}
  {:else}<div class="empty">Select a customer to view their profile and purchase history.</div>{/if}
 </section>
</div>
{/if}
</div>
{#if showForm}
 <div class="modal-backdrop" role="presentation">
  <dialog class="form-modal" open aria-label="Customer details">
   <div class="form-head"><div><p class="eyebrow">CUSTOMER MASTER</p><h2>{editingId?'Edit customer':'Add customer'}</h2></div><button class="close" onclick={()=>showForm=false}>×</button></div>
   <div class="form-grid">
    <label class="wide">Customer name *<input bind:value={form.name} placeholder="Full name / business name"/></label>
    <label>Mobile number *<input bind:value={form.mobile} placeholder="10-digit mobile" inputmode="tel"/></label>
    <label>Customer type<select bind:value={form.type}><option value="retail">Retail</option><option value="b2b">B2B</option><option value="online">Online / D2C</option></select></label>
    <label>Email<input bind:value={form.email} placeholder="Optional"/></label>
    <label>GSTIN<input bind:value={form.gstin} maxlength="15" placeholder="Optional GSTIN"/></label>
    <label class="wide">Billing address<textarea bind:value={form.billingAddress} placeholder="Door / street / area"></textarea></label>
    <label>City<input bind:value={form.city} placeholder="City"/></label>
    <label>PIN code<input bind:value={form.pincode} inputmode="numeric" maxlength="6" placeholder="PIN code"/></label>
    <label>State<input bind:value={form.state}/></label>
    <label>State code<input bind:value={form.stateCode} maxlength="2"/></label>
    <label class="wide">Delivery address<textarea bind:value={form.shippingAddress} placeholder="Leave blank if same as billing address"></textarea></label>
    <label class="wide">Notes<textarea bind:value={form.notes} placeholder="Optional internal notes"></textarea></label>
   </div>
   <div class="form-actions"><button class="secondary" onclick={()=>showForm=false}>Cancel</button><button class="primary" onclick={saveCustomer} disabled={saving||!!pendingMaster||masterRecoveryBlocked}>{saving?'Saving…':'Save customer'}</button></div>
  </dialog>
 </div>
{/if}

<style>
 .primary,.secondary{border:1px solid #315d45;border-radius:8px;padding:10px 14px;font-size:11px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:#fff}.secondary{background:#fff;color:#315d45}.primary:disabled{opacity:.5}.message{padding:11px 13px;border-radius:8px;font-size:12px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:14px}.segment-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0 0 14px}.segment-tabs button{display:flex;justify-content:space-between;align-items:center;gap:6px;border:1px solid #e4eae3;border-radius:8px;background:#fff;padding:11px 12px;color:#56645a;font-size:11px;font-weight:700}.segment-tabs button.active{background:#edf4ed;border-color:#a9c2ae;color:#244b34}.segment-tabs span{background:#dfeadf;border-radius:20px;padding:3px 7px;font-size:10px}.stat{background:#fff;border:1px solid #e7ece7;border-radius:9px;padding:12px 14px}.stat span{display:block;color:#7d897f;font-size:10px}.stat strong{display:block;margin-top:5px;color:#26382d;font-size:19px}.master-layout{display:grid;grid-template-columns:minmax(260px,.78fr) minmax(0,1.5fr);gap:14px}.panel{background:#fff;border:1px solid #e6ebe6;border-radius:11px;padding:15px;min-width:0}.list-head,.detail-head,.history-head,.form-head{display:flex;justify-content:space-between;align-items:center;gap:12px}.list-head h2,.detail-head h2,.form-head h2{font-size:15px;margin:0}.list-head input{width:60%;min-width:0;border:1px solid #dfe6df;border-radius:7px;padding:9px;font:inherit;font-size:11px}.customer-list{margin-top:10px;max-height:650px;overflow:auto}.customer-row{width:100%;display:flex;align-items:center;gap:10px;padding:11px 7px;border:0;border-top:1px solid #eef1ed;background:#fff;text-align:left;cursor:pointer}.customer-row.selected{background:#f0f5f0}.initial{width:34px;height:34px;flex:0 0 34px;border-radius:50%;display:grid;place-items:center;background:#e8f0e8;color:#315d45;font-weight:800}.customer-copy{flex:1;min-width:0}.customer-copy strong,.customer-copy small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.customer-copy strong{font-size:12px;color:#27372d}.customer-copy small{font-size:10px;color:#879289;margin-top:4px}.row-arrow{color:#879289}.detail-head{align-items:flex-start}.detail-head .muted{font-size:11px;margin:5px 0 0}.inner-stats{grid-template-columns:repeat(4,minmax(0,1fr));margin:16px 0}.customer-360-stats .stat strong{font-size:14px;overflow-wrap:anywhere}.inner-stats .stat strong{font-size:17px}.profile-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px;padding:14px 0;border-top:1px solid #edf0ec}.profile-grid div{min-width:0;display:grid;gap:5px}.profile-grid span{font-size:10px;color:#839087}.profile-grid b{font-size:11px;font-weight:600;overflow-wrap:anywhere;color:#2e3c32}.profile-grid .wide{grid-column:1/-1}.history-head{margin-top:10px;border-bottom:1px solid #edf0ec;padding-bottom:9px}.history-head h3{font-size:12px;margin:0}.history-head span{font-size:10px;color:#849087}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;font-size:10px;white-space:nowrap}th{text-align:left;color:#78847b;font-size:9px;font-weight:700;padding:9px 7px;border-bottom:1px solid #edf0ec}td{padding:10px 7px;border-bottom:1px solid #f0f2ef;color:#344238}.right{text-align:right}.empty{padding:35px 12px;text-align:center;color:#879289;font-size:11px}.empty.compact{padding:18px}.modal-backdrop{position:fixed;inset:0;background:#14251c66;z-index:50;display:grid;place-items:center;padding:20px}.form-modal{width:min(720px,100%);max-height:90vh;overflow:auto;background:#fff;border-radius:13px;padding:20px;box-shadow:0 20px 60px #13251b40}.form-head{margin-bottom:16px}.close{border:0;background:#eef2ee;border-radius:7px;width:30px;height:30px;font-size:20px;color:#345440;cursor:pointer}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.form-grid label{display:grid;gap:5px;font-size:10px;color:#69766d}.form-grid .wide{grid-column:1/-1}.form-grid input,.form-grid textarea,.form-grid select{width:100%;box-sizing:border-box;border:1px solid #dfe6df;border-radius:7px;padding:10px;font:inherit;font-size:11px;color:#27372d;background:white}.form-grid textarea{min-height:57px;resize:vertical}.form-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.eyebrow{font-size:9px;letter-spacing:1px;color:#7a8a7e;font-weight:800;margin:0 0 5px}.muted{color:#879289;font-size:11px}.list-panel{align-self:start}@media(max-width:900px){.master-layout{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.inner-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.segment-tabs{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.form-grid{grid-template-columns:1fr}.form-grid .wide{grid-column:auto}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.list-head{align-items:flex-start;flex-direction:column}.list-head input{width:100%}}

/* v6.2.0 mobile customer master ergonomics */
@media(max-width:650px){
  .stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .segment-tabs{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .segment-tabs button{min-height:44px;padding:10px;font-size:11px}
  .master-layout{grid-template-columns:minmax(0,1fr);gap:10px}
  .list-head{align-items:stretch;flex-direction:column}
  .list-head input{width:100%;min-height:44px;box-sizing:border-box;font-size:14px}
  .customer-list{max-height:300px}
  .customer-row{min-height:58px;padding:11px 8px}
  .detail-head{flex-direction:column;align-items:stretch}
  .inner-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
  .profile-grid{grid-template-columns:1fr;gap:11px}
  .profile-grid .wide{grid-column:auto}
  .table-wrap{max-width:100%;overflow-x:auto;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch}
  .table-wrap table{min-width:620px}
  .modal-backdrop{padding:0;align-items:end}
  .form-modal{width:100%;max-height:92dvh;border-radius:18px 18px 0 0;padding:16px;box-sizing:border-box}
  .form-grid{grid-template-columns:1fr}
  .form-grid label input,.form-grid label select,.form-grid label textarea{min-height:44px;font-size:14px}
  .primary,.secondary{min-height:44px}
}



/* v6.6.5 — compact mobile customer master */
@media(max-width:650px){
  .panel{padding:10px;margin-bottom:9px;border-radius:9px}
  .stats{gap:6px;margin-bottom:9px}
  .stat{padding:8px 9px;border-radius:8px}
  .stat span{font-size:9px}
  .stat strong{font-size:16px;margin-top:3px}
  .segment-tabs{gap:5px;margin-bottom:9px}
  .segment-tabs button{min-height:38px;padding:7px 8px;font-size:10px}
  .segment-tabs span{font-size:9px;padding:2px 6px}
  .master-layout{gap:8px}
  .list-head,.detail-head,.history-head{gap:7px}
  .list-head h2,.detail-head h2{font-size:13px}
  .list-head input{min-height:40px;padding:8px;font-size:12px}
  .customer-list{max-height:240px;margin-top:6px}
  .customer-row{min-height:48px;padding:8px 5px;gap:8px}
  .initial{width:29px;height:29px;flex-basis:29px;font-size:11px}
  .customer-copy strong{font-size:11px}
  .customer-copy small{font-size:9px;margin-top:2px}
  .inner-stats{gap:6px;margin:9px 0}
  .inner-stats .stat{padding:8px}
  .inner-stats .stat strong,.customer-360-stats .stat strong{font-size:12px}
  .profile-grid{gap:8px;padding:9px 0}
  .profile-grid span{font-size:9px}
  .profile-grid b{font-size:10px}
  .history-head{margin-top:7px;padding-bottom:7px}
  .table-wrap{max-width:100%;overflow-x:auto;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch}
  .table-wrap table{min-width:580px}
  .table-wrap th,.table-wrap td{padding:8px 6px}
  .form-modal{padding:12px}
  .form-head{margin-bottom:9px}
  .form-grid{gap:8px}
  .form-grid input,.form-grid textarea,.form-grid select{min-height:40px;padding:8px;font-size:12px}
  .form-actions{margin-top:10px;gap:6px}
  .form-actions button{min-height:40px}
}
@media(max-width:380px){
  .segment-tabs{grid-template-columns:repeat(2,minmax(0,1fr))}
  .profile-grid{grid-template-columns:1fr}
}
/* v6.6.6 — compact Customer CRM controls on mobile.
   Keep these selectors page-specific so POS and other modules are unaffected. */
@media(max-width:650px){
  .page-heading .heading-actions{
    display:flex;
    flex-wrap:nowrap;
    align-items:center;
    gap:7px;
    width:100%;
  }
  .page-heading .heading-actions .primary,
  .page-heading .heading-actions .secondary{
    min-height:38px;
    height:38px;
    padding:7px 10px;
    font-size:10px;
    line-height:1.15;
    border-radius:8px;
    white-space:nowrap;
    flex:1 1 0;
  }
  .page-heading .heading-actions .primary{min-width:0}
  .page-heading .heading-actions .secondary{min-width:0}
  .detail-head > .secondary{
    min-height:36px;
    height:36px;
    padding:6px 14px;
    font-size:11px;
    align-self:flex-start;
  }
  .segment-tabs button{
    min-height:36px;
    padding:6px 8px;
    font-size:10px;
    line-height:1.2;
  }
  .panel .primary,.panel .secondary,
  .form-actions .primary,.form-actions .secondary{
    min-height:36px;
    height:36px;
    padding:6px 12px;
    font-size:11px;
  }
}

/* v6.6.7 — tighter mobile CRM layout; selectors match the rendered CustomerMaster markup */
@media(max-width:650px){
  .page-heading{gap:8px;margin-bottom:10px}
  .page-heading h1{font-size:24px;line-height:1.1;margin:3px 0 5px}
  .page-heading .muted{font-size:11px;line-height:1.35;margin:0 0 8px}
  .page-heading .heading-actions{display:flex;flex-wrap:nowrap;gap:6px;width:100%;margin-top:5px}
  .page-heading .heading-actions button{
    flex:1 1 0;min-width:0;min-height:32px;height:32px;
    padding:5px 7px;font-size:10px;line-height:1.1;border-radius:7px;
    white-space:nowrap
  }
  .stats{gap:5px;margin:0 0 7px}
  .stat{padding:6px 8px;border-radius:7px}
  .stat span{font-size:9px;line-height:1.15}
  .stat strong{font-size:15px;margin-top:2px;line-height:1.15}
  .segment-tabs{gap:5px;margin:0 0 7px}
  .segment-tabs button{min-height:32px;height:32px;padding:4px 7px;gap:4px;font-size:9px;line-height:1.1;border-radius:7px}
  .segment-tabs span{font-size:8px;padding:2px 5px}
  .master-layout{gap:6px}
  .panel{padding:8px;margin-bottom:6px;border-radius:8px}
  .list-head{gap:5px}
  .list-head h2,.detail-head h2{font-size:12px}
  .list-head input{min-height:34px;padding:6px 8px;font-size:11px}
  .empty{padding:14px 8px;font-size:10px;line-height:1.3}
  .empty.compact{padding:10px 7px}
  .customer-list{margin-top:4px;max-height:210px}
  .customer-row{min-height:40px;padding:5px 4px;gap:6px}
  .initial{width:25px;height:25px;flex-basis:25px;font-size:10px}
  .customer-copy strong{font-size:10px}
  .customer-copy small{font-size:8px;margin-top:1px}
  .detail-head{gap:5px}
  .detail-head .muted{font-size:10px;margin-top:3px}
  .detail-head>.secondary{min-height:30px;height:30px;padding:4px 9px;font-size:10px}
  .inner-stats{gap:5px;margin:6px 0}
  .inner-stats .stat{padding:6px}
  .inner-stats .stat span{font-size:8px}
  .inner-stats .stat strong,.customer-360-stats .stat strong{font-size:11px}
  .profile-grid{gap:6px;padding:7px 0}
  .profile-grid span{font-size:8px}
  .profile-grid b{font-size:9px}
  .history-head{margin-top:6px;padding-bottom:5px}
  .history-head h3{font-size:10px}
  .history-head span{font-size:8px}
  .table-wrap th,.table-wrap td{padding:6px 5px;font-size:8px}
  .detail-panel.empty-profile{display:none}
}

  .online-mobile-tools{padding-top:10px}.online-mobile-editor{display:grid;gap:9px;margin-top:10px;padding:12px;border:1px solid #e3eae3;border-radius:9px;background:#fbfcfa}.online-mobile-editor label{display:grid;gap:6px;font-size:11px;color:#526056}.online-mobile-editor input:not([type=checkbox]){width:100%;box-sizing:border-box;border:1px solid #dfe6df;border-radius:7px;padding:10px;font:inherit;font-size:12px}.online-mobile-editor .invoice-correction{display:flex;align-items:flex-start;gap:8px;line-height:1.4}.online-mobile-editor .invoice-correction input{margin-top:2px}.store-access{padding:12px 0 16px;border-bottom:1px solid #edf0ec}.store-access-actions{display:flex;gap:8px;flex-wrap:wrap;margin:9px 0}.temporary-pin{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;background:#f4f0df;border:1px solid #e5d9a8;border-radius:8px}.temporary-pin span{font-size:11px;color:#64572d}.temporary-pin strong{font-size:24px;letter-spacing:5px;color:#26382d}.store-access .message{margin-top:8px}
.customer-workspace{min-width:0}.customer-header{display:flex;align-items:flex-start;justify-content:space-between;gap:9px;margin-bottom:12px}.customer-header h1{font:800 27px Manrope,sans-serif;letter-spacing:-.04em;margin:0;color:#26392e}.customer-header .muted{margin-top:4px;max-width:440px;color:#617268;font-size:11px;line-height:1.4}.customer-header .heading-actions{display:flex;flex-wrap:wrap;gap:7px;justify-content:flex-end}.customer-header .heading-actions button{min-height:42px;font-size:12px;white-space:nowrap}.stats{gap:8px;margin-bottom:12px}.stat{min-width:0;border-radius:13px;padding:10px}.stat strong{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.segment-tabs{gap:6px;margin-bottom:12px}.segment-tabs button{border-radius:10px;min-height:44px;font-size:12px;padding:9px;white-space:normal;min-width:0}.segment-tabs button:disabled,.customer-row:disabled,.customer-back:disabled{opacity:.5;cursor:not-allowed}.segment-tabs span{font-size:11px;white-space:nowrap}.master-layout{gap:12px;min-width:0}.panel{border-radius:14px;padding:12px;min-width:0}.list-head{flex-direction:column;align-items:stretch;gap:7px}.list-head input{width:100%;min-height:44px;border-radius:10px;font-size:14px}.customer-list{display:grid;gap:6px;max-height:none;overflow:visible;margin-top:0}.customer-row{border:1px solid #e0e9e0;border-radius:11px;padding:9px 8px;min-height:48px}.customer-copy strong{font-size:13px;white-space:normal;line-height:1.3;overflow-wrap:anywhere}.customer-copy small{font-size:11px;color:#617268}.customer-row.selected{border-color:#a9c2ae}.customer-back{display:none}.detail-head{flex-direction:row;align-items:flex-start;gap:8px}.detail-head>div{min-width:0}.detail-head h2{font-size:19px;overflow-wrap:anywhere}.detail-head .secondary{height:auto;min-height:42px;font-size:12px}.inner-stats{gap:8px;margin:11px 0}.inner-stats .stat{padding:9px}.inner-stats .stat strong,.customer-360-stats .stat strong{font-size:14px}.profile-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:12px 0}.profile-grid .wide{grid-column:1/-1}.profile-grid span{font-size:11px;color:#617268}.profile-grid b{font-size:12px}.history-head h3{font-size:14px}.history-head span{font-size:11px}.table-wrap th,.table-wrap td{font-size:11px}.store-access-actions button,.online-mobile-tools button{min-height:42px;font-size:12px;height:auto}.online-mobile-editor .invoice-correction input{width:18px;min-height:18px;height:18px;padding:0;flex:0 0 18px}.customer-workspace .empty{font-size:12px;color:#617268}.form-grid input,.form-grid select{min-height:44px}
@media(max-width:950px){.customer-header h1{font-size:23px}.master-layout{grid-template-columns:minmax(0,1fr)}.master-layout.detail-active .list-panel,.master-layout:not(.detail-active) .detail-panel{display:none}.customer-back{display:inline-flex;align-items:center;border:1px solid #dce7df;background:#edf5ee;color:#315d45;border-radius:9px;padding:8px 11px;font-size:12px;font-weight:700;min-height:42px;margin-bottom:12px}.segment-tabs{grid-template-columns:repeat(2,minmax(0,1fr))}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:650px){.customer-header{flex-wrap:wrap;gap:7px}.customer-header h1{font-size:21px}.customer-header .heading-actions{justify-content:flex-start}.customer-header .heading-actions button{font-size:11px;padding:8px 10px}.stats{gap:6px}.stat{padding:8px}.stat strong{font-size:17px}.segment-tabs button{font-size:11px;padding:8px;min-height:42px;height:auto}.panel{padding:10px;margin-bottom:0}.list-head input,.form-grid input,.form-grid select,.online-mobile-editor input:not([type=checkbox]){font-size:16px}.customer-row{padding:7px;min-height:48px}.initial{width:32px;height:32px;flex-basis:32px}.detail-head h2{font-size:18px}.profile-grid{gap:8px}.history-head h3{font-size:13px}.purchase-history-table{overflow:visible}.purchase-history-table table{display:block;width:100%;min-width:0;max-width:100%;white-space:normal}.purchase-history-table thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}.purchase-history-table tbody{display:grid;gap:7px;width:100%}.purchase-history-table tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;border:1px solid #dfe7df;border-radius:10px;padding:8px;gap:4px;background:#fff}.purchase-history-table td{display:grid;gap:3px;min-width:0;padding:4px;text-align:left;border:0;overflow-wrap:anywhere}.purchase-history-table td[data-label]::before{content:attr(data-label);font-size:10px;color:#617268}}
.directory-more[hidden]{display:none}.directory-more{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:9px;padding:9px}.directory-more :global(.import-box){flex:1 1 100%;margin:0;padding:9px}.customer-header .heading-actions{gap:6px}.list-head input{width:100%;min-height:44px}.list-head{margin-bottom:8px}.segment-tabs{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin:0 0 7px}.segment-tabs button{min-height:39px;padding:6px 8px;font-size:11px;min-width:0}.segment-tabs span{padding:2px 6px;white-space:nowrap}.list-caption{font-size:11px;color:#617268;margin-bottom:5px}.customer-list{margin-top:4px}.customer-workspace .customer-header{margin-bottom:9px}
 @media(max-width:650px){.customer-header h1{font-size:21px}.customer-header .heading-actions{flex-wrap:nowrap}.heading-actions .primary,.heading-actions .secondary{padding:8px 10px;min-height:40px}.list-head input{font-size:16px}.segment-tabs button{min-height:40px}}

.customer-workspace .customer-header{align-items:center;flex-wrap:wrap;gap:4px;margin:0 0 4px}
.customer-header>div:first-child{min-width:0;flex:1 1 8rem}.customer-header h1{font-size:1.2rem;line-height:1.12;overflow-wrap:normal}.customer-header .muted{font-size:.69rem;line-height:1.2;margin:3px 0 0;overflow-wrap:anywhere}
.customer-header .heading-actions{flex:none;gap:4px;flex-wrap:nowrap}.customer-header .heading-actions button{display:inline-flex;align-items:center;justify-content:center;gap:3px;min-width:44px;min-height:44px;padding:4px 7px;border-radius:9px}
.customer-header .heading-actions button :global(svg){flex:none}.customer-header .heading-actions button span{font-size:.7rem;white-space:normal;overflow-wrap:anywhere}
.customer-workspace .list-panel{padding:6px;background:transparent;border:0}
.customer-workspace .segment-tabs{grid-template-columns:repeat(auto-fit,minmax(min(100%,3.8rem),1fr));gap:3px;margin:0 0 5px}
.segment-tabs button{display:grid;grid-template-columns:auto minmax(0,1fr);justify-items:center;align-items:center;align-content:center;gap:1px 3px;min-width:0;min-height:44px;height:auto;padding:3px;border-radius:8px;line-height:1.1;font-size:.65rem}
.segment-tabs button :global(svg){width:15px;height:15px;flex:none}.segment-tabs .segment-label{background:transparent;padding:0;border-radius:0;min-width:0;overflow-wrap:anywhere;text-align:center;white-space:normal;font-size:.65rem}
.segment-tabs .segment-count{grid-column:1/-1;color:#315d45;background:#e7efe8;border-radius:6px;line-height:1.1;font-size:.65rem;font-weight:700;padding:2px 5px;white-space:normal;overflow-wrap:anywhere;max-width:100%}
.customer-workspace .list-head{margin:0 0 3px;gap:4px;display:flex;flex-direction:row;align-items:center}.customer-workspace .list-head input{flex:1;min-width:0;width:auto}.customer-workspace .list-head .list-caption{flex:0 1 auto;max-width:33%;font-size:.67rem;line-height:1.1;overflow-wrap:anywhere;text-align:right;margin:0}.customer-workspace .list-head input{min-height:44px;padding:7px 9px}
.customer-workspace .list-panel :global(.ww2-pager){padding:0;margin:0;gap:3px;font-size:.69rem}
.customer-workspace .list-panel :global(.ww2-pager-range){flex:1;min-width:0}
.customer-workspace .list-panel :global(.ww2-pager-controls){gap:3px}
.customer-workspace .customer-list{margin:0;gap:4px}.customer-workspace .customer-row{min-height:48px}
@media(max-width:360px){.segment-tabs button{grid-template-columns:minmax(0,1fr);gap:2px}.segment-tabs .segment-count{grid-column:1}.segment-tabs button :global(svg){width:14px;height:14px}}

</style>
