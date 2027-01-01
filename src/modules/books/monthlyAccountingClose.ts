/** January 2027 financial close preview. Never reads or posts earlier journals.
 * Uses existing Books journal projections, not a second ledger. All amounts in paise. */
export const ACCOUNTING_START_MONTH='2027-01';
export type MonthLine={accountCode:string;accountName:string;accountType:string;debit:number;credit:number};
export type MonthEntry={id:string;date:string;reference:string;source:string;lines:MonthLine[]};
type Amounts={debit:number;credit:number;name:string;type:string};
const validDate=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const paise=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-5?Math.round(v*100):null;
export function indiaBusinessDate(now=Date.now()){
 const parts=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));
 return ['year','month','day'].map(k=>parts.find(p=>p.type===k)!.value).join('-');
}
export function monthlyAccountingClose(entries:MonthEntry[],month:string,asOf:string){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<ACCOUNTING_START_MONTH||!validDate(asOf)||month>asOf.slice(0,7))throw Error('Choose January 2027 or a later month up to today.');
 const byId=new Map<string,number>(),selected=entries.filter(e=>validDate(e.date)&&e.date.slice(0,7)===month&&e.date<=asOf);
 for(const e of selected)byId.set(e.id,(byId.get(e.id)??0)+1);
 const accounts=new Map<string,Amounts>(),sources=new Map<string,number>(),exceptions:{reference:string;reason:string}[]=[],sales=new Set<string>(),costs=new Set<string>(),costBySale=new Map<string,number>();
 let debit=0,credit=0,accepted=0;
 for(const e of selected){
  const ref=e.reference||e.id;
  if(!e.id||byId.get(e.id)!==1){exceptions.push({reference:ref,reason:'Duplicate journal identity; all copies held.'});continue;}
  if(!e.lines?.length){exceptions.push({reference:ref,reason:'No journal lines.'});continue;}
  const candidate=new Map<string,Amounts>();let dr=0,cr=0,ok=true;
  for(const l of e.lines){const d=paise(l.debit),c=paise(l.credit),prior=candidate.get(l.accountCode),known=accounts.get(l.accountCode);
   if(d===null||c===null||d>0&&c>0||!/^\d{4}$/.test(l.accountCode)||!['Asset','Liability','Equity','Income','Expense'].includes(l.accountType)||prior&&prior.type!==l.accountType||known&&known.type!==l.accountType){ok=false;break;}
   dr+=d;cr+=c;const a=prior??{debit:0,credit:0,name:l.accountName,type:l.accountType};a.debit+=d;a.credit+=c;candidate.set(l.accountCode,a);
  }
  if(!ok||!Number.isSafeInteger(dr)||!Number.isSafeInteger(cr)||dr!==cr||dr<=0){exceptions.push({reference:ref,reason:'Invalid or unbalanced journal; not included.'});continue;}
  if(!Number.isSafeInteger(debit+dr)||!Number.isSafeInteger(credit+cr))throw Error('Ledger amount exceeds supported range.');
  debit+=dr;credit+=cr;accepted++;sources.set(e.source,(sources.get(e.source)??0)+1);
  for(const [code,a] of candidate){const b=accounts.get(code)??{debit:0,credit:0,name:a.name,type:a.type};b.debit+=a.debit;b.credit+=a.credit;accounts.set(code,b);}
  if(e.source==='POS sale'&&candidate.has('4000')&&e.reference)sales.add(e.reference);
  if(e.source==='COGS'&&candidate.has('5000')&&e.reference){costs.add(e.reference);const c=candidate.get('5000')!;costBySale.set(e.reference,(costBySale.get(e.reference)??0)+c.debit-c.credit);}
 }
 const balance=(code:string)=>{const x=accounts.get(code);return x?x.debit-x.credit:0;};
 const netRevenue=-balance('4000')-balance('4050'),cogs=balance('5000'),grossProfit=netRevenue-cogs;
 const expenses=[...accounts.entries()].filter(([code,a])=>a.type==='Expense'&&code!=='5000').map(([code,a])=>({code,name:a.name,amountPaise:a.debit-a.credit})).sort((a,b)=>a.code.localeCompare(b.code));
 const operatingExpenses=expenses.reduce((n,a)=>n+a.amountPaise,0);
 const otherIncome=[...accounts.entries()].filter(([code,a])=>a.type==='Income'&&!['4000','4050'].includes(code)).reduce((n,[,a])=>n+a.credit-a.debit,0);
 const recordedProfit=grossProfit+otherIncome-operatingExpenses;
 const missingCosts=[...sales].filter(ref=>!costs.has(ref)).sort();
 const cutoff=month===asOf.slice(0,7)?asOf:month+'-'+String(new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate()).padStart(2,'0');
 return {month,cutoff,selectedCount:selected.length,acceptedCount:accepted,excludedCount:selected.length-accepted,hasActivity:accepted>0,debitPaise:debit,creditPaise:credit,netRevenuePaise:netRevenue,cogsPaise:cogs,grossProfitPaise:grossProfit,grossMargin:netRevenue>0?grossProfit/netRevenue:null,otherIncomePaise:otherIncome,operatingExpensesPaise:operatingExpenses,recordedProfitPaise:recordedProfit,expenses,missingCosts,costBySale:[...costBySale.entries()].map(([reference,paise])=>({reference,paise})),exceptions,sources:[...sources.entries()].map(([source,count])=>({source,count})).sort((a,b)=>a.source.localeCompare(b.source)),status:'provisional' as const};
}
