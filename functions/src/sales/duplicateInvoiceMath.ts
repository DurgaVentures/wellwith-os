// Exact, narrow retry-artifact detector. No database calls or mutation.
type Raw=Record<string,any>;
const paise=(n:unknown):number|null=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&Math.abs(n*100-Math.round(n*100))<1e-4&&Number.isSafeInteger(Math.round(n*100))?Math.round(n*100):null;
function canonical(v:any):any {if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v;}
const equal=(a:any,b:any)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export function duplicateInvoiceCandidate(s:Raw){
 // Only the exact observed two-identical-line retry pattern, with fully paid,
 // one-unit invoice and matching original inclusive 5% GST evidence.
 if(s?.channel!=='exhibition'||s.transactionChannel!=='exhibition'||s.status!=='completed'||s.paymentMode!=='UPI'||s.paymentStatus!=='paid'||paise(s.total)!==75000||paise(s.subtotal)!==75000||paise(s.paidAmount)!==75000||s.balanceDue!==0||(s.netBalanceDue!=null&&s.netBalanceDue!==0)||s.paymentBreakdown||!Array.isArray(s.items)||s.items.length!==2)return null;
 const [i,j]=s.items as Raw[],g=s.gstSnapshot,l=i?.gstSnapshot;
 if(!i||!j||!equal(i,j)||typeof i.productId!=='string'||!i.productId||String(i.sku).toLowerCase()!=='pulp'||i.quantity!==1||i.stockQuantity!==1||i.saleUnit!=='pack'||i.isFree===true||i.lineType!=='sale'||i.gstRate!==5||paise(i.unitPrice)!==75000||paise(i.lineTotal)!==75000||paise(i.costSnapshot?.unitCost)!==40000||paise(i.costSnapshot?.lineCost)!==40000||i.costSnapshot?.source!=='product_master_at_sale')return null;
 if(i.stockFulfilment&&(i.stockFulfilment.status!=='stock_fulfilled'||i.stockFulfilment.allocatedFromStock!==1||i.stockFulfilment.pendingQuantity!==0))return null;
 if(!l||l.calculation!=='inclusive'||l.placeOfSupplyStateCode!=='29'||l.taxType!=='cgst_sgst'||paise(l.taxableValue)!==71429||paise(l.totalTax)!==3571||paise(l.cgst)!==1786||paise(l.sgst)!==1785||paise(l.igst)!==0||paise(l.grossValue)!==75000)return null;
 if(!g||g.version!==1||g.calculation!=='inclusive'||g.sellerStateCode!=='29'||g.placeOfSupplyStateCode!=='29'||g.taxType!=='cgst_sgst'||paise(g.grossValue)!==75000||s.customerStateCode!=='29'||!['taxableValue','totalTax','cgst','sgst','igst'].every(k=>paise(g[k])===2*paise(l[k])!))return null;
 const next={...g,taxableValue:l.taxableValue,totalTax:l.totalTax,cgst:l.cgst,sgst:l.sgst,igst:l.igst,grossValue:l.grossValue};
 return {item:i,gst:next,productCost:400,invoiceTotal:750,oldTax:g.totalTax,newTax:l.totalTax,taxable:l.taxableValue,cgst:l.cgst,sgst:l.sgst};
}
