import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const ROLES=new Set(['super_admin','owner','manager']);
const MAX_LINES=500,MAX_ADJUSTMENTS=160;
function deny(message:string):never{throw new HttpsError('failed-precondition',message);}
function role(profile:any):boolean{return profile?.status==='active'&&ROLES.has(String(profile.role??''));}
function validId(value:unknown):value is string{return typeof value==='string'&&/^[a-zA-Z0-9_-]{1,150}$/.test(value);}
function integer(value:unknown):value is number{return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=1e9;}
function movementId(countId:string,batchId:string){return createHash('sha256').update('physical-stock-count:'+countId+':'+batchId).digest('hex');}
// Approval uses only an existing submitted count and canonical stock documents.
// No arbitrary stock adjustment is accepted from the client.
export const approveInventoryCount=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
  const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
  const db=getFirestore(),profileRef=db.collection('users').doc(uid);
  if(!role((await profileRef.get()).data()))throw new HttpsError('permission-denied','Only management can approve a physical stock count.');
  const countId=request.data?.countId;if(!request.data||typeof request.data!=='object'||Array.isArray(request.data)||Object.keys(request.data).sort().join(',')!=='countId'||!validId(countId))throw new HttpsError('invalid-argument','Select a valid count session.');
  const countRef=db.collection('inventoryCounts').doc(countId);
  return db.runTransaction(async tx=>{
   const [profile,snapshot]=await Promise.all([tx.get(profileRef),tx.get(countRef)]);
   if(!role(profile.data()))throw new HttpsError('permission-denied','Only management can approve a physical stock count.');
   if(!snapshot.exists)throw new HttpsError('not-found','Stock count not found.');
   const count=snapshot.data()!;
   if(count.status==='approved')return {id:countRef.id,status:'approved',varianceLines:Number(count.approvedVarianceLines??0),replayed:true};
   if(count.status!=='submitted')deny('Count session is no longer awaiting approval.');
   const lines=count.lines;
   if(!Array.isArray(lines)||!lines.length||lines.length>MAX_LINES)deny('Count has missing or too many lines.');
   if(typeof count.remarks!=='string'||!count.remarks.trim()||count.remarks.length>4000)deny('Count remarks are missing or invalid.');
   const seen=new Set<string>();
   for(const line of lines){
    if(!line||!validId(line.batchId)||!validId(line.productId)||seen.has(line.batchId)||!integer(line.expectedQty)||!integer(line.countedQty)||line.variance!==line.countedQty-line.expectedQty)deny('Count contains invalid or duplicate batch values. Recount before approval.');
    seen.add(line.batchId);
   }
   if(lines.filter(l=>l.variance!==0).length>MAX_ADJUSTMENTS)deny('Too many stock variances for a single atomic approval. Review and split the count before approval.');
   const refs=lines.map(line=>({batch:db.collection('inventoryBatches').doc(line.batchId),pos:db.collection('posStockBatches').doc(line.batchId),movement:db.collection('inventoryMovements').doc(movementId(countId,line.batchId))}));
   const docs=await Promise.all(refs.map(async ref=>({
    batch:await tx.get(ref.batch),pos:await tx.get(ref.pos),movement:await tx.get(ref.movement)
   })));
   for(let i=0;i<lines.length;i++){
    const line=lines[i],{batch,pos,movement}=docs[i];
    if(!batch.exists||!pos.exists)deny('Inventory or POS batch is missing. Review stock reconciliation first.');
    const b=batch.data()!,p=pos.data()!;
    if(b.productId!==line.productId||p.productId!==line.productId||String(b.batchNo??'')!==String(line.batchNo??'')||String(p.batchNo??'')!==String(line.batchNo??''))deny('Batch/product identity mismatch. No stock was changed.');
    if(String(b.warehouseId??'')!==String(p.warehouseId??'')||String(b.warehouseType??'')!==String(p.warehouseType??'')||String(b.expiryDate??'')!==String(p.expiryDate??'')||String(b.status??'')!==String(p.status??''))deny('Inventory and POS batch status, expiry or warehouse assignment differs. No stock was changed.');
    if(line.variance!==0&&!['active','depleted'].includes(String(b.status??'')))deny('Non-saleable batch requires a separate reviewed correction.');
    if(line.variance>0&&(Object.hasOwn(b,'openingStockClosedId')||Object.hasOwn(p,'openingStockClosedId')))deny('Original stock was closed during opening-stock cutover. Count current stock batches instead; nothing posted.');
    if(b.remainingQty!==line.expectedQty||p.remainingQty!==line.expectedQty)deny('Physical count is stale or inventory and POS differ. Refresh and recount before approval.');
    if(line.variance!==0&&movement.exists)deny('A movement already exists for this count and batch. Review before retrying.');
   }
   let changes=0;
   for(let i=0;i<lines.length;i++){
    const line=lines[i];if(line.variance===0)continue;
    const ref=refs[i],b=docs[i].batch.data()!,counted=line.countedQty,expected=line.expectedQty;
    const status=counted<=0?'depleted':'active',variance=counted-expected;
    tx.update(ref.batch,{remainingQty:counted,status,lastMovementId:ref.movement.id,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
    tx.set(ref.pos,{productId:String(b.productId),productName:String(b.productName??''),sku:String(b.sku??''),batchNo:String(b.batchNo??''),expiryDate:String(b.expiryDate??''),receivedDate:String(b.receivedDate??''),remainingQty:counted,status,lastMovementId:ref.movement.id,updatedAt:FieldValue.serverTimestamp()},{merge:true});
    tx.create(ref.movement,{type:'physical_count_adjustment',batchId:line.batchId,batchNo:String(b.batchNo??''),productId:String(b.productId),productName:String(b.productName??''),sku:String(b.sku??''),quantity:Math.abs(variance),movementDate:new Date().toISOString().slice(0,10),referenceNo:countId,sourceType:'physical_stock_count',sourceId:countId,sourceDocumentNo:countId,note:'Physical count '+(variance>0?'surplus':'shortage')+' · expected '+expected+', counted '+counted+' · '+count.remarks,createdAt:FieldValue.serverTimestamp(),createdBy:uid});
    changes++;
   }
   tx.update(countRef,{status:'approved',approvedAt:FieldValue.serverTimestamp(),approvedBy:uid,approvedVarianceLines:changes});
   return {id:countId,status:'approved',varianceLines:changes,replayed:false};
  });
 }
);

