import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','marketing']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const labels:Record<string,string>={separate:'Reviewed: separate customers',same_customer:'Reviewed: same customer; retain separate lead records',needs_review:'Reviewed: possible match; more evidence required'};
function mobile(v:unknown){let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return m.length===10?m:'';}
const normName=(v:unknown)=>String(v??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
type ReviewLead={id:string;leadNo:string;name:string};
// Existing duplicate review: append identical private internal notes atomically.
// No lead, ownership, customer, message or deduplication mutation.
export const recordCrmDuplicateReview=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),staff=db.collection('users').doc(uid);
 if(!allowed((await staff.get()).data()))throw new HttpsError('permission-denied','CRM management access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='decision,key,leads,matchType,reason,requestId,signal'||typeof d.decision!=='string'||!Object.hasOwn(labels,d.decision)||!['mobile','email','name_pin'].includes(d.matchType)||typeof d.key!=='string'||d.key.length>500||typeof d.signal!=='string'||d.signal.length>500||/\r|\n/.test(d.signal)||typeof d.reason!=='string'||d.reason.trim().length<5||d.reason.trim().length>1000||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.leads)||d.leads.length<2||d.leads.length>20)throw new HttpsError('invalid-argument','Review 2–20 lead records and give a decision reason.');
 const leads:ReviewLead[]=d.leads.map((l:any)=>{if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).sort().join(',')!=='id,leadNo,name'||!idOk(l.id)||typeof l.leadNo!=='string'||!l.leadNo.trim()||l.leadNo.length>100||typeof l.name!=='string'||!l.name.trim()||l.name.length>200||/[\r\n]/.test(l.name+l.leadNo))throw new HttpsError('invalid-argument','Invalid reviewed lead.');return {id:l.id,leadNo:l.leadNo,name:l.name};});
 if(new Set(leads.map(l=>l.id)).size!==leads.length)throw new HttpsError('invalid-argument','Duplicate lead selection.');
 const reason=d.reason.trim(),id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({decision:d.decision,key:d.key,matchType:d.matchType,signal:d.signal,reason,leads})),receipt=db.collection('crmDuplicateReviewRequests').doc(id);
 return db.runTransaction(async tx=>{
  const [profile,prior,...docs]=await Promise.all([tx.get(staff),tx.get(receipt),...leads.map(l=>tx.get(db.collection('leads').doc(l.id)))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','CRM management access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Review request already used.');return {saved:true,count:leads.length,replayed:true};}
  const matching=docs.map((snap,i)=>{
   const l=snap.data();if(!l||l.name!==leads[i].name||String(l.leadNo??'')!==leads[i].leadNo)throw new HttpsError('failed-precondition','Reviewed lead changed. Refresh and review again.');
   const email=String(l.email??'').trim().toLowerCase(),pin=String(l.pincode??'').replace(/\D/g,'');
   if(d.matchType==='mobile')return [mobile(l.mobile),mobile(l.alternateMobile)].includes(d.signal)&&!!mobile(d.signal)&&d.key==='mobile:'+d.signal;
   if(d.matchType==='email')return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email===d.signal&&d.key==='email:'+email;
   return normName(l.name).length>=4&&/^\d{6}$/.test(pin)&&d.key==='name_pin:'+normName(l.name)+'|'+pin;
  });
  if(!matching.every(Boolean)||(d.matchType==='name_pin'&&!docs.some(s=>d.signal===String(s.data()!.name).trim()+' · PIN '+String(s.data()!.pincode??'').replace(/\D/g,''))))throw new HttpsError('failed-precondition','Selected records no longer share the reviewed match signal.');
  const body='[CRM DUPLICATE REVIEW]\nDecision: '+labels[d.decision]+'\nMatched signal ('+d.matchType+'): '+d.signal+'\nRecords reviewed: '+leads.map(l=>l.leadNo+' ('+l.name+')').join('; ')+'\nReason: '+reason;
  if(body.length>1500)throw new HttpsError('invalid-argument','Review note exceeds the existing 1500-character limit; shorten the reason or review fewer records.');
  const stamp=FieldValue.serverTimestamp(),actor=String(profile.data()?.displayName??profile.data()?.name??'Team member');
  docs.forEach(s=>tx.create(s.ref.collection('internalNotes').doc(id),{text:body,createdBy:uid,createdByName:actor,createdAt:stamp}));
  tx.create(receipt,{uid,digest,leadCount:leads.length,createdAt:stamp});
  return {saved:true,count:leads.length,replayed:false};
 });
});
