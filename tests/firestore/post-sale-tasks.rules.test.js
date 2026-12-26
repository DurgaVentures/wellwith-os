import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch, arrayUnion } from 'firebase/firestore';

const projectId='wellwith-os-rules-test';
const rulesPath=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../firestore.rules');
let env;
before(async()=>{env=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync(rulesPath,'utf8'),host:'127.0.0.1',port:8080}})});
after(async()=>{await env?.cleanup()});
beforeEach(async()=>{
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    for(const [uid,role] of [['manager_1','manager'],['dispatch_1','dispatch'],['telecaller_1','telecaller'],['telecaller_2','telecaller']]) await setDoc(doc(db,'users',uid),{role,status:'active'});
    await setDoc(doc(db,'businessSettings','crmAssignment'),{enabled:false,defaultAssigneeUid:'',defaultAssigneeName:''});
    await setDoc(doc(db,'customers','customer_1'),{name:'Test Customer',mobile:'9876543210',mobileNormalized:'9876543210',status:'active'});
    await setDoc(doc(db,'sales','online_sale'),{invoiceNo:'ONL-2026-27/000001',channel:'online',status:'completed',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',total:750,items:[]});
    await setDoc(doc(db,'sales','exhibition_sale'),{invoiceNo:'EX-2026-27/000001',channel:'exhibition',status:'completed',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',total:750,items:[],crmFollowUp:{sourceChannel:'exhibition',dueAt:Timestamp.fromMillis(Date.now()+24*60*60*1000),status:'pending',assignedToUid:'telecaller_1',assignedToName:'Telecaller 1',createdAt:Timestamp.now(),createdBy:'manager_1',callHistory:[]}});
    await setDoc(doc(db,'sales','store_sale'),{invoiceNo:'INV-1',channel:'store',status:'completed',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',total:750,items:[]});
    await setDoc(doc(db,'dispatchOrders','online_sale'),{saleId:'online_sale',invoiceNo:'ONL-2026-27/000001',status:'in_transit',recipientName:'Test Customer',recipientMobile:'9876543210',addressLine:'Address',city:'Mysuru',state:'Karnataka',pincode:'570001',postOffice:'Mysuru',postOfficeType:'HO',postOfficeDeliveryStatus:'Delivery',postOfficeCircle:'Karnataka',postOfficeRegion:'',postOfficeDivision:'',courier:'India Post',trackingNumber:'SP123',codAmount:0,shippingCharge:0,createdBy:'dispatch_1',updatedBy:'dispatch_1'});
  });
});
function onlineFollowUp(uid) {
  return {sourceChannel:'online',dueAt:Timestamp.fromMillis(Date.now()+48*60*60*1000),deliveredAt:serverTimestamp(),deliveredBy:uid,status:'pending',assignedToUid:uid,assignedToName:uid,productSummary:'Sea Buckthorn Pulp',saleTotal:750,createdAt:serverTimestamp(),createdBy:uid,callHistory:[]};
}
describe('invoice-embedded post-sale follow-ups',()=>{
  it('creates the Online follow-up only with the manual Delivered update',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    const batch=writeBatch(db);
    batch.update(doc(db,'dispatchOrders','online_sale'),{status:'delivered',updatedBy:'dispatch_1',updatedAt:serverTimestamp()});
    batch.update(doc(db,'sales','online_sale'),{crmFollowUp:onlineFollowUp('dispatch_1'),updatedBy:'dispatch_1',updatedAt:serverTimestamp()});
    await assertSucceeds(batch.commit());
  });
  it('rejects an Online follow-up before the dispatch order is Delivered',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    await assertFails(updateDoc(doc(db,'sales','online_sale'),{crmFollowUp:onlineFollowUp('dispatch_1'),updatedBy:'dispatch_1',updatedAt:serverTimestamp()}));
  });
  it('lets only the assigned telecaller read an Exhibition follow-up invoice',async()=>{
    const own=env.authenticatedContext('telecaller_1').firestore();
    const other=env.authenticatedContext('telecaller_2').firestore();
    await assertSucceeds(getDoc(doc(own,'sales','exhibition_sale')));
    await assertFails(getDoc(doc(other,'sales','exhibition_sale')));
  });
  it('denies the formerly valid assigned telecaller direct call history and completion; callable-only',async()=>{
    const db=env.authenticatedContext('telecaller_1').firestore();
    await assertFails(updateDoc(doc(db,'sales','exhibition_sale'),{
      'crmFollowUp.status':'completed','crmFollowUp.lastCallOutcome':'answered',
      'crmFollowUp.lastCallNotes':'Customer understood product usage.',
      'crmFollowUp.lastContactAt':serverTimestamp(),
      'crmFollowUp.callHistory':arrayUnion({outcome:'answered',notes:'Customer understood product usage.',actorUid:'telecaller_1',createdAt:Timestamp.now()}),
      'crmFollowUp.completedAt':serverTimestamp(),'crmFollowUp.completedBy':'telecaller_1',
      updatedAt:serverTimestamp(),updatedBy:'telecaller_1'
    }));
  });
  it('rejects an automatic post-sale task on a Store invoice',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    await assertFails(updateDoc(doc(db,'sales','store_sale'),{crmFollowUp:onlineFollowUp('dispatch_1'),updatedBy:'dispatch_1',updatedAt:serverTimestamp()}));
  });
});
