<script lang="ts">
  import {onMount} from 'svelte';
  type Details={name:string;alternateMobile:string;address:string;pincode:string;city:string;state:string};
  type Profile={leadId:string;primaryMobile:string;version:string;details:Details;orderReady:boolean;missingLead?:boolean;readOnly?:boolean};
  type Product={id:string;name:string;sku:string};
  type Intent={conversationId:string;requestId:string;items:Array<{productId:string;quantity:number}>;payment:'prepaid';details:Details};
  type Quote={quoteHash:string;items:Array<{productId:string;name:string;quantity:number;unitPrice:number;lineTotal:number}>;subtotal:number;total:number;deliveryCharge:number;codFee:number};
  type Confirm=Intent&{quoteHash:string};
  type Result={orderId:string;status:string;total:number};
  let {conversationId,actorUid,call,back,mode='order',suggestedName='',refreshHint='',online=true,initialItems=[],onDirtyChange=()=>{},onSaved=()=>{}}:{conversationId:string;actorUid:string;call:(action:string,input:Record<string,unknown>)=>Promise<unknown>;back:()=>void;mode?:'order'|'profile';suggestedName?:string;refreshHint?:string;online?:boolean;initialItems?:Array<{productId:string;quantity:number}>;onDirtyChange?:(dirty:boolean)=>void;onSaved?:()=>void}=$props();
  let profile=$state<Profile|null>(null),details=$state<Details>({name:'',alternateMobile:'',address:'',pincode:'',city:'',state:''}),saved=$state('');
  let products=$state<Product[]>([]),selected=$state<Array<{productId:string;quantity:number}>>([]),search=$state(''),cursor=$state<string|null>(null);
  let openOrder=$state(false),detailsExpanded=$state(false),loading=$state(false),saving=$state(false),quoting=$state(false),creating=$state(false),catalogueLoading=$state(false);
  let pendingSave=$state<{conversationId:string;requestId:string;version?:string;details:Details}|null>(null);
  let preview=$state<{intent:Intent;quote:Quote}|null>(null),pending=$state<Confirm|null>(null),recoveryId=$state(''),result=$state<Result|null>(null);
  let error=$state(''),notice=$state(''),lastRefreshHint=$state(''); let alive=false;
  const storageKey=$derived('wellwith:wa-order-recovery:'+actorUid+':'+conversationId);
  const dirty=$derived(JSON.stringify(details)!==saved);
  const validProfile=$derived(details.name.trim().length>=2&&(!details.pincode||/^[1-9]\d{5}$/.test(details.pincode))&&(!details.alternateMobile||/^[6-9]\d{9}$/.test(details.alternateMobile)));
  const validOrder=$derived(validProfile&&details.address.trim().length>=8&&/^[1-9]\d{5}$/.test(details.pincode)&&!!details.city.trim()&&!!details.state.trim());
  const locked=$derived(creating||!!pending||!!recoveryId);
  const filtered=$derived(products.filter(p=>(p.name+' '+p.sku).toLowerCase().includes(search.trim().toLowerCase())));
  const rows=$derived(selected.map(line=>({quantity:line.quantity,product:products.find(p=>p.id===line.productId)})).filter(line=>!!line.product));
  const money=(n:number)=>'₹'+n.toLocaleString('en-IN',{maximumFractionDigits:2});
  const message=(e:unknown,fallback:string)=>e instanceof Error&&e.message.length<250?e.message:fallback;
  function definitive(e:unknown){const code=String((e as {code?:unknown}|null)?.code??'');return ['functions/invalid-argument','functions/failed-precondition','functions/permission-denied','functions/unauthenticated'].includes(code);}
  function clearRecovery(){try{localStorage.removeItem(storageKey)}catch{} recoveryId='';}
  async function loadProfile(){
    loading=true;error='';
    try{let r:Profile;try{r=await call('profile',{conversationId}) as Profile;}catch(e){if(!definitive(e)||!['Customer identity needs review.','Customer link needs review.','Customer lead link needs review.','Multiple customer records match this WhatsApp number. Review CRM before continuing.'].includes(message(e,'')))throw e;const fallback=await call('readOnlyProfile',{conversationId}) as Profile|null;if(!fallback?.readOnly||fallback.orderReady!==false)throw e;r=fallback;}if(!r.primaryMobile||(!r.missingLead&&(!r.leadId||!r.version)))throw Error('Customer identity unavailable.');profile=r;details={...r.details};saved=JSON.stringify(details);if(mode==='profile'&&r.missingLead&&!details.name.trim()&&suggestedName.trim().length>=2&&!/^\+?[\d\s-]+$/.test(suggestedName.trim()))details.name=suggestedName.trim().slice(0,100);}
    catch(e){profile=null;error=message(e,'Could not load the linked CRM lead.');}finally{loading=false;}
  }
  async function catalogue(more=false){
    if(catalogueLoading||!profile?.orderReady)return;catalogueLoading=true;error='';
    try{const r=await call('catalogue',{conversationId,...(more&&cursor?{cursor}:{})}) as {products:Product[];nextCursor:string|null};products=more?[...products,...r.products.filter(p=>!products.some(x=>x.id===p.id))]:r.products;cursor=r.nextCursor;}
    catch(e){error=message(e,'Could not load products.');}finally{catalogueLoading=false;}
  }
  async function prefillReviewedReorder(){
    if(!alive||mode!=='order'||!initialItems.length||recoveryId||!profile?.orderReady||!validOrder||dirty)return;
    const wanted=initialItems.map(i=>({productId:i.productId,quantity:i.quantity}));if(wanted.length>30||new Set(wanted.map(x=>x.productId)).size!==wanted.length||wanted.some(x=>!x.productId||!Number.isInteger(x.quantity)||x.quantity<1||x.quantity>50)){error='The previous order contains quantities that need manual review. No products were selected.';return;}
    openOrder=true;detailsExpanded=false;await catalogue();
    for(let n=0;alive&&!error&&cursor&&wanted.some(x=>!products.some(p=>p.id===x.productId))&&n<3;n++)await catalogue(true);
    if(!alive)return;if(error||wanted.some(x=>!products.some(p=>p.id===x.productId))){error='One or more previous products are no longer available in the active catalogue. Select current products manually.';return;}
    selected=wanted;notice='Reviewed reorder items selected. Preview uses today’s verified price; no order has been created.';
  }
  async function save(){
    if(!online||!profile||profile.readOnly||saving||locked||(!pendingSave&&(!validProfile||!dirty)))return;saving=true;error='';notice='';
    const isNew=profile.missingLead===true;
    const input=pendingSave??{conversationId,requestId:crypto.randomUUID(),...(isNew?{}:{version:profile.version}),details:{...details}};pendingSave=JSON.parse(JSON.stringify(input));
    try{const r=await call(isNew?'createProfile':'saveProfile',input) as {saved:boolean};if(!r.saved)throw Error('Save not confirmed');
      pendingSave=null;await loadProfile();if(profile&&!profile.missingLead){notice=isNew?'CRM lead created.':'Customer details saved.';if(alive)onSaved();preview=null;if(openOrder)detailsExpanded=false;}}
    catch(e){if(definitive(e)){pendingSave=null;}error=message(e,'Could not confirm the save. Retry the same request.');}finally{saving=false;}
  }
  function add(id:string){if(locked||quoting||preview||result)return;const line=selected.find(x=>x.productId===id);if(line){if(line.quantity<50)line.quantity++;}else if(selected.length<30)selected.push({productId:id,quantity:1});}
  function reduce(id:string){if(locked||quoting||preview)return;const line=selected.find(x=>x.productId===id);if(!line)return;if(line.quantity===1)selected=selected.filter(x=>x.productId!==id);else line.quantity--;}
  async function openCart(){if(!profile?.orderReady||!validOrder||dirty||pendingSave)return;openOrder=true;detailsExpanded=false;if(!products.length)await catalogue();}
  async function getQuote(){
    if(!profile?.orderReady||!validOrder||dirty||!selected.length||locked||quoting||pendingSave)return;
    quoting=true;error='';notice='';
    const intent:Intent={conversationId,requestId:crypto.randomUUID(),items:selected.map(x=>({...x})),payment:'prepaid',details:{...details}};
    try{const q=await call('previewOrder',intent) as Quote;if(!q.quoteHash||!Number.isFinite(q.total)||q.total<=0)throw Error('Quote not confirmed.');preview={intent,quote:q};}
    catch(e){error=message(e,'Could not verify the order price.');}finally{quoting=false;}
  }
  async function recover(){
    if(!recoveryId||creating)return;creating=true;error='';
    try{const r=await call('recoverOrder',{conversationId,requestId:recoveryId}) as Result&{found:boolean};
      if(r.found&&r.orderId){result=r;pending=null;preview=null;clearRecovery();}
      else error='Order confirmation is still unresolved. Check again before creating another order.';}
    catch(e){error=message(e,'Could not verify the previous order. Check again.');}finally{creating=false;}
  }
  async function confirm(){
    if(creating||result||(!pending&&!preview))return;
    const wasPending=!!pending;
    const input:Confirm=pending??{...preview!.intent,quoteHash:preview!.quote.quoteHash};
    if(!wasPending){
      try{localStorage.setItem(storageKey,input.requestId);if(localStorage.getItem(storageKey)!==input.requestId)throw Error('Storage unavailable');}
      catch{error='Order recovery storage is unavailable. Use a supported browser before confirming.';return;}
    }
    recoveryId=input.requestId;pending=JSON.parse(JSON.stringify(input));creating=true;error='';
    try{const r=await call('confirmOrder',input) as Result;if(!r.orderId||!Number.isFinite(r.total))throw Error('Order not confirmed');result=r;pending=null;preview=null;clearRecovery();}
    catch(e){if(!wasPending&&definitive(e)){pending=null;preview=null;clearRecovery();error=message(e,'Order was not created. Review and quote again.');}
     else error='Order confirmation is uncertain. Retry the same order or check its status; do not create another.';}
    finally{creating=false;}
  }
  function another(){if(locked)return;result=null;preview=null;selected=[];search='';notice='';error='';openOrder=true;}
  onMount(()=>{alive=true;lastRefreshHint=refreshHint;try{recoveryId=localStorage.getItem(storageKey)??'';}catch{}void loadProfile().then(()=>prefillReviewedReorder());if(recoveryId&&mode==='order')void recover();return()=>{alive=false;};});
  $effect(()=>{if(alive&&mode==='profile'&&online&&refreshHint&&refreshHint!==lastRefreshHint&&!loading&&!saving&&!dirty&&!pendingSave){lastRefreshHint=refreshHint;void loadProfile();}});
  $effect(()=>{if(mode==='profile')onDirtyChange(!!profile&&(dirty||!!pendingSave||saving));});
