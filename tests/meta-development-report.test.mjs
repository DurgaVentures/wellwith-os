import assert from 'node:assert/strict';
import {reconcilePreview,syntheticReport,visibleHierarchy} from '../src/modules/marketing/metaDevelopmentReport.mjs';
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

const a=syntheticReport('ad'),parsed=JSON.parse(a.detailRaw);
const res=reconcilePreview(a,'2026-01-03');assert.equal(res.hierarchy.length,2);assert.equal(res.hierarchy[0].children[0].children[0].id,'301');assert.equal(res.hierarchy[0].spend,'₹125');assert.equal(res.hierarchy[0].cpm,'₹125');assert.equal(res.totals.cpm,'₹125');
const found=visibleHierarchy(res.hierarchy,'302','spend');assert.equal(found.length,1);assert.equal(found[0].id,'102');assert.equal(found[0].children[0].children[0].id,'302');
assert.equal(visibleHierarchy(res.hierarchy,'Sample campaign 1','name')[0].children.length,1);
assert.deepEqual(visibleHierarchy(res.hierarchy,'unmatched'),[]);assert.equal(res.hierarchy.length,2);
// Same names do not merge IDs. A changed campaign name stays attached to the
// same immutable ID and newest date wins, even when provider order is reversed.
for(const r of parsed.data){r.campaign_name='Same name';if(r.campaign_id==='101'&&r.date_start==='2026-01-02')r.campaign_name='New name';}
const renamed=reconcilePreview({...a,detailRaw:JSON.stringify({data:parsed.data.reverse()})},'2026-01-03');assert.equal(renamed.hierarchy.length,2);assert.equal(renamed.hierarchy.find(x=>x.id==='101').label,'New name');
const bad=structuredClone(parsed);bad.data[0].campaign_id='999';bad.data[0].ad_id='9999';assert.throws(()=>reconcilePreview({...a,detailRaw:JSON.stringify(bad)},'2026-01-03'),/Inconsistent ad hierarchy/);
const control=JSON.parse(a.accountRaw);for(const r of control.data){r.spend='0';r.impressions='0';r.clicks='0';delete r.actions;}
const zero=reconcilePreview({...a,accountRaw:JSON.stringify(control),detailRaw:'{"data":[]}'},'2026-01-03');assert.equal(zero.totals.spend,'₹0');assert.deepEqual(zero.hierarchy,[]);assert.equal(zero.totals.cpm,'—');
assert.throws(()=>reconcilePreview({...a,detailRaw:'{"data":[]}'},'2026-01-03'),/reconcile/);
console.log('PASS: exact hierarchy IDs and parent consistency, rename-safe labels, search, additive CPM and real all-zero delivery only');
