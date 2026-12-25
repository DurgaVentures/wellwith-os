import test from 'node:test';
import assert from 'node:assert/strict';
import {indiaSaleWindow,summarizeSales,formatRegisterMoney} from '../src/modules/sales/salesRegisterMetrics.mjs';
const w=indiaSaleWindow(new Date('2026-12-25T18:31:00Z'));
const sale=(channel,total,paymentMode,extra={})=>({status:'completed',saleDate:w.today,channel,total,paymentMode,paidAmount:total,balanceDue:0,...extra});
test('India date crossing UTC midnight and month start',()=>{
 assert.equal(w.today,'2026-12-26');
 assert.equal(indiaSaleWindow(new Date('2026-12-31T18:30:00Z')).monthStart,'2027-01-01');
});
test('full month, selected channels, tender and split, gross distinct from due',()=>{
 const rows=[sale('store',300,'Cash'),sale('exhibition',450.75,'UPI'),sale('online',700,'UPI'),sale('exhibition',899,'Split',{paymentBreakdown:[{method:'Cash',amount:300},{method:'Card',amount:599}]}),sale('exhibition',500,'COD',{paidAmount:0,balanceDue:500}),sale('online',100,'Credit',{paidAmount:50,balanceDue:50}),sale('store',200,'Cheque'),sale('store',250,'Cash',{saleDate:'2026-12-01'}),sale('store',999,'Cash',{status:'cancelled'}),sale('store',999,'Cash',{saleDate:'2026-11-30'})];
 const k=summarizeSales(rows,w);
 assert.equal(k.all.todayGross,314975);assert.equal(k.all.monthGross,339975);assert.equal(k.all.cash,60000);assert.equal(k.all.upi,115075);assert.equal(k.all.card,59900);assert.equal(k.all.other,20000);assert.equal(k.all.unclassified,5000);assert.equal(k.all.due,55000);
 assert.equal(k.exhibition.todayGross,184975);assert.equal(k.exhibition.todayCount,3);assert.equal(k.online.todayGross,80000);assert.equal(k.b2b.monthGross,0);
});
test('invalid split, unknown payment and outstanding not invented as cash',()=>{
 const k=summarizeSales([sale('store',100,'Split',{paymentBreakdown:[{method:'Cash',amount:50}]}),sale('store',99,'unknown'),sale('store',150,'Cash',{paidAmount:undefined,balanceDue:undefined}),sale('store',40,'COD',{paidAmount:0,netBalanceDue:25,creditNoteAmount:15})],w);
 assert.equal(k.all.cash,0);assert.equal(k.all.unclassified,19900);assert.equal(k.all.unknownPaidCount,2);assert.equal(k.all.due,2500);
});
test('more than 500 monthly rows are included; invalid amount flagged',()=>{
 const items=Array.from({length:800},()=>sale('store',1,'Cash',{saleDate:'2026-12-01'}));items.push(sale('online',12.34,'Card'),sale('online',NaN,'Cash'));
 const k=summarizeSales(items,w);assert.equal(k.all.monthGross,81234);assert.equal(k.all.todayGross,1234);assert.equal(k.all.invalidCount,1);assert.match(formatRegisterMoney(1234),/12\.34/);
});
