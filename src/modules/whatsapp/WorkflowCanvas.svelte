<script lang="ts">
  type Step={kind:string;value:string;language:string};
  type Choice={value:string;label:string};
  type Definition={name:string;trigger:{kind:string;match:string;template:string};requireConsent:boolean;steps:Step[]};
  let {definition,triggers,actionTypes,locked=false,crmRecipe=false,onSelect,onMove,onAdd}:{
    definition:Definition;triggers:Choice[];actionTypes:Choice[];locked?:boolean;crmRecipe?:boolean;
    onSelect:(key:string)=>void;onMove:(from:number,to:number)=>void;onAdd:()=>void;
  }=$props();
  let selected=$state('trigger'),dragging=$state<number|null>(null),connectFrom=$state<number|null>(null),connectingDrag=$state(false),message=$state('');
  const canReorder=$derived(!locked&&!crmRecipe&&definition.steps.length>1);
  const actionLabel=(kind:string)=>actionTypes.find(x=>x.value===kind)?.label??kind;
  const triggerLabel=$derived(triggers.find(x=>x.value===definition.trigger.kind)?.label??definition.trigger.kind);
  const short=(v:string)=>v.length>40?v.slice(0,39)+'…':v;
  function select(key:string){selected=key;onSelect(key);}
  function move(from:number,to:number){if(!canReorder||from<0||to<0||from>=definition.steps.length||to>=definition.steps.length||from===to)return;onMove(from,to);selected='action-'+to;message='Action moved to position '+(to+1)+'.';}
  function startDrag(e:DragEvent,i:number){if(!canReorder){e.preventDefault();return;}dragging=i;connectFrom=null;connectingDrag=false;if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(i));}}
  function allowDrop(e:DragEvent){if((dragging!==null||connectingDrag&&connectFrom!==null)&&canReorder){e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='move';}}
  function drop(e:DragEvent,i:number){if(!canReorder)return;if(connectingDrag&&connectFrom!==null){e.preventDefault();connectingDrag=false;next(i);return;}if(dragging===null)return;e.preventDefault();const from=dragging;dragging=null;move(from,i);}
  function startConnectionDrag(e:DragEvent,source:number){if(!canReorder){e.preventDefault();return;}dragging=null;connectFrom=source;connectingDrag=true;message='Drop onto the next action to connect.';if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain','connect');}}
  function endConnectionDrag(){if(connectingDrag){connectingDrag=false;connectFrom=null;message='Connection cancelled.';}}
  function connect(source:number){if(!canReorder)return;connectFrom=connectFrom===source?null:source;message=connectFrom===null?'Connection cancelled.':'Choose the next action. The existing single chain will be reordered.';}
  function next(target:number){
    const source=connectFrom;if(!canReorder||source===null)return;connectFrom=null;
    if(source===target){message='An action cannot connect to itself.';return;}
    const to=source===-1?0:target<source?source:source+1;
    if(target===to){message='These nodes are already connected in this order.';return;}
    move(target,to);message='Connected in the saved action order.';
  }
  $effect(()=>{if(locked||crmRecipe||definition.steps.length<2){connectFrom=null;dragging=null;connectingDrag=false;}if(selected.startsWith('action-')&&Number(selected.slice(7))>=definition.steps.length)selected='trigger';});
</script>
<section class="visual-editor" aria-label="Visual workflow canvas">
  <header><div><span class="eyebrow">VISUAL BUILDER</span><h3>Workflow canvas</h3><p>Single connected journey · {definition.steps.length} action{definition.steps.length===1?'':'s'}</p></div><span class="state-badge">{locked?'Locked':'Draft'}</span></header>
  <div class="canvas-scroll" role="group" aria-label="Connected workflow nodes. Scroll to see all actions.">
    <div class="canvas-track">
      <div class="node-block">
        <button type="button" class={"node trigger-node"+(selected==='trigger'?" selected":"")} onclick={()=>select('trigger')} aria-label="Configure trigger">
          <span class="node-icon" aria-hidden="true">↯</span><small>TRIGGER</small><strong>{triggerLabel}</strong><span>{definition.trigger.match?short(definition.trigger.match):'When this happens'}</span>
        </button>
      </div>
      <span class="edge" aria-hidden="true"><i></i><b>›</b></span>
      <div class="node-block">
        <button type="button" class={"node condition-node"+(selected==='condition'?" selected":"")} onclick={()=>select('condition')} aria-label="Configure consent condition">
          <span class="node-icon" aria-hidden="true">✓</span><small>CONDITION</small><strong>{definition.requireConsent?'Consent required':'No consent condition'}</strong><span>Verify preferences</span>
        </button>
        <button type="button" class={"connect-port"+(connectFrom===-1?" connecting":"")} disabled={!canReorder} draggable={canReorder} ondragstart={e=>startConnectionDrag(e,-1)} ondragend={endConnectionDrag} onclick={()=>connect(-1)} aria-label="Connect first action" title="Choose first action">⟶</button>
      </div>
      {#each definition.steps as step,i}
        <span class="edge" aria-hidden="true"><i></i><b>›</b></span>
        <div class="node-block">
          <button type="button" class={"node action-node"+(selected==='action-'+i?" selected":"")+(dragging===i?" dragging":"")} draggable={canReorder} ondragstart={e=>startDrag(e,i)} ondragend={()=>dragging=null} ondragover={allowDrop} ondrop={e=>drop(e,i)} onclick={()=>connectFrom!==null?next(i):select('action-'+i)} aria-label={connectFrom!==null?'Connect to action '+(i+1):'Configure action '+(i+1)+': '+actionLabel(step.kind)}>
            <span class="node-icon" aria-hidden="true">{i+1}</span><small>ACTION {i+1}</small><strong>{actionLabel(step.kind)}</strong><span>{step.value?short(step.value):'Configure action'}</span>
          </button>
          <div class="node-actions">
            <button type="button" disabled={!canReorder||connectFrom!==null||i===0} onclick={()=>move(i,i-1)} aria-label={'Move action '+(i+1)+' earlier'}>←</button>
            <button type="button" disabled={!canReorder||connectFrom!==null||i===definition.steps.length-1} onclick={()=>move(i,i+1)} aria-label={'Move action '+(i+1)+' later'}>→</button>
            <button type="button" class={connectFrom===i?"connecting":""} disabled={!canReorder} draggable={canReorder} ondragstart={e=>startConnectionDrag(e,i)} ondragend={endConnectionDrag} onclick={()=>connect(i)} aria-label={'Connect next action after '+(i+1)}>⟶</button>
          </div>
        </div>
      {/each}
      <span class="edge" aria-hidden="true"><i></i><b>›</b></span>
      <button type="button" class="add-node" disabled={locked||crmRecipe||definition.steps.length>=5} onclick={onAdd} aria-label="Add action node"><span>＋</span><small>Add action</small></button>
    </div>
  </div>
  <footer><small>{locked?'This active or pending draft cannot be changed.':crmRecipe?'CRM capture is a fixed one-action recipe.':'Drag actions to reorder, use arrows on touch, or drag/tap a connection port.'} Branches are not supported by the current engine.</small>{#if connectFrom!==null}<button type="button" class="cancel-connect" onclick={()=>{connectFrom=null;message='Connection cancelled.';}}>Cancel connection</button>{/if}</footer>
  <p class="announcement" role="status">{message}</p>
</section>
<style>
 .visual-editor{border:1px solid #d4e1d9;background:#fff;border-radius:16px;min-width:0;overflow:hidden;box-shadow:0 3px 12px #183c2210}
 header{display:flex;justify-content:space-between;gap:8px;align-items:flex-start;padding:12px 14px 9px;background:linear-gradient(110deg,#f1f7f2,#fff)}.eyebrow{font-size:10px;letter-spacing:.1em;font-weight:750;color:#42715a}header h3{margin:3px 0 2px;font-size:17px}header p{margin:0;color:#64756b;font-size:12px}
 .state-badge{font-size:11px;font-weight:700;color:#315b40;background:#e3f1e6;padding:5px 8px;border-radius:99px;white-space:nowrap}
 .canvas-scroll{overflow:auto;max-width:100%;overscroll-behavior-inline:contain;scrollbar-width:thin;background-color:#f7faf8;background-image:radial-gradient(#bcd0c366 1px,transparent 1px);background-size:14px 14px;padding:16px 12px 10px}
 .canvas-track{display:flex;align-items:flex-start;width:max-content;min-width:100%;gap:0;padding:0 2px 3px;min-height:166px}
 .node-block{position:relative;display:grid;gap:4px;width:134px;flex:none;min-width:0}
 .node,.add-node{box-sizing:border-box;display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;width:100%;height:116px;border:1px solid #d5e2d7;border-radius:12px;background:#fff;color:#233e31;padding:9px;box-shadow:0 2px 5px #183c2210;cursor:pointer;font:inherit;overflow:hidden}
 .node:focus-visible,.node-actions button:focus-visible,.connect-port:focus-visible,.add-node:focus-visible{outline:2px solid #2869ad;outline-offset:2px}.node.selected{outline:2px solid #38754c;outline-offset:1px}.node.dragging{opacity:.45}
 .node-icon{display:grid;place-items:center;width:24px;height:24px;border-radius:7px;background:#e4efe6;color:#21613d;font-size:14px;font-weight:800}.trigger-node .node-icon{background:#e2eaff;color:#315c9f}.condition-node .node-icon{background:#fff0d7;color:#825819}
 .node small{font-size:9px;letter-spacing:.05em;font-weight:750;color:#60746a}.node strong{font-size:12px;line-height:1.2;overflow-wrap:anywhere}.node>span:last-child{font-size:10px;line-height:1.25;color:#6b7971;overflow-wrap:anywhere;max-height:25px;overflow:hidden}
 .edge{display:flex;width:24px;flex:none;align-items:center;margin-top:55px;color:#799582}.edge i{flex:1;height:2px;background:#9cb2a3}.edge b{font-size:20px;line-height:12px;font-weight:500}
 .node-actions{display:flex;justify-content:space-between;gap:3px;width:100%}.node-actions button,.connect-port{min-width:30px;min-height:36px;border:1px solid #d2e0d5;border-radius:8px;background:white;color:#35664a;font-size:14px;font-weight:700;cursor:pointer}.node-block>.connect-port{justify-self:end;padding:0 10px}.connect-port.connecting,.node-actions button.connecting{background:#e4f1e5;outline:2px solid #4b8058}
 .node-actions button:disabled,.connect-port:disabled,.add-node:disabled{opacity:.38;cursor:not-allowed}
 .add-node{width:100px;align-items:center;justify-content:center;border-style:dashed;border-width:2px;box-shadow:none;color:#4d765c;background:#f9fbfa;text-align:center}.add-node span{font-size:24px}.add-node small{font-size:11px;font-weight:700}
 footer{display:flex;flex-wrap:wrap;gap:5px 8px;align-items:center;padding:9px 12px 5px;color:#54685b;font-size:11px}.cancel-connect{border:1px solid #d6e1d8;border-radius:7px;min-height:36px;background:#fff;color:#325c42;padding:4px 7px;font-size:11px}.announcement{margin:0;padding:0 12px 6px;color:#316341;font-size:11px;min-height:0}.announcement:empty{padding-bottom:0}
 @media(max-width:520px){header{padding:10px 11px 8px}.canvas-scroll{padding:12px 9px 8px}.node-block{width:116px}.node{height:116px;padding:8px}.edge{width:18px}.node-actions button,.connect-port{min-height:44px;min-width:36px}.canvas-track{min-height:166px}.add-node{width:85px}}

 /* The linear editor is intentionally a single chain, not a branching graph. */
 .visual-editor{border-radius:13px;box-shadow:0 2px 9px #183c2210}
 header{padding:9px 12px 7px;align-items:center;background:#f5f9f6}header h3{font-size:15px;margin:2px 0}header p{font-size:11px}
 .canvas-scroll{padding:11px 10px 8px;background-image:radial-gradient(#99b7a477 1px,transparent 1px);background-size:15px 15px}
 .node-block{width:158px;gap:4px}.node,.add-node{height:108px;border-color:#c2d6c6;border-radius:10px;padding:8px;gap:3px}.node.selected{outline-color:#25643c;outline-offset:1px}.node small{font-size:9px}.node strong{font-size:13px}.node>span:last-child{font-size:11px;max-height:28px}
 .edge{width:28px;margin-top:51px;color:#427957}.edge i{background:#689b79;height:2.5px}.edge b{font-weight:750}.add-node{width:100px;padding:8px}
 .visual-editor .node-actions button,.visual-editor .connect-port,.visual-editor .cancel-connect{min-height:44px;min-width:36px}.canvas-track{min-height:156px}.node-actions button{flex:1}.node-block>.connect-port{width:44px}
 footer{padding:6px 10px 5px;font-size:11px;line-height:1.35}.announcement:not(:empty){padding:0 10px 6px}
 @media(max-width:520px){header{padding:7px 9px}.canvas-scroll{padding:8px 7px 6px}.node-block{width:120px}.node,.add-node{height:104px;padding:7px}.node strong{font-size:12px}.edge{width:18px;margin-top:49px}.add-node{width:85px}.canvas-track{min-height:153px}}
</style>
