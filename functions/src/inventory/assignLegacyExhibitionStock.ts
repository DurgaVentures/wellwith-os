import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type DocumentData,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {channelWarehouse} from './channelWarehouse.js';

const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const MAX_BATCHES=60; // 3 writes per existing pair + a request receipt, atomic.
const name='Exhibition Warehouse';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const invalid=(m:string):never=>{throw new HttpsError('invalid-argument',m,{notApplied:true});};
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m,{notApplied:true});};
const exact=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&!/^(?:__.*__|\.|\.\.)$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const version=(s:DocumentSnapshot)=>s.updateTime?[s.updateTime.seconds,s.updateTime.nanoseconds]:null;
const text=(v:unknown)=>typeof v==='string'?v:'';
const empty=(v:unknown)=>v===undefined||v===null||v==='';
const currentRole=(profile:DocumentData|undefined,role:string)=>profile?.status==='active'&&profile.role===role&&roles.has(role);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=Number.MAX_SAFE_INTEGER;
// The existing Audit action assigns an existing positive unassigned pair in
// place. It is NOT a receipt, transfer (deduction/new lot), stock adjustment,
// cost update, or opening-stock activation.
export async function assignLegacyExhibitionStock(uid:string,claim:unknown,d:Record<string,unknown>){
 if(typeof claim!=='string'||!roles.has(claim))throw new HttpsError('permission-denied','Refresh your authorized inventory staff session.');
 const preview=d?.action==='legacy_exhibition_assignment_preview';
 const keys=preview?['action','batchIds','movementDate']:['action','batchIds','movementDate','requestId','reviewDigest'];
 if(!exact(d,keys)||(!preview&&d.action!=='legacy_exhibition_assignment')||!Array.isArray(d.batchIds)||d.batchIds.length<1||d.batchIds.length>MAX_BATCHES||!d.batchIds.every(id)||new Set(d.batchIds).size!==d.batchIds.length||!date(d.movementDate)||(!preview&&(!uuid(d.requestId)||typeof d.reviewDigest!=='string'||!/^[a-f0-9]{64}$/.test(d.reviewDigest))))invalid('Select 1–60 distinct existing legacy batches and a valid review.');
 const batchIds=(d.batchIds as string[]).slice().sort(),movementDate=d.movementDate as string;
 const requestId=preview?null:(d.requestId as string).toLowerCase(),reviewDigest=preview?null:d.reviewDigest as string;
 const db=getFirestore(),actor=db.doc('users/'+uid),master=db.doc('businessSettings/warehouseLocations');
 const receiptId=requestId?hash([uid,requestId]):null,receipt=receiptId?db.doc('legacyExhibitionAssignmentRequests/'+receiptId):null;
 const fingerprint=hash([batchIds,movementDate,reviewDigest]);
 return db.runTransaction(async tx=>{
  const [profile,config,prior]=await Promise.all([tx.get(actor),tx.get(master),receipt?tx.get(receipt):Promise.resolve(null)]);
  if(!currentRole(profile.data(),claim))throw new HttpsError('permission-denied','Active inventory role and matching staff session are required.');
  if(prior?.exists){
   const p=prior.data()!;
   if(p.uid!==uid||p.fingerprint!==fingerprint||p.status!=='completed')throw new HttpsError('already-exists','This assignment request was used with different details.');
   return {status:'completed',requestId,reviewDigest:p.reviewDigest,results:p.results,replayed:true};
  }
  // Old UI uses UTC today's date; review across midnight rather than
  // introducing a new backdating workflow. Exact committed retries remain valid.
  if(movementDate!==new Date().toISOString().slice(0,10))return fail('Review the current assignment date before posting.');
  const cfg=config.data(),gate=channelWarehouse(cfg,'exhibition');
  const configured=cfg?.locations?.exhibition;
  if(configured!==undefined&&(configured?.id!=='exhibition'||configured?.type!=='exhibition'||configured?.status!=='active'))return fail('Shared Exhibition warehouse requires review.');
  // Pre-gate legacy records remain eligible; an activated gate must have its
  // existing canonical Exhibition location (channelWarehouse verifies it).
  const pairs=await Promise.all(batchIds.map(async batchId=>{
   const batchRef=db.doc('inventoryBatches/'+batchId),posRef=db.doc('posStockBatches/'+batchId);
   const [batch,pos]=await Promise.all([tx.get(batchRef),tx.get(posRef)]);
   return {batchId,batchRef,posRef,batch,pos};
  }));
  const rows=pairs.map(({batchId,batch,pos})=>{
   if(!batch.exists||!pos.exists||!version(batch)||!version(pos))return fail('A selected legacy batch or its paired POS record is missing. No assignment applied.');
   const a=batch.data()!,b=pos.data()!;
   if(!positive(a.remainingQty)||a.remainingQty!==b.remainingQty||!empty(a.warehouseId)||!empty(a.warehouseType)||!empty(b.warehouseId)||!empty(b.warehouseType)||!empty(a.exhibitionId)||!empty(b.exhibitionId)||Object.hasOwn(a,'openingStockClosedId')||Object.hasOwn(b,'openingStockClosedId'))return fail('A selected batch is depleted, assigned, closed or its paired stock differs. No assignment applied.');
   if(typeof a.status!=='string'||!a.status||a.status==='depleted'||a.status!==b.status||!id(a.productId)||a.productId!==b.productId||['productName','sku','batchNo','expiryDate','receivedDate'].some(k=>text(a[k])!==text(b[k])||(!empty(a[k])&&typeof a[k]!=='string')||(!empty(b[k])&&typeof b[k]!=='string')))return fail('A selected batch identity, status or dates differ from the POS record. No assignment applied.');
   const cost=a.unitCost;
   if(cost!==undefined&&cost!==null&&(typeof cost!=='number'||!Number.isFinite(cost)||cost<0))return fail('Invalid recorded batch cost. Review this legacy lot without changing any stock.');
   return {batchId,productId:a.productId as string,productName:text(a.productName),sku:text(a.sku),batchNo:text(a.batchNo),expiryDate:text(a.expiryDate),receivedDate:text(a.receivedDate),remainingQty:a.remainingQty,unitCost:cost??null,status:a.status,batchVersion:version(batch),posVersion:version(pos)};
  });
  const digest=hash([movementDate,version(config),gate,rows]);
  if(preview)return {status:'preview',reviewDigest:digest,destination:'exhibition',warehouseName:name,movementDate,rows};
  if(digest!==reviewDigest)return fail('Legacy batch or shared warehouse review changed. Review again; no assignment applied.');
  const now=FieldValue.serverTimestamp();
  const results=rows.map((row,i)=>{
   const {batchRef,posRef,batch}=pairs[i],a=batch.data()!;
   const movementId='legacy_assignment_'+hash([receiptId,row.batchId]);
   const movementRef=db.doc('inventoryMovements/'+movementId);
   tx.create(movementRef,{type:'warehouse_assignment',batchId:row.batchId,productId:row.productId,productName:row.productName,sku:row.sku,batchNo:row.batchNo,quantity:0,movementDate,referenceNo:String(a.supplierInvoiceNo??a.referenceNo??a.purchaseNo??''),sourceType:'legacy_stock_allocation',sourceId:row.batchId,sourceDocumentNo:String(a.receiptNo??a.goodsReceiptId??a.purchaseNo??''),note:'Assigned existing received stock to shared Exhibition Warehouse. Remaining quantity unchanged.',warehouseFrom:'Unassigned legacy stock',warehouseTo:name,createdBy:uid,createdAt:now});
   const assignment={warehouseId:'exhibition',warehouseType:'exhibition',warehouseName:name,exhibitionId:'',exhibitionName:'Shared Exhibition Warehouse',warehouseAssignedAt:now,warehouseAssignedBy:uid,lastMovementId:movementId,updatedAt:now};
   tx.update(batchRef,{...assignment,updatedBy:uid});tx.update(posRef,assignment);
   return {batchId:row.batchId,movementId,remainingQty:row.remainingQty};
  });
  if(!receipt)return fail('Assignment request identity is missing.');
  tx.create(receipt,{uid,requestId,fingerprint,reviewDigest:digest,status:'completed',destination:'exhibition',movementDate,rows,results,createdAt:now,createdBy:uid});
  return {status:'completed',requestId,reviewDigest:digest,results,replayed:false};
 });
}
