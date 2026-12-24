'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkEgress } = require('./index');
const expected = '192.0.2.4';
test('matches only the configured IPv4, fixed HTTPS host and no redirect', async () => {
  const result = await checkEgress(expected, async (url, opts) => {
    assert.equal(url, 'https://api.ipify.org/');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'error');
    assert.ok(opts.signal);
    return { ok: true, text: async () => expected + '\n' };
  });
  assert.deepEqual(result, { status: 200, body: { ok: true, expected, observed: expected } });
});
test('different address is not verified', async () => {
  const result = await checkEgress(expected, async () => ({ ok: true, text: async () => '192.0.2.5' }));
  assert.equal(result.status, 503);
  assert.equal(result.body.ok, false);
});
test('invalid configuration does not call the outside service', async () => {
  let called = false;
  const result = await checkEgress('not-an-ip', async () => { called = true; });
  assert.equal(called, false);
  assert.equal(result.status, 503);
});
test('invalid, unavailable and throwing responses fail closed', async () => {
  for (const fetchImpl of [
    async () => ({ ok: true, text: async () => '<html>error</html>' }),
    async () => ({ ok: false }),
    async () => { throw new Error('network unavailable'); },
  ]) {
    assert.deepEqual(await checkEgress(expected, fetchImpl), { status: 503, body: { ok: false, error: 'egress_probe_unavailable' } });
  }
});
