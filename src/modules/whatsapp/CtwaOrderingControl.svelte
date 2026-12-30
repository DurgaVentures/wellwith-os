<script lang="ts">
  import { onMount } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { collection, getDocsFromServer, limit, query, where } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  let {actorUid}: {actorUid:string} = $props();
  const prefill='Hi, I want to order WELLWITH Sea Buckthorn.';
  const welcome='ನಮಸ್ಕಾರ! 🌿 Welcome to WELLWITH Store!\nSea Buckthorn order ಮಾಡಬೇಕಾ? Order details ಇಲ್ಲೇ confirm ಮಾಡಿ. Secure paymentಗಾಗಿ Razorpay link ಕಳುಹಿಸುತ್ತೇವೆ.';
  const buttons=['Order Now','Product Info','Talk to Us'];
  const labels:Record<string,string>={
    release_disabled:'Razorpay payment-link ordering is not activated yet.',
    payment_link_not_ready:'Razorpay payment-link verification is pending.',
    provider_proof_unavailable:'The payment provider, merchant and WhatsApp Pay Now proof need verification.',
    provider_reachability_stale:'The scoped payment connection check needs refreshing before activation.',
    product_mapping_unverified:'The exact active product needs review.',
    campaign_offer_unverified:'Review and save the exact Pulp campaign offer first.',
    product_identity_review:'The exact product identity needs review.',
    configuration_disabled:'The protected payment configuration is off.',
    offer_floor_review:'The current selling price or minimum price needs review.',
    crm_workflow_not_ready:'Enable the existing reviewed CRM lead automation first.',
    invalid_scope:'The verified WhatsApp line or product scope does not match.',
    ad_activation_review_required:'Review the exact approved Meta ad before enabling ordering.',
    other_payment_mode_active:'A different protected payment mode is active. It requires separate review.'
  };
  const runLabels:Record<string,string>={
    incoming_history_review:'Existing conversation or manual support needs review; no automatic welcome sent.',
    incoming_staff_held:'Known staff or staff identity review; no automatic welcome sent.',
    incoming_opt_out:'Customer requested no messages; welcome suppressed.',
    exact_ad_click_held:'Exact ad received; click token missing or invalid (older diagnostic).',
    exact_ad_click_missing_held:'Exact ad received; Meta click token missing.',
    exact_ad_click_length_held:'Exact ad received; Meta click token exceeds the safe size limit.',
    exact_ad_click_format_held:'Exact ad received; Meta click token format invalid.'
  };
  type Choice={adId:string;productId:string;sku:string};
  type OfferSummary={mrpPaise:number;prepaidPaise:number;revision:number};
  type CampaignOffer={productId:string;productName:string;productRevision:string;offerVersion:number;reviewToken:string;mrpPaise:number;discountPaise:number;prepaidPaise:number;floorPaise:number;alreadyReviewed:boolean;collectionEnabled:boolean;codEnabled:boolean};
  type OfferSave={action:'save';confirmed:true;expectedOfferVersion:number;expectedProductRevision:string;reviewToken:string};
  type OfferPending={uid:string;payload:OfferSave};
  type Status={paymentMode:'razorpay_link';offer?:OfferSummary;enabled:boolean;version:number;adId:string;productId:string;sku:string;copy:string;prefill:string;buttons:string[];prepaidOnly:boolean;readiness?:string;recent?:Array<{state:string;stage:string;createdAt:string}>;recentRuns?:Array<{result:string;createdAt:string}>};
  type Review=Status&{proposal:Choice;ready:boolean;blocker:string;reviewHash?:string;expectedVersion:number};
  type Mutation={action:'enable';expectedVersion:number;requestId:string;reviewHash:string;adId:string;productId:string;sku:string}|{action:'disable';expectedVersion:number;requestId:string};
  type Pending={uid:string;payload:Mutation};
  const numeric=(v:string)=>/^[1-9]\d{0,31}$/.test(v);
  const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
  const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  const version=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
  const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
  const key=()=> 'ww-ctwa-ordering-pending-v1:'+actorUid;
  const offerKey=()=> 'ww-ctwa-offer-pending-v1:'+actorUid;
  const money=(n:number)=>'₹'+(n/100).toLocaleString('en-IN',{maximumFractionDigits:2});
  const validOfferSummary=(o:unknown):o is OfferSummary=>{const x=o as OfferSummary|undefined;return !!x&&version(x.mrpPaise)&&version(x.prepaidPaise)&&version(x.revision)&&x.revision>0&&x.mrpPaise===84900&&x.prepaidPaise===74900;};
  let mounted=false, generation=0;
  let open=$state(false), busy=$state(false), checking=$state(false), productChecking=$state(false), status=$state<Status|null>(null), review=$state<Review|null>(null), product=$state<{id:string;name:string}|null>(null);
  let campaignOffer=$state<CampaignOffer|null>(null),offerPending=$state<OfferPending|null>(null),offerBusy=$state(false),offerMessage=$state('');
  let connectionBusy=$state(false), connectionMessage=$state(''), connectionState=$state(''), connectionReview=$state<{uid:string;token:string;offerVersion:number}|null>(null);
  let activationBusy=$state(false),activationMessage=$state(''),activationState=$state(''),activationAdId=$state(''),activationRelease=$state(false),activationReview=$state<{uid:string;adId:string;token:string}|null>(null);
  let adId=$state(''), selectedId=$state(''), statusError=$state(''), productError=$state(''), message=$state(''), pending=$state<Pending|null>(null), storageBlocked=$state(false), touched=$state(false);
  const locked=$derived(busy||offerBusy||connectionBusy||activationBusy||!!pending||!!offerPending||storageBlocked);
  // The staging endpoint deliberately rejects enabled configurations. Only the
  // separate exact-ad activation receipt/status can establish this display state.
  const exactActivation=$derived(activationState==='enabled'&&activationRelease&&numeric(activationAdId));
  const activationMatchesEnrollment=$derived(exactActivation&&status?.enabled===true&&status.adId===activationAdId);
  const canReview=$derived(!!status&&!!product&&selectedId===product.id&&campaignOffer?.alreadyReviewed===true&&campaignOffer.productId===product.id&&numeric(adId)&&!locked&&!checking&&!productChecking);
  const canEnable=$derived(canReview&&review?.ready===true&&validOfferSummary(review.offer)&&hex(review.reviewHash)&&review.expectedVersion===status?.version&&review.proposal.adId===adId&&review.proposal.productId===selectedId&&review.proposal.sku==='pulp'&&!status?.enabled);
  function current(uid:string,seq:number){return mounted&&actorUid===uid&&auth?.currentUser?.uid===uid&&seq===generation;}
  function usable(){return mounted&&!!actorUid&&auth?.currentUser?.uid===actorUid&&!!functions;}
  function validStatus(s:any):s is Status{return !!s&&s.paymentMode==='razorpay_link'&&typeof s.enabled==='boolean'&&version(s.version)&&typeof s.adId==='string'&&typeof s.productId==='string'&&typeof s.sku==='string'&&s.prepaidOnly===true&&s.copy===welcome&&s.prefill===prefill&&Array.isArray(s.buttons)&&s.buttons.length===3&&s.buttons.every((x:unknown,i:number)=>x===buttons[i]);}
  function validPending(p:any):p is Pending{
    if(!p||p.uid!==actorUid||!p.payload||!version(p.payload.expectedVersion)||!uuid(p.payload.requestId))return false;
    const q=p.payload,k=Object.keys(q).sort().join(',');
    return q.action==='disable'?k==='action,expectedVersion,requestId':q.action==='enable'&&k==='action,adId,expectedVersion,productId,requestId,reviewHash,sku'&&typeof q.adId==='string'&&numeric(q.adId)&&id(q.productId)&&q.sku==='pulp'&&hex(q.reviewHash);
  }
  function validCampaignOffer(x:any):x is CampaignOffer{return !!x&&id(x.productId)&&typeof x.productName==='string'&&hex(x.productRevision)&&version(x.offerVersion)&&hex(x.reviewToken)&&x.mrpPaise===84900&&x.discountPaise===10000&&x.prepaidPaise===74900&&version(x.floorPaise)&&x.floorPaise>0&&x.floorPaise<=x.prepaidPaise&&typeof x.alreadyReviewed==='boolean'&&x.collectionEnabled===false&&x.codEnabled===false;}
  function validOfferPending(x:any):x is OfferPending{const q=x?.payload;return x?.uid===actorUid&&q?.action==='save'&&q.confirmed===true&&version(q.expectedOfferVersion)&&hex(q.expectedProductRevision)&&hex(q.reviewToken)&&Object.keys(q).sort().join(',')==='action,confirmed,expectedOfferVersion,expectedProductRevision,reviewToken';}
  function readPending(){try{const raw=sessionStorage.getItem(key());if(raw){const p=JSON.parse(raw);if(!validPending(p))throw Error('Invalid pending request');pending=p;}const offerRaw=sessionStorage.getItem(offerKey());if(offerRaw){const p=JSON.parse(offerRaw);if(!validOfferPending(p))throw Error('Invalid saved offer request');offerPending=p;}if(pending&&offerPending)throw Error('Conflicting pending requests');}catch{storageBlocked=true;message='A saved request needs review. Do not submit another activation.';}}
  async function offerCall(data:unknown){if(!functions)throw Error('Offer service unavailable.');return (await httpsCallable(functions,'manageWhatsAppPulpCampaignOffer',{timeout:20000})(data)).data;}
  async function reviewOffer(){
    if(!usable()||busy||offerBusy||pending||offerPending||storageBlocked||!product)return;
    const uid=actorUid,seq=generation;offerBusy=true;offerMessage='';campaignOffer=null;review=null;
    try{const x=await offerCall({action:'review'});if(!current(uid,seq))return;if(!validCampaignOffer(x)||x.productId!==product?.id)throw Error('Exact Pulp offer not verified.');campaignOffer=x;}
    catch(e){if(current(uid,seq))offerMessage=/failed-precondition/.test(errorCode(e))?'Product Master must have verified MRP ₹849 and minimum online price at or below ₹749. Review the actual product.':'Could not verify the current Pulp offer. Retry.';}
    finally{if(current(uid,seq))offerBusy=false;}
  }
  function saveOffer(){
    if(!usable()||locked||checking||!status||status.enabled||!campaignOffer||campaignOffer.alreadyReviewed||campaignOffer.productId!==product?.id)return;
    const payload:OfferSave={action:'save',confirmed:true,expectedOfferVersion:campaignOffer.offerVersion,expectedProductRevision:campaignOffer.productRevision,reviewToken:campaignOffer.reviewToken},p={uid:actorUid,payload};
    try{sessionStorage.setItem(offerKey(),JSON.stringify(p));offerPending=p;}catch{storageBlocked=true;offerMessage='Could not preserve the exact offer request. No change was requested.';return;}void retryOffer();
  }
  async function retryOffer(){
    if(!usable()||storageBlocked||offerBusy||busy||!offerPending||!validOfferPending(offerPending))return;
    const uid=actorUid,seq=generation,p=offerPending;let confirmedSave=false;offerBusy=true;offerMessage='';
    try{const x=await offerCall(p.payload) as {saved?:unknown;appliedOfferVersion?:unknown;collectionEnabled?:unknown;codEnabled?:unknown};if(!current(uid,seq))return;
      if(x.saved!==true||!version(x.appliedOfferVersion)||![p.payload.expectedOfferVersion,p.payload.expectedOfferVersion+1].includes(x.appliedOfferVersion)||x.collectionEnabled!==false||x.codEnabled!==false)throw Error('Offer response unverified.');
      if(sessionStorage.getItem(offerKey())!==JSON.stringify(p))throw Error('Offer marker changed.');
      sessionStorage.removeItem(offerKey());offerPending=null;confirmedSave=true;campaignOffer=null;review=null;offerMessage='Reviewed campaign offer saved. Ordering is not activated.';
    }catch(e){if(current(uid,seq)){const code=errorCode(e);if(/failed-precondition|invalid-argument/.test(code)){try{if(sessionStorage.getItem(offerKey())!==JSON.stringify(p))throw Error('Marker changed');sessionStorage.removeItem(offerKey());offerPending=null;campaignOffer=null;offerMessage='Offer was not applied. Review the exact current product again.';}catch{storageBlocked=true;offerMessage='Offer request marker needs review.';}}else offerMessage='Offer result unconfirmed. Retry this exact request, or return to its original authorized account.';}}
    finally{if(current(uid,seq)){offerBusy=false;if(confirmedSave&&!offerPending&&!storageBlocked&&product)void reviewOffer();}}
  }
  async function call(data:unknown){if(!functions)throw Error('Workflow service unavailable.');return (await httpsCallable(functions,'manageWhatsAppCtwaOrdering',{timeout:20000})(data)).data;}
  function errorCode(e:unknown){return typeof e==='object'&&e&&'code' in e?String(e.code):'';}
  async function loadStatus(){
    if(!usable()||checking)return;const uid=actorUid,seq=generation;checking=true;statusError='';review=null;
    try{const s=await call({action:'status'});if(!current(uid,seq))return;if(!validStatus(s))throw Error('Configuration response needs review.');status=s;
      if(!touched&&!pending&&numeric(s.adId))adId=s.adId;
    }catch(e){if(current(uid,seq)){status=null;statusError=/permission-denied|unauthenticated/.test(errorCode(e))?'Owner access could not be verified.':'Could not verify ordering status. Retry.';}}
    finally{if(current(uid,seq))checking=false;}
  }
  async function loadProduct(){
    if(!usable()||!db||productChecking)return;const uid=actorUid,seq=generation;productChecking=true;productError='';product=null;selectedId='';review=null;campaignOffer=null;
    try{const snap=await getDocsFromServer(query(collection(db,'products'),where('sku','==','pulp'),limit(2)));if(!current(uid,seq))return;
      if(snap.size!==1)throw Error('Exact product not unique.');
      const x=snap.docs[0],p=x.data();if(!id(x.id)||p.sku!=='pulp'||p.status!=='active'||typeof p.name!=='string'||!p.name.trim())throw Error('Product requires review.');
      product={id:x.id,name:p.name.trim()};selectedId=x.id;
    }catch{if(current(uid,seq))productError='The exact active Sea Buckthorn product could not be verified. Retry before review.';}
    finally{if(current(uid,seq))productChecking=false;}
  }
  async function connectionAction(action:'status'|'review'|'commit'){
    if(!usable()||connectionBusy||status?.enabled||busy||offerBusy||pending||offerPending||storageBlocked||!functions)return;
    const uid=actorUid,seq=generation,prior=connectionReview;
    if(action==='commit'&&(!prior||prior.uid!==uid||!hex(prior.token)))return;
    connectionBusy=true;connectionMessage='';
    try{
      const payload=action==='commit'?{action,confirmed:true,expectedVersion:0,reviewToken:prior!.token}:{action};
      const x=(await httpsCallable(functions,'manageWhatsAppPaymentLinkReadiness',{timeout:30000})(payload)).data as any;
      if(!current(uid,seq))return;
      if(action==='status'){
        if(!x||!['not_staged','staged_off','review_required'].includes(x.state)||x.collectionEnabled!==false)throw Error('Unverified connection');
        connectionState=x.state;connectionReview=null;
      }else if(action==='review'){
        if(!x||!hex(x.reviewToken)||x.expectedVersion!==0||x.ownerAmountPaise!==100||x.prepaidPaise!==74900||x.currency!=='INR'||x.signedCaptureVerified!==true||x.providerCheckRequired!==true||x.collectionEnabled!==false||!version(x.offerVersion))throw Error('Unverified connection proof');
        connectionReview={uid,token:x.reviewToken,offerVersion:x.offerVersion};connectionState='not_staged';
      }else{
        if(x?.saved!==true||x.version!==1||x.collectionEnabled!==false)throw Error('Connection result unverified');
        connectionReview=null;connectionState='staged_off';if(activationState==='not_staged')activationState='off';connectionMessage='Payment connection verified. Customer ordering remains off.';
      }
    }catch(e){if(current(uid,seq)){connectionMessage=action==='commit'?'Result not confirmed. Retry the exact reviewed connection, or check status. Do not activate ordering.':'Connection is not verified. Check the saved Pulp offer and the verified ₹1 test.';if(action==='review')connectionReview=null;}}
    finally{if(current(uid,seq))connectionBusy=false;}
  }
  async function activationAction(action:'status'|'review'|'commit'){
    if(!usable()||locked||!functions||action!=='status'&&(status?.enabled||!numeric(adId)))return;
    const uid=actorUid,seq=generation,selectedAd=adId,prior=activationReview;
    if(action==='commit'&&(!activationRelease||!prior||prior.uid!==uid||prior.adId!==selectedAd||!hex(prior.token)))return;
    activationBusy=true;activationMessage='';
    try{
      const payload=action==='status'?{action}:action==='review'?{action,adId:selectedAd}:{action,adId:selectedAd,confirmed:true,expectedActivationVersion:0,reviewToken:prior!.token};
      const x=(await httpsCallable(functions,'manageWhatsAppPaymentLinkActivation',{timeout:30000})(payload)).data as any;
      if(!current(uid,seq)||action!=='status'&&adId!==selectedAd)return;
      if(!x||typeof x.createSendReleaseEnabled!=='boolean'||x.captureReconciliationEnabled!==true||x.ctwaEnrollmentChanged!==false)throw Error('Unverified activation response');
      activationRelease=x.createSendReleaseEnabled;
      if(action==='status'){
        if(!['not_staged','off','enabled','review_required'].includes(x.state))throw Error('Unverified activation state');
        if(x.state==='enabled'&&(typeof x.reviewedAdId!=='string'||!numeric(x.reviewedAdId)))throw Error('Unverified activated ad');
        activationState=x.state;activationAdId=x.state==='enabled'?x.reviewedAdId:'';activationReview=null;
        if(x.state==='enabled'){connectionMessage='';connectionReview=null;if(!touched&&!status?.enabled)adId=x.reviewedAdId;}
      }else if(action==='review'){
        if(x.adId!==selectedAd||!hex(x.reviewToken)||x.expectedActivationVersion!==0||x.prepaidPaise!==74900||x.currency!=='INR')throw Error('Unverified exact ad review');
        activationReview={uid,adId:selectedAd,token:x.reviewToken};activationState='off';
      }else{
        if(x.saved!==true||x.activationVersion!==1)throw Error('Unverified activation result');
        activationReview=null;activationState='enabled';activationAdId=selectedAd;connectionMessage='';connectionReview=null;activationMessage='';
      }
    }catch(e){if(current(uid,seq)){const safe=['Existing OFF payment configuration requires review.','Verified owner payment proof requires review.','Immutable signed owner proof requires review.','Current reviewed Pulp offer changed.','Existing reviewed CRM workflow required.','Protected customer create/send release is OFF. No activation was saved.'];const detail=e instanceof Error&&safe.includes(e.message)?e.message:'';activationMessage=detail||(action==='commit'?'Activation result not confirmed. Check status or retry the exact reviewed ad.':'Unable to verify activation. Check the saved ₹1 connection, current Pulp offer, CRM workflow and exact ad ID.');if(action!=='commit'){activationReview=null;activationRelease=false;activationState='';activationAdId='';}}}
    finally{if(current(uid,seq))activationBusy=false;}
  }
  function toggle(){open=!open;if(open&&!status&&!checking){void loadStatus();void loadProduct();void activationAction('status');}}
  function refresh(){if(!locked){void loadStatus();void loadProduct();void activationAction('status');}}
  function changed(){touched=true;review=null;activationReview=null;activationMessage='';message='';}
  async function reviewChoice(){
    if(!canReview||!usable()||!product||!status)return;
    const uid=actorUid,seq=generation,choice={adId,productId:product.id,sku:'pulp'},expected=status.version;busy=true;review=null;message='';
    try{const r=await call({action:'review',...choice}) as Review;if(!current(uid,seq))return;
      if(!validStatus(r)||typeof r.ready!=='boolean'||typeof r.blocker!=='string'||!r.proposal||r.proposal.adId!==choice.adId||r.proposal.productId!==choice.productId||r.proposal.sku!==choice.sku||r.expectedVersion!==expected||r.version!==expected||r.ready&&(!hex(r.reviewHash)||!validOfferSummary(r.offer)))throw Error('Review changed. Refresh status.');
      status=r;review=r;
    }catch(e){if(current(uid,seq)){review=null;message=/permission-denied|unauthenticated/.test(errorCode(e))?'Owner access changed. Refresh before review.':'Review could not be verified. Refresh and retry.';}}
    finally{if(current(uid,seq))busy=false;}
  }
  function begin(action:'enable'|'disable'){
    if(!usable()||locked||!status||checking||action==='enable'&&!canEnable||action==='disable'&&!status.enabled)return;
    let requestId:string;try{requestId=crypto.randomUUID();}catch{message='Secure request ID unavailable. No change was requested.';return;}const expectedVersion=status.version;
    const payload:Mutation=action==='enable'?{action,expectedVersion,requestId,reviewHash:review!.reviewHash!,adId,productId:selectedId,sku:'pulp'}:{action,expectedVersion,requestId};
    const p={uid:actorUid,payload};
    try{sessionStorage.setItem(key(),JSON.stringify(p));pending=p;}catch{storageBlocked=true;message='Could not preserve an exact request. No change was requested.';return;}
    void retry();
  }
  async function retry(){
    if(!usable()||storageBlocked||!pending||busy||!validPending(pending))return;
    const uid=actorUid,seq=generation,p=pending;busy=true;message='';
    try{const r=await call(p.payload) as {enabled?:unknown;version?:unknown;replayed?:unknown;applied?:{enabled?:unknown;version?:unknown}};if(!current(uid,seq))return;
      const applied=r.replayed===true?r.applied:r;
      if(!applied||typeof applied.enabled!=='boolean'||applied.enabled!==(p.payload.action==='enable')||!version(applied.version)||applied.version!==p.payload.expectedVersion+1)throw Error('Activation response not exact.');
      const raw=sessionStorage.getItem(key());if(raw!==JSON.stringify(p))throw Error('Request marker changed.');
      sessionStorage.removeItem(key());pending=null;review=null;status=null;
      message=r.replayed===true?'Original request confirmed. Refreshing current status.':applied.enabled?'Configuration saved. Live readiness is still verified before every message.':'Ordering disabled.';
      // Server confirmation is already complete; a status-read failure cannot duplicate it.
      void loadStatus();
    }catch(e){if(current(uid,seq)){const code=errorCode(e);
      if(/failed-precondition|aborted|invalid-argument/.test(code)){
       try{if(sessionStorage.getItem(key())!==JSON.stringify(p))throw Error('Marker changed');sessionStorage.removeItem(key());pending=null;status=null;review=null;message='Change was not applied. Refresh and review the current configuration.';}
       catch{storageBlocked=true;message='Request marker needs review. Do not start another activation.';}
      }else message=/permission-denied|unauthenticated/.test(code)?'Owner access could not be verified. Keep the saved request for the original authorized account.':'Result not confirmed. Retry this exact request; do not start another activation.';
    }}finally{if(current(uid,seq))busy=false;}
  }
  onMount(()=>{mounted=true;generation++;readPending();if(pending||offerPending||storageBlocked)open=true;return()=>{mounted=false;generation++;};});
