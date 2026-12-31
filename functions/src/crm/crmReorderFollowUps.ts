import {createHash} from 'node:crypto';
import {configuredProductReorderDays} from '../products/productReorderPolicy.js';
import {FieldValue,Timestamp,getFirestore,FieldPath,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {activeCallerRole} from './crmCallerRoster.js';
import {exactAssignmentChat} from '../whatsapp/crmAssignmentIdentity.js';
import {CRM_AUTOMATION_SETTINGS,crmAutomationConfig} from './crmAutomationConfig.js';
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const tokenId=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const managers=new Set(['owner','super_admin','manager','marketing']);
const assignedCaller=(role:string)=>role==='telecaller'||role==='cashier';
const taskAssigneeEligible=(profile:DocumentData|undefined,lead:DocumentData|undefined)=>lead?.source==='WhatsApp'?activeCallerRole(profile):profile?.status==='active'&&profile.role==='telecaller';
const ended=new Set(['returned','cancelled','rejected','rto']);
const phone=(v:unknown)=>typeof v==='string'?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
type Item={productId:string;sku:string;quantity:number};
function items(d:DocumentData,eligible?:readonly string[]):Item[]|null{
 if(!Array.isArray(d.items)||!d.items.length||d.items.length>30)return null;
 const m=new Map<string,Item>();
 for(const i of d.items){if(!id(i?.productId)||typeof i.sku!=='string'||!i.sku.trim()||i.sku.length>100||typeof i.quantity!=='number'||!Number.isFinite(i.quantity)||i.quantity<=0||i.quantity>1000000)return null;
  if(eligible&&!eligible.includes(i.productId))continue;const prior=m.get(i.productId);if(prior&&prior.sku!==i.sku)return null;const quantity=Math.round(((prior?.quantity??0)+i.quantity)*1e8)/1e8;if(quantity<=0||quantity>1000000)return null;m.set(i.productId,{productId:i.productId,sku:i.sku,quantity});
 }
 return [...m.values()].sort((a,b)=>a.productId.localeCompare(b.productId));
}
const key=(arr:Item[])=>JSON.stringify(arr);
const binding=(d:DocumentData)=>[d.customerId,d.saleId,d.payment?.paymentId,d.payment?.status,d.payment?.provider];
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
/** New reminders remain in the existing collection; the bare order-ID doc is
 * a non-task delivery receipt, or the original legacy aggregate reminder.
 * Query bound: 30 exact products + one receipt/legacy task. */
const productTaskId=(orderId:string,productId:string)=>createHash('sha256').update(JSON.stringify(['crm-reorder-product-v2',orderId,productId])).digest('hex');
export async function processCrmDeliveredOrder(db:Firestore,orderId:string,before:DocumentData|undefined,after:DocumentData|undefined,deliveredAt:Timestamp|undefined){
 if(!id(orderId)||!after)return 'ignored';
 const terminal=ended.has(String(after.status)),transition=before?.status!== 'delivered'&&after.status==='delivered'&&deliveredAt instanceof Timestamp&&after.crmDeliveryRevisionAt instanceof Timestamp&&Math.abs(after.crmDeliveryRevisionAt.toMillis()-deliveredAt.toMillis())<=1000;
 if(!terminal&&!transition)return 'ignored';
 const ref=db.doc('customerStoreOrders/'+orderId),tasks=db.collection('crmReorderFollowUps'),receipt=tasks.doc(orderId);
 return db.runTransaction(async tx=>{
  const [orderSnap,receiptSnap,related,settings]=await Promise.all([tx.get(ref),tx.get(receipt),tx.get(tasks.where('sourceOrderId','==',orderId).limit(32)),tx.get(db.doc(CRM_AUTOMATION_SETTINGS))]);const order=orderSnap.data(),c=crmAutomationConfig(settings.data());
  if(!order)return 'missing';
  if(related.size>31)return 'bounded_review_required';
  const rows=new Map(related.docs.map(d=>[d.id,d]));if(receiptSnap.exists&&!rows.has(receiptSnap.id))return 'identity_review_required';
  const stamp=()=>FieldValue.serverTimestamp();
  if(terminal){if(ended.has(String(order.status)))for(const row of rows.values())if(row.get('state')==='open')tx.update(row.ref,{state:'cancelled',closedReason:'source_order_'+String(order.status),updatedAt:stamp()});return 'closed_or_unchanged';}
  if(rows.size){for(const row of rows.values()){const prior=row.get('sourceDeliveryRevision');if(row.get('state')==='open'&&order.status==='delivered'&&order.crmDeliveryRevisionAt instanceof Timestamp&&prior instanceof Timestamp&&!order.crmDeliveryRevisionAt.isEqual(prior))tx.update(row.ref,{state:'cancelled',closedReason:'source_delivery_superseded',updatedAt:stamp()});}return 'existing';}
  if(!c.reorderEnabled||!transition||deliveredAt!.toMillis()<c.reorderEnabledAt.toMillis()||order.status!=='delivered'||!(order.crmDeliveryRevisionAt instanceof Timestamp)||!order.crmDeliveryRevisionAt.isEqual(after.crmDeliveryRevisionAt)||!same(binding(order),binding(after))||!id(order.customerId)||!id(order.saleId)||!id(order.payment?.paymentId)||order.payment?.provider!=='razorpay'||order.payment.status!=='captured')return 'off_or_changed';
  const a=items(after),b=items(order);
  if(!a||!b||!a.length||key(a)!==key(b))return 'ineligible_or_changed';
  const [sale,customer,leadCandidates,products]=await Promise.all([tx.get(db.doc('sales/'+order.saleId)),tx.get(db.doc('customers/'+order.customerId)),tx.get(db.collection('leads').where('customerId','==',order.customerId).limit(2)),tx.getAll(...a.map(i=>db.doc('products/'+i.productId)))]);
  const sold=sale.data(),buyer=customer.data();
  if(!sold||sold.source!=='customer_store_order'||sold.sourceOrderId!==orderId||sold.status!=='completed'||sold.channel!=='online'||sold.paymentStatus!=='paid'||sold.customerId!==order.customerId||sold.sourcePaymentId!==order.payment.paymentId||!buyer||buyer.status!=='active'||!/^\d{10}$/.test(phone(buyer.mobile??buyer.mobileNormalized))||phone(buyer.mobile??buyer.mobileNormalized)!==phone(order.customerMobile))return 'identity_or_sale_review';
  const actual=items(sold);if(!actual||key(actual)!==key(a))return 'sale_items_changed';
  const eligible=a.flatMap((item,i)=>{const p=products[i].data(),legacy=c.eligibleProductIds.includes(item.productId)?c.reorderDays:null;
   if(p&&Object.hasOwn(p,'reorderDays')&&(!(p.reorderDaysUpdatedAt instanceof Timestamp)||p.reorderDaysUpdatedAt.toMillis()>deliveredAt!.toMillis()))return [];
   const days=configuredProductReorderDays(p,legacy);return days===null?[]:[{item,days}];
  });
  const lead=leadCandidates.size===1?leadCandidates.docs[0]:null,leadData=lead?.data(),candidateUid=leadData?.assignedToUid;
  const assignee=id(candidateUid)&&eligible.length?await tx.get(db.doc('users/'+candidateUid)):null;
  const assignedToUid=taskAssigneeEligible(assignee?.data(),leadData)?candidateUid:'';
  // A delivered order is sealed exactly once even when no product is eligible.
  // This receipt deliberately has no dueAt, customer identity, assignee or task status.
  tx.create(receipt,{kind:'product_delivery_receipt',state:'processed',sourceOrderId:orderId,sourceDeliveryRevision:after.crmDeliveryRevisionAt,reminderCount:eligible.length,createdAt:stamp()});
  for(const {item,days} of eligible){
   const dueAt=Timestamp.fromMillis(deliveredAt!.toMillis()+days*86400000);
   tx.create(tasks.doc(productTaskId(orderId,item.productId)),{kind:'product_reorder_reminder',sourceOrderId:orderId,sourceSaleId:order.saleId,customerId:order.customerId,leadId:lead?.id??'',assignedToUid,deliveredAt,dueAt,reorderDays:days,state:'open',eligibleProducts:[item],sourceDeliveryRevision:after.crmDeliveryRevisionAt,createdAt:stamp(),updatedAt:stamp()});
  }
  return eligible.length?'created':'ineligible_or_changed';
 });
}
export const scheduleCrmReorderFromDelivery=onDocumentWritten({document:'customerStoreOrders/{orderId}',region:'asia-south1',serviceAccount:runtime,retry:true},async event=>{const before=event.data?.before,after=event.data?.after;await processCrmDeliveredOrder(getFirestore(),event.params.orderId,before?.data(),after?.data(),after?.updateTime);});
// Keep open reminder ownership aligned with current exact CRM assignment. Never expose an old
// assigned task through a stale caller token; every reader also checks the current lead.
export async function syncCrmReorderAssignment(db:Firestore,leadId:string){
 if(!id(leadId)||(await db.doc(CRM_AUTOMATION_SETTINGS).get()).exists===false)return;const refs=await db.collection('crmReorderFollowUps').where('leadId','==',leadId).where('state','==','open').limit(101).get();
 if(refs.size>100){console.warn('CRM reorder ownership needs bounded manual review.');return;}
 for(const d of refs.docs){if(d.get('state')!=='open')continue;
  await db.runTransaction(async tx=>{const [l,t]=await Promise.all([tx.get(db.doc('leads/'+leadId)),tx.get(d.ref)]);if(!t.exists||t.get('state')!=='open'||t.get('leadId')!==leadId)return;
   const candidate=l.get('assignedToUid');const u=id(candidate)?await tx.get(db.doc('users/'+candidate)):null;
   const next=l.exists&&l.get('customerId')===t.get('customerId')&&taskAssigneeEligible(u?.data(),l.data())?candidate:'';
   if(t.get('assignedToUid')!==next)tx.update(d.ref,{assignedToUid:next,updatedAt:FieldValue.serverTimestamp()});
  });
 }
}
export const syncCrmReorderLeadAssignment=onDocumentWritten({document:'leads/{leadId}',region:'asia-south1',serviceAccount:runtime,retry:true},async event=>{if(event.data?.before.get('assignedToUid')!==event.data?.after.get('assignedToUid')||event.data?.before.get('customerId')!==event.data?.after.get('customerId'))await syncCrmReorderAssignment(getFirestore(),event.params.leadId);});
function allowed(d:DocumentData|undefined,role:string){return d?.status==='active'&&d.role===role&&(managers.has(role)||assignedCaller(role));}
async function reviewTask(db:Firestore,row:FirebaseFirestore.QueryDocumentSnapshot,uid:string,role:string){
 const d=row.data();if(d.kind==='product_delivery_receipt'||d.state!=='open'||!id(d.customerId)||!id(d.sourceOrderId)||!id(d.sourceSaleId)||!(d.dueAt instanceof Timestamp)||d.dueAt.toMillis()>Date.now()||!(d.deliveredAt instanceof Timestamp))return null;
 const [lead,customer,order,sale]=await Promise.all([id(d.leadId)?db.doc('leads/'+d.leadId).get():null,db.doc('customers/'+d.customerId).get(),db.doc('customerStoreOrders/'+d.sourceOrderId).get(),db.doc('sales/'+d.sourceSaleId).get()]);
 if(assignedCaller(role)&&(d.assignedToUid!==uid||!lead?.exists||lead.get('assignedToUid')!==uid||lead.get('customerId')!==d.customerId))return null;
 if(!customer.exists||customer.get('status')!=='active'||order.get('status')!=='delivered'||!(order.get('crmDeliveryRevisionAt') instanceof Timestamp)||!(d.sourceDeliveryRevision instanceof Timestamp)||!order.get('crmDeliveryRevisionAt').isEqual(d.sourceDeliveryRevision)||order.get('customerId')!==d.customerId||order.get('saleId')!==d.sourceSaleId||sale.get('status')!=='completed'||sale.get('sourceOrderId')!==d.sourceOrderId||order.get('payment.provider')!=='razorpay'||order.get('payment.status')!=='captured'||sale.get('paymentStatus')!=='paid'||sale.get('sourcePaymentId')!==order.get('payment.paymentId'))return null;
 const conversationId=lead?.get('whatsappConversationId'),conversation=tokenId(conversationId)&&lead?.get('customerId')===d.customerId?await db.doc('whatsappConversations/'+conversationId).get():null;
 let canOpen=role!=='marketing'&&conversation?.exists&&phone(conversation.get('waId'))===phone(customer.get('mobile')??customer.get('mobileNormalized'));
 if(canOpen&&lead?.get('source')==='WhatsApp'){
  const n=phone(customer.get('mobile')??customer.get('mobileNormalized')),link=(await db.doc('whatsappWorkflowLeadLinks/'+createHash('sha256').update(n).digest('hex')).get()).data();
  canOpen=exactAssignmentChat(conversationId,conversation?.data(),n)&&link?.leadId===lead!.id&&(!assignedCaller(role)||conversation?.get('assignedToUid')===uid);
 }
 return {id:row.id,customerName:String(customer.get('name')??'Customer').slice(0,150),mobile:phone(customer.get('mobile')??customer.get('mobileNormalized')),dueAtMs:d.dueAt.toMillis(),deliveredAtMs:d.deliveredAt.toMillis(),products:Array.isArray(d.eligibleProducts)?d.eligibleProducts.map((i:Item)=>({productId:i.productId,sku:i.sku,quantity:i.quantity})):[],leadId:lead?.id??'',conversationId:canOpen?conversationId:'',assignedToUid:String(d.assignedToUid??'')};
}
export const manageCrmReorderFollowUps=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime},async request=>{
 const uid=request.auth?.uid,role=String(request.auth?.token?.role??'');if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const db=getFirestore(),actor=db.doc('users/'+uid),verify=async()=>{if(!allowed((await actor.get()).data(),role))throw new HttpsError('permission-denied','CRM follow-up access required.');};await verify();const d=request.data??{};
 if(d.action==='list'){
  const limit=25,now=Timestamp.now(),cursor=d.cursor;
  let q:FirebaseFirestore.Query=db.collection('crmReorderFollowUps');if(assignedCaller(role))q=q.where('assignedToUid','==',uid);
  q=q.where('state','==','open').where('dueAt','<=',now).orderBy('dueAt','asc').orderBy(FieldPath.documentId(),'asc');
  if(cursor!=null){if(!id(cursor.id)||!Number.isSafeInteger(cursor.seconds)||!Number.isInteger(cursor.nanoseconds)||cursor.nanoseconds<0||cursor.nanoseconds>=1e9)throw new HttpsError('invalid-argument','Invalid reorder cursor.');q=q.startAfter(new Timestamp(cursor.seconds,cursor.nanoseconds),cursor.id);}
  const raw=await q.limit(limit+1).get(),page=raw.docs.slice(0,limit),rows=await Promise.all(page.map(row=>reviewTask(db,row,uid,role)));await verify();
  const end=page.at(-1),time=end?.get('dueAt');return {rows:rows.filter(Boolean),nextCursor:raw.size>limit&&time instanceof Timestamp?{id:end!.id,seconds:time.seconds,nanoseconds:time.nanoseconds}:null,held:rows.filter(x=>x===null).length};
 }
 if(d.action==='open'&&id(d.taskId)){if(role==='marketing')throw new HttpsError('permission-denied','Sales Desk access required.');const row=await db.doc('crmReorderFollowUps/'+d.taskId).get();if(!row.exists)throw new HttpsError('not-found','Reminder unavailable.');const r=await reviewTask(db,row as FirebaseFirestore.QueryDocumentSnapshot,uid,role);await verify();if(!r?.conversationId)throw new HttpsError('failed-precondition','A verified CRM WhatsApp conversation is needed for Sales Desk. No order created.');return {conversationId:r.conversationId,products:r.products};}
 if(d.action==='complete'&&id(d.taskId)){const ref=db.doc('crmReorderFollowUps/'+d.taskId);return db.runTransaction(async tx=>{const [u,t]=await Promise.all([tx.get(actor),tx.get(ref)]);if(!allowed(u.data(),role))throw new HttpsError('permission-denied','CRM access changed.');if(!t.exists||t.get('kind')==='product_delivery_receipt')throw new HttpsError('not-found','Reminder unavailable.');const l=id(t.get('leadId'))?await tx.get(db.doc('leads/'+t.get('leadId'))):null;const o=id(t.get('sourceOrderId'))?await tx.get(db.doc('customerStoreOrders/'+t.get('sourceOrderId'))):null;
  if(assignedCaller(role)&&(t.get('assignedToUid')!==uid||!l||l.get('assignedToUid')!==uid||l.get('customerId')!==t.get('customerId')))throw new HttpsError('permission-denied','Reminder no longer assigned.');
  if(t.get('state')==='completed'&&t.get('completedBy')===uid)return {completed:true,replayed:true};if(t.get('state')!=='open'||!(t.get('dueAt') instanceof Timestamp)||t.get('dueAt').toMillis()>Date.now()||!o||o.get('status')!=='delivered'||!(o.get('crmDeliveryRevisionAt') instanceof Timestamp)||!(t.get('sourceDeliveryRevision') instanceof Timestamp)||!o.get('crmDeliveryRevisionAt').isEqual(t.get('sourceDeliveryRevision')))throw new HttpsError('failed-precondition','Reminder or source delivery changed.');
  tx.update(ref,{state:'completed',completedBy:uid,completedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});return {completed:true,replayed:false};
 });}
 throw new HttpsError('invalid-argument','Select a supported reorder action.');
});
