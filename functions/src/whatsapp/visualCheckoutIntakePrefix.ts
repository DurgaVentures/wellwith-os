/** Exact optional CRM intake prefix for a separate, future customer-facing
 * visual checkout capability. Pure projection only: the immutable graph and
 * runtime digest must still bind the ORIGINAL graph. No execution or writes.
 * A real customer worker must atomically complete the existing CRM adapter
 * before dispatching the first customer-facing message. Owner-only pilot
 * MUST NOT execute CRM writes or fabricate a lead. */
import {parseGraph,validateGraph,type WorkflowGraph} from './automationWorkflowModel.js';
import {CHECKOUT_QUOTE_KIND,CHECKOUT_CONFIRM_KIND} from './automationCheckoutModel.js';
export type VisualCheckoutIntakePrefix={original:WorkflowGraph;messageGraph:WorkflowGraph;triggerNodeId:string;assignNodeId:string;followUpNodeId:string;firstMessageNodeId:string;followUpMinutes:60};
export function readVisualCheckoutIntakePrefix(input:unknown):VisualCheckoutIntakePrefix|null{
 const graph=parseGraph(input);if(!graph||validateGraph(graph).length)return null;
 const byKind=(kind:string)=>graph.nodes.filter(n=>n.data.kind===kind);
 const trigger=byKind('whatsapp.inbound'),assign=byKind('crm.assign'),follow=byKind('crm.create_follow_up');
 if(trigger.length!==1||assign.length!==1||follow.length!==1||!byKind(CHECKOUT_QUOTE_KIND).length||!byKind(CHECKOUT_CONFIRM_KIND).length||graph.nodes.some(n=>n.data.kind.startsWith('crm.')&&!['crm.assign','crm.create_follow_up'].includes(n.data.kind)))return null;
 const [t,a,f]=[trigger[0],assign[0],follow[0]];
 if(t.type!=='trigger'||a.type!=='action'||f.type!=='action'||t.data.config.match!=='any'||t.data.config.value!==''||a.data.config.policy!=='existing_round_robin'||a.data.config.staffUid!==''||f.data.config.minutes!==60)return null;
 const outgoing=(id:string)=>graph.edges.filter(e=>e.source===id),incoming=(id:string)=>graph.edges.filter(e=>e.target===id);
 const te=outgoing(t.id),ae=outgoing(a.id),fe=outgoing(f.id);
 if(te.length!==1||ae.length!==1||fe.length!==1||incoming(t.id).length||incoming(a.id).length!==1||incoming(f.id).length!==1||te[0].target!==a.id||ae[0].target!==f.id||[te[0],ae[0],fe[0]].some(e=>e.sourceHandle!=='next'||e.targetHandle!=='in'))return null;
 const m=graph.nodes.find(n=>n.id===fe[0].target);
 if(!m||m.type!=='action'||!['whatsapp.interactive','whatsapp.reply_text'].includes(m.data.kind))return null;
 // The removed intake nodes are reachable solely on fresh initial ingress.
 // Menu loops cannot route back through CRM; the exact original edges retain
 // authoritative identity and are used to determine adapter receipt IDs.
 const removed=new Set([a.id,f.id]);
 const messageGraph:WorkflowGraph={...graph,nodes:graph.nodes.filter(n=>!removed.has(n.id)),edges:[...graph.edges.filter(e=>!removed.has(e.source)&&!removed.has(e.target)),{...te[0],target:m.id}]};
 if(validateGraph(messageGraph).length)return null;
 return {original:graph,messageGraph,triggerNodeId:t.id,assignNodeId:a.id,followUpNodeId:f.id,firstMessageNodeId:m.id,followUpMinutes:60};
}
