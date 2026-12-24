import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {classifyInvoiceConsent,captureInvoiceConsentEvidence,INVOICE_PERMISSION_TEXT,INVOICE_PERMISSION_SCOPE} from '../lib/whatsapp/invoiceConsentIntake.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const app=initializeApp({projectId:'demo-invoice-intake'}),db=getFirestore(app);
after(()=>db.terminate());
const hash=x=>createHash('sha256').update(x).digest('hex');
const now=Timestamp.fromMillis(1798136400000);
const gate={enabled:true,version:1,enabledAt:Timestamp.fromMillis(now.toMillis()-100000),accountId:'fixture-account',phoneNumberId:'fixture-phone'};
function event(index,text,number='919000000001',patch={}){
 const message={from:number,id:'wamid.fixture'+index,type:'text',text:{body:text},timestamp:String(now.seconds-10),...patch};
 return {accountId:gate.accountId,phoneNumberId:gate.phoneNumberId,message,messageId:hash(gate.phoneNumberId+':'+message.id),conversationId:hash(gate.phoneNumberId+':'+number)};
}
const capture=(g,e)=>db.runTransaction(tx=>captureInvoiceConsentEvidence(db,tx,g,e,now));
test('explicit prospective consent only, correct line, id and time; disabled default',async()=>{
 const e=event('1',INVOICE_PERMISSION_TEXT);
 assert.equal(classifyInvoiceConsent(null,e,now),null);
 assert.equal(classifyInvoiceConsent({...gate,enabled:false},e,now),null);
 assert.equal(classifyInvoiceConsent(gate,{...e,accountId:'wrong'},now),null);
 assert.equal(classifyInvoiceConsent(gate,{...e,messageId:'bad'},now),null);
 assert.equal(classifyInvoiceConsent(gate,event('2','yes'),now),null);
 assert.equal(classifyInvoiceConsent(gate,event('3',INVOICE_PERMISSION_TEXT,'919000000001',{timestamp:String(now.seconds+1)}),now),null);
 assert.equal(classifyInvoiceConsent(gate,event('4',INVOICE_PERMISSION_TEXT,'919000000001',{timestamp:String(now.seconds-101)}),now),null);
 assert.equal((await db.collection('whatsappInvoiceIntake').get()).size,0);
});
test('canonical customer, exact evidence replay, duplicate ambiguity and STOP suppress without granting',async()=>{
 await db.doc('customers/fixture').set({status:'active',mobile:'9000000001',mobileNormalized:'9000000001'});
 const request=event('10',INVOICE_PERMISSION_TEXT);
 const results=await Promise.all([capture(gate,request),capture(gate,request)]);
 assert.deepEqual(results.sort(),['duplicate','request']);
 const record=(await db.doc('whatsappInvoiceIntake/'+request.messageId).get()).data();
 assert.equal(record.customerId,'fixture');assert.equal(record.scope,INVOICE_PERMISSION_SCOPE);
 assert.equal(JSON.stringify(record).includes('919000000001'),false);
 await db.doc('customers/duplicate').set({status:'active',mobile:'+91 9000000001'});
 assert.equal(await capture(gate,event('11',INVOICE_PERMISSION_TEXT)),'review');
 await db.doc('customers/duplicate').delete();
 const stop=event('12',' STOP ');
 assert.equal(await capture(gate,stop),'withdrawal');
 assert.equal(await capture(gate,stop),'duplicate');
 assert.equal(await capture(gate,event('13',INVOICE_PERMISSION_TEXT)),'review');
 assert.equal((await db.collection('whatsappInvoiceStops').get()).size,1);
 assert.equal((await db.collection('whatsappInvoicePermissions').get()).size,0);
 assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,0);
 assert.equal((await db.collection('leads').get()).size,0);
});

