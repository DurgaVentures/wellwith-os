/** The public-to-staff register is explicitly allowlisted; never spread a sale,
 * return a Firestore document ID, or include a customer, payment reference or cost.
 * Pure helpers shared by the callable and its security/precision regression tests. */
export const GENERAL_SALES_PAGE_SIZE = 50;
export const GENERAL_SALES_MAX_PAGES = 10;
export const GENERAL_SALES_FIELDS = ['invoiceNo','saleDate','channel','status','paymentMode','total','subtotal'] as const;
const CHANNELS = ['store','exhibition','b2b','online'] as const;
const STATUSES = ['completed','cancelled','void','pending','draft','refunded'] as const;
const MODES: Readonly<Record<string,string>> = Object.freeze({
 cash:'Cash',upi:'UPI',card:'Card','credit card':'Card','debit card':'Card',
 'bank transfer':'Bank transfer',bank_transfer:'Bank transfer',netbanking:'Bank transfer','net banking':'Bank transfer',
 cheque:'Cheque',wallet:'Wallet',split:'Split',credit:'Credit',cod:'COD','cash on delivery':'COD',online:'Online'
});
const code=(x:unknown)=>typeof x==='string'?x.trim().toLowerCase():'';
const safeChoice = (x:unknown,allowed:readonly string[]) => allowed.includes(code(x))?code(x):'other';
export const indiaBusinessDate=(now=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const realDate=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export type GeneralSalesInput={date:string;page:number};
export function parseGeneralSalesInput(value:unknown,today=indiaBusinessDate()):GeneralSalesInput|null {
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const d=value as Record<string,unknown>;
 if(Object.keys(d).sort().join(',')!=='date,page'||!realDate(d.date)||d.date<'2000-01-01'||d.date>today||typeof d.page!=='number'||!Number.isInteger(d.page)||d.page<0||d.page>=GENERAL_SALES_MAX_PAGES)return null;
 return {date:d.date,page:d.page};
}
const paise=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e9&&Number.isSafeInteger(Math.round(v*100))?Math.round(v*100):null;
export type GeneralSalesRow={invoiceNo:string|null;date:string;channel:string;status:string;paymentMode:string;totalPaise:number|null};
/** Legacy/custom references may be malformed or include a name/mobile. Render
 * only known numeric invoice series such as INV-521 and ONL-2026-27/000009. */
export function sanitizeGeneralSale(data:Record<string,unknown>,date:string):GeneralSalesRow {
 const invoice=typeof data.invoiceNo==='string'&&/^(?:INV|EX|ONL|B2B)-(?:\d{4}-\d{2}\/)?\d{1,8}$/.test(data.invoiceNo)?data.invoiceNo:null;
 const mode=code(data.paymentMode);
 return {invoiceNo:invoice,date,channel:safeChoice(data.channel,CHANNELS),status:safeChoice(data.status,STATUSES),
 paymentMode:Object.hasOwn(MODES,mode)?MODES[mode]:'Other / unclassified',totalPaise:paise(data.total)??paise(data.subtotal)};
}
export function generalSalesCompletedTotals(rows:GeneralSalesRow[]){
 let grossPaise=0,count=0,unknown=0;
 for(const row of rows){if(row.status!=='completed')continue;count++;if(row.totalPaise===null){unknown++;continue;}grossPaise+=row.totalPaise;}
 return {grossPaise,count,unknown};
}
