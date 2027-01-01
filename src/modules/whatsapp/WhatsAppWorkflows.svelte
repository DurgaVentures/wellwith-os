<script lang="ts">
  import AutomationWorkflowStudio from './AutomationWorkflowStudio.svelte';
  import AutomationManagedWorkflows from './AutomationManagedWorkflows.svelte';
  import CtwaOrderingControl from './CtwaOrderingControl.svelte';
  import OwnerPaymentVerification from './OwnerPaymentVerification.svelte';
  import OrderLifecycleReview from './OrderLifecycleReview.svelte';
  import { onMount, tick } from 'svelte';
  import WorkflowCanvas from './WorkflowCanvas.svelte';
  import LinearWorkflowPublication from './LinearWorkflowPublication.svelte';
  import TemplateJourneyBuilder from './TemplateJourneyBuilder.svelte';
  import { httpsCallable } from 'firebase/functions';
  import { auth,functions } from '../../services/firebase/client';
  import { onAuthStateChanged } from 'firebase/auth';

  // The new board is the primary page. Legacy management is separately routed from Configuration.
  let {legacyMode=false}:{legacyMode?:boolean}=$props();
  let managedLegacyOpen=$state(false);
  let businessBindings=$state<('invoice'|'order_service')[]>([]);
  const triggers = [
    {value:'message_received',label:'Incoming message'},
    {value:'keyword',label:'Exact keyword'},
    {value:'button_reply',label:'Template button clicked'},
    {value:'order_accepted',label:'Order accepted'},
    {value:'order_dispatched',label:'Order dispatched'},
    {value:'payment_verified',label:'Payment verified'},
    {value:'follow_up_due',label:'Follow-up due'}
  ];
  const allActionTypes = [
    {value:'reply_text',label:'Reply with text'}, {value:'send_template',label:'Send template'},
    {value:'add_tag',label:'Add conversation tag'}, {value:'assign_team',label:'Hand off to team'}, {value:'create_crm_lead',label:'Create CRM lead'}
  ];
  type Step={kind:string;value:string;language:string};
  type Definition={name:string;trigger:{kind:string;match:string;template:string};requireConsent:boolean;steps:Step[]};
  type Draft={id:string;revision:number;status:string;definition:Definition;updatedAt:string};
  type Sample={kind:string;value:string;template:string;windowOpen:boolean;consent:boolean;existingLead?:boolean};
  type Run={id:string;result:string;leadNo:string;createdAt:string};
  type RoutingMode='legacy_default'|'present_round_robin';
  type Applied={enabled:boolean;version:number;draftId:string;draftRevision:number;routingMode:RoutingMode};
  type Runtime={legacyBusinessRetired?:boolean;canReviewIdentity?:boolean;enabled:boolean;version:number;draftId:string;draftRevision:number;routingMode?:RoutingMode;recent?:Run[];applied?:Applied};
  type Activation={action:'enable'|'disable'|'setRoutingMode';draftId?:string;draftRevision?:number;expectedVersion:number;requestId:string;routingMode?:RoutingMode};
  type Preview={simulation:boolean;matched:boolean;conditionMet:boolean;executed:boolean;actions:Array<Step&{result:string;reason:string}>};
  type Template={id?:string;name:string;language:string;status:string;category:string;bodyVariableCount?:number;buttonMetadataState?:string;workflowButtons?:{index:number;kind:'reply'|'external_url'|'phone'|'unsupported';label:string}[]};
  type Save={action:'save';id:string;revision:number;definition:Definition};
  let drafts=$state<Draft[]>([]), templates=$state<Template[]>([]);
  let loading=$state(true), ready=$state(false), hasMore=$state(false), saving=$state(false), testing=$state(false);
  let templateLoading=$state(false), templatesLoaded=$state(false), templateError=$state(''),catalogueHasMore=$state(false);
  let error=$state(''), notice=$state(''), id=$state(''), revision=$state(0), editor=$state(false), advancedOpen=$state(false);
  let pending=$state<Save|null>(null), preview=$state<Preview|null>(null);
  const empty=():Definition=>({name:'',trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'reply_text',value:'',language:''}]});
  let definition=$state<Definition>(empty());
  let sample=$state<Sample>({kind:'message_received',value:'',template:'',windowOpen:true,consent:false});
  let runtime=$state<Runtime|null>(null), runtimeError=$state(''), activating=$state(false), activationPending=$state<Activation|null>(null), confirmedDefinition=$state('');
  let runtimeLoading=$state(false), runtimeCheckedAt=$state('');
  let runtimeMounted=true, runtimeGeneration=0;
  let studioAuthorizedUid=$state(''),studioAccessReady=$state(false);
  let runtimeActorUid=$state(''),pendingActivationUid=$state(''),enableRoutingMode=$state<RoutingMode>('legacy_default');
  const actionTypes=$derived(runtime?.legacyBusinessRetired===true?allActionTypes.filter(x=>x.value!=='create_crm_lead'):allActionTypes);
  const activeRoutingMode=$derived(runtime?.routingMode==='present_round_robin'?'present_round_robin':'legacy_default');
  const policyLabel=(mode:RoutingMode)=>mode==='present_round_robin'?'Present telecallers only':'Default assignment';
  const verifiedOwner=$derived(!!runtimeActorUid&&runtime?.canReviewIdentity===true);
  const routingExplanation='Checked-in active telecallers today, not on lunch; round-robin. If nobody is eligible, leave unassigned. Existing assigned and closed leads are unchanged.';
  const recentRuns=$derived(runtime?.recent??[]);
  const recentCreated=$derived(recentRuns.filter(r=>r.result==='created_assigned'||r.result==='created_unassigned').length);
  const recentExisting=$derived(recentRuns.filter(r=>r.result==='existing_lead').length);
  const recentReview=$derived(recentRuns.filter(r=>!['created_assigned','created_unassigned','existing_lead'].includes(r.result)).length);
  type Review={conversation:string; recorded:string|null; current:string; candidates:string[]};
  let inspecting=$state(''), reviewId=$state(''), review=$state<Review|null>(null), reviewError=$state('');
  let visualSelected=$state('trigger');
  type EditorSession={id:string;revision:number;definition:Definition;sample:Sample;confirmedDefinition:string;pending:Save|null};
  const editorSessions=new Map<string,EditorSession>();
  let resumeSharedActiveId='';
  const editorCurrent=(uid:string,generation:number)=>runtimeMounted&&!!uid&&runtimeActorUid===uid&&runtimeGeneration===generation&&auth?.currentUser?.uid===uid;
  const reasonText:Record<string,string>={
    invalid_link:'The saved sender link has an invalid lead reference.',
    missing_lead:'The saved sender link points to a missing lead.',
    link_mismatch:'The linked lead’s mobile numbers do not match the sender.',
    multiple_leads:'More than one lead matches the sender.',
    multiple_customers:'More than one customer matches the sender.',
    customer_leads:'The matching customer has several linked leads.',
    customer_mismatch:'The customer’s linked lead has a different mobile number.',
    not_reproduced:'The conflict was not reproduced. The original run has not been retried.',
    unavailable:'The original message or conversation could not be verified.'
  };
  async function inspectRun(id:string){
    if(inspecting || !functions || !runtime?.canReviewIdentity)return;
    reviewId=id;inspecting=id;review=null;reviewError='';
    try{
      const check=httpsCallable<{action:'reviewIdentity';runId:string},Review>(functions,'manageWhatsAppCrmLeadWorkflow',{timeout:20000});
      const result=await check({action:'reviewIdentity',runId:id});
      if(runtimeMounted && runtime?.canReviewIdentity)review=result.data;
    }catch{
      reviewError='Could not verify this run. Refresh the dashboard and check owner or super administrator access.';
    }finally{inspecting='';}
  }
  function runLabel(result:string){
    switch(result){
      case 'created_assigned': return 'Lead created · assigned';
      case 'created_unassigned': return 'Lead created · unassigned';
      case 'existing_lead': return 'Existing lead · no duplicate';
      case 'identity_review_required': return 'Identity review required';
      case 'sequence_review_required': return 'Lead numbering review required';
      case 'configuration_review_required': return 'Configuration review required';
      case 'unsupported_mobile': return 'Unsupported mobile number';
      default: return 'Review required';
    }
  }
  function runTime(value:string){
    const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'Time unavailable';
  }
  const crmRecipe=$derived(definition.steps.some(s=>s.kind==='create_crm_lead'));
  const activeDraft=$derived(editor && runtime?.enabled===true && runtime.draftId===id);
  const savedRecipe=$derived(crmRecipe&&definition.trigger.kind==='message_received'&&definition.trigger.match===''&&definition.trigger.template===''&&!definition.requireConsent&&definition.steps.length===1&&definition.steps[0].kind==='create_crm_lead'&&definition.steps[0].value==='default'&&definition.steps[0].language===''&&revision>0&&JSON.stringify(definition)===confirmedDefinition);
  const approved=$derived(templates.filter(t=>t.status==='APPROVED'));
  const locked=$derived(saving || pending !== null || testing || activating || activationPending!==null || activeDraft);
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
  function resumeSharedActive(){
    if(!resumeSharedActiveId||!ready||runtimeLoading||!runtime||!editorCurrent(runtimeActorUid,runtimeGeneration))return;
    const draftId=resumeSharedActiveId;resumeSharedActiveId='';
    if(editor||runtime.canReviewIdentity!==true||runtime.enabled!==true||runtime.draftId!==draftId)return;
    const fresh=drafts.find(d=>d.id===draftId&&d.revision===runtime?.draftRevision);
    if(fresh)edit(fresh);
  }
  async function load(){
    const uid=runtimeActorUid,generation=runtimeGeneration;if(!editorCurrent(uid,generation))return;
    loading=true;error='';ready=false;
    try {
      const value=await call({action:'list'}) as {drafts:Draft[];hasMore:boolean};
      if(!editorCurrent(uid,generation))return;
      drafts=value.drafts??[];hasMore=value.hasMore;ready=true;
      const previous=editorSessions.get(uid);
      if(previous&&!editor){editorSessions.delete(uid);id=previous.id;revision=previous.revision;definition=cloned(previous.definition);sample=cloned(previous.sample);confirmedDefinition=previous.confirmedDefinition;pending=previous.pending?cloned(previous.pending):null;editor=true;visualSelected='trigger';if(pending)error='Save not confirmed. Retry the identical draft to avoid duplication.';if(definition.trigger.kind==='button_reply'||definition.steps.some(step=>step.kind==='send_template'))void loadTemplates();}
    } catch(e){if(editorCurrent(uid,generation)){drafts=[];error=describe(e);}}
    finally{if(editorCurrent(uid,generation)){loading=false;resumeSharedActive();}}
  }
  function openManagedLegacy(target:'capture'|'legacy'){
    if(legacyMode||!studioAccessReady||!verifiedOwner||target==='capture'&&runtime?.legacyBusinessRetired===true||!editorCurrent(runtimeActorUid,runtimeGeneration))return;
    managedLegacyOpen=true;editor=false;advancedOpen=target==='legacy';resumeSharedActiveId=target==='capture'&&runtime?.enabled?runtime.draftId:'';
    void load();
  }
  function closeManagedLegacy(){
    if(!managedLegacyOpen||saving||pending||testing||activating||activationPending)return;
    if(editor&&!activeDraft&&JSON.stringify(definition)!==confirmedDefinition&&!window.confirm('Discard unsaved changes to this legacy draft?'))return;
    managedLegacyOpen=false;editor=false;advancedOpen=false;resumeSharedActiveId='';preview=null;notice='';error='';
    void loadRuntime();
  }
  onMount(()=>{
    runtimeMounted=true;
    const stop=auth?onAuthStateChanged(auth,user=>{
      const next=user?.uid??'';
      if(next!==runtimeActorUid){
        // Active CRM drafts are shared, locked server records. Carry only the ID
        // across accounts; reload the new actor's authorized draft and runtime.
        // Never carry a previous actor's activation retry or editable values.
        resumeSharedActiveId=editor&&!pending&&runtime?.enabled===true&&runtime.draftId===id?id:'';
        if(runtimeActorUid&&editor&&!resumeSharedActiveId)editorSessions.set(runtimeActorUid,{id,revision,definition:cloned(definition),sample:cloned(sample),confirmedDefinition,pending:pending?cloned(pending):null});
        editor=false;advancedOpen=false;managedLegacyOpen=false;definition=empty();sample={kind:'message_received',value:'',template:'',windowOpen:true,consent:false,existingLead:false};id='';revision=0;confirmedDefinition='';pending=null;preview=null;visualSelected='trigger';drafts=[];templates=[];templatesLoaded=false;templateLoading=false;templateError='';catalogueHasMore=false;saving=false;testing=false;ready=false;loading=!!next;hasMore=false;error='';notice='';review=null;reviewId='';inspecting='';reviewError='';
        studioAuthorizedUid='';studioAccessReady=false;runtimeGeneration++;runtimeActorUid=next;runtime=null;runtimeCheckedAt='';runtimeError='';runtimeLoading=false;
        activationPending=null;pendingActivationUid='';activating=false;enableRoutingMode='legacy_default';
        if(next){if(legacyMode)void load();void loadRuntime();}
      }
    }):()=>{};
    function refreshVisible(){if(!document.hidden&&navigator.onLine&&!activating&&!activationPending)void loadRuntime();}
    const timer=window.setInterval(refreshVisible,60000);
    document.addEventListener('visibilitychange',refreshVisible);
    window.addEventListener('online',refreshVisible);
    return ()=>{runtimeMounted=false;runtimeGeneration++;stop();window.clearInterval(timer);document.removeEventListener('visibilitychange',refreshVisible);window.removeEventListener('online',refreshVisible);};
  });
  async function runtimeCall(data:unknown):Promise<Runtime>{
    if(!functions)throw new Error('CRM workflow service unavailable.');
    return (await httpsCallable(functions,'manageWhatsAppCrmLeadWorkflow',{timeout:20000})(data)).data as Runtime;
  }
  async function loadRuntime(){
    const uid=runtimeActorUid,generation=runtimeGeneration;
    if(runtimeLoading||!uid||auth?.currentUser?.uid!==uid)return;
    runtimeLoading=true;runtimeError='';if(!legacyMode)studioAccessReady=false;
    const current=()=>runtimeMounted&&generation===runtimeGeneration&&runtimeActorUid===uid&&auth?.currentUser?.uid===uid;
    try{
      const status=await runtimeCall({action:'status'});
      if(current()){runtime=status;runtimeCheckedAt=new Date().toISOString();studioAccessReady=status.canReviewIdentity===true;studioAuthorizedUid=studioAccessReady?uid:'';}
    }catch(e){
      if(current()){runtime=null;runtimeCheckedAt='';runtimeError='Could not read live CRM workflow status. Retry before enabling.';studioAccessReady=false;const code=String((e as {code?:string})?.code??'');if(/permission-denied|unauthenticated/.test(code))studioAuthorizedUid='';}
    }finally{if(current()){runtimeLoading=false;resumeSharedActive();}}
  }
  async function changeActivation(action:Activation['action'],mode?:RoutingMode){
    const uid=runtimeActorUid,generation=runtimeGeneration;
    if(!uid||auth?.currentUser?.uid!==uid||activating||runtimeLoading)return;
    if(activationPending&&pendingActivationUid!==uid){activationPending=null;pendingActivationUid='';void loadRuntime();return;}
    if(!activationPending){
      if(!runtime||!verifiedOwner||(action==='enable'&&(!savedRecipe||runtime.enabled))||(action!=='enable'&&!runtime.enabled)||(action==='setRoutingMode'&&(!activeDraft||!mode||mode===activeRoutingMode)))return;
      const chosen=action==='enable'?enableRoutingMode:mode;
      const question=action==='disable'?'Disable CRM lead capture for future incoming WhatsApp messages?':action==='setRoutingMode'?'Change assignment policy to '+policyLabel(chosen!)+' without disabling lead capture?': 'Enable CRM lead capture with '+policyLabel(chosen!)+'?';
      if(!window.confirm(question+(chosen==='present_round_robin'?' '+routingExplanation:'')))return;
    }
    const payload=activationPending??{action,expectedVersion:runtime!.version,requestId:crypto.randomUUID(),...(action==='enable'?{draftId:id,draftRevision:revision,...(enableRoutingMode==='present_round_robin'?{routingMode:enableRoutingMode}:{})}:action==='setRoutingMode'?{routingMode:mode!}:{})};
    activationPending=cloned(payload);pendingActivationUid=uid;activating=true;runtimeError='';
    const current=()=>runtimeMounted&&generation===runtimeGeneration&&runtimeActorUid===uid&&auth?.currentUser?.uid===uid;
    try{
      const confirmation=await runtimeCall(cloned(payload));if(!current())return;
      const expectedMode=payload.action==='setRoutingMode'?payload.routingMode:payload.action==='enable'?(payload.routingMode??'legacy_default'):'legacy_default';
      if(confirmation.applied&&(confirmation.applied.version!==payload.expectedVersion+1||confirmation.applied.routingMode!==expectedMode||confirmation.applied.enabled!==(payload.action!=='disable')))throw new Error('Confirmation receipt does not match this request.');
      if(!confirmation.applied&&payload.action==='setRoutingMode')throw new Error('Policy confirmation receipt missing.');
      runtime=confirmation;activationPending=null;pendingActivationUid='';
      await loadRuntime();if(!current())return;
      notice=runtime ? (runtime.enabled?'CRM lead workflow active · '+policyLabel(runtime.routingMode==='present_round_robin'?'present_round_robin':'legacy_default')+'.':'CRM lead workflow is disabled.') : 'Change saved; live status refresh unavailable. Check status again.';
    }catch(e){
      if(!current())return;
      const code=String((e as {code?:string})?.code??'');
      if(/invalid-argument|permission-denied|unauthenticated|not-found|aborted|failed-precondition|already-exists/.test(code)){activationPending=null;pendingActivationUid='';await loadRuntime();if(current())runtimeError=describe(e);}
      else runtimeError='Activation not confirmed. Retry the identical change.';
    }finally{if(current())activating=false;}
  }
  function newCrmWorkflow(){
    if(locked||runtime?.legacyBusinessRetired===true)return;newDraft('message_received');definition.name='New WhatsApp inquiry → CRM lead';definition.steps=[{kind:'create_crm_lead',value:'default',language:''}];definition.requireConsent=false;resetSample();
  }
  async function loadTemplates(){
    const uid=runtimeActorUid,generation=runtimeGeneration;if(!functions||templateLoading||!editorCurrent(uid,generation))return;
    templateLoading=true;templateError='';
    try {
      const value=await httpsCallable(functions,'manageWhatsAppTemplates',{timeout:20000})({action:'list'});
      if(editorCurrent(uid,generation)){templates=(value.data as {templates?:Template[]}).templates??[];catalogueHasMore=(value.data as {catalogueHasMore?:boolean}).catalogueHasMore===true;templatesLoaded=true;}
    }catch{if(editorCurrent(uid,generation))templateError='Could not load approved templates. Retry before selecting a reference.';}
    finally{if(editorCurrent(uid,generation))templateLoading=false;}
  }
  function resetSample(){
    sample={kind:definition.trigger.kind,value:definition.trigger.match,template:definition.trigger.template,windowOpen:true,consent:definition.requireConsent,existingLead:false};
    preview=null;
  }
  function newDraft(kind='message_received'){
    enableRoutingMode='legacy_default';
    if(locked||!ready||!editorCurrent(runtimeActorUid,runtimeGeneration))return;
    visualSelected='trigger';id=crypto.randomUUID();revision=0;confirmedDefinition='';definition=empty();definition.trigger.kind=kind;
    if(kind==='order_dispatched'||kind==='payment_verified'||kind==='follow_up_due'){definition.steps=[{kind:'send_template',value:'',language:''}];definition.requireConsent=true;void loadTemplates();}
    if(kind==='button_reply')void loadTemplates();
    editor=true;notice='';error='';resetSample();
  }
  function edit(d:Draft){
    enableRoutingMode='legacy_default';
    if(locked||!ready||!editorCurrent(runtimeActorUid,runtimeGeneration))return;
    visualSelected='trigger';id=d.id;revision=d.revision;definition=cloned(d.definition);confirmedDefinition=JSON.stringify(definition);editor=true;notice='';error='';resetSample();
    if(definition.trigger.kind==='button_reply'||definition.steps.some(s=>s.kind==='send_template'))void loadTemplates();
  }
  function triggerChanged(){
    definition.trigger.match='';definition.trigger.template='';resetSample();
    if(definition.trigger.kind==='button_reply')void loadTemplates();
  }
  function actionChanged(step:Step){
    step.value=step.kind==='assign_team'?'support':'';step.language='';
    if(step.kind==='create_crm_lead'){definition.steps=[{kind:'create_crm_lead',value:'default',language:''}];definition.trigger={kind:'message_received',match:'',template:''};definition.requireConsent=false;resetSample();}
    if(step.kind==='send_template'){definition.requireConsent=true;void loadTemplates();}
    preview=null;
  }
  function selectTemplate(step:Step,event:Event){
    const selection=(event.currentTarget as HTMLSelectElement).value;
    const match=approved.find(t=>t.name+'|'+t.language===selection);
    step.value=match?.name??'';step.language=match?.language??'';preview=null;
  }
  function closeEditor(){if(saving||pending||testing||activating||activationPending)return;editor=false;preview=null;notice='';error='';}
  async function save(){
    const uid=runtimeActorUid,generation=runtimeGeneration;if(!editorCurrent(uid,generation)||saving||(!pending&&!valid))return;
    const payload=pending??{action:'save' as const,id,revision,definition:cloned(definition)};
    pending=cloned(payload);saving=true;error='';notice='';
    try{
      const result=await call(cloned(payload)) as {id:string;revision:number;status:string};
      if(!editorCurrent(uid,generation))return;
      if(result.id!==id||result.status!=='draft'||result.revision!==payload.revision+1)throw new Error('Unconfirmed save.');
      revision=result.revision;confirmedDefinition=JSON.stringify(payload.definition);pending=null;notice='Draft saved. This draft is not active.';
      await load();
    } catch(e){
      if(!editorCurrent(uid,generation))return;
      const code=String((e as {code?:string})?.code??'');
      if(/invalid-argument|permission-denied|unauthenticated|not-found|aborted|failed-precondition/.test(code)){
        pending=null;error=describe(e);
      } else error='Save not confirmed. Retry the identical draft to avoid duplication.';
    }finally{if(editorCurrent(uid,generation))saving=false;}
  }
  async function testWorkflow(){
    const uid=runtimeActorUid,generation=runtimeGeneration;if(!editorCurrent(uid,generation)||locked||!valid)return;
    testing=true;preview=null;error='';
    try {const result=await call({action:'simulate',definition:cloned(definition),event:cloned(sample)}) as Preview;if(editorCurrent(uid,generation))preview=result;}
    catch(e){if(editorCurrent(uid,generation))error=describe(e);}finally{if(editorCurrent(uid,generation))testing=false;}
  }
  function addStep(){if(editorCurrent(runtimeActorUid,runtimeGeneration)&&!locked&&!crmRecipe&&definition.steps.length<5){definition.steps.push({kind:'add_tag',value:'',language:''});preview=null;}}
  function removeStep(index:number){if(editorCurrent(runtimeActorUid,runtimeGeneration)&&!locked&&definition.steps.length>1){definition.steps.splice(index,1);preview=null;}}
  function moveCanvasStep(from:number,to:number){if(locked||crmRecipe||!editorCurrent(runtimeActorUid,runtimeGeneration)||!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=definition.steps.length||to>=definition.steps.length||from===to)return;const steps=cloned(definition.steps);const [step]=steps.splice(from,1);steps.splice(to,0,step);definition.steps=steps;preview=null;visualSelected='action-'+to;}
  async function configureCanvasNode(key:string){const uid=runtimeActorUid,generation=runtimeGeneration;visualSelected=key;await tick();if(!editorCurrent(uid,generation)||!editor)return;const target=document.getElementById('workflow-config-'+key);if(!target)return;target.scrollIntoView({block:'nearest',behavior:'auto'});const input=target.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled)');if(input)input.focus({preventScroll:true});}
  function label(items:{value:string;label:string}[],v:string){return items.find(t=>t.value===v)?.label??v;}
