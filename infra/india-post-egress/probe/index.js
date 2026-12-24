'use strict';
const { isIP } = require('node:net');

const ECHO_URL = 'https://api.ipify.org/';
async function checkEgress(expected, fetchImpl = globalThis.fetch) {
  if (typeof expected !== 'string' || isIP(expected) !== 4) {
    return { status: 503, body: { ok: false, error: 'expected_ipv4_not_configured' } };
  }
  try {
    const response = await fetchImpl(ECHO_URL, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { accept: 'text/plain' },
    });
    if (!response.ok) throw new Error('echo unavailable');
    const observed = (await response.text()).trim();
    if (isIP(observed) !== 4) throw new Error('invalid ipv4');
    const ok = observed === expected;
    return { status: ok ? 200 : 503, body: { ok, expected, observed } };
  } catch {
    return { status: 503, body: { ok: false, error: 'egress_probe_unavailable' } };
  }
}

// IAM-authenticated HTTPS endpoint. No incoming request values are used,
// no credentials or customer data are transmitted, and no app data is read.
async function indiaPostEgressProbe(req, res) {
  const result = await checkEgress(process.env.EXPECTED_EGRESS_IP);
  res.status(result.status).set('Cache-Control', 'no-store').json(result.body);
}
module.exports = { checkEgress, indiaPostEgressProbe };
