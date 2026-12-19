import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyExistingBatchPair } from '../src/modules/purchases/goodsReceiptValidation.ts';

test('classifies a new batch when neither stock ledger has a record', () => {
  assert.equal(classifyExistingBatchPair(false, false), 'new');
});

test('allows incrementing an existing batch only when both stock ledgers exist', () => {
  assert.equal(classifyExistingBatchPair(true, true), 'existing');
});

test('rejects an inventory-only batch because the POS ledger is inconsistent', () => {
  assert.equal(classifyExistingBatchPair(true, false), 'inconsistent');
});

test('rejects a POS-only batch because the inventory ledger is inconsistent', () => {
  assert.equal(classifyExistingBatchPair(false, true), 'inconsistent');
});
