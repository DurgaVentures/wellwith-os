<script lang="ts">
  import { onMount } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';

  const triggers = [
    {value:'message_received',label:'Incoming message'},
    {value:'keyword',label:'Exact keyword'},
    {value:'button_reply',label:'Template button clicked'},
    {value:'order_accepted',label:'Order accepted'},
    {value:'order_dispatched',label:'Order dispatched'},
    {value:'payment_verified',label:'Payment verified'},
    {value:'follow_up_due',label:'Follow-up due'}
  ];
  const actionTypes = [
    {value:'reply_text',label:'Reply with text'}, {value:'send_template',label:'Send template'},
    {value:'add_tag',label:'Add conversation tag'}, {value:'assign_team',label:'Hand off to team'}
  ];
  type Step={kind:string;value:string;language:string};
  type Definition={name:string;trigger:{kind:string;match:string;template:string};requireConsent:boolean;steps:Step[]};
  type Draft={id:string;revision:number;status:string;definition:Definition;updatedAt:string};
  type Sample={kind:string;value:string;template:string;windowOpen:boolean;consent:boolean};
  type Preview={simulation:boolean;matched:boolean;conditionMet:boolean;executed:boolean;actions:Array<Step&{result:string;reason:string}>};
  type Template={name:string;language:string;status:string;category:string};
  type Save={action:'save';id:string;revision:number;definition:Definition};
  let drafts=$state<Draft[]>([]), templates=$state<Template[]>([]);
  let loading=$state(true), ready=$state(false), hasMore=$state(false), saving=$state(false), testing=$state(false);
  let templateLoading=$state(false), templatesLoaded=$state(false), templateError=$state('');
  let error=$state(''), notice=$state(''), id=$state(''), revision=$state(0), editor=$state(false);
  let pending=$state<Save|null>(null), preview=$state<Preview|null>(null);
  const empty=():Definition=>({name:'',trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'reply_text',value:'',language:''}]});
  let definition=$state<Definition>(empty());
  let sample=$state<Sample>({kind:'message_received',value:'',template:'',windowOpen:true,consent:false});
  const approved=$derived(templates.filter(t=>t.status==='APPROVED'));
  const locked=$derived(saving || pending !== null || testing);
  const valid=$derived(definition.name.trim().length>0 && (!['keyword','button_reply'].includes(definition.trigger.kind)||definition.trigger.match.trim().length>0) && (definition.trigger.kind!=='button_reply'||definition.trigger.template.trim().length>0) && definition.steps.every(s=>s.value.trim().length>0 && (s.kind!=='send_template'||(s.language.trim().length>0&&definition.requireConsent))) && definition.steps.filter(s=>['reply_text','send_template'].includes(s.kind)).length<=1);
  function cloned<T>(input:T):T {return JSON.parse(JSON.stringify(input)) as T;}
  async function call(data:unknown){
    if (!functions) throw new Error('Workflow service is unavailable.');
    return (await httpsCallable(functions,'manageWhatsAppWorkflowDrafts',{timeout:20000})(data)).data;
  }
  function describe(e:unknown) {
    const code=String((e as {code?:string})?.code??'');
    if (/permission-denied|unauthenticated/.test(code)) return 'Only owners and super administrators can manage workflows.';
    if (/aborted/.test(code)) return 'This draft changed elsewhere. Reload before editing.';
    if (/invalid-argument|failed-precondition|not-found/.test(code)) return e instanceof Error?e.message:'Review the draft fields.';
    return 'Connection unavailable. Try again.';
  }
  async function load(){
    loading=true;error='';ready=false;
    try {
      const value=await call({action:'list'}) as {drafts:Draft[];hasMore:boolean};
      drafts=value.drafts??[];hasMore=value.hasMore;ready=true;
    } catch(e){drafts=[];error=describe(e);}
    finally{loading=false;}
  }
  onMount(()=>{void load();});
  async function loadTemplates(){
    if(!functions||templateLoading)return;
    templateLoading=true;templateError='';
    try {
      const value=await httpsCallable(functions,'manageWhatsAppTemplates',{timeout:20000})({action:'list'});
      templates=(value.data as {templates?:Template[]}).templates??[];templatesLoaded=true;
    }catch{templateError='Could not load approved templates. Retry before selecting a reference.';}
    finally{templateLoading=false;}
  }
  function resetSample(){
    sample={kind:definition.trigger.kind,value:definition.trigger.match,template:definition.trigger.template,windowOpen:true,consent:definition.requireConsent};
    preview=null;
  }
  function newDraft(kind='message_received'){
    if(locked)return;
    id=crypto.randomUUID();revision=0;definition=empty();definition.trigger.kind=kind;
    if(kind==='order_dispatched'||kind==='payment_verified'||kind==='follow_up_due'){definition.steps=[{kind:'send_template',value:'',language:''}];definition.requireConsent=true;void loadTemplates();}
    if(kind==='button_reply')void loadTemplates();
    editor=true;notice='';error='';resetSample();
  }
  function edit(d:Draft){
    if(locked)return;
    id=d.id;revision=d.revision;definition=cloned(d.definition);editor=true;notice='';error='';resetSample();
    if(definition.trigger.kind==='button_reply'||definition.steps.some(s=>s.kind==='send_template'))void loadTemplates();
  }
  function triggerChanged(){
    definition.trigger.match='';definition.trigger.template='';resetSample();
    if(definition.trigger.kind==='button_reply')void loadTemplates();
  }
  function actionChanged(step:Step){
    step.value=step.kind==='assign_team'?'support':'';step.language='';
    if(step.kind==='send_template'){definition.requireConsent=true;void loadTemplates();}
    preview=null;
  }
  function selectTemplate(step:Step,event:Event){
    const selection=(event.currentTarget as HTMLSelectElement).value;
    const match=approved.find(t=>t.name+'|'+t.language===selection);
    step.value=match?.name??'';step.language=match?.language??'';preview=null;
  }
  function closeEditor(){if(locked)return;editor=false;preview=null;notice='';error='';}
  async function save(){
    if(saving||(!pending&&!valid))return;
    const payload=pending??{action:'save' as const,id,revision,definition:cloned(definition)};
    pending=cloned(payload);saving=true;error='';notice='';
    try{
      const result=await call(cloned(payload)) as {id:string;revision:number;status:string};
      if(result.id!==id||result.status!=='draft'||result.revision!==payload.revision+1)throw new Error('Unconfirmed save.');
      revision=result.revision;pending=null;notice='Draft saved. No workflow is active.';
      await load();
    } catch(e){
      const code=String((e as {code?:string})?.code??'');
      if(/invalid-argument|permission-denied|unauthenticated|not-found|aborted|failed-precondition/.test(code)){
        pending=null;error=describe(e);
      } else error='Save not confirmed. Retry the identical draft to avoid duplication.';
    }finally{saving=false;}
  }
  async function testWorkflow(){
    if(locked||!valid)return;
    testing=true;preview=null;error='';
    try {preview=await call({action:'simulate',definition:cloned(definition),event:cloned(sample)}) as Preview;}
    catch(e){error=describe(e);}finally{testing=false;}
  }
  function addStep(){if(!locked&&definition.steps.length<5){definition.steps.push({kind:'add_tag',value:'',language:''});preview=null;}}
  function removeStep(index:number){if(!locked&&definition.steps.length>1){definition.steps.splice(index,1);preview=null;}}
  function label(items:{value:string;label:string}[],v:string){return items.find(t=>t.value===v)?.label??v;}
