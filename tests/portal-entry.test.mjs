import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import vm from 'node:vm';
import {resolvePortalRoute} from '../src/app/portalRoute.ts';

test('new route resolver exactly preserves old view, titles and precedence',()=>{
 const paths=['/','/wellwith-os/','/privacy-policy','/privacy-policy/','/privacy-policy.html','/install','/install/','/other'];
 const policies=['','privacy','shipping','returns','terms','unknown'];
 for(const path of paths)for(const storeBuild of [false,true])for(const legacy of ['', '0','1'])for(const install of ['','0','1'])for(const qr of ['', 'sample'])for(const requestedPolicy of policies){
  const p=new URLSearchParams();if(legacy)p.set('store',legacy);if(install)p.set('install',install);if(qr)p.set('qr',qr);if(requestedPolicy)p.set('policy',requestedPolicy);
  const pathname=path.replace(/\/$/,'');
  const direct=pathname==='/privacy-policy'||pathname==='/privacy-policy.html';
  const policy=direct||['privacy','shipping','returns','terms'].includes(requestedPolicy);
  const installPage=pathname==='/install'||p.get('install')==='1';
  const store=storeBuild||p.get('store')==='1';
  const old=policy?'policy':installPage&&store?'install':store&&p.has('qr')?'qr':store?'store':'staff';
  const actual=resolvePortalRoute(path,p.toString(),storeBuild);
  assert.equal(actual.view,old);
  assert.equal(actual.title,policy?'WELLWITH · Policies':installPage?'WELLWITH · Install':store?'WELLWITH · Customer Store':'WELLWITH OS · New Build');
  assert.equal(actual.description,policy?'WELLWITH customer policies and terms':installPage?'Install the WELLWITH customer app':store?'WELLWITH customer reorder store':'WELLWITH OS business workspace');
  if(policy)assert.equal(actual.policy,direct?'privacy':requestedPolicy);
  if(actual.view==='qr')assert.equal(actual.qrId,qr);
 }
 assert.equal(resolvePortalRoute('/','?store=1&qr=',false).view,'qr');
});

export function closure(manifest,key,seen=new Set(),expand=false){
 if(!key||seen.has(key)||!manifest[key])return new Set();seen.add(key);
 const entry=manifest[key];const result=new Set([entry.file,...(entry.css??[]),...(entry.assets??[])]);
 for(const child of entry.imports??[])for(const f of closure(manifest,child,seen))result.add(f);
 if(expand)for(const child of entry.dynamicImports??[])for(const f of closure(manifest,child,seen))result.add(f);
 return result;
}
export function manifestFor(dir){return JSON.parse(readFileSync(resolve(dir,'.vite/manifest.json'),'utf8'));}
export function entryKey(m){return Object.keys(m).find(k=>m[k].isEntry);}
export function posKey(m){return Object.keys(m).find(k=>k.endsWith('/modules/pos/PosHome.svelte'));}
function actualPrecache(manifest){
 const context={URL,self:{registration:{scope:'https://fixture.invalid/wellwith-os/'},location:{origin:'https://fixture.invalid'},addEventListener(){}},console};
 vm.runInNewContext(readFileSync(new URL('../public/sw.js',import.meta.url),'utf8'),context);
 return new Set(Array.from(context.addManifestAssets(manifest),url=>new URL(url).pathname.replace('/wellwith-os/','')));
}
test('actual app/store Vite manifests split only heavy legacy shop, preserve staff/Pos precache and store entry',()=>{
 for(const dir of ['dist-app','dist-store'])assert.ok(existsSync(resolve(dir,'.vite/manifest.json')),'Build both modes before running this test.');
 const staff=manifestFor('dist-app'),store=manifestFor('dist-store');
 const entry=entryKey(staff),storeEntry=entryKey(store),pos=posKey(staff);
 assert.equal(entry,'index.html');assert.equal(storeEntry,'index.html');assert.ok(pos);
 const staffAssets=closure(staff,entry);
 const legacy=Object.keys(staff).find(k=>k.endsWith('/modules/customerStore/CustomerStore.svelte'));
 assert.ok(legacy,'legacy store route still emitted');
 assert.ok(staff[entry].dynamicImports.includes(legacy));
 assert.ok(!staffAssets.has(staff[legacy].file),'staff entry must not include heavy legacy shop');
 assert.ok(!posKey(store),'dedicated store must not include staff POS graph');
 assert.ok(!Object.keys(store).some(k=>k.endsWith('/modules/dashboard/Dashboard.svelte')));
 assert.ok(!Object.keys(store).some(k=>k.endsWith('/modules/customerStore/CustomerStore.svelte')&&store[k].isDynamicEntry),'default shop eager, no new store startup waterfall');
 const staffCache=actualPrecache(staff),storeCache=actualPrecache(store);
 for(const f of [...staffAssets,...closure(staff,pos,new Set(),true)])assert.ok(staffCache.has(f),'missing staff/pos offline asset: '+f);
 // Dedicated store retains the old install behavior: normal visited hashed assets
 // are cached by the existing fetch handler, not redundantly fetched at install.
 assert.equal(storeCache.size,0);
 // Preserve the former embedded shop's first-offline use via background static precache.
 for(const f of closure(staff,legacy))assert.ok(staffCache.has(f),'missing legacy shop offline asset: '+f);
 console.log('Actual manifests: staff entry',staffAssets.size,'files; staff+POS precache',staffCache.size,'files; store entry/precache',storeCache.size,'files');
});
