import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const CRM_WA_RUNTIME_REVERSE=[["functions/src/index.ts","4f36da129fa6ac521edfb5ee9b39760cbea050fc","7389fda2ab5ebe778566e04f6a29507c1595508f",[["\nexport {resolveCrmWhatsAppHandoff} from \"./whatsapp/crmWhatsAppHandoff.js\";\n",""]]],["functions/src/whatsapp/inbox.ts","d1918d0520a38be727bf7d9a88b690a4c4b954c2","4a079a0a0cd6682e8dbbe59abac682560e0ce6a2",[["import {crmStaticTemplate,verifyCrmActiveText} from './crmWhatsAppHandoff.js';\nimport {sendCrmWhatsAppTemplate} from './crmWhatsAppTemplateSend.js';\n",""],["      url.searchParams.set('fields', 'id,name,status,category,language,components,rejected_reason,parameter_format');\n","      url.searchParams.set('fields', 'id,name,status,category,language,components,rejected_reason');\n"],["        crmHandoffEligible: !!crmStaticTemplate(result,String(item.id??'')),\n        crmHandoffDigest: crmStaticTemplate(result,String(item.id??''))?.digest??null,\n",""],["    if(request.data?.action==='crmHandoff')return sendCrmWhatsAppTemplate(getFirestore(),staff.uid,String(request.auth?.token?.role??''),PHONE_NUMBER_ID.value().trim(),ACCESS_TOKEN.value(),request.data);\n",""],["    if(request.data?.crmHandoff!==undefined)await verifyCrmActiveText(db,staff.uid,String(request.auth?.token?.role??''),phoneNumberId,to,request.data.crmHandoff);\n",""]]]];
const EXHIBITION_NO_OVERSTOCK_RUNTIME_REVERSE=[["functions/src/pos/manageExhibitionPosAttempt.ts","5476d37e83abb9fad3764e0b487569ebd255f735","d6606dbea7bcfbc7d7e85f99655815c1de37d7f3",[["import {createHash} from 'node:crypto';\nimport {FieldValue,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';\nimport {HttpsError,onCall} from 'firebase-functions/v2/https';\nimport {channelWarehouse,canonicalWarehousePair} from '../inventory/channelWarehouse.js';\nimport {callableCors} from '../config/cors.js';\nimport {exhibitionPosRoles,exhibitionManagementRoles,resolveExhibitionForStaff,type EventContext} from '../exhibition/multiExhibitionPolicy.js';\nconst idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);\n","import {createHash} from 'node:crypto';\nimport {FieldValue,getFirestore} from 'firebase-admin/firestore';\nimport {HttpsError,onCall} from 'firebase-functions/v2/https';\nimport {callableCors} from '../config/cors.js';\nimport {exhibitionPosRoles,exhibitionManagementRoles,resolveExhibitionForStaff,type EventContext} from '../exhibition/multiExhibitionPolicy.js';\nconst idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);\n"],[" if(Buffer.byteLength(JSON.stringify(d),'utf8')>150000)throw new HttpsError('resource-exhausted','Exhibition bill is too large for safe checkout recovery.');\n return d;\n}\n/** Fresh, exact event-only batch and paired POS stock check. Never reserves or\n * mutates stock; the existing invoice transaction rechecks every allocation. */\nasync function requireSaleableExhibitionStock(db:Firestore,tx:Transaction,v:any){\n const master=(await tx.get(db.doc('businessSettings/warehouseLocations'))).data();\n if(channelWarehouse(master,'exhibition')!=='exhibition')fail('Exhibition warehouse requires review before collecting payment.');\n for(const line of v.bill.cart){\n  const product=(await tx.get(db.doc('products/'+line.productId))).data();\n  if(!product||product.status!=='active')fail('Original bill product is unavailable; review payment before retrying.');\n  const divisor=line.saleUnit==='piece'?product!.piecesPerPack:1;\n  if(!Number.isInteger(divisor)||divisor<(line.saleUnit==='piece'?2:1)||divisor>10000)fail('Original bill unit requires review before retrying.');\n  const rows=await tx.get(db.collection('inventoryBatches').where('productId','==',line.productId).where('status','==','active'));\n  const candidates=rows.docs.filter(b=>b.get('warehouseId')==='exhibition'&&b.get('warehouseType')==='exhibition'&&b.get('exhibitionId')===v.eventId&&Number(b.get('remainingQty'))>0&&(!b.get('expiryDate')||typeof b.get('expiryDate')==='string'&&b.get('expiryDate')>=day()));\n  let available=0;\n  for(const b of candidates){\n   const pos=(await tx.get(db.doc('posStockBatches/'+b.id))).data();\n   if(!canonicalWarehousePair(b.data(),pos,'exhibition')||pos?.exhibitionId!==v.eventId)fail('Exhibition stock evidence differs; review stock and original payment before retrying.');\n   available+=Number(b.get('remainingQty'));\n  }\n  const required=line.qty*(line.saleUnit==='piece'?Math.round(100000000/divisor)/100000000:1);\n  if(available+0.0000001<required)fail('Insufficient saleable stock at this exhibition. Transfer stock, then retry only the original payment; do not collect again.');\n }\n}\n/** Existing POS remains the only billing transaction. This callable registers an\n * immutable payment/bill recovery intent and never posts a sale or collects money. */\nexport const manageExhibitionPosAttempt=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{\n"," if(Buffer.byteLength(JSON.stringify(d),'utf8')>150000)throw new HttpsError('resource-exhausted','Exhibition bill is too large for safe checkout recovery.');\n return d;\n}\n/** Existing POS remains the only billing transaction. This callable registers an\n * immutable payment/bill recovery intent and never posts a sale or collects money. */\nexport const manageExhibitionPosAttempt=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{\n"],["  return db.runTransaction(async tx=>{\n   const [p,c,a,event,drawer,shift]=await Promise.all([tx.get(actor),tx.get(control),tx.get(attempt),tx.get(db.doc('exhibitionEvents/'+v.eventId)),tx.get(db.doc('exhibitionCashierControls/'+v.eventId)),tx.get(db.doc('cashierShifts/'+v.drawerId))]);\n   if(!active(p.data()))throw new HttpsError('permission-denied','Active staff required.');\n   if(a.exists){if(a.get('uid')!==uid||a.get('fingerprint')!==fingerprint)return fail('This checkout request has different bill details.');\n    // A previously recorded paid shortage remains the same immutable payment.\n    // Clear its stock-review hold only after fresh paired stock is present.\n    if(a.get('status')==='prepared'&&a.get('stockAllocationRequiredVersion')===1&&a.get('stockReviewRequired')===true){\n     try{await requireSaleableExhibitionStock(db,tx,v);}catch(err){if(err instanceof HttpsError&&err.code==='failed-precondition')return {attemptId,...a.data(),replayed:true};throw err;}\n     tx.update(attempt,{stockReviewRequired:false});return {attemptId,...a.data(),stockReviewRequired:false,replayed:true};\n    }return {attemptId,...a.data(),replayed:true};}\n   const priorId=c.get('attemptId');\n   if(priorId){if(!idOk(priorId))return fail('Checkout recovery requires management review.');const prior=await tx.get(db.doc('exhibitionPosAttempts/'+priorId));if(!prior.exists||prior.get('uid')!==uid||prior.get('status')==='prepared')return fail('Recover your original exhibition payment before starting another bill.');}\n   const e=event.data();\n   if(!e||e.stockScopeVersion!==1||!resolveExhibitionForStaff([{id:v.eventId,...e} as EventContext],uid,p.get('role'),day(),v.eventId).eligibleIds.includes(v.eventId)||v.requestedSaleDate<e.startDate||v.requestedSaleDate>e.endDate)return fail('Original exhibition is not assigned or open.');\n   if(drawer.get('eventId')!==v.eventId||drawer.get('status')!=='open'||drawer.get('activeShiftId')!==v.drawerId||shift.get('status')!=='open'||shift.get('eventId')!==v.eventId||typeof shift.get('cashierUid')!=='string'||!shift.get('cashierUid'))return fail('Original exhibition drawer changed.');\n   if(v.heldBillId){const h=await tx.get(db.doc('exhibitionHeldBills/'+v.heldBillId));if(h.get('status')!=='resumed'||h.get('claimedBy')!==uid||h.get('eventId')!==v.eventId)return fail('The resumed bill is not yours or is no longer available.');}\n   let stockReviewRequired=false;\n   try{await requireSaleableExhibitionStock(db,tx,v);}catch(err){\n    // Stock may have sold concurrently after staff physically received payment.\n    // Keep an immutable server-side recovery receipt; do not create an invoice\n    // or permit a fresh shortage. Unpaid attempts remain rejected.\n    if(!(err instanceof HttpsError&&err.code==='failed-precondition')||v.paymentConfirmed!==true||['credit','cod'].includes(String(v.paymentMode).toLowerCase()))throw err;\n    stockReviewRequired=true;\n   }\n   const values={uid,eventId:v.eventId,drawerId:v.drawerId,requestId:d.requestId,fingerprint,intent:v,status:'prepared',stockAllocationRequiredVersion:1,stockReviewRequired};\n   tx.create(attempt,{...values,createdAt:FieldValue.serverTimestamp()});tx.set(control,{attemptId,updatedAt:FieldValue.serverTimestamp()});\n   return {attemptId,...values,replayed:false};\n  });\n","  return db.runTransaction(async tx=>{\n   const [p,c,a,event,drawer,shift]=await Promise.all([tx.get(actor),tx.get(control),tx.get(attempt),tx.get(db.doc('exhibitionEvents/'+v.eventId)),tx.get(db.doc('exhibitionCashierControls/'+v.eventId)),tx.get(db.doc('cashierShifts/'+v.drawerId))]);\n   if(!active(p.data()))throw new HttpsError('permission-denied','Active staff required.');\n   if(a.exists){if(a.get('uid')!==uid||a.get('fingerprint')!==fingerprint)return fail('This checkout request has different bill details.');return {attemptId,...a.data(),replayed:true};}\n   const priorId=c.get('attemptId');\n   if(priorId){if(!idOk(priorId))return fail('Checkout recovery requires management review.');const prior=await tx.get(db.doc('exhibitionPosAttempts/'+priorId));if(!prior.exists||prior.get('uid')!==uid||prior.get('status')==='prepared')return fail('Recover your original exhibition payment before starting another bill.');}\n   const e=event.data();\n   if(!e||e.stockScopeVersion!==1||!resolveExhibitionForStaff([{id:v.eventId,...e} as EventContext],uid,p.get('role'),day(),v.eventId).eligibleIds.includes(v.eventId)||v.requestedSaleDate<e.startDate||v.requestedSaleDate>e.endDate)return fail('Original exhibition is not assigned or open.');\n   if(drawer.get('eventId')!==v.eventId||drawer.get('status')!=='open'||drawer.get('activeShiftId')!==v.drawerId||shift.get('status')!=='open'||shift.get('eventId')!==v.eventId||typeof shift.get('cashierUid')!=='string'||!shift.get('cashierUid'))return fail('Original exhibition drawer changed.');\n   if(v.heldBillId){const h=await tx.get(db.doc('exhibitionHeldBills/'+v.heldBillId));if(h.get('status')!=='resumed'||h.get('claimedBy')!==uid||h.get('eventId')!==v.eventId)return fail('The resumed bill is not yours or is no longer available.');}\n   const values={uid,eventId:v.eventId,drawerId:v.drawerId,requestId:d.requestId,fingerprint,intent:v,status:'prepared'};\n   tx.create(attempt,{...values,createdAt:FieldValue.serverTimestamp()});tx.set(control,{attemptId,updatedAt:FieldValue.serverTimestamp()});\n   return {attemptId,...values,replayed:false};\n  });\n"]]],["functions/src/pos/walkInCheckout.ts","88c5d24975c41de7f652ed0a7b2fa2856bda7d4c","6589930b8b55c2620982bd946f5caeb543fe49a0",[["    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });\n    const offset = (Date.parse(saleDate) - Date.parse(today)) / 86400000;\n    current(offset >= -30 && offset <= (exhibition ? 1 : 0));\n\n    if (dueDate) current(dueDate >= today);\n    const start = Number(today.slice(0, 4)) - Number(Number(today.slice(5, 7)) < 4);\n    const financialYear = start + '-' + String(start + 1).slice(-2);\n","    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });\n    const offset = (Date.parse(saleDate) - Date.parse(today)) / 86400000;\n    current(offset >= -30 && offset <= (exhibition ? 1 : 0));\n    const overstock = exhibition && offset >= 0;\n    if (dueDate) current(dueDate >= today);\n    const start = Number(today.slice(0, 4)) - Number(Number(today.slice(5, 7)) < 4);\n    const financialYear = start + '-' + String(start + 1).slice(-2);\n"],["          endDate: legacy.endDate,\n        };\n      }\n      current(filled(e.state) && filled(e.eventName) && e.stockScopeVersion !== 1);\n      e = { ...e, venue: e.venue ?? '', city: e.city ?? '', pincode: e.pincode ?? '' };\n    }\n\n","          endDate: legacy.endDate,\n        };\n      }\n      current(filled(e.state) && filled(e.eventName));\n      e = { ...e, venue: e.venue ?? '', city: e.city ?? '', pincode: e.pincode ?? '' };\n    }\n\n"],["    const requiredWarehouse=channelWarehouse(warehouseMaster,channel);\n    const items = [];\n    const deductions = [];\n\n    let gross = 0,\n      tax = 0,\n      central = 0;\n","    const requiredWarehouse=channelWarehouse(warehouseMaster,channel);\n    const items = [];\n    const deductions = [];\n    const shortages = [];\n    let gross = 0,\n      tax = 0,\n      central = 0;\n"],["      }\n      const needed = piece ? Math.round((unitsLeft * scale) / divisor) : unitsLeft;\n      const required = allocated + needed;\n      current(!needed);\n      const sellingPaise = isFree ? 0 : (finalPaise ?? expectedPaise);\n      const unitPrice = sellingPaise / 100;\n      const amount = quantity * sellingPaise;\n","      }\n      const needed = piece ? Math.round((unitsLeft * scale) / divisor) : unitsLeft;\n      const required = allocated + needed;\n      current(!needed || overstock);\n      if (needed) shortages.push({ productId, quantity: needed / scale });\n      const sellingPaise = isFree ? 0 : (finalPaise ?? expectedPaise);\n      const unitPrice = sellingPaise / 100;\n      const amount = quantity * sellingPaise;\n"],["          totalTax: lineTax / 100,\n          grossValue: amount / 100,\n        },\n\n      });\n    }\n\n","          totalTax: lineTax / 100,\n          grossValue: amount / 100,\n        },\n        ...(overstock\n          ? {\n              stockFulfilment: {\n                status: needed ? 'shortage_pending' : 'stock_fulfilled',\n                allocatedFromStock: (required - needed) / scale,\n                pendingQuantity: needed / scale,\n              },\n            }\n          : {}),\n      });\n    }\n\n"],["            exhibitionPincode: e.pincode,\n            exhibitionStartDate: e.startDate,\n            exhibitionEndDate: e.endDate,\n\n          }\n        : {}),\n    });\n","            exhibitionPincode: e.pincode,\n            exhibitionStartDate: e.startDate,\n            exhibitionEndDate: e.endDate,\n            ...(overstock\n              ? {\n                  stockOverride: {\n                    type: 'exhibition_overstock',\n                    date: saleDate,\n                    enabled: true,\n                    expiresOn: new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10),\n                    note: 'Unallocated quantity requires fulfilment.',\n                  },\n                  stockFulfilmentStatus: shortages.length ? 'shortage_pending' : 'stock_fulfilled',\n                  stockShortageLines: shortages,\n                }\n              : {}),\n          }\n        : {}),\n    });\n"]]]];
function exactPreAccessRuntimeBytes(path,actual){
 const overstockPatch=EXHIBITION_NO_OVERSTOCK_RUNTIME_REVERSE.find(row=>row[0]===path);if(overstockPatch){const gitBlob=bytes=>createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');assert.equal(gitBlob(actual),overstockPatch[1]);let text=actual.toString('utf8');for(const [reviewed,prior] of overstockPatch[3]){assert.equal(text.split(reviewed).length,2);text=text.replace(reviewed,prior);}actual=Buffer.from(text);assert.equal(gitBlob(actual),overstockPatch[2]);}
 const patch=CRM_WA_RUNTIME_REVERSE.find(row=>row[0]===path);if(patch){const gitBlob=bytes=>createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');assert.equal(gitBlob(actual),patch[1],path);let text=actual.toString('utf8');for(const [reviewed,prior] of patch[3]){assert.equal(text.split(reviewed).length,2,path);text=text.replace(reviewed,prior);}actual=Buffer.from(text);assert.equal(gitBlob(actual),patch[2],path);}
 const gitBlob=bytes=>createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 if(path==='functions/src/inventory/bulkWarehouseTransfer.ts'){
  assert.equal(gitBlob(actual),'c42ea9ba152a01bb5003f282b4832940246e70aa');
  let text=actual.toString('utf8');for(const [reviewed,prior] of [["type Line={sourceBatchId:string;quantity:number}|{sourceBatchId:string;moveEntireRemaining:true};\nconst isEntire=(line:Line):line is Extract<Line,{moveEntireRemaining:true}>=>('moveEntireRemaining' in line);\n// Up to 0.0001 physical pieces of historic floating-point residue only. This is\n// for display/validation; the stored stock quantity itself is never rounded.\nconst physicalEstimate=(qty:number,divisor:unknown):number|null=>{if(!Number.isSafeInteger(divisor)||Number(divisor)<2||Number(divisor)>1000000)return null;const exact=qty*Number(divisor),estimate=Math.round(exact);return Number.isSafeInteger(estimate)&&estimate>0&&Math.abs(exact-estimate)<=0.0001?estimate:null;};\n","type Line={sourceBatchId:string;quantity:number};\n"],["  if(!line||typeof line!=='object'||Array.isArray(line)||!idOk(line.sourceBatchId))throw new HttpsError('invalid-argument','Select a valid batch.',{notApplied:true});\n  const keys=Object.keys(line).sort().join(',');\n  if(keys==='moveEntireRemaining,sourceBatchId'&&line.moveEntireRemaining===true)return {sourceBatchId:line.sourceBatchId,moveEntireRemaining:true};\n  if(keys!=='quantity,sourceBatchId'||!Number.isSafeInteger(line.quantity)||line.quantity<=0||line.quantity>1000000)\n   throw new HttpsError('invalid-argument','Enter a positive whole-unit quantity or select Move entire remaining batch.',{notApplied:true});\n","  if(!line||typeof line!=='object'||Array.isArray(line)||Object.keys(line).sort().join(',')!=='quantity,sourceBatchId'||!idOk(line.sourceBatchId)||!Number.isSafeInteger(line.quantity)||line.quantity<=0||line.quantity>1000000)\n   throw new HttpsError('invalid-argument','Enter a positive whole-unit quantity for each batch (up to 1,000,000).',{notApplied:true});\n"],["  const entireProductIds=[...new Set(lines.flatMap((line,i)=>isEntire(line)&&idOk(sources[i].data()?.productId)?[sources[i].data()!.productId as string]:[]))];\n  const entireProductSnaps=await Promise.all(entireProductIds.map(id=>tx.get(db.doc('products/'+id))));\n",""],["   const identity={sourceBatchId:line.sourceBatchId,productId:lot.productId,productName:String(lot.productName??''),batchNo:String(lot.batchNo??''),expiryDate:String(lot.expiryDate??''),available:lot.remainingQty};\n   if(isEntire(line)){\n    const qty=lot.remainingQty as number,product=entireProductSnaps.find(x=>x.id===lot.productId)?.data();\n    if(Number.isInteger(qty)||qty>1000000||!product||product.status!=='active'||typeof product.piecePrice!=='number'||!Number.isFinite(product.piecePrice)||product.piecePrice<=0||typeof product.sku!=='string'||!product.sku||lot.sku!==product.sku||pos.sku!==lot.sku||String(lot.lastMovementId??'')!==String(pos.lastMovementId??''))return fail(label+': only a matching active fractional lot with an active Product Master may be moved in full.');\n    const estimatedPieces=physicalEstimate(qty,product.piecesPerPack);\n    if(estimatedPieces===null)return fail(label+': remaining pack balance is not consistent with whole physical pieces. Review the batch before transferring.');\n    return {...identity,quantity:qty,after:0,moveEntireRemaining:true as const,piecesPerPack:product.piecesPerPack as number,estimatedPieces};\n   }\n",""],["   return {...identity,quantity:line.quantity,after};\n","   return {sourceBatchId:line.sourceBatchId,productId:lot.productId,productName:String(lot.productName??''),batchNo:String(lot.batchNo??''),expiryDate:String(lot.expiryDate??''),available:lot.remainingQty,quantity:line.quantity,after};\n"],["  const reviewDigest=hash([uid,from,to,movementDate,note,rows,version(config),sources.map(version),mirrors.map(version),...(scoped?[sourceEvent,destinationEvent,eventSnaps.map(version)]:[]),...(entireProductSnaps.length?[entireProductSnaps.map(version)]:[])]);\n","  const reviewDigest=hash([uid,from,to,movementDate,note,rows,version(config),sources.map(version),mirrors.map(version),...(scoped?[sourceEvent,destinationEvent,eventSnaps.map(version)]:[])]);\n"],["   tx.create(transferRef,{sourceBatchId:row.sourceBatchId,destinationBatchId,productId:row.productId,productName,sku,batchNo,quantity:row.quantity,fromWarehouse:from,toWarehouse:to,fromWarehouseName:sourceName,toWarehouseName:destName,movementDate,note,status:'completed',createdAt:stamp,createdBy:uid,sourceMovementId:outId,destinationMovementId:inId,bulkTransferId:receiptId,...('moveEntireRemaining' in row?{moveEntireRemaining:true,estimatedPieces:row.estimatedPieces,piecesPerPack:row.piecesPerPack}:{}),...(scoped?{sourceEventId:sourceEvent,destinationEventId:destinationEvent}:{})});\n","   tx.create(transferRef,{sourceBatchId:row.sourceBatchId,destinationBatchId,productId:row.productId,productName,sku,batchNo,quantity:row.quantity,fromWarehouse:from,toWarehouse:to,fromWarehouseName:sourceName,toWarehouseName:destName,movementDate,note,status:'completed',createdAt:stamp,createdBy:uid,sourceMovementId:outId,destinationMovementId:inId,bulkTransferId:receiptId,...(scoped?{sourceEventId:sourceEvent,destinationEventId:destinationEvent}:{})});\n"],["   return {transferId,sourceBatchId:row.sourceBatchId,destinationBatchId,quantity:row.quantity,...('moveEntireRemaining' in row?{moveEntireRemaining:true,estimatedPieces:row.estimatedPieces,piecesPerPack:row.piecesPerPack}:{})};\n","   return {transferId,sourceBatchId:row.sourceBatchId,destinationBatchId,quantity:row.quantity};\n"]]){assert.equal(text.split(reviewed).length,2);text=text.replace(reviewed,prior);}
  const prior=Buffer.from(text);assert.equal(gitBlob(prior),'6ff3410bd5f776c399db4656361aa2a7ec0fc245');return prior;
 }
 if(path==='functions/src/pos/manageExhibitionPosAttempt.ts'){
  assert.equal(gitBlob(actual),'d6606dbea7bcfbc7d7e85f99655815c1de37d7f3');
  let text=actual.toString('utf8');for(const [reviewed,prior] of [["   if(drawer.get('eventId')!==v.eventId||drawer.get('status')!=='open'||drawer.get('activeShiftId')!==v.drawerId||shift.get('status')!=='open'||shift.get('eventId')!==v.eventId||typeof shift.get('cashierUid')!=='string'||!shift.get('cashierUid'))return fail('Original exhibition drawer changed.');\n","   if(drawer.get('status')!=='open'||drawer.get('activeShiftId')!==v.drawerId||shift.get('status')!=='open'||shift.get('eventId')!==v.eventId||shift.get('cashierUid')!==uid)return fail('Original exhibition drawer changed.');\n"]]){assert.equal(text.split(reviewed).length,2);text=text.replace(reviewed,prior);}
  const prior=Buffer.from(text);assert.equal(gitBlob(prior),'c3f369b300f9043023821d35d39f4779c540591c');return prior;
 }
 if(path==='functions/src/index.ts'){
  const suffix=Buffer.from("export {readStaffFeatureAccess,manageStaffFeaturePolicies} from './administration/featureAccessPolicy.js';\nexport {readGeneralSalesRegister} from './sales/readGeneralSalesRegister.js';\nexport {readOwnAttendanceHistory} from './hr/readOwnAttendanceHistory.js';\n");
  assert.equal(gitBlob(actual),'7389fda2ab5ebe778566e04f6a29507c1595508f');
  assert.ok(actual.subarray(-suffix.length).equals(suffix));const prior=actual.subarray(0,-suffix.length);
  assert.equal(gitBlob(prior),'ab6c1b35f7a183cd1edf414afde8137db48204e6');return prior;
 }
 if(path==='functions/src/hr/manageHrRecords.ts'){
  const old="if (action === 'reviewAdminAttendanceCorrection' || action === 'saveAdminAttendanceCorrection') {";
  const reviewed="if (['reviewAdminAttendanceCorrection','saveAdminAttendanceCorrection','reviewHistoricalAttendanceEntry','saveHistoricalAttendanceEntry'].includes(action)) {";
  assert.equal(gitBlob(actual),'a2b1a73f24592566e5b673efb5c4bdc21e8c3723');
  const text=actual.toString('utf8');assert.equal(text.split(reviewed).length,2);const prior=Buffer.from(text.replace(reviewed,old));
  assert.equal(gitBlob(prior),'ac9cb83f85cf20599fcd70dc496102448c810185');return prior;
 }
 return actual;
}
const BI_DATE_HOTFIX_SOURCE={"c214cd207dcb6b78a4f1e33632c71e78fac5f2c6":"2449007fa50b4da0fa1d6aa43f73352c0fe51c40"};
function unwrapExhibitionNoOverstock(current){
 if(current.reviewKind!=='reviewed_exhibition_no_overstock_v1')return current;
 assert.equal(current.before,'e1ecac0e8d594c19cb69db06417cc5984d0938cc');assert.deepEqual(current.reviewedExports,['manageExhibitionPosAttempt','storeCashCheckout']);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-customer-compact-header-823.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'b43f3d6822430c06bd7c38e32f61b14e42911141');assert.equal(current.blobs['scripts/functions-deploy-reviewed-customer-compact-header-823.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_customer_compact_header_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),["firestore.rules","firestore.rules.src","functions/src/pos/manageExhibitionPosAttempt.ts","functions/src/pos/walkInCheckout.ts","functions/test/multiExhibitionPosAttempt.emulator.mjs","functions/test/walkInCheckout.emulator.mjs"]);
 return previous;
}
function unwrapCustomerCompactHeader(current){
 current=unwrapExhibitionNoOverstock(current);
 if(current.reviewKind!=='reviewed_customer_compact_header_ui_noop')return current;
 assert.equal(current.before,'5f269c7c8580dac1a48071b6c91cadadb37846d8');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-crm-wa-handoff-822.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'b0218eeb1126478f8fd1ce23a783a112dd78a3da');assert.equal(current.blobs['scripts/functions-deploy-reviewed-crm-wa-handoff-822.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_crm_whatsapp_handoff_v1');assert.deepEqual(previous.reviewedExports,["resolveCrmWhatsAppHandoff","manageWhatsAppTemplates","sendApprovedWhatsAppTemplate","sendWhatsAppMessage"]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),[]);
 return previous;
}
function unwrapCrmWaHandoff(current){
 current=unwrapCustomerCompactHeader(current);
 if(current.reviewKind!=='reviewed_crm_whatsapp_handoff_v1')return current;
 assert.equal(current.before,'1ac7ec331538a5b4c83ae9bb2d8f1b9364207b7d');assert.deepEqual(current.reviewedExports,["resolveCrmWhatsAppHandoff","manageWhatsAppTemplates","sendApprovedWhatsAppTemplate","sendWhatsAppMessage"]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-books-reports-read-optimization-820.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'7e9255eff090df5111e96e8b72f2f6d9747b7de8');assert.equal(current.blobs['scripts/functions-deploy-reviewed-books-reports-read-optimization-820.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_books_reports_read_optimization_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),["functions/src/index.ts","functions/src/whatsapp/crmWhatsAppHandoff.ts","functions/src/whatsapp/crmWhatsAppTemplateSend.ts","functions/src/whatsapp/inbox.ts","functions/test/crmWhatsAppHandoff.emulator.mjs"]);
 return previous;
}
function unwrapBooksReportsReadOptimization(current){
 current=unwrapCrmWaHandoff(current);
 if(current.reviewKind!=='reviewed_books_reports_read_optimization_ui_noop')return current;
 assert.equal(current.before,'b6c8424f862a8b9fac9ea53683148d04f64bd8a5');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-inventory-slim-header-821.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'47bf275ed6c3792bc75950802fe2cefb16a71397');assert.equal(current.blobs['scripts/functions-deploy-reviewed-inventory-slim-header-821.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_inventory_slim_header_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),[]);
 return previous;
}
function unwrapInventorySlimHeader(current){
 current=unwrapBooksReportsReadOptimization(current);
 if(current.reviewKind!=='reviewed_inventory_slim_header_ui_noop')return current;
 assert.equal(current.before,'f18375683e788ca7b8a1ed1dcee6c47e465cc83a');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-customer-workspace-cache-819.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'75e2bddd2210a6d75b6572d1781b4e58ca8f5e97');assert.equal(current.blobs['scripts/functions-deploy-reviewed-customer-workspace-cache-819.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_customer_workspace_cache_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapCustomerWorkspaceCache(current){
 current=unwrapInventorySlimHeader(current);
 if(current.reviewKind!=='reviewed_customer_workspace_cache_ui_noop')return current;
 assert.equal(current.before,'b5e21474a2213ffe42ad244e6398fa8cdb978206');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-crm-callnow-display-818.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'b89c0c225d8e9d2b6b3c560a0e57b7144e2fd65d');assert.equal(current.blobs['scripts/functions-deploy-reviewed-crm-callnow-display-818.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_crm_callnow_display_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),[]);
 return previous;
}
function unwrapCrmCallNowDisplay(current){
 current=unwrapCustomerWorkspaceCache(current);
 if(current.reviewKind!=='reviewed_crm_callnow_display_ui_noop')return current;
 assert.equal(current.before,'8b263eb37be424cdfd81c5026d61ceb5abeb2c54');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-inventory-compact-817.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'c3d958b5d060974c50b2390c0fc99a31a2e07786');assert.equal(current.blobs['scripts/functions-deploy-reviewed-inventory-compact-817.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_inventory_compact_workspace_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),[]);
 return previous;
}
function unwrapInventoryCompact(current){
 current=unwrapCrmCallNowDisplay(current);
 if(current.reviewKind!=='reviewed_inventory_compact_workspace_ui_noop')return current;
 assert.equal(current.before,'3758ea315177262be770ed876587b12403a493d2');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-exhibition-workspace-facelift-816.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'a2c3fb3b4e531b52261120f9862ef186de6b97c3');assert.equal(current.blobs['scripts/functions-deploy-reviewed-exhibition-workspace-facelift-816.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exhibition_workspace_facelift_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapExhibitionWorkspaceFacelift(current){
 current=unwrapInventoryCompact(current);
 if(current.reviewKind!=='reviewed_exhibition_workspace_facelift_ui_noop')return current;
 assert.equal(current.before,'277ed4c7bba8157980584445b7602fc9eec88821');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-customer-dues-drilldown-815.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'bc70a489603a64b91efa9ca0678669b3fad0f527');assert.equal(current.blobs['scripts/functions-deploy-reviewed-customer-dues-drilldown-815.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_customer_dues_drilldown_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),[]);
 return previous;
}
function unwrapCustomerDuesDrilldown(current){
 current=unwrapExhibitionWorkspaceFacelift(current);
 if(current.reviewKind!=='reviewed_customer_dues_drilldown_ui_noop')return current;
 assert.equal(current.before,'b5872ba4ba00a3a03910faac0b5f6b51f63e4a84');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-shared-exhibition-drawer-814.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'d16c0dc7c4d100e7188d83a98a51dc6ea45257a6');assert.equal(current.blobs['scripts/functions-deploy-reviewed-shared-exhibition-drawer-814.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_shared_exhibition_drawer_v1');assert.deepEqual(previous.reviewedExports,['manageExhibitionPosAttempt']);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),[]);
 return previous;
}
function unwrapSharedExpoDrawer(current){
 current=unwrapCustomerDuesDrilldown(current);
 if(current.reviewKind!=='reviewed_shared_exhibition_drawer_v1')return current;
 assert.equal(current.before,'e4bab4148d5fefadd9c2ab0988b034bf2b5e740d');assert.deepEqual(current.reviewedExports,['manageExhibitionPosAttempt']);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-fractional-batch-transfer-813.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'338b7f6180617b941470bd2c75c51202736daeff');assert.equal(current.blobs['scripts/functions-deploy-reviewed-fractional-batch-transfer-813.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exact_fractional_batch_transfer_v1');assert.deepEqual(previous.reviewedExports,["manageInventoryTransactions"]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),["firestore.rules","firestore.rules.src","functions/src/pos/manageExhibitionPosAttempt.ts","functions/test/multiExhibitionPosAttempt.emulator.mjs"]);
 return previous;
}
function unwrapFractionalBatchTransfer(current){
 current=unwrapSharedExpoDrawer(current);
 if(current.reviewKind!=='reviewed_exact_fractional_batch_transfer_v1')return current;
 assert.equal(current.before,'a6497760bb18a7e33f130e94d9aae7caab888ffd');assert.deepEqual(current.reviewedExports,['manageInventoryTransactions']);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-pos-compact-notices-812.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'2c9e51fc4df40a2737f40536b9fd7106413512fc');assert.equal(current.blobs['scripts/functions-deploy-reviewed-pos-compact-notices-812.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_pos_compact_notices_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),["functions/src/inventory/bulkWarehouseTransfer.ts","functions/test/warehouseTransferRecovery.emulator.mjs"]);
 return previous;
}
function unwrapPosCompactNotices(current){
 current=unwrapFractionalBatchTransfer(current);
 if(current.reviewKind!=='reviewed_pos_compact_notices_ui_noop')return current;
 assert.equal(current.before,'07d539378a686336d7068576e03fab74f3ed46c6');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-shared-sales-register-810.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'85821bf067c918aa5e8b65055652a99bd08af02c');assert.equal(current.blobs['scripts/functions-deploy-reviewed-shared-sales-register-810.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_shared_sales_register_v1');assert.deepEqual(previous.reviewedExports,['readGeneralSalesRegister']);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),[]);
 return previous;
}
function unwrapSharedSalesRegister(current){
 current=unwrapPosCompactNotices(current);
 if(current.reviewKind!=='reviewed_shared_sales_register_v1')return current;
 assert.equal(current.before,'cb12a9d11527217ae31d55a41438aaf030c946f8');assert.deepEqual(current.reviewedExports,['readGeneralSalesRegister']);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-exhibition-attempt-recovery-811.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'365257b0d09e799392283f3a84547abc9a8f7124');assert.equal(current.blobs['scripts/functions-deploy-reviewed-exhibition-attempt-recovery-811.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exhibition_attempt_recovery_rules_v1');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),["functions/src/sales/generalSalesProjection.ts","functions/src/sales/readGeneralSalesRegister.ts","functions/test/generalSalesRegister.transport.mjs"]);
 return previous;
}
function unwrapExpoRecoveryRules(current){
 current=unwrapSharedSalesRegister(current);
 if(current.reviewKind!=='reviewed_exhibition_attempt_recovery_rules_v1')return current;
 assert.equal(current.before,'65c23f2e6c79ba36557b5859e59afa643b24796c');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-calm-dashboard-809.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'227058b788842f0dc1629aecc46bf9df51c0e683');assert.equal(current.blobs['scripts/functions-deploy-reviewed-calm-dashboard-809.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_calm_dashboard_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules').sort(),["firestore.rules","firestore.rules.src"]);
 return previous;
}
function unwrapCalmDashboard(current){
 current=unwrapExpoRecoveryRules(current);
 if(current.reviewKind!=='reviewed_calm_dashboard_ui_noop')return current;
 assert.equal(current.before,'b2ea34cd286764f7b249aadcc9b4e75d8806eff3');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-staff-feature-foundation-808.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'5b06c912c755efa96fe20de97f195a2cfb096417');assert.equal(current.blobs['scripts/functions-deploy-reviewed-staff-feature-foundation-808.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_staff_feature_access_foundation_v1');assert.deepEqual(previous.reviewedExports,["readStaffFeatureAccess","readGeneralSalesRegister","readOwnAttendanceHistory","manageHrRecords","manageStaffFeaturePolicies"]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapStaffFeatureFoundation(current){
 current=unwrapCalmDashboard(current);
 if(current.reviewKind!=='reviewed_staff_feature_access_foundation_v1')return current;
 assert.equal(current.before,'41bfb736391bfbd0e63e3ff6c8dfade5b41e9bed');assert.deepEqual(current.reviewedExports,["readStaffFeatureAccess","readGeneralSalesRegister","readOwnAttendanceHistory","manageHrRecords","manageStaffFeaturePolicies"]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-exhibition-verified-aliases-807.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'737859556c26b4b78bf08b77774e98396400130b');assert.equal(current.blobs['scripts/functions-deploy-reviewed-exhibition-verified-aliases-807.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exhibition_verified_aliases_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 const changed=["firestore.rules","firestore.rules.src","functions/src/administration/featureAccessModel.ts","functions/src/administration/featureAccessPolicy.ts","functions/src/sales/generalSalesProjection.ts","functions/src/sales/readGeneralSalesRegister.ts","functions/src/hr/adminAttendanceCorrection.ts","functions/src/hr/manageHrRecords.ts","functions/src/hr/readOwnAttendanceHistory.ts","functions/src/index.ts","functions/test/generalSalesRegister.transport.mjs","functions/test/attendanceHistoryFoundation.test.mjs","functions/test/staffFeaturePolicy.emulator.mjs"];
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')).sort(),changed.sort());
 return previous;
}
function unwrapExhibitionVerifiedAliases(current){
 current=unwrapStaffFeatureFoundation(current);
 if(current.reviewKind!=='reviewed_exhibition_verified_aliases_ui_noop')return current;
 assert.equal(current.before,'295fb89e4d2e7e3115728c1fa8ac81f603104f88');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-exhibition-identity-review-806.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'dc0bf1c6710e8bedc21af50563f1b4d0ced4a4f8');assert.equal(current.blobs['scripts/functions-deploy-reviewed-exhibition-identity-review-806.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exhibition_identity_review_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapExhibitionIdentityReview(current){
 current=unwrapExhibitionVerifiedAliases(current);
 if(current.reviewKind!=='reviewed_exhibition_identity_review_ui_noop')return current;
 assert.equal(current.before,'b692e63dbb07d8cbf7f77a57750a533d15febf68');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-exhibition-master-estimate-805.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'431c883ec06b966bb8480aeb83cb13feac45f022');assert.equal(current.blobs['scripts/functions-deploy-reviewed-exhibition-master-estimate-805.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exhibition_master_estimate_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapExhibitionMasterEstimate(current){
 current=unwrapExhibitionIdentityReview(current);
 if(current.reviewKind!=='reviewed_exhibition_master_estimate_ui_noop')return current;
 assert.equal(current.before,'30bfb5672efc6dc25a0b12e9c0e535b142251a5c');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-exhibition-date-evidence-804.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'139ec991294280090cf259bbee570feb53fb50d9');assert.equal(current.blobs['scripts/functions-deploy-reviewed-exhibition-date-evidence-804.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exhibition_date_evidence_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapExhibitionDateEvidence(current){
 current=unwrapExhibitionMasterEstimate(current);
 if(current.reviewKind!=='reviewed_exhibition_date_evidence_ui_noop')return current;
 assert.equal(current.before,'b7f0fb6e6361731f5a8ec329628a354a256887dc');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-exhibition-pnl-803.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'e8502421304d984fa8d526f9b519e17200ddbeab');assert.equal(current.blobs['scripts/functions-deploy-reviewed-exhibition-pnl-803.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exhibition_actual_pnl_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapExhibitionPnl(current){
 current=unwrapExhibitionDateEvidence(current);
 if(current.reviewKind!=='reviewed_exhibition_actual_pnl_ui_noop')return current;
 assert.equal(current.before,'d7a31524523524235d1d4599b5ad277b2f3aaafa');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-modern-shipment-802.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'63ffd1dc4299f44c1cfbf391ba43fafe9734ffe6');assert.equal(current.blobs['scripts/functions-deploy-reviewed-modern-shipment-802.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_modern_shipment_sheet_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapModernShipment(current){
 current=unwrapExhibitionPnl(current);
 if(current.reviewKind!=='reviewed_modern_shipment_sheet_ui_noop')return current;
 assert.equal(current.before,'b88084a1979d1c6bfeb7fcd5f5e9db6b79499c8f');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-packed-dispatch-801.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'deb1fdeaa9ad21a4b91daa5bd5d01f4657f86ea4');assert.equal(current.blobs['scripts/functions-deploy-reviewed-packed-dispatch-801.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_packed_dispatch_ui_rules_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.rules.src','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('functions/')||p.startsWith('firestore.')||p==='storage.rules'),[]);
 return previous;
}
function unwrapPackedDispatch(current){
 current=unwrapModernShipment(current);
 if(current.reviewKind!=='reviewed_packed_dispatch_ui_rules_noop')return current;
 assert.equal(current.before,'a113f4e78ada9e4a19c5bf4400f773e52d54297a');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-unified-orders-800.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'7e696e9d1549bcf19412b2e0c131cc10c417d8af');assert.equal(current.blobs['scripts/functions-deploy-reviewed-unified-orders-800.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_unified_online_orders_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 assert.deepEqual(current.paths.filter(p=>p.startsWith('firestore.')),['firestore.rules','firestore.rules.src']);
 return previous;
}
function unwrapUnifiedOrders(current){
 current=unwrapPackedDispatch(current);
 if(current.reviewKind!=='reviewed_unified_online_orders_ui_noop')return current;
 assert.equal(current.before,'1c274a7cac118554ed22d4e67edccf98275aec21');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-pos-dispatch-799.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'a901915e34ae586ad4c2aa8258c12160312799f6');assert.equal(current.blobs['scripts/functions-deploy-reviewed-pos-dispatch-799.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_pos_dispatch_schema_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 return previous;
}
function unwrapPosDispatchSchema(current){
 current=unwrapUnifiedOrders(current);
 if(current.reviewKind!=='reviewed_pos_dispatch_schema_ui_noop')return current;
 assert.equal(current.before,'21ad91bddab55947ade24cbf16d6e6dae5f192fc');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-exhibition-manager-798.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'9e5188441ffee48a16f3cc7009861e85703350ac');assert.equal(current.blobs['scripts/functions-deploy-reviewed-exhibition-manager-798.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_exhibition_manager_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 return previous;
}
function unwrapExhibitionManager(current){
 current=unwrapPosDispatchSchema(current);
 if(current.reviewKind!=='reviewed_exhibition_manager_ui_noop')return current;
 assert.equal(current.before,'60f863bfc9ade9277be24d00f5073b238f0fbf0a');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-compact-dashboard-797.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'98ee29eeee0f49ff0c9dc9ec25c30f488abfb367');assert.equal(current.blobs['scripts/functions-deploy-reviewed-compact-dashboard-797.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_compact_dashboard_layout_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 return previous;
}
function unwrapCompactDashboard(current){
 current=unwrapExhibitionManager(current);
 if(current.reviewKind!=='reviewed_compact_dashboard_layout_noop')return current;
 assert.equal(current.before,'ea2abb12bc36c3913a9ba7bb78611358e2e3a294');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-bi-date-hotfix-796.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'4b231fd2da1a313bc42edd03c2850d189acd45c9');assert.equal(current.blobs['scripts/functions-deploy-reviewed-bi-date-hotfix-796.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_bi_date_bucket_hotfix_v1');assert.deepEqual(previous.reviewedExports,['publishBusinessIntelligenceProjection']);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 return previous;
}
export function readExactBiDateHotfixReview(){
 const head=JSON.parse(readFileSync(new URL('../scripts/functions-deploy-reviewed-scope.json',import.meta.url),'utf8'));
 const current=unwrapCompactDashboard(head);assert.equal(current.reviewKind,'reviewed_bi_date_bucket_hotfix_v1');
 unwrapBiDateHotfix(current);return current;
}
function unwrapBiDateHotfix(current){
 current=unwrapCompactDashboard(current);
 if(current.reviewKind!=='reviewed_bi_date_bucket_hotfix_v1')return current;
 assert.equal(current.before,'2c61bb01f3819e8debe13b9d1c1fd3f43b9be1f8');assert.deepEqual(current.reviewedExports,['publishBusinessIntelligenceProjection']);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-report-profitability-795.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'5d5f0beaa367c852f31d272a925ec811e3c3c3a5');assert.equal(current.blobs['scripts/functions-deploy-reviewed-report-profitability-795.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_reports_profitability_reads_noop');assert.deepEqual(previous.reviewedExports,[]);
 const changed={"functions/src/bi/biReports.ts":{"c214cd207dcb6b78a4f1e33632c71e78fac5f2c6":"2449007fa50b4da0fa1d6aa43f73352c0fe51c40"},"functions/test/businessIntelligence.emulator.mjs":{"329f81c1218d62e3e455dfa2b0ffd6776e4bd214":"5501baed642e8fabb8a2b75d01a20e79236c9c09"},"tests/business-intelligence-boundary.test.mjs":{"95fcf3591346a9919ab8b3bf45f6bbe490c65937":"491cd4d9b8ba4efcdca70c844dd7a7cdc72cb891"}};
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p)){
   if(changed[p]){assert.equal(current.blobs[p],changed[p][h],p);const actual=readFileSync(new URL('../'+p,import.meta.url));assert.equal(createHash('sha1').update('blob '+actual.length).update(Buffer.from([0])).update(actual).digest('hex'),changed[p][h],p);}
   else assert.equal(current.unchangedBlobs[p],h,p);
 }
 return previous;
}
function unwrapReportsProfitReview(current){
 current=unwrapBiDateHotfix(current);
 if(current.reviewKind!=='reviewed_reports_profitability_reads_noop')return current;
 assert.equal(current.before,'3de7a8c23c087052c70dbd12f3ece7aef91e8cee');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-purchase-display-794.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'57ec2c96def0f8ea902c023714531c69679459f8');assert.equal(current.blobs['scripts/functions-deploy-reviewed-purchase-display-794.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_purchase_display_reads_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 return previous;
}
function unwrapPurchaseDisplayReview(current){
 current=unwrapReportsProfitReview(current);
 if(current.reviewKind!=='reviewed_purchase_display_reads_noop')return current;
 assert.equal(current.before,'844e3d462a7cacd9f215b455ce0c6985d12c7271');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-read-efficiency-793.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'f6e9931ee28559709d35d964606a7fbcedd4d2a0');assert.equal(current.blobs['scripts/functions-deploy-reviewed-read-efficiency-793.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_frontend_read_efficiency_noop');assert.deepEqual(previous.reviewedExports,[]);
 for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
 return previous;
}
export function readReviewedReleaseContext(){
 let current=JSON.parse(readFileSync(new URL('../scripts/functions-deploy-reviewed-scope.json',import.meta.url),'utf8'));
 current=unwrapPurchaseDisplayReview(current);
 if(current.reviewKind==="reviewed_frontend_read_efficiency_noop"){
  assert.equal(current.before,"87492f79d4c68fa9f03775a46fcff0a11e2b8ce2");assert.deepEqual(current.reviewedExports,[]);
  const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-bi-publisher-792.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
  assert.equal(sha,"e6b61915f2bec79cd4b731d0e7b8541080e4c784");assert.equal(current.blobs["scripts/functions-deploy-reviewed-bi-publisher-792.json"],sha);
  const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_bi_projection_publisher_v1');assert.deepEqual(previous.reviewedExports,['publishBusinessIntelligenceProjection']);
  for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind==="reviewed_bi_projection_publisher_v1"){
  assert.equal(current.before,"21f54bd86285df69554c5eb9b0103093138d75a0");assert.deepEqual(current.reviewedExports,["publishBusinessIntelligenceProjection"]);
  const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-dormant-bi-791.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
  assert.equal(sha,"e56f7a1f9407b2dd48f9d79c4251e03c2fe46ddc");assert.equal(current.blobs["scripts/functions-deploy-reviewed-dormant-bi-791.json"],sha);
  const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_dormant_bi_noop');assert.deepEqual(previous.reviewedExports,[]);
  for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind==="reviewed_dormant_bi_noop"){
  assert.equal(current.before,"fdd087e072c1b0373d5b41a3208af15da1dbc5a7");assert.deepEqual(current.reviewedExports,[]);
  const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-multi-exhibition-790.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
  assert.equal(sha,"e83de25931dab1a6c8d8c038afa6ec1566454188");assert.equal(current.blobs["scripts/functions-deploy-reviewed-multi-exhibition-790.json"],sha);
  const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_multi_exhibition_existing_pos_v1');
  for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(!current.paths.includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind==="reviewed_multi_exhibition_existing_pos_v1"){
  assert.equal(current.before,"809516df21b6bd80a08301403cbf8f0c12bd05f3");assert.deepEqual(current.reviewedExports,["manageInventoryTransactions","recordPurchaseGoodsReceipt","recordPurchaseInvoiceWithStock","createPurchaseReturn","reviewExhibitionStockCorrection","replaceStoreInvoiceWithExhibition","manageStaffCounterExpenses","voidDuplicateCounterExpenses","getCashierClosingSummary","openCashierShift","closeCashierShift","recordCashierPettyCash","manageCashierShiftIntervention","recordStaffAttendance","manageHrRecords","saveHeldPosBill","manageExhibitionPosAttempt","manageExhibitionClosure","createExhibitionEvent","manageExhibitionStaff"]);
  const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-registration-notifications-789.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
  assert.equal(sha,"4150b69c893ac3d0487e7d16c11b176df165df5e");assert.equal(current.blobs["scripts/functions-deploy-reviewed-registration-notifications-789.json"],sha);
  const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_registration_notification_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
  const changed=new Set(["firestore.rules","firestore.rules.src","functions/src/exhibition/createExhibitionEvent.ts","functions/src/exhibition/manageExhibitionClosure.ts","functions/src/exhibition/manageExhibitionStaff.ts","functions/src/exhibition/multiExhibitionPolicy.ts","functions/src/hr/exhibitionAttendanceSites.ts","functions/src/hr/manageHrRecords.ts","functions/src/hr/recordStaffAttendance.ts","functions/src/index.ts","functions/src/inventory/bulkWarehouseTransfer.ts","functions/src/pos/automaticCounterClose.ts","functions/src/pos/cashierClosingSummary.ts","functions/src/pos/closeCashierShift.ts","functions/src/pos/exhibitionDrawer.ts","functions/src/pos/manageCashierShiftIntervention.ts","functions/src/pos/manageExhibitionPosAttempt.ts","functions/src/pos/openCashierShift.ts","functions/src/pos/recordCashierPettyCash.ts","functions/src/pos/saveHeldPosBill.ts","functions/src/purchases/recordPurchaseGoodsReceipt.ts","functions/src/purchases/recordPurchaseInvoiceWithStock.ts","functions/src/returns/createPurchaseReturn.ts","functions/src/sales/exhibitionCorrectionDiagnostics.ts","functions/src/sales/replaceStoreInvoiceWithExhibition.ts","functions/src/sales/reviewExhibitionStockCorrection.ts","functions/test/createPurchaseReturn.emulator.mjs","functions/test/exhibitionCashAttendanceClosure.emulator.mjs","functions/test/exhibitionStockCorrection.transport.mjs","functions/test/multiExhibitionFoundation.test.mjs","functions/test/multiExhibitionPosAttempt.emulator.mjs","functions/test/multiExhibitionStaff.emulator.mjs","functions/test/recordPurchaseGoodsReceipt.emulator.mjs"]);
  for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p)){if(changed.has(p))assert.match(current.blobs[p],/^[a-f0-9]{40}$/);else assert.equal(current.unchangedBlobs[p],h,p);}
  current=previous;
 }
 if(current.reviewKind==="reviewed_registration_notification_ui_noop"){
  assert.equal(current.before,"c5d7ab29d2d80206a389e3f65b2088ae26a6390b");assert.deepEqual(current.reviewedExports,[]);
  const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-order-contact-788.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
  assert.equal(sha,"5ecd066f7103e2a38877964822716f48e47319db");assert.equal(current.blobs["scripts/functions-deploy-reviewed-order-contact-788.json"],sha);
  const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_order_contact_declared_notice_v1');assert.deepEqual(previous.reviewedExports,["notifyWhatsAppOrderService","acceptPaidOnlineOrder","manageOnlineOrders","manageWhatsAppBroadcastCentre","manageWhatsAppOrderServiceActivation","manageWhatsAppOrderServiceMapping","razorpayCustomerWebhook","verifyCustomerCheckoutPayment","createCustomerCheckoutOrder"]);
  for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind==="reviewed_order_contact_declared_notice_v1"){
  assert.equal(current.before,"e834b757e57031b798343eb1436a9522ebf16443");assert.deepEqual(current.reviewedExports,["notifyWhatsAppOrderService","acceptPaidOnlineOrder","manageOnlineOrders","manageWhatsAppBroadcastCentre","manageWhatsAppOrderServiceActivation","manageWhatsAppOrderServiceMapping","razorpayCustomerWebhook","verifyCustomerCheckoutPayment","createCustomerCheckoutOrder"]);
  const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-required-checkout-tick-787.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
  assert.equal(sha,"bc5bed63fd648ef671365e4d8551f20477f5945c");assert.equal(current.blobs["scripts/functions-deploy-reviewed-required-checkout-tick-787.json"],sha);
  const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_required_checkout_service_tick_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
  const changed=new Set(["functions/src/customerStore/acceptOnlineOrder.ts","functions/src/customerStore/newYearStoreOffer.ts","functions/src/customerStore/onlineOrders.ts","functions/src/customerStore/orderContactSnapshot.ts","functions/src/customerStore/razorpay.ts","functions/src/whatsapp/orderDeclaredNoticeReview.ts","functions/src/whatsapp/orderServiceDelivery.ts","functions/src/whatsapp/orderServiceDeliveryProvider.ts","functions/src/whatsapp/orderServiceMapping.ts","functions/src/whatsapp/orderStageCatalogue.ts","functions/src/whatsapp/orderStatusOutboxPlan.ts","functions/src/whatsapp/orderStatusOutboxPrivate.ts","functions/test/newYearStoreOffer.emulator.mjs","functions/test/orderServiceDeliveryProvider.test.mjs","functions/test/orderStatusOutboxPlan.test.mjs","functions/test/orderStatusOutboxPrivate.emulator.mjs"]);
  for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p)){if(changed.has(p))assert.match(current.blobs[p],/^[a-f0-9]{40}$/);else assert.equal(current.unchangedBlobs[p],h,p);}
  current=previous;
 }
 if(current.reviewKind==="reviewed_required_checkout_service_tick_ui_noop"){
  assert.equal(current.before,"1ba7237970f6dbe9b167812593b31752887e1291");assert.deepEqual(current.reviewedExports,[]);
  const archive=readFileSync(new URL('../scripts/functions-deploy-reviewed-workspace-navigation-786.json',import.meta.url)),archiveSha=createHash('sha1').update('blob '+archive.length).update(Buffer.from([0])).update(archive).digest('hex');
  assert.equal(archiveSha,"8142209a5eb7c4208e284e175a4101e50b0321c9");assert.equal(current.blobs["scripts/functions-deploy-reviewed-workspace-navigation-786.json"],archiveSha);
  const previous=JSON.parse(archive);assert.equal(previous.reviewKind,"reviewed_workspace_navigation_ui_noop");assert.deepEqual(previous.reviewedExports,[]);
  for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind==="reviewed_workspace_navigation_ui_noop"){
  assert.equal(current.before,"848d8c15e921703436f93a70c81af760265a6831");assert.deepEqual(current.reviewedExports,[]);
  const archive=readFileSync(new URL('../scripts/functions-deploy-reviewed-checkout-pins-783.json',import.meta.url)),archiveSha=createHash('sha1').update('blob '+archive.length).update(Buffer.from([0])).update(archive).digest('hex');
  assert.equal(archiveSha,"aef91bbdd2e05222b0edf3b6486eaf21391f5ca0");assert.equal(current.blobs["scripts/functions-deploy-reviewed-checkout-pins-783.json"],archiveSha);
  const previous=JSON.parse(archive);assert.equal(previous.reviewKind,"reviewed_checkout_ui_pin_reconciliation_noop");assert.deepEqual(previous.reviewedExports,[]);
  for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind!=="reviewed_checkout_ui_pin_reconciliation_noop")return current;
 assert.equal(current.before,"ab0fc60e0c4a9647ee8f00f095799258969dad05");assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-legacy-retirement-782.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'0b1acc99f149ae251bce521d077084413c59e6bb');assert.equal(current.blobs['scripts/functions-deploy-reviewed-legacy-retirement-782.json'],sha);
 const old=JSON.parse(bytes);assert.equal(old.reviewKind,'reviewed_legacy_business_retirement_v1');
 for(const p of ['functions/src/whatsapp/newYearMarketingProvider.ts','functions/src/whatsapp/customerMasterOfferQueue.ts','functions/src/whatsapp/exhibitionBroadcastCallable.ts','functions/src/whatsapp/businessAutomationRoute.ts','functions/src/whatsapp/businessAutomationGraph.ts','functions/src/whatsapp/automationWorkflowModel.ts','functions/src/whatsapp/orderServiceDelivery.ts','functions/src/whatsapp/orderServiceActivation.ts','functions/src/whatsapp/orderServiceMapping.ts'])assert.equal(current.unchangedBlobs[p],old.unchangedBlobs[p],p);
 return old;
}

// Exact reviewed publisher is a read-only dependency of historical MM scope
// closures. Require its archived manifest and every registered source byte.
export function readExactPublisherReview(){
 const head=unwrapCompactDashboard(JSON.parse(readFileSync(new URL('../scripts/functions-deploy-reviewed-scope.json',import.meta.url),'utf8')));
 const current=unwrapPurchaseDisplayReview(head);
 assert.equal(current.reviewKind,'reviewed_frontend_read_efficiency_noop');assert.equal(current.before,'87492f79d4c68fa9f03775a46fcff0a11e2b8ce2');assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-bi-publisher-792.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'e6b61915f2bec79cd4b731d0e7b8541080e4c784');assert.equal(current.blobs['scripts/functions-deploy-reviewed-bi-publisher-792.json'],sha);
 const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_bi_projection_publisher_v1');assert.equal(previous.before,'21f54bd86285df69554c5eb9b0103093138d75a0');assert.deepEqual(previous.reviewedExports,['publishBusinessIntelligenceProjection']);
 for(const [p,h] of Object.entries({...previous.blobs,...previous.unchangedBlobs}))if(p.startsWith('functions/src/')){const actual=exactPreAccessRuntimeBytes(p,readFileSync(new URL('../'+p,import.meta.url)));assert.equal(current.unchangedBlobs[p],h,p);const expected=head.reviewKind==='reviewed_bi_date_bucket_hotfix_v1'&&p==='functions/src/bi/biReports.ts'?BI_DATE_HOTFIX_SOURCE[h]:h;assert.equal(createHash('sha1').update('blob '+actual.length).update(Buffer.from([0])).update(actual).digest('hex'),expected,p);}
 return previous;
}
