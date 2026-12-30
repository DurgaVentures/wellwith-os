import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {LEGACY_GREETING,LEGACY_GREETING_PIN,greetingDigest,greetingHash,greetingPin,greetingVersion,parseGreeting,type GreetingDefinition,type GreetingPin} from './greetingModel.js';
type Row=Record<string,any>;
type Scope={accountId:string;phoneNumberId:string};
const phone=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),ROOT='whatsappGreetingHeads',RECEIPTS='whatsappGreetingReceipts';
const exact=(x:any,keys:string[])=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const validScope=(s:Scope)=>s.accountId===WHATSAPP_BUSINESS_ACCOUNT_ID&&/^[1-9]\d{0,31}$/.test(s.phoneNumberId);
const sameScope=(a:any,b:Scope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const key=(s:Scope)=>greetingHash(JSON.stringify(['welcome-config-v1',s.accountId,s.phoneNumberId]));
export const greetingHeadPath=(s:Scope)=>ROOT+'/'+key(s);
const versionPath=(s:Scope,v:number)=>greetingHeadPath(s)+'/versions/'+v;
const owner=(r:Row|undefined,role:string)=>r?.status==='active'&&r.role===role&&['owner','super_admin'].includes(role);
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const deny=():never=>{throw new HttpsError('permission-denied','Verified Owner or Super Admin required.');};
const invalid=():never=>{throw new HttpsError('invalid-argument','Check the welcome text, buttons and current draft revision.');};
function headValid(h:Row|undefined,scope:Scope){
 if(!h)return true;
 const draft=parseGreeting(h.draft),pin=greetingPin(h.published);
 return h.schema===1&&sameScope(h.scope,scope)&&greetingVersion(h.revision)&&h.revision>0&&!!draft&&h.draftDigest===greetingDigest(draft)&&!!pin&&(pin.version!==0||pin.digest===LEGACY_GREETING_PIN.digest);
}
function validVersion(row:Row|undefined,scope:Scope,pin:GreetingPin){
 const d=parseGreeting(row?.definition);
 return !!row&&row.schema===1&&sameScope(row.scope,scope)&&row.version===pin.version&&!!d&&greetingDigest(d)===pin.digest&&row.digest===pin.digest&&row.effectiveAt instanceof Timestamp&&row.effectiveAt.toMillis()>0?d:null;
}
/** Resolve only a server-pinned immutable revision. Old events without a
 * version pin preserve the exact original default. Malformed evidence holds. */
export async function readPinnedGreeting(db:Firestore,tx:Transaction,scope:Scope,raw:unknown):Promise<GreetingDefinition|null>{
 if(!validScope(scope))return null;
 if(raw===undefined)return LEGACY_GREETING;
 const p=greetingPin(raw);if(!p)return null;if(!p.version)return p.digest===LEGACY_GREETING_PIN.digest?LEGACY_GREETING:null;
 return validVersion((await tx.get(db.doc(versionPath(scope,p.version)))).data(),scope,p);
}
/** Only the authenticated webhook transaction may pin a newly eligible greeting.
 * An event predating the latest publication is held, never retroactively enrolled. */
export async function pinGreetingAtInbound(db:Firestore,tx:Transaction,scope:Scope,eventAtMs:number):Promise<GreetingPin|'held'>{
 if(!validScope(scope))return 'held';
 const h=(await tx.get(db.doc(greetingHeadPath(scope)))).data();
 if(!h)return LEGACY_GREETING_PIN;
 if(!headValid(h,scope))return 'held';
 const p=greetingPin(h.published)!;
 if(!p.version)return p;
 const v=(await tx.get(db.doc(versionPath(scope,p.version)))).data();
 return validVersion(v,scope,p)&&v!.effectiveAt.toMillis()<=eventAtMs?p:'held';
}
/** Configuration-only; no provider transport, conversation write, or activation. */
export async function manageGreeting(db:Firestore,uid:string,role:string,scope:Scope,input:unknown,clock=Date.now){
 if(typeof uid!=='string'||!uid||uid.length>128||uid.includes('/')||!validScope(scope)||!['owner','super_admin'].includes(role))deny();
 const i=input as Row,a=i?.action;
 if(!['status','save','publish'].includes(a))invalid();
 if(a==='status'?!exact(i,['action']):!exact(i,a==='save'?['action','requestId','expectedRevision','draft']:['action','requestId','expectedRevision','confirmed'])||typeof i.requestId!=='string'||!/^[0-9a-f-]{36}$/i.test(i.requestId)||!greetingVersion(i.expectedRevision)||a==='publish'&&i.confirmed!==true)invalid();
 const desired=a==='save'?parseGreeting(i.draft):null;if(a==='save'&&!desired)invalid();
 const hRef=db.doc(greetingHeadPath(scope)),actor=db.doc('users/'+uid);
 const receipt=a==='status'?null:db.doc(RECEIPTS+'/'+greetingHash(JSON.stringify([key(scope),uid,i.requestId]))),fingerprint=greetingHash(JSON.stringify([a,i.expectedRevision,desired]));
 return db.runTransaction(async tx=>{
  const [u,h,r]=await Promise.all([tx.get(actor),tx.get(hRef),receipt?tx.get(receipt):Promise.resolve(null)]),old=h.data();
  if(!owner(u.data(),role))deny();if(!headValid(old,scope))fail('Stored greeting needs review.');
  const oldPin=greetingPin(old?.published??LEGACY_GREETING_PIN)!;
  const active=await readPinnedGreeting(db,tx,scope,oldPin);if(!active)throw new HttpsError('failed-precondition','Published greeting needs review.');
  const publicResult=(revision:number,draft:GreetingDefinition,published:GreetingPin,activeGreeting:GreetingDefinition)=>({revision,draft,publishedVersion:published.version,active:activeGreeting});
  const current=publicResult(old?.revision??0,old?.draft??LEGACY_GREETING,oldPin,active);
  if(a==='status')return current;
  if(r?.exists){if(r.get('fingerprint')!==fingerprint)fail('Request already used.');return {...current,replayed:true};}
  if(current.revision!==i.expectedRevision||!greetingVersion(current.revision+1))fail('Draft changed. Refresh and review again.');
  const revision=current.revision+1,draft=desired??current.draft,digest=greetingDigest(draft);
  if(a==='publish'&&!old)fail('Save a draft before publishing.');
  let pin=oldPin,nextActive=active;
  if(a==='publish'&&digest!==oldPin.digest){
   if(!greetingVersion(oldPin.version+1))fail('Publication limit reached.');
   const now=clock();if(!Number.isSafeInteger(now)||now<=0)fail('Invalid publication time.');
   pin={version:oldPin.version+1,digest};nextActive=draft;
   tx.create(db.doc(versionPath(scope,pin.version)),{schema:1,scope,version:pin.version,digest,definition:draft,effectiveAt:Timestamp.fromMillis(now),publishedBy:uid,publishedAt:FieldValue.serverTimestamp()});
  }
  tx.set(hRef,{schema:1,scope,revision,draft,draftDigest:digest,published:pin,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});
  tx.create(receipt!,{schema:1,scope,actorUid:uid,fingerprint,revision,version:pin.version,createdAt:FieldValue.serverTimestamp()});
  return {...publicResult(revision,draft,pin,nextActive),replayed:false};
 });
}
export const manageWhatsAppGreeting=onCall({region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[phone]},async request=>{
 if(!request.auth?.uid)throw new HttpsError('unauthenticated','Sign in first.');
 return manageGreeting(getFirestore(),request.auth.uid,String(request.auth.token.role??''),{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:phone.value().trim()},request.data);
});
