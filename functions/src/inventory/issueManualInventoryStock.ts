import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type DocumentReference} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['inventory_manager','manager','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
// Compatibility draft of existing global FEFO manual issue. No sale/payment/COGS invoice creation.
// Global warehouse selection is a business-policy hold; never enable until owner reviews it.
export const issueManualInventoryStock=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='channel,movementDate,note,productId,quantity,referenceNo,requestId'||!idOk(d.productId)||!whole(d.quantity)||d.quantity<=0||!date(d.movementDate)||!['store','b2b','online'].includes(d.channel)||typeof d.referenceNo!=='string'||d.referenceNo.trim().length>120||typeof d.note!=='string'||d.note.trim().length>1000||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Check product, whole quantity, channel, movement date and reference.');
 const note=d.note.trim(),referenceNo=d.referenceNo.trim(),id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({productId:d.productId,quantity:d.quantity,movementDate:d.movementDate,channel:d.channel,referenceNo,note}));
 const batches=db.collection('inventoryBatches'),pos=db.collection('posStockBatches'),moves=db.collection('inventoryMovements'),receipt=db.collection('manualInventoryIssueRequests').doc(id);
 return db.runTransaction(async tx=>{
  const [profile,prior,product,all]=await Promise.all([tx.get(profileRef),tx.get(receipt),tx.get(db.collection('products').doc(d.productId)),tx.get(batches.where('productId','==',d.productId).limit(501))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Stock issue request already used.');return {saved:true,quantity:p.quantity,batches:p.batches,replayed:true};}
  const productData=product.data();if(!productData||String(productData.status??'active')!=='active'||typeof productData.name!=='string'||!productData.name.trim())throw new HttpsError('failed-precondition','Choose an active product.');
  if(all.size>500)throw new HttpsError('resource-exhausted','This product requires a bounded per-warehouse allocation review.');
  const cutoff=d.movementDate>today()?d.movementDate:today();
  const eligible=all.docs.filter(x=>{const b=x.data();return b.status==='active'&&whole(b.remainingQty)&&b.remainingQty>0&&(!b.expiryDate||date(b.expiryDate)&&b.expiryDate>=cutoff)&&(!(productData.expiryTracking===true)||!!b.expiryDate);}).sort((a,b)=>{
   const x=a.data(),y=b.data();return String(x.expiryDate||'9999-12-31').localeCompare(String(y.expiryDate||'9999-12-31'))||String(x.receivedDate??'').localeCompare(String(y.receivedDate??''))||a.id.localeCompare(b.id);
  });
  let remaining=d.quantity;
  const plan: {batch:typeof eligible[number];take:number;ref:DocumentReference}[]=[];
  for(const b of eligible){if(remaining<=0)break;const take=Math.min(b.data().remainingQty,remaining);plan.push({batch:b,take,ref:pos.doc(b.id)});remaining-=take;}
  if(remaining>0)throw new HttpsError('failed-precondition','Insufficient valid saleable stock. Refresh Inventory.');
  if(plan.length>100)throw new HttpsError('resource-exhausted','Issue spans too many batches. Review a bounded allocation.');
  const mirrors=await Promise.all(plan.map(x=>tx.get(x.ref)));
  const stamp=FieldValue.serverTimestamp();
  plan.forEach(({batch,take,ref},i)=>{
   const b=batch.data(),p=mirrors[i].data();
   if(!p||p.productId!==d.productId||String(p.batchNo??'')!==String(b.batchNo??'')||String(p.expiryDate??'')!==String(b.expiryDate??'')||String(p.warehouseId??'')!==String(b.warehouseId??'')||String(p.warehouseType??'')!==String(b.warehouseType??'')||p.remainingQty!==b.remainingQty||p.status!==b.status)throw new HttpsError('failed-precondition','Inventory/POS stock mirror mismatch. No issue recorded.');
  });
  plan.forEach(({batch,take,ref},i)=>{
   const b=batch.data(),next=b.remainingQty-take,status=next===0?'depleted':'active',move=moves.doc('manual-issue-'+id+'-'+i);
   tx.update(batch.ref,{remainingQty:next,status,lastMovementId:move.id,updatedAt:stamp,updatedBy:uid});
   tx.update(ref,{remainingQty:next,status,lastMovementId:move.id,updatedAt:stamp});
   tx.create(move,{type:'manual_issue',channel:d.channel,batchId:batch.id,productId:d.productId,productName:productData.name,sku:String(productData.sku??''),batchNo:String(b.batchNo??''),quantity:take,movementDate:d.movementDate,referenceNo,sourceType:'manual_stock_issue',sourceId:move.id,sourceDocumentNo:referenceNo,note:note||'Stock issued through '+d.channel.toUpperCase(),createdAt:stamp,createdBy:uid});
  });
  tx.create(receipt,{uid,digest,productId:d.productId,quantity:d.quantity,batches:plan.length,createdAt:stamp});
  return {saved:true,quantity:d.quantity,batches:plan.length,replayed:false};
 });
 });
