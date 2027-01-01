import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {readExactOrderServiceProvider} from './orderServiceDeliveryProvider.js';
const token=defineSecret('WHATSAPP_ACCESS_TOKEN'),line=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const cfg='whatsappOrderServiceRuntime/config',gate='whatsappOrderServiceRuntime/activation',intake='whatsappOrderServiceRuntime/enrollment';
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const rev=(s:DocumentSnapshot)=>s.updateTime?s.updateTime.seconds+':'+s.updateTime.nanoseconds:'missing';
const num=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const deny=()=>{throw new HttpsError('permission-denied','Only an active Owner or Super Admin can control order updates.');};
const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message);};
type Scope={accountId:string;phoneNumberId:string};
type Evidence=Awaited<ReturnType<typeof readExactOrderServiceProvider>>;
const actorOk=(s:DocumentSnapshot,role:string)=>s.data()?.status==='active'&&s.data()?.role===role&&['owner','super_admin'].includes(role);
function configuration(c:DocumentSnapshot,g:DocumentSnapshot,scope:Scope){
 const x=c.data(),y=g.data();
 if(x&&(x.schema!==1||!num(x.version)||x.accountId!==scope.accountId||x.phoneNumberId!==scope.phoneNumberId||typeof x.enabled!=='boolean'))return fail('Saved mapping requires review.');
 if(y&&(y.schema!==1||!num(y.generation)||y.generation<1||typeof y.enabled!=='boolean'||y.accountId!==scope.accountId||y.phoneNumberId!==scope.phoneNumberId||!num(y.mappingVersion)))return fail('Activation record requires review.');
 if(x?.enabled===true&&(!y||y.enabled!==true||y.mappingVersion!==x.version||x.enabledAtMs!==y.enabledAtMs)||y?.enabled===true&&x?.enabled!==true)return fail('Activation record requires review.');
 return {enabled:x?.enabled===true,version:Number(x?.version??0),generation:Number(y?.generation??0),configuredStages:Object.keys(x?.stages??{}).filter(k=>['confirmation','packing','packed','dispatched','delivered'].includes(k))};
}
function exactProvider(c:DocumentSnapshot,p:Evidence){
 const rows=p.rows,stages=c.data()?.stages;if(!stages||!/^91[6-9]\d{9}$/.test(p.contactMobile)||rows.length!==5||new Set(rows.map(x=>x.stage)).size!==5||Object.keys(stages).length!==5)return false;
 return Object.entries(stages).every(([stage,m]:[string,any])=>(p.compatible??rows).some(r=>r.stage===stage&&r.state==='matched'&&m?.templateId===r.templateId&&m?.name===r.name&&m?.language===r.language&&m?.componentDigest===r.componentDigest));
}
const reviewDigest=(uid:string,role:string,a:DocumentSnapshot,c:DocumentSnapshot,g:DocumentSnapshot,e:DocumentSnapshot,scope:Scope,when:number,p:Evidence)=>hash(['order-service-activation-v1',uid,role,rev(a),rev(c),rev(g),rev(e),scope,when,p]);
export async function manageOrderServiceActivation(db:Firestore,uid:string,role:string,input:any,scope:Scope,readProvider:()=>Promise<Evidence>,clock=Date.now){
 if(!uid||!['owner','super_admin'].includes(role))return deny();
 if(scope.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||! /^[1-9]\d{4,31}$/.test(scope.phoneNumberId))return fail('Verified WhatsApp line required.');
 const actions=['status','review','enable','pause'],action=input?.action;
 if(!actions.includes(action)||Object.keys(input).sort().join(',')!==(action==='enable'?'action,confirmed,expectedGeneration,expectedVersion,reviewToken,reviewedAtMs':action==='pause'?'action,confirmed,expectedGeneration':'action')||
  action==='enable'&&(input.confirmed!==true||!num(input.expectedGeneration)||!num(input.expectedVersion)||!hex(input.reviewToken)||!num(input.reviewedAtMs))||action==='pause'&&(input.confirmed!==true||!num(input.expectedGeneration)))throw new HttpsError('invalid-argument','Review current order update settings.');
 const a=db.doc('users/'+uid),c=db.doc(cfg),g=db.doc(gate),e=db.doc(intake);
 const receipt=action==='enable'?db.doc('whatsappOrderServiceActivationReceipts/'+hash([uid,input.reviewToken])):null;
 const first=await db.runTransaction(async tx=>{const [aa,cc,gg,ee,r]=await Promise.all([tx.get(a),tx.get(c),tx.get(g),tx.get(e),receipt?tx.get(receipt):Promise.resolve(null)]);if(!actorOk(aa,role))return deny();const state=configuration(cc,gg,scope);
  if(r?.exists){const p=r.data();if(p?.actorUid!==uid||p.expectedGeneration!==input.expectedGeneration||p.expectedVersion!==input.expectedVersion||p.reviewedAtMs!==input.reviewedAtMs)return fail('Activation receipt requires review.');return {aa,cc,gg,ee,state,replayed:true};}
  return {aa,cc,gg,ee,state,replayed:false};
 },{readOnly:true});
 if(action==='status'||first.replayed)return {...first.state,replayed:first.replayed,automationEnabled:first.state.enabled,eligibleScope:'future_verified_prepaid_orders'};
 if(action==='pause')return db.runTransaction(async tx=>{
  const [aa,cc,gg]=await tx.getAll(a,c,g);if(!actorOk(aa,role))return deny();const s=configuration(cc,gg,scope);
  if(!s.enabled&&s.generation===input.expectedGeneration+1&&gg.data()?.pausedGeneration===input.expectedGeneration)return {...s,automationEnabled:false,replayed:true};
  if(s.generation!==input.expectedGeneration||!s.enabled||s.generation>=Number.MAX_SAFE_INTEGER-1)return fail('Activation changed. Refresh before pausing.');
  const generation=s.generation+1,stamp=FieldValue.serverTimestamp();tx.update(c,{enabled:false,pausedAt:stamp});tx.update(g,{enabled:false,generation,pausedGeneration:s.generation,pausedBy:uid,pausedAt:stamp});
  // Enrollment and STOP intake remain available so a pause cannot lose withdrawal.
  return {...s,enabled:false,generation,automationEnabled:false};
 });
 if(first.state.enabled||first.state.configuredStages.length!==5||first.state.version<1)return fail('Save all five exact approved templates while paused first.');
 const start=clock();if(action==='enable'&&(first.state.version!==input.expectedVersion||first.state.generation!==input.expectedGeneration||input.reviewedAtMs>start||start-input.reviewedAtMs>300000))return fail('Review expired or configuration changed.');
 let provider:Evidence;try{provider=await readProvider();}catch{return fail('Current approved templates or WhatsApp line could not be verified.');}
 const checked=clock(),when=action==='review'?checked:input.reviewedAtMs;
 if(checked<start||checked-start>30000||checked-when>300000||!exactProvider(first.cc,provider))return fail('Exact approved templates or line changed. Review mappings again.');
 const digest=reviewDigest(uid,role,first.aa,first.cc,first.gg,first.ee,scope,when,provider);
 if(action==='review'){const [aa,cc,gg,ee]=await db.getAll(a,c,g,e);if(!actorOk(aa,role))return deny();if(rev(aa)!==rev(first.aa)||rev(cc)!==rev(first.cc)||rev(gg)!==rev(first.gg)||rev(ee)!==rev(first.ee))return fail('Owner or configuration changed. Review again.');
  return {...first.state,automationEnabled:false,reviewToken:digest,reviewedAtMs:when,eligibleScope:'future_verified_prepaid_orders'};
 }
 if(digest!==input.reviewToken)return fail('Exact review changed. Review again.');
 return db.runTransaction(async tx=>{
  const [aa,cc,gg,ee,r]=await tx.getAll(a,c,g,e,receipt!);if(!actorOk(aa,role))return deny();const state=configuration(cc,gg,scope);
  if(r.exists){const p=r.data();if(p?.actorUid!==uid||p.expectedGeneration!==input.expectedGeneration||p.expectedVersion!==input.expectedVersion||p.reviewedAtMs!==input.reviewedAtMs)return fail('Activation receipt requires review.');return {...state,replayed:true,automationEnabled:state.enabled};}
  if(state.enabled||rev(aa)!==rev(first.aa)||rev(cc)!==rev(first.cc)||rev(gg)!==rev(first.gg)||rev(ee)!==rev(first.ee)||state.version!==input.expectedVersion||state.generation!==input.expectedGeneration||clock()-checked>30000||state.generation>=Number.MAX_SAFE_INTEGER-1)return fail('Owner or configuration changed. Review again.');
  const prior=ee.data();if(prior&&(prior.schema!==1||prior.accountId!==scope.accountId||prior.phoneNumberId!==scope.phoneNumberId||prior.contactMobile!==provider.contactMobile||prior.intakeEnabled!==true||!num(prior.version)||!num(prior.enabledAtMs)))return fail('Enrollment configuration requires review.');
  const generation=state.generation+1,enabledAtMs=clock(),stamp=FieldValue.serverTimestamp();
  tx.update(c,{enabled:true,enabledAtMs,stopIntakeReviewed:true,enabledBy:uid,enabledAt:stamp});
  tx.set(g,{schema:1,enabled:true,generation,mappingVersion:state.version,enabledAtMs,...scope,contactMobile:provider.contactMobile,enabledBy:uid,enabledAt:stamp,reviewDigest:digest});
  if(!prior)tx.create(e,{schema:1,intakeEnabled:true,version:1,enabledAtMs,...scope,contactMobile:provider.contactMobile,enabledAt:stamp});
  tx.create(receipt!,{actorUid:uid,expectedGeneration:input.expectedGeneration,expectedVersion:input.expectedVersion,reviewedAtMs:input.reviewedAtMs,appliedGeneration:generation,createdAt:stamp});
  return {...state,enabled:true,generation,automationEnabled:true};
 });
}
export const manageWhatsAppOrderServiceActivation=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime,secrets:[token,line]},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const phoneNumberId=line.value().trim();return manageOrderServiceActivation(getFirestore(),req.auth.uid,String(req.auth.token.role??''),req.data,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId},()=>readExactOrderServiceProvider(token.value(),phoneNumberId));
});
