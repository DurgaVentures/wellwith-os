import type { Firestore, Transaction, DocumentData, DocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';

export type ComboRule={ campaignId:string;triggerProductId:string;recommendedProductId:string };
/** The production checkout pricing calculation, extracted without changing eligibility or price selection. The optional transaction is for staff-assisted draft pricing only. */
export async function priceCustomerCart(db:Firestore,customerId:string,customer:DocumentData,productSnaps:DocumentSnapshot[],quantities:ReadonlyMap<string,number>,comboRule:ComboRule|null,tx?:Transaction){
    const mobile = String(customer.mobileNormalized ?? customer.mobile ?? '').replace(/\D/g, '');
    const normalizedMobile = mobile.length === 12 && mobile.startsWith('91') ? mobile.slice(2) : mobile;
    const mobileCandidates = [...new Set([normalizedMobile, normalizedMobile ? `+91${normalizedMobile}` : '', normalizedMobile ? `91${normalizedMobile}` : '', normalizedMobile ? `0${normalizedMobile}` : ''].filter(Boolean))];
    const read = (q:FirebaseFirestore.Query) => tx ? tx.get(q) : q.get();
    const saleQueries = [
      read(db.collection('sales').where('customerId', '==', customerId).limit(100)),
      ...mobileCandidates.map(value => read(db.collection('sales').where('customerMobile', '==', value).limit(100))),
      read(db.collection('customerStoreOrders').where('customerId', '==', customerId).limit(100))
    ];
    const saleSnapshots = await Promise.all(saleQueries);
    const salesById = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const snapshot of saleSnapshots) {
      for (const saleDoc of snapshot.docs) {
        const sale = saleDoc.data();
        const saleMobile = String(sale.customerMobile ?? '').replace(/\D/g, '');
        const normalizedSaleMobile = saleMobile.length === 12 && saleMobile.startsWith('91') ? saleMobile.slice(2) : saleMobile;
        if (String(sale.customerId ?? '') === customerId || (normalizedMobile.length === 10 && normalizedSaleMobile === normalizedMobile)) salesById.set(saleDoc.id, saleDoc);
      }
    }
    const orderedSales = [...salesById.values()].sort((left, right) => {
      const stamp = (snapshot: FirebaseFirestore.QueryDocumentSnapshot) => {
        const data = snapshot.data();
        const created = data.createdAt?.toDate?.()?.getTime?.();
        if (Number.isFinite(created)) return created;
        const parsed = Date.parse(String(data.saleDate ?? ''));
        return Number.isFinite(parsed) ? parsed : 0;
      };
      return stamp(right) - stamp(left);
    });
    const latestPurchasePriceByProduct = new Map<string, { price: number; timestamp: number }>();
    const recordLatestItems = (items: any[], timestamp: number) => {
      for (const item of items) {
        const productId = String(item.productId ?? item.id ?? '');
        const rawUnitPrice = Number(item.unitPrice ?? 0);
        const unitPrice = String(item.saleUnit ?? 'pack') === 'piece'
          ? rawUnitPrice * Math.max(1, Number(item.piecesPerPack ?? 1)) : rawUnitPrice;
        if (!productId || item.isFree === true || item.lineType === 'free_item' ||
            !Number.isFinite(unitPrice) || unitPrice <= 0) continue;
        const previous = latestPurchasePriceByProduct.get(productId);
        if (!previous || timestamp > previous.timestamp) latestPurchasePriceByProduct.set(productId, { price: unitPrice, timestamp });
      }
    };
    for (const saleDoc of orderedSales) {
      const sale = saleDoc.data();
      const channel = String(sale.channel || sale.transactionChannel || '').toLowerCase();
      const paymentStatus = String(sale.paymentStatus ?? '').toLowerCase();
      const total = Number(sale.total ?? sale.subtotal ?? 0);
      const paidAmount = Number(sale.paidAmount ?? 0);
      const fullyPaid = paymentStatus === 'paid' || (total > 0 && paidAmount >= total);
      if (sale.status !== 'completed' || channel === 'b2b' || !fullyPaid || !Array.isArray(sale.items)) continue;
      const created = sale.createdAt?.toDate?.()?.getTime?.();
      const parsed = Date.parse(String(sale.saleDate ?? ''));
      recordLatestItems(sale.items, Number.isFinite(created) ? created : Number.isFinite(parsed) ? parsed : 0);
    }
    for (const orderDoc of saleSnapshots[saleSnapshots.length - 1]?.docs ?? []) {
      const order = orderDoc.data();
      if (!['paid_pending_stock_check', 'completed', 'delivered'].includes(String(order.status ?? '').toLowerCase()) ||
          String(order.payment?.status ?? '').toLowerCase() !== 'captured' || !Array.isArray(order.items)) continue;
      const created = order.createdAt?.toDate?.()?.getTime?.();
      recordLatestItems(order.items, Number.isFinite(created) ? created : 0);
    }
    const items = productSnaps.map(snap => {
      const p = snap.data();
      const quantity = quantities.get(snap.id)!;
      const onlinePrice = Number(p?.onlinePrice ?? 0);
      const minimumOnlinePrice = Math.max(0, Number(p?.minimumOnlinePrice ?? 0) || 0);
      const previousPurchase = latestPurchasePriceByProduct.get(snap.id);
      const previousPurchasePrice = previousPurchase?.price;
      const hasPurchasePrice = Number.isFinite(previousPurchasePrice) && Number(previousPurchasePrice) > 0;
      const isComboProduct = Boolean(comboRule && [comboRule.triggerProductId, comboRule.recommendedProductId].includes(snap.id));
      if (isComboProduct && (!Number.isFinite(minimumOnlinePrice) || minimumOnlinePrice <= 0)) {
        throw new HttpsError('failed-precondition', String(p?.name ?? 'A combo product') + ' does not have a valid minimum selling price configured in Product Master.');
      }
      const unitPrice = isComboProduct ? minimumOnlinePrice : Math.max(hasPurchasePrice ? Number(previousPurchasePrice) : onlinePrice, minimumOnlinePrice);
      if (!snap.exists || p?.status !== 'active' || !Number.isFinite(unitPrice) || unitPrice <= 0) {
        throw new HttpsError('failed-precondition', 'A product is unavailable for online purchase.');
      }
      return { productId: snap.id, sku: String(p?.sku ?? ''), name: String(p?.name ?? ''), hsn: String(p?.hsn ?? ''), gstRate: Math.max(0, Number(p?.gstRate ?? 0)), quantity, unitPrice, lineTotal: Math.round(unitPrice * 100) * quantity / 100, pricingBasis: isComboProduct ? 'combo_minimum_selling_price' : hasPurchasePrice ? 'latest_customer_purchase_price' : 'product_master_online_price', minimumOnlinePrice, ...(isComboProduct && comboRule ? { comboCampaignId: comboRule.campaignId } : {}) };
    });
    return items;
}
