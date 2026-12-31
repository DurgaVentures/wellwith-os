/** Shared browser/server quantity-offer policy. All prices are integer paise.
 * Promotions never raise personal prices or go below Product Master's minimum.
 * No offer exists until an authorized manager explicitly creates and activates one. */
export type QuantityTier={minQuantity:number;unitPricePaise:number};
export type QuantityOffer={productId:string;active:boolean;tiers:QuantityTier[];startsAt:string;endsAt:string;version:number};
export type QuantityPromotion={baseUnitPricePaise:number;unitPricePaise:number;minQuantity:number;version:number};
const safePaise=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=100000000;
export const toPaise=(rupees:unknown)=>typeof rupees==='number'&&Number.isFinite(rupees)&&rupees>0?Math.round(rupees*100):0;
export function validTiers(value:unknown):QuantityTier[]|null{
 if(!Array.isArray(value)||value.length<1||value.length>6)return null;
 const tiers:QuantityTier[]=[];
 for(const entry of value){
  if(!entry||!Number.isSafeInteger(entry.minQuantity)||entry.minQuantity<2||entry.minQuantity>50||!safePaise(entry.unitPricePaise))return null;
  const prev=tiers.at(-1);
  if(prev&&(entry.minQuantity<=prev.minQuantity||entry.unitPricePaise>=prev.unitPricePaise))return null;
  tiers.push({minQuantity:entry.minQuantity,unitPricePaise:entry.unitPricePaise});
 }
 return tiers;
}
export function validDate(value:unknown):value is string{
 return typeof value==='string'&&(value===''||(/^20\d\d-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value));
}
export function parseOffer(value:unknown):QuantityOffer|null{
 if(!value||typeof value!=='object')return null;
 const x=value as Record<string,unknown>,tiers=validTiers(x.tiers);
 if(typeof x.productId!=='string'||!x.productId||x.productId.includes('/')||x.productId.length>128||typeof x.active!=='boolean'||!tiers||
 !validDate(x.startsAt)||!validDate(x.endsAt)||(x.startsAt&&x.endsAt&&x.startsAt>x.endsAt)||typeof x.version!=='number'||!Number.isSafeInteger(x.version)||x.version<1)return null;
 return {productId:x.productId,active:x.active,tiers,startsAt:x.startsAt,endsAt:x.endsAt,version:x.version};
}
export function indiaOfferDate(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 return ['year','month','day'].map(t=>parts.find(p=>p.type===t)?.value??'').join('-');
}
export function activeOffer(value:unknown,today:string,floorPaise:number):QuantityOffer|null{
 const offer=parseOffer(value);
 if(!offer?.active||!safePaise(floorPaise)||(offer.startsAt&&today<offer.startsAt)||(offer.endsAt&&today>offer.endsAt)||offer.tiers.some(t=>t.unitPricePaise<floorPaise))return null;
 return offer;
}
export function quantityPrice(basePaise:number,floorPaise:number,qty:number,offer:QuantityOffer|null):{unitPricePaise:number;promotion:QuantityPromotion|null}{
 const base=Math.max(basePaise,floorPaise);
 if(!safePaise(base)||!Number.isSafeInteger(qty)||qty<1||qty>50||!offer||!safePaise(floorPaise))return {unitPricePaise:base,promotion:null};
 const tier=offer.tiers.filter(t=>t.minQuantity<=qty).at(-1);
 if(!tier||tier.unitPricePaise<floorPaise||tier.unitPricePaise>=base)return {unitPricePaise:base,promotion:null};
 return {unitPricePaise:tier.unitPricePaise,promotion:{baseUnitPricePaise:base,unitPricePaise:tier.unitPricePaise,minQuantity:tier.minQuantity,version:offer.version}};
}
/** Read immutable discount evidence from a server-origin online order/invoice only. */
export function validPromotion(item:Record<string,unknown>):QuantityPromotion|null{
 const p=item.quantityPromotion as QuantityPromotion|undefined;
 if(item.pricingBasis!=='quantity_offer'||!p||!safePaise(p.baseUnitPricePaise)||!safePaise(p.unitPricePaise)||p.unitPricePaise>=p.baseUnitPricePaise||p.unitPricePaise!==toPaise(item.unitPrice)||!Number.isInteger(p.minQuantity)||p.minQuantity<2||p.minQuantity>50||!Number.isInteger(item.quantity)||Number(item.quantity)<p.minQuantity||Number(item.quantity)>50||!Number.isSafeInteger(p.version)||p.version<1)return null;
 return {baseUnitPricePaise:p.baseUnitPricePaise,unitPricePaise:p.unitPricePaise,minQuantity:p.minQuantity,version:p.version};
}
export function repeatPurchaseUnitPrice(item:Record<string,unknown>,trustedOnline:boolean):number{
 const promo=trustedOnline?validPromotion(item):null;
 if(promo)return promo.baseUnitPricePaise/100;
 if(trustedOnline&&['quantity_offer','new_year_2027'].includes(String(item.pricingBasis)))return 0;
 const raw=Number(item.unitPrice??0);
 return String(item.saleUnit??'pack')==='piece'?raw*Math.max(1,Number(item.piecesPerPack??1)):raw;
}
