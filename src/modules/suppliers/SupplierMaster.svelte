<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';

  type SupplierType = 'manufacturer' | 'distributor' | 'wholesaler' | 'service';
  type Supplier = {
    id:string; supplierCode:string; name:string; contactPerson:string; mobile:string;
    mobileNormalized:string; whatsappNumber:string; email:string; gstin:string; type:SupplierType;
    address:string; city:string; state:string; stateCode:string; pincode:string;
    paymentTermsDays:number; openingBalance:number; openingBalanceDate:string; notes:string; status:string;
  };
  type SupplierForm = Omit<Supplier,'id'|'supplierCode'|'mobileNormalized'|'status'>;
  const emptyForm = ():SupplierForm => ({name:'',contactPerson:'',mobile:'',whatsappNumber:'',email:'',gstin:'',type:'distributor',address:'',city:'',state:'Karnataka',stateCode:'29',pincode:'',paymentTermsDays:30,openingBalance:0,openingBalanceDate:new Date().toISOString().slice(0,10),notes:''});
  let suppliers=$state<Supplier[]>([]);
  let selectedId=$state('');
  let searchText=$state('');
  let typeFilter=$state<'all'|SupplierType>('all');
  let gstFilter=$state(false);
  let page=$state(1);
  const pageSize=12;
  let form=$state<SupplierForm>(emptyForm());
  let editingId=$state('');
  let reviewedBefore=$state<SupplierForm|null>(null);
  type SupplierSaveRequest={supplierId:string;form:SupplierForm;before:SupplierForm|null;requestId:string};
  let pendingSupplier=$state<{uid:string;payload:SupplierSaveRequest}|null>(null);
  const retryLocked=$derived(pendingSupplier!==null);
  let showForm=$state(false);
  let loading=$state(true);
  let saving=$state(false);
  let authorized=$state(false);
  let error=$state('');
  let notice=$state('');
  const filtered=$derived(suppliers.filter(s=>`${s.name} ${s.mobile} ${s.whatsappNumber} ${s.email} ${s.contactPerson} ${s.gstin} ${s.city} ${s.supplierCode} ${s.state} ${s.pincode} ${s.type}`.toLowerCase().includes(searchText.trim().toLowerCase())&&(typeFilter==='all'||typeFilter===s.type)&&(!gstFilter||!!s.gstin)));
  const pageCount=$derived(Math.max(1,Math.ceil(filtered.length/pageSize)));
  const currentPage=$derived(Math.min(page,pageCount));
  const visibleSuppliers=$derived(filtered.slice((currentPage-1)*pageSize,currentPage*pageSize));
  const manufacturerCount=$derived(suppliers.filter(s=>s.type==='manufacturer').length);
  const gstCount=$derived(suppliers.filter(s=>!!s.gstin).length);
  const typeLabels:Record<SupplierType,string>={manufacturer:'Manufacturer',distributor:'Distributor',wholesaler:'Wholesaler',service:'Service provider'};
  function resetPage(){page=1;selectedId='';}
  function goPage(next:number){page=Math.max(1,Math.min(pageCount,next));selectedId='';}
  function clearFilters(){searchText='';typeFilter='all';gstFilter=false;resetPage();}
  function chooseSummary(next:'all'|'manufacturer'|'gst'){typeFilter=next==='manufacturer'?'manufacturer':'all';gstFilter=next==='gst';resetPage();}
  function initials(name:string){return name.trim().split(/\s+/).filter(Boolean).slice(0,2).map(w=>Array.from(w)[0]??'').join('').toUpperCase()||'S';}
  const fmt=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(Number.isFinite(n)?n:0);
  const digits=(v:string)=>v.replace(/\D/g,'');
  function normalizedMobile(v:string){let n=digits(v);if(n.startsWith('91')&&n.length===12)n=n.slice(2);if(n.startsWith('0')&&n.length===11)n=n.slice(1);return n;}
  function blankForm(){if(saving||retryLocked)return;form=emptyForm();editingId='';reviewedBefore=null;showForm=true;error='';notice='';}
  function editSupplier(s:Supplier){if(saving||retryLocked)return;editingId=s.id;form={name:s.name,contactPerson:s.contactPerson,mobile:s.mobile,whatsappNumber:s.whatsappNumber??'',email:s.email,gstin:s.gstin,type:s.type,address:s.address,city:s.city,state:s.state,stateCode:s.stateCode,pincode:s.pincode,paymentTermsDays:s.paymentTermsDays,openingBalance:s.openingBalance,openingBalanceDate:s.openingBalanceDate,notes:s.notes};reviewedBefore=$state.snapshot(form);showForm=true;error='';notice='';}
  async function load(){
    loading=true;error='';
    if(!db||!auth?.currentUser){authorized=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to this module.';return;}
    try{
      const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
      if(!profile.exists()||!canAccessModule(profile.data().role, 'supplierMaster')||profile.data().status!=='active')throw new Error('Your assigned role does not have access to this module.');
      authorized=true;
      const snap=await getDocs(collection(db,'suppliers'));
      suppliers=snap.docs.map(d=>{const v=d.data();return{id:d.id,supplierCode:String(v.supplierCode??''),name:String(v.name??''),contactPerson:String(v.contactPerson??''),mobile:String(v.mobile??''),mobileNormalized:String(v.mobileNormalized??normalizedMobile(String(v.mobile??''))),whatsappNumber:String(v.whatsappNumber??''),email:String(v.email??''),gstin:String(v.gstin??''),type:(v.type??'distributor') as SupplierType,address:String(v.address??''),city:String(v.city??''),state:String(v.state??''),stateCode:String(v.stateCode??''),pincode:String(v.pincode??''),paymentTermsDays:Number(v.paymentTermsDays??30),openingBalance:Number(v.openingBalance??0),openingBalanceDate:String(v.openingBalanceDate??''),notes:String(v.notes??''),status:String(v.status??'active')};}).sort((a,b)=>a.name.localeCompare(b.name));
      if(selectedId&&!suppliers.some(s=>s.id===selectedId))selectedId='';
    }catch(e){authorized=false;error=e instanceof Error?e.message:'Unable to load supplier records.';}finally{loading=false;}
  }
  async function saveSupplier(){
    error='';notice='';
    if(!functions||!auth?.currentUser||!authorized||saving){error='An active WELLWITH OS profile with access to this module is required.';return;}
    const name=form.name.trim();const mobile=normalizedMobile(form.mobile);
    if(!name){error='Enter the supplier legal / trading name.';return;}
    if(mobile.length!==10){error='Enter a valid 10-digit Indian mobile number.';return;}
    const whatsapp=normalizedMobile(form.whatsappNumber||form.mobile);
    if(form.whatsappNumber.trim()&&whatsapp.length!==10){error='Enter a valid 10-digit WhatsApp number, or leave it blank to use the mobile number.';return;}
    if(form.email.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())){error='Enter a valid email address.';return;}
    const gstin=form.gstin.trim().toUpperCase();
    if(gstin&&!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)){error='Enter a valid-format 15-character GSTIN.';return;}
    if(gstin&&form.stateCode.trim()&&gstin.slice(0,2)!==form.stateCode.trim()){error='GSTIN state code does not match supplier state code.';return;}
    const openingBalance=Number(form.openingBalance);
    if(!Number.isFinite(openingBalance)){error='Enter a valid opening balance.';return;}
    if(Math.abs(openingBalance)>0&&!form.openingBalanceDate){error='Select the opening balance as-of date.';return;}
    saving=true;
    try{
      const payload:SupplierForm={...$state.snapshot(form),name,contactPerson:form.contactPerson.trim(),mobile:form.mobile.trim(),whatsappNumber:form.whatsappNumber.trim()?whatsapp:'',email:form.email.trim(),gstin,type:form.type,paymentTermsDays:Math.max(0,Math.round(Number(form.paymentTermsDays)||0)),openingBalance:Math.round(openingBalance*100)/100,openingBalanceDate:openingBalance!==0?form.openingBalanceDate:''};
      const uid=auth.currentUser.uid;
      if(pendingSupplier){
        if(pendingSupplier.uid!==uid){error='Sign in with the account that started this supplier save.';return;}
      }else pendingSupplier={uid,payload:{supplierId:editingId,form:payload,before:editingId?reviewedBefore:null,requestId:crypto.randomUUID()}};
      const result=await httpsCallable<SupplierSaveRequest,{supplierId:string;created:boolean;replayed:boolean}>(functions,'saveSupplierRecord')($state.snapshot(pendingSupplier.payload));
      if(!result.data?.supplierId)throw new Error('Supplier save confirmation unavailable.');
      selectedId=result.data.supplierId;const created=result.data.created;
      pendingSupplier=null;reviewedBefore=null;showForm=false;
      await load();notice=created?'Supplier created successfully.':'Supplier details updated.';
    }catch(e){const code=String((e as {code?:string})?.code??'');if(['functions/invalid-argument','functions/permission-denied','functions/unauthenticated','functions/failed-precondition','functions/not-found','functions/already-exists','functions/resource-exhausted'].includes(code))pendingSupplier=null;error=e instanceof Error?e.message:'Unable to save supplier.';if(pendingSupplier)error+=' Save outcome not confirmed. Retry the same reviewed form.';}finally{saving=false;}
  }
  if(auth)observeComponentAuth(auth,()=>void load());else{loading=false;error='Firebase Authentication is not configured.';}
