import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIncomingStockByProduct, buildReorderPlan } from '../src/modules/inventory/reorderPlanning.mjs';

test('incoming quantities separate delivered pending GRN from undelivered PO quantities', () => {
  const result = buildIncomingStockByProduct(
    [{ id: 'po1', status: 'partially_received', items: [{ productId: 'p1', quantity: 20 }] }],
    [{ id: 'po1_0', receivedQty: 12 }],
    [{ id: 'po1_0', receivedQty: 5 }]
  );
  assert.deepEqual(result.get('p1'), { deliveredPendingGr: 7, pendingDelivery: 8, poCount: 1 });
});

test('draft and cancelled POs do not reduce reorder recommendations', () => {
  const result = buildIncomingStockByProduct([
    { id: 'draft', status: 'draft', items: [{ productId: 'p1', quantity: 100 }] },
    { id: 'cancelled', status: 'cancelled', items: [{ productId: 'p1', quantity: 100 }] }
  ], [], []);
  assert.equal(result.has('p1'), false);
});

test('goods receipt quantities are not counted twice as incoming stock', () => {
  const result = buildIncomingStockByProduct(
    [{ id: 'po1', status: 'received', items: [{ productId: 'p1', quantity: 10 }] }],
    [{ id: 'po1_0', receivedQty: 10 }],
    [{ id: 'po1_0', receivedQty: 10 }]
  );
  assert.equal(result.has('p1'), false);
});

test('reorder plan applies selected horizon, stock, open POs and current purchase cost', () => {
  const products = [{ id: 'p1', name: 'Pulp', reorderLevel: 5, purchaseCost: 100, unit: 'bottle' }];
  const demand = new Map([['p1', { net90: 90 }]]);
  const incoming = new Map([['p1', { deliveredPendingGr: 4, pendingDelivery: 6, poCount: 2 }]]);
  const rows = buildReorderPlan(products, demand, () => 8, incoming, 30);
  assert.equal(rows[0].target, 30);
  assert.equal(rows[0].recommendedQty, 12);
  assert.equal(rows[0].estimatedCost, 1200);
  assert.equal(rows[0].incoming, 10);
});

test('configured reorder threshold is respected when demand is low and invalid horizon defaults to 30', () => {
  const rows = buildReorderPlan(
    [{ id: 'p1', reorderLevel: 12, purchaseCost: 75 }],
    new Map([['p1', { net90: 9 }]]),
    () => 2,
    new Map(),
    99
  );
  assert.equal(rows[0].target, 12);
  assert.equal(rows[0].recommendedQty, 10);
});
