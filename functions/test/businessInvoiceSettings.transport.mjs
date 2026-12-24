import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-business-settings-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'business-settings-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(name,data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'owner'),c=await token(cashier,'accounts');
 const ref=db.doc('businessSettings/invoice');await ref.set({legalName:'Synthetic legacy company',stateCode:'29',unowned:'preserve'});
 const config={legalName:'Synthetic business',gstin:'',registrationType:'unregistered',address:'Synthetic address',phone:'',email:'',stateCode:'29',stateName:'Karnataka',storeInvoicePrefix:'INV-',b2bInvoicePrefix:'B2B-',onlineInvoicePrefix:'ONL-',exhibitionInvoicePrefix:'EX-',activeExhibition:{enabled:false,name:'',venue:'',city:'',state:'',pincode:'',startDate:'',endDate:''},invoiceFooter:'Synthetic footer',printerConnection:'serial',printerPortLabel:'COM4',printerBaudRate:9600,printerPaperWidthMm:58,defaultPaymentMode:'UPI',paymentMethods:['UPI','Cash'],currency:'INR',timeZone:'Asia/Kolkata',financialYearStart:'04-01'};
 const d={requestId:randomUUID(),expected:{exists:true,version:null},config};
 deny(await call('saveBusinessInvoiceSettings',d,c),'PERMISSION_DENIED');deny(await call('saveBusinessInvoiceSettings',d),'UNAUTHENTICATED');
 const [a,b]=await Promise.all([call('saveBusinessInvoiceSettings',d,t),call('saveBusinessInvoiceSettings',d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal([a,b].filter(v=>!v.body.result.replayed).length,1);
 const v=(await ref.get()).data().updatedAt;
 const newer={requestId:randomUUID(),expected:{exists:true,version:{seconds:v.seconds,nanoseconds:v.nanoseconds}},config:{...config,invoiceFooter:'Synthetic updated footer'}};
 const gst={requestId:randomUUID(),expectedVersion:String(v.seconds)+':'+String(v.nanoseconds),legalName:'Synthetic concurrent name',gstin:'',address:'Synthetic address',phone:'',stateCode:'29',stateName:'Karnataka'};
 const [x,y]=await Promise.all([call('saveBusinessInvoiceSettings',newer,t),call('saveInvoiceCompanyDetails',gst,t)]);
 assert.equal([x,y].filter(v=>v.ok).length,1);assert.equal([x,y].filter(v=>v.body.error?.status==='FAILED_PRECONDITION').length,1);
 const current=(await ref.get()).data();assert.equal(current.unowned,'preserve');assert.ok((await call('saveBusinessInvoiceSettings',d,t)).body.result.replayed);
 assert.deepEqual((await ref.get()).data(),current);assert.equal((await db.collection('invoiceSequences').get()).size,0);
 console.log('PASS registered business settings: legacy version, exact retry, GST write race, no sequence mutation');
}finally{await db.terminate();}
