<script lang="ts">
  import {onMount} from 'svelte';
  import {httpsCallable} from 'firebase/functions';
  import {auth,functions} from '../../services/firebase/client';
  let {actorUid}:{actorUid:string}=$props();
  const callable='manageWhatsAppOwnerPaymentPilot';
  const phases=['not_armed','armed','confirm_queued','confirm_send_reserved','confirm_sent','confirm_send_unknown','payment_queued','create_reserved','create_unknown','link_created','pay_send_reserved','pay_sent','pay_send_unknown'] as const;
  const verification=['not_created','create_reserved','create_unknown','link_created','verified_capture','captured_review'] as const;
  type Phase=typeof phases[number];
  type Verify=typeof verification[number];
  type Pilot={state:Phase;verificationState:Verify;amountPaise:100;currency:'INR';notSale:true;orderCollectionEnabled:false;profileLast4:string|null;keyword?:string;expiresAtMs?:number;automationEnabled?:boolean};
  const labels:Record<Phase,string>={not_armed:'Not armed',armed:'Ready for your WhatsApp message',confirm_queued:'Confirmation queued',confirm_send_reserved:'Confirmation being checked',confirm_sent:'Confirmation sent',confirm_send_unknown:'Confirmation delivery uncertain',payment_queued:'Payment link queued',create_reserved:'Creating one payment link',create_unknown:'Link outcome uncertain',link_created:'Link created',pay_send_reserved:'Pay Now being checked',pay_sent:'Pay Now sent',pay_send_unknown:'Pay Now delivery uncertain'};
  const markerKey=()=> 'ww-owner-inr1-pilot-pending-v1:'+actorUid;
  let mounted=false,allowed=$state(false),open=$state(false),busy=$state(false),pilot=$state<Pilot|null>(null),recipient=$state(''),pendingArm=$state(false),error=$state(''),notice=$state(''),now=$state(Date.now());
  const live=()=>mounted&&allowed&&auth?.currentUser?.uid===actorUid;
  const validNumber=$derived(/^[6-9]\d{9}$/.test(recipient));
  const canArm=$derived(!busy&&!pendingArm&&pilot?.state==='not_armed'&&pilot.verificationState==='not_created'&&pilot.automationEnabled===true&&validNumber);
  const validKeyword=$derived(pilot?.state==='armed'&&pilot.verificationState==='not_created'&&typeof pilot.keyword==='string'&&/^WW OWNER INR1 TEST [a-f0-9]{32}$/.test(pilot.keyword)&&typeof pilot.expiresAtMs==='number'&&pilot.expiresAtMs>now?pilot.keyword:'');
  onMount(()=>{
    mounted=true;
    try{pendingArm=sessionStorage.getItem(markerKey())==='pending';}catch{pendingArm=false;}
    const timer=setInterval(()=>{now=Date.now();},1000);
    const user=auth?.currentUser;
    if(user?.uid===actorUid)void (async()=>{try{const token=await user.getIdTokenResult();if(mounted&&auth?.currentUser?.uid===actorUid)allowed=token.claims.role==='super_admin';}catch{/* no verified role, no pilot UI */}})();
    return()=>{mounted=false;clearInterval(timer);};
  });
  function clearPending(){try{if(sessionStorage.getItem(markerKey())==='pending')sessionStorage.removeItem(markerKey());pendingArm=false;}catch{pendingArm=true;}}
  function parse(d:unknown,fromStatus:boolean):Pilot{
    const p=d as Pilot;
    if(!p||!phases.includes(p.state)||!verification.includes(p.verificationState)||p.amountPaise!==100||p.currency!=='INR'||p.notSale!==true||p.orderCollectionEnabled!==false||!(p.profileLast4===null||/^\d{4}$/.test(p.profileLast4))||(fromStatus&&typeof p.automationEnabled!=='boolean'))throw Error('Unexpected verification result');
    if(p.state==='armed'&&((p.keyword!==undefined&&!/^WW OWNER INR1 TEST [a-f0-9]{32}$/.test(p.keyword))||!Number.isSafeInteger(p.expiresAtMs)||!p.profileLast4))throw Error('Unverified private keyword');
    return {state:p.state,verificationState:p.verificationState,amountPaise:100,currency:'INR',notSale:true,orderCollectionEnabled:false,profileLast4:p.profileLast4,automationEnabled:fromStatus?p.automationEnabled:pilot?.automationEnabled,...(p.state==='armed'?{keyword:p.keyword,expiresAtMs:p.expiresAtMs}:{})};
  }
  function describe(e:unknown){
    const code=String((e as {code?:string})?.code??'');
    if(/permission-denied|unauthenticated/.test(code)){allowed=false;pilot=null;recipient='';return 'Super Admin verification is required.';}
    if(code==='functions/failed-precondition'||code==='failed-precondition'){
      const message=(e as {message?:unknown})?.message;
      const reviewed:Record<string,string>={
        'Exact active Super Admin own phone required.':'The test mobile does not match your active Super Admin profile. Check your profile, then check pilot status.',
        'Exact unique active Super Admin phone required.':'The test mobile could not be matched to a unique active Super Admin profile. Check your profile and pilot status.',
        'Owner phone belongs to another staff profile.':'This mobile is already linked to another staff profile. Use your own verified mobile and check pilot status.',
        'Owner phone uniqueness needs review.':'Staff mobile uniqueness could not be verified. Review staff profiles and check pilot status.',
        'Owner Authentication identity needs review.':'Your sign-in identity needs verification. Check your account and pilot status.',
        'Owner Authentication phone conflicts with the test recipient.':'Your sign-in phone conflicts with the test mobile. Use your own verified mobile and check pilot status.',
        'A signed inbound within the service window from the exact Super Admin own phone is required.':'No fresh verified WhatsApp message was found from your own mobile. Send a normal message to WELLWITH, then check pilot status.'
      };
      if(typeof message==='string'&&Object.hasOwn(reviewed,message))return reviewed[message];
    }
    if(/failed-precondition|invalid-argument/.test(code))return 'The pilot could not be armed. Check that your own active Super Admin mobile has sent a fresh message to the business WhatsApp. Check status before trying again.';
    return 'The outcome is not confirmed. Check status; do not arm or send a second test.';
  }
  async function check(){
    if(!live()||busy||!functions)return;busy=true;error='';notice='';
    try{const {data}=await httpsCallable(functions,callable)({action:'status'});if(!live())return;
      const result=parse(data,true);pilot=result;now=Date.now();clearPending();
      if(result.verificationState==='verified_capture'||result.verificationState==='captured_review')notice='₹1 capture recorded. Accounting review is required; this is not a sale.';
      else if(result.state==='not_armed')notice=result.automationEnabled?'Ready to review your own test mobile.':'Automated pilot is not enabled.';
    }catch(e){if(live())error=describe(e);}finally{if(mounted&&auth?.currentUser?.uid===actorUid)busy=false;}
  }
  async function toggle(){open=!open;if(open&&!pilot&&!busy)await check();}
  async function arm(){
    if(!live()||!canArm||!functions)return;
    const own=recipient;
    try{sessionStorage.setItem(markerKey(),'pending');if(sessionStorage.getItem(markerKey())!=='pending')throw Error('No recovery marker');}catch{error='Could not save the recovery marker. No test was armed.';return;}
    pendingArm=true;recipient='';busy=true;error='';notice='';
    try{const {data}=await httpsCallable(functions,callable)({action:'arm',recipient:own,confirmed:true});if(!live())return;
      const result=parse(data,false);if(result.state!=='armed'||result.verificationState!=='not_created'||!result.keyword||result.profileLast4!==own.slice(-4))throw Error('Unverified target');
      pilot=result;now=Date.now();clearPending();notice='Armed. Copy the keyword and send it yourself from the verified mobile.';
    }catch(e){if(live()){pilot=null;error=describe(e);}}finally{if(mounted&&auth?.currentUser?.uid===actorUid)busy=false;}
  }
  async function copyKeyword(){if(!live()||!validKeyword)return;try{await navigator.clipboard.writeText(validKeyword);if(live())notice='Keyword copied. Send it yourself to WELLWITH’s business WhatsApp.';}catch{if(live())notice='Select and copy the keyword manually.';}}
