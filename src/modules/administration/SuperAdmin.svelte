<script lang="ts">
  import { onMount, tick } from 'svelte';
  import OwnSuperAdminPhone from './OwnSuperAdminPhone.svelte';
  import RecordPager from '../shared/RecordPager.svelte';
  import QrCodeManager from './QrCodeManager.svelte';
  import { onAuthStateChanged, type User } from 'firebase/auth';
  import {
    collection, doc, getDocFromServer, getDocs, getDocsFromServer,
    type DocumentData, query, limit
  } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { verifiedStaffSession } from '../../services/firebase/verifiedStaffSession';
  import { canAccessModule, getRoleModules, ROLE_LABELS, ROLE_DESCRIPTIONS, type AppRole, type ModuleKey } from '../../permissions/rbac';

  type Role = 'owner' | 'manager' | 'cashier' | 'inventory_manager' | 'accounts' | 'dispatch' | 'hr' | 'marketing' | 'telecaller';
  type UserStatus = 'active' | 'inactive';
  type Tab = 'users' | 'add' | 'audit' | 'roles' | 'qr' | 'business' | 'automation' | 'integrations' | 'development';
  type ViewState = 'checking_profile' | 'loading_users' | 'ready' | 'error';

  type UserProfile = {
    id: string;
    uid: string;
    displayName: string;
    email: string;
    phone: string;
    department: string;
    role: string;
    status: string;
    createdAt?: unknown;
    updatedAt?: unknown;
    createdBy?: string;
    updatedBy?: string;
    lastAdminAuditId: string;
  };

  type AuditRecord = {
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    entityLabel: string;
    summary: string;
    actorUid: string;
    actorName: string;
    createdAt?: unknown;
  };

  const roles: { value: Role; label: string; description: string }[] = [
    { value: 'owner', label: 'Owner', description: 'Business oversight and approved operational access.' },
    { value: 'manager', label: 'Manager', description: 'Day-to-day store operations and supervision.' },
    { value: 'cashier', label: 'Cashier', description: 'Point of Sale and permitted customer transactions.' },
    { value: 'inventory_manager', label: 'Inventory Manager', description: 'Product, stock, batches and goods receiving.' },
    { value: 'accounts', label: 'Accounts', description: 'Supplier/customer ledgers, expenses and accounting.' },
    { value: 'dispatch', label: 'Dispatch', description: 'Order fulfilment, packing and dispatch operations.' },
    { value: 'hr', label: 'HR', description: 'Employee records, attendance and payroll administration.' },
    { value: 'marketing', label: 'Marketing', description: 'Campaign planning, performance and lead activity.' },
    { value: 'telecaller', label: 'Telecaller', description: 'CRM lead capture and restricted online billing only; no store POS, inventory, accounts or dispatch access.' }
  ];

  const accessModuleLabels: Record<ModuleKey, string> = {
    dashboard:'Dashboard',partnersWorkspace:'Partners Workspace',whatsapp:'WhatsApp',whatsappInbox:'WhatsApp Inbox',salesRecommendations:'Offers & Promotions',customerStoreMembers:'Online Store Members',customerSupport:'Customer Support Tickets',customerReorders:'Customer Reorder Queue',appOrders:'App Orders',pos:'Point of Sale',sales:'Sales Register',exhibitionPriceGuide:'Exhibition Price Guide',exhibitionAnalytics:'Exhibition Performance',gstInvoice:'GST Invoice & Printer',customers:'Customer CRM',lists:'Lists',posAnalytics:'Sales Analytics',gstReports:'GST Reports',productCategories:'Product Category Master',customerLedger:'Customer Ledger',supplierMaster:'Supplier Master',supplierLedger:'Supplier Ledger',returns:'Purchase Returns',products:'Product Master',crm:'CRM & Leads',books:'Books & Accounts',inventory:'Inventory',fulfilment:'Fulfilment & Dispatch',purchases:'Purchases & Goods Receipt',purchaseOrders:'Purchase Orders',salesReturns:'Sales Returns & Credit Notes',expenses:'Expenses',expensesMaster:'Expense Master',hr:'HR & Payroll',marketing:'Marketing',reports:'Reports & Analytics',settings:'Settings',admin:'Super Admin',exhibition:'Exhibition Management',wallet:'Staff Wallet',staffAttendance:'Staff Portal',leaveRequests:'Leave Management',lunchAdmin:'Staff attendance & lunch',attendanceCorrections:'Attendance Corrections',attendancePeriodReview:'Attendance Period Review',shiftSchedules:'Shift & Weekly-off Calendar',shiftAttendanceReview:'Shift-aware Attendance Review',payslips:'Payslips',holidayCalendar:'Holiday Calendar',announcements:'Announcements'
  };
  type Section = 'staff'|'modules'|'business'|'automation'|'integrations'|'security'|'development';
  const sections:{id:Section;title:string;summary:string;tab:Tab;icon:string}[]=[
    {id:'staff',title:'Staff & Access',summary:'Profiles and roles',tab:'users',icon:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3a4 4 0 0 1 0 8'},
    {id:'modules',title:'Module Manager',summary:'Effective module access',tab:'roles',icon:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'},
    {id:'business',title:'Business Settings',summary:'GST, invoices, operations',tab:'business',icon:'M3 21h18M5 21V5h14v16M9 9h2m2 0h2M9 13h2m2 0h2M10 21v-4h4v4'},
    {id:'automation',title:'Automation Centre',summary:'Routing and workflows',tab:'automation',icon:'M13 2 3 14h9l-1 8 10-12h-9z'},
    {id:'integrations',title:'Integrations',summary:'WhatsApp, push and QR',tab:'integrations',icon:'M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1'},
    {id:'development',title:'Development',summary:'Release and check status',tab:'development',icon:'M8 6 2 12l6 6M16 6l6 6-6 6M14 4l-4 16'},
    {id:'security',title:'Security & Audit',summary:'Profile audit and safeguards',tab:'audit',icon:'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11zM9 12l2 2 4-4'},
  ];
  type CentreAction = {section:Section;title:string;description:string;keywords:string;tab?:Tab;module?:ModuleKey};
  const actions:CentreAction[]=[
    {section:'staff',title:'User management',description:'Search, review and manage linked staff profiles.',keywords:'employees active inactive staff users role',tab:'users'},
    {section:'staff',title:'Link existing user',description:'Link an existing Firebase Authentication account.',keywords:'new employee create uid profile',tab:'add'},
    {section:'modules',title:'Role guide',description:'Review application module access by standard role.',keywords:'permissions access matrix role access',tab:'roles'},
    {section:'business',title:'Company, GST & billing',description:'Company identity, invoice prefixes, next bill number, thermal printer, payment defaults and lead numbering.',keywords:'settings gst company invoice prefix printer cash upi card number policy operations',module:'settings'},
    {section:'business',title:'Warehouse settings',description:'Open Settings and select Warehouse master.',keywords:'warehouse locations store exhibition online inventory',module:'settings'},
    {section:'business',title:'Product Master',description:'Products, categories and catalogue details.',keywords:'sku product cost price',module:'products'},
    {section:'business',title:'Exhibition management',description:'Event setup, dates and stock workspace.',keywords:'event exhibition venues',module:'exhibition'},
    {section:'automation',title:'WhatsApp workflows',description:'Open WhatsApp → Workflows. Activation uses its existing verified-owner checks.',keywords:'present-only round robin crm automation lead routing whatsapp workflow',module:'whatsapp'},
    {section:'automation',title:'Default lead assignment',description:'Open CRM & Leads → Team for existing assignment controls.',keywords:'telecaller lead assignment crm default routing',module:'crm'},
    {section:'automation',title:'Offers & promotions',description:'Open existing quantity offers and recommendations.',keywords:'marketing quantity offer promotion recommendation',module:'salesRecommendations'},
    {section:'integrations',title:'QR Code',description:'Generate, download, print and update dynamic QR destinations.',keywords:'qr install store location scan dynamic png',tab:'qr'},
    {section:'integrations',title:'WhatsApp configuration',description:'Existing approved templates, invoice delivery and payment connection checks.',keywords:'meta cloud api razorpay whatsapp template invoice configuration',module:'whatsapp'},
    {section:'integrations',title:'Staff order alerts',description:'Open App Orders to manage alerts for this device.',keywords:'push staff paid order notification app orders',module:'appOrders'},
    {section:'integrations',title:'Customer push notifications',description:'Open Offers & Promotions → Push notifications. Existing permissions still apply.',keywords:'push customer store app marketing notification',module:'salesRecommendations'},
    {section:'development',title:'Development Control Centre',description:'Read-only public WELLWITH OS GitHub release, check and deployment metadata.',keywords:'development github release PR checks deployment build code',tab:'development'},
    {section:'security',title:'Administrative audit log',description:'Review existing append-only user profile audit entries.',keywords:'audit security change logs history',tab:'audit'},
  ];
  let centreSearch=$state('');
  let selectedRole=$state<AppRole>('cashier');
  let moduleSearch=$state('');
  const selectedModules=$derived(getRoleModules(selectedRole).filter(key=>!moduleSearch.trim()||`${accessModuleLabels[key]} ${key}`.toLowerCase().includes(moduleSearch.trim().toLowerCase())));
  const matchingActions=$derived(actions.filter(action=>!action.module||canAccessModule('super_admin',action.module)).filter(action=>!centreSearch.trim()||[action.title,action.description,action.keywords,sections.find(section=>section.id===action.section)?.title??''].join(' ').toLowerCase().includes(centreSearch.trim().toLowerCase())));
  function openTab(tab:Tab){
    if(!authorized||saving||profileRetryLocked)return;
    if(activeTab==='audit'&&tab!=='audit'&&auditLoading)invalidateAudit();
    activeTab=tab;editing=null;centreSearch='';
    if(tab==='audit'&&!auditLoaded&&!auditLoading)void loadAudit();
  }
  function openAction(action:CentreAction){
    if(!authorized||saving||profileRetryLocked||auth?.currentUser?.uid!==actorUid)return;
    if(action.tab){openTab(action.tab);return;}
    if(action.module&&canAccessModule('super_admin',action.module)){
      centreSearch='';
      window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:action.module}}));
    }
  }

  const emptyNew = () => ({ uid: '', displayName: '', email: '', phone: '', department: '', role: 'cashier' as Role });
  let activeTab = $state<Tab>('users');
  const currentSection=$derived<Section>(activeTab==='users'||activeTab==='add'?'staff':activeTab==='roles'?'modules':activeTab==='qr'||activeTab==='integrations'?'integrations':activeTab==='business'?'business':activeTab==='automation'?'automation':activeTab==='development'?'development':'security');
  let users = $state<UserProfile[]>([]);
  let audit = $state<AuditRecord[]>([]);
  let loading = $state(true);
  let loadingStage = $state('Waiting for Firebase Authentication…');
  // One render state controls the main screen; independent booleans previously
  // allowed contradictory loading and ready messages during overlapping updates.
  let viewState = $state<ViewState>('checking_profile');
  let auditLoading = $state(false);
  let auditLoaded=$state(false),auditGeneration=0;
  let auditError = $state('');
  let saving = $state(false);
  let authorized = $state(false);
  let error = $state('');
  let notice = $state('');
  let actorUid = $state('');
  let searchText = $state('');
  let userPage=$state(1),auditPage=$state(1),auditSearch=$state('');const pageSize=12;
  function resetUsersPage(){userPage=1;}
  let roleFilter = $state('all');
  let statusFilter = $state('all');
  let newUser = $state(emptyNew());
  let editing = $state<UserProfile | null>(null);
  let editRole = $state<Role>('cashier');
  let editStatus = $state<UserStatus>('active');
  let editName = $state('');
  let editEmail = $state('');
  let editPhone = $state('');
  let editDepartment = $state('');

  // Prevent duplicate auth callbacks or overlapping refreshes from creating
  // concurrent loads that can leave stale loading UI behind.
  let observedAuthUid: string | null = null;
  let profileLoadPromise: Promise<void> | null = null;
  let profileLoadUid: string | null = null;
  let loadGeneration = 0;

  const validRole = (value: string): value is Role => roles.some(role => role.value === value);

  function millis(value: unknown): number {
    // Firestore Timestamp.toMillis() relies on its `this` receiver. Never
    // detach that method into a local function (it throws while reading
    // `this.seconds`). Prefer the public seconds/nanoseconds fields and use
    // a properly-bound method call only for other Timestamp-like values.
    if (value instanceof Date) {
      const time = value.getTime();
      return Number.isFinite(time) ? time : 0;
    }

    if (value && typeof value === 'object') {
      const timestamp = value as {
        seconds?: unknown;
        nanoseconds?: unknown;
        toMillis?: () => number;
      };

      if (typeof timestamp.seconds === 'number') {
        const nanos = typeof timestamp.nanoseconds === 'number'
          ? timestamp.nanoseconds
          : 0;
        const time = timestamp.seconds * 1000 + nanos / 1_000_000;
        return Number.isFinite(time) ? time : 0;
      }

      if (typeof timestamp.toMillis === 'function') {
        try {
          const time = timestamp.toMillis();
          return Number.isFinite(time) ? time : 0;
        } catch {
          return 0;
        }
      }
    }

    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : 0;
    }

    const parsed = Date.parse(String(value ?? ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function dateLabel(value: unknown): string {
    const time = millis(value);
    return time ? new Date(time).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  }

  function roleLabel(role: string): string {
    return roles.find(item => item.value === role)?.label ?? (role === 'super_admin' ? 'Super Admin' : role || 'Unassigned');
  }

  function mapUser(id: string, data: DocumentData): UserProfile {
    return {
      id, uid: String(data.uid ?? id), displayName: String(data.displayName ?? data.name ?? ''),
      email: String(data.email ?? ''), phone: String(data.phone ?? data.mobile ?? ''),
      department: String(data.department ?? ''), role: String(data.role ?? 'cashier'),
      status: String(data.status ?? 'inactive'), createdAt: data.createdAt,
      updatedAt: data.updatedAt, createdBy: String(data.createdBy ?? ''),
      updatedBy: String(data.updatedBy ?? ''), lastAdminAuditId: String(data.lastAdminAuditId ?? '')
    };
  }

  function mapAudit(id: string, data: DocumentData): AuditRecord {
    return {
      id, action: String(data.action ?? ''), entityType: String(data.entityType ?? ''),
      entityId: String(data.entityId ?? ''), entityLabel: String(data.entityLabel ?? ''),
      summary: String(data.summary ?? ''), actorUid: String(data.actorUid ?? ''),
      actorName: String(data.actorName ?? ''), createdAt: data.createdAt
    };
  }

  function describeError(value: unknown): string {
    const message = value instanceof Error ? value.message : 'Unexpected Firebase request error.';
    const code = value && typeof value === 'object' && 'code' in value
      ? String((value as { code?: unknown }).code ?? '') : '';
    return code ? `${message} (${code})` : message;
  }

  function withTimeout<T>(promise: Promise<T>, step: string, timeoutMs = 15000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error(`${step} timed out after ${Math.round(timeoutMs / 1000)} seconds. Check the browser connection and Firestore permissions.`));
      }, timeoutMs);
      promise.then(value => {
        window.clearTimeout(timer);
        resolve(value);
      }).catch(reason => {
        window.clearTimeout(timer);
        reject(reason);
      });
    });
  }

  function invalidateAudit(){
    auditGeneration++;audit=[];auditLoaded=false;auditLoading=false;auditError='';auditPage=1;
  }
  async function loadAudit(){
    if(!db||!authorized||loading||activeTab!=='audit'||auditLoading||auditLoaded)return;
    const uid=actorUid,profileGeneration=loadGeneration,generation=++auditGeneration;
    const current=()=>generation===auditGeneration&&profileGeneration===loadGeneration&&authorized&&actorUid===uid&&auth?.currentUser?.uid===uid&&activeTab==='audit';
    if(!uid||auth?.currentUser?.uid!==uid||!navigator.onLine){auditError='Connect online to read audit history.';return;}
    auditLoading=true;auditError='';
    try{
      // Existing Firestore auditLogs rule reads the caller's active super_admin
      // profile on the server. Never substitute a cached audit snapshot.
      const snapshot=await withTimeout(getDocsFromServer(query(collection(db,'auditLogs'),limit(150))),'Reading the auditLogs collection');
      if(!current()||!navigator.onLine)return;
      if(snapshot.metadata.fromCache||snapshot.metadata.hasPendingWrites)throw Error('A current server audit snapshot is required.');
      audit=snapshot.docs.map(item=>mapAudit(item.id,item.data())).sort((a,b)=>millis(b.createdAt)-millis(a.createdAt));
      auditLoaded=true;
    }catch(failure){
      if(current()){audit=[];auditError=describeError(failure);}
    }finally{
      if(current())auditLoading=false;
    }
  }

  async function performLoad(currentUser: User | null | undefined = auth?.currentUser) {
    const generation = ++loadGeneration;
    // Keep the currently authorized register visible during a same-account refresh.
    const sameAuthorizedAccount = Boolean(currentUser?.uid && actorUid === currentUser.uid && authorized);
    if (!sameAuthorizedAccount) {
      authorized = false;
      users = [];
      audit = [];
      actorUid = '';
      viewState = 'checking_profile';
    } else {
      viewState = 'ready';
    }

    loading = true;
    loadingStage = sameAuthorizedAccount
      ? 'Refreshing user profiles from Firestore…'
      : 'Checking the signed-in Super Admin profile…';
    error = '';
    notice = '';
    invalidateAudit();

    if (!db || !auth || !currentUser) {
      if (generation === loadGeneration) {
        authorized = false;
        loading = false;
        viewState = 'error';
        error = 'No signed-in Firebase user was found. Sign in with the active Super Admin account and refresh this page.';
      }
      return;
    }

    try {
      const me = await withTimeout(
        getDocFromServer(doc(db, 'users', currentUser.uid)),
        'Reading your own users profile'
      );
      if (generation !== loadGeneration || auth?.currentUser?.uid !== currentUser.uid) return;
      if (verifiedStaffSession(null,currentUser.uid,me.exists()?me.data():null,me.metadata,navigator.onLine)?.role !== 'super_admin') {
        throw new Error('The signed-in Firebase account does not have an active Super Admin profile in users/{uid}.');
      }

      actorUid = currentUser.uid;

      // The screen uses a single finite state for initial profile loading.
      if (!sameAuthorizedAccount) viewState = 'loading_users';
      loadingStage = 'Loading user profiles from Firestore…';
      const userSnap = await withTimeout(
        getDocs(query(collection(db, 'users'), limit(250))),
        'Reading the users collection'
      );
      if (generation !== loadGeneration || auth?.currentUser?.uid !== currentUser.uid || !navigator.onLine) return;

      users = userSnap.docs
        .map(item => mapUser(item.id, item.data()))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));

      // Set the single render state to ready before starting the audit query.
      // Audit loading/error can now never put the whole page back into the loader.
      authorized = true;
      viewState = 'ready';
      loading = false;
      if(activeTab==='audit')void loadAudit();
    } catch (failure) {
      if (generation === loadGeneration) {
        authorized = false;
        viewState = 'error';
        error = `${loadingStage} ${describeError(failure)}`;
      }
    } finally {
      if (generation === loadGeneration) {
        loading = false;
      }
    }
  }

  async function load(currentUser: User | null | undefined = auth?.currentUser) {
    const uid = currentUser?.uid ?? '';

    // Share an in-flight request for the same Firebase UID.
    if (profileLoadPromise && profileLoadUid === uid) {
      await profileLoadPromise;
      return;
    }

    const task = performLoad(currentUser);
    profileLoadPromise = task;
    profileLoadUid = uid;

    try {
      await task;
    } finally {
      if (profileLoadPromise === task) {
        profileLoadPromise = null;
        profileLoadUid = null;
      }
    }
  }

  const filteredUsers = $derived(users.filter(user => {
    const search = searchText.trim().toLowerCase();
    const matchesSearch = !search || [user.displayName, user.email, user.phone, user.uid, user.department].some(value => value.toLowerCase().includes(search));
    return matchesSearch && (roleFilter === 'all' || user.role === roleFilter) && (statusFilter === 'all' || user.status === statusFilter);
  }));
  const currentUsersPage=$derived(Math.min(userPage,Math.max(1,Math.ceil(filteredUsers.length/pageSize))));
  const visibleUsers=$derived(filteredUsers.slice((currentUsersPage-1)*pageSize,currentUsersPage*pageSize));
  const filteredAudit=$derived(audit.filter(r=>!auditSearch.trim()||[r.entityId,r.entityLabel,r.action,r.actorUid,r.actorName].join(' ').toLowerCase().includes(auditSearch.trim().toLowerCase())));
  const currentAuditPage=$derived(Math.min(auditPage,Math.max(1,Math.ceil(filteredAudit.length/pageSize))));
  const visibleAudit=$derived(filteredAudit.slice((currentAuditPage-1)*pageSize,currentAuditPage*pageSize));
  const activeCount = $derived(users.filter(user => user.status === 'active').length);
  const inactiveCount = $derived(users.filter(user => user.status !== 'active').length);
  const superAdminCount = $derived(users.filter(user => user.role === 'super_admin' && user.status === 'active').length);

  type StaffDetails = { displayName:string; email:string; phone:string; department:string; role:string; status:string };
  type ProfileRequest = { operation:'link'|'edit'; targetUid:string; details:StaffDetails; expected:(StaffDetails & {lastAdminAuditId:string})|null };
  let pendingProfile = $state<{uid:string; request:ProfileRequest; requestId:string}|null>(null);
  const profileRetryLocked=$derived(pendingProfile!==null);
  async function submitProfile(request:ProfileRequest) {
    if (!functions || !auth?.currentUser || auth.currentUser.uid !== actorUid) throw new Error('Sign in again to continue.');
    if (pendingProfile && (pendingProfile.uid !== actorUid || JSON.stringify(pendingProfile.request) !== JSON.stringify(request))) {
      throw new Error('An earlier save has an uncertain result. Retry the original details unchanged or reload the page to verify the profile and audit log first.');
    }
    if (!pendingProfile) pendingProfile={uid:actorUid,request,requestId:crypto.randomUUID()};
    try {
      const result=await httpsCallable<ProfileRequest & {requestId:string},{saved:boolean;replayed:boolean;unchanged?:boolean}>(functions,'manageStaffProfiles')({...pendingProfile.request,requestId:pendingProfile.requestId});
      if(result.data?.saved!==true)throw new Error('The server did not confirm the save.');
      pendingProfile=null;
      return result.data;
    } catch(e) {
      const code=String((e as {code?:unknown})?.code??'');
      if(['functions/invalid-argument','functions/permission-denied','functions/unauthenticated','functions/failed-precondition','functions/already-exists'].includes(code))pendingProfile=null;
      throw e;
    }
  }

  async function createProfile() {
    error = '';
    notice = '';
    if (!functions || !auth?.currentUser || !authorized || saving) return;
    const uid = newUser.uid.trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) { error = 'Enter a valid Firebase Authentication UID (letters, numbers, underscore or hyphen).'; return; }
    if (!newUser.displayName.trim()) { error = 'Enter the employee or user display name.'; return; }
    if (!newUser.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newUser.email.trim())) { error = 'Enter a valid email address.'; return; }
    if (!validRole(newUser.role)) { error = 'Select a valid role.'; return; }
    saving = true;
    try {
      await submitProfile({operation:'link',targetUid:uid,expected:null,details:{displayName:newUser.displayName.trim(),email:newUser.email.trim().toLowerCase(),phone:newUser.phone.trim(),department:newUser.department.trim(),role:newUser.role,status:'active'}});
      newUser = emptyNew();
      activeTab = 'users';
      await load();
      notice = 'WELLWITH OS profile linked and audit entry recorded. Role claims synchronize separately.';
    } catch(e) { error=e instanceof Error?e.message:'Unable to link the user profile.'; if(pendingProfile) error+=' Retry the original details unchanged to confirm the outcome.'; }
    finally { saving=false; }
  }

  function startEdit(user: UserProfile) {
    if (user.uid === actorUid || user.role === 'super_admin') return;
    editing = user;
    editRole = validRole(user.role) ? user.role : 'cashier';
    editStatus = user.status === 'inactive' ? 'inactive' : 'active';
    editName = user.displayName;
    editEmail = user.email;
    editPhone = user.phone;
    editDepartment = user.department;
    error = '';
    notice = '';
  }

  async function saveEdit() {
    error = '';
    notice = '';
    if (!functions || !auth?.currentUser || !authorized || !editing || saving) return;
    if (editing.uid === actorUid || editing.role === 'super_admin') { error = 'The active Super Admin profile is protected.'; return; }
    if (!editName.trim()) { error = 'Display name is required.'; return; }
    if (!editEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editEmail.trim())) { error = 'Enter a valid email address.'; return; }
    saving = true;
    try {
      const original=editing;
      const result=await submitProfile({operation:'edit',targetUid:original.uid,expected:{displayName:original.displayName,email:original.email,phone:original.phone,department:original.department,role:original.role,status:original.status,lastAdminAuditId:original.lastAdminAuditId},details:{displayName:editName.trim(),email:editEmail.trim().toLowerCase(),phone:editPhone.trim(),department:editDepartment.trim(),role:editRole,status:editStatus}});
      editing=null;
      await load();
      notice=result.unchanged?'No changes to save.':'User profile updated and audit recorded. Role claims synchronize separately.';
    } catch(e) { error=e instanceof Error?e.message:'Unable to update the user profile.'; if(pendingProfile)error+=' Retry the original details unchanged to confirm the outcome.'; }
    finally { saving=false; }
  }

  function cancelEdit() { editing = null; }

  onMount(() => {
    if (!auth) {
      loading = false;
      viewState = 'error';
      error = 'Firebase Authentication is not configured. Check the VITE_FIREBASE settings.';
      return;
    }

    let authResolved = false;
    const authTimer = window.setTimeout(() => {
      if (!authResolved) {
        loadGeneration += 1;
        loading = false;
        authorized = false;
        viewState = 'error';
        error = 'Firebase Authentication did not finish initializing within 15 seconds. Refresh the page and check the browser Console and network connection.';
      }
    }, 15000);

    const unsubscribe = onAuthStateChanged(auth, user => {
      authResolved = true;
      window.clearTimeout(authTimer);
      if (user) {
        // Firebase can emit repeated callbacks for the same authenticated UID.
        if (observedAuthUid === user.uid) return;
        observedAuthUid = user.uid;
        void load(user);
      } else {
        observedAuthUid = null;loadGeneration++;invalidateAudit();users=[];actorUid='';viewState='error';
        authorized = false;
        loading = false;
        error = 'No signed-in Firebase user was found. Sign in with the active Super Admin account.';
      }
    }, authFailure => {
      authResolved = true;
      window.clearTimeout(authTimer);
      loadGeneration += 1;
      loading = false;
      authorized = false;
      invalidateAudit();users=[];actorUid='';
      viewState = 'error';
      error = `Firebase Authentication error: ${describeError(authFailure)}`;
    });

    const offline=()=>{invalidateAudit();if(activeTab==='audit')auditError='Connect online to read audit history.';};
    window.addEventListener('offline',offline);
    return () => {
      loadGeneration++;invalidateAudit();window.removeEventListener('offline',offline);
      window.clearTimeout(authTimer);
      unsubscribe();
    };
  });
  import './SuperAdmin.css';