</script>

<svelte:head><title>Supplier Master · WELLWITH OS</title></svelte:head>
<div class="catalog-head">
  <div class="catalog-heading"><span class="catalog-kicker">SUPPLIERS</span><h1>Supplier Master</h1></div>
  <button class="primary catalog-add" onclick={blankForm} disabled={!authorized||loading||saving||retryLocked}><span aria-hidden="true">＋</span> Add supplier</button>
</div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading supplier records…</div>{:else if !authorized}<div class="panel empty">Supplier access unavailable. Check your assigned role and Firestore permissions.</div>{:else}
<div class="catalog-summary" aria-label="Quick supplier filters">
  <button class:chosen={typeFilter==='all'&&!gstFilter} aria-pressed={typeFilter==='all'&&!gstFilter} onclick={()=>chooseSummary('all')}><span>All suppliers</span><strong>{suppliers.length}</strong></button>
  <button class:chosen={typeFilter==='manufacturer'&&!gstFilter} aria-pressed={typeFilter==='manufacturer'&&!gstFilter} onclick={()=>chooseSummary('manufacturer')}><span>Manufacturers</span><strong>{manufacturerCount}</strong></button>
  <button class:chosen={gstFilter} aria-pressed={gstFilter} onclick={()=>chooseSummary('gst')}><span><i class="summary-dot"></i>GST registered</span><strong>{gstCount}</strong></button>
