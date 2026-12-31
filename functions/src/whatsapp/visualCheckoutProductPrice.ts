/** Product price display proof for one exact configured visual checkout.
 * Standard current Product Master price only; no promotion or price mutation.
 * Final signed customer quote remains separately calculated from canonical
 * pricing and prior purchases. */
import type {DocumentSnapshot,Firestore,Transaction} from 'firebase-admin/firestore';
import type {WorkflowGraph} from './automationWorkflowModel.js';
import {CHECKOUT_QUOTE_KIND,parseCheckoutQuote} from './automationCheckoutModel.js';
import {revision,validHash} from './paymentLinkQuote.js';
export type ProductPricePin={schema:1;productId:string;sku:string;name:string;productRevision:string;mrpPaise:number;standardOnlinePaise:number;floorPaise:number};
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(x)&&!['constructor','prototype','__proto__'].includes(x);
const safeText=(x:unknown,max:number):x is string=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x)&&!x.includes('{{')&&!x.includes('}}');
const validAmount=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0&&x<=100000000;
const paise=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&Math.round(x*100)/100===x?Math.round(x*100):0;
const tokens=['product.name','product.mrp','product.reviewedPrepaidPrice'] as const;
export function validProductBody(body:unknown,productId:unknown){
 if(typeof body!=='string'||!body.trim()||body.length>1024)return false;
 const used=new Set<string>();const rest=body.replace(/\{\{([A-Za-z.]+)\}\}/g,(_all,key:string)=>{used.add(key);return '';});
 return id(productId)&&used.size>0&&[...used].every(x=>tokens.includes(x as typeof tokens[number]))&&!rest.includes('{{')&&!rest.includes('}}');
}
export function checkoutProductId(graph:WorkflowGraph):string|null{
 const configs=graph.nodes.filter(n=>n.data.kind===CHECKOUT_QUOTE_KIND).map(n=>parseCheckoutQuote(n.data.config));
 const productIds=new Set(configs.map(c=>c?.productId).filter(id));
 if(!configs.length||configs.some(c=>!c?.productId)||productIds.size!==1)return null;
 const productId=[...productIds][0];
 for(const n of graph.nodes.filter(n=>n.data.kind==='whatsapp.interactive')){
  const c=n.data.config;if(c.productId!==''&&(c.productId!==productId||!validProductBody(c.body,c.productId)))return null;
 }
 return productId;
}
export function parseProductPricePin(v:unknown,productId:string):ProductPricePin|null{
 const p=v as ProductPricePin;if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).sort().join(',')!=='floorPaise,mrpPaise,name,productId,productRevision,schema,sku,standardOnlinePaise'||p.schema!==1||p.productId!==productId||!id(p.productId)||!safeText(p.sku,100)||!safeText(p.name,250)||!validHash(p.productRevision)||!validAmount(p.mrpPaise)||!validAmount(p.standardOnlinePaise)||!validAmount(p.floorPaise)||p.standardOnlinePaise<p.floorPaise||p.standardOnlinePaise>p.mrpPaise)return null;
 return {schema:1,productId:p.productId,sku:p.sku,name:p.name,productRevision:p.productRevision,mrpPaise:p.mrpPaise,standardOnlinePaise:p.standardOnlinePaise,floorPaise:p.floorPaise};
}
export function readProductPricePin(s:DocumentSnapshot):ProductPricePin|null{
 const p=s.data();if(!s.exists||p?.status!=='active')return null;
 return parseProductPricePin({schema:1,productId:s.id,sku:p.sku,name:p.name,productRevision:revision(s),mrpPaise:paise(p.mrp),standardOnlinePaise:paise(p.onlinePrice),floorPaise:paise(p.minimumOnlinePrice)},s.id);
}
export async function pinVisualCheckoutProduct(db:Firestore,graph:WorkflowGraph,tx?:Transaction):Promise<ProductPricePin|null>{
 const productId=checkoutProductId(graph);if(!productId)return null;const ref=db.doc('products/'+productId);return readProductPricePin(tx?await tx.get(ref):await ref.get());
}
export function sameProductPricePin(a:ProductPricePin,b:ProductPricePin|null){return !!b&&JSON.stringify(a)===JSON.stringify(b);}
const money=(p:number)=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:p%100?2:0,maximumFractionDigits:2});
export function renderPinnedProductBody(body:string,pin:ProductPricePin):string|null{
 if(!validProductBody(body,pin.productId)||!parseProductPricePin(pin,pin.productId))return null;
 const values={'product.name':pin.name,'product.mrp':money(pin.mrpPaise),'product.reviewedPrepaidPrice':money(pin.standardOnlinePaise)};
 const text=body.replace(/\{\{([A-Za-z.]+)\}\}/g,(_all,key)=>values[key as keyof typeof values]);
 return text.length<=1024&&!!text.trim()&&!/[\x00-\x08\x0b-\x1f\x7f]/.test(text)&&!text.includes('{{')&&!text.includes('}}')?text:null;
}
