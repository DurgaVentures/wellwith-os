/** Pure visual plan: a signed ingress can produce at most one outbound action.
 * No queue, provider, activation, CRM, order or payment side effects. */
import {renderPinnedProductBody,type ProductPricePin} from './visualCheckoutProductPrice.js';
import {CHECKOUT_QUOTE_KIND,CHECKOUT_CONFIRM_KIND,parseCheckoutQuote,parseCheckoutConfirm,type CheckoutQuoteConfig,type CheckoutMode} from './automationCheckoutModel.js';
import type {PrivateQuoteReview} from './visualCheckoutReviewBinding.js';
import {ADDRESS_FLOW_KIND,ADDRESS_FORM_PORT,parseAddressFormConfig,type AddressFormConfig} from './automationAddressFormModel.js';
import type {AddressFlowAsset} from './visualAddressForm.js';
import {reviewVisualRuntime,VISUAL_RUNTIME_CAPABILITY,VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY} from './automationWorkflowPublication.js';
import {visualBudgetAllows,type Choice} from './visualSignedReplyAdapter.js';
import type {WorkflowVideoBinding} from './visualWorkflowVideoAsset.js';
import type {WorkflowGraph,WorkflowNode} from './automationWorkflowModel.js';
const normal=(s:string)=>s.normalize('NFKC').trim().toLocaleLowerCase('en-IN').replace(/\s+/gu,' ');
const esc=(s:string)=>s.replace(/[.*+?^\$\{\}()|[\]\\]/g,'\\$&');
const word=(s:string,k:string)=>new RegExp('(?:^|[^\\p{L}\\p{M}\\p{N}_])'+esc(k)+'(?:$|[^\\p{L}\\p{M}\\p{N}_])','u').test(s);
export function matchVisualText(graph:WorkflowGraph,text:unknown){
 if(typeof text!=='string'||!text.trim()||text.length>4096)return false;
 const t=graph.nodes.find(n=>n.type==='trigger'),c=t?.data.config,n=normal(text);if(t?.data.kind!=='whatsapp.inbound'||!c)return false;
 if(['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(n)||/^ww owner inr1 test\b/i.test(n)||/^ww_test_/i.test(n))return false;
 if(c.match==='any')return true;const v=normal(String(c.value??''));return !!v&&(c.match==='keyword'?word(n,v):c.match==='exact'&&n===v);
}
export type VisualStep={action:'text'|'buttons'|'address';nodeId:string;body:string;buttons:Choice[];videoBinding?:WorkflowVideoBinding;addressBinding?:AddressFlowAsset;addressConfig?:AddressFormConfig;checkoutQuoteConfig?:CheckoutQuoteConfig;quoteReview?:Omit<PrivateQuoteReview,'confirmNonceHash'>};
export type VisualPlan={hops:number;outbound:VisualStep|null;terminal:'end'|'handoff'|null;awaitingReply:boolean;checkoutCommit?:{nodeId:string;paymentMode:CheckoutMode}};
export function planVisualSegment(input:unknown,entry:{mode:'initial'}|{mode:'reply';nodeId:string;sourceHandle:string},context:{windowOpen:boolean;sessionHops:number;startedAtMs:number;expiresAtMs:number;now:number},runtime?:{capability:string;videoAssets:readonly {nodeId:string;binding:WorkflowVideoBinding}[];formAssets?:readonly {nodeId:string;binding:AddressFlowAsset}[];productPrice?:ProductPricePin}):VisualPlan|null{
 const review=reviewVisualRuntime(input,runtime?.capability??VISUAL_RUNTIME_CAPABILITY);if(review.issues.length||!review.graph||context.windowOpen!==true)return null;const g=review.graph;
 const next=(n:WorkflowNode,h:string)=>g.nodes.find(v=>v.id===g.edges.find(e=>e.source===n.id&&e.sourceHandle===h)?.target);
 let node:WorkflowNode|undefined=g.nodes.find(n=>n.type==='trigger'),reply:string|null=null;
 if(entry.mode==='reply'){
  const origin=g.nodes.find(n=>n.id===entry.nodeId);if(!origin||!(origin.data.kind==='whatsapp.interactive'&&/^button:/.test(entry.sourceHandle)||[VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(runtime?.capability??'')&&origin.data.kind===ADDRESS_FLOW_KIND&&entry.sourceHandle===ADDRESS_FORM_PORT||runtime?.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY&&origin.data.kind===CHECKOUT_QUOTE_KIND&&/^button:/.test(entry.sourceHandle)))return null;
  node=next(origin,entry.sourceHandle);reply=entry.sourceHandle;
 }
 let hops=0,outbound:VisualStep|null=null,terminal:VisualPlan['terminal']=null,awaitingReply=false;let checkoutCommit:VisualPlan['checkoutCommit'];const seen=new Set<string>();
 while(node){
  if(seen.has(node.id)||++hops>8)return null;seen.add(node.id);const c=node.data.config as any,k=node.data.kind;
  if(node.type==='trigger'){node=next(node,'next');continue;}
  if(k==='compare'){
   const actual=c.field==='conversation.windowOpen'?context.windowOpen:c.field==='reply.choice'?reply:null;
   node=next(node,actual===null?'unknown':String(actual===c.value));continue;
  }
  if(k==='end'||k==='handoff'){terminal=k;break;}
  if(k===ADDRESS_FLOW_KIND){if(outbound||![VISUAL_ADDRESS_RUNTIME_CAPABILITY,VISUAL_CHECKOUT_RUNTIME_CAPABILITY].includes(runtime?.capability??''))return null;const addressConfig=parseAddressFormConfig(c),addressBinding=runtime?.formAssets?.find(a=>a.nodeId===node!.id)?.binding;if(!addressConfig||!addressBinding||addressConfig.providerFlowId!==addressBinding.flowId)return null;outbound={action:'address',nodeId:node.id,body:addressConfig.body,buttons:[],addressConfig,addressBinding};awaitingReply=true;break;}
  if(k===CHECKOUT_QUOTE_KIND){const config=parseCheckoutQuote(c);if(runtime?.capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||outbound||entry.mode!=='reply'||entry.sourceHandle!==ADDRESS_FORM_PORT||!config?.productId)return null;outbound={action:'buttons',nodeId:node.id,body:'',buttons:[{id:'confirm_order',title:'Confirm Order'},{id:'edit_address',title:'Edit Address'},{id:'main_menu',title:'Main Menu'}],checkoutQuoteConfig:config};awaitingReply=true;break;}
  if(k===CHECKOUT_CONFIRM_KIND){const config=parseCheckoutConfirm(c);if(runtime?.capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||outbound||entry.mode!=='reply'||entry.sourceHandle!=='button:confirm_order'||!config)return null;checkoutCommit={nodeId:node.id,paymentMode:config.paymentMode};node=next(node,'next');continue;}
  if(k==='whatsapp.interactive'||k==='whatsapp.reply_text'){
   if(outbound)return null;
   const body=k==='whatsapp.interactive'&&c.productId!==''?runtime?.capability===VISUAL_CHECKOUT_RUNTIME_CAPABILITY&&runtime.productPrice&&runtime.productPrice.productId===c.productId?renderPinnedProductBody(c.body,runtime.productPrice):null:c.body;if(!body)return null;
   outbound={action:k==='whatsapp.interactive'?'buttons':'text',nodeId:node.id,body,buttons:k==='whatsapp.interactive'?c.buttons.map((x:Choice)=>({id:x.id,title:x.title})):[]};
   if(k==='whatsapp.interactive'){if(c.header?.kind==='video'){const binding=runtime?.videoAssets.find(a=>a.nodeId===node!.id)?.binding;if(!binding||binding.id!==c.header.mediaId)return null;outbound.videoBinding=binding;}awaitingReply=true;break;}node=next(node,'next');continue;
  }
  return null;
 }
 if(!terminal&&!awaitingReply||!visualBudgetAllows({...context,segmentHops:hops,outboundCount:outbound||checkoutCommit?1:0}))return null;
 return {hops,outbound,terminal,awaitingReply,...(checkoutCommit?{checkoutCommit}:{})};
}
