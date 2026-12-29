import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = process.env.GCLOUD_PROJECT || 'wellwithosnew';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
const app = initializeApp({ projectId }, 'inventory-transactions-emulator-test');
const auth = getAuth(app);
const db = getFirestore(app);
const endpoint = `http://127.0.0.1:5001/${projectId}/asia-south1/manageInventoryTransactions`;
const apiKey = 'fake-api-key';
const suffix = Date.now();
const ownerUid = `inventory-owner-${suffix}`;
const cashierUid = `inventory-cashier-${suffix}`;
const inactiveUid = `inventory-inactive-${suffix}`;
const batchId = `batch-${suffix}`;
const transferId = `transfer-${suffix}`;
const docs = [];
const users = [];
const bulkMaster=db.doc('businessSettings/warehouseLocations');let previousBulkMaster=null;

async function tokenFor(id) {
  const token = await auth.createCustomToken(id);
  const response = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, returnSecureToken: true })
  });
  const body = await response.json();
  assert.equal(response.ok, true, JSON.stringify(body));
  return body.idToken;
}
async function identity(id, role, status = 'active') {
  await auth.createUser({ uid: id, email: `${id}@example.test`, password: 'test-password-123' });
  users.push(id);
  await db.collection('users').doc(id).set({ uid: id, role, status });
  docs.push(['users', id]);
}
async function call(token, data) {
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data })
  });
}
async function rejected(response, label) {
  const body = await response.json();
  assert.equal(response.ok, false, `${label}: expected rejection, got ${JSON.stringify(body)}`);
  assert.ok(body.error?.status, `${label}: missing callable error status`);
}
try {
  await identity(ownerUid, 'owner');
  await identity(cashierUid, 'cashier');
  await identity(inactiveUid, 'inventory_manager', 'inactive');
  const ownerToken = await tokenFor(ownerUid);
  const cashierToken = await tokenFor(cashierUid);
  const inactiveToken = await tokenFor(inactiveUid);
  await db.collection('inventoryBatches').doc(batchId).set({
    productId: 'product_test', productName: 'Test Product', sku: 'TEST-1', batchNo: 'B-001',
    mfgDate: '', expiryDate: '2030-12-31', receivedDate: '2026-12-01', supplier: 'Test Supplier',
    supplierId: 'supplier_test', referenceNo: 'PO-1', quantityReceived: 10, remainingQty: 10,
    unitCost: 100, status: 'active', warehouseId: 'store', warehouseType: 'store',
    warehouseName: 'Store Warehouse', createdBy: ownerUid, updatedBy: ownerUid
  });
  docs.push(['inventoryBatches', batchId]);
  await db.collection('posStockBatches').doc(batchId).set({
    productId: 'product_test', productName: 'Test Product', sku: 'TEST-1', batchNo: 'B-001',
    expiryDate: '2030-12-31', receivedDate: '2026-12-01', remainingQty: 10, status: 'active',
    warehouseId: 'store', warehouseType: 'store', warehouseName: 'Store Warehouse'
  });
  docs.push(['posStockBatches', batchId]);

  const payload = { action: 'warehouse_transfer', transferId, sourceBatchId: batchId, destination: 'exhibition', quantity: 4, movementDate: '2026-12-23', note: 'Emulator test' };
  await rejected(await call(null, payload), 'unauthenticated');
  await rejected(await call(cashierToken, payload), 'cashier role');
  await rejected(await call(inactiveToken, payload), 'inactive user');
  await rejected(await call(ownerToken, { ...payload, quantity: -2 }), 'negative quantity');
  await rejected(await call(ownerToken, { ...payload, destination: 'store' }), 'same warehouse');

  const response = await call(ownerToken, payload);
  const body = await response.json();
  assert.equal(response.ok, true, JSON.stringify(body));
  assert.equal(body.result?.status, 'completed');
  const transfer = (await db.collection('warehouseTransfers').doc(transferId).get()).data();
  assert.equal(transfer?.createdBy, ownerUid);
  assert.equal(transfer?.quantity, 4);
  const source = (await db.collection('inventoryBatches').doc(batchId).get()).data();
  const sourcePos = (await db.collection('posStockBatches').doc(batchId).get()).data();
  assert.equal(source?.remainingQty, 6);
  assert.equal(sourcePos?.remainingQty, 6);
  const destinationId = String(body.result?.destinationBatchId ?? '');
  docs.push(['inventoryBatches', destinationId], ['posStockBatches', destinationId]);
  const destination = (await db.collection('inventoryBatches').doc(destinationId).get()).data();
  const destinationPos = (await db.collection('posStockBatches').doc(destinationId).get()).data();
  assert.equal(destination?.remainingQty, 4);
  assert.equal(destinationPos?.remainingQty, 4);
  assert.equal(destination?.sourceTransferId, transferId);
  const movements = await db.collection('inventoryMovements').where('sourceId', '==', transferId).get();
  assert.equal(movements.size, 2);
  assert.deepEqual(new Set(movements.docs.map(d => d.data().type)), new Set(['warehouse_transfer_out', 'warehouse_transfer_in']));

  const duplicate = await call(ownerToken, payload);
  const duplicateBody = await duplicate.json();
  assert.equal(duplicate.ok, true, JSON.stringify(duplicateBody));
  assert.equal(duplicateBody.result?.alreadyProcessed, true);
  assert.equal(duplicateBody.result?.destinationBatchId, destinationId);
  for(const change of [{quantity:3},{destination:'online'},{movementDate:'2026-12-22'},{note:'Different note'}]){
    const mismatch=await call(ownerToken,{...payload,...change});const mismatchBody=await mismatch.json();
    assert.equal(mismatch.ok,false);assert.equal(mismatchBody.error?.status,'ALREADY_EXISTS');
  }
  assert.equal((await db.collection('inventoryMovements').where('sourceId', '==', transferId).get()).size, 2);
  assert.equal((await db.collection('inventoryBatches').doc(batchId).get()).data()?.remainingQty,6);
  await db.collection('users').doc(ownerUid).update({status:'inactive'});
  await rejected(await call(ownerToken,payload),'revoked role on replay');
  await db.collection('users').doc(ownerUid).update({status:'active'});

  await rejected(await call(ownerToken, { ...payload, transferId: `${transferId}-bad`, sourceBatchId: 'missing-batch' }), 'missing source');

  // Native HTTP registration of the new typed bulk actions, with authenticated role separation.
  const secondId=batchId+'-bulk',sourceSeed=(await db.doc('inventoryBatches/'+batchId).get()).data();
  await db.doc('inventoryBatches/'+secondId).set({...sourceSeed,batchNo:'B-002',remainingQty:5,quantityReceived:5});
  await db.doc('posStockBatches/'+secondId).set({...sourceSeed,batchNo:'B-002',remainingQty:5,quantityReceived:5});
  docs.push(['inventoryBatches',secondId],['posStockBatches',secondId]);
  previousBulkMaster=await bulkMaster.get();await bulkMaster.set({channelIsolation:{version:1,status:'active'},locations:{store:{id:'store',type:'store',status:'active'},online:{id:'online',type:'online',status:'active'},exhibition:{id:'exhibition',type:'exhibition',status:'active'}}});
  const group={action:'warehouse_bulk_transfer_preview',source:'store',destination:'online',movementDate:new Date(Date.now()+19800000).toISOString().slice(0,10),note:'Synthetic bulk transfer',lines:[{sourceBatchId:batchId,quantity:2},{sourceBatchId:secondId,quantity:3}]};
  await rejected(await call(cashierToken,group),'cashier bulk preview');
  const review=await call(ownerToken,group),reviewBody=await review.json();assert.equal(review.ok,true,JSON.stringify(reviewBody));assert.equal(reviewBody.result.quantity,5);
  const bulk={...group,action:'warehouse_bulk_transfer',requestId:randomUUID(),reviewDigest:reviewBody.result.reviewDigest};
  const committed=await call(ownerToken,bulk),committedBody=await committed.json();assert.equal(committed.ok,true,JSON.stringify(committedBody));assert.equal(committedBody.result.results.length,2);
  const repeat=await call(ownerToken,bulk),repeatBody=await repeat.json();assert.equal(repeat.ok,true);assert.equal(repeatBody.result.replayed,true);assert.deepEqual(repeatBody.result.results,committedBody.result.results);
  for(const row of committedBody.result.results){docs.push(['warehouseTransfers',row.transferId],['inventoryBatches',row.destinationBatchId],['posStockBatches',row.destinationBatchId]);const out=await db.collection('inventoryMovements').where('sourceId','==',row.transferId).get();assert.equal(out.size,2);for(const mv of out.docs)docs.push(['inventoryMovements',mv.id]);}
  const requests=await db.collection('warehouseBulkTransferRequests').where('requestId','==',bulk.requestId).get();assert.equal(requests.size,1);for(const request of requests.docs)docs.push(['warehouseBulkTransferRequests',request.id]);
  assert.equal((await db.doc('inventoryBatches/'+batchId).get()).get('remainingQty'),4);assert.equal((await db.doc('inventoryBatches/'+secondId).get()).get('remainingQty'),2);

  // Existing unassigned legacy stock assignment (not a purchase or transfer).
  // Use genuine emulator-issued role claims, and preserve the old callable tests above.
  await auth.setCustomUserClaims(ownerUid,{role:'owner'});
  await auth.setCustomUserClaims(cashierUid,{role:'cashier'});
  await auth.setCustomUserClaims(inactiveUid,{role:'inventory_manager'});
  const legacyOwner=await tokenFor(ownerUid),legacyCashier=await tokenFor(cashierUid),legacyInactive=await tokenFor(inactiveUid);
  const managerUid='legacy-manager-'+suffix;
  await identity(managerUid,'manager');await auth.setCustomUserClaims(managerUid,{role:'manager'});const managerToken=await tokenFor(managerUid);
  async function seedLegacy(key,patch={},posPatch={}){
    const id=key+'-'+suffix,movementId=id+'-origin';
    const common={productId:'legacy-product',productName:'Synthetic legacy product',sku:'LEGACY-PROD',batchNo:key,expiryDate:'2025-12-31',receivedDate:'2025-01-01',remainingQty:3.5,status:'active'};
    const inventory={...common,quantityReceived:7,unitCost:125.25,mfgDate:'2024-12-01',supplier:'Synthetic supplier',supplierId:'legacy-supplier',referenceNo:'Synthetic legacy receipt',initialMovementId:movementId,createdBy:ownerUid,...patch};
    const projection={...common,...posPatch};
    if(inventory.unitCost===null)delete inventory.unitCost;
    await Promise.all([db.doc('inventoryBatches/'+id).set(inventory),db.doc('posStockBatches/'+id).set(projection),db.doc('inventoryMovements/'+movementId).set({type:'purchase_inward',batchId:id,productId:common.productId,quantity:7,sourceType:'manual_goods_receipt',sourceId:id,unitCost:125.25,createdBy:ownerUid})]);
    docs.push(['inventoryBatches',id],['posStockBatches',id],['inventoryMovements',movementId]);
    return{id,inventory,projection,movementId};
  }
  async function success(token,data){const response=await call(token,data),body=await response.json();assert.equal(response.ok,true,JSON.stringify(body));return body.result;}
  function preview(ids){return{action:'legacy_exhibition_assignment_preview',batchIds:ids,movementDate:new Date().toISOString().slice(0,10)};}
  function commit(data,review){return{...data,action:'legacy_exhibition_assignment',requestId:randomUUID(),reviewDigest:review.reviewDigest};}
  const collectionNames=['purchaseInvoices','purchaseGoodsReceipts','sales','journalEntries','supplierPayments','warehouseTransfers'];
  const untouchedBefore=await Promise.all(collectionNames.map(n=>db.collection(n).get().then(x=>x.size)));
  const a=await seedLegacy('legacy-active'),b=await seedLegacy('legacy-quarantine',{remainingQty:2,unitCost:null,status:'quarantine'},{remainingQty:2,status:'quarantine'});
  const selection=preview([a.id,b.id]);
  for(const role of ['super_admin','inventory_manager']){const id='legacy-'+role+'-'+suffix;await identity(id,role);await auth.setCustomUserClaims(id,{role});assert.equal((await success(await tokenFor(id),selection)).status,'preview');}
  await rejected(await call(null,selection),'legacy unauthenticated');
  await rejected(await call(ownerToken,selection),'legacy absent claim');
  await rejected(await call(legacyCashier,selection),'legacy cashier claim');
  await rejected(await call(legacyInactive,selection),'legacy inactive staff');
  const staleRoleUid='legacy-stale-'+suffix;
  await identity(staleRoleUid,'cashier');await auth.setCustomUserClaims(staleRoleUid,{role:'manager'});const staleRoleToken=await tokenFor(staleRoleUid);
  await rejected(await call(staleRoleToken,selection),'stale legacy role claim');
  await rejected(await call(legacyOwner,{...selection,batchIds:[a.id,a.id]}),'repeated legacy batch');
  await rejected(await call(legacyOwner,{...selection,batchIds:Array.from({length:61},(_,i)=>'excess-'+i)}),'legacy request bound');
  await rejected(await call(legacyOwner,{...selection,extraField:'not allowed'}),'strict legacy payload');
  await rejected(await call(legacyOwner,{...selection,movementDate:'2020-01-01'}),'legacy arbitrary backdate');
  const mismatch=await seedLegacy('legacy-mismatch',{}, {remainingQty:2});
  const wrongProduct=await seedLegacy('legacy-wrong-product',{}, {productId:'another-product'});
  const wrongBatch=await seedLegacy('legacy-wrong-batch',{}, {batchNo:'different-batch'});
  const wrongStatus=await seedLegacy('legacy-wrong-status',{}, {status:'quarantine'});
  const closed=await seedLegacy('legacy-closed',{openingStockClosedId:'historic-closed'});
  const assigned=await seedLegacy('legacy-assigned',{warehouseId:'store',warehouseType:'store'},{warehouseId:'store',warehouseType:'store'});
  for(const invalid of [mismatch,wrongProduct,wrongBatch,wrongStatus,closed,assigned])await rejected(await call(legacyOwner,preview([a.id,invalid.id])),'legacy partial/mismatch '+invalid.id);
  assert.deepEqual((await db.doc('inventoryBatches/'+a.id).get()).data(),a.inventory);
  assert.deepEqual((await db.doc('posStockBatches/'+a.id).get()).data(),a.projection);

  // Valid active warehouse gate, preview is read-only. Stale exact batch or
  // POS metadata, or stale warehouse configuration, denies entire commit.
  const beforeA=await db.doc('inventoryBatches/'+a.id).get(),beforePos=await db.doc('posStockBatches/'+a.id).get();
  let legacyReview=await success(legacyOwner,selection);assert.equal(legacyReview.status,'preview');assert.equal(legacyReview.rows.length,2);assert.equal(legacyReview.rows.find(r=>r.batchId===a.id).unitCost,125.25);assert.equal(legacyReview.rows.find(r=>r.batchId===b.id).unitCost,null);
  assert.ok(beforeA.updateTime.isEqual((await db.doc('inventoryBatches/'+a.id).get()).updateTime));assert.ok(beforePos.updateTime.isEqual((await db.doc('posStockBatches/'+a.id).get()).updateTime));
  await db.doc('posStockBatches/'+b.id).update({auditNote:'changed after preview'});
  await rejected(await call(legacyOwner,commit(selection,legacyReview)),'stale POS version denies all');
  assert.deepEqual((await db.doc('inventoryBatches/'+a.id).get()).data(),a.inventory);
  legacyReview=await success(legacyOwner,selection);await db.doc('inventoryBatches/'+b.id).update({auditNote:'batch changed after preview'});
  await rejected(await call(legacyOwner,commit(selection,legacyReview)),'stale batch version denies all');
  legacyReview=await success(legacyOwner,selection);await bulkMaster.update({'locations.exhibition.status':'inactive'});
  await rejected(await call(legacyOwner,commit(selection,legacyReview)),'disabled destination denies all');
  await rejected(await call(legacyOwner,selection),'disabled destination preview');
  await bulkMaster.update({'locations.exhibition.status':'active'});
  await bulkMaster.update({'channelIsolation.status':'invalid'});await rejected(await call(legacyOwner,selection),'malformed isolation gate');await bulkMaster.update({'channelIsolation.status':'active'});
  await rejected(await call(legacyOwner,commit(selection,legacyReview)),'stale restored warehouse version denies all');
  legacyReview=await success(legacyOwner,selection);
  const originalA={...(await db.doc('inventoryBatches/'+a.id).get()).data()},originalAPos={...(await db.doc('posStockBatches/'+a.id).get()).data()},originalB={...(await db.doc('inventoryBatches/'+b.id).get()).data()},originalBPos={...(await db.doc('posStockBatches/'+b.id).get()).data()};
  const sourceMovementBefore=(await db.doc('inventoryMovements/'+a.movementId).get()).data();
  const assignment=commit(selection,legacyReview);
  const results=await Promise.all([success(legacyOwner,assignment),success(legacyOwner,assignment)]);
  assert.deepEqual(new Set(results.map(x=>x.replayed)),new Set([false,true]));assert.deepEqual(results[0].results,results[1].results);assert.equal(results[0].results.length,2);
  const ignored=['warehouseId','warehouseType','warehouseName','exhibitionId','exhibitionName','warehouseAssignedAt','warehouseAssignedBy','lastMovementId','updatedAt','updatedBy'];
  const withoutAssignment=o=>Object.fromEntries(Object.entries(o).filter(([k])=>!ignored.includes(k)));
  for(const [row,inventory,pos] of [[a,originalA,originalAPos],[b,originalB,originalBPos]]){
   const after=(await db.doc('inventoryBatches/'+row.id).get()).data(),projection=(await db.doc('posStockBatches/'+row.id).get()).data();
   assert.deepEqual(withoutAssignment(after),withoutAssignment(inventory));assert.deepEqual(withoutAssignment(projection),withoutAssignment(pos));
   assert.equal(after.warehouseId,'exhibition');assert.equal(after.warehouseType,'exhibition');assert.equal(after.warehouseName,'Exhibition Warehouse');assert.equal(after.exhibitionId,'');assert.equal(projection.lastMovementId,after.lastMovementId);
   assert.equal(after.remainingQty,inventory.remainingQty);assert.equal(projection.remainingQty,pos.remainingQty);assert.equal(after.status,inventory.status);assert.equal(after.unitCost,inventory.unitCost);
   const mov=await db.doc('inventoryMovements/'+after.lastMovementId).get();assert.equal(mov.get('quantity'),0);assert.equal(mov.get('type'),'warehouse_assignment');assert.equal(mov.get('sourceType'),'legacy_stock_allocation');assert.equal(mov.get('batchId'),row.id);assert.equal(mov.get('sourceId'),row.id);assert.equal(mov.get('createdBy'),ownerUid);assert.equal(mov.get('warehouseFrom'),'Unassigned legacy stock');assert.equal(mov.get('warehouseTo'),'Exhibition Warehouse');
   docs.push(['inventoryMovements',mov.id]);const q=await db.collection('inventoryMovements').where('sourceId','==',row.id).get();assert.equal(q.docs.filter(x=>x.get('type')==='warehouse_assignment').length,1);
  }
  assert.deepEqual((await db.doc('inventoryMovements/'+a.movementId).get()).data(),sourceMovementBefore);
  const receipts=await db.collection('legacyExhibitionAssignmentRequests').where('requestId','==',assignment.requestId).get();assert.equal(receipts.size,1);docs.push(['legacyExhibitionAssignmentRequests',receipts.docs[0].id]);
  // This new server receipt has no client rule grant, even for inventory leadership.
  const receiptUrl='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+projectId+'/databases/(default)/documents/legacyExhibitionAssignmentRequests/'+receipts.docs[0].id;
  const forbiddenRead=await fetch(receiptUrl,{headers:{Authorization:'Bearer '+legacyOwner}});assert.equal(forbiddenRead.status,403,'legacy receipt client read must be denied');
  const forbiddenWrite=await fetch(receiptUrl,{method:'PATCH',headers:{Authorization:'Bearer '+legacyOwner,'Content-Type':'application/json'},body:JSON.stringify({fields:{status:{stringValue:'tampered'}}})});assert.equal(forbiddenWrite.status,403,'legacy receipt client write must be denied');
  const conflict=await call(legacyOwner,{...assignment,batchIds:[a.id]});assert.equal(conflict.ok,false);assert.equal((await conflict.json()).error.status,'ALREADY_EXISTS');
  await db.doc('users/'+ownerUid).update({status:'inactive'});await rejected(await call(legacyOwner,assignment),'revoked legacy privilege on retry');await db.doc('users/'+ownerUid).update({status:'active'});

  // Pre-isolation legacy behavior still exists, with exactly one winner
  // between concurrent authorized actors; no newly allocated transfer lot.
  await bulkMaster.delete();
  const race=await seedLegacy('legacy-race',{remainingQty:1,unitCost:0,status:'active'},{remainingQty:1,status:'active'});
  const racePreview=preview([race.id]);
  const [reviewOwner,reviewManager]=await Promise.all([success(legacyOwner,racePreview),success(managerToken,racePreview)]);
  const [r1,r2]=await Promise.all([call(legacyOwner,commit(racePreview,reviewOwner)),call(managerToken,commit(racePreview,reviewManager))]);assert.equal([r1,r2].filter(r=>r.ok).length,1);
  const raceAfter=(await db.doc('inventoryBatches/'+race.id).get()).data();assert.equal(raceAfter.remainingQty,1);assert.equal(raceAfter.unitCost,0);assert.equal(raceAfter.warehouseId,'exhibition');docs.push(['inventoryMovements',raceAfter.lastMovementId]);
  const raceMoves=await db.collection('inventoryMovements').where('sourceId','==',race.id).get();assert.equal(raceMoves.docs.filter(x=>x.get('type')==='warehouse_assignment').length,1);
  const raceReceipts=await db.collection('legacyExhibitionAssignmentRequests').get();for(const r of raceReceipts.docs)if(r.get('results')?.some(x=>x.batchId===race.id))docs.push(['legacyExhibitionAssignmentRequests',r.id]);
  assert.deepEqual(await Promise.all(collectionNames.map(n=>db.collection(n).get().then(x=>x.size))),untouchedBefore,'assignment must not write purchases, sales, finance or transfer records');
  console.log('PASS: legacy assignment transport role claims/profile, paired identity/qty/cost, stale preview/gate, all-or-nothing, zero-qty history, pre-gate, concurrent/replay and no financial writes.');
  console.log('PASS: inventory callable auth, role/status, payload validation, warehouse constraints, atomic ledger/projection writes, and idempotent retry.');
} finally {
  if(previousBulkMaster){if(previousBulkMaster.exists)await bulkMaster.set(previousBulkMaster.data());else await bulkMaster.delete();}
  for (const [collection, id] of docs.reverse()) await db.collection(collection).doc(id).delete().catch(() => undefined);
  for (const id of users) await auth.deleteUser(id).catch(() => undefined);
  await app.delete();
}
