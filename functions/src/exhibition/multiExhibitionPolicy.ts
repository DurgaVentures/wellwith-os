// Canonical location identity and event-context rules shared by exhibition
// management and the existing POS. No replacement invoice series or stock ledger.
export interface ExhibitionIdentity {
  eventName: string;
  venue: string;
  city: string;
  state: string;
  startDate: string;
  endDate: string;
}
export const normalizeEventText = (value: unknown) =>
  typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() : '';
export function exhibitionIdentity(value: Partial<ExhibitionIdentity>): string[] {
  return [normalizeEventText(value.eventName), normalizeEventText(value.venue),
    normalizeEventText(value.city), normalizeEventText(value.state || 'Karnataka'),
    String(value.startDate ?? ''), String(value.endDate ?? '')];
}
export function sameExhibitionLocation(a: Partial<ExhibitionIdentity>, b: Partial<ExhibitionIdentity>): boolean {
  const x = exhibitionIdentity(a), y = exhibitionIdentity(b);
  return x.every((value, i) => value === y[i]);
}
export interface EventWindow { startDate: string; endDate: string; }
export function validEventDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}
export function validEventWindow<T extends Partial<EventWindow>>(event: T): event is T & EventWindow {
  return validEventDate(event.startDate) && validEventDate(event.endDate) && event.startDate <= event.endDate;
}
export function overlappingExhibitionWindows(a: EventWindow, b: EventWindow): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}
export interface EventContext extends EventWindow {
  id: string; status: string; staffUids?: readonly string[];
  closedAt?: unknown; closedBy?: unknown; stockReconciliation?: unknown;
}
export function isExhibitionLive(event: EventContext, today: string): boolean {
  return event.status === 'active' && validEventWindow(event) && validEventDate(today) &&
    event.startDate <= today && today <= event.endDate &&
    event.closedAt === undefined && event.closedBy === undefined && event.stockReconciliation === undefined;
}
export const exhibitionManagementRoles = new Set(['super_admin','owner','manager']);
export const exhibitionPosRoles = new Set(['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']);
export function resolveExhibitionForStaff(events: readonly EventContext[], uid: string, role: string, today: string, pinnedEventId?: string) {
  const live = events.filter(e => isExhibitionLive(e, today));
  const management = exhibitionManagementRoles.has(role);
  const eligible = exhibitionPosRoles.has(role) ? live.filter(e => management || e.staffUids?.includes(uid)) : [];
  // Existing cart/held bills never silently switch to another venue, even if
  // the operator has since been reassigned. Return the original ID and block.
  if (pinnedEventId) {
    return {eventId:pinnedEventId, eligibleIds:eligible.map(e=>e.id), blocked:!eligible.some(e=>e.id===pinnedEventId)};
  }
  return {eventId:eligible.length===1?eligible[0].id:null, eligibleIds:eligible.map(e=>e.id), blocked:eligible.length===0};
}
