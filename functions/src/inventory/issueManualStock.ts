import {channelWarehouse,canonicalWarehousePair} from './channelWarehouse.js';
import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['super_admin','owner','manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const validDate=(s:unknown)=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;};
const scaled=(v:unknown)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;const n=Math.round(v*1e8);return Number.isSafeInteger(n)&&Math.abs(n/1e8-v)<=1e-9?n:null;};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
// Existing management-only manual stock issue. Server derives FEFO allocations
// from current active product batches and verifies every affected POS projection.
export const issueManualStock=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='channel,movementDate,note,productId,quantity,referenceNo,requestId'||!idOk(d.productId)||!Number.isSafeInteger(d.quantity)||d.quantity<=0||d.quantity>1000000||!validDate(d.movementDate)||!['store','b2b','online'].includes(d.channel)||typeof d.referenceNo!=='string'||d.referenceNo.trim().length>160||typeof d.note!=='string'||d.note.trim().length>500||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Enter a valid product, whole quantity, movement date and channel.');
 const db=getFirestore(),actor=db.collection('users').doc(uid),productRef=db.collection('products').doc(d.productId),batches=db.collection('inventoryBatches');
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Active inventory management access required.');
 const note=d.note.trim(),referenceNo=d.referenceNo.trim(),fingerprint=hash({productId:d.productId,quantity:d.quantity,movementDate:d.movementDate,channel:d.channel,referenceNo,note}),receiptId=hash(uid+':'+d.requestId.toLowerCase()),receipt=db.collection('manualStockIssueRequests').doc(receiptId);
 return db.runTransaction(async tx=>{
  const [profile,prior,product]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(productRef)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Active inventory management access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.fingerprint!==fingerprint)throw new HttpsError('already-exists','This issue request was used for different details.');return {issued:true,replayed:true,quantity:p.quantity,productName:p.productName,requestId:d.requestId};}
  const item=product.data();
  if(!item||item.status!=='active'||typeof item.name!=='string'||!item.name.trim())throw new HttpsError('failed-precondition','Product is no longer active.');
  const master=(await tx.get(db.doc('businessSettings/warehouseLocations'))).data();
  const requiredWarehouse=channelWarehouse(master,d.channel);
  const query=await tx.get(batches.where('productId','==',d.productId).where('status','==','active').limit(201));
  if(query.size>200)throw new HttpsError('resource-exhausted','Too many active batches for one manual issue. Review Inventory.');
  const candidates=query.docs.map(doc=>({doc,record:doc.data()})).filter(x=>{
   if(requiredWarehouse&&(x.record.warehouseId!==requiredWarehouse||x.record.warehouseType!==requiredWarehouse||x.record.exhibitionId||Object.hasOwn(x.record,'openingStockClosedId')))return false;
   const q=scaled(x.record.remainingQty);
   if(q===null)throw new HttpsError('failed-precondition','Invalid stock precision in batch '+x.doc.id);
   if(q===0)return false;
   const expiry=x.record.expiryDate??'';
   if(expiry!==''&&!validDate(expiry))throw new HttpsError('failed-precondition','Invalid batch expiry date. Review Inventory.');
   const received=x.record.receivedDate??'';
   if(received!==''&&!validDate(received))throw new HttpsError('failed-precondition','Invalid batch receipt date. Review Inventory.');
   return !expiry||expiry>=d.movementDate;
  }).sort((a,b)=>String(a.record.expiryDate||'9999-12-31').localeCompare(String(b.record.expiryDate||'9999-12-31'))||String(a.record.receivedDate??'').localeCompare(String(b.record.receivedDate??''))||a.doc.id.localeCompare(b.doc.id));
  let remaining=d.quantity*1e8;
  const allocations:{doc:any;record:any;take:number;next:number}[]=[];
  for(const candidate of candidates){if(remaining<=0)break;const current=scaled(candidate.record.remainingQty)!;const take=Math.min(current,remaining);allocations.push({...candidate,take,next:current-take});remaining-=take;}
  if(remaining>0)throw new HttpsError('failed-precondition','Insufficient current FEFO stock. Refresh Inventory.');
  if(allocations.length>100)throw new HttpsError('resource-exhausted','Too many batches in this issue. Review or split the operation.');
  const projections=await Promise.all(allocations.map(a=>tx.get(db.collection('posStockBatches').doc(a.doc.id))));
  for(let i=0;i<allocations.length;i++){
   const a=allocations[i],p=projections[i].data(),r=a.record;
   if(requiredWarehouse&&!canonicalWarehousePair(r,p,requiredWarehouse))throw new HttpsError('failed-precondition','The selected warehouse stock mirror requires review. Nothing was issued.');
   if(!p||p.productId!==d.productId||scaled(p.remainingQty)!==scaled(r.remainingQty)||p.status!==r.status||String(p.batchNo??'')!==String(r.batchNo??'')||String(p.expiryDate??'')!==String(r.expiryDate??'')||String(p.warehouseType??p.warehouseId??'')!==String(r.warehouseType??r.warehouseId??''))throw new HttpsError('failed-precondition','Inventory and POS projection do not match for batch '+a.doc.id+'.');
  }
  const stamp=FieldValue.serverTimestamp(),movementIds:string[]=[];
  for(let i=0;i<allocations.length;i++){
   const a=allocations[i],movement=db.collection('inventoryMovements').doc(receiptId+'_'+i),next=a.next/1e8,quantity=a.take/1e8;
   movementIds.push(movement.id);
   tx.update(a.doc.ref,{remainingQty:next,status:next===0?'depleted':'active',lastMovementId:movement.id,updatedAt:stamp,updatedBy:uid});
   tx.update(projections[i].ref,{remainingQty:next,status:next===0?'depleted':'active',lastMovementId:movement.id,updatedAt:stamp});
   tx.create(movement,{type:'manual_issue',channel:d.channel,batchId:a.doc.id,productId:d.productId,productName:item.name,sku:String(item.sku??''),batchNo:String(a.record.batchNo??''),quantity,movementDate:d.movementDate,referenceNo,sourceType:'manual_stock_issue',sourceId:movement.id,sourceDocumentNo:referenceNo,note:note||'Stock issued through '+d.channel.toUpperCase(),createdAt:stamp,createdBy:uid});
  }
  tx.create(receipt,{uid,fingerprint,productId:d.productId,productName:item.name,quantity:d.quantity,movementIds,createdAt:stamp});
  return {issued:true,replayed:false,quantity:d.quantity,productName:item.name,requestId:d.requestId};
 });
});
