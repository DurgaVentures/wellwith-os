import assert from 'node:assert/strict';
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
 // Actual read-only: all fixture values and update times stable across preview.
 const before=await Promise.all(fixturePaths.map(async p=>{const s=await db.doc(p).get();return [p,s.data(),s.updateTime.toMillis()];}));
 pass(await call(req,admin));const after=await Promise.all(fixturePaths.map(async p=>{const s=await db.doc(p).get();return [p,s.data(),s.updateTime.toMillis()];}));assert.deepEqual(after,before);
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
 console.log('PASS '+(local?'local handler':'registered HTTP')+' read-only stock correction: exact source, paired early transfer, late/independent/insufficient exclusions, role and mirror/return safety; every original record unchanged');
}finally{await db.terminate();}
