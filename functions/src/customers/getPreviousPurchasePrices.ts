import {getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {mergePreviousPrices} from '../customerStore/previousPurchasePricing.js';
import {repeatPurchaseUnitPrice} from '../customerStore/quantityPricing.js';
const roles=new Set(['owner','super_admin','manager','cashier','accounts','marketing','inventory_manager','dispatch','hr','telecaller']);
const norm=(v:unknown)=>{let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return m;};
export const getPreviousPurchasePrices=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data,db=getFirestore(),actor=await db.doc('users/'+uid).get();
 if(actor.get('status')!=='active'||!roles.has(actor.get('role')))throw new HttpsError('permission-denied','Billing staff only.');
 if(!d||Object.keys(d).sort().join(',')!=='channel,customerId'||typeof d.customerId!=='string'||!d.customerId||d.customerId.length>150||d.customerId.includes('/')||!['store','exhibition','online','b2b'].includes(d.channel))throw new HttpsError('invalid-argument','Select a customer and billing channel.');
 const customer=await db.doc('customers/'+d.customerId).get(),m=norm(customer.get('mobile'));
 if(!customer.exists||String(customer.get('status')??'active')!=='active'||! /^[6-9]\d{9}$/.test(m)||norm(customer.get('mobileNormalized')??m)!==m)return {prices:{}};
 const candidates=[m,'+91'+m,'91'+m,'0'+m],seg=d.channel==='b2b'?'b2b':'retail';
 const [history,...actual]=await Promise.all([db.collection('previousPurchases').where('customerId','==',customer.id).limit(1001).get(),db.collection('sales').where('customerId','==',customer.id).limit(101).get(),...candidates.map(v=>db.collection('sales').where('customerMobile','==',v).limit(101).get()),db.collection('customerStoreOrders').where('customerId','==',customer.id).limit(101).get()]);
 if(history.size>1000||actual.some(x=>x.size>=100))return {prices:{}};
 const productsIds=new Set<string>();for(const r of history.docs)productsIds.add(String(r.get('productId')??''));
 const sales=new Map(actual.slice(0,-1).flatMap(s=>s.docs).map(s=>[s.id,s]));
 const eligible:{lines:any[];timestamp:number;online:boolean}[]=[];
 for(const s of sales.values()){
  const v=s.data(),channel=String(v.channel??v.transactionChannel??'').toLowerCase(),payment=String(v.paymentStatus??'').toLowerCase(),total=Number(v.total??0);
  if(v.status!=='completed'||(seg==='b2b')!==(channel==='b2b')||(!['paid'].includes(payment)&&!(total>0&&Number(v.paidAmount??0)>=total))||!Array.isArray(v.items))continue;
  if(v.customerId&&v.customerId!==customer.id||!v.customerId&&norm(v.customerMobile)!==m)continue;
  eligible.push({lines:v.items,timestamp:v.createdAt?.toDate?.()?.getTime?.()??Date.parse(String(v.saleDate??'')),online:channel==='online'&&v.source==='customer_store_order'&&typeof v.sourceOrderId==='string'});
 }
 if(seg==='retail')for(const s of actual[actual.length-1].docs){const v=s.data();if(v.customerId===customer.id&&['paid_pending_stock_check','completed','delivered'].includes(String(v.status??'').toLowerCase())&&String(v.payment?.status??'').toLowerCase()==='captured'&&Array.isArray(v.items))eligible.push({lines:v.items,timestamp:v.createdAt?.toDate?.()?.getTime?.()??0,online:true});}
 for(const e of eligible)for(const line of e.lines)productsIds.add(String(line.productId??line.id??''));
 const ids=[...productsIds].filter(x=>x&&x.length<=150&&!x.includes('/'));if(ids.length>250)return {prices:{}};
 const products=ids.length?await db.getAll(...ids.map(id=>db.doc('products/'+id))):[],byId=new Map(products.map(p=>[p.id,p]));
 const latest=new Map<string,{price:number;timestamp:number}>(),actualIds=new Set<string>();
 for(const e of eligible)for(const line of e.lines){const id=String(line.productId??line.id??''),p=byId.get(id);if(!p?.exists||line.isFree===true||line.lineType==='free_item'||line.saleUnit==='piece')continue;
  if(Number(p.get('piecesPerPack')??0)>1&&line.saleUnit!=='pack'&&!e.online){latest.set(id,{price:NaN,timestamp:Infinity});continue;}
  const price=repeatPurchaseUnitPrice(line,e.online);if(!Number.isFinite(price)||price<=0)continue;
  if(!latest.has(id)||e.timestamp>latest.get(id)!.timestamp){latest.set(id,{price,timestamp:Number.isFinite(e.timestamp)?e.timestamp:0});actualIds.add(id);}
 }
 mergePreviousPrices(history,products,latest,seg);
 const prices=Object.fromEntries([...latest].flatMap(([id,v])=>{const p=byId.get(id);if(!p?.exists||p.get('status')!=='active'||!Number.isFinite(v.price)||v.price<=0)return [];
  const floor=seg==='b2b'?Math.max(0,Number(p.get('b2bPrice')??0)):Math.max(0,Number(p.get('minimumOnlinePrice')??0));
  const adjusted=Math.max(v.price,Number.isFinite(floor)?floor:0);
  return [[id,{price:adjusted,source:actualIds.has(id)?'wellwith':'vyapar',originalPrice:v.price}]];
 }));
 return {prices};
});
