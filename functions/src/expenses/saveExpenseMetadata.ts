import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['super_admin','owner','manager','accounts']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const obj=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const validDate=(s:unknown)=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;};
const version=(v:any)=>v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1e9?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
function paise(v:unknown){if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;const n=Math.round(v*100);return Number.isSafeInteger(n)&&n<=1e12&&Math.abs(n-v*100)<1e-5?n:null;}
const units=new Set(['store','online','exhibition','administration','general']);
const strings:Record<string,number>={categoryId:150,subcategory:150,exhibitionId:150,description:180,supplierInvoiceNo:80,paymentReference:100};
const pendingReview=new Set(['pending_review','awaiting_document','legacy_unreviewed']);
// Existing metadata edit only. No writes to amounts, GST, payment status, review decisions or ledger.
export const saveExpenseMetadata=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Finance leadership access required.');
 const d=request.data,form=d?.form;
 if(!obj(d)||Object.keys(d).sort().join(',')!=='expectedVersion,expenseId,form,requestId'||!idOk(d.expenseId)||!version(d.expectedVersion)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!obj(form)||Object.keys(form).sort().join(',')!==[...Object.keys(strings),'date','unit','amount'].sort().join(',')||!validDate(form.date)||!units.has(form.unit))throw new HttpsError('invalid-argument','Invalid expense metadata form.');
 const expected=version(d.expectedVersion),amount=paise(form.amount);
 if(amount===null||amount<=0)throw new HttpsError('invalid-argument','Review the unchanged expense total.');
 const values=Object.fromEntries(Object.entries(strings).map(([k,n])=>{if(typeof form[k]!=='string'||form[k].trim().length>n)throw new HttpsError('invalid-argument','Invalid '+k+'.');return [k,form[k].trim()];}));
 if(!values.description||!idOk(values.categoryId)||(form.unit==='exhibition'&&values.exhibitionId!=='__pos_active_exhibition__'&&!idOk(values.exhibitionId))||(form.unit!=='exhibition'&&values.exhibitionId!==''))throw new HttpsError('invalid-argument','Select valid expense category and exhibition.');
 const ref=db.collection('expenses').doc(d.expenseId),receipt=db.collection('expenseMetadataEditRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
 const digest=hash({expenseId:d.expenseId,expected,form:{...values,date:form.date,unit:form.unit,amount}});
 return db.runTransaction(async tx=>{
  const [profile,snap,prior]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Finance leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Expense metadata request already used.');return {id:p.expenseId,expenseNo:p.expenseNo,saved:true,replayed:true};}
  const record=snap.data();if(!record)throw new HttpsError('not-found','Expense not found.');
  if(record.cashierShiftId||record.recordedFrom==='cashier_shift')throw new HttpsError('failed-precondition','Counter payouts are immutable. Add supporting proof in the counter expense detail.');
  if(JSON.stringify(version(record.updatedAt??record.createdAt))!==JSON.stringify(expected)||paise(record.totalAmount)!==amount)throw new HttpsError('failed-precondition','Expense changed or amount is different. Refresh and review before editing.');
  const oldProof={supplierInvoiceNo:String(record.supplierInvoiceNo??'').trim(),paymentReference:String(record.paymentReference??'').trim()};
  const proofChanged=oldProof.supplierInvoiceNo!==values.supplierInvoiceNo||oldProof.paymentReference!==values.paymentReference;
  if(proofChanged&&!pendingReview.has(record.reviewStatus??'legacy_unreviewed'))throw new HttpsError('failed-precondition','Reviewed supporting proof needs a separate correction review.');
  const cat=(await tx.get(db.collection('expenseCategories').doc(values.categoryId))).data();
  if(!cat||cat.businessUnit!==form.unit||typeof cat.category!=='string'||!cat.category.trim()||!Array.isArray(cat.subcategories)||(values.subcategory&&!cat.subcategories.includes(values.subcategory)))throw new HttpsError('failed-precondition','Category or subcategory does not match the selected activity.');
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
  const metadata={expenseDate:form.date,businessUnit:form.unit,exhibitionId:values.exhibitionId,exhibitionName,category:cat.category,categoryId:values.categoryId,subcategory:values.subcategory,allocationType:form.unit==='general'?'shared':'direct',description:values.description,supplierInvoiceNo:values.supplierInvoiceNo,paymentReference:values.paymentReference};
  const expenseNo=String(record.expenseNo??ref.id),stamp=FieldValue.serverTimestamp(),changedFields=Object.keys(metadata).filter(key=>record[key]!==metadata[key as keyof typeof metadata]);
  tx.update(ref,{...metadata,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,expenseId:ref.id,expenseNo,expectedVersion:expected,changedFields,createdAt:stamp});
  return {id:ref.id,expenseNo,saved:true,replayed:false};
 });
});
