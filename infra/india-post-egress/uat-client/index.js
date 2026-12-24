'use strict';

// Intentionally UAT-only, server-side and not registered as a public endpoint.
// No provider messages, tokens, raw response bodies or credentials are logged.
const BASE = 'https://test.cept.gov.in/beextcustomer';
const TIMEOUT_MS = 15000;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_TOKEN_AGE_MS = 10 * 60 * 60 * 1000;
const EXPIRY_MARGIN_MS = 60000;

class UatError extends Error {
  constructor(code, status) {
    super(code);
    this.name = 'UatError';
    this.code = code;
    if (Number.isInteger(status)) this.status = status;
  }
}
const fail = (code) => { throw new UatError(code); };
function pin(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{5}$/.test(value)) fail('invalid_pincode');
  return value;
}
function positiveInt(value, max, code) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) fail(code);
  return value;
}
function dimension(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail('invalid_dimensions');
  return value;
}
async function jsonBody(response) {
  try {
    if (!response.body) fail('invalid_provider_response');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0, text = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_JSON_BYTES) {
          await reader.cancel().catch(() => {});
          fail('provider_response_too_large');
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally { reader.releaseLock(); }
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof UatError) throw error;
    fail('invalid_provider_response');
  }
}

function createIndiaPostUatClient({ credentialProvider, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  if (typeof credentialProvider !== 'function') fail('credentials_provider_required');
  let tokenCache, loginInFlight;

  async function request(path, { method = 'GET', query, body, token } = {}) {
    const url = new URL(BASE + path);
    if (query) for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    const headers = { accept: 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let response;
    try {
      response = await fetchImpl(url, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch { fail('provider_unreachable'); }
    if (!response.ok) {
      // Do not surface provider error bodies (they may echo request data).
      if (response.body) await response.body.cancel().catch(() => {});
      throw new UatError('provider_http_error', response.status);
    }
    return jsonBody(response);
  }

  async function login() {
    let credentials;
    try { credentials = await credentialProvider(); } catch { fail('credentials_unavailable'); }
    if (!credentials || typeof credentials.username !== 'string' || !credentials.username ||
        typeof credentials.password !== 'string' || !credentials.password) fail('credentials_unavailable');
    const result = await request('/v1/access/login', { method: 'POST', body: {
      username: credentials.username, password: credentials.password,
    } });
    const data = result?.data;
    if (result?.success !== true || typeof data?.access_token !== 'string' ||
        !data.access_token || data.access_token.length > 16384 || /[\s\x00-\x1f]/.test(data.access_token)) fail('authentication_failed');
    const seconds = data.expires_in;
    // Unknown/zero lifetime is used for this request only, never cached.
    const ttl = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_TOKEN_AGE_MS) : 0;
    if (ttl > EXPIRY_MARGIN_MS) tokenCache = { token: data.access_token, expiresAt: now() + ttl - EXPIRY_MARGIN_MS };
    return data.access_token;
  }

  async function accessToken() {
    if (tokenCache && now() < tokenCache.expiresAt) return tokenCache.token;
    tokenCache = undefined;
    if (!loginInFlight) loginInFlight = login().finally(() => { loginInFlight = undefined; });
    return loginInFlight;
  }
  // A single 401 re-authentication is permitted only for explicitly read-only operations.
  async function read(path, options) {
    const token = await accessToken();
    try { return await request(path, { ...options, token }); }
    catch (error) {
      if (!(error instanceof UatError) || error.status !== 401) throw error;
      if (tokenCache?.token === token) tokenCache = undefined;
      return request(path, { ...options, token: await accessToken() });
    }
  }

  async function lookupOffices(pincode) {
    const requested = pin(pincode);
    const result = await read('/v1/pincode-search', { query: { pincode: requested, 'office-type': 'post' } });
    if (!Array.isArray(result)) fail('invalid_office_response');
    return result.filter((item) =>
      item && String(item.pincode) === requested && item.delivery_office_flag === true &&
      typeof item.office_type_code === 'string' && item.office_type_code.trim().length > 0 &&
      item.office_type_code.toUpperCase() !== 'BPO' && /^\d{8}$/.test(String(item.office_id)) &&
      typeof item.office_name === 'string' && item.office_name.trim().length > 0
    ).map((item) => ({ officeId: String(item.office_id), name: item.office_name, officeType: item.office_type_code, pincode: requested }));
  }

  async function previewTariff(input = {}) {
    const service = input.service;
    if (!['SP_INLAND_DOC', 'SP_INLAND_PARCEL', 'BUSINESS_PARCEL'].includes(service)) fail('invalid_service');
    const weight = positiveInt(input.weightGrams, 35000, 'invalid_weight');
    // UAT doc is ambiguous at exactly 500g, and SP tariff picks subtype
    // from weight. Do not silently quote the wrong subtype.
    if (service === 'SP_INLAND_DOC' && weight >= 500 ||
        service === 'SP_INLAND_PARCEL' && weight <= 500) fail('ambiguous_speed_post_subtype');
    const doc = service === 'SP_INLAND_DOC';
    const bp = service === 'BUSINESS_PARCEL';
    const query = {
      'product-code': bp ? 'BP' : 'SP',
      weight, 'source-pincode': pin(input.sourcePincode), 'destination-pincode': pin(input.destinationPincode),
      length: dimension(input.lengthCm, doc ? 1 : 14, doc ? 42 : 150),
      width: dimension(input.widthCm, doc ? 1 : 9, doc ? 29 : 150),
      height: dimension(input.heightCm, 1, doc ? 2 : 150),
    };
    if (input.insuranceValue !== undefined) {
      if (!Number.isSafeInteger(input.insuranceValue) || input.insuranceValue < 0) fail('invalid_insurance');
      query[bp ? 'ins' : 'INS'] = input.insuranceValue;
    }
    if (input.pod !== undefined) {
      if (bp || typeof input.pod !== 'boolean') fail('unsupported_pod');
      query.POD = input.pod ? 'YES' : 'NO';
    }
    const result = await read(bp ? '/v1/business-parcel-tariff/calculate' : '/v1/speed-post/tariffs', { query });
    if (result?.success !== true || result.product_code !== service || result.currency !== 'INR' ||
        typeof result.final_amount !== 'number' || !Number.isFinite(result.final_amount) || result.final_amount < 0) fail('invalid_tariff_response');
    return { service, currency: 'INR', amount: result.final_amount };
  }

  async function trackArticles(articleNumbers) {
    if (!Array.isArray(articleNumbers) || articleNumbers.length < 1 || articleNumbers.length > 500 ||
        !articleNumbers.every((v) => typeof v === 'string' && /^[A-Z]{2}\d{9}IN$/.test(v)) ||
        new Set(articleNumbers).size !== articleNumbers.length) fail('invalid_tracking_batch');
    // Read operation despite POST: a later role/ownership-checked caller must
    // provide only article numbers belonging to the configured UAT account.
    const result = await read('/v1/tracking/bulk', { method: 'POST', body: { bulk: articleNumbers } });
    if (result?.success !== true || !Array.isArray(result.data)) fail('invalid_tracking_response');
    return result.data.filter((item) => articleNumbers.includes(item?.booking_details?.article_number));
  }
  return Object.freeze({ lookupOffices, previewTariff, trackArticles });
}
module.exports = { createIndiaPostUatClient, UatError };
