<script lang="ts">
 import {onMount} from 'svelte';
 import {QR_ID,validateQrDestination,type QrDestination} from '../../../functions/src/qr/destination';
 let {id}:{id:string}=$props();
 let loading=$state(true),destination=$state<QrDestination|null>(null),unavailable=$state(false);
 const home=()=>{const url=new URL(window.location.href);url.searchParams.delete('qr');return url.toString();};
 function continueShop(e:MouseEvent){e.preventDefault();window.location.replace(home());}
 onMount(()=>{
  const controller=new AbortController();let disposed=false;
  const run=async()=>{
   if(!QR_ID.test(id)){loading=false;unavailable=true;return;}
   try{
    // Public callable wire protocol, deliberately no Firebase Auth token,
    // cookies, referrer, customer/session data or analytics.
    const response=await fetch('https://asia-south1-wellwithosnew.cloudfunctions.net/resolveQrCode',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',body:JSON.stringify({data:{id}}),signal:controller.signal});
    const body=await response.json();if(disposed)return;
    if(!response.ok||body?.result?.available!==true)throw Error('QR unavailable');
    const safe=validateQrDestination(body.result.destination);if(!safe||typeof body.result.direct!=='boolean'||safe.direct!==body.result.direct)throw Error('QR unavailable');
    if(safe.direct){window.location.replace(safe.url);return;}
    destination=safe;
   }catch{if(!disposed)unavailable=true;}finally{if(!disposed)loading=false;}
  };
  const timeout=window.setTimeout(()=>controller.abort(),12000);void run().finally(()=>window.clearTimeout(timeout));
  return()=>{disposed=true;window.clearTimeout(timeout);controller.abort();};
 });
</script>
<main class="qr-resolver">
 <section aria-label="WELLWITH QR destination">
  <div class="brand">WELLWITH</div>
  {#if loading}<h1>Opening your link…</h1><p role="status">Please wait while we check this QR code.</p>
  {:else if unavailable||!destination}<h1>QR link unavailable</h1><p>This code may be disabled or expired, or the link could not be loaded. You can still visit the WELLWITH store.</p>
  {:else}<h1>Open external website?</h1><p>This QR code opens a website outside WELLWITH. Check the destination before continuing.</p><strong class="host">{destination.hostname}</strong><a class="go" href={destination.url} rel="noreferrer noopener" referrerpolicy="no-referrer">Continue to website</a><p>You are leaving WELLWITH. We cannot verify where another website's domain resolves.</p>{/if}
  <a class="shop" href={home()} onclick={continueShop}>Continue to WELLWITH store</a>
 </section>
</main>
<style>
 .qr-resolver{min-height:100dvh;background:linear-gradient(150deg,#e4f2e6,#f5f8f4 60%);padding:clamp(14px,5vw,36px);color:#23372a;font-family:Inter,system-ui,sans-serif}.qr-resolver section{width:min(100%,480px);margin:10vh auto 0;border:1px solid #dce8df;border-radius:18px;background:#fff;padding:clamp(16px,4vw,28px);box-shadow:0 8px 26px #23372a12;min-width:0}.brand{font-size:12px;font-weight:800;letter-spacing:1px;color:#315d45}.qr-resolver h1{font-size:clamp(24px,5vw,32px);line-height:1.15;margin:12px 0}.qr-resolver p{font-size:13px;color:#5f7364;line-height:1.5;margin:8px 0}.host{display:block;overflow-wrap:anywhere;background:#edf6ed;border-radius:8px;padding:12px;font-size:17px;color:#23372a}.go,.shop{display:flex;align-items:center;justify-content:center;text-align:center;min-height:48px;margin-top:12px;border:1px solid #315d45;border-radius:11px;padding:10px;color:#315d45;text-decoration:none;font-size:14px;font-weight:750}.go{background:#315d45;color:#fff}.qr-resolver a:focus-visible{outline:2px solid #729b7a;outline-offset:2px}
</style>
