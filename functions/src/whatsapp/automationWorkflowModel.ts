import {CHECKOUT_QUOTE_KIND,CHECKOUT_CONFIRM_KIND,defaultCheckoutQuote,defaultCheckoutConfirm,parseCheckoutQuote,parseCheckoutConfirm,checkoutPorts,reviewCheckoutTopology} from './automationCheckoutModel.js';
import {ADDRESS_FLOW_KIND,ADDRESS_FORM_PORT,defaultAddressForm,parseAddressFormConfig} from './automationAddressFormModel.js';
import {emptyInteractive,interactiveConfigOk,interactivePorts,interactiveIssues} from './automationInteractiveModel.js';
/** Phase 1 authoring contract. Pure validation and synthetic preview only. */
export type NodeType='trigger'|'action'|'condition'|'delay';
export type WorkflowNode={id:string;type:NodeType;position:{x:number;y:number};data:{kind:string;config:Record<string,unknown>}};
export type WorkflowEdge={id:string;source:string;sourceHandle:string;target:string;targetHandle:'in'};
export type WorkflowGraph={schemaVersion:1;name:string;nodes:WorkflowNode[];edges:WorkflowEdge[]};
export const palette=[
 ['trigger','whatsapp.inbound','Incoming WhatsApp'],['trigger','crm.lead_created','WhatsApp lead created'],['trigger','order.status','Order status'],['trigger','payment.status','Payment status · planned'],['trigger','scheduled','Scheduled time'],['trigger','crm.reorder_due','Reorder due'],
 ['action','whatsapp.reply_text','Reply with text'],['action','whatsapp.interactive','Interactive buttons'],['action','whatsapp.address_form','Delivery address form'],['action','whatsapp.approved_template','Approved template'],['action','order.begin_verified_checkout','Verified checkout'],['action',CHECKOUT_QUOTE_KIND,'Review order quote'],['action',CHECKOUT_CONFIRM_KIND,'Confirm order'],['action','razorpay.send_existing_order_link','Payment link · planned'],['action','crm.assign','Assign lead'],['action','crm.set_stage','Lead stage · planned'],['action','crm.add_tag','Lead tag · planned'],['action','crm.create_follow_up','Call follow-up'],['action','staff.alert','Staff alert'],['action','handoff','Hand off'],['action','end','End'],
 ['condition','compare','Condition'],['delay','wait','Delay']
] as const;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const keys=(v:unknown,k:string[]):v is Record<string,any>=>obj(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(x)&&!['constructor','prototype','__proto__'].includes(x);
const str=(x:unknown,n:number,empty=true):x is string=>typeof x==='string'&&x.length<=n&&(empty||!!x.trim())&&!/[\x00-\x08\x0b-\x1f\x7f]/.test(x);
const one=(v:unknown,choices:string[])=>typeof v==='string'&&choices.includes(v);
const int=(v:unknown,min:number,max:number):v is number=>Number.isSafeInteger(v)&&Number(v)>=min&&Number(v)<=max;
const stages=['new','contacted','follow_up','converted','lost'],team=['sales','support','dispatch','telecaller','manager'];
export function defaultConfig(kind:string):Record<string,unknown>{switch(kind){
case 'whatsapp.inbound':return {match:'any',value:''};case 'crm.lead_created':return {origin:'direct_whatsapp'};case 'order.status':return {to:'accepted'};case 'payment.status':return {state:'paid'};case 'scheduled':return {onceAt:'',timezone:'Asia/Kolkata'};
case CHECKOUT_QUOTE_KIND:return defaultCheckoutQuote();case CHECKOUT_CONFIRM_KIND:return defaultCheckoutConfirm();case ADDRESS_FLOW_KIND:return defaultAddressForm();case 'whatsapp.reply_text':return {body:''};case 'whatsapp.interactive':return emptyInteractive();case 'whatsapp.approved_template':return {templateId:'',name:'',language:'en',variableMap:[]};case 'razorpay.send_existing_order_link':return {orderRef:'event.orderId'};case 'crm.assign':return {policy:'existing_round_robin',staffUid:''};case 'crm.set_stage':return {stage:'new'};case 'crm.add_tag':return {tagId:''};case 'crm.create_follow_up':return {minutes:60};case 'staff.alert':return {recipient:'assignee',message:''};case 'handoff':return {team:'sales'};case 'compare':return {field:'conversation.windowOpen',op:'eq',value:true};case 'wait':return {minutes:60};default:return {};
}}
function configOk(kind:string,c:unknown):boolean{if(!obj(c))return false;switch(kind){
case 'whatsapp.inbound':return (Object.hasOwn(c,'inactivityHours')?keys(c,['match','value','inactivityHours'])&&int(c.inactivityHours,1,24):keys(c,['match','value']))&&one(c.match,['any','keyword','exact'])&&str(c.value,256)&&(c.match!=='any'||c.value==='');
case 'crm.lead_created':return keys(c,['origin'])&&one(c.origin,['meta_whatsapp','direct_whatsapp']);
case 'order.status':return keys(c,['to'])&&one(c.to,['accepted','dispatched','delivered']);
case 'payment.status':return keys(c,['state'])&&one(c.state,['pending_2h','paid','failed']);
case 'scheduled':return keys(c,['onceAt','timezone'])&&str(c.onceAt,64)&&c.timezone==='Asia/Kolkata';
case 'whatsapp.reply_text':return keys(c,['body'])&&str(c.body,1024);
case CHECKOUT_QUOTE_KIND:return parseCheckoutQuote(c)!==null;case CHECKOUT_CONFIRM_KIND:return parseCheckoutConfirm(c)!==null;case 'whatsapp.interactive':return interactiveConfigOk(c);case ADDRESS_FLOW_KIND:return parseAddressFormConfig(c)!==null;
case 'whatsapp.approved_template':return keys(c,['templateId','name','language','variableMap'])&&str(c.templateId,64)&&str(c.name,128)&&str(c.language,16)&&Array.isArray(c.variableMap)&&c.variableMap.length<=20&&c.variableMap.every(v=>keys(v,['slot','variable'])&&int(v.slot,1,20)&&one(v.variable,['customer.name','customer.city','product.name','product.mrp','product.reviewedPrepaidPrice','order.totalPaise','exhibition.name']))&&new Set(c.variableMap.map(v=>v.slot)).size===c.variableMap.length;
case 'razorpay.send_existing_order_link':return keys(c,['orderRef'])&&c.orderRef==='event.orderId';
case 'crm.assign':return keys(c,['policy','staffUid'])&&one(c.policy,['existing_round_robin','staff'])&&str(c.staffUid,128)&&(c.policy!=='existing_round_robin'||c.staffUid==='');
case 'crm.set_stage':return keys(c,['stage'])&&one(c.stage,stages);
case 'crm.add_tag':return keys(c,['tagId'])&&str(c.tagId,64);
case 'crm.create_follow_up':case 'wait':return keys(c,['minutes'])&&int(c.minutes,1,43200);
case 'staff.alert':return keys(c,['recipient','message'])&&one(c.recipient,['assignee','owner'])&&str(c.message,500);
case 'handoff':return keys(c,['team'])&&one(c.team,team);
case 'compare':return keys(c,['field','op','value'])&&(c.field==='conversation.windowOpen'?c.op==='eq'&&typeof c.value==='boolean':c.field==='order.totalPaise'?one(c.op,['eq','gte','lte'])&&int(c.value,0,1000000000):c.field==='lead.stage'?c.op==='eq'&&one(c.value,stages):c.field==='reply.choice'||c.field==='lead.tags'?c.op==='eq'&&str(c.value,64):false);
case 'order.begin_verified_checkout':case 'crm.reorder_due':case 'end':return keys(c,[]);
default:return false;}}
export function ports(n:WorkflowNode):string[]{if(n.type==='condition')return ['true','false','unknown'];if(n.data.kind==='handoff'||n.data.kind==='end')return [];if(n.data.kind===ADDRESS_FLOW_KIND)return [ADDRESS_FORM_PORT];const cp=checkoutPorts(n);if(cp)return cp;if(n.data.kind==='whatsapp.interactive')return interactivePorts(n.data.config).map(p=>p.id);return ['next'];}
export function parseGraph(v:unknown):WorkflowGraph|null{
 if(!keys(v,['schemaVersion','name','nodes','edges'])||v.schemaVersion!==1||!str(v.name,80)||!Array.isArray(v.nodes)||v.nodes.length>32||!Array.isArray(v.edges)||v.edges.length>80)return null;
 const nodes:WorkflowNode[]=[];const edges:WorkflowEdge[]=[];
 for(const n of v.nodes){if(!keys(n,['id','type','position','data'])||!id(n.id)||!keys(n.position,['x','y'])||!int(n.position.x,-100000,100000)||!int(n.position.y,-100000,100000)||!keys(n.data,['kind','config'])||!palette.some(p=>p[0]===n.type&&p[1]===n.data.kind)||!configOk(n.data.kind as string,n.data.config))return null;nodes.push(n as unknown as WorkflowNode);}
 for(const e of v.edges){if(!keys(e,['id','source','sourceHandle','target','targetHandle'])||!id(e.id)||!id(e.source)||!id(e.target)||!str(e.sourceHandle,80,false)||e.targetHandle!=='in')return null;edges.push(e as unknown as WorkflowEdge);}
 if(new Set(nodes.map(n=>n.id)).size!==nodes.length||new Set(edges.map(e=>e.id)).size!==edges.length||JSON.stringify(v).length>48000)return null;
 return {schemaVersion:1,name:v.name,nodes:JSON.parse(JSON.stringify(nodes)),edges:JSON.parse(JSON.stringify(edges))};
}
export function validateGraph(g:WorkflowGraph):string[]{const out:string[]=[];const nodes=new Map(g.nodes.map(n=>[n.id,n]));const triggers=g.nodes.filter(n=>n.type==='trigger');if(!g.name.trim())out.push('Name the workflow.');if(triggers.length!==1)out.push('Choose exactly one trigger.');const links=new Set<string>();
 for(const e of g.edges){const from=nodes.get(e.source),to=nodes.get(e.target);if(!from||!to||to.type==='trigger'||!ports(from).includes(e.sourceHandle)||links.has(e.source+':'+e.sourceHandle))out.push('Invalid or duplicate connection: '+e.id);links.add(e.source+':'+e.sourceHandle);}
 for(const n of g.nodes){for(const p of ports(n))if(!links.has(n.id+':'+p))out.push('Connect '+n.id+' · '+p);const c=n.data.config,k=n.data.kind;if(k==='whatsapp.inbound'&&c.match!=='any'&&!String(c.value).trim()||k==='scheduled'&&!Number.isFinite(Date.parse(String(c.onceAt)))||['whatsapp.reply_text','whatsapp.interactive'].includes(k)&&!String(c.body).trim()||k==='whatsapp.approved_template'&&(!String(c.templateId).trim()||!String(c.name).trim())||k==='crm.assign'&&c.policy==='staff'&&!String(c.staffUid).trim()||k==='crm.add_tag'&&!String(c.tagId).trim()||k==='staff.alert'&&!String(c.message).trim())out.push('Complete '+n.id);if(k==='whatsapp.interactive')for(const issue of interactiveIssues(c))out.push(n.id+' · '+issue);}
 const reachable=new Set<string>();function reach(n:string){if(reachable.has(n))return;reachable.add(n);for(const e of g.edges.filter(e=>e.source===n))reach(e.target);}if(triggers[0])reach(triggers[0].id);if(reachable.size!==g.nodes.length)out.push('Connect every node to the trigger.');
 const seen=new Set<string>(),stack=new Set<string>();function visit(n:string){if(stack.has(n)){out.push('Cycle without a fresh interactive reply: '+n);return;}if(seen.has(n))return;seen.add(n);stack.add(n);if(!['whatsapp.interactive',ADDRESS_FLOW_KIND,CHECKOUT_QUOTE_KIND].includes(nodes.get(n)?.data.kind??''))for(const e of g.edges.filter(e=>e.source===n))visit(e.target);stack.delete(n);}for(const n of g.nodes)visit(n.id);return [...new Set([...out,...reviewCheckoutTopology(g)])].slice(0,100);}
export function simulateGraph(g:WorkflowGraph){const issues=validateGraph(g);if(issues.length)return {simulation:true,executed:false,issues,trace:[]};const trace:string[]=[];let node=g.nodes.find(n=>n.type==='trigger');for(let i=0;node&&i<32;i++){trace.push(node.data.kind+' · '+node.id+' (preview only)');if(node.type==='condition'||node.type==='delay'||['whatsapp.interactive',ADDRESS_FLOW_KIND,CHECKOUT_QUOTE_KIND].includes(node.data.kind)){trace.push('Paused at sample-dependent branch or wait.');break;}const e=g.edges.find(e=>e.source===node!.id&&e.sourceHandle==='next');node=e?g.nodes.find(n=>n.id===e.target):undefined;}return {simulation:true,executed:false,issues,trace};}

/** Default for existing immutable customer checkout graphs without an explicit policy. */
export function customerCheckoutIdleHours(graph:WorkflowGraph):number{const value=graph.nodes.find(n=>n.data.kind==='whatsapp.inbound')?.data.config.inactivityHours;return int(value,1,24)?value:6;}

export function customerCheckoutIdleElapsed(graph:WorkflowGraph,lastInboundAtMs:number,acceptedAtMs:number,expiresAtMs:number,now:number):boolean{if(![lastInboundAtMs,acceptedAtMs,expiresAtMs,now].every(x=>Number.isSafeInteger(x)&&x>0)||acceptedAtMs<lastInboundAtMs||now<acceptedAtMs)return false;return now>=expiresAtMs||now-Math.max(lastInboundAtMs,acceptedAtMs)>=customerCheckoutIdleHours(graph)*3600000;}
