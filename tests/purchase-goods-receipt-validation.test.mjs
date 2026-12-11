import test from 'node:test';
import assert from 'node:assert/strict';
import { hasExistingBatchRecord } from '../src/modules/purchases/goodsReceiptValidation.mjs';

test('rejects a duplicate inventory batch', () => {
  assert.equal(hasExistingBatchRecord(true, false), true);
});

test('rejects an existing POS batch even if the inventory batch is missing', () => {
  assert.equal(hasExistingBatchRecord(false, true), true);
});

test('allows a new batch when neither record exists', () => {
  assert.equal(hasExistingBatchRecord(false, false), false);
});
