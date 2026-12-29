import assert from 'node:assert/strict';
import {reconcilePreview,syntheticReport} from '../src/modules/marketing/metaDevelopmentReport.mjs';
for(const level of ['account','campaign','adset','ad']){
 const a=syntheticReport(level),r=reconcilePreview(a,'2026-01-03');
 assert.equal(r.totals.spend,'₹250');assert.equal(r.totals.impressions,'2,000');assert.equal(r.totals.clicks,'40');assert.equal(r.totals.ctr,'2%');assert.equal(r.totals.cpc,'₹6.25');assert.deepEqual(r.actions,[{type:'lead',value:'4'},{type:'link_click',value:'36'}]);
 assert.equal(r.groups.length,level==='account'?1:2);
 assert.throws(()=>reconcilePreview({...a,complete:false},'2026-01-03'),/Confirm complete/);
 assert.throws(()=>reconcilePreview({...a,accountRaw:'{"data":[],"paging":{"next":"https://example.invalid/?access_token=FAKE"}}'},'2026-01-03'),/sanitized/);
 const control=JSON.parse(a.accountRaw);control.data.pop();assert.throws(()=>reconcilePreview({...a,accountRaw:JSON.stringify(control)},'2026-01-03'),/missing/);
 if(level!=='account'){
  const d=JSON.parse(a.detailRaw);d.data[0].spend='0';assert.throws(()=>reconcilePreview({...a,detailRaw:JSON.stringify(d)},'2026-01-03'),/reconcile/);
  d.data[0].account_id='20002';assert.throws(()=>reconcilePreview({...a,detailRaw:JSON.stringify(d)},'2026-01-03'),/mixes/);
 }
}
console.log('PASS: all four levels, exact INR and metrics, missing/mismatched reports and credential/URL rejection');
