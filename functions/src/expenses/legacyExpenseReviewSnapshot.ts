/** Exact reviewed source snapshot for a genuinely unversioned legacy expense.
 * A successful prior update timestamp is never ignored. Raw values remain
 * in the existing authorized screen and server; the request and receipt use a digest.
 */
const PREFIX='legacy-review-v1:';
const fields=['expenseNo','expenseDate','businessUnit','category','categoryId','subcategory','allocationType','description','exhibitionId','exhibitionName','totalAmount','amountEntered','taxableAmount','paidAmount','outstandingAmount','paymentStatus','supplierInvoiceNo','paymentReference','attachmentUrl','vendorName','createdBy','createdByName','reviewStatus','reviewNote','updatedAt','createdAt'] as const;
export function legacyExpenseReviewSnapshot(record:Record<string,unknown>):string|null{
 if(record.updatedAt!=null||record.createdAt!=null||typeof record.totalAmount!=='number'||!Number.isFinite(record.totalAmount)||record.totalAmount<0)return null;
 const rows:unknown[][]=[];
 for(const key of fields){
  const v=record[key],present=Object.prototype.hasOwnProperty.call(record,key);
  if(v!=null&&!(typeof v==='string'&&v.length<=4096)&&!(typeof v==='number'&&Number.isFinite(v))&&typeof v!=='boolean')return null;
  rows.push([key,present,v??null]);
 }
 const token=PREFIX+JSON.stringify(rows);
 return token.length<=16000?token:null;
}
export function isLegacyExpenseReviewDigest(value:unknown):value is string{
 return typeof value==='string'&&/^legacy-sha256:[a-f0-9]{64}$/.test(value);
}
