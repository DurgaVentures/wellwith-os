import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(s);
const digest=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const managers=new Set(['owner','super_admin','manager']);
function fail(message:string):never{throw Error(message);}
function mobile(v:unknown){
 if(typeof v!=='string')return '';
 const m=/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim());return m?.[1]??'';
}
function field(v:unknown,min:number,max:number){
 if(typeof v!=='string')fail('Invalid customer details.');
 const s=v.trim();if(s.length<min||s.length>max)fail('Invalid customer details.');return s;
}
type Line={productId:string;quantity:number};
type Details={name:string;address:string;pincode:string;city:string;state:string;alternateMobile:string};
type Intent={conversationId:string;requestId:string;payment:'prepaid'|'cod';details:Details;items:Line[]};
type QuoteLine={productId:string;sku:string;name:string;quantity:number;unitPricePaise:number;gstRate:number;hsn:string};
type Quote={lines:QuoteLine[];shippingPaise:number;codFeePaise:number};
/** Internal server-owned quote implementation; never hydrate from browser data.
 * Integration must reuse the authoritative existing store pricing / shipping rules.
 */
export type ServerQuote=(tx:Transaction,customerId:string,items:Line[],payment:Intent['payment'],details:Details)=>Promise<Quote>;
function normalize(input:unknown):Intent{
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Invalid request.');
 const d=input as Record<string,unknown>;
 if(Object.keys(d).sort().join(',')!=='conversationId,details,items,payment,requestId'||!digest(d.conversationId)||!uuid(d.requestId)||!['prepaid','cod'].includes(String(d.payment)))fail('Invalid request.');
 if(!d.details||typeof d.details!=='object'||Array.isArray(d.details))fail('Invalid customer details.');
 const v=d.details as Record<string,unknown>;
 if(Object.keys(v).sort().join(',')!=='address,alternateMobile,city,name,pincode,state')fail('Invalid customer details.');
 const alt=field(v.alternateMobile,0,10);if(alt&&!/^[6-9]\d{9}$/.test(alt))fail('Invalid alternate mobile.');
 const details={name:field(v.name,2,100),address:field(v.address,8,400),pincode:field(v.pincode,6,6),city:field(v.city,2,70),state:field(v.state,2,70),alternateMobile:alt};
 if(!/^[1-9]\d{5}$/.test(details.pincode))fail('Invalid PIN code.');
 if(!Array.isArray(d.items)||d.items.length<1||d.items.length>30)fail('Choose products.');
 const units=new Map<string,number>();
 for(const item of d.items){if(!item||Object.keys(item).sort().join(',')!=='productId,quantity'||!id(item.productId)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>50)fail('Invalid product or quantity.');
   const count=(units.get(item.productId)??0)+item.quantity;if(count>50)fail('Quantity exceeds limit.');units.set(item.productId,count);}
 const items=[...units].sort(([a],[b])=>a.localeCompare(b)).map(([productId,quantity])=>({productId,quantity}));
 return {conversationId:d.conversationId,requestId:d.requestId.toLowerCase(),payment:d.payment as Intent['payment'],details,items};
}
async function linkedIdentity(db:Firestore,tx:Transaction,uid:string,conversationId:string){
 const [profile,conv]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('whatsappConversations/'+conversationId))]);
 const role=profile.data()?.role,c=conv.data();
 if(profile.data()?.status!=='active'||!(managers.has(role)||role==='telecaller'))fail('Sales Desk access denied.');
 if(!c||typeof c.waId!=='string'||typeof c.phoneNumberId!=='string'||hash(c.phoneNumberId+':'+c.waId)!==conversationId)fail('Conversation unavailable.');
 const number=mobile(c.waId);if(!number||!(c.waId===number||c.waId==='91'+number))fail('Verify customer identity.');
 const variants=[number,'91'+number,'+91'+number,'0'+number,'+91 '+number,'+91-'+number,'91 '+number,'91-'+number];
 const leads=new Map<string,DocumentData>(),customers=new Map<string,DocumentData>();
 for(const field of ['mobile','alternateMobile','mobileNormalized']){
   const [l,c]=await Promise.all([tx.get(db.collection('leads').where(field,'in',variants).limit(2)),tx.get(db.collection('customers').where(field,'in',variants).limit(2))]);
   l.docs.forEach(x=>leads.set(x.id,x.data()));c.docs.forEach(x=>customers.set(x.id,x.data()));
 }
 if(leads.size!==1||customers.size!==1)fail('Customer or lead identity needs review.');
 const [leadId,lead]=[...leads][0],[customerId,customer]=[...customers][0];
 if(role==='telecaller'&&lead.assignedToUid!==uid)fail('Lead not in your assigned queue.');
 if(mobile(lead.mobile)!==number||mobile(customer.mobile)!==number||customer.mobileNormalized!==number||customer.status!=='active'||(lead.customerId&&lead.customerId!==customerId))fail('Customer or lead identity needs review.');
 if(typeof customer.name!=='string'||!customer.name.trim()||/^(cash|walk.?in( customer)?)$/i.test(customer.name.trim()))fail('Verify the customer name in CRM.');
 return {leadId,lead,customerId,customer,role};
}
/** Pending fulfillment request, NOT a payment or sale. Customer identity and order
 * identity are independent. A new intent has a new UUID; a retry reuses it.
 * This helper is deliberately not exposed as a callable until quote integration is verified.
 */
