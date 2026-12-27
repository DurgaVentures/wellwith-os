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
  console.log('PASS: inventory callable auth, role/status, payload validation, warehouse constraints, atomic ledger/projection writes, and idempotent retry.');
} finally {
  if(previousBulkMaster){if(previousBulkMaster.exists)await bulkMaster.set(previousBulkMaster.data());else await bulkMaster.delete();}
  for (const [collection, id] of docs.reverse()) await db.collection(collection).doc(id).delete().catch(() => undefined);
  for (const id of users) await auth.deleteUser(id).catch(() => undefined);
  await app.delete();
}
