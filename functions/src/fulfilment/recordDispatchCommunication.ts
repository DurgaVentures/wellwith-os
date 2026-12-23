import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const LABELS:Record<string,string>={pending:'Your order is being prepared',packed:'Your order has been packed and is awaiting dispatch',dispatched:'Your order has been dispatched',in_transit:'Your order is in transit',delivered:'Your order is marked as delivered',returned:'Your shipment is marked as returned; our team will assist you',cancelled:'Your order has been cancelled'};
function validId(v:unknown):v is string{return typeof v==='string'&&/^[a-zA-Z0-9_-]{1,150}$/.test(v);}
function isTelecaller(profile:any){return profile?.status==='active'&&profile.role==='telecaller';}
function hash(v:string){return createHash('sha256').update(v).digest('hex');}
// Record only an operator-prepared message, not a send/delivery receipt.
// Never calls WhatsApp or exposes a customer message to unassigned users.
export const recordDispatchCommunication=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!isTelecaller((await profileRef.get()).data()))throw new HttpsError('permission-denied','Only an assigned telecaller can record customer update preparation.');
 const {saleId,requestId,expectedMessage}=request.data??{};
 if(!validId(saleId)||typeof requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId)||typeof expectedMessage!=='string'||!expectedMessage||expectedMessage.length>4000)throw new HttpsError('invalid-argument','Invalid customer update request.');
 const saleRef=db.collection('sales').doc(saleId),dispatchRef=db.collection('dispatchOrders').doc(saleId);
 const ref=dispatchRef.collection('communicationLog').doc(hash(uid+':'+requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [profile,saleSnap,dispatchSnap,existing]=await Promise.all([tx.get(profileRef),tx.get(saleRef),tx.get(dispatchRef),tx.get(ref)]);
  if(!isTelecaller(profile.data()))throw new HttpsError('permission-denied','Only an assigned telecaller can prepare this update.');
  const sale=saleSnap.data();
  if(!sale||sale.channel!=='online'||sale.status!=='completed')throw new HttpsError('permission-denied','Order not available to your assigned queue.');
  let assigned=sale.sourceLeadAssignedToUid===uid;
  if(!assigned&&validId(sale.sourceLeadId)){const lead=await tx.get(db.collection('leads').doc(sale.sourceLeadId));assigned=lead.exists&&lead.data()?.assignedToUid===uid;}
  if(!assigned)throw new HttpsError('permission-denied','Order not assigned to you.');
  if(existing.exists){
   const record=existing.data()!;if(record.actorUid!==uid||record.message!==expectedMessage)throw new HttpsError('already-exists','This preparation request was already used.');
   return {id:ref.id,prepared:true,replayed:true};
  }
  const dispatch=dispatchSnap.data()??{},status=String(dispatch.status??'pending');
  const invoiceNo=String(sale.invoiceNo??saleId),customerName=String(sale.customerName??'')||'Customer';
  const tracking=String(dispatch.trackingNumber??'')?'\nCourier: '+(String(dispatch.courier??'')||'Courier')+'\nConsignment number: '+String(dispatch.trackingNumber):'';
  const message='Hello '+customerName+',\n\nWellwith order update: '+invoiceNo+'\n'+(LABELS[status]??status)+'.'+tracking+'\n\nFor assistance, please reply to this message.';
  if(message!==expectedMessage)throw new HttpsError('failed-precondition','Order details changed. Refresh before preparing an update.');
  const actorName=String(profile.data()?.displayName??profile.data()?.name??'Telecaller');
  tx.create(ref,{eventType:'communication',channel:'whatsapp',action:'prepared',actorUid:uid,actorName,createdAt:FieldValue.serverTimestamp(),invoiceNo,message});
  return {id:ref.id,prepared:true,replayed:false};
 });
 }
);

