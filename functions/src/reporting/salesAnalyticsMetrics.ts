// Invoice-date reporting, read-only. Amounts are integer paise until display.
export const PAGE_SIZE=250, MAX_PERIOD_ROWS=10000;
const m=(v:unknown)=>String(v??'').trim().toLowerCase(), t=(v:unknown)=>String(v??'');
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null;
// Cap individual persisted values so even a 10,000-record cohort remains safe in paise.
const MAX_PAISE_PER_RECORD=Math.floor(Number.MAX_SAFE_INTEGER/MAX_PERIOD_ROWS);
const roundedCents=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.round(v*100)<=MAX_PAISE_PER_RECORD?Math.round(v*100):null;
const cents=(v:unknown)=>{const rounded=roundedCents(v);if(typeof v!=='number'||rounded===null||Math.abs(v*100-rounded)>Math.max(1e-6,Number.EPSILON*Math.abs(v*100)*8))return null;return rounded;};
function rs(v:number):number;function rs(v:null):null;function rs(v:number|null):number|null;function rs(v:number|null):number|null{return v===null?null:v/100;}
type Raw=Record<string,unknown>;
const asRaw=(v:unknown):Raw=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Raw:{};
export type Range={from:string;to:string};
type CostRecord={purchaseCost:number;piecesPerPack:number};
type CostResult={cost:number|null;unit:number|null;basis:'unknown'|'saved_master'|'saved_unverified'|'current_master'};
type Page<T>={docs:T[];metadata?:{fromCache:boolean}};
type PageOpts={pageSize?:number;maxRows?:number;isCurrent?:()=>boolean;onProgress?:(count:number)=>void};
type AmountStat={amount:number;known:number};
type Group={label:string;amount:number;count:number;unknown:number};
type Product=Group&{key:string;unit:string;units:number};
type Day={key:string;amount:number;count:number;unknown:number};
export function isDateKey(v:unknown):v is string{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;let d=new Date(v+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;}
const shift=(date:string,days:number)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
export function datePreset(preset:string|number,now=new Date()):Range{
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const today=['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value).join('-'), month=today.slice(0,7)+'-01',last=shift(month,-1);
 if(preset==='today')return {from:today,to:today};
 if(preset==='yesterday'){const y=shift(today,-1);return {from:y,to:y};}
 if(preset==='lastMonth')return {from:last.slice(0,7)+'-01',to:last};
 if(preset==='thisMonth')return {from:month,to:today};
 if(preset==='all')return {from:'',to:''};
 if([7,30,90].includes(Number(preset)))return {from:shift(today,1-Number(preset)),to:today};
 throw Error('Unsupported period');
}
export const validRange=({from,to}:Range)=>(!from&&!to)||(isDateKey(from)&&isDateKey(to)&&from<=to);
export async function readPagedSales<T extends {id:string}>(fetchPage:(cursor:T|null,size:number)=>Promise<Page<T>>,{pageSize=PAGE_SIZE,maxRows=MAX_PERIOD_ROWS,isCurrent=()=>true,onProgress=()=>{}}:PageOpts={}):Promise<{docs:T[];complete:boolean;reason:string}|null>{
 const docs:T[]=[],seen=new Set<string>();let cursor:T|null=null;
 if(!Number.isInteger(pageSize)||pageSize<1||!Number.isInteger(maxRows)||maxRows<pageSize)throw Error('Invalid page budget');
 const partial=(reason:string)=>({docs,complete:false,reason});
 while(isCurrent()){
  const size=Math.min(pageSize,maxRows-docs.length+1);
  let page:Page<T>;
  try{page=await fetchPage(cursor,size);}catch(err){if(!isCurrent())return null;if(!docs.length||['permission-denied','firestore/permission-denied','unauthenticated','firestore/unauthenticated'].includes(String((err as {code?:unknown}|null)?.code??'')))throw err;return partial('Later page unavailable. Reconnect and refresh for the full period.');}
  if(!isCurrent())return null;
  if(page.metadata?.fromCache)return partial('Server coverage could not be verified. Refresh online.');
  if(!Array.isArray(page.docs)||page.docs.length>size)return partial('Unexpected page response. Refresh to verify coverage.');
  for(const row of page.docs){
   if(!row||typeof row.id!=='string'||!row.id||seen.has(row.id))return partial('Duplicate cursor during changes. Refresh; duplicate invoices were not counted.');
   if(docs.length===maxRows)return partial('Safety limit reached. Choose a shorter period for complete results.');
   docs.push(row);seen.add(row.id);
  }
  onProgress(docs.length);
  if(page.docs.length<size)return {docs,complete:true,reason:''};
  cursor=page.docs[page.docs.length-1];
 }
 return null;
}
function exactTax(snapshot:unknown,gross:number|null){
 const s=asRaw(snapshot);
 if(s.calculation!=='inclusive'||gross===null)return null;
 const taxable=cents(s.taxableValue),tax=cents(s.totalTax),cgst=cents(s.cgst),sgst=cents(s.sgst),igst=cents(s.igst),g=cents(s.grossValue);
 return taxable===null||tax===null||cgst===null||sgst===null||igst===null||g===null||g!==gross||taxable+tax!==gross||cgst+sgst+igst!==tax?null:{taxable,tax};
}
function tender(v:unknown){switch(m(v)){case 'cash':return 'Cash';case 'upi':return 'UPI';case 'card':case 'credit card':case 'debit card':return 'Card';case 'bank transfer':case 'bank_transfer':case 'netbanking':case 'net banking':return 'Bank transfer';case 'cheque':return 'Cheque';case 'wallet':return 'Wallet';default:return null;}}
export function normalizeSale(id:string,v:Raw){
 const gross=cents(v.total),paid=cents(v.paidAmount),adjusted=Boolean(v.lastCreditNoteId||v.lastSalesReturnId);
 const rawCredit=v.creditNoteAmount,credit=rawCredit==null?(adjusted?null:0):cents(rawCredit);
 const validCredit=credit!==null&&gross!==null&&credit<=gross&&(!adjusted||credit>0)?credit:null;
 const validPaid=paid!==null&&gross!==null&&paid<=gross?paid:null;
 const expected=validPaid!==null&&validCredit!==null?Math.max(0,gross!-validPaid-validCredit):null;
 const rawDue=v.netBalanceDue==null?v.balanceDue:v.netBalanceDue,due=cents(rawDue);
 const conflict=v.netBalanceDue!=null&&v.balanceDue!=null&&cents(v.netBalanceDue)!==cents(v.balanceDue);
 const validDue=!conflict&&expected!==null&&(rawDue==null||due===expected)?expected:null;
 return {id,invoiceNo:t(v.invoiceNo??id),date:isDateKey(v.saleDate)?v.saleDate:'',channel:m(v.channel)||'other',status:m(v.status),paymentMode:t(v.paymentMode??'Not recorded'),customerName:t(v.customerName),gross,credit:validCredit,paid:validPaid,due:validDue,dueDerived:validDue!==null&&rawDue==null,hasReceipt:Boolean(v.lastReceiptId),gst:exactTax(v.gstSnapshot,gross),
  paymentBreakdown:Array.isArray(v.paymentBreakdown)?v.paymentBreakdown.map((raw:unknown)=>{const p=asRaw(raw);return {method:t(p.method),amount:cents(p.amount),reference:t(p.reference)};}):[],
  items:Array.isArray(v.items)?v.items.map((raw:unknown)=>{const i=asRaw(raw);const q=num(i.quantity);return {productId:t(i.productId),productName:t(i.productName),sku:t(i.sku),quantity:q!==null&&q>=0&&q<=1000000000?q:null,lineTotal:cents(i.lineTotal),unitPrice:cents(i.unitPrice),masterUnitPrice:cents(i.masterUnitPrice??i.unitPrice),saleUnit:['pack','piece'].includes(m(i.saleUnit))?m(i.saleUnit):'unknown',piecesPerPack:num(i.piecesPerPack),isFree:i.isFree===true,gstRate:num(i.gstRate),gstSnapshot:exactTax(i.gstSnapshot,cents(i.lineTotal)),costSnapshot:i.costSnapshot&&typeof i.costSnapshot==='object'?asRaw(i.costSnapshot):null};}):[]};
}
export type Sale=ReturnType<typeof normalizeSale>;
function itemCost(i:Sale['items'][number],current:CostRecord|undefined):CostResult{
 if(i.quantity===null||i.quantity<=0)return {cost:null,unit:null,basis:'unknown'};
 if(i.costSnapshot){const value=cents(i.costSnapshot.lineCost),unit=num(i.costSnapshot.unitCost);if(value===null||value<=0||unit===null||unit<=0)return {cost:null,unit:null,basis:'unknown'};
  // POS rounds unit cost to 4 decimals and line cost to 2. Allow only that propagated rounding; correction/online writers round line cost to 2.
  const unrounded=i.quantity*unit,tolerance=.005+i.quantity*.00005+1e-8;
  if(!Number.isFinite(unrounded)||Math.abs(value/100-unrounded)>tolerance)return {cost:null,unit:null,basis:'unknown'};
  return {cost:value,unit,basis:i.saleUnit!=='unknown'&&i.costSnapshot.source==='product_master_at_sale'?'saved_master':'saved_unverified'};}
 if(i.saleUnit==='unknown')return {cost:null,unit:null,basis:'unknown'};
 const pack=num(current?.purchaseCost),divisor=i.saleUnit==='piece'?(i.piecesPerPack!==null&&i.piecesPerPack>1?i.piecesPerPack:num(current?.piecesPerPack)):1;
 if(pack===null||pack<=0||divisor===null||divisor<=0||(i.saleUnit==='piece'&&(!(divisor>1)||!Number.isInteger(divisor))))return {cost:null,unit:null,basis:'unknown'};
 const unit=pack/divisor,value=roundedCents(i.quantity*unit);return value!==null&&value>0?{cost:value,unit,basis:'current_master'}:{cost:null,unit:null,basis:'unknown'};
}
function allocation(row:Sale):{label:string;amount:number}[]{
 if(row.paid===null||row.paid===0)return [];
 if(row.hasReceipt)return [{label:'Method unverified / later receipt',amount:row.paid}];
 if(m(row.paymentMode)==='split'){
 const valid=row.paymentBreakdown.length>0&&row.paymentBreakdown.every(p=>tender(p.method)&&p.amount!==null&&p.amount>0),sum=valid?row.paymentBreakdown.reduce((n,p)=>n+p.amount!,0):0;
 return valid&&sum===row.paid?row.paymentBreakdown.map(p=>({label:tender(p.method)!,amount:p.amount!})):[{label:'Split details unverified',amount:row.paid}];}
 return [{label:tender(row.paymentMode)||'Method unverified / deferred',amount:row.paid}];
}
const stat=():AmountStat=>({amount:0,known:0}),add=(x:AmountStat,v:number|null)=>{if(v!==null&&Number.isSafeInteger(x.amount+v)){x.amount+=v;x.known++;}},moneyStat=(x:AmountStat)=>({amount:rs(x.amount),known:x.known});
export function buildReport(sales:Sale[],currentCosts:Record<string,CostRecord>,{from,to,channel='all'}:Range&{channel:string}){
 const selected=sales.filter(s=>s.date&&(!from||s.date>=from)&&(!to||s.date<=to)&&(channel==='all'||s.channel===channel)),complete=selected.filter(s=>s.status==='completed');
 const gross=stat(),credit=stat(),afterCredit=stat(),paid=stat(),due=stat(),taxExclusive=stat(),tax=stat(),cost=stat(),spread=stat(),proportional=stat();
 let units=0,unknownUnits=0,unknownLineAmounts=0,costGross=0,currentEstimateCount=0,savedCostCount=0,unknownCostCount=0,splitCount=0,splitAmount=0,dueDerived=0;
 const channels=new Map<string,Group>(),payments=new Map<string,{label:string;amount:number;ids:Set<string>}>(),products=new Map<string,Product>(),days=new Map<string,Day>();
 const rows=complete.map(s=>{
 add(gross,s.gross);add(credit,s.credit);add(afterCredit,s.gross!==null&&s.credit!==null?s.gross-s.credit:null);add(paid,s.paid);add(due,s.due);if(s.dueDerived)dueDerived++;
 if(s.gst&&s.credit===0){add(taxExclusive,s.gst.taxable);add(tax,s.gst.tax);}
 const c=channels.get(s.channel)??{label:s.channel,amount:0,count:0,unknown:0};c.count++;if(s.gross===null)c.unknown++;else c.amount+=s.gross;channels.set(s.channel,c);
 const d=days.get(s.date)??{key:s.date,amount:0,count:0,unknown:0};d.count++;if(s.gross===null)d.unknown++;else d.amount+=s.gross;days.set(s.date,d);
 const parts=allocation(s);if(m(s.paymentMode)==='split'){splitCount++;if(parts.every(t=>!t.label.includes('unverified')))splitAmount+=parts.reduce((n,t)=>n+t.amount,0);}
 for(const t of parts){const p=payments.get(t.label)??{label:t.label,amount:0,ids:new Set<string>()};p.amount+=t.amount;p.ids.add(s.id);payments.set(t.label,p);}
 let invoiceCost=0,incomplete=!s.items.length,estimated=false,savedUnverified=false,invoiceUnits=0;
 const items=s.items.map(i=>{
 if(i.quantity===null)unknownUnits++;else{units+=i.quantity;invoiceUnits+=i.quantity;}
 const key=(i.productId||i.sku||i.productName||'unnamed')+'|'+i.saleUnit,p=products.get(key)??{key,label:i.productName||i.sku||'Unnamed product',unit:i.saleUnit,units:0,amount:0,count:0,unknown:0};p.units+=i.quantity??0;p.count++;if(i.lineTotal===null||!Number.isSafeInteger(p.amount+i.lineTotal)){p.unknown++;unknownLineAmounts++;}else p.amount+=i.lineTotal;products.set(key,p);
 const value=itemCost(i,currentCosts[i.productId]);if(value.cost===null)incomplete=true;else invoiceCost+=value.cost;if(value.basis==='current_master')estimated=true;if(value.basis==='saved_unverified')savedUnverified=true;
 return {...i,lineTotal:rs(i.lineTotal),unitPrice:rs(i.unitPrice),masterUnitPrice:rs(i.masterUnitPrice),gstSnapshot:i.gstSnapshot?{totalTax:rs(i.gstSnapshot.tax)}:null,cost:rs(value.cost),unitCost:value.unit,lineSpread:i.lineTotal===null||value.cost===null?null:rs(i.lineTotal-value.cost),costBasis:value.basis};
 });
 if(!Number.isSafeInteger(invoiceCost)||invoiceCost>MAX_PAISE_PER_RECORD)incomplete=true;
 if(incomplete)unknownCostCount++;else if(estimated)currentEstimateCount++;else savedCostCount++;
 const invoiceSpread=!incomplete&&s.gross!==null?s.gross-invoiceCost:null;
 const prop=invoiceSpread!==null&&s.paid!==null&&s.gross!==null&&s.gross>0?Math.round(invoiceSpread*s.paid/s.gross):null;
 if(!incomplete)add(cost,invoiceCost);if(invoiceSpread!==null){add(spread,invoiceSpread);costGross+=s.gross!;}add(proportional,prop);
 return {id:s.id,invoiceNo:s.invoiceNo,date:s.date,channel:s.channel,status:s.status,paymentMode:s.paymentMode,customerName:s.customerName,total:rs(s.gross),credit:rs(s.credit),paid:rs(s.paid),balance:rs(s.due),afterCredit:s.gross===null||s.credit===null?null:rs(s.gross-s.credit),taxExclusive:s.gst&&s.credit===0?rs(s.gst.taxable):null,items,units:invoiceUnits,cost:incomplete?null:rs(invoiceCost),profit:rs(invoiceSpread),margin:invoiceSpread!==null&&s.gross!==null&&s.gross>0?invoiceSpread/s.gross*100:null,realisedProfit:rs(prop),estimated,hasUnknownCost:incomplete,costStatus:incomplete?'Cost incomplete':estimated?'Current master estimate':savedUnverified?'Saved cost · basis unverified':'Bill-time master cost',paymentBreakdown:s.paymentBreakdown.map(p=>({...p,amount:rs(p.amount)}))};
 }).sort((a,b)=>b.date.localeCompare(a.date)||b.invoiceNo.localeCompare(a.invoiceNo,undefined,{numeric:true})||a.id.localeCompare(b.id));
 const arr=<T extends {amount:number}>(map:Map<string,T>)=>[...map.values()].map(r=>({...r,amount:rs(r.amount)}));
 return {rows,count:complete.length,cancelled:selected.filter(s=>['cancelled','canceled'].includes(s.status)).length,otherStatus:selected.filter(s=>!['completed','cancelled','canceled'].includes(s.status)).length,gross:moneyStat(gross),credit:moneyStat(credit),afterCredit:moneyStat(afterCredit),paid:moneyStat(paid),due:moneyStat(due),dueDerived,taxExclusive:moneyStat(taxExclusive),tax:moneyStat(tax),cost:moneyStat(cost),spread:moneyStat(spread),allocatedSpread:moneyStat(proportional),margin:costGross>0?spread.amount/costGross*100:null,currentEstimateCount,savedCostCount,unknownCostCount,units,unknownUnits,unknownLineAmounts,average:gross.known?rs(Math.round(gross.amount/gross.known)):null,splitCount,splitAmount:rs(splitAmount),channels:arr(channels).sort((a,b)=>b.amount-a.amount),payments:[...payments.values()].map(p=>({label:p.label,amount:rs(p.amount),count:p.ids.size})).sort((a,b)=>b.amount-a.amount),products:arr(products),days:[...days.values()].sort((a,b)=>a.key.localeCompare(b.key))};
}
export function trendRows(days:Day[],{from,to,complete,granularity='day'}:Range&{complete:boolean;granularity:'day'|'month'}){
 const map=new Map<string,Day>();for(const d of days){const key=granularity==='month'?d.key.slice(0,7):d.key,row=map.get(key)??{key,count:0,amount:0,unknown:0};row.count+=d.count;row.amount+=d.amount;row.unknown+=d.unknown;map.set(key,row);}
 const first=from||days[0]?.key,last=to||days.at(-1)?.key;
 let filled=false;if(complete&&isDateKey(first)&&isDateKey(last)&&first<=last){if(granularity==='day'){if((Date.parse(last)-Date.parse(first))/86400000<=366){filled=true;for(let d=first;d<=last;d=shift(d,1))if(!map.has(d))map.set(d,{key:d,count:0,amount:0,unknown:0});}}else{const [sy,sm]=first.split('-').map(Number),[ey,em]=last.split('-').map(Number),a=sy*12+sm-1,b=ey*12+em-1;if(b-a<=240){filled=true;for(let k=a;k<=b;k++){const d=Math.floor(k/12)+'-'+String(k%12+1).padStart(2,'0');if(!map.has(d))map.set(d,{key:d,count:0,amount:0,unknown:0});}}}}
 return {filled,rows:[...map.values()].sort((a,b)=>a.key.localeCompare(b.key)).map(r=>({...r,amount:rs(r.amount)}))};
}
