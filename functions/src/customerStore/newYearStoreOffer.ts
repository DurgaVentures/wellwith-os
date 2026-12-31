import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
export const NEW_YEAR_STORE_OFFER='new_year_2027';
export const NEW_YEAR_START=Date.parse('2026-12-31T18:30:00Z'),NEW_YEAR_END=Date.parse('2027-01-01T18:30:00Z'),NEW_YEAR_AMOUNT=70000;
export const NEW_YEAR_CONFIG='customerStoreNewYearOffer/current';
const canonical=(x:unknown):unknown=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical((x as Record<string,unknown>)[k])])):x;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const mobile=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v.trim())?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
const rev=(s:DocumentSnapshot)=>s.updateTime?hash([s.id,s.updateTime.seconds,s.updateTime.nanoseconds]):'';
const fail=(message='New Year offer requires review.'):never=>{throw new HttpsError('failed-precondition',message);};
export const newYearWindow=(now:number)=>now>=NEW_YEAR_START&&now<NEW_YEAR_END;
export type Offer={schema:1;enabled:true;productId:string;productRevision:string;approvedBy:string;startsAtMs:number;endsAtMs:number;pricePaise:number;includeOneFreeNewYearGift:true;digest:string};
const offerDigest=(o:Omit<Offer,'digest'>)=>hash(['new-year-store-offer-v1',o]);
const money=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&Math.round(v*100)/100===v?Math.round(v*100):0;
function productOkay(p:DocumentSnapshot){const a=p.data();return a?.status==='active'&&a.sku==='pulp'&&money(a.mrp)===84900&&money(a.minimumOnlinePrice)>0&&money(a.minimumOnlinePrice)<=70000&&typeof a.name==='string'&&Number.isFinite(Number(a.gstRate??0))&&Number(a.gstRate??0)>=0&&Number(a.gstRate??0)<=100;}
function validOffer(o:Offer|undefined,p:DocumentSnapshot){if(!o||o.schema!==1||o.enabled!==true||o.startsAtMs!==NEW_YEAR_START||o.endsAtMs!==NEW_YEAR_END||o.pricePaise!==70000||o.includeOneFreeNewYearGift!==true||!id(o.approvedBy)||p.id!==o.productId||rev(p)!==o.productRevision||!productOkay(p))return false;const {digest,...rest}=o;return digest===offerDigest(rest);}
/** Same immutable product/offer verification, read-only and no customer credentials. */
export async function readCurrentNewYearOfferForBroadcast(db:Firestore,tx:Transaction,now=Date.now()){
 if(!newYearWindow(now))return null;
 const [cfg,products]=await Promise.all([tx.get(db.doc(NEW_YEAR_CONFIG)),tx.get(db.collection('products').where('sku','==','pulp').limit(2))]);
 const offer=cfg.data() as Offer|undefined;if(products.size!==1||!validOffer(offer,products.docs[0]))return null;
 return {offer:offer!,product:products.docs[0]};
}
const lockPath=(kind:string,value:string)=>'customerStoreNewYearRedemptions/'+hash([NEW_YEAR_STORE_OFFER,kind,value]);
function orderKey(customerId:string,phone:string){return 'ny27_'+hash([NEW_YEAR_STORE_OFFER,customerId,phone]).slice(0,30);}
export async function manageNewYearOffer(db:Firestore,uid:string,input:Record<string,unknown>,now=Date.now()){
 if(!id(uid))fail();
 return db.runTransaction(async tx=>{const [actor,cfg,products]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc(NEW_YEAR_CONFIG)),tx.get(db.collection('products').where('sku','==','pulp').limit(2))]);if(actor.get('status')!=='active'||!['owner','super_admin'].includes(actor.get('role')))throw new HttpsError('permission-denied','Owner only.');
 if(products.size!==1)fail('Unique active Pulp Product Master required.');
 const p=products.docs[0];
 const out={config:cfg.exists?cfg.data():null,productId:p.id,productName:String(p.get('name')??''),productRevision:rev(p),floorPaise:money(p.get('minimumOnlinePrice')),mrpPaise:money(p.get('mrp')),includeOneFreeNewYearGift:true,ready:productOkay(p),startsAtMs:NEW_YEAR_START,endsAtMs:NEW_YEAR_END,amountPaise:NEW_YEAR_AMOUNT};
 if(input.action==='newYearReview')return out;
 if(input.action!=='newYearSave'||input.confirmed!==true||now>=NEW_YEAR_END||!productOkay(p)||input.expectedProductRevision!==rev(p))fail('Review exact product; ₹700 must meet the current floor.');
 if(cfg.exists)fail('Offer already configured. Preserve immutable promotion and prior redemptions.');
 const base={schema:1 as const,enabled:true as const,productId:p.id,productRevision:rev(p),approvedBy:uid,startsAtMs:NEW_YEAR_START,endsAtMs:NEW_YEAR_END,pricePaise:NEW_YEAR_AMOUNT,includeOneFreeNewYearGift:true as const};const config={...base,digest:offerDigest(base)};tx.create(cfg.ref,config);return {...out,config};});
}
export async function readNewYearIdentity(db:Firestore,tx:Transaction,customerId:string){
 if(!id(customerId))fail();const [customer,credential]=await Promise.all([tx.get(db.doc('customers/'+customerId)),tx.get(db.doc('customerStoreCredentials/'+customerId))]);
 const phone=mobile(credential.get('mobile'));if(!customer.exists||customer.get('status')==='inactive'||credential.get('enabled')!==true||credential.get('mustChangePin')===true||! /^[6-9]\d{9}$/.test(phone)||mobile(customer.get('mobileNormalized')??customer.get('mobile'))!==phone||customer.get('mobile')&&mobile(customer.get('mobile'))!==phone)return null;
 const variants=[phone,'91'+phone,'+91'+phone,'0'+phone],queries=await Promise.all([tx.get(db.collection('customerStoreCredentials').where('mobile','==',phone).limit(2)),...['mobile','mobileNormalized','alternateMobile'].map(k=>tx.get(db.collection('customers').where(k,'in',variants).limit(3)))]);
 if(queries[0].size!==1||queries[0].docs[0].id!==customerId||queries.slice(1).some(q=>q.size>=3||q.docs.some(d=>d.id!==customerId)))return null;return {phone,customer};
}
export async function readNewYearOffer(db:Firestore,tx:Transaction,customerId:string,now=Date.now()){
 if(!newYearWindow(now))return null;const cfg=await tx.get(db.doc(NEW_YEAR_CONFIG)),o=cfg.data() as Offer|undefined;if(!o||!id(o.productId))return null;
 const [p,identity]=await Promise.all([tx.get(db.doc('products/'+o.productId)),readNewYearIdentity(db,tx,customerId)]);if(!identity||!validOffer(o,p))return null;
 const [phoneLock,customerLock]=await Promise.all([tx.get(db.doc(lockPath('phone',identity.phone))),tx.get(db.doc(lockPath('customer',customerId)))]);
 return {offer:o,product:p,identity,phoneLock,customerLock};
}
export async function newYearOfferSummary(db:Firestore,customerId:string,now=Date.now()){return db.runTransaction(async tx=>{const x=await readNewYearOffer(db,tx,customerId,now);if(!x)return null;const orderId=x.phoneLock.get('orderId'),same=x.phoneLock.exists&&x.customerLock.exists&&id(orderId)&&orderId===x.customerLock.get('orderId')&&x.phoneLock.get('state')==='reserved'&&x.customerLock.get('state')==='reserved';const order=same?await tx.get(db.doc('customerStoreOrders/'+orderId)):null;return {offerId:NEW_YEAR_STORE_OFFER,productId:x.product.id,productName:x.product.get('name'),includeOneFreeNewYearGift:true,amountPaise:NEW_YEAR_AMOUNT,endsAtMs:NEW_YEAR_END,available:!x.phoneLock.exists&&!x.customerLock.exists,reserved:!!order&&order.get('customerId')===customerId&&order.get('payment.status')==='created'&&order.get('status')==='payment_pending',reviewRequired:same&&(!order||order.get('payment.status')!=='created')};},{readOnly:true});}
// Existing trusted online repeat-price reader excludes an unrecognized quantity_offer
// snapshot. This one-time promotion carries its own exact immutable offer proof
// instead of fabricating a normal quantity-tier record. Staff acceptance checks it.
function item(p:DocumentSnapshot){return {productId:p.id,sku:String(p.get('sku')),name:String(p.get('name')),hsn:String(p.get('hsn')??p.get('hsnCode')??''),gstRate:Number(p.get('gstRate')??0),quantity:1,unitPrice:700,lineTotal:700,pricingBasis:'quantity_offer',offerKind:'new_year_2027',isFree:false,lineType:'sale'};}
export async function reserveNewYearOrder(db:Firestore,customerId:string,request:{items:unknown;expectedAmountPaise:unknown;addressLine:string;city:string;state:string;pincode:string;deliveryName:string},now=Date.now()){
 return db.runTransaction(async tx=>{const x=await readNewYearOffer(db,tx,customerId,now);if(!x)fail('New Year offer is unavailable or expired.');const {offer,identity,product,phoneLock,customerLock}=x!;
 if(!Array.isArray(request.items)||request.items.length!==1||request.items[0]?.productId!==product.id||request.items[0]?.quantity!==1||request.expectedAmountPaise!==70000)fail('Choose exactly one New Year offer bottle.');
 const orderId=orderKey(customerId,identity.phone),ref=db.doc('customerStoreOrders/'+orderId),prior=await tx.get(ref),items=[item(product)],address=[request.addressLine,request.city,request.state,request.pincode].join(', ');
 const binding={schema:1,offerId:NEW_YEAR_STORE_OFFER,offerDigest:offer.digest,customerId,orderId,phoneHash:hash(identity.phone),phoneLockId:phoneLock.id,customerLockId:customerLock.id,productId:product.id,includeOneFreeNewYearGift:true,expiresAtMs:NEW_YEAR_END,amountPaise:70000,itemsDigest:hash(items),addressDigest:hash([request.deliveryName,address])};const proof={...binding,digest:hash(binding)};
 if(phoneLock.exists||customerLock.exists||prior.exists){if(!phoneLock.exists||!customerLock.exists||!prior.exists||phoneLock.get('digest')!==proof.digest||customerLock.get('digest')!==proof.digest||prior.get('newYearOffer.digest')!==proof.digest||prior.get('payment.status')!=='created'||typeof prior.get('payment.orderId')!=='string'||prior.get('status')!=='payment_pending')fail('Existing New Year order or payment needs review. Do not pay again.');return {orderId,existingGatewayOrderId:String(prior.get('payment.orderId')),proof,customerName:request.deliveryName,customerMobile:identity.phone};}
 const lock={schema:1,orderId,customerId,digest:proof.digest,state:'reserved',createdAt:FieldValue.serverTimestamp()};tx.create(phoneLock.ref,lock);tx.create(customerLock.ref,lock);tx.create(ref,{customerId,customerName:String(identity.customer.get('name')??''),customerMobile:identity.phone,deliveryName:request.deliveryName,deliveryAddress:address,deliveryAddressLine:request.addressLine,deliveryCity:request.city,deliveryState:request.state,deliveryPincode:request.pincode,items,subtotal:700,deliveryCharge:0,total:700,currency:'INR',status:'payment_pending',newYearOffer:proof,includeOneFreeNewYearGift:true,packingNote:'Include one free New Year gift in the box.',staffNote:'Include one free New Year gift in the box.',payment:{provider:'razorpay',status:'create_reserved'},createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});return {orderId,existingGatewayOrderId:null,proof,customerName:request.deliveryName,customerMobile:identity.phone};});
}
export async function settleNewYearGateway(db:Firestore,orderId:string,digest:string,gateway:Record<string,any>){if(typeof gateway.id!=='string'||!/^order_[A-Za-z0-9]+$/.test(gateway.id)||gateway.amount!==70000||gateway.currency!=='INR'||gateway.receipt!==orderId)fail('Gateway order requires review.');await db.runTransaction(async tx=>{const ref=db.doc('customerStoreOrders/'+orderId),s=await tx.get(ref);if(s.get('newYearOffer.digest')!==digest||s.get('payment.status')!=='create_reserved')fail();tx.update(ref,{payment:{provider:'razorpay',status:'created',orderId:gateway.id},updatedAt:FieldValue.serverTimestamp()});});}
export async function verifyNewYearCapture(db:Firestore,tx:Transaction,orderId:string,order:any,payment:any){const o=order?.newYearOffer;if(!o)return null;const {digest,...base}=o;if(o.schema!==1||o.offerId!==NEW_YEAR_STORE_OFFER||o.orderId!==orderId||o.customerId!==order.customerId||digest!==hash(base)||o.itemsDigest!==hash(order.items)||o.amountPaise!==70000||order.total!==700||o.expiresAtMs!==NEW_YEAR_END||o.includeOneFreeNewYearGift!==true||order.includeOneFreeNewYearGift!==true||order.items?.length!==1||order.items[0]?.productId!==o.productId||order.items[0]?.quantity!==1||order.items[0]?.unitPrice!==700||!Number.isSafeInteger(payment.created_at)||payment.created_at*1000>=NEW_YEAR_END||payment.created_at*1000<NEW_YEAR_START||!id(o.phoneLockId)||!id(o.customerLockId))fail('New Year payment requires review.');
 const locks=await Promise.all([tx.get(db.doc('customerStoreNewYearRedemptions/'+o.phoneLockId)),tx.get(db.doc('customerStoreNewYearRedemptions/'+o.customerLockId))]);if(locks.some(l=>l.get('digest')!==digest||l.get('orderId')!==orderId||l.get('customerId')!==order.customerId||!['reserved','captured'].includes(l.get('state'))))fail('New Year redemption proof changed.');return locks;}
export function captureNewYearLocks(tx:Transaction,locks:DocumentSnapshot[]|null,paymentId:string){for(const l of locks??[])tx.update(l.ref,{state:'captured',paymentId,capturedAt:FieldValue.serverTimestamp()});}
