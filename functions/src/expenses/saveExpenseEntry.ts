import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','accounts']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const obj=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
const version=(v:any)=>v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1e9?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const validDate=(s:unknown)=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;};
function paise(v:unknown){if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;const n=Math.round(v*100);return Number.isSafeInteger(n)&&n<=1e12&&Math.abs(n-v*100)<1e-5?n:null;}
const units=new Set(['store','online','exhibition','administration','general']);
const strings:Record<string,number>={categoryId:150,subcategory:150,exhibitionId:150,description:180,supplierInvoiceNo:80,paymentReference:100};
const pending=new Set(['pending_review','awaiting_document','legacy_unreviewed']);
// Review-only: general expense register create/edit with canonical metadata and paise arithmetic.
// No payment or journal operation, no cashier-shift mutation, no delete, no review approval.
export const saveExpenseEntry=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Finance leadership access required.');
 const d=request.data,form=d?.form;
 if(!obj(d)||Object.keys(d).sort().join(',')!=='expected,expenseId,form,mode,requestId'||!['create','edit'].includes(d.mode)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!obj(form)||Object.keys(form).sort().join(',')!==[...Object.keys(strings),'date','unit','amount'].sort().join(',')||!validDate(form.date)||!units.has(form.unit))throw new HttpsError('invalid-argument','Invalid expense form.');
 const amount=paise(form.amount);
 if(amount===null||amount<=0)throw new HttpsError('invalid-argument','Enter a positive amount to two decimal places.');
 const values=Object.fromEntries(Object.entries(strings).map(([k,n])=>{if(typeof form[k]!=='string'||form[k].trim().length>n)throw new HttpsError('invalid-argument','Invalid '+k+'.');return [k,form[k].trim()];}));
 if(!values.description||!idOk(values.categoryId)||(form.unit==='exhibition'&&values.exhibitionId!=='__pos_active_exhibition__'&&!idOk(values.exhibitionId))||(form.unit!=='exhibition'&&values.exhibitionId!==''))throw new HttpsError('invalid-argument','Select valid expense category and exhibition.');
 if(d.mode==='create'&&(d.expenseId!==''||d.expected!==null))throw new HttpsError('invalid-argument','Invalid creation request.');
 if(d.mode==='edit'&&(!idOk(d.expenseId)||!obj(d.expected)||Object.keys(d.expected).sort().join(',')!=='expenseNo,version'||typeof d.expected.expenseNo!=='string'||!d.expected.expenseNo||!version(d.expected.version)))throw new HttpsError('invalid-argument','Review the existing expense version.');
 const expected=d.mode==='edit'?{expenseNo:d.expected.expenseNo,version:version(d.expected.version)}:null;
 const digest=hash({mode:d.mode,expenseId:d.expenseId,expected,form:{...values,date:form.date,unit:form.unit,amount}}),receipt=db.collection('expenseEntryRequests').doc(hash(uid+':'+d.requestId.toLowerCase())),expenses=db.collection('expenses'),ref=d.mode==='edit'?expenses.doc(d.expenseId):expenses.doc(),seq=db.collection('expenseSequences').doc(form.date.replace(/-/g,''));
 return db.runTransaction(async tx=>{
  const [profile,prior,existing]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(ref)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Finance leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Expense request already used.');return {id:p.expenseId,expenseNo:p.expenseNo,replayed:true};}
  const old=existing.data();
  if(d.mode==='edit'){
   if(!old||old.expenseNo!==expected!.expenseNo||JSON.stringify(version(old.updatedAt??old.createdAt))!==JSON.stringify(expected!.version))throw new HttpsError('failed-precondition','Expense changed. Refresh and review.');
   if(!pending.has(old.reviewStatus??'legacy_unreviewed')||old.recordedFrom==='cashier_shift'||old.cashierShiftId||old.ledgerAccountCode||old.journalEntryId)throw new HttpsError('failed-precondition','Reviewed, cashier-shift or posted expenses need a dedicated correction workflow.');
   if(old.amountIncludesGst===false||['gstRate','gstAmount','cgstAmount','sgstAmount','igstAmount','itcAmount'].some(k=>Number(old[k]??0)!==0)||old.itcEligible===true)throw new HttpsError('failed-precondition','Tax-bearing expense requires a dedicated tax correction workflow.');
  }
  const cat=(await tx.get(db.collection('expenseCategories').doc(values.categoryId))).data();
  let category:string,categoryId:string;
  if(cat){
   if(cat.businessUnit!==form.unit||typeof cat.category!=='string'||!cat.category.trim()||!Array.isArray(cat.subcategories)||(values.subcategory&&!cat.subcategories.includes(values.subcategory)))throw new HttpsError('failed-precondition','Category or subcategory does not match the selected business activity.');
   category=cat.category;categoryId=values.categoryId;
  }else{
   if(d.mode!=='edit'||!old||values.categoryId!=='legacy_'+d.expenseId||old.businessUnit!==form.unit||values.subcategory!==String(old.subcategory??'')||typeof old.category!=='string'||!old.category.trim())throw new HttpsError('failed-precondition','Choose a current expense category.');
   category=old.category;categoryId=String(old.categoryId??'');
  }
  let exhibitionName='';
  if(form.unit==='exhibition'){
   if(values.exhibitionId==='__pos_active_exhibition__'){
    const active=(await tx.get(db.collection('businessSettings').doc('invoice'))).data()?.activeExhibition;
    if(!active||active.enabled!==true||typeof active.name!=='string'||!active.name.trim()||!validDate(active.startDate)||!validDate(active.endDate))throw new HttpsError('failed-precondition','POS exhibition setting is no longer active.');
    exhibitionName=active.name.trim();
   }else{
    const event=(await tx.get(db.collection('exhibitionEvents').doc(values.exhibitionId))).data();
    if(!event||typeof event.eventName!=='string'||!event.eventName.trim())throw new HttpsError('failed-precondition','Exhibition not found.');
    exhibitionName=event.eventName;
   }
  }
  const money=amount/100,stamp=FieldValue.serverTimestamp(),common={expenseDate:form.date,businessUnit:form.unit,exhibitionId:values.exhibitionId,exhibitionName,category,categoryId,subcategory:values.subcategory,allocationType:form.unit==='general'?'shared':'direct',description:values.description,amountEntered:money,taxableAmount:money,totalAmount:money,supplierInvoiceNo:values.supplierInvoiceNo,paymentReference:values.paymentReference};
  let expenseNo:string;
  if(d.mode==='create'){
   const s=await tx.get(seq),previous=s.exists?s.data()?.lastSequence:0;
   if(!Number.isSafeInteger(previous)||previous<0||previous>=9999)throw new HttpsError('failed-precondition','Daily expense sequence invalid or exhausted.');
   const prefix='EXP-'+form.date.replace(/-/g,'')+'-',next=previous+1;
   expenseNo=prefix+String(next).padStart(4,'0');
   if(!(await tx.get(expenses.where('expenseNo','>=',expenseNo).where('expenseNo','<',prefix+'\uf8ff').limit(1))).empty)throw new HttpsError('failed-precondition','Expense sequence has existing or later numbers. Administrator review required.');
   tx.set(seq,{lastSequence:next,updatedAt:stamp,updatedBy:uid},{merge:true});
   tx.create(ref,{...common,expenseNo,amountIncludesGst:true,gstRate:0,gstAmount:0,cgstAmount:0,sgstAmount:0,igstAmount:0,itcEligible:false,itcAmount:0,paymentMode:'UPI',vendorName:'',vendorGstin:'',vendorStateCode:'',attachmentUrl:'',attachments:[],paymentStatus:'paid',paidAmount:money,outstandingAmount:0,expenseNature:'operating',ledgerAccountCode:'',reviewStatus:'pending_review',reviewNote:'',notes:'',status:'paid',createdAt:stamp,createdBy:uid});
  }else{
   expenseNo=old!.expenseNo;
   const total=paise(old!.totalAmount),paid=paise(old!.paidAmount??((old!.paymentStatus??'paid')==='paid'?old!.totalAmount:0)),outstanding=old!.outstandingAmount===undefined?null:paise(old!.outstandingAmount);
   if(total===null||paid===null||paid>total||amount<paid||(old!.outstandingAmount!==undefined&&(outstanding===null||outstanding!==total-paid)))throw new HttpsError('failed-precondition','Expense balance is inconsistent or amount is below the paid balance.');
   if((total===paid)!==(amount===paid))throw new HttpsError('failed-precondition','Amount would change payment status; use a reviewed payment correction.');
   tx.update(ref,{...common,paidAmount:paid/100,outstandingAmount:(amount-paid)/100,updatedAt:stamp,updatedBy:uid});
  }
  tx.create(receipt,{uid,digest,expenseId:ref.id,expenseNo,createdAt:stamp});
  return {id:ref.id,expenseNo,replayed:false};
 });
});
