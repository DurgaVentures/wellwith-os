import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,Timestamp,type DocumentReference} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
function version(v:any){return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')==='revisionCount,updatedNanos,updatedSeconds'&&whole(v.revisionCount)&&whole(v.updatedSeconds)&&whole(v.updatedNanos)&&v.updatedNanos<1e9;}
// Supplier delivery tracking only; does not receive inventory, create an invoice or pay anything.
export const recordPurchaseOrderDelivery=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='note,orderId,quantities,receivedDate,requestId,version'||!idOk(d.orderId)||!version(d.version)||!date(d.receivedDate)||typeof d.note!=='string'||d.note.trim().length>2000||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.quantities)||d.quantities.length<1||d.quantities.length>100||d.quantities.some((q:any)=>!whole(q))||!d.quantities.some((q:number)=>q>0))throw new HttpsError('invalid-argument','Check delivery date, quantities and PO version.');
 const note=d.note.trim(),id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({orderId:d.orderId,version:d.version,receivedDate:d.receivedDate,quantities:d.quantities,note}));
 const order=db.collection('purchaseOrders').doc(d.orderId),receipts=db.collection('purchaseOrderReceipts'),ref=receipts.doc('po-delivery-'+id),requestRef=db.collection('purchaseOrderDeliveryRequests').doc(id),receiptNo='POR-'+id.slice(0,8).toUpperCase();
 return db.runTransaction(async tx=>{
  const [profile,prior,poSnap,existing,numberMatch]=await Promise.all([tx.get(profileRef),tx.get(requestRef),tx.get(order),tx.get(ref),tx.get(receipts.where('receiptNo','==',receiptNo).limit(1))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Delivery request already used.');return {saved:true,receiptNo:p.receiptNo,status:p.status,replayed:true};}
  if(existing.exists||!numberMatch.empty)throw new HttpsError('already-exists','Delivery reference already recorded.');
  const po=poSnap.data();
  if(!po||!['issued','partially_received'].includes(po.status)||!idOk(po.supplierId)||!Array.isArray(po.items)||po.items.length!==d.quantities.length||!(po.updatedAt instanceof Timestamp)||po.updatedAt.seconds!==d.version.updatedSeconds||po.updatedAt.nanoseconds!==d.version.updatedNanos||(po.revisionCount??0)!==d.version.revisionCount||!date(po.orderDate)||d.receivedDate<po.orderDate)throw new HttpsError('failed-precondition','PO status, lines, dates or version changed; refresh and review.');
  const progress=db.collection('purchaseOrderLineProgress'),refs:DocumentReference[]=po.items.map((_:any,i:number)=>progress.doc(d.orderId+'_'+i));
  const snaps=await Promise.all(refs.map(x=>tx.get(x)));
  let ordered=0,priorTotal=0,received=0;
  const items=po.items.map((line:any,i:number)=>{
   if(!idOk(line.productId)||!whole(line.quantity)||line.quantity<=0)throw new HttpsError('failed-precondition','Purchase Order item is invalid.');
   const p=snaps[i].data(),before=p?.receivedQty??0;
   if(!whole(before)||before>line.quantity||(p&&(p.purchaseOrderId!==d.orderId||p.lineIndex!==i||p.productId!==line.productId||p.orderedQty!==line.quantity)))throw new HttpsError('failed-precondition','Existing delivery progress is inconsistent.');
   const next=before+d.quantities[i];if(!whole(next)||next>line.quantity)throw new HttpsError('failed-precondition','Pending quantity changed. Refresh and retry.');
   ordered+=line.quantity;priorTotal+=before;received+=next;
   return {...line,receivedQty:next,receivedNow:d.quantities[i]};
  });
  if(!whole(ordered)||!whole(priorTotal)||!whole(received)||Number(po.receivedQty??0)!==priorTotal)throw new HttpsError('failed-precondition','Aggregate delivery progress is inconsistent.');
  const status=received===ordered?'received':'partially_received',stamp=FieldValue.serverTimestamp();
  items.forEach((l:any,i:number)=>{if(l.receivedNow>0){if(snaps[i].exists)tx.update(refs[i],{receivedQty:l.receivedQty,updatedAt:stamp,updatedBy:uid});else tx.create(refs[i],{purchaseOrderId:d.orderId,poNo:String(po.poNo??''),lineIndex:i,productId:l.productId,productName:String(l.productName??''),orderedQty:l.quantity,receivedQty:l.receivedQty,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});}});
  tx.update(order,{status,receivedQty:received,updatedAt:stamp,lastReceiptAt:stamp});
  tx.create(ref,{receiptNo,purchaseOrderId:d.orderId,poNo:String(po.poNo??''),supplierId:po.supplierId,supplierName:String(po.supplierName??''),receivedDate:d.receivedDate,items:items.filter((l:any)=>l.receivedNow>0),note,createdAt:stamp,createdBy:uid});
  tx.create(requestRef,{uid,digest,receiptNo,status,createdAt:stamp});
  return {saved:true,receiptNo,status,replayed:false};
 });
 });