</script>
<section class="sales-desk" class:profile-only={mode==='profile'} aria-label={mode==='profile'?'WhatsApp lead fields':'WhatsApp sales desk'}>
 {#if mode==='order'}<header class="desk-header"><button class="back" aria-label="Back to chat" onclick={back} disabled={creating||saving}>←</button><div><small>WELLWITH OS · WHATSAPP</small><h1>Sales Desk</h1></div></header>{/if}
 {#if loading}<p role="status">Loading linked CRM lead…</p>{/if}
 {#if profile}
 <div class="card">
 {#if openOrder&&!detailsExpanded}
 <div class="card-heading"><div><h2>{details.name}</h2><p>{profile.primaryMobile} · Verified number</p></div><button class="mini-edit" disabled={locked||!!preview||!!result} onclick={()=>detailsExpanded=true}>Edit</button></div><p class="address-summary">{details.address}, {details.city}, {details.state} {details.pincode}</p>
 {:else}
 <div class="card-heading"><div><h2>{mode==='profile'?'Lead fields':'Customer details'}</h2><p>{profile.missingLead?'No linked lead · verified WhatsApp number':mode==='profile'?'Verified CRM lead details':'Linked CRM lead'}</p></div><span class="chip">{profile.missingLead?'New':dirty?'Unsaved':'✓ Saved'}</span></div>
 {#if profile.readOnly}<p role="status">Verified CRM lead fields · read only. Order identity requires review; no order can be created from these details.</p>{/if}
 <fieldset disabled={profile.readOnly||!online||saving||locked||!!pendingSave||!!preview||!!result}>
 <label>Name<input bind:value={details.name} placeholder="Customer name" maxlength="100" required={mode==='profile'}/></label>
 <label>WhatsApp number<input value={profile.primaryMobile} readonly aria-label="WhatsApp number"/><small>Verified conversation number · locked</small></label>
 <label>Alternate number<span class="alternate-row"><input bind:value={details.alternateMobile} placeholder="Optional" inputmode="numeric" maxlength="10"/>{#if mode==='profile'&&profile.details.alternateMobile===details.alternateMobile&&/^[6-9]\d{9}$/.test(details.alternateMobile)}<a href={'tel:+91'+details.alternateMobile} aria-label="Call saved alternate number" title="Call saved alternate number"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 2a15 15 0 0 1-7-7l2-2z"/></svg></a>{/if}</span></label>
 <label>Address<textarea bind:value={details.address} rows="2" placeholder="House, street, locality" maxlength="400"></textarea></label>
 <div class="field-grid"><label>City<input bind:value={details.city} maxlength="70"/></label><label>PIN code<input bind:value={details.pincode} inputmode="numeric" maxlength="6"/></label></div>
 <label>State<input bind:value={details.state} maxlength="70" placeholder="State"/></label>
 </fieldset>
 <button class="secondary wide" disabled={profile.readOnly||!online||saving||locked||!!preview||!!result||(!pendingSave&&(!validProfile||!dirty))} onclick={()=>void save()}>{saving?'Saving…':pendingSave?'Retry same save':profile.missingLead?(mode==='profile'?'＋ Create CRM Lead':'Create CRM lead'):'Save to CRM'}</button>
 {#if mode==='profile'}<button type="button" class="secondary wide" disabled={!online||saving||loading||dirty||!!pendingSave} onclick={()=>void loadProfile()}>Refresh lead fields</button>{#if refreshHint&&refreshHint!==lastRefreshHint&&dirty}<small>New form submitted. Save or discard your edits before refreshing.</small>{/if}{/if}
 {#if openOrder&&!dirty}<button class="secondary wide" onclick={()=>detailsExpanded=false} disabled={saving||locked||!!pendingSave}>Done editing</button>{/if}
 {/if}
 </div>
 {:else if !loading}<div class="card"><h2>CRM identity review</h2><p>Resolve the matching CRM records before saving details or creating an order. No records have been changed.</p><button class="secondary wide" disabled={!online} onclick={()=>void loadProfile()}>Refresh CRM details</button>{#if mode==='order'}<button class="secondary wide" onclick={back}>Back to chat</button>{/if}</div>{/if}
 {#if notice}<p role="status" class="success">{notice}</p>{/if}
 {#if error}<p role="alert" class="error">{error}</p>{/if}
 {#if mode==='profile'}{#if recoveryId}<p class="muted">Open Sales Desk to recover a pending order before editing.</p>{/if}{:else if result}<div class="card success-card"><h2>Order request created</h2><p>{result.orderId} · {result.status.replaceAll('_',' ')}</p><strong>{money(result.total)}</strong><p>No payment has been collected and no invoice has been issued.</p><button class="primary wide" onclick={another}>＋ Start another order</button></div>
 {:else if recoveryId&&!pending}
 <div class="card"><h2>Recover previous order</h2><p>Check its status before creating another order.</p><button class="primary wide" disabled={creating} onclick={()=>void recover()}>{creating?'Checking…':'Check pending request'}</button></div>
 {:else if profile&&!openOrder}
 {#if !profile.orderReady}<p class="muted">{profile.missingLead?'Enter the customer details and create a CRM lead. A verified customer record is required before creating an order.':'A verified customer record is needed before creating an order.'}</p>{/if}
 <button class="primary wide" disabled={!profile.orderReady||!validOrder||dirty||!!pendingSave||locked} onclick={()=>void openCart()}>＋ Create order</button>
 {:else if profile&&openOrder}
 <div class="card">
 <div class="card-heading"><div><h2>Order details</h2><p>New request · server-verified pricing</p></div><span class="chip">Draft</span></div>
 <fieldset disabled={locked||quoting||!!preview}>
 <label>Find product<input type="search" bind:value={search} placeholder="Search catalogue"/></label>
 <div class="catalogue">{#each filtered as product (product.id)}<div class="product"><div><strong>{product.name}</strong><small>{product.sku}</small></div><button class="add" type="button" onclick={()=>add(product.id)} aria-label={'Add '+product.name}>＋</button></div>{/each}</div>
 {#if cursor||(!products.length&&!catalogueLoading)}<button class="secondary wide" disabled={catalogueLoading} onclick={()=>void catalogue(!!cursor)}>{catalogueLoading?'Loading…':cursor?'Load more products':'Retry catalogue'}</button>{/if}
 {#if rows.length}<div class="cart"><h3>Selected products</h3>{#each rows as row (row.product!.id)}<div class="product"><div><strong>{row.product!.name}</strong></div><div class="quantity"><button type="button" aria-label={'Remove one '+row.product!.name} onclick={()=>reduce(row.product!.id)}>−</button><span>{row.quantity}</span><button type="button" aria-label={'Add one '+row.product!.name} onclick={()=>add(row.product!.id)}>＋</button></div></div>{/each}</div>{/if}
 <label>Payment preference<select aria-label="Payment preference"><option>Prepaid · customer price</option><option disabled>Cash on delivery · awaiting rates</option></select></label>
 </fieldset>
 {#if preview}<div class="totals">{#each preview.quote.items as item (item.productId)}<div><span>{item.name} × {item.quantity}</span><b>{money(item.lineTotal)}</b></div>{/each}<div><span>Subtotal</span><b>{money(preview.quote.subtotal)}</b></div><div><span>Delivery</span><b>{money(preview.quote.deliveryCharge)}</b></div><div class="grand"><span>Verified order total</span><b>{money(preview.quote.total)}</b></div><small>Pending review only. Payment is not collected here.</small></div>
 <button class="primary wide" disabled={creating} onclick={()=>void confirm()}>{creating?'Confirming…':pending?'Retry same order':'Confirm order · '+money(preview.quote.total)}</button>
 {#if !locked}<button class="secondary wide" onclick={()=>preview=null}>Edit order</button>{:else if !creating}<button class="secondary wide" onclick={()=>void recover()}>Check pending request</button>{/if}
 {:else}<button class="primary wide" disabled={locked||quoting||dirty||!!pendingSave||!validOrder||!rows.length} onclick={()=>void getQuote()}>{quoting?'Checking price…':'Review order price'}</button>{/if}
 <small class="muted">Each genuine order receives its own unique ID. Retries reuse the same request.</small>
 </div>
 {/if}
</section>
<style>
.sales-desk{max-width:480px;margin:0 auto;padding:12px;display:grid;gap:12px;font:14px/1.45 system-ui;color:#203b2b;background:#f3f6f1;box-sizing:border-box}.sales-desk *{box-sizing:border-box}.mini-edit{border:1px solid #dce5da;border-radius:8px;background:#f8fbf7;color:#315c3b;padding:7px 12px;min-height:36px}.card .address-summary{margin:0;font-size:13px}.desk-header{display:flex;align-items:center;gap:10px}.desk-header div{flex:1}.desk-header small{font-size:10px;letter-spacing:.07em;font-weight:700;color:#54705b}.desk-header h1{font-size:21px;margin:0}.back,.add{min-width:40px;height:40px;border:1px solid #d5e1d4;background:#fff;border-radius:10px;color:#315a39;font-size:22px}.badge,.chip{white-space:nowrap;border-radius:999px;background:#e4efe4;color:#275738;padding:5px 8px;font-size:10px;font-weight:700}.card{background:white;border:1px solid #dce6da;border-radius:16px;padding:14px;display:grid;gap:12px}.card-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}.card h2,.card h3{margin:0;font-size:16px}.card h3{font-size:13px}.card p{margin:2px 0;color:#64786b;font-size:12px}.sales-desk fieldset{margin:0;padding:0;border:0;display:grid;gap:9px;min-width:0}.sales-desk label{display:grid;gap:4px;font-size:12px;font-weight:650;min-width:0}.sales-desk label small,.muted,.totals small{font-size:11px;color:#68796c;font-weight:400}.sales-desk input,.sales-desk textarea,.sales-desk select{width:100%;min-height:43px;min-width:0;border:1px solid #dce4d9;border-radius:9px;padding:9px 10px;background:#fafcf9;color:#21382b;font:16px system-ui}.sales-desk input[readonly]{background:#eef3ed;color:#4c6653}.field-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.primary,.secondary{cursor:pointer;border-radius:10px;padding:10px 14px;min-height:44px;border:0;font:600 14px system-ui}.primary{background:#315c3b;color:white}.secondary{border:1px solid #cddccd;color:#345c3d;background:#f8fbf7}.wide{width:100%}button:disabled{opacity:.5;cursor:not-allowed}.catalogue,.cart{display:grid;gap:4px}.catalogue{max-height:180px;overflow:auto}.product{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-bottom:1px solid #e8ede6}.product>div:first-child{display:grid;gap:2px;min-width:0}.product strong{font-size:13px}.product small{font-size:11px;color:#627765}.quantity{display:flex;align-items:center;gap:8px}.quantity button{height:32px;min-width:32px;background:#eef4ec;border:1px solid #dce5da;border-radius:8px}.totals{display:grid;gap:5px;background:#f7faf5;padding:10px;border-radius:10px}.totals>div{display:flex;justify-content:space-between}.grand{border-top:1px solid #dce6da;padding-top:8px;font-size:15px}.success,.error{margin:0;padding:10px;border-radius:10px;font-size:13px}.success,.success-card{background:#e8f4e9}.error{background:#ffefeb;color:#853927}.success-card>strong{font-size:24px}
.alternate-row{display:flex;gap:6px;align-items:center}.alternate-row input{flex:1;min-width:0}.alternate-row a{display:grid;place-items:center;width:38px;height:38px;flex:none;color:#315c3b;background:#edf4eb;border:1px solid #cddccd;border-radius:8px;text-decoration:none;font-size:18px}.profile-only.sales-desk{padding:0;max-width:none;width:100%;background:transparent;gap:6px;font-size:12px}.profile-only .card{padding:9px;border-radius:10px;gap:7px}.profile-only .card h2{font-size:14px}.profile-only .card p{font-size:11px}.profile-only fieldset{gap:6px}.profile-only label{font-size:11px}.profile-only input,.profile-only textarea,.profile-only select{min-height:36px;padding:6px 8px;font-size:14px}.profile-only textarea{resize:vertical}.profile-only .field-grid{gap:6px}.profile-only .secondary{min-height:40px;padding:7px;font-size:12px}@media(max-width:760px){.profile-only input,.profile-only textarea,.profile-only select{font-size:16px;min-height:44px}.profile-only .alternate-row a{height:44px;width:44px}}
</style>

