/** Shared customer identity rules used by Customer CRM and CRM & Leads. */
export type CustomerAcquisitionChannel = 'store' | 'online' | 'b2b' | 'exhibition';

export function normalizeIndianMobile(value: unknown): string {
  let mobile = String(value ?? '').replace(/\D/g, '');
  if (mobile.length === 12 && mobile.startsWith('91')) mobile = mobile.slice(2);
  if (mobile.length === 11 && mobile.startsWith('0')) mobile = mobile.slice(1);
  return mobile;
}

export function acquisitionChannelForLead(source: unknown, customerType: unknown): CustomerAcquisitionChannel {
  const leadSource = String(source ?? '').trim().toLowerCase();
  const type = String(customerType ?? '').trim().toLowerCase();
  if (leadSource === 'exhibition' || leadSource === 'exhibitions') return 'exhibition';
  if (type === 'b2b') return 'b2b';
  if (type === 'online' || /online|website|whatsapp|instagram|facebook|digital|meta/.test(leadSource)) return 'online';
  return 'store';
}

/**
 * Primary acquisition channel is immutable once known. Legacy records without
 * acquisition metadata use the least-surprising historical fallback.
 */
export function customerAcquisitionSegment(input: {
  acquisitionChannel?: unknown;
  acquisitionSource?: unknown;
  source?: unknown;
  type?: unknown;
  lastInvoiceNo?: unknown;
}): CustomerAcquisitionChannel {
  const explicit = String(input.acquisitionChannel ?? '').trim() || String(input.acquisitionSource ?? '').trim();
  const normalizedExplicit = explicit.toLowerCase();
  if (normalizedExplicit === 'exhibition' || normalizedExplicit === 'exhibitions' || normalizedExplicit.includes('exhibition')) return 'exhibition';
  if (normalizedExplicit === 'b2b' || normalizedExplicit.includes('wholesale') || normalizedExplicit.includes('retailer')) return 'b2b';
  if (normalizedExplicit === 'online' || /website|whatsapp|d2c|online|instagram|facebook|digital|meta/.test(normalizedExplicit)) return 'online';
  if (normalizedExplicit === 'store' || normalizedExplicit === 'retail') return 'store';
  // Only use legacy hints when the original acquisition channel is absent.
  const source = String(input.source ?? '').trim().toLowerCase();
  if (/exhibition/.test(source) || String(input.lastInvoiceNo ?? '').toUpperCase().startsWith('EX-')) return 'exhibition';
  const type = String(input.type ?? '').trim().toLowerCase();
  if (type === 'b2b') return 'b2b';
  if (type === 'online') return 'online';
  if (/online|website|whatsapp|d2c|instagram|facebook|digital|meta/.test(source)) return 'online';
  return 'store';
}
