<script lang="ts">
 import {onMount} from 'svelte';
 type Template={templateId:string;name:string;language:string;body:string};
 type Config={enabled:boolean;version:number;intakeEnabled:boolean;template:Template|null};
 let {call}:{call:(action:string,input:unknown)=>Promise<unknown>}=$props();
 const proposedBody='Your WELLWITH invoice {{1}} is attached.\n\nThank you for shopping with WELLWITH!';
 let configuration=$state<Config|null>(null),templates=$state<Template[]>([]),picked=$state(''),confirmed=$state(false);
 let templateStatus=$state<'not_submitted'|'pending'|'approved'|'rejected'|'review'|'unconfirmed'|'upload_failed'|null>(null),submitting=$state(false),reviewedSample=$state(false);
 let loading=$state(true),loadingTemplates=$state(false),saving=$state(false),listed=$state(false),denied=$state(false),error=$state(''),notice=$state('');
 const selected=$derived(templates.find(t=>t.templateId===picked)??null);
 function isDenied(e:unknown){return /permission-denied|unauthenticated/.test(String((e as {code?:unknown}|null)?.code??''));}
 async function refresh(){loading=true;error='';try{configuration=await call('configuration',null) as Config;}
 catch(e){if(isDenied(e))denied=true;else error='Invoice delivery settings are unavailable.';}finally{loading=false;}}
 async function list(){loadingTemplates=true;error='';notice='';confirmed=false;try{const r=await call('listInvoiceTemplates',null) as {templates:Template[]};templates=r.templates??[];listed=true;picked='';}
 catch(e){error=e instanceof Error?e.message:'Unable to verify approved templates.';}finally{loadingTemplates=false;}}
 async function templateRequest(submit:boolean){
  if(submitting||saving||(submit&&!reviewedSample))return;
  submitting=true;error='';notice='';
  try{
   const response=await call(submit?'submitInvoiceTemplate':'invoiceTemplateStatus',submit?{confirmed:true,expectedBody:proposedBody}:null) as {state:typeof templateStatus};
   templateStatus=response.state;reviewedSample=false;
   if(response.state==='approved'){notice='Invoice template approved by Meta. Choose it below.';await list();}
   else if(response.state==='pending')notice='Invoice template submitted and waiting for Meta approval.';
   else if(response.state==='unconfirmed')notice='No approval result yet. Check the status before attempting another submission.';
   else if(response.state==='upload_failed')error='The sample document could not be uploaded. No template was submitted by this attempt.';
   else if(response.state==='rejected'||response.state==='review')error='Meta template requires review. No new template was created.';
  }catch(e){error=e instanceof Error?e.message:'Unable to confirm the template status.';}finally{submitting=false;}
 }
 async function change(enabled:boolean){
  if(!configuration||saving||(enabled&&(!selected||!confirmed)))return;saving=true;error='';notice='';
  try{const result=await call('configure',{enabled,confirmed:true,expectedVersion:configuration.version,...(enabled?{template:selected}:{} )}) as {enabled:boolean;version:number;intakeEnabled:boolean};if(result.enabled!==enabled||!Number.isSafeInteger(result.version))throw Error('Setting outcome not confirmed.');configuration={enabled:result.enabled,version:result.version,intakeEnabled:result.intakeEnabled,template:enabled?selected:configuration.template};confirmed=false;notice=enabled?'Automatic invoices enabled for future eligible bills.':'Delivery paused. STOP and consent are still recorded.';await refresh();}
  catch(e){error=e instanceof Error?e.message:'Unable to confirm the setting. Refresh to verify.';}finally{saving=false;}
 }
 onMount(()=>{void refresh()});
