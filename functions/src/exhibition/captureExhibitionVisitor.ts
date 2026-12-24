import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager']);
const allowed=(u:any)=>u?.status==='active'&&roles.has(u.role);
const idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const obj=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
const normalize=(v:unknown)=>{let n=String(v??'').replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return n;};
const dateOk=(s:unknown)=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;};
const today=()=>new Date(Date.now()+330*60*1000).toISOString().slice(0,10);
// Review-only atomic visitor capture. No sale, stock, message, payment or consent inference.
export const captureExhibitionVisitor=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Exhibition Desk access required.');
 const d=request.data,e=d?.event;
 if(!obj(d)||Object.keys(d).sort().join(',')!=='event,mobile,name,notes,productIds,requestId,whatsappConsent'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||typeof d.name!=='string'||!d.name.trim()||d.name.trim().length>150||typeof d.mobile!=='string'||d.mobile.length>20||!/^\d{10}$/.test(normalize(d.mobile))||typeof d.notes!=='string'||d.notes.trim().length>1500||typeof d.whatsappConsent!=='boolean'||!Array.isArray(d.productIds)||d.productIds.length>100||!d.productIds.every(idOk)||new Set(d.productIds).size!==d.productIds.length||!obj(e)||Object.keys(e).sort().join(',')!=='city,endDate,id,name,startDate,venue'||(e.id!=='__legacy_pos_exhibition__'&&!idOk(e.id))||typeof e.name!=='string'||!e.name.trim()||e.name.length>200||typeof e.venue!=='string'||e.venue.length>200||typeof e.city!=='string'||e.city.length>100||!dateOk(e.startDate)||!dateOk(e.endDate))throw new HttpsError('invalid-argument','Review the visitor details and selected exhibition.');
 const name=d.name.trim(),mobile=normalize(d.mobile),notes=d.notes.trim(),event={id:e.id,name:e.name,venue:e.venue,city:e.city,startDate:e.startDate,endDate:e.endDate},productIds=[...d.productIds],digest=hash({event,name,mobile,notes,productIds,whatsappConsent:d.whatsappConsent}),receipt=db.collection('exhibitionCaptureRequests').doc(hash(uid+':'+d.requestId.toLowerCase())),captureRef=db.collection('exhibitionCaptures').doc(),canonical=db.collection('customers').doc('mobile_'+mobile),leadRef=db.collection('leads').doc('exhibition_'+event.id+'_'+mobile);
 const leadNo='EXH-'+mobile.slice(-4)+'-'+event.id.slice(-6)+'-'+Date.now().toString(36).toUpperCase();
 return db.runTransaction(async tx=>{
  const [profile,prior,canonicalSnap]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(canonical)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Exhibition Desk access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Visitor request already used.');return {captureId:p.captureId,customerId:p.customerId,leadId:p.leadId,isNewCustomer:p.isNewCustomer,customerName:p.customerName,replayed:true};}
  let actual:any;
  if(event.id==='__legacy_pos_exhibition__'){
   const legacy=(await tx.get(db.collection('businessSettings').doc('invoice'))).data()?.activeExhibition;
   if(!legacy||legacy.enabled!==true)throw new HttpsError('failed-precondition','POS exhibition no longer active.');
   actual={eventName:String(legacy.name??'').trim(),venue:String(legacy.venue??''),city:String(legacy.city??''),startDate:legacy.startDate,endDate:legacy.endDate,status:'active'};
   const list=await tx.get(db.collection('exhibitionEvents').limit(501));
   if(list.size>500||list.docs.some(x=>String(x.data().eventName??'').trim().toLowerCase()===actual.eventName.toLowerCase()&&x.data().startDate===actual.startDate&&x.data().endDate===actual.endDate))throw new HttpsError('failed-precondition','Exhibition has a management record. Select it after refresh.');
  }else actual=(await tx.get(db.collection('exhibitionEvents').doc(event.id))).data();
  if(!actual||actual.status!=='active'||actual.eventName!==event.name||String(actual.venue??'')!==event.venue||String(actual.city??'')!==event.city||actual.startDate!==event.startDate||actual.endDate!==event.endDate||today()<event.startDate||today()>event.endDate)throw new HttpsError('failed-precondition','Selected exhibition changed or is outside active dates. Refresh.');
  const candidates=[...new Set([mobile,d.mobile.trim(),'91'+mobile,'+91'+mobile,'+91 '+mobile,'0'+mobile])].filter(Boolean);
  const [normalized,variants]=await Promise.all([tx.get(db.collection('customers').where('mobileNormalized','==',mobile).limit(3)),tx.get(db.collection('customers').where('mobile','in',candidates).limit(3))]);
  const matches=new Map([...normalized.docs,...variants.docs].map(s=>[s.id,s.data()]));
  if(canonicalSnap.exists&&!matches.has(canonical.id))throw new HttpsError('failed-precondition','Canonical customer ID exists with inconsistent mobile. Review the identity.');
  if(matches.size>1)throw new HttpsError('failed-precondition','Multiple customer records match this mobile. Review duplicates.');
  const isNewCustomer=matches.size===0,customerId=isNewCustomer?canonical.id:[...matches.keys()][0],existing=matches.get(customerId);
  if(existing&&(normalize(existing.mobileNormalized??existing.mobile)!==mobile||existing.status==='inactive'))throw new HttpsError('failed-precondition','Returning customer identity requires review.');
  const customerName=isNewCustomer?name:String(existing?.name??'').trim();
  if(!customerName)throw new HttpsError('failed-precondition','Returning customer name requires review.');
  const productNames:string[]=[];
  for(const id of productIds){const p=(await tx.get(db.collection('products').doc(id))).data();if(!p||p.status!=='active'||typeof p.name!=='string'||!p.name.trim())throw new HttpsError('failed-precondition','An interested product is no longer active.');productNames.push(p.name);}
  if(isNewCustomer){
   if((await tx.get(leadRef)).exists)throw new HttpsError('failed-precondition','An existing exhibition lead lacks matching customer identity. Review before capture.');
   if(!(await tx.get(db.collection('leads').where('leadNo','==',leadNo).limit(1))).empty)throw new HttpsError('failed-precondition','Exhibition lead reference collision. Retry after review.');
  }
  const stamp=FieldValue.serverTimestamp(),leadId=isNewCustomer?leadRef.id:'';
  if(isNewCustomer){
   tx.create(canonical,{name,mobile,mobileNormalized:mobile,type:'retail',acquisitionChannel:'exhibition',acquisitionSource:'exhibition',acquisitionEventId:event.id,acquisitionEventName:event.name,acquisitionEventCity:event.city,email:'',gstin:'',billingAddress:'',shippingAddress:'',city:'',state:'',stateCode:'',pincode:'',notes:'Created from Exhibition Desk.',status:'active',source:'exhibition',createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
   tx.create(leadRef,{leadNo,name,mobile,alternateMobile:'',email:'',address:'',city:'',state:'',pincode:'',postOffice:'',customerType:'retail',interest:productNames.join(', '),source:'Exhibition',stage:'new',priority:'normal',assignedTo:String(profile.data()?.displayName??profile.data()?.name??''),assignedToUid:uid,followUpDate:'',estimatedValue:0,notes:[event.name,event.venue,event.city,notes].filter(Boolean).join(' · '),customerId,lostReason:'',campaignId:'',campaignCode:'',campaignName:'',utmSource:'',utmMedium:'',utmCampaign:'',utmContent:'',utmTerm:'',createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  }
  tx.create(captureRef,{customerId,customerName:name,mobile,mobileNormalized:mobile,crmLeadId:leadId,exhibitionId:event.id,exhibitionName:event.name,exhibitionLocation:event.venue+', '+event.city,exhibitionStartDate:event.startDate,exhibitionEndDate:event.endDate,interestedProductIds:productIds,interestedProducts:productNames,notes,whatsappConsent:d.whatsappConsent,whatsappConsentCapturedAt:d.whatsappConsent?stamp:null,createdAt:stamp,createdBy:uid});
  tx.create(receipt,{uid,digest,captureId:captureRef.id,customerId,customerName,leadId,isNewCustomer,createdAt:stamp});
  return {captureId:captureRef.id,customerId,customerName,leadId,isNewCustomer,replayed:false};
 });
});
