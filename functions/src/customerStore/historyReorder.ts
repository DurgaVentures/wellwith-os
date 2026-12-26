/** Reorder hints are derived from exact, currently sellable catalogue IDs.
 * A historical name, price, SKU or arbitrary document ID is never used as a
 * substitute for a valid product reference. These hints do not price orders.
 */
export function historicalReorderProductId(
  sale:Record<string,unknown>, item:Record<string,unknown>, currentProducts:ReadonlySet<string>
):string|null{
  const channel=String(sale.channel??sale.transactionChannel??'').toLowerCase();
  const total=Number(sale.total??sale.subtotal??0),paid=Number(sale.paidAmount??0);
  const settled=String(sale.paymentStatus??'').toLowerCase()==='paid'||(Number.isFinite(total)&&total>0&&Number.isFinite(paid)&&paid>=total);
  if(sale.status!=='completed'||!['store','exhibition','online'].includes(channel)||!settled)return null;
  const quantity=Number(item.quantity??item.qty??0),unitPrice=Number(item.unitPrice??item.price??0),lineTotal=Number(item.lineTotal??item.total??item.amount??0);
  if(item.isFree===true||item.lineType==='free_item'||!Number.isSafeInteger(quantity)||quantity<=0||!((Number.isFinite(unitPrice)&&unitPrice>0)||(Number.isFinite(lineTotal)&&lineTotal>0)))return null;
  const productId=typeof item.productId==='string'?item.productId.trim():'';
  const legacyId=typeof item.id==='string'?item.id.trim():'';
  // An explicit product reference is authoritative. If two different active
  // catalogue IDs appear on the same row, do not offer a guessed reorder.
  if(productId&&legacyId&&productId!==legacyId&&currentProducts.has(legacyId))return null;
  const candidate=productId||legacyId;
  return candidate&&currentProducts.has(candidate)?candidate:null;
}
