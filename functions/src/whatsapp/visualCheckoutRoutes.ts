/** Checkout route proof for exact graph review. No runtime, provider, price
 * or data writes. Each quote belongs to one signed form and one matching
 * confirm action; a stale/alternate branch cannot confirm someone else's
 * address review or silently switch payment mode. */
import type {WorkflowGraph,WorkflowNode} from './automationWorkflowModel.js';
import {ADDRESS_FLOW_KIND} from './automationAddressFormModel.js';
import {CHECKOUT_QUOTE_KIND,CHECKOUT_CONFIRM_KIND,parseCheckoutQuote,parseCheckoutConfirm} from './automationCheckoutModel.js';
export function reviewVisualCheckoutRoutes(g:WorkflowGraph):string[]{
 const issues:string[]=[],forms=g.nodes.filter(n=>n.data.kind===ADDRESS_FLOW_KIND),quotes=g.nodes.filter(n=>n.data.kind===CHECKOUT_QUOTE_KIND),confirms=g.nodes.filter(n=>n.data.kind===CHECKOUT_CONFIRM_KIND);
 const incoming=(node:WorkflowNode)=>g.edges.filter(e=>e.target===node.id),outgoing=(node:WorkflowNode,handle:string)=>g.edges.filter(e=>e.source===node.id&&e.sourceHandle===handle),resolve=(id?:string)=>g.nodes.find(n=>n.id===id),modes=new Set<string>(),usedForms=new Set<string>(),usedConfirms=new Set<string>();
 if(quotes.length<1||quotes.length>2||forms.length!==quotes.length||confirms.length!==quotes.length)return ['Each checkout payment route needs one delivery form, quote review and confirmation.'];
 for(const q of quotes){
  const cfg=parseCheckoutQuote(q.data.config),qin=incoming(q),form=qin.length===1&&qin[0].sourceHandle==='submitted'?resolve(qin[0].source):undefined;
  const order=outgoing(q,'button:confirm_order'),edit=outgoing(q,'button:edit_address'),menu=outgoing(q,'button:main_menu'),confirm=order.length===1?resolve(order[0].target):undefined,main=menu.length===1?resolve(menu[0].target):undefined;
  const cc=confirm?.data.kind===CHECKOUT_CONFIRM_KIND?parseCheckoutConfirm(confirm.data.config):null;
  if(!cfg?.productId||modes.has(cfg.paymentMode))issues.push('Choose a distinct Product Master prepaid/COD quote for each payment route.');
  else modes.add(cfg.paymentMode);
  if(!form||form.data.kind!==ADDRESS_FLOW_KIND||usedForms.has(form.id)||edit.length!==1||edit[0].target!==form?.id){issues.push('Each quote review must follow its own delivery form and Edit Address must return there.');}
  else usedForms.add(form.id);
  if(!confirm||!cc||cc.paymentMode!==cfg?.paymentMode||usedConfirms.has(confirm.id)||incoming(confirm).length!==1){issues.push('Confirm Order must connect only to its matching prepaid or COD confirmation.');}
  else{
   usedConfirms.add(confirm.id);const next=outgoing(confirm,'next'),end=next.length===1?resolve(next[0].target):undefined;
   if(end?.data.kind!=='end')issues.push('Connect each checkout confirmation directly to End; settlement messaging belongs to the existing payment/order reconciliation.');
  }
  if(main?.data.kind!=='whatsapp.interactive')issues.push('Main Menu must return to an interactive message.');
 }
 return [...new Set(issues)];
}
