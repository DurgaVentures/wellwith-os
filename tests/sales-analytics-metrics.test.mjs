import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReport,datePreset,normalizeSale,readPagedSales,trendRows,validRange} from '../functions/src/reporting/salesAnalyticsMetrics.ts';
const gst={calculation:'inclusive',taxableValue:100,totalTax:18,cgst:9,sgst:9,igst:0,grossValue:118};
const item={productId:'p',productName:'Product',saleUnit:'pack',quantity:1,lineTotal:118,unitPrice:118,costSnapshot:{unitCost:50,lineCost:50,source:'product_master_at_sale'},gstSnapshot:gst};
const sale=(id,patch={})=>normalizeSale(id,{invoiceNo:id,saleDate:'2026-12-02',channel:'store',status:'completed',paymentMode:'Cash',total:118,paidAmount:118,balanceDue:0,gstSnapshot:gst,items:[item],...patch});
test('India date boundaries and complete custom range',()=>{
 assert.deepEqual(datePreset('today',new Date('2026-12-31T19:00:00Z')),{from:'2027-01-01',to:'2027-01-01'});
 assert.deepEqual(datePreset('lastMonth',new Date('2027-01-01T01:00:00Z')),{from:'2026-12-01',to:'2026-12-31'});
 assert.deepEqual(datePreset('yesterday',new Date('2026-12-31T19:00:00Z')),{from:'2026-12-31',to:'2026-12-31'});
 assert.equal(validRange({from:'2026-02-31',to:'2026-03-02'}),false);
 assert.equal(validRange({from:'2026-12-02',to:'2026-12-01'}),false);
});
test('all financial cohorts explicit, no inferred paid or GST, credits never double-counted, cost provisional',()=>{
 const rows=[sale('normal'),sale('credit',{creditNoteAmount:18,lastCreditNoteId:'credit',paidAmount:100,balanceDue:0,lastReceiptId:'receipt'}),sale('split',{paymentMode:'Split',paidAmount:80,balanceDue:38,paymentBreakdown:[{method:'Cash',amount:40},{method:'UPI',amount:40}]}),sale('malformed-split',{paymentMode:'Split',paidAmount:50,balanceDue:68,paymentBreakdown:[{method:'Cash',amount:40},{method:'UPI',amount:40}]}),sale('missing',{paidAmount:undefined,balanceDue:undefined,gstSnapshot:null,items:[{...item,costSnapshot:{unitCost:0,lineCost:0,source:'product_master_at_sale'}}]}),sale('bad-total',{total:'118'}),sale('cancelled',{status:'cancelled',total:99999}),sale('exhibition',{channel:'exhibition'}),sale('older',{saleDate:'2026-11-30',total:999999})];
 const range={from:'2026-12-01',to:'2026-12-31',channel:'store'};
 const r=buildReport(rows,{p:{purchaseCost:40,piecesPerPack:10}},range);
 assert.equal(r.count,6);assert.equal(r.cancelled,1);assert.deepEqual(r.gross,{amount:590,known:5});
 assert.deepEqual(r.paid,{amount:348,known:4});assert.deepEqual(r.due,{amount:106,known:4});
 assert.deepEqual(r.credit,{amount:18,known:5});assert.deepEqual(r.afterCredit,{amount:572,known:5});
 assert.deepEqual(r.taxExclusive,{amount:300,known:3});assert.equal(r.unknownCostCount,1);
 assert.equal(r.payments.reduce((sum,p)=>sum+p.amount,0),r.paid.amount);
 assert.equal(r.payments.find(p=>p.label==='Split details unverified').amount,50);
 assert.equal(r.payments.find(p=>p.label==='Method unverified / later receipt').amount,100);
 assert.equal(r.rows.find(s=>s.id==='missing').cost,null);assert.equal(r.rows.find(s=>s.id==='bad-total').total,null);
 assert.equal(r.rows.find(s=>s.id==='credit').taxExclusive,null);
 assert.equal(buildReport(rows,{}, {...range,channel:'exhibition'}).count,1);
 const trend=trendRows(r.days,{...range,complete:true,granularity:'day'});assert.equal(trend.rows.length,31);assert.equal(trend.rows.find(x=>x.key==='2026-12-01').count,0);
 assert.equal(trendRows(r.days,{...range,complete:false,granularity:'day'}).rows.length,1);
});
test('snapshot paging >500 at same date, probes exact cap and prevents duplicates',async()=>{
 const rows=Array.from({length:702},(_,i)=>({id:'r'+i}));
 const calls=[];const fetch=(cursor,n)=>{const start=cursor?rows.findIndex(r=>r.id===cursor.id)+1:0;calls.push([start,n]);return Promise.resolve({docs:rows.slice(start,start+n),metadata:{fromCache:false}});};
 const all=await readPagedSales(fetch,{pageSize:250,maxRows:1000});assert.equal(all.complete,true);assert.equal(all.docs.length,702);assert.deepEqual(calls,[[0,250],[250,250],[500,250]]);
 const cap=await readPagedSales(fetch,{pageSize:250,maxRows:500});assert.equal(cap.complete,false);assert.equal(cap.docs.length,500);assert.match(cap.reason,/Safety limit/);
 const exact=await readPagedSales((cursor,n)=>Promise.resolve({docs:rows.slice(0,500).slice(cursor?Number(cursor.id.slice(1))+1:0).slice(0,n)}),{pageSize:250,maxRows:500});assert.equal(exact.complete,true);
 const duplicate=await readPagedSales(cursor=>Promise.resolve({docs:cursor?[{id:'r1'},{id:'r2'}]:[{id:'r0'},{id:'r1'}]}),{pageSize:2,maxRows:10});assert.equal(duplicate.complete,false);assert.equal(duplicate.docs.length,2);
 const failure=await readPagedSales(cursor=>cursor?Promise.reject(Error('offline')):Promise.resolve({docs:[{id:'0'},{id:'1'}]}),{pageSize:2,maxRows:10});assert.equal(failure.complete,false);assert.equal(failure.docs.length,2);
 const cache=await readPagedSales(()=>Promise.resolve({docs:[{id:'x'}],metadata:{fromCache:true}}),{pageSize:2,maxRows:10});assert.equal(cache.complete,false);assert.equal(cache.docs.length,0);
 let current=true;const stale=await readPagedSales(()=>{current=false;return Promise.resolve({docs:[{id:'late'}]});},{isCurrent:()=>current});assert.equal(stale,null);
});

