import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';
import {HttpsError,onCall,type CallableRequest} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','inventory_manager']);
export const MAX_PURCHASE_RECEIPT_LINES=60;
const warehouses:Record<string,string>={store:'Store Warehouse',online:'Online Warehouse',exhibition:'Exhibition Warehouse'};
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const quantity=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER;
const roundQty=(n:number)=>Math.round(n*1e8)/1e8;
function date(v:unknown):v is string{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===v}
function today(){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day}
function batchIdentity(productId:string,batchNo:string){const v=productId.trim()+'|'+batchNo.trim().toLowerCase();let h1=0x811c9dc5,h2=0x9e3779b9;for(let i=0;i<v.length;i++){const c=v.charCodeAt(i);h1=Math.imul(h1^c,0x01000193);h2=Math.imul(h2^c,0x85ebca6b)}return 'batch_'+(h1>>>0).toString(16).padStart(8,'0')+(h2>>>0).toString(16).padStart(8,'0')}
type InputLine={lineIndex:number;expectedProductId:string;batchNo:string;mfgDate:string;expiryDate:string;quantity:number;note:string;damagedQty?:number};
const fault=(message:string)=>new HttpsError('failed-precondition',message);
// Stock-sensitive draft. Whole GRN is atomic (unlike legacy per-line partial commits).
// Explicit approval needed for this intentional behavior change and release.
export async function postPurchaseGoodsReceipt(request:CallableRequest<any>, combined?:{tx:Transaction;invoiceId:string;invoice:DocumentData}){
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!['invoiceId,lines,receivedDate,requestId,warehouseId','exhibitionId,invoiceId,lines,receivedDate,requestId,warehouseId'].includes(Object.keys(d).sort().join(','))||(Object.hasOwn(d,'exhibitionId')&&(d.warehouseId!=='exhibition'||!idOk(d.exhibitionId)))||!idOk(d.invoiceId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Object.hasOwn(warehouses,d.warehouseId)||!date(d.receivedDate)||!Array.isArray(d.lines)||d.lines.length<1||d.lines.length>MAX_PURCHASE_RECEIPT_LINES)throw new HttpsError('invalid-argument','Check invoice, warehouse, receipt date and 1–60 lines.');
 const lines:InputLine[]=d.lines.map((v:any)=>{
  if(!v||typeof v!=='object'||Array.isArray(v)||!['batchNo,expectedProductId,expiryDate,lineIndex,mfgDate,note,quantity','batchNo,damagedQty,expectedProductId,expiryDate,lineIndex,mfgDate,note,quantity'].includes(Object.keys(v).sort().join(','))||!whole(v.lineIndex)||!idOk(v.expectedProductId)||typeof v.batchNo!=='string'||!v.batchNo.trim()||v.batchNo.trim().length>100||!whole(v.quantity)||v.quantity<1||(Object.hasOwn(v,'damagedQty')&&(!whole(v.damagedQty)||v.damagedQty>v.quantity))||typeof v.note!=='string'||v.note.trim().length>1000||(v.mfgDate!==''&&!date(v.mfgDate))||(v.expiryDate!==''&&!date(v.expiryDate))||(v.mfgDate&&v.expiryDate&&v.expiryDate<v.mfgDate))throw new HttpsError('invalid-argument','Check manufacturer batch, dates and whole receipt quantity.');
  return {lineIndex:v.lineIndex,expectedProductId:v.expectedProductId,batchNo:v.batchNo.trim(),mfgDate:v.mfgDate,expiryDate:v.expiryDate,quantity:v.quantity,note:v.note.trim(),...(v.damagedQty?{damagedQty:v.damagedQty}:{})};
 });
 if(new Set(lines.map(l=>l.lineIndex)).size!==lines.length||new Set(lines.map(l=>batchIdentity(l.expectedProductId,l.batchNo))).size!==lines.length)throw new HttpsError('invalid-argument','Do not repeat an invoice line or product batch in one receipt.');
 const warehouseId:string=d.warehouseId,warehouseName=warehouses[warehouseId],receivedDate:string=d.receivedDate,todayDate=today(),receiptId=hash(uid+':'+d.requestId.toLowerCase()),receiptNo='GRN-'+receivedDate.replace(/-/g,'')+'-'+receiptId.slice(0,6).toUpperCase();
 const eventId:string=d.exhibitionId??'';
 const fingerprint=hash(JSON.stringify({invoiceId:d.invoiceId,warehouseId,receivedDate,lines,...(eventId?{exhibitionId:eventId}:{})}));
 const invoiceRef=db.collection('purchaseInvoices').doc(d.invoiceId),requestRef=db.collection('purchaseGoodsReceiptRequests').doc(receiptId);
 const groupReceipts=db.collection('purchaseGoodsReceipts'),moves=db.collection('inventoryMovements'),batches=db.collection('inventoryBatches'),pos=db.collection('posStockBatches'),progress=db.collection('purchaseReceiptProgress'),poProgress=db.collection('purchaseOrderLineProgress'),poGoods=db.collection('purchaseOrderGoodsReceiptProgress');
 const run=async(tx:Transaction)=>{
  const [profile,invoiceSnap,prior,warehouseSettings]=await Promise.all([tx.get(profileRef),tx.get(invoiceRef),tx.get(requestRef),tx.get(db.doc('businessSettings/warehouseLocations'))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership required.');
  if(prior.exists){
   const r=prior.data()!;
   if(r.createdBy!==uid||r.fingerprint!==fingerprint)throw new HttpsError('already-exists','Receipt request already used with different details.');
   return {recorded:true,receiptNo:r.receiptNo,lines:r.lines,replayed:true,...(eventId?{exhibitionId:eventId}:{})};
  }
  const warehouseMaster=warehouseSettings.data();
  if(warehouseSettings.exists){const loc=warehouseMaster?.locations?.[warehouseId];if(!loc||loc.id!==warehouseId||loc.status!=='active')throw fault('Destination warehouse is inactive or needs review. No stock posted.');}
  let openingStockEpochId='';
  if(warehouseMaster?.channelIsolation!==undefined){
   const gate=warehouseMaster.channelIsolation;
   if(!gate||typeof gate!=='object'||Array.isArray(gate)||gate.version!==1||gate.status!=='active'||gate.openingStockId!==hash(JSON.stringify(['all']))||warehouseMaster?.locations?.[warehouseId]?.type!==warehouseId)throw fault('Warehouse opening-stock routing is incomplete. Inventory review required; no invoice or stock posted.');
   const opening=(await tx.get(db.doc('openingStockBalances/'+gate.openingStockId))).data();
   if(!opening||opening.recorded!==true||opening.warehouse!=='all'||opening.openingId!==gate.openingStockId)throw fault('Verified opening-stock cutover record missing. No invoice or stock posted.');
   openingStockEpochId=gate.openingStockId;
  }
  let eventName='Shared Exhibition Warehouse';
  if(eventId){
   if(!openingStockEpochId)throw fault('Enable canonical warehouse stock before receiving direct exhibition stock.');
   const event=(await tx.get(db.doc('exhibitionEvents/'+eventId))).data();
   if(!event||event.stockScopeVersion!==1||!['active','draft','planned','upcoming'].includes(event.status)||event.closedAt!==undefined||typeof event.eventName!=='string'||!event.eventName.trim())throw fault('The selected exhibition is closed or not configured for separate stock. No stock was posted.');
   eventName=event.eventName;
  }
  const extra=warehouseId==='exhibition'?{exhibitionId:eventId,exhibitionName:eventName}:{};
  if(receivedDate>todayDate)throw new HttpsError('invalid-argument','Receipt date cannot be in the future.');
  if(combined&&(invoiceSnap.exists||combined.invoiceId!==d.invoiceId))throw fault('Combined purchase already exists or does not match the receipt.');
  const invoice=combined?.invoice??invoiceSnap.data();if(!invoice||String(invoice.status??'active')!=='active'||!Array.isArray(invoice.items))throw fault('Only active purchase invoices can receive goods.');
  if(!(typeof invoice.supplierId==='string'&&invoice.supplierId&&typeof invoice.purchaseNo==='string'&&invoice.purchaseNo))throw fault('Purchase invoice metadata incomplete.');
  const duplicateReceipt=await tx.get(groupReceipts.where('receiptNo','==',receiptNo).limit(1));if(!duplicateReceipt.empty)throw new HttpsError('already-exists','Receipt number collision; no stock posted.');
  const plan:any[]=[];
  for(const input of lines){
   const line=invoice.items[input.lineIndex];
   if(!line||line.productId!==input.expectedProductId||!whole(line.quantity)||line.quantity<1)throw fault('Purchase invoice line changed or is invalid.');
   const poId=String(line.purchaseOrderId??invoice.purchaseOrderId??'');
   if(poId&&(!idOk(poId)||String(invoice.purchaseOrderId??'')!==poId||line.purchaseOrderId&&String(line.purchaseOrderId)!==poId))throw fault('Purchase order link changed.');
   const poLineIndex=Number.isInteger(Number(line.purchaseOrderLineIndex))?Number(line.purchaseOrderLineIndex):input.lineIndex;
   if(!whole(poLineIndex))throw fault('Purchase order line index invalid.');
   const productRef=db.collection('products').doc(input.expectedProductId),progressRef=progress.doc(d.invoiceId+'_'+input.lineIndex),poProgressRef=poId?poProgress.doc(poId+'_'+poLineIndex):null,poGoodsRef=poId?poGoods.doc(poId+'_'+poLineIndex):null;
   // Each post-cutover receipt line is an immutable purchase-cost lot.
   // Same printed manufacturer batch can be received again, with its own verified invoice
   // and cost, without reviving a historical/closed batch or mixing return provenance.
   const batchId=openingStockEpochId?'purchase_lot_'+hash(JSON.stringify([openingStockEpochId,warehouseId,d.invoiceId,receiptId,input.lineIndex,input.expectedProductId,input.batchNo.toLowerCase(),...(eventId?[eventId]:[])])):batchIdentity(input.expectedProductId,input.batchNo),batchRef=batches.doc(batchId),posRef=pos.doc(batchId);
   const [productSnap,progressSnap,batchSnap,posSnap]=await Promise.all([tx.get(productRef),tx.get(progressRef),tx.get(batchRef),tx.get(posRef)]);
   const deliveredSnap=poProgressRef?await tx.get(poProgressRef):null,poGoodsSnap=poGoodsRef?await tx.get(poGoodsRef):null;
   const product=productSnap.data(),oldProgress=progressSnap.data(),batch=batchSnap.data(),posBatch=posSnap.data();
   if(!product||String(product.status??'active')!=='active')throw fault('A receipt product is no longer active.');
   if(batchSnap.exists!==posSnap.exists)throw fault('Inventory/POS batch pair is inconsistent; no stock posted.');
   if(openingStockEpochId&&batchSnap.exists)throw fault('Purchase lot identity already exists without its receipt confirmation. Inventory review required; do not post again.');
   if(product.expiryTracking===true&&!input.expiryDate)throw fault('Expiry date required.');
   if(input.expiryDate&&(input.expiryDate<todayDate||input.expiryDate<receivedDate))throw fault('Expired stock cannot be received.');
   if(input.mfgDate&&input.mfgDate>receivedDate)throw fault('Manufacturing date cannot be after receipt date.');
   const received=oldProgress?.receivedQty??0,ordered=line.quantity;
   if(!whole(received)||received>ordered||input.quantity>ordered-received)throw fault('Receipt exceeds pending invoice quantity.');
   if(oldProgress&&(oldProgress.purchaseInvoiceId!==d.invoiceId||oldProgress.productId!==input.expectedProductId||oldProgress.lineIndex!==input.lineIndex||oldProgress.orderedQty!==ordered))throw fault('Invoice receipt progress does not match the line.');
   let poAlready=0;
   if(poId){const po=(await tx.get(db.collection('purchaseOrders').doc(poId))).data();const poLine=Array.isArray(po?.items)?po.items[poLineIndex]:null;
    if(!po||!poLine||poLine.productId!==input.expectedProductId)throw fault('Linked purchase order line is missing or mismatched.');
    const delivered=deliveredSnap?.data(),pg=poGoodsSnap?.data();
    if(!delivered||delivered.purchaseOrderId!==poId||delivered.lineIndex!==poLineIndex||!whole(delivered.receivedQty)||delivered.receivedQty>ordered)throw fault('Supplier delivery progress is missing or invalid.');
    if(pg&&(pg.purchaseOrderId!==poId||pg.lineIndex!==poLineIndex||pg.productId!==input.expectedProductId||pg.purchaseInvoiceId!==d.invoiceId))throw fault('PO goods progress does not match the product.');
    poAlready=pg?.receivedQty??received;if(!whole(poAlready)||poAlready>delivered.receivedQty||input.quantity>delivered.receivedQty-poAlready)throw fault('Receipt exceeds delivered but unposted PO quantity.');
   }
   const normalizedBatchNo=input.batchNo.toLowerCase(),qty=input.quantity-(input.damagedQty??0);
   let remaining=qty,totalReceived=qty;
   if(batch&&posBatch){
    if(qty>0&&(Object.hasOwn(batch,'openingStockClosedId')||Object.hasOwn(posBatch,'openingStockClosedId')))throw fault('This manufacturer batch was closed during opening-stock cutover. Contact Inventory to receive into a reviewed current batch; no invoice or stock was posted.');
    if(batch.productId!==input.expectedProductId||posBatch.productId!==input.expectedProductId||String(batch.normalizedBatchNo??String(batch.batchNo??'').toLowerCase())!==normalizedBatchNo||String(posBatch.normalizedBatchNo??String(posBatch.batchNo??'').toLowerCase())!==normalizedBatchNo)throw fault('Existing batch identity mismatch.');
    if(batch.warehouseId!==warehouseId||posBatch.warehouseId!==warehouseId||(batch.exhibitionId??'')!==eventId||(posBatch.exhibitionId??'')!==eventId)throw fault('Receive into the existing batch warehouse or transfer separately.');
    const expiry=String(batch.expiryDate??''),posExpiry=String(posBatch.expiryDate??''),mfg=String(batch.mfgDate??'');
    if(expiry!==posExpiry||(expiry&&(!date(expiry)||expiry<todayDate))||(product.expiryTracking===true&&!expiry)||(expiry&&input.expiryDate&&expiry!==input.expiryDate)||(mfg&&input.mfgDate&&mfg!==input.mfgDate))throw fault('Existing batch expiry/manufacturing metadata conflicts.');
    if(!quantity(batch.remainingQty)||!quantity(posBatch.remainingQty)||roundQty(batch.remainingQty)!==roundQty(posBatch.remainingQty)||!quantity(batch.quantityReceived??batch.remainingQty)||(batch.quantityReceived??batch.remainingQty)<batch.remainingQty)throw fault('Inventory/POS quantities are inconsistent.');
    remaining=roundQty(batch.remainingQty+qty);totalReceived=(batch.quantityReceived??batch.remainingQty)+qty;if(!quantity(remaining)||!quantity(totalReceived))throw fault('Receipt quantity is outside supported range.');
   }
   const unitCost=Number(line.unitCost??product.purchaseCost??0);
   if(!Number.isFinite(unitCost)||unitCost<0)throw fault('Purchase invoice line cost invalid.');
   const productName=String(product.name??line.productName??''),sku=String(product.sku??line.sku??''),unit=String(product.unit??line.unit??'pcs');
   const rId=hash(receiptId+':'+input.lineIndex+':receipt'),mId=hash(receiptId+':'+input.lineIndex+':movement');
   plan.push({input,poId,poLineIndex,batchId,batchRef,posRef,progressRef,poGoodsRef,oldProgress,oldPoGoods:poGoodsSnap?.data(),poAlready,received,ordered,remaining,totalReceived,batchExists:batchSnap.exists,productName,sku,unit,unitCost,normalizedBatchNo,receiptRef:groupReceipts.doc(rId),movementRef:moves.doc(mId)});
  }
  if(new Set(plan.filter(p=>p.poId).map(p=>p.poId+'_'+p.poLineIndex)).size!==plan.filter(p=>p.poId).length)throw fault('Multiple invoice lines reference the same PO line. Review mapping before receipt.');
  const results:any[]=[],stamp=FieldValue.serverTimestamp(),supplierId=String(invoice.supplierId),supplierName=String(invoice.supplierName??''),purchaseNo=String(invoice.purchaseNo),supplierInvoiceNo=String(invoice.supplierInvoiceNo??'');
  for(const p of plan){
   const i=p.input,qty=i.quantity,damagedQty=i.damagedQty??0,saleableQty=qty-damagedQty,productId=i.expectedProductId,receiptRef=p.receiptRef,movementRef=p.movementRef;
   const common={productId,productName:p.productName,sku:p.sku,batchNo:i.batchNo,warehouseId,warehouseType:warehouseId,warehouseName,...extra,...(openingStockEpochId?{openingStockEpochId,stockLotKind:'post_opening_purchase_receipt'}:{})};
   if(saleableQty>0){if(p.batchExists){tx.update(p.batchRef,{quantityReceived:p.totalReceived,remainingQty:p.remaining,status:'active',lastMovementId:movementRef.id,updatedAt:stamp,updatedBy:uid});tx.update(p.posRef,{remainingQty:p.remaining,status:'active',lastMovementId:movementRef.id,updatedAt:stamp});}
   else{tx.create(p.batchRef,{...common,normalizedBatchNo:p.normalizedBatchNo,mfgDate:i.mfgDate,expiryDate:i.expiryDate,receivedDate,supplier:supplierName,supplierId,referenceNo:supplierInvoiceNo,quantityReceived:saleableQty,remainingQty:saleableQty,unitCost:p.unitCost,status:'active',purchaseInvoiceId:d.invoiceId,purchaseNo,supplierInvoiceNo,goodsReceiptId:receiptRef.id,receiptNo,initialMovementId:movementRef.id,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
    tx.create(p.posRef,{...common,normalizedBatchNo:p.normalizedBatchNo,expiryDate:i.expiryDate,receivedDate,remainingQty:saleableQty,status:'active',lastMovementId:movementRef.id,createdAt:stamp,updatedAt:stamp});}
   tx.create(movementRef,{...common,type:'purchase_inward',batchId:p.batchId,quantity:saleableQty,unitCost:p.unitCost,supplier:supplierName,supplierId,referenceNo:supplierInvoiceNo,purchaseInvoiceId:d.invoiceId,purchaseNo,goodsReceiptId:receiptRef.id,receiptNo,sourceType:'goods_receipt',sourceId:receiptRef.id,sourceDocumentNo:receiptNo,movementDate:receivedDate,note:'Goods received against '+(supplierInvoiceNo||purchaseNo),createdAt:stamp,createdBy:uid});}
   tx.create(receiptRef,{...common,receiptNo,purchaseOrderId:p.poId,purchaseOrderLineIndex:p.poLineIndex,purchaseInvoiceId:d.invoiceId,purchaseNo,supplierInvoiceNo,supplierId,supplierName,progressId:p.progressRef.id,lineIndex:i.lineIndex,batchId:saleableQty>0?p.batchId:'',mfgDate:i.mfgDate,expiryDate:i.expiryDate,receivedDate,quantity:qty,saleableQty,damagedQty,damageStatus:damagedQty>0?'pending_supplier_resolution':'none',unit:p.unit,unitCost:p.unitCost,note:i.note,createdAt:stamp,createdBy:uid});
   const progressUpdate={receivedQty:p.received+qty,lastReceiptId:receiptRef.id,lastReceiptQty:qty,lastReceiptDate:receivedDate,updatedAt:stamp,updatedBy:uid};
   if(p.oldProgress)tx.update(p.progressRef,progressUpdate);else tx.create(p.progressRef,{purchaseInvoiceId:d.invoiceId,purchaseNo,supplierId,supplierName,lineIndex:i.lineIndex,productId,orderedQty:p.ordered,...progressUpdate,createdAt:stamp,createdBy:uid});
   if(p.poGoodsRef){const poUpdate={receivedQty:p.poAlready+qty,lastReceiptId:receiptRef.id,lastReceiptQty:qty,updatedAt:stamp,updatedBy:uid};if(p.oldPoGoods)tx.update(p.poGoodsRef,poUpdate);else tx.create(p.poGoodsRef,{purchaseOrderId:p.poId,lineIndex:p.poLineIndex,poNo:purchaseNo,purchaseInvoiceId:d.invoiceId,productId,...poUpdate,createdAt:stamp,createdBy:uid});}
   results.push({lineIndex:i.lineIndex,qty,saleableQty,damagedQty,productName:p.productName,receiptId:receiptRef.id,movementId:saleableQty>0?movementRef.id:'',batchId:saleableQty>0?p.batchId:''});
  }
  tx.create(requestRef,{receiptNo,fingerprint,invoiceId:d.invoiceId,warehouseId,...(eventId?{exhibitionId:eventId}:{}),lines:results,createdBy:uid,createdAt:stamp});
  return {recorded:true,receiptNo,lines:results,replayed:false,...(eventId?{exhibitionId:eventId}:{})};
 };
 return combined?run(combined.tx):db.runTransaction(run);
}
export const recordPurchaseGoodsReceipt=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},request=>postPurchaseGoodsReceipt(request));
