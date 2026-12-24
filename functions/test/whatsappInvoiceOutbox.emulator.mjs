import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp,FieldValue} from 'firebase-admin/firestore';
import {company,fixture} from './whatsappInvoicePrint.fixture.mjs';
import {stageOriginal,recordPermission,optIn} from '../lib/whatsapp/invoiceOutbox.js';

assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18495');
const app = initializeApp({projectId:'demo-wa-outbox'});
const db = getFirestore(app);
const stamp = FieldValue.serverTimestamp;
const doc = path => db.doc(path);
const hash = v => createHash('sha256').update('demo-invoice-line:'+v).digest('hex');
const stage = id => stageOriginal(app,'admin',id);
const job = id => doc('whatsappInvoiceOutbox/'+id);
after(()=>db.terminate());
before(async()=>{
  await doc('businessSettings/invoice').set(company);
  for (const [id,role] of Object.entries({owner:'owner',admin:'super_admin',off:'owner',caller:'telecaller'}))
    await doc('users/'+id).set({role,status:id==='off'?'inactive':'active'});
});
let serial=0;
async function customer(text=optIn,age=1000) {
  const customerId = 'c'+(++serial), mobile = String(9000000000+serial);
  const waId = '91'+mobile, wamid = 'wamid.'+customerId, messageId = hash(wamid);
  const message = doc('whatsappConversations/'+hash(waId)+'/messages/'+messageId);
  await doc('customers/'+customerId).set({mobileNormalized:mobile,mobile:'+91 '+mobile,status:'active'});
  await message.set({phoneNumberId:'demo-invoice-line',waId,wamid,direction:'inbound',status:'received',
    type:'text',content:{type:'text',text},messageAt:Timestamp.fromMillis(Date.now()-age),createdAt:stamp()});
  const grant = (uid='owner',revision=0)=>recordPermission(app,uid,{customerId,messageId,action:'grant',revision});
  const revoke = ()=>recordPermission(app,'admin',{customerId,action:'revoke',revision:1});
  return {customerId,mobile,message,grant,revoke};
}
const prefix={store:'INV-',online:'ONL-',b2b:'B2B-',exhibition:'EX-'};
async function sale(c,channel='store',changes={},orderChanges) {
  const n=++serial, orderId='o'+n, id=orderChanges?'online_'+orderId:'s'+n;
  const invoiceNo=prefix[channel]+'2026-27/'+String(n).padStart(6,'0');
  const batch=db.batch();
  if(orderChanges) batch.create(doc('customerStoreOrders/'+orderId),{
    status:'accepted',customerId:c.customerId,saleId:id,invoiceNo,total:105.21,acceptedAt:stamp(),
    payment:{provider:'razorpay',orderId:'order_1',paymentId:'pay_1',status:'captured',method:'upi',verifiedAt:Timestamp.now()},
    ...orderChanges});
  batch.create(doc('sales/'+id),{...fixture(channel),invoiceNo,invoiceSequenceId:channel+'_2026_27',
    invoiceSequenceNumber:n,transactionChannel:channel,customerId:c.customerId,customerMobile:c.mobile,
    paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,
    createdAt:stamp(),invoiceIssuedAt:stamp(),...(channel==='exhibition'?{exhibitionId:'event'}:{}),
    ...(orderChanges?{source:'customer_store_order',sourceOrderId:orderId,sourcePaymentId:'pay_1'}:{}),...changes});
  await batch.commit();
  return id;
}

