<script lang="ts">
  import { signInWithCustomToken, signOut } from 'firebase/auth';
  import { httpsCallable } from 'firebase/functions';
  import { auth, functions } from '../../services/firebase/client';

  type Product = { id: string; sku: string; name: string; category: string; description: string; imageUrl: string; unit: string; price: number };
  type History = { id: string; invoiceNo: string; date: string; total: number; status: string; items: { name: string; quantity: number }[] };
  let mobile = $state('');
  let pin = $state('');
  let newCustomerName = $state('');
  let confirmPin = $state('');
  let authMode = $state<'existing'|'new'>('existing');
  let invitationToken = $state(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('invite') ?? '' : '');
  let currentPin = $state('');
  let newPin = $state('');
  let customerName = $state('');
  let address = $state('');
  let products = $state<Product[]>([]);
  let history = $state<History[]>([]);
  let cart = $state<Record<string, number>>({});
  let mustChangePin = $state(false);
  let busy = $state(false);
  let error = $state('');
  let notice = $state('');
  let query = $state('');
  const fmt = (n:number) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n);
  const cartItems = $derived(products.filter(p => (cart[p.id] ?? 0) > 0));
  const total = $derived(cartItems.reduce((sum,p)=>sum+p.price*(cart[p.id]??0),0));
  const filtered = $derived(products.filter(p => `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(query.trim().toLowerCase())));

  async function finishCustomerLogin(customToken:string, forcePinChange=false) {
    await signInWithCustomToken(auth!,customToken);
    mustChangePin=forcePinChange;
    pin='';
    if (!forcePinChange) await loadStore();
  }
  async function login() {
    error=''; notice='';
    if (!functions || !auth) { error='Store login is not configured.'; return; }
    if (!/^\\d{10}$/.test(mobile.replace(/\\D/g,'')) || !/^\\d{4}$/.test(pin)) { error='Enter a valid 10-digit mobile number and 4-digit PIN.'; return; }
    busy=true;
    try {
      const call=httpsCallable(functions,'customerStoreLogin');
      const result=await call({mobile,pin});
      const data=result.data as {customToken:string;mustChangePin?:boolean};
      await finishCustomerLogin(data.customToken,data.mustChangePin===true);
    } catch(e) { error=e instanceof Error?e.message:'Unable to sign in. Check your details.'; }
    finally {busy=false;}
  }
  async function activateExistingCustomer() {
    error='';notice='';
    if(!functions||!auth||!invitationToken){error='Open the invitation link sent by WELLWITH.';return;}
    if(!/^\\d{10}$/.test(mobile.replace(/\\D/g,''))||!/^\\d{4}$/.test(newPin)||newPin!==confirmPin){error='Check your mobile number and make sure both PIN entries match.';return;}
    busy=true;
    try{
      const call=httpsCallable(functions,'activateCustomerStore');
      const result=await call({mobile,invitationToken,pin:newPin});
      const data=result.data as {customToken:string};
      await finishCustomerLogin(data.customToken);
      notice='Your customer store PIN is set. Welcome to WELLWITH.';
      invitationToken='';
    }catch(e){error=e instanceof Error?e.message:'Unable to activate this invitation.';}
    finally{busy=false;}
  }
  async function registerNewCustomer() {
    error='';notice='';
    if(!functions||!auth){error='Store registration is not configured.';return;}
    if(newCustomerName.trim().length<2||!/^\\d{10}$/.test(mobile.replace(/\\D/g,''))||!/^\\d{4}$/.test(newPin)||newPin!==confirmPin){error='Enter your name, a valid 10-digit mobile number, and matching 4-digit PINs.';return;}
    busy=true;
    try{
      const call=httpsCallable(functions,'registerNewCustomerStore');
      const result=await call({name:newCustomerName.trim(),mobile,pin:newPin});
      const data=result.data as {customToken:string};
      await finishCustomerLogin(data.customToken);
      notice='Your WELLWITH customer store account is ready.';
    }catch(e){error=e instanceof Error?e.message:'Unable to create your customer account.';}
    finally{busy=false;}
  }
  async function loadStore() {
    if (!functions) return;
    const call=httpsCallable(functions,'getCustomerStoreData');
    const result=await call({});
    const data=result.data as {customer:{name:string;shippingAddress:string;city:string;state:string;pincode:string};products:Product[];history:History[]};
    customerName=data.customer.name; address=[data.customer.shippingAddress,data.customer.city,data.customer.state,data.customer.pincode].filter(Boolean).join(', ');
    products=data.products; history=data.history;
  }
  async function updatePin() {
    error=''; notice='';
    if (!functions || !auth) return;
    if (!/^\\d{4}$/.test(newPin) || newPin===currentPin) {error='Choose a different 4-digit PIN.';return;}
    busy=true;
    try {
      const call=httpsCallable(functions,'changeCustomerStorePin');
      await call({currentPin,newPin});
      mustChangePin=false; pin=''; currentPin=''; newPin='';
      notice='Your PIN has been updated.';
      await loadStore();
    } catch(e) {error=e instanceof Error?e.message:'Unable to change PIN.';}
    finally {busy=false;}
  }
  function changeQty(id:string,delta:number) {
    const next=Math.max(0,Math.min(50,(cart[id]??0)+delta));
    cart={...cart,[id]:next};
  }
  async function placeOrder() {
    error='';notice='';
    if (!functions) return;
    if (cartItems.length===0) {error='Add at least one product to your cart.';return;}
    if (address.trim().length<8) {error='Enter a complete delivery address.';return;}
    busy=true;
    try {
      const call=httpsCallable(functions,'submitCustomerReorder');
      const result=await call({items:cartItems.map(p=>({productId:p.id,quantity:cart[p.id]})),address:address.trim()});
      const data=result.data as {requestId:string;total:number};
      notice=`Reorder request ${data.requestId} submitted. Total: ${fmt(data.total)}. The store will review and confirm it.`;
      cart={};
    } catch(e) {error=e instanceof Error?e.message:'Unable to submit reorder request.';}
    finally {busy=false;}
  }
  async function logout() { if(auth) await signOut(auth); products=[];history=[];cart={};mustChangePin=false; }
</script>

<svelte:head><title>WELLWITH · Customer Reorder Store</title><meta name="description" content="Reorder your WELLWITH products online."/></svelte:head>
<div class="store-shell">
 <header><div class="brand"><span>W</span><div><strong>WELLWITH</strong><small>Customer Store</small></div></div>{#if customerName}<button class="quiet" onclick={logout}>Sign out</button>{/if}</header>
 {#if error}<div class="alert error">{error}</div>{/if}{#if notice}<div class="alert success">{notice}</div>{/if}
 {#if !customerName && !mustChangePin}
  {#if invitationToken}
   <section class="login-card"><p class="eyebrow">EXISTING CUSTOMER</p><h1>Activate your store access</h1><p>Enter the mobile number registered with WELLWITH and create your personal 4-digit PIN.</p>
    <label>Registered mobile number<input bind:value={mobile} inputmode="numeric" autocomplete="tel" maxlength="10" placeholder="10-digit mobile number"/></label>
    <label>Create 4-digit PIN<input bind:value={newPin} inputmode="numeric" autocomplete="new-password" maxlength="4" type="password" placeholder="••••"/></label>
    <label>Confirm 4-digit PIN<input bind:value={confirmPin} inputmode="numeric" autocomplete="new-password" maxlength="4" type="password" placeholder="••••"/></label>
    <button class="primary" onclick={activateExistingCustomer} disabled={busy}>{busy?'Activating…':'Create PIN & open store'}</button>
   </section>
  {:else}
   <section class="login-card"><p class="eyebrow">WELCOME TO WELLWITH</p><h1>Reorder with ease.</h1>
    <div class="mode-tabs"><button class:active={authMode==='existing'} onclick={()=>authMode='existing'}>Existing customer</button><button class:active={authMode==='new'} onclick={()=>authMode='new'}>New customer</button></div>
    {#if authMode==='existing'}
     <p>Sign in with your registered mobile number and personal 4-digit PIN. First-time access? Ask the store for your private invitation link.</p>
     <label>Mobile number<input bind:value={mobile} inputmode="numeric" autocomplete="tel" maxlength="10" placeholder="10-digit mobile number"/></label>
     <label>4-digit PIN<input bind:value={pin} inputmode="numeric" autocomplete="current-password" maxlength="4" type="password" placeholder="••••"/></label>
     <button class="primary" onclick={login} disabled={busy}>{busy?'Signing in…':'Sign in'}</button>
     <small>First time here? Contact WELLWITH to receive your personal invitation link.</small>
    {:else}
     <p>Create a new WELLWITH customer account using your name, mobile number and a personal 4-digit PIN.</p>
     <label>Full name<input bind:value={newCustomerName} autocomplete="name" maxlength="100" placeholder="Your full name"/></label>
     <label>Mobile number<input bind:value={mobile} inputmode="numeric" autocomplete="tel" maxlength="10" placeholder="10-digit mobile number"/></label>
     <label>Create 4-digit PIN<input bind:value={newPin} inputmode="numeric" autocomplete="new-password" maxlength="4" type="password" placeholder="••••"/></label>
     <label>Confirm 4-digit PIN<input bind:value={confirmPin} inputmode="numeric" autocomplete="new-password" maxlength="4" type="password" placeholder="••••"/></label>
     <button class="primary" onclick={registerNewCustomer} disabled={busy}>{busy?'Creating account…':'Create account & open store'}</button>
     <small>Existing customers must use their invitation link so their previous purchase history stays linked to the correct account.</small>
    {/if}
   </section>
  {/if} {:else if mustChangePin}
  <section class="login-card"><p class="eyebrow">FIRST-TIME SETUP</p><h1>Change your temporary PIN</h1><p>Choose a new 4-digit PIN before accessing your reorder store.</p>
   <label>Temporary PIN<input bind:value={currentPin} type="password" inputmode="numeric" maxlength="4"/></label>
   <label>New 4-digit PIN<input bind:value={newPin} type="password" inputmode="numeric" maxlength="4"/></label>
   <button class="primary" onclick={updatePin} disabled={busy}>{busy?'Updating…':'Save new PIN'}</button>
  </section>
 {:else}
  <section class="welcome"><div><p class="eyebrow">YOUR WELLWITH STORE</p><h1>Hello, {customerName}</h1><p>Browse products and send a reorder request directly to our team.</p></div></section>
  <section class="history"><h2>Recent orders</h2>{#if history.length===0}<p class="muted">No previous orders found.</p>{:else}<div class="history-list">{#each history as h}<article><div><strong>{h.invoiceNo||'Previous order'}</strong><small>{h.date?new Date(h.date).toLocaleDateString('en-IN'):'Date unavailable'} · {h.status}</small></div><b>{fmt(h.total)}</b></article>{/each}</div>{/if}</section>
  <div class="catalog-layout"><section class="catalog"><div class="section-head"><div><h2>Shop products</h2><p>Online prices · Final confirmation by store team</p></div><input bind:value={query} placeholder="Search products…"/></div>
   {#if filtered.length===0}<p class="muted">No products match your search.</p>{:else}<div class="product-grid">{#each filtered as p}<article class="product-card">
    {#if p.imageUrl}<img src={p.imageUrl} alt={p.name}/>{:else}<div class="product-placeholder">W</div>{/if}
    <small>{p.category}</small><h3>{p.name}</h3><p>{p.description}</p><strong>{fmt(p.price)} <small>/ {p.unit}</small></strong>
    <div class="quantity"><button onclick={()=>changeQty(p.id,-1)} aria-label="Decrease quantity">−</button><b>{cart[p.id]??0}</b><button onclick={()=>changeQty(p.id,1)} aria-label="Increase quantity">+</button></div>
   </article>{/each}</div>{/if}
  </section>
  <aside class="cart"><h2>Your reorder</h2>{#if cartItems.length===0}<p class="muted">Your cart is empty.</p>{:else}{#each cartItems as p}<div class="cart-line"><span>{p.name} × {cart[p.id]}</span><b>{fmt(p.price*(cart[p.id]??0))}</b></div>{/each}{/if}
   <div class="cart-total"><span>Estimated total</span><strong>{fmt(total)}</strong></div>
   <label>Delivery address<textarea bind:value={address} rows="4" placeholder="Enter complete delivery address"></textarea></label>
   <button class="primary" onclick={placeOrder} disabled={busy||cartItems.length===0}>{busy?'Submitting…':'Submit reorder request'}</button>
   <small>Your request is reviewed by the store. This does not reserve stock or create a tax invoice.</small>
  </aside></div>
 {/if}
 <footer>WELLWITH · Mangaluru <span>Questions? Contact the store.</span></footer>
</div>

<style>
 :global(*){box-sizing:border-box} :global(body){margin:0;background:#f7f5ed;color:#253426;font-family:Inter,system-ui,-apple-system,sans-serif}
 .store-shell{max-width:1180px;margin:0 auto;padding:20px 24px 36px;min-height:100vh}
 header{display:flex;align-items:center;justify-content:space-between;padding:8px 0 22px;border-bottom:1px solid #e4e1d6}
 .brand{display:flex;align-items:center;gap:10px}.brand>span{display:grid;place-items:center;width:40px;height:40px;background:#344326;color:#fff;border-radius:10px;font-weight:800}.brand strong,.brand small{display:block}.brand small{font-size:11px;color:#7a806f;margin-top:2px}
 h1,h2,h3,p{margin-top:0}h1{font-size:clamp(28px,5vw,44px);letter-spacing:-1.5px;margin-bottom:8px}h2{font-size:20px;margin-bottom:12px}p{color:#687263;line-height:1.5}
 .eyebrow{font-size:10px;letter-spacing:1.8px;color:#8b7b43;font-weight:800}
 button{font:inherit;cursor:pointer;border:0}.primary{background:#344326;color:white;border-radius:8px;padding:13px 18px;font-weight:700;width:100%}.primary:disabled{opacity:.55;cursor:not-allowed}.quiet{background:transparent;color:#344326;font-weight:700}
 .mode-tabs{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:18px 0}.mode-tabs button{padding:10px 8px;border:1px solid #e2e5da;border-radius:8px;background:#f8f8f3;color:#52604d;font-weight:700;font-size:12px}.mode-tabs button.active{background:#344326;color:#fff;border-color:#344326}.login-card{max-width:420px;margin:8vh auto;background:#fff;border:1px solid #e8e5da;border-radius:16px;padding:30px;box-shadow:0 12px 35px #2634260b}
 label{display:block;font-size:12px;font-weight:700;color:#4a5546;margin:14px 0}input,textarea{display:block;width:100%;margin-top:7px;border:1px solid #dedfd5;border-radius:8px;padding:12px;font:inherit;background:#fff;color:#263426}input:focus,textarea:focus{outline:2px solid #b4bc9b;border-color:#78866b}.login-card small,.cart small{display:block;color:#858b7d;font-size:11px;line-height:1.5;margin-top:14px}
 .alert{padding:12px 14px;border-radius:8px;margin:14px 0;font-size:13px}.error{background:#fcebea;color:#9b302b}.success{background:#edf4e9;color:#385a32}
 .welcome{padding:34px 0 18px}.history{background:#fff;border:1px solid #e8e5da;border-radius:12px;padding:18px;margin-bottom:24px}.history-list article{display:flex;justify-content:space-between;padding:10px 0;border-top:1px solid #f0efe9}.history-list small{display:block;color:#858b7d;font-size:11px;margin-top:4px}
 .catalog-layout{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:20px;align-items:start}.section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.section-head p{font-size:12px;margin:0}.section-head input{max-width:240px;margin:0}
 .product-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.product-card{background:#fff;border:1px solid #e8e5da;border-radius:12px;padding:12px;min-width:0}.product-card img,.product-placeholder{width:100%;height:130px;object-fit:contain;background:#f8f7f1;border-radius:8px}.product-placeholder{display:grid;place-items:center;font-size:34px;color:#aab29c;font-weight:900}.product-card>small{display:block;color:#8b7b43;font-size:10px;margin-top:10px}.product-card h3{font-size:15px;margin:5px 0}.product-card p{font-size:11px;min-height:32px;margin:0 0 8px}.product-card>strong{font-size:14px}.product-card>strong small{font-size:10px;color:#7c8577}
 .quantity{display:flex;align-items:center;gap:12px;margin-top:12px}.quantity button{width:30px;height:30px;border-radius:7px;background:#edf0e7;color:#344326;font-size:19px}.cart{position:sticky;top:16px;background:#fff;border:1px solid #e8e5da;border-radius:12px;padding:18px}.cart-line{display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:9px 0;border-bottom:1px solid #f0efe9}.cart-total{display:flex;justify-content:space-between;align-items:center;padding:16px 0;font-size:13px}.cart-total strong{font-size:19px}.cart textarea{resize:vertical}.cart label{margin:8px 0 14px}.cart small{margin-top:10px}
 footer{display:flex;justify-content:space-between;border-top:1px solid #e4e1d6;margin-top:32px;padding-top:18px;color:#67715e;font-size:12px}footer span{color:#92988a}
 @media(max-width:850px){.catalog-layout{grid-template-columns:1fr}.cart{position:static}.product-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
 @media(max-width:480px){.store-shell{padding:12px 14px 28px}.product-grid{grid-template-columns:1fr 1fr}.product-card{padding:9px}.product-card img,.product-placeholder{height:100px}.section-head{align-items:flex-start;flex-direction:column}.section-head input{max-width:none}.login-card{margin:7vh auto;padding:22px}footer{display:block}footer span{display:block;margin-top:5px}}
</style>
