<script lang="ts">
  import { onMount } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { auth,functions } from '../../services/firebase/client';
  let {actorUid}:{actorUid:string}=$props();
  type Review={state:'review';reference:string;reviewToken:string;amountPaise:100;currency:'INR';ownerPhoneLast4:string;realPayment:true;notSale:true;orderCollectionEnabled:false};
  type Pending={uid:string;reference:string;reviewToken:string};
  const callable='manageWhatsAppOwnerPaymentLinkVerification';
  const safeRef=(v:unknown):v is string=>typeof v==='string'&&/^wwt_[a-f0-9]{30}$/.test(v);
  const safeToken=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  const key=()=> 'ww-owner-inr1-pending-v1:'+actorUid;
  const live=()=>mounted&&auth?.currentUser?.uid===actorUid;
  const readPending=():Pending|null=>{try{const p=JSON.parse(sessionStorage.getItem(key())||'null');return p?.uid===actorUid&&safeRef(p.reference)&&safeToken(p.reviewToken)?p:null;}catch{return null;}};
  let mounted=false,open=$state(false),busy=$state(false),status=$state(''),review=$state<Review|null>(null),pending=$state<Pending|null>(null),link=$state(''),error=$state(''),notice=$state('');
  onMount(()=>{mounted=true;pending=readPending();return()=>{mounted=false;};});
  const clear=(ref:string)=>{const existing=readPending();if(existing?.reference===ref){try{sessionStorage.removeItem(key());}catch{/* retain in memory if cleanup failed */}}pending=null;review=null;link='';};
  const errorText=(e:unknown)=>{const code=String((e as {code?:string})?.code??'');if(/permission-denied|unauthenticated/.test(code))return 'Owner access or verified phone context is not available.';if(/failed-precondition/.test(code))return 'Verification is not enabled, the signed owner message is no longer fresh, or this verification already exists. Check status; do not make another payment.';return 'The request could not be confirmed. Check status or recover the exact request; do not start another payment.';};
  function urlOf(v:unknown){return typeof v==='string'&&/^https:\/\/rzp\.io\/(?:i|rzp)\/[A-Za-z0-9]{4,80}$/.test(v)?v:'';}
  function applyStatus(d:any){
    if(!d||d.notSale!==true||d.orderCollectionEnabled!==false||!['not_created','create_reserved','create_unknown','link_created','verified_capture','captured_review'].includes(d.state))throw Error('Unverified response');
    if(d.state!=='not_created'&&(!safeRef(d.reference)||d.amountPaise!==100||d.currency!=='INR'))throw Error('Unverified amount');
    if(pending&&d.state!=='not_created'&&pending.reference!==d.reference)throw Error('Different reference');
    status=d.state;
    if(['verified_capture','captured_review'].includes(status)){clear(d.reference);notice='₹1 capture recorded. Accounting review is required; this is not a sale.';}
    else if(status!=='link_created')link='';
  }
  async function check(){
    if(!live()||busy||!functions)return;busy=true;error='';
    try{const result=await httpsCallable(functions,callable)({action:'status'});if(!live())return;applyStatus(result.data);}
    catch(e){if(live())error=errorText(e);}finally{if(live())busy=false;}
  }
  async function toggle(){open=!open;if(open&&!status&&!busy)await check();}
  async function getReview(){
    if(!live()||busy||!functions||pending||status!=='not_created')return;busy=true;error='';review=null;
    try{const {data}=await httpsCallable(functions,callable)({action:'review'});if(!live())return;const d=data as Review;
      if(d?.state!=='review'||d.amountPaise!==100||d.currency!=='INR'||d.realPayment!==true||d.notSale!==true||d.orderCollectionEnabled!==false||!safeRef(d.reference)||!safeToken(d.reviewToken)||!/^\d{4}$/.test(d.ownerPhoneLast4))throw Error('Unverified review');
      review=d;
    }catch(e){if(live())error=errorText(e);}finally{if(live())busy=false;}
  }
  async function create(retry=false){
    if(!live()||busy||!functions||status==='verified_capture'||status==='captured_review'||status==='expired')return;
    let p=retry?pending:review&&status==='not_created'&&!pending?{uid:actorUid,reference:review.reference,reviewToken:review.reviewToken}:null;
    if(!p||p.uid!==actorUid||!safeRef(p.reference)||!safeToken(p.reviewToken))return;
    if(!retry){try{sessionStorage.setItem(key(),JSON.stringify(p));const saved=readPending();if(saved?.reference!==p.reference||saved.reviewToken!==p.reviewToken)throw Error('Not saved');}catch{error='Could not secure exact recovery in this browser. No payment link was requested.';return;}pending=p;review=null;}
    else {const saved=readPending();if(saved?.reference!==p.reference||saved.reviewToken!==p.reviewToken){error='The exact recovery record is unavailable. Check status; do not recreate the payment.';return;}}
    busy=true;error='';notice='';link='';
    try{const {data}=await httpsCallable(functions,callable)({action:'create',confirmed:true,reviewToken:p.reviewToken});if(!live())return;const d=data as any;
      if(!d||d.notSale!==true||d.reference!==p.reference||!['link_created','create_unknown','create_reserved','review','expired','verified_capture','captured_review'].includes(d.state))throw Error('Unverified response');
      status=d.state;
      if(d.state==='link_created'){const url=urlOf(d.url);if(!url)throw Error('Unverified link');link=url;notice='Link created. You choose whether to open it and pay ₹1.';}
      else if(d.state==='verified_capture'||d.state==='captured_review'){clear(p.reference);notice='₹1 capture recorded. Accounting review is required; this is not a sale.';}
      else if(d.state==='expired'){notice='The link has expired. Check capture status; do not generate another payment.';}
      else {notice='The link outcome needs verification. Recover this same request only; no second link is requested.';}
    }catch(e){if(live()){status='create_unknown';error=errorText(e);}}finally{if(live())busy=false;}
  }
  async function copyLink(){if(!link||!live())return;try{await navigator.clipboard.writeText(link);if(live())notice='Secure link copied.';}catch{if(live())notice='Copy the visible secure link manually.';}}
