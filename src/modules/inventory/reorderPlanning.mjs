/** @param {number} value */
const roundUp = value => Math.max(0, Math.ceil(Number.isFinite(value) ? value : 0));

/**
 * @param {Array<{id:string,status:string,items:Array<{productId?:string,quantity?:number}>}>} purchaseOrders
 * @param {Array<{id:string,receivedQty:number}>} deliveryProgress
 * @param {Array<{id:string,receivedQty:number}>} goodsReceiptProgress
 */
export function buildIncomingStockByProduct(purchaseOrders, deliveryProgress, goodsReceiptProgress) {
  /** @type {Map<string, number>} */
  const delivery = new Map();
  for (const row of Array.isArray(deliveryProgress) ? deliveryProgress : []) delivery.set(String(row.id), Math.max(0, Number(row.receivedQty) || 0));
  /** @type {Map<string, number>} */
  const goodsReceived = new Map();
  for (const row of Array.isArray(goodsReceiptProgress) ? goodsReceiptProgress : []) goodsReceived.set(String(row.id), Math.max(0, Number(row.receivedQty) || 0));
  /** @type {Map<string, {deliveredPendingGr:number,pendingDelivery:number,poCount:number}>} */
  const totals = new Map();
  for (const po of Array.isArray(purchaseOrders) ? purchaseOrders : []) {
    if (!['issued', 'partially_received', 'received'].includes(String(po.status || '').toLowerCase())) continue;
    (Array.isArray(po.items) ? po.items : []).forEach((line, index) => {
      const productId = String(line?.productId ?? '');
      const ordered = Math.max(0, Number(line?.quantity) || 0);
      if (!productId || !Number.isFinite(ordered) || ordered <= 0) return;
      const key = `${po.id}_${index}`;
      const delivered = Math.min(ordered, delivery.get(key) ?? 0);
      const goodsReceivedQty = Math.min(delivered, goodsReceived.get(key) ?? 0);
      const deliveredPendingGr = Math.max(0, delivered - goodsReceivedQty);
      const pendingDelivery = Math.max(0, ordered - delivered);
      if (deliveredPendingGr + pendingDelivery <= 0) return;
      const row = totals.get(productId) ?? { deliveredPendingGr: 0, pendingDelivery: 0, poCount: 0 };
      row.deliveredPendingGr += deliveredPendingGr;
      row.pendingDelivery += pendingDelivery;
      row.poCount += 1;
      totals.set(productId, row);
    });
  }
  return totals;
}

/**
 * @param {Array<{id:string,name:string,sku:string,unit:string,reorderLevel:number,purchaseCost:number}>} products
 * @param {Map<string, {net90?:number}>} demandByProduct
 * @param {(productId:string)=>number} availableForProduct
 * @param {Map<string, {deliveredPendingGr:number,pendingDelivery:number,poCount:number}>} incomingByProduct
 * @param {number} [horizonDays=30]
 */
export function buildReorderPlan(products, demandByProduct, availableForProduct, incomingByProduct, horizonDays = 30) {
  const horizon = [15, 30, 45, 60].includes(Number(horizonDays)) ? Number(horizonDays) : 30;
  return (Array.isArray(products) ? products : []).map(product => {
    const demand = demandByProduct?.get(product.id);
    const dailyVelocity = Math.max(0, Number(demand?.net90 ?? 0) / 90);
    const available = Math.max(0, Number(availableForProduct(product.id)) || 0);
    const inbound = incomingByProduct?.get(product.id) ?? { deliveredPendingGr: 0, pendingDelivery: 0, poCount: 0 };
    const deliveredPendingGr = Math.max(0, Number(inbound.deliveredPendingGr) || 0);
    const pendingDelivery = Math.max(0, Number(inbound.pendingDelivery) || 0);
    const incoming = deliveredPendingGr + pendingDelivery;
    const target = Math.max(Math.max(0, Number(product.reorderLevel) || 0), dailyVelocity * horizon);
    const recommendedQty = roundUp(target - available - incoming);
    return {
      ...product, dailyVelocity, available, deliveredPendingGr, pendingDelivery, incoming,
      poCount: Math.max(0, Number(inbound.poCount) || 0), target, recommendedQty,
      estimatedCost: recommendedQty * Math.max(0, Number(product.purchaseCost) || 0),
      daysCover: dailyVelocity > 0 ? available / dailyVelocity : null
    };
  }).filter(row => row.dailyVelocity > 0 || Number(row.reorderLevel) > 0 || row.incoming > 0)
    .sort((a, b) => Number(a.recommendedQty === 0) - Number(b.recommendedQty === 0) || (a.daysCover ?? 999999) - (b.daysCover ?? 999999));
}
