import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';import {recordInPersonInvoicePermission} from '../lib/whatsapp/invoiceInPersonPermission.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-offline-consent'}));after(()=>db.terminate());
const now=Timestamp.fromMillis(1760000000000),n='9000051234',waId='91'+n,phone='fixture-phone',account='fixture-account';
const c=db.doc('customers/fixture'),sale=db.doc('sales/fixture'),config=db.doc('whatsappInvoiceConfig/intake'),perm=db.doc('whatsappInvoicePermissions/fixture');
const req=()=>({saleId:'fixture',requestId:randomUUID(),priorRevision:0,attested:true});
test('staff-attested invoice-only permission for current own in-person sale, explicit yes, exact retry, no auto-renewal or STOP override',async()=>{
 await Promise.all([
  db.doc('users/caller').set({role:'cashier',status:'active'}),db.doc('users/other').set({role:'cashier',status:'active'}),
  db.doc('users/inactive').set({role:'cashier',status:'inactive'}),
  c.set({status:'active',name:'Fixture customer',mobile:n,mobileNormalized:n}),
  sale.set({createdBy:'caller',createdAt:Timestamp.fromMillis(now.toMillis()-1000),status:'completed',channel:'store',invoiceNo:'INV-DEMO',customerId:'fixture',customerMobile:n,total:600})
 ]);
 await assert.rejects(recordInPersonInvoicePermission(db,'caller',req(),now),/disabled/);
 await config.set({enabled:true,version:1,accountId:account,phoneNumberId:phone,enabledAt:Timestamp.fromMillis(now.toMillis()-5000)});
 await assert.rejects(recordInPersonInvoicePermission(db,'caller',{...req(),attested:false},now),/explicit/);
 await assert.rejects(recordInPersonInvoicePermission(db,'other',req(),now),/your current/);
 await assert.rejects(recordInPersonInvoicePermission(db,'inactive',req(),now),/denied/);
 await sale.update({channel:'online'});await assert.rejects(recordInPersonInvoicePermission(db,'caller',req(),now),/in-person/);await sale.update({channel:'store'});
 const duplicate=db.doc('customers/duplicate');await duplicate.set({mobile:'+91'+n,status:'active'});await assert.rejects(recordInPersonInvoicePermission(db,'caller',req(),now),/identity/);await duplicate.delete();
 const r=req(),[a,b]=await Promise.all([recordInPersonInvoicePermission(db,'caller',r,now),recordInPersonInvoicePermission(db,'caller',r,now)]);
 assert.equal([a,b].filter(x=>x.replayed).length,1);assert.equal((await perm.get()).data().source,'staff-in-person');assert.equal((await perm.get()).data().expiresAt.toMillis(),now.toMillis()+90*86400000);
 const existing=await recordInPersonInvoicePermission(db,'caller',{...req(),priorRevision:1},now);assert.equal(existing.alreadyGranted,true);assert.equal((await perm.collection('history').get()).size,1);
 await assert.rejects(recordInPersonInvoicePermission(db,'caller',{...r,priorRevision:1},now),/already used/);
 const stop=db.doc('whatsappInvoiceStops/'+createHash('sha256').update(phone+':'+waId).digest('hex'));await stop.set({scope:'invoice',kind:'withdrawal'});
 await assert.rejects(recordInPersonInvoicePermission(db,'caller',{...req(),priorRevision:1},now),/Opt-out/);
 for(const name of ['whatsappInvoiceOutbox','customerStoreOrders','payments'])assert.equal((await db.collection(name).get()).size,0);
 assert.equal((await db.collection('sales').get()).size,1);assert.equal((await db.collection('whatsappInvoicePermissionReceipts').get()).size,1);
});
