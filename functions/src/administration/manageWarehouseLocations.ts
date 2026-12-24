import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['super_admin','owner']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const obj=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
const idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const version=(v:any)=>v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1e9?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
const validStatus=(v:unknown)=>v==='active'||v==='inactive';
const standard={store:{id:'store',type:'store',name:'Store Warehouse',eventId:'',location:''},online:{id:'online',type:'online',name:'Online Orders Warehouse',eventId:'',location:''},exhibition:{id:'exhibition',type:'exhibition',name:'Exhibition Warehouse',eventId:'',location:'Shared stock pool for all exhibition events'}};
// Review-only: master metadata only. Never remove historical locations or move stock.
export const manageWarehouseLocations=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Owner or Super Admin access required.');
 const d=request.data,e=d?.expected;
 if(!obj(d)||!['initialize','status'].includes(d.action)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!obj(e)||Object.keys(e).sort().join(',')!=='exists,version'||typeof e.exists!=='boolean'||(e.exists?!version(e.version):e.version!==null))throw new HttpsError('invalid-argument','Review current warehouse master first.');
 const expected={exists:e.exists,version:version(e.version)};
 if(d.action==='initialize'&&Object.keys(d).sort().join(',')!=='action,expected,requestId')throw new HttpsError('invalid-argument','Invalid initialize request.');
 if(d.action==='status'&&(Object.keys(d).sort().join(',')!=='action,expected,id,requestId,status'||!idOk(d.id)||!validStatus(d.status)||['store','online'].includes(d.id)))throw new HttpsError('invalid-argument','Store and online warehouses cannot be deactivated or edited here.');
 const digest=hash({action:d.action,expected,id:d.id??'',status:d.status??''}),ref=db.collection('businessSettings').doc('warehouseLocations'),receipt=db.collection('warehouseMasterRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [profile,snap,prior]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Owner or Super Admin access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Warehouse request already used.');return {saved:true,preservedLegacy:p.preservedLegacy,replayed:true};}
  const data=snap.data();
  if(snap.exists!==expected.exists||JSON.stringify(version(data?.updatedAt))!==JSON.stringify(expected.version))throw new HttpsError('failed-precondition','Warehouse master changed. Refresh and review.');
  if(snap.exists&&!obj(data?.locations))throw new HttpsError('failed-precondition','Existing warehouse locations must be reviewed before update.');
  const locations={...(data?.locations??{})};
  if(Object.keys(locations).length>200||Object.entries(locations).some(([id,v])=>!idOk(id)||!obj(v)))throw new HttpsError('failed-precondition','Warehouse metadata requires review.');
  const preservedLegacy=Object.keys(locations).filter(id=>id.startsWith('exhibition_')).length;
  if(d.action==='initialize'){
   for(const [id,v] of Object.entries(standard)){
    const prev=locations[id];
    if(prev&&((prev.id&&prev.id!==id)||(prev.type&&prev.type!==v.type)||(prev.status!==undefined&&!validStatus(prev.status))))throw new HttpsError('failed-precondition','Existing standard warehouse identity or status is inconsistent.');
    locations[id]={...prev,...v,status:prev?.status??'active',location:typeof prev?.location==='string'&&prev.location?prev.location:v.location};
   }
  }else{
   const current=locations[d.id];if(!current||!validStatus(current.status)||current.id!==d.id)throw new HttpsError('failed-precondition','Warehouse record is missing or inconsistent.');
   if(d.status==='inactive'&&current.status!=='inactive'){
    // The current inventory UI recognizes legacy aliases and unassigned stock.
    // A targeted equality query alone cannot prove those records are not stranded.
    const scans=await Promise.all(['inventoryBatches','posStockBatches'].map(name=>tx.get(db.collection(name).limit(1001))));
    if(scans.some(s=>s.size>1000))throw new HttpsError('resource-exhausted','Warehouse stock review is too large for safe deactivation.');
    const group=(raw:unknown)=>{
      if(typeof raw!=='string'||!raw.trim())return '';
      const s=raw.toLowerCase().replace(/[^a-z]/g,'');
      if(s.includes('exhibition'))return 'exhibition';
      if(s.includes('online')||s.includes('ecommerce')||s.includes('ecom'))return 'online';
      if(s==='store'||s.includes('storewarehouse')||s==='physicalstore')return 'store';
      return '';
    };
    const targetGroup=group(current.type)||group(d.id);
    const unsafe=(row:any)=>{
      const q=row.remainingQty;
      if(typeof q!=='number'||!Number.isFinite(q)||q<0)return true;
      if(q===0)return false;
      if((row.warehouseId!=null&&typeof row.warehouseId!=='string')||(row.warehouseType!=null&&typeof row.warehouseType!=='string'))return true;
      const id=typeof row.warehouseId==='string'?row.warehouseId.trim():'';
      const type=typeof row.warehouseType==='string'?row.warehouseType.trim():'';
      if(id===d.id||type===d.id)return true;
      const metadata=id?locations[id]:undefined;
      const idGroup=group(metadata?.type)||group(id),typeGroup=group(type);
      if((id&&!idGroup)||(type&&!typeGroup)||(!idGroup&&!typeGroup)||idGroup&&typeGroup&&idGroup!==typeGroup)return true;
      const actualGroup=idGroup||typeGroup;
      if(d.id==='exhibition'&&actualGroup==='exhibition')return true;
      // For a legacy warehouse an absent explicit ID cannot distinguish individual locations.
      if(!id&&(!targetGroup||actualGroup===targetGroup))return true;
      return false;
    };
    if(scans.some(s=>s.docs.some(b=>unsafe(b.data()))))throw new HttpsError('failed-precondition','Warehouse has stock or ambiguous stock records. Reconcile before deactivation.');
    // Legacy unassigned stock cannot be proved absent from the shared exhibition pool.
    if(d.id==='exhibition'&&preservedLegacy>0)throw new HttpsError('failed-precondition','Review legacy exhibition location references before deactivating the shared warehouse.');
   }
   locations[d.id]={...current,status:d.status};
  }
  const stamp=FieldValue.serverTimestamp();
  tx.set(ref,{locations,updatedAt:stamp,updatedBy:uid},{merge:true});
  tx.create(receipt,{uid,digest,preservedLegacy,createdAt:stamp});
  return {saved:true,preservedLegacy,replayed:false};
 });
});
