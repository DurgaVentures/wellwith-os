import {test,after} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';
const project='demo-all-delivered-lists';if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18495')throw Error('Synthetic local Firestore only');
const db=getFirestore(initializeApp({projectId:project}));after(()=>db.terminate());
const h=s=>createHash('sha256').update(s).digest('hex'),uid='fixture-owner',role='owner',filter={kind:'broadcast',campaignId:'all_delivered',group:'delivered'};
test('combined successful deliveries are live, deduplicated, owner-only, and not a send audience',async()=>{
 const {manageCustomerLists}=await import('../lib/customerLists/manageCustomerLists.js');const invoke=(data,actor=uid,claim=role)=>manageCustomerLists.run({auth:{uid:actor,token:{role:claim}},data});
 await db.doc('users/'+uid).set({role,status:'active'});await db.doc('users/cashier').set({role:'cashier',status:'active'});
 for(const [customerId,mobile] of [['a','9000000001'],['b','9000000002'],['c','9000000003'],['d','9000000004']])await db.doc('customers/'+customerId).set({name:'Synthetic '+customerId,mobile,mobileNormalized:mobile,status:'active'});
 const make=async(label,entries,headState='approved')=>{const cid=h(label),ref=db.doc('whatsappBroadcastCampaigns/'+cid),rows=entries.map(([customerId,mobile,state],i)=>{const rh=h('91'+mobile);return {recipientId:h(cid+':'+rh),recipientHash:rh,customerId,mobile,state,eventId:'',eventRevision:'',eventLabel:'',evidenceDigest:[],providerStatusAt:1000+i};});const batch=db.batch();batch.set(ref,{state:headState,count:rows.length,createdAt:Date.now()});for(const row of rows)batch.set(ref.collection('recipients').doc(row.recipientId),row);await batch.commit();return {ref,rows};};
 await make('one',[['a','9000000001','delivered'],['b','9000000002','failed'],['c','9000000003','delivered']]);const second=await make('two',[['a','9000000001','read'],['b','9000000002','delivered'],['d','9000000004','sent']]);await make('draft',[['d','9000000004','delivered']],'review');
 const before=(await db.doc('customers/a').get()).data(),attempts=(await db.collection('whatsappBroadcastAttempts').get()).size;
 const r=await invoke({action:'rows',filter,page:1});assert.equal(r.total,3);assert.equal(r.rows.find(x=>x.mobile==='9000000001').state,'read');assert.equal(r.rows.find(x=>x.mobile==='9000000001').detail,'2 successful campaigns');assert.equal(new Set(r.rows.map(x=>x.id)).size,3);
 const saved=await invoke({action:'save',name:'WhatsApp – Successfully Delivered',filter});assert.equal(saved.state,'saved');assert.deepEqual((await invoke({action:'menu'})).saved.find(x=>x.id===saved.id).filter,filter);assert.equal((await invoke({action:'save',name:'WhatsApp – Successfully Delivered',filter})).duplicate,true);
 await assert.rejects(invoke({action:'rows',filter,page:1},'cashier','cashier'),/Owner/);await assert.rejects(invoke({action:'rows',filter:{...filter,group:'failed'},page:1}),/valid list filters/);await assert.rejects(invoke({action:'reviewBroadcastAudience',filter,revision:r.revision}),/read-only list/);
 await second.ref.collection('recipients').doc(second.rows[2].recipientId).update({state:'delivered'});assert.equal((await invoke({action:'rows',filter,page:1,revision:r.revision})).state,'changed');assert.equal((await invoke({action:'rows',filter,page:1})).total,4);
 await db.doc('customers/c').update({mobile:'9000000099',mobileNormalized:'9000000099'});const masked=(await invoke({action:'rows',filter,page:1})).rows.find(x=>x.mobileSuffix==='0003');assert.equal(masked.mobile,null);assert.equal(masked.identityMatched,false);
 assert.deepEqual((await db.doc('customers/a').get()).data(),before);assert.equal((await db.collection('whatsappBroadcastAttempts').get()).size,attempts);assert.ok(!JSON.stringify((await db.doc('customerListDefinitions/'+saved.id).get()).data()).includes('9000000001'));
});

test('exclude all customer identifiers and numbers included in approved or stopped broadcasts on an IST date',async()=>{
 const {manageCustomerLists}=await import('../lib/customerLists/manageCustomerLists.js');const invoke=(data,actor=uid,claim=role)=>manageCustomerLists.run({auth:{uid:actor,token:{role:claim}},data});
 const day='2024-01-01',start=Date.parse(day+'T00:00:00+05:30'),f={kind:'customers',status:'all',channel:'store',excludeBroadcastDate:day};
 for(const [customerId,mobile,alt] of [['day-a','9100000001',''],['day-b','9100000002',''],['day-c','9100000003','9100000001'],['day-d','9100000004',''],['day-e','9100000005',''],['day-f','9100000006','']])await db.doc('customers/'+customerId).set({name:'Synthetic '+customerId,mobile,mobileNormalized:mobile,alternateMobile:alt,status:'active',crmSegmentChannel:'store'});
 async function make(label,at,state,entries){const cid=h(label),ref=db.doc('whatsappBroadcastCampaigns/'+cid),batch=db.batch();batch.set(ref,{state,count:entries.length,createdAt:at});for(const [customerId,mobile,deliveryState] of entries){const recipientHash=h('91'+mobile),recipientId=h(cid+':'+recipientHash);batch.set(ref.collection('recipients').doc(recipientId),{recipientId,recipientHash,customerId,mobile,state:deliveryState});}await batch.commit();return ref;}
 await make('day-first',start,'approved',[['day-a','9100000001','failed']]);
 await make('day-second',start+86399999,'stopped',[['day-b','9100000002','held']]);
 await make('previous-day',start-1,'approved',[['day-d','9100000004','delivered']]);
 await make('following-day',start+86400000,'approved',[['day-e','9100000005','delivered']]);
 await make('unapproved',start+200,'review',[['day-f','9100000006','queued']]);
 const r=await invoke({action:'rows',filter:f,page:1});assert.deepEqual(r.rows.map(x=>x.id),['day-d','day-e','day-f']);assert.equal(r.total,3);
 const saved=await invoke({action:'save',name:'Not included fixture',filter:f});assert.deepEqual((await invoke({action:'menu'})).saved.find(x=>x.id===saved.id).filter,f);
 await db.doc('customers/day-a').update({mobile:'9100000080',mobileNormalized:'9100000080'});
 await db.doc('customers/day-new').set({name:'New',mobile:'9100000099',status:'active',crmSegmentChannel:'store'});
 assert.equal((await invoke({action:'rows',filter:f,page:1,revision:r.revision})).state,'changed');assert.equal((await invoke({action:'rows',filter:f,page:1})).total,4);
 await assert.rejects(invoke({action:'rows',filter:{...f,excludeBroadcastDate:'2024-02-30'},page:1}),/valid list filters/);
 await assert.rejects(invoke({action:'rows',filter:f,page:1},'cashier','cashier'),/Owner/);
 const bad=await make('incomplete-day',start+1,'approved',[['day-f','9100000006','sent']]);await bad.update({count:2});await assert.rejects(invoke({action:'rows',filter:f,page:1}),/Complete recorded campaign results unavailable/);
});
