import type {Firestore} from 'firebase-admin/firestore';
import {priceCustomerCart} from '../customerStore/checkoutPricing.js';
import type {ServerQuote} from './assistedOrderDraft.js';
/** Server pricing for pending staff orders only. Existing shop checkout uses the
 * same price selection; there is no Razorpay call. Do not invent a COD MRP or
 * shipping-weight calculation where Product Master has no explicit authority.
 * Shipping > Rs 499 is free by the stated policy; smaller orders require review.
 */
export function assistedOrderQuote(db:Firestore):ServerQuote {
 return async(tx,customerId,items,payment)=>{
  if(payment==='cod')throw Error('COD requires confirmed MRP and delivery-rate configuration.');
  const [customer,...products]=await Promise.all([tx.get(db.doc('customers/'+customerId)),...items.map(i=>tx.get(db.doc('products/'+i.productId)))]);
  if(!customer.exists||customer.data()?.status!=='active')throw Error('Verify customer before quoting.');
  const quantities=new Map(items.map(i=>[i.productId,i.quantity]));
  const priced=await priceCustomerCart(db,customerId,customer.data()!,products,quantities,null,tx);
  const lines=priced.map(x=>{
   const p=products.find(p=>p.id===x.productId)?.data();
   return {productId:x.productId,sku:x.sku,name:x.name,quantity:x.quantity,unitPricePaise:Math.round(x.unitPrice*100),gstRate:x.gstRate,hsn:String(p?.hsnCode??x.hsn??'')};
  });
  if(lines.reduce((n,l)=>n+l.quantity*l.unitPricePaise,0)<=49900)throw Error('Delivery charge requires a verified shipment quote for this order.');
  return {lines,shippingPaise:0,codFeePaise:0};
 };
}
