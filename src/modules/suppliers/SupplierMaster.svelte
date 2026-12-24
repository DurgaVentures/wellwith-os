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
  const selected=$derived(suppliers.find(s=>s.id===selectedId)??null);
  const filtered=$derived(suppliers.filter(s=>`${s.name} ${s.mobile} ${s.whatsappNumber} ${s.email} ${s.contactPerson} ${s.gstin} ${s.city} ${s.supplierCode}`.toLowerCase().includes(searchText.trim().toLowerCase())));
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
      if(!selectedId&&suppliers.length)selectedId=suppliers[0].id;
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
<div class="page-heading"><div><p class="eyebrow">INVENTORY & SUPPLY</p><h1>Supplier Master</h1><p class="muted">Maintain supplier identity, GST registration, contacts and payment terms.</p></div><button class="primary" onclick={blankForm} disabled={saving||retryLocked}>＋ Add supplier</button></div>
{#if error}<div class="message error">{error}</div>{/if}{#if notice}<div class="message success">{notice}</div>{/if}
{#if loading}<div class="panel empty">Loading supplier records…</div>{:else if !authorized}<div class="panel empty">Supplier access unavailable. Check your assigned role and Firestore permissions.</div>{:else}
<div class="stats"><div class="stat"><span>Total suppliers</span><strong>{suppliers.length}</strong></div><div class="stat"><span>Manufacturers</span><strong>{suppliers.filter(s=>s.type==='manufacturer').length}</strong></div><div class="stat"><span>Distributors / wholesalers</span><strong>{suppliers.filter(s=>s.type==='distributor'||s.type==='wholesaler').length}</strong></div><div class="stat"><span>GST registered</span><strong>{suppliers.filter(s=>!!s.gstin).length}</strong></div></div>
{#if showForm}
<section class="panel form-panel"><div class="panel-title"><div><h2>{editingId?'Edit supplier':'Add supplier'}</h2><p>Keep legal name and GSTIN consistent with the supplier's invoice.</p></div><button class="text-button" onclick={()=>showForm=false} disabled={saving||retryLocked}>Close</button></div>
<div class="form-grid">
<label>Supplier name / legal name *<input bind:value={form.name} disabled={saving||retryLocked} placeholder="Supplier business name"/></label><label>Contact person<input bind:value={form.contactPerson} disabled={saving||retryLocked} placeholder="Contact person"/></label>
<label>Mobile number *<input bind:value={form.mobile} disabled={saving||retryLocked} inputmode="numeric" placeholder="10-digit mobile"/></label><label>WhatsApp number<input bind:value={form.whatsappNumber} disabled={saving||retryLocked} inputmode="numeric" placeholder="Optional; defaults to mobile"/></label><label>Email<input type="email" bind:value={form.email} disabled={saving||retryLocked} placeholder="accounts@supplier.com"/></label>
<label>GSTIN (if registered)<input bind:value={form.gstin} disabled={saving||retryLocked} maxlength="15" placeholder="15-character GSTIN"/></label><label>Supplier type<select bind:value={form.type} disabled={saving||retryLocked}><option value="manufacturer">Manufacturer</option><option value="distributor">Distributor</option><option value="wholesaler">Wholesaler</option><option value="service">Service provider</option></select></label>
<label class="wide">Address<textarea bind:value={form.address} disabled={saving||retryLocked} placeholder="Registered / billing address"></textarea></label>
<label>City<input bind:value={form.city} disabled={saving||retryLocked}/></label><label>State<input bind:value={form.state} disabled={saving||retryLocked}/></label><label>State code<input bind:value={form.stateCode} disabled={saving||retryLocked} maxlength="2"/></label><label>PIN code<input bind:value={form.pincode} disabled={saving||retryLocked} maxlength="6" inputmode="numeric"/></label>
<label>Payment terms (days)<input type="number" min="0" step="1" bind:value={form.paymentTermsDays} disabled={saving||retryLocked}/></label><label>Opening balance (₹)<input type="number" step="0.01" bind:value={form.openingBalance} disabled={saving||retryLocked}/><small>Positive = payable to supplier; negative = advance / supplier credit.</small></label><label>Opening balance as-of date<input type="date" bind:value={form.openingBalanceDate} disabled={saving||retryLocked}/></label><label class="wide">Notes<textarea bind:value={form.notes} disabled={saving||retryLocked} placeholder="Account details or operational notes"></textarea></label>
</div><div class="form-actions"><button class="secondary" onclick={()=>showForm=false} disabled={saving||retryLocked}>Cancel</button><button class="primary" onclick={saveSupplier} disabled={saving}>{saving?'Saving…':retryLocked?'Retry unchanged save':editingId?'Save changes':'Create supplier'}</button></div></section>
{/if}
<div class="master-layout"><section class="panel list-panel"><div class="panel-title"><h2>Suppliers</h2><input class="search" bind:value={searchText} placeholder="Search name, mobile, WhatsApp, email, GSTIN…"/></div>
{#if filtered.length===0}<div class="empty">{suppliers.length?'No matching suppliers.':'No supplier records yet. Add your first supplier.'}</div>{:else}<div class="supplier-list">{#each filtered as s (s.id)}<button class="supplier-row" class:selected={selectedId===s.id} onclick={()=>selectedId=s.id}><span class="initial">{s.name.slice(0,1).toUpperCase()}</span><span class="supplier-copy"><strong>{s.name}</strong><small>{s.supplierCode||'Supplier'} · {s.mobile}</small></span><span class="arrow">›</span></button>{/each}</div>{/if}
</section><section class="panel detail-panel">{#if selected}<div class="detail-head"><div><p class="eyebrow">SUPPLIER PROFILE</p><h2>{selected.name}</h2><p class="muted">{selected.supplierCode} · {selected.type.toUpperCase()}</p></div><button class="secondary" onclick={()=>editSupplier(selected)} disabled={saving||retryLocked}>Edit</button></div>
<div class="profile-grid"><div><span>Contact person</span><b>{selected.contactPerson||'—'}</b></div><div><span>Mobile</span><b>{selected.mobile}</b></div><div><span>WhatsApp</span><b>{selected.whatsappNumber||selected.mobile||'—'}</b></div><div><span>Email</span><b>{selected.email||'—'}</b></div><div><span>GSTIN</span><b>{selected.gstin||'Unregistered / not provided'}</b></div><div><span>State</span><b>{selected.state||'—'} {selected.stateCode?`(${selected.stateCode})`:''}</b></div><div><span>Payment terms</span><b>{selected.paymentTermsDays} days</b></div><div><span>Opening balance</span><b>{fmt(selected.openingBalance)} {selected.openingBalanceDate?`as of ${selected.openingBalanceDate}`:''}</b></div><div class="wide"><span>Address</span><b>{[selected.address,selected.city,selected.state,selected.pincode].filter(Boolean).join(', ')||'—'}</b></div><div class="wide"><span>Notes</span><b>{selected.notes||'—'}</b></div></div>
<p class="hint">Supplier invoices and payment history are maintained in Supplier Ledger. Editing this profile does not alter historical invoices.</p>
{:else}<div class="empty">Select a supplier to view details.</div>{/if}</section></div>
{/if}
<style>
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:14px}.stat{background:#fff;border:1px solid #e5ebe5;border-radius:10px;padding:13px}.stat span{display:block;color:#78857b;font-size:10px}.stat strong{display:block;font-size:18px;margin-top:6px;color:#26392e}.master-layout{display:grid;grid-template-columns:340px minmax(0,1fr);gap:14px;align-items:start}.panel{background:white;border:1px solid #e5ebe5;border-radius:11px;padding:16px}.panel-title,.detail-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.panel h2{font-size:14px;margin:0}.panel-title p{font-size:10px;color:#7b887e;margin:5px 0 0}.search{width:180px;min-width:0;padding:9px;border:1px solid #dfe6df;border-radius:7px;font:inherit;font-size:10px}.supplier-list{display:grid;margin-top:12px;max-height:600px;overflow:auto}.supplier-row{display:flex;align-items:center;gap:9px;width:100%;border:0;border-top:1px solid #edf1ed;background:white;padding:11px 5px;text-align:left}.supplier-row.selected{background:#eef5ef;border-radius:7px}.initial{width:33px;height:33px;border-radius:50%;display:grid;place-items:center;background:#eaf1e9;color:#315d45;font-weight:800}.supplier-copy{display:grid;gap:4px;flex:1;min-width:0}.supplier-copy strong{font-size:11px}.supplier-copy small{font-size:9px;color:#7d897f}.arrow{color:#7e8b80}.detail-head h2{font-size:19px;margin:3px 0}.eyebrow{font-size:9px;letter-spacing:1px;color:#78877c;font-weight:800;margin:0}.muted{font-size:10px;color:#78857b;margin:4px 0 0}.primary,.secondary{border:1px solid #dce5dc;background:white;color:#315d45;border-radius:7px;padding:9px 12px;font-size:10px;font-weight:700;cursor:pointer}.primary{background:#315d45;color:white;border-color:#315d45}.primary:disabled{opacity:.5}.profile-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px;margin:20px 0}.profile-grid div{display:grid;gap:5px}.profile-grid span{font-size:9px;color:#849087}.profile-grid b{font-size:11px;color:#35473a;font-weight:600}.wide{grid-column:1/-1}.form-panel{margin-bottom:14px}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px;margin:15px 0}.form-grid label{display:grid;gap:5px;font-size:10px;color:#67756b}.form-grid input,.form-grid select,.form-grid textarea{box-sizing:border-box;width:100%;padding:10px;border:1px solid #dfe6df;border-radius:7px;background:#fff;color:#26352b;font:inherit;font-size:11px}.form-grid textarea{min-height:58px;resize:vertical}.form-grid .wide{grid-column:1/-1}.form-actions{display:flex;justify-content:flex-end;gap:8px}.text-button{border:0;background:none;color:#315d45;font-size:10px;cursor:pointer}.hint{font-size:10px;color:#7d897f;line-height:1.5}.message{padding:11px 13px;border-radius:8px;font-size:11px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.empty{padding:32px;text-align:center;color:#7c887f;font-size:11px}
@media(max-width:1000px){.master-layout{grid-template-columns:270px minmax(0,1fr)}}@media(max-width:760px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.master-layout{grid-template-columns:1fr}.form-grid{grid-template-columns:1fr}.form-grid .wide{grid-column:auto}.profile-grid{grid-template-columns:1fr 1fr}}
</style>
