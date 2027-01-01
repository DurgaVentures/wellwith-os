/** January-forward GSTR-1 SALES workpaper, not a portal submission.
 * Exact posted invoice tax snapshots only; never uses current Product Master
 * to retroactively fill tax facts. Unclassified invoices are entirely held. */
export type GstSource={id:string;data:Record<string,unknown>};
type Money={taxable:number;cgst:number;sgst:number;igst:number;tax:number;gross:number};
type HsnLine=Money&{hsn:string;uqc:string;quantityMilli:number;rate:number;description:string;category:'B2B'|'B2C'};
type Invoice=Money&{number:string;date:string;gstin:string;place:string;category:'B2B'|'B2CL'|'B2CS';lines:HsnLine[]};
export function gstIndiaDate(now=Date.now()){const parts=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));return ['year','month','day'].map(k=>parts.find(p=>p.type===k)!.value).join('-');}
const start='2027-01-01',normal=(v:unknown)=>typeof v==='string'?v.trim():'';
const validDate=(v:unknown):string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v?v:'';
const paise=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-5?Math.round(v*100):null;
const milli=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0&&Number.isSafeInteger(Math.round(v*1000))&&Math.abs(v*1000-Math.round(v*1000))<1e-5?Math.round(v*1000):null;
const obj=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
const gstinPattern=/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[A-Z0-9]$/;
const validState=(s:string)=>/^\d{2}$/.test(s)&&Number(s)>=1&&Number(s)<=38;
const uqcAliases:Record<string,string>={pcs:'PCS',piece:'PCS',pieces:'PCS',pac:'PAC',pack:'PAC',packs:'PAC',btl:'BTL',bottle:'BTL',bottles:'BTL',nos:'NOS',number:'NOS',numbers:'NOS',kgs:'KGS',kg:'KGS',kilogram:'KGS',gms:'GMS',g:'GMS',gram:'GMS',ltr:'LTR',l:'LTR',litre:'LTR',mlt:'MLT',ml:'MLT',millilitre:'MLT'};
export const resolveDraftUqc=(v:unknown)=>uqcAliases[normal(v).toLowerCase()]??'';
const zero=():Money=>({taxable:0,cgst:0,sgst:0,igst:0,tax:0,gross:0});
const add=(a:Money,b:Money)=>{for(const k of ['taxable','cgst','sgst','igst','tax','gross'] as const){if(k in b){const n=a[k]+b[k];if(!Number.isSafeInteger(n))throw Error('Workpaper amount exceeds safe precision.');a[k]=n;}}};
function snapshotMoney(s:Record<string,unknown>|null):Money|null{
 if(!s||s.calculation!=='inclusive')return null;const a=paise(s.taxableValue),b=paise(s.cgst),c=paise(s.sgst),d=paise(s.igst),e=paise(s.totalTax),f=paise(s.grossValue);
 if(a===null||b===null||c===null||d===null||e===null||f===null||a+e!==f||b+c+d!==e)return null;
 return {taxable:a,cgst:b,sgst:c,igst:d,tax:e,gross:f};
}
const same=(a:Money,b:Money)=>(Object.keys(a) as (keyof Money)[]).every(k=>a[k]===b[k]);
const inMonth=(value:unknown,month:string,end:string)=>{const d=validDate(value);return d>=start&&d.slice(0,7)===month&&d<=end;};
export function januaryGstr1Inputs(sales:GstSource[],credits:GstSource[]){
 return {sales:sales.filter(r=>validDate(r.data.invoiceIssueDate)>=start||validDate(r.data.saleDate)>=start),credits:credits.filter(r=>validDate(r.data.returnDate)>=start)};
}
export function buildJanuaryGstr1SalesWorkpaper(input:{sales:GstSource[];credits:GstSource[]},month:string,end:string,sellerGstin:string,sellerState:string,hsnDigits:4|6){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<'2027-01'||!inMonth(end,month,end)||![4,6].includes(hsnDigits))throw Error('Choose January 2027 onward and a current period.');
 const source=januaryGstr1Inputs(input.sales,input.credits),selected=source.sales.filter(r=>inMonth(r.data.invoiceIssueDate,month,end)||!validDate(r.data.invoiceIssueDate)&&inMonth(r.data.saleDate,month,end));
 const issues:{invoice:string;reason:string}[]=[],invoices:Invoice[]=[],counts=new Map<string,number>(),documents=new Map<string,{series:string;issued:number;cancelled:number;first:string;last:string}>();
 for(const r of selected){const n=normal(r.data.invoiceNo);counts.set(n,(counts.get(n)??0)+1);}
 const sellerOk=gstinPattern.test(sellerGstin)&&validState(sellerState)&&sellerGstin.slice(0,2)===sellerState;
 for(const r of selected){
  const v=r.data,number=normal(v.invoiceNo),issue=validDate(v.invoiceIssueDate),sale=validDate(v.saleDate),snapshot=obj(v.gstSnapshot),reason=(x:string)=>issues.push({invoice:number||r.id,reason:x});
  if(!number||counts.get(number)!==1||!issue||issue!==sale||!sellerOk){reason('Invoice number/date, duplicate identity or seller GSTIN requires review.');continue;}
  const series=number.split(/[0-9]/)[0]||'Unclassified',d=documents.get(series)??{series,issued:0,cancelled:0,first:number,last:number};d.issued++;if(number.localeCompare(d.first)<0)d.first=number;if(number.localeCompare(d.last)>0)d.last=number;if(v.status==='cancelled')d.cancelled++;documents.set(series,d);
  if(v.status==='cancelled'){reason('Cancelled document included in series review only. Verify statutory cancellation treatment.');continue;}
  if(v.status!=='completed'){reason('Invoice is not a completed posted sale.');continue;}
  const place=normal(snapshot?.placeOfSupplyStateCode),gstin=normal(v.customerGstin).toUpperCase(),invoiceMoney=snapshotMoney(snapshot);
  if(!snapshot||snapshot.version!==1||normal(snapshot.sellerStateCode)!==sellerState||!validState(place)||normal(v.customerStateCode)!==place||!invoiceMoney||paise(v.total)!==invoiceMoney.gross){reason('Immutable invoice tax totals or place of supply are missing or inconsistent.');continue;}
  if(gstin&&(!gstinPattern.test(gstin)||gstin.slice(0,2)!==place)){reason('Recipient GSTIN or place of supply needs accountant review.');continue;}
  const items=Array.isArray(v.items)?v.items:[],lines:HsnLine[]=[],total=zero();let invalid='';
  for(const item of items){const l=obj(item);if(!l){invalid='Invalid item snapshot.';break;}const hsn=normal(l.hsn),uqc=resolveDraftUqc(l.unit),q=milli(l.quantity),rate=l.gstRate,s=obj(l.gstSnapshot),m=snapshotMoney(s);
   if(!/^\d{4}(?:\d{2}){0,2}$/.test(hsn)||hsn.length<hsnDigits||!uqc||q===null){invalid='Missing invoice-time HSN, UQC or quantity; no Product Master fallback.';break;}
   if(typeof rate!=='number'||!Number.isFinite(rate)||rate<=0||rate>100||l.isFree===true||l.lineType==='free_item'||!m||m.gross===0){invalid='Free, nil/exempt, special supply or missing line tax snapshot requires classification.';break;}
   if(normal(s?.placeOfSupplyStateCode)!==place||paise(l.lineTotal)!==m.gross||Math.abs(Math.round(m.taxable*rate/100)-m.tax)>1||(sellerState===place?(m.igst!==0||Math.abs(m.cgst-m.sgst)>1||normal(s?.taxType)!=='cgst_sgst'):(m.cgst!==0||m.sgst!==0||m.igst!==m.tax||normal(s?.taxType)!=='igst'))){invalid='Line tax, place or saved rounding inconsistent.';break;}
   add(total,m);lines.push({...m,hsn,uqc,quantityMilli:q,rate,description:normal(l.productName),category:gstin?'B2B':'B2C'});
  }
  if(invalid||!lines.length||!same(total,invoiceMoney)){reason(invalid||'Sum of immutable item tax facts does not match the invoice.');continue;}
  invoices.push({...invoiceMoney,number,date:issue,gstin,place,category:gstin?'B2B':place!==sellerState&&invoiceMoney.gross>10000000?'B2CL':'B2CS',lines});
 }
 const summary=new Map<string,HsnLine>(),salesByKind={B2B:zero(),B2CL:zero(),B2CS:zero()};
 for(const i of invoices){add(salesByKind[i.category],i);for(const l of i.lines){const key=[l.category,l.hsn,l.uqc,l.rate].join('|');const prior=summary.get(key)??{...l,...zero(),quantityMilli:0};add(prior,l);prior.quantityMilli+=l.quantityMilli;summary.set(key,prior);}}
 const credits=source.credits.filter(r=>inMonth(r.data.returnDate,month,end));
 for(const r of credits)issues.push({invoice:normal(r.data.creditNoteNo)||r.id,reason:'Credit note: reconcile original invoice and statutory reporting period before final HSN/GSTR-1 totals.'});
 return {month,end,scope:'sales_before_credit_notes' as const,selectedInvoices:selected.length,validatedInvoices:invoices.length,pendingCreditNotes:credits.length,issueCount:issues.length,issues,hsnRows:[...summary.values()].sort((a,b)=>a.category.localeCompare(b.category)||a.hsn.localeCompare(b.hsn)||a.uqc.localeCompare(b.uqc)||a.rate-b.rate),invoices,salesByKind,documents:[...documents.values()].sort((a,b)=>a.series.localeCompare(b.series)),status:'draft_for_review' as const};
}
