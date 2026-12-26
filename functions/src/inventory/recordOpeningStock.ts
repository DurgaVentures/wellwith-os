import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {readOpeningShortage} from './openingStockShortageReview.js';
import {callableCors} from '../config/cors.js';

const warehouses:Record<string,string>={store:'Store Warehouse',exhibition:'Exhibition Warehouse',online:'Online Orders Warehouse'};
const roles=new Set(['super_admin','owner']);
const eligible=(p:any)=>p?.status==='active'&&roles.has(p.role);
const id=(v:any)=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&!/^(__.*__|\.|\.\.)$/.test(v);
const scale=100_000_000;
const quantity=(v:any)=>typeof v==='number'&&Number.isSafeInteger(Math.round(v*scale))&&v>=0&&Math.round(v*scale)/scale===v;
const oldCost=(v:any)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e9;
const cost=(v:any)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e9&&Math.abs(v*100-Math.round(v*100))<0.00001;
const digest=(v:any)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const invalid=(m:string):never=>{throw new HttpsError('invalid-argument',m);};
const isoDate=(v:any)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const localDate=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
const exact=(v:any,keys:string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
const batchName=(v:any)=>typeof v==='string'&&v===v.trim()&&v.length>0&&v.length<=100;
const normalize=(v:string)=>v.toLowerCase().trim();
// Time-bounded release attestation compiled from verified production deployments and
// the owner's explicit warehouse policy. Runtime does not have confirmed Rules read IAM;
// deployment operator must verify the live rules release before publishing this code, and
// no further Rules release may occur during this cutover window. No caller input is trusted.
const approvedRelease=Object.freeze({
 version:1,verifiedAt:'2026-12-26T14:58:27Z',expiresAt:'2026-12-28T16:00:00Z',
 rulesReleaseId:'0fefa239-e24b-4b31-9031-4a1080eeeee3',rulesBytes:76624,
 routingReleaseCommit:'ffedc3cf3491cfa2962adfa2496ca65d720ea204',
 returnProtectionReleaseCommit:'ffedc3cf3491cfa2962adfa2496ca65d720ea204',
 purchaseReleaseCommit:'d497b58d36ca6bc725696cdccfbd6aa2854ae8a4',
 shortageReleaseCommit:'57ad9a3676bb73b859cbdaa92878cdd0f2139918',
 purchaseEntryReleaseCommit:'eed84af96cf7b2e0728374f821f1311e30863bd7',
 b2bWarehouse:'store',quantityOfferWarehouse:'online'
});
const releaseWindow=()=>Date.now()>=Date.parse(approvedRelease.verifiedAt)&&Date.now()<Date.parse(approvedRelease.expiresAt);
const exactRelease=(v:any)=>exact(v,Object.keys(approvedRelease))&&Object.entries(approvedRelease).every(([k,value])=>v[k]===value);
const reviewFields=(uid:string)=>({version:1,status:'approved',routingReleaseCommit:approvedRelease.routingReleaseCommit,returnProtectionReleaseCommit:approvedRelease.returnProtectionReleaseCommit,rulesReleaseId:approvedRelease.rulesReleaseId,reviewedBy:uid,b2bWarehouse:approvedRelease.b2bWarehouse,quantityOfferWarehouse:approvedRelease.quantityOfferWarehouse});
const validPreparedReview=(v:any)=>releaseWindow()&&exact(v,[...Object.keys(reviewFields('')),'reviewedAt','releaseEvidence'])&&Object.entries(reviewFields(v.reviewedBy)).every(([k,value])=>v[k]===value)&&exactRelease(v.releaseEvidence)&&typeof v.reviewedAt?.toMillis==='function'&&v.reviewedAt.toMillis()>=Date.parse(approvedRelease.verifiedAt)&&v.reviewedAt.toMillis()<=Date.now();
// One combined opening cutover for every warehouse. This is a physical balance,
// not a purchase, supplier payable, GST input, or rewrite of historical COGS.
export const recordOpeningStock=onCall({region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.doc('users/'+uid);
 if(!eligible((await actor.get()).data()))throw new HttpsError('permission-denied','Owner or Super Admin only.');
 const raw=request.data;
 if(exact(raw,['action'])&&raw.action==='prepareApprovedReview')return db.runTransaction(async tx=>{
  if(!releaseWindow())fail('Opening setup review expired. Ask your administrator to verify the current release.');
  const master=db.doc('businessSettings/warehouseLocations');
  const [a,m,...prior]=await Promise.all([tx.get(actor),tx.get(master),...['all',...Object.keys(warehouses)].map(w=>tx.get(db.doc('openingStockBalances/'+digest([w]))))]);
  if(!eligible(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin only.');
  if(prior.some(x=>x.exists))fail('An opening balance already exists. No setup change made.');
  const data=m.data();if(!data||data.channelIsolation!==undefined)return fail('Warehouse setup changed or is already active. No setup change made.');
  for(const w of Object.keys(warehouses)){const location=data.locations?.[w];if(location?.id!==w||location?.type!==w||location?.status!=='active')fail('Initialize and activate all three standard warehouses first.');}
  if(data.channelIsolationReview!==undefined){
   if(validPreparedReview(data.channelIsolationReview)&&data.channelIsolationReview.reviewedBy===uid)return {prepared:true,replayed:true};
   fail('An existing warehouse release review differs. No setup change made.');
  }
  tx.update(master,{channelIsolationReview:{...reviewFields(uid),reviewedAt:FieldValue.serverTimestamp(),releaseEvidence:approvedRelease}});
  return {prepared:true,replayed:false};
 });
 if(exact(raw,['action'])&&raw.action==='listShortages')return db.runTransaction(async tx=>{
  if(!eligible((await tx.get(actor)).data()))throw new HttpsError('permission-denied','Owner or Super Admin only.');
  const pending=await tx.get(db.collection('sales').where('stockFulfilmentStatus','==','shortage_pending').limit(51));
  if(pending.size>50)fail('More than 50 pending sales require a bounded historical review. No stock posted.');
  const shortages=await Promise.all(pending.docs.map(async s=>{try{const a=await readOpeningShortage(db,tx,s);return {saleId:a.saleId,invoiceNo:a.invoiceNo,channel:a.channel,digest:a.digest,items:a.items.filter(i=>i.pendingQuantity>0),eligible:true};}catch(e){return {saleId:s.id,invoiceNo:String(s.get('invoiceNo')??s.id),channel:String(s.get('channel')??''),eligible:false,reason:e instanceof HttpsError?e.message:'Linked evidence requires separate review.'};}}));
  return {shortages};
 });

 // An incomplete first count can be supplemented, never reset again. Each
 // supplementary request creates only previously unrecorded physical batches.
 if(exact(raw,['action'])&&raw.action==='supplementStatus')return db.runTransaction(async tx=>{
  const [a,prior,master]=await Promise.all([tx.get(actor),tx.get(db.doc('openingStockBalances/'+digest(['all']))),tx.get(db.doc('businessSettings/warehouseLocations'))]);
  if(!eligible(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin only.');
  return {available:prior.get('recorded')===true&&master.get('channelIsolation.status')==='active'&&master.get('channelIsolation.openingStockId')===prior.id,openingId:prior.exists?prior.id:null,after:prior.get('after')??0,valuePaise:prior.get('valuePaise')??0};
 });
 if(raw?.action==='supplementPreview'||raw?.action==='supplementPost'){
  if(!exact(raw,['requestId','warehouse','existing','newBatches','note','action','reviewDigest','acknowledgements'])||typeof raw.requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.requestId)||raw.warehouse!=='all'||!Array.isArray(raw.existing)||raw.existing.length!==0||!Array.isArray(raw.acknowledgements)||raw.acknowledgements.length!==0||!Array.isArray(raw.newBatches)||raw.newBatches.length<1||raw.newBatches.length>100||typeof raw.note!=='string'||!raw.note.trim()||raw.note.length>500||(raw.action==='supplementPreview'?raw.reviewDigest!==null:typeof raw.reviewDigest!=='string'||!/^[0-9a-f]{64}$/.test(raw.reviewDigest)))invalid('Enter missing opening batches and check before recording.');
  const lines=raw.newBatches;
  for(const x of lines)if(!exact(x,['warehouse','productId','batchNo','mfgDate','expiryDate','quantity','unitCost'])||!Object.prototype.hasOwnProperty.call(warehouses,x.warehouse)||!id(x.productId)||!batchName(x.batchNo)||!quantity(x.quantity)||x.quantity===0||!cost(x.unitCost)||!isoDate(x.mfgDate)||!isoDate(x.expiryDate)||x.mfgDate>x.expiryDate)invalid('New batches need actual batch number, count, cost and valid expiry.');
  const openingKey=digest(['all']),normalized=lines.map((x:any)=>({warehouse:x.warehouse,productId:x.productId,batchNo:x.batchNo,quantity:x.quantity,unitCost:x.unitCost,mfgDate:x.mfgDate,expiryDate:x.expiryDate})).sort((a:any,b:any)=>JSON.stringify([a.warehouse,a.productId,normalize(a.batchNo)]).localeCompare(JSON.stringify([b.warehouse,b.productId,normalize(b.batchNo)])));
  const ids=normalized.map((x:any)=>digest([openingKey,x.warehouse,x.productId,normalize(x.batchNo)]));
  if(new Set(ids).size!==ids.length)invalid('Duplicate batch lines.');
  const req=digest([uid,raw.requestId.toLowerCase()]),payload={openingKey,uid,requestId:raw.requestId.toLowerCase(),newBatches:normalized,note:raw.note.trim()},checked=digest(payload),payloadHash=digest({payload,reviewDigest:raw.reviewDigest});
  const receipt=db.doc('openingStockRequests/'+req),opening=db.doc('openingStockBalances/'+openingKey),master=db.doc('businessSettings/warehouseLocations');
  return db.runTransaction(async tx=>{
   const [a,prev,prior,m]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(opening),tx.get(master)]);
   if(!eligible(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin only.');
   if(prev.exists&&raw.action==='supplementPost'){if(prev.get('uid')!==uid||prev.get('digest')!==payloadHash)throw new HttpsError('already-exists','Request already used.');return {...prev.get('result'),replayed:true};}
   if(prev.exists)fail('Request already used. Check the existing result.');
   if(prior.get('recorded')!==true||m.get('channelIsolation.status')!=='active'||m.get('channelIsolation.openingStockId')!==openingKey)fail('Original opening stock and active warehouse routing are required.');
   if(raw.action==='supplementPost'&&raw.reviewDigest!==checked)fail('Missing stock entries changed since preview. Check again.');
   const date=localDate(),productIds=[...new Set<string>(normalized.map((x:any)=>x.productId))];
   const [inv,pos,shortages,...products]=await Promise.all([tx.get(db.collection('inventoryBatches').limit(1001)),tx.get(db.collection('posStockBatches').limit(1001)),tx.get(db.collection('sales').where('stockFulfilmentStatus','==','shortage_pending').limit(51)),...productIds.map(p=>tx.get(db.doc('products/'+p)))]);
   if(inv.size>1000||pos.size>1000||shortages.size>50)fail('Too many stock or pending sale records for safe correction.');
   // Do not bypass unresolved stock allocation for an affected product.
   for(const s of shortages.docs){const pending=s.get('stockShortageLines');if(!Array.isArray(pending)||pending.length===0||pending.some((p:any)=>!id(p?.productId)||productIds.includes(p.productId)))fail('A pending stock delivery needs review before adding this stock. Invoice '+String(s.get('invoiceNo')??s.id));}
   const productMap=new Map(products.map(p=>[p.id,p.data()]));
   const totals:Record<string,{quantityUnits:number;valuePaise:number}>=Object.fromEntries(Object.keys(warehouses).map(w=>[w,{quantityUnits:0,valuePaise:0}]));
   const mirrorMap=new Map(pos.docs.map(s=>[s.id,s.data()]));
   for(const [i,x] of normalized.entries()){
    const p=productMap.get(x.productId),location=m.get('locations.'+x.warehouse);
    if(location?.id!==x.warehouse||location?.type!==x.warehouse||location?.status!=='active')fail('Warehouse is not active.');
    if(p?.status!=='active'||typeof p.name!=='string'||typeof p.sku!=='string'||x.expiryDate<date||x.mfgDate>date)fail('Missing stock needs an active product and valid non-expired dates.');
    const same=(b:any)=>b.productId===x.productId&&b.warehouseId===x.warehouse&&typeof b.batchNo==='string'&&normalize(b.batchNo)===normalize(x.batchNo);
    if(inv.docs.some(s=>s.id===ids[i]||(same(s.data())&&s.get('openingStockClosedId')!==openingKey))||pos.docs.some(s=>s.id===ids[i]||(same(s.data())&&s.get('openingStockClosedId')!==openingKey)))fail('Batch already recorded or received: '+p!.name+' / '+x.batchNo+'. Do not add it twice.');
    for(const s of inv.docs.filter(s=>same(s.data()))){const mirror=mirrorMap.get(s.id);if(s.get('remainingQty')!==0||mirror?.remainingQty!==0||mirror?.openingStockClosedId!==openingKey)fail('Historical batch or mirror requires review.');}
    for(const s of pos.docs.filter(s=>same(s.data())))if(!inv.docs.some(b=>b.id===s.id))fail('Orphan stock mirror requires review.');
    totals[x.warehouse].quantityUnits+=Math.round(x.quantity*scale);totals[x.warehouse].valuePaise+=Math.round(x.quantity*Math.round(x.unitCost*100));
   }
   const q=Object.values(totals).reduce((v,t)=>v+t.quantityUnits,0),valuePaise=Object.values(totals).reduce((v,t)=>v+t.valuePaise,0);
   if(!Number.isSafeInteger(q)||!Number.isSafeInteger(valuePaise))invalid('Opening quantity or value exceeds safe bounds.');
   const result={openingId:openingKey,warehouse:'all',after:q/scale,valuePaise,warehouseTotals:Object.fromEntries(Object.entries(totals).map(([w,v])=>[w,{quantity:v.quantityUnits/scale,valuePaise:v.valuePaise}])),supplement:true};
   if(raw.action==='supplementPreview')return {...result,recorded:false,ready:true,reviewDigest:checked};
   const stamp=FieldValue.serverTimestamp();
   for(const [i,x] of normalized.entries()){
    const p=productMap.get(x.productId)!,bid=ids[i],movement=db.doc('inventoryMovements/'+digest([openingKey,bid])),common={productId:x.productId,productName:p.name,sku:p.sku,openingStockId:openingKey,warehouseId:x.warehouse,warehouseType:x.warehouse,warehouseName:warehouses[x.warehouse],batchNo:x.batchNo},b={...common,expiryDate:x.expiryDate,receivedDate:date,remainingQty:x.quantity,status:'active',lastMovementId:movement.id,createdAt:stamp,updatedAt:stamp};
    tx.create(db.doc('inventoryBatches/'+bid),{...b,mfgDate:x.mfgDate,supplier:'',supplierId:'',referenceNo:openingKey,sourceType:'opening_stock_balance',sourceId:openingKey,initialMovementId:movement.id,quantityReceived:x.quantity,unitCost:x.unitCost,createdBy:uid,updatedBy:uid});
    tx.create(db.doc('posStockBatches/'+bid),b);
    tx.create(movement,{...common,type:'opening_stock_inward',batchId:bid,quantity:x.quantity,unitCost:x.unitCost,sourceType:'opening_stock_balance',sourceId:openingKey,sourceDocumentNo:openingKey,referenceNo:openingKey,movementDate:date,note:'Additional missing opening stock: '+raw.note.trim(),createdAt:stamp,createdBy:uid});
   }
   const recorded={...result,recorded:true};
   tx.create(opening.collection('supplements').doc(req),{...recorded,newBatches:normalized,note:raw.note.trim(),createdBy:uid,createdAt:stamp,reviewDigest:checked,date});
   tx.create(receipt,{uid,digest:payloadHash,result:recorded,createdAt:stamp});return {...recorded,replayed:false};
  });
 }
 const oldKeys=['requestId','warehouse','existing','newBatches','note','action','reviewDigest'];
 const d=exact(raw,oldKeys)?{...raw,acknowledgements:[]}:raw;
 if(!exact(d,['requestId','warehouse','existing','newBatches','note','action','reviewDigest','acknowledgements'])||typeof d.requestId!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.requestId)||d.warehouse!=='all'||!['preview','post'].includes(d.action)||(d.action==='preview'?d.reviewDigest!==null:typeof d.reviewDigest!=='string'||!/^[0-9a-f]{64}$/.test(d.reviewDigest))||!Array.isArray(d.acknowledgements)||d.acknowledgements.length>50||!Array.isArray(d.existing)||!Array.isArray(d.newBatches)||d.existing.length>1000||d.newBatches.length>150||typeof d.note!=='string'||!d.note.trim()||d.note.length>500)invalid('Review valid opening-stock lines and reason.');
 const suppliedAcknowledgements=d.acknowledgements.slice().sort((a:any,b:any)=>String(a?.saleId??'').localeCompare(String(b?.saleId??'')));
 for(const a of suppliedAcknowledgements)if(!exact(a,['saleId','digest','disposition','reason'])||!id(a.saleId)||typeof a.digest!=='string'||!/^[a-f0-9]{64}$/.test(a.digest)||a.disposition!=='delivered_before_opening'||typeof a.reason!=='string'||a.reason.trim().length<10||a.reason.length>500)invalid('Explicit invoice delivery acknowledgement and reason required.');
 if(new Set(suppliedAcknowledgements.map((a:any)=>a.saleId)).size!==suppliedAcknowledgements.length)invalid('Duplicate shortage acknowledgement.');
 const acknowledgements=suppliedAcknowledgements.map((a:any)=>({saleId:a.saleId,digest:a.digest,disposition:a.disposition,reason:a.reason.trim()}));
 for(const x of d.existing)if(!exact(x,['id','productId','expectedQty','expectedCost','batchNo','expiryDate','countedQty','warehouseId','warehouseType'])||!id(x.id)||!id(x.productId)||!quantity(x.expectedQty)||x.countedQty!==0||!oldCost(x.expectedCost)||typeof x.batchNo!=='string'||typeof x.expiryDate!=='string'||typeof x.warehouseId!=='string'||typeof x.warehouseType!=='string')invalid('Invalid existing batch count.');
 for(const x of d.newBatches)if(!exact(x,['warehouse','productId','batchNo','mfgDate','expiryDate','quantity','unitCost'])||!Object.prototype.hasOwnProperty.call(warehouses,x.warehouse)||!id(x.productId)||!batchName(x.batchNo)||!quantity(x.quantity)||x.quantity===0||!cost(x.unitCost)||!isoDate(x.mfgDate)||!isoDate(x.expiryDate)||x.mfgDate>x.expiryDate)invalid('New batches need actual batch number, count, cost and valid expiry.');
 const existing=d.existing.map((x:any)=>({id:x.id,productId:x.productId,expectedQty:x.expectedQty,expectedCost:x.expectedCost,batchNo:x.batchNo,expiryDate:x.expiryDate,countedQty:0,warehouseId:x.warehouseId,warehouseType:x.warehouseType})).sort((a:any,b:any)=>a.id.localeCompare(b.id)),newBatches=d.newBatches.map((x:any)=>({warehouse:x.warehouse,productId:x.productId,batchNo:x.batchNo,quantity:x.quantity,unitCost:x.unitCost,mfgDate:x.mfgDate,expiryDate:x.expiryDate})).sort((a:any,b:any)=>(a.warehouse+':'+a.productId+':'+normalize(a.batchNo)).localeCompare(b.warehouse+':'+b.productId+':'+normalize(b.batchNo)));
 if(new Set(existing.map((x:any)=>x.id)).size!==existing.length||new Set(newBatches.map((x:any)=>x.warehouse+':'+x.productId+':'+normalize(x.batchNo))).size!==newBatches.length)invalid('Duplicate batch lines.');
 const normalizedRequest={requestId:d.requestId.toLowerCase(),warehouse:d.warehouse,existing,newBatches,note:d.note.trim(),acknowledgements};
 const requestKey=digest([uid,normalizedRequest.requestId]),openingKey=digest([d.warehouse]),payloadHash=digest({request:normalizedRequest,reviewDigest:d.reviewDigest});
 const receipt=db.doc('openingStockRequests/'+requestKey),opening=db.doc('openingStockBalances/'+openingKey);
 const date=localDate(),masterRef=db.doc('businessSettings/warehouseLocations');
 return db.runTransaction(async tx=>{
  const [a,prev,prior,masters]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(opening),tx.get(masterRef)]);
  if(!eligible(a.data()))throw new HttpsError('permission-denied','Owner or Super Admin only.');
  if(prev.exists&&d.action==='post'){const v=prev.data()!;if(v.uid!==uid||v.digest!==payloadHash)throw new HttpsError('already-exists','Request already used.');return {...v.result,replayed:true};}
  if(prior.exists)fail('Opening stock is already recorded for these warehouses. Use physical count for later changes.');
  const masterData=masters.data();
  if(masterData?.channelIsolation!==undefined)fail('Channel isolation is already active or changed. Review cutover before proceeding.');
  const review=masterData?.channelIsolationReview;
  const reviewedPolicy=(v:any)=>v==='disabled'||(typeof v==='string'&&Object.prototype.hasOwnProperty.call(warehouses,v));
  const commit=(v:any)=>typeof v==='string'&&/^[0-9a-f]{40}$/i.test(v);
  const validReview=review?.version===1&&review.status==='approved'&&commit(review.routingReleaseCommit)&&commit(review.returnProtectionReleaseCommit)&&typeof review.rulesReleaseId==='string'&&!!review.rulesReleaseId.trim()&&review.rulesReleaseId.length<=200&&id(review.reviewedBy)&&typeof review.reviewedAt?.toMillis==='function'&&review.reviewedAt.toMillis()<=Date.now()&&reviewedPolicy(review.b2bWarehouse)&&reviewedPolicy(review.quantityOfferWarehouse);
  const reviewReady=!!validReview&&(review.releaseEvidence===undefined||validPreparedReview(review))&&eligible((await tx.get(db.doc('users/'+review.reviewedBy))).data());
  if(d.action==='post'&&!reviewReady)fail('The trusted warehouse routing and return-protection release review is not ready. Draft counts remain unchanged.');
  const reviewDigest=reviewReady?digest({request:normalizedRequest,policy:[review.version,review.status,review.routingReleaseCommit,review.returnProtectionReleaseCommit,review.rulesReleaseId,review.reviewedBy,review.reviewedAt.seconds,review.reviewedAt.nanoseconds,review.b2bWarehouse,review.quantityOfferWarehouse,...(review.releaseEvidence===undefined?[]:[approvedRelease])]}):null;
  if(d.action==='post'&&d.reviewDigest!==reviewDigest)fail('Opening counts, historical review or trusted cutover policy changed since preview. Check opening stock again.');
  for(const w of Object.keys(warehouses)){const master=masters.data()?.locations?.[w];if(master?.id!==w||master?.type!==w||master?.status!=='active')fail('Initialize and activate all three standard warehouses first.');}
  const earlier=await Promise.all(Object.keys(warehouses).map(w=>tx.get(db.doc('openingStockBalances/'+digest([w])))));
  if(earlier.some(s=>s.exists))fail('An earlier warehouse opening already exists; review before combined cutover.');

  const [inv,pos,shortages]=await Promise.all([
   tx.get(db.collection('inventoryBatches').limit(1001)),
   tx.get(db.collection('posStockBatches').limit(1001)),
   tx.get(db.collection('sales').where('stockFulfilmentStatus','==','shortage_pending').limit(51))
  ]);
  if(inv.size>1000||pos.size>1000||shortages.size>50)fail('Too many stock or shortage records for safe opening review.');

  const mirrors=new Map(pos.docs.map(s=>[s.id,s.data()]));
  const rows=new Map<string,any>();
  for(const s of inv.docs){
   const b=s.data(),m=mirrors.get(s.id);mirrors.delete(s.id);
   if(!quantity(b.remainingQty)||!m||m.remainingQty!==b.remainingQty||m.productId!==b.productId||String(m.batchNo??'')!==String(b.batchNo??'')||String(m.expiryDate??'')!==String(b.expiryDate??'')||m.status!==b.status||String(m.exhibitionId??'')!==String(b.exhibitionId??'')||String(m.warehouseId??'')!==String(b.warehouseId??'')||String(m.warehouseType??'')!==String(b.warehouseType??''))fail('Inventory and POS differ for batch '+s.id+' ('+String(b.batchNo??'')+'); review before opening.');
   if(b.openingStockClosedId||m?.openingStockClosedId||b.openingStockId||m?.openingStockId)fail('Existing stock has an opening-stock marker. Review prior cutover.');
   if(b.remainingQty>0&& (b.status!=='active'||!oldCost(b.unitCost)||(b.batchNo!=null&&typeof b.batchNo!=='string')||(b.expiryDate!=null&&typeof b.expiryDate!=='string')))fail('Positive non-saleable or invalid stock at batch '+s.id+' ('+String(b.batchNo??'')+'), status '+String(b.status??'unknown')+'; separate disposition review required.');
   rows.set(s.id,{ref:s.ref,b});
  }
  if(mirrors.size)fail('Orphan POS projection '+String(mirrors.keys().next().value)+' needs review.');
  const productIds=new Set<string>([...existing.filter((x:any)=>x.expectedQty>0),...newBatches].map((x:any)=>x.productId));
  const reviewedShortages=[];
  if(acknowledgements.length!==shortages.size)fail('All pending stock shortages need individual historical delivery review before opening.');
  for(const s of shortages.docs){const a=acknowledgements.find((x:any)=>x.saleId===s.id);if(!a)fail('Pending stock shortage on sale '+String(s.get('invoiceNo')??s.id)+' requires individual review.');const snapshot=await readOpeningShortage(db,tx,s);if(snapshot.digest!==a.digest)fail('Sale '+snapshot.invoiceNo+' changed after review. Reload shortage details.');reviewedShortages.push({snapshot,reason:a.reason.trim()});}
  const productDocs=await Promise.all([...productIds].map(v=>tx.get(db.doc('products/'+v))));
  const products=new Map(productDocs.map(p=>[p.id,p.data()]));
  if(productDocs.some(p=>!p.exists||typeof p.data()?.name!=='string'||typeof p.data()?.sku!=='string'))fail('Product unavailable or incomplete.');
  if(rows.size!==existing.length||existing.some((x:any)=>!rows.has(x.id)))fail('Review every existing batch, including depleted historical and legacy stock; refresh and recount.');
  for(const x of existing){const b=rows.get(x.id).b;if(x.productId!==b.productId||x.expectedQty!==b.remainingQty||x.expectedCost!==Number(b.unitCost??0)||x.batchNo!==String(b.batchNo??'')||x.expiryDate!==String(b.expiryDate??'')||x.warehouseId!==String(b.warehouseId??'')||x.warehouseType!==String(b.warehouseType??''))fail('Stock, batch or cost changed since review. Refresh and recount.');}
  for(const x of newBatches){if(products.get(x.productId)?.status!=='active'||x.expiryDate<date||x.mfgDate>date)fail('New saleable batches must have valid non-expired dates.');}
  const stamp=FieldValue.serverTimestamp(),common=(productId:string)=>({productId,productName:products.get(productId)!.name,sku:products.get(productId)!.sku});
  let beforeUnits=0,afterUnits=0,valuePaise=0;const warehouseTotals:Record<string,{quantityUnits:number;valuePaise:number}>=Object.fromEntries(Object.keys(warehouses).map(w=>[w,{quantityUnits:0,valuePaise:0}]));
  for(const x of existing){beforeUnits+=Math.round(x.expectedQty*scale);}
  for(const x of newBatches){const q=Math.round(x.quantity*scale),v=Math.round(x.quantity*Math.round(x.unitCost*100));afterUnits+=q;valuePaise+=v;warehouseTotals[x.warehouse].quantityUnits+=q;warehouseTotals[x.warehouse].valuePaise+=v;}
  if(!Number.isSafeInteger(beforeUnits)||!Number.isSafeInteger(afterUnits)||!Number.isSafeInteger(valuePaise))invalid('Opening quantity or value exceeds safe bounds.');
  if(existing.reduce((n:number,x:any)=>n+(x.expectedQty>0?3:2),0)+newBatches.length*3+reviewedShortages.length*2+3>480)fail('Too many historical batch markers and opening lines for a single atomic cutover. Review a bounded migration plan.');
  const result={openingId:openingKey,warehouse:d.warehouse,closedHistoricalBatches:existing.length,historicalShortagesReviewed:reviewedShortages.length,before:beforeUnits/scale,after:afterUnits/scale,valuePaise,warehouseTotals:Object.fromEntries(Object.entries(warehouseTotals).map(([w,v])=>[w,{quantity:v.quantityUnits/scale,valuePaise:v.valuePaise}]))};
  if(d.action==='preview')return {...result,recorded:false,ready:reviewReady,setupAvailable:!reviewReady&&masterData?.channelIsolationReview===undefined&&releaseWindow(),reviewDigest,policy:reviewReady?{b2bWarehouse:review.b2bWarehouse,quantityOfferWarehouse:review.quantityOfferWarehouse}:null,reason:reviewReady?'':masterData?.channelIsolationReview!==undefined?'Existing warehouse release review is not valid. Ask your administrator to review it.':releaseWindow()?'Complete the approved warehouse setup. No stock will change.':'Opening setup review expired. Ask your administrator to verify the current release.'};
  const closedMarker={openingStockClosedId:openingKey,openingStockClosedAt:stamp};
  for(const x of existing){if(x.expectedQty===0){tx.update(rows.get(x.id).ref,closedMarker);tx.update(db.doc('posStockBatches/'+x.id),closedMarker);continue;}const m=db.doc('inventoryMovements/'+digest([openingKey,x.id])),status=x.countedQty?'active':'depleted',variance=x.countedQty-x.expectedQty;
   tx.update(rows.get(x.id).ref,{...closedMarker,remainingQty:x.countedQty,status,lastMovementId:m.id,updatedAt:stamp,updatedBy:uid});
   tx.update(db.doc('posStockBatches/'+x.id),{...closedMarker,remainingQty:x.countedQty,status,lastMovementId:m.id,updatedAt:stamp});
   tx.create(m,{...common(x.productId),warehouseId:x.warehouseId,warehouseType:x.warehouseType,warehouseName:String(rows.get(x.id).b.warehouseName??''),type:'physical_count_adjustment',batchId:x.id,batchNo:x.batchNo,quantity:Math.abs(variance),unitCost:x.expectedCost,sourceType:'opening_stock_balance',sourceId:openingKey,sourceDocumentNo:openingKey,referenceNo:openingKey,movementDate:date,note:'Opening stock close-out: '+x.expectedQty+' → '+x.countedQty+' · '+d.note.trim(),createdAt:stamp,createdBy:uid});
  }
  for(const x of newBatches){const bid=digest([openingKey,x.warehouse,x.productId,normalize(x.batchNo)]),m=db.doc('inventoryMovements/'+digest([openingKey,bid])),b={...common(x.productId),openingStockId:openingKey,warehouseId:x.warehouse,warehouseType:x.warehouse,warehouseName:warehouses[x.warehouse],batchNo:x.batchNo,expiryDate:x.expiryDate,receivedDate:date,remainingQty:x.quantity,status:'active',lastMovementId:m.id,createdAt:stamp,updatedAt:stamp};
   tx.create(db.doc('inventoryBatches/'+bid),{...b,mfgDate:x.mfgDate,supplier:'',supplierId:'',referenceNo:openingKey,sourceType:'opening_stock_balance',sourceId:openingKey,initialMovementId:m.id,quantityReceived:x.quantity,unitCost:x.unitCost,createdBy:uid,updatedBy:uid});
   tx.create(db.doc('posStockBatches/'+bid),b);
   tx.create(m,{...common(x.productId),warehouseId:x.warehouse,warehouseType:x.warehouse,warehouseName:warehouses[x.warehouse],openingStockId:openingKey,type:'opening_stock_inward',batchId:bid,batchNo:x.batchNo,quantity:x.quantity,unitCost:x.unitCost,sourceType:'opening_stock_balance',sourceId:openingKey,sourceDocumentNo:openingKey,referenceNo:openingKey,movementDate:date,note:d.note.trim(),createdAt:stamp,createdBy:uid});
  }
  for(const {snapshot,reason} of reviewedShortages){const {ref,...evidence}=snapshot,aid=digest([openingKey,snapshot.saleId]);
   tx.create(db.doc('openingStockHistoricalShortageReconciliations/'+aid),{...evidence,openingId:openingKey,disposition:'delivered_before_opening',reason,acknowledgedBy:uid,acknowledgedAt:stamp,noStockMovement:true,originalStatus:'shortage_pending'});
   tx.update(ref,{stockFulfilmentStatus:'historical_fulfilled_at_opening',openingStockHistoricalReconciliationId:aid,openingStockHistoricalReconciledAt:stamp});}
  const channelIsolation={version:1,status:'active',openingStockId:openingKey,activatedAt:stamp,activatedBy:uid,...(review.b2bWarehouse==='disabled'?{}:{b2bWarehouse:review.b2bWarehouse}),...(review.quantityOfferWarehouse==='disabled'?{}:{quantityOfferWarehouse:review.quantityOfferWarehouse})};
  const reviewEvidence={version:1,routingReleaseCommit:review.routingReleaseCommit,returnProtectionReleaseCommit:review.returnProtectionReleaseCommit,rulesReleaseId:review.rulesReleaseId,reviewedBy:review.reviewedBy,reviewedAt:review.reviewedAt,b2bWarehouse:review.b2bWarehouse,quantityOfferWarehouse:review.quantityOfferWarehouse,...(review.releaseEvidence===undefined?{}:{releaseEvidence:approvedRelease})};
  tx.update(masterRef,{channelIsolation,channelIsolationReview:{...reviewEvidence,status:'consumed',consumedAt:stamp,consumedBy:uid,openingStockId:openingKey,reviewDigest},updatedAt:stamp,updatedBy:uid});
  const recorded={...result,recorded:true};
  tx.create(opening,{...recorded,existing,newBatches,reviewEvidence,note:d.note.trim(),date,reviewDigest,createdBy:uid,createdAt:stamp});
  tx.create(receipt,{uid,digest:payloadHash,result:recorded,createdAt:stamp});return {...recorded,replayed:false};
 });
});
