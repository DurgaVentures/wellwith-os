<script lang="ts">
  import { onMount } from 'svelte';
  import StaffPortalNav from '../modules/hr/StaffPortalNav.svelte';
  import {isStaffPortalModule,staffPortalSidebarVisible,staffPortalActive,staffPortalSearchAliases} from '../modules/hr/staffPortalNavigation';
  import StaffPunchReminder from '../modules/hr/StaffPunchReminder.svelte';
  import {clearStaffOrderPushBinding,disableStaffOrderPush,reconcileStaffOrderPush,staffOrderPushMatches} from '../modules/customerStore/staffOrderPush';
  import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
  import { doc, onSnapshot, getDocFromServer } from 'firebase/firestore';
  import {verifiedStaffSession,type VerifiedStaffSession} from '../services/firebase/verifiedStaffSession';
  // Keep feature modules out of the initial application bundle. Each module is
  // downloaded only when an authorised user opens it.
  import {isExhibitionModule,preferredExhibitionModule} from '../modules/exhibition/exhibitionWorkspace';
  const moduleLoaders: Partial<Record<ModuleKey, () => Promise<any>>> = {
    dashboard: () => import('../modules/dashboard/Dashboard.svelte'),
    partnersWorkspace: () => import('../modules/partners/PartnersWorkspace.svelte'),
    pos: () => import('../modules/pos/PosHome.svelte'),
    products: () => import('../modules/products/ProductWorkspace.svelte'),
    productCategories: () => import('../modules/products/ProductWorkspace.svelte'),
    inventory: () => import('../modules/inventory/Inventory.svelte'),
    sales: () => import('../modules/sales/SalesRegister.svelte'),
    posAnalytics: () => import('../modules/sales/SalesAnalytics.svelte'),
    exhibitionAnalytics: () => import('../modules/exhibition/ExhibitionWorkspace.svelte'),
    exhibitionPriceGuide: () => import('../modules/exhibition/ExhibitionWorkspace.svelte'),
    exhibition: () => import('../modules/exhibition/ExhibitionWorkspace.svelte'),
    gstInvoice: () => import('../modules/sales/GstInvoice.svelte'),
    customers: () => import('../modules/customers/CustomerMaster.svelte'),
    lists: () => import('../modules/customers/CustomerLists.svelte'),
    customerReorders: () => import('../modules/customerStore/CustomerReorderQueue.svelte'),
    customerSupport: () => import('../modules/customerStore/CustomerSupportAdmin.svelte'),
    whatsapp: () => import('../modules/whatsapp/WhatsAppHub.svelte'),
    whatsappInbox: () => import('../modules/whatsapp/WhatsAppInbox.svelte'),
    appOrders: () => import('../modules/customerStore/AppOrders.svelte'),
    customerStoreMembers: () => import('../modules/customerStore/CustomerStoreMembers.svelte'),
    salesRecommendations: () => import('../modules/marketing/SalesRecommendations.svelte'),
    customerLedger: () => import('../modules/customers/CustomerLedger.svelte'),
    crm: () => import('../modules/crm/CrmLeads.svelte'),
    supplierMaster: () => import('../modules/suppliers/SupplierMaster.svelte'),
    supplierLedger: () => import('../modules/suppliers/SupplierLedger.svelte'),
    purchases: () => import('../modules/purchases/Purchases.svelte'),
    purchaseOrders: () => import('../modules/purchases/PurchaseOrders.svelte'),
    returns: () => import('../modules/returns/PurchaseReturns.svelte'),
    fulfilment: () => import('../modules/fulfilment/Fulfilment.svelte'),
    salesReturns: () => import('../modules/returns/SalesReturns.svelte'),
    expenses: () => import('../modules/expenses/Expenses.svelte'),
    expensesMaster: () => import('../modules/expenses/ExpenseMaster.svelte'),
    books: () => import('../modules/books/Books.svelte'),
    gstReports: () => import('../modules/reports/GstReports.svelte'),
    hr: () => import('../modules/hr/HrPayroll.svelte'),
    wallet: () => import('../modules/hr/StaffWallet.svelte'),
    staffAttendance: () => import('../modules/hr/StaffAttendance.svelte'),
    payslips: () => import('../modules/hr/StaffPayslips.svelte'),
    leaveRequests: () => import('../modules/hr/LeaveManagement.svelte'),
    holidayCalendar: () => import('../modules/hr/HolidayCalendar.svelte'),
    announcements: () => import('../modules/hr/Announcements.svelte'),
    lunchAdmin: () => import('../modules/hr/LunchAdministration.svelte'),
    attendanceCorrections: () => import('../modules/hr/AttendanceCorrections.svelte'),
    attendancePeriodReview: () => import('../modules/hr/AttendancePeriodReview.svelte'),
    shiftSchedules: () => import('../modules/hr/ShiftSchedules.svelte'),
    shiftAttendanceReview: () => import('../modules/hr/ShiftAttendanceReview.svelte'),
    marketing: () => import('../modules/marketing/Marketing.svelte'),
    reports: () => import('../modules/reports/ReportsAnalytics.svelte'),
    settings: () => import('../modules/administration/Settings.svelte'),
    admin: () => import('../modules/administration/SuperAdmin.svelte')
  };
  import { app, auth, db, hasConfig } from '../services/firebase/client';
  import { getMessaging, isSupported, onMessage } from 'firebase/messaging';
  import { canAccessModule, getRoleLabel, type AppRole, type ModuleKey } from '../permissions/rbac';

  type HomeAction = 'menu' | 'dashboard' | 'whatsapp' | 'whatsappInbox' | 'pos' | 'sales' | 'customers' | 'crm' | 'inventory' | 'products' | 'customerLedger' | 'reports' | 'fulfilment' | 'purchases' | 'supplierLedger' | 'hr' | 'books' | 'expenses' | 'appOrders' | 'settings';
  type CrmBillPrefill = { leadId?: string; leadNo?: string; assignedToUid?: string; assignedToName?: string; campaignId?:string; campaignCode?:string; campaignName?:string; customerId: string; name: string; mobile: string; alternateMobile?:string; email?: string; customerType?: 'retail' | 'b2b' | 'online'; source: string; interest?: string; address?:string; city?:string; state?:string; pincode?:string; postOffice?:string; exhibitionId?:string; exhibitionName?:string };
  let active: ModuleKey = $state('dashboard');
  let posPrefill: CrmBillPrefill | null = $state(null);
  let posInvoiceEdit: Record<string, any> | null = $state(null);
  let sessionState = $state<'loading' | 'ready' | 'signed_out' | 'inactive' | 'error' | 'unconfigured'>('loading');
  let currentRole = $state<AppRole | null>(null);
  let verifiedSession = $state.raw<VerifiedStaffSession|null>(null);
  const readVerifiedStaffSession=()=>verifiedSession?.uid===auth?.currentUser?.uid&&navigator.onLine?verifiedSession:null;
  let currentName = $state('');
  let sessionError = $state('');
  let loginEmail = $state('');
  let loginPassword = $state('');
  let loginBusy = $state(false);
  let loginError = $state('');
  let mobileNavOpen = $state(false);
  let sidebarCollapsed = $state(false);
  let expandedMobileGroup = $state('');
  let mobileMenuSearch = $state('');
  let showLegacyDashboard = $state(false);
  let dashboardReturn = $state(false);
  let ActiveComponent: any = $state(null);
  let loadedModuleKey: ModuleKey | null = $state(null);
  let moduleLoadError = $state('');
  let moduleReloadKey = $state(0);
  let moduleMotionPhase = $state(false);
  const moduleMotionReady=$derived(sessionState==='ready'&&!!ActiveComponent&&loadedModuleKey===active&&active!=='pos'&&active!=='whatsapp'&&active!=='whatsappInbox');

  $effect(() => {
    const retryKey = moduleReloadKey;
    void retryKey;
    const key = active;
    const loader = moduleLoaders[key];
    let cancelled = false;
    ActiveComponent = null;
    loadedModuleKey = null;
    moduleLoadError = '';
    if (sessionState !== 'ready' || !loader) return;
    loader().then(({ default: component }) => {
      if (!cancelled) {
        ActiveComponent = component;
        loadedModuleKey = key;
        // Alternate only after a successful module load, even if its import is cached.
        // No timers, forced layout, extra remount or delayed navigation.
        moduleMotionPhase = !moduleMotionPhase;
      }
    }).catch((error: unknown) => {
      if (!cancelled) {
        const message = error instanceof Error ? error.message : 'Unknown loading error';
        moduleLoadError = `Unable to load ${nav.find(item => item.key === key)?.label ?? 'module'}: ${message}`;
      }
    });
    return () => { cancelled = true; };
  });

  const nav: { key: ModuleKey; label: string; group: string }[] = [
    { key: 'dashboard', label: 'Dashboard', group: 'Workspace' },
    { key: 'partnersWorkspace', label: 'Partners Workspace', group: 'Workspace' },
    { key: 'staffAttendance', label: 'Staff Portal', group: 'Workspace' },
    { key: 'pos', label: 'Point of Sale', group: 'Sales & Customers' },
    { key: 'sales', label: 'Sales Register', group: 'Sales & Customers' },
    { key: 'salesReturns', label: 'Sales Returns & Credit Notes', group: 'Sales & Customers' },
    { key: 'customers', label: 'Customer CRM', group: 'Sales & Customers' },
    { key: 'lists', label: 'Lists', group: 'Sales & Customers' },
    { key: 'customerReorders', label: 'Customer Reorder Queue', group: 'Online Store' },
    { key: 'customerSupport', label: 'Customer Support Tickets', group: 'Online Store' },
    { key: 'whatsapp', label: 'WhatsApp', group: 'Communication' },
    // WhatsApp Inbox is a child destination within the WhatsApp module.
    { key: 'appOrders', label: 'App Orders', group: 'Online Store' },
    { key: 'customerStoreMembers', label: 'Online Store Members', group: 'Online Store' },
    { key: 'salesRecommendations', label: 'Offers & Promotions', group: 'Online Store' },
    { key: 'gstInvoice', label: 'GST Invoice & Printer', group: 'Sales & Customers' },
    { key: 'posAnalytics', label: 'Sales Analytics', group: 'Sales & Customers' },
    { key: 'exhibitionAnalytics', label: 'Exhibition Performance', group: 'Sales & Customers' },
    { key: 'exhibitionPriceGuide', label: 'Exhibition Price Guide', group: 'Sales & Customers' },
    { key: 'exhibition', label: 'Exhibition Management', group: 'Sales & Customers' },
    { key: 'customerLedger', label: 'Customer Ledger', group: 'Sales & Customers' },
    { key: 'supplierLedger', label: 'Supplier Ledger', group: 'Finance & People' },
    { key: 'crm', label: 'CRM & Leads', group: 'Sales & Customers' },
    { key: 'products', label: 'Product Master', group: 'Inventory & Supply' },
    { key: 'productCategories', label: 'Product Category Master', group: 'Inventory & Supply' },
    { key: 'inventory', label: 'Inventory', group: 'Inventory & Supply' },
    { key: 'purchaseOrders', label: 'Purchase Orders', group: 'Inventory & Supply' },
    { key: 'purchases', label: 'Purchases & Goods Receipt', group: 'Inventory & Supply' },
    { key: 'supplierMaster', label: 'Supplier Master', group: 'Inventory & Supply' },
    { key: 'returns', label: 'Purchase Returns', group: 'Inventory & Supply' },
    { key: 'fulfilment', label: 'App Orders', group: 'Online Store' },
    { key: 'books', label: 'Books & Accounts', group: 'Finance & People' },
    { key: 'gstReports', label: 'GST Reports', group: 'Finance & People' },
    { key: 'expenses', label: 'Expenses', group: 'Finance & People' },
    { key: 'expensesMaster', label: 'Expenses', group: 'Finance & People' },
    { key: 'hr', label: 'HR & Payroll', group: 'Finance & People' },
    { key: 'wallet', label: 'My Staff Wallet', group: 'Finance & People' },
    { key: 'payslips', label: 'My Payslips', group: 'Finance & People' },
    { key: 'leaveRequests', label: 'Leave Management', group: 'Finance & People' },
    { key: 'holidayCalendar', label: 'Holiday Calendar', group: 'Finance & People' },
    { key: 'announcements', label: 'Announcements', group: 'Finance & People' },
    { key: 'attendanceCorrections', label: 'Attendance Corrections', group: 'Finance & People' },
    { key: 'attendancePeriodReview', label: 'Attendance Period Review', group: 'Finance & People' },
    { key: 'shiftSchedules', label: 'Shift & Weekly-off Calendar', group: 'Finance & People' },
    { key: 'shiftAttendanceReview', label: 'Shift-aware Attendance Review', group: 'Finance & People' },
    { key: 'lunchAdmin', label: 'Staff attendance & lunch', group: 'Administration' },
    { key: 'marketing', label: 'Marketing', group: 'Management' },
    { key: 'reports', label: 'Reports & Analytics', group: 'Management' },
    { key: 'settings', label: 'Settings', group: 'Administration' },
    { key: 'admin', label: 'Super Admin', group: 'Administration' }
  ];
  const groups = ['Workspace', 'Communication', 'Sales & Customers', 'Online Store', 'Inventory & Supply', 'Finance & People', 'Management', 'Administration'];
  const allowedNav = $derived(sessionState === 'ready' && currentRole ? nav.map(item => currentRole==='cashier'&&item.key==='whatsapp'?{...item,key:'whatsappInbox' as ModuleKey}:item).filter(item => canAccessModule(currentRole, item.key)&&currentRole!==null&&staffPortalSidebarVisible(currentRole,item.key)&&!(item.key==='expensesMaster'&&canAccessModule(currentRole,'expenses'))&&!(item.key==='productCategories'&&canAccessModule(currentRole,'products'))&&(!isExhibitionModule(item.key)||item.key===preferredExhibitionModule(currentRole))&&(item.key!=='fulfilment'||!canAccessModule(currentRole,'appOrders'))).map(item=>isExhibitionModule(item.key)?{...item,label:'Exhibition'}:item) : []);

  const isExpensesModule=(key:ModuleKey)=>key==='expenses'||key==='expensesMaster';
  const isProductModule=(key:ModuleKey)=>key==='products'||key==='productCategories';
  const isOrdersModule=(key:ModuleKey)=>key==='appOrders'||key==='fulfilment';
  const navMatches=(item:{key:ModuleKey;label:string;group:string})=>`${item.label} ${item.group}${isOrdersModule(item.key)?' dispatch fulfilment shipment labels':''}${isProductModule(item.key)?' product categories category master':''}${isExpensesModule(item.key)?' expense master categories settings':''} ${staffPortalSearchAliases(currentRole,item.key)}`.toLowerCase().includes(mobileMenuSearch.trim().toLowerCase());
  const isSelectedModule=(key:ModuleKey)=>staffPortalActive(currentRole,active,key)||(isExhibitionModule(active)&&isExhibitionModule(key))||(isOrdersModule(active)&&isOrdersModule(key))||(isProductModule(active)&&isProductModule(key))||(isExpensesModule(active)&&isExpensesModule(key));
  function selectModule(key: ModuleKey) {
    if (currentRole && canAccessModule(currentRole, key)) {
      active = key;
      dashboardReturn = false;
      if (key === 'dashboard') { showLegacyDashboard = true; }
      mobileNavOpen = false;
      mobileMenuSearch = '';
    }
  }

  function openHome() {
    if (currentRole && canAccessModule(currentRole, 'dashboard')) {
      active = 'dashboard';
      dashboardReturn = false;
      showLegacyDashboard = false;
      mobileNavOpen = false;
      mobileMenuSearch = '';
    }
  }

  function returnToCompactDashboard() {
    if (!currentRole || !canAccessModule(currentRole, 'dashboard')) return;
    active = 'dashboard';
    dashboardReturn = false;
    showLegacyDashboard = false;
    mobileNavOpen = false;
    mobileMenuSearch = '';
  }

  function openMobileMenu() {
    openMobileNav();
  }

  function toggleNavigation() {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 650px)').matches) {
      openMobileNav();
    } else {
      sidebarCollapsed = !sidebarCollapsed;
    }
  }

  function openMobileNav() {
    const activeItem = nav.find(item => item.key === (currentRole&&canAccessModule(currentRole,'staffAttendance')&&isStaffPortalModule(active)?'staffAttendance':active));
    expandedMobileGroup = activeItem && activeItem.group !== 'Workspace' && activeItem.group !== 'Sales & Customers' ? activeItem.group : (activeItem?.group === 'Sales & Customers' && active !== 'pos' ? 'Sales & Customers' : '');
    mobileNavOpen = true;
  }

  async function handleSignIn(event: SubmitEvent) {
    event.preventDefault();
    const firebaseAuth = auth;
    if (!firebaseAuth) {
      loginError = 'Firebase Authentication is not configured. Check the .env file.';
      return;
    }
    loginBusy = true;
    loginError = '';
    try {
      await signInWithEmailAndPassword(firebaseAuth, loginEmail.trim(), loginPassword);
      loginPassword = '';
    } catch (error) {
      const firebaseError = error as { code?: string; message?: string };
      const code = firebaseError.code ?? 'auth/unknown';
      const messages: Record<string, string> = {
        'auth/invalid-credential': 'Email or password is incorrect. Check the credentials and try again.',
        'auth/invalid-email': 'Enter a valid email address.',
        'auth/user-disabled': 'This Firebase Authentication account is disabled. Contact Super Admin.',
        'auth/too-many-requests': 'Too many attempts. Wait a little before trying again.',
        'auth/network-request-failed': 'Network error. Check your internet connection and try again.'
      };
      loginError = messages[code] ?? `${code}: ${firebaseError.message ?? 'Sign-in failed.'}`;
    } finally {
      loginBusy = false;
    }
  }

  async function handleSignOut() {
    if (!auth) return;
    try {
      await disableStaffOrderPush().catch(()=>{});
      await signOut(auth);
      active = 'dashboard';
    } catch (error) {
      const firebaseError = error as { message?: string };
      sessionError = `Unable to sign out: ${firebaseError.message ?? 'Firebase error'}`;
    }
  }

  onMount(() => {
    let stopForegroundPush: (() => void) | null = null;
    if (app) {
      void isSupported().then(supported => {
        if (!supported) return;
        stopForegroundPush = onMessage(getMessaging(app!), payload => {
          const data = payload.data ?? {};
          if(data.type==='staff_online_order_paid'){
            const uid=auth?.currentUser?.uid??'';
            if(!uid||!/^[a-f0-9]{64}$/.test(String(data.alertId??''))||!currentRole||!canAccessModule(currentRole,'appOrders')||!('Notification' in window)||Notification.permission!=='granted')return;
            void staffOrderPushMatches(data.bindingId,uid).then(ok=>{if(ok&&auth?.currentUser?.uid===uid&&currentRole&&canAccessModule(currentRole,'appOrders'))void navigator.serviceWorker.ready.then(r=>r.showNotification('WELLWITH OS',{body:'New paid online order. Open App Orders to review.',tag:'staff-paid-'+data.alertId,icon:'/icons/wellwith-icon.svg',badge:'/icons/wellwith-icon.svg',data:{url:new URL('?appOrders=1',window.location.href).toString()}}));});return;
          }
          if (!['whatsapp_message', 'whatsapp_push_test'].includes(String(data.type ?? '')) || !('Notification' in window) || Notification.permission !== 'granted') return;
          const url = data.url || (data.conversationId ? `https://app.wellwithkarnataka.in/?whatsappConversation=${encodeURIComponent(data.conversationId)}` : 'https://app.wellwithkarnataka.in/');
          void navigator.serviceWorker.ready.then(registration => registration.showNotification(
            payload.notification?.title || 'New WhatsApp message',
            { body: payload.notification?.body || 'You received a new WhatsApp message.', icon: '/icons/wellwith-icon.svg', badge: '/icons/wellwith-icon.svg', data: { url } }
          ));
        });
      }).catch(() => {});
    }
    const handleCrmImmediateBill = (event: Event) => {
      const detail = (event as CustomEvent<CrmBillPrefill>).detail;
      if (!detail) return;
      if (!currentRole || !canAccessModule(currentRole, 'pos')) {
        sessionError = 'Your account does not have an active WELLWITH OS profile. Ask Super Admin to check your account.';
        return;
      }
      posPrefill = detail;
      active = 'pos';
    };
    const handleModuleNavigation = (event: Event) => {
      const detail = (event as CustomEvent<{key?: ModuleKey; compact?: boolean}>).detail;
      const key = detail?.key==='whatsapp'&&currentRole==='cashier'?'dashboard':detail?.key;
      if (key && currentRole && canAccessModule(currentRole, key)) {
        if (key === 'dashboard' && detail?.compact && active === 'whatsapp') returnToCompactDashboard();
        else selectModule(key);
      }
    };
    window.addEventListener('wellwith:navigate-module', handleModuleNavigation);
    window.addEventListener('wellwith:crm-immediate-bill', handleCrmImmediateBill);
    if (!hasConfig || !auth || !db) {
      sessionState = 'unconfigured';
      sessionError = 'Firebase is not configured. Check the local .env file.';
      return () => { window.removeEventListener('wellwith:crm-immediate-bill', handleCrmImmediateBill); };
    }

    const firestore = db;
    let stopProfile: (() => void) | null = null;
    let alive = true;

    let authGeneration=0,profileRevision=0;
    const clearVerified=()=>{verifiedSession=null;};
    const reconnect=()=>{const uid=auth?.currentUser?.uid, generation=authGeneration,revision=profileRevision;if(!uid||sessionState!=='ready')return;void getDocFromServer(doc(firestore,'users',uid)).then(snapshot=>{if(!alive||generation!==authGeneration||revision!==profileRevision||auth?.currentUser?.uid!==uid||sessionState!=='ready')return;const candidate=verifiedStaffSession(verifiedSession,uid,snapshot.exists()?snapshot.data():null,snapshot.metadata,navigator.onLine);verifiedSession=candidate?.role===currentRole?candidate:null;},()=>{if(alive&&generation===authGeneration&&revision===profileRevision)clearVerified();});};
    window.addEventListener('offline',clearVerified);
    window.addEventListener('online',reconnect);
    const stopAuth = onAuthStateChanged(auth, user => {
      const generation=++authGeneration;profileRevision++;clearVerified();
      stopProfile?.();
      stopProfile = null;
      currentRole = null;
      currentName = '';
      void reconcileStaffOrderPush(user?.uid??'').catch(()=>{});
      if (!user) {
        sessionState = 'signed_out';
        sessionError = 'Sign in with your Firebase Authentication account to continue.';
        return;
      }

      sessionState = 'loading';
      sessionError = '';
      let lastRelevant:string|null=null;
      stopProfile = onSnapshot(doc(firestore, 'users', user.uid), {includeMetadataChanges:true}, snapshot => {
        if (!alive||generation!==authGeneration||auth?.currentUser?.uid!==user.uid) return;
        profileRevision++;
        const data=snapshot.exists()?snapshot.data():null;
        verifiedSession=verifiedStaffSession(verifiedSession,user.uid,data,snapshot.metadata,navigator.onLine);
        const relevant=JSON.stringify(data?[data.status,data.role,data.displayName??data.name??user.email??'Team member']:null);
        if(relevant===lastRelevant)return;
        lastRelevant=relevant;
        if (!snapshot.exists() || snapshot.data().status !== 'active') {
          currentRole = null;
          sessionState = 'inactive';
          sessionError = 'No active WELLWITH OS profile is linked to this Firebase account. Ask Super Admin to link or reactivate the profile.';
          return;
        }
        const role = snapshot.data().role;
        if (typeof role !== 'string' || !canAccessModule(role, 'dashboard')) {
          currentRole = null;
          sessionState = 'inactive';
          sessionError = 'This profile has an unsupported role. Ask Super Admin to correct the user profile.';
          return;
        }
        currentRole = role as AppRole;
        currentName = String(snapshot.data().displayName ?? snapshot.data().name ?? user.email ?? 'Team member');
        sessionState = 'ready';
        const pushConversation = new URL(window.location.href).searchParams.get('whatsappConversation');
        if (pushConversation && canAccessModule(currentRole, 'whatsappInbox')) active = 'whatsappInbox';
        if (new URL(window.location.href).searchParams.get('appOrders')==='1' && canAccessModule(currentRole,'appOrders')) active='appOrders';
        if (!canAccessModule(currentRole,'appOrders')) void clearStaffOrderPushBinding().catch(()=>{});
        if (!canAccessModule(currentRole, active)) active = 'dashboard';
      }, error => {
        if (!alive||generation!==authGeneration||auth?.currentUser?.uid!==user.uid) return;
        profileRevision++;clearVerified();
        currentRole = null;
        sessionState = 'error';
        sessionError = `Unable to verify your user profile (${error.code ?? 'Firebase error'}): ${error.message}`;
      });
    }, error => {
      authGeneration++;profileRevision++;clearVerified();
      sessionState = 'error';
      sessionError = `Authentication error: ${error.message}`;
    });

    return () => {
      alive = false;
      clearVerified();window.removeEventListener('offline',clearVerified);window.removeEventListener('online',reconnect);
      stopProfile?.();
      stopAuth();
      window.removeEventListener('wellwith:navigate-module', handleModuleNavigation);
      window.removeEventListener('wellwith:crm-immediate-bill', handleCrmImmediateBill);
      stopForegroundPush?.();
    };
  });
