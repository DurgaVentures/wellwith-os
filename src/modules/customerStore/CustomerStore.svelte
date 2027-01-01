<script lang="ts">
  import { onAuthStateChanged, signInWithCustomToken, signOut } from 'firebase/auth';
  import { onMount,tick } from 'svelte';
  import CheckoutOrderServiceChoice from './CheckoutOrderServiceChoice.svelte';
  import CustomerCommunicationPreferences from './CustomerCommunicationPreferences.svelte';
  import {reconcileStorePushBinding,disableStorePush,requestStorePushPermission,readStorePush,registerAllowedStorePush} from './customerPush';
  import {STORE_COMMUNICATION_VERSION,type StoreCommunicationChoices} from '../../../functions/src/customerStore/communicationPreferenceWording';
  import { httpsCallable } from 'firebase/functions';
  import { auth, functions } from '../../services/firebase/client';
  import CustomerSupport from './CustomerSupport.svelte';
  import KnowledgeCentre from './KnowledgeCentre.svelte';
  import {activeOffer,indiaOfferDate,quantityPrice,toPaise,type QuantityOffer} from '../../../functions/src/customerStore/quantityPricing';

  type Product = { id: string; sku: string; name: string; category: string; description: string; imageUrl: string; unit: string; price: number; healthConcernTags?: string[]; regularPrice?: number; previousPurchasePrice?: number | null; minimumOnlinePrice?: number; retailPrice?: number; mrp?: number | null; isCustomerPrice?: boolean; isFeatured?: boolean; quantityOffer?:QuantityOffer|null };
  type Recommendation = { campaignId: string; type: 'cross_sell' | 'up_sell'; headline: string; message: string; ctaLabel: string; triggerProductId: string; recommendedProductId: string; product: Product };
  type SelectedCombo = { campaignId: string; triggerProductId: string; recommendedProductId: string };
  type History = { id: string; invoiceNo: string; date: string; total: number; status: string; channel: string; purchaseLocation: string; items: { name: string; quantity: number; unitPrice: number; lineTotal: number; reorderProductId?:string }[] };
  type OnlineOrder = { id:string; invoiceNo?:string; total:number; status:string; paymentStatus:string; courier?:string; trackingNumber?:string; dispatchStatus?:string; createdAt:string; items:{productId:string;name:string;quantity:number;unitPrice?:number;lineTotal:number}[] };
  type RazorpayCheckout = { open: () => void; on: (event: string, callback: (data: any) => void) => void };
  type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayCheckout;
  const getRazorpay = () => (window as Window & { Razorpay?: RazorpayConstructor }).Razorpay;
  let mobile = $state('');
  let pin = $state('');
  let step = $state('mobile');
  let registrationName = $state('');
  let registrationNotifications=$state(false),registrationChoiceSettled=$state(false),registrationOnboardingUid=$state('');
  let registrationPermission:Promise<boolean>|undefined;
  let registrationAttempt=0;
  function resetRegistrationNotifications(){registrationNotifications=false;registrationChoiceSettled=false;registrationPermission=undefined;registrationAttempt++;}
  function registrationNotificationChanged(event:Event){
    registrationNotifications=(event.currentTarget as HTMLInputElement).checked;
    if(!registrationNotifications||registrationPermission)return;
    // The native Allow/Don't Allow prompt must start during this gesture.
    const attempt=registrationAttempt;
    registrationPermission=isIosDevice&&!isAppInstalled?Promise.resolve(false):requestStorePushPermission().catch(()=>false);
    void registrationPermission.then(()=>{if(registrationAttempt===attempt)registrationChoiceSettled=true;});
  }
  type RegistrationChoice={version:number;revision:number;recorded:boolean;choices:StoreCommunicationChoices;whatsappVerification:string};
  function registrationChoice(raw:unknown):RegistrationChoice{
    const v=raw as RegistrationChoice;
    if(v?.version!==STORE_COMMUNICATION_VERSION||!Number.isSafeInteger(v.revision)||v.revision<0||typeof v.recorded!=='boolean'||!v.choices||Object.keys(v.choices).sort().join(',')!=='appOffers,appOrder,whatsappOffers,whatsappService'||!Object.values(v.choices).every(x=>typeof x==='boolean')||v.whatsappVerification!=='separate_verification_required')throw Error('Communication choices not confirmed');
    return v;
  }
  function deferRegistrationOnboarding(uid:string){
    registrationOnboardingUid=uid;
    // Same-account tab deferral only; never a consent or delivery record.
    try{sessionStorage.setItem(`wellwith-store-communication-defer-v${STORE_COMMUNICATION_VERSION}:${uid}`,'1');}catch{}
  }
  async function saveRegistrationNotifications(uid:string,attempt:number,selected:boolean,permission?:Promise<boolean>){
    const current=()=>!!uid&&auth?.currentUser?.uid===uid&&registrationAttempt===attempt;
    if(!current()||!functions)return;
    try{
      const allowed=selected&&!!permission&&await permission;
      if(!current())return;
      const call=httpsCallable(functions,'manageCustomerStoreCommunicationPreferences',{timeout:10000});
      let saved=registrationChoice((await call({action:'read'})).data);
      if(!current())return;
      if(!saved.recorded||allowed&&!saved.choices.appOrder){
        // Initial skip records no opt-in. Existing marketing and service
        // choices remain untouched; this tap enables only app order alerts.
        const choices=allowed?{...saved.choices,appOrder:true}:saved.choices;
        const revision=saved.revision;
        saved=registrationChoice((await call({action:'save',version:STORE_COMMUNICATION_VERSION,expectedRevision:revision,choices})).data);
        if(!current()||!saved.recorded||saved.revision<revision||Object.keys(choices).some(k=>saved.choices[k as keyof StoreCommunicationChoices]!==choices[k as keyof StoreCommunicationChoices]))return;
        communicationRevision++;
      }
      if(!allowed||!saved.choices.appOrder||!current())return;
      const existing=await readStorePush();if(!current()||existing.enabled)return;
      await registerAllowedStorePush(false,uid);
    }catch{/* Account creation remains successful even when optional device alerts cannot be confirmed. */}
  }
  async function finishFirstPin(customToken:string,attempt:number,selected:boolean,permission?:Promise<boolean>){
    // Suppress the duplicate onboarding invitation before any auth listener
    // can mount the customer home; tie the actual preference to the new UID.
    await signInWithCustomToken(auth!,customToken);
    const uid=auth?.currentUser?.uid??'';
    if(uid&&registrationAttempt===attempt)deferRegistrationOnboarding(uid);
    await loadStore();
    if(uid&&registrationAttempt===attempt)void saveRegistrationNotifications(uid,attempt,selected,permission);
  }
  let currentPin = $state('');
  let newPin = $state('');
  let customerName = $state('');
  let deliveryName = $state('');
  let deliveryCallingMobile=$state(''),orderTrackingWhatsAppMobile=$state(''),sameWhatsAppMobile=$state(true),deliveryContactUid='';
  function normalizeContact(value:string){const n=value.trim();if(!/^\+?[0-9 ()-]+$/.test(n))return '';const digits=n.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,'');return /^[6-9]\d{9}$/.test(digits)?digits:'';}
  const effectiveWhatsAppMobile=$derived(sameWhatsAppMobile?deliveryCallingMobile:orderTrackingWhatsAppMobile);
  const deliveryContactsComplete=$derived(!!normalizeContact(deliveryCallingMobile)&&(!effectiveWhatsAppMobile.trim()||!!normalizeContact(effectiveWhatsAppMobile)));
  let address = $state('');
  let pinCode = $state('');
  let city = $state('');
  let stateName = $state('');
  let editingDelivery = $state(true);
  const deliveryComplete = $derived(deliveryName.trim().length>=2 && address.trim().length>=8 && /^\d{6}$/.test(pinCode) && !!city.trim() && !!stateName.trim() && deliveryContactsComplete);
  const indianStates = ['Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chhattisgarh','Goa','Gujarat','Haryana','Himachal Pradesh','Jharkhand','Karnataka','Kerala','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal','Andaman and Nicobar Islands','Chandigarh','Dadra and Nagar Haveli and Daman and Diu','Delhi','Jammu and Kashmir','Ladakh','Lakshadweep','Puducherry'];
  let products = $state<Product[]>([]);
  let history = $state<History[]>([]);
  let onlineOrders = $state<OnlineOrder[]>([]);
  let recentlyPurchasedProductIds = $state<string[]>([]);
  type StoreView='home'|'shop'|'health'|'product'|'orders'|'cart'|'account'|'tickets'|'learn';
  let view=$state<StoreView>('home');
  let productReturnView=$state<StoreView>('shop');
  function navigateStore(next:StoreView){view=next;window.scrollTo({top:0,behavior:'instant'});}
  let selectedHealthConcern = $state('');
  async function selectHealthConcern(id:string){selectedHealthConcern=id;await tick();if(view!=='health')return;if(id&&window.matchMedia('(max-width:760px)').matches){document.querySelector('.health-selected-heading')?.scrollIntoView({block:'start',behavior:'instant'});}else window.scrollTo({top:0,behavior:'instant'});}
  const healthConcerns = [{id:'blood-sugar',label:'Diabetes / blood sugar',description:'Browse products tagged for discovery. Check ingredients and ask your clinician before use.'},{id:'heart-health',label:'Cholesterol / heart health',description:'Review product labels and discuss supplements or dietary changes with your healthcare professional.'},{id:'digestion',label:'Digestive concerns',description:'Explore relevant product information and check ingredients, serving directions and cautions.'},{id:'joint-comfort',label:'Joint discomfort',description:'Product browsing is not a treatment recommendation. Seek medical advice for persistent pain.'},{id:'skin-hair',label:'Skin & hair',description:'Review the exact product format, ingredients and directions before purchase.'},{id:'general-nutrition',label:'General nutrition',description:'Explore products for general food and nutrition information.'}];
  const healthFilteredProducts = $derived(products.filter(p => selectedHealthConcern && (p.healthConcernTags ?? []).includes(selectedHealthConcern)));
  let selectedProductId = $state<string | null>(null);
  const selectedProduct = $derived(products.find(p => p.id === selectedProductId) ?? null);
  function openProduct(product: Product) { newYearHint='';regularOfferExpanded=false;if(newYearOffer?.productId===product.id&&!newYearSelected&&!newYearOffer.reserved)newYearDesired=Math.min(newYearCap,Math.max(1,cart[product.id]??1)); productReturnView=['home','shop','health'].includes(view)?view:'shop'; selectedProductId=product.id; navigateStore('product'); }
  function backToProducts() { navigateStore(productReturnView); selectedProductId=null; }
  let expandedInvoice = $state<string | null>(null);
  let pushTicketId=$state('');
  let orderFilter = $state<'all'|'processing'|'dispatched'|'delivered'|'history'>('all');
  type NewYearOffer={offerId:string;offerVersion?:number;productId:string;productName:string;includeOneFreeNewYearGift:true;amountPaise:number;quantity?:number;maxQuantity?:number;lockedAmountPaise?:number;endsAtMs:number;available:boolean;reserved:boolean;reviewRequired?:boolean};
  let newYearOffer=$state<NewYearOffer|null>(null),newYearSelected=$state(false),offerClock=$state(Date.now()),newYearChecked=$state(false),newYearLoading=$state(false);
  let newYearRequest=0,newYearSessionUid=$state(auth?.currentUser?.uid??''),newYearAccountUid=$state(''),newYearPrompt=$state(0),newYearDesired=$state(1),newYearHint=$state(''),regularOfferExpanded=$state(false);
  function resetNewYearSession(uid:string){if(uid===newYearSessionUid)return;newYearSessionUid=uid;offerClock=Date.now();newYearRequest++;newYearOffer=null;newYearAccountUid='';newYearSelected=false;newYearChecked=false;newYearLoading=false;newYearPrompt=0;newYearDesired=1;newYearHint='';regularOfferExpanded=false;}
  const newYearDay=$derived(offerClock>=Date.parse('2026-12-31T18:30:00Z')&&offerClock<Date.parse('2027-01-01T18:30:00Z'));
  async function checkNewYear(quiet=false){if(!functions||!newYearDay||newYearLoading||!auth?.currentUser?.uid)return;const uid=auth.currentUser.uid,request=++newYearRequest;newYearLoading=true;try{const result=await httpsCallable(functions,'createCustomerCheckoutOrder')({action:'newYearSummary'});if(request!==newYearRequest||auth?.currentUser?.uid!==uid)return;newYearOffer=(result.data as {newYearOffer:NewYearOffer|null}).newYearOffer??null;newYearAccountUid=uid;newYearChecked=true;if(newYearOffer){newYearDesired=newYearOffer.reserved?(newYearOffer.quantity??1):Math.min(Math.max(1,newYearDesired),newYearOffer.maxQuantity??1);}}catch{if(request===newYearRequest&&!quiet)error='Could not check the New Year offer. Please try again.';}finally{if(request===newYearRequest)newYearLoading=false;}}
  const newYearReady=$derived(!!newYearOffer&&!!newYearAccountUid&&newYearAccountUid===newYearSessionUid&&offerClock<newYearOffer.endsAtMs&&(newYearOffer.available||newYearOffer.reserved));
  const newYearCap=$derived(Math.max(1,Math.min(50,newYearOffer?.maxQuantity??1)));
  onMount(()=>{const timer=setInterval(()=>{offerClock=Date.now();},1000);return ()=>clearInterval(timer);});
  let cart = $state<Record<string, number>>({});
  const newYearQty=$derived(newYearSelected&&newYearOffer?(cart[newYearOffer.productId]??1):Math.min(newYearCap,Math.max(1,newYearDesired)));

  let recommendation = $state<Recommendation | null>(null);
  let selectedCombo = $state<SelectedCombo | null>(null);
  let recommendationLoading = $state(false);

  let mustChangePin = $state(false);
  let busy = $state(false);
  let loadingStore = $state(false);
  let error = $state('');
  let notice = $state('');
  let query = $state('');
  let selectedCategory = $state('All');
  let sortOrder = $state<'popular'|'price-low'|'price-high'>('popular');
  let deferredInstallPrompt: (Event & {prompt:()=>Promise<void>;userChoice:Promise<{outcome:'accepted'|'dismissed'}>}) | null = null;
  let canInstallApp = $state(false);
  let showIosInstallHelp = $state(false);
  let isIosDevice = $state(false);
  let isAppInstalled = $state(false);
  const fmt = (n:number) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n);
  const channelLabel = (channel:string) => { const value=String(channel||'store').toLowerCase(); return value.includes('exhib')?'Exhibition':value.includes('online')||value.includes('customer_store')?'Online':value.includes('b2b')?'B2B':value==='store'||value.includes('pos')?'Store':channel||'Store'; };
  const cartItems = $derived(products.filter(p => (cart[p.id] ?? 0) > 0));
  const recentlyPurchasedProducts = $derived(recentlyPurchasedProductIds.map(id => products.find(p => p.id === id)).filter((p): p is Product => Boolean(p)).slice(0,4));
  let homeRail=$state<HTMLDivElement|null>(null),homeRailCanBack=$state(false),homeRailCanNext=$state(false);
  function syncHomeRail(){
    const rail=homeRail;
    homeRailCanBack=!!rail&&rail.scrollLeft>2;
    homeRailCanNext=!!rail&&rail.scrollLeft+rail.clientWidth<rail.scrollWidth-2;
  }
  function moveHomeRail(direction:-1|1){
    const rail=homeRail,card=rail?.querySelector<HTMLElement>('.home-product-card');
    if(!rail||!card)return;
    const gap=parseFloat(getComputedStyle(rail).columnGap)||0;
    rail.scrollBy({left:direction*(card.getBoundingClientRect().width+gap),behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  $effect(()=>{
    const rail=homeRail;
    if(!rail||!recentlyPurchasedProducts.length){homeRailCanBack=false;homeRailCanNext=false;return;}
    const update=()=>{if(homeRail===rail)syncHomeRail();};
    void tick().then(update);
    if(typeof ResizeObserver!=='undefined'){
      const observer=new ResizeObserver(update);observer.observe(rail);
      return ()=>observer.disconnect();
    }
    window.addEventListener('resize',update);return ()=>window.removeEventListener('resize',update);
  });
  const isComboProduct = (productId: string) => Boolean(selectedCombo && [selectedCombo.triggerProductId, selectedCombo.recommendedProductId].includes(productId) && (cart[productId] ?? 0) > 0);
  const eligibleOffer=(p:Product)=>!isComboProduct(p.id)?activeOffer(p.quantityOffer,indiaOfferDate(),toPaise(p.minimumOnlinePrice)):null;
  const quantityQuote=(p:Product,qty=cart[p.id]??1)=>quantityPrice(toPaise(p.price),toPaise(p.minimumOnlinePrice),Math.max(1,qty),eligibleOffer(p));
  const nextOffer=(p:Product)=>eligibleOffer(p)?.tiers.find(t=>t.minQuantity>(cart[p.id]??1)&&t.unitPricePaise<toPaise(p.price));
  const cartUnitPrice = (p:Product) => newYearSelected&&p.id===newYearOffer?.productId?700:isComboProduct(p.id) ? Number(p.minimumOnlinePrice ?? 0) : quantityQuote(p).promotion?quantityQuote(p).unitPricePaise/100:p.price;
  const displayUnitPrice = cartUnitPrice;
  const totalPaise=$derived(cartItems.reduce((sum,p)=>sum+Math.round(cartUnitPrice(p)*100)*(cart[p.id]??0),0));
  const total=$derived(totalPaise/100);
  const cartQuantity = $derived(cartItems.reduce((sum,p)=>sum+(cart[p.id]??0),0));
  const categories = $derived(['All', ...Array.from(new Set(products.map(p=>p.category).filter(Boolean))).sort((a,b)=>a.localeCompare(b))]);
  const filtered = $derived(products
    .filter(p => (selectedCategory==='All' || p.category===selectedCategory) && query.trim().toLowerCase().split(/\s+/).every(term=>`${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(term)))
    .slice()
    .sort((a,b)=>sortOrder==='price-low'?a.price-b.price:sortOrder==='price-high'?b.price-a.price:0));

  // Restore the existing Firebase customer session after a browser refresh.
  // Firebase Auth's persisted session is the source of truth; do not send the
  // customer back to the PIN screen merely because component state restarted.
  onMount(() => {
    if (!auth) return;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      const switched=!!user?.uid&&!!newYearSessionUid&&user.uid!==newYearSessionUid;
      resetNewYearSession(user?.uid??'');
      if(switched){checkoutAccepted=false;customerName='';products=[];history=[];onlineOrders=[];cart={};selectedCombo=null;view='home';}
      await reconcileStorePushBinding(user?.uid??'');
      if (!user || customerName) return;
      busy = true;
      error = '';
      try {
        await loadStore();
      } catch (e) {
        error = e instanceof Error ? e.message : 'Unable to restore your customer session. Please refresh again.';
      } finally {
        busy = false;
      }
    });
    return unsubscribe;
  });

  onMount(() => {
    const openSupport = () => { view = 'tickets'; window.scrollTo({ top: 0, behavior: 'instant' }); };
    window.addEventListener('wellwith-open-support', openSupport);
    return () => window.removeEventListener('wellwith-open-support', openSupport);
  });

  onMount(() => {
    const userAgent = navigator.userAgent;
    isIosDevice = /iPad|iPhone|iPod/.test(userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    isAppInstalled = window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & {standalone?:boolean}).standalone);
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      deferredInstallPrompt = event as typeof deferredInstallPrompt;
      canInstallApp = true;
    };
    const onInstalled = () => {
      canInstallApp = false;
      isAppInstalled = true;
      deferredInstallPrompt = null;
      showIosInstallHelp = false;
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  });

  async function installCustomerApp() {
    if (deferredInstallPrompt) {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') canInstallApp = false;
      deferredInstallPrompt = null;
      return;
    }
    if (isIosDevice) showIosInstallHelp = !showIosInstallHelp;
  }

  async function checkMobile() {
    error=''; notice=''; const normalized=mobile.replace(/\D/g,'');
    if (!functions || !/^\d{10}$/.test(normalized)) { error='Enter a valid 10-digit mobile number.'; return; }
    busy=true;
    try { const result=await httpsCallable(functions,'checkCustomerStoreMobile')({mobile:normalized}); const data=result.data as {registered:boolean;pinConfigured:boolean};
      resetRegistrationNotifications();step=!data.registered?'register':data.pinConfigured?'pin':'create';
      notice=!data.registered?'You are not registered with WELLWITH. Please create a new customer account.':data.pinConfigured?'Customer account found. Enter your PIN.':'Your customer record was found. Create your 4-digit PIN.';
    } catch(e) { error=e instanceof Error?e.message:'Unable to check this mobile number.'; } finally { busy=false; }
  }
  async function login() {
    error=''; notice=''; if (!functions || !auth || !/^\d{4}$/.test(pin)) { error='Enter your 4-digit PIN.'; return; } busy=true;
    try { const result=await httpsCallable(functions,'customerStoreLogin')({mobile,pin}); const data=result.data as {customToken:string;mustChangePin:boolean}; await signInWithCustomToken(auth,data.customToken); mustChangePin=data.mustChangePin; if(!mustChangePin) await loadStore(); }
    catch(e) { error=e instanceof Error?e.message:'Unable to sign in. Check your PIN.'; } finally { busy=false; }
  }
  async function createPin() {
    error=''; notice=''; if(!registrationNotifications||!registrationChoiceSettled)return; if(!functions || !/^\d{4}$/.test(pin)) { error='Choose a 4-digit PIN.'; return; } busy=true;
    const attempt=registrationAttempt,selected=registrationNotifications,permission=registrationPermission;
    try { const result=await httpsCallable(functions,'createCustomerStorePin')({mobile,pin}); const data=result.data as {customToken:string}; await finishFirstPin(data.customToken,attempt,selected,permission); }
    catch(e) { error=e instanceof Error?e.message:'Unable to create your PIN.'; } finally { busy=false; }
  }
  async function registerCustomer() {
    error=''; notice=''; if(!registrationNotifications||!registrationChoiceSettled)return; if(!functions || !/^\d{4}$/.test(pin) || registrationName.trim().length<2) { error='Enter your name and choose a 4-digit PIN.'; return; } busy=true;
    const attempt=registrationAttempt,selected=registrationNotifications,permission=registrationPermission;
    try { const result=await httpsCallable(functions,'registerCustomerStoreAccount')({mobile,pin,name:registrationName.trim()}); const data=result.data as {customToken:string}; await finishFirstPin(data.customToken,attempt,selected,permission); }
    catch(e) { error=e instanceof Error?e.message:'Unable to create your account.'; } finally { busy=false; }
  }
  function backToMobile() { if(busy)return;resetRegistrationNotifications();step='mobile'; pin=''; error=''; notice=''; }
  async function loadStore() {
    if (!functions) return;
    resetNewYearSession(auth?.currentUser?.uid??'');
    loadingStore=true;
    try {
    const call=httpsCallable(functions,'getCustomerStoreData');
    const result=await call({});
    const data=result.data as {customer:{name:string;mobile:string;shippingAddress:string;city:string;state:string;pincode:string};products:Product[];history:History[];orders?:OnlineOrder[];recentlyPurchasedProductIds?:string[]};
    customerName=data.customer.name; mobile=data.customer.mobile??''; deliveryName=data.customer.name; if(deliveryContactUid!==auth?.currentUser?.uid){deliveryContactUid=auth?.currentUser?.uid??'';deliveryCallingMobile=normalizeContact(mobile);orderTrackingWhatsAppMobile='';sameWhatsAppMobile=true;} address=data.customer.shippingAddress??''; pinCode=data.customer.pincode??''; city=data.customer.city??''; stateName=data.customer.state??'';
    editingDelivery = !(deliveryName.trim().length>=2 && address.trim().length>=8 && /^\d{6}$/.test(pinCode) && !!city.trim() && !!stateName.trim() && deliveryContactsComplete);
    if(!newYearSelected&&!newYearLoading){newYearOffer=null;newYearChecked=false;}
    products=data.products; history=data.history; onlineOrders=data.orders??[]; recentlyPurchasedProductIds=data.recentlyPurchasedProductIds??[];
    if(newYearDay&&products.some(p=>p.sku==='pulp')&&!newYearChecked)void checkNewYear(true);
    const url=new URL(window.location.href),pushView=url.searchParams.get('storeView'),recordId=url.searchParams.get('recordId')??'';
    if(pushView==='orders'||pushView==='tickets'){
      view=pushView;
      if(/^[A-Za-z0-9_-]{1,128}$/.test(recordId)){
       if(pushView==='orders'&&onlineOrders.some(o=>o.id===recordId)){expandedInvoice=recordId;orderFilter='all';void tick().then(()=>document.getElementById('store-order-'+recordId)?.scrollIntoView({block:'center'}));}
       if(pushView==='tickets')pushTicketId=recordId;
      }
      url.searchParams.delete('storeView');url.searchParams.delete('recordId');window.history.replaceState({},'',url.toString());
    }
    } finally { loadingStore=false; }
  }
  async function refreshStore(){if(busy||loadingStore)return;busy=true;error='';try{await loadStore();}catch(e){error=e instanceof Error?e.message:'Unable to refresh your store. Please try again.';}finally{busy=false;}}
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
  function canSelectNewYear(){newYearHint='';if(!newYearReady||!newYearOffer)return false;if(cartItems.length&&!(cartItems.length===1&&cartItems[0].id===newYearOffer.productId)){newYearHint='Finish or clear other items before choosing this separate offer.';return false;}if(!products.some(p=>p.id===newYearOffer?.productId)){newYearHint='Offer product unavailable.';return false;}return true;}
  function requestNewYear(quantity?:number){if(!canSelectNewYear())return;if(quantity!==undefined){if(quantity<1||quantity>newYearCap){newYearHint='Choose a quantity within the current offer limit.';return;}newYearDesired=quantity;}if(newYearOffer?.reserved)newYearDesired=newYearOffer.quantity??1;newYearPrompt++;}
  function selectNewYear(){if(!canSelectNewYear()||!newYearOffer)return false;selectedCombo=null;cart={[newYearOffer.productId]:newYearOffer.reserved?(newYearOffer.quantity??1):newYearQty};newYearSelected=true;newYearHint='';error='';navigateStore('cart');return true;}
  function switchRegular(){newYearSelected=false;newYearHint='';regularOfferExpanded=true;}
  function adjustOfferQty(delta:number){newYearHint='';if(!newYearOffer||newYearOffer.reserved)return;if(newYearSelected){changeQty(newYearOffer.productId,delta);return;}newYearDesired=Math.min(newYearCap,Math.max(1,newYearDesired+delta));}
  function changeQty(id:string,delta:number) {
    newYearHint='';
    if(newYearSelected){if(id!==newYearOffer?.productId){newYearHint='Switch to regular pricing to add other products.';return;}if(newYearOffer?.reserved){newYearHint='This reserved order must keep its original quantity.';return;}const q=Math.max(0,Math.min(newYearCap,(cart[id]??0)+delta));cart={...cart,[id]:q};if(!q)newYearSelected=false;return;}
    const next=Math.max(0,Math.min(50,(cart[id]??0)+delta));
    cart={...cart,[id]:next};
    if (next === 0 && selectedCombo && [selectedCombo.triggerProductId, selectedCombo.recommendedProductId].includes(id)) selectedCombo = null;
  }

  async function recordRecommendationEvent(item: Recommendation, eventType: 'impression' | 'accepted' | 'dismissed') {
    if (!functions) return;
    try {
      await httpsCallable(functions, 'recordCustomerStoreRecommendationEvent')({
        campaignId: item.campaignId,
        triggerProductId: item.triggerProductId,
        recommendedProductId: item.recommendedProductId,
        eventType
      });
    } catch {
      // Recommendation analytics must never interrupt shopping or checkout.
    }
  }

  async function addProductToCart(id: string) {
    changeQty(id, 1);
    if (recommendation || recommendationLoading || !functions) return;
    recommendationLoading = true;
    try {
      const result = await httpsCallable(functions, 'getCustomerStoreRecommendation')({
        triggerProductId: id,
        cartProductIds: Object.keys(cart).filter(productId => (cart[productId] ?? 0) > 0)
      });
      const response = result.data as { recommendation: Omit<Recommendation, 'product'> | null };
      const data = response.recommendation;
      if (!data) return;
      const product = products.find(item => item.id === data.recommendedProductId);
      if (!product || product.price <= 0 || (cart[product.id] ?? 0) > 0) return;
      const item: Recommendation = { ...data, product };
      recommendation = item;
      void recordRecommendationEvent(item, 'impression');
    } catch {
      // A recommendation lookup failure must not block adding the selected product.
    } finally {
      recommendationLoading = false;
    }
  }

  function dismissRecommendation() {
    const item = recommendation;
    recommendation = null;
    if (item) {
      void recordRecommendationEvent(item, 'dismissed');
    }
  }

  function acceptRecommendation() {
    const item = recommendation;
    if (!item || (cart[item.product.id] ?? 0) > 0) {
      recommendation = null;
      return;
    }
    changeQty(item.product.id, 1);
    if (item.type === 'cross_sell') {
      selectedCombo = { campaignId: item.campaignId, triggerProductId: item.triggerProductId, recommendedProductId: item.recommendedProductId };
    }
    recommendation = null;
    void recordRecommendationEvent(item, 'accepted');
  }
  function reorderFromOrder(order:OnlineOrder) { reorderItems(order.items); }
  function reorderFromHistory(invoice:History){reorderItems(invoice.items.map(item=>({productId:item.reorderProductId??'',quantity:item.quantity})));}
  function reorderItems(items:{productId:string;quantity:number}[]) {
    const available=new Set(products.map(product=>product.id));
    let added=0, skipped=0;
    for (const item of items) {
      if(item.productId&&available.has(item.productId)&&Number.isInteger(item.quantity)&&item.quantity>0){
        const before=cart[item.productId]??0;
        changeQty(item.productId,item.quantity);
        const delta=(cart[item.productId]??0)-before;
        added+=delta;if(delta<item.quantity)skipped++;
      }else skipped++;
    }
    if (added>0) {
      notice=`${added} item(s) added to your cart. Review current prices and availability before checkout.${skipped?' Some items were unavailable or reached the quantity limit.':''}`;
      error='';
      navigateStore('cart');
    } else {
      notice='';
      error='No products could be added. Items may be unavailable or already at the quantity limit.';
    }
  }
  const orderStages = [
    {status:'paid_pending_stock_check',label:'Payment received'},
    {status:'accepted',label:'Stock verified'},
    {status:'ready_to_pack',label:'Preparing order'},
    {status:'packed',label:'Packed'},
    {status:'dispatched',label:'Dispatched'},
    {status:'in_transit',label:'In transit'},
    {status:'delivered',label:'Delivered'}
  ];
  function matchesOnlineOrderFilter(order: OnlineOrder) {
    if (orderFilter === 'history') return false;
    if (orderFilter === 'all') return true;
    if (orderFilter === 'delivered') return order.status === 'delivered';
    if (orderFilter === 'dispatched') return ['dispatched','in_transit'].includes(order.status);
    return !['delivered','dispatched','in_transit','rejected','returned','cancelled'].includes(order.status);
  }
  function matchesHistoryFilter() { return orderFilter === 'all' || orderFilter === 'history'; }
  function orderStageIndex(status:string) {
    if (status==='rejected') return -1;
    if (status==='payment_pending') return -2;
    return orderStages.findIndex(stage=>stage.status===status);
  }
  function paymentLabel(value:string){const v=value.toLowerCase();return v==='captured'||v==='paid'?'Paid':v==='created'||v==='pending'||v==='payment_pending'?'Pending':v==='refunded'?'Refunded':v==='failed'?'Failed':value.replaceAll('_',' ');}
  function historicalStatus(value:string){return value==='completed'?'Completed purchase':value?value.replaceAll('_',' '):'Status unavailable';}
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
  let communicationRevision=$state(0),checkoutAccepted=$state(false);
  $effect(()=>{if(view!=='cart'||cartItems.length===0)checkoutAccepted=false;});
  async function placeOrder() {
    error='';notice='';
    if (!functions) return;
    if(!checkoutAccepted){error='Accept the checkout terms and order-update choice first.';return;}
    if(newYearSelected&&!newYearReady){error='The New Year offer has expired or needs review. Choose normal pricing to continue at the regular price.';return;}
    if (cartItems.length===0) {error='Add at least one product to your cart.';return;}
    if (deliveryName.trim().length<2) {error='Enter the recipient name.';return;}
    if (address.trim().length<8) {error='Enter a complete delivery address.';return;}
    if(!normalizeContact(deliveryCallingMobile)){error='Enter a valid calling mobile number.';return;}
    if(effectiveWhatsAppMobile.trim()&&!normalizeContact(effectiveWhatsAppMobile)){error='Enter a valid WhatsApp number or leave it blank.';return;}
    if (!/^\d{6}$/.test(pinCode) || !city.trim() || !stateName.trim()) {error='Enter a valid 6-digit PIN code and confirm the city and state.';return;}
    const consentContact={schema:1,callingMobile:normalizeContact(deliveryCallingMobile),whatsappMobile:normalizeContact(effectiveWhatsAppMobile),accepted:true},consentUid=auth?.currentUser?.uid;
    busy=true;
    try {
      const create=httpsCallable(functions,'createCustomerCheckoutOrder');
      // Exact backend capability before any gateway creation: old callable
      // must never silently ignore the newly declared contact snapshot.
      let contactReady=false;try{const cap=(await create({action:'orderContactCapabilities'})).data as {orderContactSchema?:unknown};contactReady=cap?.orderContactSchema===1;}catch{}
      if(!contactReady)throw new Error('Checkout contact update is not available yet. Refresh and try again. No payment was started.');
      await loadRazorpay();
      if(!checkoutAccepted||consentUid!==auth?.currentUser?.uid||consentContact.callingMobile!==normalizeContact(deliveryCallingMobile)||consentContact.whatsappMobile!==normalizeContact(effectiveWhatsAppMobile))throw new Error('Review your delivery contacts and accept the checkout terms again. No payment was started.');
      const result=await create({...(newYearSelected?{offerId:'new_year_2027',paymentMode:'prepaid'}:{}),items:cartItems.map(p=>({productId:p.id,quantity:cart[p.id]})),comboSelection:selectedCombo,expectedAmountPaise:totalPaise,addressLine:address.trim(),city:city.trim(),state:stateName.trim(),pincode:pinCode,deliveryName:deliveryName.trim(),orderContact:consentContact});
      const order=result.data as {internalOrderId:string;razorpayOrderId:string;amount:number;currency:string;keyId:string;customerName:string;customerMobile:string;offerExpiresAtMs?:number};
      const Razorpay=getRazorpay();
      if (!Razorpay) throw new Error('Razorpay Checkout did not initialize. Please try again.');
      const checkout=new Razorpay({
        key:order.keyId, order_id:order.razorpayOrderId, amount:order.amount, currency:order.currency,...(order.offerExpiresAtMs?{timeout:Math.max(1,Math.floor((order.offerExpiresAtMs-Date.now())/1000))}:{}),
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
            notice=`Payment received — ${fmt(payment.total)}. Your order is awaiting WELLWITH staff stock verification.`;
            checkoutAccepted=false;cart={};newYearSelected=false;newYearChecked=false;
            selectedCombo=null;
            await loadStore();
            view='orders';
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
  async function logout() {
    error=''; notice=''; busy=true;
    try { try{await disableStorePush();}catch{/* Local notification binding is cleared even when offline. */} if(auth) await signOut(auth); }
    catch(e) { error=e instanceof Error?e.message:'Unable to sign out. Please try again.'; return; }
    finally { busy=false; }
    products=[];history=[];onlineOrders=[];cart={};newYearOffer=null;newYearSelected=false;newYearChecked=false;newYearLoading=false;newYearAccountUid='';newYearSessionUid='';newYearPrompt=0;newYearDesired=1;newYearHint='';regularOfferExpanded=false;newYearRequest++;selectedCombo=null;recommendation=null;recommendationLoading=false;view='home';mustChangePin=false;
    resetRegistrationNotifications();registrationOnboardingUid='';customerName=''; deliveryName=''; deliveryCallingMobile='';orderTrackingWhatsAppMobile='';sameWhatsAppMobile=true;deliveryContactUid=''; address=''; pinCode=''; city=''; stateName=''; editingDelivery=true; mobile=''; pin=''; step='mobile';
  }
</script>

<svelte:head><title>WELLWITH · Online Store</title><meta name="description" content="Shop WELLWITH products online with secure checkout."/></svelte:head>
<div class="store-shell" class:store-signed-in={!!customerName}>
 <header><div class="brand"><span><img src="./icons/wellwith-store-mark-v1.svg" alt="" width="44" height="44" decoding="async"/></span><div><strong>WELLWITH</strong><small>Online store</small></div></div>{#if customerName}<div class="header-actions"><button class="quiet" aria-label="Account" onclick={()=>navigateStore('account')}>Account</button><button class="header-signout" onclick={logout}>Sign out</button></div>{/if}</header>
 {#if error && (view!=='cart' || cartItems.length===0)}<div class="alert error" role="alert">{error}</div>{/if}{#if notice}<div class="alert success" role="status">{notice}</div>{/if}
 {#if recommendation}
  <div class="recommendation-overlay" role="presentation" onclick={(event)=>{if(event.target===event.currentTarget)dismissRecommendation();}}>
   <section class="recommendation-modal" role="dialog" aria-modal="true" aria-labelledby="recommendation-title">
    <button class="recommendation-close" aria-label="Close recommendation" onclick={dismissRecommendation}>×</button>
    <span class="recommendation-kicker">{recommendation.type==='cross_sell'?'COMPLETE YOUR ROUTINE':'A BETTER OPTION'}</span>
    <h2 id="recommendation-title">{recommendation.headline}</h2>
    {#if recommendation.message}<p>{recommendation.message}</p>{/if}
    <div class="recommendation-product">
     {#if recommendation.product.imageUrl}<img src={recommendation.product.imageUrl} alt={recommendation.product.name}/>{:else}<div class="recommendation-placeholder">W</div>{/if}
     <div><strong>{recommendation.product.name}</strong><span>{fmt(recommendation.product.price)} / {recommendation.product.unit}</span></div>
    </div>
    <button class="recommendation-add" onclick={acceptRecommendation}>{recommendation.ctaLabel}</button>
    <button class="recommendation-decline" onclick={dismissRecommendation}>No thanks, continue shopping</button>
   </section>
  </div>
 {/if}
 {#if loadingStore && !customerName && !mustChangePin}
  <section class="store-loading" role="status" aria-label="Loading your store"><div class="skeleton skeleton-heading"></div><div class="skeleton skeleton-line"></div><div class="skeleton-grid">{#each [1,2,3,4] as _}<div class="skeleton-panel"><div class="skeleton skeleton-image"></div><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-line short"></div></div>{/each}</div><p>Preparing your personal store…</p></section>
 {:else if !customerName && !mustChangePin}
  <div class="login-layout"><aside class="login-welcome"><span class="welcome-mark" aria-hidden="true">W</span><p class="eyebrow">YOUR EVERYDAY WELLNESS</p><h2>Shop well.<br/> Live well.</h2><p>Your favourite WELLWITH products, all in one place.</p><ul><li><span aria-hidden="true">✓</span> Your personal prices</li><li><span aria-hidden="true">✓</span> Easy repeat orders</li><li><span aria-hidden="true">✓</span> Secure checkout</li></ul></aside><section class="login-card"><p class="eyebrow">WELCOME TO WELLWITH</p><h1>Sign in to see your personal prices.</h1><p>Use your mobile number to shop or reorder from WELLWITH.</p>
   {#if step==='mobile'}
    <label>Mobile number<input bind:value={mobile} inputmode="numeric" autocomplete="tel" maxlength="10" placeholder="10-digit mobile number"/></label>
    <button class="primary" onclick={checkMobile} disabled={busy}>{busy?'Checking…':'Continue'}</button>
   {:else if step==='pin'}
    <p>Customer account found. Enter your 4-digit PIN.</p><label>Mobile number<input value={mobile} disabled/></label><label>4-digit PIN<input bind:value={pin} inputmode="numeric" maxlength="4" type="password" placeholder="Enter your PIN"/></label>
    <button class="primary" onclick={login} disabled={busy}>{busy?'Signing in…':'Sign in'}</button><button class="text-button" onclick={backToMobile}>Use a different mobile number</button>
   {:else if step==='create'}
    <p>Your WELLWITH customer record was found. Create your personal 4-digit PIN.</p><label>Mobile number<input value={mobile} disabled/></label><label>Create 4-digit PIN<input bind:value={pin} inputmode="numeric" maxlength="4" type="password" placeholder="Choose your PIN"/></label>
    <label class="registration-notification-choice"><input type="checkbox" checked={registrationNotifications} onchange={registrationNotificationChanged} disabled={busy}/><span>Choose notifications for order confirmations and delivery updates.<small>Allow or don’t allow on your device to continue.</small></span></label>{#if registrationNotifications&&isIosDevice&&!isAppInstalled}<small class="registration-notification-note">On iPhone, add WELLWITH to your Home Screen to receive app alerts.</small>{/if}
    <button class="primary" onclick={createPin} disabled={busy||!registrationNotifications||!registrationChoiceSettled}>{busy?'Creating…':'Create PIN & continue'}</button><button class="text-button" onclick={backToMobile}>Use a different mobile number</button>
   {:else}
    <p>You are not registered with WELLWITH. Please create a new customer account.</p><label>Mobile number<input value={mobile} disabled/></label><label>Your name<input bind:value={registrationName} autocomplete="name" maxlength="100" placeholder="Enter your name"/></label><label>Create 4-digit PIN<input bind:value={pin} inputmode="numeric" maxlength="4" type="password" placeholder="Choose your PIN"/></label>
    <label class="registration-notification-choice"><input type="checkbox" checked={registrationNotifications} onchange={registrationNotificationChanged} disabled={busy}/><span>Choose notifications for order confirmations and delivery updates.<small>Allow or don’t allow on your device to continue.</small></span></label>{#if registrationNotifications&&isIosDevice&&!isAppInstalled}<small class="registration-notification-note">On iPhone, add WELLWITH to your Home Screen to receive app alerts.</small>{/if}
    <button class="primary" onclick={registerCustomer} disabled={busy||!registrationNotifications||!registrationChoiceSettled}>{busy?'Creating account…':'Create account & continue'}</button><button class="text-button" onclick={backToMobile}>Use a different mobile number</button>
   {/if}<small>Your PIN is securely stored. No SMS OTP is required.</small><div class="login-help"><a href="tel:+918618486377">Need help or forgot your PIN? Contact support</a><small>We’ll help you recover access securely. Never share your PIN.</small></div>
   {#if !isAppInstalled && (canInstallApp || isIosDevice)}
    <div class="install-panel">
      <button class="install-app-button" onclick={installCustomerApp}>{canInstallApp?'＋ Install WELLWITH app':'＋ Install WELLWITH on iPhone'}</button>
      {#if showIosInstallHelp}
        <p class="install-help">1. Tap the <strong>Share</strong> button in Safari.<br/>2. Scroll down and choose <strong>Add to Home Screen</strong>.<br/>3. Tap <strong>Add</strong> to install WELLWITH.</p>
      {/if}
    </div>
   {/if}
  </section></div>
 {:else}
  {#snippet signedInContent()}
  {#snippet newYearDiscovery(p:Product, compact=false)}
    <div class="new-year-discovery-price"><strong>₹700 <small>/ {p.unit}</small></strong><small>Jan 1 · prepaid only</small></div>
    <button class={compact?'home-add-button':'quick-add'} aria-label={"View New Year offer for "+p.name} onclick={()=>openProduct(p)}>{newYearOffer?.reserved?'Resume offer':'View offer'}</button>
  {/snippet}
  <nav class="store-secondary-menu" aria-label="More store options"><button class:active={view==='health'} onclick={()=>navigateStore('health')}>Shop by concern</button><button class:active={view==='learn'} onclick={()=>navigateStore('learn')}>Learn</button><button class:active={view==='tickets'} onclick={()=>navigateStore('tickets')}>Support</button></nav>
  <nav class="main-nav" aria-label="Customer menu">
    <button class:active={view==='home'} onclick={()=>navigateStore('home')}>Home</button>
    <button class:active={view==='shop'} onclick={()=>navigateStore('shop')}>Shop</button>
    <button class:active={view==='health'} onclick={()=>navigateStore('health')}>Shop by health concern</button>
    <button class:active={view==='learn'} onclick={()=>navigateStore('learn')}>Learn</button>
    <button class:active={view==='orders'} onclick={()=>navigateStore('orders')}>Orders <span>{onlineOrders.length}</span></button>
    <button class:active={view==='tickets'} onclick={()=>navigateStore('tickets')}>Support</button>
    <button class:active={view==='cart'} onclick={()=>navigateStore('cart')}>Cart <span>{cartItems.length}</span></button>
    <button class:active={view==='account'} onclick={()=>navigateStore('account')}>Account</button>
  </nav>
  {#if view==='account'}<section class="page-heading"><div><h1>My profile</h1><p>Your personal details and saved delivery information.</p></div></section>{/if}
  {#if view==='home'}
    {#if newYearHint}<p class="offer-hint" role="status">{newYearHint}</p>{/if}
    <div class="home-greeting-bar"><div><span class="home-kicker">YOUR WELLWITH STORE</span><strong>Welcome, {customerName.split(' ')[0]}</strong><small>Shop with your personal prices</small></div><button class="primary" onclick={()=>{selectedCategory='All';query='';navigateStore('shop');}}>Shop all →</button></div><button class="home-search-shortcut" onclick={()=>{selectedCategory='All';query='';navigateStore('shop');void tick().then(()=>document.querySelector<HTMLInputElement>('.shop-search')?.focus());}}><span aria-hidden="true">⌕</span> Search for a product <span aria-hidden="true">→</span></button>
    {#if recentlyPurchasedProducts.length>0}
    <section class="home-section home-recent-section">
      <div class="home-section-heading"><div><h2>Buy again</h2><p>Your recent purchases</p></div>{#if homeRailCanBack||homeRailCanNext}<div class="home-rail-actions"><button type="button" aria-label="Previous recent products" aria-controls="home-buy-again-rail" disabled={!homeRailCanBack} onclick={()=>moveHomeRail(-1)}>‹</button><button type="button" aria-label="Next recent products" aria-controls="home-buy-again-rail" disabled={!homeRailCanNext} onclick={()=>moveHomeRail(1)}>›</button></div>{/if}</div>
        <div class="home-product-rail" id="home-buy-again-rail" role="region" aria-label="Recently purchased products" bind:this={homeRail} onscroll={syncHomeRail}>{#each recentlyPurchasedProducts as p}<article class="home-product-card">
          <button class="home-product-image" onclick={()=>openProduct(p)} aria-label={"View "+p.name}>{#if p.imageUrl}<img src={p.imageUrl} alt={p.name} loading="lazy"/>{:else}<span class="home-product-placeholder">W</span>{/if}</button>
          <div class="home-product-details"><small title={p.category}>{p.category}</small><button class="home-product-name" title={p.name} onclick={()=>openProduct(p)}>{p.name}</button>
            {#if newYearReady&&newYearOffer?.productId===p.id}{@render newYearDiscovery(p,true)}{:else}
            <div class="home-product-price"><strong>{fmt(displayUnitPrice(p))}</strong><span>/ {p.unit}</span>{#if p.mrp!=null && p.mrp > displayUnitPrice(p)}<del>MRP {fmt(p.mrp)}</del>{/if}</div>
            {#if (cart[p.id]??0)>0}<div class="quantity compact-quantity"><button onclick={()=>changeQty(p.id,-1)} aria-label={"Decrease "+p.name}>−</button><b>{cart[p.id]}</b><button onclick={()=>changeQty(p.id,1)} aria-label={"Increase "+p.name}>+</button></div>{:else}<button class="home-add-button" aria-label={"Add "+p.name+" to cart"} onclick={()=>addProductToCart(p.id)}>＋ Add</button>{/if}{/if}
          </div>
        </article>{/each}</div>
    </section>
    {/if}
    {#if !recentlyPurchasedProducts.length}<section class="home-shop-strip"><div><h2>Shop WELLWITH products</h2><p>Discover everyday wellness essentials.</p></div><button onclick={()=>navigateStore('shop')}>Browse products →</button></section>{/if}
    <section class="home-category-section">
      <div class="home-section-heading"><div><span class="home-kicker">FIND YOUR FAVOURITES</span><h2>Explore by category</h2><p>Discover the range at WELLWITH.</p></div></div>
      <div class="home-category-list">{#each categories.filter(category=>category!=='All') as category}<button onclick={()=>{selectedCategory=category;query='';navigateStore('shop');}}>{category}<span>↗</span></button>{/each}</div>
      <button class="home-all-products" onclick={()=>{selectedCategory='All';query='';navigateStore('shop');}}>View all products <span>→</span></button>
    </section>
    <section class="health-discovery-home"><div><h2>Shop by health concern</h2><p>Browse relevant catalogue products. Product discovery only, not medical advice.</p></div><button onclick={()=>navigateStore('health')}>Explore topics <span>→</span></button></section>
  {:else if view==='health'}
    <section class="health-discovery-page">
      {#if !selectedHealthConcern}
        <button class="product-back" onclick={()=>navigateStore('home')}>← Back to home</button>
        <header class="health-discovery-heading"><h1>Shop by health concern</h1><p>Explore catalogue tags. They are not evidence that a product treats or prevents a medical condition.</p></header>
        <div class="health-concern-grid" aria-label="Health topics">{#each healthConcerns as concern}<button onclick={()=>void selectHealthConcern(concern.id)}><strong>{concern.label}</strong><span>Explore <b aria-hidden="true">→</b></span></button>{/each}</div>
      {:else}
        {@const activeConcern = healthConcerns.find(item=>item.id===selectedHealthConcern)}
        <header class="health-discovery-heading health-selected-heading"><h1>Shop by health concern</h1><button type="button" onclick={()=>void selectHealthConcern('')}>← Change topic</button></header>
        <div class="health-results-heading"><div><span class="home-kicker">CATALOGUE MATCHES · {healthFilteredProducts.length}</span><h2>{activeConcern?.label}</h2><p>{activeConcern?.description}</p><small>Catalogue tags are not treatment or prevention evidence.</small></div></div>
        {#if healthFilteredProducts.length}
          <div class="product-grid">{#each healthFilteredProducts as p}<article class="product-card compact-product">
            <button class="product-visual-link" onclick={()=>openProduct(p)} aria-label={"View "+p.name}>{#if p.imageUrl}<img src={p.imageUrl} alt={p.name} loading="lazy"/>{:else}<div class="product-placeholder">W</div>{/if}</button>
            <small>{p.category}</small><button class="product-title-link" onclick={()=>openProduct(p)}>{p.name}</button>{#if newYearReady&&newYearOffer?.productId===p.id}{@render newYearDiscovery(p)}{:else}<div class="product-price-row"><strong>{fmt(displayUnitPrice(p))} <small>/ {p.unit}</small></strong></div>{#if (cart[p.id]??0)>0}<div class="quantity compact-quantity"><button onclick={()=>changeQty(p.id,-1)} aria-label={"Decrease "+p.name}>−</button><b>{cart[p.id]}</b><button onclick={()=>changeQty(p.id,1)} aria-label={"Increase "+p.name}>+</button></div>{:else}<button class="quick-add" onclick={()=>addProductToCart(p.id)}>＋ Add</button>{/if}{/if}
          </article>{/each}</div>
        {:else}
          <div class="health-no-results"><strong>No products have been approved and tagged for this topic yet.</strong><p>Please browse the full catalogue or contact WELLWITH support. We will not show an unverified product match.</p><button onclick={()=>navigateStore('shop')}>Browse all products</button></div>
        {/if}
      {/if}
      <aside class="health-safety-note"><strong>Important health information</strong><p>WELLWITH products are not substitutes for prescribed treatment. If you have a diagnosed condition, take medicines, are pregnant or breastfeeding, or have allergies, consult your doctor or pharmacist before starting a supplement or concentrated product. Read the complete label and follow the pack directions.</p></aside>
    </section>
  {:else if view==='shop'}
    <section class="shop-toolbar">
      <div class="shop-toolbar-top"><h1>Shop</h1><p>{filtered.length} products</p></div>
      <div class="shop-controls">
        <div class="store-search-row"><input class="shop-search" aria-label="Search products" bind:value={query} placeholder="Search products by name…"/>{#if query}<button type="button" class="clear-search" aria-label="Clear search" onclick={()=>query=''}>×</button>{/if}</div>
        <label><span>Category</span><select aria-label="Filter by category" bind:value={selectedCategory}>{#each categories as category}<option value={category}>{category}</option>{/each}</select></label>
        <label><span>Sort</span><select aria-label="Sort products" bind:value={sortOrder}><option value="popular">Recommended</option><option value="price-low">Price: Low to high</option><option value="price-high">Price: High to low</option></select></label>
      </div>
    </section>
    <section class="catalog">
      {#if filtered.length===0}<div class="shop-empty"><strong>No products found</strong><span>Try another search or category.</span><button onclick={()=>{query='';selectedCategory='All';}}>Clear filters</button></div>{:else}<div class="product-grid">{#each filtered as p}<article class="product-card compact-product">
        <button class="product-visual-link" onclick={()=>openProduct(p)} aria-label={"View "+p.name}>{#if p.imageUrl}<img src={p.imageUrl} alt={p.name} loading="lazy"/>{:else}<div class="product-placeholder">W</div>{/if}</button>
        <small>{p.category}</small><button class="product-title-link" onclick={()=>openProduct(p)}>{p.name}</button>{#if newYearReady&&newYearOffer?.productId===p.id}{@render newYearDiscovery(p)}{:else}<div class="product-price-row">{#if p.mrp!=null && p.mrp > displayUnitPrice(p)}<del>MRP {fmt(p.mrp)}</del>{/if}<strong><span>{isComboProduct(p.id) ? 'Combo price' : quantityQuote(p).promotion?'Quantity offer':p.isCustomerPrice ? 'Your price' : 'Selling price'}</span> {fmt(displayUnitPrice(p))} <small>/ {p.unit}</small></strong></div>{#if nextOffer(p)}<span class="quantity-offer-badge">Buy {nextOffer(p)?.minQuantity}+ · {fmt((nextOffer(p)?.unitPricePaise??0)/100)} each</span>{:else if quantityQuote(p).promotion}<span class="quantity-offer-badge">Quantity offer applied</span>{/if}
        {#if (cart[p.id]??0)>0}
          <div class="quantity compact-quantity"><button onclick={()=>changeQty(p.id,-1)} aria-label="Decrease quantity">−</button><b>{cart[p.id]}</b><button onclick={()=>changeQty(p.id,1)} aria-label="Increase quantity">+</button></div>
        {:else}
          <button class="quick-add" onclick={()=>addProductToCart(p.id)}>＋ Add</button>
        {/if}{/if}
      </article>{/each}</div>{/if}
    </section>
    
  {:else if view==='product'}
    {#if selectedProduct}
      <section class="product-detail-page" class:promo-mode={newYearReady&&selectedProduct.id===newYearOffer?.productId}>
        <button class="product-back" onclick={backToProducts}>← Back to {productReturnView==='home'?'home':productReturnView==='health'?'topics':'shop'}</button>
        <div class="product-detail-image">{#if selectedProduct.imageUrl}<img src={selectedProduct.imageUrl} alt={selectedProduct.name}/>{:else}<div class="product-placeholder">W</div>{/if}</div>
        <div class="product-detail-copy">
          <small class="product-detail-category">{selectedProduct.category}</small>
          <h1>{selectedProduct.name}</h1>
          {#if newYearReady&&newYearOffer&&selectedProduct.id===newYearOffer.productId}
          <section class="new-year-detail" aria-label="New Year product offer">
           <div class="offer-product-price"><div><small>{newYearSelected?'Offer applied':'New Year offer · Jan 1'}</small><strong>₹700 <small>each</small></strong><small>FREE gift & delivery · prepaid only</small></div><div class="offer-total"><small>Total</small><strong>{fmt(newYearQty*700)}</strong></div></div>
           <div class="offer-product-actions"><div class="quantity offer-quantity"><button aria-label="Decrease offer quantity" disabled={newYearOffer.reserved||newYearQty<=1} onclick={()=>adjustOfferQty(-1)}>−</button><b>{newYearQty}</b><button aria-label="Increase offer quantity" disabled={newYearOffer.reserved||newYearQty>=newYearCap} onclick={()=>adjustOfferQty(1)}>+</button></div>{#if newYearSelected}<button class="primary" onclick={()=>navigateStore('cart')}>View cart</button>{:else}<button class="primary" onclick={()=>requestNewYear(newYearQty)}>{newYearOffer.reserved?'Resume checkout':'Choose offer'}</button>{/if}</div>
           {#if newYearOffer.reserved}<small>Reserved quantity is locked.</small>{:else if newYearCap===1}<small>Current offer allows one bottle.</small>{/if}
           {#if newYearHint}<small role="status" class="offer-hint">{newYearHint}</small>{/if}
           {#if newYearSelected}<button class="offer-link" onclick={switchRegular}>Use regular pricing</button>{/if}
          </section>
          <details class="regular-offer-details" bind:open={regularOfferExpanded}><summary><strong>Regular purchase</strong><span>{fmt(selectedProduct.price)} each{#if eligibleOffer(selectedProduct)?.tiers.length} · bulk from {fmt(Math.min(...(eligibleOffer(selectedProduct)?.tiers??[]).map(t=>t.unitPricePaise))/100)}{/if}</span></summary>
           {#if quantityQuote(selectedProduct,newYearQty).unitPricePaise<70000}<small class="offer-hint">Regular price for this quantity is lower: {fmt(quantityQuote(selectedProduct,newYearQty).unitPricePaise/100)} each.</small>{/if}
           {#if newYearSelected}<button class="quiet" onclick={switchRegular}>Use regular pricing</button>{:else}<div class="product-detail-actions">{#if (cart[selectedProduct.id]??0)>0}<div class="quantity"><button onclick={()=>changeQty(selectedProduct.id,-1)} aria-label="Decrease quantity">−</button><b>{cart[selectedProduct.id]}</b><button onclick={()=>changeQty(selectedProduct.id,1)} aria-label="Increase quantity">+</button></div>{:else}<button class="primary" onclick={()=>addProductToCart(selectedProduct.id)}>＋ Add to cart</button>{/if}</div>{/if}
           {#if eligibleOffer(selectedProduct)?.tiers.some(t=>t.unitPricePaise<toPaise(selectedProduct!.price))}<section class="quantity-offer-detail compact-tiers" aria-label="Quantity offers">{#each eligibleOffer(selectedProduct)?.tiers??[] as tier (tier.minQuantity)}{#if tier.unitPricePaise<toPaise(selectedProduct.price)}<div><span>{tier.minQuantity}+ units</span><b>{fmt(tier.unitPricePaise/100)} each</b></div>{/if}{/each}</section>{/if}
          </details>
          {:else}
          {#if newYearDay&&!newYearChecked&&selectedProduct.sku==='pulp'}<section class="new-year-teaser" aria-label="New Year special"><strong>New Year · Jan 1</strong><button class="quiet" disabled={newYearLoading} onclick={()=>void checkNewYear()}>{newYearLoading?'Checking…':'See New Year offer'}</button></section>{/if}
          <div class="product-detail-price">{#if selectedProduct.mrp!=null && selectedProduct.mrp > displayUnitPrice(selectedProduct)}<del>MRP {fmt(selectedProduct.mrp)}</del>{/if}<strong>{fmt(displayUnitPrice(selectedProduct))} <small>/ {selectedProduct.unit}</small></strong><span>{isComboProduct(selectedProduct.id) ? 'Combo price' : selectedProduct.isCustomerPrice ? 'Your price' : 'Selling price'}</span></div>
          <div class="product-detail-actions">{#if (cart[selectedProduct.id]??0)>0}<div class="quantity"><button onclick={()=>changeQty(selectedProduct.id,-1)} aria-label="Decrease quantity">−</button><b>{cart[selectedProduct.id]}</b><button onclick={()=>changeQty(selectedProduct.id,1)} aria-label="Increase quantity">+</button></div>{:else}<button class="primary" onclick={()=>addProductToCart(selectedProduct.id)}>＋ Add to cart</button>{/if}</div>
          {#if eligibleOffer(selectedProduct)?.tiers.some(t=>t.unitPricePaise<toPaise(selectedProduct!.price))}<section class="quantity-offer-detail" aria-label="Quantity offers"><strong>Buy more, save more</strong>{#each eligibleOffer(selectedProduct)?.tiers??[] as tier (tier.minQuantity)}{#if tier.unitPricePaise<toPaise(selectedProduct.price)}<div><span>{tier.minQuantity}+ units</span><b>{fmt(tier.unitPricePaise/100)} each</b></div>{/if}{/each}{#if quantityQuote(selectedProduct).promotion}<small>Quantity offer applied to your selected quantity.</small>{/if}</section>{/if}
          {/if}
        </div>
        {#if newYearHint&&!(newYearReady&&selectedProduct.id===newYearOffer?.productId)}<p class="offer-hint" role="status">{newYearHint}</p>{/if}<section class="product-detail-information" aria-label="Product information">
          <h2>Product information</h2><p class="product-detail-description">{selectedProduct.description || 'No product description is currently listed.'}</p>
        </section>
      </section>
    {:else}<section class="empty-state"><h2>Product not found</h2><button class="primary" onclick={backToProducts}>Back to shop</button></section>{/if}
  {:else if view==='orders'}
    <section class="orders-hero">
      <div><h1>My orders</h1></div>
      <button class="orders-refresh" onclick={()=>void refreshStore()} disabled={busy||loadingStore}>{busy?'Refreshing…':'↻ Refresh'}</button>
    </section>
    <section class="orders-overview" aria-label="Order summary">
      <div><small>Total purchases</small><strong>{onlineOrders.length+history.length}</strong><span>All channels</span></div>
      <div><small>In progress</small><strong>{onlineOrders.filter(o=>!['delivered','rejected','returned','cancelled'].includes(o.status)).length}</strong><span>Online orders</span></div>
      <div><small>Completed</small><strong>{onlineOrders.filter(o=>o.status==='delivered').length+history.filter(h=>h.status==='completed').length}</strong><span>Delivered & past purchases</span></div>
    </section>
    <section class="orders-filter-section">
      <div class="orders-filter-heading"><div><h2>Purchases</h2><small>{onlineOrders.length+history.length} records</small></div>
        <select class="orders-filter-select" aria-label="Filter purchases" bind:value={orderFilter}>
          <option value="all">All purchases</option><option value="processing">Processing</option><option value="dispatched">On the way</option><option value="delivered">Delivered</option><option value="history">Past purchases</option>
        </select>
      </div>
    </section>
    {#if onlineOrders.filter(matchesOnlineOrderFilter).length===0 && (orderFilter==='history' ? history.length===0 : matchesHistoryFilter() ? history.length===0 : true)}
      <section class="orders-empty"><div class="orders-empty-mark">W</div><span class="orders-eyebrow">NOTHING TO SHOW YET</span><h2>{orderFilter==='all'?'Your story starts here.':'No matching orders.'}</h2><p>{orderFilter==='all'?'Your WELLWITH purchases will appear here as soon as you place an online order.':'Try another filter to see your purchases and order updates.'}</p><button class="orders-shop-button" onclick={()=>navigateStore('shop')}>Explore the collection <span>→</span></button></section>
    {:else}
      <section class="orders-list orders-list-premium">
        {#each onlineOrders.filter(matchesOnlineOrderFilter) as o}
          <article class="customer-order customer-order-premium" id={"store-order-"+o.id}>
            <div class="premium-order-top">
              <div class="premium-order-reference"><span class="orders-eyebrow">ONLINE ORDER</span><strong>{o.invoiceNo||'Order #'+o.id.slice(0,8).toUpperCase()}</strong><small>{o.createdAt?new Date(o.createdAt).toLocaleDateString('en-IN',{day:'2-digit',month:'long',year:'numeric'}):'Date unavailable'}</small></div>
              <div class="premium-order-amount"><strong>{fmt(o.total)}</strong><small>{o.items.length} {o.items.length===1?'item':'items'}</small></div>
            </div>
            <div class="premium-order-status-row">
              <span class:status-complete={o.status==='delivered'} class:status-alert={['rejected','returned','cancelled'].includes(o.status)} class="premium-order-status"><i></i>{o.status==='paid_pending_stock_check'?'Payment received · Stock check pending':o.status==='accepted'?'Stock verified':o.status==='contact_customer'?'WELLWITH will contact you':o.status==='ready_to_pack'?'Preparing your order':o.status==='packed'?'Packed and ready':o.status==='dispatched'?'Dispatched':o.status==='in_transit'?'In transit':o.status==='delivered'?'Delivered':o.status==='returned'?'Returned to sender':o.status==='cancelled'?'Cancelled':o.status==='rejected'?'Not accepted':'Payment pending'}</span>
              {#if o.paymentStatus}<small class="premium-payment-state">Payment: {paymentLabel(o.paymentStatus)}</small>{/if}
            </div>
            {#if orderStageIndex(o.status)>=0}
              <div class="premium-progress" aria-label="Order progress">
                {#each orderStages as stage,i}
                  <div class:completed={i<=orderStageIndex(o.status)} class:current={i===orderStageIndex(o.status)} class="premium-progress-step" aria-current={i===orderStageIndex(o.status)?'step':undefined}><span>{i<orderStageIndex(o.status)?'✓':i+1}</span><small>{stage.label}</small></div>
                {/each}
              </div>
            {:else if ['rejected','returned','cancelled'].includes(o.status)}
              <p class="premium-order-note">Please contact WELLWITH if you need assistance with this order.</p>
            {/if}
            {#if o.courier || o.trackingNumber}
              <div class="premium-tracking"><div><small>DELIVERY PARTNER</small><strong>{o.courier||'Courier details pending'}</strong></div>{#if o.trackingNumber}<div><small>TRACKING NUMBER</small><strong>{o.trackingNumber}</strong></div>{/if}</div>
            {/if}
            <div class="premium-order-actions">
              <button class="premium-invoice-button" aria-expanded={expandedInvoice===o.id} onclick={()=>expandedInvoice=expandedInvoice===o.id?null:o.id}>{expandedInvoice===o.id?'− Hide invoice':'＋ View invoice'}</button>
              <button class="premium-reorder-button" onclick={()=>reorderFromOrder(o)}>Buy again <span>↗</span></button>
            </div>
            {#if expandedInvoice===o.id}
              <div class="invoice-details premium-invoice-details"><strong>Order items</strong>
                {#each o.items as item}
                  <div class="invoice-item"><div><b>{item.name}</b><small>{fmt(item.unitPrice??(item.quantity?item.lineTotal/item.quantity:0))} × {item.quantity}</small></div><b>{fmt(item.lineTotal)}</b></div>
                {/each}
                <div class="invoice-total"><span>Invoice total</span><b>{fmt(o.total)}</b></div>
              </div>
            {/if}
          </article>
        {/each}
        {#if matchesHistoryFilter()}
          {#each history as h}
            <article class="customer-order customer-order-premium history-order-premium">
              <div class="premium-order-top">
                <div class="premium-order-reference"><span class="orders-eyebrow">PAST PURCHASE · {channelLabel(h.channel).toUpperCase()}</span><strong>{h.invoiceNo||'Previous purchase'}</strong><small>{h.date?new Date(h.date).toLocaleDateString('en-IN',{day:'2-digit',month:'long',year:'numeric'}):'Date unavailable'}</small></div>
                <div class="premium-order-amount"><strong>{fmt(h.total)}</strong><small>{h.items.length} {h.items.length===1?'item':'items'}</small></div>
              </div>
              {#if h.purchaseLocation}<p class="premium-purchase-location">⌖ {h.purchaseLocation}</p>{/if}
              <div class="premium-order-status-row"><span class:status-complete={h.status==='completed'} class:status-alert={['cancelled','voided','returned','rejected'].includes(h.status)} class="premium-order-status"><i></i>{historicalStatus(h.status)}</span><small class="premium-history-note">Historical invoice · No delivery tracking</small></div>
              <div class="premium-order-actions">
                <button class="premium-invoice-button" aria-expanded={expandedInvoice===h.id} onclick={()=>expandedInvoice=expandedInvoice===h.id?null:h.id}>{expandedInvoice===h.id?'− Hide invoice':'＋ View invoice'}</button>
                {#if h.items.some(item=>item.reorderProductId&&products.some(p=>p.id===item.reorderProductId))}<button class="premium-reorder-button" onclick={()=>reorderFromHistory(h)}>Buy again <span>↗</span></button>{/if}
              </div>
              {#if expandedInvoice===h.id}
                <div class="invoice-details premium-invoice-details"><strong>Purchased items</strong>
                  {#if h.items.length}
                    {#each h.items as item}
                      <div class="invoice-item"><div><b>{item.name}</b><small>{fmt(item.unitPrice)} × {item.quantity}</small></div><b>{fmt(item.lineTotal)}</b></div>
                    {/each}
                  {:else}<p class="muted">Product details are not available for this historical invoice.</p>{/if}
                  <div class="invoice-total"><span>Invoice total</span><b>{fmt(h.total)}</b></div>
                </div>
              {/if}
            </article>
          {/each}
        {/if}
      </section>
    {/if}
{:else if view==='cart'}
    <section class="cart-intro"><div><h1>Your cart</h1>{#if cartQuantity>0}<p>{cartQuantity} {cartQuantity===1?'item':'items'}</p>{/if}</div><button class="cart-continue" onclick={()=>navigateStore('shop')}>← Shop</button></section>
    {#if cartItems.length===0}
      <section class="cart-empty-editorial"><div class="empty-orbit" aria-hidden="true"><span>W</span></div><h2>Your cart is empty</h2><p>Add your favourite products to get started.</p><button class="cart-primary" onclick={()=>navigateStore('shop')}>Browse products <span>→</span></button></section>
    {:else}
      {#if !newYearSelected&&newYearReady&&newYearOffer&&cartItems.length===1&&cartItems[0].id===newYearOffer.productId&&cartQuantity<=newYearCap}<section class="new-year-teaser new-year-verified" aria-label="New Year cart offer"><div><strong>₹700 each · New Year offer</strong><small>FREE gift & delivery · online only</small></div><button class="primary" onclick={()=>requestNewYear(cartQuantity)}>Use offer</button></section>{/if}{#if newYearSelected}<section class="offer-cart-strip" aria-label="New Year checkout"><div><strong>{#if newYearReady&&newYearOffer}₹700 each · FREE gift & delivery{:else}Offer expired or needs review{/if}</strong><small>Prepaid · Jan 1 midnight IST{#if newYearOffer?.reserved} · Reserved quantity locked{/if}</small></div><button class="offer-link" onclick={switchRegular}>Change pricing</button>{#if newYearHint}<small role="status" class="offer-hint">{newYearHint}</small>{/if}</section>{:else}<div class="cart-count-line"><span>Prices shown in INR</span></div>{/if}
      <div class="checkout-layout cart-editorial-layout"><section class="cart-items cart-editorial-items">
        <div class="cart-section-heading"><h2>Items</h2><span>{cartItems.length} {cartItems.length===1?'product':'products'}</span></div>
        {#each cartItems as p}
          <article class="cart-product cart-product-editorial"><div class="cart-product-art">{#if p.imageUrl}<img src={p.imageUrl} alt={p.name}/>{:else}<div class="product-placeholder">W</div>{/if}</div><div class="cart-product-info"><span class="cart-product-category">{p.category || 'WELLWITH COLLECTION'}</span><strong>{p.name}</strong><small>{newYearSelected&&p.id===newYearOffer?.productId?'New Year price · ':isComboProduct(p.id) ? 'Special combo price · ' : quantityQuote(p).promotion?'Quantity offer · ':''}{fmt(cartUnitPrice(p))} / {p.unit}</small><div class="cart-product-controls"><div class="quantity cart-quantity"><button onclick={()=>changeQty(p.id,-1)} aria-label={"Decrease "+p.name} disabled={newYearSelected&&!!newYearOffer?.reserved}>−</button><b>{cart[p.id]}</b><button onclick={()=>changeQty(p.id,1)} aria-label={"Increase "+p.name} disabled={newYearSelected&&(!!newYearOffer?.reserved||(cart[p.id]??0)>=newYearCap)}>+</button></div><button class="cart-remove" onclick={()=>changeQty(p.id,-(cart[p.id]??0))}>Remove</button></div></div><b class="cart-product-subtotal">{fmt(cartUnitPrice(p)*cart[p.id])}</b></article>
        {/each}
        <button class="cart-back-shop" onclick={()=>navigateStore('shop')}>＋ Add more products</button>
      </section>
      <aside class="cart checkout-card cart-summary-editorial"><h2>Order summary</h2>
        <section class="checkout-delivery" aria-label="Delivery address">
        <div class="delivery-heading"><h3>Delivery address</h3>{#if deliveryComplete && !editingDelivery}<button class="cart-continue" onclick={()=>editingDelivery=true}>Edit</button>{:else if deliveryComplete}<button class="cart-continue" onclick={()=>editingDelivery=false}>Done</button>{/if}</div>{#if deliveryComplete && !editingDelivery}<div class="saved-delivery-card"><strong>{deliveryName}</strong><p>{address}</p><p>{city}, {stateName} {pinCode}</p><p>Calling: {normalizeContact(deliveryCallingMobile)} · WhatsApp: {normalizeContact(effectiveWhatsAppMobile)||'Not requested'}</p></div>{:else}<div class="checkout-fields"><label>Full name<input bind:value={deliveryName} autocomplete="name" placeholder="Name of recipient"/></label><div class="location-fields"><label>Calling mobile *<input bind:value={deliveryCallingMobile} oninput={()=>checkoutAccepted=false} autocomplete="tel" inputmode="tel" placeholder="10-digit mobile"/></label><label class="same-whatsapp-choice"><input type="checkbox" bind:checked={sameWhatsAppMobile} onchange={()=>checkoutAccepted=false}/><span>My WhatsApp number is the same</span></label></div>{#if !sameWhatsAppMobile}<label>WhatsApp tracking (optional)<input bind:value={orderTrackingWhatsAppMobile} oninput={()=>checkoutAccepted=false} inputmode="tel" placeholder="Leave blank to skip WhatsApp"/></label>{/if}<label>Complete address<input bind:value={address} autocomplete="street-address" placeholder="House / flat, street, area, landmark"/></label><label>PIN code<input bind:value={pinCode} inputmode="numeric" maxlength="6" autocomplete="postal-code" placeholder="Enter 6-digit PIN code"/></label><div class="location-fields"><label>City<input bind:value={city} autocomplete="address-level2" maxlength="100" placeholder="Type your city"/></label><label>State<select bind:value={stateName} autocomplete="address-level1"><option value="">Select state / UT</option>{#each indianStates as state}<option value={state}>{state}</option>{/each}</select></label></div></div>{/if}
        </section>
        <section class="checkout-totals" aria-label="Order amounts">
        {#if selectedCombo}<p class="checkout-legal-note">Combo pricing applied: both selected products are charged at their Product Master minimum selling prices. Their previous-purchase prices are hidden while this combo remains active.</p>{/if}
        <div class="cart-total"><span>Subtotal · {cartQuantity} {cartQuantity===1?'item':'items'}</span><strong>{fmt(total)}</strong></div><div class="cart-line"><span>Delivery charge</span><b>{fmt(0)}</b></div><div class="cart-total payable"><span>Total payable</span><strong>{fmt(total)}</strong></div>
        </section>
        {#if auth?.currentUser?.uid}{#key auth.currentUser.uid}<CheckoutOrderServiceChoice uid={auth.currentUser.uid} registeredMobile={normalizeContact(mobile)} whatsappMobile={normalizeContact(effectiveWhatsAppMobile)} bind:accepted={checkoutAccepted} onSaved={()=>communicationRevision++}/>{/key}{/if}
        <div class="cart-secure-note"><span>✓</span><div><b>Secure checkout</b><small>Payments protected by Razorpay</small></div></div>
        <p class="checkout-legal-note">Review: <a href="?store=1&amp;policy=terms">Terms &amp; Conditions</a> · <a href="?store=1&amp;policy=shipping">Shipping Policy</a> · <a href="?store=1&amp;policy=returns">Returns &amp; Refund Policy</a> · <a href="?store=1&amp;policy=privacy">Privacy Policy</a>.</p>
        <small class="cart-fulfilment-note">Payment is collected now. WELLWITH staff will verify stock and accept your order before fulfilment.</small>
        <div class="checkout-action">{#if error}<p class="checkout-error" role="alert">{error}</p>{/if}<button class="cart-primary cart-pay-button" onclick={placeOrder} disabled={busy||cartItems.length===0||!checkoutAccepted}>{busy?'Preparing checkout…':'Pay '+fmt(total)} <span>→</span></button></div>
      </aside></div>
    {/if}
    {:else if view==='tickets'}
    <CustomerSupport initialTicketId={pushTicketId}/>
   {:else if view==='learn'}
    <KnowledgeCentre />
  {:else}
    <section class="profile-layout">
      <article class="profile-card">
        <div class="profile-card-heading"><div class="account-avatar">{customerName.slice(0,1).toUpperCase()}</div><div><span class="profile-kicker">WELLWITH CUSTOMER</span><h2>{customerName}</h2></div></div>
        <div class="profile-detail"><span>Full name</span><strong>{customerName}</strong></div>
        <div class="profile-detail"><span>Registered mobile number</span><strong>+91 {mobile}</strong></div>
      </article>
      <article class="profile-card address-profile-card">
        <div class="address-heading"><div><span class="profile-kicker">DELIVERY DETAILS</span><h2>Saved delivery address</h2></div><span class="address-icon">⌖</span></div>
        {#if address && pinCode && city && stateName}
          <div class="saved-address-content"><strong>{deliveryName || customerName}</strong><p>{address}</p><p>{city}, {stateName} – {pinCode}</p></div>
          <p class="profile-note">This address is automatically filled in at your next checkout. A new successful checkout will update your saved address.</p>
        {:else}
          <div class="address-empty"><strong>No saved delivery address yet</strong><p>Complete your first online checkout and we'll save your delivery address here for your next purchase.</p><button class="primary" onclick={()=>navigateStore('shop')}>Start shopping</button></div>
        {/if}
      </article>
      <button class="signout-button profile-signout" onclick={logout}>Sign out</button>
    </section>
  {/if}
  {/snippet}
  {#if customerName&&!mustChangePin&&auth?.currentUser?.uid}{#key auth.currentUser.uid}<CustomerCommunicationPreferences uid={auth.currentUser.uid} refreshRevision={communicationRevision} profile={view==='account'} onboarding={view==='home'&&step!=='create'&&step!=='register'&&registrationOnboardingUid!==auth.currentUser.uid} onFeedback={()=>navigateStore('tickets')} offer={newYearReady&&newYearOffer?{productName:newYearOffer.productName,imageUrl:products.find(p=>p.id===newYearOffer?.productId)?.imageUrl??'',endsAtMs:newYearOffer.endsAtMs,quantity:newYearQty,maxQuantity:newYearCap,reserved:newYearOffer.reserved}:null} offerPending={newYearDay&&newYearLoading} autoOffer={view==='home'&&!busy&&!recommendation&&!newYearSelected&&cartQuantity===0} offerPrompt={newYearPrompt} onApplyOffer={selectNewYear} onOfferNotice={(message)=>{notice=message;}}>{@render signedInContent()}</CustomerCommunicationPreferences>{/key}{:else}{@render signedInContent()}{/if}
 {/if}
 {#if customerName && !mustChangePin && cartQuantity>0 && ['home','shop','product','health'].includes(view)&&!(view==='product'&&newYearReady&&selectedProduct?.id===newYearOffer?.productId)}<button class="sticky-cart" onclick={()=>navigateStore('cart')}><span><b>{cartQuantity} {cartQuantity===1?'item':'items'}</b><small>View cart</small></span><strong>{fmt(total)}　→</strong></button>{/if}
 {#if customerName}<nav class="mobile-nav" aria-label="Mobile menu"><button class:active={view==='home'} onclick={()=>navigateStore('home')}>⌂<small>Home</small></button><button class:active={['shop','product','health'].includes(view)} onclick={()=>navigateStore('shop')}>▦<small>Shop</small></button><button class:active={view==='cart'} onclick={()=>navigateStore('cart')}>🛒<small>Cart {#if cartQuantity>0}<b>{cartQuantity}</b>{/if}</small></button><button class:active={view==='orders'} onclick={()=>navigateStore('orders')}>▤<small>Orders</small></button><button class:active={view==='account'} onclick={()=>navigateStore('account')}>◎<small>Account</small></button></nav>{/if}
 <footer class="store-footer">
  <div>WELLWITH · Mangaluru <a href="tel:+918618486377">Need help? Call us</a></div>
  <nav class="store-policy-links" aria-label="Customer policies">
   <a href="?store=1&amp;policy=privacy">Privacy Policy</a><a href="?store=1&amp;policy=shipping">Shipping &amp; Delivery</a><a href="?store=1&amp;policy=returns">Returns, Exchange &amp; Refund</a><a href="?store=1&amp;policy=terms">Terms &amp; Conditions</a>
  </nav>
 </footer>
</div>

<style>
 .new-year-regular-label{display:block;font-size:12px;color:#666;margin-top:9px}.offer-product-price,.offer-product-actions{display:flex;align-items:center;justify-content:space-between;gap:8px}.offer-product-price strong{font-size:23px}.offer-product-price strong small{display:inline;font-size:12px}.offer-total{text-align:right}.offer-total strong{font-size:17px}.offer-product-actions .primary{width:auto;flex:1}.offer-quantity{min-width:100px}.offer-link{border:0;background:none;color:#17634b;text-decoration:underline;font-size:12px;min-height:36px;padding:3px 4px;cursor:pointer}.offer-hint{color:#53645c;display:block;font-size:12px}.regular-offer-details{border:1px solid #e6eae2;border-radius:10px;padding:7px 9px;margin-top:6px}.regular-offer-details summary{cursor:pointer;font-size:12px;line-height:1.5}.regular-offer-details summary span{display:block;margin-left:15px;color:#535c4f}.regular-offer-details .compact-tiers{padding:3px 0;margin:0;border:0;gap:2px}.regular-offer-details .compact-tiers div{padding:3px 0}.offer-cart-strip{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:wrap;background:#f3f8eb;border:1px solid #b6c59c;border-radius:9px;padding:6px 9px;margin:5px 0;color:#26391b;font-size:12px}.offer-cart-strip small{display:block;font-size:11px;line-height:1.3}.offer-cart-strip .offer-link{white-space:nowrap}.promo-mode .product-detail-copy h1{font-size:21px;margin:4px 0}.promo-mode .product-detail-copy{gap:5px}@media(max-width:760px){.promo-mode .product-detail-image{height:120px;min-height:0;max-height:120px}.promo-mode .product-detail-image img{max-height:116px;object-fit:contain}.promo-mode .new-year-detail{padding:7px;margin:4px 0;gap:5px}.promo-mode .offer-product-price strong{font-size:21px}.promo-mode{padding-bottom:75px}}.new-year-detail{display:grid;gap:8px;padding:10px;margin:8px 0;border-radius:10px;border:1px solid #b6c59c;background:#f3f8eb;color:#26391b}.new-year-detail strong,.new-year-detail small,.new-year-verified small{display:block}.new-year-detail small,.new-year-verified small{font-size:11px;line-height:1.4}.new-year-detail button{min-height:44px;width:100%}.new-year-verified .primary{font-size:12px;min-height:44px;padding:4px 8px;white-space:nowrap}.new-year-teaser{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:2px 0;padding:0 6px;background:#f3f8eb;border-radius:8px;color:#26391b;font-size:12px}.new-year-teaser button{min-height:44px;padding:3px 7px;font-size:12px;white-space:nowrap}.new-year-banner{padding:14px;margin:10px 0;border:1px solid #b6c59c;border-radius:12px;background:#f3f8eb;color:#26391b}.new-year-banner p{margin:5px 0}.new-year-banner button{margin-top:6px}
 :global(*){box-sizing:border-box}
 :global(body){margin:0;background:#f6f5ef;color:#263426;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
 :global(button),:global(input),:global(textarea){font:inherit}
 .store-shell{max-width:1320px;margin:0 auto;padding:22px 32px 44px;min-height:100vh}
 header{display:flex;align-items:center;justify-content:space-between;padding:4px 0 20px;border-bottom:1px solid #e4e6dc}
 .brand{display:flex;align-items:center;gap:12px}.header-actions{display:flex;align-items:center;gap:8px}.header-signout{background:#f7eeeb;color:#984a3d;border:1px solid #efd9d3;border-radius:9px;padding:10px 14px;font-size:12px;font-weight:800}.header-signout:hover{background:#f2e2dc}.brand>span{display:grid;place-items:center;width:44px;height:44px;background:#344326;color:#fff;border-radius:14px;font-weight:850;font-size:17px;box-shadow:0 5px 14px #34432620}.brand strong,.brand small{display:block}.brand strong{font-size:15px;letter-spacing:1.3px}.brand small{font-size:11px;color:#858b7d;margin-top:3px}
 h1,h2,h3,p{margin-top:0}h1{font-size:clamp(30px,4.5vw,48px);letter-spacing:-1.8px;line-height:1.04;margin-bottom:10px}h2{font-size:20px;letter-spacing:-.4px;margin-bottom:8px}p{color:#6e7768;line-height:1.55}
 .eyebrow{font-size:10px;letter-spacing:2px;color:#95834a;font-weight:850;margin-bottom:9px}
 button{cursor:pointer;border:0}.primary{background:#344326;color:#fff;border-radius:10px;padding:13px 18px;font-weight:750;width:100%;transition:background .15s,transform .15s}.primary:hover:not(:disabled){background:#26351c;transform:translateY(-1px)}.primary:disabled{opacity:.55;cursor:not-allowed}.quiet{background:transparent;color:#344326;font-weight:750;padding:10px 12px;border-radius:9px}.quiet:hover{background:#eef0e8}
 .text-button{display:block;background:transparent;color:#526346;text-decoration:underline;margin:14px auto 0;font-size:12px}
 .login-card{max-width:440px;margin:8vh auto;background:#fff;border:1px solid #e7e8df;border-radius:20px;padding:34px;box-shadow:0 18px 50px #2634260d}
 label{display:block;font-size:12px;font-weight:750;color:#4a5546;margin:15px 0}
 input,textarea,select{display:block;width:100%;margin-top:7px;border:1px solid #dfe2d8;border-radius:10px;padding:13px 14px;font:inherit;background:#fff;color:#263426;transition:border-color .15s,box-shadow .15s}
 input:focus,textarea:focus,select:focus{outline:0;border-color:#879775;box-shadow:0 0 0 3px #87977520}
 .login-card small,.cart small{display:block;color:#858b7d;font-size:11px;line-height:1.55;margin-top:14px}
 .install-panel{margin-top:18px;padding-top:16px;border-top:1px solid #edf0e8}.install-app-button{width:100%;border:1px solid #dce4d5;background:#f0f4eb;color:#344326;border-radius:10px;padding:13px 16px;font-size:13px;font-weight:800}.install-app-button:hover{background:#e6eddf}.install-help{margin:12px 0 0;padding:12px;background:#f7f8f3;border-radius:9px;font-size:12px;line-height:1.7;color:#596450}
 .alert{padding:13px 16px;border-radius:11px;margin:14px 0;font-size:13px}.error{background:#fff0ed;color:#9b302b;border:1px solid #f5d7d0}.success{background:#edf5e9;color:#385a32;border:1px solid #dce9d4}
 .main-nav{display:flex;align-items:center;gap:7px;padding:16px 0;border-bottom:1px solid #e7e8df}
 .main-nav button{background:transparent;color:#687263;padding:10px 15px;border-radius:9px;font-size:13px;font-weight:700}
 .main-nav button.active{background:#344326;color:#fff}.main-nav button span{font-size:10px;margin-left:4px;opacity:.75}
 .home-hero{display:flex;align-items:center;justify-content:space-between;gap:24px;overflow:hidden;margin:24px 0;padding:42px;border-radius:22px;background:linear-gradient(120deg,#e8eddf,#f3f0e4);border:1px solid #e0e4d7}
 .home-hero>div:first-child{max-width:560px}.home-hero h1{font-size:clamp(32px,5vw,52px);max-width:520px;margin:0 0 12px}.home-hero p:not(.eyebrow){font-size:15px;max-width:440px}.hero-mark{font-size:190px;font-weight:900;color:#34432613;line-height:1}.shop-now{width:auto;min-width:170px;margin-top:12px}.shop-now span{margin-left:22px}
 .home-section{margin:30px 0}.section-title,.page-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:24px 0 16px}.section-title h2{font-size:22px;margin:0 0 4px}.section-title p,.page-heading p{font-size:13px;margin:0}.text-link{background:transparent;color:#344326;font-weight:750}.home-products{grid-template-columns:repeat(4,minmax(0,1fr))}
 .add-button,.soft-button{background:#edf0e7;color:#344326;border-radius:9px;padding:10px 12px;font-size:12px;font-weight:750;margin-top:12px}.page-heading h1{font-size:30px;margin:0 0 5px;letter-spacing:-1px}
 .empty-state{background:#fff;border:1px solid #e7e8df;border-radius:16px;padding:42px 20px;text-align:center;margin:18px 0}.empty-state>div{font-size:34px}.empty-state h2{margin:10px 0 5px}.empty-state p{font-size:13px}.empty-state .primary{max-width:220px;margin-top:10px}
 .orders-list{display:grid;gap:12px}.customer-order{background:#fff;border:1px solid #e7e8df;border-radius:14px;padding:18px}.order-top{display:flex;justify-content:space-between;gap:12px;align-items:center}.order-top strong,.order-top small{display:block}.order-top small{font-size:11px;color:#858b7d;margin-top:5px}.order-status{display:inline-block;margin:12px 0 4px;padding:6px 10px;border-radius:20px;background:#edf4e9;color:#385a32;font-size:11px;font-weight:750}.order-items{border-top:1px solid #eef0e9;margin-top:10px;padding-top:7px}.order-items>div{display:flex;justify-content:space-between;gap:10px;padding:6px 0;font-size:12px}
 .order-timeline{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px;margin:15px 0 10px}
 .timeline-step{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;color:#9aa191;min-width:0}
 .timeline-dot{display:grid;place-items:center;width:20px;height:20px;border-radius:50%;border:2px solid #dfe3d9;background:#fff;font-size:12px;font-weight:900;line-height:1}
 .timeline-step.completed{color:#526346}.timeline-step.completed .timeline-dot{background:#344326;border-color:#344326;color:#fff}
 .timeline-step.current .timeline-dot{box-shadow:0 0 0 4px #e8eee2}
 .timeline-step small{font-size:9px;line-height:1.25;overflow-wrap:anywhere}
 .order-status-rejected{background:#fff0ed;color:#9b302b}
 .order-note{font-size:12px;margin:8px 0}
 .reorder-button{margin-top:12px}
 @media(max-width:480px){.order-timeline{gap:2px}.timeline-step small{font-size:8px}.timeline-dot{width:18px;height:18px}}

 .checkout-layout{display:grid;grid-template-columns:minmax(0,1fr) 370px;gap:18px;align-items:start}.cart-items{display:grid;gap:10px}.cart-product{display:flex;align-items:center;gap:14px;background:#fff;border:1px solid #e7e8df;border-radius:13px;padding:13px}.cart-product img,.cart-product .product-placeholder{width:88px;height:88px;object-fit:contain;border-radius:9px}.cart-product-info{flex:1;min-width:0}.cart-product-info strong,.cart-product-info small{display:block}.cart-product-info small{font-size:11px;color:#858b7d;margin-top:4px}.cart-product .shop-toolbar{position:sticky;top:0;z-index:8;background:#f6f5ef;padding:12px 0 10px;margin:8px 0 14px}
 .shop-toolbar-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}
 .shop-toolbar-top h1{font-size:26px;margin:0 0 3px;letter-spacing:-.8px}.shop-toolbar-top p{font-size:12px;margin:0}
 .shop-toolbar-top select{width:auto;min-width:140px;margin:0;padding:9px 30px 9px 10px;font-size:12px}
 .shop-search{margin:0 0 10px!important;background:#fff}
 .category-chips{display:flex;gap:7px;overflow-x:auto;padding:2px 0 7px;scrollbar-width:none}
 .category-chips::-webkit-scrollbar{display:none}.category-chips button{flex:0 0 auto;background:#fff;border:1px solid #e1e5da;color:#596450;border-radius:999px;padding:8px 13px;font-size:11px;font-weight:750;white-space:nowrap}
 .category-chips button.active{background:#344326;color:#fff;border-color:#344326}
 .compact-product{padding:10px;border-radius:13px}.compact-product img,.compact-product .product-placeholder{height:118px;border-radius:9px}
 .compact-product>small{font-size:9px;margin-top:9px}.compact-product h3{font-size:13px;line-height:1.25;min-height:34px;margin:4px 0 7px}
 .compact-product>strong{font-size:15px;margin-top:auto}.compact-product>strong small{font-size:9px}
 .quick-add{width:100%;margin-top:10px;padding:9px 10px;border-radius:9px;background:#edf0e7;color:#344326;font-size:12px;font-weight:800}
 .compact-quantity{justify-content:center;gap:16px;margin-top:9px;padding-top:8px}.compact-quantity button{width:31px;height:31px}
 .sticky-cart{position:fixed;z-index:45;left:16px;right:16px;bottom:calc(78px + env(safe-area-inset-bottom));display:flex;align-items:center;justify-content:space-between;padding:13px 17px;background:#344326;color:#fff;border-radius:13px;box-shadow:0 8px 26px #26342630;text-align:left}
 .sticky-cart span,.sticky-cart small{display:block}.sticky-cart small{font-size:10px;color:#e0e7d8;margin-top:2px}.sticky-cart strong{font-size:14px}
 .shop-empty{padding:32px 18px;text-align:center;background:#fff;border:1px solid #e7e8df;border-radius:14px}.shop-empty strong,.shop-empty span{display:block}.shop-empty span{font-size:12px;color:#778071;margin:7px 0 12px}.shop-empty button{background:#edf0e7;color:#344326;padding:8px 12px;border-radius:8px;font-weight:700}
 .quantity{border:0;padding:0;margin-top:8px}.checkout-card{position:static}.payable{border-top:1px solid #e9ebe3}.account-card{max-width:520px;background:#fff;border:1px solid #e7e8df;border-radius:16px;padding:24px}.account-avatar{width:52px;height:52px;border-radius:50%;background:#344326;color:#fff;display:grid;place-items:center;font-size:22px;font-weight:800}.account-card h2{margin:12px 0 4px}.account-card p{font-size:13px}.saved-address{margin-top:20px;padding:14px;border-radius:10px;background:#f7f8f4;font-size:12px}.saved-address p{margin:7px 0 0;white-space:pre-wrap}.signout-button{display:block;width:100%;margin-top:12px;padding:12px;border-radius:9px;background:#f7eeeb;color:#984a3d;font-weight:750}
 .profile-layout{display:grid;grid-template-columns:1fr;gap:16px;max-width:860px;margin:22px 0 36px}
 .profile-card{background:#fff;border:1px solid #e4e8de;border-radius:18px;padding:24px;min-width:0;box-shadow:0 5px 18px rgba(38,52,38,.035)}
 .profile-card-heading,.address-heading{display:flex;align-items:center;gap:14px;margin-bottom:22px}
 .profile-card-heading h2,.address-heading h2{font-size:21px;line-height:1.25;margin:5px 0 0;color:#263426}
 .profile-kicker{display:block;font-size:10px;letter-spacing:1.5px;color:#92824e;font-weight:850}
 .profile-detail{display:flex;flex-direction:column;gap:6px;padding:15px 0;border-top:1px solid #eef0e9}
 .profile-detail span{display:block;font-size:12px;color:#7c8575;font-weight:600}
 .profile-detail strong{display:block;font-size:16px;line-height:1.4;color:#263426;overflow-wrap:anywhere}
 .address-heading{justify-content:space-between}
 .address-icon{width:42px;height:42px;flex:0 0 42px;display:grid;place-items:center;border-radius:12px;background:#eef1e8;color:#344326;font-size:25px}
 .saved-address-content{padding:17px;background:#f7f8f4;border:1px solid #edf0e8;border-radius:12px}
 .saved-address-content strong{display:block;font-size:15px;color:#263426;margin-bottom:8px}
 .saved-address-content p{margin:4px 0;font-size:14px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
 .profile-note{font-size:12px;line-height:1.55;margin:14px 0 0}
 .address-empty{padding:20px;background:#f7f8f4;border:1px dashed #dfe5d8;border-radius:12px}
 .address-empty>strong{display:block;font-size:15px;color:#263426;line-height:1.4}
 .address-empty p{font-size:13px;line-height:1.6;margin:8px 0 16px}
 .address-empty .primary{max-width:220px}
 .profile-signout{display:block;width:100%;max-width:280px;margin:0;padding:14px;border-radius:11px;background:#f7eeeb;color:#984a3d;font-weight:750}
 @media(max-width:600px){.profile-layout{gap:13px;margin:18px 0 30px}.profile-card{padding:19px;border-radius:15px}.profile-card-heading h2,.address-heading h2{font-size:19px}.profile-detail strong{font-size:15px}.profile-signout{max-width:none}}
 .mobile-nav{display:none}
 .shop-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:24px 0 22px}
 .shop-heading h1{font-size:clamp(26px,3vw,34px);margin:0 0 5px;letter-spacing:-1px}
 .shop-heading p{font-size:14px;margin:0}
 .shop-heading>span{font-size:13px;color:#687263;font-weight:650;background:#fff;border:1px solid #e7e8df;padding:9px 12px;border-radius:999px;white-space:nowrap}
 .history{background:#fff;border:1px solid #e7e8df;border-radius:15px;padding:20px;margin-bottom:28px}.history-list article{padding:13px 0;border-top:1px solid #f0f1eb}.history-summary{display:flex;justify-content:space-between;align-items:center;gap:12px}.history-list small{display:block;color:#858b7d;font-size:11px;margin-top:5px}.history-actions{display:flex;align-items:center;gap:14px}.view-invoice{background:#eef1e8;color:#344326;border-radius:8px;padding:9px 12px;font-size:12px;font-weight:750;white-space:nowrap}.history-meta{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:9px 0}.history-meta small{color:#788071;font-size:11px}.channel-badge{display:inline-flex;border-radius:999px;background:#edf2e8;color:#344326;padding:5px 10px;font-size:11px;font-weight:800}.invoice-toggle{margin-top:12px}.invoice-details{margin-top:12px;padding:13px;background:#f8f8f3;border-radius:9px}.invoice-details>strong{display:block;font-size:12px;margin-bottom:8px}.invoice-item,.invoice-total{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid #e9eae2;font-size:12px}.invoice-item small{display:block;color:#788071;font-size:11px;margin-top:4px}.invoice-total{margin-top:5px;font-weight:850}
 .catalog-layout{display:grid;grid-template-columns:minmax(0,1fr) 350px;gap:22px;align-items:start}.catalog{min-width:0}.section-head{display:flex;justify-content:space-between;align-items:end;gap:16px;margin-bottom:16px}.section-head h2{font-size:22px;margin:0 0 4px}.section-head p{font-size:12px;margin:0}.section-head input{max-width:270px;margin:0;background:#fff}
 .product-visual-link{display:block;width:100%;padding:0;border:0;background:transparent;text-align:inherit;cursor:pointer}
 .product-visual-link img{display:block;width:100%;height:155px;object-fit:contain;background:#f7f7f1;border-radius:10px}
 .product-title-link{display:block;padding:0;margin:5px 0 6px;border:0;background:transparent;color:#263426;text-align:left;font:inherit;font-size:15px;font-weight:800;line-height:1.3;cursor:pointer}
 .product-detail-page{max-width:760px;margin:18px auto 36px}
 .product-back{border:0;background:transparent;color:#526346;font-weight:800;padding:10px 0 16px;font-size:14px}
 .product-detail-image{width:100%;aspect-ratio:1/1;max-height:520px;display:grid;place-items:center;overflow:hidden;background:#f7f7f1;border:1px solid #e7e8df;border-radius:20px}
 .product-detail-image img{width:100%;height:100%;object-fit:contain}
 .product-detail-image .product-placeholder{height:100%;background:transparent}
 .product-detail-copy{padding:22px 4px}
 .product-detail-category{color:#8b7b43;font-size:11px;font-weight:850;letter-spacing:1.5px;text-transform:uppercase}
 .product-detail-copy h1{font-size:clamp(25px,5vw,34px);line-height:1.18;letter-spacing:-.8px;margin:9px 0 12px;color:#263426}
 .product-detail-description{font-size:15px;line-height:1.75;color:#687263;white-space:pre-line;margin:0 0 22px}
 .product-detail-price{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 14px;padding:16px 0;border-top:1px solid #e7e8df;border-bottom:1px solid #e7e8df}
 .product-detail-price del{color:#8a8f83;font-size:13px}.product-detail-price strong{font-size:25px;color:#263d2b}.product-detail-price strong small{font-size:12px;color:#7c8577}.product-detail-price span{font-size:12px;color:#788071}
 .product-detail-actions{display:flex;align-items:center;gap:16px;margin-top:18px}.product-detail-actions>.primary{flex:1;min-height:52px}
 .product-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.product-card{background:#fff;border:1px solid #e7e8df;border-radius:15px;padding:13px;min-width:0;display:flex;flex-direction:column;transition:box-shadow .18s,border-color .18s,transform .18s}.product-card:hover{border-color:#cbd3c1;box-shadow:0 10px 28px #2634260c;transform:translateY(-2px)}
 .product-card img,.product-placeholder{width:100%;height:155px;object-fit:contain;background:#f7f7f1;border-radius:10px}.product-placeholder{display:grid;place-items:center;font-size:38px;color:#aab29c;font-weight:900}
 .product-card>small{display:block;color:#8b7b43;font-size:10px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;margin-top:12px}.product-card h3{font-size:15px;line-height:1.3;margin:5px 0 6px;min-height:38px}.product-card p{font-size:11px;line-height:1.45;min-height:34px;margin:0 0 12px}.product-card>strong{font-size:16px;margin-top:auto}.product-card>strong small{font-size:10px;color:#7c8577}
 .product-price-row{display:flex;align-items:baseline;justify-content:space-between;gap:6px;margin-top:auto}.product-price-row del{color:#8a8f83;font-size:11px}.product-price-row>strong{font-size:15px;color:#263d2b}.product-price-row>strong span{display:block;font-size:10px;color:#6d7868;font-weight:650}.product-price-row>strong small{font-size:10px;color:#7c8577}
 .quantity{display:flex;align-items:center;gap:11px;margin-top:12px;padding-top:11px;border-top:1px solid #f0f1eb}.quantity button{width:32px;height:32px;border-radius:9px;background:#edf0e7;color:#344326;font-size:20px;line-height:1}.quantity button:hover{background:#dfe6d6}.quantity b{min-width:16px;text-align:center;font-size:13px}
 .cart{position:sticky;top:16px;background:#fff;border:1px solid #dfe4d8;border-radius:16px;padding:20px;box-shadow:0 12px 30px #2634260a}.cart h2{font-size:19px;margin-bottom:4px}.cart-line{display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:10px 0;border-bottom:1px solid #f0f1eb}.cart-total{display:flex;justify-content:space-between;align-items:center;padding:14px 0;font-size:13px}.cart-total strong{font-size:20px}.cart textarea{resize:vertical;min-height:96px}.cart label{margin:10px 0 14px}.cart small{margin-top:11px}.cart .primary{margin-top:2px}
 footer{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;border-top:1px solid #e4e6dc;margin-top:38px;padding-top:18px;color:#67715e;font-size:12px}
 .store-footer>div{display:flex;gap:8px;flex-wrap:wrap}.store-policy-links,.login-policy-links{display:flex;gap:9px 16px;flex-wrap:wrap}
 .store-policy-links a,.login-policy-links a{color:#526346;font-size:11px;font-weight:700;text-decoration:underline;text-underline-offset:3px}
 .login-policy-links{justify-content:center;margin-top:18px;padding-top:15px;border-top:1px solid #edf0e8}
 .login-policy-links a{font-size:10px}
 .checkout-legal-note{font-size:11px;line-height:1.6;margin:14px 0;color:#788071}
 .checkout-legal-note a{color:#344326;font-weight:750;text-decoration:underline;text-underline-offset:2px}
 @media(max-width:480px){.store-footer>div{display:block}.store-policy-links{gap:8px 12px}}
 @media(max-width:1050px){.catalog-layout{grid-template-columns:minmax(0,1fr) 320px}.product-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.home-products{grid-template-columns:repeat(2,minmax(0,1fr))}.checkout-layout{grid-template-columns:minmax(0,1fr) 340px}}
 @media(max-width:760px){.store-shell{padding:14px 16px calc(84px + env(safe-area-inset-bottom))}.main-nav{display:none}.catalog-layout,.checkout-layout{grid-template-columns:1fr}.cart{position:static;order:initial}.product-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.home-products{grid-template-columns:repeat(2,minmax(0,1fr))}.section-head{align-items:flex-start;flex-direction:column}.section-head input{max-width:none}.home-hero{padding:28px 22px}.hero-mark{font-size:100px}.mobile-nav{position:fixed;z-index:50;left:0;right:0;bottom:0;box-sizing:border-box;height:calc(68px + env(safe-area-inset-bottom));display:flex;align-items:center;justify-content:space-around;gap:3px;padding:6px 6px env(safe-area-inset-bottom);background:#fff;border-top:1px solid #e4e6dc;box-shadow:0 -8px 24px #26342612}.mobile-nav button{flex:1;min-width:0;height:54px;background:transparent;color:#70796b;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:19px;padding:4px 2px;border-radius:10px}.mobile-nav button.active{color:#344326;background:#f0f2eb}.mobile-nav small{font-size:10px;font-weight:700;line-height:1.2}.page-heading{align-items:flex-start}.cart-product{gap:9px}.cart-product img,.cart-product .product-placeholder{width:68px;height:68px}}
 @media(max-width:480px){
  .shop-toolbar{margin:0 0 10px;padding:8px 0 7px}.shop-toolbar-top h1{font-size:23px}.shop-toolbar-top select{min-width:126px;max-width:145px;font-size:11px}.shop-search{padding:11px 13px;font-size:14px}.category-chips button{padding:7px 11px;font-size:10px}.compact-product{padding:8px}.compact-product img,.compact-product .product-placeholder{height:100px}.compact-product h3{font-size:12px;min-height:32px}.compact-product>strong{font-size:14px}.quick-add{padding:8px}.sticky-cart{left:12px;right:12px;bottom:calc(76px + env(safe-area-inset-bottom))}

  :global(html),:global(body){width:100%;max-width:100%;overflow-x:hidden}
  .store-shell{width:100%;max-width:100%;min-width:0;overflow-x:clip;padding:12px 16px calc(84px + env(safe-area-inset-bottom))}
  header{width:100%;min-width:0;flex-wrap:wrap;gap:12px;padding-bottom:16px}
  .brand{flex:1 1 145px;min-width:0;gap:9px}
  .brand>span{width:42px;height:42px;flex:0 0 42px}
  .brand strong{font-size:14px;letter-spacing:1px}
  .header-actions{flex:0 1 auto;min-width:0;gap:4px}
  .header-actions .quiet{padding:8px 6px;font-size:13px;max-width:92px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .header-signout{padding:9px 10px;font-size:11px;white-space:nowrap}
  .home-hero{display:block;width:100%;max-width:100%;min-width:0;margin:16px 0;padding:clamp(20px,6vw,28px);border-radius:20px}
  .home-hero>div:first-child{width:100%;max-width:100%;min-width:0}
  .home-hero h1{width:100%;max-width:100%;font-size:clamp(29px,8vw,38px);letter-spacing:-1.2px;line-height:1.08;overflow-wrap:anywhere}
  .home-hero p:not(.eyebrow){width:100%;max-width:100%;font-size:14px;overflow-wrap:anywhere}
  .shop-now{width:100%;max-width:100%;min-height:54px}
  .hero-mark{display:none}
  .product-detail-page{margin:8px 0 28px}.product-detail-image{border-radius:15px;max-height:420px}.product-detail-copy{padding:18px 2px}.product-detail-description{font-size:14px}.product-detail-actions{align-items:stretch;flex-direction:column}.product-detail-actions .quantity{justify-content:center}
  .product-grid{gap:9px}.product-card{padding:9px;border-radius:12px}.product-card img,.product-placeholder{height:108px}.product-card h3{font-size:13px;min-height:34px}.product-card p{font-size:10px;min-height:42px}
  .home-hero .eyebrow{font-size:9px;letter-spacing:1.7px}
  .section-title h2{font-size:19px}.page-heading h1{font-size:25px}.login-card{margin:6vh auto;padding:24px 20px}.customer-order{padding:14px}.order-top{align-items:flex-start}.account-card{padding:18px}footer{display:block}
 }

 .recommendation-overlay{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:18px;background:rgba(24,34,23,.58);backdrop-filter:blur(4px)}
 .recommendation-modal{position:relative;width:min(100%,430px);max-height:min(90vh,680px);overflow:auto;background:#fff;border:1px solid #e4e8dc;border-radius:20px;padding:28px;box-shadow:0 24px 80px rgba(0,0,0,.24);animation:recommendation-enter .18s ease-out}
 .recommendation-close{position:absolute;right:13px;top:12px;width:34px;height:34px;border-radius:50%;background:#f1f3ed;color:#4a5744;font-size:23px;line-height:1}
 .recommendation-kicker{display:block;margin:2px 38px 9px 0;color:#9a8548;font-size:10px;font-weight:900;letter-spacing:1.7px}
 .recommendation-modal h2{font-size:25px;line-height:1.15;letter-spacing:-.7px;margin:0 32px 8px 0;color:#263426}
 .recommendation-modal>p{font-size:13px;margin:0 0 17px;color:#6e7768}
 .recommendation-product{display:flex;align-items:center;gap:15px;padding:13px;background:#f7f8f3;border:1px solid #e9ecdf;border-radius:13px;margin:15px 0 17px}
 .recommendation-product img,.recommendation-placeholder{width:92px;height:104px;object-fit:contain;border-radius:9px;background:#fff;flex:0 0 auto}
 .recommendation-placeholder{display:grid;place-items:center;color:#344326;font-size:27px;font-weight:900}
 .recommendation-product strong,.recommendation-product span{display:block}
 .recommendation-product strong{font-size:15px;line-height:1.35;color:#263426}
 .recommendation-product span{font-size:13px;font-weight:800;color:#344326;margin-top:8px}
 .recommendation-add{width:100%;padding:14px 16px;border-radius:10px;background:#344326;color:#fff;font-weight:850;font-size:14px}
 .recommendation-decline{display:block;width:100%;padding:12px 10px;margin-top:5px;background:transparent;color:#687263;font-size:12px;font-weight:700}
 @keyframes recommendation-enter{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
 @media(max-width:480px){.recommendation-modal{padding:23px 19px;border-radius:17px}.recommendation-modal h2{font-size:23px}.recommendation-product img,.recommendation-placeholder{width:82px;height:94px}}

 /* Premium WELLWITH cart */
 .cart-intro{display:flex;align-items:end;justify-content:space-between;gap:18px;margin:30px 0 28px;padding:0 0 24px;border-bottom:1px solid #dfe4d8}
 .cart-eyebrow{display:block;color:#9a8548;font-size:10px;font-weight:900;letter-spacing:2px}
 .cart-intro h1{margin:8px 0 7px;color:#1f3024;font-family:Georgia,serif;font-size:clamp(38px,6vw,54px);font-weight:500;letter-spacing:-1.8px;line-height:1}
 .cart-intro h1 span{color:#b69b59}.cart-intro p{margin:0;color:#737d70;font-size:14px}
 .cart-continue,.cart-back-shop{background:transparent;color:#43553d;font-size:12px;font-weight:800;padding:10px 0}
 .cart-empty-editorial{min-height:420px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:42px 24px;margin:10px 0 34px;background:linear-gradient(145deg,#f0f2e9 0%,#faf9f4 58%,#ecefe5 100%);border:1px solid #e1e5d9;border-radius:22px;overflow:hidden}
 .empty-orbit{position:relative;width:116px;height:116px;display:grid;place-items:center;margin-bottom:24px;border:1px solid #cbd4c2;border-radius:50%;background:#f8f8f1;box-shadow:0 0 0 12px #ffffff55,0 0 0 24px #ffffff30}
 .empty-orbit span{width:62px;height:62px;display:grid;place-items:center;border-radius:20px;background:#344326;color:#fff;font-family:Georgia,serif;font-size:34px;box-shadow:0 9px 20px #26342630}
 .empty-orbit i{position:absolute;right:1px;top:7px;color:#b59a59;font-size:25px;font-style:normal}
 .cart-empty-editorial h2{max-width:460px;margin:12px 0 8px;color:#263426;font-family:Georgia,serif;font-size:clamp(25px,4vw,34px);font-weight:500;letter-spacing:-.7px}
 .cart-empty-editorial>p{max-width:390px;margin:0 0 23px;color:#737d70;font-size:14px;line-height:1.65}
 .cart-primary{display:flex;align-items:center;justify-content:center;gap:20px;min-height:54px;padding:0 24px;border-radius:7px;background:#344326;color:#fff;font-size:13px;font-weight:850;box-shadow:0 8px 18px #2634261c}
 .cart-primary span{font-size:18px;font-weight:500}.cart-empty-editorial>small{margin-top:17px;color:#8b9384;font-size:10px;letter-spacing:.4px}
 .cart-count-line{display:flex;justify-content:space-between;gap:12px;margin:0 0 13px;color:#798273;font-size:11px}.cart-count-line b{color:#344326}
 .cart-editorial-layout{grid-template-columns:minmax(0,1fr) 370px;gap:26px}
 .cart-editorial-items{gap:0;min-width:0}.cart-section-heading{display:flex;justify-content:space-between;align-items:end;gap:12px;padding:4px 0 13px;border-bottom:1px solid #dfe4d8}
 .cart-section-heading h2{margin:5px 0 0;color:#263426;font-family:Georgia,serif;font-size:25px;font-weight:500}.cart-section-heading>span{color:#899183;font-size:11px}
 .cart-product-editorial{align-items:stretch;gap:15px;padding:18px 0;background:transparent;border:0;border-bottom:1px solid #e6e9e0;border-radius:0}
 .cart-product-art{width:112px;height:124px;flex:0 0 112px;display:grid;place-items:center;overflow:hidden;background:#f1f2eb;border-radius:5px}
 .cart-product-art img{width:100%;height:100%;object-fit:contain;border-radius:0;background:transparent}
 .cart-product-art .product-placeholder{width:100%;height:100%;display:grid;place-items:center;background:transparent}
 .cart-product-editorial .cart-product-info{display:flex;flex-direction:column;align-items:flex-start;padding:3px 0;min-width:0}
 .cart-product-category{color:#9a8548;font-size:9px;font-weight:850;letter-spacing:1.2px;text-transform:uppercase}
 .cart-product-editorial .cart-product-info strong{margin-top:6px;color:#29382b;font-family:Georgia,serif;font-size:17px;font-weight:500;line-height:1.25}
 .cart-product-editorial .cart-product-info>small{margin-top:6px;color:#737d70;font-size:11px}
 .cart-product-controls{display:flex;align-items:center;gap:14px;margin-top:auto;padding-top:12px}
 .cart-quantity{gap:0!important;margin:0!important;padding:0!important;border:1px solid #dce2d6!important;border-radius:4px;overflow:hidden}
 .cart-quantity button{width:30px;height:29px;border-radius:0;background:#f2f4ed;font-size:16px}.cart-quantity b{min-width:28px;font-size:11px}
 .cart-remove{padding:6px 0;background:transparent;color:#8a8f83;font-size:10px;text-decoration:underline;text-underline-offset:3px}
 .cart-product-subtotal{align-self:flex-start;margin-left:auto;padding-top:4px;color:#263426;font-size:13px;white-space:nowrap}
 .cart-back-shop{align-self:flex-start;margin-top:10px}
 .cart-summary-editorial{position:sticky;top:16px;padding:22px;border:1px solid #dfe4d8;border-radius:9px;background:#fbfbf7;box-shadow:none}
 .cart-summary-editorial>h2{margin:7px 0 14px;color:#263426;font-family:Georgia,serif;font-size:25px;font-weight:500}
 .cart-summary-editorial .cart-total{padding:12px 0;font-size:12px}.cart-summary-editorial .cart-total strong{font-size:17px}
 .cart-summary-editorial .payable{margin-top:3px;padding:17px 0;border-top:1px solid #dfe4d8}.cart-summary-editorial .payable strong{font-size:23px;color:#344326}
 .cart-secure-note{display:flex;align-items:center;gap:10px;margin:8px 0 18px;padding:12px;background:#eef2e9;border-radius:5px;color:#344326}
 .cart-secure-note>span{width:25px;height:25px;display:grid;place-items:center;border-radius:50%;background:#dce7d6;font-size:13px;font-weight:900}
 .cart-secure-note b,.cart-secure-note small{display:block}.cart-secure-note b{font-size:11px}.cart-secure-note small{margin-top:2px;color:#788372;font-size:9px}
 .cart-summary-editorial .checkout-fields{padding-top:4px}.cart-summary-editorial .cart-pay-button{width:100%;margin-top:12px}
 .cart-summary-editorial .cart-fulfilment-note{display:block;margin-top:12px;color:#7b8477;font-size:10px;line-height:1.55}
 @media(max-width:760px){.cart-intro{align-items:flex-start;flex-direction:column;margin:22px 0 20px;padding-bottom:19px;gap:13px}.cart-intro h1{font-size:43px}.cart-intro p{font-size:12px}.cart-empty-editorial{min-height:390px;padding:36px 22px;border-radius:16px}.cart-editorial-layout{grid-template-columns:minmax(0,1fr);gap:24px}.cart-summary-editorial{position:static;order:initial;padding:19px;border-radius:8px}.cart-product-editorial{gap:11px;padding:14px 0}.cart-product-art{width:92px;height:108px;flex-basis:92px}.cart-product-editorial .cart-product-info strong{font-size:15px}.cart-product-subtotal{font-size:12px}.cart-section-heading h2{font-size:22px}.cart-summary-editorial .cart-pay-button{min-height:56px}}
 @media(max-width:390px){.cart-product-art{width:78px;height:96px;flex-basis:78px}.cart-product-editorial{gap:9px}.cart-product-editorial .cart-product-info strong{font-size:14px}.cart-product-subtotal{font-size:11px}.cart-product-controls{gap:9px}}


 /* Premium customer home */
 .home-kicker{display:block;color:#a9985e;font-size:10px;font-weight:900;letter-spacing:2.3px}
 .home-section{margin:0 0 48px}.home-section-heading{display:flex;align-items:end;justify-content:space-between;gap:18px;margin-bottom:18px}
 .home-section-heading h2{margin:8px 0 5px;color:#253528;font-family:Georgia,serif;font-size:30px;font-weight:500;letter-spacing:-.7px}
 .home-section-heading p{margin:0;color:#7b8375;font-size:12px}
 .home-text-link{display:inline-flex;align-items:center;gap:12px;padding:10px 0;background:transparent;color:#344326;font-size:12px;font-weight:850;white-space:nowrap}
 .home-text-link span{font-size:17px}
 .home-product-rail{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(240px,1fr);grid-template-rows:1fr;gap:14px;overflow-x:auto;padding:2px 2px 12px;scroll-snap-type:x mandatory}
 .home-product-card{display:grid;grid-template-columns:116px minmax(0,1fr);gap:15px;min-width:0;padding:12px;background:#fff;border:1px solid #e5e8df;border-radius:12px;scroll-snap-align:start}
 .home-product-image{width:116px;height:144px;display:grid;place-items:center;overflow:hidden;padding:0;border-radius:7px;background:#f5f6f0}
 .home-product-image img{width:100%;height:100%;object-fit:contain}
 .home-product-placeholder{color:#aab29c;font-family:Georgia,serif;font-size:46px}
 .home-product-details{display:flex;min-width:0;flex-direction:column;align-items:flex-start;padding:4px 0}
 .home-product-details>small{color:#95834a;font-size:9px;font-weight:850;letter-spacing:1px;text-transform:uppercase}
 .home-product-name{margin:7px 0 9px;padding:0;background:transparent;color:#28382a;text-align:left;font-family:Georgia,serif;font-size:16px;font-weight:600;line-height:1.25}
 .home-product-price{display:flex;align-items:baseline;flex-wrap:wrap;gap:5px;margin-top:auto;color:#344326}
 .home-product-price del{color:#92998b;font-size:10px}.home-product-price strong{font-size:15px}.home-product-price>span{color:#838a7e;font-size:10px}
 .home-add-button{width:100%;margin-top:12px;padding:10px 8px;border-radius:5px;background:#344326;color:#fff;font-size:10px;font-weight:850}
 .home-category-section{margin:0 0 36px;padding:30px;background:#eeefe5;border:1px solid #e1e5d9;border-radius:14px}
 .home-category-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:20px}
 .home-category-list button{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;padding:15px;background:#fafaf6;border:1px solid #e2e6dc;border-radius:6px;color:#344326;text-align:left;font-size:11px;font-weight:800}
 .home-category-list button span{color:#9a8548;font-size:15px}
 .home-all-products{display:flex;align-items:center;gap:12px;margin:18px 0 0;padding:0;background:transparent;color:#344326;font-size:11px;font-weight:900}
 @media(max-width:760px){
  .home-section{margin-bottom:34px}.home-section-heading{align-items:flex-start;gap:8px}
  .home-section-heading h2{font-size:25px}.home-section-heading p{font-size:11px}
  .home-product-rail{grid-auto-columns:minmax(275px,84%);gap:10px;margin-right:-16px;padding-right:16px}
  .home-product-card{grid-template-columns:104px minmax(0,1fr);gap:12px;padding:10px}
  .home-product-image{width:104px;height:132px}
  .home-product-name{font-size:15px}
  .home-category-section{padding:22px 17px;margin-bottom:24px}.health-discovery-home{align-items:flex-start;flex-direction:column;padding:21px 18px}.health-discovery-home h2{font-size:25px}.health-discovery-home>button{width:100%}.health-concern-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.health-concern-grid button{min-height:98px;padding:13px}.health-concern-grid strong{font-size:16px}.health-results-heading{align-items:flex-start;flex-direction:column}
  .home-category-list{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .home-category-list button{padding:13px 10px;font-size:10px}
 }
 @media(max-width:380px){.home-product-rail{grid-auto-columns:92%}}


 /* Premium customer orders */
 .orders-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin:34px 0 24px;padding:0 0 25px;border-bottom:1px solid #dfe4d8}
 .orders-eyebrow{display:block;color:#a08a50;font-size:9px;font-weight:900;letter-spacing:1.9px}
 .orders-hero h1{margin:9px 0 8px;color:#203126;font-family:Georgia,serif;font-size:clamp(39px,6vw,54px);font-weight:500;letter-spacing:-1.8px;line-height:1}
 .orders-hero h1 span{color:#b69b59}.orders-hero p{margin:0;color:#737d70;font-size:13px}
 .orders-refresh{min-height:42px;padding:0 15px;border:1px solid #dce3d5;border-radius:5px;background:#eef1e8;color:#344326;font-size:11px;font-weight:850;white-space:nowrap}
 .orders-refresh:disabled{opacity:.6}
 .orders-overview{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:0 0 35px}
 .orders-overview>div{display:flex;flex-direction:column;gap:5px;padding:17px 18px;background:#f0f2e9;border:1px solid #e4e8dc;border-radius:8px}
 .orders-overview small{color:#788271;font-size:10px}.orders-overview strong{color:#2d3d2d;font-family:Georgia,serif;font-size:27px;font-weight:500}.orders-overview span{color:#92998b;font-size:9px}
 .orders-filter-section{margin-bottom:16px}.orders-filter-heading{display:flex;align-items:end;justify-content:space-between;gap:12px;margin-bottom:15px}
 .orders-filter-heading h2{margin:6px 0 0;color:#29382b;font-family:Georgia,serif;font-size:27px;font-weight:500}
 .orders-filter-heading>small{color:#8a9283;font-size:10px}
 .orders-filter-tabs{display:flex;gap:7px;overflow-x:auto;padding:0 0 10px;scrollbar-width:none}.orders-filter-tabs::-webkit-scrollbar{display:none}
 .orders-filter-tabs button{flex:0 0 auto;padding:10px 13px;border:1px solid #e0e5da;border-radius:30px;background:#fff;color:#697464;font-size:10px;font-weight:750;white-space:nowrap}
 .orders-filter-tabs button.active{border-color:#344326;background:#344326;color:#fff}
 .orders-filter-tabs button span{margin-left:4px;opacity:.75}
 .orders-list-premium{display:grid;gap:13px;margin-bottom:38px}
 .customer-order-premium{padding:20px 21px;border:1px solid #e1e6dc;border-radius:11px;background:#fff;box-shadow:0 5px 20px #26342608}
 .premium-order-top{display:flex;justify-content:space-between;align-items:flex-start;gap:15px;padding-bottom:15px;border-bottom:1px solid #edf0e9}
 .premium-order-reference{min-width:0}.premium-order-reference>strong{display:block;margin:6px 0 4px;color:#243428;font-size:19px;font-weight:850;letter-spacing:-.4px;overflow-wrap:anywhere}
 .premium-order-reference>small{color:#92998c;font-size:11px}
 .premium-order-amount{text-align:right;white-space:nowrap}.premium-order-amount>strong{display:block;color:#243428;font-size:19px;font-weight:850}.premium-order-amount>small{display:block;margin-top:4px;color:#92998c;font-size:10px}
 .premium-order-status-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 0 12px}
 .premium-order-status{display:inline-flex;align-items:center;gap:7px;padding:8px 11px;border-radius:30px;background:#f0f2e9;color:#45583c;font-size:10px;font-weight:850}
 .premium-order-status i{width:7px;height:7px;border-radius:50%;background:#a28e53}
 .premium-order-status.status-complete{background:#edf4e9;color:#42653d}.premium-order-status.status-complete i{background:#5d8a53}
 .premium-order-status.status-alert{background:#f8eeeb;color:#9b5143}.premium-order-status.status-alert i{background:#b85c4d}
 .premium-payment-state,.premium-history-note{color:#969d91;font-size:9px;text-transform:capitalize}
 .premium-progress{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px;margin:7px 0 17px;padding:12px 8px;background:#f8f9f5;border-radius:7px}
 .premium-progress-step{position:relative;display:flex;flex-direction:column;align-items:center;gap:7px;min-width:0;text-align:center;color:#a0a698}
 .premium-progress-step>span{width:21px;height:21px;display:grid;place-items:center;border:1px solid #dce2d6;border-radius:50%;background:#fff;font-size:9px;font-weight:800}
 .premium-progress-step>small{font-size:8px;line-height:1.25}
 .premium-progress-step.completed{color:#526b45}.premium-progress-step.completed>span{border-color:#718b62;background:#e8efe3;color:#405a36}
 .premium-progress-step.current>span{border:2px solid #344326;background:#344326;color:#fff}
 .premium-tracking{display:flex;gap:24px;flex-wrap:wrap;margin:0 0 14px;padding:12px 14px;background:#f7f8f3;border-radius:6px}
 .premium-tracking>div{display:flex;flex-direction:column;gap:4px}.premium-tracking small{color:#9a8548;font-size:8px;font-weight:900;letter-spacing:1px}.premium-tracking strong{color:#465440;font-size:11px}
 .premium-purchase-location{margin:0 0 12px;color:#7d8678;font-size:11px}
 .premium-order-note{margin:0 0 12px;color:#8d746c;font-size:11px}
 .premium-order-actions{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:3px}
 .premium-invoice-button,.premium-reorder-button{min-height:39px;padding:0 13px;border-radius:5px;font-size:10px;font-weight:850}
 .premium-invoice-button{border:1px solid #dfe5d8;background:#f4f5ef;color:#43553d}
 .premium-reorder-button{background:#344326;color:#fff}.premium-reorder-button span{margin-left:13px;font-size:14px}
 .premium-invoice-details{margin-top:15px;padding:14px;background:#fafbf8;border:1px solid #e9ede5;border-radius:7px}
 .orders-empty{display:flex;flex-direction:column;align-items:center;text-align:center;padding:52px 24px;margin:12px 0 35px;background:linear-gradient(145deg,#f0f2e9,#faf9f4);border:1px solid #e1e5d9;border-radius:14px}
 .orders-empty-mark{width:66px;height:66px;display:grid;place-items:center;margin-bottom:22px;border-radius:20px;background:#344326;color:#fff;font-family:Georgia,serif;font-size:34px;box-shadow:0 8px 20px #26342620}
 .orders-empty h2{margin:9px 0;color:#29382b;font-family:Georgia,serif;font-size:27px;font-weight:500}
 .orders-empty p{max-width:340px;margin:0 0 19px;color:#788271;font-size:12px;line-height:1.7}
 .orders-shop-button{padding:13px 18px;border-radius:5px;background:#344326;color:#fff;font-size:11px;font-weight:850}.orders-shop-button span{margin-left:14px}
 @media(max-width:760px){
  .orders-hero{align-items:flex-start;margin:22px 0 18px;padding-bottom:18px}.orders-hero h1{font-size:43px}.orders-hero p{max-width:260px;font-size:11px;line-height:1.5}
  .orders-refresh{min-height:38px;padding:0 10px;font-size:10px}
  .orders-overview{gap:6px;margin-bottom:28px}.orders-overview>div{padding:12px 10px;gap:4px}.orders-overview small{font-size:9px}.orders-overview strong{font-size:23px}.orders-overview span{font-size:8px;line-height:1.3}
  .orders-filter-heading h2{font-size:24px}.orders-filter-tabs button{padding:9px 11px}
  .customer-order-premium{padding:15px 14px;border-radius:9px}
  .premium-order-reference>strong,.premium-order-amount>strong{font-size:16px}.premium-order-reference>small{font-size:10px}
  .premium-progress{gap:1px;padding:10px 4px}.premium-progress-step>span{width:18px;height:18px;font-size:8px}.premium-progress-step>small{font-size:7px;overflow-wrap:anywhere}
  .premium-tracking{gap:14px;padding:11px}
 }
 @media(max-width:390px){.orders-overview>div{padding:10px 7px}.orders-overview small{font-size:8px}.premium-progress-step>small{font-size:6px}.premium-order-status{font-size:9px}}


/* Premium, compact customer sign-in experience */
.login-card{
  width:min(100%,520px);
  max-width:520px;
  margin:clamp(28px,5vh,58px) auto 0;
  padding:clamp(24px,5vw,38px);
  border:1px solid #e2e7dc;
  border-radius:24px;
  box-shadow:0 16px 44px rgba(38,52,38,.055);
}
.login-card .eyebrow{font-size:10px;letter-spacing:2.4px;margin-bottom:12px}
.login-card h1{font-size:clamp(32px,7vw,42px);line-height:1.08;letter-spacing:-1.5px;margin-bottom:10px;color:#1f2d23}
.login-card>p:not(.eyebrow){font-size:15px;line-height:1.55;margin-bottom:22px;color:#737d6e}
.login-card label{font-size:12px;margin:14px 0 16px}
.login-card input{min-height:52px;margin-top:8px;padding:14px 15px;border-radius:12px;font-size:15px}
.login-card .registration-notification-choice{display:flex;align-items:center;gap:9px;min-height:44px;margin:4px 0 10px;line-height:1.35;cursor:pointer;font-size:13px}
.login-card .registration-notification-choice input{width:20px;height:20px;min-height:20px;flex:0 0 20px;margin:0;padding:0;accent-color:#c2410c}
.login-card .registration-notification-choice small{display:block;margin-top:2px;font-weight:400;font-size:11px}
.login-card .registration-notification-note{display:block;margin:0 0 8px;line-height:1.35}
.login-card .primary{min-height:52px;border-radius:12px;font-size:14px;letter-spacing:.1px}
.login-card>small{margin-top:15px;font-size:11px;line-height:1.55;color:#858d80}
.login-card .login-policy-links{display:none}
.login-card .text-button{margin-top:13px;font-size:12px}
.login-card .install-panel{margin-top:18px}
.store-shell:has(.login-card){padding-top:max(18px,env(safe-area-inset-top));}
.store-shell:has(.login-card)>header{padding:4px 0 18px}
.store-shell:has(.login-card)>.store-footer{margin-top:clamp(38px,7vh,76px);padding-top:20px}
.store-footer{border-top:1px solid #e2e6dc;padding-top:20px;color:#747d6d;font-size:13px;line-height:1.6}
.store-policy-links{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:8px}
.store-policy-links a{color:#526346;font-size:12px;font-weight:750;text-underline-offset:3px}
@media(max-width:600px){
 .store-shell{padding:16px 18px 30px}
 .store-shell:has(.login-card){padding-top:max(16px,env(safe-area-inset-top));}
 .store-shell:has(.login-card)>header{padding-bottom:16px}
 .brand>span{width:42px;height:42px;border-radius:13px}
 .brand strong{font-size:14px}
 .brand small{font-size:11px}
 .login-card{margin-top:clamp(26px,4vh,42px);padding:25px 22px 24px;border-radius:21px}
 .login-card h1{font-size:34px}
 .login-card>p:not(.eyebrow){font-size:14px;margin-bottom:18px}
 .store-shell:has(.login-card)>.store-footer{margin-top:42px;padding-top:17px}
 .store-policy-links{gap:7px 14px}
 .store-policy-links a{font-size:11px}
}
@media(max-width:380px){
 .login-card{padding:22px 18px}
 .login-card h1{font-size:31px}
 .store-policy-links{gap:7px 11px}
}

  /* Compact reorder-first storefront; no checkout logic or pricing changes. */
  .store-secondary-menu{display:none}
  .home-greeting-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:14px 0 10px;padding:8px 0}
  .home-greeting-bar strong{display:block;font-size:17px;color:#344326}.home-greeting-bar small{display:block;font-size:12px;color:#697461;margin-top:2px}
  .home-greeting-bar .primary{width:auto;white-space:nowrap;font-size:13px;padding:10px 14px;margin:0}
  .home-shop-strip{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px;background:#f0f4eb;border:1px solid #e0e6d8;border-radius:14px;margin:14px 0}
  .home-shop-strip h2{font-size:18px;margin:0 0 4px}.home-shop-strip p{font-size:13px;margin:0;color:#697461}
  .home-shop-strip button{background:#344326;color:#fff;font-size:12px;white-space:nowrap;padding:10px;border-radius:9px;border:0}
  .home-recent-section{margin-top:0!important}.home-recent-section .home-section-heading h2{font-size:22px;margin:0}
  .login-help{display:grid;gap:5px;margin-top:13px;font-size:12px}.login-help a,.store-footer a{color:#344326;font-weight:700;text-decoration:underline}
  .delivery-heading{display:flex;justify-content:space-between;align-items:center;margin:14px 0 6px}.delivery-heading h3{font-size:15px;margin:0}
  .saved-delivery-card{border:1px solid #dce5d9;border-radius:12px;padding:10px 12px;background:#f7faf4;font-size:13px}.saved-delivery-card p{margin:4px 0;color:#5c6b55}
  @media(max-width:760px){.store-secondary-menu{display:flex;gap:7px;justify-content:flex-end;flex-wrap:wrap;margin-top:6px}.store-secondary-menu button{background:transparent;border:0;border-radius:7px;color:#64705b;font-size:11px;padding:5px 7px}.store-secondary-menu button.active{background:#e7efdf;color:#344326;font-weight:700}.header-signout{display:none}.home-greeting-bar{margin:5px 0 6px}.home-shop-strip{padding:12px}.home-shop-strip h2{font-size:15px}.home-shop-strip p{font-size:11px}.home-shop-strip button{font-size:11px;padding:8px}.mobile-nav button small b{color:#344326}.store-shell:has(.sticky-cart){padding-bottom:calc(150px + env(safe-area-inset-bottom))}}
  .quantity-offer-badge{display:inline-block;color:#315d45;background:#e8f3e9;padding:5px 8px;border-radius:7px;font-size:11px;font-weight:700;margin:3px 0 7px;line-height:1.3}
  .quantity-offer-detail{display:grid;gap:7px;padding:12px;background:#edf6ed;border:1px solid #d5e6d5;border-radius:10px;margin:10px 0;color:#315d45}.quantity-offer-detail>div{display:flex;justify-content:space-between;gap:10px;font-size:13px}.quantity-offer-detail small{font-size:11px;color:#426b4c}

 /* Responsive store design system. Keep all transaction and permission paths unchanged. */
 .store-shell{--store-ink:#17342b;--store-primary:#17634b;--store-muted:#53645c;--store-border:#dce7df;--store-surface:#fff;--store-canvas:#f5f8f4;--store-accent:#e5f2ea;--store-radius:16px;--store-shadow:0 8px 25px #183c2710;max-width:1440px;width:100%;padding:clamp(14px,2.6vw,36px) clamp(14px,3vw,46px) 36px;color:var(--store-ink)}
 :global(body){background:#f5f8f4;color:#17342b}
 .store-shell>header{position:relative;gap:12px;padding:0 0 14px;border-color:var(--store-border)}
 .brand>span{background:var(--store-primary);border-radius:13px;box-shadow:none;font-size:23px}
 .brand strong{color:var(--store-ink);letter-spacing:1px;font-size:16px}
 .brand small{color:var(--store-muted);font-size:12px}
 .header-actions .quiet,.header-signout{min-height:42px;border-radius:12px}
 .store-shell button:focus-visible,.store-shell a:focus-visible{outline:3px solid #307b60;outline-offset:3px}
 .store-shell button:disabled{cursor:not-allowed}
 .primary,.home-add-button,.cart-primary,.premium-reorder-button,.orders-shop-button,.recommendation-add,.sticky-cart,.home-shop-strip button{background:var(--store-primary);color:white;border-radius:12px;font-weight:750}
 .primary:hover:not(:disabled){background:#12513d}
 .store-shell input,.store-shell select,.store-shell textarea{border-color:var(--store-border);border-radius:12px;min-height:46px;color:var(--store-ink)}
 .store-shell input:focus,.store-shell select:focus,.store-shell textarea:focus{border-color:var(--store-primary);box-shadow:0 0 0 3px #17634b20}
 .login-layout{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:0;max-width:1000px;align-items:stretch;margin:clamp(24px,5vh,64px) auto 0;border:1px solid var(--store-border);background:white;border-radius:26px;overflow:hidden;box-shadow:var(--store-shadow)}
 .login-welcome{position:relative;isolation:isolate;overflow:hidden;padding:clamp(24px,5vw,64px);min-width:0;display:flex;flex-direction:column;justify-content:center;background:linear-gradient(140deg,#124d3c 4%,#277c5d 100%);color:#fff}
 .welcome-mark{font-size:clamp(130px,22vw,280px);line-height:1;font-weight:900;position:absolute;bottom:-.15em;right:-.08em;opacity:.075;z-index:-1}
 .login-welcome .eyebrow{color:#c6e5cc;font-size:11px;letter-spacing:2px}
 .login-welcome h2{font-size:clamp(32px,5vw,62px);font-weight:780;line-height:1.03;letter-spacing:-2px;margin:12px 0 18px}
 .login-welcome>p:not(.eyebrow){color:#e4f4e8;font-size:16px;max-width:28ch;line-height:1.6}
 .login-welcome ul{list-style:none;padding:0;margin:24px 0 0;display:grid;gap:15px;font-size:14px;font-weight:650}
 .login-welcome li{display:flex;align-items:center;gap:10px}
 .login-welcome li span{display:grid;place-items:center;background:#ffffff20;width:25px;height:25px;border-radius:50%}
 .login-layout .login-card{width:100%;max-width:none;margin:0;border:0;border-radius:0;padding:clamp(26px,4vw,48px);box-shadow:none}
 .login-card h1{font-size:clamp(27px,3.1vw,42px);letter-spacing:-1.2px;color:var(--store-ink)}
 .login-card .eyebrow,.home-kicker,.orders-eyebrow,.cart-eyebrow,.profile-kicker{color:#536f5b;font-weight:800;letter-spacing:1.3px}
 .login-card>p:not(.eyebrow){color:var(--store-muted)}
 .login-card label{font-size:13px}
 .login-card input{font-size:16px}
 .install-app-button{background:var(--store-accent);border-color:var(--store-border);color:var(--store-primary);min-height:46px}
 .login-card .login-help{line-height:1.5}
 .store-loading{max-width:1000px;margin:36px auto;text-align:center}
 .skeleton{background:linear-gradient(100deg,#e3ece4 25%,#f4f8f3 50%,#e3ece4 75%);background-size:200% 100%;animation:store-loading 1.6s ease-in-out infinite;border-radius:9px}
 @keyframes store-loading{to{background-position:-200% 0}}
 .skeleton-heading{height:34px;width:58%;margin:0 0 14px}
 .skeleton-line{height:14px;width:80%;margin:12px 0}.skeleton-line.short{width:45%}
 .skeleton-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(134px,1fr));gap:12px;margin:24px 0}
 .skeleton-panel{background:white;border:1px solid var(--store-border);border-radius:14px;padding:12px}
 .skeleton-image{height:140px}.store-loading p{font-size:14px}
 .main-nav{display:flex;gap:7px;flex-wrap:wrap;padding:14px 0;border-color:var(--store-border)}
 .main-nav button{min-height:43px;padding:10px 14px;color:var(--store-muted);border-radius:11px;font-size:14px}
 .main-nav button.active,.category-chips button.active,.orders-filter-tabs button.active{background:var(--store-primary);border-color:var(--store-primary);color:#fff}
 .home-greeting-bar{background:linear-gradient(115deg,#e2f1e6,#f1f6ee);border:1px solid var(--store-border);border-radius:20px;padding:clamp(16px,3vw,34px);margin:20px 0 10px}
 .home-greeting-bar strong{font-size:clamp(23px,3vw,38px);letter-spacing:-1px;color:var(--store-ink);line-height:1.15;margin:8px 0 4px;overflow-wrap:anywhere}
 .home-greeting-bar small{font-size:13px;color:var(--store-muted)}
 .home-greeting-bar .primary{min-height:44px;padding:11px 17px;flex:none}
 .home-search-shortcut{display:flex;align-items:center;gap:12px;text-align:left;width:100%;margin:0 0 20px;padding:14px 16px;min-height:48px;background:white;border:1px solid var(--store-border);border-radius:13px;color:var(--store-muted);font-size:14px;font-weight:650}
 .home-search-shortcut span:first-child{font-size:23px;line-height:1;color:var(--store-primary)}.home-search-shortcut span:last-child{margin-left:auto;font-size:20px;color:var(--store-primary)}
 .home-section,.home-category-section{margin:22px 0}
 .home-section-heading h2,.home-recent-section .home-section-heading h2,.orders-filter-heading h2{font:750 clamp(22px,3vw,29px)/1.2 Inter,ui-sans-serif,system-ui,sans-serif;color:var(--store-ink);letter-spacing:-.6px}
 .home-section-heading p,.home-shop-strip p{font-size:13px;color:var(--store-muted)}
 .home-product-rail{grid-auto-columns:minmax(240px,1fr);gap:12px}
 .home-product-card{border:1px solid var(--store-border);border-radius:var(--store-radius);padding:13px;box-shadow:var(--store-shadow)}
 .home-product-name{font:750 15px/1.35 Inter,ui-sans-serif,system-ui,sans-serif;color:var(--store-ink)}
 .home-product-image,.product-card img,.product-placeholder,.product-visual-link img{background:#f1f5ef;border-radius:12px}
 .home-product-price strong{font-size:17px;color:var(--store-ink)}
 .home-product-price>span,.home-product-details>small{font-size:11px;color:var(--store-muted)}
 .home-add-button{font-size:13px;min-height:42px}
 .home-category-section,.health-discovery-home,.home-shop-strip{background:white;border:1px solid var(--store-border);border-radius:var(--store-radius);padding:clamp(16px,2.5vw,26px)}
 .home-category-list button{min-height:48px;padding:12px;background:var(--store-canvas);border:1px solid var(--store-border);border-radius:11px;font-size:13px;color:var(--store-ink)}
 .home-category-list button span{color:var(--store-primary)}.home-all-products{font-size:14px;color:var(--store-primary);min-height:42px}
 .shop-toolbar{margin:20px 0 12px}.shop-toolbar-top h1{font-size:clamp(26px,3vw,36px);color:var(--store-ink)}
 .shop-toolbar-top p{color:var(--store-muted);font-size:13px}
 .shop-toolbar-top select{min-width:0;max-width:180px;font-size:13px}
 .store-search-row{position:relative;display:flex;align-items:center;margin:10px 0}
 .store-search-row .shop-search{margin:0!important;padding-right:48px;min-height:48px;font-size:16px}
 .clear-search{position:absolute;right:7px;top:50%;transform:translateY(-50%);width:38px;height:38px;border-radius:10px;color:var(--store-primary);background:var(--store-accent);font-size:22px}
 .category-chips,.orders-filter-tabs{gap:8px;margin-bottom:8px}
 .category-chips button,.orders-filter-tabs button{min-height:40px;padding:9px 14px;font-size:13px;border-color:var(--store-border);color:var(--store-muted)}
 .product-grid{grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
 .compact-product{border:1px solid var(--store-border);border-radius:var(--store-radius);padding:12px;box-shadow:var(--store-shadow)}
 .compact-product img,.compact-product .product-placeholder{height:auto;aspect-ratio:1/1;max-height:230px}
 .product-title-link{font-size:16px;min-height:44px;overflow-wrap:anywhere;color:var(--store-ink)}
 .product-card>small{font-size:11px;color:var(--store-muted)}.product-price-row{gap:8px;flex-wrap:wrap}
 .product-price-row>strong{font-size:18px;color:var(--store-ink)}.product-price-row>strong span,.product-price-row>strong small,.product-price-row del{font-size:11px}
 .quick-add{min-height:43px;background:var(--store-accent);color:var(--store-primary);font-size:14px;border-radius:11px}
 .quantity button,.compact-quantity button{width:42px;height:42px;background:var(--store-accent);color:var(--store-primary);border-radius:12px}
 .product-detail-page{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px 34px;max-width:1100px;margin:20px auto 42px}
 .product-detail-page>.product-back{grid-column:1/-1;text-align:left;min-height:42px;padding:0;color:var(--store-primary)}
 .product-detail-image{align-self:start;border-color:var(--store-border);border-radius:20px;background:white}
 .product-detail-copy{padding:12px 0}.product-detail-copy h1{font-size:clamp(28px,3.5vw,44px);color:var(--store-ink)}
 .product-detail-description{color:var(--store-muted);font-size:15px}
 .product-detail-price strong{color:var(--store-ink);font-size:28px}
 .product-detail-actions>.primary{min-height:52px}
 .cart-intro,.orders-hero{margin:24px 0 18px;padding-bottom:16px;border-color:var(--store-border)}
 .cart-intro h1,.orders-hero h1{font:780 clamp(29px,4vw,46px)/1.1 Inter,ui-sans-serif,system-ui,sans-serif;letter-spacing:-1.2px;color:var(--store-ink)}
 .cart-intro p,.orders-hero p{color:var(--store-muted);font-size:14px}
 .cart-editorial-layout{grid-template-columns:minmax(0,1fr) minmax(340px,420px);gap:18px}
 .cart-editorial-items,.cart-summary-editorial,.customer-order-premium,.profile-card{border:1px solid var(--store-border);border-radius:var(--store-radius);background:white;box-shadow:var(--store-shadow)}
 .cart-editorial-items,.cart-summary-editorial{padding:clamp(14px,2vw,24px)}
 .cart-section-heading h2,.cart-summary-editorial>h2{font:750 23px/1.2 Inter,ui-sans-serif,system-ui,sans-serif;color:var(--store-ink)}
 .cart-product-editorial .cart-product-info strong{font-size:16px;color:var(--store-ink);overflow-wrap:anywhere}
 .cart-continue,.cart-remove,.cart-back-shop,.orders-refresh,.premium-invoice-button{min-height:42px;border-radius:11px;color:var(--store-primary);font-size:13px}
 .cart-summary-editorial .cart-total,.cart-summary-editorial .cart-line{font-size:14px}
 .cart-summary-editorial .payable strong{font-size:25px;color:var(--store-primary)}
 .cart-summary-editorial label{font-size:13px}.checkout-fields input,.checkout-fields select{font-size:16px}
 .saved-delivery-card{background:var(--store-canvas);border-color:var(--store-border);padding:14px}
 .checkout-action{background:white;padding-top:6px}
 .checkout-action .cart-pay-button{min-height:52px;font-size:16px;margin-top:4px}
 .cart-summary-editorial .cart-fulfilment-note{font-size:11px;color:var(--store-muted)}
 .orders-overview>div{border-radius:var(--store-radius);background:white;border-color:var(--store-border);box-shadow:var(--store-shadow)}
 .orders-overview strong{font:780 28px/1.2 Inter,ui-sans-serif,system-ui,sans-serif;color:var(--store-ink)}
 .orders-overview small,.orders-overview span{color:var(--store-muted);font-size:12px}
 .premium-order-reference>small,.premium-order-amount>small,.premium-payment-state,.premium-history-note{color:var(--store-muted);font-size:12px}
 .premium-progress{border-radius:12px;background:var(--store-canvas);padding:14px 8px}
 .premium-progress-step>small{font-size:11px;line-height:1.25;color:var(--store-muted)}
 .premium-order-status{font-size:12px}
 .premium-reorder-button{min-height:42px;font-size:13px}
 .profile-layout{grid-template-columns:repeat(2,minmax(0,1fr));max-width:none;align-items:start}
 .profile-signout{grid-column:1/-1;min-height:46px}
 .profile-layout{margin-bottom:16px;gap:12px}
 .profile-card-heading,.address-heading{margin-bottom:12px}.profile-detail{padding:10px 0}
 .store-footer{color:var(--store-muted);border-color:var(--store-border);margin-top:32px}
 .store-policy-links a{color:var(--store-primary);font-size:12px}
 @media(min-width:761px){.sticky-cart{left:auto;right:max(24px,calc((100vw - 1360px)/2));bottom:24px;width:min(360px,calc(100vw - 48px));min-height:58px}.store-shell:has(.sticky-cart){padding-bottom:100px}}
 @media(min-width:761px) and (max-width:1100px){.product-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.cart-editorial-layout{grid-template-columns:minmax(0,1fr) minmax(290px,340px)}}
 @media(max-width:760px){
   .store-shell{padding:14px 14px 30px}.store-shell.store-signed-in{padding-bottom:calc(88px + env(safe-area-inset-bottom))}.store-shell.store-signed-in:has(.sticky-cart){padding-bottom:calc(156px + env(safe-area-inset-bottom))}
   .store-shell>header{padding-bottom:10px}.main-nav{display:none}
   .store-secondary-menu{justify-content:flex-start;gap:7px;margin:8px 0}.store-secondary-menu button{font-size:12px;min-height:36px;padding:6px 10px;background:white;border:1px solid var(--store-border);color:var(--store-muted)}
   .mobile-nav{height:calc(70px + env(safe-area-inset-bottom));padding:5px 6px env(safe-area-inset-bottom);border-color:var(--store-border)}
   .mobile-nav button{height:56px;color:var(--store-muted);font-size:19px;min-width:0}.mobile-nav small{font-size:11px}.mobile-nav button.active{background:var(--store-accent);color:var(--store-primary)}
   .login-layout{grid-template-columns:1fr;margin:18px auto 0;border-radius:20px}
   .login-welcome{padding:20px 22px}.login-welcome .eyebrow{margin:0;font-size:10px}.login-welcome h2{font-size:28px;letter-spacing:-.6px;margin:6px 0 0}.login-welcome h2 br{display:none}.login-welcome>p:not(.eyebrow),.login-welcome ul{display:none}.welcome-mark{font-size:140px}
   .login-layout .login-card{padding:22px 18px}.login-card h1{font-size:28px}
   .store-shell:has(.login-card)>.store-footer{margin-top:26px}
   .home-greeting-bar{padding:18px 14px;margin-top:12px;gap:8px}.home-greeting-bar strong{font-size:24px}.home-greeting-bar small{font-size:12px}.home-greeting-bar .primary{font-size:12px;padding:10px}
   .home-product-rail{grid-auto-columns:minmax(245px,85%);margin-right:-14px;padding-right:14px}.home-product-card{gap:12px}
   .home-category-list{grid-template-columns:repeat(2,minmax(0,1fr))}.home-category-list button{font-size:12px}
   .product-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.compact-product{padding:9px}.product-title-link{font-size:14px;min-height:40px}.product-price-row>strong{font-size:16px}
   .shop-toolbar-top select{max-width:142px;font-size:12px}.category-chips button{font-size:12px}
   .product-detail-page{display:block;margin:8px 0 26px}.product-detail-image{max-height:420px}.product-detail-copy{padding:16px 0}.product-detail-copy h1{font-size:29px}
   .cart-editorial-layout{grid-template-columns:1fr;gap:14px}.cart-summary-editorial{position:static}
   .cart-intro,.orders-hero{align-items:flex-start;gap:9px;margin:16px 0 14px}.cart-intro p,.orders-hero p{font-size:12px}
   .checkout-action{position:sticky;bottom:calc(70px + env(safe-area-inset-bottom));z-index:5;margin:8px -8px -8px;padding:8px;border-top:1px solid var(--store-border);border-radius:0 0 12px 12px;box-shadow:0 -4px 12px #17342b0a}
   .orders-overview>div{padding:12px 9px;gap:5px}.orders-overview strong{font-size:23px}.orders-overview small,.orders-overview span{font-size:10px}
   .premium-progress{grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 3px}.premium-progress-step>small{font-size:10px}
   .profile-layout{grid-template-columns:1fr}.profile-card{padding:17px}
 }
 @media(max-width:360px){.store-shell{padding-left:10px;padding-right:10px}.home-greeting-bar strong{font-size:21px}.home-greeting-bar .primary{padding:8px}.home-product-rail{margin-right:-10px;padding-right:10px}.compact-product{padding:8px}.product-title-link{font-size:13px}.product-price-row>strong{font-size:15px}.mobile-nav small{font-size:10px}.cart-product-editorial{gap:7px}.orders-hero h1,.cart-intro h1{font-size:27px}}
 @media(prefers-reduced-motion:reduce){.skeleton{animation:none}.store-shell .product-card,.store-shell .primary{transition:none}}


 .checkout-error{margin:0 0 8px;padding:9px 12px;border:1px solid #f1d8d0;border-radius:10px;background:#fff3ef;color:#973c2a;font-size:13px;line-height:1.45}
 .health-discovery-heading{display:block;border:0;border-radius:16px;background:#e5f2ea;padding:clamp(18px,3vw,29px)}
 .health-discovery-heading h1{font:750 clamp(26px,4vw,38px)/1.15 Inter,ui-sans-serif,system-ui,sans-serif;color:#17342b;letter-spacing:-.7px}
 .health-discovery-heading p,.health-results-heading p,.health-safety-note p{font-size:14px;color:#53645c}
 .health-concern-grid button{border:1px solid #dce7df;background:white;border-radius:14px;min-height:96px;box-shadow:0 8px 25px #183c2710}
 .health-concern-grid button.active{background:#e5f2ea;border-color:#17634b}
 .health-concern-grid strong{font:750 17px/1.2 Inter,ui-sans-serif,system-ui,sans-serif;color:#17342b}
 .health-concern-grid span{font-size:12px;color:#17634b}
 .premium-order-actions{flex-wrap:wrap}.premium-order-actions>button{min-height:44px}
 @media(max-width:480px){.health-discovery-heading p,.health-results-heading p,.health-safety-note p{font-size:13px}.health-concern-grid button{min-height:90px;padding:12px}.health-concern-grid strong{font-size:15px}}

 /* Compact task views; keep all catalogue, order, payment and policy paths unchanged. */
 .health-discovery-page{display:grid;gap:12px;min-width:0;margin:10px 0 20px}
 .health-discovery-page>.product-back{justify-self:start;margin:0;min-height:40px;padding:6px 0}
 .health-discovery-heading{padding:14px 16px}.health-discovery-heading h1{margin:0 0 6px;font-size:clamp(23px,3vw,30px);line-height:1.15}
 .health-discovery-heading p,.health-results-heading p{margin:0;line-height:1.4}
 .health-concern-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;width:100%}
 .health-concern-grid button{display:grid;grid-template-rows:1fr auto;gap:5px;width:100%;min-width:0;min-height:76px;padding:10px 12px;text-align:left;box-shadow:none;align-content:space-between;white-space:normal}
 .health-concern-grid strong{display:block;min-width:0;overflow-wrap:anywhere;font-size:15px;line-height:1.25}
 .health-concern-grid span{display:flex;justify-content:space-between;gap:6px;align-items:center;font-size:12px}
 .health-results-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;min-width:0}
 .health-selected-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;scroll-margin-top:8px}.health-selected-heading h1{font-size:18px;line-height:1.15;margin:0;min-width:0}.health-results-heading small{display:block;color:var(--store-muted);font-size:11px;margin:3px 0 0;line-height:1.3}
 .health-results-heading>div{min-width:0}.health-results-heading h2{font-size:20px;margin:3px 0 5px;line-height:1.2}
 .health-selected-heading>button,.health-no-results>button{min-height:44px;flex-shrink:0;border:1px solid var(--store-border);border-radius:10px;padding:8px 11px;background:white;color:var(--store-primary);font-weight:700;font-size:12px}
 .health-no-results,.health-safety-note{padding:12px 14px;border:1px solid var(--store-border);border-radius:12px;background:#fff}
 .health-no-results p,.health-safety-note p{margin:5px 0 0;line-height:1.45}.health-no-results>button{margin-top:8px}
 .health-discovery-page .product-grid{margin:0}
 .orders-hero,.cart-intro{align-items:center;gap:12px;margin:10px 0 12px;padding-bottom:10px}
 .orders-hero h1,.cart-intro h1{font-size:clamp(25px,3vw,34px);margin:0;letter-spacing:-.5px}
 .cart-intro p{margin:3px 0 0;font-size:12px}
 .orders-overview{gap:6px;margin:0 0 12px}.orders-overview>div{padding:10px 11px;gap:3px;box-shadow:none;border-radius:11px}
 .orders-overview strong{font-size:23px;line-height:1.15}.orders-overview small{font-size:12px}.orders-overview span{font-size:10px;line-height:1.25}
 .orders-filter-section{margin-bottom:8px}.orders-filter-heading{margin-bottom:8px;align-items:center}.orders-filter-heading h2{margin:0;font-size:18px}
 .orders-filter-tabs{gap:6px;padding-bottom:4px}.orders-filter-tabs button{min-height:40px;padding:8px 11px;font-size:12px}
 .orders-list-premium{gap:8px;margin-bottom:20px}.customer-order-premium{padding:13px;border-radius:12px;box-shadow:none}
 .premium-order-top{gap:8px;padding-bottom:8px}.premium-order-reference>strong,.premium-order-amount>strong{font-size:16px;margin-top:3px}
 .premium-order-status-row{gap:6px;padding:8px 0}.premium-purchase-location{margin:7px 0 0}.premium-order-actions{gap:6px;margin-top:4px}
 .premium-order-actions>button{flex:1;min-width:0;min-height:44px;white-space:normal;padding:8px}
 .cart-empty-editorial{min-height:0;padding:22px 18px;gap:8px;margin:0 0 22px;background:white;border-radius:14px}
 .empty-orbit{width:58px;height:58px;margin:0;border:0;background:var(--store-accent);box-shadow:none;border-radius:16px}.empty-orbit span{width:42px;height:42px;font-size:24px;background:var(--store-primary);box-shadow:none;border-radius:12px}
 .cart-empty-editorial h2{font:750 21px/1.2 Inter,ui-sans-serif,system-ui,sans-serif;margin:0}.cart-empty-editorial>p{font-size:13px;line-height:1.4;margin:0 0 5px}
 .cart-empty-editorial .cart-primary{min-height:44px;padding:10px 16px;font-size:13px}
 @media(max-width:760px){
  .store-shell:has(.orders-hero,.cart-intro,.health-discovery-page)>header{padding-bottom:6px}
  .store-shell:has(.orders-hero,.cart-intro,.health-discovery-page) .brand{gap:8px}
  .store-shell:has(.orders-hero,.cart-intro,.health-discovery-page) .brand>span{width:34px;height:34px;flex-basis:34px;font-size:18px}
  .store-shell:has(.orders-hero,.cart-intro,.health-discovery-page) .brand strong{font-size:14px}
  .store-shell:has(.orders-hero,.cart-intro,.health-discovery-page) .store-secondary-menu{margin:5px 0;gap:5px}
  .store-shell:has(.orders-hero,.cart-intro,.health-discovery-page) .store-secondary-menu button{min-height:36px;padding:4px 8px;font-size:12px}
  .health-concern-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .health-discovery-page{gap:9px;margin-top:6px}.health-discovery-heading{padding:10px 12px}.health-discovery-heading h1{font-size:23px}
  .health-results-heading{margin:0;gap:0}.health-selected-heading h1{font-size:17px}.health-selected-heading>button{min-height:44px;padding:6px 8px}
  .orders-hero,.cart-intro{flex-direction:row;margin:8px 0 9px;padding-bottom:8px}
  .orders-overview>div{padding:8px 7px;gap:2px}.orders-overview small{font-size:11px}.orders-overview strong{font-size:22px}.orders-overview span{font-size:10px}
  .orders-filter-tabs button{padding:7px 9px;min-height:40px}
  .customer-order-premium{padding:12px}.premium-order-reference>strong,.premium-order-amount>strong{font-size:15px}
  .cart-empty-editorial{padding:18px 12px}
  .cart-editorial-layout{gap:10px}.cart-editorial-items,.cart-summary-editorial{padding:13px}.cart-product-editorial{padding:9px 0}.cart-product-art{width:66px;height:78px;flex-basis:66px}
 }

 /* Store purchase views only. Keep the catalogue and cart logic unchanged. */
 .shop-toolbar{margin:9px 0 10px;padding:0;min-width:0}
 .shop-toolbar-top{align-items:baseline;margin:0 0 7px;gap:8px}
 .shop-toolbar-top h1{font-size:clamp(24px,3vw,30px);line-height:1.16;margin:0}
 .shop-toolbar-top p{font-size:12px;margin:0;text-align:right}
 .shop-controls{display:grid;grid-template-columns:minmax(0,2fr) repeat(2,minmax(0,1fr));gap:8px;align-items:end;min-width:0}
 .shop-controls .store-search-row{margin:0;min-width:0}
 .shop-controls .shop-search{min-height:44px;padding:8px 54px 8px 12px;font-size:16px}
 .shop-controls .clear-search{width:44px;height:44px;right:2px}
 .shop-controls label{display:grid;gap:3px;min-width:0;margin:0;font-size:11px;line-height:1.2;color:var(--store-muted)}
 .shop-controls select{display:block;min-width:0;width:100%;min-height:44px;margin:0;padding:7px 8px;font-size:14px;line-height:1.2;background:white;border:1px solid var(--store-border);border-radius:10px;color:var(--store-ink);text-overflow:ellipsis}
 .catalog .product-grid{gap:9px}
 .catalog .compact-product{padding:9px;border-radius:12px;box-shadow:none;gap:2px}
 .catalog .product-visual-link{min-width:0;min-height:44px}
 .catalog .compact-product img,.catalog .compact-product .product-placeholder{width:100%;height:clamp(115px,12vw,155px);max-height:none;aspect-ratio:auto;object-fit:contain;border-radius:9px}
 .catalog .compact-product>small{margin:3px 0 0;font-size:10px;line-height:1.15;overflow-wrap:anywhere}
 .catalog .product-title-link{min-height:44px;margin:0;line-height:1.2;font-size:14px;overflow-wrap:anywhere}
 .catalog .product-price-row{gap:3px 6px;justify-content:flex-start;min-width:0}
 .catalog .product-price-row>strong{min-width:0;flex:1;font-size:16px;line-height:1.2;overflow-wrap:anywhere}
 .catalog .product-price-row>strong span,.catalog .product-price-row>strong small,.catalog .product-price-row del{font-size:11px;line-height:1.2;overflow-wrap:anywhere}
 .catalog .quick-add{min-height:44px;margin-top:4px;padding:6px 8px}
 .catalog .compact-quantity{min-height:44px;margin-top:4px;padding:0;gap:6px;justify-content:space-between}
 .catalog .compact-quantity button,.product-detail-page .quantity button{flex:none;width:44px;height:44px}
 .catalog .quantity-offer-badge{margin:2px 0;padding:3px 5px;line-height:1.2;font-size:11px;overflow-wrap:anywhere}
 .product-detail-page{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px 24px;margin:8px auto 24px;min-width:0}
 .product-detail-page>.product-back{min-height:44px;margin:0;padding:5px 0}
 .product-detail-image{width:100%;height:clamp(180px,30vw,360px);max-height:none;aspect-ratio:auto;border-radius:13px;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
 .product-detail-image img{display:block;width:100%;height:100%;min-width:0;min-height:0;max-width:100%;max-height:100%;object-fit:contain}
 .product-detail-image .product-placeholder{min-width:0;min-height:0;max-height:100%}
 .product-detail-copy{min-width:0;padding:0}
 .product-detail-copy h1{font-size:clamp(23px,3vw,33px);line-height:1.15;margin:4px 0 8px;overflow-wrap:anywhere}
 .product-detail-category{font-size:11px;line-height:1.2;overflow-wrap:anywhere}
 .product-detail-price{gap:4px 8px;padding:8px 0;min-width:0;line-height:1.2}
 .product-detail-price strong{font-size:clamp(19px,2.8vw,25px);overflow-wrap:anywhere;min-width:0}
 .product-detail-price strong small,.product-detail-price span,.product-detail-price del{font-size:12px;overflow-wrap:anywhere}
 .product-detail-actions{margin-top:8px;gap:6px;min-width:0}
 .product-detail-actions>.primary{min-height:44px;margin:0;padding:8px 11px;font-size:14px}
 .product-detail-actions .quantity{margin:0;gap:8px;padding:0;min-height:44px}
 .product-detail-copy .quantity-offer-detail{margin:8px 0 0;padding:7px 8px;gap:4px;overflow-wrap:anywhere}
 .product-detail-copy .quantity-offer-detail>div{flex-wrap:wrap;gap:2px 6px;font-size:12px}
 .product-detail-information{grid-column:1/-1;padding:12px 14px;border:1px solid var(--store-border);border-radius:12px;background:white;min-width:0}
 .product-detail-information h2{font-size:16px;margin:0 0 6px;color:var(--store-ink)}
 .product-detail-information .product-detail-description{font-size:14px;line-height:1.55;margin:0;white-space:pre-line;overflow-wrap:anywhere}
 @media(max-width:760px){
  .shop-toolbar{margin:5px 0 7px}
  .shop-toolbar-top{margin-bottom:5px}
  .shop-controls{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
  .shop-controls .store-search-row{grid-column:1/-1}
  .shop-controls select{font-size:16px;padding:6px 7px}
  .catalog .product-grid{gap:7px}
  .catalog .compact-product{padding:7px;gap:1px}
  .catalog .compact-product img,.catalog .compact-product .product-placeholder{height:clamp(84px,22vw,118px)}
  .catalog .product-title-link{font-size:13px;margin:0;min-height:44px}
  .catalog .product-price-row>strong{font-size:15px}
  .product-detail-page{display:grid;grid-template-columns:minmax(0,0.75fr) minmax(0,1.25fr);gap:8px 10px;margin:4px 0 18px;align-items:start}
  .product-detail-image{height:clamp(112px,32vw,180px);border-radius:10px}
  .product-detail-copy h1{font-size:clamp(18px,4.5vw,23px);margin:3px 0 6px}
  .product-detail-price{display:grid;gap:3px;padding:6px 0}
  .product-detail-price strong{font-size:19px}
  .product-detail-price strong small,.product-detail-price span,.product-detail-price del{font-size:11px}
  .product-detail-actions{margin-top:6px}
  .product-detail-actions .quantity{gap:6px;justify-content:space-between}
  .product-detail-information{padding:10px 12px}
 }
 @media(max-width:360px){.catalog .compact-product{padding:6px}.catalog .product-price-row>strong{font-size:14px}.shop-controls select{padding-left:4px;padding-right:4px}.product-detail-actions>.primary{font-size:13px;padding:6px}.product-detail-copy .quantity-offer-detail>div{font-size:11px}}

 /* Checkout only: delivery first, amounts next, no overlaid Pay action. */
 .cart-intro{margin:7px 0 6px;padding-bottom:5px}
 .cart-intro .cart-continue,.cart-back-shop{min-height:44px}
 .cart-count-line{justify-content:flex-end;margin:0 0 5px;font-size:11px}
 .cart-editorial-layout{gap:10px}
 .cart-editorial-items,.cart-summary-editorial{padding:12px;border-radius:12px;box-shadow:none}
 .cart-section-heading{align-items:center;padding:0 0 5px}
 .cart-section-heading h2{font:750 19px/1.2 Inter,ui-sans-serif,system-ui,sans-serif;margin:0}
 .cart-product-editorial{padding:8px 0;gap:9px;align-items:flex-start}
 .cart-product-art{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
 .cart-product-art img{min-width:0;min-height:0;max-width:100%;max-height:100%;object-fit:contain}
 .cart-product-editorial .cart-product-info{padding:0;min-width:0}
 .cart-product-editorial .cart-product-info strong{font:700 15px/1.2 Inter,ui-sans-serif,system-ui,sans-serif;margin-top:3px;overflow-wrap:anywhere}
 .cart-product-editorial .cart-product-info>small{margin-top:3px;line-height:1.3;overflow-wrap:anywhere}
 .cart-product-controls{flex-wrap:wrap;gap:6px;padding-top:5px}
 .cart-quantity button{width:44px;height:44px;min-width:44px}
 .cart-remove{min-height:44px;min-width:44px;padding:4px 5px}
 .cart-product-subtotal{min-width:0;white-space:normal;overflow-wrap:anywhere;text-align:right}
 .cart-back-shop{padding:4px 7px;margin-top:3px}
 .cart-summary-editorial>h2{font:750 21px/1.2 Inter,ui-sans-serif,system-ui,sans-serif;margin:0 0 6px}
 .checkout-delivery,.checkout-totals{min-width:0;display:grid;gap:5px}
 .checkout-delivery{padding:0 0 8px;border-bottom:1px solid var(--store-border)}
 .checkout-delivery .delivery-heading{margin:0;gap:6px;min-height:28px}
 .checkout-delivery .delivery-heading h3{font-size:15px;line-height:1.2}
 .checkout-delivery .cart-continue{min-width:44px;min-height:44px;padding:4px 9px;font-size:12px}
 .checkout-delivery .saved-delivery-card{padding:8px 10px;line-height:1.35;font-size:13px;overflow-wrap:anywhere}
 .checkout-delivery .saved-delivery-card p{margin:2px 0}
 .cart-summary-editorial .checkout-fields{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:0;min-width:0}
 .cart-summary-editorial .checkout-fields label{display:grid;gap:3px;margin:0;min-width:0;font-size:12px;line-height:1.2}
 .cart-summary-editorial .checkout-fields input,.cart-summary-editorial .checkout-fields select{display:block;width:100%;min-width:0;min-height:44px;margin:0;padding:7px 9px;font-size:16px;line-height:1.2;border-radius:9px}
 .cart-summary-editorial .checkout-fields .same-whatsapp-choice{display:flex;align-items:center;gap:7px;min-height:44px;align-self:end;cursor:pointer}
 .cart-summary-editorial .checkout-fields .same-whatsapp-choice input{width:20px;min-width:20px;height:20px;min-height:20px;padding:0;accent-color:var(--store-accent,#c2410c)}
 .cart-summary-editorial .checkout-fields .location-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;min-width:0}
 .checkout-totals{gap:0;margin-top:6px}
 .checkout-totals .cart-total,.checkout-totals .cart-line{padding:5px 0;margin:0;gap:6px;line-height:1.25;flex-wrap:wrap}
 .checkout-totals .cart-total strong,.checkout-totals .cart-line b{min-width:0;overflow-wrap:anywhere}
 .checkout-totals .cart-total strong{font-size:16px}
 .checkout-totals .payable{padding:7px 0;margin-top:2px}
 .checkout-totals .payable strong{font-size:21px}
 .cart-summary-editorial .cart-secure-note{margin:4px 0 6px;padding:7px 9px;gap:6px;border-radius:8px}
 .cart-summary-editorial .checkout-legal-note{margin:6px 0;font-size:11px;line-height:1.45;overflow-wrap:anywhere}
 .cart-summary-editorial .cart-fulfilment-note{display:block;margin:7px 0 6px;font-size:11px;line-height:1.35;color:var(--store-muted)}
 .cart-summary-editorial .checkout-action{position:static;bottom:auto;z-index:auto;margin:0;padding:0;border:0;border-radius:0;box-shadow:none;background:transparent}
 .cart-summary-editorial .checkout-action .cart-pay-button{margin:0;min-height:48px;font-size:15px}
 @media(max-width:760px){
  .cart-editorial-layout{gap:8px}
  .cart-editorial-items,.cart-summary-editorial{padding:10px}
  .cart-product-editorial{display:grid;grid-template-columns:64px minmax(0,1fr) auto;gap:7px}
  .cart-product-art{width:64px;height:76px}
  .cart-product-editorial .cart-product-info strong{font-size:14px}
  .cart-product-subtotal{font-size:12px}
 }
 @media(max-width:390px){
  .cart-product-editorial{grid-template-columns:60px minmax(0,1fr)}
  .cart-product-art{width:60px;height:72px}
  .cart-product-subtotal{grid-column:2;justify-self:end;padding:0;margin:0}
 }
 @media(max-width:360px){.cart-summary-editorial .checkout-fields .location-fields{grid-template-columns:minmax(0,1fr)}}
 /* Compact Home reorders only: preserve the same product and price functions. */
 .brand>span{overflow:hidden}
 .brand>span img{display:block;width:100%;height:100%;object-fit:contain;border-radius:inherit}
 .home-greeting-bar{padding:clamp(10px,1.5vw,18px);margin:10px 0 8px;border-radius:15px}
 .home-greeting-bar strong{font-size:clamp(20px,2.5vw,30px);line-height:1.15;margin:4px 0 2px}
 .home-greeting-bar .primary{min-height:44px}
 .home-search-shortcut{min-height:44px;padding:8px 12px;margin-bottom:10px}
 .home-recent-section{margin-bottom:18px}
 .home-recent-section .home-section-heading{min-height:44px;align-items:center;gap:8px;margin-bottom:6px}
 .home-recent-section .home-section-heading h2{font-size:clamp(20px,2.6vw,26px);line-height:1.2;margin:0}
 .home-recent-section .home-section-heading p{font-size:12px;line-height:1.3}
 .home-rail-actions{display:flex;align-items:center;gap:4px;flex:none}
 .home-rail-actions button{width:44px;height:44px;padding:0;border:1px solid var(--store-border);border-radius:10px;background:#fff;color:var(--store-primary);font-size:25px;line-height:1;display:grid;place-items:center}
 .home-rail-actions button:disabled{opacity:.4;cursor:default}
 .home-product-rail{grid-auto-columns:minmax(238px,300px);grid-template-rows:auto;align-items:start;gap:8px;margin-right:0;padding:2px 2px 8px;scroll-padding:2px;min-width:0}
 .home-product-card{grid-template-columns:76px minmax(0,1fr);gap:8px;padding:9px;align-self:start;border-radius:12px;box-shadow:none}
 .home-product-image{width:76px;height:88px;border-radius:9px}
 .home-product-placeholder{font-size:35px}
 .home-product-details{padding:0;gap:3px;width:100%;min-width:0}
 .home-product-details>small{display:block;max-width:100%;font-size:10px;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.2px}
 .home-product-name{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;max-width:100%;width:100%;min-width:0;min-height:34px;max-height:37px;margin:0;padding:0;text-align:left;font-size:14px;line-height:1.25;white-space:normal;border:0}
 .home-product-price{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 5px;min-width:0;width:100%;margin:0;line-height:1.2}
 .home-product-price strong{font-size:17px;line-height:1.2;overflow-wrap:anywhere;min-width:0}
 .home-product-price>span,.home-product-price del{font-size:11px;line-height:1.2;overflow-wrap:anywhere}
 .home-product-price del{flex-basis:100%}
 .home-add-button{min-height:44px;margin:3px 0 0;padding:6px 8px;font-size:13px;border-radius:9px}
 .home-product-details .compact-quantity{width:100%;min-height:44px;display:flex;justify-content:space-between;gap:5px;margin:3px 0 0;padding:0;box-sizing:border-box}
 .home-product-details .compact-quantity button{width:44px;height:44px;flex:none}
 @media(max-width:760px){
  .home-greeting-bar{padding:10px 12px;margin:6px 0 8px;gap:8px}
  .home-greeting-bar strong{font-size:20px}
  .home-product-rail{grid-auto-columns:clamp(232px,76vw,290px);gap:8px;margin-right:0;padding-right:2px}
  .home-product-card{grid-template-columns:72px minmax(0,1fr);padding:8px;gap:7px}
  .home-product-image{width:72px;height:84px}
 }

 /* Purchase history presentation: all status/filter/amount decisions remain unchanged. */
 .orders-hero{margin:4px 0 6px;padding-bottom:5px;min-width:0}
 .orders-refresh{min-height:44px;padding:6px 12px}
 .orders-hero h1{font-size:clamp(23px,3vw,32px);line-height:1.2;letter-spacing:-.6px}
 .orders-overview{gap:5px;margin:0 0 7px}
 .orders-overview>div{padding:7px 8px;gap:2px;min-width:0}
 .orders-overview strong{font-size:22px;line-height:1.05;overflow-wrap:anywhere}
 .orders-overview small,.orders-overview span{line-height:1.2;overflow-wrap:anywhere}
 .orders-filter-section{margin-bottom:6px}
 .orders-filter-heading{margin:0;align-items:center;gap:10px}
 .orders-filter-heading>div{min-width:0}
 .orders-filter-heading h2{margin:0;font-size:17px;line-height:1.15}
 .orders-filter-heading>div>small{font-size:11px;color:var(--store-muted)}
 .orders-filter-heading .orders-filter-select{width:min(58%,250px);margin:0;min-width:0;min-height:44px;padding:7px 9px;font-size:16px}
 .orders-list-premium{gap:8px;align-items:start}
 .customer-order-premium{min-width:0;padding:11px;border-radius:12px}
 .premium-order-top{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);align-items:start;gap:10px;padding-bottom:6px}
 .premium-order-reference .orders-eyebrow{font-size:10px;line-height:1.2;letter-spacing:.5px;overflow-wrap:anywhere}
 .premium-order-reference>strong{margin:3px 0 2px;font-size:15px;line-height:1.25}
 .premium-order-reference>small,.premium-order-amount>small,.premium-payment-state,.premium-history-note{font-size:11px;line-height:1.25;overflow-wrap:anywhere}
 .premium-order-amount{min-width:0;white-space:normal}
 .premium-order-amount>strong{font-size:17px;line-height:1.2;margin:0;overflow-wrap:anywhere}
 .premium-order-amount>small{margin-top:3px}
 .premium-order-status-row{gap:4px 8px;padding:6px 0}
 .premium-order-status{max-width:100%;padding:5px 8px;line-height:1.25;overflow-wrap:anywhere}
 .premium-order-status i{flex:none}
 .premium-progress{gap:6px 4px;margin:3px 0 7px;padding:8px 5px}
 .premium-progress-step{gap:4px}
 .premium-progress-step>span{width:21px;height:21px;font-size:10px}
 .premium-progress-step>small{font-size:11px;line-height:1.2;overflow-wrap:anywhere}
 .premium-progress-step.current>small{font-weight:800;color:var(--store-ink)}
 .premium-tracking{gap:7px 16px;margin:0 0 6px;padding:8px 10px}
 .premium-tracking>div{min-width:0;gap:2px}
 .premium-tracking small{font-size:10px;letter-spacing:.4px}
 .premium-tracking strong{font-size:12px;overflow-wrap:anywhere}
 .premium-order-note,.premium-purchase-location{margin:3px 0 5px;font-size:12px;line-height:1.3}
 .premium-order-actions{margin-top:2px}
 .premium-order-actions>button{min-height:44px}
 .premium-invoice-details{padding:10px;margin-top:7px;overflow-wrap:anywhere}
 .premium-invoice-details .invoice-item{gap:8px;min-width:0}
 .premium-invoice-details .invoice-item>div,.premium-invoice-details .invoice-item>b{min-width:0;overflow-wrap:anywhere}
 .orders-empty{padding:18px 14px;margin:6px 0 14px}
 .orders-empty-mark{width:38px;height:38px;margin-bottom:8px;font-size:21px;border-radius:11px;box-shadow:none}
 .orders-empty h2{font:750 21px/1.2 Inter,ui-sans-serif,system-ui,sans-serif}
 .orders-shop-button{min-height:44px}
 @media(min-width:900px){.orders-list-premium{grid-template-columns:repeat(2,minmax(0,1fr))}}
 @media(max-width:760px){.orders-overview>div{padding:6px;gap:2px}.orders-overview small{font-size:11px}.orders-overview span{font-size:10px}.orders-overview strong{font-size:21px}.premium-progress{grid-template-columns:repeat(4,minmax(0,1fr))}.premium-order-reference>strong{font-size:14px}}
 .new-year-discovery-price{display:grid;gap:1px;min-width:0;line-height:1.2;color:var(--store-primary)}
 .new-year-discovery-price>strong{font-size:clamp(15px,2vw,19px);font-weight:800;overflow-wrap:anywhere}
 .new-year-discovery-price small{font-size:11px;color:var(--store-muted);overflow-wrap:anywhere}
 .new-year-discovery-price>small{font-weight:650}
 .home-product-details .new-year-discovery-price{gap:0}
 .home-product-details .new-year-discovery-price>strong{font-size:16px}
</style>