</script>
<section class="ctwa-card" aria-label="Prepaid ad orders">
  <button type="button" class="ctwa-head" aria-expanded={open} onclick={toggle}><span><strong>Prepaid ad orders</strong><small>Click-to-WhatsApp · Razorpay Pay Now · prepaid only</small></span><span class="ctwa-pill" class:configured={status?.enabled===true}>{status?.enabled?'Configured':status?'Off':'Not verified'}</span><span aria-hidden="true">{open?'▴':'▾'}</span></button>
  {#if open}
    <div class="ctwa-body">
      <p class="ctwa-note">Only a first enquiry with a signed referral from the exact approved ad can start ordering, even if the customer edits the prefilled text. Secure Razorpay payment-link capability must be verified before any automatic message. No store redirect or COD.</p>
      <div class="ctwa-status"><span>{checking?'Checking configuration…':status?.enabled?'Configured · readiness checked before each action':status?'Ordering is off':'Status not verified'}</span><button type="button" disabled={locked||checking||productChecking} onclick={refresh} aria-label="Refresh prepaid ordering">↻ Refresh</button></div>
      {#if statusError}<p role="alert" class="ctwa-error">{statusError}</p>{/if}
      {#if pending}<div class="ctwa-warning" role="status"><strong>Previous request needs confirmation</strong><p>Do not start another activation. Retry the exact saved request.</p><button type="button" disabled={busy||storageBlocked} onclick={()=>void retry()}>{busy?'Checking…':'Retry exact request'}</button></div>{/if}
      {#if storageBlocked||message}<p role="status" class="ctwa-note">{message}</p>{/if}
      <div class="ctwa-offer">
        <div class="ctwa-status"><strong>Pulp campaign offer</strong><button type="button" disabled={locked||productChecking||!product} onclick={()=>void reviewOffer()}>{offerBusy&&!offerPending?'Checking…':'Review offer'}</button></div>
        <small>Only the Pulp ad offer. No Product Master or storefront price changes.</small>
        {#if offerPending}<div role="status" class="ctwa-warning"><strong>Previous offer save needs confirmation</strong><button type="button" disabled={offerBusy||busy||storageBlocked} onclick={()=>void retryOffer()}>Retry exact offer save</button></div>{/if}
        {#if offerMessage}<p role="status">{offerMessage}</p>{/if}
        {#if campaignOffer}<div class="ctwa-prices"><span><small>MRP</small><strong>{money(campaignOffer.mrpPaise)}</strong></span><span><small>Prepaid ad price</small><strong>{money(campaignOffer.prepaidPaise)}</strong></span><span><small>Current floor</small><strong>{money(campaignOffer.floorPaise)}</strong></span></div>
          {#if campaignOffer.alreadyReviewed}<p role="status">Current campaign offer reviewed.</p>{:else}<button type="button" class="ctwa-primary" disabled={locked||status?.enabled!==false||checking} onclick={saveOffer}>Save reviewed offer</button>{/if}
        {/if}
      </div>
      <div class="ctwa-offer">
        <div class="ctwa-status"><strong>Payment connection</strong><button type="button" disabled={locked||status?.enabled===true} onclick={()=>void connectionAction('status')}>Check status</button></div>
        {#if exactActivation}
          <p role="status">Payment connection configured for ad {activationAdId}.</p>
          {#if status?.enabled&&!activationMatchesEnrollment}<p role="alert" class="ctwa-error">Configured ad differs from ordering configuration. Review before relying on automation.</p>{/if}
        {:else if status?.enabled}<p role="status">Exact payment connection status not verified. Check activation status.</p>
        {:else if connectionState==='staged_off'}<p role="status">Verified connection saved. Customer ordering is off.</p>
        {:else if connectionState==='review_required'}<p role="status">Saved connection requires review.</p>
        {:else if connectionReview?.uid===actorUid}<p>Verified ₹1 owner test · reviewed ₹749 Pulp offer. No customer payment or message will be sent.</p><button type="button" class="ctwa-primary" disabled={locked||status?.enabled===true} onclick={()=>void connectionAction('commit')}>Save verified connection</button>
        {:else}<small>Uses the completed ₹1 test and reviewed Pulp offer.</small><button type="button" disabled={locked||status?.enabled===true} onclick={()=>void connectionAction('review')}>Verify payment connection</button>{/if}
        {#if connectionMessage}<p role="status">{connectionMessage}</p>{/if}
      </div>
      <fieldset disabled={locked||checking||productChecking||!status}>
        <label>Specific Meta ad ID<input inputmode="numeric" maxlength="32" placeholder="Ad ID, not campaign ID" bind:value={adId} oninput={changed}/></label>
        <label>Verified product<select bind:value={selectedId} onchange={changed}><option value="">Choose product</option>{#if product}<option value={product.id}>{product.name} · 1 bottle</option>{/if}</select></label>
        {#if productError}<p role="alert" class="ctwa-error">{productError}</p>{/if}
      </fieldset>
      <details><summary>Review greeting and suggested ad prefill</summary><div class="ctwa-copy"><small>Ad prefilled message</small><p>{prefill}</p><small>Welcome message</small><p>{welcome}</p><div class="ctwa-buttons">{#each buttons as label}<span>{label}</span>{/each}</div></div></details>
      <div class="ctwa-offer">
        <div class="ctwa-status"><strong>Exact ad activation</strong><button type="button" disabled={locked} onclick={()=>void activationAction('status')}>Check activation status</button></div>
        <small>Uses the specific Meta ad ID above. This enables the payment connection only; prepaid ordering is a separate final step.</small>
        {#if exactActivation}
          {#if activationMatchesEnrollment}<p role="status">Configured for the enrolled ad. Live readiness is checked before each action.</p>
          {:else if activationAdId!==adId}<p role="alert" class="ctwa-error">Payment connection is configured for a different ad ({activationAdId}). Review the exact ad before opening ordering.</p>
          {:else}<p role="status">Payment connection configured for the reviewed ad. Review readiness before opening customer ordering.</p>{/if}
        {:else if activationState==='enabled'}<p role="alert" class="ctwa-error">Exact ad activation requires review. Protected collection release is not enabled.</p>
        {:else if status?.enabled}<p role="status">Exact enrolled ad activation requires verification.</p>
        {:else if activationState==='not_staged'}<p role="status">Save verified payment connection first.</p>
        {:else if activationReview?.uid===actorUid&&activationReview.adId===adId}
          <p>Ad {activationReview.adId} · ₹749 prepaid · reviewed.</p>
          {#if !activationRelease}<p role="status">Protected customer collection release is OFF. No activation can be saved yet.</p>{/if}
          <button type="button" class="ctwa-primary" disabled={locked||!activationRelease||status?.enabled===true} onclick={()=>void activationAction('commit')}>Confirm reviewed ad activation</button>
        {:else}<button type="button" disabled={locked||!numeric(adId)||status?.enabled===true} onclick={()=>void activationAction('review')}>Review exact ad activation</button>{/if}
        {#if activationMessage}<p role="status">{activationMessage}</p>{/if}
      </div>
      <div class="ctwa-actions"><button type="button" class="ctwa-primary" disabled={!canReview} onclick={()=>void reviewChoice()}>{busy&&!pending?'Checking…':'Review readiness'}</button>{#if status?.enabled}<button type="button" disabled={locked||checking} onclick={()=>begin('disable')}>Disable ordering</button>{/if}</div>
      {#if review}<div class="ctwa-review" class:ready={review.ready} role="status"><strong>{review.ready?'Exact configuration verified':'Not ready to activate'}</strong><p>{review.ready?'Enabling welcomes new or eligible returning signed incoming conversations for the verified product. Each explicitly confirmed order receives its own Razorpay link.':' '+(labels[review.blocker]??'The protected readiness check did not pass.')}</p>{#if review.ready&&review.offer}<p>Verified offer: MRP {money(review.offer.mrpPaise)} · prepaid {money(review.offer.prepaidPaise)}</p>{/if}{#if review.ready&&!status?.enabled}<button type="button" class="ctwa-primary" disabled={!canEnable} onclick={()=>begin('enable')}>Enable prepaid orders</button>{/if}</div>{/if}
      {#if (status?.recentRuns?.length??0)>0}<details class="ctwa-runs"><summary>Recent workflow results (last 20)</summary>{#if status?.recentRuns?.some(run=>run.result.startsWith('exact_ad_'))}<p class="ctwa-note">Signed ad enquiries held in this recent list: {status?.recentRuns?.filter(run=>run.result.startsWith('exact_ad_')).length??0}. No welcome sent for these held enquiries.</p>{/if}{#each status?.recentRuns??[] as run}<div><span>{runLabels[run.result]??run.result.replaceAll('_',' ')}</span><small>{run.createdAt?new Date(run.createdAt).toLocaleString():''}</small></div>{/each}</details>{/if}
    </div>
  {/if}
</section>
<style>
.ctwa-card{border:1px solid #dce7d9;background:#fff;border-radius:14px;overflow:hidden;color:#21382a;min-width:0}
.ctwa-card *{box-sizing:border-box}.ctwa-head{display:flex;align-items:center;gap:10px;width:100%;padding:12px;border:0;background:#fff;text-align:left;color:inherit;cursor:pointer;min-height:64px}.ctwa-head>span:first-child{flex:1;min-width:0}.ctwa-head strong,.ctwa-head small{display:block}.ctwa-head strong{font-size:15px}.ctwa-head small{font-size:11px;color:#607266;margin-top:3px}.ctwa-pill{font-size:11px;font-weight:700;background:#f0f3ee;border-radius:18px;padding:6px 9px;white-space:nowrap}.ctwa-pill.configured{background:#e0f1e4;color:#285c34}.ctwa-body{display:grid;gap:10px;padding:0 12px 12px}.ctwa-note,.ctwa-error,.ctwa-warning,.ctwa-review{margin:0;padding:10px;border-radius:10px;font-size:12px;line-height:1.45;background:#f4f7f2}.ctwa-error,.ctwa-warning{background:#fff0e6;color:#874016}.ctwa-warning p,.ctwa-review p{margin:5px 0}.ctwa-review{background:#fff4dc;color:#745518}.ctwa-review.ready{background:#e5f4e8;color:#285d35}.ctwa-status{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px}.ctwa-card button:not(.ctwa-head){min-height:44px;font:inherit;font-size:13px;font-weight:650;cursor:pointer;border:1px solid #dbe5d9;background:#fff;border-radius:10px;padding:8px 12px;color:#315a38}.ctwa-card button.ctwa-primary{background:#325a37;color:white;border-color:#325a37}.ctwa-card button:disabled{opacity:.55;cursor:not-allowed}.ctwa-card fieldset{border:0;padding:0;margin:0;min-width:0;display:grid;grid-template-columns:1fr 1fr;gap:9px}.ctwa-card label{display:grid;gap:5px;font-size:12px;font-weight:650;min-width:0}.ctwa-card input,.ctwa-card select{width:100%;min-width:0;min-height:44px;border:1px solid #dce5d9;border-radius:9px;background:#fbfcfa;color:inherit;font:inherit;font-size:14px;padding:8px}.ctwa-card details{border:1px solid #dce7d9;border-radius:9px;padding:9px 11px;font-size:12px}.ctwa-card summary{cursor:pointer;font-weight:650;min-height:28px;line-height:28px}.ctwa-copy p{white-space:pre-line;overflow-wrap:anywhere;margin:3px 0 10px}.ctwa-copy small{color:#617267}.ctwa-buttons,.ctwa-actions{display:flex;gap:8px;flex-wrap:wrap}.ctwa-buttons span{padding:5px 8px;background:#eaf2e7;border-radius:7px;font-size:11px}.ctwa-offer{border:1px solid #dce7d9;border-radius:10px;padding:10px;display:grid;gap:7px;font-size:12px}.ctwa-offer p{margin:0;line-height:1.45}.ctwa-offer small{color:#607266}.ctwa-prices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.ctwa-prices>span{padding:7px;background:#f2f6ef;border-radius:7px;min-width:0}.ctwa-prices small,.ctwa-prices strong{display:block;overflow-wrap:anywhere}.ctwa-prices strong{margin-top:3px;font-size:14px}.ctwa-runs div{display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-top:1px solid #eef2eb}.ctwa-runs small{color:#617267}.ctwa-card :is(button,input,select,summary):focus-visible{outline:2px solid #527c52;outline-offset:2px}@media(max-width:520px){.ctwa-card fieldset{grid-template-columns:1fr}.ctwa-actions>button{flex:1 1 100%}.ctwa-status{align-items:flex-start}}
</style>
