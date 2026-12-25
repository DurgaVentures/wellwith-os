import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const ROLES=new Set(['dispatch','inventory_manager','manager','owner','super_admin']);
const STATUSES=new Set(['pending','packed','dispatched','in_transit','delivered','returned','cancelled']);
const RTO_STAGES=new Set(['not_started','initiated','in_transit','received','inspected','closed']);
const RTO_CONDITIONS=new Set(['','sealed_intact','opened_intact','damaged','missing_items']);
const RTO_DISPOSITIONS=new Set(['','restock_after_check','quarantine','damaged_writeoff','missing_items_review']);
const RTO_REASONS=new Set(['','customer_unavailable','customer_refused','address_incomplete','delivery_attempt_failed','cod_not_paid','undelivered_return','other']);
const limits={recipientName:200,recipientMobile:30,addressLine:2000,city:150,state:150,pincode:6,postOffice:200,courier:150,trackingNumber:150,notes:2000,rtoReason:150,rtoTrackingNumber:150,rtoRemarks:2000};
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const permitted=(v:any)=>v?.status==='active'&&ROLES.has(v.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
function version(v:any):string|null{return v&&Number.isSafeInteger(v.seconds)&&Number.isInteger(v.nanoseconds)?v.seconds+':'+v.nanoseconds:null;}
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e10;

// Review-only migration of the existing manual dispatch transaction. No India
// Post call, carrier booking, actual payment, return receipt or stock change.
// Keep one immutable incentive per sale and the original first delivery follow-up.
export const saveDispatchRecord=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!permitted((await actor.get()).data()))throw new HttpsError('permission-denied','Dispatch team access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='details,expectedVersion,requestId,saleId'||!idOk(d.saleId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||(d.expectedVersion!==null&&(typeof d.expectedVersion!=='string'||!/^\d{1,12}:\d{1,9}$/.test(d.expectedVersion))))throw new HttpsError('invalid-argument','Invalid dispatch request.');
 const input=d.details;
 const keys=[...Object.keys(limits),'status','codAmount','shippingCharge','rtoStatus','rtoReceivedCondition','rtoStockDisposition'].sort().join(',');
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!==keys||!STATUSES.has(input.status)||!RTO_STAGES.has(input.rtoStatus)||!RTO_CONDITIONS.has(input.rtoReceivedCondition)||!RTO_DISPOSITIONS.has(input.rtoStockDisposition)||!RTO_REASONS.has(input.rtoReason)||!money(input.codAmount)||!money(input.shippingCharge))throw new HttpsError('invalid-argument','Invalid dispatch status, return condition or charge.');
 const strings=Object.fromEntries(Object.entries(limits).map(([key,max])=>{if(typeof input[key]!=='string'||input[key].trim().length>max)throw new HttpsError('invalid-argument','Invalid '+key+'.');return [key,input[key].trim()];}));
 if(!strings.recipientName||!strings.recipientMobile||!strings.addressLine||!strings.city||!strings.state||!/^\d{6}$/.test(strings.pincode)||(strings.trackingNumber&&!strings.courier)||(input.status==='returned'&&!strings.rtoReason)||(['received','inspected','closed'].includes(input.rtoStatus)&&(!input.rtoReceivedCondition||!input.rtoStockDisposition)))throw new HttpsError('invalid-argument','Complete recipient, tracking and returned parcel details.');
 const payload={...strings,status:input.status,codAmount:input.codAmount,shippingCharge:input.shippingCharge,rtoStatus:input.rtoStatus,rtoReceivedCondition:input.rtoReceivedCondition,rtoStockDisposition:input.rtoStockDisposition};
 const saleId=d.saleId,digest=hash(JSON.stringify({saleId,expectedVersion:d.expectedVersion,payload})),receipt=db.collection('dispatchMutationRequests').doc(hash(uid+':'+d.requestId.toLowerCase())),saleRef=db.collection('sales').doc(saleId),dispatch=db.collection('dispatchOrders').doc(saleId),wallet=db.collection('staffWalletTransactions').doc('dispatch_'+saleId),assignment=db.collection('businessSettings').doc('crmAssignment');
 return db.runTransaction(async tx=>{
   const [profile,prior,saleSnap,current]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(saleRef),tx.get(dispatch)]);
   if(!permitted(profile.data()))throw new HttpsError('permission-denied','Dispatch team access required.');
   if(prior.exists){const r=prior.data()!;if(r.uid!==uid||r.digest!==digest||r.saleId!==saleId)throw new HttpsError('already-exists','Dispatch request already used with different details.');return {saleId,replayed:true,historyId:r.historyId,incentiveCredited:r.incentiveCredited};}
   const sale=saleSnap.data(),old=current.data();
   if(!sale||sale.channel!=='online'||sale.status!=='completed'||typeof sale.invoiceNo!=='string'||!sale.invoiceNo)throw new HttpsError('failed-precondition','Completed online sale not available.');
   if(current.exists&&(!old||old.saleId!==saleId||old.invoiceNo!==sale.invoiceNo||!STATUSES.has(old.status)||!version(old.updatedAt)||version(old.updatedAt)!==d.expectedVersion)||!current.exists&&d.expectedVersion!==null)throw new HttpsError('failed-precondition','Dispatch record changed or requires reconciliation. Refresh before editing.');
   const previousStatus=old?.status??'';
   const rtoChanged=!!old&&['rtoReason','rtoStatus','rtoTrackingNumber','rtoReceivedCondition','rtoStockDisposition','rtoRemarks'].some(k=>String(old[k]??(k==='rtoStatus'?'not_started':''))!==String((payload as any)[k]));
   const statusChanged=!old||previousStatus!==payload.status||rtoChanged;
   const credit=payload.status==='dispatched'&&previousStatus!=='dispatched';
   const followup=payload.status==='delivered'&&!sale.crmFollowUp;
   const [existingWallet,assignmentSnap]=await Promise.all([credit?tx.get(wallet):Promise.resolve(null),followup?tx.get(assignment):Promise.resolve(null)]);
   const stamp=FieldValue.serverTimestamp(),actorName=String(profile.data()?.displayName??profile.data()?.name??profile.data()?.email??'Dispatch team');
   const history=statusChanged?dispatch.collection('statusHistory').doc(receipt.id):null;
   const patch={...payload,updatedAt:stamp,updatedBy:uid,...(payload.status==='returned'?{rtoUpdatedAt:stamp}:{})};
   if(!old){
     tx.create(dispatch,{...patch,saleId,invoiceNo:sale.invoiceNo,createdAt:stamp,createdBy:uid,postOfficeType:String(sale.shippingPostOfficeType??''),postOfficeDeliveryStatus:String(sale.shippingPostOfficeDeliveryStatus??''),postOfficeCircle:String(sale.shippingPostOfficeCircle??''),postOfficeRegion:String(sale.shippingPostOfficeRegion??''),postOfficeDivision:String(sale.shippingPostOfficeDivision??'')});
   }else tx.update(dispatch,patch);
   if(history)tx.create(history,{eventType:'status',status:payload.status,previousStatus:previousStatus||null,...(rtoChanged?{message:'RTO update · '+payload.rtoStatus+' · '+strings.rtoReason}:{}),...(payload.status==='returned'?{rtoStatus:payload.rtoStatus,rtoReason:strings.rtoReason}:{}),actorUid:uid,actorName,createdAt:stamp,invoiceNo:sale.invoiceNo,courier:strings.courier,trackingNumber:strings.trackingNumber});
   if(followup){
     const config=assignmentSnap?.data()??{},useDefault=config.enabled===true&&typeof config.defaultAssigneeUid==='string'&&!!config.defaultAssigneeUid.trim();
     tx.update(saleRef,{crmFollowUp:{sourceChannel:'online',dueAt:Timestamp.fromMillis(Date.now()+48*60*60*1000),deliveredAt:stamp,deliveredBy:uid,status:'pending',assignedToUid:useDefault?config.defaultAssigneeUid:uid,assignedToName:useDefault?String(config.defaultAssigneeName??'Telecaller'):actorName,productSummary:Array.isArray(sale.items)?sale.items.map((item:any)=>String(item.productName??'')).filter(Boolean).join(', ').slice(0,500):'',saleTotal:Number(sale.total??0),createdAt:stamp,createdBy:uid,callHistory:[]},updatedAt:stamp,updatedBy:uid});
   }
   const incentiveCredited=!!(credit&&existingWallet&&!existingWallet.exists&&history);
   if(incentiveCredited&&history)tx.create(wallet,{staffUid:uid,staffName:actorName,type:'credit',amount:35,source:'dispatch',sourceId:saleId,invoiceNo:sale.invoiceNo,historyEventId:history.id,description:'Dispatch incentive · '+sale.invoiceNo,createdBy:uid,createdAt:stamp});
   tx.create(receipt,{uid,digest,saleId,historyId:history?.id??null,incentiveCredited,createdAt:stamp});
   return {saleId,replayed:false,historyId:history?.id??null,incentiveCredited};
 });
});
