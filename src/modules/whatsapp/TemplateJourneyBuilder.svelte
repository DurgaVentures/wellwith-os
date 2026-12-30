<script lang="ts">
  import {onMount} from 'svelte';
  import GraphConfigurationPanel from './GraphConfigurationPanel.svelte';
  import {auth} from '../../services/firebase/client';
  import {validateGraphDraft,simulateGraphDraft,type GraphSample} from '../../../functions/src/whatsapp/workflowGraphModel';
  import {reviewGraphStaticReplyBranch} from '../../../functions/src/whatsapp/workflowGraphReplyPlan';
  type ButtonMeta={index:number;kind:'reply'|'external_url'|'phone'|'unsupported';label:string};
  type TemplateMeta={id?:string;name:string;language:string;status:string;bodyVariableCount?:number;buttonMetadataState?:string;workflowButtons?:ButtonMeta[]};
  type Source={id:string;name:string;language:string;buttons:ButtonMeta[]};
  type Kind='condition'|'reply_text'|'send_template'|'add_tag'|'assign_team'|'create_crm_lead'|'collect'|'wait'|'handoff'|'end'|'review_order'|'simulate_payment';
  type GraphNode={id:string;kind:Kind;config:Record<string,any>};
  type GraphEdge={id:string;from:string;port:string;to:string};
  type Graph={schemaVersion:1;mode:'local-preview';id:string;name:string;template:Source|null;nodes:GraphNode[];edges:GraphEdge[]};
  type Port={id:string;label:string;external?:boolean};
  let {actorUid,templates,templatesLoaded,templateLoading,templateError,catalogueHasMore,onLoadTemplates}:{
    actorUid:string;templates:TemplateMeta[];templatesLoaded:boolean;templateLoading:boolean;templateError:string;catalogueHasMore:boolean;onLoadTemplates:()=>void;
  }=$props();
  const kinds:{kind:Kind;label:string;icon:string;description:string}[]=[
    {kind:'reply_text',label:'Auto reply',icon:'↪',description:'Preview a text reply'},
    {kind:'send_template',label:'Send template',icon:'✉',description:'Map approved template variables'},
    {kind:'condition',label:'Condition',icon:'◇',description:'True, false or else'},
    {kind:'collect',label:'Collect data',icon:'▤',description:'Sample address or order fields'},
    {kind:'wait',label:'Wait',icon:'◷',description:'Preview a wait, no scheduled job'},
    {kind:'review_order',label:'Review order',icon:'✓',description:'Synthetic order review only'},
    {kind:'simulate_payment',label:'Payment preview',icon:'₹',description:'Fake Razorpay example, no link'},
    {kind:'create_crm_lead',label:'CRM lead',icon:'＋',description:'Preview internal capture'},
    {kind:'add_tag',label:'Add tag',icon:'#',description:'Preview a tag'},
    {kind:'assign_team',label:'Assign team',icon:'↦',description:'Preview routing'},
    {kind:'handoff',label:'Hand off',icon:'↗',description:'End at a team'},
    {kind:'end',label:'End journey',icon:'■',description:'End the preview'}
  ];
  const variables=['name','address','city','state','pincode','product','quantity'] as const;
  const teams=['sales','support','dispatch','telecaller','manager'];
  const conditions=[{id:'windowOpen',label:'24-hour window open'},{id:'consent',label:'Recorded consent'},{id:'existingLead',label:'Existing CRM lead'}];
  const blank=():Graph=>({schemaVersion:1,mode:'local-preview',id:crypto.randomUUID(),name:'New template journey',template:null,nodes:[],edges:[]});
  let graph=$state<Graph>(blank()),role=$state(''),mounted=false,open=$state(false),selected=$state('source'),kindToAdd=$state<Kind>('reply_text'),pending=$state<{from:string;port:string}|null>(null),dragPort=$state(false),notice=$state(''),testResult=$state<ReturnType<typeof simulateGraphDraft>|null>(null),saved=$state(false);
  const storageKey=()=> 'ww-workflow-local-graph-v1:'+actorUid;
  const live=()=>mounted&&['owner','super_admin'].includes(role)&&auth?.currentUser?.uid===actorUid;
  const copy=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
  const approved=$derived(templates.filter(t=>t.status==='APPROVED'&&typeof t.id==='string'&&/^[1-9]\d{0,39}$/.test(t.id)&&/^[a-z0-9_]{1,128}$/.test(t.name)&&/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(t.language)));
  const validButtons=(v:unknown):v is ButtonMeta[]=>Array.isArray(v)&&v.length>0&&v.length<=10&&v.every((b,i)=>b&&b.index===i&&['reply','external_url','phone','unsupported'].includes(b.kind)&&typeof b.label==='string'&&b.label.trim().length>0&&b.label.length<=120&&!/[\u0000-\u001f\u007f]/.test(b.label));
  const sourceKey=$derived(graph.template?graph.template.id+'|'+graph.template.language:'');
  const selectedNode=$derived(graph.nodes.find(n=>n.id===selected));
  const sourceReplyPorts=$derived(graph.template?.buttons.filter(b=>b.kind==='reply')??[]);
  const issueList=$derived(validateGraphDraft(copy(graph),role).issues);
  const graphValid=$derived(validateGraphDraft(copy(graph),role).ok);
  const activeSource=$derived(!graph.template?null:approved.find(t=>t.id===graph.template?.id&&t.name===graph.template?.name&&t.language===graph.template?.language&&['available','none'].includes(t.buttonMetadataState??'')&&JSON.stringify(t.workflowButtons)===JSON.stringify(graph.template?.buttons))??null);
  const actionTemplatesCurrent=$derived(graph.nodes.every(n=>n.kind!=='send_template'||approved.some(t=>t.id===n.config.templateId&&t.name===n.config.templateName&&t.language===n.config.language&&t.bodyVariableCount===n.config.bodyVariableCount)));
  const canPreview=$derived(graphValid&&!!activeSource&&actionTemplatesCurrent);
  const issueText:Record<string,string>={template_metadata_required:'Choose a current approved template.',template_reply_required:'The template has no quick-reply buttons.',invalid_graph:'Review the graph name or size.',invalid_node:'Complete the node settings.',duplicate_node:'Duplicate node.',invalid_edge:'Invalid connection.',duplicate_edge:'Duplicate connection.',unknown_endpoint:'Connection target missing.',unknown_port:'Unsupported output.',duplicate_port:'An output has more than one connection.',missing_port:'Connect this output.',cycle:'Remove the circular connection.',orphan_node:'Connect or remove this unreachable node.',payment_review_required:'Add order review before every payment path.',role_denied:'Owner access required.'};
  const label=(kind:Kind)=>kinds.find(k=>k.kind===kind)?.label??kind;
  const icon=(kind:Kind)=>kinds.find(k=>k.kind===kind)?.icon??'•';
  const configDefault=(kind:Kind):Record<string,any>=>{
    switch(kind){case 'condition':return {field:'consent'};case 'reply_text':return {text:''};case 'send_template':return {templateId:'',templateName:'',language:'',bodyVariableCount:0,parameters:[]};case 'add_tag':return {tag:''};case 'assign_team':case 'handoff':return {team:'support'};case 'collect':return {field:'name'};case 'wait':return {minutes:5};case 'simulate_payment':return {method:'razorpay_link'};default:return {};}
  };
  let sample=$state<GraphSample>({replyIndex:-1,templateId:'',language:'',windowOpen:true as boolean|null,consent:true as boolean|null,existingLead:false as boolean|null,variables:{name:'Demo Customer',address:'10 Sample Road',city:'Sample City',state:'Karnataka',pincode:'560001',product:'pulp',quantity:1},resumeWait:true,stop:false,orderConfirmed:true as boolean|null,quote:{source:'synthetic-reviewed' as const,currency:'INR' as const,sku:'pulp',quantity:1,unitPricePaise:74900,floorPaise:70000,shippingPaise:0,totalPaise:74900}});
  const replyCandidate=$derived(reviewGraphStaticReplyBranch(copy(graph),sample.replyIndex,role));
  const branchReasons={invalid_graph:'Complete valid connections across the graph first.',unmatched_reply:'Choose an exact quick-reply button.',unsupported_branch:'This branch uses actions outside the first text-reply test scope.',dynamic_reply:'Replace customer variables with static reviewed text for the first test.'};
  onMount(()=>{
    mounted=true;const user=auth?.currentUser;
    if(user?.uid===actorUid)void(async()=>{try{const t=await user.getIdTokenResult();if(!mounted||auth?.currentUser?.uid!==actorUid||!['owner','super_admin'].includes(String(t.claims.role)))return;role=String(t.claims.role);const raw=sessionStorage.getItem(storageKey());if(raw&&raw.length<90000){const d=JSON.parse(raw);if(validateGraphDraft(d,role).ok){graph=d;saved=true;resetSample();}}}catch{/* no role or valid local draft */}})();
    return()=>{mounted=false;};
  });
  function resetSample(){sample.templateId=graph.template?.id??'';sample.language=graph.template?.language??'';sample.replyIndex=graph.template?.buttons.find(b=>b.kind==='reply')?.index??-1;testResult=null;}
  function changed(){testResult=null;saved=false;notice='';}
  async function toggle(){open=!open;if(open&&!templatesLoaded&&!templateLoading)onLoadTemplates();}
  function chooseSource(e:Event){
    if(!live())return;
    const key=(e.currentTarget as HTMLSelectElement).value,t=approved.find(x=>x.id+'|'+x.language===key);
    if(!t||!t.id||!(t.buttonMetadataState==='available'&&validButtons(t.workflowButtons)||t.buttonMetadataState==='none'&&Array.isArray(t.workflowButtons)&&t.workflowButtons.length===0)){notice='Button metadata is unavailable. Refresh the approved template catalogue.';(e.currentTarget as HTMLSelectElement).value=sourceKey;return;}
    if(graph.template&&graph.edges.some(e=>e.from==='source')&&!window.confirm('Changing the source template removes its button connections. Keep the other nodes and continue?')){(e.currentTarget as HTMLSelectElement).value=sourceKey;return;}
    graph.template={id:t.id,name:t.name,language:t.language,buttons:copy(t.workflowButtons!)};graph.edges=graph.edges.filter(e=>e.from!=='source');pending=null;selected='source';changed();resetSample();
  }
  const portsFor=(id:string):Port[]=>{
    if(id==='source')return (graph.template?.buttons??[]).map(b=>({id:'reply:'+b.index,label:b.label,external:b.kind!=='reply'}));
    const n=graph.nodes.find(x=>x.id===id);if(!n||n.kind==='handoff'||n.kind==='end')return [];
    if(n.kind==='condition')return [{id:'true',label:'True'},{id:'false',label:'False'},{id:'else',label:'Else / unknown'}];
    return [{id:'next',label:'Next'}];
  };
  function addNode(){
    if(!live()||graph.nodes.length>=20)return;
    let i=1;while(graph.nodes.some(n=>n.id==='n'+i))i++;const id='n'+i;graph.nodes.push({id,kind:kindToAdd,config:configDefault(kindToAdd)});selected=id;changed();
  }
  function removeNode(id:string){if(!live())return;graph.nodes=graph.nodes.filter(n=>n.id!==id);graph.edges=graph.edges.filter(e=>e.from!==id&&e.to!==id);if(selected===id)selected='source';pending=null;changed();}
  function startPort(from:string,port:string){
    if(!live()||!portsFor(from).some(p=>p.id===port&&!p.external))return;
    if(graph.edges.some(e=>e.from===from&&e.port===port)){notice='This output is already connected. Remove its current connection first.';return;}
    pending={from,port};notice='Choose the next node, or drag this port onto it.';
  }
  function createsCycle(from:string,to:string){
    const seen=new Set<string>();const visit=(id:string):boolean=>{if(id===from)return true;if(seen.has(id))return false;seen.add(id);return graph.edges.filter(e=>e.from===id).some(e=>visit(e.to));};return visit(to);
  }
  function connectTo(to:string){
    if(!live())return;const p=pending;if(!p){selected=to;return;}
    pending=null;dragPort=false;
    if(to==='source'||to===p.from||!graph.nodes.some(n=>n.id===to)||!portsFor(p.from).some(x=>x.id===p.port&&!x.external)||graph.edges.some(e=>e.from===p.from&&e.port===p.port)||createsCycle(p.from,to)){notice='Connection rejected: an output may connect once, with no self-link or cycle.';return;}
    if(graph.edges.length>=40){notice='Connection limit reached.';return;}
    let i=1;while(graph.edges.some(e=>e.id==='e'+i))i++;graph.edges.push({id:'e'+i,from:p.from,port:p.port,to});selected=to;changed();notice='Connected '+p.port+' to '+label(graph.nodes.find(n=>n.id===to)!.kind)+'.';
  }
  function dragStart(e:DragEvent,from:string,port:string){startPort(from,port);if(!pending||pending.from!==from||pending.port!==port){e.preventDefault();return;}dragPort=true;if(e.dataTransfer){e.dataTransfer.effectAllowed='link';e.dataTransfer.setData('text/plain','workflow-port');}}
  function dragEnd(){if(dragPort){dragPort=false;pending=null;notice='Connection cancelled.';}}
  function drop(e:DragEvent,to:string){if(!dragPort||!pending)return;e.preventDefault();connectTo(to);}
  function allowDrop(e:DragEvent){if(dragPort&&pending){e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='link';}}
  function removeEdge(id:string){if(!live())return;graph.edges=graph.edges.filter(e=>e.id!==id);changed();}
  function pickActionTemplate(node:GraphNode,e:Event){
    const d=approved.find(t=>t.id+'|'+t.language===(e.currentTarget as HTMLSelectElement).value),count=d?.bodyVariableCount;
    if(!d?.id||!Number.isInteger(count)||Number(count)<0||Number(count)>10){notice='This template has unavailable or unsupported variable metadata.';return;}
    node.config={templateId:d.id,templateName:d.name,language:d.language,bodyVariableCount:count,parameters:Array.from({length:Number(count)},(_,i)=>({slot:i+1,variable:'name'}))};changed();
  }
  function saveLocal(draft:Record<string,any>){
    if(!live()||!validateGraphDraft(draft,role).ok)return;
    try{const raw=JSON.stringify(draft);if(raw.length>90000)throw Error('Too large');sessionStorage.setItem(storageKey(),raw);saved=true;}catch{/* server save is authoritative */}
  }
  function loadServerDraft(draft:Record<string,any>){if(!live()||!validateGraphDraft(draft,role).ok)return;graph=copy(draft) as Graph;selected='source';pending=null;changed();resetSample();saveLocal(draft);}
  function run(){if(!live()||!graphValid||!activeSource)return;testResult=simulateGraphDraft(copy(graph),copy(sample),role);}
  function clear(){if(!live()||!window.confirm('Clear this local graph and start again?'))return;try{sessionStorage.removeItem(storageKey());}catch{/* no server state */}graph=blank();selected='source';pending=null;changed();resetSample();}
  type Box={id:string;x:number;y:number;h:number;level:number};
  const layout=$derived.by(()=>{
    const levels=new Map<string,number>([['source',0]]);const ids=new Set(graph.nodes.map(n=>n.id));
    for(let i=0;i<=graph.nodes.length;i++){let updated=false;for(const e of graph.edges){if(!ids.has(e.to)||!levels.has(e.from))continue;const depth=levels.get(e.from)!+1;if(depth<=(levels.get(e.to)??-1))continue;levels.set(e.to,depth);updated=true;}if(!updated)break;}
    const tail=Math.max(1,...levels.values())+1,columns=new Map<number,number>();const all=['source',...graph.nodes.map(n=>n.id)];const boxes:Box[]=[];
    for(const id of all){const level=levels.get(id)??tail,y=(columns.get(level)??14),h=Math.max(94,52+portsFor(id).length*48);boxes.push({id,x:14+level*238,y,h,level});columns.set(level,y+h+22);}
    return {boxes,width:Math.max(440,...boxes.map(b=>b.x+206)),height:Math.max(204,...boxes.map(b=>b.y+b.h+14))};
  });
  function wire(e:GraphEdge){const a=layout.boxes.find(x=>x.id===e.from),b=layout.boxes.find(x=>x.id===e.to),i=portsFor(e.from).findIndex(p=>p.id===e.port);if(!a||!b||i<0)return '';const x=a.x+190,y=a.y+49+i*48+22,ex=b.x,ey=b.y+29,mx=(x+ex)/2;return 'M '+x+' '+y+' C '+mx+' '+y+', '+mx+' '+ey+', '+ex+' '+ey;}
