import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';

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
    await setDoc(doc(db,'sales','exhibition_sale'),{invoiceNo:'EX-2026-27/000001',channel:'exhibition',status:'completed',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',total:750,items:[]});
    await setDoc(doc(db,'sales','online_sale'),{invoiceNo:'ONL-2026-27/000001',channel:'online',status:'completed',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',total:750,items:[]});
    await setDoc(doc(db,'dispatchOrders','online_sale'),{saleId:'online_sale',invoiceNo:'ONL-2026-27/000001',status:'in_transit',recipientName:'Test Customer',recipientMobile:'9876543210',addressLine:'Address',city:'Mysuru',state:'Karnataka',pincode:'570001',postOffice:'Mysuru',postOfficeType:'HO',postOfficeDeliveryStatus:'Delivery',postOfficeCircle:'Karnataka',postOfficeRegion:'',postOfficeDivision:'',courier:'India Post',trackingNumber:'SP123',codAmount:0,shippingCharge:0,createdBy:'dispatch_1',updatedBy:'dispatch_1'});
  });
});
function task(saleId,channel,uid,extra={}) {
  return {taskType:'post_sale_follow_up',saleId,invoiceNo:channel==='online'?'ONL-2026-27/000001':'EX-2026-27/000001',customerId:'customer_1',customerName:'Test Customer',customerMobile:'9876543210',sourceChannel:channel,dueAt:Timestamp.fromMillis(Date.now()+(channel==='online'?48:24)*60*60*1000),status:'pending',assignedToUid:uid,assignedToName:uid,productSummary:'Sea Buckthorn Pulp',saleTotal:750,createdAt:serverTimestamp(),createdBy:uid,updatedAt:serverTimestamp(),updatedBy:uid,...extra};
}
describe('invoice-linked post-sale tasks',()=>{
  it('allows an Exhibition sale to create one 24-hour task',async()=>{
    const db=env.authenticatedContext('manager_1').firestore();
    await assertSucceeds(setDoc(doc(db,'crmTasks','sale_exhibition_sale'),task('exhibition_sale','exhibition','manager_1')));
  });
  it('rejects an Online task until the linked dispatch order is Delivered',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    await assertFails(setDoc(doc(db,'crmTasks','sale_online_sale'),task('online_sale','online','dispatch_1',{deliveredAt:serverTimestamp(),deliveredBy:'dispatch_1'})));
  });
  it('creates the Online task atomically with the manual Delivered update',async()=>{
    const db=env.authenticatedContext('dispatch_1').firestore();
    const batch=writeBatch(db);
    batch.update(doc(db,'dispatchOrders','online_sale'),{status:'delivered',updatedBy:'dispatch_1',updatedAt:serverTimestamp()});
    batch.set(doc(db,'crmTasks','sale_online_sale'),task('online_sale','online','dispatch_1',{deliveredAt:serverTimestamp(),deliveredBy:'dispatch_1'}));
    await assertSucceeds(batch.commit());
  });
  it('lets only the assigned telecaller read the task',async()=>{
    await env.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'crmTasks','sale_exhibition_sale'),task('exhibition_sale','exhibition','telecaller_1'));});
    const own=env.authenticatedContext('telecaller_1').firestore();
    const other=env.authenticatedContext('telecaller_2').firestore();
    await assertSucceeds(getDoc(doc(own,'crmTasks','sale_exhibition_sale')));
    await assertFails(getDoc(doc(other,'crmTasks','sale_exhibition_sale')));
  });
  it('rejects a task for Store sales',async()=>{
    await env.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'sales','store_sale'),{invoiceNo:'INV-1',channel:'store',status:'completed',customerId:'customer_1'});});
    const db=env.authenticatedContext('manager_1').firestore();
    const t={...task('store_sale','exhibition','manager_1'),invoiceNo:'INV-1'};
    await assertFails(setDoc(doc(db,'crmTasks','sale_store_sale'),t));
  });
});
