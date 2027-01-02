// Read-only projection; never changes order, invoice, payment or dispatch records.
export type AppOrderIdentity={id:string;invoiceNo?:string;saleId?:string;createdAt:string;status:string};
export type OnlineSale={id:string;channel?:string;status?:string;invoiceNo?:string;sourceOrderId?:string;customerId?:string;customerName?:string;customerMobile?:string;customerAlternateMobile?:string;deliveryCallingMobile?:string;orderTrackingWhatsAppMobile?:string;shippingAddress?:string;shippingCity?:string;shippingState?:string;shippingPincode?:string;customerAddress?:string;saleDate?:string;createdAt?:unknown;total?:number;paidAmount?:number;balanceDue?:number;paymentMode?:string;paymentStatus?:string;items?:Array<{productId?:string;sku?:string;productName?:string;name?:string;hsn?:string;gstRate?:number;quantity?:number;unitPrice?:number;lineTotal?:number}>};
export type OnlineDispatch={id:string;saleId?:string;invoiceNo?:string;sourceOrderId?:string;sourceType?:string;status?:string;courier?:string;trackingNumber?:string;recipientName?:string;recipientMobile?:string;addressLine?:string;city?:string;state?:string;pincode?:string;codAmount?:number};
export type ProjectionIssue={code:'conflicting_link'|'duplicate_identity'|'missing_sale'|'invalid_dispatch'|'payment_review';rowId:string};
export type AppProjection<T extends AppOrderIdentity>=T&{source:'app';sale?:OnlineSale;dispatch?:OnlineDispatch;linkReviewRequired:boolean;labelSaleId?:string};
export type InvoiceProjection={source:'pos'|'unmatched_app_sale'|'link_review';id:string;saleId:string;invoiceNo:string;status:string;createdAt:string;customerId:string;customerName:string;customerMobile:string;deliveryCallingMobile?:string;orderTrackingWhatsAppMobile?:string;deliveryName:string;deliveryAddress:string;items:{productId:string;sku:string;name:string;hsn?:string;gstRate?:number;quantity:number|null;unitPrice:number|null;lineTotal:number|null}[];total:number|null;paymentMethod:string;paymentStatus:string;paidAmount:number|null;balanceDue:number|null;recordedPaid:number|null;recordedBalance:number|null;paymentMode:string;dispatchState:string;sourceOrderId?:string;codCollectible:number|null;codDispatchAmount:number|null;paymentReviewRequired:boolean;courier:string;trackingNumber:string;staffNote:string;orderType:'pos_online_invoice'|'app_invoice_only'|'invoice_link_review';sale:OnlineSale;dispatch?:OnlineDispatch;linkReviewRequired:boolean;labelSaleId?:string};
const str=(v:unknown)=>typeof v==='string'?v.trim():'';
const amount=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
const paise=(v:number)=>Math.round(v*100);
const date=(v:unknown,fallback?:string)=>{
 try{const d=typeof v==='string'?new Date(v):v instanceof Date?v:typeof (v as any)?.toDate==='function'?(v as any).toDate():new Date(fallback?fallback+'T00:00:00+05:30':'');return Number.isFinite(d.getTime())?d.toISOString():'';}catch{return '';}
};
const exactDispatch=(s:OnlineSale,d:OnlineDispatch,appId?:string)=>d.id===s.id&&(!str(d.saleId)||d.saleId===s.id)&&!!str(s.invoiceNo)&&d.invoiceNo===s.invoiceNo&&(!str(d.sourceOrderId)||d.sourceOrderId===(str(s.sourceOrderId)||appId))&&(!(d.sourceType==='customer_store_order')||!!(str(s.sourceOrderId)||appId));
const stage=(d?:OnlineDispatch,available=true)=>d&&['pending','packed','dispatched','in_transit','delivered','returned','cancelled'].includes(d.status??'')?d.status!:!available||d?'dispatch_unavailable':'pending';
function invoice(s:OnlineSale,d:OnlineDispatch|undefined,source:InvoiceProjection['source'],review:boolean,dispatchAvailable:boolean):InvoiceProjection {
 const total=amount(s.total),paid=amount(s.paidAmount),due=amount(s.balanceDue),mode=str(s.paymentMode),status=str(s.paymentStatus),cod=mode.toLowerCase()==='cod';
 const consistent=total!==null&&paid!==null&&due!==null&&Math.abs(paise(total)-paise(paid)-paise(due))<=1;
 const codAmount=amount(d?.codAmount);
 const paymentReviewRequired=!consistent||!status||(status==='paid'&&due!==0)||(status==='unpaid'&&paid!==0)||(cod&&d!==undefined&&(codAmount===null||(due!==null&&due>0&&paise(codAmount)!==paise(due))));
 const address=[str(d?.addressLine)||str(s.shippingAddress)||str(s.customerAddress),str(d?.city)||str(s.shippingCity),str(d?.state)||str(s.shippingState),str(d?.pincode)||str(s.shippingPincode)].filter(Boolean).join(', ');
 return {source,id:'invoice:'+s.id,saleId:s.id,invoiceNo:str(s.invoiceNo),status:stage(d,dispatchAvailable),dispatchState:stage(d,dispatchAvailable),sourceOrderId:s.sourceOrderId,createdAt:date(s.createdAt,s.saleDate),customerId:str(s.customerId),customerName:str(s.customerName),customerMobile:str(s.customerMobile),deliveryCallingMobile:str(s.deliveryCallingMobile)||str(d?.recipientMobile)||undefined,orderTrackingWhatsAppMobile:s.orderTrackingWhatsAppMobile,deliveryName:str(d?.recipientName)||str(s.customerName),deliveryAddress:address,items:(Array.isArray(s.items)?s.items:[]).map(i=>({productId:str(i.productId),sku:str(i.sku),name:str(i.productName)||str(i.name),hsn:i.hsn,gstRate:i.gstRate,quantity:amount(i.quantity),unitPrice:amount(i.unitPrice),lineTotal:amount(i.lineTotal)})),total,paymentMethod:mode,paymentMode:mode,paymentStatus:status,paidAmount:paid,balanceDue:due,recordedPaid:paid,recordedBalance:due,codCollectible:cod&&!paymentReviewRequired?due:null,codDispatchAmount:cod?codAmount:null,paymentReviewRequired,courier:str(d?.courier),trackingNumber:str(d?.trackingNumber),staffNote:'',orderType:source==='pos'?'pos_online_invoice':source==='unmatched_app_sale'?'app_invoice_only':'invoice_link_review',sale:s,dispatch:d,linkReviewRequired:review,labelSaleId:!review&&!!str(s.invoiceNo)?s.id:undefined};
}
export function mergeOnlineOrderRows<T extends AppOrderIdentity>(appOrders:T[],sales:OnlineSale[],dispatches:OnlineDispatch[],options:{salesComplete?:boolean;dispatchComplete?:boolean}={}):{rows:(AppProjection<T>|InvoiceProjection)[];warnings:ProjectionIssue[]} {
 const warnings:ProjectionIssue[]=[], rows:(AppProjection<T>|InvoiceProjection)[]=[], used=new Set<string>(),conflicts=new Set<string>();
 const online=sales.filter(s=>s.channel==='online'&&s.status==='completed');
 const counts=(ids:string[])=>{const result=new Map<string,number>();for(const id of ids)result.set(id,(result.get(id)??0)+1);return result;};
 const appCount=counts(appOrders.map(o=>o.id)),saleCount=counts(online.map(s=>s.id)),dispatchCount=counts(dispatches.map(d=>d.id));
 const dispatchFor=(s:OnlineSale,appId?:string)=>{const ds=dispatches.filter(d=>d.id===s.id||d.saleId===s.id);if(!ds.length)return undefined;if(ds.length!==1||dispatchCount.get(ds[0].id)!==1||!exactDispatch(s,ds[0],appId)){warnings.push({code:'invalid_dispatch',rowId:s.id});return undefined;}return ds[0];};
 const appSeen=new Set<string>();
 for(const app of appOrders){
  if(appSeen.has(app.id))continue;appSeen.add(app.id);
  const explicit=online.filter(s=>(!!str(app.saleId)&&s.id===app.saleId)||s.sourceOrderId===app.id);
  const candidate=explicit.length===1?explicit[0]:undefined;
  const valid=!!candidate&&saleCount.get(candidate.id)===1&&appCount.get(app.id)===1&&(!str(app.saleId)||app.saleId===candidate.id)&&(!str(app.invoiceNo)||app.invoiceNo===candidate.invoiceNo)&&!!str(candidate.invoiceNo)&&(!str(candidate.sourceOrderId)||candidate.sourceOrderId===app.id)&&(candidate.sourceOrderId===app.id||(app.saleId===candidate.id&&app.invoiceNo===candidate.invoiceNo))&&appOrders.filter(o=>o.id!==app.id&&o.saleId===candidate.id).length===0;
  if(valid&&candidate&&!used.has(candidate.id)){
   used.add(candidate.id);const exactForward=app.saleId===candidate.id&&app.invoiceNo===candidate.invoiceNo;const d=dispatchFor(candidate,app.id),invalidDispatch=warnings.some(w=>w.code==='invalid_dispatch'&&w.rowId===candidate.id);
   if(!exactForward)warnings.push({code:'conflicting_link',rowId:app.id});
   rows.push({...app,source:'app',sale:candidate,dispatch:d,linkReviewRequired:!exactForward||invalidDispatch,labelSaleId:exactForward&&!invalidDispatch?candidate.id:undefined});
  }else{
   const review=explicit.length>0||appCount.get(app.id)!==1||(options.salesComplete!==false&&(!!str(app.saleId)||!!str(app.invoiceNo)));
   explicit.forEach(s=>conflicts.add(s.id));
   if(review)warnings.push({code:explicit.length||appCount.get(app.id)!==1?'conflicting_link':'missing_sale',rowId:app.id});
   rows.push({...app,source:'app',linkReviewRequired:review,labelSaleId:!review&&str(app.saleId)?app.saleId:undefined});
  }
 }
 const seen=new Set<string>();
 for(const s of online){
  if(used.has(s.id)||seen.has(s.id))continue;seen.add(s.id);
  const d=dispatchFor(s),invalidDispatch=warnings.some(w=>w.code==='invalid_dispatch'&&w.rowId===s.id),review=conflicts.has(s.id)||saleCount.get(s.id)!==1||!str(s.invoiceNo)||invalidDispatch;
  if(saleCount.get(s.id)!==1)warnings.push({code:'duplicate_identity',rowId:s.id});
  const appSource=!!str(s.sourceOrderId)||dispatches.some(x=>(x.id===s.id||x.saleId===s.id)&&x.sourceType==='customer_store_order');
  const dispatchAvailable=(options.dispatchComplete!==false)&&!warnings.some(w=>w.code==='invalid_dispatch'&&w.rowId===s.id);const row=invoice(s,d,review?'link_review':appSource?'unmatched_app_sale':'pos',review,dispatchAvailable);if(row.paymentReviewRequired)warnings.push({code:'payment_review',rowId:s.id});rows.push(row);
 }
 rows.sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
 return {rows,warnings};
}
