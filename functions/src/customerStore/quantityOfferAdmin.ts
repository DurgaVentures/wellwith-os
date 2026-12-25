import {FieldValue,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {parseOffer,validTiers,validDate,toPaise,type QuantityOffer} from './quantityPricing.js';
export const QUANTITY_CONFIG='customerStoreQuantityOfferConfig/current';
export function normalizedQuantityOffers(value:unknown):QuantityOffer[]{
 if(!Array.isArray(value))return [];
 const offers=value.map(parseOffer).filter((x):x is QuantityOffer=>!!x);
 const duplicates=new Set<string>(),seen=new Set<string>();
 for(const offer of offers){if(seen.has(offer.productId))duplicates.add(offer.productId);seen.add(offer.productId);}
 return offers.filter(o=>!duplicates.has(o.productId));
}
export async function manageQuantityOffers(db:Firestore,uid:string,request:Record<string,unknown>){
 const config=db.doc(QUANTITY_CONFIG);
 if(request.action==='quantityList'){
  const snapshot=await config.get();
  return {offers:normalizedQuantityOffers(snapshot.data()?.offers)};
 }
 if(request.action!=='quantitySave')throw new HttpsError('invalid-argument','Invalid quantity offer action.');
 const {productId,expectedVersion,active,startsAt,endsAt}=request, tiers=validTiers(request.tiers);
 if(typeof productId!=='string'||!productId||productId.length>128||productId.includes('/')||typeof active!=='boolean'||typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||!validDate(startsAt)||!validDate(endsAt)||(startsAt&&endsAt&&startsAt>endsAt)||!tiers)
 throw new HttpsError('invalid-argument','Enter valid product, ascending quantity thresholds (2–50) and decreasing unit prices.');
 const change=db.collection('customerStoreQuantityOfferHistory').doc();
 return db.runTransaction(async tx=>{
  const [snapshot,product,actor]=await Promise.all([tx.get(config),tx.get(db.doc('products/'+productId)),tx.get(db.doc('users/'+uid))]);
  if(actor.data()?.status!=='active'||!['super_admin','owner'].includes(String(actor.data()?.role??'')))throw new HttpsError('permission-denied','Active Owner or Super Admin required.');
  const raw=snapshot.data()?.offers??[],offers=normalizedQuantityOffers(raw);
  if(!Array.isArray(raw)||raw.length!==offers.length)throw new HttpsError('failed-precondition','Offer settings require management review.');
  const existing=offers.find(o=>o.productId===productId);
  if((existing?.version??0)!==expectedVersion)throw new HttpsError('aborted','Offer changed. Refresh and review it before saving.');
  if(!existing&&offers.length>=150)throw new HttpsError('resource-exhausted','Maximum 150 configured product offers.');
  const p=product.data();
  const floor=toPaise(p?.minimumOnlinePrice),regular=toPaise(p?.onlinePrice);
  if(active&&(!product.exists||p?.status!=='active'||floor<=0||regular<floor||tiers.some(t=>t.unitPricePaise<floor||t.unitPricePaise>=regular)))throw new HttpsError('failed-precondition','Active tiers must be below the regular online price and at or above the product minimum price.');
  // Deactivation remains possible if the product or its minimum price changed.
  if(!product.exists&&!existing)throw new HttpsError('not-found','Product Master record not found.');
  const updated:QuantityOffer={productId,active,tiers,startsAt,endsAt,version:expectedVersion+1};
  const next=[...offers.filter(o=>o.productId!==productId),updated];
  tx.set(config,{offers:next,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});
  tx.create(change,{productId,before:existing??null,after:updated,actor:uid,createdAt:FieldValue.serverTimestamp()});
  return {offer:updated,auditId:change.id};
 });
}
