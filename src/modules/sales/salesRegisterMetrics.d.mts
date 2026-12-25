export const channels: string[];
export type RegisterWindow={today:string;monthStart:string;monthLabel:string};
export function indiaSaleWindow(now?:Date):RegisterWindow;
export type RegisterMetricRow={status?:unknown;saleDate?:unknown;channel?:unknown;total?:unknown;subtotal?:unknown;paymentMode?:unknown;paidAmount?:unknown;netBalanceDue?:unknown;balanceDue?:unknown;creditNoteAmount?:unknown;paymentBreakdown?:unknown};
export type RegisterSummary={todayGross:number;monthGross:number;todayCount:number;monthCount:number;cash:number;upi:number;card:number;other:number;unclassified:number;due:number;unknownPaidCount:number;invalidCount:number};
export function summarizeSales(rows: RegisterMetricRow[], window:RegisterWindow):Record<string,RegisterSummary>;
export function formatRegisterMoney(valuePaise:number):string;
