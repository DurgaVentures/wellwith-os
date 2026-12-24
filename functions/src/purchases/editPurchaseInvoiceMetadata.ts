import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','accounts']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const normalize=(v:string)=>v.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');
function date(v:unknown):v is string{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const parsed=new Date(v+'T00:00:00Z');return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===v;}
type Meta={supplierInvoiceNo:string;invoiceDate:string;dueDate:string;notes:string};
const keys=['supplierInvoiceNo','invoiceDate','dueDate','notes'] as const;
function meta(v:any,strict:boolean):Meta {
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!=='dueDate,invoiceDate,notes,supplierInvoiceNo'||keys.some(k=>typeof v[k]!=='string'))throw new HttpsError('invalid-argument','Invalid invoice metadata.');
 const result={supplierInvoiceNo:v.supplierInvoiceNo,invoiceDate:v.invoiceDate,dueDate:v.dueDate,notes:v.notes};
 if(strict){result.supplierInvoiceNo=result.supplierInvoiceNo.trim();result.notes=result.notes.trim();
 if(!normalize(result.supplierInvoiceNo)||result.supplierInvoiceNo.length>120||!date(result.invoiceDate)||!date(result.dueDate)||result.dueDate<result.invoiceDate||result.notes.length>2000)throw new HttpsError('invalid-argument','Check invoice number, dates and notes.');}
 return result;
}
function equal(a:any,b:Meta){return keys.every(k=>a?.[k]===b[k]);}
// Existing finance-authorized metadata correction with immutable audit.
// Amounts, items, stock, payments and invoice status stay unchanged.
export const editPurchaseInvoiceMetadata=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Finance leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='before,invoiceId,metadata,reason,requestId'||!validId(d.invoiceId)||typeof d.reason!=='string'||d.reason.trim().length<5||d.reason.trim().length>500||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Check invoice edit and correction reason.');
 const before=meta(d.before,false),after=meta(d.metadata,true),reason=d.reason.trim(),id=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex');
 const invoices=db.collection('purchaseInvoices'),ref=invoices.doc(d.invoiceId),audit=db.collection('purchaseInvoiceAudit').doc(id);
 return db.runTransaction(async tx=>{
  const [profile,snap,previous]=await Promise.all([tx.get(profileRef),tx.get(ref),tx.get(audit)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Finance leadership access required.');
  const current=snap.data();if(!current)throw new HttpsError('not-found','Supplier invoice not found.');
  if(previous.exists){const old=previous.data()!;if(old.purchaseInvoiceId!==d.invoiceId||old.action!=='metadata_edit'||old.changedBy!==uid||old.reason!==reason||!equal(old.before,before)||!equal(old.after,after))throw new HttpsError('already-exists','Invoice edit request already used.');return {saved:true,auditId:id,replayed:true};}
  if(String(current.status??'active')!=='active'||!validId(current.supplierId)||!equal(current,before))throw new HttpsError('failed-precondition','Supplier invoice metadata changed. Refresh before editing.');
  const canonicalId='supplier-invoice-'+createHash('sha256').update(current.supplierId+':'+normalize(after.supplierInvoiceNo)).digest('hex');
  // Read the deterministic key used by every new invoice writer, preventing a concurrent
  // creation under this reference from committing alongside this audited metadata edit.
  const [duplicates,target]=await Promise.all([tx.get(invoices.where('supplierId','==',current.supplierId).limit(1001)),tx.get(invoices.doc(canonicalId))]);
  if(duplicates.size>1000)throw new HttpsError('failed-precondition','Supplier history exceeds the bounded duplicate review. Contact Accounts before editing this invoice.');
  if(target.exists&&target.id!==d.invoiceId)throw new HttpsError('already-exists','This canonical supplier invoice reference belongs to another record.');
  if(duplicates.docs.some(x=>x.id!==d.invoiceId&&normalize(String(x.data().supplierInvoiceNo??''))===normalize(after.supplierInvoiceNo)))throw new HttpsError('already-exists','Duplicate supplier invoice number.');
  const stamp=FieldValue.serverTimestamp();
  tx.update(ref,{...after,lastEditAuditId:id,lastEditReason:reason,lastEditedAt:stamp,lastEditedBy:uid,updatedAt:stamp,updatedBy:uid});
  tx.create(audit,{purchaseInvoiceId:d.invoiceId,purchaseNo:String(current.purchaseNo??d.invoiceId),action:'metadata_edit',before,after,reason,changedBy:uid,changedAt:stamp});
  return {saved:true,auditId:id,replayed:false};
 });
 });
