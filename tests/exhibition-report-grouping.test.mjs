import test from 'node:test';
import assert from 'node:assert/strict';
import {buildExhibitionReportGroups,UNASSIGNED_EXHIBITION} from '../src/modules/exhibition/exhibitionReportGrouping.ts';
test('same names, duplicate dates and unknown IDs never silently assign historical exhibition records',()=>{
 const events=[{id:'a',eventName:'Expo',venue:'Bangalore'},{id:'b',eventName:'Expo',venue:'Mysore'},{id:'legacy',eventName:'Expo',isPosConfig:true}];
 const sale=(id,eventId,total,status='completed',channel='exhibition')=>({id,exhibitionId:eventId,exhibitionName:'Expo',saleDate:'2027-01-02',total,status,channel});
 const expense=(id,eventId,totalAmount,businessUnit='exhibition')=>({id,exhibitionId:eventId,exhibitionName:'Expo',expenseDate:'2027-01-02',totalAmount,businessUnit});
 const sales=[sale('1','a',100),sale('2','b',200),sale('3',undefined,300),sale('4','not-found',400),sale('5','legacy',50),sale('6','a',1000,'void'),sale('7','b',1000,'completed','store')];
 const expenses=[expense('1','a',10),expense('2','b',20),expense('3','',30),expense('4','legacy',40),expense('5','a',1000,'store')];
 const groups=buildExhibitionReportGroups(events,sales,expenses);assert.deepEqual(groups.map(g=>[g.id,g.bills,g.revenue,g.expenseTotal]),[['a',1,100,10],['b',1,200,20],[UNASSIGNED_EXHIBITION,3,750,70]]);
 assert.deepEqual(groups.flatMap(g=>g.sales.map(s=>s.id)),['1','2','3','4','5']);assert.equal(groups.reduce((n,g)=>n+g.revenue,0),1050);
});