</script>

<section class="wa-wf-workflows" aria-label="WhatsApp workflows">
  {#if !legacyMode&&!managedLegacyOpen}
    <h3 class="wa-wf-main-heading">Workflows</h3>
    {#if studioAuthorizedUid&&studioAuthorizedUid===runtimeActorUid}{#key runtimeActorUid}<AutomationManagedWorkflows actorUid={runtimeActorUid} accessReady={studioAccessReady} crmCaptureEnabled={runtime?.enabled??null} legacyRetired={runtime?.legacyBusinessRetired===true} onRetired={()=>void loadRuntime()} {businessBindings} onOpenLegacy={openManagedLegacy}/><AutomationWorkflowStudio actorUid={runtimeActorUid} accessReady={studioAccessReady} accessChecking={runtimeLoading} onBusinessBindings={v=>businessBindings=v} onRetryAccess={()=>void loadRuntime()}/>{/key}
    {:else if runtimeLoading}<p role="status">Verifying workflow access…</p>
    {:else if runtimeError}<p class="wa-wf-message wa-wf-error" role="alert">Workflow access could not be verified.</p><button class="wa-wf-secondary" onclick={()=>void loadRuntime()}>Retry access check</button>
    {:else}<p class="wa-wf-message" role="status">Owner or super administrator access required.</p>{/if}
  {:else}
  {#if managedLegacyOpen}<button type="button" class="wa-wf-secondary" disabled={saving||!!pending||testing||activating||!!activationPending} onclick={closeManagedLegacy}>← Back to Workflow Canvas</button>{/if}
  <div class="wa-wf-intro"><div class="wa-wf-title"><span aria-hidden="true" class="wa-wf-studio-mark">⌘</span><div><strong>Automation Studio</strong><small>Design, configure &amp; preview</small></div></div><div class="wa-wf-statuses"><span class="wa-wf-draft-chip" class:wa-wf-status-live={runtime?.enabled===true&&!runtimeLoading&&!runtimeError}>{runtimeLoading?'Checking CRM status':runtimeError?'CRM status unverified':runtime ? (runtime.enabled?'CRM capture active':'CRM capture disabled') : 'CRM status unverified'}</span><span class="wa-wf-draft-chip">Customer-wide replies off</span></div></div>
  <p class="wa-wf-safe-note">Text and template actions stay in test mode. Only an explicitly enabled CRM lead workflow can create internal leads.</p>
  {#if error}<p class="wa-wf-message wa-wf-error" role="alert">{error}</p>{/if}
  {#if notice}<p class="wa-wf-message wa-wf-success" role="status">{notice}</p>{/if}
  {#if loading && !ready && !editor}<p role="status">Loading workflow drafts…</p>
  {:else if !ready && !editor}<button class="wa-wf-secondary" onclick={()=>void load()}>Retry</button>
  {:else if editor}
    <div class="wa-wf-editor-heading"><button class="wa-wf-secondary" disabled={saving||testing||activating||!!pending||!!activationPending} onclick={closeEditor}>← Drafts</button><strong>{revision?'Edit workflow':'New workflow'}</strong><span class="wa-wf-draft-chip">{activeDraft?'Active':'Draft'}</span></div>
    {#if !revision}<p class="wa-wf-hint">Existing draft editor. The new standalone workflow canvas is not part of this release.</p>{/if}
    <WorkflowCanvas {definition} {triggers} {actionTypes} {locked} {crmRecipe} onSelect={configureCanvasNode} onMove={moveCanvasStep} onAdd={addStep}/>
    <div class="wa-wf-editor-workbench"><div class="wa-wf-editor-main">
    <fieldset class="wa-wf-edit-fields" disabled={locked} oninput={()=>preview=null} onchange={()=>preview=null}>
      <label class="wa-wf-workflow-name">Workflow name<input maxlength="80" bind:value={definition.name} placeholder="e.g. New inquiry follow-up"/></label>
      <div class={"wa-wf-flow-card"+(visualSelected==='trigger'?" wa-wf-selected":"")} id="workflow-config-trigger"><div class="wa-wf-step-heading"><span>01</span><div><h3>When this happens</h3><p>Choose the trigger</p></div></div>
        <label>Trigger<select bind:value={definition.trigger.kind} disabled={crmRecipe} onchange={triggerChanged}>{#each triggers as t}<option value={t.value}>{t.label}</option>{/each}</select></label>
        {#if ['keyword','button_reply'].includes(definition.trigger.kind)}<label>{definition.trigger.kind==='keyword'?'Exact keyword (case insensitive)':'Exact button reply payload ID'}<input maxlength="256" bind:value={definition.trigger.match} placeholder={definition.trigger.kind==='keyword'?'hello':'reorder'}/></label>{/if}
        {#if definition.trigger.kind==='button_reply'}<label>Source template name<input maxlength="100" bind:value={definition.trigger.template} placeholder="order_menu" list="source-template-names"/></label><datalist id="source-template-names">{#each approved as t}<option value={t.name}></option>{/each}</datalist><small class="wa-wf-hint">Use the exact originating template and button payload, not the visible button label. Live matching is not enabled.</small>{/if}
      </div>
      <div class="wa-wf-connector" aria-hidden="true">↓</div>
      <div class={"wa-wf-flow-card"+(visualSelected==='condition'?" wa-wf-selected":"")} id="workflow-config-condition"><div class="wa-wf-step-heading"><span>02</span><div><h3>Check conditions</h3><p>Protect customer preferences</p></div></div>
        <label class="wa-wf-check"><input type="checkbox" bind:checked={definition.requireConsent} disabled={crmRecipe||definition.steps.some(s=>s.kind==='send_template')}/><span>Require recorded WhatsApp consent</span></label>
        <small class="wa-wf-hint">{crmRecipe?'Internal CRM capture does not grant consent to send marketing messages. Existing leads are skipped.':'Text replies are always blocked when the 24-hour window is closed. Templates require consent and later live approval verification.'}</small>
      </div>
      <div class="wa-wf-connector" aria-hidden="true">↓</div>
      <div class="wa-wf-flow-card"><div class="wa-wf-step-heading"><span>03</span><div><h3>Then do this</h3><p>One message maximum, up to five steps</p></div></div>
        {#each definition.steps as step,i}
          <div class={"wa-wf-action-row"+(visualSelected==='action-'+i?" wa-wf-selected":"")} id={'workflow-config-action-'+i}><div class="wa-wf-action-header"><strong>Action {i+1}</strong>{#if definition.steps.length>1}<button class="wa-wf-secondary wa-wf-small" onclick={()=>removeStep(i)}>Remove</button>{/if}</div>
            <label>Action type<select bind:value={step.kind} onchange={()=>actionChanged(step)}>{#each actionTypes as a}<option value={a.value}>{a.label}</option>{/each}</select></label>
            {#if step.kind==='reply_text'}<label>Reply text<textarea rows="3" maxlength="1024" bind:value={step.value} placeholder="Type the proposed reply…"></textarea></label>
            {:else if step.kind==='send_template'}<label>Approved template<select value={step.value+'|'+step.language} onchange={e=>selectTemplate(step,e)}><option value="|">Choose a template</option>{#if step.value&&!approved.some(t=>t.name===step.value&&t.language===step.language)}<option value={step.value+'|'+step.language}>{step.value} · {step.language} (not verified)</option>{/if}{#each approved as t}<option value={t.name+'|'+t.language}>{t.name} · {t.language}</option>{/each}</select></label>
              <button class="wa-wf-secondary wa-wf-small" disabled={templateLoading} onclick={()=>void loadTemplates()}>{templateLoading?'Loading…':templatesLoaded?'Refresh templates':'Load templates'}</button>{#if templateError}<small class="wa-wf-hint">{templateError}</small>{/if}
            {:else if step.kind==='create_crm_lead'}<p class="wa-wf-hint">Creates a new CRM lead only if the sender does not already have one. Source: WhatsApp · Stage: New · Default telecaller or unassigned. No marketing consent or outbound message.</p>
            {:else if step.kind==='add_tag'}<label>Tag name<input maxlength="50" bind:value={step.value} placeholder="New inquiry"/></label>
            {:else}<label>Proposed team<select bind:value={step.value}><option value="sales">Sales</option><option value="support">Support</option><option value="dispatch">Dispatch</option></select></label>{/if}
          </div>
        {/each}
        <button class="wa-wf-secondary" disabled={crmRecipe||definition.steps.length>=5} onclick={addStep}>＋ Add action</button>
      </div>
    </fieldset>
    <div class="wa-wf-save-bar"><button class="wa-wf-primary" disabled={activeDraft||saving||testing||activating||!!activationPending||(!valid&&!pending)} onclick={()=>void save()}>{saving?'Saving…':pending?'Retry exact save':'Save draft'}</button></div>
    </div><aside class="wa-wf-editor-side" aria-label="Publication and simulation">
    {#if crmRecipe}
      <div class="wa-wf-flow-card"><div class="wa-wf-step-heading"><span>CRM</span><div><h3>Live CRM lead capture</h3><p>Future incoming WhatsApp messages only</p></div></div>
        {#if runtimeError}<p class="wa-wf-message wa-wf-error" role="alert">{runtimeError}</p>{/if}
        {#if activationPending}<button class="wa-wf-primary" disabled={activating} onclick={()=>void changeActivation(activationPending!.action)}>Retry exact change</button>
        {:else if activeDraft}<div class="wa-wf-policy" aria-label="Assignment policy"><strong>{policyLabel(activeRoutingMode)}</strong><small>{routingExplanation}</small><button type="button" class="wa-wf-primary" disabled={activating||runtimeLoading||!verifiedOwner} onclick={()=>void changeActivation('setRoutingMode',activeRoutingMode==='present_round_robin'?'legacy_default':'present_round_robin')}>{activeRoutingMode==='present_round_robin'?'Return to default assignment':'Enable present-only assignment'}</button></div><button class="wa-wf-secondary" disabled={activating||runtimeLoading||!verifiedOwner} onclick={()=>void changeActivation('disable')}>Disable workflow</button>
        {:else if !runtime}<button class="wa-wf-secondary" onclick={()=>void loadRuntime()}>Check live status</button>
        {:else if runtime.enabled}<p class="wa-wf-hint">Another CRM lead workflow is active. Disable it first.</p>
        {:else}<div class="wa-wf-policy"><label for="crm-routing-policy">Assignment policy</label><select id="crm-routing-policy" bind:value={enableRoutingMode} disabled={!verifiedOwner||activating||runtimeLoading}><option value="legacy_default">Default assignment</option><option value="present_round_robin">Present telecallers only</option></select>{#if enableRoutingMode==='present_round_robin'}<small>{routingExplanation}</small>{/if}</div><button class="wa-wf-primary" disabled={!savedRecipe||activating||runtimeLoading||saving||!!pending||!verifiedOwner} onclick={()=>void changeActivation('enable')}>Enable CRM lead workflow</button><small class="wa-wf-hint">Save first, then enable. New enquiries create or reuse one lead per matched sender. No historical import or messages sent.</small>{/if}
      </div>
    {/if}
    {#if verifiedOwner&&definition.trigger.kind==='keyword'&&id}{#key runtimeActorUid+':'+id}<LinearWorkflowPublication actorUid={runtimeActorUid} draftId={id} draftRevision={revision} savedExact={revision>0&&JSON.stringify(definition)===confirmedDefinition&&!saving&&!pending} requireConsent={definition.requireConsent} keyword={definition.trigger.match}/>{/key}{/if}
    <div class="wa-wf-flow-card wa-wf-simulator"><div class="wa-wf-step-heading"><span>✓</span><div><h3>Test with sample event</h3><p>No real customer data or messages</p></div></div>
      <fieldset disabled={locked} oninput={()=>preview=null} onchange={()=>preview=null}>
        <label>Sample event<select bind:value={sample.kind}>{#each triggers as t}<option value={t.value}>{t.label}</option>{/each}</select></label>
        {#if ['keyword','button_reply'].includes(sample.kind)}<label>Sample keyword / payload<input bind:value={sample.value} maxlength="256"/></label>{/if}
        {#if sample.kind==='button_reply'}<label>Sample source template<input bind:value={sample.template} maxlength="100"/></label>{/if}
        <label class="wa-wf-check"><input type="checkbox" bind:checked={sample.windowOpen}/><span>Sample 24-hour window open</span></label>
        <label class="wa-wf-check"><input type="checkbox" bind:checked={sample.consent}/><span>Sample customer consent recorded</span></label>
        {#if crmRecipe}<label class="wa-wf-check"><input type="checkbox" bind:checked={sample.existingLead}/><span>Sample sender already has a CRM lead</span></label>{/if}
        <button class="wa-wf-secondary" disabled={!valid} onclick={()=>void testWorkflow()}>{testing?'Testing…':'Run simulation'}</button>
      </fieldset>
      {#if preview}<div class="wa-wf-result" role="status"><b>{preview.matched?'Trigger matched':'Trigger did not match'} · {preview.conditionMet?'Condition passed':'Condition blocked'}</b>{#each preview.actions as action}<p><strong>{label(actionTypes,action.kind)}:</strong> {action.result==='preview'?'Would proceed (preview only)':action.reason}</p>{/each}<small>No action executed.</small></div>{/if}
    </div>
    </aside></div>
  {:else}
    <div class="wa-wf-list-panel"><div class="wa-wf-list-heading"><div><h3>Workflows</h3><small>Active workflows</small></div><button class="wa-wf-primary" onclick={()=>newDraft()}>＋ New workflow</button></div>
      {#if runtimeLoading}<p role="status" class="wa-wf-empty">Checking active workflows…</p>
      {:else if runtimeError||!runtime}<p class="wa-wf-empty">Active workflow status unavailable.</p>
      {:else if runtime.enabled}
        {@const active=drafts.find(draft=>draft.id===runtime?.draftId&&draft.revision===runtime?.draftRevision)}
        {#if active}<div class="wa-wf-draft-list"><button class="wa-wf-draft-row" onclick={()=>edit(active)}><span><strong>{active.definition.name}</strong><small>{label(triggers,active.definition.trigger.kind)} · {active.definition.steps.length} action(s)</small></span><span class="wa-wf-draft-chip">Active ›</span></button></div>
        {:else}<p class="wa-wf-empty">Active workflow is running. Its saved revision is unavailable.</p>{/if}
      {:else}<p class="wa-wf-empty">No active CRM workflows.</p>{/if}
    </div>
    <details class="wa-wf-advanced" bind:open={advancedOpen}><summary>Advanced settings and drafts</summary>
    {#if advancedOpen}
    <div class="wa-wf-list-panel"><div class="wa-wf-list-heading"><div><h3>Saved workflows</h3><small>Saved drafts and existing workflow configuration</small></div></div>
    {#if drafts.length}<div class="wa-wf-draft-list">{#each drafts.filter(draft=>!(runtime?.enabled&&runtime.draftId===draft.id)) as draft (draft.id)}<button class="wa-wf-draft-row" onclick={()=>edit(draft)}><span><strong>{draft.definition.name}</strong><small>{label(triggers,draft.definition.trigger.kind)} · {draft.definition.steps.length} action(s)</small></span><span class="wa-wf-draft-chip">Draft ›</span></button>{/each}</div>{:else}<p class="wa-wf-empty">No saved drafts yet.</p>{/if}
    {#if hasMore}<p class="wa-wf-hint">Showing 100 most recently updated drafts.</p>{/if}</div>
    {#if verifiedOwner}{#key runtimeActorUid}<TemplateJourneyBuilder actorUid={runtimeActorUid} {templates} {templatesLoaded} {templateLoading} {templateError} {catalogueHasMore} onLoadTemplates={loadTemplates}/>{/key}{/if}
    <div class="wa-wf-home-grid">
    {#if !runtime?.legacyBusinessRetired}<div class="wa-wf-flow-card wa-wf-runtime">
      <div class="wa-wf-monitor-head"><div><h3>CRM lead automation</h3><small>{runtimeLoading?'Checking status…':runtimeCheckedAt?'Checked '+runTime(runtimeCheckedAt):'Status not verified'}</small></div><button class="wa-wf-secondary wa-wf-small" disabled={runtimeLoading||activating||!!activationPending} onclick={()=>void loadRuntime()} aria-label="Refresh CRM workflow status">↻ Refresh</button></div>
      {#if runtimeError}<p class="wa-wf-message wa-wf-error" role="alert">{runtimeError}</p>{/if}
      <div class="wa-wf-monitor-status"><span class:wa-wf-live={runtime?.enabled===true}>{runtime ? (runtime.enabled?'● Active':'○ Disabled') : '○ Unknown'}</span><small>{runtime?.enabled?policyLabel(activeRoutingMode):'Checks every minute while open'}</small></div>
      {#if runtime}
        <div class="wa-wf-stats" aria-label="Recent workflow results">
          <div><b>{recentCreated}</b><small>Created</small></div><div><b>{recentExisting}</b><small>Existing</small></div><div><b>{recentReview}</b><small>Review</small></div>
        </div>
        <small class="wa-wf-hint">Most recent {recentRuns.length} result{recentRuns.length===1?'':'s'} (up to 20), not lifetime totals.</small>
        {#if recentRuns.length}
          <details class="wa-wf-run-list">
            <summary>Recent activity</summary>
            {#each recentRuns as result (result.id)}
              <div class="wa-wf-run-row">
                <div>
                  <strong>{runLabel(result.result)}</strong>
                  {#if result.leadNo}<small>{result.leadNo}</small>{/if}
                  {#if runtime?.canReviewIdentity && result.result==='identity_review_required'}
                    <button type="button" class="wa-wf-secondary wa-wf-small" disabled={!!inspecting}
                      aria-label={'Check identity conflict for '+runTime(result.createdAt)} onclick={()=>void inspectRun(result.id)}>
                      {inspecting===result.id?'Checking…':reviewId===result.id?'Check again':'Review details'}
                    </button>
                  {/if}
                </div>
                <time datetime={result.createdAt}>{runTime(result.createdAt)}</time>
              </div>
              {#if runtime?.canReviewIdentity && reviewId===result.id}
                <div class="wa-review" role="status">
                  {#if reviewError}{reviewError}
                  {:else if review}
                    <strong>Conversation reference · {review.conversation}</strong>
                    <p><b>At run time</b> · {review.recorded ? reasonText[review.recorded] : 'No specific reason was recorded.'}</p>
                    <p><b>At last check</b> · {reasonText[review.current]}</p>
                    {#if review.candidates.length}<p>Possible leads · {review.candidates.join(', ')}. Search these numbers in CRM &amp; Leads.</p>{/if}
                    {#if review.current==='multiple_leads'}
                      <p>Check Reports &amp; Quality → Possible duplicate enquiries. Recording a review does not merge leads.</p>
                    {:else if ['multiple_customers','customer_leads','customer_mismatch'].includes(review.current)}
                      <p>Verify ownership in Customers and compare the linked CRM leads before any correction.</p>
                    {:else if ['missing_lead','invalid_link','link_mismatch','unavailable'].includes(review.current)}
                      <p>Ask an administrator to verify the sender link using the conversation reference and run time.</p>
                    {/if}
                    <small>Read-only check. No lead was changed and no message was sent.</small>
                  {/if}
                </div>
              {/if}
            {/each}
          </details>
        {:else}<p class="wa-wf-hint">No workflow results recorded yet.</p>{/if}
      {/if}
    </div>
    {/if}<div class="wa-wf-quick-start"><h3 class="wa-wf-preset-title">Quick start</h3>
    {#if !runtime?.legacyBusinessRetired}<button class="wa-wf-preset" onclick={newCrmWorkflow}><strong>WhatsApp → CRM lead</strong><small>Automatically capture new inquiries without duplicates</small><span aria-hidden="true">›</span></button>{/if}
    <div class="wa-wf-presets">{#each [{kind:'keyword',title:'Keyword reply',description:'Respond to a specific phrase'},{kind:'button_reply',title:'Button journey',description:'Route a template quick reply'},{kind:'order_dispatched',title:'Dispatch notification',description:'Prepare an order status message'},{kind:'follow_up_due',title:'Follow-up',description:'Plan a reminder for consented customers'}] as p}
      <button class="wa-wf-preset" onclick={()=>newDraft(p.kind)}><strong>{p.title}</strong><small>{p.description}</small><span aria-hidden="true">›</span></button>
    {/each}</div></div></div>
    {#if verifiedOwner}{#key runtimeActorUid}<section class="wa-wf-owner-tools" aria-label="Owner automation controls"><h3>Owner controls</h3><div class="wa-wf-owner-grid">{#if !runtime?.legacyBusinessRetired}<CtwaOrderingControl actorUid={runtimeActorUid}/>{/if}<OwnerPaymentVerification actorUid={runtimeActorUid}/><OrderLifecycleReview actorUid={runtimeActorUid}/></div></section>{/key}{/if}
    {/if}
    </details>
  {/if}
  {/if}
</section>

<style>
.wa-wf-main-heading{margin:0 0 10px;font-size:18px;color:#492d21}
.wa-wf-advanced{margin-top:12px}.wa-wf-advanced>summary{cursor:pointer;color:#536758;font-size:13px;padding:10px 2px}.wa-wf-advanced[open]>summary{margin-bottom:12px}
.wa-wf-selected{outline:2px solid #73a081;outline-offset:1px;scroll-margin-top:10px}
.wa-wf-policy{display:grid;gap:7px;padding:10px;border:1px solid #dce7db;border-radius:10px;background:#f8fbf7;min-width:0}.wa-wf-policy small{font-size:12px;line-height:1.4;color:#536758;overflow-wrap:anywhere}.wa-wf-policy select{min-height:40px;width:100%;border:1px solid #d0ded0;border-radius:8px;background:white;color:#24432c;padding:8px;font-size:13px}

.wa-review:not(:empty){background:#f6f8f3;border-left:3px solid #819364;padding:12px;color:#30432e;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.wa-review p{margin:6px 0}
.wa-wf-run-row button{min-height:44px}

.wa-wf-workflows{color:#21382a;max-width:780px;margin:auto;padding:0;display:grid;gap:12px}.wa-wf-workflows *{box-sizing:border-box}.wa-wf-intro,.wa-wf-list-heading,.wa-wf-editor-heading,.wa-wf-action-header{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.wa-wf-list-heading h3,.wa-wf-preset-title,.wa-wf-step-heading h3{margin:0;font-size:16px;letter-spacing:-.02em}.wa-wf-intro small{font-size:12px;color:#607266}.wa-wf-step-heading p{margin:3px 0 0;font-size:12px;color:#607266}.wa-wf-draft-chip{color:#7f5a19;background:#fff2d6;border-radius:20px;padding:5px 9px;font-weight:700;font-size:11px;white-space:nowrap}.wa-wf-safe-note,.wa-wf-message,.wa-wf-empty,.wa-wf-hint{padding:10px;background:#f1f6f0;border-radius:10px;font-size:12px;margin:0;line-height:1.5}.wa-wf-message.wa-wf-error{background:#fce9e6;color:#8b271a}.wa-wf-message.wa-wf-success{background:#e5f4e8;color:#275c35}.wa-wf-primary,.wa-wf-secondary{min-height:44px;border-radius:10px;font:inherit;font-size:13px;font-weight:650;padding:0 14px;cursor:pointer}.wa-wf-primary{background:#325a37;color:white;border:0}.wa-wf-secondary{background:#fff;color:#315a38;border:1px solid #dbe5d9}.wa-wf-small{min-height:36px;font-size:12px}.wa-wf-primary:disabled,.wa-wf-secondary:disabled{opacity:.55;cursor:not-allowed}.wa-wf-draft-list,.wa-wf-presets{display:grid;gap:8px}.wa-wf-presets{grid-template-columns:repeat(2,minmax(0,1fr))}.wa-wf-draft-row,.wa-wf-preset{display:flex;text-align:left;align-items:center;justify-content:space-between;gap:8px;padding:12px;border:1px solid #dce7d9;border-radius:12px;background:#fff;color:inherit;cursor:pointer;font:inherit;min-height:68px}.wa-wf-draft-row strong,.wa-wf-draft-row small,.wa-wf-preset strong,.wa-wf-preset small{display:block;overflow-wrap:anywhere}.wa-wf-preset{display:grid;grid-template-columns:1fr auto}.wa-wf-preset small{grid-column:1;color:#607266;font-size:12px}.wa-wf-preset span{grid-column:2;grid-row:1/3}.wa-wf-draft-row small,.wa-wf-list-heading small{font-size:12px;color:#607266}.wa-wf-flow-card{background:white;border:1px solid #dce7d9;border-radius:14px;padding:14px;display:grid;gap:10px}.wa-wf-step-heading{display:flex;gap:10px;align-items:center}.wa-wf-step-heading>span{background:#e7f0e4;color:#325a37;font-weight:700;font-size:13px;padding:10px;border-radius:10px}.wa-wf-connector{text-align:center;color:#6c8c6c;font-size:20px;line-height:1;margin:3px}.wa-wf-workflows fieldset{border:0;margin:0;padding:0;min-width:0;display:grid;gap:10px}.wa-wf-workflows label{font-size:12px;font-weight:650;display:grid;gap:5px;min-width:0}.wa-wf-workflows input:not([type=checkbox]),.wa-wf-workflows select,.wa-wf-workflows textarea{width:100%;min-width:0;min-height:44px;border:1px solid #dce5d9;border-radius:9px;background:#fbfcfa;color:#21382a;font:inherit;font-size:14px;padding:9px}.wa-wf-workflows textarea{resize:vertical}.wa-wf-workflows .wa-wf-check{display:grid;grid-template-columns:22px minmax(0,1fr);align-items:center;gap:9px;width:100%;height:auto;min-height:44px;min-width:0;padding:4px 0;border-radius:0;background:transparent;color:inherit;text-align:left;line-height:1.4;overflow-wrap:normal}.wa-wf-workflows .wa-wf-check span{min-width:0;overflow-wrap:normal;word-break:normal}.wa-wf-workflows .wa-wf-check input{width:20px;height:20px;min-height:20px;max-width:20px;margin:0;padding:0;accent-color:#325a37;flex:none;align-self:center}.wa-wf-action-row{display:grid;gap:9px;background:#f8faf7;border:1px solid #e5ebe3;border-radius:10px;padding:10px}.wa-wf-action-header strong{font-size:12px}.wa-wf-hint{padding:6px 8px;color:#5d6e60}.wa-wf-save-bar{display:flex;justify-content:flex-end}.wa-wf-result{background:#edf4ea;border-radius:10px;padding:12px;font-size:12px}.wa-wf-result p{margin:8px 0}.wa-wf-result small{color:#4f6753}.wa-wf-workflows button:focus-visible,.wa-wf-workflows input:focus-visible,.wa-wf-workflows select:focus-visible,.wa-wf-workflows textarea:focus-visible{outline:2px solid #527c52;outline-offset:2px}@media(max-width:520px){.wa-wf-presets{grid-template-columns:1fr}.wa-wf-flow-card{padding:11px}.wa-wf-editor-heading strong{font-size:14px}.wa-wf-save-bar .wa-wf-primary{width:100%}}
.wa-wf-monitor-head,.wa-wf-monitor-status,.wa-wf-run-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}.wa-wf-monitor-head h3{margin:0;font-size:15px}.wa-wf-monitor-head small,.wa-wf-monitor-status small,.wa-wf-run-row small,.wa-wf-run-row time{font-size:11px;color:#607266}.wa-wf-monitor-status>span{background:#f2f3ef;padding:5px 9px;border-radius:999px;font-size:12px;font-weight:700;color:#5d6e60}.wa-wf-monitor-status>span.wa-wf-live{background:#e5f4e8;color:#275c35}.wa-wf-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.wa-wf-stats>div{display:grid;gap:3px;border:1px solid #e0e8de;background:#f8faf7;border-radius:10px;padding:9px;text-align:center}.wa-wf-stats b{font-size:21px;font-variant-numeric:tabular-nums}.wa-wf-stats small{font-size:11px;color:#607266}.wa-wf-run-list summary{font-size:13px;font-weight:700;cursor:pointer;padding:7px 0}.wa-wf-run-row{border-top:1px solid #e5ebe3;padding:8px 0;align-items:flex-start}.wa-wf-run-row>div{display:grid;gap:4px;min-width:0}.wa-wf-run-row strong{font-size:12px;overflow-wrap:anywhere}.wa-wf-run-row time{white-space:nowrap;flex:none}.wa-wf-run-list{max-height:300px;overflow:auto;overscroll-behavior:contain}

/* Compact studio: local presentation only. Runtime, gates and callbacks are unchanged. */
.wa-wf-workflows{max-width:1420px;gap:9px;min-width:0}
.wa-wf-intro{background:#143d30;color:#fff;border-radius:14px;padding:10px 13px;gap:8px;min-width:0;align-items:center}
.wa-wf-title{display:flex;align-items:center;gap:9px;min-width:0}.wa-wf-title>div{display:grid;gap:2px;min-width:0}.wa-wf-title strong{font-size:16px;letter-spacing:-.02em;line-height:1.2}.wa-wf-title small{color:#d1e5d8;font-size:11px}
.wa-wf-studio-mark{width:34px;height:34px;display:grid;place-items:center;border:1px solid #8ec8a45f;background:#27614a;border-radius:9px;color:#fff;font-size:22px;flex:none}
.wa-wf-statuses{display:flex;flex-wrap:wrap;align-items:center;gap:5px;min-width:0}.wa-wf-statuses .wa-wf-draft-chip{white-space:normal;background:#f4e8ce;color:#63451c;padding:4px 8px;line-height:1.25}.wa-wf-statuses .wa-wf-status-live{background:#def2e3;color:#184f31}
.wa-wf-safe-note{padding:6px 9px;font-size:11px;border:1px solid #deeadf;background:#f8faf7;color:#536758;border-radius:8px}
.wa-wf-list-panel,.wa-wf-quick-start,.wa-wf-owner-tools{padding:11px;border:1px solid #dce7df;background:white;border-radius:13px;display:grid;gap:8px;min-width:0}
.wa-wf-list-heading{gap:6px}.wa-wf-list-heading h3,.wa-wf-owner-tools h3{font-size:15px;margin:0}.wa-wf-list-heading small{font-size:11px}.wa-wf-empty{padding:7px 9px;font-size:11px}.wa-wf-draft-list{max-height:300px;overflow:auto;overscroll-behavior:contain;gap:5px;padding:2px}.wa-wf-draft-row{min-height:52px;padding:7px 10px;border-radius:9px}.wa-wf-draft-row strong{font-size:13px}
.wa-wf-home-grid,.wa-wf-owner-grid,.wa-wf-editor-workbench{display:grid;gap:9px;min-width:0;align-items:start}.wa-wf-editor-main,.wa-wf-editor-side{display:grid;gap:9px;min-width:0}
.wa-wf-editor-heading{padding:5px 3px;gap:7px}.wa-wf-editor-heading .wa-wf-secondary{min-height:44px}.wa-wf-presets{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.wa-wf-preset{min-height:56px;padding:8px;border-radius:9px;grid-template-columns:minmax(0,1fr) auto;gap:4px}.wa-wf-preset strong{font-size:12px}.wa-wf-preset small{font-size:11px;line-height:1.25}
.wa-wf-flow-card{padding:10px;gap:8px;border-radius:12px;min-width:0}.wa-wf-step-heading{gap:8px}.wa-wf-step-heading>span{min-width:32px;text-align:center;padding:7px;border-radius:8px}.wa-wf-step-heading h3{font-size:14px}.wa-wf-step-heading p{font-size:11px;margin:2px 0 0}.wa-wf-action-row{padding:8px;gap:7px}
.wa-wf-workflows .wa-wf-primary,.wa-wf-workflows .wa-wf-secondary{min-height:44px}.wa-wf-workflows fieldset{gap:7px}.wa-wf-connector{margin:0;font-size:17px;line-height:1}.wa-wf-workflows label{gap:3px}.wa-wf-workflows .wa-wf-small{min-height:44px}.wa-wf-workflows input:not([type=checkbox]),.wa-wf-workflows select,.wa-wf-workflows textarea{padding:8px}
.wa-wf-monitor-head{flex-wrap:wrap}.wa-wf-monitor-status{flex-wrap:wrap}.wa-wf-stats>div{padding:6px}.wa-wf-stats b{font-size:19px}.wa-wf-run-list{max-height:220px}.wa-wf-hint{overflow-wrap:anywhere}
@media(min-width:850px){.wa-wf-home-grid,.wa-wf-owner-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.wa-wf-editor-workbench{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}.wa-wf-edit-fields{grid-template-columns:repeat(2,minmax(0,1fr))}.wa-wf-edit-fields .wa-wf-workflow-name,.wa-wf-edit-fields>.wa-wf-flow-card:last-child{grid-column:1/-1}.wa-wf-edit-fields>.wa-wf-connector{display:none}}
@media(max-width:520px){.wa-wf-intro{padding:8px;gap:6px}.wa-wf-title strong{font-size:14px}.wa-wf-studio-mark{width:30px;height:30px}.wa-wf-statuses{gap:4px}.wa-wf-statuses .wa-wf-draft-chip{font-size:10px}.wa-wf-flow-card,.wa-wf-list-panel,.wa-wf-quick-start,.wa-wf-owner-tools{padding:8px}.wa-wf-editor-heading{padding:2px}.wa-wf-presets{grid-template-columns:1fr}.wa-wf-draft-list{max-height:210px}}
</style>