</script>
{#if role}
<section class="graph-workspace" aria-label="Template journey builder">
  <button class="graph-open" type="button" aria-expanded={open} onclick={toggle}><span><small>FLOW BUILDER · CONFIGURATION</small><strong>Build template journey</strong><span>Connect approved template buttons to draft actions and branches</span></span><b aria-hidden="true">{open?'−':'+'}</b></button>
  {#if open}
  <div class="graph-content">
    <div class="draft-note"><b>Runtime off.</b> Save and publish a configuration, or test a fake sample. No customer messages, lead changes, payment links or scheduled jobs. Existing live CRM workflow remains separate.</div>
    <div class="graph-identity"><label>Journey name<input maxlength="80" bind:value={graph.name} oninput={changed}/></label>
    <div class="template-picker">
      <label>Approved source template<select value={sourceKey} onchange={chooseSource} disabled={templateLoading}><option value="">Choose template</option>{#each approved as t}<option value={t.id+'|'+t.language}>{t.name} · {t.language}{t.buttonMetadataState==='available'?'':t.buttonMetadataState==='none'?' (no buttons)':' (button details unavailable)'}</option>{/each}</select></label>
      <button type="button" disabled={templateLoading} onclick={onLoadTemplates}>{templateLoading?'Loading…':'Refresh templates'}</button>
    </div></div>
    {#if templateError}<p class="graph-notice" role="alert">{templateError}</p>{/if}
    {#if catalogueHasMore}<p class="graph-note">The existing provider catalogue returns up to 100 templates. More may exist; no approval is inferred.</p>{/if}
    {#if graph.template&&!activeSource}<p class="graph-note">Saved source metadata must match the currently loaded approved catalogue before simulation or server save.</p>{/if}
    {#if !actionTemplatesCurrent}<p class="graph-note">Refresh or reselect action templates to match the current approved catalogue.</p>{/if}
    {#if graph.template&&!sourceReplyPorts.length}<p class="graph-note">This template has no quick-reply buttons. URL and phone buttons are external navigation, not incoming reply triggers.</p>{/if}
    <div class="graph-toolbar"><label>Add node<select bind:value={kindToAdd}>{#each kinds as k}<option value={k.kind}>{k.label}</option>{/each}</select></label><button type="button" onclick={addNode} disabled={graph.nodes.length>=20}>＋ Add node</button><button type="button" onclick={clear}>Clear local graph</button></div>
    <div class="graph-workbench"><div class="graph-board"><div class="graph-board-head"><strong>Journey canvas</strong><small>{graph.nodes.length} node{graph.nodes.length===1?'':'s'} · {graph.edges.length} connection{graph.edges.length===1?'':'s'}</small></div>
    <div class="graph-scroll" role="group" aria-label="Connected template journey canvas. Scroll to reach all nodes.">
      <div class="graph-plane" style:width={layout.width+'px'} style:height={layout.height+'px'}>
        <svg width={layout.width} height={layout.height} class="graph-wires" aria-hidden="true"><defs><marker id={'graph-arrow-'+graph.id} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M 0 0 L 8 4 L 0 8 Z" fill="#367a56"/></marker></defs>{#each graph.edges as edge (edge.id)}<path d={wire(edge)} fill="none" stroke="#367a56" stroke-width="2.5" marker-end={'url(#graph-arrow-'+graph.id+')'}/>{/each}</svg>
        {#each layout.boxes as box (box.id)}
          {@const node=graph.nodes.find(n=>n.id===box.id)}
          <div class={"graph-node"+(selected===box.id?" selected":"")+(box.id==='source'?" source":"")} style:left={box.x+'px'} style:top={box.y+'px'} style:height={box.h+'px'}>
            <button type="button" class="node-title" onclick={()=>connectTo(box.id)} ondragover={allowDrop} ondrop={e=>drop(e,box.id)} aria-label={pending?'Connect to '+box.id:box.id==='source'?'Configure source template':'Configure '+label(node!.kind)+' '+box.id}><span class="node-icon">{box.id==='source'?'✉':icon(node!.kind)}</span><span><small>{box.id==='source'?'SOURCE TEMPLATE':box.id.toUpperCase()}</small><strong>{box.id==='source'?(graph.template?.name??'Choose template'):label(node!.kind)}</strong></span></button>
            {#each portsFor(box.id) as port}
              {#if port.external}<div class="external-port" title="External navigation, not a reply event"><span>{port.label}</span><small>↗ External / unsupported</small></div>
              {:else}<button type="button" class={"graph-port"+(pending?.from===box.id&&pending?.port===port.id?" connecting":"")} draggable={true} ondragstart={e=>dragStart(e,box.id,port.id)} ondragend={dragEnd} onclick={()=>startPort(box.id,port.id)} aria-label={'Connect '+box.id+' '+port.id}><span>{port.label}</span><b>{graph.edges.some(e=>e.from===box.id&&e.port===port.id)?'●':'○'}</b></button>{/if}
            {/each}
          </div>
        {/each}
      </div>
    </div>
    <small class="graph-note">Swipe or scroll the board. Drag an output port onto another node, or tap the port then the node. No callback payload or URL target is inferred from a display label.</small>
    {#if pending}<button type="button" onclick={()=>{pending=null;dragPort=false;notice='Connection cancelled.';}}>Cancel connection</button>{/if}
    </div><aside class="graph-inspector" aria-label="Selected node and validation">
    {#if selectedNode}
      <div class="config"><div class="config-head"><h4>Configure {label(selectedNode.kind)}</h4><button type="button" onclick={()=>removeNode(selectedNode!.id)}>Remove node</button></div>
        {#if selectedNode.kind==='condition'}<label>Condition<select bind:value={selectedNode.config.field} onchange={changed}>{#each conditions as c}<option value={c.id}>{c.label}</option>{/each}</select></label>
        {:else if selectedNode.kind==='reply_text'}<label>Reply text<textarea maxlength="1024" rows="3" bind:value={selectedNode.config.text} oninput={changed} placeholder="Hello {{name}}"></textarea></label><small>Available variables: {variables.map(v=>'{{'+v+'}}').join(', ')}</small>
        {:else if selectedNode.kind==='send_template'}<label>Action template<select value={selectedNode.config.templateId+'|'+selectedNode.config.language} onchange={e=>pickActionTemplate(selectedNode!,e)}><option value="|">Choose approved template</option>{#each approved as t}<option value={t.id+'|'+t.language}>{t.name} · {t.language}</option>{/each}</select></label>{#each selectedNode.config.parameters??[] as p}<label>Body variable {p.slot}<select bind:value={p.variable} onchange={changed}>{#each variables as v}<option value={v}>{v}</option>{/each}</select></label>{/each}
        {:else if selectedNode.kind==='add_tag'}<label>Tag name<input maxlength="50" bind:value={selectedNode.config.tag} oninput={changed}/></label>
        {:else if selectedNode.kind==='assign_team'||selectedNode.kind==='handoff'}<label>Team<select bind:value={selectedNode.config.team} onchange={changed}>{#each teams as t}<option value={t}>{t}</option>{/each}</select></label>
        {:else if selectedNode.kind==='collect'}<label>Collect sample field<select bind:value={selectedNode.config.field} onchange={changed}>{#each variables as v}<option value={v}>{v}</option>{/each}</select></label>
        {:else if selectedNode.kind==='wait'}<label>Preview wait (minutes)<input type="number" min="1" max="1440" bind:value={selectedNode.config.minutes} oninput={changed}/></label>
        {:else}<small>{kinds.find(k=>k.kind===selectedNode?.kind)?.description}. No live action or financial transaction is executed.</small>{/if}
      </div>
    {:else}<div class="config"><h4>Source template</h4><small>{graph.template?'Quick-reply outputs are bound to template ID, language and button position only. Actual callback payload mapping requires server support.':'Select an approved template to display its current reply buttons.'}</small></div>{/if}
    {#if graph.edges.some(e=>e.from===selected||e.to===selected)}<div class="connections"><h4>Connections</h4>{#each graph.edges.filter(e=>e.from===selected||e.to===selected) as e (e.id)}<div><span>{e.from} · {e.port} → {e.to}</span><button type="button" onclick={()=>removeEdge(e.id)} aria-label={'Remove connection '+e.id}>Remove</button></div>{/each}</div>{/if}
    {#if notice}<p class="graph-notice" role="status">{notice}</p>{/if}
    <details class="validation" open={!graphValid}><summary>{graphValid?'✓ Graph validation passed':issueList.length+' graph issue(s) · connect required paths'}</summary>{#each issueList.slice(0,12) as issue}<p>{issueText[issue.code]??'Review this graph field.'}{issue.nodeId?' · '+issue.nodeId:''}{issue.port?' · '+issue.port:''}</p>{/each}</details>
    </aside></div><div class="graph-output-grid">
    <GraphConfigurationPanel {actorUid} {role} {graph} valid={canPreview} onLoad={loadServerDraft} onSaved={saveLocal}/>
    <details class="simulation"><summary>Test with fake sample input</summary>
      <p>No customer information or real payment. The fixed sample order is synthetic.</p>
      <label>Sample reply button<select bind:value={sample.replyIndex} onchange={()=>testResult=null}><option value={-1}>Select reply</option>{#each sourceReplyPorts as b}<option value={b.index}>{b.label}</option>{/each}</select></label>
      {#if activeSource&&sample.replyIndex>=0}
        <div class="graph-note" aria-label="Reply branch planning">
          <strong>{replyCandidate.status==='candidate'?'Static reply candidate':'Preview only'}</strong>
          {#if replyCandidate.status==='candidate'}<div>One text reply{replyCandidate.plan.tag?' + one tag':''} → End. No live automation is enabled.</div>{:else}<div>{branchReasons[replyCandidate.reason]} No action executes.</div>{/if}
          <small>Planning only. A future verified owner test and approved template send are still required.</small>
        </div>
      {/if}
      <div class="sample-grid">{#each conditions as c}<label>{c.label}<select value={String((sample as any)[c.id])} onchange={e=>{const v=(e.currentTarget as HTMLSelectElement).value;(sample as any)[c.id]=v==='true'?true:v==='false'?false:null;testResult=null;}}><option value="true">True</option><option value="false">False</option><option value="null">Unknown</option></select></label>{/each}</div>
      <label class="sample-check"><input type="checkbox" bind:checked={sample.resumeWait} onchange={()=>testResult=null}/> Continue after sample wait</label><label class="sample-check"><input type="checkbox" bind:checked={sample.stop} onchange={()=>testResult=null}/> Sample STOP received</label><label class="sample-check"><input type="checkbox" checked={sample.orderConfirmed===true} onchange={e=>{sample.orderConfirmed=(e.currentTarget as HTMLInputElement).checked;testResult=null;}}/> Sample order confirmed</label>
      <details><summary>Edit synthetic sample values</summary><p>Use fictional data only. These values are never saved or sent.</p><div class="sample-grid">{#each variables as v}<label>Sample {v}{#if v==='quantity'}<input type="number" min="1" max="10" value={sample.variables[v]??1} oninput={e=>{sample.variables[v]=Number((e.currentTarget as HTMLInputElement).value);testResult=null;}}/>{:else}<input maxlength={v==='address'?200:100} bind:value={sample.variables[v]} oninput={()=>testResult=null}/>{/if}</label>{/each}</div></details>
      <label class="sample-check"><input type="checkbox" checked={sample.quote!==null} onchange={e=>{sample.quote=(e.currentTarget as HTMLInputElement).checked?{source:'synthetic-reviewed',currency:'INR',sku:'pulp',quantity:1,unitPricePaise:74900,floorPaise:70000,shippingPaise:0,totalPaise:74900}:null;testResult=null;}}/> Use fixed synthetic ₹749 quote</label>
      <button type="button" disabled={!canPreview||sample.replyIndex<0} onclick={run}>Run graph preview</button>
      {#if testResult}<div class="trace" role="status"><strong>Preview: {testResult.status}</strong>{#each testResult.trace??[] as entry}<p>{entry.nodeId} · {entry.kind}: {entry.detail}</p>{/each}<small>No action executed.</small></div>{/if}
    </details></div>
  </div>
  {/if}
</section>
{/if}
<style>
 .graph-workspace{border:1px solid #d6e2d8;border-radius:15px;background:white;min-width:0;overflow:hidden;color:#233d31}
 .graph-open{width:100%;padding:13px;display:flex;justify-content:space-between;align-items:center;gap:10px;text-align:left;background:#f5faf6;border:0;cursor:pointer;color:inherit;min-height:62px}.graph-open span:first-child{display:grid;gap:3px}.graph-open small{font-size:10px;font-weight:750;letter-spacing:.08em;color:#46745a}.graph-open strong{font-size:16px}.graph-open span span{font-size:12px;color:#61736a}.graph-open b{font-size:19px}
 .graph-content{display:grid;gap:10px;padding:12px;min-width:0}.draft-note,.graph-note,.graph-notice,.validation,.simulation,.config,.connections{font-size:12px;line-height:1.45;padding:9px;border-radius:10px;background:#f0f7f1;min-width:0;overflow-wrap:anywhere;margin:0}.graph-note{display:block;color:#516b5c}.graph-notice{background:#fff2dc;color:#77561d}
 .graph-content label{display:grid;gap:4px;min-width:0;font-size:12px;font-weight:650}.graph-content input:not([type=checkbox]),.graph-content select,.graph-content textarea{box-sizing:border-box;min-width:0;width:100%;font:inherit;min-height:44px;border:1px solid #d3e0d5;border-radius:8px;padding:8px;background:white;color:#233d31}.graph-content textarea{resize:vertical}
 .graph-content button{min-height:44px;border:1px solid #d5e1d7;background:white;border-radius:8px;padding:7px 10px;color:#305c40;font-weight:650;cursor:pointer;min-width:0;overflow-wrap:anywhere}.graph-content button:disabled{opacity:.5;cursor:not-allowed}.graph-content button:focus-visible,.graph-open:focus-visible{outline:2px solid #2f7951;outline-offset:2px}
 .template-picker,.graph-toolbar,.graph-actions,.config-head{display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap}.template-picker label,.graph-toolbar label{flex:1 1 160px}.graph-toolbar button:first-of-type,.graph-actions button,.simulation>button{background:#285e3d;color:white;border-color:#285e3d}
 .graph-scroll{max-width:100%;max-height:450px;overflow:auto;overscroll-behavior:contain;border:1px solid #d5e1d7;border-radius:12px;background-color:#f7faf8;background-image:radial-gradient(#bad0bf88 1px,transparent 1px);background-size:16px 16px;scrollbar-width:thin}.graph-plane{position:relative;min-height:204px}.graph-wires{position:absolute;left:0;top:0;pointer-events:none}.graph-node{box-sizing:border-box;position:absolute;width:190px;background:white;border:1px solid #d3e1d5;border-radius:12px;padding:5px;overflow:hidden;box-shadow:0 2px 8px #173c2310}.graph-node.selected{outline:2px solid #34734d}.graph-node.source{background:#f2f7ff;border-color:#bacbe3}
 .graph-content .node-title{display:flex;align-items:center;text-align:left;gap:7px;width:100%;height:46px;min-height:46px;border:0;padding:3px;background:transparent}.node-title>span:last-child{min-width:0;display:grid;gap:2px}.node-title small{color:#62776b;font-size:9px;letter-spacing:.05em}.node-title strong{font-size:12px;line-height:1.1;overflow-wrap:anywhere}.node-icon{flex:none;width:28px;height:28px;border-radius:8px;display:grid;place-items:center;background:#e1efe4;color:#285f3c;font-size:17px}
 .graph-content .graph-port,.external-port{box-sizing:border-box;display:flex;justify-content:space-between;align-items:center;text-align:left;gap:5px;width:100%;height:44px;min-height:44px;margin-bottom:4px;padding:5px 6px;border:1px solid #d9e5dc;background:#f8fbf8;font-size:11px;border-radius:7px;overflow:hidden}.graph-port span,.external-port span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.graph-port b{flex:none;font-size:15px}.graph-content .graph-port.connecting{outline:2px solid #32734d;background:#e5f2e7}.external-port{color:#76847a;background:#f0f2f0;border-style:dashed;display:grid;gap:0;align-content:center}.external-port small{font-size:9px;line-height:1.1}
 .config,.connections,.simulation{display:grid;gap:8px;background:#f8faf8;border:1px solid #dfe9df}.config h4,.connections h4{margin:0;font-size:14px}.config-head{justify-content:space-between;align-items:center}.config-head button,.connections button{font-size:11px}.connections>div{display:flex;align-items:center;justify-content:space-between;gap:6px}.connections>div span{overflow-wrap:anywhere}.validation summary,.simulation summary{cursor:pointer;font-weight:750}.validation p,.simulation p{margin:5px 0}.sample-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}.graph-content .sample-check{display:flex;align-items:center;gap:7px;min-height:44px}.sample-check input{width:20px;height:20px;accent-color:#285e3d}.trace{padding:10px;border-radius:8px;background:#e5f3e8}
 @media(max-width:520px){.graph-content{padding:9px}.graph-scroll{max-height:380px}.template-picker label,.graph-toolbar label{flex:1 1 100%}.sample-grid{grid-template-columns:1fr}.graph-toolbar button{flex:1}.graph-open{padding:10px}}

 /* Responsive actual connected graph; fixed positions/port sizes are preserved. */
 .graph-workspace{border-radius:13px;box-shadow:0 2px 10px #173c2310}.graph-open{padding:9px 12px;min-height:58px;background:#f4f9f5}.graph-open span:first-child{gap:2px}.graph-open strong{font-size:15px}.graph-open span span{font-size:11px}.graph-content{padding:10px;gap:8px}.draft-note,.graph-note,.graph-notice,.validation,.simulation,.config,.connections{padding:7px 9px;font-size:11px;border-radius:9px}.draft-note{border:1px solid #d7e4da;background:#f8faf8;color:#42604b}
 .graph-identity,.graph-workbench,.graph-output-grid,.graph-board,.graph-inspector{display:grid;gap:8px;align-items:start;min-width:0}.graph-board{border:1px solid #d3e1d7;border-radius:12px;background:#f7faf8;padding:7px;gap:6px}.graph-board-head{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:2px 4px;min-width:0}.graph-board-head strong{font-size:13px;color:#234a34}.graph-board-head small{font-size:11px;color:#54705d}
 .graph-scroll{max-height:620px;min-width:0;border-radius:8px;background-image:radial-gradient(#95b5a477 1px,transparent 1px);background-size:14px 14px}.graph-plane{min-width:0}.graph-node{border-color:#aec9b6;border-radius:9px;box-shadow:0 3px 8px #12381b18}.graph-node.selected{outline:2px solid #267346;outline-offset:1px}.graph-node.source{background:#f3f7ff;border-color:#abc0df}.graph-content .graph-port{border-color:#bcd7c3;color:#305d42}.graph-content .graph-port.connecting{outline:2px solid #235f3d;background:#dcf0e1}.graph-port b{color:#2c7447}.external-port{border-color:#cdd4ce;color:#606f65}
 .graph-inspector{border:1px solid #dbe6dc;background:#fff;border-radius:10px;padding:7px}.graph-inspector .config,.graph-inspector .connections{padding:8px}.graph-inspector .validation{border:1px solid #dce7df}.graph-toolbar{gap:6px}.graph-toolbar label{flex:1 1 160px}
 .graph-output-grid .simulation{min-width:0}.simulation summary,.validation summary{min-height:44px;display:flex;align-items:center;gap:5px}.simulation summary::before,.validation summary::before{content:'›';font-size:17px;color:#3d7653}.simulation[open]>summary::before,.validation[open]>summary::before{content:'⌄'}
 @media(min-width:850px){.graph-identity{grid-template-columns:minmax(0,.85fr) minmax(0,1.15fr);align-items:end}.graph-inspector{grid-template-columns:repeat(2,minmax(0,1fr))}.graph-inspector>.validation{grid-column:1/-1}.graph-scroll{min-height:330px}.graph-output-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
 @media(max-width:520px){.graph-content{padding:7px;gap:7px}.graph-board{padding:0;border:0;background:transparent}.graph-scroll{max-height:350px}.graph-open{padding:8px;min-height:56px}.graph-toolbar button{flex:1 1 115px}.graph-inspector{padding:5px}.graph-board-head small{font-size:10px}}
</style>
