import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {releaseEntry} from '../src/app/appUpdate.ts';

const worker=fs.readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
function fixture({fail=false}={}) {
  const handlers=new Map(),writes=[],calls=[];
  const cached=new Response('cached shell');
  const context={
    URL,Request,Response,console,
    self:{registration:{scope:'https://app.example/'},location:{origin:'https://app.example'},addEventListener:(type,fn)=>handlers.set(type,fn)},
    caches:{open:async()=>({put:async(key,response)=>writes.push([key,await response.text()]),match:async()=>null}),match:async()=>cached},
    fetch:async(request,options)=>{calls.push([request,options]);if(fail)throw Error('fixture offline');return new Response('fresh shell');}
  };
  vm.runInNewContext(worker,context);
  return {writes,calls,handlers};
}
test('navigation bypasses stale HTTP cache while retaining offline fallback',async()=>{
 const f=fixture(),request={method:'GET',mode:'navigate',url:'https://app.example/?fresh=1'};let response;
 f.handlers.get('fetch')({request,respondWith:p=>response=p});
 assert.equal(await (await response).text(),'fresh shell');
 assert.equal(f.calls[0][1].cache,'no-store');assert.deepEqual(f.writes,[['https://app.example/','fresh shell']]);
 const offline=fixture({fail:true});offline.handlers.get('fetch')({request,respondWith:p=>response=p});
 assert.equal(await (await response).text(),'cached shell');assert.equal(offline.writes.length,0);
});
test('worker does not intercept sends or cross-origin service calls',()=>{
 const f=fixture();let intercepted=false;
 for(const request of [{method:'POST',mode:'cors',url:'https://app.example/'},{method:'GET',mode:'navigate',url:'https://other.example/'}])f.handlers.get('fetch')({request,respondWith:()=>{intercepted=true;}});
 assert.equal(intercepted,false);assert.equal(f.calls.length,0);
});
test('version check identifies only same-origin hashed app entry',()=>{
 const doc=(...srcs)=>({querySelectorAll:()=>srcs.map(src=>({getAttribute:()=>src}))});
 const base=new URL('https://app.example/wellwith-os/');
 assert.equal(releaseEntry(doc('./assets/index-abc123.js'),base).pathname,'/wellwith-os/assets/index-abc123.js');
 assert.equal(releaseEntry(doc('https://other.example/assets/index-evil.js','/src/main.ts'),base),null);
 assert.notEqual(releaseEntry(doc('./assets/index-new456.js'),base).pathname,releaseEntry(doc('./assets/index-abc123.js'),base).pathname);
});
test('staff HTML and worker have no-cache headers without altering rules or store config',()=>{
 const config=JSON.parse(fs.readFileSync(new URL('../firebase.json',import.meta.url),'utf8'));
 const app=config.hosting.find(x=>x.target==='app');
 for(const source of ['/','**/*.html','/sw.js'])assert.match(app.headers.find(x=>x.source===source).headers[0].value,/no-cache/);
 assert.equal(config.firestore.rules,'firestore.rules');
 assert.equal(config.hosting.find(x=>x.target==='store').headers,undefined);
});
