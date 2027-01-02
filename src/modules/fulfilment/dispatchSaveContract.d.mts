export function dispatchSaveFields(sale:{id:string;invoiceNo:string},draft:object,trackingNumber:string):Record<string,unknown> & {saleId:string;invoiceNo:string;status:string;courier:string;trackingNumber:string};
export function dispatchComparable(data:object):string;
export function dispatchRevision(data:object):string;
export function dispatchSaveDisposition(expected:object|null,actual:object|null,desired:object):'already'|'write'|'stale';
export function rtoComparable(data:object):string;
