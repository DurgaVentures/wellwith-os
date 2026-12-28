import {FieldValue,Timestamp,getFirestore,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';

const RUNTIME='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
export const TELECALLER_POS_CRM_VERSION='telecaller_server_v1';
const CHANNELS=new Set(['store','exhibition','online']);
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
function mobile(v:unknown){let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return /^[6-9]\d{9}$/.test(m)?m:'';}
const text=(v:unknown,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const minus=(n:number)=>Math.round(n*100)/100;
const active=(p:DocumentData|undefined)=>p?.status==='active'&&p.role==='telecaller';
const when=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;

// A server-only authorization receipt is bound to the exact pending POS sale
// ID, active telecaller, channel, and primary customer identity. It returns no
// CRM or other staff information and creates neither a lead nor a transaction.
export async function prepareTelecallerPosCrm(db:Firestore,uid:string,d:any){
 if(!d||Object.keys(d).sort().join(',')!=='action,channel,customerId,mobile,saleId'||!id(d.saleId)||!id(d.customerId)||typeof d.channel!=='string'||!CHANNELS.has(d.channel)||typeof d.mobile!=='string'||mobile(d.mobile)!==d.mobile)throw new HttpsError('invalid-argument','Review the selected customer before billing.');
 const saleId=d.saleId,customerId=d.customerId,number=d.mobile,channel=d.channel;
 const receipt=db.doc('telecallerPosCrmRequests/'+saleId),customer=db.doc('customers/'+customerId);
 return db.runTransaction(async tx=>{
  const [staff,c,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(customer),tx.get(receipt)]);
  if(!active(staff.data()))throw new HttpsError('permission-denied','Only an active telecaller can prepare this POS follow-up.');
  const existing=c.data();
  if(existing){if(String(existing.status??'active')!=='active'||mobile(existing.mobile)!==number||(existing.mobileNormalized&&mobile(existing.mobileNormalized)!==number))throw new HttpsError('failed-precondition','Customer identity needs review.');}
  else if(customerId!=='mobile_'+number)throw new HttpsError('failed-precondition','Customer identity needs review.');
  const matches=await tx.get(db.collection('customers').select('mobile','mobileNormalized').limit(5001));
  if(matches.size>5000||matches.docs.some(x=>x.id!==customerId&&[x.data().mobile,x.data().mobileNormalized].some(v=>mobile(v)===number)))throw new HttpsError('failed-precondition','Customer identity needs review. Save or select the exact customer before billing.');
  const payload={version:TELECALLER_POS_CRM_VERSION,saleId,customerId,mobile:number,channel,actor:uid};
  if(prior.exists){const p=prior.data()!;if(Object.entries(payload).some(([k,v])=>p[k]!==v))throw new HttpsError('already-exists','This billing attempt is tied to different customer details.');return {prepared:true};}
  tx.create(receipt,{...payload,createdAt:FieldValue.serverTimestamp()});
  return {prepared:true};
 });
}

// Only the exact committed sale matching the prior authenticated receipt can
// cause CRM materialization. The handler writes CRM records only, never a
// customer profile, sale, sequence, stock, finance record, message or permission.
export async function materializeTelecallerPosCrm(db:Firestore,saleId:string){
 if(!id(saleId))return 'invalid';
 const saleRef=db.doc('sales/'+saleId),requestRef=db.doc('telecallerPosCrmRequests/'+saleId);
 return db.runTransaction(async tx=>{
  const [saleSnap,requestSnap]=await Promise.all([tx.get(saleRef),tx.get(requestRef)]);
  const sale=saleSnap.data(),request=requestSnap.data();
  if(!sale||sale.crmFollowUpMaterialization!==TELECALLER_POS_CRM_VERSION||!request||request.version!==TELECALLER_POS_CRM_VERSION||request.saleId!==saleId)return 'ignored';
  if(request.completedAt)return 'replayed';
  const uid=request.actor,channel=request.channel,customerId=request.customerId,number=request.mobile,issued=when(sale.createdAt),prepared=when(request.createdAt);
  if(!id(uid)||!id(customerId)||typeof channel!=='string'||!CHANNELS.has(channel)||typeof number!=='string'||mobile(number)!==number||sale.createdBy!==uid||sale.channel!==channel||sale.transactionChannel!==channel||sale.status!=='completed'||sale.customerId!==customerId||mobile(sale.customerMobile)!==number||issued===null||prepared===null||issued<prepared||issued-prepared>30*60*1000||sale.lastEditHistoryId||sale.cancelledAt||sale.creditNoteAmount||typeof sale.invoiceNo!=='string'||!sale.invoiceNo||!id(sale.invoiceSequenceId)||!Number.isSafeInteger(sale.invoiceSequenceNumber)||sale.invoiceSequenceNumber<=0||typeof sale.total!=='number'||!Number.isFinite(sale.total)||sale.total<0||!Array.isArray(sale.items)||sale.items.length===0||sale.items.length>200||sale.items.some((x:any)=>typeof x.productName!=='string'||!x.productName||typeof x.quantity!=='number'||x.quantity<=0||typeof x.lineTotal!=='number'||!Number.isFinite(x.lineTotal)||x.lineTotal<0)||Math.abs(minus(sale.items.reduce((n:number,x:any)=>n+x.lineTotal,0))-sale.total)>.01)return 'invalid';
  const [actor,customerSnap,seqSnap,assignmentSnap]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('customers/'+customerId)),tx.get(db.doc('invoiceSequences/'+sale.invoiceSequenceId)),tx.get(db.doc('businessSettings/crmAssignment'))]);
  const customer=customerSnap.data(),seq=seqSnap.data(),purchaseAt=when(customer?.lastPurchaseAt);
  if(!active(actor.data())||!customer||String(customer.status??'active')!=='active'||mobile(customer.mobile)!==number||(customer.mobileNormalized&&mobile(customer.mobileNormalized)!==number)||!text(customer.name)||!Number.isSafeInteger(customer.totalOrders)||customer.totalOrders<1||purchaseAt===null||purchaseAt<issued||(purchaseAt===issued&&(customer.lastInvoiceNo!==sale.invoiceNo||customer.updatedBy!==uid))||!seq||seq.series!==channel||!Number.isSafeInteger(seq.lastNumber)||seq.lastNumber<sale.invoiceSequenceNumber||(seq.lastNumber===sale.invoiceSequenceNumber&&(seq.lastSaleId!==saleId||seq.lastInvoiceNo!==sale.invoiceNo)))return 'invalid';
  // Existing assigned-only CRM remains unchanged. Reuse only the exact
  // deterministic mobile identity, never read/return CRM details to POS.
  const mobileLead=db.doc('leads/pos_mobile_'+number), mobileLeadSnap=await tx.get(mobileLead);
  const role=actor.data()!,ownerName=text(role.name)||text(role.displayName)||'POS Team',assignment=assignmentSnap.data();
  let assignedToUid=uid,assignedTo=ownerName;
  if(assignment?.enabled===true&&id(assignment.defaultAssigneeUid)){
   const assigned=(await tx.get(db.doc('users/'+assignment.defaultAssigneeUid))).data();
   if(active(assigned)){assignedToUid=assignment.defaultAssigneeUid;assignedTo=text(assigned?.name)||text(assigned?.displayName)||text(assignment.defaultAssigneeName)||'POS Team';}
  }
  const interest=sale.items.map((x:any)=>x.productName).join(', ').slice(0,500),stamp=FieldValue.serverTimestamp();
  let eventLead:ReturnType<Firestore['doc']>|null=null,eventSnap:DocumentData|undefined,latestEventSaleTime:number|null=null;
  if(channel==='exhibition'){
   const eventId=text(sale.exhibitionId,150),name=text(sale.exhibitionName),start=text(sale.exhibitionStartDate,10);
   if(!name||!/^\d{4}-\d{2}-\d{2}$/.test(start))return 'invalid';
   if(eventId){if(!id(eventId))return 'invalid';const event=(await tx.get(db.doc('exhibitionEvents/'+eventId))).data();if(!event||event.eventName!==sale.exhibitionName||event.startDate!==start||event.endDate!==sale.exhibitionEndDate||event.venue!==sale.exhibitionVenue||event.city!==sale.exhibitionCity)return 'invalid';}
   else {const legacy=(await tx.get(db.doc('businessSettings/invoice'))).data()?.activeExhibition;if(!legacy||legacy.name!==sale.exhibitionName||legacy.startDate!==start||legacy.endDate!==sale.exhibitionEndDate||legacy.venue!==sale.exhibitionVenue||legacy.city!==sale.exhibitionCity)return 'invalid';}
   const eventKey=(eventId||name+'_'+start).toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48);
   eventLead=db.doc('leads/exh_'+eventKey+'_'+customerId);eventSnap=(await tx.get(eventLead)).data();
   if(eventSnap&&id(eventSnap.latestSaleId))latestEventSaleTime=when((await tx.get(db.doc('sales/'+eventSnap.latestSaleId))).data()?.createdAt);
   if(eventSnap&&(eventSnap.source!=='Exhibition'||eventSnap.customerId!==customerId||mobile(eventSnap.mobile)!==number||String(eventSnap.exhibitionId??'')!==eventId||eventSnap.stage!=='converted'||!Array.isArray(eventSnap.convertedInvoiceNos)||!Number.isFinite(eventSnap.estimatedValue)||eventSnap.estimatedValue<0))return 'invalid';
  }
  const base={name:text(customer.name),mobile:number,alternateMobile:text(customer.alternateMobile,30),email:'',address:text(customer.billingAddress,1000),city:text(customer.city,100),state:text(customer.state,100)||'Karnataka',pincode:text(customer.pincode,20),postOffice:text(customer.postOffice,100),customerType:channel==='online'?'online':'retail',interest,priority:'normal',followUpDate:'',customerId,lostReason:'',campaignId:'',campaignCode:'',campaignName:'',createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid};
  // Never change existing general follow-up records, even if unassigned to this
  // telecaller. Existing key conflicts are recorded for owner review only.
  if(!mobileLeadSnap.exists)tx.create(mobileLead,{...base,leadNo:'POS-'+sale.invoiceNo,source:channel==='exhibition'?'POS Exhibition':channel==='online'?'POS Online':'POS Store',stage:channel==='exhibition'?'follow_up':'new',assignedTo,assignedToUid,estimatedValue:sale.total,notes:(channel==='exhibition'?'Exhibition customer follow-up. First invoice: ':'Customer purchased through POS. First invoice: ')+sale.invoiceNo});
  if(eventLead){
   const eventId=String(sale.exhibitionId??'');
   if(eventSnap){
    if(!eventSnap.convertedInvoiceNos.includes(sale.invoiceNo)){
     const latest=latestEventSaleTime!==null&&latestEventSaleTime<=issued; // do not overwrite later evidence after out-of-order delivery
     tx.update(eventLead,{estimatedValue:minus(eventSnap.estimatedValue+sale.total),convertedInvoiceNos:[...eventSnap.convertedInvoiceNos,sale.invoiceNo],...(latest?{latestInvoiceNo:sale.invoiceNo,latestSaleId:saleId}:{}),updatedAt:stamp,updatedBy:uid});
    }
   }else tx.create(eventLead,{...base,leadNo:'EXH-'+String(sale.exhibitionStartDate).replace(/-/g,'')+'-'+customerId.slice(-6).toUpperCase(),source:'Exhibition',stage:'converted',assignedTo:ownerName,assignedToUid:uid,estimatedValue:sale.total,notes:'Exhibition customer converted. Event: '+text(sale.exhibitionName)+'; Venue: '+text(sale.exhibitionVenue),exhibitionId:eventId,exhibitionName:text(sale.exhibitionName),exhibitionVenue:text(sale.exhibitionVenue),exhibitionCity:text(sale.exhibitionCity),latestInvoiceNo:sale.invoiceNo,latestSaleId:saleId,convertedInvoiceNos:[sale.invoiceNo],convertedAt:stamp,convertedBy:uid});
  }
  tx.update(requestRef,{completedAt:stamp,invoiceNo:sale.invoiceNo});
  return 'completed';
 });
}
export const materializeTelecallerPosFollowUp=onDocumentCreated({document:'sales/{saleId}',region:'asia-south1',serviceAccount:RUNTIME,retry:true},async event=>{
 if(event.data?.data().crmFollowUpMaterialization===TELECALLER_POS_CRM_VERSION){
  const status=await materializeTelecallerPosCrm(getFirestore(),event.params.saleId);
  if(status==='invalid')console.warn('POS CRM materialization evidence requires review',{saleId:event.params.saleId});
 }
});
