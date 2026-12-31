<script lang="ts">
 import {auth,functions} from '../../services/firebase/client';
 import {httpsCallable} from 'firebase/functions';
 import {addressFormLabelKeys,parseAddressFormConfig,type AddressFormConfig} from '../../../functions/src/whatsapp/automationAddressFormModel';
 let {config,onChange,actorUid,accessReady=true,workflowId='',draftRevision=0,draftDirty=true,nodeId=''}:{config:Record<string,unknown>;onChange:(value:Record<string,unknown>)=>void;actorUid:string;accessReady?:boolean;workflowId?:string;draftRevision?:number;draftDirty?:boolean;nodeId?:string}=$props();
 type ProviderResult={state:string;providerId:string|null;schemaDigest:string;executionEnabled:false};
 let provider=$state<ProviderResult|null>(null),providerRevision=$state(0),providerBusy=$state(false),reviewed=$state(false),publishConfirmed=$state(false);
 let canManage=$derived(accessReady&&!draftDirty&&draftRevision>0&&!!workflowId&&!!nodeId&&!providerBusy);
 $effect(()=>{if(providerRevision!==draftRevision||draftDirty){provider=null;reviewed=false;publishConfirmed=false;}});
 async function providerAction(action:'createNativeAddressForm'|'reviewNativeAddressForm'|'publishNativeAddressForm'){if(!canManage||!functions||auth?.currentUser?.uid!==actorUid||action==='publishNativeAddressForm'&&!publishConfirmed)return;providerBusy=true;providerError='';const rev=draftRevision,key=workflowId,n=nodeId;try{const r=await httpsCallable(functions,'manageAutomationWorkflowDrafts')({action,workflowId:key,nodeId:n,expectedRevision:rev,...(action==='reviewNativeAddressForm'?{}:{requestId:crypto.randomUUID(),confirmed:true})});if(!accessReady||auth?.currentUser?.uid!==actorUid||draftRevision!==rev||workflowId!==key||nodeId!==n||draftDirty)return;const value=r.data as ProviderResult;if(value.executionEnabled!==false||!['not_created','create_reserved','creating','draft_ready','publish_reserved','publishing','published','unknown','preflight_failed'].includes(value.state)||!/^[a-f0-9]{64}$/.test(value.schemaDigest)||value.providerId!==null&&!/^[1-9]\\d{0,31}$/.test(value.providerId))throw Error('Unverified native form status');providerRevision=rev;provider=value;reviewed=true;publishConfirmed=false;}catch{providerError='Native form operation unavailable or needs review. No message was sent.';}finally{providerBusy=false;}}
 function usePublished(){if(canManage&&provider?.state==='published'&&provider.providerId)change('providerFlowId',provider.providerId);}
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
 <details><summary>Native WhatsApp form</summary>
 <small>Save this draft before creating or publishing the native form. Publishing a form never sends a customer message.</small>
 {#if !canManage&&draftDirty}<p class="notice">Save your workflow draft to connect its exact address form.</p>{/if}
 <button class="connect" disabled={!canManage} onclick={()=>void providerAction('reviewNativeAddressForm')}>Check native form status</button>
 {#if reviewed&&provider}<p role="status">{provider.state==='not_created'?'No provider draft created':provider.state==='draft_ready'?'Native draft verified · ready to publish':provider.state==='published'?'Published native form verified':provider.state==='unknown'?'Provider outcome needs review; do not repeat':provider.state==='preflight_failed'?'Could not verify provider catalogue; retry is safe before any create attempt':'Provider operation pending'}</p>
 {#if ['not_created','preflight_failed'].includes(provider.state)}<button class="connect" disabled={!canManage} onclick={()=>void providerAction('createNativeAddressForm')}>Create native form draft</button>{:else if provider.state==='draft_ready'}<label class="confirm"><input type="checkbox" bind:checked={publishConfirmed} disabled={!canManage}/> I confirm publishing this exact native form. Nothing is sent.</label><button class="connect" disabled={!canManage||!publishConfirmed} onclick={()=>void providerAction('publishNativeAddressForm')}>Publish native form</button>{:else if provider.state==='published'}<button class="connect" disabled={!canManage} onclick={usePublished}>Use this published form</button>{/if}{/if}
 <button class="connect" disabled={loading||!accessReady} onclick={()=>void connect()}>{loading?'Checking forms…':'Choose published WhatsApp form'}</button>
 {#if providerError}<p role="status">{providerError}</p>{/if}
 {#if form.providerFlowId||loaded}<label>Connected form<select value={form.providerFlowId} onchange={e=>change('providerFlowId',e.currentTarget.value)}><option value="">Not connected</option>{#if form.providerFlowId&&!forms.some(f=>f.id===form.providerFlowId)}<option value={form.providerFlowId}>Previously selected form</option>{/if}{#each forms as f(f.id)}<option value={f.id}>{f.name}</option>{/each}</select></label>{/if}
 {#if loaded&&!forms.length}<small>No published native form was found. Create and validate a draft above.</small>{/if}
 </details>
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
.address-editor{min-width:0;display:grid;gap:8px;font-size:12px;overflow-wrap:anywhere}.notice{margin:0;color:#92400e;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:8px}.address-editor details{min-width:0;border:1px solid #e7e5e4;border-radius:8px;background:white;padding:8px}.address-editor summary{cursor:pointer;font-weight:650;padding:2px 0 6px}.address-editor label{display:grid;gap:4px;margin:7px 0;color:#292524}.address-editor input:not([type=checkbox]),.address-editor textarea,.address-editor select,.connect{box-sizing:border-box;min-width:0;width:100%;font:inherit;padding:8px;border:1px solid #d6d3d1;border-radius:7px}.address-editor .confirm{display:flex;align-items:flex-start;gap:6px}.connect{margin:5px 0;cursor:pointer}.connect:disabled{opacity:.55}.preview{min-width:0;background:#fafaf9;border:1px solid #fed7aa;border-radius:10px;padding:10px;display:grid;gap:7px}.preview>strong{font-size:14px}.preview small,.address-editor>small,.address-editor details small{color:#78716c}.sample{min-width:0;border:1px solid #d6d3d1;border-radius:6px;padding:7px;background:white}.sample b{display:block;margin-top:4px;font-size:12px}.submit{background:#128c7e;color:#fff;text-align:center;border-radius:6px;padding:8px;font-weight:600}
</style>
