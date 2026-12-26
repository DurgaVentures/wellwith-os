import type { DocumentSnapshot,QuerySnapshot } from 'firebase-admin/firestore';
type Price={price:number;timestamp:number};
const normalize=(v:unknown)=>String(v??'').trim().toLowerCase().replace(/\.$/,'');
function unit(v:unknown){
 const s=normalize(v);if(['btl','bottle','bottles'].includes(s))return 'bottle';
 if(['pc','pcs','piece','pieces','nos','no','number','each'].includes(s))return 'piece';
 if(['pack','packs','pkt','packet','packets'].includes(s))return 'pack';
 return s;
}
// Historical data can only fill a missing actual eligible price. It cannot override any current sale/order price.
// No guessing package sizes or choosing between different same-day prices.
export function mergePreviousPrices(history:QuerySnapshot,products:readonly DocumentSnapshot[],latest:Map<string,Price>,segment:'retail'|'b2b'='retail'){
 if(history.size>1000)return;
 const byProduct=new Map(products.map(p=>[p.id,p.data()]));
 const candidates=new Map<string,{date:string;pricePaise:number;ambiguous:boolean}>();
 for(const doc of history.docs){
  const r=doc.data(),p=byProduct.get(String(r.productId??''));
  if(!p||latest.has(String(r.productId))||r.source!=='vyapar'||r.priceEligible!==true||r.kind!=='purchase'||r.fullyPaid!==true||r.segment!==segment||(segment==='retail'?!['store','online','exhibition'].includes(r.sourceChannel):r.sourceChannel!=='b2b')||!Number.isSafeInteger(r.unitPricePaise)||r.unitPricePaise<=0||typeof r.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||r.date>'2026-12-25')continue;
  const from=unit(r.matchedUnit),target=unit(p.unit),raw=unit(r.sourceUnit);
  if(!from||!target||from!==target)continue;
  if(Number(p.piecesPerPack??0)>1&&raw!=='pack')continue;
  const key=String(r.productId),old=candidates.get(key);
  if(!old||r.date>old.date)candidates.set(key,{date:r.date,pricePaise:r.unitPricePaise,ambiguous:false});
  else if(r.date===old.date&&r.unitPricePaise!==old.pricePaise)old.ambiguous=true;
 }
 for(const [id,p] of candidates)if(!p.ambiguous)latest.set(id,{price:p.pricePaise/100,timestamp:Date.parse(p.date)});
}

export const mergePreviousRetailPrices=mergePreviousPrices;
