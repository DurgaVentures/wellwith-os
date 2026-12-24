import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','accounts']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const reasons=new Set(['Customer changed mind','Damaged product','Quality complaint','Wrong product supplied','Expired product','Delivery damage','Other']);
function cents(v:unknown){if(typeof v!=='number'||!Number.isFinite(v)||v<0||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.00001)throw new HttpsError('failed-precondition','Original financial amount requires reconciliation.');return Math.round(v*100);}
const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message);};
// Records credit note and physical return only, not a payment/refund.
// Explicit stock, finance and security release approval; reciprocal RTO guard mandatory.
export const createSalesReturn=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Finance leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='disposition,gstRate,note,quantity,reason,requestId,returnDate,saleId,sourceMovementId,unitPrice'||!idOk(d.saleId)||!idOk(d.sourceMovementId)||!whole(d.quantity)||d.quantity<=0||!date(d.returnDate)||!reasons.has(d.reason)||!['restock','quarantine'].includes(d.disposition)||typeof d.note!=='string'||d.note.trim().length>1000||typeof d.unitPrice!=='number'||!Number.isFinite(d.unitPrice)||d.unitPrice<=0||typeof d.gstRate!=='number'||!Number.isFinite(d.gstRate)||d.gstRate<0||d.gstRate>100||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Check original sale, return quantity, price/GST preview, date and reason.');
 const quantity=d.quantity,note=d.note.trim(),id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({saleId:d.saleId,sourceMovementId:d.sourceMovementId,quantity,returnDate:d.returnDate,reason:d.reason,disposition:d.disposition,note,unitPrice:d.unitPrice,gstRate:d.gstRate}));
 const saleRef=db.collection('sales').doc(d.saleId),sourceRef=db.collection('inventoryMovements').doc(d.sourceMovementId),progressRef=db.collection('salesReturnProgress').doc(d.sourceMovementId),rtoProgressRef=db.collection('rtoStockReceiptProgress').doc(d.sourceMovementId),returns=db.collection('salesReturns'),credits=db.collection('customerCreditNotes'),returnRef=returns.doc('sales-return-'+id),creditRef=credits.doc('credit-note-'+id),movementRef=db.collection('inventoryMovements').doc('sales-return-move-'+id),requestRef=db.collection('salesReturnRequests').doc(id);
 const returnNo='SR-'+d.returnDate.replace(/-/g,'')+'-'+id.slice(0,6).toUpperCase(),creditNoteNo='CN-'+d.returnDate.replace(/-/g,'')+'-'+id.slice(6,12).toUpperCase();
 return db.runTransaction(async tx=>{
  const [profile,prior,saleSnap,sourceSnap,progressSnap,rtoProgress,saleReturns,rtoReceipts,returnMatch,creditMatch]=await Promise.all([tx.get(profileRef),tx.get(requestRef),tx.get(saleRef),tx.get(sourceRef),tx.get(progressRef),tx.get(rtoProgressRef),tx.get(returns.where('saleId','==',d.saleId).limit(1001)),tx.get(db.collection('rtoStockReceipts').where('sourceMovementId','==',d.sourceMovementId).limit(1001)),tx.get(returns.where('returnNo','==',returnNo).limit(1)),tx.get(credits.where('creditNoteNo','==',creditNoteNo).limit(1))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Finance leadership access required.');
  if(profile.data()?.role==='accounts'&&d.disposition!=='quarantine')throw new HttpsError('permission-denied','Accounts may record quarantined returns only.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Sales return request already used.');return {saved:true,returnNo:p.returnNo,creditNoteNo:p.creditNoteNo,quantity:p.quantity,disposition:p.disposition,replayed:true};}
  const sale=saleSnap.data(),source=sourceSnap.data(),progress=progressSnap.data(),rto=rtoProgress.data();
  if(!sale||String(sale.status??'').toLowerCase()!=='completed'||typeof sale.invoiceNo!=='string'||!sale.invoiceNo.trim()||!Array.isArray(sale.items)||!source||source.type!=='sales_out'||source.sourceId!==d.saleId||source.referenceNo!==sale.invoiceNo||!idOk(source.batchId)||!idOk(source.productId)||!whole(source.quantity)||source.quantity<=0||!date(sale.saleDate)||d.returnDate<sale.saleDate)fail('Original completed sale or allocation cannot be verified.');
  if(!returnMatch.empty||!creditMatch.empty)throw new HttpsError('already-exists','Return or credit note number collision.');
  const batchRef=db.collection('inventoryBatches').doc(source!.batchId),posRef=db.collection('posStockBatches').doc(source!.batchId);
  const [batchSnap,posSnap,existingReturn,existingCredit,existingMovement,salesMatch]=await Promise.all([tx.get(batchRef),tx.get(posRef),tx.get(returnRef),tx.get(creditRef),tx.get(movementRef),tx.get(db.collection('sales').where('invoiceNo','==',sale!.invoiceNo).limit(2))]);
  const b=batchSnap.data(),p=posSnap.data(),productId=source!.productId,originalQty=source!.quantity,restock=d.disposition==='restock';
  if(existingReturn.exists||existingCredit.exists||existingMovement.exists||salesMatch.size!==1||salesMatch.docs[0].id!==d.saleId)fail('Original invoice or return identifier requires reconciliation.');
  if(!b||b.productId!==productId||!whole(b.remainingQty))fail('Original stock batch is missing or inconsistent.');
  if(restock&&(!p||p.productId!==productId||String(p.batchNo??'')!==String(b!.batchNo??'')||String(p.warehouseId??'')!==String(b!.warehouseId??'')||String(p.warehouseType??'')!==String(b!.warehouseType??'')||String(p.expiryDate??'')!==String(b!.expiryDate??'')||p.remainingQty!==b!.remainingQty||p.status!==b!.status||!['active','depleted'].includes(b!.status)||(b!.expiryDate&&(!date(b!.expiryDate)||b!.expiryDate<today()||b!.expiryDate<d.returnDate))))fail('Inventory/POS projection mismatch or expired/non-saleable batch. Use quarantine after review.');
  if(saleReturns.size>1000||rtoReceipts.size>1000)throw new HttpsError('resource-exhausted','Return history exceeds bounded reconciliation. Review before issuing credit.');
  const legacyByProduct:Record<string,number>=Object.create(null),previousForSource=saleReturns.docs.filter(x=>x.data().sourceMovementId===d.sourceMovementId);
  let legacyQty=0,legacyCredits=0;
  for(const row of saleReturns.docs){const v=row.data();if(!idOk(v.productId)||!whole(v.quantity)||v.quantity<=0)fail('Legacy sales return requires reconciliation.');const amount=cents(v.totalAmount);legacyByProduct[v.productId]=(legacyByProduct[v.productId]??0)+amount;legacyCredits+=amount;}
  for(const row of previousForSource){const v=row.data();if(v.batchId!==source!.batchId||v.productId!==productId)fail('Legacy return allocation identity mismatch.');legacyQty+=v.quantity;}
  if(progress&&(progress.saleId!==d.saleId||progress.originalMovementId!==d.sourceMovementId||progress.sourceQuantity!==originalQty||progress.productId!==productId||progress.batchId!==source!.batchId||progress.returnedQty!==legacyQty))fail('Existing sales return progress is inconsistent.');
  let rtoQty=0;for(const row of rtoReceipts.docs){const v=row.data();if(v.saleId!==d.saleId||v.batchId!==source!.batchId||v.productId!==productId||!whole(v.quantity)||v.quantity<=0)fail('Legacy RTO allocation requires reconciliation.');rtoQty+=v.quantity;}
  if(rto&&(rto.saleId!==d.saleId||rto.sourceMovementId!==d.sourceMovementId||rto.sourceQuantity!==originalQty||rto.batchId!==source!.batchId||rto.productId!==productId||rto.receivedQty!==rtoQty))fail('RTO progress requires reconciliation.');
  if(!whole(legacyQty)||!whole(rtoQty)||legacyQty+rtoQty+quantity>originalQty)fail('Return would overlap earlier physical RTO/return quantities. Reconcile linked records first.');
  const matching=sale!.items.filter((l:any)=>String(l.productId??'')===productId);
  if(!matching.length)fail('Original product line is missing.');
  const line=matching[0],unitPrice=cents(line.unitPrice),gstRate=Number(line.gstRate??0);
  if(unitPrice<=0||!Number.isFinite(gstRate)||gstRate<0||gstRate>100||d.unitPrice!==line.unitPrice||d.gstRate!==gstRate)fail('Reviewed unit price or GST no longer matches the original invoice.');
  let originalProduct=0;
  for(const l of matching){
   // A single stock unit at the original price is required. Mixed-priced lines,
   // free items or pack-to-piece allocation need a separate reviewed return policy.
   if(!whole(l.quantity)||l.quantity<=0||(l.stockQuantity!==undefined&&l.stockQuantity!==l.quantity)||cents(l.unitPrice)!==unitPrice||Number(l.gstRate??0)!==gstRate||l.isFree===true)fail('Mixed-price, free or pack-converted sale requires a reviewed return allocation.');
   const lineTotal=cents(l.lineTotal??(l.quantity*l.unitPrice));if(lineTotal!==l.quantity*unitPrice)fail('Discounted or inconsistent original line requires review.');
   originalProduct+=lineTotal;
  }
  const gross=quantity*unitPrice;if(!Number.isSafeInteger(gross)||gross<=0||gross>originalProduct)fail('Return amount exceeds original product value.');
  const taxable=gstRate>0?Math.round(gross/(1+gstRate/100)):gross,tax=gross-taxable;
  const total=cents(sale!.total),priorCredit=cents(sale!.creditNoteAmount??0),paid=cents(sale!.paidAmount??(String(sale!.paymentMode??'').toLowerCase()==='credit'?0:sale!.total));
  if(priorCredit>total||!Number.isSafeInteger(legacyCredits)||legacyCredits>priorCredit||paid>total)fail('Original invoice credit balance requires reconciliation.');
  const oldDue=Math.max(0,total-priorCredit-paid),oldCustomerCredit=Math.max(0,paid-(total-priorCredit));
  if((sale!.balanceDue!==undefined&&cents(sale!.balanceDue)!==oldDue)||(sale!.netBalanceDue!==undefined&&cents(sale!.netBalanceDue)!==oldDue)||(sale!.customerCreditBalance!==undefined&&cents(sale!.customerCreditBalance)!==oldCustomerCredit))fail('Original balance due/customer credit fields are inconsistent. Reconcile first.');
  const map:Record<string,number>=Object.create(null);
  if(sale!.creditNoteByProduct!==undefined){if(!sale!.creditNoteByProduct||typeof sale!.creditNoteByProduct!=='object'||Array.isArray(sale!.creditNoteByProduct))fail('Invalid original credit map.');for(const [key,v] of Object.entries(sale!.creditNoteByProduct)){if(!idOk(key))fail('Invalid credited product key.');map[key]=cents(v)/100;}for(const [key,v] of Object.entries(legacyByProduct))if(cents(map[key]??0)<v)fail('Product credit history differs from original return records.');}
  else for(const [key,v] of Object.entries(legacyByProduct))map[key]=v/100;
  if(Object.values(map).reduce((n,v)=>n+cents(v),0)>priorCredit)fail('Per-product credits exceed the original invoice credit balance.');
  const previous=cents(map[productId]??0),newCredit=priorCredit+gross;
  if(previous+gross>originalProduct||newCredit>total)fail('Credit note would exceed original sale/product value.');
  map[productId]=(previous+gross)/100;
  const net=total-newCredit,due=Math.max(0,net-paid),customerCredit=Math.max(0,paid-net),paymentStatus=due===0?'paid':paid>0?'partial':'unpaid',stamp=FieldValue.serverTimestamp();
  const payload={creditNoteNo,returnNo,saleReturnId:returnRef.id,saleId:d.saleId,invoiceNo:sale!.invoiceNo,customerId:String(sale!.customerId??''),customerName:String(sale!.customerName??''),customerMobile:String(sale!.customerMobile??''),productId,productName:String(source!.productName??''),sku:String(source!.sku??''),hsn:String(line.hsn??''),batchId:source!.batchId,batchNo:String(b!.batchNo??''),sourceMovementId:d.sourceMovementId,quantity,unit:String(line.unit??'pcs'),unitPrice:unitPrice/100,gstRate,taxableAmount:taxable/100,taxAmount:tax/100,totalAmount:gross/100,taxType:String(sale!.customerStateCode??'29')==='29'?'intra':'inter',reason:d.reason,disposition:d.disposition,returnDate:d.returnDate,note,createdAt:stamp,createdBy:uid,creditNoteId:creditRef.id,restockStatus:restock?'restocked':'quarantined',inventoryMovementId:movementRef.id,progressId:d.sourceMovementId};
  if(restock){const next=b!.remainingQty+quantity;if(!whole(next))fail('Stock outside supported range.');tx.update(batchRef,{remainingQty:next,status:'active',lastSalesReturnId:returnRef.id,lastMovementId:movementRef.id,updatedAt:stamp,updatedBy:uid});tx.update(posRef,{remainingQty:next,status:'active',lastMovementId:movementRef.id,updatedAt:stamp});}
  if(progress)tx.update(progressRef,{returnedQty:legacyQty+quantity,lastReturnId:returnRef.id,lastReturnQty:quantity,updatedAt:stamp,updatedBy:uid});
  else tx.create(progressRef,{saleId:d.saleId,invoiceNo:sale!.invoiceNo,originalMovementId:d.sourceMovementId,sourceQuantity:originalQty,batchId:source!.batchId,productId,returnedQty:legacyQty+quantity,lastReturnId:returnRef.id,lastReturnQty:quantity,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  tx.update(saleRef,{creditNoteByProduct:Object.fromEntries(Object.entries(map)),creditNoteAmount:newCredit/100,balanceDue:due/100,netBalanceDue:due/100,customerCreditBalance:customerCredit/100,paymentStatus,lastCreditNoteId:creditRef.id,updatedAt:stamp,updatedBy:uid});
  tx.create(movementRef,{type:restock?'customer_return_in':'customer_return_quarantine',batchId:source!.batchId,batchNo:String(b!.batchNo??''),productId,productName:String(source!.productName??''),sku:String(source!.sku??''),quantity,availableStockEffect:restock,referenceNo:creditNoteNo,originalInvoiceNo:sale!.invoiceNo,saleReturnId:returnRef.id,creditNoteId:creditRef.id,sourceType:'sales_return',sourceId:returnRef.id,sourceDocumentNo:returnNo,movementDate:d.returnDate,note:'Customer return · '+d.reason+(note?' · '+note:''),createdAt:stamp,createdBy:uid});
  tx.create(creditRef,payload);tx.create(returnRef,payload);
  tx.create(requestRef,{uid,digest,returnNo,creditNoteNo,quantity,disposition:d.disposition,createdAt:stamp});
  return {saved:true,returnNo,creditNoteNo,quantity,disposition:d.disposition,replayed:false};
 });
 });