export async function stageAssistedOrderDraft(db:Firestore,uid:string,input:unknown,quote:ServerQuote){
 if(!id(uid))fail('Sign in first.');
 const d=normalize(input);
 const fingerprint=hash(JSON.stringify(d));
 const orderId='wa_'+d.requestId;
 const ref=db.collection('customerReorderOrders').doc(orderId);
 return db.runTransaction(async tx=>{
  const [profile,existing]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);
  const p=profile.data();
  if(p?.status!=='active'||!(managers.has(p.role)||p.role==='telecaller'))fail('Sales Desk access denied.');
  if(existing.exists){
   const old=existing.data()!;
   if(old.source!=='whatsapp_staff'||old.createdBy!==uid||old.intentFingerprint!==fingerprint)fail('Order request already used with different details.');
   return {orderId,status:String(old.status),total:Number(old.total),replayed:true};
  }
  const identity=await linkedIdentity(db,tx,uid,d.conversationId);
  // Customer contact details must first be saved/verified in the assigned CRM lead.
  for(const key of ['name','address','pincode','city','state','alternateMobile'] as const){
   if(String(identity.lead[key]??'').trim()!==d.details[key])fail('Save the current customer details in CRM before creating an order.');
  }
  const q=await quote(tx,identity.customerId,d.items,d.payment,d.details);
  if(!q||!Array.isArray(q.lines)||q.lines.length!==d.items.length||!Number.isSafeInteger(q.shippingPaise)||q.shippingPaise<0||!Number.isSafeInteger(q.codFeePaise)||q.codFeePaise<0||(d.payment==='prepaid'&&q.codFeePaise!==0))fail('Authoritative quote unavailable.');
  const byId=new Map(q.lines.map(l=>[l.productId,l]));
  let subtotal=0;
  const items=d.items.map(line=>{
   const l=byId.get(line.productId);
   if(!l||l.quantity!==line.quantity||!Number.isSafeInteger(l.unitPricePaise)||l.unitPricePaise<=0||typeof l.name!=='string'||!l.name.trim()||!Number.isFinite(l.gstRate)||l.gstRate<0||l.gstRate>100)fail('Authoritative quote changed.');
   const linePaise=l.unitPricePaise*line.quantity;if(!Number.isSafeInteger(linePaise))fail('Invalid total.');
   subtotal+=linePaise;
   return {productId:line.productId,sku:String(l.sku??''),name:l.name,quantity:line.quantity,unitPrice:l.unitPricePaise/100,lineTotal:linePaise/100,gstRate:l.gstRate,hsn:String(l.hsn??'')};
  });
  const total=subtotal+q.shippingPaise+q.codFeePaise;
  if(!Number.isSafeInteger(total)||total<100||total>100000000)fail('Invalid order total.');
  tx.create(ref,{customerId:identity.customerId,leadId:identity.leadId,customerName:identity.customer.name,deliveryName:d.details.name,customerMobile:identity.customer.mobile,
    conversationId:d.conversationId,source:'whatsapp_staff',channel:'customer_reorder_store',status:'pending_review',items,
    paymentPreference:d.payment,subtotal:subtotal/100,deliveryCharge:q.shippingPaise/100,codFee:q.codFeePaise/100,total:total/100,currency:'INR',
    deliveryAddress:[d.details.address,d.details.city,d.details.state,d.details.pincode].join(', '),deliveryAddressLine:d.details.address,deliveryCity:d.details.city,deliveryState:d.details.state,deliveryPincode:d.details.pincode,
    alternateMobile:d.details.alternateMobile,createdBy:uid,intentFingerprint:fingerprint,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
  return {orderId,status:'pending_review',total:total/100,replayed:false};
 });
}