</script>

<section class="workflows" aria-label="WhatsApp workflows">
  <div class="intro"><span class="draft-chip">Test mode</span><small>Design customer journeys safely</small></div>
  <p class="safe-note">Drafts and simulations only. No automatic messages, tags, payments or assignments are executed.</p>
  {#if error}<p class="message error" role="alert">{error}</p>{/if}
  {#if notice}<p class="message success" role="status">{notice}</p>{/if}
  {#if loading && !ready && !editor}<p role="status">Loading workflow drafts…</p>
  {:else if !ready && !editor}<button class="secondary" onclick={()=>void load()}>Retry</button>
  {:else if editor}
    <div class="editor-heading"><button class="secondary" disabled={locked} onclick={closeEditor}>← Drafts</button><strong>{revision?'Edit workflow':'New workflow'}</strong><span class="draft-chip">Draft</span></div>
    <fieldset disabled={locked} oninput={()=>preview=null} onchange={()=>preview=null}>
      <label class="workflow-name">Workflow name<input maxlength="80" bind:value={definition.name} placeholder="e.g. New inquiry follow-up"/></label>
      <div class="flow-card"><div class="step-heading"><span>01</span><div><h3>When this happens</h3><p>Choose the trigger</p></div></div>
        <label>Trigger<select bind:value={definition.trigger.kind} onchange={triggerChanged}>{#each triggers as t}<option value={t.value}>{t.label}</option>{/each}</select></label>
        {#if ['keyword','button_reply'].includes(definition.trigger.kind)}<label>{definition.trigger.kind==='keyword'?'Exact keyword (case insensitive)':'Exact button reply payload ID'}<input maxlength="256" bind:value={definition.trigger.match} placeholder={definition.trigger.kind==='keyword'?'hello':'reorder'}/></label>{/if}
        {#if definition.trigger.kind==='button_reply'}<label>Source template name<input maxlength="100" bind:value={definition.trigger.template} placeholder="order_menu" list="source-template-names"/></label><datalist id="source-template-names">{#each approved as t}<option value={t.name}></option>{/each}</datalist><small class="hint">Use the exact originating template and button payload, not the visible button label. Live matching is not enabled.</small>{/if}
      </div>
      <div class="connector" aria-hidden="true">↓</div>
      <div class="flow-card"><div class="step-heading"><span>02</span><div><h3>Check conditions</h3><p>Protect customer preferences</p></div></div>
        <label class="check"><input type="checkbox" bind:checked={definition.requireConsent} disabled={definition.steps.some(s=>s.kind==='send_template')}/> Require recorded WhatsApp consent</label>
        <small class="hint">Text replies are always blocked when the 24-hour window is closed. Templates require consent and later live approval verification.</small>
      </div>
      <div class="connector" aria-hidden="true">↓</div>
      <div class="flow-card"><div class="step-heading"><span>03</span><div><h3>Then do this</h3><p>One message maximum, up to five steps</p></div></div>
        {#each definition.steps as step,i}
          <div class="action-row"><div class="action-header"><strong>Action {i+1}</strong>{#if definition.steps.length>1}<button class="secondary small" onclick={()=>removeStep(i)}>Remove</button>{/if}</div>
            <label>Action type<select bind:value={step.kind} onchange={()=>actionChanged(step)}>{#each actionTypes as a}<option value={a.value}>{a.label}</option>{/each}</select></label>
            {#if step.kind==='reply_text'}<label>Reply text<textarea rows="3" maxlength="1024" bind:value={step.value} placeholder="Type the proposed reply…"></textarea></label>
            {:else if step.kind==='send_template'}<label>Approved template<select value={step.value+'|'+step.language} onchange={e=>selectTemplate(step,e)}><option value="|">Choose a template</option>{#if step.value&&!approved.some(t=>t.name===step.value&&t.language===step.language)}<option value={step.value+'|'+step.language}>{step.value} · {step.language} (not verified)</option>{/if}{#each approved as t}<option value={t.name+'|'+t.language}>{t.name} · {t.language}</option>{/each}</select></label>
              <button class="secondary small" disabled={templateLoading} onclick={()=>void loadTemplates()}>{templateLoading?'Loading…':templatesLoaded?'Refresh templates':'Load templates'}</button>{#if templateError}<small class="hint">{templateError}</small>{/if}
            {:else if step.kind==='add_tag'}<label>Tag name<input maxlength="50" bind:value={step.value} placeholder="New inquiry"/></label>
            {:else}<label>Proposed team<select bind:value={step.value}><option value="sales">Sales</option><option value="support">Support</option><option value="dispatch">Dispatch</option></select></label>{/if}
          </div>
        {/each}
        <button class="secondary" disabled={definition.steps.length>=5} onclick={addStep}>＋ Add action</button>
      </div>
    </fieldset>
    <div class="save-bar"><button class="primary" disabled={saving||testing||(!valid&&!pending)} onclick={()=>void save()}>{saving?'Saving…':pending?'Retry exact save':'Save draft'}</button></div>
    <div class="flow-card simulator"><div class="step-heading"><span>✓</span><div><h3>Test with sample event</h3><p>No real customer data or messages</p></div></div>
      <fieldset disabled={locked} oninput={()=>preview=null} onchange={()=>preview=null}>
        <label>Sample event<select bind:value={sample.kind}>{#each triggers as t}<option value={t.value}>{t.label}</option>{/each}</select></label>
        {#if ['keyword','button_reply'].includes(sample.kind)}<label>Sample keyword / payload<input bind:value={sample.value} maxlength="256"/></label>{/if}
        {#if sample.kind==='button_reply'}<label>Sample source template<input bind:value={sample.template} maxlength="100"/></label>{/if}
        <label class="check"><input type="checkbox" bind:checked={sample.windowOpen}/> Sample 24-hour window open</label>
        <label class="check"><input type="checkbox" bind:checked={sample.consent}/> Sample customer consent recorded</label>
        <button class="secondary" disabled={!valid} onclick={()=>void testWorkflow()}>{testing?'Testing…':'Run simulation'}</button>
      </fieldset>
      {#if preview}<div class="result" role="status"><b>{preview.matched?'Trigger matched':'Trigger did not match'} · {preview.conditionMet?'Condition passed':'Condition blocked'}</b>{#each preview.actions as action}<p><strong>{label(actionTypes,action.kind)}:</strong> {action.result==='preview'?'Would proceed (preview only)':action.reason}</p>{/each}<small>No action executed.</small></div>{/if}
    </div>
  {:else}
    <div class="list-heading"><div><h3>Saved workflows</h3><small>{drafts.length}{hasMore?'+':''} draft{drafts.length===1?'':'s'} · 0 active</small></div><button class="primary" onclick={()=>newDraft()}>＋ New workflow</button></div>
    {#if drafts.length}<div class="draft-list">{#each drafts as draft (draft.id)}<button class="draft-row" onclick={()=>edit(draft)}><span><strong>{draft.definition.name}</strong><small>{label(triggers,draft.definition.trigger.kind)} · {draft.definition.steps.length} action(s)</small></span><span class="draft-chip">Draft ›</span></button>{/each}</div>{:else}<p class="empty">No saved workflows yet. Choose a starting point below.</p>{/if}
    {#if hasMore}<p class="hint">Showing 100 most recently updated drafts.</p>{/if}
    <h3 class="preset-title">Quick start</h3>
    <div class="presets">{#each [{kind:'keyword',title:'Keyword reply',description:'Respond to a specific phrase'},{kind:'button_reply',title:'Button journey',description:'Route a template quick reply'},{kind:'order_dispatched',title:'Dispatch notification',description:'Prepare an order status message'},{kind:'follow_up_due',title:'Follow-up',description:'Plan a reminder for consented customers'}] as p}
      <button class="preset" onclick={()=>newDraft(p.kind)}><strong>{p.title}</strong><small>{p.description}</small><span aria-hidden="true">›</span></button>
    {/each}</div>
  {/if}
</section>

<style>
.workflows{color:#21382a;max-width:780px;margin:auto;padding:0;display:grid;gap:12px}.workflows *{box-sizing:border-box}.intro,.list-heading,.editor-heading,.action-header{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.list-heading h3,.preset-title,.step-heading h3{margin:0;font-size:16px;letter-spacing:-.02em}.intro small{font-size:12px;color:#607266}.step-heading p{margin:3px 0 0;font-size:12px;color:#607266}.draft-chip{color:#7f5a19;background:#fff2d6;border-radius:20px;padding:5px 9px;font-weight:700;font-size:11px;white-space:nowrap}.safe-note,.message,.empty,.hint{padding:10px;background:#f1f6f0;border-radius:10px;font-size:12px;margin:0;line-height:1.5}.message.error{background:#fce9e6;color:#8b271a}.message.success{background:#e5f4e8;color:#275c35}.primary,.secondary{min-height:44px;border-radius:10px;font:inherit;font-size:13px;font-weight:650;padding:0 14px;cursor:pointer}.primary{background:#325a37;color:white;border:0}.secondary{background:#fff;color:#315a38;border:1px solid #dbe5d9}.small{min-height:36px;font-size:12px}.primary:disabled,.secondary:disabled{opacity:.55;cursor:not-allowed}.draft-list,.presets{display:grid;gap:8px}.presets{grid-template-columns:repeat(2,minmax(0,1fr))}.draft-row,.preset{display:flex;text-align:left;align-items:center;justify-content:space-between;gap:8px;padding:12px;border:1px solid #dce7d9;border-radius:12px;background:#fff;color:inherit;cursor:pointer;font:inherit;min-height:68px}.draft-row strong,.draft-row small,.preset strong,.preset small{display:block;overflow-wrap:anywhere}.preset{display:grid;grid-template-columns:1fr auto}.preset small{grid-column:1;color:#607266;font-size:12px}.preset span{grid-column:2;grid-row:1/3}.draft-row small,.list-heading small{font-size:12px;color:#607266}.flow-card{background:white;border:1px solid #dce7d9;border-radius:14px;padding:14px;display:grid;gap:10px}.step-heading{display:flex;gap:10px;align-items:center}.step-heading>span{background:#e7f0e4;color:#325a37;font-weight:700;font-size:13px;padding:10px;border-radius:10px}.connector{text-align:center;color:#6c8c6c;font-size:20px;line-height:1;margin:3px}.workflows fieldset{border:0;margin:0;padding:0;min-width:0;display:grid;gap:10px}.workflows label{font-size:12px;font-weight:650;display:grid;gap:5px;min-width:0}.workflows input:not([type=checkbox]),.workflows select,.workflows textarea{width:100%;min-width:0;min-height:44px;border:1px solid #dce5d9;border-radius:9px;background:#fbfcfa;color:#21382a;font:inherit;font-size:14px;padding:9px}.workflows textarea{resize:vertical}.workflows .check{display:flex;align-items:center;gap:8px;min-height:34px}.workflows .check input{width:20px;height:20px;accent-color:#325a37;flex:none}.action-row{display:grid;gap:9px;background:#f8faf7;border:1px solid #e5ebe3;border-radius:10px;padding:10px}.action-header strong{font-size:12px}.hint{padding:6px 8px;color:#5d6e60}.save-bar{display:flex;justify-content:flex-end}.result{background:#edf4ea;border-radius:10px;padding:12px;font-size:12px}.result p{margin:8px 0}.result small{color:#4f6753}.workflows button:focus-visible,.workflows input:focus-visible,.workflows select:focus-visible,.workflows textarea:focus-visible{outline:2px solid #527c52;outline-offset:2px}@media(max-width:520px){.presets{grid-template-columns:1fr}.flow-card{padding:11px}.editor-heading strong{font-size:14px}.save-bar .primary{width:100%}}
</style>
