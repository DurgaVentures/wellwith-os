import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRoleClaim, resolveActiveRole } from '../lib/auth/roleClaims.js';

test('accepts each supported active WELLWITH role', () => {
  for (const role of [
    'super_admin', 'owner', 'manager', 'cashier', 'inventory_manager',
    'accounts', 'dispatch', 'hr', 'marketing', 'telecaller'
  ]) {
    assert.equal(resolveActiveRole({ status: 'active', role }), role);
  }
});

test('fails closed for missing, inactive, or unsupported profiles', () => {
  assert.equal(resolveActiveRole(undefined), null);
  assert.equal(resolveActiveRole({ status: 'inactive', role: 'owner' }), null);
  assert.equal(resolveActiveRole({ status: 'active', role: 'administrator' }), null);
  assert.equal(resolveActiveRole({ status: 'active' }), null);
});

test('preserves unrelated claims while replacing the role', () => {
  assert.deepEqual(
    mergeRoleClaim({ role: 'cashier', tenant: 'wellwith', feature: true }, 'manager'),
    { role: 'manager', tenant: 'wellwith', feature: true }
  );
});

test('removes only the WELLWITH role claim when access is inactive', () => {
  assert.deepEqual(
    mergeRoleClaim({ role: 'owner', tenant: 'wellwith', feature: true }, null),
    { tenant: 'wellwith', feature: true }
  );
});

test('does not mutate the original claims object', () => {
  const original = { role: 'cashier', tenant: 'wellwith' };
  mergeRoleClaim(original, 'manager');
  assert.deepEqual(original, { role: 'cashier', tenant: 'wellwith' });
});
