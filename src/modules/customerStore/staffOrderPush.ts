import {httpsCallable} from 'firebase/functions';
import {getMessaging,getToken,isSupported} from 'firebase/messaging';
import {app,auth,functions} from '../../services/firebase/client';
const CACHE='wellwith-staff-order-push-v1',PATH='/__wellwith_staff_order_push_binding__',KEY='wellwith.staff.order.push.device.v1';
const VAPID_PUBLIC_KEY='BIAfFO_B8vRSqN310rzMW9Kmle5QU_PkiCINY_obfmNrqb0MWQBdKYHOvaqhK7SabpvGf6xVFmHGeXRpSlsswHU';
type Device={uid:string;bindingId:string;token:string};
let generation=0;
const stored=():Device|null=>{try{const v=JSON.parse(localStorage.getItem(KEY)??'null');return v&&typeof v.uid==='string'&&typeof v.bindingId==='string'&&typeof v.token==='string'?v:null;}catch{return null;}};
const call=()=>{if(!functions||!auth?.currentUser)throw Error('Sign in to WELLWITH OS.');return httpsCallable(functions,'manageStaffOrderPush',{timeout:10000});};
async function clearCache(){if('caches' in window)await (await caches.open(CACHE)).delete(PATH);}
export async function clearStaffOrderPushBinding(){generation++;try{await clearCache();}finally{try{localStorage.removeItem(KEY);}catch{}}}
export async function reconcileStaffOrderPush(uid:string){if(!uid||stored()?.uid!==uid)await clearStaffOrderPushBinding();}
export async function staffOrderPushMatches(bindingId:unknown,uid:string){
 try{if(!uid||stored()?.uid!==uid||typeof bindingId!=='string')return false;const res=await (await caches.open(CACHE)).match(PATH);const current=res?await res.json():null;return current?.bindingId===bindingId&&current?.uid===uid;}catch{return false;}
}
async function currentToken(){
 if(!app||!('Notification' in window)||Notification.permission!=='granted'||!('caches' in window)||!('serviceWorker' in navigator)||!await isSupported())throw Error('Notifications unavailable. On iPhone, open the installed Home Screen app.');
 const registration=await navigator.serviceWorker.ready;
 const token=await getToken(getMessaging(app),{vapidKey:VAPID_PUBLIC_KEY,serviceWorkerRegistration:registration});
 if(!token)throw Error('Current device has no push token. Enable notifications again.');return token;
}
async function bind(d:Device,g:number){
 if(g!==generation||auth?.currentUser?.uid!==d.uid)throw Error('Account or notification settings changed.');
 await (await caches.open(CACHE)).put(PATH,new Response(JSON.stringify({uid:d.uid,bindingId:d.bindingId}),{headers:{'Content-Type':'application/json'}}));
 if(g!==generation||auth?.currentUser?.uid!==d.uid){await clearCache();throw Error('Account or notification settings changed.');}
}
async function send(action:'register'|'status'|'unregister',d:Device){const r=await call()({action,token:d.token,bindingId:d.bindingId});return (r.data as {enabled?:boolean}).enabled===true;}
export async function readStaffOrderPush(){
 const uid=auth?.currentUser?.uid??'';await reconcileStaffOrderPush(uid);const d=stored(),g=generation;if(!d)return false;
 try{if(await currentToken()!==d.token){await clearStaffOrderPushBinding();return false;}const enabled=await send('status',d);if(g!==generation||auth?.currentUser?.uid!==uid)return false;if(!enabled){await clearStaffOrderPushBinding();return false;}return staffOrderPushMatches(d.bindingId,uid);}catch{await clearCache();return false;}
}
export async function enableStaffOrderPush(){
 const uid=auth?.currentUser?.uid??'',g=++generation;if(!uid)throw Error('Sign in first.');
 // Permission prompt remains directly within the staff's explicit tap.
 if(!('Notification' in window)||await Notification.requestPermission()!=='granted')throw Error('Notification permission was not granted.');
 const token=await currentToken();if(g!==generation||auth?.currentUser?.uid!==uid)throw Error('Account changed.');
 const old=stored(),d=old?.uid===uid&&old.token===token?old:{uid,token,bindingId:crypto.randomUUID()};
 localStorage.setItem(KEY,JSON.stringify(d));await clearCache(); // lost reply reuses same exact binding id; no local delivery until confirmed.
 if(!await send('register',d))throw Error('Order alert registration not confirmed. Retry.');
 await bind(d,g);return true;
}
export async function disableStaffOrderPush(){
 const d=stored(),uid=auth?.currentUser?.uid;try{await clearStaffOrderPushBinding();}finally{if(d&&d.uid===uid&&auth?.currentUser?.uid===uid)await send('unregister',d);}
}
