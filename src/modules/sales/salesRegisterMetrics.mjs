// Pure read-only reporting. Business dates are India calendar dates, not browser/UTC dates.
export const channels = ['all','store','exhibition','b2b','online'];
export function indiaSaleWindow(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const part = k => parts.find(p => p.type === k).value;
  const today = `${part('year')}-${part('month')}-${part('day')}`;
  return {today, monthStart: today.slice(0,7)+'-01', monthLabel: new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',month:'long',year:'numeric'}).format(now)};
}
const paise = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && Number.isSafeInteger(Math.round(v*100)) ? Math.round(v*100) : null;
const mode = v => String(v??'').trim().toLowerCase();
const bucket = v => {
  switch(mode(v)) {
    case 'cash': return 'cash';
    case 'upi': return 'upi';
    case 'card': case 'credit card': case 'debit card': return 'card';
    case 'bank transfer': case 'bank_transfer': case 'netbanking': case 'net banking': case 'cheque': case 'wallet': return 'other';
    default: return null;
  }
};
const empty = () => ({todayGross:0,monthGross:0,todayCount:0,monthCount:0,cash:0,upi:0,card:0,other:0,unclassified:0,due:0,unknownPaidCount:0,invalidCount:0});
export function summarizeSales(rows, window) {
  const result = Object.fromEntries(channels.map(c=>[c,empty()]));
  for(const row of rows) {
    if(mode(row.status)!=='completed' || typeof row.saleDate!=='string' || row.saleDate<window.monthStart || row.saleDate>window.today) continue;
    const c = mode(row.channel), targets=[result.all,...(channels.includes(c)&&c!=='all'?[result[c]]:[])];
    const gross=paise(row.total)??paise(row.subtotal);
    if(gross===null){ for(const t of targets)t.invalidCount++; continue; }
    for(const t of targets){t.monthGross+=gross;t.monthCount++;}
    if(row.saleDate!==window.today)continue;
    const payment = mode(row.paymentMode);
    // Never infer collections from the invoice total or a deferred payment method.
    const rawPaid = paise(row.paidAmount);
    const paid = rawPaid!==null && rawPaid<=gross ? rawPaid : null;
    const explicitDue=paise(row.netBalanceDue)??paise(row.balanceDue);
    const credit=paise(row.creditNoteAmount)??0;
    const due = explicitDue!==null && explicitDue<=gross ? explicitDue : paid!==null ? Math.max(0,gross-paid-credit) : null;
    const split={cash:0,upi:0,card:0,other:0,unclassified:0};
    let malformed = paid===null || due===null;
    if(paid!==null && paid>0){
      if(payment==='split'){
        const parts=Array.isArray(row.paymentBreakdown)?row.paymentBreakdown:[];
        const valid=parts.length>0&&parts.every(p=>p&&bucket(p.method)&&paise(p.amount)!==null&&paise(p.amount)>0);
        const total=valid?parts.reduce((sum,p)=>sum+paise(p.amount),0):0;
        if(valid&&total===paid){for(const p of parts)split[bucket(p.method)]+=paise(p.amount);}
        else {split.unclassified+=paid;malformed=true;}
      }else{
        // Credit/COD receipts can be collected later; their tender is not on the invoice.
        const key=bucket(payment);
        if(key)split[key]+=paid;
        else split.unclassified+=paid;
      }
    }
    for(const t of targets){
      t.todayGross+=gross;t.todayCount++;t.due+=due??0;
      for(const key of Object.keys(split))t[key]+=split[key];
      if(malformed)t.unknownPaidCount++;
    }
  }
  return result;
}
export function formatRegisterMoney(valuePaise) {
  return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2}).format(valuePaise/100);
}
