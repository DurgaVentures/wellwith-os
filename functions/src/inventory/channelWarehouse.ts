import {HttpsError} from 'firebase-functions/v2/https';
export const quantityOfferCode='amla_bhringraj_seabuckthorn_hair_oil_652';
type Warehouse='store'|'exhibition'|'online';
const warehouses=new Set(['store','exhibition','online']);
const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message);};
// No activation writer here. A missing field preserves the existing routing exactly.
export function channelWarehouse(master:any,channel:string,offerCode?:unknown):Warehouse|null{
 const gate=master?.channelIsolation;
 if(gate===undefined)return null;
 if(!gate||typeof gate!=='object'||Array.isArray(gate)||gate.version!==1||gate.status!=='active')return fail('Warehouse isolation configuration requires review.');
 let target:unknown=channel;
 if(channel==='b2b')target=gate.b2bWarehouse;
 if(channel==='online'&&offerCode===quantityOfferCode)target=gate.quantityOfferWarehouse;
 if(typeof target!=='string'||!warehouses.has(target))return fail('Warehouse policy is not yet configured for this sale.');
 const loc=master?.locations?.[target];
 if(loc?.id!==target||loc?.type!==target||loc?.status!=='active')return fail('Required warehouse is inactive or needs review.');
 return target as Warehouse;
}
export function canonicalWarehousePair(inventory:any,pos:any,target:Warehouse):boolean{
 return !!inventory&&!!pos&&!Object.hasOwn(inventory,'openingStockClosedId')&&!Object.hasOwn(pos,'openingStockClosedId')&&inventory.warehouseId===target&&inventory.warehouseType===target&&pos.warehouseId===target&&pos.warehouseType===target&&inventory.productId===pos.productId&&inventory.status==='active'&&pos.status==='active'&&inventory.expiryDate===pos.expiryDate&&Number.isFinite(inventory.remainingQty)&&inventory.remainingQty>0&&inventory.remainingQty===pos.remainingQty&&(target==='exhibition'||!inventory.exhibitionId&&!pos.exhibitionId);
}
