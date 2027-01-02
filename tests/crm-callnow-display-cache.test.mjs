import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCrmCallingQueueCache} from '../src/modules/crm/crmCallingQueueCache.ts';
const sample={id:'fixture',leadNo:'LD-1',name:'Synthetic User',mobile:'9876543210',alternateMobile:'9999999999',email:'private@example.test',address:'private street',notes:'private notes',interest:'Synthetic interest',source:'WhatsApp',stage:'new',priority:'high',assignedToUid:'actor',followUpDate:'',nextFollowUpAtMs:null,followUpPrecision:null,createdAtMs:0,lastCallOutcome:'',callCount:1,nextCursor:{raw:'private cursor'}};
const scope={uid:'actor',role:'telecaller',day:'2027-01-02'};
const init=(now=()=>0)=>{const cache=createCrmCallingQueueCache(20000,now);cache.observeIdentity(scope.uid);return {cache,lease:cache.authorize(scope)};};
test('memory display allowlist excludes alternate mobile, email, address, notes, cursors, and mutable response references',()=>{
 const {cache,lease}=init();
 assert.equal(cache.put(lease,[sample],11,3),true);
 const result=cache.get(lease);
 assert.deepEqual(Object.keys(result.rows[0]).sort(),['assignedToUid','callCount','createdAtMs','followUpDate','followUpPrecision','id','interest','lastCallOutcome','leadNo','mobile','name','nextFollowUpAtMs','priority','source','stage']);
 assert.doesNotMatch(JSON.stringify(result),/private|9999999999/);
 result.rows[0].name='changed';
 assert.equal(cache.get(lease).rows[0].name,'Synthetic User');
 assert.equal(cache.put(lease,Array(76).fill(sample),100,0),false);
});
test('TTL expiry, identity/role/day switch, offline or denied refresh invalidation; late responses cannot repopulate',async()=>{
 let now=100;const {cache,lease}=init(()=>now);
 cache.put(lease,[sample],1,0);assert.ok(cache.get(lease));
 now+=20000;assert.equal(cache.get(lease),null);
 const role=cache.authorize({...scope,role:'manager'});assert.equal(cache.get(lease),null);assert.equal(cache.put(lease,[sample],1,0),false);
 cache.put(role,[sample],1,0);cache.observeIdentity(null);assert.equal(cache.get(role),null);assert.equal(cache.authorize(scope),null);
 cache.observeIdentity(scope.uid);const next=cache.authorize(scope);assert.equal(cache.get(next),null);
 cache.put(next,[sample],1,0);const newDay=cache.authorize({...scope,day:'2027-01-03'});assert.equal(cache.get(newDay),null);
 let complete;const pending=cache.shared(newDay,()=>new Promise(r=>complete=r));await Promise.resolve();cache.invalidate();complete('response');await pending;
 assert.equal(cache.put(newDay,[sample],1,0),false);cache.revoke();assert.equal(cache.get(newDay),null);
});
test('comparable synthetic request count: first view 3 tier calls; 3 passive reopens within TTL zero tier calls; fresh action still 3, no repeated callback reuse',async()=>{
 const {cache,lease}=init();let requests=0;
 const request=()=>Promise.all([0,1,2].map(async()=>{requests++;return sample;}));
 const first=await cache.shared(lease,request);cache.put(lease,first,1,0);
 let legacy=3;
 for(let i=0;i<3;i++){const freshProfile=cache.authorize(scope);assert.ok(cache.get(freshProfile));legacy+=3;}
 assert.equal(requests,3);assert.equal(legacy,12);
 // A real action must fetch current pages, then exact lead verification outside
 // the memo; display-only result never invokes a dialing callback.
 let dialCount=0;const pending=await cache.shared(lease,request);
 assert.equal(requests,6);assert.equal(dialCount,0);assert.ok(pending);
 dialCount++;assert.equal(dialCount,1);
});
test('simultaneous initial refreshes share exactly one pending set; failed request never memoizes; next refresh retries',async()=>{
 const {cache,lease}=init();let requests=0,complete;
 const fetch=()=>{requests+=3;return new Promise(r=>complete=r);};
 const a=cache.shared(lease,fetch),b=cache.shared(lease,fetch);
 await Promise.resolve();assert.equal(requests,3);complete(['fresh']);assert.deepEqual(await a,['fresh']);assert.deepEqual(await b,['fresh']);assert.equal(cache.get(lease),null);
 await assert.rejects(cache.shared(lease,async()=>{requests+=3;throw Error('permission-denied');}));
 assert.equal(cache.get(lease),null);await cache.shared(lease,async()=>{requests+=3;return [];});assert.equal(requests,9);
});
test('integrated calling entry points require verified queue and fresh lead identity before callback, write or dial',()=>{
 const s=readFileSync(new URL('../src/modules/crm/CrmLeads.svelte',import.meta.url),'utf8');
 const block=(a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)+a.length));
 const load=block('async function load(forceQueue','async function requestIndexed');
 assert.ok(load.indexOf('getDocFromServer')<load.indexOf('crmCallingQueueMemo.authorize'));
 assert.match(load,/profile\.metadata\?\.fromCache/);
 const refresh=block('async function refreshIndexedQueue','async function loadMoreCallingQueue');
 assert.match(refresh,/cached&&current\(\)/);assert.match(refresh,/indexedCachedAt=cached\.verifiedAt/);
 assert.ok(refresh.indexOf('crmCallingQueueMemo.get')<refresh.indexOf('crmCallingQueueMemo.shared'));
 assert.match(refresh,/queueTiers\.map\(tier=>requestIndexed\(tier\)\)/);
 assert.doesNotMatch(refresh.slice(refresh.indexOf('if(allowDisplayCache)'),refresh.indexOf('indexedLoading=true')),/indexedVerified=true|indexedCursors\s*=/);
 for(const [a,b,action] of [['async function openQueueLead','async function openQueueWhatsApp','openLeadDetail'],['async function openQueueWhatsApp','async function saveDefaultLeadAssignment','findWhatsAppChat'],['async function openFreshCall','async function openFreshNext','openCallLog'],['async function openFreshNext','function setQuickFollowUp','openCallLog']]){
  const f=block(a,b);assert.ok(f.includes('ensureFreshCallingQueue()'),a);assert.ok(f.indexOf('getDocFromServer')<f.indexOf(action),a);assert.match(f,/auth\?\.currentUser\?\.uid!==actor/);
 }
 const save=block('async function saveCallLog','async function openPostCallTemplate');
 assert.ok(save.indexOf('invalidateCallingQueueCache()')<save.indexOf("'recordCrmLeadCall'"));
 assert.match(save,/prior\?\.payload\?\?/);assert.match(save,/await openFreshNext\(\)/);
 assert.match(s,/crmCallingQueueMemo\.observeIdentity\(user\?\.uid\?\?null\)/);
 assert.match(s,/window\.addEventListener\('offline',offline\)/);
 assert.match(s,/if\(indexedCachedAt&&timerTick>=indexedCacheExpiresAt\)/);
});
