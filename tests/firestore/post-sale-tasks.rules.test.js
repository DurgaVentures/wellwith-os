import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch, increment } from 'firebase/firestore';

const projectId='wellwith-os-rules-test';
const rulesPath=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../firestore.rules');
let env;
before(async()=>{env=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync(rulesPath,'utf8'),host:'127.0.0.1',port:8080}})});
after(async()=>{await env?.cleanup()});
beforeEach(async()=>{
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    for(const [uid,role] of [['manager_1','manager'],['dispatch_1','dispatch'],['cashier_1','cashier'],['telecaller_1','telecaller'],['telecaller_2','telecaller']]) await setDoc(doc(db,'users',uid),{role,status:'active'});
    await setDoc(doc(db,'businessSettings','crmAssignment'),{enabled:false,defaultAssigneeUid:'',defaultAssigneeName:''});
    await setDoc(doc(db,'customers','customer_1'),{name:'Test Customer',mobile:'9876543210',mobileNormalized:'9876543210',status:'active'});
    await setDoc(doc(db,'sales','exhibition_sale'),{invoiceNo:'EX-2026-27/000001',channel:'exhibition',status:'completed',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',total:750,items:[]});
    await setDoc(doc(db,'sales','online_sale'),{invoiceNo:'ONL-2026-27/000001',channel:'online',status:'completed',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',total:750,items:[]});
    await setDoc(doc(db,'sales','store_sale'),{invoiceNo:'INV-1',channel:'store',status:'completed',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',total:750,items:[]});
    await setDoc(doc(db,'dispatchOrders','online_sale'),{saleId:'online_sale',invoiceNo:'ONL-2026-27/000001',status:'in_transit',recipientName:'Test Customer',recipientMobile:'9876543210',addressLine:'Address',city:'Mysuru',state:'Karnataka',pincode:'570001',postOffice:'Mysuru',postOfficeType:'HO',postOfficeDeliveryStatus:'Delivery',postOfficeCircle:'Karnataka',postOfficeRegion:'',postOfficeDivision:'',courier:'India Post',trackingNumber:'SP123',codAmount:0,shippingCharge:0,createdBy:'dispatch_1',updatedBy:'dispatch_1'});
    await setDoc(doc(db,'leads','post_sale_exhibition_sale'),taskLead({leadNo:'PS-EX-2026-27/000001',postSaleSaleId:'exhibition_sale',source:'POS Exhibition',assignedToUid:'telecaller_1',assignedTo:'Telecaller 1',createdBy:'manager_1'}));
  });
});
function taskLead(overrides={}) {
  const due=Timestamp.fromMillis(Date.now()+24*60*60*1000);
  return {leadNo:'PS-INV-1',postSaleSaleId:'exhibition_sale',name:'Test Customer',mobile:'9876543210',alternateMobile:'',email:'',address:'',city:'Mysuru',state:'Karnataka',pincode:'570001',postOffice:'',customerType:'retail',interest:'Sea Buckthorn Pulp',source:'POS Exhibition',stage:'follow_up',priority:'normal',assignedTo:'Cashier',assignedToUid:'cashier_1',followUpDate:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date(due.toMillis())),postSaleDueAt:due,postSaleTaskStatus:'pending',estimatedValue:750,notes:'Post-sale follow-up for invoice.',customerId:'customer_1',lostReason:'',createdAt:serverTimestamp(),createdBy:'cashier_1',updatedAt:serverTimestamp(),updatedBy:'cashier_1',...overrides};
}
describe('invoice-linked post-sale CRM follow-ups',()=>{
  it('creates an Exhibition task atomically against a completed Exhibition invoice',async()=>{
    const db=env.authenticatedContext('cashier_1').firestore();
    await assertSucceeds(setDoc(doc(db,'leads','post_sale_exhibition_sale'),taskLead({leadNo:'PS-EX-2026-27/000001',postSaleSaleId:'exhibition_sale'})));
  });
  it('creates an Online task only when the dispatch record is marked Delivered',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    const batch=writeBatch(db);
    batch.update(doc(db,'dispatchOrders','online_sale'),{status:'delivered',updatedBy:'dispatch_1',updatedAt:serverTimestamp()});
    batch.set(doc(db,'leads','post_sale_online_sale'),taskLead({leadNo:'PS-ONL-2026-27/000001',postSaleSaleId:'online_sale',source:'POS Online',customerType:'online',assignedTo:'Dispatch',assignedToUid:'dispatch_1',createdBy:'dispatch_1',updatedBy:'dispatch_1'}));
    await assertSucceeds(batch.commit());
  });
  it('rejects an Online task while the dispatch record is still in transit',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    await assertFails(setDoc(doc(db,'leads','post_sale_online_sale'),taskLead({leadNo:'PS-ONL-2026-27/000001',postSaleSaleId:'online_sale',source:'POS Online',customerType:'online',assignedTo:'Dispatch',assignedToUid:'dispatch_1',createdBy:'dispatch_1',updatedBy:'dispatch_1'})));
  });
  it('lets only the assigned telecaller read a post-sale task',async()=>{
    const own=env.authenticatedContext('telecaller_1').firestore();
    const other=env.authenticatedContext('telecaller_2').firestore();
    await assertSucceeds(getDoc(doc(own,'leads','post_sale_exhibition_sale')));
    await assertFails(getDoc(doc(other,'leads','post_sale_exhibition_sale')));
  });
  it('allows the assigned telecaller to append call history and complete the task',async()=>{
    const db=env.authenticatedContext('telecaller_1').firestore();
    const batch=writeBatch(db);const leadRef=doc(db,'leads','post_sale_exhibition_sale');const activityRef=doc(db,'leads','post_sale_exhibition_sale','activities','call_1');
    batch.set(activityRef,{type:'call',outcome:'answered',notes:'Customer understood product usage.',nextFollowUpDate:'',completedFollowUpDate:'',createdBy:'telecaller_1',createdByName:'Telecaller 1',createdAt:serverTimestamp()});
    batch.update(leadRef,{stage:'follow_up',followUpDate:'',postSaleTaskStatus:'completed',lastContactAt:serverTimestamp(),lastCallOutcome:'answered',lastCallActivityId:'call_1',callCount:increment(1),updatedAt:serverTimestamp(),updatedBy:'telecaller_1'});
    await assertSucceeds(batch.commit());
  });
  it('rejects post-sale task creation for a Store invoice',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    await assertFails(setDoc(doc(db,'leads','post_sale_store_sale'),taskLead({leadNo:'PS-INV-1',postSaleSaleId:'store_sale',source:'POS Store',assignedTo:'Dispatch',assignedToUid:'dispatch_1',createdBy:'dispatch_1',updatedBy:'dispatch_1'})));
  });
  it('allows Dispatch to check for a not-yet-created post-sale task',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    await assertSucceeds(getDoc(doc(db,'leads','post_sale_online_sale')));
  });
});