test('role denial leaves no permission or job',async()=>{
  const c=await customer(), id=await sale(c);
  for(const uid of ['','off','caller','missing']) {
    await assert.rejects(c.grant(uid),/Denied/);
    await assert.rejects(stageOriginal(app,uid,id),/Denied/);
  }
  assert.equal((await doc('whatsappInvoicePermissions/'+c.customerId).get()).exists,false);
  assert.equal((await job(id).get()).exists,false);
  assert.equal((await job(id).collection('holds').get()).size,0);
});
test('explicit evidence only, competing revisions, revocation and replay',async()=>{
  for(const c of [await customer('yes'),await customer(optIn,90000000)])
    await assert.rejects(c.grant(),/explicit/);
  const c=await customer();
  const attempts=await Promise.allSettled([c.grant(),c.grant('admin')]);
  assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1);
  await assert.rejects(c.grant(),/Stale/);
  const id=await sale(c);
  await c.revoke();
  await assert.rejects(c.grant('owner',2),/explicit/);
  assert.equal(await stage(id),'review');
  assert.equal((await db.collection('whatsappInvoicePermissions/'+c.customerId+'/history').get()).size,2);
});
test('one held original per sale across channel fixtures and parallel calls',async()=>{
  const c=await customer();
  await c.grant('admin');
  const race=await sale(c);
  assert.deepEqual((await Promise.all([stage(race),stage(race)])).sort(),['duplicate','held']);
  for(const id of [await sale(c),await sale(c,'online'),await sale(c,'online',{},{}),
      await sale(c,'exhibition'),await sale(c,'b2b',{paymentMode:'Split',
        paymentBreakdown:[{method:'Cash',amount:100},{method:'Card',amount:5.21}]})]){
    assert.equal(await stage(id),'held');
    assert.equal(await stage(id),'duplicate');
    const j=(await job(id).get()).data();
    assert.equal(j.state,'held');
    assert.ok(!JSON.stringify(j).includes(c.mobile));
    assert.equal(j.digest.length,64);
  }
});
test('no originals for incomplete, anonymous, unpaid, unaccepted or mismatched orders',async()=>{
  const c=await customer();
  const early=await sale(c);
  await c.grant();
  const cases=[early,await sale(c,'online',{}, {status:'paid_pending_stock_check'}),
    await sale(c,'online',{sourcePaymentId:'wrong'},{}),await sale(c,'online',{}, {payment:{status:'created'}})];
  for(const patch of [{customerId:null},{customerMobile:'9000000000'},{paymentMode:'COD',paymentStatus:'unpaid',paidAmount:0,balanceDue:105.21},
    {paymentMode:'Credit',dueDate:'2026-04-20'},{gstSnapshot:null},{invoiceNo:'wrong'},{lastEditHistoryId:'edit'},
    {paymentMode:'Split',paymentBreakdown:[{method:'Cash',amount:1},{method:'UPI',amount:2}]}])
    cases.push(await sale(c,'store',patch));
  for(const id of cases){
    assert.equal(await stage(id),'review');
    assert.equal((await job(id).get()).exists,false);
  }
});
test('alias conflicts and edited evidence fail closed',async()=>{
  const c=await customer();
  await doc('customers/conflict').set({alternateMobile:c.mobile});
  await assert.rejects(c.grant(),/Identity/);
  const d=await customer();
  await d.grant();
  await d.message.update({content:{type:'text',text:'changed'}});
  assert.equal(await stage(await sale(d)),'review');
});
test('immutable originals and lasting review for edits, cancellation and revocation',async()=>{
  const c=await customer();
  await c.grant();
  for(const change of [{lastEditHistoryId:'edit'},{status:'cancelled'},null]){
    const id=await sale(c);
    assert.equal(await stage(id),'held');
    const original=await job(id).get();
    if(change) await doc('sales/'+id).update(change);
    else await c.revoke();
    assert.equal(await stage(id),'review');
    assert.equal(await stage(id),'review');
    assert.ok(original.updateTime.isEqual((await job(id).get()).updateTime));
    assert.equal((await job(id).collection('holds').get()).size,1);
  }
});
test('expired grant, number collision and changed seller settings require review',async()=>{
  const c=await customer();
  await c.grant();
  await doc('whatsappInvoicePermissions/'+c.customerId).update({expiresAt:Timestamp.fromMillis(1)});
  assert.equal(await stage(await sale(c)),'review');
  const d=await customer();
  await d.grant();
  const id=await sale(d);
  await doc('sales/collision').set({invoiceNo:(await doc('sales/'+id).get()).get('invoiceNo')});
  assert.equal(await stage(id),'review');
  const fresh=await sale(d);
  await doc('businessSettings/invoice').update({address:'New address'});
  assert.equal(await stage(fresh),'review');
});
