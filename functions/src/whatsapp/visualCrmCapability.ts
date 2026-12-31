/** Exact first internal CRM capability. No arbitrary graph executor or provider
 * actions. Order is inferred only from the three exact named next connections. */
import {parseGraph,validateGraph,type WorkflowGraph} from './automationWorkflowModel.js';
export const VISUAL_CRM_RUNTIME_CAPABILITY='visual_crm_assign_followup_v1';
export type VisualCrmPlan={graph:WorkflowGraph;triggerNodeId:string;assignNodeId:string;followUpNodeId:string;endNodeId:string;followUpMinutes:60};
export function readVisualCrmPlan(input:unknown):VisualCrmPlan|null{
 const g=parseGraph(input);if(!g||g.nodes.length!==4||g.edges.length!==3||validateGraph(g).length)return null;
 const [trigger,assign,follow,end]=['whatsapp.inbound','crm.assign','crm.create_follow_up','end'].map(k=>g.nodes.filter(n=>n.data.kind===k));
 if([trigger,assign,follow,end].some(x=>x.length!==1))return null;
 const [t,a,f,e]=[trigger[0],assign[0],follow[0],end[0]];
 if(t.type!=='trigger'||a.type!=='action'||f.type!=='action'||e.type!=='action'||t.data.config.match!=='any'||t.data.config.value!==''||a.data.config.policy!=='existing_round_robin'||a.data.config.staffUid!==''||f.data.config.minutes!==60)return null;
 if(![[t,a],[a,f],[f,e]].every(([from,to])=>g.edges.some(link=>link.source===from.id&&link.target===to.id&&link.sourceHandle==='next'&&link.targetHandle==='in')))return null;
 return {graph:g,triggerNodeId:t.id,assignNodeId:a.id,followUpNodeId:f.id,endNodeId:e.id,followUpMinutes:60};
}
