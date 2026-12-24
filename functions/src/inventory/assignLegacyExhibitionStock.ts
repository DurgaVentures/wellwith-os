import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['inventory_manager','manager','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
type Candidate={batchId:string;quantity:number};
// Legacy assignment changes location only, with immutable zero-quantity movements.
// All reviewed candidates must still match, all-or-nothing, never repair mismatches.
export const assignLegacyExhibitionStock=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='candidates,requestId'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.candidates)||d.candidates.length<1||d.candidates.length>100)throw new HttpsError('invalid-argument','Review 1–100 unassigned batch quantities before assignment.');
 const candidates:Candidate[]=d.candidates.map((l:any)=>{if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).sort().join(',')!=='batchId,quantity'||!idOk(l.batchId)||!whole(l.quantity)||l.quantity<=0)throw new HttpsError('invalid-argument','Invalid legacy batch allocation.');return {batchId:l.batchId,quantity:l.quantity};});
 candidates.sort((a,b)=>a.batchId.localeCompare(b.batchId));
 if(new Set(candidates.map(c=>c.batchId)).size!==candidates.length)throw new HttpsError('invalid-argument','Duplicate legacy batch.');
 const units=candidates.reduce((n,c)=>n+c.quantity,0);if(!whole(units))throw new HttpsError('invalid-argument','Invalid total quantity.');
 const id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify(candidates)),requestRef=db.collection('legacyStockAssignmentRequests').doc(id);
 const batches=db.collection('inventoryBatches'),pos=db.collection('posStockBatches'),moves=db.collection('inventoryMovements');
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(profileRef),tx.get(requestRef)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Legacy assignment request already used.');return {saved:true,batches:p.batches,units:p.units,replayed:true};}
  const all=await tx.get(batches.limit(5001));if(all.size>5000)throw new HttpsError('resource-exhausted','Legacy stock requires a bounded reviewed allocation plan.');
  const unassigned=all.docs.filter(s=>{const b=s.data();return Number(b.remainingQty??0)>0&&String(b.status??'active')!=='depleted'&&!String(b.warehouseId??'')&&!String(b.warehouseType??'');}).sort((a,b)=>a.id.localeCompare(b.id));
  if(unassigned.length!==candidates.length||unassigned.some((s,i)=>s.id!==candidates[i].batchId||s.data().remainingQty!==candidates[i].quantity))throw new HttpsError('failed-precondition','Unassigned batch list or quantities changed. Refresh and review all batches.');
  const pairs=await Promise.all(candidates.map(c=>tx.get(pos.doc(c.batchId))));
  const stamp=FieldValue.serverTimestamp();
  const rows=unassigned.map((snap,i)=>{
   const b=snap.data(),p=pairs[i].data();
   if(!p||!idOk(b.productId)||p.productId!==b.productId||String(p.batchNo??'')!==String(b.batchNo??'')||String(p.expiryDate??'')!==String(b.expiryDate??'')||p.remainingQty!==b.remainingQty||String(p.status??'active')!==String(b.status??'active')||String(p.warehouseId??'')||String(p.warehouseType??''))throw new HttpsError('failed-precondition','A legacy inventory/POS batch mirror is missing, assigned or inconsistent.');
   return {b,snap,pair:pairs[i],movement:moves.doc('legacy-assignment-'+id+'-'+i)};
  });
  rows.forEach(({b,snap,pair,movement})=>{
   const assignment={warehouseId:'exhibition',warehouseType:'exhibition',warehouseName:'Exhibition Warehouse',exhibitionId:'',exhibitionName:'Shared Exhibition Warehouse',warehouseAssignedAt:stamp,warehouseAssignedBy:uid,lastMovementId:movement.id,updatedAt:stamp};
   tx.create(movement,{type:'warehouse_assignment',batchId:snap.id,productId:b.productId,productName:String(b.productName??''),sku:String(b.sku??''),batchNo:String(b.batchNo??''),quantity:0,movementDate:today(),referenceNo:String(b.supplierInvoiceNo??b.referenceNo??b.purchaseNo??''),sourceType:'legacy_stock_allocation',sourceId:snap.id,sourceDocumentNo:String(b.receiptNo??b.goodsReceiptId??b.purchaseNo??''),note:'Assigned existing received stock to shared Exhibition Warehouse. Remaining quantity unchanged.',warehouseFrom:'Unassigned legacy stock',warehouseTo:'Exhibition Warehouse',createdBy:uid,createdAt:stamp});
   tx.update(snap.ref,{...assignment,updatedBy:uid});tx.update(pair.ref,assignment);
  });
  tx.create(requestRef,{uid,digest,batches:candidates.length,units,createdAt:stamp});
  return {saved:true,batches:candidates.length,units,replayed:false};
 });
 });