test('malformed costs, missing units, precise GST/balance and monetary limits fail closed',()=>{
 const r=buildReport([
  sale('bad-line-cost',{items:[{...item,costSnapshot:{unitCost:1,lineCost:99,source:'product_master_at_sale'}}]}),
  sale('unknown-unit',{items:[{...item,saleUnit:undefined,costSnapshot:undefined}]}),
  sale('rounding',{items:[{...item,quantity:3,saleUnit:'piece',costSnapshot:{unitCost:16.6667,lineCost:50,source:'product_master_at_sale'}}]}),
  sale('receipt-mismatch',{netBalanceDue:5,balanceDue:0}),
  sale('tax-mismatch',{gstSnapshot:{...gst,totalTax:18.001}}),
  sale('fractional-total',{total:118.123}),
  sale('unsafe-total',{total:1e14})
 ],{p:{purchaseCost:40,piecesPerPack:10}},{from:'2026-12-01',to:'2026-12-31',channel:'all'});
 const get=id=>r.rows.find(row=>row.id===id);
 assert.equal(get('bad-line-cost').cost,null);assert.equal(get('unknown-unit').cost,null);assert.equal(get('unknown-unit').items[0].saleUnit,'unknown');
 assert.equal(get('rounding').cost,50);assert.equal(get('receipt-mismatch').balance,null);assert.equal(get('tax-mismatch').taxExclusive,null);assert.equal(get('fractional-total').total,null);assert.equal(get('unsafe-total').total,null);
});
