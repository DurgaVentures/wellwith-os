import {palette,ports,type WorkflowGraph} from '../../../functions/src/whatsapp/automationWorkflowModel';
import {interactivePorts} from '../../../functions/src/whatsapp/automationInteractiveModel';
/** Svelte Flow used to auto-add its default edge and our former onconnect
 * handler added one more. Clear only a known default edge when its EXACT same
 * endpoints/ports already have a unique non-default sibling. Never silently
 * resolve conflicting targets, missing endpoints, or unrelated legacy IDs. */
export function repairGeneratedDuplicates(graph:WorkflowGraph):{graph:WorkflowGraph;removed:number}{
 const generated=(e:WorkflowGraph['edges'][number])=>e.id==='xy-edge__'+e.source+e.sourceHandle+'-'+e.target+e.targetHandle;
 const same=(a:WorkflowGraph['edges'][number],b:WorkflowGraph['edges'][number])=>a.source===b.source&&a.sourceHandle===b.sourceHandle&&a.target===b.target&&a.targetHandle===b.targetHandle;
 const edges=graph.edges.filter(e=>!generated(e)||graph.edges.filter(x=>!generated(x)&&same(e,x)).length!==1);
 return {graph:{...graph,edges},removed:graph.edges.length-edges.length};
}
export function readableWorkflowIssue(graph:WorkflowGraph,issue:string){
 const label=(n:WorkflowGraph['nodes'][number])=>palette.find(x=>x[1]===n.data.kind)?.[2]??n.data.kind;
 const port=(n:WorkflowGraph['nodes'][number],p:string)=>n.data.kind==='whatsapp.interactive'?(interactivePorts(n.data.config).find(x=>x.id===p)?.label??p):p==='next'?'next step':p;
 if(issue.startsWith('Invalid or duplicate connection: ')){
  const e=graph.edges.find(x=>x.id===issue.slice('Invalid or duplicate connection: '.length));
  if(e){const from=graph.nodes.find(n=>n.id===e.source),to=graph.nodes.find(n=>n.id===e.target);return 'Check connection: '+(from?label(from):'Missing node')+' → '+(to?label(to):'Missing node')+'. Only one connection per output is allowed.';}
 }
 for(const n of graph.nodes){
  if(issue.startsWith('Connect '+n.id+' · '))return 'Connect '+label(n)+' · '+port(n,issue.slice(('Connect '+n.id+' · ').length));
  if(issue==='Complete '+n.id)return 'Complete '+label(n)+' fields.';
  if(issue.startsWith(n.id+' · '))return label(n)+' · '+issue.slice(n.id.length+3);
  if(issue==='Cycle without a fresh interactive reply: '+n.id)return 'Loop at '+label(n)+' needs a new customer reply.';
 }
 return issue;
}

type Point={x:number;y:number};
type Viewport=Point&{zoom:number};
const snap=(n:number)=>Math.max(-99968,Math.min(99968,Math.round(n/16)*16));
const nodeHeight=(n:WorkflowGraph['nodes'][number])=>Math.max(148,110+ports(n).length*28);
const NODE_W=208,GAP=32;
export function fitDraftViewport(g:WorkflowGraph,width:number,height:number):Viewport{
 if(!g.nodes.length||width<1||height<1)return {x:0,y:0,zoom:1};
 const minX=Math.min(...g.nodes.map(n=>n.position.x)),minY=Math.min(...g.nodes.map(n=>n.position.y)),maxX=Math.max(...g.nodes.map(n=>n.position.x+NODE_W)),maxY=Math.max(...g.nodes.map(n=>n.position.y+nodeHeight(n)));
 const zoom=Math.max(.3,Math.min(1,(width-40)/Math.max(1,maxX-minX),(height-40)/Math.max(1,maxY-minY)));
 return {x:(width-(maxX-minX)*zoom)/2-minX*zoom,y:(height-(maxY-minY)*zoom)/2-minY*zoom,zoom};
}
/** Tap adds the next card into current viewport without overlap or auto zoom.
 * If that viewport is full, pan only enough to reveal the next free row. */
export function visibleNodePlacement(g:WorkflowGraph,view:Viewport,width:number,height:number,kind:string):{position:Point;viewport:Viewport}{
 const z=Math.max(.3,view.zoom),left=snap((24-view.x)/z),top=snap((24-view.y)/z);
 const candidateHeight=kind==='whatsapp.interactive'?240:160,cols=Math.max(1,Math.floor(Math.max(1,width-40)/z/(NODE_W+GAP)));
 const available=(p:Point)=>g.nodes.every(n=>p.x+NODE_W+GAP<=n.position.x||n.position.x+NODE_W+GAP<=p.x||p.y+candidateHeight+GAP<=n.position.y||n.position.y+nodeHeight(n)+GAP<=p.y);
 for(let row=0;row<40;row++)for(let col=0;col<Math.min(12,cols);col++){
  const position={x:snap(left+col*(NODE_W+GAP)),y:snap(top+row*(candidateHeight+GAP))};
  if(!available(position))continue;
  const screenY=position.y*z+view.y,screenX=position.x*z+view.x;
  if(screenY+candidateHeight*z<=height-12&&screenX+NODE_W*z<=width-12)return {position,viewport:view};
  return {position,viewport:{...view,x:screenX+NODE_W*z>width-12?24-position.x*z:view.x,y:screenY+candidateHeight*z>height-12?24-position.y*z:view.y}};
 }
 const position={x:left,y:snap(Math.max(top,...g.nodes.map(n=>n.position.y+nodeHeight(n)+GAP)))};
 return {position,viewport:{...view,y:24-position.y*z}};
}
