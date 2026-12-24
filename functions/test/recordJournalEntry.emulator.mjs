import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordJournalEntry,chartOfAccounts}=await import('../lib/books/recordJournalEntry.js');
initializeApp({projectId:'demo-journal-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['accounts','accounts','active'],['owner','owner','active'],['manager','manager','active'],['inactive','accounts','inactive']])await db.doc('users/'+uid).set({role,status});
const run=(data,uid='accounts')=>recordJournalEntry.run({data,auth:uid?{uid}:undefined});
const lines=[{accountCode:'6000',debit:10.12,credit:0,memo:'SYN expense'},{accountCode:'1000',debit:0,credit:10.12,memo:'SYN cash'}];
const input=(extra={})=>({requestId:randomUUID(),entryDate:'2026-12-23',reference:'SYN',description:'Synthetic journal',lines,...extra});
test('exact account chart and authorized financial role, rejected malformed/unbalanced entries',async()=>{
 assert.equal(chartOfAccounts.size,32);assert.equal(chartOfAccounts.get('3000').name,"Owner's Capital");
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['manager','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({entryDate:'2026-02-30'}),input({description:' '}),input({lines:[{...lines[0],debit:10.13},lines[1]]}),input({lines:[{...lines[0],debit:10.121},lines[1]]}),input({lines:[{...lines[0],credit:1},lines[1]]}),input({lines:[{...lines[0],debit:-1},lines[1]]}),input({lines:[{...lines[0],accountCode:'9999'},lines[1]]}),input({lines:[{...lines[0],accountName:'Forged'},lines[1]]})])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.equal((await db.collection('journalEntries').get()).size,0);
});
test('atomic idempotent balanced journal, canonical account names and no operational mutations',async()=>{
 const d=input(),rr=await Promise.all([run(d),run(d)]);
 assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].id,rr[1].id);
 const v=(await db.doc('journalEntries/'+rr[0].id).get()).data();assert.equal(v.totalDebit,10.12);assert.equal(v.totalCredit,10.12);assert.equal(v.status,'posted');assert.equal(v.source,'manual');assert.equal(v.lines[0].accountName,'Rent Expense');assert.equal(v.lines[1].accountType,'Asset');assert.equal(v.createdBy,'accounts');
 assert.equal((await db.collection('journalEntries').get()).size,1);assert.equal((await db.collection('cashierShifts').get()).size,0);
 await assert.rejects(run({...d,description:'Changed'}),{code:'already-exists'});
});
test('zero-value lines omitted, entry remains exactly balanced',async()=>{
 const d=input({lines:[{accountCode:'1000',debit:0,credit:0,memo:''},...lines]});const rr=await run(d,'owner');const v=(await db.doc('journalEntries/'+rr.id).get()).data();assert.equal(v.lines.length,2);assert.equal(v.totalDebit,v.totalCredit);
});
