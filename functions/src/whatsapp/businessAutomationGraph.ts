import type {WorkflowGraph,WorkflowNode} from './automationWorkflowModel.js';
/** Typed business graphs use the existing protected senders; topology cannot create another sender. */
export const BUSINESS_RUNTIME_CAPABILITY='visual_business_events_v1' as const;
export type BusinessKind='invoice'|'order_service';
export const INVOICE_CHANNELS=['store','exhibition','online','b2b'] as const;
export const SERVICE_STAGES=['confirmation','packing','packed','dispatched','delivered'] as const;
export const BUSINESS_TRIGGERS={invoice:'invoice.original_eligible',order_service:'order.service_transition'} as const;
export const BUSINESS_ACTIONS={invoice:'whatsapp.original_invoice_pdf',order_service:'whatsapp.order_service_updates'} as const;
export const businessKind=(graph:WorkflowGraph):BusinessKind|null=>graph.nodes.some(n=>n.data.kind===BUSINESS_TRIGGERS.invoice)?'invoice':graph.nodes.some(n=>n.data.kind===BUSINESS_TRIGGERS.order_service)?'order_service':null;
export const booleanFields=(names:readonly string[])=>Object.fromEntries(names.map(k=>[k,true]));
export function validBusinessFlags(c:unknown,names:readonly string[]):c is Record<string,boolean>{if(!c||typeof c!=='object'||Array.isArray(c))return false;const x=c as Record<string,unknown>;return Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k)&&typeof x[k]==='boolean');}
export function businessRecipe(kind:BusinessKind):WorkflowGraph{
 const trigger=BUSINESS_TRIGGERS[kind],action=BUSINESS_ACTIONS[kind];
 const node=(id:string,type:WorkflowNode['type'],kind:string,x:number,config:Record<string,unknown>):WorkflowNode=>({id,type,position:{x,y:96},data:{kind,config}});
 return {schemaVersion:1,name:kind==='invoice'?'Automatic invoice PDF':'Order status WhatsApp updates',nodes:[node('event','trigger',trigger,32,kind==='invoice'?booleanFields(INVOICE_CHANNELS):{}),node('deliver','action',action,320,kind==='invoice'?{}:booleanFields(SERVICE_STAGES)),node('end','action','end',608,{})],edges:[{id:'event-deliver',source:'event',sourceHandle:'next',target:'deliver',targetHandle:'in'},{id:'deliver-end',source:'deliver',sourceHandle:'next',target:'end',targetHandle:'in'}]};
}
export type BusinessPlan={kind:BusinessKind;allowed:Record<string,boolean>};
export function readBusinessPlan(g:WorkflowGraph):BusinessPlan|null{
 const kind=businessKind(g);if(!kind||g.nodes.length!==3||g.edges.length!==2)return null;
 const trigger=g.nodes.find(n=>n.type==='trigger'&&n.data.kind===BUSINESS_TRIGGERS[kind]),action=g.nodes.find(n=>n.type==='action'&&n.data.kind===BUSINESS_ACTIONS[kind]),end=g.nodes.find(n=>n.type==='action'&&n.data.kind==='end');
 if(!trigger||!action||!end||!g.edges.some(e=>e.source===trigger.id&&e.sourceHandle==='next'&&e.target===action.id&&e.targetHandle==='in')||!g.edges.some(e=>e.source===action.id&&e.sourceHandle==='next'&&e.target===end.id&&e.targetHandle==='in'))return null;
 const flags=kind==='invoice'?trigger.data.config:action.data.config,names=kind==='invoice'?INVOICE_CHANNELS:SERVICE_STAGES;
 if(!validBusinessFlags(flags,names)||Object.keys(kind==='invoice'?action.data.config:trigger.data.config).length||Object.keys(end.data.config).length)return null;
 return {kind,allowed:{...flags}};
}
export const equivalentBusinessPlan=(plan:BusinessPlan)=>Object.values(plan.allowed).every(v=>v===true);
export const businessEventMatches=(plan:BusinessPlan,key:string)=>Object.hasOwn(plan.allowed,key)&&plan.allowed[key]===true;
