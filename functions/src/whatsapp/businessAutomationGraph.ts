import type {WorkflowGraph,WorkflowNode} from './automationWorkflowModel.js';
/** Typed business graphs use the existing protected senders; topology cannot create another sender. */
export const BUSINESS_RUNTIME_CAPABILITY='visual_business_events_v1' as const;
export type BusinessKind='invoice'|'order_service';
export const INVOICE_CHANNELS=['store','exhibition','online','b2b'] as const;
export const SERVICE_STAGES=['confirmation','packing','packed','dispatched','delivered'] as const;
export const BUSINESS_TRIGGERS={invoice:'invoice.original_eligible',order_service:'order.service_transition'} as const;
export const ORDER_STAGE_TRIGGER='order.service_stage_event' as const;
export const ORDER_STAGE_ACTION='whatsapp.order_service_stage_template' as const;
export type ServiceStage=typeof SERVICE_STAGES[number];
export const SERVICE_STAGE_LABELS:Record<ServiceStage,string>={confirmation:'Payment received',packing:'Ready to pack',packed:'Packed',dispatched:'Dispatched / tracking',delivered:'Delivered'};
export const BUSINESS_ACTIONS={invoice:'whatsapp.original_invoice_pdf',order_service:'whatsapp.order_service_updates'} as const;
export const businessKind=(graph:WorkflowGraph):BusinessKind|null=>graph.nodes.some(n=>n.data.kind===BUSINESS_TRIGGERS.invoice)?'invoice':graph.nodes.some(n=>n.data.kind===BUSINESS_TRIGGERS.order_service||n.data.kind===ORDER_STAGE_TRIGGER)?'order_service':null;
export const booleanFields=(names:readonly string[])=>Object.fromEntries(names.map(k=>[k,true]));
export function validBusinessFlags(c:unknown,names:readonly string[]):c is Record<string,boolean>{if(!c||typeof c!=='object'||Array.isArray(c))return false;const x=c as Record<string,unknown>;return Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k)&&typeof x[k]==='boolean');}
export function businessRecipe(kind:BusinessKind):WorkflowGraph{
 const trigger=BUSINESS_TRIGGERS[kind],action=BUSINESS_ACTIONS[kind];
 const node=(id:string,type:WorkflowNode['type'],kind:string,x:number,config:Record<string,unknown>):WorkflowNode=>({id,type,position:{x,y:96},data:{kind,config}});
 return {schemaVersion:1,name:kind==='invoice'?'Automatic invoice PDF':'Order status WhatsApp updates',nodes:[node('event','trigger',trigger,32,kind==='invoice'?booleanFields(INVOICE_CHANNELS):{}),node('deliver','action',action,320,kind==='invoice'?{}:booleanFields(SERVICE_STAGES)),node('end','action','end',608,{})],edges:[{id:'event-deliver',source:'event',sourceHandle:'next',target:'deliver',targetHandle:'in'},{id:'deliver-end',source:'deliver',sourceHandle:'next',target:'end',targetHandle:'in'}]};
}
export function validOrderStageConfig(c:unknown):c is {stage:ServiceStage;enabled:boolean}{if(!c||typeof c!=='object'||Array.isArray(c))return false;const x=c as Record<string,unknown>;return Object.keys(x).length===2&&SERVICE_STAGES.includes(x.stage as ServiceStage)&&typeof x.enabled==='boolean';}
/** Actual persisted five-way event graph, not a decorative UI overlay. The selected
 * stage action resolves the existing protected template mapping by stage key. */
