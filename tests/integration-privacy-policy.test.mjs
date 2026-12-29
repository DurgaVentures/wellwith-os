import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
const html=readFileSync(new URL('../public/integration-privacy-policy.html',import.meta.url),'utf8');
const worker=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
test('standalone public policy, no script/forms/external assets and verified request contact',()=>{
 assert.match(html,/<!doctype html>/i);assert.match(html,/<html lang="en">/);assert.match(html,/<main id="main"/);
 assert.match(html,/href="\/privacy-policy"/);assert.match(html,/id="data-requests"/);
 assert.match(html,/mailto:durgaventuresindia@gmail.com\?subject=WELLWITH%20OS%20data%20request/);
 assert.match(html,/Production advertising-data synchronisation has not been activated/);
 assert.match(html,/<code>ads_read<\/code>/);assert.doesNotMatch(html,/<script\b|<iframe\b|<form\b|(?:src|href)="https?:\/\//i);
});
test('exact integration page navigation never replaces or falls back to the cached app shell; normal routes unchanged',async()=>{
 const listeners={},cacheWrites=[];let fetches=0,responded,fail=false;
 const origin='https://store.wellwithkarnataka.in';
 const shell={ok:true,clone(){return this;}};
 runInNewContext(worker,{self:{registration:{scope:origin+'/'},location:{origin},addEventListener:(name,handler)=>listeners[name]=handler},URL,Request,Response,fetch:async()=>{fetches++;if(fail)throw new Error('offline');return shell;},caches:{open:async()=>({put:async(...v)=>cacheWrites.push(v)}),match:async()=>shell}});
 const request=url=>{responded=undefined;listeners.fetch({request:{method:'GET',mode:'navigate',url},respondWith:value=>responded=value});return responded;};
 assert.equal(request(origin+'/integration-privacy-policy.html'),undefined);assert.equal(request(origin+'/integration-privacy-policy.html?source=review'),undefined);assert.equal(fetches,0);assert.deepEqual(cacheWrites,[]);
 assert.equal(await request(origin+'/privacy-policy'),shell);assert.equal(fetches,1);assert.equal(cacheWrites.length,1);assert.equal(cacheWrites[0][0],origin+'/');
 fail=true;assert.equal(await request(origin+'/'),shell);assert.equal(fetches,2);assert.equal(cacheWrites.length,1);
 assert.equal(request(origin+'/integration-privacy-policy.html'),undefined);assert.equal(fetches,2);
 const legacyOrigin='https://example.github.io',legacyScope=legacyOrigin+'/wellwith-os/';
 runInNewContext(worker,{self:{registration:{scope:legacyScope},location:{origin:legacyOrigin},addEventListener:(name,handler)=>listeners[name]=handler},URL,Request,Response,fetch:async()=>{fetches++;return shell;},caches:{open:async()=>({put:async(...v)=>cacheWrites.push(v)}),match:async()=>shell}});
 assert.equal(request(legacyScope+'integration-privacy-policy.html'),undefined);assert.equal(fetches,2);
 assert.equal(await request(legacyScope),shell);assert.equal(cacheWrites.at(-1)[0],legacyScope);
});
