// Actual production-build entry routes and service-worker cache on an isolated local origin.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,readFileSync,statSync} from 'node:fs';
import {extname,join,resolve} from 'node:path';
import {chromium} from 'playwright-core';
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
async function host(dir,prefix='/'){
 const root=resolve(dir),requests=[];let blocked=false;
 const server=createServer((req,res)=>{
  if(blocked){requests.push('offline:'+req.url);res.destroy();return;}
  try{
   const u=new URL(req.url,'http://127.0.0.1');const rel=u.pathname.startsWith(prefix)?u.pathname.slice(prefix.length):u.pathname.slice(1);
   let file=resolve(root,rel);if(!file.startsWith(root+'/')&&file!==root)return res.writeHead(403).end();
   if(!existsSync(file)||!statSync(file).isFile()){if(rel.endsWith('.js')||rel.endsWith('.css')||rel.includes('manifest'))return res.writeHead(404).end();file=join(root,'index.html');}
   requests.push(rel||'index.html');res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':rel.startsWith('assets/')?'public, max-age=31536000, immutable':'no-cache'});res.end(readFileSync(file));
  }catch{res.writeHead(500).end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return{origin:'http://127.0.0.1:'+server.address().port,prefix,root,requests,setOffline(value){blocked=value;},close:()=>new Promise(r=>server.close(r))};
}
function manifest(h){return JSON.parse(readFileSync(join(h.root,'.vite/manifest.json'),'utf8'))}
function entryKey(m){return Object.keys(m).find(k=>m[k].isEntry)}
function closure(m,k,seen=new Set(),expand=false){
 if(!k||seen.has(k)||!m[k])return new Set();seen.add(k);const v=m[k],a=new Set([v.file,...(v.css??[]),...(v.assets??[])]);
 for(const x of v.imports??[])for(const f of closure(m,x,seen))a.add(f);if(expand)for(const x of v.dynamicImports??[])for(const f of closure(m,x,seen))a.add(f);return a;
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const hosts=[];
async function start(dir,prefix){const h=await host(dir,prefix);hosts.push(h);return h;}
async function contextFor(h,width){const c=await browser.newContext({viewport:{width,height:844}});await c.route('**/*',r=>new URL(r.request().url()).origin===h.origin?r.continue():r.abort());return c;}
async function show(p,h,suffix,selector){const start=performance.now();await p.goto(h.origin+h.prefix+suffix,{waitUntil:'domcontentloaded'});await p.locator(selector).first().waitFor({timeout:20000});return Math.round(performance.now()-start)}
function assets(h,from){return h.requests.slice(from).filter(x=>x.startsWith('assets/')&&/\.(?:js|css)$/.test(x))}
async function addWorker(p,h,required){
 await p.evaluate(async prefix=>{await navigator.serviceWorker.register(prefix+'sw.js',{scope:prefix});await navigator.serviceWorker.ready;},h.prefix);
 await p.waitForFunction(async files=>!!navigator.serviceWorker.controller&&(await Promise.all(files.map(f=>caches.match(f)))).every(Boolean),required.map(f=>h.origin+h.prefix+f),{timeout:30000});
}
async function checkRoutes(app,store){
 for(const width of [320,390,768,1280]){
  for(const [h,routes] of [[app,[['','.app-frame'],['?store=1','.store-shell'],['privacy-policy?policy=terms','.policy-shell'],['?store=1&install=1&qr=fixture','.install-page'],['?store=1&qr=fixture','.qr-resolver'],['?policy=shipping&store=1&install=1&qr=fixture','.policy-shell'],['?install=1','.app-frame']]], [store,[['','.store-shell'],['?store=0','.store-shell'],['privacy-policy.html?store=1','.policy-shell'],['install?qr=fixture','.install-page'],['?qr=fixture','.qr-resolver']]]]){
   const c=await contextFor(h,width),p=await c.newPage();p.setDefaultTimeout(20000);
   for(const [suffix,selector] of routes){await show(p,h,suffix,selector);assert.ok(await p.locator(selector).first().isVisible());if(selector!=='.app-frame')assert.equal(await p.locator('.app-frame').count(),0);}
   await c.close();
  }
  console.log(width+'px: staff/store direct, legacy, legal, install, QR and priority routes verified');
 }
}
async function measureAndOffline(h,kind,offlineLegacy=true,label=kind){
 const c=await contextFor(h,390),p=await c.newPage();p.setDefaultTimeout(30000);
 const m=manifest(h),entry=entryKey(m),pos=Object.keys(m).find(k=>k.endsWith('/modules/pos/PosHome.svelte'));
 const initial=closure(m,entry),required=pos?new Set([...initial,...closure(m,pos,new Set(),true)]):initial;
 const legacy=Object.keys(m).find(k=>k.endsWith('/modules/customerStore/CustomerStore.svelte'));
 if(kind==='staff'&&offlineLegacy){assert.ok(legacy);for(const f of closure(m,legacy))required.add(f);}
 const selector=kind==='staff'?'.app-frame':'.store-shell';
 const before=h.requests.length,cold=await show(p,h,'',selector);const coldAssets=assets(h,before);
 await addWorker(p,h,kind==='staff'?[...required]:[]);
 if(kind==='store') {
  // Keep the original dedicated store worker behavior: no new install-prefetch
  // of the initial code; a normal controlled visit caches hashed resources.
  assert.equal(await p.evaluate(async files=>(await Promise.all(files.map(f=>caches.match(f)))).filter(Boolean).length,[...initial].map(f=>h.origin+h.prefix+f)),0);
  await show(p,h,'',selector);
  await p.waitForFunction(async files=>(await Promise.all(files.map(f=>caches.match(f)))).every(Boolean),[...required].map(f=>h.origin+h.prefix+f),{timeout:30000});
 }
 const warmFrom=h.requests.length;const warm=await show(p,h,'',selector);const warmAssets=assets(h,warmFrom);
 assert.equal(warmAssets.length,0,'warm hashed entry served by actual worker cache');
 if(kind==='staff'){
  h.setOffline(true);await c.setOffline(true);await show(p,h,'',selector);
  await show(p,h,'privacy-policy','.policy-shell');await show(p,h,'?store=1&install=1','.install-page');
  // First-ever legacy shop remains available offline after worker installation,
  // as it was in the old embedded staff entry. It was not requested online.
  await show(p,h,'?store=1','.store-shell');
 }else{
  h.setOffline(true);await c.setOffline(true);await show(p,h,'','.store-shell');await show(p,h,'privacy-policy','.policy-shell');
 }
 h.setOffline(false);await c.setOffline(false);
 console.log(JSON.stringify({kind:label,coldLocalMs:cold,warmWorkerLocalMs:warm,coldNetworkAssetCount:coldAssets.length,warmNetworkAssetCount:warmAssets.length,offlineAssetsVerified:required.size}));
 await c.close();
}
try{
 const app=await start('dist-app'),store=await start('dist-store'),pages=await start('dist-app','/wellwith-os/');
 await checkRoutes(app,store);
 const pagesContext=await contextFor(pages,390),pagesTab=await pagesContext.newPage();
 for(const [suffix,selector] of [['','.app-frame'],['?store=1','.store-shell'],['?policy=privacy','.policy-shell'],['?store=1&install=1','.install-page'],['?store=1&qr=fixture','.qr-resolver']])await show(pagesTab,pages,suffix,selector);
 await pagesContext.close();console.log('GitHub Pages base-path query routes verified');
 await measureAndOffline(app,'staff');await measureAndOffline(store,'store');
 if(process.env.BASELINE_DIR){
  const oldApp=await start(join(process.env.BASELINE_DIR,'dist-app')),oldStore=await start(join(process.env.BASELINE_DIR,'dist-store'));
  await measureAndOffline(oldApp,'staff',false,'baseline staff');
  await measureAndOffline(oldStore,'store',false,'baseline store');
  // Interleave fresh contexts so one local timing is not mistaken for a speedup.
  const samples={};for(let trial=0;trial<5;trial++)for(const [h,kind,selector] of [[oldApp,'baseline staff','.app-frame'],[app,'candidate staff','.app-frame'],[oldStore,'baseline store','.store-shell'],[store,'candidate store','.store-shell']]){
   const c=await contextFor(h,390),p=await c.newPage();(samples[kind]??=[]).push(await show(p,h,'',selector));await c.close();
  }for(const [kind,ms] of Object.entries(samples))console.log(JSON.stringify({kind,coldLocalSamplesMs:ms,median:ms.slice().sort((a,b)=>a-b)[Math.floor(ms.length/2)]}));
 }
}finally{await browser.close();await Promise.all(hosts.map(h=>h.close()));}
