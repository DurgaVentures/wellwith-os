import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidStockMovementQuantity } from '../src/modules/inventory/stockMovementValidation.mjs';

test('accepts whole stock movement quantities', () => {
  assert.equal(isValidStockMovementQuantity(1), true);
  assert.equal(isValidStockMovementQuantity(60), true);
});

test('accepts POS loose-piece deductions at the supported 8-decimal precision', () => {
  const onePieceFrom60Pack = Math.round((1 / 60) * 100000000) / 100000000;
  assert.equal(isValidStockMovementQuantity(onePieceFrom60Pack), true);
  assert.equal(isValidStockMovementQuantity(0.01666667), true);
  assert.equal(isValidStockMovementQuantity(0.03333334), true);
  assert.equal(isValidStockMovementQuantity(0.1), true);
});

test('accepts harmless floating-point representation noise', () => {
  assert.equal(isValidStockMovementQuantity(0.1 + 0.2), true);
});

test('rejects zero and negative quantities', () => {
  assert.equal(isValidStockMovementQuantity(0), false);
  assert.equal(isValidStockMovementQuantity(-0.1), false);
});

test('rejects non-finite and non-numeric quantities', () => {
  assert.equal(isValidStockMovementQuantity(Number.NaN), false);
  assert.equal(isValidStockMovementQuantity(Number.POSITIVE_INFINITY), false);
  assert.equal(isValidStockMovementQuantity('0.1'), false);
  assert.equal(isValidStockMovementQuantity(null), false);
});

test('rejects quantities with precision beyond the supported stock precision', () => {
  assert.equal(isValidStockMovementQuantity(1 / 60), false);
  assert.equal(isValidStockMovementQuantity(0.000000001), false);
});
