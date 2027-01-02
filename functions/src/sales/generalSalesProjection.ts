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

/** Expanded general view uses existing register filters. Private data must never
 * be searched, even if its value matches the supplied term. */
export const GENERAL_SALES_LIST_FIELDS=[...GENERAL_SALES_FIELDS,'items'] as const;
export const GENERAL_SALES_SUMMARY_FIELDS=[...GENERAL_SALES_FIELDS,'paidAmount','netBalanceDue','balanceDue','creditNoteAmount','paymentBreakdown'] as const;
export const GENERAL_SALES_SUMMARY_MAX_ROWS=3000;
export const GENERAL_SALES_SUMMARY_MAX_DAYS=366;
export type GeneralListInput={action:'list';from:string;to:string;page:number;channel:string;payment:string;status:string;term:string};
export type GeneralSummaryInput={action:'summary';from:string;to:string};
const isRecord=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const boundedDate=(v:unknown,today:string)=>realDate(v)&&v>='2000-01-01'&&v<=today;
const exactKey=(d:Record<string,unknown>,keys:string[])=>Object.keys(d).sort().join(',')===keys.sort().join(',');
const pageOk=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<GENERAL_SALES_MAX_PAGES;
const filterChoice=(v:unknown,allowed:readonly string[])=>typeof v==='string'&&(v==='all'||allowed.includes(v));
const paymentFilters=[...new Set(Object.values(MODES)),'Other / unclassified'];
export function parseGeneralRegisterRequest(v:unknown,today=indiaBusinessDate()):GeneralSalesInput|GeneralListInput|GeneralSummaryInput|null{
 if(!isRecord(v))return null;
 if(v.action==='summary'){
  if(!exactKey(v,['action','from','to'])||!boundedDate(v.from,today)||!boundedDate(v.to,today)||typeof v.from!=='string'||typeof v.to!=='string'||v.from>v.to||(Date.parse(v.to)-Date.parse(v.from))/86400000>=GENERAL_SALES_SUMMARY_MAX_DAYS)return null;
  return {action:'summary',from:v.from,to:v.to};
 }
 if(v.action==='list'){
  if(!exactKey(v,['action','from','to','page','channel','payment','status','term'])||typeof v.from!=='string'||typeof v.to!=='string'||(v.from!==''&&!boundedDate(v.from,today))||(v.to!==''&&!boundedDate(v.to,today))||(v.from!==''&&v.to!==''&&(v.from>v.to||(Date.parse(v.to)-Date.parse(v.from))/86400000>=GENERAL_SALES_SUMMARY_MAX_DAYS))||!pageOk(v.page)||!filterChoice(v.channel,[...CHANNELS,'other'])||!filterChoice(v.payment,paymentFilters)||!filterChoice(v.status,[...STATUSES,'other'])||typeof v.term!=='string'||v.term.length>80||/[\u0000-\u001f\u007f]/.test(v.term))return null;
  return {action:'list',from:v.from,to:v.to,page:v.page,channel:String(v.channel),payment:String(v.payment),status:String(v.status),term:v.term.trim().toLowerCase()};
 }
 return parseGeneralSalesInput(v,today);
}
export type GeneralDetailedRow=GeneralSalesRow&{units:number|null};
export function sanitizeGeneralDetailedSale(data:Record<string,unknown>):GeneralDetailedRow{
 const date=realDate(data.saleDate)?data.saleDate:'';
 let units:number|null=0;
 if(!Array.isArray(data.items)||data.items.length>1000)units=null;
 else for(const line of data.items){
  if(!isRecord(line)||typeof line.quantity!=='number'||!Number.isFinite(line.quantity)||line.quantity<0||line.quantity>1e8){units=null;break;}
  units!+=line.quantity;
 }
 return {...sanitizeGeneralSale(data,date),units:units===null?null:Math.round(units*1e6)/1e6};
}
export function matchesGeneralRegisterFilters(row:GeneralSalesRow,input:GeneralListInput){
 return (!input.term||[row.invoiceNo??'',row.channel].join(' ').toLowerCase().includes(input.term))&&
  (input.channel==='all'||row.channel===input.channel)&&(input.payment==='all'||row.paymentMode===input.payment)&&
  (input.status==='all'||row.status===input.status)&&(!input.from||row.date>=input.from)&&(!input.to||row.date<=input.to);
}

