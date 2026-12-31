/** Canonical Customer CRM classification shared by the UI and private
 * customer-wide broadcast review. Assigned channel wins; legacy fallback is
 * classification only and never writes or infers messaging permission. */
export type CustomerAcquisitionChannel='store'|'online'|'b2b'|'exhibition';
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

export function customerCrmSegment(input:{crmSegmentChannel?:unknown;acquisitionChannel?:unknown;acquisitionSource?:unknown;type?:unknown;lastInvoiceNo?:unknown}):CustomerAcquisitionChannel {
 const assigned=String(input.crmSegmentChannel??'').trim().toLowerCase();
 if(assigned==='store'||assigned==='online'||assigned==='b2b'||assigned==='exhibition')return assigned;
 // Exact CustomerMaster mapping: acquisitionChannel || acquisitionSource,
 // retail default, and historical EX- invoice fallback when no prior channel.
 return customerAcquisitionSegment({acquisitionChannel:String(input.acquisitionChannel||input.acquisitionSource||''),type:input.type??'retail',lastInvoiceNo:String(input.lastInvoiceNo??'')});
}
