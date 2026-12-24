import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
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
process.env.WHATSAPP_APP_SECRET='synthetic-consent';
const {whatsappWebhook}=await import('../lib/whatsapp/webhook.js');
const {WHATSAPP_BUSINESS_ACCOUNT_ID:account}=await import('../lib/whatsapp/templateSync.js');
async function signed(waId,wamid,text,age=1000,waba=account){
  const rawBody=Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{id:waba,changes:[
    {field:'messages',value:{metadata:{phone_number_id:'demo-invoice-line'},messages:[{
      from:waId,id:wamid,type:'text',text:{body:text},timestamp:String(Math.floor((Date.now()-age)/1000))
    }]}}]}]}));
  const signature='sha256='+createHmac('sha256',process.env.WHATSAPP_APP_SECRET).update(rawBody).digest('hex');
  let status;
  await whatsappWebhook({method:'POST',rawBody,get:()=>signature},{status(n){status=n;return this},send(){}});
  assert.equal(status,200);
}
let serial=0;
async function customer(text=optIn,age=1000) {
  const customerId = 'c'+(++serial), mobile = String(9000000000+serial);
  const waId = '91'+mobile, wamid = 'wamid.'+customerId, messageId = hash(wamid);
  const message = doc('whatsappConversations/'+hash(waId)+'/messages/'+messageId);
  await doc('customers/'+customerId).set({mobileNormalized:mobile,mobile:'+91 '+mobile,status:'active'});
  await signed(waId,wamid,text,age);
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

import {reviewOriginal,simulateReply} from '../lib/whatsapp/invoiceOutbox.js';
async function threadFixture(c) {
  const thread=c.message.parent;
  const base=(await c.message.get()).data();
  const send=async(wamid,content,extra={})=>{
    const id=hash(wamid);
    await thread.doc(id).create({...base,wamid,type:content.type,content,createdAt:stamp(),...extra});
    return (uid='owner')=>simulateReply(app,uid,thread.parent.id,id);
  };
  return send;
}
test('bounded owner review renders saved total, no permission edits, STOP overrides held original',async()=>{
  const c=await customer();
  const request=()=>simulateReply(app,'owner',c.message.parent.parent.id,c.message.id);
  assert.equal(await request(),'permission-review');
  assert.equal(await request(),'duplicate');
  assert.equal((await doc('whatsappInvoicePermissions/'+c.customerId).get()).exists,false);
  await c.grant();
  const id=await sale(c);
  assert.equal(await stage(id),'held');
  const review=await reviewOriginal(app,'admin',id);
  assert.equal(review.preview.total,105.21);
  assert.equal(JSON.stringify(review).includes(c.mobile),false);
  for(const uid of ['caller','off','']) await assert.rejects(reviewOriginal(app,uid,id),/Denied/);
  const {compile}=await import('svelte/compiler');
  const {readFile,writeFile,mkdtemp,unlink,rmdir}=await import('node:fs/promises');
  const {render}=await import('svelte/server');
  const source=await readFile('../src/modules/whatsapp/InvoiceReviewSimulation.svelte','utf8');
  const {js}=compile(source,{generate:'server',filename:'InvoiceReviewSimulation.svelte'});
  const dir=await mkdtemp('./test/.review-');
  const file=dir+'/component.mjs';
  await writeFile(file,js.code);
  try {
    const component=(await import('../'+file)).default;
    const html=review=>render(component,{props:{review}}).body;
    assert.doesNotMatch(html(null),/Invoice delivery/);
    assert.match(html(review),/₹105.21/);
    assert.match(html(review),/90 days. No marketing.*STOP/);
    assert.doesNotMatch(html(review),/input|<button|PRIVATE|900000/);
    await signed('91'+c.mobile,'wamid.stop',' STOP ');
    const stop=(uid='owner')=>simulateReply(app,uid,c.message.parent.parent.id,hash('wamid.stop'));
    assert.equal((await reviewOriginal(app,'owner',id)).permission,'Opted out');
    await assert.rejects(stop('caller'),/Denied/);
    assert.equal(await stop(),'suppressed');
    const blocked=await reviewOriginal(app,'owner',id);
    assert.match(html(blocked),/Opted out/);
    assert.doesNotMatch(html(blocked),/105.21/);
    assert.equal(await stage(id),'review');
    await assert.rejects(c.grant('owner',1),/Opt-out/);
  } finally {await unlink(file);await rmdir(dir)}
});
test('exact keyword, one simulated handoff and no legacy button inference',async()=>{
  const c=await customer(),send=await threadFixture(c);
  const text=async(value)=>send(value,{type:'text',text:value});
  for(const v of ['yes','help','invoice help please']) assert.equal(await (await text(v))(),'unmatched');
  const help=await text(' Invoice HELP ');
  assert.equal(await help(),'support');
  assert.equal(await help(),'duplicate');
  const legacy=await send('unlinked',{type:'button',text:'Help',payload:'invoice_help_v1'});
  assert.equal(await legacy(),'unmatched');
});
test('90 days from signed customer request, no retroactive grant, no legacy or automatic renewal',async()=>{
  const c=await customer(),waId='91'+c.mobile;
  const ref=doc('whatsappInvoicePermissions/'+c.customerId);
  const early=await sale(c);
  assert.equal((await ref.get()).exists,false);
  await c.grant();
  const g=(await ref.get()).data();
  assert.equal(g.expiresAt.toMillis()-g.verifiedAt.toMillis(),90*86400000);
  assert.equal(g.source,'signed-webhook');
  assert.equal(await stage(early),'review');
  assert.equal(await stage(await sale(c)),'held');
  await signed(waId,'wamid.again','Yes');
  assert.equal((await ref.get()).get('revision'),1);
  await signed(waId,'wamid.foreign',optIn,1000,'wrong');
  const renew=wamid=>recordPermission(app,'owner',{customerId:c.customerId,revision:1,action:'grant',messageId:hash(wamid)});
  await assert.rejects(renew('wamid.foreign'),/explicit/);
  await c.message.parent.doc(hash('wamid.historical')).create({
    ...(await c.message.get()).data(),wamid:'wamid.historical',createdAt:stamp()});
  await assert.rejects(renew('wamid.historical'),/explicit/);
  await new Promise(resolve=>setTimeout(resolve,1100));
  await signed(waId,'wamid.renew',optIn,0);
  assert.equal((await ref.get()).get('revision'),1);
  // Provider timestamps have one-second granularity. Require a strictly newer request.
  assert.equal(await renew('wamid.renew'),2);
  assert.equal((await ref.collection('history').get()).size,2);
  await signed(waId,'wamid.withdraw','STOP INVOICES');
  await signed(waId,'wamid.withdraw','STOP INVOICES');
  assert.equal((await doc('whatsappInvoiceIntake/'+hash('wamid.withdraw')).get()).get('kind'),'withdrawal');
  assert.equal(await stage(await sale(c)),'review');
});