/** Equivalent to the existing salesRegisterMetrics.mjs gross/receipt semantics.
 * Only safe aggregates leave this server; references in tender objects do not. */
export type GeneralRegisterSummary={todayGross:number;monthGross:number;todayCount:number;monthCount:number;cash:number;upi:number;card:number;other:number;unclassified:number;due:number;unknownPaidCount:number;invalidCount:number};
const emptySummary=():GeneralRegisterSummary=>({todayGross:0,monthGross:0,todayCount:0,monthCount:0,cash:0,upi:0,card:0,other:0,unclassified:0,due:0,unknownPaidCount:0,invalidCount:0});
const bucket=(v:unknown):'cash'|'upi'|'card'|'other'|null=>{
 switch(code(v)){
 case 'cash':return 'cash';case 'upi':return 'upi';case 'card':case 'credit card':case 'debit card':return 'card';
 case 'bank transfer':case 'bank_transfer':case 'netbanking':case 'net banking':case 'cheque':case 'wallet':return 'other';default:return null;
 }
};
export function summarizeGeneralSales(rows:Record<string,unknown>[],window:{from:string;to:string}):Record<string,GeneralRegisterSummary>{
 const result:Record<string,GeneralRegisterSummary>=Object.fromEntries(['all',...CHANNELS].map(c=>[c,emptySummary()]));
 for(const row of rows){
  if(code(row.status)!=='completed'||!realDate(row.saleDate)||row.saleDate<window.from||row.saleDate>window.to)continue;
  const c=code(row.channel),targets=[result.all,...(CHANNELS.includes(c as typeof CHANNELS[number])?[result[c]]:[])];
  const gross=paise(row.total)??paise(row.subtotal);
  if(gross===null){for(const t of targets)t.invalidCount++;continue;}
  for(const t of targets){t.monthGross+=gross;t.monthCount++;}
  if(row.saleDate!==window.to)continue;
  const payment=code(row.paymentMode),rawPaid=paise(row.paidAmount),paid=rawPaid!==null&&rawPaid<=gross?rawPaid:null;
  const explicitDue=paise(row.netBalanceDue)??paise(row.balanceDue),credit=paise(row.creditNoteAmount)??0;
  const due=explicitDue!==null&&explicitDue<=gross?explicitDue:paid!==null?Math.max(0,gross-paid-credit):null;
  const split={cash:0,upi:0,card:0,other:0,unclassified:0};
  let malformed=paid===null||due===null;
  if(paid!==null&&paid>0){
   if(payment==='split'){
    const parts=Array.isArray(row.paymentBreakdown)?row.paymentBreakdown:[];
    const valid=parts.length>0&&parts.every(p=>isRecord(p)&&bucket(p.method)&&paise(p.amount)!==null&&paise(p.amount)!>0);
    const total=valid?parts.reduce((sum:number,p:Record<string,unknown>)=>sum+paise(p.amount)!,0):0;
    if(valid&&total===paid){for(const p of parts)split[bucket(p.method)!]+=paise(p.amount)!;}
    else{split.unclassified+=paid;malformed=true;}
   }else{const key=bucket(payment);if(key)split[key]+=paid;else split.unclassified+=paid;}
  }
  for(const t of targets){t.todayGross+=gross;t.todayCount++;t.due+=due??0;for(const k of Object.keys(split) as (keyof typeof split)[])t[k]+=split[k];if(malformed)t.unknownPaidCount++;}
 }
 return result;
}

export function generalListScope(input:GeneralListInput,today=indiaBusinessDate()){
 if(!input.from&&!input.to)return {scopeFrom:'',scopeTo:'',scopeLimited:false};
 const move=(date:string,days:number)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
 if(input.from&&input.to)return {scopeFrom:input.from,scopeTo:input.to,scopeLimited:false};
 if(input.from){const max=move(input.from,GENERAL_SALES_SUMMARY_MAX_DAYS-1);return {scopeFrom:input.from,scopeTo:max<today?max:today,scopeLimited:max<today};}
 const min=move(input.to,-(GENERAL_SALES_SUMMARY_MAX_DAYS-1));return {scopeFrom:min<'2000-01-01'?'2000-01-01':min,scopeTo:input.to,scopeLimited:min>'2000-01-01'};
}
