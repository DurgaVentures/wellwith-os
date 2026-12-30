import {test,after} from 'node:test';import assert from 'node:assert/strict';
import {initializeApp,deleteApp,getApps} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';import {createHash} from 'node:crypto';
import {reviewExhibitionDatedRoster,planDatedExhibitionAudit} from '../lib/whatsapp/exhibitionDatedRosterAudit.js';
const project='demo-exhibition-dates';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18696'||process.env.GCLOUD_PROJECT!==project)throw Error('Exact isolated emulator required.');
const app=getApps()[0]??initializeApp({projectId:project});if(app.options.projectId!==project)throw Error('Wrong project');const db=getFirestore(app);
after(async()=>{await db.terminate();await deleteApp(app);});
const rev=s=>createHash('sha256').update(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds).digest('hex');
const c=(n,patch={})=>({crmSegmentChannel:'exhibition',status:'active',mobile:'990000'+String(n).padStart(4,'0'),mobileNormalized:'990000'+String(n).padStart(4,'0'),...patch});
const event=(eventName,startDate,endDate)=>({eventName,venue:'Fixture venue',city:'Fixture city',startDate,endDate});
test('owner-only actual dated counts preserve canonical, exact mobile identity, overlap, old IDs, import, no writes or PII',async()=>{
 const docs={'users/owner':{role:'owner',status:'active'},'users/super':{role:'super_admin',status:'active'},'users/cashier':{role:'cashier',status:'active'},'users/inactive':{role:'owner',status:'inactive'},
 'exhibitionEvents/bangalore':event('Bangalore','2026-12-05','2026-12-13'),'exhibitionEvents/mysore':event('Mysore','2026-12-16','2026-12-20'),'exhibitionEvents/karavali':event('Karavali','2026-12-19','2027-01-31'),
 'businessSettings/invoice':{activeExhibition:{enabled:true,name:'Bangalore',venue:'Fixture venue',city:'Fixture city',startDate:'2026-12-05',endDate:'2026-12-14'}}};
 for(let i=1;i<=13;i++)docs['customers/c'+i]=c(i);
 docs['customers/c1']={...c(1),acquisitionEventId:'bangalore',acquisitionEventName:'Bangalore',acquisitionEventCity:'Fixture city'};
 docs['customers/c2']={...c(2),source:'historical_sale_sync'};
 docs['customers/c4']={...c(4),acquisitionSource:'vyapar_previous_purchases'};
 const sale=(i,date,patch={})=>({customerId:'c'+i,customerMobile:c(i).mobile,channel:'exhibition',status:'completed',saleDate:date,invoiceNo:'EX-'+i,...patch});
 Object.assign(docs,{'sales/exact':sale(2,'2026-12-13'),'sales/mobile-only':sale(3,'2026-12-09',{customerId:''}),'previousPurchases/import':{customerId:'c4',source:'vyapar',sourceChannel:'exhibition',rowDigest:'a'.repeat(64),kind:'purchase',date:'2026-12-09'},
 'sales/overlap':sale(5,'2026-12-19'),'sales/old-id':sale(6,'2026-12-07',{exhibitionId:'old_unknown'}),'sales/no-date':sale(7,''),'sales/foreign':sale(8,'2026-12-09',{customerId:'foreign'}),'sales/cancelled':sale(9,'2026-12-09',{status:'cancelled'}),'sales/outside':sale(10,'2026-12-14'),
 'exhibitionCaptures/actual':{customerId:'c11',mobile:c(11).mobile,createdAt:Timestamp.fromDate(new Date('2026-12-13T18:29:59Z'))},'exhibitionCaptures/overlap':{customerId:'c12',mobile:c(12).mobile,createdAt:Timestamp.fromDate(new Date('2026-12-18T18:30:00Z'))}});
 const batch=db.batch();for(const [path,v] of Object.entries(docs))batch.set(db.doc(path),v);await batch.commit();
 const settings=await db.doc('businessSettings/invoice').get(),events=await db.collection('exhibitionEvents').get();
 const manifest={audience:'exhibitions_all',events:[...events.docs.map(d=>({id:d.id,revision:rev(d)})),{id:'__legacy_pos_exhibition__',revision:rev(settings)}]};
 const call=(uid,role,data=manifest)=>reviewExhibitionDatedRoster.run({auth:{uid,token:{role}},data});
 for(const [uid,role] of [['cashier','cashier'],['owner','super_admin'],['inactive','owner']])await assert.rejects(call(uid,role),/Owner/);
 await assert.rejects(reviewExhibitionDatedRoster.run({data:manifest}),/Sign in/);
 const before=rev(await db.doc('customers/c2').get()),out=await call('owner','owner');
 assert.equal(out.state,'dated_evidence_counts_only');assert.equal(out.baselineExactCustomers,1);assert.equal(out.unmatchedActiveUniqueIdentity,12);assert.equal(out.exactDateCandidateCustomers,2);assert.equal(out.mobileOnlyDateReviewCustomers,1);assert.equal(out.importedDateReviewCustomers,1);assert.equal(out.unmatchedWithNoLinkedSource,1);
 assert.equal(out.perEvent.find(e=>e.eventId==='bangalore').exactDateCandidates,2);assert.equal(out.perEvent.find(e=>e.eventId==='mysore').exactDateCandidates,0);assert.equal(out.heldEvidence.overlapping_canonical_windows.customers,2);assert.equal(out.heldEvidence.other_old_event_id_held.customers,1);assert.equal(out.heldEvidence.missing_or_invalid_actual_date.customers,1);assert.equal(out.heldEvidence.foreign_or_mismatched_identity.customers,1);assert.equal(out.heldEvidence.outside_canonical_windows.customers,1);
 assert.equal(out.marketingEligible,0);assert.equal(out.sendEnabled,false);assert.ok(!JSON.stringify(out).includes(c(2).mobile));assert.ok(!JSON.stringify(out).includes('sales/exact'));assert.equal(rev(await db.doc('customers/c2').get()),before);assert.equal((await db.collection('whatsappBroadcastCampaigns').get()).size,0);assert.equal((await db.collection('whatsappBroadcastPhysicalPaperEvidence').get()).size,0);
 const second=await call('super','super_admin');assert.deepEqual(second,out);
 assert.equal((await call('owner','owner',{...manifest,events:manifest.events.slice(1)})).state,'review_required');
});
