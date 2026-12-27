import type {Firestore,Transaction,DocumentData} from 'firebase-admin/firestore';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
// Future linked replacements are created only together with a default-denied
// server receipt and immutable inverse link on the cancelled original.
// A marker on a client-created sale alone is never sufficient.
export async function trustedInvoiceReplacement(db:Firestore,tx:Transaction,saleId:string,sale:DocumentData):Promise<'ordinary'|'verified'|'invalid'>{
 if(!Object.hasOwn(sale,'invoiceReplacement'))return 'ordinary';
 const x=sale.invoiceReplacement;
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='originalInvoiceNo,originalSaleId,receiptId,version'||x.version!==1||!id(x.originalSaleId)||x.originalSaleId===saleId||typeof x.originalInvoiceNo!=='string'||!x.originalInvoiceNo.trim()||typeof x.receiptId!=='string'||!/^[a-f0-9]{64}$/.test(x.receiptId))return 'invalid';
 const [receipt,original]=await Promise.all([tx.get(db.doc('paidExhibitionReplacementReceipts/'+x.receiptId)),tx.get(db.doc('sales/'+x.originalSaleId))]);
 const r=receipt.data(),o=original.data();
 if(!r||r.status!=='committed'||!Array.isArray(r.replacements)||r.replacements.length<1||r.replacements.length>10||!o||o.status!=='cancelled'||o.cancellationId!==x.originalSaleId||o.invoiceNo!==x.originalInvoiceNo||o.replacementSaleId!==saleId||o.replacementInvoiceNo!==sale.invoiceNo||o.replacementReceiptId!==x.receiptId||sale.channel!=='exhibition'||sale.transactionChannel!=='exhibition'||o.channel!=='store'||o.total!==sale.total||o.paidAmount!==sale.paidAmount||o.paymentMode!=='UPI'||sale.paymentMode!=='UPI')return 'invalid';
 const matches=r.replacements.filter((row:any)=>row.replacementSaleId===saleId&&row.originalSaleId===x.originalSaleId&&row.originalInvoiceNo===x.originalInvoiceNo&&row.replacementInvoiceNo===sale.invoiceNo);
 return matches.length===1?'verified':'invalid';
}
