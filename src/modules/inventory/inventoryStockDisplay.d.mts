export function validPiecesPerPack(value:unknown,piecePrice:unknown):number|null;
export function formatStockQuantity(value:number):string;
export function stockQuantityLabel(value:number,unit?:string,divisor?:number|null):string;
export type StockBatchIdentity={id:string;productId:string;productName:string;sku:string;batchNo:string;expiryDate:string;remainingQty:number};
export type StockProductIdentity={id:string;sku:string;name:string;unit:string;piecesPerPack?:number|null};
export type StockDisplayGroup<B>={key:string;id:string;name:string;sku:string;unit:string;divisor:number|null;rows:B[];quantity:number;expiredCount:number;nearExpiryCount:number;status:string};
export function groupStockBatches<B extends StockBatchIdentity>(rows:B[],products:StockProductIdentity[],statusFor:(b:B)=>string):StockDisplayGroup<B>[];
