// Existing RecordPager through a real Svelte parent, no Firebase/data access.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const pw=await import(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core');
const chromium=pw.chromium??pw.default?.chromium;
const port=Number(process.env.WW2_FOUNDATION_PORT||5219);
const harness=`
<script lang="ts">
 import Pager from '../shared/RecordPager.svelte';
 let page=$state(1),total=$state(57);
 function change(next:number){(window as any).__pagerCalls.push(next);page=next;}
</script>
<main class="page-content">
 <section aria-label="Legacy control sample"><button type="button" class="primary" data-fixture-legacy>Legacy action</button><input aria-label="Legacy input" data-fixture-legacy placeholder="Existing control"/></section>
 <section aria-label="Pager sample"><Pager {page} pageSize={20} {total} onPage={change} label="products"/></section>
 <button type="button" onclick={()=>{total=total?0:57;page=1;}}>Toggle records</button>
</main>`;
const vite=await createServer({configFile:false,cacheDir:'.vite-ww2-fixture',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{
 name:'ww2-pager-fixture',enforce:'pre',transform(source,id){
  if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Harness from './modules/dashboard/Dashboard.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';window.__pagerCalls=[];mount(Harness,{target:document.getElementById('app')});`;
  if(id.endsWith('/src/modules/dashboard/Dashboard.svelte'))return harness;
 }
},svelte()]});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 for(const width of [320,390,768,1024,1280]){
  const p=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});p.setDefaultTimeout(20000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  const pager=p.getByRole('navigation',{name:'Pagination for products'}),next=pager.getByRole('button',{name:'Next page'}),prev=pager.getByRole('button',{name:'Previous page'});
  await pager.getByText('1–20 of 57 products',{exact:true}).waitFor();assert.equal(await prev.isEnabled(),false);assert.equal(await next.isEnabled(),true);
  assert.equal(await pager.locator('[aria-live="polite"]').count(),1);
  const initial=await pager.evaluate(node=>{const b=node.querySelector('button:last-child'),r=b.getBoundingClientRect();return{width:r.width,height:r.height,scroll:document.documentElement.scrollWidth,viewport:innerWidth,transition:getComputedStyle(b).transitionDuration};});
  assert.ok(initial.width>=44&&initial.height>=44,'touch target '+width+' '+JSON.stringify(initial));assert.ok(initial.scroll<=initial.viewport+2,'viewport overflow '+width);assert.equal(initial.transition,'0s','reduced-motion transition');
  await next.focus();await p.keyboard.press('Enter');await pager.getByText('21–40 of 57 products',{exact:true}).waitFor();
  const keyboard=await next.evaluate(b=>{const s=getComputedStyle(b);return{active:document.activeElement===b,outline:s.outlineStyle,width:s.outlineWidth};});
  assert.equal(keyboard.active,true,'focus lost after page change');assert.equal(keyboard.outline,'solid');assert.equal(keyboard.width,'2px');
  await p.keyboard.press('Space');await pager.getByText('41–57 of 57 products',{exact:true}).waitFor();assert.equal(await next.isEnabled(),false);
  await prev.focus();await p.keyboard.press('Enter');await pager.getByText('21–40 of 57 products',{exact:true}).waitFor();
  assert.deepEqual(await p.evaluate(()=>window.__pagerCalls),[2,3,2]);
  if(width===768){
   // Explicit CSS zoom reflow stress, not a claim about OS-level zoom.
   await p.evaluate(()=>document.documentElement.style.zoom='2');
   const rect=await pager.evaluate(e=>{const r=e.getBoundingClientRect();const b=[...e.querySelectorAll('button')].map(v=>v.getBoundingClientRect());return{left:r.left,right:r.right,max:innerWidth,buttons:b.map(x=>[x.left,x.right]),scroll:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth};});
   assert.ok(rect.left>=0&&rect.right<=rect.max+2&&rect.buttons.every(x=>x[0]>=0&&x[1]<=rect.max+2),'200% CSS zoom pager reflow');
   await p.evaluate(()=>document.documentElement.style.zoom='');
  }
  await p.getByRole('button',{name:'Toggle records'}).click();assert.equal(await pager.count(),0,'zero rows render no pager');
  await p.getByRole('button',{name:'Toggle records'}).click();await pager.getByText('1–20 of 57 products',{exact:true}).waitFor();
  // Outside the adopting component, stripping only the added CSS leaves every
  // measured legacy control property unchanged. Existing global styles still apply.
  const legacy=await p.evaluate(()=>{
   const sample=()=>[...document.querySelectorAll('[data-fixture-legacy]')].map(e=>{
    const s=getComputedStyle(e);return ['color','backgroundColor','fontFamily','fontSize','fontWeight','padding','borderRadius','borderColor','minHeight','boxShadow'].map(k=>s[k]);
   });
   const before=sample();const node=[...document.querySelectorAll('style')].find(s=>s.getAttribute('data-vite-dev-id')?.includes('ww2-foundation.css'));
   if(!node)throw Error('Added foundation stylesheet not found');node.remove();return{before,after:sample()};
  });
  assert.deepEqual(legacy.before,legacy.after,'legacy controls changed at '+width);
  console.log(width+'px: exact pagination, touch targets, focus retention, reduced motion, empty state, legacy style isolation passed.');
  await p.close();
 }
}finally{await browser.close();await vite.close();}
