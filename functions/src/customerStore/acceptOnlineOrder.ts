import {channelWarehouse,canonicalWarehousePair,quantityOfferCode} from '../inventory/channelWarehouse.js';
import { FieldValue, getFirestore, type DocumentData, type DocumentReference, type Firestore } from 'firebase-admin/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import {readOrderContact} from './orderContactSnapshot.js';
import {verifyNewYearCapture} from './newYearStoreOffer.js';
import {validPromotion} from './quantityPricing.js';
import {fullCodAcceptanceProjection} from '../whatsapp/visualFullCodModel.js';
import {visualCheckoutDemoDb} from '../whatsapp/visualCheckoutIntent.js';
import {allowVisualFullCodStaff,verifyStaffFullCodReceipt} from '../whatsapp/visualFullCodStaffRelease.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const STAFF_ROLES = new Set(['super_admin', 'owner', 'manager', 'dispatch', 'inventory_manager']);

function indiaDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function financialYear(date: string): string {
  const [year, month] = date.split('-').map(Number);
  return month >= 4 ? year + '-' + String(year + 1).slice(-2) : (year - 1) + '-' + String(year).slice(-2);
}
function stateCode(value: string): string {
  const key = value.trim().toLowerCase().replace(/\s+/g, ' ');
  const codes: Record<string, string> = {
    'jammu and kashmir':'01','himachal pradesh':'02','punjab':'03','chandigarh':'04','uttarakhand':'05',
    'haryana':'06','delhi':'07','rajasthan':'08','uttar pradesh':'09','bihar':'10','sikkim':'11',
    'arunachal pradesh':'12','nagaland':'13','manipur':'14','mizoram':'15','tripura':'16','meghalaya':'17',
    'assam':'18','west bengal':'19','jharkhand':'20','odisha':'21','chhattisgarh':'22','madhya pradesh':'23',
    'gujarat':'24','dadra and nagar haveli and daman and diu':'26','maharashtra':'27','andhra pradesh':'37',
    'karnataka':'29','goa':'30','lakshadweep':'31','kerala':'32','tamil nadu':'33','puducherry':'34',
    'andaman and nicobar islands':'35','telangana':'36','ladakh':'38'
  };
  const code = codes[key];
  if (!code) throw new HttpsError('failed-precondition', 'The delivery state is not recognised for GST. Correct the customer address before accepting this order.');
  return code;
}

export const acceptPaidOnlineOrder = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  request => {const db=getFirestore();return acceptOnlineOrderCore(request,db,allowVisualFullCodStaff(db));}
);
/** Registered staff capability is restricted to exact signed COD receipts. The isolated demo
 * uses this exact stock/invoice transaction, never production activation. */