</script>
<svelte:head><title>Super Admin · WELLWITH OS</title></svelte:head>
<div class="super-admin-module">
<header class="centre-header"><div class="centre-title"><span class="centre-kicker">SUPER ADMIN · CONTROL CENTRE</span><h1>Owner Control Centre</h1></div><div class="centre-header-actions"><button type="button" class="secondary centre-refresh" aria-label="Refresh" title="Refresh" onclick={() => load()} disabled={loading || saving || profileRetryLocked}>↻</button>{#if authorized}<button type="button" class="secondary" onclick={()=>openTab('qr')} disabled={saving||profileRetryLocked}>QR Code</button>{/if}</div></header>

{#if error}<div class="message error">{error}</div>{/if}
{#if notice}<div class="message success">{notice}</div>{/if}
{#if profileRetryLocked && !saving}<div class="message">The last save could not be confirmed. The reviewed form is locked; retry the same request to verify its outcome.</div>{/if}
{#if authorized && loading}<div class="message">Refreshing user profiles… Existing profile data remains available.</div>{/if}


{#if !authorized}
  <section class="panel empty">
    {#if viewState === 'error'}
      <strong>Super Admin access required</strong>
      <p class="muted">{error || 'Sign in with the active root Super Admin profile. User and audit records are not exposed to other accounts.'}</p>
    {:else}
      <strong>{loadingStage}</strong>
      <p class="muted">This step will report a specific error if Firebase does not respond within 15 seconds.</p>
    {/if}
  </section>
{:else}
  <nav class="centre-sections" aria-label="Control Centre sections">
    {#each sections as section (section.id)}
      <button type="button" class:active={currentSection===section.id} aria-pressed={currentSection===section.id} onclick={()=>openTab(section.tab)} disabled={saving||profileRetryLocked}>
        <span class="centre-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={section.icon}/></svg></span><span class="centre-section-copy"><strong>{section.title}</strong><small>{section.summary}</small></span>
      </button>
    {/each}
  </nav>
  <div class="centre-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/></svg><input type="search" aria-label="Search Control Centre" placeholder="Find settings, roles or tools…" bind:value={centreSearch} disabled={saving||profileRetryLocked}/>{#if centreSearch}<button type="button" class="centre-clear" aria-label="Clear Control Centre search" onclick={()=>centreSearch=''}>×</button>{/if}</div>
  {#if centreSearch.trim()}
    <section class="panel centre-search-results" aria-label="Control Centre search results"><p class="centre-label" aria-live="polite">{matchingActions.length} matches</p><div class="centre-action-grid">{#each matchingActions as action (action.title)}<button type="button" class="centre-action" onclick={()=>openAction(action)} disabled={saving||profileRetryLocked}><span><strong>{action.title}</strong><small>{action.description}</small></span><span aria-hidden="true">›</span></button>{:else}<p>No settings or tools match your search.</p>{/each}</div></section>
  {/if}
  {#if currentSection==='staff'}
    <div class="sa-metrics centre-metrics">
      <article class="sa-metric"><span>Profiles loaded</span><strong>{users.length}</strong></article>
      <article class="sa-metric"><span>Active</span><strong>{activeCount}</strong></article>
      <article class="sa-metric"><span>Inactive</span><strong>{inactiveCount}</strong></article>
      <article class="sa-metric"><span>Protected admins</span><strong>{superAdminCount}</strong></article>
    </div>
    <nav class="sa-tabs centre-subnav" aria-label="Staff & Access tools"><button class:active={activeTab==='users'} aria-pressed={activeTab==='users'} onclick={()=>openTab('users')} disabled={saving||profileRetryLocked}>User management</button><button class:active={activeTab==='add'} aria-pressed={activeTab==='add'} onclick={()=>openTab('add')} disabled={saving||profileRetryLocked}>+ Link existing user</button></nav>
  {:else if currentSection==='integrations'}
    <nav class="sa-tabs centre-subnav" aria-label="Integration tools"><button class:active={activeTab==='integrations'} aria-pressed={activeTab==='integrations'} onclick={()=>openTab('integrations')} disabled={saving||profileRetryLocked}>Connections</button><button class:active={activeTab==='qr'} aria-pressed={activeTab==='qr'} onclick={()=>openTab('qr')} disabled={saving||profileRetryLocked}>QR manager</button></nav>
  {/if}
  {#if activeTab === 'users'}
    {#key actorUid}<OwnSuperAdminPhone {actorUid} disabled={saving||profileRetryLocked}/>{/key}
    <section class="panel sa-panel">
      <div class="sa-panel-head"><div><h2>User profiles</h2><p>Only profile records linked to a Firebase Authentication UID are shown.</p></div><span class="muted">{filteredUsers.length} shown</span></div>
      <div class="sa-filters">
        <input class="search-input" bind:value={searchText} oninput={resetUsersPage} placeholder="Search name, email, phone or UID…" aria-label="Search users"/>
        <select bind:value={roleFilter} onchange={resetUsersPage} aria-label="Filter by role"><option value="all">All roles</option>{#each roles as role}<option value={role.value}>{role.label}</option>{/each}<option value="super_admin">Super Admin</option></select>
        <select bind:value={statusFilter} onchange={resetUsersPage} aria-label="Filter by status"><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select>
      </div>
      <RecordPager page={currentUsersPage} {pageSize} total={filteredUsers.length} onPage={(next)=>userPage=next} label="users"/><div class="sa-profile-grid">{#each visibleUsers as user(user.uid)}<article class="sa-profile-card"><div class="sa-profile-main"><span class="sa-profile-avatar">{(user.displayName||'U').charAt(0).toUpperCase()}</span><div><strong>{user.displayName||'Unnamed user'}</strong><small>{user.email||'No email'}</small><small>{user.uid}</small></div></div><div class="sa-profile-tags"><span class="role-pill">{roleLabel(user.role)}</span><span class:inactive={user.status!=='active'} class="status-pill">{user.status}</span><small>{dateLabel(user.updatedAt??user.createdAt)}</small></div><div class="sa-profile-actions">{#if user.role==='super_admin'}<span class="protected-label">Protected</span>{:else if user.uid===actorUid}<span class="protected-label">You</span>{:else}<button class="secondary small-button" onclick={()=>{startEdit(user);void tick().then(()=>document.querySelector('.super-admin-module .sa-edit-panel')?.scrollIntoView({block:'start'}));}} disabled={saving||profileRetryLocked} aria-label={`Manage ${user.displayName||'user'}`}>Manage</button>{/if}</div></article>{:else}<div class="empty-cell">No matching user profiles.</div>{/each}</div><RecordPager page={currentUsersPage} {pageSize} total={filteredUsers.length} onPage={(next)=>userPage=next} label="users"/>
      <p class="sa-footnote">Profiles are never deleted here. Set a profile to Inactive to suspend WELLWITH OS access. Authentication accounts and passwords are managed separately in Firebase Console.</p>
    </section>

    {#if editing}
      <section class="panel sa-edit-panel">
        <div class="sa-panel-head"><div><h2>Manage {editing.displayName}</h2><p>{editing.uid}</p></div><button class="text-button" onclick={cancelEdit} disabled={saving||profileRetryLocked}>Close</button></div>
        <div class="sa-form-grid">
          <label>Display name<input bind:value={editName} disabled={saving||profileRetryLocked}/></label>
          <label>Email<input type="email" bind:value={editEmail} disabled={saving||profileRetryLocked}/></label>
          <label>Phone<input bind:value={editPhone} disabled={saving||profileRetryLocked}/></label>
          <label>Department<input bind:value={editDepartment} disabled={saving||profileRetryLocked}/></label>
          <label>Role<select bind:value={editRole} disabled={saving||profileRetryLocked}>{#each roles as role}<option value={role.value}>{role.label}</option>{/each}</select></label>
          <label>Account status<select bind:value={editStatus} disabled={saving||profileRetryLocked}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        </div>
        <div class="sa-edit-actions"><button class="secondary" onclick={cancelEdit} disabled={saving||profileRetryLocked}>Cancel</button><button class="primary" onclick={saveEdit} disabled={saving}>{saving ? 'Saving…' : profileRetryLocked ? 'Retry exact user changes' : 'Save user changes'}</button></div>
      </section>
    {/if}
  {:else if activeTab === 'add'}
    <section class="panel sa-panel">
      <div class="sa-panel-head"><div><h2>Link an existing Firebase user</h2><p>Create the WELLWITH OS profile for an account already created in Firebase Authentication.</p></div><span class="role-pill">Profile only</span></div>
      <div class="sa-instructions"><b>Before you start</b><ol><li>Open Firebase Console → Authentication → Users.</li><li>Create the user's sign-in account there, or select an existing account.</li><li>Copy the exact UID and enter it below.</li></ol><small>Do not ask users to share passwords. This form never creates or stores credentials.</small></div>
      <div class="sa-form-grid">
        <label class="wide">Firebase Authentication UID *<input bind:value={newUser.uid} disabled={saving||profileRetryLocked} placeholder="Paste the exact Authentication UID" autocomplete="off"/></label>
        <label>Display name *<input bind:value={newUser.displayName} disabled={saving||profileRetryLocked} placeholder="Employee / user name"/></label>
        <label>Email *<input type="email" bind:value={newUser.email} disabled={saving||profileRetryLocked} placeholder="Existing Auth account email"/></label>
        <label>Phone<input bind:value={newUser.phone} disabled={saving||profileRetryLocked} placeholder="Mobile number"/></label>
        <label>Department<input bind:value={newUser.department} disabled={saving||profileRetryLocked} placeholder="Store Operations, Accounts…"/></label>
        <label>Assigned role<select bind:value={newUser.role} disabled={saving||profileRetryLocked}>{#each roles as role}<option value={role.value}>{role.label}</option>{/each}</select></label>
      </div>
      <div class="sa-edit-actions"><button class="secondary" onclick={() => newUser = emptyNew()} disabled={saving||profileRetryLocked}>Clear form</button><button class="primary" onclick={createProfile} disabled={saving}>{saving ? 'Creating profile…' : profileRetryLocked ? 'Retry exact profile link' : 'Create user profile'}</button></div>
    </section>
  {:else if activeTab === 'qr'}
    {#key actorUid}<QrCodeManager {actorUid}/>{/key}
  {:else if activeTab === 'audit'}
    <section class="panel sa-panel">
      <div class="sa-panel-head"><div><h2>Administrative audit log</h2><p>Append-only history of user profile creation and changes.</p></div>{#if auditLoaded}<span class="muted">{audit.length} loaded records (max 150)</span>{/if}</div>
      {#if auditLoading}<p class="muted" role="status">Loading administrative audit history…</p>{:else if !auditLoaded}<p class="muted" role="status">{auditError||"Audit history has not been loaded."}</p><button class="secondary" onclick={()=>void loadAudit()} disabled={loading}>Retry audit history</button>{:else}
      <input class="audit-search" aria-label="Search administrative audit" placeholder="Search user, actor or action…" bind:value={auditSearch} oninput={()=>auditPage=1}/><RecordPager page={currentAuditPage} {pageSize} total={filteredAudit.length} onPage={(next)=>auditPage=next} label="audit records"/><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Date & time</th><th>Action</th><th>User</th><th>Performed by</th><th>Summary</th></tr></thead><tbody>
        {#each visibleAudit as record (record.id)}
          <tr><td>{dateLabel(record.createdAt)}</td><td><span class="role-pill">{record.action.replace(/_/g, ' ')}</span></td><td><strong>{record.entityLabel || record.entityId}</strong><small>{record.entityId}</small></td><td>{record.actorName || record.actorUid}</td><td>{record.summary}</td></tr>
        {:else}<tr><td colspan="5" class="empty-cell">No administrative audit entries yet. New user profile actions will appear here.</td></tr>{/each}
      </tbody></table></div><RecordPager page={currentAuditPage} {pageSize} total={filteredAudit.length} onPage={(next)=>auditPage=next} label="audit records"/>{/if}
      <p class="sa-footnote">Audit records are append-only in the application. This V1 log covers user administration only; it is not yet a full audit trail of every transaction in the business.</p><div class="sa-protection"><div><b>Root Super Admin protection</b><p>The active Super Admin profile cannot be edited or deactivated here. Profiles are deactivated rather than deleted. Authentication accounts remain managed separately in Firebase Console; this screen never handles passwords.</p></div><span class="status-pill">Protected</span></div>
    </section>
  {:else if activeTab==='development'}
    {#key actorUid}
      {#await import('./DevelopmentControlCentre.svelte')}<p role="status">Opening Development Control Centre…</p>{:then loaded}<loaded.default/>{:catch}<p role="alert">Development Control Centre could not load. Reopen the section to retry.</p>{/await}
    {/key}
  {:else if activeTab==='roles'}
    <section class="panel sa-panel centre-module-panel">
      <div class="sa-panel-head"><div><h2>Module Manager</h2><p>Read-only application navigation access for each standard role.</p></div><span class="role-pill">Read-only</span></div>
      <div class="centre-role-select"><label>Standard role<select bind:value={selectedRole} onchange={()=>moduleSearch=''}>{#each Object.entries(ROLE_LABELS) as [value,label]}<option value={value}>{label}</option>{/each}</select></label><label>Find module<input type="search" bind:value={moduleSearch} placeholder="Search module access" /></label></div>
      <p class="centre-role-description">{ROLE_DESCRIPTIONS[selectedRole]}</p>
      <p class="centre-label" aria-live="polite">{selectedModules.length} of {getRoleModules(selectedRole).length} allowed modules</p>
      <div class="centre-module-grid">{#each selectedModules as key (key)}<span class="centre-module-access"><b aria-hidden="true">✓</b>{accessModuleLabels[key]}</span>{:else}<p>No matching allowed modules.</p>{/each}</div>
      <p class="sa-footnote">This reflects the application's current role-based module access; some modules consolidate into a single workspace. It does not assert database permissions, action-level authority or unrestricted data access. Custom roles, module toggles and action-level permission editing are not available here.</p>
    </section>
  {:else}
    <section class="panel sa-panel centre-workspace">
      <div class="sa-panel-head"><div><h2>{sections.find(section=>section.id===currentSection)?.title}</h2><p>Open the existing workspace to review or manage its settings.</p></div></div>
      <div class="centre-action-grid">{#each actions.filter(action=>action.section===currentSection&&(!action.module||canAccessModule('super_admin',action.module))) as action (action.title)}<button type="button" class="centre-action" onclick={()=>openAction(action)} disabled={saving||profileRetryLocked}><span><strong>{action.title}</strong><small>{action.description}</small></span><span aria-hidden="true">›</span></button>{/each}</div>
      <p class="sa-footnote">Existing workspace permissions and confirmation steps still apply. Connection status and automation activation are checked in those workspaces, not inferred here.</p>
    </section>
  {/if}
{/if}
</div>
