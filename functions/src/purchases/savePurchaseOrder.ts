import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,Timestamp} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const str=(v:unknown,n:number)=>typeof v==='string'&&v.trim().length<=n;
function version(v:any){return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')==='revisionCount,updatedNanos,updatedSeconds'&&whole(v.revisionCount)&&whole(v.updatedSeconds)&&whole(v.updatedNanos)&&v.updatedNanos<1e9;}
const currentVersion=(p:any,v:any)=>p.updatedAt instanceof Timestamp&&p.updatedAt.seconds===v.updatedSeconds&&p.updatedAt.nanoseconds===v.updatedNanos&&(p.revisionCount??0)===v.revisionCount&&Array.isArray(p.revisionHistory??[])&&(p.revisionHistory??[]).length===v.revisionCount;
type Line={productId:string;quantity:number;unitCost:number;gstRate:number};
// Draft PO create/amend/cancel. The latter two paths are not covered by current
// client update rules; explicit security and financial release approval required.
export const savePurchaseOrder=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!['create','amend','cancel'].includes(d.action)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid purchase order request.');
 const create=d.action==='create',cancel=d.action==='cancel';
 if(Object.keys(d).sort().join(',')!==(create?'action,expectedDate,issue,items,notes,orderDate,requestId,supplierId':cancel?'action,orderId,reason,requestId,version':'action,expectedDate,items,notes,orderDate,orderId,reason,requestId,supplierId,version'))throw new HttpsError('invalid-argument','Invalid purchase order fields.');
 if(!create&&(!idOk(d.orderId)||!version(d.version)||!str(d.reason,500)||d.reason.trim().length<5))throw new HttpsError('invalid-argument','Select the current order and enter a reason of at least five characters.');
 let lines:Line[]=[];
 if(!cancel){
  if(!idOk(d.supplierId)||!date(d.orderDate)||!(d.expectedDate===''||date(d.expectedDate)&&d.expectedDate>=d.orderDate)||!str(d.notes,2000)||!Array.isArray(d.items)||d.items.length<1||d.items.length>100||(create&&typeof d.issue!=='boolean'))throw new HttpsError('invalid-argument','Check supplier, order dates and item lines.');
  lines=d.items.map((l:any)=>{
   if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).sort().join(',')!=='gstRate,productId,quantity,unitCost'||!idOk(l.productId)||!whole(l.quantity)||l.quantity<=0||typeof l.unitCost!=='number'||!Number.isFinite(l.unitCost)||l.unitCost<0||!Number.isSafeInteger(Math.round(l.unitCost*100))||Math.abs(l.unitCost*100-Math.round(l.unitCost*100))>0.00001||typeof l.gstRate!=='number'||!Number.isFinite(l.gstRate)||l.gstRate<0||l.gstRate>100)throw new HttpsError('invalid-argument','Check product, whole quantity, unit cost and GST rate.');
   return {productId:l.productId,quantity:l.quantity,unitCost:l.unitCost,gstRate:l.gstRate};
  });
 }
 const id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({action:d.action,orderId:d.orderId??null,version:d.version??null,supplierId:d.supplierId??null,orderDate:d.orderDate??null,expectedDate:d.expectedDate??null,notes:d.notes?.trim()??null,lines,reason:d.reason?.trim()??null,issue:d.issue??null}));
 const orders=db.collection('purchaseOrders'),ref=orders.doc(create?'po-'+id:d.orderId),requestRef=db.collection('purchaseOrderRequests').doc(id);
 return db.runTransaction(async tx=>{
  const [profile,prior,existing]=await Promise.all([tx.get(profileRef),tx.get(requestRef),tx.get(ref)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const old=prior.data()!;if(old.uid!==uid||old.digest!==digest)throw new HttpsError('already-exists','Purchase order request already used.');return {saved:true,orderId:old.orderId,poNo:old.poNo,status:old.status,revisionNo:old.revisionNo,replayed:true};}
  const data=existing.data();
  if(create&&data)throw new HttpsError('already-exists','Purchase order already recorded.');
  if(!create){
   if(!data||!['draft','issued'].includes(data.status)||!currentVersion(data,d.version)||data.linkedPurchaseInvoiceId||Number(data.receivedQty??0)!==0||!Array.isArray(data.items)||data.items.some((l:any)=>Number(l.receivedQty??0)!==0))throw new HttpsError('failed-precondition','Order changed or has recorded delivery/invoice; refresh before editing.');
   const linked=await Promise.all(['purchaseOrderReceipts','purchaseInvoices','purchaseOrderLineProgress','purchaseOrderGoodsReceiptProgress'].map(name=>tx.get(db.collection(name).where('purchaseOrderId','==',ref.id).limit(1))));
   if(linked.some(x=>!x.empty))throw new HttpsError('failed-precondition','Order has linked delivery or invoice records.');
  }
  const stamp=FieldValue.serverTimestamp(),reason=String(d.reason??'').trim();
  let poNo=String(data?.poNo??''),status=String(data?.status??''),revisionNo=Number(data?.revisionCount??0);
  if(cancel){status='cancelled';tx.update(ref,{status,cancellationReason:reason,cancelledAt:stamp,cancelledBy:uid,updatedAt:stamp,updatedBy:uid});}
  else{
   if(!create&&data?.supplierId!==d.supplierId)throw new HttpsError('failed-precondition','Supplier cannot be changed when amending.');
   const [supplierSnap,products]=await Promise.all([tx.get(db.collection('suppliers').doc(d.supplierId)),Promise.all([...new Set(lines.map(l=>l.productId))].map(x=>tx.get(db.collection('products').doc(x))))]);
   const supplier=supplierSnap.data(),supplierName=String(supplier?.name??supplier?.supplierName??'').trim();
   if(!supplier||String(supplier.status??'active')!=='active'||!supplierName)throw new HttpsError('failed-precondition','Choose an active supplier.');
   const map=new Map(products.map(x=>[x.id,x.data()]));
   const items=lines.map(l=>{const p=map.get(l.productId);if(!p||String(p.status??'active')!=='active'||typeof p.name!=='string'||!p.name.trim())throw new HttpsError('failed-precondition','A selected product is unavailable.');return {...l,productName:p.name,sku:String(p.sku??''),hsn:String(p.hsn??''),unit:String(p.unit??'pcs')};});
   // Preserve original unrounded PO calculation exactly; tax invoice is rounded independently.
   const subtotal=items.reduce((n,l)=>n+l.quantity*l.unitCost,0),taxTotal=items.reduce((n,l)=>n+l.quantity*l.unitCost*l.gstRate/100,0),grandTotal=subtotal+taxTotal;
   if(!Number.isFinite(grandTotal)||grandTotal<=0||grandTotal>Number.MAX_SAFE_INTEGER/100)throw new HttpsError('invalid-argument','Purchase Order total must be greater than zero and within range.');
   const values={orderDate:d.orderDate,expectedDate:d.expectedDate,notes:d.notes.trim(),items,subtotal,taxTotal,grandTotal};
   if(create){
    // Same eight-digit reference format as existing issue contract; reservation guards collisions.
    poNo='PO-'+(parseInt(id.slice(0,12),16)%100000000).toString().padStart(8,'0');
    status=d.issue?'issued':'draft';
    const numberRef=db.collection('purchaseOrderReferences').doc(poNo),issueRef=db.collection('purchaseOrderIssues').doc(poNo);
    const [number,issue,matches]=await Promise.all([tx.get(numberRef),tx.get(issueRef),tx.get(orders.where('poNo','==',poNo).limit(1))]);
    if(number.exists||issue.exists||!matches.empty)throw new HttpsError('already-exists','Purchase order number collision. No order saved.');
    const draft={poNo,supplierId:d.supplierId,supplierName,supplierGstin:String(supplier.gstin??''),supplierMobile:String(supplier.mobile??''),supplierWhatsApp:String(supplier.whatsappNumber||supplier.mobile||''),supplierEmail:String(supplier.email??''),supplierContactPerson:String(supplier.contactPerson??''),supplierAddress:[supplier.address,supplier.city,supplier.state,supplier.pincode].filter(Boolean).join(', '),...values,status:'draft',createdBy:uid,createdAt:stamp,updatedAt:stamp,issuedAt:null,issuedBy:null,receivedQty:0,revisionCount:0,revisionHistory:[]};
    tx.create(ref,{...draft,status,issuedAt:d.issue?stamp:null,issuedBy:d.issue?uid:null});
    tx.create(numberRef,{orderId:ref.id,poNo,createdBy:uid,createdAt:stamp});
    if(d.issue)tx.create(issueRef,{purchaseOrderId:ref.id,draft,issuedBy:uid,issuedAt:stamp});
   }else{
    revisionNo++;
    const before={orderDate:String(data!.orderDate??''),expectedDate:String(data!.expectedDate??''),notes:String(data!.notes??''),items:data!.items,subtotal:data!.subtotal,taxTotal:data!.taxTotal,grandTotal:data!.grandTotal};
    const revision={revisionNo,reason,revisedAt:new Date().toISOString(),revisedBy:uid,before,after:values};
    tx.update(ref,{...values,revisionHistory:[...(data!.revisionHistory??[]),revision],revisionCount:revisionNo,updatedAt:stamp,updatedBy:uid});
   }
  }
  tx.create(requestRef,{uid,digest,orderId:ref.id,poNo,status,revisionNo,createdAt:stamp});
  return {saved:true,orderId:ref.id,poNo,status,revisionNo,replayed:false};
 });
 });
