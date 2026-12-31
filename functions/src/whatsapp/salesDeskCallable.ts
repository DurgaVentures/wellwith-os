import { getFirestore,FieldPath } from 'firebase-admin/firestore';
import { HttpsError,onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { readSalesDeskIdentity,saveSalesDeskIdentity,createSalesDeskLead, resolveSalesDeskIdentity } from './salesDeskIdentity.js';
import { previewAssistedOrder,stageAssistedOrderDraft } from './assistedOrderDraft.js';
import { assistedOrderQuote } from './assistedOrderQuote.js';

const digest=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const errors=new Set([
 'Invalid Sales Desk request.','Sales Desk access denied.','Conversation unavailable.','Verify WhatsApp identity.','A verified incoming WhatsApp message is required before creating a lead.',
 'Customer or lead identity needs review.','Multiple customer records match this WhatsApp number. Review CRM before continuing.','Multiple CRM leads match this WhatsApp number. Review CRM before continuing.','No CRM lead is linked to this WhatsApp number.','Lead not in your assigned queue.','Primary mobile identity needs review.',
 'Customer link needs review.','Customer identity needs review.','Customer lead link needs review.','WhatsApp lead link needs review.',
 'Lead version unavailable.','Invalid customer details.','Enter a verified customer name.','Invalid PIN code.','Invalid alternate mobile.',
 'Request already used with different details.','CRM changed. Refresh before saving.','CRM lead now exists. Refresh before saving.','CRM lead numbering needs review.','Alternate mobile must be different.',
 'Alternate mobile is already linked to another record.','Invalid request.','Choose products.','Invalid product or quantity.','Quantity exceeds limit.',
 'Order request already used with different details.','Save the current customer details in CRM before creating an order.',
 'Authoritative quote unavailable.','Authoritative quote changed.','Invalid total.','Invalid order total.',
 'Quote changed. Review the updated amount before confirming.','COD requires confirmed MRP and delivery-rate configuration.',
 'Verify customer before quoting.','Delivery charge requires a verified shipment quote for this order.',
 'A product is unavailable for online purchase.','A product has no configured price.','Order total is outside the supported payment range.'
]);
const permission=new Set(['Sales Desk access denied.','Lead not in your assigned queue.']);
function safeError(e:unknown):HttpsError {
 const message=e instanceof Error?e.message:'';
 if(!errors.has(message))return new HttpsError('internal','Sales Desk could not complete this request. Retry without creating a new order.');
 return new HttpsError(permission.has(message)?'permission-denied':message.startsWith('Invalid')?'invalid-argument':'failed-precondition',message);
}
/** Draft registered callable; not exported from production index or deploy allowlist yet.
 * Only current active staff and their existing CRM scope; no payments/sends.
 */
export const manageWhatsAppSalesDesk=onCall({
 region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',
},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='action,input'||!d.input||typeof d.input!=='object'||Array.isArray(d.input))throw new HttpsError('invalid-argument','Invalid Sales Desk request.');
 const input=d.input as Record<string,unknown>,db=getFirestore();
 const currentProfile=(await db.doc('users/'+uid).get()).data();if(!currentProfile||currentProfile.status!=='active'||currentProfile.role!==request.auth?.token?.role)throw new HttpsError('permission-denied','Sales Desk access denied.');
 try {
  if(d.action==='profile'){
   if(Object.keys(input).join(',')!=='conversationId'||!digest(input.conversationId))throw new Error('Invalid Sales Desk request.');
   return await readSalesDeskIdentity(db,uid,input.conversationId);
  }
  if(d.action==='createProfile')return await createSalesDeskLead(db,uid,input);
  if(d.action==='saveProfile')return await saveSalesDeskIdentity(db,uid,input);
  if(d.action==='previewOrder')return await previewAssistedOrder(db,uid,input,assistedOrderQuote(db));
  if(d.action==='confirmOrder')return await stageAssistedOrderDraft(db,uid,input,assistedOrderQuote(db));
  if(d.action==='recoverOrder'){
   if(Object.keys(input).sort().join(',')!=='conversationId,requestId'||!digest(input.conversationId)||!uuid(input.requestId))throw Error('Invalid Sales Desk request.');
   const orderId='wa_'+input.requestId.toLowerCase();
   return await db.runTransaction(async tx=>{
    // Never disclose an order by guessed ID; same active actor and conversation scope.
    const profile=(await tx.get(db.doc('users/'+uid))).data();
    if(profile?.status!=='active'||!['owner','super_admin','manager','telecaller','cashier'].includes(profile.role))throw Error('Sales Desk access denied.');
    await resolveSalesDeskIdentity(db,tx,uid,input.conversationId as string);
    const old=(await tx.get(db.doc('customerReorderOrders/'+orderId))).data();
    if(!old)return {found:false};
    if(old.createdBy!==uid||old.conversationId!==input.conversationId||old.source!=='whatsapp_staff')throw Error('Sales Desk access denied.');
    return {found:true,orderId,status:String(old.status),total:Number(old.total)};
   });
  }
  if(d.action==='catalogue'){
   if(!digest(input.conversationId)||!(Object.keys(input).sort().join(',')==='conversationId'||(Object.keys(input).sort().join(',')==='conversationId,cursor'&&id(input.cursor))))throw new Error('Invalid Sales Desk request.');
   return await db.runTransaction(async tx=>{
    const c=await resolveSalesDeskIdentity(db,tx,uid,input.conversationId as string);
    if(!c.customer)throw Error('Customer identity needs review.');
    let q=db.collection('products').where('status','==','active').orderBy(FieldPath.documentId()).limit(101);
    if(input.cursor)q=q.startAfter(input.cursor);
    const snaps=(await tx.get(q)).docs;
    const products=snaps.slice(0,100).map(s=>({id:s.id,name:String(s.data().name??'').slice(0,150),sku:String(s.data().sku??'').slice(0,100)})).filter(p=>p.name);
    return {products,nextCursor:snaps.length>100?snaps[99].id:null};
   });
  }
  throw new Error('Invalid Sales Desk request.');
 }catch(e){throw safeError(e);}
});

