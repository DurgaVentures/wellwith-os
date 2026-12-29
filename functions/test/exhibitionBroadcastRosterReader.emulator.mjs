import {test} from 'node:test';import assert from 'node:assert/strict';
import {initializeApp,getApps} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';
import {manageWhatsAppBroadcastCentre} from '../lib/whatsapp/exhibitionBroadcastCallable.js';
import {readCrmExhibitionRosterCounts} from '../lib/whatsapp/exhibitionBroadcastRosterReader.js';
const project='demo-broadcast-roster';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18496'||process.env.GCLOUD_PROJECT!==project)throw Error('Exact isolated demo emulator required');
const app=getApps()[0]??initializeApp({projectId:project});if(app.options.projectId!==project)throw Error('Wrong project');
const db=getFirestore(app);
test('registered owner callable and actual Firestore counts, exact identity and legacy separation',async()=>{
 const docs={
 'users/fixture-owner':{role:'owner',status:'active'},'users/fixture-cashier':{role:'cashier',status:'active'},'users/fixture-inactive':{role:'owner',status:'inactive'},
 'exhibitionEvents/ex-1':{eventName:'Bangalore Jathre',venue:'Fixture Ground',city:'Bangalore',startDate:'2026-12-05',endDate:'2026-12-13'},
 'exhibitionEvents/ex-2':{eventName:'Mysuru Mela',venue:'Fixture Hall',city:'Mysuru',startDate:'2026-12-16',endDate:'2026-12-20'},
 'businessSettings/invoice':{activeExhibition:{enabled:true,name:'Bangalore Jathre',venue:'Fixture Ground',city:'Bangalore',startDate:'2026-12-05',endDate:'2026-12-14'}},
 'customers/c1':{mobile:'9000000001',mobileNormalized:'9000000001',crmSegmentChannel:'exhibition',acquisitionEventId:'ex-1',acquisitionEventName:'Bangalore Jathre',acquisitionEventCity:'Bangalore'},
 'customers/c2':{mobile:'9000000002',acquisitionChannel:'Exhibition',status:'active'},
 'customers/c3':{mobile:'9000000003',lastInvoiceNo:'EX-100',status:'active'},
 'customers/c4':{mobile:'9000000004',crmSegmentChannel:'store',acquisitionChannel:'Exhibition'},
 'customers/c5':{mobile:'9000000002',crmSegmentChannel:'store'},
 'customers/c6':{mobile:'',crmSegmentChannel:'exhibition'},
 'customers/c7':{mobile:'123',crmSegmentChannel:'exhibition'},
 'exhibitionCaptures/cap-1':{exhibitionId:'ex-1',customerId:'c3',mobile:'9000000003',exhibitionName:'Bangalore Jathre',exhibitionLocation:'Fixture Ground, Bangalore',exhibitionStartDate:'2026-12-05',exhibitionEndDate:'2026-12-13'},
 'exhibitionCaptures/legacy':{exhibitionId:'__legacy_pos_exhibition__',customerId:'c1',mobile:'9000000001',exhibitionName:'Bangalore Jathre',exhibitionLocation:'Fixture Ground, Bangalore',exhibitionStartDate:'2026-12-05',exhibitionEndDate:'2026-12-14'},
 'sales/sale-1':{channel:'exhibition',status:'completed',exhibitionId:'ex-2',customerId:'c1',customerMobile:'9000000001',exhibitionName:'Mysuru Mela'},
 'sales/sale-2':{channel:'exhibition',status:'completed',exhibitionId:'ex-1',customerId:'c2',customerMobile:'9000000002'},
 'sales/voided':{channel:'exhibition',status:'cancelled',exhibitionId:'ex-1',customerId:'c1',customerMobile:'9000000001'}
 };
 const batch=db.batch();for(const [path,data] of Object.entries(docs))batch.set(db.doc(path),data);await batch.commit();
 const invoke=(uid,data)=>manageWhatsAppBroadcastCentre.run({auth:{uid,token:{}},data});
 await assert.rejects(()=>invoke('fixture-cashier',{action:'list'}),/Owner/);await assert.rejects(()=>invoke('fixture-inactive',{action:'list'}),/Owner/);await assert.rejects(()=>manageWhatsAppBroadcastCentre.run({data:{action:'list'}}),/Sign in/);
 const list=await invoke('fixture-owner',{action:'list'});assert.equal(list.events.length,3);assert.equal(list.runtimeEnabled,false);
 const manifest=list.events.map(({id,revision})=>({id,revision}));
 const args={audience:'exhibitions_all',events:manifest};
 const preview=await invoke('fixture-owner',{action:'preview',...args});assert.equal(preview.state,'counts_only');assert.equal(preview.crmExhibitionRows,5);assert.equal(preview.validMobileRows,3);assert.equal(preview.uniqueCandidateNumbers,3);assert.equal(preview.identityHeld,1);assert.equal(preview.missingMobile,1);assert.equal(preview.invalidMobile,1);assert.equal(preview.exactAssignedCustomers,2);assert.equal(preview.multiEventCustomers,1);assert.equal(preview.legacyRows,1);assert.equal(preview.legacyExactRows,1);assert.equal(preview.legacyMappingRequired,true);assert.equal(preview.marketingEligible,0);assert.equal(preview.foreignIdentityRows,1);assert.equal(preview.excludedSaleRows,1);assert.ok(!JSON.stringify(preview).includes('9000000001'));
 assert.deepEqual(await readCrmExhibitionRosterCounts(db,'fixture-owner',args),preview);
 const stale=await invoke('fixture-owner',{action:'preview',audience:'exhibitions_all',events:manifest.slice(0,2)});assert.equal(stale.reason,'event_manifest_changed');
 const forged=await invoke('fixture-owner',{action:'approve',confirmed:true,recipientList:[{mobile:'9000000001'}]});assert.equal(forged.sendEnabled,false);
 assert.equal((await db.collection('whatsappBroadcastCampaigns').get()).size,0);
});