</script>

<div class="app-frame" class:sidebar-collapsed={sidebarCollapsed} class:whatsapp-focus={active === 'whatsappInbox' || active === 'whatsapp'}>
  {#if mobileNavOpen && sessionState === 'ready'}
    <button class="mobile-nav-backdrop" aria-label="Close navigation menu" onclick={() => { mobileNavOpen = false; mobileMenuSearch = ''; }}></button>
    <aside class="mobile-nav-drawer" aria-label="Mobile navigation">
      <div class="mobile-drawer-header">
        <div class="brand-mark">W</div>
        <div class="mobile-drawer-brand"><strong>WELLWITH OS</strong><span>Business workspace</span></div>
        <button class="mobile-drawer-close" aria-label="Close menu" onclick={() => { mobileNavOpen = false; mobileMenuSearch = ''; }}>×</button>
      </div>
      <div class="mobile-menu-search">
        <span aria-hidden="true">⌕</span>
        <input type="search" aria-label="Search modules" placeholder="Search modules…" bind:value={mobileMenuSearch} autocomplete="off" />
        {#if mobileMenuSearch}
          <button type="button" aria-label="Clear module search" onclick={() => mobileMenuSearch = ''}>×</button>
        {/if}
      </div>
      <div class="mobile-menu-result-count" aria-live="polite">
        {#if mobileMenuSearch.trim()}
          {allowedNav.filter(item => navMatches(item)).length} matching modules
        {:else}
          {allowedNav.length} available modules
        {/if}
      </div>
      <div class="mobile-drawer-scroll">
        {#if allowedNav.some(item => item.key === 'whatsappInbox') && (!mobileMenuSearch.trim() || 'whatsapp inbox online store'.includes(mobileMenuSearch.trim().toLowerCase()))}
          <button class:active={active === 'whatsappInbox'} class="mobile-direct-link mobile-whatsapp-link" onclick={() => selectModule('whatsappInbox')}>
            <span class="mobile-nav-icon" aria-hidden="true">◉</span><span>WhatsApp Inbox</span><span class="mobile-quick-tag">Messages</span>
          </button>
        {/if}
        {#each allowedNav.filter(item => (item.key === 'dashboard' || item.key === 'partnersWorkspace' || item.key === 'staffAttendance' || item.key === 'pos') && (!mobileMenuSearch.trim() || navMatches(item))) as item}
          <button class:active={isSelectedModule(item.key)} class="mobile-direct-link" onclick={() => selectModule(item.key)}>
            <span class="mobile-nav-icon">{item.key === 'dashboard' ? '⌂' : item.key === 'partnersWorkspace' ? '▣' : item.key === 'staffAttendance' ? '◷' : '🛒'}</span>
            <span>{item.label}</span>
            {#if item.key === 'pos'}<span class="mobile-quick-tag">Quick Access</span>{/if}
          </button>
        {/each}
        {#each groups.filter(group => group !== 'Workspace') as group}
          {@const groupItems = allowedNav.filter(item => item.group === group && item.key !== 'pos' && (!mobileMenuSearch.trim() || navMatches(item)))}
          {#if groupItems.length}
            <section class="mobile-nav-group">
              {#if !mobileMenuSearch.trim()}
                <button class:expanded={expandedMobileGroup === group} class="mobile-group-toggle" aria-expanded={expandedMobileGroup === group} onclick={() => expandedMobileGroup = expandedMobileGroup === group ? '' : group}>
                  <span class="mobile-nav-icon">{group === 'Sales & Customers' ? '♙' : group === 'Online Store' ? '🛍' : group === 'Inventory & Supply' ? '◇' : group === 'Finance & People' ? '▣' : group === 'Management' ? '▥' : '⚙'}</span>
                  <span>{group}</span><span class="mobile-group-count">{groupItems.length}</span><span class="mobile-chevron">{expandedMobileGroup === group ? '⌃' : '⌄'}</span>
                </button>
              {/if}
              {#if mobileMenuSearch.trim() || expandedMobileGroup === group}
                <div class="mobile-group-items">
                  {#each groupItems as item}
                    <button class:active={isSelectedModule(item.key)} class="mobile-sub-link" onclick={() => selectModule(item.key)}>{item.label}</button>
                  {/each}
                </div>
              {/if}
            </section>
          {/if}
        {/each}
        {#if mobileMenuSearch.trim() && allowedNav.filter(item => navMatches(item)).length === 0}
          <div class="mobile-menu-empty"><strong>No matching modules</strong><span>Try a module name such as Inventory, Sales, CRM or HR.</span></div>
        {/if}
      </div>
      <div class="mobile-drawer-account">
        <div class="avatar">{currentName ? currentName.slice(0, 1).toUpperCase() : 'W'}</div>
        <div><strong>{currentName || 'Team member'}</strong><span>{currentRole ? getRoleLabel(currentRole) : ''}</span></div>
        <button class="sign-out-button" onclick={handleSignOut}>Sign out</button>
      </div>
    </aside>
  {/if}
  <aside class="sidebar">
    <div class="brand">
      <div class="brand-mark">W</div>
      <div><strong>WELLWITH OS</strong><span>Business workspace</span></div>
    </div>

    {#if sessionState === 'ready'}
      
      <div class="nav-scroll">
        {#each groups as group}
          {@const groupItems = allowedNav.filter(item => item.group === group)}
          {#if groupItems.length}
            <div class="nav-group">
              <div class="nav-heading">{group}</div>
              {#each groupItems as item}
                <button class:active={isSelectedModule(item.key)} class="nav-item" title={item.label} data-short={item.label.slice(0, 1).toUpperCase()} onclick={() => selectModule(item.key)}>
                  <span class="nav-dot"></span><span class="nav-label">{item.label}</span>
                </button>
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {:else if sessionState === 'loading'}
      <div class="nav-scroll"><div class="empty-panel">Verifying account permissions…</div></div>
    {/if}

    <div class="sidebar-foot">
      <span class="status-dot"></span>
      <span>New development build</span>
    </div>
  </aside>

  <main class="main-area">
    <header class="topbar" class:home-mode={active === 'dashboard' && sessionState === 'ready'}>
      {#if dashboardReturn && active !== 'dashboard'}
        <button class="mobile-menu-button module-back-button" aria-label="Back to dashboard" onclick={returnToCompactDashboard}>←</button>
      {:else}
        <button class="mobile-menu-button shell-nav-toggle" aria-label="Toggle navigation" aria-expanded={mobileNavOpen} onclick={toggleNavigation}><span></span><span></span><span></span></button>
      {/if}
      <div class="mobile-brand">WELLWITH OS</div>
      <div class="breadcrumb">Workspace <span>/</span> {isExhibitionModule(active)?'Exhibition':isOrdersModule(active)?'App Orders':isProductModule(active)?'Product Master':isExpensesModule(active)?'Expenses':nav.find((item) => item.key === active)?.label}</div>
      <div class="topbar-right">
        <span class="environment">DEVELOPMENT</span>
        {#if currentRole}<span class="environment">{String(getRoleLabel(currentRole) ?? 'Unassigned').toUpperCase()}</span>{/if}
        {#if sessionState === 'ready'}
          <button class="sign-out-button" onclick={handleSignOut}>Sign out</button>
        {/if}
        <div class="avatar">{currentName ? currentName.slice(0, 1).toUpperCase() : 'W'}</div>
      </div>
    </header>

    <section class="page-content" class:module-enter-a={moduleMotionReady&&!moduleMotionPhase} class:module-enter-b={moduleMotionReady&&moduleMotionPhase}>
      <div id="staff-release-update-slot" class="staff-release-slot"></div>
      {#if sessionState === 'ready' && currentRole && canAccessModule(currentRole,'staffAttendance')}
        <StaffPunchReminder hidden={active==='staffAttendance'} onOpen={()=>selectModule('staffAttendance')}/>
      {/if}
      {#if sessionState==='ready'&&currentRole&&isOrdersModule(active)&&canAccessModule(currentRole,'appOrders')&&canAccessModule(currentRole,'fulfilment')}
        <nav class="orders-workspace-tabs" aria-label="App Orders workspace">
          <button class:chosen={active==='appOrders'} aria-current={active==='appOrders'?'page':undefined} onclick={()=>{const back=dashboardReturn;selectModule('appOrders');dashboardReturn=back;}}>Orders</button>
          <button class:chosen={active==='fulfilment'} aria-current={active==='fulfilment'?'page':undefined} onclick={()=>{const back=dashboardReturn;selectModule('fulfilment');dashboardReturn=back;}}>Dispatch &amp; labels</button>
        </nav>
      {/if}
      {#if sessionState==='ready'&&currentRole&&isExpensesModule(active)&&canAccessModule(currentRole,'expenses')&&canAccessModule(currentRole,'expensesMaster')}
        <nav class="orders-workspace-tabs" aria-label="Expenses workspace">
          <button class:chosen={active==='expenses'} aria-current={active==='expenses'?'page':undefined} onclick={()=>{const back=dashboardReturn;selectModule('expenses');dashboardReturn=back;}}>Expenses</button>
          <button class:chosen={active==='expensesMaster'} aria-current={active==='expensesMaster'?'page':undefined} onclick={()=>{const back=dashboardReturn;selectModule('expensesMaster');dashboardReturn=back;}}>Categories</button>
        </nav>
      {/if}
      {#if sessionState === 'ready' && currentRole && active !== 'staffAttendance' && isStaffPortalModule(active) && canAccessModule(currentRole,active) && canAccessModule(currentRole,'staffAttendance')}
        <StaffPortalNav role={currentRole} {active} onNavigate={selectModule}/>
      {/if}
      {#if sessionState === 'loading'}
        <div class="empty-panel"><h2>Verifying your WELLWITH OS access…</h2><p>Your role and account status are checked against Firestore.</p></div>
      {:else if sessionState === 'signed_out'}
        <div class="login-page">
          <div class="login-intro">
            <p class="eyebrow">TEAM ACCESS</p>
            <h1>Sign in to WELLWITH OS</h1>
            <p class="muted">Use the Firebase Authentication email and password created for your team account.</p>
          </div>
          <form class="login-card" onsubmit={handleSignIn}>
            <div class="login-brand-row">
              <div class="brand-mark">W</div>
              <div><strong>WELLWITH OS</strong><span>Secure business workspace</span></div>
            </div>
            <label for="wellwith-login-email">Email address</label>
            <input id="wellwith-login-email" type="email" bind:value={loginEmail} autocomplete="username" placeholder="name@company.com" required disabled={loginBusy} />
            <label for="wellwith-login-password">Password</label>
            <input id="wellwith-login-password" type="password" bind:value={loginPassword} autocomplete="current-password" placeholder="Enter your password" required disabled={loginBusy} />
            {#if loginError}
              <div class="login-error" role="alert">{loginError}</div>
            {/if}
            <button class="login-submit" type="submit" disabled={loginBusy || !loginEmail.trim() || !loginPassword}>
              {loginBusy ? 'Signing in…' : 'Sign in'}
            </button>
            <p class="login-help">Your role and account status are verified against your WELLWITH OS user profile after sign-in. Never share your password with anyone.</p>
          </form>
        </div>
      {:else if sessionState !== 'ready' || !currentRole}
        <div class="page-heading"><div><p class="eyebrow">ACCOUNT ACCESS</p><h1>WELLWITH OS</h1><p class="muted">Your application access could not be established.</p></div></div>
        <div class="empty-panel"><h2>{sessionState === 'inactive' ? 'Account access unavailable' : 'Unable to open workspace'}</h2><p>{sessionError}</p><p>Do not share passwords. Ask the Super Admin to check your Firebase Authentication account and WELLWITH OS user profile.</p></div>
      {:else if !canAccessModule(currentRole, active)}
        <div class="empty-panel"><h2>Module access restricted</h2><p>Your assigned role does not include access to this module.</p></div>
      {:else if moduleLoaders[active] && loadedModuleKey !== active}
        <div class="empty-panel" role="status" aria-live="polite">
          {#if moduleLoadError}
            <h2>Module could not be loaded</h2>
            <p>{moduleLoadError}</p>
            <button class="login-submit" type="button" onclick={() => moduleReloadKey += 1}>Retry module</button>
          {:else}
            <h2>Loading {nav.find(item => item.key === active)?.label ?? 'module'}…</h2>
            <p>The selected module is being loaded.</p>
          {/if}
        </div>
      {:else if active === 'dashboard'}
        <ActiveComponent
          currentName={currentName}
          roleLabel={getRoleLabel(currentRole)}
          canViewPos={canAccessModule(currentRole, 'pos')}
          canViewCustomers={canAccessModule(currentRole, 'customers')}
          canViewProducts={canAccessModule(currentRole, 'products')}
          canViewSupplierLedger={canAccessModule(currentRole, 'supplierLedger')}
          canViewExpenses={canAccessModule(currentRole, 'expenses')}
          canViewAppOrders={canAccessModule(currentRole, 'appOrders')}
          canViewDispatchWorkspace={canAccessModule(currentRole,'fulfilment')}
          canViewSettings={canAccessModule(currentRole, 'settings')}
          canViewSales={canAccessModule(currentRole, 'sales')}
          canViewCrm={canAccessModule(currentRole, 'crm')}
          canViewInventory={canAccessModule(currentRole, 'inventory')}
          canViewInventoryAudit={canAccessModule(currentRole, 'products')}
          canViewCustomerLedger={canAccessModule(currentRole, 'customerLedger')}
          canViewReports={canAccessModule(currentRole, 'reports')}
          canViewDispatch={currentRole !== 'telecaller' && canAccessModule(currentRole, 'fulfilment')}
          canViewPurchases={canAccessModule(currentRole, 'purchases')}
          canViewHr={canAccessModule(currentRole, 'hr')}
          canViewBooks={canAccessModule(currentRole, 'books')}
          canViewWhatsApp={canAccessModule(currentRole, 'whatsappInbox')}
          showLegacyDashboard={showLegacyDashboard}
          onNavigate={(key: HomeAction) => {
            if (key === 'menu') openMobileMenu();
            else if (key === 'dashboard') { showLegacyDashboard = true; active = 'dashboard'; }
            else if (key === 'whatsappInbox') selectModule('whatsappInbox');
            else if (key === 'pos' || key === 'sales' || key === 'customers' || key === 'crm' || key === 'inventory' || key === 'products' || key === 'customerLedger' || key === 'reports' || key === 'fulfilment' || key === 'purchases' || key === 'supplierLedger' || key === 'hr' || key === 'books' || key === 'expenses' || key === 'appOrders' || key === 'settings') { if (canAccessModule(currentRole, key)) { selectModule(key); dashboardReturn = true; } }
          }}
        />
      {:else if active === 'pos'}
        <ActiveComponent prefill={posPrefill} invoiceEdit={posInvoiceEdit} onPrefillConsumed={() => posPrefill = null} onInvoiceEditConsumed={() => posInvoiceEdit = null} onInvoiceEditSaved={() => { posInvoiceEdit = null; selectModule('sales'); }} onNavigate={(key: HomeAction) => {
          if (key === 'dashboard' || key === 'pos' || key === 'sales' || key === 'customers' || key === 'inventory' || key === 'reports') selectModule(key);
        }} />
      {:else if active === 'sales' && moduleLoaders[active]}
        <ActiveComponent onEditInvoiceInPos={(sale: Record<string, any>) => { posInvoiceEdit = sale; selectModule('pos'); }} />
      {:else if isExhibitionModule(active)&&moduleLoaders[active]}
        <ActiveComponent role={currentRole} initialModule={active}/>
      {:else if isProductModule(active)&&moduleLoaders[active]}
        <ActiveComponent role={currentRole} initialModule={active}/>
      {:else if active === 'staffAttendance'}
        <ActiveComponent onNavigate={selectModule} />
      {:else if active === 'posAnalytics' || active === 'customerStoreMembers' || active === 'reports' || active === 'partnersWorkspace'}
        <ActiveComponent readStaffSession={readVerifiedStaffSession}/>
      {:else if moduleLoaders[active]}
        <ActiveComponent />
      {:else}
        <div class="page-heading">
          <div><p class="eyebrow">MODULE FOUNDATION</p><h1>{nav.find((item) => item.key === active)?.label}</h1>
          <p class="muted">This module is reserved in the new architecture and has not been implemented yet.</p></div>
        </div>
        <div class="empty-panel"><div class="empty-icon">◇</div><h2>Module not built yet</h2><p>We will implement this module with its own data model, services, permissions and tests.</p></div>
      {/if}
    </section>
  </main>
  {#if sessionState === 'ready' && currentRole && active === 'dashboard'}
    <nav class="mobile-bottom-nav" aria-label="Command centre navigation" style:grid-template-columns={'repeat('+(2+Number(canAccessModule(currentRole,'sales'))+Number(canAccessModule(currentRole,'whatsappInbox'))+Number(canAccessModule(currentRole,'inventory')))+', minmax(0, 1fr))'}>
      <button class="active" aria-current="page" onclick={openHome}><span class="bottom-nav-icon">⌂</span><span>Home</span></button>
      {#if canAccessModule(currentRole,'sales')}<button onclick={()=>selectModule('sales')}><span class="bottom-nav-icon">▤</span><span>Sales</span></button>{/if}
      {#if canAccessModule(currentRole,'whatsappInbox')}<button onclick={()=>selectModule('whatsappInbox')}><span class="bottom-nav-icon">◉</span><span>WhatsApp</span></button>{/if}
      {#if canAccessModule(currentRole,'inventory')}<button onclick={()=>selectModule('inventory')}><span class="bottom-nav-icon">◇</span><span>Inventory</span></button>{/if}
      <button onclick={openMobileMenu}><span class="bottom-nav-icon">☰</span><span>More</span></button>
    </nav>
  {:else if sessionState === 'ready' && currentRole && active !== 'dashboard' && !dashboardReturn}
    <nav class="mobile-bottom-nav" aria-label="Primary mobile navigation">
      <button onclick={openHome}>
        <span class="bottom-nav-icon">⌂</span><span>Home</span>
      </button>
      <button onclick={() => selectModule('dashboard')}>
        <span class="bottom-nav-icon">▥</span><span>Dashboard</span>
      </button>
      {#if canAccessModule(currentRole, 'products')}
        <button class:active={active === 'products'} onclick={() => selectModule('products')} aria-current={active === 'products' ? 'page' : undefined}>
          <span class="bottom-nav-icon">◇</span><span>Items</span>
        </button>
      {/if}
      <button onclick={openMobileMenu}><span class="bottom-nav-icon">☰</span><span>Menu</span></button>
    </nav>
  {/if}
</div>


<style>
.orders-workspace-tabs{display:flex;gap:6px;margin:0 0 10px;padding:4px;border:1px solid #e2e9e3;border-radius:12px;background:#fff;width:fit-content;max-width:100%;box-sizing:border-box}.orders-workspace-tabs button{border:0;border-radius:8px;padding:8px 14px;min-height:40px;background:transparent;font-size:13px;font-weight:650;color:#476254;cursor:pointer}.orders-workspace-tabs button.chosen{background:#1b6545;color:white}.orders-workspace-tabs button:focus-visible{outline:2px solid #317a54;outline-offset:2px}@media(max-width:650px){.orders-workspace-tabs{width:100%}.orders-workspace-tabs button{flex:1;min-width:0;padding:6px 8px}}
@media print{.orders-workspace-tabs{display:none!important}}
</style>
