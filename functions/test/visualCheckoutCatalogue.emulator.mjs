import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {manageAutomationWorkflowDraft} from '../lib/whatsapp/automationWorkflowDrafts.js';
const projectId='demo-visual-checkout-authoring';
if(process.env.GCLOUD_PROJECT!==projectId||!process.env.FIRESTORE_EMULATOR_HOST?.startsWith('127.0.0.1:'))throw Error('Synthetic Firestore only');
const db=getFirestore(initializeApp({projectId})),scope={accountId:'1024692244044681',phoneNumberId:'999'};
test('exact owner-only bounded active product catalogue never exposes prices or writes',async()=>{
 await db.doc('users/owner').set({role:'owner',status:'active'});await db.doc('users/cashier').set({role:'cashier',status:'active'});await db.doc('users/inactive').set({role:'owner',status:'inactive'});
 for(let i=0;i<102;i++)await db.doc('products/p'+String(i).padStart(3,'0')).set({name:'Product '+i,sku:'sku'+i,status:'active',costPrice:1,sellingPrice:999});
 await db.doc('products/inactive').set({name:'Inactive',sku:'inactive',status:'inactive'});
 const run=(uid,role,afterId=null)=>manageAutomationWorkflowDraft(db,uid,role,scope,{action:'listCheckoutProducts',afterId});
 await assert.rejects(run('cashier','cashier'));await assert.rejects(run('inactive','owner'));await assert.rejects(run('cashier','owner'));
 const first=await run('owner','owner');assert.equal(first.products.length,100);assert.ok(first.nextAfterId);assert.ok(first.products.every(x=>Object.keys(x).sort().join(',')==='id,name,sku'));assert.equal(first.executionEnabled,false);
 const second=await run('owner','owner',first.nextAfterId);assert.equal(second.products.length,2);assert.equal(second.nextAfterId,null);assert.equal(new Set([...first.products,...second.products].map(p=>p.id)).size,102);
 await assert.rejects(run('owner','owner','inactive'));assert.equal((await db.collection('automationWorkflows').get()).size,0);
});