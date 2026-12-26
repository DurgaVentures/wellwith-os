<script lang="ts">
  import { canAccessModule } from '../../permissions/rbac';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, limit, orderBy, query } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';

  type Line = { productName?: string; sku?: string; quantity?: number; unit?: string; unitPrice?: number; lineTotal?: number; gstRate?: number; hsn?: string; gstSnapshot?: { calculation?: string; placeOfSupplyStateCode?: string; taxType?: string; taxableValue?: number; cgst?: number; sgst?: number; igst?: number; totalTax?: number; grossValue?: number } };
  type Sale = { id:string; invoiceNo:string; channel:string; status:string; paymentMode:string; customerName:string; customerMobile:string; customerGstin?:string; customerAddress?:string; customerState?:string; customerStateCode?:string; items:Line[]; total:number; createdAt?:unknown; saleDate?:string; invoiceIssueDate?:string };
  type Settings = { legalName:string; gstin:string; address:string; phone:string; stateCode:string; stateName:string; printerBaudRate?:number; printerPortLabel?:string; printerPaperWidthMm?:number; invoiceFooter?:string };
  let settings = $state<Settings>({legalName:'DURGA VENTURES',gstin:'29ABAFD3264A1ZV',address:'SHOP NO 6, KADRI MALLIKATTA MARKET COMPLEX, BESIDE LIONS CLUB, KADRI, MANGALURU 575002',phone:'',stateCode:'29',stateName:'Karnataka'});
  let sales = $state<Sale[]>([]);
  let selectedId = $state('');
  let printSection=$state<'print'|'company'>('print');let invoiceSearch=$state('');
  const filteredInvoices=$derived(sales.filter(row=>!invoiceSearch.trim()||[row.invoiceNo,row.customerName,row.customerMobile,row.customerGstin].join(' ').toLowerCase().includes(invoiceSearch.trim().toLowerCase())));
  let selected = $derived(sales.find(s=>s.id===selectedId) ?? null);
  let customerGstin = $state('');
  let customerAddress = $state('');
  let placeStateCode = $state('29');
  let placeStateName = $state('Karnataka');
  let canManageSettings = $state(false);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');
  let printerConnected = $state(false);
  let printerPort: SerialPortLike | null = null;

  type SerialPortLike = { open:(opts:{baudRate:number})=>Promise<void>; close:()=>Promise<void>; writable:WritableStream<Uint8Array>|null };
  type SerialApi = { requestPort:()=>Promise<SerialPortLike>; getPorts:()=>Promise<SerialPortLike[]> };
  const serialApi = () => (navigator as Navigator & {serial?:SerialApi}).serial;
  const money = (n:number) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2}).format(Number.isFinite(n)?n:0);
  const amount = (s:Sale) => Number(s.total||s.items.reduce((a,i)=>a+Number(i.lineTotal||0),0));
  const sameState = $derived(placeStateCode === settings.stateCode);
  const gstRows = $derived((selected?.items ?? []).map(item=>{
    const gross=Number(item.gstSnapshot?.grossValue ?? item.lineTotal ?? (Number(item.quantity||0)*Number(item.unitPrice||0)));
    const rate=Number(item.gstRate||0);
    const taxable=Number(item.gstSnapshot?.taxableValue ?? (rate>0?gross/(1+rate/100):gross));
    const tax=Number(item.gstSnapshot?.totalTax ?? (gross-taxable));
    return {...item,gross,rate,taxable,tax,half:tax/2,
      cgst:Number(item.gstSnapshot?.cgst ?? tax/2),
      sgst:Number(item.gstSnapshot?.sgst ?? tax/2),
      igst:Number(item.gstSnapshot?.igst ?? 0),
      taxType:String(item.gstSnapshot?.taxType ?? 'legacy_recalculated')};
  }));
  const taxableTotal = $derived(gstRows.reduce((a,r)=>a+r.taxable,0));
  const cgstTotal = $derived(gstRows.reduce((a,r)=>a+r.cgst,0));
  const sgstTotal = $derived(gstRows.reduce((a,r)=>a+r.sgst,0));
  const igstTotal = $derived(gstRows.reduce((a,r)=>a+r.igst,0));
  const taxTotal = $derived(gstRows.reduce((a,r)=>a+r.tax,0));
  const grandTotal = $derived(gstRows.reduce((a,r)=>a+r.gross,0));

  type CompanyRequest={requestId:string;expectedVersion:string;legalName:string;gstin:string;address:string;phone:string;stateCode:string;stateName:string};
  let expectedVersion=$state('invalid');
  let pendingCompany=$state<{uid:string;payload:CompanyRequest}|null>(null);
  let companyRecoveryBlocked=$state(false);
  $effect(()=>{if(pendingCompany)printSection='company';});
  const companyKey=(uid:string)=>'wellwith-invoice-company-v1:'+uid;
  const versionOf=(exists:boolean,v:any):string=>!exists?'missing':v===undefined||v===null?'legacy':Number.isSafeInteger(v.seconds)&&Number.isInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1000000000?String(v.seconds)+':'+String(v.nanoseconds):'invalid';
  function restoreCompany(uid:string){
    pendingCompany=null;companyRecoveryBlocked=false;expectedVersion='invalid';
    try{const raw=sessionStorage.getItem(companyKey(uid));if(!raw)return;const p=JSON.parse(raw) as {uid:string;payload:CompanyRequest};const d=p?.payload;if(p?.uid!==uid||!d||['requestId','expectedVersion','legalName','gstin','address','phone','stateCode','stateName'].some(k=>typeof d[k as keyof CompanyRequest]!=='string')||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new Error('Invalid recovery marker');pendingCompany=p;}
    catch{companyRecoveryBlocked=true;}
  }
  async function load() {
    if(!db || !auth?.currentUser){canManageSettings=false;loading=false;error='Sign in with an active WELLWITH OS account assigned to this module.';return;}
    loading=true;error='';expectedVersion='invalid';canManageSettings=false;
    try {
      const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
      if(!profile.exists()||!canAccessModule(profile.data().role, 'gstInvoice')||profile.data().status!=='active') throw new Error('Your assigned role does not have access to GST Invoice & Printer.');
      canManageSettings = canAccessModule(profile.data().role, 'settings');
      const [ss, cfg]=await Promise.all([
        getDocs(query(collection(db,'sales'),orderBy('createdAt','desc'),limit(500))),
        getDoc(doc(db,'businessSettings','invoice'))
      ]);
      sales=ss.docs.map(d=>{const v=d.data();return {id:d.id,invoiceNo:String(v.invoiceNo??d.id),channel:String(v.channel??'store'),status:String(v.status??'unknown'),paymentMode:String(v.paymentMode??'—'),customerName:String(v.customerName??''),customerMobile:String(v.customerMobile??''),customerGstin:String(v.customerGstin??''),customerAddress:String(v.customerAddress??''),customerState:String(v.customerState??''),customerStateCode:String(v.customerStateCode??''),items:Array.isArray(v.items)?v.items as Line[]:[],total:Number(v.total??0),createdAt:v.createdAt,saleDate:String(v.saleDate??''),invoiceIssueDate:String(v.invoiceIssueDate??v.saleDate??'')};});
      expectedVersion=versionOf(cfg.exists(),cfg.data()?.updatedAt);
      if(cfg.exists()) settings={...settings,...cfg.data()} as Settings;
      if(sales.length&&!selectedId) selectedId=sales[0].id;
      if(selected){customerGstin=selected.customerGstin||'';customerAddress=selected.customerAddress||'';placeStateCode=selected.customerStateCode||'29';placeStateName=selected.customerState || (placeStateCode==='29'?'Karnataka':'');}
    }catch(e){error=e instanceof Error?e.message:'Unable to load invoice data.';}finally{loading=false;}
  }
  async function saveSettings(){
    if(!functions||!auth?.currentUser||saving||loading||companyRecoveryBlocked)return;
    if(!canManageSettings){error='Only Owner or Super Admin can change company invoice settings.';return;}
    if(!pendingCompany){
      if(expectedVersion==='invalid'){error='Refresh the company settings before saving.';return;}
      const {legalName,gstin,address,phone,stateCode,stateName}=settings;
      const p={uid:auth.currentUser.uid,payload:{requestId:crypto.randomUUID(),expectedVersion,legalName,gstin,address,phone,stateCode,stateName}};
      try{sessionStorage.setItem(companyKey(p.uid),JSON.stringify(p));}catch{companyRecoveryBlocked=true;error='Settings were not sent: browser recovery storage unavailable.';return;}
      pendingCompany=p;
    }
    const p=$state.snapshot(pendingCompany);if(!p||p.uid!==auth.currentUser.uid)return;
    saving=true;error='';notice='';
    try{
      const result=await httpsCallable<CompanyRequest,{saved:boolean;replayed:boolean}>(functions,'saveInvoiceCompanyDetails')(p.payload);
      if(!result.data.saved)throw new Error('Company invoice settings save not confirmed.');
      sessionStorage.removeItem(companyKey(p.uid));if(auth?.currentUser?.uid!==p.uid)return;pendingCompany=null;
      await load();notice='Company invoice settings saved.';
    }catch(e){
      if(auth?.currentUser?.uid!==p.uid)return;
      const code=(e as {code?:string})?.code;
      if(['functions/invalid-argument','functions/failed-precondition','functions/already-exists'].includes(code??'')){
        try{sessionStorage.removeItem(companyKey(p.uid));pendingCompany=null;error=e instanceof Error?e.message:'Settings not saved. Refresh and review.';if(code==='functions/failed-precondition')expectedVersion='invalid';}catch{error='Unable to clear the saved request. Retry the same settings.';}
      }else error='Settings outcome not confirmed. Retry the same saved request.';
    }finally{saving=false;}
  }
  function printA4(){window.print();}
  function esc(s:string){return s.normalize('NFKD').replace(/[^\x20-\x7E]/g,' ');}
  function bytes(...v:number[]){return new Uint8Array(v);}
  async function connectPrinter(){
    error='';notice='';
    try{
      const api=serialApi();if(!api)throw new Error('Web Serial is unavailable. Use Chrome or Edge on localhost or HTTPS.');
      printerPort=await api.requestPort();
      const baudRate=Number(settings.printerBaudRate||9600);
      await printerPort.open({baudRate});printerConnected=true;notice=`Serial printer connected at ${baudRate} baud. In the browser permission dialog, choose the device mapped to ${settings.printerPortLabel||'your configured COM port'}.`;
    }catch(e){printerConnected=false;error=e instanceof Error?e.message:'Unable to connect to printer.';}
  }
  async function disconnectPrinter(){try{await printerPort?.close();}catch{}printerPort=null;printerConnected=false;notice='Printer disconnected.';}
  async function printThermal(){
    if(!selected||!printerPort?.writable){error='Select an invoice and connect the COM4 printer first.';return;}
    const writer=printerPort.writable.getWriter();
    const enc=new TextEncoder();
    const lines:string[]=[];
    const lineWidth=Number(settings.printerPaperWidthMm||58)>=80?48:32;
    lines.push(settings.legalName.toUpperCase(),settings.address,`GSTIN: ${settings.gstin}`,`TAX INVOICE`,selected.invoiceNo,'--------------------------------');
    lines.push(`Customer: ${selected.customerName||'Walk-in customer'}`);
    if(selected.customerMobile)lines.push(`Mobile: ${selected.customerMobile}`);
    if(customerGstin)lines.push(`GSTIN: ${customerGstin}`);
    lines.push(`Place of supply: ${placeStateName} (${placeStateCode})`,'--------------------------------');
    for(const r of gstRows){lines.push(esc(String(r.productName||'Item')).slice(0,lineWidth));lines.push(`${r.quantity||0} x ${money(Number(r.unitPrice||0)).replace('₹','Rs. ')} = ${money(r.gross).replace('₹','Rs. ')}`);lines.push(`HSN ${r.hsn||'-'} GST ${r.rate}% Taxable ${money(r.taxable)}`);}
    lines.push('--------------------------------',`Taxable: ${money(taxableTotal)}`);
    if(gstRows.some(r=>r.taxType==='legacy_recalculated')){if(sameState){lines.push(`CGST: ${money(cgstTotal).replace('₹','Rs. ')}`,`SGST: ${money(sgstTotal).replace('₹','Rs. ')}`);}else lines.push(`IGST: ${money(igstTotal||taxTotal).replace('₹','Rs. ')}`);}else if(gstRows.some(r=>r.taxType==='igst'))lines.push(`IGST: ${money(igstTotal).replace('₹','Rs. ')}`);else lines.push(`CGST: ${money(cgstTotal).replace('₹','Rs. ')}`,`SGST: ${money(sgstTotal).replace('₹','Rs. ')}`);
    lines.push(`TOTAL: ${money(grandTotal).replace('₹','Rs. ')}`,`Payment: ${selected.paymentMode}`,settings.invoiceFooter||'Thank you for your business!','\n\n\n');
    const payload=enc.encode(lines.join('\n'));
    try{await writer.write(bytes(0x1b,0x40));await writer.write(payload);await writer.write(bytes(0x1d,0x56,0x00));notice='Receipt sent to thermal printer.';}
    catch(e){error=e instanceof Error?e.message:'Thermal print failed.';}finally{writer.releaseLock();}
  }
  $effect(()=>{if(selected){customerGstin=selected.customerGstin||'';customerAddress=selected.customerAddress||'';placeStateCode=selected.customerStateCode||'29';placeStateName=selected.customerState || (placeStateCode==='29'?'Karnataka':'');}});
  if(auth)observeComponentAuth(auth,()=>{const uid=auth?.currentUser?.uid;if(uid)restoreCompany(uid);else{pendingCompany=null;companyRecoveryBlocked=false;expectedVersion='invalid';}void load();});else{loading=false;error='Firebase Authentication is not configured.';}
</script>

<svelte:head><title>GST Invoice & Printer · WELLWITH OS</title></svelte:head>
<header class="invoice-tools-heading no-print"><div><p class="eyebrow">BILLING & COMPLIANCE</p><h1>GST Invoice & Printer</h1><p class="muted">A4 tax invoice and 58 mm serial thermal receipt printing.</p></div><button class="action" onclick={load} disabled={loading}>↻ Refresh</button></header>
{#if error}<div class="message error no-print">{error}</div>{/if}{#if notice}<div class="message success no-print">{notice}</div>{/if}
{#if loading}<div class="panel">Loading invoice records…</div>{:else}
<nav class="invoice-tools-tabs no-print" aria-label="Printer and company settings"><button type="button" class:active={printSection==='print'} aria-pressed={printSection==='print'} disabled={saving||!!pendingCompany} onclick={()=>printSection='print'}>Invoice & printer</button><button type="button" class:active={printSection==='company'} aria-pressed={printSection==='company'} disabled={saving} onclick={()=>printSection='company'}>Company & GST</button></nav>
<div class="layout no-print" class:show-company={printSection==='company'}>
 <section class="panel company-panel">
  <h2>Company & GST settings</h2>
  {#if !canManageSettings}<p class="hint">Read-only for your role. Only Owner or Super Admin can change company settings.</p>{/if}
  <label>Legal business name<input bind:value={settings.legalName} disabled={!canManageSettings||saving||!!pendingCompany||companyRecoveryBlocked||loading}/></label>
  <label>GSTIN<input bind:value={settings.gstin} disabled={!canManageSettings||saving||!!pendingCompany||companyRecoveryBlocked||loading}/></label>
  <label>Registered address<textarea bind:value={settings.address} disabled={!canManageSettings||saving||!!pendingCompany||companyRecoveryBlocked||loading}></textarea></label>
  <div class="two"><label>Phone<input bind:value={settings.phone} disabled={!canManageSettings||saving||!!pendingCompany||companyRecoveryBlocked||loading}/></label><label>State code<input bind:value={settings.stateCode} disabled={!canManageSettings||saving||!!pendingCompany||companyRecoveryBlocked||loading}/></label></div>
  <label>State name<input bind:value={settings.stateName} disabled={!canManageSettings||saving||!!pendingCompany||companyRecoveryBlocked||loading}/></label>
  {#if canManageSettings}<button class="action primary" onclick={saveSettings} disabled={saving||loading||companyRecoveryBlocked||(!pendingCompany&&expectedVersion==='invalid')}>{saving?'Saving…':pendingCompany?'Retry same settings':'Save company settings'}</button>{/if}
  {#if pendingCompany}<p class="hint" role="status">Company settings request awaiting confirmation. Retry the same saved request.</p>{/if}
  {#if companyRecoveryBlocked}<p class="hint" role="alert">Recovery storage unavailable. No changes can be sent from this tab.</p>{/if}
  <p class="hint">Seller details are stored in Firestore at businessSettings/invoice.</p>
 </section>
 <section class="panel printer-panel">
  <h2>Printer · 58 mm thermal</h2>
  <div class="printer-status"><span class:online={printerConnected}></span>{printerConnected?'Connected · 9600 baud':'Not connected'}</div>
  <p class="hint">Saved setup: {settings.printerPaperWidthMm||58} mm · {settings.printerPortLabel||'COM4'} · {settings.printerBaudRate||9600} baud. Connect through Chrome/Edge Web Serial and choose the matching device in the browser picker; Web Serial does not accept a COM port name directly.</p>
  <div class="two"><button class="action primary" onclick={connectPrinter} disabled={printerConnected}>Connect printer</button><button class="action" onclick={disconnectPrinter} disabled={!printerConnected}>Disconnect</button></div>
  <p class="hint">ESC/POS text receipt, cut command where supported. Printer model and character width may require calibration.</p>
  <hr/>
  <h2>Choose invoice</h2>
  <input aria-label="Search invoice to print" placeholder="Find invoice, customer or mobile…" bind:value={invoiceSearch}/><select aria-label="Select invoice to print" bind:value={selectedId}><option value="">Select invoice…</option>{#if selected&&!filteredInvoices.some(row=>row.id===selectedId)}<option value={selectedId}>{selected.invoiceNo} · current selection</option>{/if}{#each filteredInvoices as s}<option value={s.id}>{s.invoiceNo} · {s.customerName||'Walk-in'} · {money(amount(s))}</option>{/each}</select>
  {#if selected}<div class="invoice-fields">
    <label>Customer GSTIN<input bind:value={customerGstin} placeholder="Optional"/></label>
    <label>Customer address<textarea bind:value={customerAddress} placeholder="Billing address"></textarea></label>
    <div class="two"><label>Place of supply state code<input bind:value={placeStateCode} placeholder="29"/></label><label>State name<input bind:value={placeStateName} placeholder="Karnataka"/></label></div>
    <p class="hint">Place of supply controls CGST/SGST versus IGST. Confirm customer location before printing.</p>
    <div class="two"><button class="action primary" onclick={printA4}>Print / Save A4 PDF</button><button class="action" onclick={printThermal} disabled={!printerConnected}>Print 58 mm receipt</button></div>
  </div>{/if}
 </section>
</div>
{#if selected}
<p class="preview-hint no-print">Invoice preview below. Swipe to view all columns; printed A4 layout is unchanged.</p>
<div class="invoice-paper" id="invoice-paper">
 <header><div><h1>{settings.legalName}</h1><p>{settings.address}</p><p>GSTIN: {settings.gstin} {#if settings.phone}· Phone: {settings.phone}{/if}</p></div><div class="tax-title">TAX INVOICE</div></header>
 <div class="invoice-meta"><div><b>Invoice No.</b><span>{selected.invoiceNo}</span><b>Invoice date</b><span>{selected.invoiceIssueDate||selected.saleDate||'As recorded in sales register'}</span>{#if selected.saleDate && selected.invoiceIssueDate && selected.saleDate!==selected.invoiceIssueDate}<b>Actual sale date</b><span>{selected.saleDate}</span>{/if}</div><div><b>Bill to</b><span>{selected.customerName||'Walk-in customer'}</span><span>{customerAddress||'—'}</span><span>{selected.customerMobile}</span>{#if customerGstin}<b>GSTIN: {customerGstin}</b>{/if}<span>Place of supply: {placeStateName} ({placeStateCode})</span></div></div>
 <table><thead><tr><th>#</th><th>Product / Description</th><th>HSN</th><th>Qty</th><th>Rate</th><th>GST</th><th>Taxable value</th><th>Total</th></tr></thead><tbody>{#each gstRows as r,i}<tr><td>{i+1}</td><td>{r.productName}<small>{r.sku}</small></td><td>{r.hsn||'—'}</td><td>{r.quantity} {r.unit}</td><td>{money(Number(r.unitPrice||0))}</td><td>{r.rate}%</td><td>{money(r.taxable)}</td><td>{money(r.gross)}</td></tr>{/each}</tbody></table>
 <div class="totals"><div><span>Taxable value</span><b>{money(taxableTotal)}</b></div> {#if gstRows.some(r=>r.taxType==='legacy_recalculated')}{#if sameState}<div><span>CGST</span><b>{money(cgstTotal)}</b></div><div><span>SGST</span><b>{money(sgstTotal)}</b></div>{:else}<div><span>IGST</span><b>{money(igstTotal||taxTotal)}</b></div>{/if}{:else if gstRows.some(r=>r.taxType==='igst')}<div><span>IGST</span><b>{money(igstTotal)}</b></div>{:else}<div><span>CGST</span><b>{money(cgstTotal)}</b></div><div><span>SGST</span><b>{money(sgstTotal)}</b></div>{/if}<div class="grand"><span>Invoice total</span><b>{money(grandTotal)}</b></div></div>
 <footer><div><p>Payment mode: {selected.paymentMode}</p><p>Sales channel: {selected.channel.toUpperCase()}</p><p>{settings.invoiceFooter||'Thank you for your business!'}</p></div><p class="signature">For {settings.legalName}<br/><br/>Authorised Signatory</p></footer>
 <p class="disclaimer">System-generated invoice layout. Verify GST classification, HSN, tax rates, place of supply, invoice series and statutory particulars with your tax professional before issuing as a compliant tax invoice.</p>
</div>
{/if}
{/if}

<style>
 .layout{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:16px}.panel{background:white;border:1px solid #e5ebe5;border-radius:11px;padding:17px;display:grid;gap:11px;align-content:start}.panel h2{font:700 14px Manrope;margin:0 0 3px}.panel label{display:grid;gap:5px;font-size:11px;color:#647168}.panel input,.panel textarea,.panel select,.panel>select{width:100%;box-sizing:border-box;border:1px solid #dfe6df;border-radius:7px;padding:10px;font:inherit;font-size:12px;background:white;color:#26352b}.panel textarea{min-height:62px;resize:vertical}.two{display:grid;grid-template-columns:1fr 1fr;gap:9px}.action{border:1px solid #dce5dc;background:white;color:#315d45;border-radius:8px;padding:10px 13px;font-size:11px;font-weight:700;cursor:pointer}.action.primary{background:#315d45;color:white;border-color:#315d45}.action:disabled{opacity:.5;cursor:not-allowed}.hint{font-size:10px;color:#7b887e;line-height:1.5;margin:0}.printer-status{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700}.printer-status span{width:9px;height:9px;border-radius:50%;background:#c45b4b}.printer-status span.online{background:#2f9b5b}.message{padding:11px 13px;border-radius:8px;font-size:12px;margin-bottom:12px}.message.error{background:#fff0ed;color:#a43e2e}.message.success{background:#eaf5ee;color:#23633e}.invoice-paper{background:white;border:1px solid #e5e8e3;padding:28px;max-width:980px;margin:0 auto;color:#202820;font-family:Arial,sans-serif}.invoice-paper header{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #253b2d;padding-bottom:15px}.invoice-paper h1{font-size:20px;margin:0 0 7px}.invoice-paper p{font-size:10px;line-height:1.5;margin:3px 0}.tax-title{font-size:18px;font-weight:800;white-space:nowrap}.invoice-meta{display:grid;grid-template-columns:1fr 1fr;gap:20px;padding:18px 0}.invoice-meta div{display:grid;gap:5px;font-size:11px}.invoice-meta b{font-size:10px;color:#647168}.invoice-paper table{width:100%;border-collapse:collapse;font-size:10px}.invoice-paper th{text-align:left;background:#f1f4f0;padding:9px 6px}.invoice-paper td{border-bottom:1px solid #e7ebe6;padding:9px 6px;vertical-align:top}.invoice-paper small{display:block;color:#6d796f;margin-top:3px}.totals{width:min(320px,100%);margin:16px 0 16px auto}.totals div{display:flex;justify-content:space-between;padding:5px 0;font-size:11px}.totals .grand{border-top:1px solid #293d30;margin-top:5px;padding-top:10px;font-size:14px;font-weight:800}.invoice-paper footer{border-top:1px solid #e1e7e0;padding-top:12px;display:flex;justify-content:space-between;gap:20px}.signature{text-align:right}.disclaimer{margin-top:20px;padding-top:8px;border-top:1px dashed #cfd8cf;color:#7a857d;font-size:9px!important}
 @media(max-width:850px){.layout{grid-template-columns:1fr}.invoice-paper{padding:15px;overflow:auto}.invoice-paper table{min-width:650px}}
 @media print{@page{size:A4;margin:12mm}:global(body){background:white!important}.no-print,:global(.sidebar),:global(.topbar){display:none!important}:global(.main-area),:global(.page-content){margin:0!important;padding:0!important}.invoice-paper{display:block!important;border:0;padding:0;max-width:none}.invoice-paper header,.invoice-meta,.invoice-paper table,.totals,.invoice-paper footer{break-inside:avoid}}
@media screen{.invoice-tools-heading{display:flex;justify-content:space-between;align-items:center;gap:9px;margin-bottom:12px}.invoice-tools-heading h1{font:800 27px Manrope,sans-serif;margin:0;color:#26392e;letter-spacing:-.04em}.invoice-tools-heading .muted{margin-top:4px;font-size:11px;color:#617268}.invoice-tools-heading .action{min-height:42px;font-size:12px;white-space:nowrap}.invoice-tools-tabs{display:none}.layout{gap:10px;min-width:0}.layout .panel{border-radius:14px;min-width:0;padding:13px;gap:9px}.layout .panel input,.layout .panel select,.layout .panel textarea{min-height:44px;border-radius:10px;font-size:14px;min-width:0}.layout .panel .action{min-height:42px;font-size:12px;white-space:normal}.layout .hint{font-size:11px;color:#617268}.preview-hint{font-size:11px;color:#617268;margin:8px 0}.invoice-paper{max-width:100%;overscroll-behavior-x:contain}}
@media screen and (max-width:950px){.invoice-tools-heading h1{font-size:23px}.invoice-tools-tabs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding:5px;border:1px solid #dce7df;border-radius:12px;background:#eaf1eb;margin-bottom:12px}.invoice-tools-tabs button{min-height:42px;border:1px solid transparent;border-radius:9px;background:transparent;color:#53665a;font-size:12px;font-weight:700}.invoice-tools-tabs button.active{background:#fff;border-color:#dce7df;color:#315d45}.invoice-tools-tabs button:disabled{opacity:.5}.layout{grid-template-columns:minmax(0,1fr)}.layout:not(.show-company) .company-panel,.layout.show-company .printer-panel{display:none}.layout.show-company~.invoice-paper,.layout.show-company~.preview-hint{display:none}}
@media screen and (max-width:650px){.invoice-tools-heading{flex-wrap:wrap}.invoice-tools-heading h1{font-size:21px}.layout .panel{padding:10px;gap:8px}.layout .panel input,.layout .panel select,.layout .panel textarea{font-size:16px}.layout .panel .action{font-size:11px}.layout .panel .two{gap:6px}.invoice-tools-tabs button{font-size:11px}}
</style>
