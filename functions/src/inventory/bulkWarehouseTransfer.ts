import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {canonicalWarehousePair,channelWarehouse} from './channelWarehouse.js';

const roles=new Set(['super_admin','owner','manager','inventory_manager']);
type Warehouse='store'|'exhibition'|'online';
const warehouses=new Set<Warehouse>(['store','exhibition','online']);
const names:Record<Warehouse,string>={store:'Store Warehouse',exhibition:'Exhibition Warehouse',online:'Online Orders Warehouse'};
const maxLines=40; // 7 writes per lot + one receipt = at most 281 writes; no per-line commits.
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const day=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
const dateOk=(s:unknown)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const scaled=(value:unknown)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<0)return null;const n=Math.round(value*1e8);return Number.isSafeInteger(n)&&Math.abs(n/1e8-value)<=1e-9?n:null;};
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m,{notApplied:true});};
const version=(s:any)=>s.updateTime?[s.updateTime.seconds,s.updateTime.nanoseconds]:null;
type Line={sourceBatchId:string;quantity:number}|{sourceBatchId:string;moveEntireRemaining:true};
const isEntire=(line:Line):line is Extract<Line,{moveEntireRemaining:true}>=>('moveEntireRemaining' in line);
// Up to 0.0001 physical pieces of historic floating-point residue only. This is
// for display/validation; the stored stock quantity itself is never rounded.
const physicalEstimate=(qty:number,divisor:unknown):number|null=>{if(!Number.isSafeInteger(divisor)||Number(divisor)<2||Number(divisor)>1000000)return null;const exact=qty*Number(divisor),estimate=Math.round(exact);return Number.isSafeInteger(estimate)&&estimate>0&&Math.abs(exact-estimate)<=0.0001?estimate:null;};

