import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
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
async function call(data,token,replace=false){
 if(local){const fn=replace?(await import('../lib/sales/replaceStoreInvoiceWithExhibition.js')).replaceStoreInvoiceWithExhibition:(await import('../lib/sales/reviewExhibitionStockCorrection.js')).reviewExhibitionStockCorrection;try{return {ok:true,body:{result:await fn.run({data,auth:token?{uid:token}:undefined})}};}catch(e){return {ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}}
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+(replace?'replaceStoreInvoiceWithExhibition':'reviewExhibitionStockCorrection'),{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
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
 // The canonical counter's most recent issued invoice remains retained even when cancelled.
 const priorExInvoice='EX-'+fy+'/000512';
 await put('sales/prior-ex',{invoiceNo:priorExInvoice,invoiceSequenceId:counterId,invoiceSequenceNumber:512,channel:'exhibition',status:'cancelled'});
 await put('invoiceSequences/'+counterId,{series:'exhibition',financialYear:fy,lastNumber:512,lastInvoiceNo:priorExInvoice,lastSaleId:'prior-ex'});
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
 const m={sourceType:'warehouse_transfer',sourceId:'transfer',productId:'caps',batchNo:'MFG1',quantity:2,movementDate:day,createdAt:earlier};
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
 // A named event may overlap another venue; only the requested event lot and
 // its equally scoped mirror/transfer/movements can qualify for correction.
 await put('exhibitionEvents/other-event',{...event,eventName:'Other venue',stockScopeVersion:1});
 await db.doc('exhibitionEvents/event').update({stockScopeVersion:1});
 await pair('other-stock',{...target,exhibitionId:'other-event'});
 await pair('x',{...target,exhibitionId:'event'});
 await db.doc('warehouseTransfers/transfer').update({sourceEventId:'',destinationEventId:'event'});
 await db.doc('inventoryMovements/out').update({exhibitionId:'',warehouseId:'store'});
 await db.doc('inventoryMovements/in').update({exhibitionId:'event',warehouseId:'exhibition'});
 const scopedReview=pass(await call(req,manager));assert.equal(scopedReview.allRowsHaveUniqueTransferredCandidate,true);assert.deepEqual(scopedReview.rows[0].targets.map(t=>t.batchId),['x']);assert.equal(scopedReview.rows[0].targets[0].eligibleTransfer,true);assert.equal(scopedReview.event.stockScopeVersion,1);
 await db.doc('posStockBatches/x').update({exhibitionId:'other-event'});assert.equal(pass(await call(req,manager)).rows[0].targets[0].eligibleTransfer,false);
 await db.doc('posStockBatches/x').update({exhibitionId:'event'});await db.doc('inventoryMovements/in').update({exhibitionId:'other-event'});assert.equal(pass(await call(req,manager)).rows[0].targets[0].eligibleTransfer,false);
 await db.doc('exhibitionEvents/other-event').delete();await db.doc('exhibitionEvents/event').set(event);await db.doc('inventoryBatches/other-stock').delete();await db.doc('posStockBatches/other-stock').delete();await pair('x',target);await db.doc('warehouseTransfers/transfer').set(transfer);await db.doc('inventoryMovements/out').set({...m,type:'warehouse_transfer_out',batchId:'s',relatedBatchId:'x'});await db.doc('inventoryMovements/in').set({...m,type:'warehouse_transfer_in',batchId:'x',relatedBatchId:'s'});

 // Additional private diagnostics, with existing authorization and blockers unchanged.
 assert.deepEqual(x.lotIssues,[]);assert.equal(x.originReason,'verified-prior-source-transfer');assert.equal(ind.originReason,'no-recorded-transfer-ancestry');assert.equal(ind.independentOpeningEvidence.state,'not-proven');
 assert.equal(reviewed.invoiceReviews[0].delivery.state,'no-original-record');
 await db.doc('posStockBatches/x').update({lastMovementId:'different'});
 const altered=pass(await call(req,admin)).rows[0].targets.find(t=>t.batchId==='x');
 assert.deepEqual(altered.lotIssues,['last-movement-mirror-mismatch']);assert.equal(altered.eligibleTransfer,false);
 await db.doc('posStockBatches/x').set(target);
 const untouched={...target,initialMovementId:'in'};delete untouched.lastMovementId;await db.doc('inventoryBatches/x').set(untouched);
 const reviewTarget=async()=>pass(await call(req,admin)).rows[0].targets.find(t=>t.batchId==='x');
 const noLast=await reviewTarget();assert.deepEqual(noLast.lotIssues,[]);assert.equal(noLast.initialTransferVerified,true);assert.equal(noLast.eligibleTransfer,true);assert.equal(noLast.combinedAfter,1);
 const rejectInitial=async()=>{const checked=await reviewTarget();assert.equal(checked.initialTransferVerified,false);assert.equal(checked.eligibleTransfer,false);};
 // A forged but matching initial ID cannot masquerade as the paired receipt.
 await db.doc('inventoryBatches/x').set({...untouched,initialMovementId:'fake'});await db.doc('posStockBatches/x').set({...target,lastMovementId:'fake'});await rejectInitial();
 await db.doc('inventoryBatches/x').set(untouched);await db.doc('posStockBatches/x').set(target);
 // Even a net-zero subsequent history or discrepant totals blocks this exception.
 await db.doc('inventoryMovements/later-x').set({...m,batchId:'x',type:'sales_out',createdAt:later});await rejectInitial();await db.doc('inventoryMovements/later-x').delete();
 await db.doc('inventoryBatches/x').set({...untouched,remainingQty:1});await db.doc('posStockBatches/x').set({...target,remainingQty:1});await rejectInitial();
 await db.doc('inventoryBatches/x').set({...untouched,quantityReceived:3});await db.doc('posStockBatches/x').set(target);await rejectInitial();
 await db.doc('inventoryBatches/x').set(untouched);
 await db.doc('inventoryMovements/in').update({batchNo:'WRONG'});await rejectInitial();await db.doc('inventoryMovements/in').update({batchNo:'MFG1'});
 await db.doc('inventoryMovements/in').delete();await rejectInitial();await db.doc('inventoryMovements/in').set({...m,type:'warehouse_transfer_in',batchId:'x',relatedBatchId:'s'});
 await db.doc('warehouseTransfers/transfer').update({createdAt:later});await rejectInitial();await db.doc('warehouseTransfers/transfer').set(transfer);
 assert.equal((await reviewTarget()).initialTransferVerified,true);
 await db.doc('inventoryBatches/x').set(target);
 console.log('PASS pristine canonical transfer initial-movement proof; forged initial ID, extra history, mismatched balance or receipt, wrong batch, missing paired movement and late transfer all denied');
 const openingId='opening';await db.doc('businessSettings/warehouseLocations').update({'channelIsolation.openingStockId':openingId});
 await db.doc('openingStockBalances/'+openingId).set({recorded:true});
 const openingLot={...target,sourceTransferId:'',sourceBatchId:'',sourceType:'opening_stock_balance',sourceId:openingId,openingStockId:openingId,initialMovementId:'initial',lastMovementId:'initial'};
 await pair('independent',openingLot);
 await db.doc('inventoryMovements/initial').set({type:'opening_stock_inward',sourceType:'opening_stock_balance',sourceId:openingId,openingStockId:openingId,batchId:'independent',productId:'caps',batchNo:'MFG1',warehouseId:'exhibition',warehouseType:'exhibition',unitCost:722.86,quantity:2,movementDate:day,createdAt:earlier});
 const proven=pass(await call(req,admin)).rows[0].targets.find(t=>t.batchId==='independent');
 assert.equal(proven.independentOpeningEvidence.state,'verified-independent-opening-lot');assert.equal(proven.eligibleTransfer,false);assert.equal(proven.independentOpeningEvidence.reviewOnly,true);
 // With no proven linked transfer, an exact independently verified opening lot can be used.
 await db.doc('warehouseTransfers/transfer').update({createdAt:later});
 const openingCandidate=pass(await call(req,admin));assert.equal(openingCandidate.allRecordsReadyForTransfer,true);
 assert.equal(openingCandidate.rows[0].targets.find(t=>t.batchId==='independent').eligibleTransfer,true);
 await db.doc('warehouseTransfers/transfer').set(transfer);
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
 const exactIssued=pass(await call(req,admin));assert.equal(exactIssued.invoiceReviews[0].issuedPdfEvidence.state,'original-pdf-metadata-verified');assert.match(exactIssued.invoiceReviews[0].issuedPdfEvidence.metadataProofDigest,/^[a-f0-9]{64}$/);assert.equal(exactIssued.invoiceReviews[0].issuedPdfEvidence.downloadVerified,false);assert.equal(exactIssued.allRecordsReadyForSeparateApproval,false);assert.equal(exactIssued.allRecordsReadyForTransfer,true);
 await db.doc('sales/a').set(sale);await db.doc('customers/'+customerId).delete();await db.doc(reservationPath).delete();await db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).delete();await db.doc('whatsappConversations/'+conversationId).delete();
 assert.ok(!JSON.stringify(verified.invoiceReviews[0].delivery).includes(providerMessageId));assert.ok(!JSON.stringify(verified.invoiceReviews[0].delivery).includes(phoneNumberId+':'));
 await db.doc('whatsappInvoiceOutbox/a').delete();await db.doc('whatsappInvoiceSendAttempts/'+attemptId).delete();await db.doc(providerPath).delete();
 // Actual read-only: all fixture values and update times stable across preview.
 const before=await Promise.all([...new Set(fixturePaths)].map(async p=>{const s=await db.doc(p).get();return [p,s.data(),s.updateTime?.toMillis()??null];}));
 pass(await call(req,admin));const after=await Promise.all([...new Set(fixturePaths)].map(async p=>{const s=await db.doc(p).get();return [p,s.data(),s.updateTime?.toMillis()??null];}));assert.deepEqual(after,before);
 // Concurrent mirror change and closed lot fail before any proposed posting.
 await db.doc('posStockBatches/s').update({remainingQty:4});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('posStockBatches/s').set(lot);
 await db.doc('inventoryBatches/s').update({openingStockClosedId:'closed'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('inventoryBatches/s').set(lot);
 await db.doc('inventoryBatches/s').update({remainingQty:10});await db.doc('posStockBatches/s').update({remainingQty:10});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('inventoryBatches/s').set(lot);await db.doc('posStockBatches/s').set(lot);
 await db.doc('warehouseTransfers/transfer').update({createdAt:later});const late=pass(await call(req,owner));assert.equal(late.allRowsHaveUniqueTransferredCandidate,false);assert.equal(late.rows[0].targets.find(t=>t.batchId==='x').origin,'invalid');
 await db.doc('warehouseTransfers/transfer').set(transfer);
 await db.doc('salesReturns/r').set({saleId:'a'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('salesReturns/r').delete();
 await db.doc('sales/a').update({stockDeficitId:'short'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('sales/a').set(sale);
 await db.doc('sales/a').update({paymentMode:'Cash'});assert.equal(pass(await call(req,admin)).allRecordsReadyForTransfer,true);await db.doc('sales/a').set(sale);
 await db.doc('whatsappInvoiceOutbox/a').set({saleId:'a',state:'sent'});const sent=pass(await call(req,owner));assert.ok(sent.invoiceReviews[0].recordedWhatsAppEvidence);assert.equal(sent.allRecordsReadyForSeparateApproval,false);await db.doc('whatsappInvoiceOutbox/a').delete();
 await db.doc('invoiceCorrectionPeriods/'+period).update({status:'closed'});const closed=pass(await call(req,owner));assert.equal(closed.periodOpen,false);assert.equal(closed.allRecordsReadyForSeparateApproval,false);await db.doc('invoiceCorrectionPeriods/'+period).set(gate);
 await db.doc('sales/a').update({'gstSnapshot.placeOfSupplyStateCode':'33'});const tax=pass(await call(req,owner));assert.equal(tax.invoiceReviews[0].gstPreserved,false);assert.equal(tax.allRecordsReadyForSeparateApproval,false);await db.doc('sales/a').set(sale);
 await db.doc('sales/duplicateCandidate').set({invoiceNo:'EX-'+fy+'/000513'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('sales/duplicateCandidate').delete();
 await db.doc('exhibitionEvents/event').update({status:'closed'});deny(await call(req,owner),'FAILED_PRECONDITION');await db.doc('exhibitionEvents/event').set(event);
 for(const c of ['salesReportingCorrectionRequests','inventoryStockCorrectionRequests','customerCreditNotes'])assert.equal((await db.collection(c).get()).size,0);
 console.log('PASS granular read-only diagnostics and all original preflight regressions: exact lot reasons, independent opening proof with linked-transfer preference, verified provider read state and no identifier leak; no writes by preview');
 // Write phase is separately authorized and uses the exact read-only digest.
 const phone='9999999999',cid='correction-customer',posLead='pos_mobile_'+phone;
 const validSale={...issuedSale,customerId:cid,customerMobile:phone,customerName:'Synthetic customer',customerAlternateMobile:'',customerType:'retail',subtotal:900,currency:'INR',dueDate:'',createdBy:'admin',customerAddress:'',customerGstin:'',items:[{...issuedSale.items[0],costSnapshot:{unitCost:722.86,lineCost:722.86,source:'product_master_at_sale'}}]};
 await db.doc('sales/a').set(validSale);await db.doc('customers/'+cid).set({status:'active',name:'Synthetic customer',mobile:phone,mobileNormalized:phone,totalOrders:1,lastInvoiceNo:invoice,lastPurchaseChannel:'store',acquisitionSource:'store',acquisitionChannel:'store',createdAt:issued});
 const makeRequest=async()=>({eventId:'event',saleId:'a',invoiceNo:invoice,reviewDigest:pass(await call(req,admin)).reviewDigest,neverIssued:true,physicalBatchConfirmed:true,reason:'Incorrect point of sale channel'});
 const write=await makeRequest();
 deny(await call(write,undefined,true),'UNAUTHENTICATED');
 for(const user of [owner,manager,inactive,...denied])deny(await call(write,user,true),'PERMISSION_DENIED');
 deny(await call({...write,physicalBatchConfirmed:false},admin,true),'INVALID_ARGUMENT');
 deny(await call({...write,neverIssued:false},admin,true),'INVALID_ARGUMENT');
 await db.doc('posStockBatches/x').update({remainingQty:1});
 deny(await call(write,admin,true),'FAILED_PRECONDITION');
 assert.equal((await db.doc('sales/a').get()).get('status'),'completed');
 assert.equal((await db.doc('inventoryBatches/s').get()).get('remainingQty'),5);
 await db.doc('posStockBatches/x').set(target);
 await db.doc('whatsappInvoiceOutbox/a').set({saleId:'a',state:'sent'});
 deny(await call(await makeRequest(),admin,true),'FAILED_PRECONDITION');
 await db.doc('whatsappInvoiceOutbox/a').delete();
 // The simple transfer accepts a delivered original with a split payment, keeps
 // the exact old provider records; archive the original bytes before commit.
 const split=[{method:'Cash',amount:300},{method:'UPI',amount:600,reference:'synthetic-ref'}];
 const sentSale={...validSale,paymentMode:'Split',paymentBreakdown:split};
 await db.doc('sales/a').set(sentSale);const sentVersion=(await db.doc('sales/a').get()).updateTime;
 await db.doc(reservationPath).set({saleId:'a',kind:'original'});
 const pdfBytes=Buffer.from('%PDF-1.4\n'+'synthetic original invoice bytes '.repeat(12));
 const job={kind:'original',state:'read',saleId:'a',invoiceNo:invoice,providerMessageId,attemptId,customerId:cid,needsReview:false,providerStatusAt:statusAt,providerStatusUpdatedAt:statusAt,sendingAt,saleVersion:sentVersion,modelDigest:sha(JSON.stringify(invoicePrintModel(sentSale,company))),sellerSnapshot:company,pdfMediaId:'123456',pdfSha256:sha(pdfBytes),templateName:'invoice',templateLanguage:'en'};
 await db.doc('whatsappInvoiceOutbox/a').set(job);
 await db.doc('whatsappInvoiceSendAttempts/'+attemptId).set({saleId:'a',attemptId,phoneNumberId,accountId:'222',recipientHash:sha(waId),createdAt:sendingAt});
 await db.doc(providerPath).set({attemptId});
 await db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId});
 await db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).set({wamid:providerMessageId,direction:'outbound',type:'template',content:{type:'template',name:'invoice',language:'en',documentName:'original.pdf'},invoiceOutboxId:'a',status:'read',statusAt,waId,phoneNumberId,messageAt:sendingAt});
 // Exercise the exact deployed canonical lot layout in the issued transfer.
 await db.doc('inventoryBatches/x').set(untouched);
 const simpleReview=pass(await call(req,admin));assert.equal(simpleReview.allRecordsReadyForTransfer,true);
 assert.equal(simpleReview.rows[0].targets.find(t=>t.batchId==='x').initialTransferVerified,true);
 const final={eventId:'event',saleId:'a',invoiceNo:invoice,reviewDigest:simpleReview.reviewDigest,transferConfirmed:true};
 deny(await call(final,owner,true),'PERMISSION_DENIED');
 deny(await call({...final,transferConfirmed:false},admin,true),'INVALID_ARGUMENT');
 // Registered transport must fail closed without a usable bound provider line.
 // The successful path runs on the same real Firestore emulator with a fake
 // provider GET (never contact a real provider in CI).
 const {replaceStoreInvoice}=await import('../lib/sales/replaceStoreInvoiceWithExhibition.js');
 const never=async()=>{throw Error('Unexpected external provider access');};
 // Recheck the entire movement history at write time; stale preview cannot post.
 await db.doc('inventoryMovements/later-x').set({...m,batchId:'x',type:'sales_out',createdAt:later});
 await assert.rejects(replaceStoreInvoice(db,'admin',final,phoneNumberId,'synthetic',never),/changed|Unresolved/);
 await db.doc('inventoryMovements/later-x').delete();
 assert.equal((await db.doc('sales/a').get()).get('status'),'completed');
 assert.equal((await db.doc('inventoryBatches/x').get()).get('remainingQty'),2);
 if(!local)deny(await call(final,admin,true),'FAILED_PRECONDITION');
 await assert.rejects(replaceStoreInvoice(db,'admin',final,'999','synthetic',never),/provider line is unavailable/);
 assert.equal((await db.doc('sales/a').get()).get('status'),'completed');
 assert.equal((await db.doc('invoiceSequences/'+counterId).get()).get('lastNumber'),512);
 assert.equal((await db.doc('issuedExhibitionReplacementArchives/a').get()).exists,false);
 const fetchPdf=async url=>String(url).startsWith('https://graph.facebook.com/')?new Response(JSON.stringify({id:'123456',url:'https://lookaside.fbsbx.com/synthetic',mime_type:'application/pdf',file_size:pdfBytes.length,sha256:sha(pdfBytes)}),{status:200,headers:{'content-type':'application/json'}}):new Response(pdfBytes,{status:200,headers:{'content-type':'application/pdf'}});
 const absent=async()=>new Response('',{status:404});
 await assert.rejects(replaceStoreInvoice(db,'admin',final,phoneNumberId,'synthetic',absent),/expired or is unavailable/);
 const corrupt=async url=>String(url).startsWith('https://graph.facebook.com/')?fetchPdf(url):new Response(Buffer.alloc(pdfBytes.length,65),{status:200,headers:{'content-type':'application/pdf'}});
 await assert.rejects(replaceStoreInvoice(db,'admin',final,phoneNumberId,'synthetic',corrupt),/integrity/);
 assert.equal((await db.doc('sales/a').get()).get('status'),'completed');
 // Interleave the real transfer after its reviewed numbering read but before its
 // final transaction, using the existing synthetic PDF provider pause. A forward
 // counter action must invalidate the prior review, with no transfer side effects.
 const {adjustExistingInvoiceSequence}=await import('../lib/pos/advanceExistingInvoiceSequence.js');
 let unblockProvider,providerEntered;
 const providerGate=new Promise(resolve=>{unblockProvider=resolve;});
 const reachedProvider=new Promise(resolve=>{providerEntered=resolve;});
 const pausedProvider=async url=>{providerEntered();await providerGate;return fetchPdf(url);};
 const staleTransfer=replaceStoreInvoice(db,'admin',final,phoneNumberId,'synthetic',pausedProvider).then(value=>({value}),err=>({err}));
 const first=await Promise.race([reachedProvider.then(()=>({entered:true})),staleTransfer]);
 assert.equal(first.entered,true,JSON.stringify(first));
 const adjust={requestId:randomUUID(),channel:'exhibition',financialYear:fy,prefix:'EX-',expectedLast:512,nextNumber:514};
 const saleBefore=(await db.doc('sales/a').get()).data(),sourceBefore=(await db.doc('inventoryBatches/s').get()).data(),targetBefore=(await db.doc('inventoryBatches/x').get()).data();
 try{assert.equal((await adjustExistingInvoiceSequence(db,'admin','super_admin',adjust)).nextNumber,514);}finally{unblockProvider();}
 const stale=await staleTransfer;assert.match(String(stale.err?.message??''),/changed|review again/i);
 assert.equal((await db.doc('invoiceSequences/'+counterId).get()).get('lastNumber'),513);
 assert.deepEqual((await db.doc('sales/a').get()).data(),saleBefore);
 assert.deepEqual((await db.doc('inventoryBatches/s').get()).data(),sourceBefore);
 assert.deepEqual((await db.doc('inventoryBatches/x').get()).data(),targetBefore);
 assert.equal((await db.doc('issuedExhibitionReplacementArchives/a').get()).exists,false);
 const refreshedReview=pass(await call(req,admin));assert.equal(refreshedReview.allRecordsReadyForTransfer,true);assert.equal(refreshedReview.numbering.nextCandidate,'EX-'+fy+'/000514');
 const refreshedFinal={...final,reviewDigest:refreshedReview.reviewDigest};
 const [r1,r2]=await Promise.all([replaceStoreInvoice(db,'admin',refreshedFinal,phoneNumberId,'synthetic',fetchPdf),replaceStoreInvoice(db,'admin',refreshedFinal,phoneNumberId,'synthetic',fetchPdf)]);assert.equal(r1.replacementSaleId,r2.replacementSaleId);assert.equal(r1.replacementInvoiceNo,'EX-'+fy+'/000514');assert.equal([r1.alreadySaved,r2.alreadySaved].filter(Boolean).length,1);
 const staleAdjust={...adjust,requestId:randomUUID(),expectedLast:513,nextNumber:515};
 await assert.rejects(adjustExistingInvoiceSequence(db,'admin','super_admin',staleAdjust),/changed/);
 assert.equal((await adjustExistingInvoiceSequence(db,'admin','super_admin',adjust)).replayed,true);
 const original=(await db.doc('sales/a').get()).data(),replace=(await db.doc('sales/'+r1.replacementSaleId).get()).data();
 assert.equal(original.status,'cancelled');assert.equal(original.invoiceNo,invoice);assert.equal(original.replacementInvoiceNo,replace.invoiceNo);assert.equal(replace.replacesInvoiceNo,invoice);assert.equal(replace.status,'completed');assert.equal(replace.channel,'exhibition');assert.equal(replace.exhibitionId,'event');assert.deepEqual(replace.items,validSale.items);assert.deepEqual(replace.gstSnapshot,validSale.gstSnapshot);assert.equal(replace.paidAmount,900);assert.equal(replace.paymentMode,'Split');assert.deepEqual(replace.paymentBreakdown,split);assert.deepEqual((await db.doc('whatsappInvoiceOutbox/a').get()).data(),job);assert.equal(replace.saleDate,day);assert.ok(replace.originalSaleCreatedAt.isEqual(issued));assert.ok(replace.createdAt.isEqual(replace.invoiceIssuedAt));
 assert.equal((await db.doc('invoiceSequences/'+counterId).get()).get('lastNumber'),514);
 for(const [id,n] of [['s',6],['x',1]])for(const col of ['inventoryBatches','posStockBatches'])assert.equal((await db.doc(col+'/'+id).get()).get('remainingQty'),n);
 const audit=(await db.doc('invoiceCancellationAudits/a').get()).data();assert.equal(audit.paymentRetained,true);assert.equal(audit.originalDeliveryState,'read');assert.equal(audit.originalPdfArchived,true);assert.equal(audit.originalPdfSha256,sha(pdfBytes));assert.equal(audit.neverIssued,undefined);assert.equal(audit.physicalBatchConfirmed,undefined);assert.equal(audit.reversalMovementIds.length,1);assert.equal(audit.replacementMovementIds.length,1);
 const {retrieveSentTemplatePdf}=await import('../lib/whatsapp/sentTemplatePdf.js');
 const archived=await retrieveSentTemplatePdf(db,conversationId,messageId,phoneNumberId,'synthetic',never,never);
 assert.equal(archived.source,'original');assert.deepEqual(Buffer.from(archived.base64,'base64'),pdfBytes);
 const archiveRef=db.doc('issuedExhibitionReplacementArchives/a');
 await archiveRef.update({bytes:Buffer.from('tampered')});
 await assert.rejects(retrieveSentTemplatePdf(db,conversationId,messageId,phoneNumberId,'synthetic',never,never),/preserved original invoice PDF/);
 await archiveRef.update({bytes:pdfBytes});
 const rev=(await db.doc('inventoryMovements/'+audit.reversalMovementIds[0]).get()).data(),out=(await db.doc('inventoryMovements/'+audit.replacementMovementIds[0]).get()).data();assert.equal(rev.reversalOfMovementId,'original');assert.equal(rev.type,'invoice_cancel_reversal');assert.equal(out.sourceId,r1.replacementSaleId);assert.equal(out.type,'sales_out');assert.equal(out.batchId,'x');
 const c=(await db.doc('customers/'+cid).get()).data();assert.equal(c.totalOrders,1);assert.equal(c.lastInvoiceNo,replace.invoiceNo);assert.equal(c.acquisitionChannel,'exhibition');
 assert.equal((await db.doc('leads/'+posLead).get()).exists,false);
 assert.equal((await db.doc('leads/exh_event_'+cid).get()).exists,false);assert.equal(replace.crmFollowUp.status,'pending');
 assert.equal((await db.collection('sales').where('status','==','completed').get()).size,1);
 assert.equal((await db.doc('whatsappInvoiceOutbox/'+r1.replacementSaleId).get()).exists,false);
 deny(await call({...refreshedFinal,reviewDigest:'0'.repeat(64)},admin,true),'FAILED_PRECONDITION');
 assert.equal(pass(await call(refreshedFinal,admin,true)).alreadySaved,true);
 // Exercise the actual scoped replacement write as a separate sale. No
 // provider should be contacted, and another event with the same batch is
 // never consumed. Preserve the legacy replacement coverage above.
 await put('exhibitionEvents/scoped-event',{...event,eventName:'Scoped event',stockScopeVersion:1});
 await put('exhibitionEvents/other-scoped',{...event,eventName:'Other scoped event',stockScopeVersion:1});
 const scopedNo='INV-'+fy+'/000527';
 await put('sales/scoped-sale',{...validSale,invoiceNo:scopedNo,invoiceSequenceNumber:527,customerId:'',customerMobile:'',customerName:'Walk-in'});
 await pair('source-scoped',{...lot,batchNo:'MFG2',lastMovementId:'scope-original'});
 await put('inventoryMovements/scope-original',{...allocation,sourceId:'scoped-sale',batchId:'source-scoped',referenceNo:scopedNo,batchNo:'MFG2'});
 const scopeLot={...target,batchNo:'MFG2',sourceBatchId:'source-scoped',sourceTransferId:'scope-transfer',lastMovementId:'scope-in',exhibitionId:'scoped-event'};
 await pair('target-scoped',scopeLot);await pair('target-other',{...scopeLot,exhibitionId:'other-scoped'});
 await put('warehouseTransfers/scope-transfer',{...transfer,sourceBatchId:'source-scoped',destinationBatchId:'target-scoped',batchNo:'MFG2',sourceMovementId:'scope-out',destinationMovementId:'scope-in',sourceEventId:'',destinationEventId:'scoped-event'});
 await put('inventoryMovements/scope-out',{...m,sourceId:'scope-transfer',type:'warehouse_transfer_out',batchId:'source-scoped',relatedBatchId:'target-scoped',batchNo:'MFG2',exhibitionId:'',warehouseId:'store'});
 await put('inventoryMovements/scope-in',{...m,sourceId:'scope-transfer',type:'warehouse_transfer_in',batchId:'target-scoped',relatedBatchId:'source-scoped',batchNo:'MFG2',exhibitionId:'scoped-event',warehouseId:'exhibition'});
 const scopeReview=pass(await call({eventId:'scoped-event',invoices:[{saleId:'scoped-sale',invoiceNo:scopedNo}]},admin));assert.equal(scopeReview.allRecordsReadyForTransfer,true);assert.deepEqual(scopeReview.rows[0].targets.map(t=>t.batchId),['target-scoped']);
 const scopeRequest={eventId:'scoped-event',saleId:'scoped-sale',invoiceNo:scopedNo,reviewDigest:scopeReview.reviewDigest,transferConfirmed:true};
 const scopeResult=await replaceStoreInvoice(db,'admin',scopeRequest,phoneNumberId,'synthetic',never);assert.equal(scopeResult.replacementInvoiceNo,'EX-'+fy+'/000515');
 const scopeAudit=(await db.doc('invoiceCancellationAudits/scoped-sale').get()).data();assert.equal((await db.doc('inventoryMovements/'+scopeAudit.replacementMovementIds[0]).get()).get('exhibitionId'),'scoped-event');assert.equal((await db.doc('inventoryBatches/target-scoped').get()).get('remainingQty'),1);assert.equal((await db.doc('inventoryBatches/target-other').get()).get('remainingQty'),2);assert.equal((await db.doc('sales/'+scopeResult.replacementSaleId).get()).get('paidAmount'),900);

 console.log('PASS Super Admin-only atomic Store to Exhibition correction, stale/uncertain denial, issued transfer, duplicate-safe retry, linked invoice/stock/CRM and unchanged payment');

}finally{await db.terminate();}
