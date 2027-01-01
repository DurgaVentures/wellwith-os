import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {eventDrawerScope,scopedKeys,drawerControl,drawerScopeFields,sameDrawerScope,validateEventDrawer} from './exhibitionDrawer.js';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','accounts','cashier','inventory_manager','dispatch','hr','marketing','telecaller']);
import {counterExpenseCategories} from '../expenses/counterExpenseCategories.js';
const categories=new Set<string>(counterExpenseCategories);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v)&&v!=='active-control';
const paise=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=100000&&Math.round(v*100)>0&&Math.abs(v*100-Math.round(v*100))<0.00001?Math.round(v*100):null;
function today(){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;}
// Existing petty cash recording; immutable request receipt survives later expense review.
export const recordCashierPettyCash=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Active Store counter operator access required.');
 const d=request.data,eventId=eventDrawerScope(d),scope=drawerScopeFields(eventId);
 if(!d||typeof d!=='object'||Array.isArray(d)||!scopedKeys(d,'amount,category,description,requestId,shiftId',eventId)||!validId(d.shiftId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||paise(d.amount)===null||!categories.has(d.category)||typeof d.description!=='string'||!d.description.trim()||d.description.trim().length>1500)throw new HttpsError('invalid-argument','Check petty cash amount, category and purpose.');
 const value=paise(d.amount)!/100,description=d.description.trim(),date=today(),id=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()+(eventId?':exhibition:'+eventId:'')).digest('hex');
 const expenseNo='PC-'+date.replace(/-/g,'')+'-'+id.slice(0,6).toUpperCase();
 const shifts=db.collection('cashierShifts'),control=drawerControl(db,eventId),shift=shifts.doc(d.shiftId),expenses=db.collection('expenses'),record=expenses.doc(id),receipt=db.collection('cashierPettyCashRequests').doc(id);
 const digest=createHash('sha256').update(JSON.stringify({shiftId:d.shiftId,value,category:d.category,description})).digest('hex');
 return db.runTransaction(async tx=>{
  const [prof,ctl,shiftSnap,existing,prior,event]=await Promise.all([tx.get(profileRef),tx.get(control),tx.get(shift),tx.get(record),tx.get(receipt),eventId?tx.get(db.doc('exhibitionEvents/'+eventId)):Promise.resolve(null)]);
  const profile=prof.data(),state=ctl.data(),drawer=shiftSnap.data();
  if(!allowed(profile)||!drawer||!sameDrawerScope(drawer,eventId)||drawer.cashierUid!==uid)throw new HttpsError('permission-denied','Only the assigned cashier can record petty cash.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Petty cash request already used with different details.');return {recorded:true,id,expenseNo:p.expenseNo,replayed:true};}
  validateEventDrawer(event,profile,uid,eventId,'activity');
  if(existing.exists)throw new HttpsError('already-exists','Expense identifier already exists; resolve before retrying.');
  if(!sameDrawerScope(state,eventId)||state?.status!=='open'||state?.activeShiftId!==d.shiftId||drawer.status!=='open')throw new HttpsError('failed-precondition','The store drawer is no longer open for this account.');
  const collision=await tx.get(expenses.where('expenseNo','==',expenseNo).limit(1));
  if(!collision.empty)throw new HttpsError('already-exists','Petty cash reference collision; no expense recorded.');
  const name=String(profile?.displayName??profile?.name??profile?.employeeName??'POS cashier');
  tx.create(record,{expenseNo,expenseDate:date,businessUnit:eventId?'exhibition':'store',exhibitionId:eventId,exhibitionName:eventId?String(event?.get('eventName')??''):'',category:d.category,subcategory:'',allocationType:'direct',description,vendorName:'',vendorGstin:'',vendorStateCode:'',supplierInvoiceNo:'',amountEntered:value,amountIncludesGst:true,taxableAmount:value,gstRate:0,gstAmount:0,cgstAmount:0,sgstAmount:0,igstAmount:0,itcEligible:false,itcAmount:0,totalAmount:value,paymentMode:'Cash',paymentReference:'',attachmentUrl:'',attachments:[],reviewStatus:'awaiting_document',reviewNote:'',notes:'Petty cash withdrawal recorded against cashier shift.',status:'paid',paymentStatus:'paid',paidAmount:value,outstandingAmount:0,paymentSource:eventId?'exhibition_counter':'store_counter',recordedFrom:'cashier_shift',cashierShiftId:d.shiftId,createdAt:FieldValue.serverTimestamp(),createdBy:uid,createdByName:name});
  tx.create(receipt,{...scope,uid,digest,expenseNo,expenseId:id,createdAt:FieldValue.serverTimestamp()});
  return {recorded:true,id,expenseNo,replayed:false};
 });
 });
