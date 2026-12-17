<script lang="ts">
  import { signInWithCustomToken, signOut } from 'firebase/auth';
  import { httpsCallable } from 'firebase/functions';
  import { auth, functions } from '../../services/firebase/client';

  type Product = { id: string; sku: string; name: string; category: string; description: string; imageUrl: string; unit: string; price: number };
  type History = { id: string; invoiceNo: string; date: string; total: number; status: string; channel: string; purchaseLocation: string; items: { name: string; quantity: number; unitPrice?: number; lineTotal?: number }[] };
  type RazorpayCheckout = { open: () => void; on: (event: string, callback: (data: any) => void) => void };
  type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayCheckout;
  const getRazorpay = () => (window as Window & { Razorpay?: RazorpayConstructor }).Razorpay;
  let mobile = $state('');
  let pin = $state('');
  let step = $state('mobile');
  let registrationName = $state('');
  let currentPin = $state('');
  let newPin = $state('');
  let customerName = $state('');
  let address = $state('');
  let products = $state<Product[]>([]);
  let history = $state<History[]>([]);
  let acquisitionChannel = $state('');
  let acquisitionLocation = $state('');
  let expandedInvoice = $state<string | null>(null);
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

  async function checkMobile() {
    error=''; notice=''; const normalized=mobile.replace(/\D/g,'');
    if (!functions || !/^\d{10}$/.test(normalized)) { error='Enter a valid 10-digit mobile number.'; return; }
    busy=true;
    try { const result=await httpsCallable(functions,'checkCustomerStoreMobile')({mobile:normalized}); const data=result.data as {registered:boolean;pinConfigured:boolean};
      step=!data.registered?'register':data.pinConfigured?'pin':'create';
      notice=!data.registered?'You are not registered with WELLWITH. Please create a new customer account.':data.pinConfigured?'Customer account found. Enter your PIN.':'Your customer record was found. Create your 4-digit PIN.';
    } catch(e) { error=e instanceof Error?e.message:'Unable to check this mobile number.'; } finally { busy=false; }
  }
  async function login() {
    error=''; notice=''; if (!functions || !auth || !/^\d{4}$/.test(pin)) { error='Enter your 4-digit PIN.'; return; } busy=true;
    try { const result=await httpsCallable(functions,'customerStoreLogin')({mobile,pin}); const data=result.data as {customToken:string;mustChangePin:boolean}; await signInWithCustomToken(auth,data.customToken); mustChangePin=data.mustChangePin; if(!mustChangePin) await loadStore(); }
    catch(e) { error=e instanceof Error?e.message:'Unable to sign in. Check your PIN.'; } finally { busy=false; }
  }
  async function createPin() {
    error=''; notice=''; if(!functions || !/^\d{4}$/.test(pin)) { error='Choose a 4-digit PIN.'; return; } busy=true;
    try { const result=await httpsCallable(functions,'createCustomerStorePin')({mobile,pin}); const data=result.data as {customToken:string}; await signInWithCustomToken(auth!,data.customToken); await loadStore(); }
    catch(e) { error=e instanceof Error?e.message:'Unable to create your PIN.'; } finally { busy=false; }
  }
  async function registerCustomer() {
    error=''; notice=''; if(!functions || !/^\d{4}$/.test(pin) || registrationName.trim().length<2) { error='Enter your name and choose a 4-digit PIN.'; return; } busy=true;
    try { const result=await httpsCallable(functions,'registerCustomerStoreAccount')({mobile,pin,name:registrationName.trim()}); const data=result.data as {customToken:string}; await signInWithCustomToken(auth!,data.customToken); await loadStore(); }
    catch(e) { error=e instanceof Error?e.message:'Unable to create your account.'; } finally { busy=false; }
  }
  function backToMobile() { step='mobile'; pin=''; error=''; notice=''; }
  async function loadStore() {
    if (!functions) return;
    const call=httpsCallable(functions,'getCustomerStoreData');
    const result=await call({});
    const data=result.data as {customer:{name:string;shippingAddress:string;city:string;state:string;pincode:string;acquisitionChannel?:string;acquisitionLocation?:string};products:Product[];history:History[]};
    customerName=data.customer.name; acquisitionChannel=data.customer.acquisitionChannel??''; acquisitionLocation=data.customer.acquisitionLocation??''; address=[data.customer.shippingAddress,data.customer.city,data.customer.state,data.customer.pincode].filter(Boolean).join(', ');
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
  async function loadRazorpay(): Promise<void> {
    if (getRazorpay()) return;
    await new Promise<void>((resolve,reject) => {
      const script=document.createElement('script');
      script.src='https://checkout.razorpay.com/v1/checkout.js';
      script.onload=()=>resolve();
      script.onerror=()=>reject(new Error('Unable to load Razorpay Checkout. Please try again.'));
      document.head.appendChild(script);
    });
  }
  async function placeOrder() {
    error='';notice='';
    if (!functions) return;
    if (cartItems.length===0) {error='Add at least one product to your cart.';return;}
    if (address.trim().length<8) {error='Enter a complete delivery address.';return;}
    busy=true;
    try {
      await loadRazorpay();
      const create=httpsCallable(functions,'createCustomerCheckoutOrder');
      const result=await create({items:cartItems.map(p=>({productId:p.id,quantity:cart[p.id]})),address:address.trim()});
      const order=result.data as {internalOrderId:string;razorpayOrderId:string;amount:number;currency:string;keyId:string;customerName:string;customerMobile:string};
      const Razorpay=getRazorpay();
      if (!Razorpay) throw new Error('Razorpay Checkout did not initialize. Please try again.');
      const checkout=new Razorpay({
        key:order.keyId, order_id:order.razorpayOrderId, amount:order.amount, currency:order.currency,
        name:'WELLWITH', description:'WELLWITH online purchase', image:'',
        prefill:{name:order.customerName,contact:order.customerMobile},
        notes:{internalOrderId:order.internalOrderId},
        theme:{color:'#344326'},
        handler:async (response:any)=>{
          busy=true;error='';notice='';
          try {
            const verify=httpsCallable(functions!,'verifyCustomerCheckoutPayment');
            const verified=await verify({
              internalOrderId:order.internalOrderId,
              razorpayPaymentId:response.razorpay_payment_id,
              razorpaySignature:response.razorpay_signature
            });
            const payment=verified.data as {verified:boolean;orderId:string;total:number};
            if (!payment.verified) throw new Error('Payment confirmation is pending. Please contact WELLWITH before trying again.');
            notice=`Payment received — ${fmt(payment.total)}. Your order is awaiting WELLWITH staff stock verification and acceptance. Order reference: ${payment.orderId}.`;
            cart={};
            await loadStore();
          } catch(e) {
            error=e instanceof Error?e.message:'Payment was received but confirmation is pending. Please contact WELLWITH.';
          } finally {busy=false;}
        },
        modal:{ondismiss:()=>{notice='Checkout closed. Your order is not confirmed unless payment is completed.';}}
      });
      checkout.on('payment.failed',(response:any)=>{error=response?.error?.description||'Payment failed. Please try again.';});
      checkout.open();
    } catch(e) {error=e instanceof Error?e.message:'Unable to start checkout.';}
    finally {busy=false;}
  }
  async function logout() { if(auth) await signOut(auth); products=[];history=[];acquisitionChannel='';acquisitionLocation='';cart={};mustChangePin=false; }
</script>

<svelte:head><title>WELLWITH · Online Store</title><meta name="description" content="Shop WELLWITH products online with secure checkout."/></svelte:head>
<div class="store-shell">
 <header><div class="brand"><span>W</span><div><strong>WELLWITH</strong><small>Customer Store</small></div></div>{#if customerName}<button class="quiet" onclick={logout}>Sign out</button>{/if}</header>
 {#if error}<div class="alert error">{error}</div>{/if}{#if notice}<div class="alert success">{notice}</div>{/if}
 {#if !customerName && !mustChangePin}
  <section class="login-card"><p class="eyebrow">WELCOME TO WELLWITH</p><h1>Shop WELLWITH.</h1><p>Enter your mobile number to access the online store.</p>
   {#if step==='mobile'}
    <label>Mobile number<input bind:value={mobile} inputmode="numeric" autocomplete="tel" maxlength="10" placeholder="10-digit mobile number"/></label>
    <button class="primary" onclick={checkMobile} disabled={busy}>{busy?'Checking…':'Continue'}</button>
   {:else if step==='pin'}
    <p>Customer account found. Enter your 4-digit PIN.</p><label>Mobile number<input value={mobile} disabled/></label><label>4-digit PIN<input bind:value={pin} inputmode="numeric" maxlength="4" type="password" placeholder="Enter your PIN"/></label>
    <button class="primary" onclick={login} disabled={busy}>{busy?'Signing in…':'Sign in'}</button><button class="text-button" onclick={backToMobile}>Use a different mobile number</button>
   {:else if step==='create'}
    <p>Your WELLWITH customer record was found. Create your personal 4-digit PIN.</p><label>Mobile number<input value={mobile} disabled/></label><label>Create 4-digit PIN<input bind:value={pin} inputmode="numeric" maxlength="4" type="password" placeholder="Choose your PIN"/></label>
    <button class="primary" onclick={createPin} disabled={busy}>{busy?'Creating…':'Create PIN & continue'}</button><button class="text-button" onclick={backToMobile}>Use a different mobile number</button>
   {:else}
    <p>You are not registered with WELLWITH. Please create a new customer account.</p><label>Mobile number<input value={mobile} disabled/></label><label>Your name<input bind:value={registrationName} autocomplete="name" maxlength="100" placeholder="Enter your name"/></label><label>Create 4-digit PIN<input bind:value={pin} inputmode="numeric" maxlength="4" type="password" placeholder="Choose your PIN"/></label>
    <button class="primary" onclick={registerCustomer} disabled={busy}>{busy?'Creating account…':'Create account & continue'}</button><button class="text-button" onclick={backToMobile}>Use a different mobile number</button>
   {/if}<small>Your PIN is securely stored. No SMS OTP is required.</small>
  </section>
 {:else}
  <section class="welcome"><div><p class="eyebrow">YOUR WELLWITH STORE</p><h1>Hello, {customerName}</h1><p>Browse products, add them to your cart and pay securely online.</p></div></section>
  {#if acquisitionChannel}<section class="origin-card"><div><p class="eyebrow">YOUR FIRST WELLWITH PURCHASE</p><strong>{acquisitionChannel.toLowerCase()==='exhibition'?'Exhibition':acquisitionChannel.toLowerCase()==='online'?'Online':acquisitionChannel.toLowerCase()==='b2b'?'B2B / Business':'WELLWITH Store'}</strong>{#if acquisitionLocation}<small>{acquisitionLocation}</small>{/if}</div><span>Original purchase source</span></section>{/if}
  <section class="history"><h2>Recent orders & invoices</h2>{#if history.length===0}<p class="muted">No previous orders found.</p>{:else}<div class="history-list">{#each history as h}<article class="history-order">
    <div class="history-summary"><div><strong>{h.invoiceNo||'Previous order'}</strong><small>{h.date?new Date(h.date).toLocaleDateString('en-IN'):'Date unavailable'} · {h.status||'Status unavailable'} · Purchased via {h.channel==='exhibition'?'Exhibition':h.channel==='online'?'Online':h.channel==='b2b'?'B2B':'Store'}{h.purchaseLocation?' · '+h.purchaseLocation:''}</small></div><div class="history-actions"><b>{fmt(h.total)}</b><button class="view-invoice" onclick={()=>expandedInvoice=expandedInvoice===h.id?null:h.id}>{expandedInvoice===h.id?'Hide details':'View invoice'}</button></div></div>
    {#if expandedInvoice===h.id}<div class="invoice-details"><strong>Products purchased</strong>{#if h.items.length===0}<p class="muted">Product details are not available for this invoice.</p>{:else}{#each h.items as item}<div class="invoice-item"><span>{item.name||'Product'} × {item.quantity}</span>{#if item.lineTotal!==undefined && item.lineTotal>0}<b>{fmt(item.lineTotal)}</b>{:else if item.unitPrice!==undefined && item.unitPrice>0}<b>{fmt(item.unitPrice*item.quantity)}</b>{/if}</div>{/each}{/if}<div class="invoice-total"><span>Invoice total</span><b>{fmt(h.total)}</b></div></div>{/if}
   </article>{/each}</div>{/if}</section>
  <div class="catalog-layout"><section class="catalog"><div class="section-head"><div><h2>Shop products</h2><p>Online prices · Secure online checkout</p></div><input bind:value={query} placeholder="Search products…"/></div>
   {#if filtered.length===0}<p class="muted">No products match your search.</p>{:else}<div class="product-grid">{#each filtered as p}<article class="product-card">
    {#if p.imageUrl}<img src={p.imageUrl} alt={p.name}/>{:else}<div class="product-placeholder">W</div>{/if}
    <small>{p.category}</small><h3>{p.name}</h3><p>{p.description}</p><strong>{fmt(p.price)} <small>/ {p.unit}</small></strong>
    <div class="quantity"><button onclick={()=>changeQty(p.id,-1)} aria-label="Decrease quantity">−</button><b>{cart[p.id]??0}</b><button onclick={()=>changeQty(p.id,1)} aria-label="Increase quantity">+</button></div>
   </article>{/each}</div>{/if}
  </section>
  <aside class="cart"><h2>Your cart</h2>{#if cartItems.length===0}<p class="muted">Your cart is empty.</p>{:else}{#each cartItems as p}<div class="cart-line"><span>{p.name} × {cart[p.id]}</span><b>{fmt(p.price*(cart[p.id]??0))}</b></div>{/each}{/if}
   <div class="cart-total"><span>Product total</span><strong>{fmt(total)}</strong></div><div class="cart-line"><span>Delivery charge</span><b>{fmt(0)}</b></div><div class="cart-total"><span>Payable now</span><strong>{fmt(total)}</strong></div>
   <label>Delivery address<textarea bind:value={address} rows="4" placeholder="Enter complete delivery address"></textarea></label>
   <button class="primary" onclick={placeOrder} disabled={busy||cartItems.length===0}>{busy?'Preparing checkout…':'Proceed to secure payment'}</button>
   <small>Delivery charge is currently ₹0. Payment is collected at checkout. WELLWITH staff will verify stock and accept the order after payment. Payment does not mean the order is accepted. Tax invoice and delivery workflow will be handled separately.</small>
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
 .text-button{display:block;background:transparent;color:#526346;text-decoration:underline;margin:14px auto 0;font-size:12px}.login-card{max-width:420px;margin:8vh auto;background:#fff;border:1px solid #e8e5da;border-radius:16px;padding:30px;box-shadow:0 12px 35px #2634260b}
 label{display:block;font-size:12px;font-weight:700;color:#4a5546;margin:14px 0}input,textarea{display:block;width:100%;margin-top:7px;border:1px solid #dedfd5;border-radius:8px;padding:12px;font:inherit;background:#fff;color:#263426}input:focus,textarea:focus{outline:2px solid #b4bc9b;border-color:#78866b}.login-card small,.cart small{display:block;color:#858b7d;font-size:11px;line-height:1.5;margin-top:14px}
 .alert{padding:12px 14px;border-radius:8px;margin:14px 0;font-size:13px}.error{background:#fcebea;color:#9b302b}.success{background:#edf4e9;color:#385a32}
 .welcome{padding:34px 0 18px}.history{background:#fff;border:1px solid #e8e5da;border-radius:12px;padding:18px;margin-bottom:24px}.origin-card{display:flex;justify-content:space-between;align-items:center;gap:14px;background:#eef1e8;border:1px solid #dce3d2;border-radius:12px;padding:16px 18px;margin:0 0 16px}.origin-card .eyebrow{margin:0 0 5px}.origin-card strong,.origin-card small{display:block}.origin-card strong{font-size:16px}.origin-card small{font-size:12px;color:#687263;margin-top:4px}.origin-card>span{font-size:11px;color:#687263;text-align:right}.history-list article{padding:12px 0;border-top:1px solid #f0efe9}.history-summary{display:flex;justify-content:space-between;align-items:center;gap:12px}.history-list small{display:block;color:#858b7d;font-size:11px;margin-top:4px}.history-actions{display:flex;align-items:center;gap:14px}.view-invoice{background:#edf0e7;color:#344326;border-radius:7px;padding:8px 11px;font-size:12px;font-weight:700;white-space:nowrap}.invoice-details{margin-top:12px;padding:12px;background:#f8f7f1;border-radius:8px}.invoice-details>strong{display:block;font-size:12px;margin-bottom:8px}.invoice-item,.invoice-total{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-top:1px solid #e9e7dd;font-size:12px}.invoice-total{margin-top:5px;font-weight:800}
 .catalog-layout{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:20px;align-items:start}.section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.section-head p{font-size:12px;margin:0}.section-head input{max-width:240px;margin:0}
 .product-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.product-card{background:#fff;border:1px solid #e8e5da;border-radius:12px;padding:12px;min-width:0}.product-card img,.product-placeholder{width:100%;height:130px;object-fit:contain;background:#f8f7f1;border-radius:8px}.product-placeholder{display:grid;place-items:center;font-size:34px;color:#aab29c;font-weight:900}.product-card>small{display:block;color:#8b7b43;font-size:10px;margin-top:10px}.product-card h3{font-size:15px;margin:5px 0}.product-card p{font-size:11px;min-height:32px;margin:0 0 8px}.product-card>strong{font-size:14px}.product-card>strong small{font-size:10px;color:#7c8577}
 .quantity{display:flex;align-items:center;gap:12px;margin-top:12px}.quantity button{width:30px;height:30px;border-radius:7px;background:#edf0e7;color:#344326;font-size:19px}.cart{position:sticky;top:16px;background:#fff;border:1px solid #e8e5da;border-radius:12px;padding:18px}.cart-line{display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:9px 0;border-bottom:1px solid #f0efe9}.cart-total{display:flex;justify-content:space-between;align-items:center;padding:16px 0;font-size:13px}.cart-total strong{font-size:19px}.cart textarea{resize:vertical}.cart label{margin:8px 0 14px}.cart small{margin-top:10px}
 footer{display:flex;justify-content:space-between;border-top:1px solid #e4e1d6;margin-top:32px;padding-top:18px;color:#67715e;font-size:12px}footer span{color:#92988a}
 @media(max-width:850px){.catalog-layout{grid-template-columns:1fr}.cart{position:static}.product-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
 @media(max-width:480px){.store-shell{padding:12px 14px 28px}.product-grid{grid-template-columns:1fr 1fr}.product-card{padding:9px}.product-card img,.product-placeholder{height:100px}.section-head{align-items:flex-start;flex-direction:column}.section-head input{max-width:none}.login-card{margin:7vh auto;padding:22px}footer{display:block}footer span{display:block;margin-top:5px}}
</style>