</script>
{#if !denied}
<section class="invoice-config" aria-label="Automatic WhatsApp invoices">
 <header><div><h2>Automatic invoices</h2><p>PDF delivery after an eligible completed bill</p></div>{#if configuration}<span class={configuration.enabled?'badge enabled':'badge'}>{configuration.enabled?'Enabled':'Paused'}</span>{/if}</header>
 {#if loading}<p role="status">Checking configuration…</p>{/if}
 {#if error}<p role="alert" class="error">{error}</p>{/if}{#if notice}<p role="status" class="success">{notice}</p>{/if}
 {#if configuration}
 <div class="rules"><span>✓ Invoice-only permission · 90 days</span><span>✓ STOP honored, duplicate sends blocked</span><span>✓ No past-bill sweep</span></div>
 {#if configuration.template}<div class="template-summary"><small>Configured utility template</small><strong>{configuration.template.name} · {configuration.template.language}</strong><p class="template-body">{configuration.template.body}</p></div>{/if}
 {#if configuration.enabled}
  <button type="button" class="secondary" disabled={saving} onclick={()=>void change(false)}>{saving?'Saving…':'Pause automatic delivery'}</button>
 {:else}
  <button type="button" class="secondary" disabled={loadingTemplates||saving} onclick={()=>void list()}>{loadingTemplates?'Checking approval…':'Find approved invoice templates'}</button>
  {#if listed&&!templates.length}
   <div class="template-summary"><strong>No compatible approved template</strong><p>Use a UTILITY template with a DOCUMENT header and a single invoice-number body parameter.</p><p><b>Template:</b> wellwith_invoice_document · English</p><p class="template-body"><b>Body:</b> {proposedBody}</p><p>A fictional PDF sample and invoice number will be submitted to Meta; no customer data or message will be sent.</p></div>
   {#if templateStatus}<p role="status">Template status: {templateStatus.replaceAll('_',' ')}</p>{/if}
   <button type="button" class="secondary" onclick={()=>void templateRequest(false)} disabled={submitting||saving}>{submitting?'Checking…':'Check invoice template status'}</button>
   {#if templateStatus===null||templateStatus==='not_submitted'||templateStatus==='upload_failed'}
    <label class="confirm"><input type="checkbox" bind:checked={reviewedSample} disabled={submitting}/><span>Submit this utility document template for Meta approval.</span></label>
    <button type="button" class="primary" onclick={()=>void templateRequest(true)} disabled={!reviewedSample||submitting||saving}>{submitting?'Submitting…':'Submit invoice template for approval'}</button>
   {/if}
  {:else if templates.length}
   <label>Approved invoice template<select bind:value={picked} onchange={()=>confirmed=false}><option value="">Choose template</option>{#each templates as t (t.templateId)}<option value={t.templateId}>{t.name} · {t.language}</option>{/each}</select></label>
   {#if selected}<div class="template-summary"><small>Document header · invoice number in body</small><strong>{selected.name}</strong><p class="template-body">{selected.body}</p></div>
    <label class="confirm"><input type="checkbox" bind:checked={confirmed}/><span>Enable delivery for eligible future invoices only. Existing WhatsApp API message charges may apply.</span></label>
    <button type="button" class="primary" onclick={()=>void change(true)} disabled={!confirmed||saving}>{saving?'Saving…':'Enable automatic invoices'}</button>
   {/if}
  {/if}
 {/if}
 {:else if !loading}<button type="button" class="secondary" onclick={()=>void refresh()}>Retry invoice configuration</button>{/if}
</section>
{/if}
<style>
 .invoice-config{border:1px solid #dce6db;border-radius:14px;background:#fff;padding:13px;display:grid;gap:10px;min-width:0;color:#24382d}.invoice-config header{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.invoice-config h2{font-size:16px;margin:0;color:#233b2b}.invoice-config p{font-size:12px;line-height:1.45;margin:3px 0;color:#66796b}.badge{padding:5px 9px;border-radius:999px;background:#f4f1e8;color:#736035;font-size:11px;font-weight:700;white-space:nowrap}.badge.enabled{background:#e4f0e4;color:#285d36}.rules{display:grid;gap:4px;font-size:12px;color:#315c3b}.template-summary{border:1px solid #dce6db;padding:10px;border-radius:9px;background:#f8fbf7;min-width:0;overflow-wrap:anywhere}.template-summary small{display:block;font-size:10px;color:#607965}.template-summary strong{font-size:13px}.template-body{white-space:pre-line}.invoice-config label{display:grid;gap:5px;font-size:12px}.invoice-config select{border:1px solid #dce6db;border-radius:9px;padding:8px;min-width:0;width:100%;min-height:40px;font:inherit}.invoice-config button{min-height:40px;cursor:pointer;border-radius:9px;border:1px solid #dce6db;font:600 13px system-ui;padding:8px 12px}.primary{background:#315c3b;color:#fff}.secondary{background:#f3f7f2;color:#315c3b}.invoice-config button:disabled{opacity:.5;cursor:not-allowed}.invoice-config .confirm{display:flex;align-items:flex-start;gap:8px;line-height:1.4}.confirm input[type=checkbox]{appearance:auto;flex:0 0 17px;width:17px!important;height:17px!important;min-width:17px!important;min-height:17px!important;max-width:17px!important;max-height:17px!important;margin:1px 0 0!important;padding:0!important}.invoice-config .error{color:#a53024;background:#fff1ee;padding:8px;border-radius:8px}.invoice-config .success{color:#315c3b;background:#e9f3e9;padding:8px;border-radius:8px}
</style>