</div>
{#if showForm}
<div class="supplier-form-overlay" role="presentation" onclick={(event)=>{if(event.target===event.currentTarget&&!saving&&!retryLocked)showForm=false;}}><section class="supplier-form-panel" role="dialog" aria-modal="true" aria-labelledby="supplier-form-title"><div class="panel-title"><div><span class="catalog-kicker">SUPPLIER DETAILS</span><h2 id="supplier-form-title">{editingId?'Edit supplier':'Add supplier'}</h2><p>Keep legal name and GSTIN consistent with the supplier's invoice.</p></div><button class="text-button" onclick={()=>showForm=false} disabled={saving||retryLocked}>Close</button></div>
<div class="form-grid">
<label>Supplier name / legal name *<input bind:value={form.name} disabled={saving||retryLocked} placeholder="Supplier business name"/></label><label>Contact person<input bind:value={form.contactPerson} disabled={saving||retryLocked} placeholder="Contact person"/></label>
<label>Mobile number *<input bind:value={form.mobile} disabled={saving||retryLocked} inputmode="numeric" placeholder="10-digit mobile"/></label><label>WhatsApp number<input bind:value={form.whatsappNumber} disabled={saving||retryLocked} inputmode="numeric" placeholder="Optional; defaults to mobile"/></label><label>Email<input type="email" bind:value={form.email} disabled={saving||retryLocked} placeholder="accounts@supplier.com"/></label>
<label>GSTIN (if registered)<input bind:value={form.gstin} disabled={saving||retryLocked} maxlength="15" placeholder="15-character GSTIN"/></label><label>Supplier type<select bind:value={form.type} disabled={saving||retryLocked}><option value="manufacturer">Manufacturer</option><option value="distributor">Distributor</option><option value="wholesaler">Wholesaler</option><option value="service">Service provider</option></select></label>
<label class="wide">Address<textarea bind:value={form.address} disabled={saving||retryLocked} placeholder="Registered / billing address"></textarea></label>
<label>City<input bind:value={form.city} disabled={saving||retryLocked}/></label><label>State<input bind:value={form.state} disabled={saving||retryLocked}/></label><label>State code<input bind:value={form.stateCode} disabled={saving||retryLocked} maxlength="2"/></label><label>PIN code<input bind:value={form.pincode} disabled={saving||retryLocked} maxlength="6" inputmode="numeric"/></label>
<label>Payment terms (days)<input type="number" min="0" step="1" bind:value={form.paymentTermsDays} disabled={saving||retryLocked}/></label><label>Opening balance (₹)<input type="number" step="0.01" bind:value={form.openingBalance} disabled={saving||retryLocked}/><small>Positive = payable to supplier; negative = advance / supplier credit.</small></label><label>Opening balance as-of date<input type="date" bind:value={form.openingBalanceDate} disabled={saving||retryLocked}/></label><label class="wide">Notes<textarea bind:value={form.notes} disabled={saving||retryLocked} placeholder="Account details or operational notes"></textarea></label>
</div><div class="form-actions"><button class="secondary" onclick={()=>showForm=false} disabled={saving||retryLocked}>Cancel</button><button class="primary" onclick={saveSupplier} disabled={saving}>{saving?'Saving…':retryLocked?'Retry unchanged save':editingId?'Save changes':'Create supplier'}</button></div></section></div>
{/if}
<section class="catalog-list" aria-label="Supplier catalogue">
  <div class="catalog-toolbar">
    <label class="catalog-search"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input aria-label="Search suppliers" bind:value={searchText} oninput={resetPage} placeholder="Name, mobile, GSTIN…" /></label>
    <select aria-label="Supplier type filter" bind:value={typeFilter} onchange={resetPage}><option value="all">All types</option>{#each Object.entries(typeLabels) as [key,label]}<option value={key}>{label}</option>{/each}</select>
    <button class="catalog-refresh" aria-label="Refresh suppliers" title="Refresh suppliers" onclick={load} disabled={loading}><span aria-hidden="true">↻</span></button>
  </div>
  {#if filtered.length===0}
    <div class="empty-state"><strong>{suppliers.length?'No matching suppliers':'No suppliers yet'}</strong><span>{suppliers.length?'Try another search or filter.':'Add your first supplier to get started.'}</span>{#if suppliers.length}<button class="secondary" onclick={clearFilters}>Clear filters</button>{/if}</div>
  {:else}
    <div class="catalog-page-top"><small aria-live="polite">{(currentPage-1)*pageSize+1}–{Math.min(currentPage*pageSize,filtered.length)} of {filtered.length} suppliers</small><span>Page {currentPage} / {pageCount}</span><div class="catalog-pager"><button aria-label="Previous page" disabled={currentPage===1} onclick={()=>goPage(currentPage-1)}>‹</button><button aria-label="Next page" disabled={currentPage===pageCount} onclick={()=>goPage(currentPage+1)}>›</button></div></div>
    <div class="catalog-grid">
      {#each visibleSuppliers as s (s.id)}
        <article class="catalog-card" class:expanded={selectedId===s.id}>
          <button class="catalog-identity" aria-expanded={selectedId===s.id} aria-label={'Details for '+s.name} onclick={()=>selectedId=selectedId===s.id?'':s.id}>
            <span class="product-monogram" aria-hidden="true">{initials(s.name)}</span>
            <span class="catalog-identity-text"><strong>{s.name}</strong><small>{s.supplierCode||'Supplier'} · {typeLabels[s.type]||s.type}{s.city?' · '+s.city:''}</small></span>
            <span class="catalog-status" class:is-inactive={!s.gstin}><i></i>{s.gstin?'GST':'No GST'}</span>
            <span class="catalog-chevron" aria-hidden="true">{selectedId===s.id?'⌃':'⌄'}</span>
          </button>
          <div class="catalog-card-foot">
            <div class="catalog-price"><small>Mobile</small><strong>{s.mobile||'—'}</strong></div>
            <div class="catalog-price"><small>Payment terms</small><strong>{s.paymentTermsDays} days</strong></div>
            <button class="catalog-edit" aria-label={'Edit '+s.name} onclick={()=>editSupplier(s)} disabled={saving||retryLocked}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m4 16 11-11 4 4-11 11H4v-4Zm9-9 4 4"/></svg><span>Edit</span></button>
          </div>
          {#if selectedId===s.id}
            <div class="catalog-details">
              <h3>{s.name}</h3>
              <div class="supplier-fact-grid">
                <div><span>Contact person</span><b>{s.contactPerson||'—'}</b></div><div><span>WhatsApp</span><b>{s.whatsappNumber||s.mobile||'—'}</b></div>
                <div class="wide"><span>Email</span><b>{s.email||'—'}</b></div><div class="wide"><span>GSTIN</span><b>{s.gstin||'Unregistered / not provided'}</b></div>
                <div><span>State</span><b>{s.state||'—'} {s.stateCode? '('+s.stateCode+')':''}</b></div><div><span>Opening balance</span><b>{fmt(s.openingBalance)}{s.openingBalanceDate?' as of '+s.openingBalanceDate:''}</b></div>
                <div class="wide"><span>Address</span><b>{[s.address,s.city,s.state,s.pincode].filter(Boolean).join(', ')||'—'}</b></div><div class="wide"><span>Notes</span><b>{s.notes||'—'}</b></div>
              </div>
              <p class="hint">Current dues, invoices and payment history are in Supplier Ledger. Profile edits do not alter historical invoices.</p>
            </div>
          {/if}
        </article>
      {/each}
    </div>
    <div class="catalog-footer"><button class="secondary" disabled={currentPage===1} onclick={()=>goPage(currentPage-1)}>‹ Previous</button><span>{currentPage} / {pageCount}</span><button class="secondary" disabled={currentPage===pageCount} onclick={()=>goPage(currentPage+1)}>Next ›</button></div>
  {/if}
</section>
{/if}

<style>
  .primary,.secondary{border:1px solid #dce5dc;background:white;color:#315d45;border-radius:9px;padding:9px 12px;font-size:12px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:white;border-color:#315d45}.primary:disabled,.secondary:disabled,.text-button:disabled{opacity:.45;cursor:not-allowed}
  .message{padding:11px 13px;border-radius:8px;font-size:12px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{padding:28px;text-align:center;color:#7c887f;font-size:12px}.hint{font-size:10px;color:#647a69;line-height:1.5;margin:0}
  .supplier-fact-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.supplier-fact-grid>div{min-width:0;display:grid;gap:3px;padding:6px 8px;border-radius:7px;background:white;border:1px solid #e4ebe4}.supplier-fact-grid span{color:#667b6c;font-size:10px}.supplier-fact-grid b{color:#294535;font-size:12px;overflow-wrap:anywhere;font-weight:650}.wide{grid-column:1/-1}
  .supplier-form-overlay{position:fixed;inset:0;z-index:3000;display:flex;align-items:center;justify-content:center;padding:24px;background:#12211777;backdrop-filter:blur(5px)}
  .supplier-form-panel{background:#fbfcfa;width:min(850px,100%);max-height:min(90vh,900px);overflow:auto;overscroll-behavior:contain;border-radius:18px;border:1px solid #e4ebe4;box-shadow:0 24px 80px #11281b33}
  .supplier-form-panel>.panel-title{position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;background:#fff;border-bottom:1px solid #e5ebe5;margin:0}.panel-title h2{font-size:19px;margin:3px 0;color:#20372a}.panel-title p{font-size:12px;color:#6f8374;margin:3px 0 0}
  .text-button{border:1px solid #dce5dc;background:#fff;color:#315d45;border-radius:9px;padding:8px 12px;min-height:44px;font-size:12px;font-weight:700;cursor:pointer}
  .form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px;padding:16px 20px;margin:0}.form-grid label{display:grid;gap:5px;font-size:12px;color:#526c59;min-width:0}.form-grid input,.form-grid select,.form-grid textarea{box-sizing:border-box;width:100%;min-width:0;padding:10px;border:1px solid #dfe6df;border-radius:8px;background:#fff;color:#26352b;font:inherit;font-size:13px}.form-grid textarea{min-height:58px;resize:vertical}.form-grid small{font-size:10px}.form-grid .wide{grid-column:1/-1}
  .form-actions{position:sticky;bottom:0;z-index:2;display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;background:#fff;border-top:1px solid #e5ebe5;margin:0}.form-actions button{min-height:44px;min-width:105px}
  @media(max-width:560px){.supplier-form-overlay{inset:0 0 76px;padding:0;align-items:stretch}.supplier-form-panel{width:100%;max-height:100%;height:100%;border-radius:0;border:0;box-shadow:none}.supplier-form-panel>.panel-title{padding:12px 14px}.form-grid{grid-template-columns:1fr;padding:12px 14px}.form-grid .wide{grid-column:auto}.form-actions{padding:12px 14px}.form-actions button{flex:1;min-width:0}}
  .catalog-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 12px;min-width:0}
  .catalog-heading{min-width:0}.catalog-kicker{font-size:10px;letter-spacing:.1em;color:#647c69;font-weight:800}.catalog-heading h1{font-size:clamp(20px,3vw,28px);line-height:1.15;margin:3px 0 0;letter-spacing:-.65px;color:#20372a}
  .catalog-add{flex:0 0 auto;white-space:nowrap;min-height:44px;display:flex;align-items:center;gap:5px;background:linear-gradient(135deg,#244c36,#397a51);box-shadow:0 4px 12px #315d4522}
  .catalog-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-bottom:12px}.catalog-summary button{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:3px;min-width:0;min-height:57px;padding:8px 11px;border:1px solid #dfe9e0;border-radius:12px;background:#fff;color:#22392a;cursor:pointer;text-align:left}.catalog-summary button.chosen{background:#e7f2e9;border-color:#81ad8d;box-shadow:inset 0 0 0 1px #81ad8d}.catalog-summary span{font-size:11px;font-weight:650;display:flex;align-items:center;gap:5px;white-space:nowrap}.catalog-summary strong{font-size:21px;line-height:1;font-variant-numeric:tabular-nums}.summary-dot,.catalog-status i{display:inline-block;width:7px;height:7px;border-radius:50%;background:#38834e;flex-shrink:0}.summary-dot.inactive-dot{background:#bc7d24}
  .catalog-list{min-width:0;padding:12px;border:1px solid #dfe9e0;border-radius:16px;background:#f7faf7}
  .catalog-toolbar{display:grid;grid-template-columns:minmax(0,1fr) minmax(105px,190px) 44px;gap:8px;align-items:center;min-width:0}.catalog-search{display:flex;min-width:0;align-items:center;gap:8px;border:1px solid #dbe5db;border-radius:10px;padding:0 10px;background:#fff}.catalog-search svg{width:18px;height:18px;flex:0 0 18px;color:#527361}.catalog-search input,.catalog-toolbar select{box-sizing:border-box;width:100%;min-width:0;min-height:44px;color:#20372a;font:inherit;font-size:13px;background:#fff;border:0}.catalog-search input{padding:7px 0;border-radius:0;outline-offset:-2px}.catalog-toolbar select{border:1px solid #dbe5db;border-radius:10px;padding:8px}.catalog-refresh,.catalog-pager button{display:grid;place-items:center;min-width:44px;min-height:44px;border-radius:10px;border:1px solid #dbe5db;background:#fff;color:#315d45;font-size:23px;cursor:pointer}.catalog-refresh:disabled,.catalog-pager button:disabled,.catalog-footer button:disabled,.catalog-edit:disabled,.catalog-status-action:disabled{opacity:.45;cursor:not-allowed}
  .catalog-page-top{display:flex;align-items:center;gap:10px;color:#547063;margin:9px 0;font-size:11px;min-width:0}.catalog-page-top small{flex:1;min-width:0;font-size:11px}.catalog-page-top>span{white-space:nowrap}.catalog-pager{display:flex;gap:5px}.catalog-pager button{font-size:21px}
  .catalog-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:start}
  .catalog-card{min-width:0;overflow:hidden;border:1px solid #e0e9e1;border-radius:12px;background:#fff;box-shadow:0 2px 7px #21462f08}.catalog-card.expanded{border-color:#91b59a}
  .catalog-identity{width:100%;min-width:0;display:flex;align-items:center;gap:8px;min-height:55px;padding:8px 10px;text-align:left;background:none;border:0;color:inherit;cursor:pointer}
  .product-monogram{display:grid;place-items:center;flex:0 0 36px;height:36px;border-radius:10px;background:linear-gradient(145deg,#e7f5e7,#cfe6d4);color:#2b6441;font-weight:800;font-size:13px;letter-spacing:-.25px}
  .catalog-identity-text{flex:1;min-width:0;display:grid;gap:3px}.catalog-identity-text strong{font-size:13px;line-height:1.25;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere;color:#20372a}.catalog-identity-text small{font-size:10px;color:#6c8073;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .catalog-status{display:flex;align-items:center;gap:4px;flex:0 0 auto;font-size:10px;font-weight:700;background:#eaf5ed;color:#23633e;padding:4px 7px;border-radius:999px;white-space:nowrap}.catalog-status.is-inactive{background:#fff1df;color:#8a5200}.catalog-status.is-inactive i{background:#bc7d24}.catalog-chevron{font-size:13px;color:#718678;flex:0 0 auto}
  .catalog-card-foot{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:7px;align-items:center;border-top:1px solid #edf1ed;padding:4px 10px}.catalog-price{min-width:0;display:grid;gap:2px}.catalog-price small{font-size:10px;color:#687c6e}.catalog-price strong{font-size:13px;font-variant-numeric:tabular-nums;color:#274632;overflow-wrap:anywhere}.catalog-edit{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:44px;padding:0 8px;border:0;background:#eef5ef;color:#315d45;border-radius:8px;font-size:12px;font-weight:750;cursor:pointer}.catalog-edit svg{width:15px;height:15px}
  .catalog-details{display:grid;gap:9px;padding:10px 12px 12px;border-top:1px solid #e8efe8;background:#f8fbf8}.catalog-details h3{font-size:13px;margin:0;overflow-wrap:anywhere}.catalog-facts{display:flex;flex-wrap:wrap;gap:5px;font-size:10px}.catalog-facts span{padding:4px 6px;background:white;border:1px solid #dfeae0;border-radius:6px;overflow-wrap:anywhere;min-width:0;max-width:100%}.catalog-extra-prices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}.catalog-status-action{min-height:44px;background:#fff;border:1px solid #dbe5db;border-radius:8px;color:#315d45;font-size:12px;font-weight:700;cursor:pointer}
  .catalog-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;font-size:12px;color:#547063}.catalog-footer button{min-height:44px}
  .empty-state{min-height:150px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;text-align:center;color:var(--muted);font-size:12px}.empty-state strong{color:#26372d;font-size:14px}
  @media(max-width:850px){.catalog-grid{grid-template-columns:1fr}}
  @media(max-width:560px){
    .catalog-head{gap:5px;margin-bottom:8px}.catalog-heading h1{font-size:21px}.catalog-kicker{font-size:9px}.catalog-add{padding:8px 10px;font-size:12px}
    .catalog-summary{gap:5px;margin-bottom:8px}.catalog-summary button{padding:7px;min-height:52px}.catalog-summary strong{font-size:19px}.catalog-summary span{font-size:10px;gap:3px}
    .catalog-list{padding:7px;border-radius:12px}.catalog-toolbar{grid-template-columns:minmax(0,1fr) 44px;gap:5px}.catalog-search{grid-column:1/-1}.catalog-toolbar select{grid-column:1}
    .catalog-page-top{margin:4px 0;gap:5px}.catalog-page-top>span{font-size:10px}
    .catalog-grid{gap:5px}.catalog-card{border-radius:10px}.catalog-identity{padding:6px 8px;gap:6px;min-height:48px}.product-monogram{flex-basis:31px;height:31px;border-radius:8px;font-size:11px}.catalog-status{font-size:9px;padding:4px 5px;gap:3px}.catalog-status i{width:6px;height:6px}.catalog-card-foot{padding:2px 8px;gap:6px}.catalog-price strong{font-size:12px}.catalog-edit{min-height:44px;padding:0 7px}.catalog-identity-text strong{font-size:12px}
  }

  .catalog-summary button span{white-space:normal;line-height:1.2}.catalog-card-foot{grid-template-columns:minmax(0,1.35fr) minmax(0,1fr) auto}.catalog-price strong{font-size:12px}.catalog-footer .secondary{min-height:44px}
</style>
