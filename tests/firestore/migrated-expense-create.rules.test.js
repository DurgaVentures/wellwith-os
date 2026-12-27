import {after,before,describe,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch} from 'firebase/firestore';
let env;
const finance=['super_admin','owner','manager','accounts'];
const oldExpense={expenseNo:'SYNTHETIC',expenseDate:'2026-12-24',businessUnit:'store',category:'Other',description:'Synthetic expense',totalAmount:100,paidAmount:100,outstandingAmount:0,supplierInvoiceNo:'',paymentReference:'',reviewStatus:'legacy_unreviewed'};
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of [...finance,'cashier','telecaller'])await setDoc(doc(db,'users',role),{status:'active',role});
  for(const id of ['edit','review','delete'])await setDoc(doc(db,'expenses',id),oldExpense);
  await setDoc(doc(db,'expenseSequences','20261224'),{lastSequence:1});
  await setDoc(doc(db,'cashierShifts','shift'),{status:'open',cashierUid:'cashier'});
  await setDoc(doc(db,'cashierShifts','active-control'),{status:'open',activeShiftId:'shift'});
 });
});
after(async()=>env?.cleanup());
describe('Retire direct expense creation and sequence allocation; preserve legacy edits and reviews',()=>{
 for(const role of finance)it(role+' can read but cannot allocate sequence or create expenses directly',async()=>{
  const db=env.authenticatedContext(role).firestore();
  await assertSucceeds(getDoc(doc(db,'expenses','edit')));await assertSucceeds(getDoc(doc(db,'expenseSequences','20261224')));
  await assertFails(setDoc(doc(db,'expenses','new_'+role),{...oldExpense,createdBy:role,createdAt:serverTimestamp()}));
  await assertFails(setDoc(doc(db,'expenseSequences','new_'+role),{lastSequence:1}));
  await assertFails(updateDoc(doc(db,'expenseSequences','20261224'),{lastSequence:2}));
 });
 it('cashier own active shift formerly valid petty cash direct create is denied, other staff denied',async()=>{
  const db=env.authenticatedContext('cashier').firestore();
  const petty={expenseNo:'PETTY-SYN',expenseDate:'2026-12-24',category:'Other',description:'Synthetic petty cash',recordedFrom:'cashier_shift',paymentMode:'Cash',status:'paid',reviewStatus:'awaiting_document',attachments:[],gstRate:0,gstAmount:0,itcEligible:false,cashierShiftId:'shift',totalAmount:100,amountEntered:100,taxableAmount:100,createdBy:'cashier',createdAt:serverTimestamp()};
  await assertFails(setDoc(doc(db,'expenses','petty'),petty));await assertFails(getDoc(doc(db,'expenses','edit')));
  const caller=env.authenticatedContext('telecaller').firestore();await assertFails(setDoc(doc(caller,'expenses','other'),oldExpense));await assertFails(getDoc(doc(caller,'expenseSequences','20261224')));
 });
 it('preserves authorized legacy edit, review history and delete permissions',async()=>{
  const db=env.authenticatedContext('accounts').firestore();
  await assertSucceeds(updateDoc(doc(db,'expenses','edit'),{description:'Corrected synthetic description',updatedAt:serverTimestamp(),updatedBy:'accounts'}));
  const batch=writeBatch(db);batch.update(doc(db,'expenses','review'),{reviewStatus:'rejected',reviewNote:'Synthetic review reason',reviewedAt:serverTimestamp(),reviewedBy:'accounts',updatedAt:serverTimestamp(),updatedBy:'accounts'});
  batch.set(doc(db,'expenseReviewHistory','history'),{expenseId:'review',action:'rejected',reason:'Synthetic review reason',createdAt:serverTimestamp(),createdBy:'accounts',createdByName:'Synthetic finance'});
  await assertSucceeds(batch.commit());await assertSucceeds(getDoc(doc(db,'expenseReviewHistory','history')));
  await assertSucceeds(deleteDoc(doc(db,'expenses','delete')));
 });
 it('preserves linked physical counter payouts and limits direct request access',async()=>{
  await env.withSecurityRulesDisabled(async ctx=>{const db=ctx.firestore();await setDoc(doc(db,'expenses','counter-paid'),{...oldExpense,recordedFrom:'cashier_shift',cashierShiftId:'shift',paymentMode:'Cash',supplierInvoiceNo:'PROOF'});await setDoc(doc(db,'expenses','legacy-counter'),{...oldExpense,recordedFrom:'cashier_shift'});await setDoc(doc(db,'staffCounterExpenseRequests','request'),{requesterUid:'cashier',status:'pending'});});
  const db=env.authenticatedContext('accounts').firestore();
  for(const id of ['counter-paid','legacy-counter']){
   await assertFails(deleteDoc(doc(db,'expenses',id)));
   await assertFails(updateDoc(doc(db,'expenses',id),{totalAmount:101,paidAmount:101,updatedAt:serverTimestamp(),updatedBy:'accounts'}));
  }
  await assertSucceeds(updateDoc(doc(db,'expenses','counter-paid'),{reviewStatus:'approved',reviewNote:'',reviewedAt:serverTimestamp(),reviewedBy:'accounts',updatedAt:serverTimestamp(),updatedBy:'accounts'}));
  for(const role of ['cashier','telecaller','accounts']){const user=env.authenticatedContext(role).firestore();await assertFails(getDoc(doc(user,'staffCounterExpenseRequests','request')));await assertFails(setDoc(doc(user,'staffCounterExpenseRequests','new'),{status:'paid'}));}
 });
});
