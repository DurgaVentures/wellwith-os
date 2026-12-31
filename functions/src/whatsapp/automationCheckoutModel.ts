/** Pure authoring contract for the visual checkout journey. The existing
 * signed visual worker owns execution; this module cannot send, quote, or write. */
import type {WorkflowGraph,WorkflowNode} from './automationWorkflowModel.js';
export const CHECKOUT_QUOTE_KIND='order.checkout_quote';
export const CHECKOUT_CONFIRM_KIND='order.checkout_confirm';
export const CHECKOUT_QUOTE_PORTS=['button:confirm_order','button:edit_address','button:main_menu'] as const;
export type CheckoutMode='prepaid'|'cod';
export type CheckoutQuoteConfig={productId:string;paymentMode:CheckoutMode;quantitySource:'address_form'};
export type CheckoutConfirmConfig={paymentMode:CheckoutMode};
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const exact=(x:unknown,ks:string[]):x is Record<string,unknown>=>record(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const productId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const mode=(v:unknown):v is CheckoutMode=>v==='prepaid'||v==='cod';
export const defaultCheckoutQuote=():CheckoutQuoteConfig=>({productId:'',paymentMode:'prepaid',quantitySource:'address_form'});
export const defaultCheckoutConfirm=():CheckoutConfirmConfig=>({paymentMode:'prepaid'});
export function parseCheckoutQuote(x:unknown):CheckoutQuoteConfig|null {
 if(!exact(x,['productId','paymentMode','quantitySource'])||!(x.productId===''||productId(x.productId))||!mode(x.paymentMode)||x.quantitySource!=='address_form')return null;
 return {productId:x.productId,paymentMode:x.paymentMode,quantitySource:x.quantitySource};
}
export function parseCheckoutConfirm(x:unknown):CheckoutConfirmConfig|null {
 if(!exact(x,['paymentMode'])||!mode(x.paymentMode))return null;
 return {paymentMode:x.paymentMode};
}
export const checkoutPorts=(n:WorkflowNode):string[]|null=>n.data.kind===CHECKOUT_QUOTE_KIND?[...CHECKOUT_QUOTE_PORTS]:n.data.kind===CHECKOUT_CONFIRM_KIND?['next']:null;
/** A reviewed graph must pin a product and mode. Each quote can be reached only
 * from an explicit native address submission, and a commit only from its exact
 * contextual confirmation button. Edit-address loops require a fresh submission. */
export function reviewCheckoutTopology(g:WorkflowGraph):string[]{
 const nodes=new Map(g.nodes.map(n=>[n.id,n])),issues:string[]=[];
 const q=g.nodes.filter(n=>n.data.kind===CHECKOUT_QUOTE_KIND),c=g.nodes.filter(n=>n.data.kind===CHECKOUT_CONFIRM_KIND);
 const into=(id:string)=>g.edges.filter(e=>e.target===id),from=(id:string,h:string)=>g.edges.filter(e=>e.source===id&&e.sourceHandle===h);
 if(!q.length&&!c.length)return [];
 if(q.length<1||q.length>2||c.length!==q.length)issues.push('Checkout requires one quote and one confirmation for each configured payment mode (at most two).');
 const modes=new Set<string>();
 for(const n of q){
  const cfg=parseCheckoutQuote(n.data.config);
  if(!cfg?.productId){issues.push(n.id+' · Choose a Product Master item.');continue;}
  if(modes.has(cfg.paymentMode))issues.push(n.id+' · Duplicate payment mode.');modes.add(cfg.paymentMode);
  const incoming=into(n.id),origin=incoming.length===1?nodes.get(incoming[0].source):undefined;
  if(!origin||origin.data.kind!=='whatsapp.address_form'||incoming[0].sourceHandle!=='submitted')issues.push(n.id+' · Connect exactly one delivery-address submitted output.');
  const confirm=from(n.id,'button:confirm_order'),target=confirm.length===1?nodes.get(confirm[0].target):undefined;
  if(!target||target.data.kind!==CHECKOUT_CONFIRM_KIND||parseCheckoutConfirm(target.data.config)?.paymentMode!==cfg.paymentMode)issues.push(n.id+' · Confirm Order must connect to a matching payment-mode confirmation.');
  const edit=from(n.id,'button:edit_address');
  if(edit.length!==1||edit[0].target!==origin?.id)issues.push(n.id+' · Edit Address must return to this quote’s address form.');
  const menu=from(n.id,'button:main_menu'),menuNode=menu.length===1?nodes.get(menu[0].target):undefined;
  if(!menuNode||menuNode.data.kind!=='whatsapp.interactive')issues.push(n.id+' · Main Menu must return to an interactive message.');
 }
 for(const n of c){
  const incoming=into(n.id);
  if(incoming.length!==1||nodes.get(incoming[0].source)?.data.kind!==CHECKOUT_QUOTE_KIND||incoming[0].sourceHandle!=='button:confirm_order')issues.push(n.id+' · Confirmation requires the exact Confirm Order button.');
  const continuation=from(n.id,'next'),target=continuation.length===1?nodes.get(continuation[0].target):undefined;
  if(!target||!['end','handoff'].includes(target.data.kind))issues.push(n.id+' · End or hand off after checkout confirmation; do not send a second automatic reply.');
 }
 return issues;
}
