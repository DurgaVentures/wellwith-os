import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5193,base='http://127.0.0.1:'+port,opaque='a'.repeat(36);
const install='https://store.wellwithkarnataka.in/?install=1';
const maps='https://www.google.com/maps/search/?api=1&query=Wellwith+Seabuckthorn+Natural+Wellness+Store+Mangalore&query_place_id=ChIJjaOykjxbozsRdy5d2o5HYIY';
const permanent='https://store.wellwithkarnataka.in/?qr='+opaque;
const fake=`
export const collection=(_,...p)=>p.join('/');export const doc=(_,...p)=>p.join('/');export const query=(ref,...f)=>ref;export const limit=n=>n;
export const getDoc=async()=>({metadata:{fromCache:false,hasPendingWrites:false},exists:()=>true,data:()=>({status:'active',role:new URLSearchParams(location.search).get('role')||'super_admin',displayName:'Fixture'})});
export const getDocFromServer=getDoc;export const getDocs=async()=>({docs:[],metadata:{fromCache:false,hasPendingWrites:false}});export const getDocsFromServer=getDocs;export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return ()=>{};};
export const httpsCallable=(_f,name)=>async p=>{if(name!=='manageQrCodes')throw Error('Unexpected fixture callable');window.__calls.push(p);
if(p.action==='list')return {data:{records:window.__rows,nextCursor:null}};
if(p.action==='create'){if(window.__receipt){if(JSON.stringify(p)!==JSON.stringify(window.__receipt.p))throw Error('Request mismatch');return {data:window.__receipt.r};}const r={saved:true,id:'${opaque}',revision:1};window.__rows=[{...p,id:r.id,revision:1,direct:true}];window.__receipt={p,r};throw Error('Synthetic lost reply');}
if(p.action==='update'){const r=window.__rows.find(x=>x.id===p.id);if(r.revision!==p.expectedRevision)throw Object.assign(Error('Stale QR'),{code:'functions/aborted'});const n={...r,...p,revision:r.revision+1,direct:p.destination.includes('store.wellwithkarnataka.in')};window.__rows=[n];return {data:{saved:true,id:n.id,revision:n.revision}};}throw Error('Unexpected fixture action');};`;
const vite=await createServer({mode:'store',configFile:false,server:{host:'127.0.0.1',port,strictPort:true},optimizeDeps:{exclude:['firebase/auth','firebase/firestore','firebase/functions']},plugins:[{name:'qr-isolated',enforce:'pre',resolveId(id){if(['firebase/auth','firebase/firestore','firebase/functions'].includes(id))return '\0qr-fake';},load(id){if(id==='\0qr-fake')return fake;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Admin from './modules/administration/SuperAdmin.svelte';import App from './app/App.svelte';import {QRCodeReader,RGBLuminanceSource,BinaryBitmap,HybridBinarizer} from '@zxing/library';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';window.__decodePng=async data=>{const img=new Image();img.src=data;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data,gray=new Uint8ClampedArray(canvas.width*canvas.height);for(let i=0;i<gray.length;i++)gray[i]=rgba[i*4];const text=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray,canvas.width,canvas.height)))).getText();return {text,width:canvas.width,height:canvas.height};};const admin=new URLSearchParams(location.search).has('adminFixture');if(admin)document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(admin?Admin:App,{target:document.getElementById(admin?'fixture':'app')});`;
 if(id.endsWith('/services/firebase/client.ts'))return 'export const auth={currentUser:{uid:"fixture"}},db={},functions={},hasConfig=true;';
 if(id.endsWith('/src/app/AppShell.svelte'))return '<p>Internal shell not used</p>';
 if(id.endsWith('/modules/customerStore/CustomerStore.svelte'))return '<h1>Normal shop sign-in fixture</h1>';
 }},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
async function pageFor(width,mode='none'){
 const p=await browser.newPage({viewport:{width,height:844},acceptDownloads:true});p.setDefaultTimeout(30000);
 await p.addInitScript(m=>{window.__rows=[];window.__calls=[];window.__resolverCalls=[];window.__mode=m;},mode);
 await p.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.hostname==='127.0.0.1'||u.hostname==='localhost')return route.continue();
  if(u.hostname==='asia-south1-wellwithosnew.cloudfunctions.net'&&u.pathname==='/resolveQrCode'){
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':base,'access-control-allow-methods':'POST','access-control-allow-headers':'content-type'}});
   const headers=req.headers();assert.equal(headers.authorization,undefined);assert.equal(headers.cookie,undefined);
   assert.deepEqual(req.postDataJSON(),{data:{id:opaque}});
   const result=mode==='direct'?{available:true,destination:install,direct:true}:mode==='external'?{available:true,destination:'https://public.web.com/path?ref=fixture',direct:false}:mode==='malformed'?{available:true,destination:'https://127.0.0.1/',direct:true}:{available:false};
   return route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':base},body:JSON.stringify({result})});
  }
  // Record navigation by fulfilling target with a synthetic HTML destination,
  // not by contacting any actual domain.
  if(u.hostname==='store.wellwithkarnataka.in'&&u.searchParams.get('install')==='1'||u.hostname==='public.web.com')return route.fulfill({status:200,contentType:'text/html',body:'<h1>Fixture destination</h1>'});
  return route.abort();
 });
 return p;
}
async function decoded(p,button,expected){const wait=p.waitForEvent('download');await button.click();const download=await wait;assert.match(download.suggestedFilename(),/-qr\.png$/);const bytes=await readFile(await download.path());assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);const data='data:image/png;base64,'+bytes.toString('base64');const got=await p.evaluate(v=>window.__decodePng(v),data);assert.deepEqual(got,{text:expected,width:1024,height:1024});}
async function fit(p,label){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),label+' overflow');}
try{
 for(const width of [320,390,768,1280]){
  const p=await pageFor(width);await p.goto(base+'/?adminFixture=1');await p.getByRole('button',{name:'QR Code',exact:true}).click();const qr=p.getByRole('region',{name:'QR Code manager'});await qr.waitFor();
  const cards=qr.locator('.static-cards article');assert.equal(await cards.count(),2);
  await decoded(p,cards.nth(0).getByRole('button',{name:'PNG'}),install);await decoded(p,cards.nth(1).getByRole('button',{name:'PNG'}),maps);await fit(p,width+' fixed QR');
  // Print opens only an isolated sheet. Stub the physical print dialog.
  await p.evaluate(()=>{const open=window.open.bind(window);window.open=(...args)=>{const w=open(...args);if(w)w.print=()=>{w.__qrPrinted=true;};return w;};});
  const popupWait=p.waitForEvent('popup');await cards.nth(0).getByRole('button',{name:'Print',exact:true}).click();const popup=await popupWait;
  await popup.getByRole('heading',{name:'Install WELLWITH app'}).waitFor();await popup.waitForFunction(()=>window.__qrPrinted===true);assert.equal(await popup.getByText(install,{exact:true}).count(),1);assert.equal(await popup.getByText('User management',{exact:true}).count(),0);await popup.close();
  await qr.getByLabel('QR name').fill('Fixture flexible QR');await qr.getByLabel('Destination link').fill('https://127.0.0.1/');assert.ok(await qr.getByRole('button',{name:'Create QR code'}).isDisabled());
  await qr.getByLabel('Destination link').fill(install);await qr.getByRole('button',{name:'Create QR code'}).click();await qr.getByRole('button',{name:'Retry saved request'}).waitFor();await qr.getByRole('button',{name:'Retry saved request'}).click();await qr.getByText(permanent,{exact:true}).waitFor();
  const requests=await p.evaluate(()=>window.__calls.filter(c=>c.action==='create'));assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);
  const preview=qr.locator('.preview');await decoded(p,preview.getByRole('button',{name:'PNG'}),permanent);
  await qr.getByLabel('Destination link').fill(maps);await qr.getByRole('button',{name:'Save changes'}).click();await preview.getByText('Active · Revision 2',{exact:true}).waitFor();await decoded(p,preview.getByRole('button',{name:'PNG'}),permanent);
  await qr.getByLabel('QR active').uncheck();await qr.getByRole('button',{name:'Save changes'}).click();await preview.getByText('Disabled · Revision 3',{exact:true}).waitFor();await fit(p,width+' dynamic QR');
  await p.close();
  const denied=await pageFor(width);await denied.goto(base+'/?adminFixture=1&role=owner');await denied.getByText('Super Admin access required',{exact:true}).waitFor();assert.equal(await denied.getByRole('button',{name:'QR Code',exact:true}).count(),0);await denied.close();
  for(const mode of ['direct','external','missing','malformed']){const s=await pageFor(width,mode);await s.goto(base+'/?qr='+opaque);if(mode==='direct'){await s.getByRole('heading',{name:'Fixture destination'}).waitFor();assert.equal(s.url(),install);}else if(mode==='external'){await s.getByRole('heading',{name:'Open external website?'}).waitFor();assert.ok(await s.getByText('public.web.com',{exact:true}).isVisible());assert.equal(await s.getByText('ref=fixture',{exact:false}).count(),0);assert.equal(new URL(s.url()).origin,base);await fit(s,width+' external');await s.getByRole('link',{name:'Continue to website'}).click();await s.getByRole('heading',{name:'Fixture destination'}).waitFor();}else{await s.getByRole('heading',{name:'QR link unavailable'}).waitFor();await fit(s,width+' unavailable');await s.getByRole('link',{name:'Continue to WELLWITH store'}).click();await s.getByRole('heading',{name:'Normal shop sign-in fixture'}).waitFor();}await s.close();}
  const invalid=await pageFor(width);await invalid.goto(base+'/?qr=invalid');await invalid.getByRole('heading',{name:'QR link unavailable'}).waitFor();await invalid.goto(base+'/?install=1&qr='+opaque);await invalid.getByRole('heading',{name:'Get the WELLWITH app'}).waitFor();await invalid.goto(base+'/?policy=privacy&qr='+opaque);await invalid.getByRole('heading',{name:'Privacy Policy',exact:true}).waitFor();await invalid.close();
  console.log(width+'px: actual Super Admin QR manager, independent PNG decode fixed/dynamic, lost save replay, stable link after update, disable, role denial, public direct/external/unavailable/private, legal/install precedence passed');
 }
}finally{await browser.close();await vite.close();}
