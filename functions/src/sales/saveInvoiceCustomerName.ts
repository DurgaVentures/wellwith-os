import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['super_admin','owner','manager']);
const allowed=(u:any)=>u?.status==='active'&&roles.has(u.role);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const idOk=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=150&&!x.includes('/')&&x!=='.'&&x!=='..'&&!/^__.*__$/.test(x);
const norm=(x:unknown)=>{const v=String(x??'').trim();return /^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v)?.[1]??'';};
const variants=(n:string)=>[n,'91'+n,'+91'+n,'0'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
const generic=(s:unknown)=>typeof s!=='string'||!s.trim()||/^(cash|walk[ -]?in( customer)?)$/i.test(s.trim());
const version=(s:DocumentSnapshot)=>{if(!s.updateTime)throw new HttpsError('failed-precondition','Customer version unavailable.');return hash([s.id,s.updateTime.seconds,s.updateTime.nanoseconds]);};
async function review(db:Firestore,tx:Transaction,saleId:string,invoiceNo:string){
 const sale=await tx.get(db.collection('sales').doc(saleId));const d=sale.data();
 if(!d||d.status!=='completed'||d.invoiceNo!==invoiceNo)throw new HttpsError('failed-precondition','Invoice changed. Refresh and review.');
 const mobile=norm(d.customerMobile),id=String(d.customerId??'').trim();
 if(!mobile||generic(d.customerName)||id&&!idOk(id))throw new HttpsError('failed-precondition','Verify the invoice customer before editing.');
 const ref=db.collection('customers').doc(id||'mobile_'+mobile);
 const [customer,...matches]=await Promise.all([tx.get(ref),...['mobile','mobileNormalized','alternateMobile'].map(field=>tx.get(db.collection('customers').where(field,'in',variants(mobile)).limit(2)))]);
 const c=customer.data();
 if(!c||c.status!=='active'||norm(c.mobile)!==mobile||c.mobileNormalized!==mobile||generic(c.name)||matches.some(q=>q.docs.some(x=>x.id!==customer.id)))throw new HttpsError('failed-precondition','Customer identity is ambiguous or inactive. Review Customer Master.');
 return {customer,c,mobile,version:version(customer)};
}
/** Name-only profile correction through the existing Sales Register editor.
 * No invoice, mobile identity, login, payment, stock or historical record mutation.
 */
export const saveInvoiceCustomerName=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Management access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!idOk(d.saleId)||typeof d.invoiceNo!=='string'||!d.invoiceNo.trim()||d.invoiceNo.length>120)throw new HttpsError('invalid-argument','Select the original invoice.');
 const invoiceNo=d.invoiceNo,saleId=d.saleId;
 if(d.action==='preview'&&Object.keys(d).sort().join(',')==='action,invoiceNo,saleId')return db.runTransaction(async tx=>{
  if(!allowed((await tx.get(actor)).data()))throw new HttpsError('permission-denied','Management access required.');
  const x=await review(db,tx,saleId,invoiceNo);return {customerId:x.customer.id,name:x.c.name,mobile:x.mobile,version:x.version};
 });
 if(d.action!=='save'||Object.keys(d).sort().join(',')!=='action,invoiceNo,name,requestId,saleId,version'||generic(d.name)||typeof d.name!=='string'||d.name.trim().length>200||/[\u0000-\u001f\u007f]/.test(d.name)||typeof d.version!=='string'||!/^[a-f0-9]{64}$/.test(d.version)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Review the customer and enter a valid name.');
 const name=d.name.trim(),digest=hash({saleId,invoiceNo,name,version:d.version}),receipt=db.collection('invoiceCustomerNameRequests').doc(hash([uid,d.requestId.toLowerCase()]));
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Management access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Name correction request already used.');return {saved:true,replayed:true};}
  const x=await review(db,tx,saleId,invoiceNo);
  if(x.version!==d.version)throw new HttpsError('failed-precondition','Customer profile changed. Refresh and review.');
  const stamp=FieldValue.serverTimestamp();
  const before={name:String(x.c.name),mobile:String(x.c.mobile),mobileNormalized:x.mobile},after={...before,name};
  tx.update(x.customer.ref,{name,updatedAt:stamp,updatedBy:uid});
  tx.create(db.collection('customerProfileEditHistory').doc(receipt.id),{customerId:x.customer.id,invoiceNo,saleId,before,after,createdAt:stamp,createdBy:uid});
  tx.create(receipt,{uid,digest,createdAt:stamp,customerId:x.customer.id,saleId});
  return {saved:true,replayed:false};
 });
});
