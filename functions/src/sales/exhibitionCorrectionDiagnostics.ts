// Read-only diagnostics only. These codes never authorize a replacement,
// attribution, stock adjustment, payment or message. Existing gates stay intact.
import {createHash} from 'node:crypto';
import {Timestamp,type DocumentSnapshot,type Firestore,type Transaction} from 'firebase-admin/firestore';
const key=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const scaled=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*1e8))&&Math.abs(Math.round(v*1e8)/1e8-v)<=1e-9?Math.round(v*1e8):null;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const cost=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=10000000;
const version=(s:DocumentSnapshot)=>s.updateTime?createHash('sha256').update(JSON.stringify([s.id,s.updateTime.seconds,s.updateTime.nanoseconds])).digest('hex'):null;
export function lotIssueCodes(b:any,p:any,warehouse:string,today:string,eventId=''){
 const codes:string[]=[];
 if(!b){codes.push('inventory-lot-missing');return codes;}
 if(!p){codes.push('pos-mirror-missing');return codes;}
 const qty=scaled(b.remainingQty),cap=scaled(b.quantityReceived);
 if(!key(b.productId)||b.productId!==p.productId)codes.push('product-id-mismatch');
 if(typeof b.batchNo!=='string'||!b.batchNo||b.batchNo!==p.batchNo)codes.push('manufacturer-batch-mismatch');
 if(b.warehouseId!==warehouse||b.warehouseType!==warehouse||p.warehouseId!==warehouse||p.warehouseType!==warehouse)codes.push('warehouse-metadata-mismatch');
 if(qty===null||qty!==scaled(p.remainingQty))codes.push('quantity-mismatch-or-invalid');
 if(cap===null||qty===null||qty>cap)codes.push('quantity-capacity-invalid');
 if(b.status!==(qty===0?'depleted':'active')||p.status!==b.status)codes.push('stock-status-mismatch');
 if(b.expiryDate!==p.expiryDate)codes.push('expiry-mirror-mismatch');
 if(b.receivedDate!==p.receivedDate)codes.push('received-date-mirror-mismatch');
 if(!date(b.expiryDate)||b.expiryDate<today)codes.push('expiry-invalid-or-expired');
 if(!date(b.receivedDate)||b.receivedDate>today)codes.push('received-date-invalid-or-future');
 if(Object.hasOwn(b,'openingStockClosedId')||Object.hasOwn(p,'openingStockClosedId')||b.openingStockClosed||p.openingStockClosed)codes.push('historical-opening-stock-closed');
 if(b.locked||p.locked)codes.push('stock-locked');
 if(b.reservedQty||p.reservedQty)codes.push('stock-reserved');
 if((b.exhibitionId??'')!==eventId||(p.exhibitionId??'')!==eventId)codes.push('exhibition-event-tag-requires-review');
 if(!key(b.lastMovementId)||b.lastMovementId!==p.lastMovementId)codes.push(!key(b.lastMovementId)&&key(b.initialMovementId)&&b.initialMovementId===p.lastMovementId?'inventory-last-movement-missing-initial-matches-mirror':'last-movement-mirror-mismatch');
 if(!cost(b.unitCost))codes.push('unit-cost-invalid');
 return codes;
}
/** The evidence state records the exact current persisted job, never calls
 * Meta, never leaks a WAMID, phone, recipient hash or message content. */
export async function invoiceDeliveryEvidence(db:Firestore,tx:Transaction,saleId:string,invoiceNo:string,original:DocumentSnapshot,otherEvidence:boolean){
 if(!original.exists)return {state:otherEvidence?'other-evidence-needs-review':'no-original-record',verifiedProviderBinding:false,version:null};
 const job=original.data()!;
 if(job.kind!=='original'||job.saleId!==saleId||job.invoiceNo!==invoiceNo||!['ready_for_delivery','claimed','sending','sent','delivered','read','held','rejected','uncertain','failed'].includes(job.state))return {state:'inconsistent-original-record',verifiedProviderBinding:false,version:version(original)};
 if(!['sent','delivered','read','failed'].includes(job.state))return {state:job.state,verifiedProviderBinding:false,version:version(original)};
 if(typeof job.providerMessageId!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(job.providerMessageId)||typeof job.attemptId!=='string'||!(/^[a-f0-9]{64}$/.test(job.attemptId)))return {state:'provider-binding-needs-review',recordedState:job.state,verifiedProviderBinding:false,version:version(original)};
 const attempt=await tx.get(db.doc('whatsappInvoiceSendAttempts/'+job.attemptId)),a=attempt.data();
 if(!a||a.saleId!==saleId||(a.jobId??a.saleId)!==saleId||a.attemptId!==job.attemptId||typeof a.phoneNumberId!=='string'||!/^\d{1,40}$/.test(a.phoneNumberId))return {state:'provider-binding-needs-review',recordedState:job.state,verifiedProviderBinding:false,version:version(original)};
 const link=await tx.get(db.doc('whatsappInvoiceProviderMessages/'+createHash('sha256').update(a.phoneNumberId+':'+job.providerMessageId).digest('hex')));
 if(link.get('attemptId')!==job.attemptId)return {state:'provider-binding-needs-review',recordedState:job.state,verifiedProviderBinding:false,version:version(original)};
 return {state:job.state,verifiedProviderBinding:true,version:version(original),attemptVersion:version(attempt),providerLinkVersion:version(link)};
}
/** Separate independent opening-stock evidence, NOT transfer ancestry and
 * NOT eligibility. Exact prior movement and canonical current opening cutover
 * receipt required; physical origin must be expressly confirmed separately. */
export async function independentOpeningLotEvidence(db:Firestore,tx:Transaction,lot:DocumentSnapshot,mirror:DocumentSnapshot,currentOpeningId:unknown,sourceCost:number,saleAt:Timestamp,saleDate:string){
 const b=lot.data(),p=mirror.data();
 if(!b||!p||b.sourceTransferId||b.sourceBatchId||b.sourceType!=='opening_stock_balance'||!key(currentOpeningId)||b.openingStockId!==currentOpeningId||p.openingStockId!==currentOpeningId||b.sourceId!==currentOpeningId||!key(b.initialMovementId))return {state:'not-proven',reviewOnly:true};
 const [opening,initial]=await Promise.all([tx.get(db.doc('openingStockBalances/'+currentOpeningId)),tx.get(db.doc('inventoryMovements/'+b.initialMovementId))]),m=initial.data();
 if(opening.get('recorded')!==true||!m||m.type!=='opening_stock_inward'||m.sourceType!=='opening_stock_balance'||m.sourceId!==currentOpeningId||m.openingStockId!==currentOpeningId||m.batchId!==lot.id||m.productId!==b.productId||m.batchNo!==b.batchNo||m.warehouseId!=='exhibition'||m.warehouseType!=='exhibition'||m.unitCost!==b.unitCost||b.unitCost!==sourceCost||m.quantity!==b.quantityReceived||!date(m.movementDate)||m.movementDate>saleDate||!(m.createdAt instanceof Timestamp)||m.createdAt.toMillis()>saleAt.toMillis())return {state:'opening-evidence-conflict',reviewOnly:true};
 return {state:'verified-independent-opening-lot',reviewOnly:true,openingVersion:version(opening),initialMovementVersion:version(initial)};
}
