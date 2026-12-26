import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {saveBusinessInvoiceSettings}=await import('../lib/administration/saveBusinessInvoiceSettings.js');
initializeApp({projectId:'demo-invoice-settings-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['admin','super_admin'],['owner','owner'],['manager','manager'],['accounts','accounts']])await db.doc('users/'+uid).set({role,status:'active'});
const ref=db.doc('businessSettings/invoice');
const config={legalName:'Synthetic business',gstin:'',registrationType:'unregistered',address:'Synthetic address',phone:'',email:'',stateCode:'29',stateName:'Karnataka',storeInvoicePrefix:'INV-',b2bInvoicePrefix:'B2B-',onlineInvoicePrefix:'ONL-',exhibitionInvoicePrefix:'EX-',activeExhibition:{enabled:false,name:'',venue:'',city:'',state:'',pincode:'',startDate:'',endDate:''},invoiceFooter:'Synthetic footer',printerConnection:'serial',printerPortLabel:'COM4',printerBaudRate:9600,printerPaperWidthMm:58,defaultPaymentMode:'UPI',paymentMethods:['UPI','Cash'],currency:'INR',timeZone:'Asia/Kolkata',financialYearStart:'04-01'};
const expected=async()=>{const s=await ref.get(),v=s.data()?.updatedAt;return {exists:s.exists,version:v?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null};};
const input=async(extra={})=>({requestId:randomUUID(),expected:await expected(),config:{...config,...extra}});
const run=(d,uid='owner')=>saveBusinessInvoiceSettings.run({data:d,auth:uid?{uid}:undefined});
test('owner/admin roles, explicit schema, invalid type/state/prefix/payment rejected before writes',async()=>{
 const d=await input();await assert.rejects(run(d,''),{code:'unauthenticated'});
 for(const uid of ['manager','accounts'])await assert.rejects(run(d,uid),{code:'permission-denied'});
 for(const x of [{registrationType:'regular',gstin:'invalid'},{storeInvoicePrefix:'ONL-'},{defaultPaymentMode:'Cheque'},{printerPaperWidthMm:90},{unexpected:1}])await assert.rejects(run(await input(x)),{code:'invalid-argument'});
 assert.equal((await ref.get()).exists,false);
});
test('exact replay does not overwrite newer settings and preserves unowned fields',async()=>{
 const d=await input(),r=await Promise.all([run(d),run(d)]);assert.equal(r.filter(x=>!x.replayed).length,1);
 await ref.update({unowned:'keep'});
 const next=await input({invoiceFooter:'New synthetic footer'});await run(next,'admin');const before=(await ref.get()).data();
 await run(d);assert.deepEqual((await ref.get()).data(),before);assert.equal(before.unowned,'keep');
 await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});
 await assert.rejects(run({...d,config:{...config,invoiceFooter:'Different'}}),{code:'already-exists'});
});
test('cross-channel historical case-insensitive prefix, unsupported year change and no sequence writes',async()=>{
 await db.doc('sales/ex').set({invoiceNo:'old-2026-27/000001',channel:'exhibition'});
 await assert.rejects(run(await input({storeInvoicePrefix:'OLD-'})),{code:'failed-precondition'});
 await assert.rejects(run(await input({financialYearStart:'01-01'})),{code:'failed-precondition'});
 assert.equal((await db.collection('invoiceSequences').get()).size,0);
 assert.equal((await db.doc('sales/ex').get()).data().invoiceNo,'old-2026-27/000001');
});

test('legacy missing timestamp may be reviewed once; concurrent GST identity correction cannot be overwritten',async()=>{
 await ref.set({legalName:'Legacy synthetic company',stateCode:'29',unowned:'keep'});
 const d=await input();
 assert.equal(d.expected.exists,true);assert.equal(d.expected.version,null);
 await run(d);assert.equal((await ref.get()).data().unowned,'keep');
 const initial=await expected(),v=initial.version;
 const settings={requestId:randomUUID(),expected:initial,config:{...config,invoiceFooter:'Synthetic concurrent footer'}};
 const {saveInvoiceCompanyDetails}=await import('../lib/settings/saveInvoiceCompanyDetails.js');
 const gst={requestId:randomUUID(),expectedVersion:String(v.seconds)+':'+String(v.nanoseconds),legalName:'Concurrent synthetic GST name',gstin:'',address:'Synthetic address',phone:'',stateCode:'29',stateName:'Karnataka'};
 const rs=await Promise.allSettled([run(settings),saveInvoiceCompanyDetails.run({auth:{uid:'admin'},data:gst})]);
 assert.equal(rs.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(rs.filter(x=>x.status==='rejected'&&x.reason.code==='failed-precondition').length,1);
 const after=(await ref.get()).data();assert.equal(after.unowned,'keep');
 if(after.legalName===gst.legalName)assert.equal(after.invoiceFooter,config.invoiceFooter);
 else assert.equal(after.invoiceFooter,settings.config.invoiceFooter);
});

test('retired exhibition editor cannot change legacy data; unrelated settings omit and preserve even invalid legacy fields',async()=>{
 const legacy={enabled:true,name:'Legacy synthetic',venue:'',city:'',state:'',pincode:'',startDate:'malformed',endDate:'' ,unknown:'historical'};
 await ref.set({...config,activeExhibition:legacy});
 const {activeExhibition,...nonLegacy}=config;
 const request={requestId:randomUUID(),expected:await expected(),config:{...nonLegacy,invoiceFooter:'Independent footer'}};
 const result=await run(request);assert.equal(result.saved,true);
 assert.deepEqual((await ref.get()).get('activeExhibition'),legacy);
 assert.equal((await ref.get()).get('invoiceFooter'),'Independent footer');
 const attempted={requestId:randomUUID(),expected:await expected(),config:{...config,activeExhibition:{enabled:true,name:'New event',venue:'New venue',city:'City',state:'Karnataka',pincode:'575001',startDate:'2026-12-26',endDate:'2026-12-27'}}};
 await assert.rejects(run(attempted),{code:'failed-precondition'});
 assert.deepEqual((await ref.get()).get('activeExhibition'),legacy);
 await run(request);assert.deepEqual((await ref.get()).get('activeExhibition'),legacy);
});
