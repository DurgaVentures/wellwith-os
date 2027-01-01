import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exhibitionIdentity,sameExhibitionLocation,overlappingExhibitionWindows,isExhibitionLive,resolveExhibitionForStaff} from '../lib/exhibition/multiExhibitionPolicy.js';
const loc={eventName:'January Expo',venue:'Town Hall',city:'Mangaluru',state:'Karnataka',startDate:'2027-01-06',endDate:'2027-01-10'};
const a={...loc,id:'a',status:'active',staffUids:['staff-a']};
const b={...loc,id:'b',venue:'City Grounds',city:'Udupi',status:'active',staffUids:['staff-b']};
test('identity includes venue and normalizes formatting, not PIN corrections',()=>{
 assert.equal(sameExhibitionLocation(loc,{...loc,venue:'  TOWN   HALL  ',pincode:'575002'}),true);
 assert.equal(sameExhibitionLocation(loc,b),false);
 assert.equal(exhibitionIdentity(loc).length,6);
});
test('overlap is inclusive, adjacent separate dates work',()=>{
 assert.equal(overlappingExhibitionWindows(a,b),true);
 assert.equal(overlappingExhibitionWindows(a,{startDate:'2027-01-10',endDate:'2027-01-12'}),true);
 assert.equal(overlappingExhibitionWindows(a,{startDate:'2027-01-11',endDate:'2027-01-12'}),false);
});
test('active event is date-limited and cannot be billed after closure',()=>{
 for(const x of [{...a,status:'closed'},{...a,closedAt:1},{...a,stockReconciliation:{}},{...a,startDate:'2027-02-30'}])assert.equal(isExhibitionLive(x,'2027-01-08'),false);
 assert.equal(isExhibitionLive(a,'2027-01-08'),true);
 assert.equal(isExhibitionLive(a,'2027-01-11'),false);
});
test('two assigned staff, owner switch, unassigned blocked and no silent cart move',()=>{
 const events=[a,b];
 assert.deepEqual(resolveExhibitionForStaff(events,'staff-a','cashier','2027-01-08'),{eventId:'a',eligibleIds:['a'],blocked:false});
 assert.deepEqual(resolveExhibitionForStaff(events,'staff-b','cashier','2027-01-08'),{eventId:'b',eligibleIds:['b'],blocked:false});
 assert.equal(resolveExhibitionForStaff(events,'unassigned','cashier','2027-01-08').blocked,true);
 assert.deepEqual(resolveExhibitionForStaff(events,'owner','owner','2027-01-08'),{eventId:null,eligibleIds:['a','b'],blocked:false});
 assert.equal(resolveExhibitionForStaff(events,'owner','owner','2027-01-08','b').eventId,'b');
 assert.deepEqual(resolveExhibitionForStaff(events,'staff-b','cashier','2027-01-08','a'),{eventId:'a',eligibleIds:['b'],blocked:true});
 assert.equal(resolveExhibitionForStaff([{...a,status:'closed'},b],'owner','owner','2027-01-08','a').blocked,true);
});
