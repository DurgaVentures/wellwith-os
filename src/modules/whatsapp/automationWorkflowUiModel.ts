import {palette,type WorkflowGraph} from '../../../functions/src/whatsapp/automationWorkflowModel';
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
