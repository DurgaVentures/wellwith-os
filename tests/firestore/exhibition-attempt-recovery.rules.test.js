import {before,after,beforeEach,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {collection,doc,getDoc,getDocs,query,where,setDoc,runTransaction,serverTimestamp,Timestamp} from 'firebase/firestore';
let env;
const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
const a='expo_'+ 'a'.repeat(64),b='expo_'+ 'b'.repeat(64),c='expo_'+ 'c'.repeat(64),d='expo_'+ 'd'.repeat(64),e='expo_'+ 'e'.repeat(64),f='expo_'+ 'f'.repeat(64),g='expo_'+ '1'.repeat(64),h='expo_'+ '2'.repeat(64),i='expo_'+ '3'.repeat(64),j='expo_'+ '4'.repeat(64),fp='9'.repeat(64);
const eventId='karavali-fixture',drawerId='own-drawer',invoiceNo='EX-2026-27/000001';
before(async()=>{env=await initializeTestEnvironment({projectId:'demo-exhibition-attempt-recovery',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:Number(process.env.FIRESTORE_RULES_TEST_PORT||8080)}});});
after(async()=>env?.cleanup());
const actor=(uid='tele')=>env.authenticatedContext(uid).firestore();
const attempt=(uid='tele',status='prepared',extra={})=>({uid,eventId,drawerId,status,fingerprint:fp,intent:{paymentMode:'UPI',requestedSaleDate:today,heldBillId:'',amountPaise:20000},...extra});
const sale=(id,extra={})=>({invoiceNo,channel:'exhibition',transactionChannel:'exhibition',status:'completed',createdBy:'tele',total:200,paymentMode:'UPI',paymentStatus:'paid',saleDate:today,exhibitionScopeVersion:1,exhibitionId:eventId,exhibitionName:'Synthetic exhibition',exhibitionVenue:'Venue',exhibitionCity:'City',exhibitionState:'Karnataka',cashierShiftId:drawerId,exhibitionAttemptId:id,exhibitionAttemptFingerprint:fp,...extra});
beforeEach(async()=>{await env.clearFirestore();await env.withSecurityRulesDisabled(async cxt=>{const db=cxt.firestore();
 for(const [uid,role,status] of [['tele','telecaller','active'],['other','telecaller','active'],['disabled','telecaller','inactive'],['marketing','marketing','active'],['cashier','cashier','active']])await setDoc(doc(db,'users',uid),{role,status});
 await setDoc(doc(db,'exhibitionEvents',eventId),{eventName:'Synthetic exhibition',city:'City',venue:'Venue',state:'Karnataka',status:'active',stockScopeVersion:1,startDate:today,endDate:today,executionStartAt:Timestamp.fromMillis(Date.now()-3600000),executionEndAt:Timestamp.fromMillis(Date.now()+3600000),staffUids:['tele']});
 await setDoc(doc(db,'exhibitionCashierControls',eventId),{eventId,status:'open',activeShiftId:drawerId});
 await setDoc(doc(db,'cashierShifts',drawerId),{eventId,status:'open',cashierUid:'tele'});
 await setDoc(doc(db,'invoiceSequences','exhibition_2026_27'),{series:'exhibition',financialYear:'2026-27',lastNumber:0,lastSaleId:'',lastInvoiceNo:'',createdBy:'tele',updatedBy:'tele'});
 for(const [id,data] of [[a,attempt()],[b,attempt('other')],[c,attempt('tele','cancelled')],[d,attempt('tele','prepared',{fingerprint:'bad'})],[e,attempt('tele','prepared')],[f,attempt('tele','committed',{saleId:f,invoiceNo})],[g,attempt('tele','committed',{saleId:g,invoiceNo})],[h,attempt('disabled')],[i,attempt('marketing')],[j,attempt('tele','prepared',{eventId:''})]])await setDoc(doc(db,'exhibitionPosAttempts',id),data);
 await setDoc(doc(db,'sales',e),sale(e)); // contradictory prepared receipt and existing bill
 await setDoc(doc(db,'sales',f),sale(f));
 await setDoc(doc(db,'sales',g),sale(g,{exhibitionAttemptFingerprint:'0'.repeat(64)}));
 await setDoc(doc(db,'sales','private-bill'),sale('private-bill'));
 });});
it('same original UPI attempt transaction reads missing invoice and commits one sequence/sale/receipt; retry returns original',async()=>{
 const db=actor();
 const commit=()=>runTransaction(db,async tx=>{
  const receipt=doc(db,'exhibitionPosAttempts',a),bill=doc(db,'sales',a),sequence=doc(db,'invoiceSequences','exhibition_2026_27');
  const [r,old]=await Promise.all([tx.get(receipt),tx.get(bill)]);
  if(old.exists()){assert.equal(r.data().status,'committed');assert.equal(old.data().invoiceNo,invoiceNo);return old.data().invoiceNo;}
  const [event,control,shift,seq]=await Promise.all([tx.get(doc(db,'exhibitionEvents',eventId)),tx.get(doc(db,'exhibitionCashierControls',eventId)),tx.get(doc(db,'cashierShifts',drawerId)),tx.get(sequence)]);
  assert.equal(event.data().status,'active');assert.equal(control.data().activeShiftId,drawerId);assert.equal(shift.data().cashierUid,'tele');assert.equal(seq.data().lastNumber,0);
  tx.update(sequence,{lastNumber:1,lastSaleId:a,lastInvoiceNo:invoiceNo,updatedBy:'tele'});
  tx.set(bill,{...sale(a),invoiceSequenceId:'exhibition_2026_27',invoiceSequenceNumber:1});
  tx.update(receipt,{status:'committed',saleId:a,invoiceNo,committedAt:serverTimestamp()});
  return invoiceNo;
 });
 assert.equal(await assertSucceeds(commit()),invoiceNo);
 assert.equal(await assertSucceeds(commit()),invoiceNo);
 await env.withSecurityRulesDisabled(async ctx=>{const db=ctx.firestore();assert.equal((await getDoc(doc(db,'invoiceSequences','exhibition_2026_27'))).data().lastNumber,1);assert.equal((await getDoc(doc(db,'exhibitionPosAttempts',a))).data().status,'committed');});
});
it('only exact own prepared absent invoice or exact committed invoice readable, not foreign/arbitrary/list/cancelled/contradictory',async()=>{
 const db=actor();
 assert.equal((await assertSucceeds(getDoc(doc(db,'sales',a)))).exists(),false);
 assert.equal((await assertSucceeds(getDoc(doc(db,'sales',f)))).data().invoiceNo,invoiceNo);
 for(const id of [b,c,d,e,g,j,'private-bill','arbitrary-missing','expo_'+ '0'.repeat(64)])await assertFails(getDoc(doc(db,'sales',id)));
 await assertFails(getDoc(doc(actor('other'),'sales',a)));
 await assertFails(getDoc(doc(actor('disabled'),'sales',h)));
 await assertFails(getDoc(doc(actor('marketing'),'sales',i)));
 await assertFails(getDocs(collection(db,'sales')));
 await assertFails(getDocs(query(collection(db,'sales'),where('createdBy','==','tele'))));
 await assertSucceeds(getDoc(doc(actor('cashier'),'sales','private-bill')));
});
