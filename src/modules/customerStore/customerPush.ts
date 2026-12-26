import {httpsCallable} from 'firebase/functions';
import {getMessaging,getToken,isSupported} from 'firebase/messaging';
import {app,auth,functions} from '../../services/firebase/client';
const DEVICE_KEY='wellwith-store-push-device';
const SESSION_KEY='wellwith-store-push-session';
const CACHE='wellwith-store-push-preference-v1';
const BINDING_PATH='/__wellwith_store_push_binding__';
const VAPID_PUBLIC_KEY='BIAfFO_B8vRSqN310rzMW9Kmle5QU_PkiCINY_obfmNrqb0MWQBdKYHOvaqhK7SabpvGf6xVFmHGeXRpSlsswHU';
export type PushStatus={enabled:boolean;marketing:boolean;bindingId:string};
const off:PushStatus={enabled:false,marketing:false,bindingId:''};
function currentDevice(create=false):string{
 let id=localStorage.getItem(DEVICE_KEY)??'';
 if(!id&&create){id=crypto.randomUUID();localStorage.setItem(DEVICE_KEY,id);}
 return id;
}
async function setBinding(uid:string,bindingId:string){
 if(!('caches' in window))throw new Error('This browser does not support private notification preferences.');
 const cache=await caches.open(CACHE);
 if(!bindingId){await cache.delete(BINDING_PATH);localStorage.removeItem(SESSION_KEY);return;}
 await cache.put(BINDING_PATH,new Response(JSON.stringify({bindingId}),{headers:{'Content-Type':'application/json'}}));
 localStorage.setItem(SESSION_KEY,uid);
}
export async function clearStorePushBinding(){
 try{if('caches' in window){const cache=await caches.open(CACHE);await cache.delete(BINDING_PATH);}}catch{/* Fail closed for the next enable attempt. */}
 try{localStorage.removeItem(SESSION_KEY);}catch{}
}
export async function reconcileStorePushBinding(uid:string){
 try{if(!uid||localStorage.getItem(SESSION_KEY)!==uid)await clearStorePushBinding();}catch{await clearStorePushBinding();}
}
export async function storePushSupported(){
 try{return !!app&&!!auth&&!!functions&&'Notification' in window&&'serviceWorker' in navigator&&'caches' in window&&await isSupported();}catch{return false;}
}
const getCall=()=>{if(!functions||!auth?.currentUser)throw new Error('Sign in to WELLWITH Store.');return httpsCallable(functions,'manageCustomerStorePush',{timeout:10000});};
export async function readStorePush():Promise<PushStatus>{
 const uid=auth?.currentUser?.uid??'';if(!uid)return off;
 await reconcileStorePushBinding(uid);
 const deviceId=currentDevice();
 if(!deviceId||!await storePushSupported()||Notification.permission!=='granted'){await clearStorePushBinding();return off;}
 const result=await getCall()({action:'status',deviceId});
 if(auth?.currentUser?.uid!==uid)return off;
 const status=result.data as PushStatus;
 if(status.enabled&&status.bindingId)await setBinding(uid,status.bindingId);else await clearStorePushBinding();
 return status;
}
export async function requestStorePushPermission():Promise<boolean>{
 if(!('Notification' in window)||!('serviceWorker' in navigator)||!('caches' in window))return false;
 // Invoke the native prompt directly from the user's tap; never register yet.
 if(Notification.permission==='granted')return true;
 if(Notification.permission==='denied')return false;
 return (await Notification.requestPermission())==='granted';
}
export async function registerAllowedStorePush(marketing:boolean,expectedUid:string):Promise<PushStatus>{
 if(!expectedUid||auth?.currentUser?.uid!==expectedUid)throw new Error('The signed-in account changed.');
 if(!('Notification' in window)||Notification.permission!=='granted')throw new Error('Notification permission was not granted.');
 if(!await storePushSupported())throw new Error('Notifications are unavailable in this browser.');
 const uid=auth?.currentUser?.uid;if(!uid||uid!==expectedUid||!app)throw new Error('The signed-in account changed.');
 const registration=await navigator.serviceWorker.ready;
 const token=await getToken(getMessaging(app),{vapidKey:VAPID_PUBLIC_KEY,serviceWorkerRegistration:registration});
 if(!token||auth?.currentUser?.uid!==uid)throw new Error('Notification registration is unavailable.');
 const result=await getCall()({action:'register',deviceId:currentDevice(true),token,marketing});
 if(auth?.currentUser?.uid!==uid)throw new Error('The signed-in account changed.');
 const status=result.data as PushStatus;
 if(!status.enabled||!status.bindingId)throw new Error('Notification registration failed.');
 await setBinding(uid,status.bindingId);
 return status;
}
export async function enableStorePush(marketing:boolean):Promise<PushStatus>{
 const uid=auth?.currentUser?.uid??'';
 if(!await requestStorePushPermission())throw new Error('Notification permission was not granted or is unavailable on this device.');
 return registerAllowedStorePush(marketing,uid);
}
export async function disableStorePush(){
 // Local suppression first prevents showing a previous customer's alerts in a shared browser.
 await clearStorePushBinding();
 const deviceId=currentDevice();
 if(deviceId&&auth?.currentUser&&functions){
  await getCall()({action:'unregister',deviceId});
 }
}

export async function sendStorePushTest():Promise<void>{
 const uid=auth?.currentUser?.uid??'';if(!uid||Notification.permission!=='granted')throw new Error('Enable notifications on this device first.');
 const status=await readStorePush();if(!status.enabled||auth?.currentUser?.uid!==uid)throw new Error('This device is not registered.');
 const result=await getCall()({action:'test',deviceId:currentDevice()});
 if(auth?.currentUser?.uid!==uid||!(result.data as {accepted?:boolean})?.accepted)throw new Error('Test was not confirmed.');
}
