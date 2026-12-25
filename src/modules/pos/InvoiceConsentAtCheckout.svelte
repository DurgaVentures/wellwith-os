<script lang="ts">
 import {onMount} from 'svelte';
 type Permission={available:boolean;state:'disabled'|'unrecorded'|'recorded'|'expired'|'opted_out'|'review';revision:number;expiresAt?:string};
 type Attestation={priorRevision:number};
 let {customerId,read,onChange}:{customerId:string|null;read:(customerId:string|null)=>Promise<unknown>;onChange:(value:Attestation|null)=>void}=$props();
 let status=$state<Permission|null>(null),checked=$state(false),loading=$state(true);
 let generation=0;
 async function refresh(){
  const request=++generation;checked=false;onChange(null);loading=true;status=null;
  try{const r=await read(customerId) as Permission;if(request!==generation)return;
   if(r&&typeof r.available==='boolean'&&['disabled','unrecorded','recorded','expired','opted_out','review'].includes(r.state)&&Number.isSafeInteger(r.revision)&&r.revision>=0)status=r;
  }catch{/* Permission check must never block billing. */}
  finally{if(request===generation)loading=false;}
 }
 function choose(){onChange(checked&&status?.available&&['unrecorded','expired'].includes(status.state)?{priorRevision:status.revision}:null);}
 onMount(()=>{void refresh();return()=>{generation++;onChange(null);};});
</script>
<section class="invoice-consent-panel" aria-label="WhatsApp invoice permission">
 {#if loading}
  <div class="invoice-consent-info muted" role="status">Checking WhatsApp invoice permission…</div>
 {:else if status?.available&&status.state==='recorded'}
  <div class="invoice-consent-info" role="status"><span class="dot"></span><span><strong>WhatsApp invoice permission on file</strong><small>Customer has already agreed to receive invoices. Eligible bills are sent automatically.</small></span></div>
 {:else if status?.available&&['unrecorded','expired'].includes(status.state)}
  <label class="invoice-consent-option"><input type="checkbox" bind:checked onchange={choose}/><span><strong>Send this invoice on WhatsApp</strong><small>Tick only after the customer agrees to receive this bill on their WhatsApp number. This does not subscribe them to future bills or marketing.</small></span></label>
 {:else if status?.state==='opted_out'}
  <div class="invoice-consent-info muted" role="status">WhatsApp invoices opted out. Complete billing normally.</div>
 {:else if status?.state==='review'}
  <div class="invoice-consent-info muted" role="status">Verify the customer’s saved mobile number in Customer Master before sending an invoice.</div>
 {:else if status?.state==='disabled'}
  <div class="invoice-consent-info muted" role="status">WhatsApp invoice delivery is paused. Complete billing normally.</div>
 {:else}
  <div class="invoice-consent-info muted" role="status">Could not check WhatsApp invoice permission. Billing can continue.</div><button type="button" class="invoice-consent-retry" onclick={()=>void refresh()}>Retry permission check</button>
 {/if}
</section>
<style>
 .invoice-consent-panel{min-width:0;display:grid;gap:4px}.invoice-consent-info>span:last-child{display:grid;gap:3px}.invoice-consent-info small{display:block}.invoice-consent-retry{justify-self:start;border:1px solid #dce9db;border-radius:8px;background:#fff;color:#315238;padding:6px 8px;font-size:11px}
 .invoice-consent-option{display:flex;gap:9px;align-items:flex-start;background:#f5faf5;border:1px solid #dce9db;border-radius:10px;padding:10px;cursor:pointer}
 .invoice-consent-option input[type=checkbox]{appearance:auto;flex:0 0 18px;width:18px!important;height:18px!important;min-width:18px!important;min-height:18px!important;max-width:18px!important;max-height:18px!important;margin:2px 0 0!important;padding:0!important;accent-color:#315c3b}
 .invoice-consent-option span{display:grid;gap:3px;min-width:0}.invoice-consent-option strong{font-size:12px;color:#315238}.invoice-consent-option small,.invoice-consent-info{font-size:11px;color:#5d715e;line-height:1.4}
 .invoice-consent-info{display:flex;gap:5px;align-items:center;padding:7px 0}.invoice-consent-info.muted{color:#718071}.dot{width:6px;height:6px;border-radius:50%;background:#487d48;flex:none}
</style>
