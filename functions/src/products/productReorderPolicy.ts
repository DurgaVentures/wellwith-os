/** Optional product-level CRM follow-up cadence. Omission preserves old clients
 * and selected legacy policy; explicit null disables this product. */
export const PRODUCT_REORDER_MIN_DAYS=1;
export const PRODUCT_REORDER_MAX_DAYS=365;
export function validProductReorderDays(value:unknown):value is number|null {
 return value===null||(typeof value==='number'&&Number.isSafeInteger(value)&&value>=PRODUCT_REORDER_MIN_DAYS&&value<=PRODUCT_REORDER_MAX_DAYS);
}
export function configuredProductReorderDays(product:Record<string,unknown>|undefined,legacyDays:number|null):number|null {
 if(!product||product.status!=='active')return null;
 if(!Object.hasOwn(product,'reorderDays'))return validProductReorderDays(legacyDays)?legacyDays:null;
 return validProductReorderDays(product.reorderDays)?product.reorderDays:null;
}
