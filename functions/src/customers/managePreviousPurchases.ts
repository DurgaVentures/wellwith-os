import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {summarizeLastActualPrices} from './lastActualSellingPrices.js';

type Row={sourceId:string;invoiceNo:string;date:string;mobile:string;name:string;productCode:string;productName:string;quantity:number;paidQuantity:number;paidAmountPaise:number;segment:'retail'|'b2b';sourceChannel:'store'|'online'|'b2b'|'exhibition';sourceUnit:string;fullyPaid:boolean;matchedSku:string;matchedUnit:string;historyOnly:boolean;kind:'purchase'|'free'|'credit_note'};
const owners=new Set(['owner','super_admin']),readers=new Set(['owner','super_admin','manager','accounts','marketing']);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const normalize=(v:unknown)=>String(v??'').trim().toLowerCase();
const mobile=(v:unknown)=>{let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return m;};
const keyOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const str=(v:unknown,max:number)=>typeof v==='string'&&v.length<=max&&!/[\x00-\x1f]/.test(v);
const qty=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1000000&&Math.abs(v*1e6-Math.round(v*1e6))<0.00001;
const dateOk=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v&&v<='2026-12-25';
const rowKeys='date,fullyPaid,invoiceNo,kind,mobile,name,paidAmountPaise,paidQuantity,productCode,productName,quantity,segment,sourceChannel,sourceId,sourceUnit';
const extraKeys=new Set(['matchedSku','matchedUnit','historyOnly']);
function parseRows(v:any):Row[]{
 if(!Array.isArray(v)||v.length<1||v.length>100)throw new HttpsError('invalid-argument','A chunk must contain 1 to 100 rows.');
 const out=v.map(r=>{
  if(!r||typeof r!=='object'||Object.keys(r).filter(k=>!extraKeys.has(k)).sort().join(',')!==rowKeys||!str(r.sourceId,200)||!r.sourceId.trim()||!str(r.invoiceNo,100)||!r.invoiceNo.trim()||!dateOk(r.date)||typeof r.mobile!=='string'||! /^[6-9]\d{9}$/.test(r.mobile)||!str(r.name,200)||!r.name.trim()||!str(r.sourceUnit,30)||(r.matchedSku!==undefined&&!str(r.matchedSku,100))||(r.matchedUnit!==undefined&&!str(r.matchedUnit,50))||(r.historyOnly!==undefined&&typeof r.historyOnly!=='boolean')||(r.historyOnly===true&&(!!r.matchedSku?.trim()||!!r.matchedUnit?.trim()))||!str(r.productCode,100)||!str(r.productName,300)||(!r.productCode.trim()&&!r.productName.trim())||!qty(r.quantity)||!qty(r.paidQuantity)||r.paidQuantity>r.quantity||!Number.isSafeInteger(r.paidAmountPaise)||Math.abs(r.paidAmountPaise)>100000000000||!['purchase','free','credit_note'].includes(r.kind)||!['retail','b2b'].includes(r.segment)||!['store','online','b2b','exhibition'].includes(r.sourceChannel)||typeof r.fullyPaid!=='boolean'||(r.segment==='b2b')!==(r.sourceChannel==='b2b')|| (r.kind==='purchase'&&(r.paidQuantity<=0||r.paidAmountPaise<=0))||(r.kind==='free'&&(r.paidQuantity!==0||r.paidAmountPaise!==0))||(r.kind==='credit_note'&&r.paidAmountPaise>0))throw new HttpsError('invalid-argument','Invalid normalized historical row. Only invoices through 25 December 2026 are allowed.');
  return {sourceId:r.sourceId.trim(),invoiceNo:r.invoiceNo.trim(),date:r.date,mobile:r.mobile,name:r.name.trim(),productCode:r.productCode.trim(),productName:r.productName.trim(),quantity:r.quantity,paidQuantity:r.paidQuantity,paidAmountPaise:r.paidAmountPaise,segment:r.segment,sourceChannel:r.sourceChannel,sourceUnit:r.sourceUnit.trim(),fullyPaid:r.fullyPaid,matchedSku:String(r.matchedSku??'').trim(),matchedUnit:String(r.matchedUnit??'').trim(),historyOnly:r.historyOnly===true,kind:r.kind} as Row;
 });
 if(new Set(out.map(r=>r.sourceId)).size!==out.length)throw new HttpsError('invalid-argument','Duplicate source IDs in this chunk.');
 return out;
}
const actualPriceReaders=new Set(['owner','super_admin','manager','accounts']);
function allowed(p:any,write:boolean,actualPrices=false){return p?.status==='active'&&(write?owners:actualPrices?actualPriceReaders:readers).has(p.role);}
export const managePreviousPurchases=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',timeoutSeconds:120},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data,db=getFirestore(),actor=db.doc('users/'+uid),history=db.collection('previousPurchases'),customers=db.collection('customers');
 if(!d||typeof d!=='object'||!['preview','commit','history','last_prices'].includes(d.action))throw new HttpsError('invalid-argument','Invalid historical purchase action.');
 const write=!['history','last_prices'].includes(d.action);if(!allowed((await actor.get()).data(),write,d.action==='last_prices'))throw new HttpsError('permission-denied','Your role cannot access this operation.');
 if(!write){
  if(Object.keys(d).sort().join(',')!=='action,customerId'||!keyOk(d.customerId))throw new HttpsError('invalid-argument','Select a customer.');
  return db.runTransaction(async tx=>{
   if(!allowed((await tx.get(actor)).data(),false,d.action==='last_prices'))throw new HttpsError('permission-denied','Your role cannot access this operation.');
   const c=await tx.get(customers.doc(d.customerId));if(!c.exists)throw new HttpsError('not-found','Customer not found.');
   if(d.action==='last_prices'){
    // Read the exact customer binding only. Fail explicitly rather than
    // presenting a partial unordered history as the latest price.
    const [sales,historical]=await Promise.all([
     tx.get(db.collection('sales').where('customerId','==',d.customerId).limit(501)),
     tx.get(history.where('customerId','==',d.customerId).limit(1001))
    ]);
    if(sales.size>500||historical.size>1000)throw new HttpsError('resource-exhausted','Full linked history exceeds this view. Latest prices cannot be verified; Accounts review required.');
    const saleIds=sales.docs.map(s=>s.id),returned=new Map<string,{productIds:Set<string>;unknown:boolean;stockQty:Map<string,number>;proven:boolean}>();
    let returnRecords=0;
    // Return quantities are stock units, not necessarily selling units. Only
    // mark full/partial when a unique explicit stockQuantity and deduplicated
    // canonical return/credit/progress references agree.
    for(let i=0;i<saleIds.length;i+=30){
     const ids=saleIds.slice(i,i+30);
     const snapshots=await Promise.all(['salesReturns','customerCreditNotes','salesReturnProgress'].map(table=>tx.get(db.collection(table).where('saleId','in',ids).limit(1001))));
     returnRecords+=snapshots.reduce((n,s)=>n+s.size,0);
     if(returnRecords>1000)throw new HttpsError('resource-exhausted','Return history exceeds this view; latest prices cannot be verified.');
     const returns=snapshots[0].docs,credits=snapshots[1].docs,progress=snapshots[2].docs;
     for(const r of [...returns,...credits,...progress]){
      const saleId=r.get('saleId'),productId=r.get('productId');
      if(typeof saleId!=='string')continue;
      const e=returned.get(saleId)??{productIds:new Set<string>(),unknown:false,stockQty:new Map<string,number>(),proven:true};
      if(typeof productId==='string'&&productId)e.productIds.add(productId);else e.unknown=true;
      returned.set(saleId,e);
     }
     for(const r of returns){
      const e=returned.get(r.get('saleId'))!,prod=r.get('productId'),quantity=r.get('quantity'),creditId=r.get('creditNoteId'),movementId=r.get('sourceMovementId');
      const credit=credits.find(c=>c.id===creditId&&c.get('saleId')===r.get('saleId')&&c.get('productId')===prod&&c.get('quantity')===quantity&&c.get('sourceMovementId')===movementId&&c.get('saleReturnId')===r.id);
      const p=progress.find(p=>p.id===movementId&&p.get('saleId')===r.get('saleId')&&p.get('productId')===prod);
      if(typeof prod!=='string'||!prod||typeof quantity!=='number'||!Number.isFinite(quantity)||quantity<=0||!credit||!p)e.proven=false;
      else e.stockQty.set(prod,(e.stockQty.get(prod)??0)+quantity);
     }
     // Orphan notes/progress or incomplete cumulative movement quantities do not
     // authorize us to infer retained units.
     for(const c of credits)if(!returns.some(r=>r.id===c.get('saleReturnId')&&r.get('creditNoteId')===c.id))returned.get(c.get('saleId'))!.proven=false;
     for(const p of progress){
      const matched=returns.filter(r=>r.get('saleId')===p.get('saleId')&&r.get('productId')===p.get('productId')&&r.get('sourceMovementId')===p.id);
      const actual=matched.reduce((n,r)=>n+Number(r.get('quantity')??0),0),recorded=p.get('returnedQty'),sourceQty=p.get('sourceQuantity');
      if(!matched.length||!Number.isFinite(actual)||actual<=0||typeof recorded!=='number'||!Number.isFinite(recorded)||typeof sourceQty!=='number'||!Number.isFinite(sourceQty)||sourceQty<=0||recorded>sourceQty||Math.abs(actual-recorded)>0.00000001)returned.get(p.get('saleId'))!.proven=false;
     }
    }
    const entries=(s:any)=>s.docs.map((d:any)=>({id:d.id,data:d.data()}));
    return summarizeLastActualPrices(d.customerId,entries(sales),entries(historical),returned);
   }
   const snap=await tx.get(history.where('customerId','==',d.customerId).limit(1001));
   if(snap.size>1000)throw new HttpsError('resource-exhausted','History is too large for this view.');
   const rows=snap.docs.map(s=>{const v=s.data();return {id:s.id,invoiceNo:v.invoiceNo,date:v.date,productId:v.productId,productName:v.productName,quantity:v.quantity,paidQuantity:v.paidQuantity,paidAmountPaise:v.paidAmountPaise,unitPricePaise:v.unitPricePaise,segment:v.segment,sourceChannel:v.sourceChannel,sourceUnit:v.sourceUnit,matchedUnit:v.matchedUnit,priceEligible:v.priceEligible,historyOnly:v.historyOnly,fullyPaid:v.fullyPaid,kind:v.kind};}).sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(b.invoiceNo).localeCompare(String(a.invoiceNo)));
   return {rows};
  });
 }
 if(Object.keys(d).sort().join(',')!==(d.action==='preview'?'action,rows':'action,digest,rows')||(d.action==='commit'&&(typeof d.digest!=='string'||!/^[a-f0-9]{64}$/.test(d.digest))))throw new HttpsError('invalid-argument','Invalid historical import request.');
 const rows=parseRows(d.rows);
 return db.runTransaction(async tx=>{
  if(!allowed((await tx.get(actor)).data(),true))throw new HttpsError('permission-denied','Owner or Super Admin only.');
  const [directory,products]=await Promise.all([tx.get(customers.select('mobile','mobileNormalized','name','status','type').limit(5001)),tx.get(db.collection('products').select('sku','barcode','name','status','unit','piecesPerPack').limit(5001))]);
  if(directory.size>5000||products.size>5000)throw new HttpsError('resource-exhausted','Directory exceeds the reviewed import limit.');
  const targets=new Map<string,{id:string;create:boolean;name:string;segment:Row['segment'];date:string;sourceChannel:Row['sourceChannel']}>();
  const plans:{row:Row;customerId:string;productId:string;productName:string;unitPricePaise:number|null;priceEligible:boolean;matchedUnit:string;rowDigest:string;id:string}[]=[];
  const issues:{sourceId:string;reason:string}[]=[];
  for(const r of rows){
   const matches=directory.docs.filter(s=>[s.get('mobile'),s.get('mobileNormalized')].some(v=>mobile(v)===r.mobile));
   if(matches.length>1||matches.some(s=>String(s.get('status')??'active')!=='active'||mobile(s.get('mobile'))!==r.mobile||mobile(s.get('mobileNormalized')??s.get('mobile'))!==r.mobile)){issues.push({sourceId:r.sourceId,reason:'Customer identity is ambiguous or inactive.'});continue;}
   const canonical='mobile_'+r.mobile;
   if(directory.docs.some(s=>s.id===canonical&&!matches.some(m=>m.id===s.id))){issues.push({sourceId:r.sourceId,reason:'Canonical customer ID conflicts.'});continue;}
   const old=targets.get(r.mobile),customerId=matches[0]?.id??canonical;
   if(old&&!matches.length&&(normalize(old.name)!==normalize(r.name)||old.segment!==r.segment)){issues.push({sourceId:r.sourceId,reason:'New customer has inconsistent name or segment.'});continue;}
   if(!old||r.date<old.date)targets.set(r.mobile,{id:customerId,create:!matches.length,name:r.name,segment:r.segment,date:r.date,sourceChannel:r.sourceChannel});
   else if(!matches.length&&r.date===old.date&&r.sourceChannel!==old.sourceChannel){issues.push({sourceId:r.sourceId,reason:'New customer has same-day conflicting acquisition channels. Review separately.'});continue;}
   const code=normalize(r.productCode),name=normalize(r.productName);
   const byCode=code?products.docs.filter(s=>[s.get('sku'),s.get('barcode')].some(v=>normalize(v)===code)):[];
   const byName=name?products.docs.filter(s=>normalize(s.get('name'))===name):[];
   const candidates=r.matchedSku?products.docs.filter(s=>String(s.get('sku')??'').trim()===r.matchedSku):byCode.length?byCode:byName;
   if(!r.historyOnly&&(candidates.length!==1||(r.matchedSku?[...byCode,...byName].some(s=>s.id!==candidates[0]?.id):byCode.length&&byName.length&&byName.some(s=>s.id!==byCode[0].id)))){issues.push({sourceId:r.sourceId,reason:'Product code/name is missing or ambiguous. Supply an explicitly reviewed SKU or mark history-only.'});continue;}
   const product=r.historyOnly?null:candidates[0],id=hash(['vyapar',r.sourceId]),rowDigest=hash(r),unitPricePaise=r.kind==='purchase'?Math.round(r.paidAmountPaise/r.paidQuantity):null;
   if(unitPricePaise!==null&&(!Number.isSafeInteger(unitPricePaise)||unitPricePaise<=0||unitPricePaise>100000000000)){issues.push({sourceId:r.sourceId,reason:'Billed unit price outside supported bounds.'});continue;}
   const targetUnit=String(product?.get('unit')??'').trim(),sourceUnit=normalize(r.sourceUnit);
   if(r.matchedUnit&&(!product||!r.matchedSku||!sourceUnit||r.matchedUnit!==targetUnit)){issues.push({sourceId:r.sourceId,reason:'Reviewed unit requires exact target SKU, nonempty source unit and exact current product unit.'});continue;}
   // Pack/piece differences never become price recommendations through an assumed conversion.
   const packSafe=!product||Number(product.get('piecesPerPack')??0)<=1||['pack','packs','pkt','packet','packets'].includes(sourceUnit);
   const matchedUnit=r.matchedUnit||(sourceUnit&&sourceUnit===normalize(targetUnit)?targetUnit:'');
   const priceEligible=!!product&&product.get('status')==='active'&&r.kind==='purchase'&&r.fullyPaid&&!!matchedUnit&&packSafe;
   plans.push({row:r,customerId,productId:product?.id??'',productName:String(product?.get('name')??r.productName),unitPricePaise,priceEligible,matchedUnit,rowDigest,id});
  }
  const prior=plans.length?await tx.getAll(...plans.map(p=>history.doc(p.id))):[];
  for(let i=0;i<plans.length;i++){const p=plans[i],v=prior[i].data();if(v&&(v.rowDigest!==p.rowDigest||v.customerId!==p.customerId||v.productId!==p.productId))issues.push({sourceId:p.row.sourceId,reason:'Previously imported source row conflicts. No overwrite.'});}
  const digest=hash(plans.map(p=>[p.id,p.rowDigest,p.customerId,p.productId,p.unitPricePaise,p.priceEligible,p.matchedUnit]));
  const ready=issues.length===0&&plans.length===rows.length;
  const preview={ready,digest:ready?digest:null,issues,rows:plans.length,newCustomers:[...targets.values()].filter(t=>t.create).length,alreadyImported:prior.filter(p=>p.exists).length,historyOnly:plans.filter(p=>p.row.historyOnly).length,priceEligible:plans.filter(p=>p.priceEligible).length,matches:plans.map(p=>({sourceId:p.row.sourceId,sourceProductCode:p.row.productCode,productName:p.productName,unitPricePaise:p.unitPricePaise,fullyPaid:p.row.fullyPaid,sourceChannel:p.row.sourceChannel,sourceUnit:p.row.sourceUnit,matchedUnit:p.matchedUnit,historyOnly:p.row.historyOnly,priceEligible:p.priceEligible}))};
  if(d.action==='preview')return preview;
  if(!ready||d.digest!==digest)throw new HttpsError('failed-precondition','Preview no longer matches the reviewed import. No changes made in this chunk.');
  const stamp=FieldValue.serverTimestamp(),created=new Set<string>();
  for(const p of plans){
   const target=targets.get(p.row.mobile)!;
   if(target.create&&!created.has(target.id)){
    tx.create(customers.doc(target.id),{name:target.name,mobile:p.row.mobile,mobileNormalized:p.row.mobile,type:target.segment==='b2b'?'b2b':target.sourceChannel==='online'?'online':'retail',email:'',gstin:'',billingAddress:'',shippingAddress:'',city:'',state:'',stateCode:'',pincode:'',notes:'',status:'active',acquisitionChannel:target.sourceChannel,acquisitionSource:'vyapar_previous_purchases',lastPurchaseChannel:'',totalOrders:0,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
    created.add(target.id);
   }
  }
  let imported=0;
  for(let i=0;i<plans.length;i++){const p=plans[i];if(prior[i].exists)continue;tx.create(history.doc(p.id),{source:'vyapar',sourceId:p.row.sourceId,rowDigest:p.rowDigest,invoiceNo:p.row.invoiceNo,date:p.row.date,customerId:p.customerId,productId:p.productId,productName:p.productName,sourceProductCode:p.row.productCode,sourceProductName:p.row.productName,sourceCustomerName:p.row.name,quantity:p.row.quantity,paidQuantity:p.row.paidQuantity,paidAmountPaise:p.row.paidAmountPaise,unitPricePaise:p.unitPricePaise,segment:p.row.segment,sourceChannel:p.row.sourceChannel,sourceUnit:p.row.sourceUnit,matchedUnit:p.matchedUnit,matchedSku:p.row.matchedSku,historyOnly:p.row.historyOnly,priceEligible:p.priceEligible,fullyPaid:p.row.fullyPaid,kind:p.row.kind,createdAt:stamp,createdBy:uid});imported++;}
  if(imported||created.size)tx.create(db.collection('previousPurchaseImportAudit').doc(hash([uid,digest])),{source:'vyapar',digest,imported,newCustomers:created.size,sourceRowIds:plans.map(p=>p.id),createdAt:stamp,createdBy:uid});
  return {committed:true,imported,replayed:rows.length-imported,newCustomers:created.size};
 });
});
