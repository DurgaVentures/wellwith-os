import { after,before,beforeEach,describe,it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment,assertSucceeds,assertFails } from '@firebase/rules-unit-testing';
import { collection,doc,getDoc,getDocs,query,serverTimestamp,setDoc,where,addDoc,updateDoc,arrayUnion,deleteDoc } from 'firebase/firestore';
const projectId='wellwith-os-announcements-test',rulesPath=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../firestore.rules');
const staffUid='notice_staff_01',hrUid='notice_hr_01',managerUid='notice_manager_01',ownerUid='notice_owner_01',rootUid='notice_root_01';let env;
const announcement=(overrides={})=>({recordType:'announcement',title:'Store update',body:'Please note the updated store timings.',category:'General',priority:'normal',status:'published',expiryDate:'2027-12-31',readBy:[],createdBy:hrUid,updatedBy:hrUid,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),...overrides});
before(async()=>{env=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync(rulesPath,'utf8'),host:'127.0.0.1',port:8080}});});
after(async()=>{await env?.cleanup();});
beforeEach(async()=>{await env.clearFirestore();await env.withSecurityRulesDisabled(async ctx=>{const db=ctx.firestore();await setDoc(doc(db,'users',staffUid),{role:'cashier',status:'active'});await setDoc(doc(db,'users',hrUid),{role:'hr',status:'active'});await setDoc(doc(db,'users',managerUid),{role:'manager',status:'active'});await setDoc(doc(db,'users',ownerUid),{role:'owner',status:'active'});await setDoc(doc(db,'users',rootUid),{role:'super_admin',status:'active'});await setDoc(doc(db,'announcements','notice_public'),announcement());await setDoc(doc(db,'announcements','notice_draft'),announcement({status:'draft',title:'Draft notice'}));await setDoc(doc(db,'announcements','notice_archived'),announcement({status:'archived',title:'Archived notice',readBy:[staffUid],archivedBy:hrUid,archivedAt:serverTimestamp(),archiveReceiptId:'fixture_receipt'}));await setDoc(doc(db,'announcementArchiveReceipts','fixture_receipt'),{recordType:'announcementArchiveReceipt',actorUid:hrUid,noticeId:'notice_archived'});});});
describe('Employee announcement security',()=>{
 it('allows active staff to query published notices only',async()=>{const db=env.authenticatedContext(staffUid).firestore();const snap=await assertSucceeds(getDocs(query(collection(db,'announcements'),where('recordType','==','announcement'),where('status','==','published'))));assert.deepEqual(snap.docs.map(d=>d.id),['notice_public']);});
 it('denies staff queries that could include drafts',async()=>{const db=env.authenticatedContext(staffUid).firestore();await assertFails(getDocs(query(collection(db,'announcements'),where('recordType','==','announcement'))));});
 it('denies direct publishing for HR, managers and staff',async()=>{const hr=env.authenticatedContext(hrUid).firestore();await assertFails(addDoc(collection(hr,'announcements'),announcement({createdBy:hrUid,updatedBy:hrUid})));const manager=env.authenticatedContext(managerUid).firestore();await assertFails(addDoc(collection(manager,'announcements'),announcement({createdBy:managerUid,updatedBy:managerUid})));const staff=env.authenticatedContext(staffUid).firestore();await assertFails(addDoc(collection(staff,'announcements'),announcement({createdBy:staffUid,updatedBy:staffUid})));});
 it('denies the previously valid direct own acknowledgement',async()=>{const db=env.authenticatedContext(staffUid).firestore();await assertFails(updateDoc(doc(db,'announcements','notice_public'),{readBy:arrayUnion(staffUid)}));await assertFails(updateDoc(doc(db,'announcements','notice_public'),{readBy:arrayUnion('other_staff')}));await assertFails(updateDoc(doc(db,'announcements','notice_public'),{readBy:arrayUnion(staffUid)}));});
 it('denies cached client delete and direct edits for every role, including HR, Owner and Super Admin',async()=>{
  for(const uid of [staffUid,managerUid,hrUid,ownerUid,rootUid]){
   const db=env.authenticatedContext(uid).firestore();
   await assertFails(updateDoc(doc(db,'announcements','notice_public'),{status:'archived'}));
   for(const id of ['notice_public','notice_draft','notice_archived'])await assertFails(deleteDoc(doc(db,'announcements',id)));
  }
 });
 it('archived notice remains readable by authorized management only and retains acknowledgement',async()=>{
   const staff=env.authenticatedContext(staffUid).firestore(),manager=env.authenticatedContext(managerUid).firestore();
   await assertFails(getDoc(doc(staff,'announcements','notice_archived')));
   await assertFails(getDoc(doc(manager,'announcements','notice_archived')));
   for(const uid of [hrUid,ownerUid,rootUid]){
    const db=env.authenticatedContext(uid).firestore(),saved=await assertSucceeds(getDoc(doc(db,'announcements','notice_archived')));
    assert.equal(saved.data().status,'archived');assert.deepEqual(saved.data().readBy,[staffUid]);
   }
 });
 it('denies any browser read/write/delete of server-only archive receipts',async()=>{
  for(const uid of [staffUid,managerUid,hrUid,ownerUid,rootUid]){
   const db=env.authenticatedContext(uid).firestore(),receipt=doc(db,'announcementArchiveReceipts','fixture_receipt');
   await assertFails(getDoc(receipt));await assertFails(updateDoc(receipt,{actorUid:uid}));await assertFails(deleteDoc(receipt));
   await assertFails(setDoc(doc(db,'announcementArchiveReceipts','forged'),{actorUid:uid}));
  }
 });
 it('denies staff acknowledgements on unpublished notices',async()=>{const db=env.authenticatedContext(staffUid).firestore();await assertFails(updateDoc(doc(db,'announcements','notice_draft'),{readBy:arrayUnion(staffUid)}));});
});
