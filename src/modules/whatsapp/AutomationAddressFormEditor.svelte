<script lang="ts">
 import {auth,functions} from '../../services/firebase/client';
 import {httpsCallable} from 'firebase/functions';
 import {addressFormLabelKeys,parseAddressFormConfig,type AddressFormConfig} from '../../../functions/src/whatsapp/automationAddressFormModel';
 let {config,onChange,actorUid,accessReady=true}:{config:Record<string,unknown>;onChange:(value:Record<string,unknown>)=>void;actorUid:string;accessReady?:boolean}=$props();
 let forms=$state<Array<{id:string;name:string}>>([]),loading=$state(false),loaded=$state(false),providerError=$state('');
 async function connect(){if(loading||!accessReady||!functions||auth?.currentUser?.uid!==actorUid)return;loading=true;providerError='';try{const r=await httpsCallable(functions,'manageAutomationWorkflowDrafts')({action:'listAddressForms'});if(!accessReady||auth?.currentUser?.uid!==actorUid)return;const d=r.data as {forms?:Array<{id:string;name:string}>;hasMore?:boolean};forms=(d.forms??[]).filter(v=>typeof v.id==='string'&&/^[1-9]\\d{0,31}$/.test(v.id)&&typeof v.name==='string');loaded=true;if(d.hasMore)providerError='Only first 25 forms are shown; publish review checks the exact selected form.';}catch{providerError='Native form connection is not ready. No messages were sent.';}finally{loading=false;}}
 let form=$derived(config as unknown as AddressFormConfig),valid=$derived(parseAddressFormConfig(config)!==null);
 const captions:Record<string,string>={title:'Form title',body:'Instruction',phoneLabel:'Locked WhatsApp number label',submitLabel:'Submit button',flowCta:'Open form button',name:'Name',street:'House & street',landmark:'Landmark (optional)',pincode:'PIN code',city:'City',state:'State',quantity:'Quantity'};
 const settings=[['title',40],['body',256],['phoneLabel',80],['submitLabel',35],['flowCta',20]] as const;
 function change(key:string,value:unknown){onChange({...config,[key]:value});}
 function label(key:string,value:string){onChange({...config,labels:{...form.labels,[key]:value}});}
</script>
<section class="address-editor" aria-label="Delivery address form editor">
 <p class="notice">Draft preview only. A verified, published WhatsApp Flow and checkout adapter are required before this can send a real form.</p>
 <button class="connect" disabled={loading||!accessReady} onclick={()=>void connect()}>{loading?'Checking forms…':'Choose published WhatsApp form'}</button>
 {#if providerError}<p role="status">{providerError}</p>{/if}
 {#if form.providerFlowId||loaded}<label>Connected form<select value={form.providerFlowId} onchange={e=>change('providerFlowId',e.currentTarget.value)}><option value="">Not connected</option>{#if form.providerFlowId&&!forms.some(f=>f.id===form.providerFlowId)}<option value={form.providerFlowId}>Previously selected form</option>{/if}{#each forms as f(f.id)}<option value={f.id}>{f.name}</option>{/each}</select></label>{/if}
 {#if loaded&&!forms.length}<small>No published native form was found. A provider draft must be created and validated before connecting.</small>{/if}
 <details open><summary>Form text</summary>
 {#each settings as [key,max]}<label>{captions[key]}{#if key==='body'}<textarea rows="3" maxlength={max} value={form[key]} oninput={e=>change(key,e.currentTarget.value)}></textarea>{:else}<input maxlength={max} value={form[key]} oninput={e=>change(key,e.currentTarget.value)}/>{/if}</label>{/each}
 </details>
 <details><summary>Field labels & quantity</summary>
 {#each addressFormLabelKeys as key}<label>{captions[key]}<input maxlength="35" value={form.labels[key]} oninput={e=>label(key,e.currentTarget.value)}/></label>{/each}
 <label>Maximum product quantity <input type="number" min="1" max="20" value={form.maxQuantity} onchange={e=>change('maxQuantity',Number(e.currentTarget.value))}/></label>
 <small>1 = fixed quantity. 2–20 shows a quantity selector. Final availability and prices are always verified at checkout.</small>
 </details>
 <section class="preview" aria-label="Synthetic native form preview">
 <strong>{form.title}</strong><small>{form.body}</small>
 <div class="sample">{form.phoneLabel}<b>+91 ••••••0000 <small>(sample · locked)</small></b></div>
 {#each addressFormLabelKeys.filter(key=>key!=='quantity'||form.maxQuantity>1) as key}
 <div class="sample">{form.labels[key]}{key==='landmark'?' · optional':key==='quantity'?' · 1–'+form.maxQuantity:' *'}</div>
 {/each}
 <div class="submit">{form.submitLabel}</div>
 </section>
 {#if !valid}<p role="alert">Complete valid form labels and quantity before saving.</p>{/if}
 <small>Connect the submitted output to your next review or checkout node. No real customer details are used in preview.</small>
</section>
<style>
.address-editor{min-width:0;display:grid;gap:8px;font-size:12px;overflow-wrap:anywhere}.notice{margin:0;color:#92400e;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:8px}.address-editor details{min-width:0;border:1px solid #e7e5e4;border-radius:8px;background:white;padding:8px}.address-editor summary{cursor:pointer;font-weight:650;padding:2px 0 6px}.address-editor label{display:grid;gap:4px;margin:7px 0;color:#292524}.address-editor input,.address-editor textarea,.address-editor select,.connect{box-sizing:border-box;min-width:0;width:100%;font:inherit;padding:8px;border:1px solid #d6d3d1;border-radius:7px}.preview{min-width:0;background:#fafaf9;border:1px solid #fed7aa;border-radius:10px;padding:10px;display:grid;gap:7px}.preview>strong{font-size:14px}.preview small,.address-editor>small,.address-editor details small{color:#78716c}.sample{min-width:0;border:1px solid #d6d3d1;border-radius:6px;padding:7px;background:white}.sample b{display:block;margin-top:4px;font-size:12px}.submit{background:#128c7e;color:#fff;text-align:center;border-radius:6px;padding:8px;font-weight:600}
</style>
