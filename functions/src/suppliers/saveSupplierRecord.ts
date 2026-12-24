import { randomUUID, createHash } from 'node:crypto';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { resolveActiveRole } from '../auth/roleClaims.js';

const supplierRoles = new Set(['accounts','inventory_manager','manager','owner','super_admin']);
const supplierTypes = new Set(['manufacturer','distributor','wholesaler','service']);
const fields = ['name','contactPerson','mobile','whatsappNumber','email','gstin','type','address','city','state','stateCode','pincode','paymentTermsDays','openingBalance','openingBalanceDate','notes'] as const;
type Field = typeof fields[number];
function invalid(message:string):never { throw new HttpsError('invalid-argument',message); }
function str(value:unknown,max:number,label:string) {
  if (typeof value !== 'string' || value.length > max) invalid('Invalid '+label+'.');
  return value.trim();
}
function normalizedMobile(value:string) {
  let n=value.replace(/\D/g,'');
  if(n.startsWith('91')&&n.length===12)n=n.slice(2);
  if(n.startsWith('0')&&n.length===11)n=n.slice(1);
  return n;
}
function validDate(value:string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
}
export function validateSupplierForm(value:unknown) {
  if (!value || typeof value!=='object' || Array.isArray(value)) invalid('Invalid supplier form.');
  const v=value as Record<Field,unknown>;
  if (Object.keys(v).length !== fields.length || fields.some(k=>!Object.hasOwn(v,k))) invalid('Unexpected supplier fields.');
  const name=str(v.name,240,'supplier name'); if(!name) invalid('Enter supplier name.');
  const mobile=str(v.mobile,32,'mobile');
  const mobileNormalized=normalizedMobile(mobile);
  if(!/^\d{10}$/.test(mobileNormalized)) invalid('Enter a valid 10-digit Indian mobile number.');
  const rawWhatsapp=str(v.whatsappNumber,32,'WhatsApp number');
  const whatsappNumber=rawWhatsapp?normalizedMobile(rawWhatsapp):'';
  if(rawWhatsapp&&!/^\d{10}$/.test(whatsappNumber)) invalid('Enter a valid WhatsApp number.');
  const email=str(v.email,320,'email');
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Enter a valid email address.');
  const gstin=str(v.gstin,15,'GSTIN').toUpperCase();
  const stateCode=str(v.stateCode,2,'state code');
  if(stateCode&&!/^\d{2}$/.test(stateCode)) invalid('Enter a two-digit state code.');
  if(gstin&&(!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin) || (stateCode&&gstin.slice(0,2)!==stateCode))) invalid('Invalid GSTIN or mismatched state code.');
  const type=str(v.type,24,'supplier type'); if(!supplierTypes.has(type)) invalid('Invalid supplier type.');
  if(typeof v.paymentTermsDays!=='number'||!Number.isSafeInteger(v.paymentTermsDays)||v.paymentTermsDays<0) invalid('Invalid payment terms.');
  if(typeof v.openingBalance!=='number'||!Number.isFinite(v.openingBalance)) invalid('Invalid opening balance.');
  const paise=Math.round(v.openingBalance*100); if(!Number.isSafeInteger(paise)) invalid('Invalid opening balance.');
  const openingBalance=paise/100;
  const openingBalanceDate=str(v.openingBalanceDate,10,'opening balance date');
  if(openingBalance!==0&&!validDate(openingBalanceDate)) invalid('Select a valid opening balance date.');
  return {name,contactPerson:str(v.contactPerson,240,'contact person'),mobile,mobileNormalized,whatsappNumber,email,gstin,type,
    address:str(v.address,1200,'address'),city:str(v.city,160,'city'),state:str(v.state,160,'state'),stateCode,pincode:str(v.pincode,20,'PIN code'),
    paymentTermsDays:v.paymentTermsDays,openingBalance,openingBalanceDate:openingBalance!==0?openingBalanceDate:'',notes:str(v.notes,4000,'notes')};
}
function lockKey(field:string,value:string) {return field+'_'+createHash('sha256').update(value).digest('hex');}
function snapshotSupplier(v:Record<string,unknown>){
  const fallback:Partial<Record<Field,unknown>>={type:'distributor',paymentTermsDays:30,openingBalance:0};
  return Object.fromEntries(fields.map(k=>[k,k==='paymentTermsDays'||k==='openingBalance'?Number(v[k]??fallback[k]??0):String(v[k]??fallback[k]??'')]));
}
function reviewedSupplier(v:unknown){
  if(!v||typeof v!=='object'||Array.isArray(v))invalid('Review the current supplier profile first.');
  const o=v as Record<Field,unknown>;
  if(Object.keys(o).length!==fields.length||fields.some(k=>!Object.hasOwn(o,k)||(k==='paymentTermsDays'||k==='openingBalance'?typeof o[k]!=='number'||!Number.isFinite(o[k] as number):typeof o[k]!=='string'||(o[k] as string).length>10000)))invalid('Invalid reviewed supplier profile.');
  return Object.fromEntries(fields.map(k=>[k,o[k]]));
}
export const saveSupplierRecord = onCall({region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
  const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS first.');
  const data=request.data as {supplierId?:unknown;form?:unknown;before?:unknown;requestId?:unknown};
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='before,form,requestId,supplierId'||typeof data.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(data.requestId))invalid('Invalid supplier request.');
  const supplierId=data.supplierId;
  if(typeof supplierId!=='string'||(supplierId!==''&&!/^[A-Za-z0-9_-]{1,160}$/.test(supplierId)))invalid('Invalid supplier identity.');
  const form=validateSupplierForm(data.form),db=getFirestore(),collection=db.collection('suppliers');
  const ref=supplierId?collection.doc(supplierId as string):collection.doc();
  const before=supplierId?reviewedSupplier(data.before):null;
  if(!supplierId&&data.before!==null)invalid('New supplier must not include old profile fields.');
  const receipt=db.collection('supplierMasterWriteReceipts').doc(createHash('sha256').update(uid+':'+String(data.requestId).toLowerCase()).digest('hex'));
  const digest=createHash('sha256').update(JSON.stringify({supplierId,before,form})).digest('hex');
  const identities : Array<{field:'mobileNormalized'|'gstin';value:string}>=[{field:'mobileNormalized',value:form.mobileNormalized}];
  if(form.gstin)identities.push({field:'gstin',value:form.gstin});
  const locks=identities.map(i=>db.collection('supplierIdentityLocks').doc(lockKey(i.field,i.value)));
  return db.runTransaction(async tx=>{
    const profile=await tx.get(db.doc('users/'+uid));
    const role=resolveActiveRole(profile.data());
    if(!role||!supplierRoles.has(role))throw new HttpsError('permission-denied','Active inventory or accounts leadership required.');
    const [target,priorReceipt]=await Promise.all([tx.get(ref),tx.get(receipt)]);
    if(priorReceipt.exists){const p=priorReceipt.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Supplier save request already used with different details.');return {supplierId:p.supplierId,created:p.created,replayed:true};}
    if(supplierId&&!target.exists)throw new HttpsError('not-found','Supplier was not found.');
    if(!supplierId&&target.exists)throw new HttpsError('already-exists','Supplier already exists.');
    const current=target.data();
    if(supplierId&&JSON.stringify(snapshotSupplier(current!))!==JSON.stringify(before))throw new HttpsError('failed-precondition','Supplier profile changed. Refresh and review before saving.');
    const identityChanged=!supplierId||normalizedMobile(String(current?.mobileNormalized??current?.mobile??''))!==form.mobileNormalized||String(current?.gstin??'').trim().toUpperCase()!==form.gstin;
    if(identityChanged){
      // A bounded review catches legacy suppliers missing normalized index fields.
      // Avoid unbounded directory reads; metadata-only edits skip this extra scan.
      const directory=await tx.get(collection.limit(501));
      if(directory.size>500)throw new HttpsError('resource-exhausted','Supplier identity directory requires reviewed normalization before this change.');
      if(directory.docs.some(d=>d.id!==ref.id&&([d.get('mobile'),d.get('mobileNormalized')].some(v=>normalizedMobile(String(v??''))===form.mobileNormalized)||(form.gstin&&String(d.get('gstin')??'').trim().toUpperCase()===form.gstin))))throw new HttpsError('already-exists','Mobile or GSTIN already exists in the supplier directory.');
    }
    const prior=await Promise.all(identities.map(i=>tx.get(collection.where(i.field,'==',i.value).limit(2))));
    if(prior.some(q=>q.docs.some(d=>d.id!==ref.id)))throw new HttpsError('already-exists','Mobile or GSTIN is already registered to another supplier.');
    const lockDocs=await Promise.all(locks.map(lock=>tx.get(lock)));
    for(let i=0;i<lockDocs.length;i++){
      const owner=lockDocs[i].get('supplierId');
      if(typeof owner==='string'&&owner!==ref.id){
        if(!/^[A-Za-z0-9_-]{1,160}$/.test(owner))throw new HttpsError('failed-precondition','Supplier identity requires reconciliation.');
        const other=await tx.get(collection.doc(owner));
        if(other.exists&&other.get(identities[i].field)===identities[i].value)throw new HttpsError('already-exists','Supplier identity is already registered.');
      }
    }
    const audit={updatedAt:FieldValue.serverTimestamp(),updatedBy:uid};
    if(supplierId)tx.update(ref,{...form,...audit});
    else tx.create(ref,{...form,...audit,supplierCode:'SUP-'+Date.now().toString(36).toUpperCase()+'-'+randomUUID().slice(0,4).toUpperCase(),status:'active',createdAt:FieldValue.serverTimestamp(),createdBy:uid});
    for(let i=0;i<locks.length;i++)tx.set(locks[i],{supplierId:ref.id,field:identities[i].field,updatedAt:FieldValue.serverTimestamp()});
    tx.create(receipt,{uid,digest,supplierId:ref.id,created:!supplierId,createdAt:FieldValue.serverTimestamp()});
    return {supplierId:ref.id,created:!supplierId,replayed:false};
  });
});
