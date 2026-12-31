import {CHECKOUT_QUOTE_KIND,CHECKOUT_CONFIRM_KIND,CHECKOUT_QUOTE_PORTS,parseCheckoutQuote} from './automationCheckoutModel.js';
import {ADDRESS_FLOW_KIND,ADDRESS_FORM_PORT} from './automationAddressFormModel.js';
import {validateGraph,type WorkflowGraph,type WorkflowNode} from './automationWorkflowModel.js';
import {interactivePorts,toRichInteractive,previewDynamic} from './automationInteractiveModel.js';
import {isAllOrderStages,orderLifecycleStage,ORDER_STAGE_ACTION,type OrderLifecycleStage} from './orderLifecycleCanvasModel.js';
export type SyntheticSample={windowOpen:boolean;leadStage:'new'|'contacted'|'follow_up'|'converted'|'lost';leadTags:string[];orderTotalPaise:number;orderStage?:OrderLifecycleStage;replies:Record<string,string>};
export type SyntheticTrace={nodeId:string;kind:string;state:'simulated'|'held'|'skipped'|'invalid';input:string;output:string;reason:string};
export function simulateAuthoringGraph(g:WorkflowGraph,s: SyntheticSample){
 const issues=validateGraph(g);if(issues.length)return {simulation:true,executed:false,issues,trace:g.nodes.map(n=>({nodeId:n.id,kind:n.data.kind,state:'invalid' as const,input:'Synthetic event',output:'None',reason:'Resolve structural validation first.'}))};
 const trace:SyntheticTrace[]=[],seen=new Set<string>();let n:WorkflowNode|undefined=g.nodes.find(n=>n.type==='trigger'),lastReply:string|null=null;
 for(let i=0;n&&i<32;i++){const node:WorkflowNode=n,k=node.data.kind,c=node.data.config;if(seen.has(node.id)){trace.push({nodeId:node.id,kind:k,state:'held',input:'Fresh synthetic input required',output:'Preview stopped',reason:'This path returns to a previous node. A fresh external reply is required to continue; no repeated sample response is replayed.'});break;}seen.add(node.id);let next='next',state:SyntheticTrace['state']='simulated',input='Synthetic event',output='Continue',reason='Previewed only; no action executed.';
  if(node.type==='trigger'){input='Synthetic '+k;output='Matched sample trigger';if(isAllOrderStages(node)){const stage=orderLifecycleStage(s.orderStage);if(stage){next=stage.id;output=stage.label;}else{state='held';reason='Select a sample order stage.';}}}
  else if(node.type==='condition'){
   const actual=c.field==='conversation.windowOpen'?s.windowOpen:c.field==='lead.stage'?s.leadStage:c.field==='order.totalPaise'?s.orderTotalPaise:c.field==='lead.tags'?s.leadTags:c.field==='reply.choice'?lastReply:null;
   input=String(c.field)+' = '+JSON.stringify(actual);let result:boolean|null=null;if(actual!==null){if(c.field==='lead.tags'&&Array.isArray(actual))result=actual.includes(String(c.value));else if(c.op==='eq')result=actual===c.value;else if(typeof actual==='number'&&typeof c.value==='number')result=c.op==='gte'?actual>=c.value:c.op==='lte'?actual<=c.value:null;}
   next=result===null?'unknown':String(result);output='Condition '+next;reason='Evaluated on synthetic values.';
  }else if(k===ADDRESS_FLOW_KIND){input='Sample customer-service window: '+(s.windowOpen?'open':'closed');output='Delivery address form (sample only)';if(!s.windowOpen){state='held';reason='24-hour window closed.';}else if(s.replies[node.id]!==ADDRESS_FORM_PORT){state='held';reason='Complete the sample form to preview the next connection.';}else{next=ADDRESS_FORM_PORT;lastReply=ADDRESS_FORM_PORT;output+=' → confirmed';reason='Synthetic address submitted. No customer record or order changed.';}
  }else if(k===CHECKOUT_QUOTE_KIND){
   const cfg=parseCheckoutQuote(c),choice=CHECKOUT_QUOTE_PORTS.find(p=>p===s.replies[node.id]);input='Synthetic address and quantity';output=cfg?.paymentMode==='cod'?'Sample full COD review · ₹0 paid':'Sample prepaid quote review';
   if(!s.windowOpen){state='held';reason='24-hour window closed.';}else if(!choice){state='held';reason='Choose a sample quote-review action.';}else{next=choice;lastReply=choice;reason='Sample quote response only; no live product price or address accessed.';}
  }else if(k===CHECKOUT_CONFIRM_KIND){state='held';output=c.paymentMode==='cod'?'Would create one unpaid COD order after signed confirmation':'Would create one verified payment link after signed confirmation';reason='Checkout runtime not connected. No order, payment link, or customer message created.';
  }else if(k==='whatsapp.interactive'||k==='whatsapp.reply_text'){
   input='Sample customer-service window: '+(s.windowOpen?'open':'closed');if(!s.windowOpen){state='held';output='No service message';reason='24-hour window closed. Approved template needed.';}
   else if(k==='whatsapp.interactive'){const msg=toRichInteractive(c),choice=interactivePorts(c).find(p=>p.id===s.replies[node.id]);output=previewDynamic(msg.body);if(!choice){state='held';reason='Choose a sample option to preview the next branch.';}else{next=choice.id;lastReply=choice.id;output+=' → '+choice.label;reason='Synthetic button/list option selected.';}}
   else output=previewDynamic(String(c.body));
  }else if(node.type==='delay'){state='held';input='Sample delay '+c.minutes+' minutes';output='Waiting';reason='No timer scheduled. Durable wait runtime is not enabled.';}
  else if(k==='handoff'){state='held';output='Hand off to '+c.team;reason='Preview ends at human handover; no staff or customer state modified.';}
  else if(k==='end'){output='End of synthetic path';}
  else if(k===ORDER_STAGE_ACTION){state='held';output=orderLifecycleStage(c.orderStage)?.template??'Invalid stage';reason='Verified order-service adapter not connected to this visual workflow. No message sent.';}
  else if(['order.begin_verified_checkout','razorpay.send_existing_order_link','whatsapp.approved_template','crm.set_stage','crm.add_tag'].includes(k)){state='held';output='Review required';reason='This action needs a separately verified runtime/identity/provider adapter; no real operation performed.';}
  else if(k==='crm.assign'){output='Would request '+String(c.policy)+' assignment';}
  else if(k==='crm.create_follow_up'){output='Would request follow-up after '+String(c.minutes)+' minutes';}
  else if(k==='staff.alert'){output='Would request staff alert';}
  trace.push({nodeId:node.id,kind:k,state,input,output,reason});if(state==='held'||k==='end')break;const e=g.edges.find(e=>e.source===node.id&&e.sourceHandle===next);n=e?g.nodes.find(x=>x.id===e.target):undefined;
 }
 for(const node of g.nodes)if(!seen.has(node.id))trace.push({nodeId:node.id,kind:node.data.kind,state:'skipped',input:'Not reached',output:'None',reason:'Outside the selected synthetic path.'});
 return {simulation:true,executed:false,issues:[],trace};
}
