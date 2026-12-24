import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore, Timestamp} from 'firebase-admin/firestore';
import {previewInvoiceDelivery, projectDelivery} from '../lib/whatsapp/invoiceDelivery.js';

assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18492');
const app = initializeApp({projectId:'demo-wa-invoice'});
const db = getFirestore(app);
after(()=>db.terminate());
const preview = id => previewInvoiceDelivery(app,id);
const number = '9000000000';
const profile = {mobile:number,mobileNormalized:number,status:'active'};
const customer = db.doc('customers/demo');
const consent = db.doc('whatsappInvoicePermissions/demo');
const jobs = db.collection('whatsappInvoicePreviews');
const now = Date.now();
const time = offset => Timestamp.fromMillis(now+offset);
const grant = {scope:'whatsapp_invoice_pdf',customerId:'demo',waId:'91'+number,
  state:'granted',verifiedAt:time(-5000),grantedAt:time(-4000),expiresAt:time(3600000),evidenceId:'demo'};
const sale = {status:'completed',channel:'store',invoiceNo:'TEST/01',invoiceSequenceId:'store_test',
  invoiceSequenceNumber:1,invoiceIssuedAt:time(-2000),customerId:'demo',customerMobile:number,
  items:[{productName:'Fixture',quantity:1,lineTotal:15}],currency:'INR',total:15};
const save = (id,patch) => db.doc('sales/'+id).set({...sale,...patch});

test('reject incomplete, anonymous, stale identity and absent or revoked permission',async()=>{
  await customer.set(profile);
  await save('walkin',{customerId:null,customerMobile:''});
  assert.equal(await preview('walkin'),'no-recipient');
  for (const patch of [{status:'cancelled'},{channel:'unknown'},{invoiceNo:''},{total:0},{items:[]}]) {
    await save('invalid',patch);
    assert.equal(await preview('invalid'),'incomplete');
  }
  await save('blocked',{});
  assert.equal(await preview('blocked'),'permission-required');
  for (const patch of [{state:'revoked'},{scope:'marketing'},{waId:'919000000001'},
      {expiresAt:time(-1)},{verifiedAt:null},{grantedAt:time(-1000)},{revokedAt:time(-30)}]) {
    await consent.set({...grant,...patch});
    assert.equal(await preview('blocked'),'permission-required');
  }
  await consent.set(grant);
  await customer.update({mobile:'9000000001'});
  assert.equal(await preview('blocked'),'identity-review');
  await customer.set(profile);
  const alias = db.doc('customers/legacy');
  await alias.set({mobile:'+91 '+number});
  assert.equal(await preview('blocked'),'identity-review');
  await alias.delete();
  assert.equal((await jobs.get()).size,0);
});
test('concurrent events create one held preview, correction cannot replace it',async()=>{
  await customer.set(profile);
  await consent.set(grant);
  for (const channel of ['store','online','b2b','exhibition']) {
    await save(channel,{channel,invoiceNo:channel+'/01',invoiceSequenceId:channel+'_test'});
    const results = await Promise.all([preview(channel),preview(channel)]);
    assert.deepEqual(results.sort(),['duplicate','held']);
    const ref = jobs.doc(channel);
    const first = (await ref.get()).data();
    assert.equal(first.state,'held');
    assert.equal(first.invoiceNo,channel+'/01');
    assert.equal(JSON.stringify(first).includes(number),false);
    await db.doc('sales/'+channel).update({total:16});
    assert.equal(await preview(channel),'review');
    assert.deepEqual((await ref.get()).data(),first);
  }
  assert.equal((await jobs.get()).size,4);
  await consent.update({state:'revoked'});
  assert.equal(await preview('online'),'permission-required');
  for (const name of ['whatsappConversations','whatsappMessages','inventoryMovements','payments'])
    assert.equal((await db.collection(name).get()).size,0);
});
test('late or repeated status does not undo delivery',()=>{
  assert.equal(projectDelivery('delivered','failed'),'delivered');
  assert.equal(projectDelivery('read','sent'),'read');
  assert.equal(projectDelivery('sent','sent'),'sent');
  assert.equal(projectDelivery('uncertain','delivered'),'delivered');
});
