import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['inventory_manager','manager','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const conditions=new Set(['sealed_intact','opened_intact','damaged','missing_items']);
// RTO physical stock reconciliation only. Explicit stock/finance approval before release.
export const recordRtoStockReceipt=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='condition,dispatchId,disposition,quantity,receivedDate,remarks,requestId,sourceMovementId'||!idOk(d.dispatchId)||!idOk(d.sourceMovementId)||!whole(d.quantity)||d.quantity<=0||!date(d.receivedDate)||!conditions.has(d.condition)||!['saleable','quarantine'].includes(d.disposition)||typeof d.remarks!=='string'||d.remarks.trim().length>1000||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Check RTO allocation, quantity, receipt date and disposition.');
 const id=hash(uid+':'+d.requestId.toLowerCase()),remarks=d.remarks.trim(),digest=hash(JSON.stringify({dispatchId:d.dispatchId,sourceMovementId:d.sourceMovementId,quantity:d.quantity,condition:d.condition,disposition:d.disposition,receivedDate:d.receivedDate,remarks}));
 const dispatchRef=db.collection('dispatchOrders').doc(d.dispatchId),sourceRef=db.collection('inventoryMovements').doc(d.sourceMovementId),progressRef=db.collection('rtoStockReceiptProgress').doc(d.sourceMovementId),salesProgressRef=db.collection('salesReturnProgress').doc(d.sourceMovementId),receiptRef=db.collection('rtoStockReceipts').doc('rto-'+id),movementRef=db.collection('inventoryMovements').doc('rto-movement-'+id),requestRef=db.collection('rtoStockReceiptRequests').doc(id);
 return db.runTransaction(async tx=>{
  const [profile,prior,dispatchSnap,sourceSnap,progressSnap,salesProgress,oldReceipts,otherReturns]=await Promise.all([tx.get(profileRef),tx.get(requestRef),tx.get(dispatchRef),tx.get(sourceRef),tx.get(progressRef),tx.get(salesProgressRef),tx.get(db.collection('rtoStockReceipts').where('sourceMovementId','==',d.sourceMovementId).limit(1001)),tx.get(db.collection('salesReturns').where('sourceMovementId','==',d.sourceMovementId).limit(1001))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','RTO receipt request already used.');return {saved:true,receiptId:p.receiptId,disposition:p.disposition,quantity:p.quantity,replayed:true};}
  const dispatch=dispatchSnap.data(),source=sourceSnap.data(),progress=progressSnap.data(),returned=salesProgress.data();
  if(!dispatch||dispatch.status!=='returned'||!['received','inspected','closed'].includes(dispatch.rtoStatus)||dispatch.rtoReceivedCondition!==d.condition||!idOk(dispatch.saleId)||typeof dispatch.invoiceNo!=='string'||!dispatch.invoiceNo.trim()||!source||source.type!=='sales_out'||source.sourceId!==dispatch.saleId||source.referenceNo!==dispatch.invoiceNo||!idOk(source.batchId)||!idOk(source.productId)||!whole(source.quantity)||source.quantity<=0)throw new HttpsError('failed-precondition','RTO inspection or original sale allocation changed. Refresh and review.');
  const quantity=d.quantity;
  if(d.disposition==='saleable'&&(dispatch.rtoStockDisposition!=='restock_after_check'||!['sealed_intact','opened_intact'].includes(d.condition)))throw new HttpsError('failed-precondition','Dispatch quality check does not authorize saleable stock.');
  const batchRef=db.collection('inventoryBatches').doc(source.batchId),posRef=db.collection('posStockBatches').doc(source.batchId),saleRef=db.collection('sales').doc(dispatch.saleId);
  const [batchSnap,posSnap,saleSnap,saleMatches,existingReceipt,existingMovement]=await Promise.all([tx.get(batchRef),tx.get(posRef),tx.get(saleRef),tx.get(db.collection('sales').where('invoiceNo','==',dispatch.invoiceNo).limit(2)),tx.get(receiptRef),tx.get(movementRef)]);
  const batch=batchSnap.data(),pos=posSnap.data(),sale=saleSnap.data();
  if(!sale||sale.channel!=='online'||sale.status!=='completed'||sale.invoiceNo!==dispatch.invoiceNo||saleMatches.size!==1||saleMatches.docs[0].id!==dispatch.saleId)throw new HttpsError('failed-precondition','RTO sale identity cannot be verified.');
  if(existingReceipt.exists||existingMovement.exists)throw new HttpsError('already-exists','RTO receipt or movement already exists.');
  if(!batch||!pos||batch.productId!==source.productId||pos.productId!==source.productId||String(batch.batchNo??'')!==String(pos.batchNo??'')||String(batch.warehouseId??'')!==String(pos.warehouseId??'')||String(batch.warehouseType??'')!==String(pos.warehouseType??'')||String(batch.expiryDate??'')!==String(pos.expiryDate??'')||!whole(batch.remainingQty)||pos.remainingQty!==batch.remainingQty||String(pos.status??'')!==String(batch.status??''))throw new HttpsError('failed-precondition','Original inventory/POS batch projection is inconsistent.');
  if(d.disposition==='saleable'&&(!['active','depleted'].includes(batch.status)||(batch.expiryDate&&(!date(batch.expiryDate)||batch.expiryDate<today()||batch.expiryDate<d.receivedDate))))throw new HttpsError('failed-precondition','Expired or otherwise unavailable stock cannot enter saleable inventory.');
  if(progress&&(progress.sourceMovementId!==d.sourceMovementId||progress.saleId!==dispatch.saleId||progress.sourceQuantity!==source.quantity||progress.batchId!==source.batchId||progress.productId!==source.productId||!whole(progress.receivedQty)))throw new HttpsError('failed-precondition','Existing RTO progress is inconsistent.');
  if(returned&&(returned.originalMovementId!==d.sourceMovementId||returned.saleId!==dispatch.saleId||returned.sourceQuantity!==source.quantity||returned.batchId!==source.batchId||returned.productId!==source.productId||!whole(returned.returnedQty)))throw new HttpsError('failed-precondition','Existing sales-return progress is inconsistent.');
  if(oldReceipts.size>1000||otherReturns.size>1000)throw new HttpsError('resource-exhausted','Return history exceeds bounded reconciliation. Review before recording more stock.');
  const priorRto=oldReceipts.docs.reduce((n,x)=>{const v=x.data();if(v.saleId!==dispatch.saleId||v.batchId!==source.batchId||v.productId!==source.productId||!whole(v.quantity)||v.quantity<=0)throw new HttpsError('failed-precondition','Legacy RTO receipts require review.');return n+v.quantity;},0);
  const priorReturns=otherReturns.docs.reduce((n,x)=>{const v=x.data();if(v.saleId!==dispatch.saleId||v.batchId!==source.batchId||v.productId!==source.productId||!whole(v.quantity)||v.quantity<=0)throw new HttpsError('failed-precondition','Legacy sales returns require review.');return n+v.quantity;},0);
  const already=progress?.receivedQty??0,returnQty=Math.max(returned?.returnedQty??0,priorReturns);
  if(!whole(priorRto)||!whole(priorReturns)||already!==priorRto||(returned&&returned.returnedQty!==priorReturns)||already+returnQty+quantity>source.quantity)throw new HttpsError('failed-precondition','Return quantity overlaps earlier RTO or sales-return records, or progress requires reconciliation.');
  const next=batch.remainingQty+(d.disposition==='saleable'?quantity:0);if(!whole(next))throw new HttpsError('failed-precondition','Stock quantity outside supported range.');
  const stamp=FieldValue.serverTimestamp(),saleable=d.disposition==='saleable',common={batchId:source.batchId,batchNo:String(batch.batchNo??''),productId:source.productId,productName:String(source.productName??''),sku:String(source.sku??''),quantity,createdAt:stamp,createdBy:uid};
  tx.create(movementRef,{...common,type:saleable?'customer_return_in':'customer_return_quarantine',availableStockEffect:saleable,referenceNo:dispatch.invoiceNo,sourceType:'rto_stock_receipt',sourceId:receiptRef.id,sourceDocumentNo:dispatch.invoiceNo,originalInvoiceNo:dispatch.invoiceNo,rtoReceiptId:receiptRef.id,sourceMovementId:d.sourceMovementId,movementDate:d.receivedDate,note:'RTO reconciliation · '+d.disposition+(remarks?' · '+remarks:'')});
  tx.create(receiptRef,{...common,saleId:dispatch.saleId,invoiceNo:dispatch.invoiceNo,dispatchId:d.dispatchId,sourceMovementId:d.sourceMovementId,receivedDate:d.receivedDate,condition:d.condition,disposition:d.disposition,stockEffect:saleable?'increased':'quarantine',inventoryMovementId:movementRef.id,remarks});
  if(progress)tx.update(progressRef,{receivedQty:already+quantity,lastReceiptId:receiptRef.id,lastReceiptQty:quantity,updatedAt:stamp,updatedBy:uid});
  else tx.create(progressRef,{saleId:dispatch.saleId,invoiceNo:dispatch.invoiceNo,sourceMovementId:d.sourceMovementId,sourceQuantity:source.quantity,batchId:source.batchId,productId:source.productId,receivedQty:quantity,lastReceiptId:receiptRef.id,lastReceiptQty:quantity,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  if(saleable){tx.update(batchRef,{remainingQty:next,status:'active',lastRtoReceiptId:receiptRef.id,lastMovementId:movementRef.id,updatedAt:stamp,updatedBy:uid});tx.update(posRef,{remainingQty:next,status:'active',lastMovementId:movementRef.id,updatedAt:stamp});}
  tx.create(requestRef,{uid,digest,receiptId:receiptRef.id,quantity,disposition:d.disposition,createdAt:stamp});
  return {saved:true,receiptId:receiptRef.id,quantity,disposition:d.disposition,replayed:false};
 });
 });
