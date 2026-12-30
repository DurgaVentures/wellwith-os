import {deploymentBatches} from '../../scripts/deploy-functions-serial.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {manageExpenseCategories}=await import('../lib/expenses/manageExpenseCategories.js');
initializeApp({projectId:'demo-exp-cat-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['owner','owner','active'],['manager','manager','active'],['accounts','accounts','active'],['admin','super_admin','active'],['cashier','cashier','active'],['inactive','accounts','inactive']])await db.doc('users/'+uid).set({role,status});
const run=(data,uid='accounts')=>manageExpenseCategories.run({auth:uid?{uid}:undefined,data});
const add=(name,businessUnit='general')=>({action:'addCategory',name,businessUnit});
test('finance category writes require exact existing active roles, no data write on denial',async()=>{
 await assert.rejects(run(add('Fuel'),''),{code:'unauthenticated'});
 for(const uid of ['cashier','inactive','missing'])await assert.rejects(run(add('Fuel'),uid),{code:'permission-denied'});
 for(const input of [add('x'),add('Hi','fake'),{action:'deleteCategory',categoryId:'x'}])await assert.rejects(run(input),{code:'invalid-argument'});
 assert.equal((await db.collection('expenseCategories').get()).size,0);
});
test('legacy key parity and concurrent duplicates, same name can exist in other activity',async()=>{
 const results=await Promise.allSettled([run(add('Fuel')),run(add('Fuel'))]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const id=results.find(x=>x.status==='fulfilled').value.id;
 assert.equal(id,'general__el'); // exact legacy browser's key derivation
 const record=(await db.doc('expenseCategories/'+id).get()).data();
 assert.equal(record.category,'Fuel');assert.equal(record.createdBy,'accounts');assert.deepEqual(record.subcategories,[]);
 await assert.rejects(run(add('  FUEL  ')),{code:'already-exists'});
 const other=await run(add('Fuel','store'),'owner');assert.notEqual(other.id,id);
});
test('legacy documents with alternate keys block duplicate actual name; append preserves creator and concurrent additions',async()=>{
 const ref=db.doc('expenseCategories/legacy-key');await ref.set({businessUnit:'online',category:'Office Supplies',subcategories:['Stationery'],createdBy:'legacy',createdAt:Timestamp.fromMillis(10),updatedBy:'legacy',updatedAt:Timestamp.fromMillis(10)});
 await assert.rejects(run(add(' office   supplies ','online')),{code:'already-exists'});
 const submit=(name,uid)=>run({action:'addSubcategory',categoryId:'legacy-key',name},uid);
 await Promise.all([submit('Paper','manager'),submit('Ink','admin')]);
 await assert.rejects(submit('STATIONERY','accounts'),{code:'already-exists'});
 const result=(await ref.get()).data();
 assert.deepEqual(new Set(result.subcategories),new Set(['Stationery','Paper','Ink']));assert.equal(result.createdBy,'legacy');assert.equal(result.createdAt.toMillis(),10);assert.equal(result.category,'Office Supplies');
 assert.equal((await db.collection('expenses').get()).size,0);
});
test('missing malformed and full categories reject instead of rewriting data',async()=>{
 const ref=db.doc('expenseCategories/full');await ref.set({businessUnit:'store',category:'Demo',subcategories:Array.from({length:100},(_,i)=>'sub'+i)});
 await assert.rejects(run({action:'addSubcategory',categoryId:'full',name:'Extra'}),{code:'failed-precondition'});
 assert.equal((await ref.get()).data().subcategories.length,100);
 await assert.rejects(run({action:'addSubcategory',categoryId:'missing',name:'Extra'}),{code:'not-found'});
});

test('registered deploy target contains callable',()=>{
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
 assert.equal(deploymentBatches(raw,'full').flat().filter(target=>target==='functions:manageExpenseCategories').length,1);
});
