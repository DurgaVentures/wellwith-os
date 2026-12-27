type Row=Record<string,any>;
type Entry={id:string;data:Row};
type Price={productId:string;productName:string;segment:'retail'|'b2b';unit:'pack'|'piece';unitLabel:string;pricePaise:number;date:string;invoiceNo:string;source:'wellwith'|'vyapar';channel:string;quantity:number;timestamp:number;returnNote:string};
type ReturnEvidence={productIds:Set<string>;unknown:boolean;stockQty:Map<string,number>;proven:boolean};
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const date=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:'';
const id=(v:unknown):v is string=>typeof v==='string'&&!!v&&v.length<=150&&!v.includes('/');
const channels=new Set(['store','exhibition','online','b2b']);
const stamp=(v:any)=>typeof v?.toMillis==='function'?v.toMillis():0;
const unitPrice=(v:unknown)=>positive(v)&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<0.00001?Math.round(v*100):0;
// Only the verified customer's exact linked invoice records; never mobile-only,
// order duplicates, converted piece prices, or promotional base prices.
export function summarizeLastActualPrices(customerId:string,sales:Entry[],history:Entry[],returnEvidence:ReadonlyMap<string,ReturnEvidence>){
 const selected=new Map<string,{row:Price;ambiguous:boolean}>();
 let excluded=0;
 const numberCounts=new Map<string,number>();
 for(const {data:v} of sales)if(v.customerId===customerId&&typeof v.invoiceNo==='string'&&v.invoiceNo)numberCounts.set(v.invoiceNo,(numberCounts.get(v.invoiceNo)??0)+1);
 function add(row:Price){
  const key=JSON.stringify([row.productId,row.segment,row.unit]),old=selected.get(key);
  const order=old?row.date.localeCompare(old.row.date):1;
  const rank=order||(!old?1:row.timestamp&&old.row.timestamp?Math.sign(row.timestamp-old.row.timestamp):0);
  if(!old||rank>0)selected.set(key,{row,ambiguous:false});
  else if(rank===0&&row.pricePaise!==old.row.pricePaise)old.ambiguous=true;
 }
 for(const {id:saleId,data:v} of sales){
  if(v.customerId!==customerId)continue;
  const channel=String(v.channel??v.transactionChannel??'').toLowerCase(),day=date(v.saleDate),total=Number(v.total??v.subtotal??0);
  if(v.status!=='completed'||!channels.has(channel)||!day||typeof v.invoiceNo!=='string'||!v.invoiceNo||
    numberCounts.get(v.invoiceNo)!==1||
    !(v.paymentStatus==='paid'||(total>0&&Number(v.paidAmount)>=total))||!Array.isArray(v.items)){excluded++;continue;}
  for(const item of v.items){
   if(!id(item.productId)||item.isFree===true||item.lineType==='free_item'||!positive(item.quantity))continue;
   const pricePaise=unitPrice(item.unitPrice),unit=item.saleUnit??(channel==='online'&&v.source==='customer_store_order'&&id(v.sourceOrderId)?'pack':'');
   if(!pricePaise||!['pack','piece'].includes(unit))continue;
   if(!positive(item.lineTotal)||Math.abs(Math.round(item.quantity*pricePaise)-Math.round(item.lineTotal*100))>1)continue;
   const evidence=returnEvidence.get(saleId),related=!!evidence&&(evidence.unknown||evidence.productIds.has(item.productId));
   const unique=v.items.filter((i:any)=>i.productId===item.productId).length===1,returned=evidence?.stockQty.get(item.productId)??0;
   const quantityProven=related&&evidence?.proven&&!evidence.unknown&&unique&&positive(item.stockQuantity)&&positive(returned)&&returned<=item.stockQuantity+0.00000001;
   if(quantityProven&&Math.abs(returned-item.stockQuantity)<0.00000001)continue;
   const returnNote=related?(quantityProven?'Partial return recorded':'Return evidence · billed price only; exact retained quantity unverified'):'';
   add({productId:item.productId,productName:String(item.productName??item.name??item.productId),segment:channel==='b2b'?'b2b':'retail',unit,unitLabel:String(item.unit??unit),pricePaise,date:day,invoiceNo:v.invoiceNo,source:'wellwith',channel,quantity:item.quantity,timestamp:stamp(v.createdAt),returnNote});
  }
 }
 for(const {data:v} of history){
  if(v.customerId!==customerId||v.source!=='vyapar'||v.kind!=='purchase'||v.priceEligible!==true||v.fullyPaid!==true||!id(v.productId)||!positive(v.paidQuantity)||!Number.isSafeInteger(v.unitPricePaise)||v.unitPricePaise<=0||!v.matchedUnit||!v.sourceUnit||!date(v.date)||v.date>'2026-12-25'||!channels.has(v.sourceChannel)||(v.segment==='b2b')!==(v.sourceChannel==='b2b')||!['b2b','retail'].includes(v.segment))continue;
  // Reviewed eligible Vyapar mapping represents a sellable master unit (pack
  // including single bottles); never reinterpret historical loose/unknown units.
  add({productId:v.productId,productName:String(v.productName??v.productId),segment:v.segment,unit:'pack',unitLabel:String(v.sourceUnit),pricePaise:v.unitPricePaise,date:v.date,invoiceNo:String(v.invoiceNo??''),source:'vyapar',channel:v.sourceChannel,quantity:v.paidQuantity,timestamp:0,returnNote:''});
 }
 const rows=[...selected.values()].filter(x=>!x.ambiguous).map(({row:{timestamp,...row}})=>row).sort((a,b)=>b.date.localeCompare(a.date)||a.productName.localeCompare(b.productName)||a.segment.localeCompare(b.segment)||a.unit.localeCompare(b.unit));
 return {rows,excludedInvoices:excluded,ambiguousPrices:[...selected.values()].filter(x=>x.ambiguous).length};
}
