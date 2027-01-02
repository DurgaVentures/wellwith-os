import {readExactPublisherReview,readExactBiDateHotfixReview} from './reviewed-release-context.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const root=new URL('..',import.meta.url);
const read=path=>readFileSync(new URL(path,root),'utf8');
test('Only the reviewed publisher is registered; report core and primary Rules unchanged',()=>{
 const index=read('functions/src/index.ts');assert.doesNotMatch(index,/readBusinessIntelligenceCandidate/);assert.deepEqual(index.match(/export \{ publishBusinessIntelligenceProjection \} from '\.\/bi\/publishBusinessIntelligenceProjection\.js';/g)?.length,1);
 for(const f of readdirSync(new URL('scripts/',root)).filter(f=>f.startsWith('functions-deploy-reviewed')))assert.ok(!JSON.parse(read('scripts/'+f)).reviewedExports.some(x=>/readBusinessIntelligence/.test(x)));
 const candidate=read('functions/src/bi/readBusinessIntelligence.ts');
 assert.match(candidate,/wellwith-bi-reader@wellwithosnew/);
 assert.doesNotMatch(candidate,/wellwith-functions-runtime/);assert.doesNotMatch(candidate,/\bonCall\s*\(/);
 assert.match(candidate,/readOnly:true/);assert.match(candidate,/verifyIdToken\(auth.slice\(7\),true\)/);assert.match(candidate,/WELLWITH_BI_READ_ENABLED==='true'/);assert.match(candidate,/wellwithAnalyticsRead===true/);
});
test('typed port contains no database writes and customer/source credential collections are not exposed',()=>{
 const dir=new URL('functions/src/bi/',root);for(const f of readdirSync(dir).filter(f=>f.endsWith('.ts'))){
  const s=read('functions/src/bi/'+f);
  assert.doesNotMatch(s,/\b(?:tx|db|doc|ref|batch)\.(?:set|create|update|delete|add|bulkWriter|batch)\(/);
  assert.doesNotMatch(s,/customerStoreCredentials|razorpayWebhookEvents|whatsappAccessToken|PIN_HASH|defineSecret|setCustomUserClaims|sendWhatsAppMessage/);
 }
 const p=read('functions/src/bi/biReadPort.ts');assert.match(p,/\.select\(\.\.\.mask\(source\)\)/);assert.match(p,/mask\(source\)/);
 assert.match(p,/PER_QUERY=1500/);assert.match(read('functions/src/bi/biContract.ts'),/assertBiProfile/);
});
test('existing UI and BI point to the same shared read-only financial definitions',()=>{
 for(const [f,name] of [['sales/salesAnalyticsMetrics','salesAnalyticsMetrics'],['books/monthlyAccountingClose','monthlyAccountingClose'],['books/monthlySoldGoods','monthlySoldGoods'],['books/godownCostDiagnostic','godownCostDiagnostic']]){
  assert.ok(read('src/modules/'+f+'.ts').includes('functions/src/reporting/'+name+'.js'));
 }
 assert.match(read('src/modules/books/Books.svelte'),/functions\/src\/reporting\/operationalJournal/);
 assert.match(read('functions/src/bi/biReports.ts'),/reporting\/operationalJournal\.js/);
});

test('isolated projection has GET-only access and no operational project or production registration',()=>{
 const adapter=read('functions/src/bi/biProjectionAdapter.ts'),rules=read('functions/test/fixtures/bi-projection.rules');
 assert.match(adapter,/projectId==='wellwithosnew'/);assert.match(adapter,/method:'GET'/);assert.doesNotMatch(adapter,/method:'(?:POST|PATCH|DELETE|PUT)'/);
 assert.match(rules,/allow list, create, update, delete: if false/);assert.match(rules,/grant.data.active == true/);assert.match(rules,/!\('role' in request.auth.token\)/);
 assert.doesNotMatch(read('firebase.json'),/bi-projection|businessIntelligence/);
});

test('Publisher permits no primary writes and two daily create-only isolated slots',()=>{
 const p=read('functions/src/bi/biProjectionPublisher.ts'),transport=read('functions/src/bi/publishBusinessIntelligenceProjection.ts');
 assert.match(p,/PILOT_DAILY_GENERATIONS=2/);assert.match(p,/destinationApp.options.projectId!==SPARK_PROJECT/);assert.match(p,/biGenerationSlots/);
 assert.match(transport,/timeoutSeconds:90,memory:'512MiB',cpu:1,minInstances:0,maxInstances:1,concurrency:1/);
 assert.match(transport,/getAuth\(isolated\).verifyIdToken/);assert.match(transport,/checkGrant:checkGrantProof/);assert.doesNotMatch(transport,/getFirestore\(\).*(?:set|update|delete|create)\(/);
 assert.deepEqual(readExactPublisherReview().reviewedExports,['publishBusinessIntelligenceProjection']);const current=JSON.parse(read('scripts/functions-deploy-reviewed-scope.json'));assert.equal(current.reviewKind,'reviewed_staff_feature_access_foundation_v1');assert.deepEqual(current.reviewedExports,["readStaffFeatureAccess","readGeneralSalesRegister","readOwnAttendanceHistory","manageHrRecords","manageStaffFeaturePolicies"]);assert.deepEqual(readExactBiDateHotfixReview().reviewedExports,['publishBusinessIntelligenceProjection']);
});