export function businessStageRecipe(flags:Record<string,boolean>=booleanFields(SERVICE_STAGES),name='Order status WhatsApp updates'):WorkflowGraph {
 const node=(id:string,type:WorkflowNode['type'],kind:string,x:number,y:number,config:Record<string,unknown>):WorkflowNode=>({id,type,position:{x,y},data:{kind,config}});
 const trigger=node('event','trigger',ORDER_STAGE_TRIGGER,32,352,{}),end=node('end','action','end',704,352,{});
 const actions=SERVICE_STAGES.map((stage,i)=>node('template-'+stage,'action',ORDER_STAGE_ACTION,368,32+i*160,{stage,enabled:flags[stage]===true}));
 const edges=actions.flatMap((n,i)=>[{id:'event-'+SERVICE_STAGES[i],source:trigger.id,sourceHandle:'stage:'+SERVICE_STAGES[i],target:n.id,targetHandle:'in' as const},{id:SERVICE_STAGES[i]+'-end',source:n.id,sourceHandle:'next',target:end.id,targetHandle:'in' as const}]);
 return {schemaVersion:1,name,nodes:[trigger,...actions,end],edges};
}
export type BusinessPlan={kind:BusinessKind;allowed:Record<string,boolean>;layoutVersion:1|2};
function readStagePlan(g:WorkflowGraph):BusinessPlan|null{
 if(g.nodes.length!==7||g.edges.length!==10)return null;
 const trigger=g.nodes.find(n=>n.type==='trigger'&&n.data.kind===ORDER_STAGE_TRIGGER),end=g.nodes.find(n=>n.type==='action'&&n.data.kind==='end');
 const actions=g.nodes.filter(n=>n.type==='action'&&n.data.kind===ORDER_STAGE_ACTION);
 if(!trigger||!end||actions.length!==5||Object.keys(trigger.data.config).length||Object.keys(end.data.config).length)return null;
 const allowed:Record<string,boolean>={};
 for(const stage of SERVICE_STAGES){const matches=actions.filter(n=>validOrderStageConfig(n.data.config)&&n.data.config.stage===stage);if(matches.length!==1)return null;const action=matches[0];
  if(g.edges.filter(e=>e.source===trigger.id&&e.sourceHandle==='stage:'+stage&&e.target===action.id&&e.targetHandle==='in').length!==1||g.edges.filter(e=>e.source===action.id&&e.sourceHandle==='next'&&e.target===end.id&&e.targetHandle==='in').length!==1)return null;
  allowed[stage]=action.data.config.enabled===true;
 }
 return {kind:'order_service',allowed,layoutVersion:2};
}
export function readBusinessPlan(g:WorkflowGraph):BusinessPlan|null{
 if(g.nodes.some(n=>n.data.kind===ORDER_STAGE_TRIGGER))return readStagePlan(g);
 const kind=businessKind(g);if(!kind||g.nodes.length!==3||g.edges.length!==2)return null;
 const trigger=g.nodes.find(n=>n.type==='trigger'&&n.data.kind===BUSINESS_TRIGGERS[kind]),action=g.nodes.find(n=>n.type==='action'&&n.data.kind===BUSINESS_ACTIONS[kind]),end=g.nodes.find(n=>n.type==='action'&&n.data.kind==='end');
 if(!trigger||!action||!end||!g.edges.some(e=>e.source===trigger.id&&e.sourceHandle==='next'&&e.target===action.id&&e.targetHandle==='in')||!g.edges.some(e=>e.source===action.id&&e.sourceHandle==='next'&&e.target===end.id&&e.targetHandle==='in'))return null;
 const flags=kind==='invoice'?trigger.data.config:action.data.config,names=kind==='invoice'?INVOICE_CHANNELS:SERVICE_STAGES;
 if(!validBusinessFlags(flags,names)||Object.keys(kind==='invoice'?action.data.config:trigger.data.config).length||Object.keys(end.data.config).length)return null;
 return {kind,allowed:{...flags},layoutVersion:1};
}
export const equivalentBusinessPlan=(plan:BusinessPlan)=>Object.values(plan.allowed).every(v=>v===true);
export const businessEventMatches=(plan:BusinessPlan,key:string)=>Object.hasOwn(plan.allowed,key)&&plan.allowed[key]===true;
