import {channelWarehouse,canonicalWarehousePair} from '../inventory/channelWarehouse.js';
import { FieldValue, getFirestore, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import {readOrderContact} from './orderContactSnapshot.js';
import {fullCodAcceptanceProjection,readFullCodCollection} from '../whatsapp/visualFullCodModel.js';
import {visualCheckoutDemoDb} from '../whatsapp/visualCheckoutIntent.js';
import {allowVisualFullCodStaff,verifyStaffFullCodReceipt} from '../whatsapp/visualFullCodStaffRelease.js';

const REGION = 'asia-south1';
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const STAFF_ROLES = new Set(['super_admin','owner','manager','dispatch','inventory_manager']);
function iso(value: any): string { return value?.toDate?.()?.toISOString?.() ?? ''; }

/** Dedicated API for prepaid customer-store orders; invoices remain in sales. */
export const manageOnlineOrders = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  request=>{const db=getFirestore();return manageOnlineOrdersCore(request,db,allowVisualFullCodStaff(db));}
);
/** Isolated fixture of the exact registered staff queue. */
export async function rehearseFullCodStaffQueue(db:Firestore,request:CallableRequest<any>){if(db!==visualCheckoutDemoDb())throw new HttpsError('failed-precondition','COD staff queue is not released.');return manageOnlineOrdersCore(request,db,true);}
async function inspectCod(db:Firestore,tx:Transaction,orderId:string,o:DocumentData){
 const key=o.visualCheckout?.confirmationDigest;if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw new HttpsError('failed-precondition','COD receipt invalid.');
 verifyStaffFullCodReceipt(orderId,o,(await tx.get(db.doc('automationVisualCodConfirmationReceipts/'+key))).data());fullCodAcceptanceProjection({...o,status:'cod_pending_stock_check'},Math.round(Number(o.total)*100));return readFullCodCollection(db,tx,orderId,o);
}
async function manageOnlineOrdersCore(request:CallableRequest<any>,db:Firestore,allowStaffCod:boolean){
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    const profile = (await db.collection('users').doc(uid).get()).data();
    const role = String(profile?.role ?? '');
    if (profile?.status !== 'active' || !STAFF_ROLES.has(role)) throw new HttpsError('permission-denied', 'Your staff role cannot manage online orders.');

    const action = String(request.data?.action ?? '');
    if (action === 'list') {
      const snapshot = await db.collection('customerStoreOrders').where('payment.status', '==', 'captured').limit(100).get();
      const codSnapshot=allowStaffCod?await db.collection('customerStoreOrders').where('payment.status','==','awaiting_collection').limit(100).get():null;
      const records=await Promise.all([...snapshot.docs,...(codSnapshot?.docs??[])].map(async doc=>{const o=doc.data();if(o.source==='whatsapp_visual_full_cod_checkout'||o.payment?.status==='awaiting_collection'){if(!allowStaffCod||o.source!=='whatsapp_visual_full_cod_checkout'||o.payment?.status!=='awaiting_collection')return null;try{return await db.runTransaction(async tx=>{const latest=await tx.get(doc.ref),current=latest.data();if(!current)return null;const evidence=await inspectCod(db,tx,doc.id,current);return {doc,o:current,evidence};});}catch{return null;}}return {doc,o,evidence:null};}));
      const orders = records.filter(r=>r!==null).map(({doc,o,evidence}) => {
        const contact=readOrderContact(o);
        return {
          id:doc.id, customerId:String(o.customerId ?? ''), customerName:String(o.customerName ?? ''),
          customerMobile:String(o.customerMobile ?? ''),
          ...(contact.kind==='declared'?{deliveryCallingMobile:contact.contact.callingMobile,orderTrackingWhatsAppMobile:contact.contact.whatsappMobile,orderContactState:'declared'}:contact.kind==='invalid'?{orderContactState:'review_required'}:{}),
          items:Array.isArray(o.items) ? o.items.slice(0,30).map((item:any) => ({
            productId:String(item.productId ?? ''), sku:String(item.sku ?? ''), name:String(item.name ?? ''),
            quantity:Number(item.quantity ?? 0), unitPrice:Number(item.unitPrice ?? 0), lineTotal:Number(item.lineTotal ?? 0),
            hsn:String(item.hsn ?? ''), gstRate:Number(item.gstRate ?? 0)
          })) : [],
          total:Number(o.total ?? 0), deliveryAddress:String(o.deliveryAddress ?? ''),
          deliveryName:String(o.deliveryName ?? o.customerName ?? ''), status:String(o.status ?? 'paid_pending_stock_check'),
          paymentStatus:String(o.payment?.status ?? ''), paymentMethod:String(o.payment?.method ?? ''),
          invoiceNo:String(o.invoiceNo ?? ''), saleId:String(o.saleId ?? ''), courier:String(o.courier ?? ''),
          trackingNumber:String(o.trackingNumber ?? ''), createdAt:iso(o.createdAt), staffNote:String(o.staffNote ?? ''),
          procurementStatus:String(o.procurementStatus ?? 'not_required'), procurementShortfalls:Array.isArray(o.procurementShortfalls)?o.procurementShortfalls.map((line:any)=>({productId:String(line.productId??''),productName:String(line.productName??''),sku:String(line.sku??''),orderedQuantity:Number(line.orderedQuantity??0),allocatedQuantity:Number(line.allocatedQuantity??0),pendingQuantity:Number(line.pendingQuantity??0)})):[],
          orderType:evidence?'unpaid_cod_online_order':'paid_online_order',...(evidence?{codCollectionState:evidence.state,codCollectible:evidence.collectiblePaise/100,codReceived:evidence.receivedPaise/100,codReceiptNo:evidence.receiptNo??''}:{})
        };
      }).sort((x,y) => y.createdAt.localeCompare(x.createdAt));
      return { orders };
    }
    if (action === 'allocateProcurementStock') {
      const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
      if (!orderId || orderId.includes('/')) throw new HttpsError('invalid-argument', 'Select a valid pre-booking order.');
      const orderRef = db.collection('customerStoreOrders').doc(orderId);
      const initialSnap = await orderRef.get();
      if (!initialSnap.exists) throw new HttpsError('not-found', 'Online order not found.');
      const initial = initialSnap.data()!;
      const cod=allowStaffCod&&initial.source==='whatsapp_visual_full_cod_checkout';
      if(cod){const evidence=await db.runTransaction(tx=>inspectCod(db,tx,orderId,initial));if(evidence.state!=='awaiting_collection'||initial.status!=='accepted')throw new HttpsError('failed-precondition','COD procurement requires exact unpaid accepted order.');}
      if (!cod&&(initial.payment?.provider !== 'razorpay' || initial.payment?.status !== 'captured' || initial.status !== 'accepted')) throw new HttpsError('failed-precondition', 'Only accepted, paid online orders can be fulfilled from procurement.');
      const saleId = String(initial.saleId ?? '');
      if (!saleId) throw new HttpsError('failed-precondition', 'The accepted order has no linked sales record.');
      const saleRef = db.collection('sales').doc(saleId);
      const initialLines = Array.isArray(initial.procurementShortfalls) ? initial.procurementShortfalls : [];
      if (!initialLines.some((line:any) => Number(line.pendingQuantity ?? 0) > 0)) return { allocated:true, orderId, procurementStatus:'fulfilled', allocatedQuantity:0, alreadyFulfilled:true };
      const productIds = [...new Set(initialLines.filter((line:any)=>Number(line.pendingQuantity??0)>0).map((line:any)=>String(line.productId??'')).filter(Boolean))];
      const batchQueries = await Promise.all(productIds.map(productId => db.collection('posStockBatches').where('productId','==',productId).get()));
      const batchIds = [...new Set(batchQueries.flatMap(s=>s.docs.map(d=>d.id)))];
      const posRefs = batchIds.map(id=>db.collection('posStockBatches').doc(id));
      const invRefs = batchIds.map(id=>db.collection('inventoryBatches').doc(id));
      const movementRefs = new Map(batchIds.map(id=>[id,db.collection('inventoryMovements').doc()]));
      const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      return await db.runTransaction(async tx => {
        const [orderSnap,saleSnap,warehouseSnap,...stockSnaps] = await Promise.all([tx.get(orderRef),tx.get(saleRef),tx.get(db.doc('businessSettings/warehouseLocations')),...posRefs.map(ref=>tx.get(ref)),...invRefs.map(ref=>tx.get(ref))]);
        if (!orderSnap.exists || !saleSnap.exists) throw new HttpsError('not-found','The order or linked sales record no longer exists.');
        const order = orderSnap.data()!;
        if(cod){const evidence=await inspectCod(db,tx,orderId,order);if(evidence.state!=='awaiting_collection'||saleSnap.get('sourceOrderId')!==orderId)throw new HttpsError('failed-precondition','COD procurement binding changed.');}
        if (order.status !== 'accepted') throw new HttpsError('failed-precondition','Only accepted orders can receive procured stock.');
        const lines = (Array.isArray(order.procurementShortfalls) ? order.procurementShortfalls : []).map((line:any)=>({...line}));
        const posById = new Map<string,DocumentData>(), invById = new Map<string,DocumentData>();
        batchIds.forEach((id,index)=>{ if(stockSnaps[index]?.exists) posById.set(id,stockSnaps[index].data()!); if(stockSnaps[batchIds.length+index]?.exists) invById.set(id,stockSnaps[batchIds.length+index].data()!); });
        const allocations:Array<{id:string;productId:string;productName:string;sku:string;batchNo:string;quantity:number;current:number}> = [];
        for (const line of lines) {
          let needed = Math.max(0,Number(line.pendingQuantity??0)); if (!needed) continue;
          const warehouseMaster=warehouseSnap.data();
          const matchingItems=Array.isArray(order.items)?order.items.filter((item:any)=>String(item.productId??'')===String(line.productId)):[];
          if(warehouseMaster?.channelIsolation!==undefined&&matchingItems.length!==1)throw new HttpsError('failed-precondition','Procurement source order line requires review.');
          const requiredWarehouse=channelWarehouse(warehouseMaster,'online',matchingItems[0]?.offerCode);
          const candidates = batchIds.map(id=>({id,pos:posById.get(id),inv:invById.get(id)})).filter(b=>b.pos&&b.inv&&(!requiredWarehouse||canonicalWarehousePair(b.inv,b.pos,requiredWarehouse))&&String(b.pos.productId??'')===String(line.productId)&&Number(b.pos.remainingQty??0)>0&&Number(b.inv.remainingQty??0)>0&&Math.abs(Number(b.pos.remainingQty??0)-Number(b.inv.remainingQty??0))<0.0000001&&String(b.pos.status??'active')!=='expired'&&(!String(b.pos.expiryDate??'')||String(b.pos.expiryDate)>=date)).sort((a,b)=>String(a.pos!.expiryDate||'9999-12-31').localeCompare(String(b.pos!.expiryDate||'9999-12-31'))||String(a.pos!.receivedDate||'').localeCompare(String(b.pos!.receivedDate||'')));
          let newlyAllocated=0;
          for (const batch of candidates) { if(needed<=0) break; const current=Math.min(Number(batch.pos!.remainingQty??0),Number(batch.inv!.remainingQty??0)); const take=Math.min(current,needed); if(take>0){allocations.push({id:batch.id,productId:String(line.productId),productName:String(line.productName??''),sku:String(line.sku??''),batchNo:String(batch.pos!.batchNo??''),quantity:take,current:Number(batch.pos!.remainingQty??0)});newlyAllocated+=take;needed-=take;} }
          line.allocatedQuantity=Number(line.allocatedQuantity??0)+newlyAllocated; line.pendingQuantity=needed;
        }
        const remaining=lines.filter((line:any)=>Number(line.pendingQuantity??0)>0); const procurementStatus=remaining.length?'pending':'fulfilled';
        allocations.forEach(a=>{const next=Math.max(0,Math.round((a.current-a.quantity)*100000000)/100000000);const movementRef=movementRefs.get(a.id)!;tx.update(db.collection('posStockBatches').doc(a.id),{remainingQty:next,status:next<=0?'depleted':'active',lastMovementId:movementRef.id,lastSaleId:saleId,updatedAt:FieldValue.serverTimestamp()});tx.update(db.collection('inventoryBatches').doc(a.id),{remainingQty:next,status:next<=0?'depleted':'active',lastMovementId:movementRef.id,lastSaleId:saleId,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});tx.create(movementRef,{type:'sales_out',channel:'online',batchId:a.id,productId:a.productId,productName:a.productName,sku:a.sku,batchNo:a.batchNo,quantity:a.quantity,movementDate:date,referenceNo:String(order.invoiceNo??''),sourceType:'online_procurement_fulfilment',sourceId:saleId,sourceDocumentNo:String(order.invoiceNo??''),note:cod?'Procured stock allocated to unpaid COD pre-booking':'Procured stock allocated to prepaid customer pre-booking',createdAt:FieldValue.serverTimestamp(),createdBy:uid});});
        tx.update(orderRef,{procurementStatus,procurementShortfalls:lines,procurementUpdatedAt:FieldValue.serverTimestamp(),procurementUpdatedBy:uid,...(!remaining.length?{procurementFulfilledAt:FieldValue.serverTimestamp()}:{}),updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
        tx.update(saleRef,{procurementStatus,procurementShortfalls:lines,procurementUpdatedAt:FieldValue.serverTimestamp(),...(!remaining.length?{procurementFulfilledAt:FieldValue.serverTimestamp()}:{}),updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
        tx.create(orderRef.collection('procurementHistory').doc(),{orderId,saleId,action:'allocate_received_stock',allocated:allocations.map(({id,...item})=>({...item,batchId:id})),remainingShortfalls:remaining,procurementStatus,actorUid:uid,actorRole:role,createdAt:FieldValue.serverTimestamp()});
        return {allocated:true,orderId,procurementStatus,allocatedQuantity:allocations.reduce((sum,item)=>sum+item.quantity,0),remainingShortfalls:remaining};
      });
    }
    if (action === 'updateStatus') {
      const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
      const status = String(request.data?.status ?? '');
      const note = typeof request.data?.staffNote === 'string' ? request.data.staffNote.trim().slice(0,500) : '';
      const transitions: Record<string,string[]> = {
        paid_pending_stock_check:['rejected','contact_customer'], contact_customer:['rejected'], ...(allowStaffCod?{cod_pending_stock_check:['rejected']}:{}),
        accepted:['ready_to_pack'], ready_to_pack:['packed'], packed:['dispatched'], dispatched:['delivered']
      };
      if (!orderId || orderId.includes('/') || !Object.values(transitions).some(values => values.includes(status))) throw new HttpsError('invalid-argument', 'Choose a valid online order and next status.');
      const orderRef = db.collection('customerStoreOrders').doc(orderId);
      const dispatchRef = db.collection('dispatchOrders').doc('online_' + orderId);
      const result = await db.runTransaction(async tx => {
        const [orderSnap, dispatchSnap] = await Promise.all([tx.get(orderRef),tx.get(dispatchRef)]);
        if (!orderSnap.exists) throw new HttpsError('not-found', 'Online order not found.');
        const order = orderSnap.data()!;
        const cod=allowStaffCod&&order.source==='whatsapp_visual_full_cod_checkout';
        if(cod){const evidence=await inspectCod(db,tx,orderId,order);if(evidence.state!=='awaiting_collection'&&!(status==='delivered'&&evidence.state==='verified_receipt'))throw new HttpsError('failed-precondition','COD collection or RTO requires finance review before changing fulfilment.');if(order.status!=='cod_pending_stock_check'&&(!dispatchSnap.exists||!order.invoiceNo||dispatchSnap.get('sourceOrderId')!==orderId||dispatchSnap.get('invoiceNo')!==order.invoiceNo||Number(dispatchSnap.get('codAmount'))!==Number(order.total)))throw new HttpsError('failed-precondition','COD dispatch collectible does not match invoice.');}
        if (!cod&&(order.payment?.provider !== 'razorpay' || order.payment?.status !== 'captured')) throw new HttpsError('failed-precondition', 'Only Razorpay-captured online orders can be updated.');
        const current = String(order.status ?? 'paid_pending_stock_check');
        if (!(transitions[current] ?? []).includes(status)) throw new HttpsError('failed-precondition', 'Cannot move an online order from ' + current.replaceAll('_',' ') + ' to ' + status.replaceAll('_',' ') + '.');
        const hasPendingProcurement = String(order.procurementStatus ?? 'not_required') === 'pending' || (Array.isArray(order.procurementShortfalls) && order.procurementShortfalls.some((line:any)=>Number(line.pendingQuantity??0)>0));
        const manualStockOverride = request.data?.manualStockOverride === true;
        if (status === 'ready_to_pack' && hasPendingProcurement && !manualStockOverride) throw new HttpsError('failed-precondition', 'This order has pending procurement. Allocate received stock or use the audited manual-stock override.');
        if (manualStockOverride && (status !== 'ready_to_pack' || !hasPendingProcurement)) throw new HttpsError('failed-precondition', 'Manual-stock override is only available when moving a pre-booking to Ready to Pack.');
        if (['packed','dispatched','delivered'].includes(status)) {
          if (!dispatchSnap.exists || String(dispatchSnap.data()?.saleId ?? '') !== 'online_' + orderId) throw new HttpsError('failed-precondition', 'The accepted order has no matching fulfilment record. Resolve dispatch setup before advancing it.');
          tx.update(dispatchRef, { status, ...(status === 'dispatched' ? { dispatchedFromAppOrders:true } : {}), updatedAt:FieldValue.serverTimestamp(), updatedBy:uid });
        }
        tx.update(orderRef, { status, ...(status==='delivered'&&current!=='delivered'?{crmDeliveryRevisionAt:FieldValue.serverTimestamp()}:['returned','cancelled','rejected','rto'].includes(status)?{crmDeliveryRevisionAt:null}:{}), staffNote:note, ...(manualStockOverride ? { manualStockOverride:true, manualStockOverrideNote:note, manualStockOverrideAt:FieldValue.serverTimestamp(), manualStockOverrideBy:uid, procurementReconciliationRequired:true } : {}), reviewedAt:FieldValue.serverTimestamp(), reviewedBy:uid, updatedAt:FieldValue.serverTimestamp(), updatedBy:uid });
        tx.create(orderRef.collection('statusHistory').doc(), { orderId, orderType:cod?'unpaid_cod_online_order':'paid_online_order', previousStatus:current, status, staffNote:note, ...(manualStockOverride ? { manualStockOverride:true, procurementReconciliationRequired:true } : {}), actorUid:uid, actorRole:role, createdAt:FieldValue.serverTimestamp() });
        return {orderId,status,previousStatus:current,orderType:cod?'unpaid_cod_online_order':'paid_online_order'};
      });
      return { updated:true, ...result };
    }
    throw new HttpsError('invalid-argument', 'Choose a valid online orders action.');
}
