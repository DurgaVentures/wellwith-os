// Values already present in the dispatch form. Blank optional postal metadata
// is valid; do not invent an India Post office or delivery classification.
const text=v=>String(v??'');
const fields=['saleId','invoiceNo','recipientName','recipientMobile','addressLine','city','state','pincode','postOffice','postOfficeType','postOfficeDeliveryStatus','postOfficeCircle','postOfficeRegion','postOfficeDivision','courier','trackingNumber','status','codAmount','shippingCharge','notes','rtoReason','rtoStatus','rtoTrackingNumber','rtoReceivedCondition','rtoStockDisposition','rtoRemarks'];
const trimmed=['recipientName','recipientMobile','addressLine','city','state','pincode','postOffice','postOfficeType','postOfficeDeliveryStatus','postOfficeCircle','postOfficeRegion','postOfficeDivision','courier','notes','rtoReason','rtoTrackingNumber','rtoRemarks'];
export function dispatchSaveFields(sale,draft,trackingNumber){
 const result={saleId:sale.id,invoiceNo:sale.invoiceNo};
 for(const key of trimmed)result[key]=text(draft[key]).trim();
 return {...result,trackingNumber,status:draft.status,codAmount:Number(draft.codAmount||0),shippingCharge:Number(draft.shippingCharge||0),
  rtoStatus:draft.status==='returned'?draft.rtoStatus:(draft.rtoStatus||'not_started'),rtoReceivedCondition:draft.rtoReceivedCondition,rtoStockDisposition:draft.rtoStockDisposition};
}
export function dispatchComparable(data){
 return JSON.stringify(fields.map(k=>k==='codAmount'||k==='shippingCharge'?Number(data[k]??0):k==='rtoStatus'?text(data[k]??'not_started'):k==='status'?text(data[k]??'pending'):text(data[k])));
}
export function dispatchRevision(data){
 const value=data.updatedAt;
 const time=value&&typeof value==='object'&&Number.isFinite(value.seconds)&&Number.isFinite(value.nanoseconds)?[value.seconds,value.nanoseconds]:value&&typeof value.toMillis==='function'?value.toMillis():value??null;
 return JSON.stringify([dispatchComparable(data),time]);
}
export function dispatchSaveDisposition(expected,actual,desired){
 if(actual&&dispatchComparable(actual)===dispatchComparable(desired))return 'already';
 if(!actual&&!expected)return 'write';
 if(actual&&expected&&dispatchRevision(actual)===dispatchRevision(expected))return 'write';
 return 'stale';
}
export function rtoComparable(data){
 return JSON.stringify(['rtoReason','rtoStatus','rtoTrackingNumber','rtoReceivedCondition','rtoStockDisposition','rtoRemarks'].map(k=>text(data[k]??(k==='rtoStatus'?'not_started':''))));
}