/** Bulk transfer is a single bounded Firestore transaction; existing single transfer remains unchanged. */
export async function bulkWarehouseTransfer(uid:string,d:any){
 const preview=d?.action==='warehouse_bulk_transfer_preview';
 const expected=preview?'action,destination,lines,movementDate,note,source':'action,destination,lines,movementDate,note,requestId,reviewDigest,source';
 const scoped=!!d&&typeof d==='object'&&('sourceEventId' in d||'destinationEventId' in d);
 const expectedKeys=(expected.split(',').concat(scoped?['sourceEventId','destinationEventId']:[])).sort().join(',');
 const sourceEvent=scoped?d.sourceEventId:'',destinationEvent=scoped?d.destinationEventId:'';
 const validEventScope=(!scoped||(typeof sourceEvent==='string'&&typeof destinationEvent==='string'&&(!sourceEvent||idOk(sourceEvent))&&(!destinationEvent||idOk(destinationEvent))&&(!sourceEvent||d.source==='exhibition')&&(!destinationEvent||d.destination==='exhibition')&&(!!sourceEvent||!!destinationEvent)&&!(sourceEvent&&d.destination==='exhibition'&&!destinationEvent)));
 if(!d||typeof d!=='object'||Array.isArray(d)||!['warehouse_bulk_transfer_preview','warehouse_bulk_transfer'].includes(d.action)||Object.keys(d).sort().join(',')!==expectedKeys||!validEventScope||
  !warehouses.has(d.source)||!warehouses.has(d.destination)||(d.source===d.destination&&(!scoped||sourceEvent===destinationEvent))||!dateOk(d.movementDate)||typeof d.note!=='string'||d.note.trim().length>500||
  !Array.isArray(d.lines)||d.lines.length<1||d.lines.length>maxLines||(!preview&&(typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||typeof d.reviewDigest!=='string'||!/^[a-f0-9]{64}$/.test(d.reviewDigest))))
  throw new HttpsError('invalid-argument','Select two different warehouses, 1–40 batches, and valid transfer details.',{notApplied:true});
 const lines:Line[]=d.lines.map((line:any)=>{
  if(!line||typeof line!=='object'||Array.isArray(line)||!idOk(line.sourceBatchId))throw new HttpsError('invalid-argument','Select a valid batch.',{notApplied:true});
  const keys=Object.keys(line).sort().join(',');
  if(keys==='moveEntireRemaining,sourceBatchId'&&line.moveEntireRemaining===true)return {sourceBatchId:line.sourceBatchId,moveEntireRemaining:true};
  if(keys!=='quantity,sourceBatchId'||!Number.isSafeInteger(line.quantity)||line.quantity<=0||line.quantity>1000000)
   throw new HttpsError('invalid-argument','Enter a positive whole-unit quantity or select Move entire remaining batch.',{notApplied:true});
  return {sourceBatchId:line.sourceBatchId,quantity:line.quantity};
 });
 if(new Set(lines.map(x=>x.sourceBatchId)).size!==lines.length)throw new HttpsError('invalid-argument','Select each source batch only once.',{notApplied:true});
 const from=d.source as Warehouse,to=d.destination as Warehouse,note=d.note.trim(),movementDate=d.movementDate as string;
 const db=getFirestore(),actor=db.doc('users/'+uid),master=db.doc('businessSettings/warehouseLocations');
 const receiptId=preview?null:hash([uid,d.requestId.toLowerCase()]),receipt=receiptId?db.doc('warehouseBulkTransferRequests/'+receiptId):null;
 const fingerprint=hash([from,to,movementDate,note,lines,preview?null:d.reviewDigest,...(scoped?[sourceEvent,destinationEvent]:[])]);
 return db.runTransaction(async tx=>{
  const [profile,config,prior]=await Promise.all([tx.get(actor),tx.get(master),receipt?tx.get(receipt):Promise.resolve(null)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Active inventory management access required.');
  // Replays remain valid after date, batch balance or warehouse state changes.
  if(prior?.exists){
   const p=prior.data()!;
   if(p.uid!==uid||p.fingerprint!==fingerprint)throw new HttpsError('already-exists','This bulk transfer request ID has already been used with different details.');
   if(!Array.isArray(p.results)||p.results.length!==lines.length)throw new HttpsError('failed-precondition','Bulk transfer receipt requires audit review.');
   return {completed:true,replayed:true,requestId:d.requestId,results:p.results,quantity:p.quantity};
  }
  if(movementDate!==day())return fail('Bulk transfers use today’s India date. Refresh before previewing the current stock.');
  const cfg=config.data();try{if(channelWarehouse(cfg,from)!==from||channelWarehouse(cfg,to)!==to)return fail('Active canonical warehouse isolation must be configured before bulk transfer.');}catch(e){if(e instanceof HttpsError)return fail(e.message);throw e;}
  for(const w of [from,to]){const loc=cfg?.locations?.[w];if(loc!==undefined&&(loc?.id!==w||loc?.type!==w||loc?.status!=='active'))return fail('Warehouse '+names[w]+' is inactive or inconsistent.');}
  const eventRefs=[...new Set([sourceEvent,destinationEvent].filter(Boolean))].map(id=>db.doc('exhibitionEvents/'+id));
  const eventSnaps=await Promise.all(eventRefs.map(ref=>tx.get(ref)));
  const eventFor=(id:string)=>eventSnaps.find(x=>x.id===id)?.data();
  const fromEvent=sourceEvent?eventFor(sourceEvent):undefined,toEvent=destinationEvent?eventFor(destinationEvent):undefined;
  if(sourceEvent&&(!fromEvent||!['active','draft','planned','upcoming','closing'].includes(fromEvent.status)||fromEvent.closedAt!==undefined))return fail('Source exhibition is closed or unavailable.');
  if(destinationEvent&&(!toEvent||!['active','draft','planned','upcoming'].includes(toEvent.status)||toEvent.closedAt!==undefined||toEvent.stockScopeVersion!==1))return fail('Destination exhibition is not open for event stock. Assign its staff before transferring.');
  const sources=await Promise.all(lines.map(line=>tx.get(db.doc('inventoryBatches/'+line.sourceBatchId))));
  const mirrors=await Promise.all(lines.map(line=>tx.get(db.doc('posStockBatches/'+line.sourceBatchId))));
  const entireProductIds=[...new Set(lines.flatMap((line,i)=>isEntire(line)&&idOk(sources[i].data()?.productId)?[sources[i].data()!.productId as string]:[]))];
  const entireProductSnaps=await Promise.all(entireProductIds.map(id=>tx.get(db.doc('products/'+id))));
  const rows=lines.map((line,i)=>{
   const lot=sources[i].data(),pos=mirrors[i].data(),label=lot?.productName||line.sourceBatchId;
   if(!lot||!pos||!canonicalWarehousePair(lot,pos,from)||String(lot.exhibitionId??'')!==sourceEvent||String(pos.exhibitionId??'')!==sourceEvent||lot.openingStockClosed===true||pos.openingStockClosed===true)
    return fail(label+': invalid, closed, allocated or mismatched source batch. Review inventory.');
   if(String(lot.batchNo??'')!==String(pos.batchNo??'')||String(lot.receivedDate??'')!==String(pos.receivedDate??'')||!idOk(lot.productId)||scaled(lot.remainingQty)===null||scaled(pos.remainingQty)!==scaled(lot.remainingQty))
    return fail(label+': source and POS stock do not match.');
   if(typeof lot.unitCost!=='number'||!Number.isFinite(lot.unitCost)||lot.unitCost<0)return fail(label+': invalid recorded batch cost.');
   if(lot.expiryDate!==''&&(!dateOk(lot.expiryDate)||lot.expiryDate<movementDate))return fail(label+': expired or invalid expiry date.');
   if(lot.receivedDate!==''&&(!dateOk(lot.receivedDate)||lot.receivedDate>movementDate))return fail(label+': invalid receipt date.');
   const identity={sourceBatchId:line.sourceBatchId,productId:lot.productId,productName:String(lot.productName??''),batchNo:String(lot.batchNo??''),expiryDate:String(lot.expiryDate??''),available:lot.remainingQty};
   if(isEntire(line)){
    const qty=lot.remainingQty as number,product=entireProductSnaps.find(x=>x.id===lot.productId)?.data();
    if(Number.isInteger(qty)||qty>1000000||!product||product.status!=='active'||typeof product.piecePrice!=='number'||!Number.isFinite(product.piecePrice)||product.piecePrice<=0||typeof product.sku!=='string'||!product.sku||lot.sku!==product.sku||pos.sku!==lot.sku||String(lot.lastMovementId??'')!==String(pos.lastMovementId??''))return fail(label+': only a matching active fractional lot with an active Product Master may be moved in full.');
    const estimatedPieces=physicalEstimate(qty,product.piecesPerPack);
    if(estimatedPieces===null)return fail(label+': remaining pack balance is not consistent with whole physical pieces. Review the batch before transferring.');
    return {...identity,quantity:qty,after:0,moveEntireRemaining:true as const,piecesPerPack:product.piecesPerPack as number,estimatedPieces};
   }
   if(line.quantity>lot.remainingQty)return fail(label+': available stock changed. Refresh and review all lines.');
   const after=(scaled(lot.remainingQty)!-line.quantity*1e8)/1e8;
   return {...identity,quantity:line.quantity,after};
  });
  if(movementDate!==day())return fail('India business date changed during review. No batch transferred. Refresh inventory.');
  const quantity=rows.reduce((sum,row)=>sum+row.quantity,0);
  const reviewDigest=hash([uid,from,to,movementDate,note,rows,version(config),sources.map(version),mirrors.map(version),...(scoped?[sourceEvent,destinationEvent,eventSnaps.map(version)]:[]),...(entireProductSnaps.length?[entireProductSnaps.map(version)]:[])]);
  if(preview)return {ready:true,reviewDigest,rows,quantity,source:from,destination:to,movementDate,...(scoped?{sourceEventId:sourceEvent,destinationEventId:destinationEvent}:{})};
  if(reviewDigest!==d.reviewDigest)return fail('Warehouse stock changed since review. No batch transferred. Refresh and preview the complete transfer again.');
  const stamp=FieldValue.serverTimestamp(),results=rows.map((row,i)=>{
   const lot=sources[i].data()!;
   const transferId=hash([receiptId,i,'transfer']),destinationBatchId=hash([receiptId,i,'destination']),outId=hash([receiptId,i,'out']),inId=hash([receiptId,i,'in']);
   const transferRef=db.doc('warehouseTransfers/'+transferId),destRef=db.doc('inventoryBatches/'+destinationBatchId);
   const sourceName=String(lot.warehouseName||names[from]),destName=destinationEvent?'Exhibition: '+String(toEvent?.eventName??destinationEvent):names[to],sku=String(lot.sku??''),batchNo=String(lot.batchNo??''),productName=row.productName;
   const base={productId:row.productId,productName,sku,batchNo,quantity:row.quantity,movementDate,referenceNo:transferId,sourceType:'warehouse_transfer',sourceId:transferId,sourceDocumentNo:transferId,warehouseFrom:sourceName,warehouseTo:destName,createdBy:uid,createdAt:stamp,note:note||'Warehouse stock transfer'};
   const dest={productId:row.productId,productName,sku,batchNo,mfgDate:String(lot.mfgDate??''),expiryDate:row.expiryDate,receivedDate:String(lot.receivedDate??''),supplier:String(lot.supplier??''),supplierId:String(lot.supplierId??''),referenceNo:String(lot.referenceNo??''),quantityReceived:row.quantity,remainingQty:row.quantity,unitCost:lot.unitCost,status:'active',initialMovementId:inId,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid,warehouseId:to,warehouseType:to,warehouseName:destName,exhibitionId:destinationEvent,exhibitionName:destinationEvent?String(toEvent?.eventName??''):to==='exhibition'?'Shared Exhibition Warehouse':'',sourceBatchId:row.sourceBatchId,sourceTransferId:transferId};
   tx.create(transferRef,{sourceBatchId:row.sourceBatchId,destinationBatchId,productId:row.productId,productName,sku,batchNo,quantity:row.quantity,fromWarehouse:from,toWarehouse:to,fromWarehouseName:sourceName,toWarehouseName:destName,movementDate,note,status:'completed',createdAt:stamp,createdBy:uid,sourceMovementId:outId,destinationMovementId:inId,bulkTransferId:receiptId,...('moveEntireRemaining' in row?{moveEntireRemaining:true,estimatedPieces:row.estimatedPieces,piecesPerPack:row.piecesPerPack}:{}),...(scoped?{sourceEventId:sourceEvent,destinationEventId:destinationEvent}:{})});
   tx.create(db.doc('inventoryMovements/'+outId),{...base,type:'warehouse_transfer_out',batchId:row.sourceBatchId,relatedBatchId:destinationBatchId,...(scoped?{exhibitionId:sourceEvent,warehouseId:from,warehouseType:from}:{})});
   tx.create(db.doc('inventoryMovements/'+inId),{...base,type:'warehouse_transfer_in',batchId:destinationBatchId,relatedBatchId:row.sourceBatchId,...(scoped?{exhibitionId:destinationEvent,warehouseId:to,warehouseType:to}:{})});
   tx.update(sources[i].ref,{remainingQty:row.after,status:row.after===0?'depleted':'active',lastMovementId:outId,updatedAt:stamp,updatedBy:uid});
   tx.update(mirrors[i].ref,{remainingQty:row.after,status:row.after===0?'depleted':'active',lastMovementId:outId,updatedAt:stamp});
   tx.create(destRef,dest);
   tx.create(db.doc('posStockBatches/'+destinationBatchId),{productId:row.productId,productName,sku,batchNo,expiryDate:row.expiryDate,receivedDate:dest.receivedDate,remainingQty:row.quantity,status:'active',lastMovementId:inId,warehouseId:to,warehouseType:to,warehouseName:destName,exhibitionId:destinationEvent,exhibitionName:dest.exhibitionName,createdAt:stamp,updatedAt:stamp});
   return {transferId,sourceBatchId:row.sourceBatchId,destinationBatchId,quantity:row.quantity,...('moveEntireRemaining' in row?{moveEntireRemaining:true,estimatedPieces:row.estimatedPieces,piecesPerPack:row.piecesPerPack}:{})};
  });
  tx.create(receipt!,{uid,fingerprint,requestId:d.requestId,source:from,destination:to,movementDate,note,reviewDigest,results,quantity,createdAt:stamp,...(scoped?{sourceEventId:sourceEvent,destinationEventId:destinationEvent}:{})});
  return {completed:true,replayed:false,requestId:d.requestId,results,quantity};
 });
}