</script>
{#if allowed}
<section class="owner-verification">
  <button type="button" class="opener" aria-expanded={open} onclick={toggle}><span><strong>Automated owner payment test</strong><small>One real ₹1 · own WhatsApp · not a sale</small></span><span aria-hidden="true">{open?'−':'+'}</span></button>
  {#if open}
  <div class="content">
    <p class="caption">Test the full in-chat automation on your own verified Super Admin mobile. No customer ordering, stock, invoice or fulfilment is activated.</p>
    {#if pilot?.state==='not_armed'&&pilot.verificationState==='not_created'}
      {#if pilot.automationEnabled===true}<div class="review"><strong>Arm one real ₹1 test</strong><small>First send a normal message from your own mobile to the business WhatsApp. The server verifies the active Super Admin profile and signed message.</small><label for="owner-pilot-phone">Your own mobile (10 digits)</label><input id="owner-pilot-phone" type="tel" inputmode="numeric" maxlength="10" autocomplete="off" placeholder="10 digit mobile" bind:value={recipient} disabled={busy||pendingArm}/><button type="button" disabled={!canArm} onclick={arm}>Arm one real ₹1 test</button></div>
      {:else}<p role="status">The automated pilot is not enabled.</p>{/if}
    {/if}
    {#if pendingArm}<p role="status">Previous arm request needs confirmation. Check status before retrying; do not start a second test.</p>{/if}
    {#if pilot&&pilot.state!=='not_armed'}
      <div class="review"><strong>{labels[pilot.state]}</strong>{#if pilot.profileLast4}<span>Verified mobile ···· {pilot.profileLast4}</span>{/if}
        {#if validKeyword}<span>Send this exact private keyword to WELLWITH on WhatsApp from the verified mobile:</span><div class="keyword">{validKeyword}</div><button type="button" onclick={copyKeyword}>Copy private keyword</button><small>Then tap Confirm ₹1, Pay Now and complete the real payment yourself. Do not send the keyword to anyone else.</small>
        {:else if pilot.state==='armed'}<small>The keyword is unavailable or expired. Check status; do not arm another test.</small>
        {:else if ['confirm_send_unknown','create_unknown','pay_send_unknown'].includes(pilot.state)}<small>Outcome uncertain. Check the conversation and status; do not resend the keyword or create another payment.</small>
        {:else}<small>Continue only with the original WhatsApp conversation. No second test is created.</small>{/if}
      </div>
    {/if}
    {#if pilot?.verificationState==='verified_capture'}<div class="capture">₹1 payment verified</div>{:else if pilot?.verificationState==='captured_review'}<div class="capture">₹1 capture recorded · accounting review required</div>{/if}
    {#if notice}<p class="message" role="status">{notice}</p>{/if}
    {#if error}<p class="message error" role="alert">{error}</p>{/if}
    <button type="button" class="secondary" disabled={busy} onclick={check}>{busy?'Checking…':'Check pilot status'}</button>
  </div>
  {/if}
</section>
{/if}
<style>
 .owner-verification{border:1px solid var(--border,#dbe4da);border-radius:12px;background:var(--surface,#fff);min-width:0;overflow:hidden}
 .opener{width:100%;display:flex;justify-content:space-between;text-align:left;align-items:center;gap:.5rem;background:transparent;color:inherit;padding:12px;border:0;min-height:52px;cursor:pointer}
 .opener span:first-child{display:grid;gap:3px;min-width:0}.opener small,.content small{font-size:12px;color:var(--text-muted,#52665b)}
 .content{display:grid;gap:9px;padding:0 12px 12px;min-width:0}.content p{margin:0;line-height:1.45;font-size:13px}
 .caption{color:var(--text-muted,#52665b)}.content button{min-height:44px;border-radius:9px;padding:8px 12px;display:flex;align-items:center;justify-content:center;text-align:center;background:#176744;color:white;font-weight:650;border:1px solid #176744;cursor:pointer;white-space:normal;overflow-wrap:anywhere}
 .content button:disabled{opacity:.55;cursor:not-allowed}.content .secondary{background:transparent;color:inherit;border-color:var(--border,#ced8ce)}
 .review{display:grid;gap:7px;padding:10px;border-radius:9px;background:var(--surface-2,#f0f5f0);font-size:13px;min-width:0}.review strong{font-size:15px}.keyword{overflow-wrap:anywhere;user-select:all;background:var(--surface,#fff);border:1px solid var(--border,#ced8ce);padding:10px;border-radius:8px;font:600 13px ui-monospace,monospace}
 .review input{box-sizing:border-box;min-width:0;width:100%;min-height:44px;border:1px solid var(--border,#ced8ce);border-radius:8px;padding:8px;font-size:16px;background:var(--surface,#fff);color:inherit}
 .capture{padding:9px;border-radius:8px;background:#e4f4e8;color:#11643c;font-weight:700}.error{color:#a32323}
</style>
