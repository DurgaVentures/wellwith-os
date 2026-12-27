import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {invoicePrintModel} from '../lib/whatsapp/invoicePrintModel.js';
import {company} from './whatsappInvoicePrint.fixture.mjs';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-exhibition-stock-preview',local=process.env.EX_REVIEW_LOCAL==='1';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
if(!local)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=local?initializeApp({projectId}):initializeApp({projectId},'exhibition-stock-preview'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,status='active'){
 await db.doc('users/'+uid).set({role,status});
 if(local)return uid;
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){
 if(local){const {reviewExhibitionStockCorrection}=await import('../lib/sales/reviewExhibitionStockCorrection.js');try{return {ok:true,body:{result:await reviewExhibitionStockCorrection.run({data,auth:token?{uid:token}:undefined})}};}catch(e){return {ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}}
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/reviewExhibitionStockCorrection',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
const deny=(r,code)=>{assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));};
const pass=r=>{assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;};
const fixturePaths=[];
async function put(path,v){fixturePaths.push(path);await db.doc(path).set(v);}
try{
 const owner=await token('owner','owner'),manager=await token('manager','manager'),admin=await token('admin','super_admin'),inactive=await token('inactive','super_admin','inactive'),denied=[];
 for(const role of ['cashier','accounts','hr','marketing','dispatch','telecaller','inventory_manager'])denied.push(await token(role,role));
 const fmt=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
 const day=fmt(new Date()),yesterday=fmt(new Date(Date.now()-86400000)),tomorrow=fmt(new Date(Date.now()+86400000));
 const earlier=Timestamp.fromMillis(Date.now()-3000),issued=Timestamp.fromMillis(Date.now()-2000),later=Timestamp.fromMillis(Date.now()-1000);
 const master={channelIsolation:{version:1,status:'active'},locations:{store:{id:'store',type:'store',status:'active'},exhibition:{id:'exhibition',type:'exhibition',status:'active'}}};
 const event={eventName:'Synthetic exhibit',startDate:yesterday,endDate:tomorrow,status:'active',state:'Karnataka'};
 await put('businessSettings/warehouseLocations',master);await put('exhibitionEvents/event',event);
 const y=Number(day.slice(0,4))-(Number(day.slice(5,7))<4?1:0),fy=y+'-'+String(y+1).slice(-2),counterId='exhibition_'+fy.replace('-','_'),period=day.slice(0,7),periodAuditId='a'.repeat(64);
 await put('businessSettings/invoice',{storeInvoicePrefix:'INV-',exhibitionInvoicePrefix:'EX-',onlineInvoicePrefix:'ONL-',b2bInvoicePrefix:'B2B-'});
 await put('invoiceSequences/'+counterId,{series:'exhibition',financialYear:fy,lastNumber:512});
 const gate={period,status:'open',accountingOpen:true,taxOpen:true,updatedBy:'owner',auditId:periodAuditId};
 await put('invoiceCorrectionPeriods/'+period,gate);
 await put('invoiceCorrectionPeriodHistory/'+periodAuditId,{actor:'owner',after:gate});
 const invoice='INV-'+fy+'/000526',sale={invoiceNo:invoice,invoiceSequenceId:'store_'+fy.replace('-','_'),invoiceSequenceNumber:526,channel:'store',transactionChannel:'store',status:'completed',saleDate:day,invoiceIssueDate:day,invoiceIssuedAt:issued,createdAt:issued,updatedAt:issued,total:900,paidAmount:900,paymentMode:'UPI',paymentStatus:'paid',balanceDue:0,items:[{productId:'caps',quantity:1,stockQuantity:1,lineTotal:900}],customerStateCode:'29',gstSnapshot:{version:1,calculation:'inclusive',sellerStateCode:'29',placeOfSupplyStateCode:'29',grossValue:900,taxableValue:857.14,totalTax:42.86,cgst:21.43,sgst:21.43,igst:0}};
 await put('sales/a',sale);
 const allocation={type:'sales_out',sourceType:'pos_sale',sourceId:'a',channel:'store',batchId:'s',productId:'caps',productName:'Synthetic caps',batchNo:'MFG1',quantity:1,movementDate:day,referenceNo:invoice,createdAt:issued};
 await put('inventoryMovements/original',allocation);
 const lot={productId:'caps',productName:'Synthetic caps',batchNo:'MFG1',mfgDate:yesterday,expiryDate:tomorrow,receivedDate:yesterday,quantityReceived:10,remainingQty:5,unitCost:722.86,status:'active',warehouseId:'store',warehouseType:'store',lastMovementId:'original',exhibitionId:''};
 async function pair(id,v){await put('inventoryBatches/'+id,v);await put('posStockBatches/'+id,{...v});}
 await pair('s',lot);
 const target={...lot,quantityReceived:2,remainingQty:2,warehouseId:'exhibition',warehouseType:'exhibition',sourceBatchId:'s',sourceTransferId:'transfer',lastMovementId:'in'};
 await pair('x',target);
 await pair('independent',{...target,sourceBatchId:'',sourceTransferId:'',lastMovementId:'opening'});
 await pair('empty',{...target,sourceTransferId:'transfer2',remainingQty:0,status:'depleted',lastMovementId:'after'});
 const transfer={status:'completed',sourceBatchId:'s',destinationBatchId:'x',productId:'caps',batchNo:'MFG1',quantity:2,fromWarehouse:'store',toWarehouse:'exhibition',movementDate:day,createdAt:earlier,sourceMovementId:'out',destinationMovementId:'in'};
 await put('warehouseTransfers/transfer',transfer);
 const m={sourceType:'warehouse_transfer',sourceId:'transfer',productId:'caps',quantity:2,movementDate:day,createdAt:earlier};
 await put('inventoryMovements/out',{...m,type:'warehouse_transfer_out',batchId:'s',relatedBatchId:'x'});
 await put('inventoryMovements/in',{...m,type:'warehouse_transfer_in',batchId:'x',relatedBatchId:'s'});
 const t2={...transfer,destinationBatchId:'empty',sourceMovementId:'out2',destinationMovementId:'in2',createdAt:later};
 await put('warehouseTransfers/transfer2',t2);
 await put('inventoryMovements/out2',{...m,sourceId:'transfer2',type:'warehouse_transfer_out',batchId:'s',relatedBatchId:'empty',createdAt:later});
 await put('inventoryMovements/in2',{...m,sourceId:'transfer2',type:'warehouse_transfer_in',batchId:'empty',relatedBatchId:'s',createdAt:later});
 const req={eventId:'event',invoices:[{saleId:'a',invoiceNo:invoice}]};
 deny(await call(req),'UNAUTHENTICATED');for(const token of [...denied,inactive])deny(await call(req,token),'PERMISSION_DENIED');
 for(const d of [{...req,invoices:[]},{...req,invoices:[req.invoices[0],req.invoices[0]]},{...req,action:'confirm'}])deny(await call(d,owner),'INVALID_ARGUMENT');
 const reviewed=pass(await call(req,manager));assert.equal(reviewed.readOnly,true);assert.equal(reviewed.numbering.nextCandidate,'EX-'+fy+'/000513');assert.equal(reviewed.numbering.numberReserved,false);assert.equal(reviewed.periodOpen,true);assert.equal(reviewed.allRecordsReadyForSeparateApproval,true);assert.deepEqual(reviewed.invoiceReviews[0].blockers,[]);assert.equal(reviewed.allRowsHaveUniqueTransferredCandidate,true);assert.equal(reviewed.rows.length,1);
 const row=reviewed.rows[0];assert.equal(row.invoiceNo,invoice);assert.deepEqual([row.source.before,row.source.after,row.source.unitCost],[5,6,722.86]);assert.equal(row.quantity,1);assert.equal(row.movementId,'original');
 const x=row.targets.find(t=>t.batchId==='x');assert.equal(x.eligibleTransfer,true);assert.equal(x.origin,'linked-source-transfer');assert.equal(x.combinedAfter,1);assert.equal(x.costDifference,0);
 const ind=row.targets.find(t=>t.batchId==='independent');assert.equal(ind.origin,'independent-lot');assert.equal(ind.eligibleTransfer,false);
 const empty=row.targets.find(t=>t.batchId==='empty');assert.equal(empty.eligibleTransfer,false);assert.equal(empty.origin,'invalid');assert.equal(empty.hasBalance,false);
 assert.equal(pass(await call(req,manager)).reviewDigest,reviewed.reviewDigest);
 // Additional private diagnostics, with existing authorization and blockers unchanged.
 assert.deepEqual(x.lotIssues,[]);assert.equal(x.originReason,'verified-prior-source-transfer');assert.equal(ind.originReason,'no-recorded-transfer-ancestry');assert.equal(ind.independentOpeningEvidence.state,'not-proven');
 assert.equal(reviewed.invoiceReviews[0].delivery.state,'no-original-record');
 await db.doc('posStockBatches/x').update({lastMovementId:'different'});
 const altered=pass(await call(req,admin)).rows[0].targets.find(t=>t.batchId==='x');
 assert.deepEqual(altered.lotIssues,['last-movement-mirror-mismatch']);assert.equal(altered.eligibleTransfer,false);
 await db.doc('posStockBatches/x').set(target);
 const untouched={...target,initialMovementId:'in'};delete untouched.lastMovementId;await db.doc('inventoryBatches/x').set(untouched);
 const noLast=pass(await call(req,admin)).rows[0].targets.find(t=>t.batchId==='x');assert.deepEqual(noLast.lotIssues,['inventory-last-movement-missing-initial-matches-mirror']);assert.equal(noLast.eligibleTransfer,false);await db.doc('inventoryBatches/x').set(target);
 const openingId='opening';await db.doc('businessSettings/warehouseLocations').update({'channelIsolation.openingStockId':openingId});
 await db.doc('openingStockBalances/'+openingId).set({recorded:true});
 const openingLot={...target,sourceTransferId:'',sourceBatchId:'',sourceType:'opening_stock_balance',sourceId:openingId,openingStockId:openingId,initialMovementId:'initial',lastMovementId:'initial'};
 await pair('independent',openingLot);
 await db.doc('inventoryMovements/initial').set({type:'opening_stock_inward',sourceType:'opening_stock_balance',sourceId:openingId,openingStockId:openingId,batchId:'independent',productId:'caps',batchNo:'MFG1',warehouseId:'exhibition',warehouseType:'exhibition',unitCost:722.86,quantity:2,movementDate:day,createdAt:earlier});
 const proven=pass(await call(req,admin)).rows[0].targets.find(t=>t.batchId==='independent');
 assert.equal(proven.independentOpeningEvidence.state,'verified-independent-opening-lot');assert.equal(proven.eligibleTransfer,false);assert.equal(proven.independentOpeningEvidence.reviewOnly,true);
 await db.doc('inventoryMovements/initial').update({createdAt:later});
 assert.equal(pass(await call(req,admin)).rows[0].targets.find(t=>t.batchId==='independent').independentOpeningEvidence.state,'opening-evidence-conflict');
 await db.doc('inventoryMovements/initial').delete();
 await pair('independent',{...target,sourceBatchId:'',sourceTransferId:'',lastMovementId:'opening'});
 await db.doc('businessSettings/warehouseLocations').set(master);await db.doc('openingStockBalances/'+openingId).delete();
 const attemptId='b'.repeat(64),providerMessageId='wamid.synthetic',phoneNumberId='111';
 await db.doc('whatsappInvoiceOutbox/a').set({kind:'original',state:'read',saleId:'a',invoiceNo:invoice,providerMessageId,attemptId});
 const unverified=pass(await call(req,admin));assert.equal(unverified.invoiceReviews[0].delivery.state,'provider-binding-needs-review');assert.equal(unverified.allRecordsReadyForSeparateApproval,false);
 await db.doc('whatsappInvoiceSendAttempts/'+attemptId).set({saleId:'a',attemptId,phoneNumberId});
 const providerPath='whatsappInvoiceProviderMessages/'+createHash('sha256').update(phoneNumberId+':'+providerMessageId).digest('hex');
 await db.doc(providerPath).set({attemptId});
 const verified=pass(await call(req,admin));assert.equal(verified.invoiceReviews[0].delivery.state,'read');assert.equal(verified.invoiceReviews[0].delivery.verifiedProviderBinding,true);assert.equal(verified.allRecordsReadyForSeparateApproval,false);assert.equal(verified.invoiceReviews[0].issuedPdfEvidence.state,'exact-original-pdf-evidence-needs-review');assert.equal(verified.invoiceReviews[0].issuedPdfEvidence.downloadVerified,false);
 const managerReview=pass(await call(req,manager));assert.equal(managerReview.invoiceReviews[0].issuedPdfEvidence.state,'owner-review-required');
 // Exact positive PDF metadata evidence; no provider media GET is performed.
 const sha=v=>createHash('sha256').update(v).digest('hex'),mobile='9999999999',waId='91'+mobile,customerId='proof-customer',conversationId=sha(phoneNumberId+':'+waId),messageId=sha(phoneNumberId+':'+providerMessageId),reservationPath='whatsappInvoiceOriginals/'+sha(invoice);
 const gst={...sale.gstSnapshot,taxType:'cgst_sgst'},issuedSale={...sale,customerId,customerName:'Synthetic customer',customerMobile:mobile,customerState:'Karnataka',currency:'INR',gstSnapshot:gst,items:[{...sale.items[0],productName:'Synthetic caps',sku:'CAP',unit:'pcs',unitPrice:900,gstRate:5,gstSnapshot:gst}]};
 await db.doc('sales/a').set(issuedSale);const saleVersion=(await db.doc('sales/a').get()).updateTime;
 const statusAt=Timestamp.now(),sendingAt=Timestamp.fromMillis(statusAt.toMillis()-1000);
 await db.doc('customers/'+customerId).set({status:'active',mobile,mobileNormalized:mobile});await db.doc(reservationPath).set({saleId:'a',kind:'original'});
 await db.doc('whatsappInvoiceOutbox/a').set({kind:'original',state:'read',saleId:'a',invoiceNo:invoice,providerMessageId,attemptId,customerId,needsReview:false,providerStatusAt:statusAt,providerStatusUpdatedAt:statusAt,sendingAt,saleVersion,modelDigest:sha(JSON.stringify(invoicePrintModel(issuedSale,company))),sellerSnapshot:company,pdfMediaId:'123456',pdfSha256:'c'.repeat(64),templateName:'invoice',templateLanguage:'en'});
 await db.doc('whatsappInvoiceSendAttempts/'+attemptId).set({saleId:'a',attemptId,phoneNumberId,accountId:'222',recipientHash:sha(waId),createdAt:sendingAt});
 await db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId});
 await db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).set({wamid:providerMessageId,direction:'outbound',type:'template',content:{type:'template',name:'invoice',language:'en',documentName:'original.pdf'},invoiceOutboxId:'a',status:'read',statusAt,waId,phoneNumberId,messageAt:sendingAt});
 const exactIssued=pass(await call(req,admin));assert.equal(exactIssued.invoiceReviews[0].issuedPdfEvidence.state,'original-pdf-metadata-verified');assert.match(exactIssued.invoiceReviews[0].issuedPdfEvidence.metadataProofDigest,/^[a-f0-9]{64}$/);assert.equal(exactIssued.invoiceReviews[0].issuedPdfEvidence.downloadVerified,false);assert.equal(exactIssued.allRecordsReadyForSeparateApproval,false);
 await db.doc('sales/a').set(sale);await db.doc('customers/'+customerId).delete();await db.doc(reservationPath).delete();await db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).delete();await db.doc('whatsappConversations/'+conversationId).delete();
 assert.ok(!JSON.stringify(verified.invoiceReviews[0].delivery).includes(providerMessageId));assert.ok(!JSON.stringify(verified.invoiceReviews[0].delivery).includes(phoneNumberId+':'));
 await db.doc('whatsappInvoiceOutbox/a').delete();await db.doc('whatsappInvoiceSendAttempts/'+attemptId).delete();await db.doc(providerPath).delete();
 // Actual read-only: all fixture values and update times stable across preview.
 const before=await Promise.all([...new Set(fixturePaths)].map(async p=>{const s=await db.doc(p).get();return [p,s.data(),s.updateTime.toMillis()];}));
 pass(await call(req,admin));const after=await Promise.all([...new Set(fixturePaths)].map(async p=>{const s=await db.doc(p).get();return [p,s.data(),s.updateTime.toMillis()];}));assert.deepEqual(after,before);
 // Concurrent mirror change and closed lot fail before any proposed posting.
 await db.doc('posStockBatches/s').update({remainingQty:4});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('posStockBatches/s').set(lot);
 await db.doc('inventoryBatches/s').update({openingStockClosedId:'closed'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('inventoryBatches/s').set(lot);
 await db.doc('inventoryBatches/s').update({remainingQty:10});await db.doc('posStockBatches/s').update({remainingQty:10});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('inventoryBatches/s').set(lot);await db.doc('posStockBatches/s').set(lot);
 await db.doc('warehouseTransfers/transfer').update({createdAt:later});const late=pass(await call(req,owner));assert.equal(late.allRowsHaveUniqueTransferredCandidate,false);assert.equal(late.rows[0].targets.find(t=>t.batchId==='x').origin,'invalid');
 await db.doc('warehouseTransfers/transfer').set(transfer);
 await db.doc('salesReturns/r').set({saleId:'a'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('salesReturns/r').delete();
 await db.doc('sales/a').update({stockDeficitId:'short'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('sales/a').set(sale);
 await db.doc('sales/a').update({paymentMode:'Cash'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('sales/a').set(sale);
 await db.doc('whatsappInvoiceOutbox/a').set({saleId:'a',state:'sent'});const sent=pass(await call(req,owner));assert.ok(sent.invoiceReviews[0].recordedWhatsAppEvidence);assert.equal(sent.allRecordsReadyForSeparateApproval,false);await db.doc('whatsappInvoiceOutbox/a').delete();
 await db.doc('invoiceCorrectionPeriods/'+period).update({status:'closed'});const closed=pass(await call(req,owner));assert.equal(closed.periodOpen,false);assert.equal(closed.allRecordsReadyForSeparateApproval,false);await db.doc('invoiceCorrectionPeriods/'+period).set(gate);
 await db.doc('sales/a').update({'gstSnapshot.placeOfSupplyStateCode':'33'});const tax=pass(await call(req,owner));assert.equal(tax.invoiceReviews[0].gstPreserved,false);assert.equal(tax.allRecordsReadyForSeparateApproval,false);await db.doc('sales/a').set(sale);
 await db.doc('sales/duplicateCandidate').set({invoiceNo:'EX-'+fy+'/000513'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('sales/duplicateCandidate').delete();
 await db.doc('exhibitionEvents/event').update({status:'closed'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('exhibitionEvents/event').set(event);
 for(const c of ['salesReportingCorrectionRequests','inventoryStockCorrectionRequests','customerCreditNotes'])assert.equal((await db.collection(c).get()).size,0);
 console.log('PASS granular read-only diagnostics and all original preflight regressions: exact lot reasons, independent opening proof not eligibility, verified provider read state and no identifier leak; no writes by preview');
}finally{await db.terminate();}
