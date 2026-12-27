import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exhibitionEnableVersion as token,currentExhibitionActivationEligible as eligible,indiaExhibitionDateKey as india} from '../src/modules/customers/exhibitionEnableVersion.ts';
test('existing exact update version preferred, legacy creation token distinct and restricted',()=>{
 const createdAt={seconds:1,nanoseconds:2},updatedAt={seconds:3,nanoseconds:4};
 assert.equal(token({status:'upcoming',createdAt,updatedAt}),'3:4');
 for(const status of ['draft','planned','upcoming'])assert.equal(token({status,createdAt}),'created:1:2');
 for(const status of ['closed','active','completed'])assert.equal(token({status,createdAt}),'');
 for(const v of [null,{},'legacy',{seconds:1,nanoseconds:1e9}])assert.equal(token({status:'upcoming',createdAt,updatedAt:v}),'');
 assert.equal(token({status:'upcoming'}),'');
});

test('current canonical activation is strictly separate from legacy and future paths',()=>{
 const today='2026-12-27',stamp={seconds:1,nanoseconds:2},base={status:'planned',eventName:'Event',venue:'Venue',city:'City',startDate:today,endDate:today,updatedAt:stamp};
 for(const status of ['draft','planned','upcoming'])assert.equal(eligible({...base,status},today),true);
 for(const patch of [{status:'closed'},{status:'active'},{status:'completed'},{status:'unknown'},{startDate:'2026-12-28',endDate:'2026-12-29'},{startDate:'2026-12-25',endDate:'2026-12-26'},{startDate:'2026-02-30'},{endDate:'2026-99-99'},{updatedAt:undefined,createdAt:stamp},{updatedAt:null},{updatedAt:'legacy'},{closedAt:null},{closedBy:''},{stockReconciliation:null},{stockReconciliation:{status:'completed'}},{isPosConfig:true},{dailySalesTarget:-1},{dailySalesTarget:'1'},{eventName:undefined},{eventName:''},{eventName:'a'.repeat(201)},{venue:4},{venue:'a'.repeat(301)},{city:null},{city:'a'.repeat(151)}])assert.equal(eligible({...base,...patch},today),false,JSON.stringify(patch));
 assert.equal(eligible({...base,startDate:'2026-12-26'},today),true);assert.equal(eligible({...base,endDate:'2026-12-28'},today),true);
});

test('current activation follows IST day rollover, not browser local day',()=>{
 assert.equal(india(new Date('2026-12-27T18:29:59Z')),'2026-12-27');
 assert.equal(india(new Date('2026-12-27T18:30:00Z')),'2026-12-28');
 assert.equal(india(new Date('2026-12-27T19:00:00Z')),'2026-12-28');
});
