import assert from 'node:assert/strict';
import test from 'node:test';
import {buildSync} from 'esbuild';
const {outputFiles}=buildSync({stdin:{contents:"export * from './src/services/firebase/displayReadCache.ts';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const {createDisplayReadCache,createReportDirectoryCountCache,reportDirectoryCountCache,dashboardDisplayReadCache}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('one actor / role / date / capabilities, bounded TTL, no cross-account data or late revoked write',()=>{
 let now=0;const cache=createDisplayReadCache(20000,()=>now),owner={uid:'a',role:'owner'},staff={uid:'b',role:'cashier'};
 cache.setSession(owner);const k=cache.key(owner,'2027-01-02',[true,false]),revision=cache.revision();
 const value={cards:[{label:'Sales today',value:'₹100',note:'sample',action:'sales',icon:'₹'}],loadedAt:'08:20'};
 cache.put(k,value,revision);assert.deepEqual(cache.get(k),value);assert.equal(cache.get(cache.key(owner,'2027-01-03',[true,false])),null);assert.equal(cache.get(cache.key(owner,'2027-01-02',[false,true])),null);
 cache.get(k).cards[0].value='modified';assert.equal(cache.get(k).cards[0].value,'₹100');
 now=19999;assert.ok(cache.get(k));now=20000;assert.equal(cache.get(k),null);
 cache.clear();cache.put(k,value,revision);assert.equal(cache.get(k),null);
 cache.put(k,value,cache.revision());cache.setSession(staff);assert.equal(cache.get(k),null);assert.equal(cache.key(owner,'2027-01-02',[true,false]),null);
 cache.put(k,value,revision);assert.equal(cache.get(k),null);
 const sk=cache.key(staff,'2027-01-02',[true,false]);cache.put(sk,value,cache.revision());cache.setSession(null);assert.equal(cache.get(sk),null);
});
test('fixture read accounting: 7 dashboard queries and up to 1781 returned docs per load; reuse gives zero additional reads',()=>{
 const counts=[201,201,201,501,501,75,101];assert.equal(counts.reduce((a,b)=>a+b,0),1781);
 let now=0,reads=0;const cache=createDisplayReadCache(20000,()=>now),actor={uid:'a',role:'owner'};cache.setSession(actor);
 const k=cache.key(actor,'2027-01-02',[true]),revision=cache.revision(),value={cards:[],loadedAt:'08:20'};
 const load=()=>cache.get(k)??(reads+=1781,cache.put(k,value,revision),value);
 load();load();load();assert.equal(reads,1781);now=20000;load();assert.equal(reads,3562);
});

test('report directory count cache is aggregate only, exact actor, 20-second TTL and revision guarded',()=>{
 let now=0;const c=createReportDirectoryCountCache(20000,()=>now),actor=Object.freeze({uid:'a',role:'owner'}),other=Object.freeze({uid:'a',role:'owner'}),values={customers:100,suppliers:10,loadedAt:'09:00'};
 const revision=c.revision();c.put(actor,{...values,records:[{id:'must-not-cache'}]},revision);assert.deepEqual(c.get(actor),values);assert.equal(c.get(other),null);assert.equal(c.get(null),null);
 c.get(actor).customers=0;assert.equal(c.get(actor).customers,100);now=20000;assert.equal(c.get(actor),null);
 c.clear();c.put(actor,values,revision);assert.equal(c.get(actor),null);c.put(actor,{...values,customers:-1},c.revision());assert.equal(c.get(actor),null);c.put(actor,{...values,customers:5000},c.revision());assert.equal(c.get(actor),null);
 c.put(actor,values,c.revision());c.clear();assert.equal(c.get(actor),null);
});
test('existing dashboard invalidation and role/session clearing also erase cached directory aggregate',()=>{
 const actor=Object.freeze({uid:'a',role:'owner'}),values={customers:100,suppliers:10,loadedAt:'09:00'};
 dashboardDisplayReadCache.setSession(actor);reportDirectoryCountCache.put(actor,values,reportDirectoryCountCache.revision());assert.deepEqual(reportDirectoryCountCache.get(actor),values);
 dashboardDisplayReadCache.clear();assert.equal(reportDirectoryCountCache.get(actor),null);
 reportDirectoryCountCache.put(actor,values,reportDirectoryCountCache.revision());dashboardDisplayReadCache.setSession(null);assert.equal(reportDirectoryCountCache.get(actor),null);
});
