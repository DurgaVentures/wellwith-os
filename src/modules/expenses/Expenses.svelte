<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { addDoc, collection, doc, getDoc, getDocs, limit, orderBy, query, runTransaction, serverTimestamp, updateDoc } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type PaymentMode = 'Cash' | 'UPI' | 'Bank transfer' | 'Card' | 'Cheque';
  type Expense = {
    id: string; expenseNo: string; expenseDate: string; category: string; description: string;
    businessUnit?: string; subcategory?: string; allocationType?: string; exhibitionId?: string; exhibitionName?: string; activityReference?: string; expenseNature?: 'operating'|'capital'; ledgerAccountCode?: string; paymentStatus?: 'paid'|'partially_paid'|'unpaid'; paidAmount?: number; outstandingAmount?: number;
    vendorName: string; vendorGstin: string; vendorStateCode: string; supplierInvoiceNo: string;
    amountEntered: number; amountIncludesGst: boolean; taxableAmount: number; gstRate: number;
    gstAmount: number; cgstAmount: number; sgstAmount: number; igstAmount: number;
    itcEligible: boolean; itcAmount: number; totalAmount: number; paymentMode: PaymentMode;
    paymentReference: string; attachmentUrl: string; notes: string; status: string; reviewStatus: string; reviewNote: string; createdAt?: unknown;
  };
  type ExpenseForm = {
    expenseDate: string; businessUnit: string; category: string; subcategory: string; allocationType: string; exhibitionId: string; activityReference: string; description: string; vendorName: string; vendorGstin: string;
    vendorStateCode: string; supplierInvoiceNo: string; amountEntered: string; amountIncludesGst: boolean; expenseNature: 'operating'|'capital'; ledgerAccountCode: string; paidAmount: string;
    gstRate: string; itcEligible: boolean; paymentMode: PaymentMode; paymentReference: string;
    attachmentUrl: string; notes: string;
  };
  const expenseTaxonomy: Record<string, { label: string; subcategories: string[] }[]> = {
    store: [{label:'Premises & utilities',subcategories:['Shop rent','Electricity','Internet & telephone','Water & utilities']},{label:'People & handling',subcategories:['Staff salaries & wages','Store handling','Loading & unloading','Cleaning']},{label:'Operations',subcategories:['Consumables','Local transport','Repairs & maintenance','Other store expense']}],
    online: [{label:'Shipping & returns',subcategories:['Courier / shipping','COD charges','RTO charges','Return / refund handling']},{label:'Order processing',subcategories:['Packaging material','Payment gateway fees','Marketplace fees','Other online expense']}],
    exhibition: [{label:'Event & venue',subcategories:['Stall rent','Registration / participation fee','Electricity / venue charges','Promotional material']},{label:'Travel & logistics',subcategories:['Petrol / fuel','Intercity transport','Local transport','Parking & tolls','Loading & unloading','Local labour']},{label:'Team & stay',subcategories:['Food','Accommodation / stay','Other exhibition expense']}],
    administration: [{label:'Professional & compliance',subcategories:['Accounting fees','Professional fees','Legal fees','GST / compliance']},{label:'Finance & systems',subcategories:['Bank charges','Software & subscriptions','Office supplies','Insurance']}],
    general: [{label:'Shared overheads',subcategories:['Shared salaries','Shared utilities','Shared travel','General repairs','Insurance','Miscellaneous']}]
  };
  const businessUnits = [{value:'store',label:'Store'},{value:'online',label:'Online'},{value:'exhibition',label:'Exhibition'},{value:'administration',label:'Administration'},{value:'general',label:'General / shared'}];
  const categories = [...new Set(Object.values(expenseTaxonomy).flatMap(groups => groups.map(g => g.label)))];
  type StoredExpenseCategory = { id: string; businessUnit: string; category: string; subcategories: string[] };
  let customExpenseCategories = $state<StoredExpenseCategory[]>([]);
  let addingCategory = $state(false);
  let addingSubcategory = $state(false);
  let newCategoryName = $state('');
  let newSubcategoryName = $state('');
  const categoryGroupsFor = (unit: string) => {
    const groups = (expenseTaxonomy[unit] ?? []).map(group => ({ label: group.label, subcategories: [...group.subcategories] }));
    for (const saved of customExpenseCategories.filter(item => item.businessUnit === unit)) {
      const existing = groups.find(group => group.label.toLowerCase() === saved.category.toLowerCase());
      if (existing) existing.subcategories = [...new Set([...existing.subcategories, ...saved.subcategories])];
      else groups.push({ label: saved.category, subcategories: [...saved.subcategories] });
    }
    return groups.sort((a,b)=>a.label.localeCompare(b.label));
  };
  const subcategoriesFor = (unit: string, category: string) => categoryGroupsFor(unit).find(g => g.label === category)?.subcategories ?? [];
  const categoryDocId = (unit: string, category: string) => {
    const slug = category.trim().toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
    return `${unit}__${slug}`;
  };
  type ExhibitionOption = { id: string; eventName: string; startDate?: string; endDate?: string; status?: string; isPosConfig?: boolean };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const emptyForm = (): ExpenseForm => ({
    expenseDate: today(), businessUnit: 'general', category: 'Shared overheads', subcategory: 'Miscellaneous', allocationType: 'shared', exhibitionId: '', activityReference: '', description: '', vendorName: '', vendorGstin: '',
    vendorStateCode: '', supplierInvoiceNo: '', amountEntered: '', amountIncludesGst: true, expenseNature: 'operating', ledgerAccountCode: '', paidAmount: '',
    gstRate: '0', itcEligible: false, paymentMode: 'UPI', paymentReference: '', attachmentUrl: '', notes: ''
  });
  let expenses = $state<Expense[]>([]);
  let exhibitionOptions = $state<ExhibitionOption[]>([]);
  let form = $state<ExpenseForm>(emptyForm());
  let loading = $state(true);
  let authorized = $state(false);
  let saving = $state(false);
  let canReview = $state(false);
  let showForm = $state(false);
  let error = $state('');
  let notice = $state('');
  let searchText = $state('');
  let categoryFilter = $state('all');
  let businessUnitFilter = $state('all');
  let allocationFilter = $state('all');
  let paymentFilter = $state('all');
  let fromDate = $state('');
  let toDate = $state('');
  let businessStateCode = $state('29');
  let businessStateName = $state('Karnataka');

  const num = (v: unknown) => Number(v ?? 0) || 0;
  const money = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(v) ? v : 0);
  const visibleExpenses = $derived(expenses.filter(e => {
    const haystack = `${e.expenseNo} ${e.category} ${e.description} ${e.vendorName} ${e.vendorGstin} ${e.supplierInvoiceNo} ${e.paymentReference}`.toLowerCase();
    return (!searchText.trim() || haystack.includes(searchText.trim().toLowerCase()))
      && (categoryFilter === 'all' || e.category === categoryFilter)
      && (businessUnitFilter === 'all' || (e.businessUnit ?? 'general') === businessUnitFilter)
      && (allocationFilter === 'all' || (e.allocationType ?? 'shared') === allocationFilter)
      && (paymentFilter === 'all' || e.paymentMode === paymentFilter)
      && (!fromDate || e.expenseDate >= fromDate)
      && (!toDate || e.expenseDate <= toDate);
  }));
  const totalAll = $derived(expenses.reduce((a, e) => a + num(e.totalAmount), 0));
  const itcAll = $derived(expenses.reduce((a, e) => a + num(e.itcAmount), 0));
  const currentMonth = today().slice(0, 7);
  const totalMonth = $derived(expenses.filter(e => e.expenseDate?.slice(0, 7) === currentMonth).reduce((a, e) => a + num(e.totalAmount), 0));
  const totalVisible = $derived(visibleExpenses.reduce((a, e) => a + num(e.totalAmount), 0));
  const enteredAmount = $derived(Math.max(0, num(form.amountEntered)));
  const rate = $derived(Math.max(0, num(form.gstRate)));
  const previewTaxable = $derived(form.amountIncludesGst && rate > 0 ? enteredAmount / (1 + rate / 100) : enteredAmount);
  const previewGst = $derived(form.amountIncludesGst ? enteredAmount - previewTaxable : enteredAmount * rate / 100);
  const previewTotal = $derived(form.amountIncludesGst ? enteredAmount : enteredAmount + previewGst);
  const previewSameState = $derived((form.vendorStateCode || businessStateCode) === businessStateCode);

  function clearFilters() { searchText = ''; categoryFilter = 'all'; businessUnitFilter = 'all'; allocationFilter = 'all'; paymentFilter = 'all'; fromDate = ''; toDate = ''; }
  function changeBusinessUnit(value: string) { form.businessUnit=value; const first=expenseTaxonomy[value]?.[0]; form.category=first?.label??''; form.subcategory=first?.subcategories[0]??''; form.exhibitionId=''; form.allocationType=value==='general'?'shared':'direct'; }
  function changeExpenseCategory(value: string) { form.category=value; form.subcategory=subcategoriesFor(form.businessUnit,value)[0]??''; addingSubcategory=false; }
  async function saveCustomCategory() {
    const category=newCategoryName.trim().replace(/\\s+/g,' ');
    if(!db||!auth?.currentUser||!canReview){error='Only finance management roles can manage expense categories.';return;}
    if(category.length<2||category.length>60){error='Category name must be 2–60 characters.';return;}
    const userId=auth.currentUser.uid;
    const id=categoryDocId(form.businessUnit,category);
    if(id.endsWith('__')){error='Enter a valid category name.';return;}
    error='';notice='';
    try{
      const ref=doc(db,'expenseCategories',id);
      await runTransaction(db,async tx=>{
        const current=await tx.get(ref);
        if(current.exists()){
          if(String(current.data().category??'').toLowerCase()!==category.toLowerCase())throw new Error('This category conflicts with an existing category name. Choose a different name.');
          throw new Error('This category already exists for this business activity.');
        }
        tx.set(ref,{businessUnit:form.businessUnit,category,subcategories:[],createdAt:serverTimestamp(),createdBy:userId,updatedAt:serverTimestamp(),updatedBy:userId});
      });
      customExpenseCategories=[...customExpenseCategories,{id,businessUnit:form.businessUnit,category,subcategories:[]}];
      form.category=category;form.subcategory='';newCategoryName='';addingCategory=false;
      notice=`Category “${category}” saved for future expense entries.`;
    }catch(e){error=e instanceof Error?e.message:'Unable to save category.';}
  }
  async function saveCustomSubcategory() {
    const subcategory=newSubcategoryName.trim().replace(/\\s+/g,' ');
    if(!db||!auth?.currentUser||!canReview){error='Only finance management roles can manage expense categories.';return;}
    if(!form.category){error='Select a category first.';return;}
    if(subcategory.length<2||subcategory.length>60){error='Subcategory name must be 2–60 characters.';return;}
    const userId=auth.currentUser.uid;
    const id=categoryDocId(form.businessUnit,form.category);
    error='';notice='';
    try{
      const ref=doc(db,'expenseCategories',id);
      await runTransaction(db,async tx=>{
        const current=await tx.get(ref);
        const data=current.exists()?current.data():null;
        const existing=Array.isArray(data?.subcategories)?data.subcategories.map(String):[];
        if(existing.some(value=>value.toLowerCase()===subcategory.toLowerCase()))throw new Error('This subcategory already exists.');
        tx.set(ref,{businessUnit:form.businessUnit,category:form.category,subcategories:[...existing,subcategory],...(current.exists()?{}:{createdAt:serverTimestamp(),createdBy:userId}),updatedAt:serverTimestamp(),updatedBy:userId},{merge:true});
      });
      customExpenseCategories=[...customExpenseCategories.filter(item=>item.id!==id),{id,businessUnit:form.businessUnit,category:form.category,subcategories:[...subcategoriesFor(form.businessUnit,form.category),subcategory]}];
      form.subcategory=subcategory;newSubcategoryName='';addingSubcategory=false;
      notice=`Subcategory “${subcategory}” saved for future expense entries.`;
    }catch(e){error=e instanceof Error?e.message:'Unable to save subcategory.';}
  }
  function openForm() { form = emptyForm(); showForm = true; error = ''; notice = ''; }
  function fmtDate(v: string) { if (!v) return '—'; const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-IN'); }
  function escapeCsv(v: unknown) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
  function exportCsv() {
    const rows = [
      ['Expense No', 'Date', 'Business Activity', 'Category', 'Subcategory', 'Allocation', 'Nature', 'Ledger Account', 'Payment Status', 'Paid Amount', 'Outstanding', 'Exhibition', 'Activity Ref', 'Description', 'Payee', 'Vendor GSTIN', 'Invoice Ref', 'Taxable', 'GST Rate', 'GST', 'ITC Eligible', 'ITC Amount', 'Total', 'Payment Mode', 'Payment Ref'],
      ...visibleExpenses.map(e => [e.expenseNo, e.expenseDate, e.businessUnit ?? 'general', e.category, e.subcategory ?? 'Legacy / unclassified', e.allocationType ?? 'shared', e.expenseNature ?? 'operating', e.ledgerAccountCode ?? '', e.paymentStatus ?? 'legacy', e.paidAmount ?? e.totalAmount, e.outstandingAmount ?? 0, e.exhibitionName ?? '', e.activityReference ?? '', e.description, e.vendorName, e.vendorGstin, e.supplierInvoiceNo, e.taxableAmount, e.gstRate, e.gstAmount, e.itcEligible ? 'Yes' : 'No', e.itcAmount, e.totalAmount, e.paymentMode, e.paymentReference])
    ];
    const csv = rows.map(row => row.map(escapeCsv).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `wellwith-expenses-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  async function load() {
    loading = true; error = '';
    if (!db || !auth?.currentUser) { authorized = false; loading = false; error = 'Sign in with an active WELLWITH OS account assigned to this module.'; return; }
    try {
      const profile = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (!profile.exists() || !canAccessModule(profile.data().role, 'expenses') || profile.data().status !== 'active') throw new Error('Your assigned role does not have access to this module.');
      authorized = true;
      canReview = ['super_admin','owner','manager','accounts'].includes(String(profile.data().role));
      const [snapshot, settings, categorySnapshot] = await Promise.all([
        getDocs(query(collection(db, 'expenses'), orderBy('expenseDate', 'desc'), limit(1000))),
        getDoc(doc(db, 'businessSettings', 'invoice')),
        getDocs(collection(db, 'expenseCategories')).catch(() => null)
      ]);
      customExpenseCategories = categorySnapshot ? categorySnapshot.docs.map(d => ({id:d.id,businessUnit:String(d.data().businessUnit ?? 'general'),category:String(d.data().category ?? ''),subcategories:Array.isArray(d.data().subcategories)?d.data().subcategories.map(String):[]})).filter(item=>item.category) : [];
      expenses = snapshot.docs.map(d => {
        const v = d.data();
        return {
          id: d.id, expenseNo: String(v.expenseNo ?? d.id), expenseDate: String(v.expenseDate ?? ''),
          category: String(v.category ?? 'Other'), businessUnit: String(v.businessUnit ?? 'general'), subcategory: String(v.subcategory ?? 'Legacy / unclassified'), allocationType: String(v.allocationType ?? 'shared'), expenseNature: (v.expenseNature === 'capital' ? 'capital' : 'operating'), ledgerAccountCode: String(v.ledgerAccountCode ?? ''), paymentStatus: (v.paymentStatus === 'unpaid' || v.paymentStatus === 'partially_paid' ? v.paymentStatus : 'paid'), paidAmount: v.paidAmount === undefined ? num(v.totalAmount) : num(v.paidAmount), outstandingAmount: v.outstandingAmount === undefined ? 0 : num(v.outstandingAmount), exhibitionId: String(v.exhibitionId ?? ''), exhibitionName: String(v.exhibitionName ?? ''), activityReference: String(v.activityReference ?? ''), description: String(v.description ?? ''), vendorName: String(v.vendorName ?? ''),
          vendorGstin: String(v.vendorGstin ?? ''), vendorStateCode: String(v.vendorStateCode ?? ''), supplierInvoiceNo: String(v.supplierInvoiceNo ?? ''),
          amountEntered: num(v.amountEntered), amountIncludesGst: Boolean(v.amountIncludesGst), taxableAmount: num(v.taxableAmount), gstRate: num(v.gstRate),
          gstAmount: num(v.gstAmount), cgstAmount: num(v.cgstAmount), sgstAmount: num(v.sgstAmount), igstAmount: num(v.igstAmount),
          itcEligible: Boolean(v.itcEligible), itcAmount: num(v.itcAmount), totalAmount: num(v.totalAmount), paymentMode: (v.paymentMode ?? 'UPI') as PaymentMode,
          paymentReference: String(v.paymentReference ?? ''), attachmentUrl: String(v.attachmentUrl ?? ''), notes: String(v.notes ?? ''), status: String(v.status ?? 'paid'), reviewStatus: String(v.reviewStatus ?? 'legacy_unreviewed'), reviewNote: String(v.reviewNote ?? ''), createdAt: v.createdAt
        } satisfies Expense;
      });
      if (settings.exists()) {
        businessStateCode = String(settings.data().stateCode ?? '29');
        businessStateName = String(settings.data().stateName ?? 'Karnataka');
      }
      try {
        const eventSnapshot = await getDocs(collection(db, 'exhibitionEvents'));
        const options: ExhibitionOption[] = eventSnapshot.docs.map(d => ({
          id: d.id,
          eventName: String(d.data().eventName ?? d.data().name ?? d.id),
          startDate: String(d.data().startDate ?? ''),
          endDate: String(d.data().endDate ?? ''),
          status: String(d.data().status ?? '')
        }));
        const active = settings.exists() ? settings.data().activeExhibition as Record<string, unknown> | undefined : undefined;
        if (active?.enabled === true && String(active.name ?? '').trim() && String(active.startDate ?? '') && String(active.endDate ?? '')) {
          const activeName = String(active.name).trim();
          const alreadyListed = options.some(e =>
            e.eventName.trim().toLowerCase() === activeName.toLowerCase() &&
            e.startDate === String(active.startDate) &&
            e.endDate === String(active.endDate)
          );
          if (!alreadyListed) {
            options.push({
              id: '__pos_active_exhibition__',
              eventName: activeName,
              startDate: String(active.startDate),
              endDate: String(active.endDate),
              status: 'active',
              isPosConfig: true
            });
          }
        }
        exhibitionOptions = options.sort((a,b)=>(b.startDate ?? '').localeCompare(a.startDate ?? ''));
      } catch (eventError) {
        exhibitionOptions = [];
        console.warn('Unable to load exhibition event options for expenses:', eventError);
      }
    } catch (e) { authorized = false; error = e instanceof Error ? e.message : 'Unable to load expenses.'; }
    finally { loading = false; }
  }

  async function saveExpense() {
    error = ''; notice = '';
    if (!db || !auth?.currentUser || !authorized) { error = 'An active WELLWITH OS profile with access to this module is required.'; return; }
    if (!form.description.trim()) { error = 'Enter an expense description.'; return; }
    if (enteredAmount <= 0) { error = 'Enter an amount greater than zero.'; return; }
    if (!form.expenseDate) { error = 'Select the expense date.'; return; }
    if (!form.businessUnit || !form.category) { error='Select business activity and category.'; return; }
    if (form.businessUnit==='exhibition' && form.allocationType==='direct' && !form.exhibitionId) { error='Select the exhibition linked to this direct expense.'; return; }
    if (![0, 5, 12, 18, 28].includes(rate)) { error = 'GST rate must be 0%, 5%, 12%, 18% or 28%.'; return; }
    const gstin = form.vendorGstin.trim().toUpperCase();
    if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) { error = 'Enter a valid-format 15-character vendor GSTIN.'; return; }
    if (rate > 0 && !form.vendorStateCode.trim()) { error = 'Enter the vendor state code to calculate CGST/SGST or IGST correctly.'; return; }
    if (gstin && form.vendorStateCode.trim() && gstin.slice(0,2) !== form.vendorStateCode.trim()) { error = 'Vendor GSTIN state code does not match the vendor state code.'; return; }
    if (form.itcEligible && rate > 0 && !gstin) { error = 'Vendor GSTIN is required when marking input GST as ITC eligible.'; return; }
    if (form.attachmentUrl.trim() && !/^https:\/\//i.test(form.attachmentUrl.trim())) { error = 'Attachment reference must be an HTTPS URL.'; return; }
    const taxable = previewTaxable;
    const gst = previewGst;
    const total = previewTotal;
    const paidAmount = form.paidAmount.trim()==='' ? total : Number(form.paidAmount);
    if (!Number.isFinite(paidAmount) || paidAmount < 0 || paidAmount > total) { error='Amount paid must be between ₹0 and the total expense amount.'; return; }
    if (form.expenseNature==='capital') form.ledgerAccountCode='1500';
    const sameState = previewSameState;
    const cgst = sameState ? gst / 2 : 0;
    const sgst = sameState ? gst / 2 : 0;
    const igst = sameState ? 0 : gst;
    saving = true;
    try {
      const dateCode = form.expenseDate.replace(/-/g, '');
      const expenseNo = `EXP-${dateCode}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const selectedExhibition = exhibitionOptions.find(e => e.id === form.exhibitionId);
      await addDoc(collection(db, 'expenses'), {
        expenseNo, expenseDate: form.expenseDate, businessUnit: form.businessUnit, category: form.category, subcategory: form.subcategory, allocationType: form.allocationType,
        expenseNature: form.expenseNature, ledgerAccountCode: form.expenseNature==='capital'?'1500':form.ledgerAccountCode, paymentStatus: paidAmount >= total ? 'paid' : paidAmount > 0 ? 'partially_paid' : 'unpaid', paidAmount: Number(paidAmount.toFixed(2)), outstandingAmount: Number((total-paidAmount).toFixed(2)),
        exhibitionId: form.businessUnit==='exhibition' && form.allocationType==='direct' ? form.exhibitionId : '', exhibitionName: selectedExhibition?.eventName ?? '', activityReference: form.activityReference.trim(), description: form.description.trim(),
        vendorName: form.vendorName.trim(), vendorGstin: gstin, vendorStateCode: form.vendorStateCode.trim(),
        supplierInvoiceNo: form.supplierInvoiceNo.trim(), amountEntered: enteredAmount, amountIncludesGst: form.amountIncludesGst,
        taxableAmount: Number(taxable.toFixed(2)), gstRate: rate, gstAmount: Number(gst.toFixed(2)),
        cgstAmount: Number(cgst.toFixed(2)), sgstAmount: Number(sgst.toFixed(2)), igstAmount: Number(igst.toFixed(2)),
        itcEligible: Boolean(form.itcEligible && rate > 0), itcAmount: Number((form.itcEligible ? gst : 0).toFixed(2)),
        totalAmount: Number(total.toFixed(2)), paymentMode: form.paymentMode, paymentReference: form.paymentReference.trim(),
        attachmentUrl: form.attachmentUrl.trim(), attachments: [], reviewStatus: 'pending_review', reviewNote: '', notes: form.notes.trim(), status: paidAmount >= total ? 'paid' : 'unpaid',
        createdAt: serverTimestamp(), createdBy: auth.currentUser.uid
      });
      notice = `Expense ${expenseNo} recorded successfully.`;
      showForm = false; form = emptyForm(); await load();
    } catch (e) { error = e instanceof Error ? e.message : 'Unable to record expense.'; }
    finally { saving = false; }
  }

  async function reviewExpense(expense:Expense,decision:'approved'|'rejected'){
    if(!db||!auth?.currentUser||!canReview)return;
    let note='';
    if(decision==='approved'&&!expense.attachmentUrl&&!expense.supplierInvoiceNo&&!expense.paymentReference){error='Add an external document URL, supplier invoice / receipt number, or payment reference before approving this expense.';return;}
    if(decision==='rejected'){note=window.prompt('Enter the reason for rejecting this expense:')?.trim()??'';if(!note){error='A rejection reason is required.';return;}}
    error='';notice='';
    try{
      await updateDoc(doc(db,'expenses',expense.id),{reviewStatus:decision,reviewNote:note,reviewedAt:serverTimestamp(),reviewedBy:auth.currentUser.uid,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
      notice=`${expense.expenseNo} marked ${decision}.`;await load();
    }catch(e){error=e instanceof Error?e.message:'Unable to save expense review.';}
  }

  if (auth) observeComponentAuth(auth, () => void load());
  else { loading = false; error = 'Firebase Authentication is not configured.'; }
</script>

<svelte:head><title>Expenses · WELLWITH OS</title></svelte:head>
<div class="page-heading"><div><p class="eyebrow">FINANCE & PEOPLE</p><h1>Expenses</h1><p class="muted">Quickly record store, online, exhibition and other business expenses.</p></div><button class="primary" onclick={openForm}>＋ Record expense</button></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading expense register…</div>{:else if !authorized}<div class="panel empty">Expense access unavailable. Check your assigned role and Firestore permissions.</div>{:else}
<div class="stats">
  <div class="stat"><span>Expenses this month</span><strong>{money(totalMonth)}</strong></div>
  <div class="stat"><span>Total recorded expenses</span><strong>{money(totalAll)}</strong></div>
  <div class="stat"><span>Input GST marked ITC eligible</span><strong>{money(itcAll)}</strong></div>
  <div class="stat"><span>Expense entries</span><strong>{expenses.length}</strong></div>
</div>
{#if showForm}
<section class="panel form-panel">
  <div class="panel-title"><div><h2>Record an expense</h2><p>Enter the date, activity, category, description and amount. Leave optional details alone if they do not apply.</p></div><button class="text-button" onclick={()=>showForm=false}>Close</button></div>
  <div class="form-grid">
    <label>Expense date *<input type="date" bind:value={form.expenseDate}/></label>
    <label>Business activity *<select value={form.businessUnit} onchange={(e)=>changeBusinessUnit(e.currentTarget.value)}>{#each businessUnits as unit}<option value={unit.value}>{unit.label}</option>{/each}</select></label>
    <label>Expense category *<div class="select-with-action"><select value={form.category} onchange={(e)=>changeExpenseCategory(e.currentTarget.value)}><option value="">Select category</option>{#each categoryGroupsFor(form.businessUnit) as group}<option value={group.label}>{group.label}</option>{/each}</select>{#if canReview}<button type="button" class="text-button add-inline" onclick={()=>{addingCategory=!addingCategory;addingSubcategory=false;}}>＋ Add</button>{/if}</div></label>
    <label class="wide">Description *<input bind:value={form.description} placeholder="e.g. Shop rent, electricity bill, exhibition stall"/></label>
    <label>Amount (₹) *<input type="number" min="0" step="0.01" bind:value={form.amountEntered} placeholder="Enter amount"/></label>
    <details class="advanced wide">
      <summary>More details (optional) — GST, vendor, payment and accounting</summary>
      <div class="advanced-grid">
        <label>Subcategory<select bind:value={form.subcategory}><option value="">Not specified</option>{#each subcategoriesFor(form.businessUnit,form.category) as sub}<option value={sub}>{sub}</option>{/each}</select></label>
        {#if canReview}<div class="advanced-add"><span>Need another category?</span><button type="button" class="text-button" onclick={()=>{addingCategory=!addingCategory;addingSubcategory=false;}}>＋ Add category</button></div>{/if}
        {#if addingCategory}<div class="inline-category-editor"><label>New category name<input bind:value={newCategoryName} maxlength="60" placeholder="Enter category name"/></label><button type="button" class="primary" onclick={saveCustomCategory}>Save category</button><button type="button" class="text-button" onclick={()=>addingCategory=false}>Cancel</button></div>{/if}
        <label>Cost classification<select bind:value={form.allocationType}><option value='direct'>Direct expense</option><option value='shared'>Indirect / shared overhead</option></select></label>
        <label>Expense treatment<select bind:value={form.expenseNature}><option value='operating'>Normal business expense</option><option value='capital'>Asset purchase (capital)</option></select></label>
        {#if form.businessUnit==='exhibition' && form.allocationType==='direct'}<label>Link exhibition event<select bind:value={form.exhibitionId}><option value=''>Select exhibition</option>{#each exhibitionOptions as event}<option value={event.id}>{event.eventName}{event.isPosConfig ? ' · Active POS' : ''}{event.startDate ? ' · '+event.startDate : ''}</option>{/each}</select></label>{/if}
        {#if form.businessUnit==='online'}<label>Order / shipment reference<input bind:value={form.activityReference} placeholder="Optional order / COD / RTO reference"/></label>{/if}
        <label>Paid to / vendor<input bind:value={form.vendorName} placeholder="Vendor or person paid"/></label>
        <label>Payment mode<select bind:value={form.paymentMode}><option>Cash</option><option>UPI</option><option>Bank transfer</option><option>Card</option><option>Cheque</option></select></label>
        <label>Amount paid now (₹)<input type="number" min="0" max={previewTotal} step="0.01" bind:value={form.paidAmount} placeholder="Leave blank if fully paid"/></label>
        <label>Payment reference / UTR<input bind:value={form.paymentReference} placeholder="Optional"/></label>
        <label>Vendor GSTIN<input bind:value={form.vendorGstin} maxlength="15" placeholder="Optional GSTIN"/></label>
        <label>Vendor state code<input bind:value={form.vendorStateCode} maxlength="2" placeholder="Required only if GST applies"/></label>
        <label>Vendor invoice / receipt no.<input bind:value={form.supplierInvoiceNo} placeholder="Optional invoice reference"/></label>
        <label>GST rate<select bind:value={form.gstRate}><option value="0">No GST / not sure</option><option value="5">5%</option><option value="12">12%</option><option value="18">18%</option><option value="28">28%</option></select></label>
        <label>Amount entry<select bind:value={form.amountIncludesGst}><option value={true}>Amount includes GST</option><option value={false}>Amount before GST</option></select></label>
        <label class="wide check-row"><input type="checkbox" bind:checked={form.itcEligible}/> Mark GST as potentially eligible for input tax credit (ITC)</label>
        <label class="wide">Receipt / invoice attachment URL<input type="url" bind:value={form.attachmentUrl} placeholder="Optional HTTPS URL"/></label>
        <label class="wide">Notes<textarea bind:value={form.notes} placeholder="Additional reference or explanation"></textarea></label>
      </div>
    </details>
    <label class="wide">Description *<input bind:value={form.description} placeholder="e.g. November shop rent"/></label>
    <label>Paid to / vendor<input bind:value={form.vendorName} placeholder="Landlord / service provider"/></label>
    <label>Vendor GSTIN<input bind:value={form.vendorGstin} maxlength="15" placeholder="Optional GSTIN"/></label>
    <label>Vendor state code * when GST applies<input bind:value={form.vendorStateCode} maxlength="2" placeholder="Enter state code (e.g. 29)"/></label>
    <label>Vendor invoice / receipt no.<input bind:value={form.supplierInvoiceNo} placeholder="Invoice reference"/></label>
    <label>Amount (₹) *<input type="number" min="0" step="0.01" bind:value={form.amountEntered} placeholder="0.00"/></label>
    <label>GST rate<select bind:value={form.gstRate}><option value="0">No GST / exempt / unknown</option><option value="5">5%</option><option value="12">12%</option><option value="18">18%</option><option value="28">28%</option></select></label>
    <label>Amount entry<select bind:value={form.amountIncludesGst}><option value={true}>Amount includes GST</option><option value={false}>Amount before GST</option></select></label>
    <label>Payment mode<select bind:value={form.paymentMode}><option>Cash</option><option>UPI</option><option>Bank transfer</option><option>Card</option><option>Cheque</option></select></label>
    <label>Amount paid now (₹)<input type="number" min="0" max={previewTotal} step="0.01" bind:value={form.paidAmount} placeholder="Blank = fully paid"/></label>
    <label>Payment reference / UTR<input bind:value={form.paymentReference} placeholder="Optional transaction reference"/></label>
    <label class="wide check-row"><input type="checkbox" bind:checked={form.itcEligible}/> Mark GST as potentially eligible for input tax credit (ITC)</label>
    <label class="wide">Receipt / invoice attachment URL<input type="url" bind:value={form.attachmentUrl} placeholder="https://… (optional; URL only in V1)"/></label>
    <label class="wide">Notes<textarea bind:value={form.notes} placeholder="Additional reference or explanation"></textarea></label>
  </div>
  <div class="preview"><div><span>Taxable value</span><b>{money(previewTaxable)}</b></div><div><span>GST · {rate}%</span><b>{money(previewGst)}</b></div>{#if rate>0}<div><span>{previewSameState?`CGST + SGST · ${businessStateName}`:'IGST · Interstate'}</span><b>{money(previewGst)}</b></div>{/if}<div class="total"><span>Total expense</span><strong>{money(previewTotal)}</strong></div><div><span>Paid now</span><b>{money(form.paidAmount.trim()===''?previewTotal:Math.max(0,Math.min(previewTotal,num(form.paidAmount))))}</b></div><div><span>Outstanding payable</span><b>{money(Math.max(0,previewTotal-(form.paidAmount.trim()===''?previewTotal:Math.max(0,Math.min(previewTotal,num(form.paidAmount))))))}</b></div><p>Capital expenditure is recorded as a fixed asset; depreciation is not automated in this release. ITC recorded: {form.itcEligible?money(previewGst):money(0)} · ITC marking is a bookkeeping flag, not a determination of legal eligibility.</p></div>
  <div class="form-actions"><button class="secondary" onclick={()=>showForm=false}>Cancel</button><button class="primary" onclick={saveExpense} disabled={saving}>{saving?'Saving…':'Save expense'}</button></div>
</section>
{/if}
<div class="panel register-panel">
  <div class="panel-title"><div><h2>Expense register</h2><p>Recorded expenses with external document references and manager-review status.</p></div><button class="secondary" onclick={exportCsv} disabled={!visibleExpenses.length}>Export CSV</button></div>
  <div class="filters"><input bind:value={searchText} placeholder="Search expense, payee, invoice or reference…"/><select bind:value={businessUnitFilter}><option value='all'>All business activities</option>{#each businessUnits as unit}<option value={unit.value}>{unit.label}</option>{/each}</select><select bind:value={categoryFilter}><option value='all'>All categories</option>{#each categories as c}<option value={c}>{c}</option>{/each}</select><select bind:value={allocationFilter}><option value='all'>All allocations</option><option value='direct'>Direct</option><option value='shared'>Shared</option></select><select bind:value={paymentFilter}><option value="all">All payment modes</option><option>Cash</option><option>UPI</option><option>Bank transfer</option><option>Card</option><option>Cheque</option></select></div>
  <div class="filters date-filters"><label>From<input type="date" bind:value={fromDate}/></label><label>To<input type="date" bind:value={toDate}/></label><button class="text-button" onclick={clearFilters}>Clear filters</button><div class="filtered-total">Filtered: <b>{money(totalVisible)}</b></div></div>
  <div class="table-wrap"><table><thead><tr><th>Date</th><th>Expense / Description</th><th>Activity / category</th><th>Subcategory</th><th>Paid to</th><th>Taxable</th><th>GST</th><th>ITC</th><th>Total</th><th>Payment</th><th>Document reference / review</th></tr></thead><tbody>
    {#each visibleExpenses as e (e.id)}<tr><td>{fmtDate(e.expenseDate)}</td><td><b>{e.expenseNo}</b><small>{e.description}</small>{#if e.supplierInvoiceNo}<small>Ref: {e.supplierInvoiceNo}</small>{/if}</td><td>{businessUnits.find(u=>u.value===(e.businessUnit??'general'))?.label ?? 'General'}<small>{e.category} · {e.allocationType ?? 'shared'}</small>{#if e.exhibitionName}<small>{e.exhibitionName}</small>{/if}</td><td>{e.subcategory ?? 'Legacy / unclassified'}</td><td>{e.vendorName||'—'}{#if e.vendorGstin}<small>{e.vendorGstin}</small>{/if}</td><td>{money(e.taxableAmount)}</td><td>{money(e.gstAmount)}<small>{e.gstRate}%</small></td><td>{e.itcEligible?money(e.itcAmount):'—'}</td><td class="amount">{money(e.totalAmount)}{#if (e.outstandingAmount??0)>0}<small>Due: {money(e.outstandingAmount??0)}</small>{/if}</td><td>{e.paymentMode}{#if e.paymentReference}<small>{e.paymentReference}</small>{/if}</td><td><b>{e.reviewStatus.replaceAll('_',' ')}</b>{#if e.attachmentUrl}<small><a href={e.attachmentUrl} target="_blank" rel="noreferrer">Open external document reference</a></small>{:else}<small>{e.supplierInvoiceNo||e.paymentReference||'No document reference recorded'}</small>{/if}{#if canReview && e.reviewStatus !== 'approved' && ['pending_review','awaiting_document','legacy_unreviewed'].includes(e.reviewStatus)}<div class="review-actions"><button class="text-button" onclick={()=>void reviewExpense(e,'approved')}>Approve</button><button class="text-button reject" onclick={()=>void reviewExpense(e,'rejected')}>Reject</button></div>{/if}{#if e.reviewNote}<small>Note: {e.reviewNote}</small>{/if}</td></tr>
    {:else}<tr><td colspan="10" class="empty-cell">No expense records match these filters.</td></tr>{/each}
  </tbody></table></div>
</div>
{/if}

<style>
  .stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:14px}.stat{background:#fff;border:1px solid #e5ebe5;border-radius:10px;padding:13px}.stat span{display:block;color:#78857b;font-size:10px}.stat strong{display:block;font-size:17px;margin-top:6px;color:#26392e}.panel{background:white;border:1px solid #e5ebe5;border-radius:11px;padding:16px}.panel-title{display:flex;align-items:center;justify-content:space-between;gap:12px}.panel h2{font-size:14px;margin:0}.panel-title p{font-size:10px;color:#7b887e;margin:5px 0 0}.primary,.secondary{border:1px solid #dce5dc;background:white;color:#315d45;border-radius:7px;padding:9px 12px;font-size:10px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:white;border-color:#315d45}.primary:disabled{opacity:.5}.form-panel{margin-bottom:14px}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px;margin:15px 0}.form-grid label{display:grid;gap:5px;font-size:10px;color:#67756b}.form-grid input,.form-grid select,.form-grid textarea,.filters input,.filters select{box-sizing:border-box;width:100%;padding:10px;border:1px solid #dfe6df;border-radius:7px;background:#fff;color:#26352b;font:inherit;font-size:11px}.form-grid textarea{min-height:58px;resize:vertical}.form-grid .wide{grid-column:1/-1}.advanced{border:1px solid #e5ebe5;border-radius:9px;padding:12px;background:#fafcf9}.advanced summary{cursor:pointer;color:#315d45;font-size:11px;font-weight:700;list-style:none}.advanced summary::-webkit-details-marker{display:none}.advanced summary:after{content:'＋';float:right}.advanced[open] summary:after{content:'−'}.advanced-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px;margin-top:14px}.advanced-grid label{display:grid;gap:5px;font-size:10px;color:#67756b}.advanced-grid input,.advanced-grid select,.advanced-grid textarea{box-sizing:border-box;width:100%;padding:10px;border:1px solid #dfe6df;border-radius:7px;background:#fff;color:#26352b;font:inherit;font-size:11px}.advanced-grid .wide{grid-column:1/-1}.advanced-add{display:flex;align-items:center;justify-content:space-between;font-size:10px;color:#78857b}.form-grid .check-row{display:flex;align-items:center;gap:8px}.check-row input{width:auto}.preview{margin-left:auto;max-width:360px;background:#f5f8f4;border:1px solid #e5ebe5;border-radius:8px;padding:12px}.preview div{display:flex;justify-content:space-between;gap:10px;padding:4px 0;font-size:11px}.preview span{color:#78857b}.preview .total{border-top:1px solid #dce5dc;margin-top:5px;padding-top:9px;font-size:14px}.preview p{font-size:9px;color:#7b887e;line-height:1.4}.form-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}.register-panel{margin-top:14px}.filters{display:grid;grid-template-columns:minmax(220px,1fr) 210px 190px;gap:9px;margin:14px 0}.date-filters{grid-template-columns:150px 150px auto 1fr;align-items:end}.date-filters label{display:grid;gap:5px;font-size:9px;color:#7b887e}.filtered-total{text-align:right;font-size:10px;color:#78857b;padding:10px}.table-wrap{overflow:auto}.table-wrap table{width:100%;border-collapse:collapse;min-width:980px;font-size:10px}.table-wrap th{text-align:left;background:#f5f8f5;color:#6d7a70;font-weight:700;padding:10px 8px;white-space:nowrap}.table-wrap td{padding:10px 8px;border-bottom:1px solid #edf1ed;vertical-align:top}.table-wrap td small{display:block;font-size:9px;color:#849087;margin-top:4px}.amount{text-align:right;font-weight:700;white-space:nowrap}.empty,.empty-cell{padding:32px;text-align:center;color:#7c887f;font-size:11px}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.text-button{border:0;background:none;color:#315d45;font-size:10px;cursor:pointer}
  .review-actions{display:flex;gap:8px;margin-top:4px}.review-actions .reject{color:#a43e2e}
  .select-with-action{display:flex;gap:6px;align-items:center}.select-with-action select{flex:1;min-width:0}.add-inline{white-space:nowrap;border:1px solid #dce5dc;border-radius:7px;padding:8px}.inline-category-editor{grid-column:1/-1;display:flex;align-items:end;gap:8px;padding:10px;background:#f5f8f4;border:1px solid #e5ebe5;border-radius:8px}.inline-category-editor label{flex:1;display:grid;gap:5px;font-size:10px;color:#67756b}.inline-category-editor input{box-sizing:border-box;width:100%;padding:10px;border:1px solid #dfe6df;border-radius:7px;font-size:11px}
  @media(max-width:650px){.inline-category-editor{flex-wrap:wrap}.inline-category-editor label{flex-basis:100%}}
  @media(max-width:850px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.filters{grid-template-columns:1fr 1fr}.filters input:first-child{grid-column:1/-1}.date-filters{grid-template-columns:1fr 1fr}.filtered-total{text-align:left}.form-grid{grid-template-columns:1fr}.form-grid .wide{grid-column:auto}}

/* v6.6.8 compact mobile expense register */
@media(max-width:650px){.stats{gap:6px;margin-bottom:8px}.stat{padding:8px;border-radius:8px}.stat span{font-size:9px}.stat strong{font-size:15px;margin-top:3px}.panel,.form-panel{padding:10px;border-radius:9px}.filters{gap:6px;padding:9px}.filters label{font-size:9px}.filters input,.filters select{padding:8px;font-size:10px}.form-grid{gap:7px}.form-grid label{font-size:9px}.date-filters{gap:6px}.filtered-total{padding:9px;font-size:10px}.table-wrap{max-width:100%;overscroll-behavior-x:contain}th,td{padding:7px 6px;font-size:9px}}
</style>
