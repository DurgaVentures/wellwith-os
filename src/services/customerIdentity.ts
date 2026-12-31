/** Shared customer identity rules used by Customer CRM and CRM & Leads. */
import type { CustomerAcquisitionChannel } from '../../functions/src/customerLists/customerCrmSegment';
export { customerAcquisitionSegment, customerCrmSegment } from '../../functions/src/customerLists/customerCrmSegment';
export type { CustomerAcquisitionChannel } from '../../functions/src/customerLists/customerCrmSegment';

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

