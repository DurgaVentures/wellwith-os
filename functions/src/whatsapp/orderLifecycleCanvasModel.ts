import type {WorkflowGraph,WorkflowNode} from './automationWorkflowModel.js';
/** Draft-only lifecycle; eventual execution must resolve the exact saved order-service mapping. */
export const ORDER_LIFECYCLE_STAGES=[
 {id:'confirmation',label:'Payment received',template:'wellwith_order_received_v1',fields:['Order reference','Captured payment amount','Items purchased']},
 {id:'packing',label:'Ready to pack',template:'wellwith_order_ready_to_pack_v1',fields:['Order reference']},
 {id:'packed',label:'Packed',template:'wellwith_order_packed_v1',fields:['Order reference']},
 {id:'dispatched',label:'Dispatched',template:'wellwith_order_dispatched_v2',fields:['Order reference','Courier','Tracking number']},
 {id:'delivered',label:'Delivered',template:'wellwith_order_delivered_v1',fields:['Order reference']},
] as const;
export type OrderLifecycleStage=typeof ORDER_LIFECYCLE_STAGES[number]['id'];
export const ORDER_STAGE_ACTION='whatsapp.order_stage_template';
export const orderLifecycleStage=(id:unknown)=>ORDER_LIFECYCLE_STAGES.find(s=>s.id===id);
export const isAllOrderStages=(n:WorkflowNode)=>n.data.kind==='order.status'&&n.data.config.to==='all';
export function buildOrderLifecycleDraft():WorkflowGraph{
 const trigger:WorkflowNode={id:'order-lifecycle',type:'trigger',position:{x:48,y:320},data:{kind:'order.status',config:{to:'all'}}};
 const end:WorkflowNode={id:'end',type:'action',position:{x:704,y:416},data:{kind:'end',config:{}}};
 const actions:WorkflowNode[]=ORDER_LIFECYCLE_STAGES.map((s,i)=>({id:'stage-'+s.id,type:'action',position:{x:368,y:48+i*176},data:{kind:ORDER_STAGE_ACTION,config:{orderStage:s.id}}}));
 return {schemaVersion:1,name:'Order status WhatsApp updates',nodes:[trigger,...actions,end],edges:ORDER_LIFECYCLE_STAGES.flatMap(s=>[
 {id:'route-'+s.id,source:trigger.id,sourceHandle:s.id,target:'stage-'+s.id,targetHandle:'in' as const},
 {id:'end-'+s.id,source:'stage-'+s.id,sourceHandle:'next',target:end.id,targetHandle:'in' as const}])};
}
export function validateOrderLifecycleDraft(g:WorkflowGraph):string[]{
 const trigger=g.nodes.find(isAllOrderStages),actions=g.nodes.filter(n=>n.data.kind===ORDER_STAGE_ACTION);
 if(!trigger)return actions.length?['Verified order-stage templates require the all-order-stages trigger.']:[];
 const issues:string[]=[],byId=new Map(g.nodes.map(n=>[n.id,n]));
 if(actions.length!==ORDER_LIFECYCLE_STAGES.length)issues.push('Connect exactly one verified template for each of the five order stages.');
 for(const s of ORDER_LIFECYCLE_STAGES){
  const routes=g.edges.filter(e=>e.source===trigger.id&&e.sourceHandle===s.id);
  const action=routes.length===1?byId.get(routes[0].target):undefined;
  if(!action||action.data.kind!==ORDER_STAGE_ACTION||action.data.config.orderStage!==s.id){issues.push(s.label+' must route to its matching verified order template.');continue;}
  const incoming=g.edges.filter(e=>e.target===action.id),outgoing=g.edges.filter(e=>e.source===action.id);
  if(incoming.length!==1||outgoing.length!==1||outgoing[0].sourceHandle!=='next'||byId.get(outgoing[0].target)?.data.kind!=='end')issues.push(s.label+' must send once and end its branch.');
 }
 return issues;
}
