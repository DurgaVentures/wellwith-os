import type { QueryDocumentSnapshot, DocumentData } from 'firebase-admin/firestore';

export function historyDate(value: unknown): string {
  try {
    const raw = value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function' ? value.toDate() : value;
    if (typeof raw !== 'string' && !(raw instanceof Date)) return '';
    const date = raw instanceof Date ? raw : new Date(raw);
    return Number.isFinite(date.getTime()) ? date.toISOString() : '';
  } catch { return ''; }
}
function money(value: unknown) { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; }
function label(value: unknown) { return typeof value === 'string' ? value : ''; }
function date(data: DocumentData) {
  return historyDate(data.invoiceIssuedAt) || historyDate(data.createdAt) || historyDate(data.invoiceDate) || historyDate(data.date);
}
type HistoryItem = {id:string;kind:'sale'|'app_order'|'reorder';invoiceNo:string;channel:string;total:number;status:string;paymentStatus:string;createdAt:string};

/** One read-only row per bill or unlinked order, never infer a link from names,
 * phone aliases, or a coincidentally matching amount. All documents already
 * belong to the exact verified customer. */
export function buildCustomerOrderHistory(appOrders: QueryDocumentSnapshot[], sales: QueryDocumentSnapshot[], reorders: QueryDocumentSnapshot[]): HistoryItem[] {
  const saleById = new Map(sales.map(doc => [doc.id, doc.data()]));
  const linkedAppOrders = new Set(sales.flatMap(doc => {
    const data=doc.data();
    return data.source === 'customer_store_order' && typeof data.sourceOrderId === 'string' ? [data.sourceOrderId] : [];
  }));
  const items: HistoryItem[] = sales.map(doc => {
    const s=doc.data();
    return {id:doc.id,kind:'sale',invoiceNo:label(s.invoiceNo),channel:label(s.channel)||label(s.transactionChannel)||'unknown',total:money(s.total),status:label(s.status),paymentStatus:label(s.paymentStatus),createdAt:date(s)};
  });
  for (const doc of appOrders) {
    const o=doc.data();
    const linkedSale=typeof o.saleId==='string' ? saleById.get(o.saleId) : undefined;
    if(linkedAppOrders.has(doc.id) || linkedSale?.sourceOrderId===doc.id)continue;
    items.push({id:doc.id,kind:'app_order',invoiceNo:label(o.invoiceNo),channel:'online',total:money(o.total),status:label(o.status),paymentStatus:label(o.payment?.status),createdAt:date(o)});
  }
  for (const doc of reorders) {
    const o=doc.data();
    items.push({id:doc.id,kind:'reorder',invoiceNo:label(o.invoiceNo),channel:o.source==='whatsapp_staff'?'whatsapp':'reorder',total:money(o.total),status:label(o.status),paymentStatus:label(o.paymentStatus)||'not recorded',createdAt:date(o)});
  }
  return items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.kind.localeCompare(b.kind)||a.id.localeCompare(b.id));
}
