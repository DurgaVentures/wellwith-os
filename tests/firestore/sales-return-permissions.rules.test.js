import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc } from 'firebase/firestore';

const projectId = 'wellwith-os-sales-return-rules-test';
const rulesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firestore.rules');
let env;
before(async () => { env = await initializeTestEnvironment({ projectId, firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: '127.0.0.1', port: 8080 } }); });
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db=ctx.firestore();
    await setDoc(doc(db,'users','root'),{role:'super_admin',status:'active'});
    await setDoc(doc(db,'sales','sale1'),{invoiceNo:'INV-1',total:1000,paidAmount:1000,creditNoteAmount:0,balanceDue:0,netBalanceDue:0,customerCreditBalance:0,paymentStatus:'paid',createdBy:'root'});
    await setDoc(doc(db,'customerCreditNotes','cn1'),{saleId:'sale1',createdBy:'root',productId:'p1',totalAmount:100,quantity:1});
  });
});
describe('sales return credit-note permission',()=>{
  it('allows Super Admin to atomically update a sale with its per-product credit-note total',async()=>{
    const db=env.authenticatedContext('root').firestore();
    await assertSucceeds(updateDoc(doc(db,'sales','sale1'),{
      creditNoteAmount:100,balanceDue:0,netBalanceDue:0,customerCreditBalance:0,
      paymentStatus:'paid',lastCreditNoteId:'cn1',creditNoteByProduct:{p1:100},
      updatedAt:new Date(),updatedBy:'root'
    }));
  });
  it('rejects a per-product credit amount below the linked credit note',async()=>{
    const db=env.authenticatedContext('root').firestore();
    await assertFails(updateDoc(doc(db,'sales','sale1'),{
      creditNoteAmount:100,balanceDue:0,netBalanceDue:0,customerCreditBalance:0,
      paymentStatus:'paid',lastCreditNoteId:'cn1',creditNoteByProduct:{p1:50},
      updatedAt:new Date(),updatedBy:'root'
    }));
  });
});
