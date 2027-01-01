// Report by the immutable event ID. Legacy names, dates and venues are display
// evidence only: a record without a known ID belongs to the historical bucket.
export const ALL_EXHIBITIONS = '__all_exhibitions_report__';
export const UNASSIGNED_EXHIBITION = '__unassigned_exhibition_report__';
export type ReportEvent = {id:string;eventName:string;isPosConfig?:boolean};
export type ReportSale = {id:string;exhibitionId?:string;channel:string;status:string;total:number};
export type ReportExpense = {id:string;exhibitionId?:string;businessUnit:string;totalAmount:number};
const amount=(n:unknown)=>Number.isFinite(Number(n))?Number(n):0;
export function buildExhibitionReportGroups<S extends ReportSale,E extends ReportExpense>(events:ReportEvent[],sales:S[],expenses:E[]){
 const canonical=events.filter(e=>!e.isPosConfig);
 const ids=new Set(canonical.map(e=>e.id));
 const key=(r:{exhibitionId?:string})=>typeof r.exhibitionId==='string'&&ids.has(r.exhibitionId)?r.exhibitionId:UNASSIGNED_EXHIBITION;
 const groups=[...canonical.map(e=>({id:e.id,eventName:e.eventName,sales:[] as S[],expenses:[] as E[]})),{id:UNASSIGNED_EXHIBITION,eventName:'Unassigned / historical',sales:[] as S[],expenses:[] as E[]}];
 const byId=new Map(groups.map(g=>[g.id,g]));
 for(const sale of sales)if(sale.channel==='exhibition'&&sale.status?.toLowerCase()==='completed')byId.get(key(sale))!.sales.push(sale);
 for(const expense of expenses)if(expense.businessUnit==='exhibition')byId.get(key(expense))!.expenses.push(expense);
 return groups.map(g=>({...g,bills:g.sales.length,revenue:g.sales.reduce((sum,s)=>sum+amount(s.total),0),expenseTotal:g.expenses.reduce((sum,e)=>sum+amount(e.totalAmount),0)}));
}
