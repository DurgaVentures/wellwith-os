import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['inventory_manager','manager','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const str=(v:unknown,n:number)=>typeof v==='string'&&v.trim().length<=n;
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const normalize=(v:string)=>v.trim().toLowerCase();
// Compatibility draft for the existing legacy manual inward form, NOT normal purchase/GRN.
// Creates exactly one unassigned batch; explicit stock/business approval required to retain workflow.
export const receiveManualInventoryBatch=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='batchNo,expiryDate,mfgDate,productId,quantity,receivedDate,referenceNo,requestId,supplier,supplierId,unitCost'||!idOk(d.productId)||!str(d.batchNo,100)||!d.batchNo.trim()||!(d.mfgDate===''||date(d.mfgDate))||!(d.expiryDate===''||date(d.expiryDate))||!date(d.receivedDate)||(d.mfgDate&&d.mfgDate>d.receivedDate)||(d.expiryDate&&(d.expiryDate<today()||d.expiryDate<d.receivedDate||d.mfgDate&&d.expiryDate<d.mfgDate))||!str(d.supplier,200)||!(d.supplierId===''||idOk(d.supplierId))||!str(d.referenceNo,120)||!whole(d.quantity)||d.quantity<=0||typeof d.unitCost!=='number'||!Number.isFinite(d.unitCost)||d.unitCost<0||!Number.isSafeInteger(Math.round(d.unitCost*100))||Math.abs(d.unitCost*100-Math.round(d.unitCost*100))>0.00001||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Check product, batch, valid dates, whole quantity, cost and supplier.');
 const batchNo=d.batchNo.trim(),referenceNo=d.referenceNo.trim(),supplierText=d.supplier.trim(),id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({productId:d.productId,batchNo,mfgDate:d.mfgDate,expiryDate:d.expiryDate,receivedDate:d.receivedDate,supplierId:d.supplierId,supplierText,referenceNo,quantity:d.quantity,unitCost:d.unitCost}));
 const batches=db.collection('inventoryBatches'),batchId='manual-inward-'+hash(d.productId+':'+normalize(batchNo)),batchRef=batches.doc(batchId),posRef=db.collection('posStockBatches').doc(batchId),moveRef=db.collection('inventoryMovements').doc('manual-inward-movement-'+id),requestRef=db.collection('manualInventoryReceiptRequests').doc(id);
 return db.runTransaction(async tx=>{
  const [profile,prior,product,existing,pos,move,duplicates,supplier]=await Promise.all([tx.get(profileRef),tx.get(requestRef),tx.get(db.collection('products').doc(d.productId)),tx.get(batchRef),tx.get(posRef),tx.get(moveRef),tx.get(batches.where('productId','==',d.productId)),d.supplierId?tx.get(db.collection('suppliers').doc(d.supplierId)):Promise.resolve(null)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Manual stock receipt request already used.');return {saved:true,batchId:p.batchId,quantity:p.quantity,replayed:true};}
  const p=product.data(),sup=supplier?.data();
  if(!p||String(p.status??'active')!=='active'||typeof p.name!=='string'||!p.name.trim()||(p.expiryTracking===true&&!d.expiryDate))throw new HttpsError('failed-precondition','Product no longer active or required expiry missing.');
  if(d.supplierId&&(!sup||String(sup.status??'active')!=='active'||!String(sup.name??'').trim()))throw new HttpsError('failed-precondition','Select an active supplier.');
  if(existing.exists||pos.exists||move.exists||duplicates.docs.some(x=>normalize(String(x.data().batchNo??''))===normalize(batchNo)))throw new HttpsError('already-exists','Batch number already exists for this product; do not duplicate stock.');
  const supplierName=d.supplierId?String(sup!.name):supplierText,stamp=FieldValue.serverTimestamp();
  const common={productId:d.productId,productName:p.name,sku:String(p.sku??''),batchNo,expiryDate:d.expiryDate,receivedDate:d.receivedDate,remainingQty:d.quantity,status:'active',createdAt:stamp,updatedAt:stamp};
  tx.create(batchRef,{...common,initialMovementId:moveRef.id,mfgDate:d.mfgDate,supplier:supplierName,supplierId:d.supplierId,referenceNo,quantityReceived:d.quantity,unitCost:d.unitCost,createdBy:uid,updatedBy:uid});
  tx.create(posRef,{...common,lastMovementId:moveRef.id});
  tx.create(moveRef,{type:'purchase_inward',batchId,productId:d.productId,productName:p.name,sku:String(p.sku??''),batchNo,quantity:d.quantity,unitCost:d.unitCost,supplier:supplierName,supplierId:d.supplierId,referenceNo,sourceType:'manual_goods_receipt',sourceId:batchId,sourceDocumentNo:referenceNo,movementDate:d.receivedDate,note:'Initial batch receipt',createdAt:stamp,createdBy:uid});
  tx.create(requestRef,{uid,digest,batchId,quantity:d.quantity,createdAt:stamp});
  return {saved:true,batchId,quantity:d.quantity,replayed:false};
 });
 });
