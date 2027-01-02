// Read-only ledger values. Keep credits separate from outstanding invoice
// balances; only completed invoices contribute to amounts recoverable.
type LedgerSale = {customerId:string;customerMobile:string;status:string;paymentMode:string;total:number;paidAmount:number;balanceDue:number;creditNoteAmount:number;customerCreditBalance:number};
type LedgerCustomer = {id:string;name:string;mobile:string;mobileNormalized:string;gstin:string;city:string};

export function normalizedMobile(s:string){let v=s.replace(/\D/g,'');if(v.startsWith('91')&&v.length===12)v=v.slice(2);if(v.startsWith('0')&&v.length===11)v=v.slice(1);return v;}
export function belongsToCustomer(s:LedgerSale,c:LedgerCustomer){return s.customerId===c.id || (!!s.customerMobile && normalizedMobile(s.customerMobile)===c.mobileNormalized);}
export function paidAmount(s:LedgerSale){
  if(Number.isFinite(s.paidAmount)) return Math.max(0,Number(s.paidAmount));
  return s.paymentMode.toLowerCase()==='credit'?0:s.total;
}
export function balanceDue(s:LedgerSale){
  if(Number.isFinite(s.balanceDue)) return Math.max(0,Number(s.balanceDue));
  const revisedTotal=Math.max(0,s.total-Math.max(0,s.creditNoteAmount||0));
  return Math.max(0,revisedTotal-paidAmount(s));
}
export function customerCredit(s:LedgerSale){
  if(Number.isFinite(s.customerCreditBalance)) return Math.max(0,Number(s.customerCreditBalance));
  const revisedTotal=Math.max(0,s.total-Math.max(0,s.creditNoteAmount||0));
  return Math.max(0,paidAmount(s)-revisedTotal);
}
export const hasOutstanding=(amount:number)=>amount>0.009;

// Use the existing ID-or-normalized-mobile match without multiplying the
// customer's invoice when both match. Build once, across all loaded invoices.
export function customerOutstandingIndex(customers:readonly LedgerCustomer[],sales:readonly LedgerSale[]){
  const balances=new Map(customers.map(c=>[c.id,0]));
  const mobileMatches=new Map<string,string[]>();
  for(const customer of customers){const ids=mobileMatches.get(customer.mobileNormalized)??[];ids.push(customer.id);mobileMatches.set(customer.mobileNormalized,ids);}
  for(const sale of sales){
    if(sale.status.toLowerCase()!=='completed')continue;
    const due=balanceDue(sale);
    if(!Number.isFinite(due)||due<=0)continue;
    const matches=new Set<string>();
    if(balances.has(sale.customerId))matches.add(sale.customerId);
    if(sale.customerMobile)for(const id of mobileMatches.get(normalizedMobile(sale.customerMobile))??[])matches.add(id);
    for(const id of matches)balances.set(id,(balances.get(id)??0)+due);
  }
  return balances;
}
export function filterLedgerCustomers<T extends LedgerCustomer>(customers:readonly T[],outstanding:ReadonlyMap<string,number>,duesOnly:boolean,search:string){
  const term=search.trim().toLowerCase();
  const rows=customers.filter(c=>(!duesOnly||hasOutstanding(outstanding.get(c.id)??0))&&`${c.name} ${c.mobile} ${c.gstin} ${c.city}`.toLowerCase().includes(term));
  if(duesOnly)rows.sort((a,b)=>(outstanding.get(b.id)??0)-(outstanding.get(a.id)??0)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  return rows;
}