</script>
<section class="owner-verification">
  <button type="button" class="opener" aria-expanded={open} onclick={toggle}><span><strong>Owner payment verification</strong><small>One real ₹1 test · not a sale</small></span><span aria-hidden="true">{open?'−':'+'}</span></button>
  {#if open}
  <div class="content">
    <p class="caption">Verify the Razorpay connection using your own signed WhatsApp identity. This does not activate customer ordering, send a message or create a sale.</p>
    {#if status==='not_created'&&!pending&&!review}<button type="button" disabled={busy} onclick={getReview}>Review ₹1 test</button>{/if}
    {#if review}
      <div class="review"><strong>₹1.00 INR · real payment</strong><span>Verified WhatsApp ···· {review.ownerPhoneLast4}</span><span>No sale, stock, invoice or fulfilment.</span><button type="button" disabled={busy} onclick={()=>create(false)}>Confirm and create one ₹1 link</button></div>
    {/if}
    {#if pending&&!['verified_capture','captured_review','expired'].includes(status)&&!link}<div class="review"><strong>Exact request recovery</strong><small>Do not generate another payment. Recover the original request only.</small><button type="button" disabled={busy} onclick={()=>create(true)}>Recover same request</button></div>{/if}
    {#if !pending&&['create_reserved','create_unknown','link_created'].includes(status)}<p role="status">A verification already exists. The original recovery record is not available in this session. Check status only; do not create another payment.</p>{/if}
    {#if link}<div class="review"><strong>Payment link ready</strong><a href={link} target="_blank" rel="noopener noreferrer">Open secure Razorpay link</a><button type="button" class="secondary" onclick={copyLink}>Copy link</button><small class="url">{link}</small></div>{/if}
    {#if status==='verified_capture'}<div class="capture">₹1 payment verified</div>{:else if status==='captured_review'}<div class="capture">₹1 capture recorded · review required</div>{:else if status==='expired'}<div class="capture">Link expired · check payment status</div>{/if}
    {#if notice}<p class="message" role="status">{notice}</p>{/if}
    {#if error}<p class="message error" role="alert">{error}</p>{/if}
    <button type="button" class="secondary" disabled={busy} onclick={check}>{busy?'Checking…':'Check payment status'}</button>
  </div>
  {/if}
</section>
<style>
 .owner-verification{border:1px solid var(--border,#dbe4da);border-radius:12px;background:var(--surface,#fff);min-width:0;overflow:hidden}
 .opener{width:100%;display:flex;justify-content:space-between;text-align:left;align-items:center;gap:.5rem;background:transparent;color:inherit;padding:12px;border:0;min-height:52px;cursor:pointer}
 .opener span:first-child{display:grid;gap:3px;min-width:0}.opener small,.content small{font-size:12px;color:var(--text-muted,#52665b)}
 .content{display:grid;gap:9px;padding:0 12px 12px;min-width:0}.content p{margin:0;line-height:1.45;font-size:13px}
 .caption{color:var(--text-muted,#52665b)}.content button,.content a{min-height:44px;border-radius:9px;padding:8px 12px;display:flex;align-items:center;justify-content:center;text-align:center;background:#176744;color:white;font-weight:650;border:1px solid #176744;cursor:pointer;white-space:normal;overflow-wrap:anywhere;text-decoration:none}
 .content button:disabled{opacity:.55;cursor:not-allowed}.content .secondary{background:transparent;color:inherit;border-color:var(--border,#ced8ce)}
 .review{display:grid;gap:7px;padding:10px;border-radius:9px;background:var(--surface-2,#f0f5f0);font-size:13px;min-width:0}.review strong{font-size:15px}.url{overflow-wrap:anywhere}
 .capture{padding:9px;border-radius:8px;background:#e4f4e8;color:#11643c;font-weight:700}.error{color:#a32323}
</style>
