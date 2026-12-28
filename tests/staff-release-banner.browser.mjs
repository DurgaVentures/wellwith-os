import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {chromium} from 'playwright-core';

const shell=readFileSync('src/app/AppShell.svelte','utf8');
const main=readFileSync('src/main.ts','utf8');
assert.ok(shell.includes('<section class="page-content">\n      <div id="staff-release-update-slot" class="staff-release-slot"></div>'));
assert.ok(main.includes("import.meta.env.MODE !== 'store'")&&main.includes("!new URLSearchParams(window.location.search).has('store')")&&main.includes("!new URLSearchParams(window.location.search).has('policy')"));
const source=readFileSync('src/app/appUpdate.ts','utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const css=['src/styles/global.css','src/styles/mobile-foundation.css','src/styles/crm-design-system.css'].map(p=>readFileSync(p,'utf8')).join('\n');
const origin='https://wellwith-update-fixture.invalid',start='/wellwith-os/?module=pos#draft';
const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div class="app-frame"><aside class="sidebar"></aside><main class="main-area"><header class="topbar home-mode"><span>WELLWITH OS</span></header><section class="page-content"><div id="staff-release-update-slot" class="staff-release-slot"></div><h1>Workspace title</h1><label for="draft">Unfinished draft</label><input id="draft" value="Unsaved synthetic text"><button id="keep">Keep working</button></section></main><nav class="mobile-bottom-nav"><button>Dashboard</button><button>Menu</button></nav></div><script type="module" src="/wellwith-os/assets/index-current.js"></script></body></html>`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(10000);
  let remote='current',checks=0,reloads=0,updatedUrl='';
  await p.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    if(u.searchParams.has('wwReleaseCheck')){
      checks++;return route.fulfill({contentType:'text/html',body:`<script type="module" src="/wellwith-os/assets/index-${remote}.js"></script>`});
    }
    if(u.pathname.endsWith('/assets/index-current.js'))return route.fulfill({contentType:'application/javascript',body:compiled+"\nwindow.__intervalMs=[];window.setInterval=(fn,ms)=>{window.__intervalMs.push(ms);return 1};startStaffReleaseMonitor();"});
    if(u.searchParams.has('wwUpdate')){reloads++;updatedUrl=u.href;return route.fulfill({contentType:'text/html',body:'<title>Fixture updated</title><h1>Fixture updated</h1>'});}
    if(u.pathname==='/wellwith-os/')return route.fulfill({contentType:'text/html',body:html});
    return route.abort();
  });
  const initialCheck=p.waitForResponse(r=>new URL(r.url()).searchParams.has('wwReleaseCheck'));
  await p.goto(origin+start);await initialCheck;await p.waitForFunction(()=>window.__intervalMs?.includes(120000));await p.waitForTimeout(100);
  const banner=p.locator('.staff-release-banner'),draft=p.locator('#draft');
  assert.equal(await banner.count(),0);assert.equal(await p.locator('.staff-release-slot').isVisible(),false);
  await draft.focus();const before=checks;
  remote='next';await p.evaluate(()=>window.dispatchEvent(new Event('online')));
  await p.getByText('Update available',{exact:true}).waitFor();assert.ok(checks>before);
  assert.equal(await banner.count(),1);
  assert.equal(await draft.inputValue(),'Unsaved synthetic text');
  assert.equal(await draft.evaluate(el=>el===document.activeElement),true);
  assert.ok(await p.getByText('Save unfinished work before updating.',{exact:true}).isVisible());
  const layout=await p.evaluate(()=>{const b=document.querySelector('.staff-release-banner'),h=document.querySelector('h1'),input=document.querySelector('#draft'),nav=document.querySelector('.mobile-bottom-nav'),r=b.getBoundingClientRect(),header=document.querySelector('.topbar').getBoundingClientRect();return {position:getComputedStyle(b).position,height:r.height,width:r.width,overflow:document.documentElement.scrollWidth-innerWidth,belowTop:r.top>=header.bottom-1,aboveTitle:r.bottom<=h.getBoundingClientRect().top+1,aboveInput:r.bottom<=input.getBoundingClientRect().top,aboveNav:getComputedStyle(nav).display==='none'||r.bottom<=nav.getBoundingClientRect().top,buttons:[...b.querySelectorAll('button')].map(e=>({width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height}))};});
  assert.notEqual(layout.position,'fixed');assert.notEqual(layout.position,'absolute');assert.ok(layout.height<=106&&layout.overflow<=2&&layout.belowTop&&layout.aboveTitle&&layout.aboveInput&&layout.aboveNav,JSON.stringify(layout));
  assert.ok(layout.buttons.every(x=>x.height>=44&&x.width>=44),JSON.stringify(layout));
  if(width===390){await p.setViewportSize({width,height:400});assert.ok(await draft.isVisible());assert.equal(await draft.inputValue(),'Unsaved synthetic text');await p.setViewportSize({width,height:844});}
  await p.evaluate(()=>document.querySelector('.app-frame').classList.add('whatsapp-focus'));assert.equal(await banner.isVisible(),false);assert.equal(await banner.count(),1);
  await p.evaluate(()=>document.querySelector('.app-frame').classList.remove('whatsapp-focus'));assert.equal(await banner.isVisible(),true);
  await p.emulateMedia({media:'print'});assert.equal(await banner.isVisible(),false);await p.emulateMedia({media:'screen'});assert.equal(await banner.isVisible(),true);
  const later=p.getByRole('button',{name:'Later',exact:true});await later.click();assert.equal(await banner.count(),0);assert.equal(await p.locator('.staff-release-slot').isVisible(),false);assert.equal(reloads,0);
  await p.evaluate(()=>window.dispatchEvent(new Event('online')));await p.waitForTimeout(100);assert.equal(await banner.count(),0);
  remote='newer';await p.evaluate(()=>window.dispatchEvent(new Event('online')));await p.getByText('Update available',{exact:true}).waitFor();assert.equal(await banner.count(),1);
  // A remounted shell can receive the still-pending same version without duplicating notices.
  await p.evaluate(()=>{const node=document.querySelector('#staff-release-update-slot'),copy=node.cloneNode(false);node.replaceWith(copy);});
  await p.evaluate(()=>window.dispatchEvent(new Event('online')));await banner.waitFor();assert.equal(await banner.count(),1);assert.equal(reloads,0);
  await p.getByRole('button',{name:'Update app',exact:true}).click();await p.getByRole('heading',{name:'Fixture updated',exact:true}).waitFor();assert.equal(reloads,1);
  const target=new URL(updatedUrl);assert.equal(target.pathname,'/wellwith-os/');assert.equal(target.searchParams.get('module'),'pos');assert.equal(new URL(p.url()).hash,'#draft');assert.match(target.searchParams.get('wwUpdate'),/^\d+$/);
  console.log(width+'px: inline '+Math.round(layout.height)+'px, 44px actions, title/input/nav clear, focus/print, exact Later/new version/explicit Update');await p.close();
 }
}finally{await browser.close();}