export async function rehearseFullCodOnlineAcceptance(db:Firestore,request:CallableRequest<any>){
 if(db!==visualCheckoutDemoDb())throw new HttpsError('failed-precondition','COD acceptance is not released.');
 return acceptOnlineOrderCore(request,db,true);
}
async function acceptOnlineOrderCore(request:CallableRequest<any>,db:Firestore,allowStaffCod:boolean){
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const profile = (await db.collection('users').doc(uid).get()).data();
    const role = String(profile?.role ?? '');
    if (profile?.status !== 'active' || !STAFF_ROLES.has(role)) {
      throw new HttpsError('permission-denied', 'Your staff role cannot accept online orders.');
    }
    const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
    if (!orderId || orderId.includes('/')) throw new HttpsError('invalid-argument', 'Select a valid online order.');

    const orderRef = db.collection('customerStoreOrders').doc(orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) throw new HttpsError('not-found', 'Online order not found.');
    const order = orderSnap.data()!;
    const cod=allowStaffCod&&order.source==='whatsapp_visual_full_cod_checkout';
    const receiptFor=(o:DocumentData)=>{const key=o.visualCheckout?.confirmationDigest;if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw new HttpsError('failed-precondition','COD confirmation receipt is invalid.');return db.collection('automationVisualCodConfirmationReceipts').doc(key);};
    if(cod){if(!['cod_pending_stock_check','accepted'].includes(order.status))throw new HttpsError('failed-precondition','Only a new or already accepted exact COD order is eligible.');verifyStaffFullCodReceipt(orderId,order,(await receiptFor(order).get()).data());fullCodAcceptanceProjection({...order,status:'cod_pending_stock_check'},Math.round(Number(order.total)*100));}
    if (!cod&&(order.payment?.provider !== 'razorpay' || order.payment?.status !== 'captured' ||
        order.status !== 'paid_pending_stock_check')) {
      if (order.invoiceNo && order.saleId && order.status === 'accepted') {
        return { accepted: true, orderId, saleId: String(order.saleId), invoiceNo: String(order.invoiceNo), alreadyAccepted: true };
      }
      throw new HttpsError('failed-precondition', 'Only a newly received, fully paid online order can be accepted.');
    }
    if(cod&&order.status==='accepted'&&order.invoiceNo&&order.saleId)return {accepted:true,orderId,saleId:String(order.saleId),invoiceNo:String(order.invoiceNo),alreadyAccepted:true};
    if (!Array.isArray(order.items) || order.items.length < 1 || order.items.length > 30) {
      throw new HttpsError('failed-precondition', 'The order has no valid items. Contact support before accepting.');
    }

    const date = indiaDate();
    const fy = financialYear(date);
    const sequenceId = 'online_' + fy.replace('-', '_');
    const sequenceRef = db.collection('invoiceSequences').doc(sequenceId);
    const settingsRef = db.collection('businessSettings').doc('invoice');
    const customerRef = db.collection('customers').doc(String(order.customerId ?? ''));
    const saleRef = db.collection('sales').doc('online_' + orderId);
    const dispatchRef = db.collection('dispatchOrders').doc(saleRef.id);
    const productIds = [...new Set(order.items.map((item: any) => String(item.productId ?? '')).filter(Boolean))];
    if (productIds.length !== order.items.length) throw new HttpsError('failed-precondition', 'The order contains duplicate or invalid product lines. Contact support.');
    const productRefs = productIds.map(id => db.collection('products').doc(id));
    const [settingsSnap, ...productSnaps] = await Promise.all([
      settingsRef.get(),
      ...productRefs.map(ref => ref.get())
    ]);
    const settings = settingsSnap.exists ? settingsSnap.data()! : {};
    const prefix = String(settings.onlineInvoicePrefix ?? 'ONL-');
    const sellerStateCode = '29';
    const productData = new Map(productSnaps.map((snap, index) => [productIds[index], snap.data() ?? {}]));
    for (let i = 0; i < productSnaps.length; i++) {
      if (!productSnaps[i].exists || productData.get(productIds[i])?.status !== 'active') {
        throw new HttpsError('failed-precondition', 'A product in this order is no longer active. Resolve the product before accepting.');
      }
    }

    const batchSnapshots = await Promise.all(productIds.map(id => db.collection('posStockBatches').where('productId', '==', id).get()));
    const batchIds = [...new Set(batchSnapshots.flatMap(snap => snap.docs.map(doc => doc.id)))];
    const posRefs = batchIds.map(id => db.collection('posStockBatches').doc(id));
    const inventoryRefs = batchIds.map(id => db.collection('inventoryBatches').doc(id));
    const movementRefs = new Map<string, DocumentReference>();
    for (const id of batchIds) movementRefs.set(id, db.collection('inventoryMovements').doc());

    const preflightWarehouse=(await db.doc('businessSettings/warehouseLocations').get()).data();
    for(const item of order.items)channelWarehouse(preflightWarehouse,'online',item.offerCode);
    await db.runTransaction(async tx => {
      const existing = await tx.get(sequenceRef);
      if (!existing.exists) tx.create(sequenceRef, { series: 'online', financialYear: fy, lastNumber: 0, lastInvoiceNo: '', lastSaleId: '', createdAt: FieldValue.serverTimestamp(), createdBy: uid, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid });
      else if (existing.data()?.series !== 'online' || existing.data()?.financialYear !== fy) throw new HttpsError('failed-precondition', 'The online invoice sequence metadata is inconsistent.');
    });

    await db.runTransaction(async tx => {
      const [freshOrder, sequenceSnap, customerSnap, dispatchSnap, warehouseSnap, ...stockSnaps] = await Promise.all([
        tx.get(orderRef), tx.get(sequenceRef), tx.get(customerRef), tx.get(dispatchRef),tx.get(db.doc('businessSettings/warehouseLocations')),
        ...posRefs.map(ref => tx.get(ref)), ...inventoryRefs.map(ref => tx.get(ref))
      ]);
      if (!freshOrder.exists) throw new HttpsError('not-found', 'Online order no longer exists.');
      const current = freshOrder.data()!;
      if(cod)verifyStaffFullCodReceipt(orderId,current,(await tx.get(receiptFor(current))).data());
      if (current.status === 'accepted' && current.invoiceNo && current.saleId) return;
      if(cod)fullCodAcceptanceProjection(current,Math.round(Number(current.total)*100));
      if (!cod&&(current.status !== 'paid_pending_stock_check' || current.payment?.status !== 'captured')) {
        throw new HttpsError('failed-precondition', 'This order has changed. Refresh the queue before accepting.');
      }
      const newYearLocks=await verifyNewYearCapture(db,tx,orderId,current,{created_at:Number(current.newYearCaptureAtMs)/1000});
      const newYear=!!newYearLocks;
      if(newYear&&newYearLocks!.some(l=>l.get('state')!=='captured'||l.get('paymentId')!==current.payment?.paymentId))throw new HttpsError('failed-precondition','New Year payment receipt requires review.');
      if (!customerSnap.exists) throw new HttpsError('failed-precondition', 'The customer profile linked to this order no longer exists.');
      if (dispatchSnap.exists && String(dispatchSnap.data()?.saleId ?? '') !== saleRef.id) {
        throw new HttpsError('already-exists', 'A dispatch record already exists for a different sale. Resolve the duplicate before accepting this order.');
      }
      if (!sequenceSnap.exists) throw new HttpsError('failed-precondition', 'The online invoice sequence is not initialized. Contact the administrator.');
      const seq = sequenceSnap.data()!;
      if (seq.series !== 'online' || seq.financialYear !== fy) throw new HttpsError('failed-precondition', 'The online invoice sequence metadata is inconsistent.');
      const lastNumber = Number(seq.lastNumber ?? 0);
      if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) throw new HttpsError('failed-precondition', 'The online invoice sequence is invalid.');
      const nextNumber = lastNumber + 1;
      const invoiceNo = prefix + fy + '/' + String(nextNumber).padStart(6, '0');

      const codProducts=cod?await tx.getAll(...productRefs):[];
      if(cod&&codProducts.some(p=>!p.exists||p.get('status')!=='active'))throw new HttpsError('failed-precondition','COD product is no longer active.');
      const currentProductData=cod?new Map(codProducts.map(p=>[p.id,p.data()!])):productData;
      const posData = new Map<string, DocumentData>();
      const invData = new Map<string, DocumentData>();
      for (let i = 0; i < batchIds.length; i++) {
        const posSnap = stockSnaps[i];
        const invSnap = stockSnaps[batchIds.length + i];
        if (posSnap.exists && invSnap.exists) {
          posData.set(batchIds[i], posSnap.data()!);
          invData.set(batchIds[i], invSnap.data()!);
        }
      }
      const allocations: Array<{batchId:string; productId:string; productName:string; sku:string; batchNo:string; quantity:number; current:number}> = [];
      const procurementShortfalls: Array<{productId:string; productName:string; sku:string; orderedQuantity:number; allocatedQuantity:number; pendingQuantity:number}> = [];
      const saleItems: any[] = [];
      let subtotal = 0;
      let taxableValue = 0, cgst = 0, sgst = 0, igst = 0, totalTax = 0;
      const placeCode = stateCode(String(current.deliveryState ?? ''));
      const intraState = placeCode === sellerStateCode;
      for (const item of current.items as any[]) {
        const productId = String(item.productId);
        const product = currentProductData.get(productId);if(!product)throw new HttpsError('failed-precondition','Order product identity changed.');
        const quantity = Number(item.quantity);
        const unitPrice = Number(item.unitPrice);
        if (!Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(unitPrice) || unitPrice <= 0) {
          throw new HttpsError('failed-precondition', 'An order line has invalid quantity or price.');
        }
        const gross = Math.round(quantity * unitPrice * 100) / 100;
        if (Math.abs(gross - Number(item.lineTotal ?? gross)) > 0.02) throw new HttpsError('failed-precondition', 'Order line totals do not match. Contact support.');
        subtotal += gross;
        if(cod&&(item.pricingBasis!=='cod_mrp'||Number(item.gstRate)!==Number(product.gstRate)||String(item.hsn??'')!==String(product.hsnCode??'')))throw new HttpsError('failed-precondition','COD tax snapshot changed. Review order before acceptance.');
        const rate = Math.max(0, Number(product.gstRate ?? 0));
        const taxable = Math.round((rate > 0 ? gross / (1 + rate / 100) : gross) * 100) / 100;
        const tax = Math.round((gross - taxable) * 100) / 100;
        const lineCgst = rate > 0 && intraState ? Math.round(tax / 2 * 100) / 100 : 0;
        const lineSgst = rate > 0 && intraState ? Math.round((tax - lineCgst) * 100) / 100 : 0;
        const lineIgst = rate > 0 && !intraState ? tax : 0;
        taxableValue += taxable; cgst += lineCgst; sgst += lineSgst; igst += lineIgst; totalTax += tax;
        const promotion=validPromotion(item);
        if(item.pricingBasis==='quantity_offer'&&!promotion&&!newYear)throw new HttpsError('failed-precondition','Quantity offer snapshot needs review; preserve the captured order.');
        saleItems.push({
          productId, sku: String(product.sku ?? item.sku ?? ''), productName: String(product.name ?? item.name ?? ''),
          category: String(product.category ?? ''), subcategory: String(product.subcategory ?? ''),
          hsn: String(cod?item.hsn??'':product.hsnCode??product.hsn??''), unit: String(product.unit ?? 'pcs'), quantity,
          stockQuantity: quantity, saleUnit: 'pack', piecesPerPack: null,
          masterUnitPrice: unitPrice, unitPrice, isFree: false, lineType: 'sale', offerCode: String(item.offerCode ?? ''),
          lineTotal: gross, gstRate: rate, ...(promotion?{pricingBasis:'quantity_offer',quantityPromotion:promotion}:cod?{pricingBasis:'cod_mrp'}:newYear?{pricingBasis:'quantity_offer',offerKind:'new_year_2027'}:{}),
          costSnapshot: { unitCost: Number(product.purchaseCost ?? 0), lineCost: Math.round(quantity * Number(product.purchaseCost ?? 0) * 100) / 100, source: 'product_master_at_sale' },
          gstSnapshot: { calculation: 'inclusive', placeOfSupplyStateCode: placeCode, taxType: rate <= 0 ? 'none' : intraState ? 'cgst_sgst' : 'igst', taxableValue: taxable, cgst: lineCgst, sgst: lineSgst, igst: lineIgst, totalTax: tax, grossValue: gross }
        });
        let needed = quantity;
        const requiredWarehouse=channelWarehouse(warehouseSnap.data(),'online',item.offerCode);
        const candidates = batchIds.map(id => ({id, pos:posData.get(id), inv:invData.get(id)}))
          .filter(b => {
            if (!b.pos || !b.inv || String(b.pos.productId ?? '') !== productId ||
                Number(b.pos.remainingQty ?? 0) <= 0 || Number(b.inv.remainingQty ?? 0) <= 0 ||
                Math.abs(Number(b.pos.remainingQty ?? 0) - Number(b.inv.remainingQty ?? 0)) > 0.0000001 ||
                String(b.pos.status ?? 'active') === 'expired' ||
                (String(b.pos.expiryDate ?? '') && String(b.pos.expiryDate) < date)) return false;
            if(requiredWarehouse)return canonicalWarehousePair(b.inv,b.pos,requiredWarehouse);
            if (item.offerCode === quantityOfferCode) {
              const rawWarehouse = String(b.pos.warehouseType ?? b.pos.warehouseId ?? b.inv.warehouseType ?? b.inv.warehouseId ?? '').toLowerCase().replace(/[^a-z]/g, '');
              return rawWarehouse === 'store' || rawWarehouse.includes('storewarehouse') || rawWarehouse === 'physicalstore';
            }
            return true;
          })
          .sort((a,b) => String(a.pos!.expiryDate || '9999-12-31').localeCompare(String(b.pos!.expiryDate || '9999-12-31')) ||
            String(a.pos!.receivedDate || '').localeCompare(String(b.pos!.receivedDate || '')));
        const orderedQuantity = needed;
        let allocatedQuantity = 0;
        for (const batch of candidates) {
          if (needed <= 0) break;
          const currentQty = Math.min(Number(batch.pos!.remainingQty ?? 0), Number(batch.inv!.remainingQty ?? 0));
          const take = Math.min(currentQty, needed);
          if (take > 0) {
            allocations.push({batchId:batch.id, productId, productName:String(product.name ?? item.name), sku:String(product.sku ?? item.sku ?? ''), batchNo:String(batch.pos!.batchNo ?? ''), quantity:take, current:Number(batch.pos!.remainingQty ?? 0)});
            allocatedQuantity += take;
            needed -= take;
          }
        }
        if (needed > 0) procurementShortfalls.push({
          productId, productName:String(product.name ?? item.name), sku:String(product.sku ?? item.sku ?? ''),
          orderedQuantity, allocatedQuantity, pendingQuantity:needed
        });
      }
      const verifiedTotal = Math.round(subtotal * 100) / 100;
      const codProjection=cod?fullCodAcceptanceProjection(current,Math.round(verifiedTotal*100)):null;
      if (Math.abs(verifiedTotal - Number(current.total ?? 0)) > 0.02 ||
          (!cod&&(current.payment?.status !== 'captured' || !current.payment?.paymentId))) {
        throw new HttpsError('failed-precondition', 'The captured payment and order total do not reconcile.');
      }
      const customer = customerSnap.data()!;
      const customerState = String(current.deliveryState ?? '');
      const shippingAddress = String(current.deliveryAddressLine ?? current.deliveryAddress ?? '');
      const declaredContact=readOrderContact(current);if(declaredContact.kind==='invalid')throw new HttpsError('failed-precondition','Order delivery contact needs review.');
      const callingMobile=declaredContact.kind==='declared'?declaredContact.contact.callingMobile:String(current.customerMobile??customer.mobile??'');
      tx.update(sequenceRef, {lastNumber:nextNumber,lastInvoiceNo:invoiceNo,lastSaleId:saleRef.id,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
      tx.create(saleRef, {
        invoiceNo, invoiceSequenceId:sequenceId, invoiceSequenceNumber:nextNumber,
        channel:'online', transactionChannel:'online', status:'completed',
        ...(codProjection?.sale??{paymentMode:String(current.payment?.method ?? 'UPI').toUpperCase(),paymentStatus:'paid',paidAmount:verifiedTotal,balanceDue:0}), dueDate:'',
        customerId:String(current.customerId), customerType:'online',
        customerName:String(current.deliveryName ?? current.customerName ?? customer.name ?? ''),
        customerMobile:String(current.customerMobile ?? customer.mobile ?? ''),
        customerAlternateMobile:String(customer.alternateMobile ?? ''),
        ...(declaredContact.kind==='declared'?{orderContactDeclared:true,deliveryCallingMobile:callingMobile}:{}),
        customerGstin:String(customer.gstin ?? ''),
        customerAddress:[shippingAddress,current.deliveryCity,customerState,current.deliveryPincode].filter(Boolean).join(', '),
        customerState, customerStateCode:placeCode,
        shippingAddress, shippingCity:String(current.deliveryCity ?? ''), shippingState:customerState,
        shippingPincode:String(current.deliveryPincode ?? ''), shippingPostOffice:String(customer.postOffice ?? ''),
        items:saleItems, subtotal:verifiedTotal, total:verifiedTotal, currency:'INR',
        procurementStatus:procurementShortfalls.length ? 'pending' : 'not_required', procurementShortfalls,
        gstSnapshot:{version:1,calculation:'inclusive',sellerStateCode,placeOfSupplyStateCode:placeCode,taxType:igst>0?'igst':cgst>0||sgst>0?'cgst_sgst':'none',taxableValue,cgst,sgst,igst,totalTax,grossValue:verifiedTotal,capturedAt:FieldValue.serverTimestamp()},
        saleDate:date, invoiceIssueDate:date, invoiceIssuedAt:FieldValue.serverTimestamp(),
        createdAt:FieldValue.serverTimestamp(),createdBy:uid,source:'customer_store_order',
        sourceOrderId:orderId,sourcePaymentId:codProjection?.sale.sourcePaymentId??(cod?null:String(current.payment.paymentId))
      });
      allocations.forEach((allocation,index) => {
        const next = Math.max(0,Math.round((allocation.current-allocation.quantity)*100000000)/100000000);
        const movementRef = movementRefs.get(allocation.batchId)!;
        tx.update(db.collection('inventoryBatches').doc(allocation.batchId), {remainingQty:next,status:next<=0?'depleted':'active',lastMovementId:movementRef.id,lastSaleId:saleRef.id,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
        tx.update(db.collection('posStockBatches').doc(allocation.batchId), {remainingQty:next,status:next<=0?'depleted':'active',lastMovementId:movementRef.id,lastSaleId:saleRef.id,updatedAt:FieldValue.serverTimestamp()});
        tx.create(movementRef, {type:'sales_out',channel:'online',batchId:allocation.batchId,productId:allocation.productId,productName:allocation.productName,sku:allocation.sku,batchNo:allocation.batchNo,quantity:allocation.quantity,movementDate:date,referenceNo:invoiceNo,sourceType:'pos_sale',sourceId:saleRef.id,sourceDocumentNo:invoiceNo,note:'Online customer order accepted',createdAt:FieldValue.serverTimestamp(),createdBy:uid});
      });
      if(!cod)tx.update(customerRef, {lastPurchaseAt:FieldValue.serverTimestamp(),lastPurchaseChannel:'online',lastInvoiceNo:invoiceNo,totalOrders:Number(customer.totalOrders ?? 0)+1,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
      if (!dispatchSnap.exists) {
        tx.create(dispatchRef, {
          saleId: saleRef.id, invoiceNo,
          recipientName: String(current.deliveryName ?? current.customerName ?? customer.name ?? ''),
          recipientMobile: callingMobile,
          addressLine: shippingAddress,
          city: String(current.deliveryCity ?? ''), state: customerState,
          pincode: String(current.deliveryPincode ?? ''),
          postOffice: String(current.deliveryPostOffice ?? customer.postOffice ?? ''),
          postOfficeType: String(current.deliveryPostOfficeType ?? ''),
          postOfficeDeliveryStatus: String(current.deliveryPostOfficeDeliveryStatus ?? ''),
          postOfficeCircle: String(current.deliveryPostOfficeCircle ?? ''),
          postOfficeRegion: String(current.deliveryPostOfficeRegion ?? ''),
          postOfficeDivision: String(current.deliveryPostOfficeDivision ?? ''),
          courier: '', trackingNumber: '', status: 'pending',
          ...(codProjection?.dispatch??{codAmount:0,shippingCharge:0}),
          notes: cod?'Created from accepted unpaid full-COD customer-store order.':newYear?'Include one free New Year gift in the box.':'Created automatically from accepted prepaid customer-store order.',
          ...(newYear?{includeOneFreeNewYearGift:true,packingNote:'Include one free New Year gift in the box.'}:{}),
          rtoReason: '', rtoStatus: 'not_started', rtoTrackingNumber: '',
          rtoReceivedCondition: '', rtoStockDisposition: '', rtoRemarks: '',
          sourceType: 'customer_store_order', sourceOrderId: orderId,
          createdAt: FieldValue.serverTimestamp(), createdBy: uid,
          updatedAt: FieldValue.serverTimestamp(), updatedBy: uid
        });
      }
      tx.update(orderRef, {status:'accepted',invoiceNo,saleId:saleRef.id,procurementStatus:procurementShortfalls.length ? 'pending' : 'not_required',procurementShortfalls,acceptedAt:FieldValue.serverTimestamp(),acceptedBy:uid,staffNote:typeof request.data?.staffNote==='string'?request.data.staffNote.trim().slice(0,500):String(current.staffNote ?? ''),updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
      const historyRef = orderRef.collection('statusHistory').doc();
      tx.create(historyRef,{orderId,...(codProjection?.history??{orderType:'paid_online_order',previousStatus:'paid_pending_stock_check'}),status:'accepted',invoiceNo,actorUid:uid,actorRole:role,createdAt:FieldValue.serverTimestamp()});
    });
    const finalSnap = await orderRef.get();
    const finalData = finalSnap.data()!;
    return {accepted:true,orderId,saleId:String(finalData.saleId ?? saleRef.id),invoiceNo:String(finalData.invoiceNo ?? ''),alreadyAccepted:finalData.status==='accepted' && finalData.acceptedBy!==uid};
}
