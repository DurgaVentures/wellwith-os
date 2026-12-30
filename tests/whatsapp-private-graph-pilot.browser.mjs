import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.PRIVATE_GRAPH_BROWSER_PORT||5257);
const graph={schemaVersion:1,mode:'local-preview',id:'fixture-graph',name:'Private static graph',template:{id:'123',name:'demo_menu',language:'en',buttons:[{index:0,kind:'reply',label:'Details'}]},nodes:[{id:'reply',kind:'reply_text',config:{text:'Synthetic details'}},{id:'end',kind:'end',config:{}}],edges:[{id:'e1',from:'source',port:'reply:0',to:'reply'},{id:'e2',from:'reply',port:'next',to:'end'}]};
const fixture=`
export const onAuthStateChanged=(auth,cb)=>{const run=()=>cb(auth.currentUser);queueMicrotask(run);window.addEventListener('fixture-auth',run);return()=>window.removeEventListener('fixture-auth',run);};
export const httpsCallable=(_f,name)=>async payload=>{
 const w=window;w.__calls.push({name,payload:JSON.parse(JSON.stringify(payload))});
 if(name==='manageWhatsAppGraphConfigurations'){
  if(payload.action==='list')return {data:{configurations:[],hasMore:false,executionEnabled:false}};
  return {data:{revision:2,publicationVersion:1,epoch:1,state:'published_configuration',draft:w.__graph,publishedDraftDigest:'fixture',executionEnabled:false,customerEnrollmentEnabled:false}};
 }
 if(name!=='manageWhatsAppPrivateGraphPilot')throw Error('Unexpected RPC');
 const base={state:w.__pilotState,runtimeReleaseEnabled:w.__testAvailable,graphId:w.__pilotState==='not_armed'?null:'fixture-graph',version:w.__pilotState==='not_armed'?null:1,expiresAtMs:Date.now()+300000,ownerPhoneLast4:w.__pilotState==='not_armed'?null:'0001',executionScope:'one_verified_owner'};
 if(payload.action==='status')return {data:base};
 if(payload.action==='review'){
  if(w.__holdReview)await new Promise(r=>w.__releaseReview=r);
  return {data:{...base,state:'review',runtimeReleaseEnabled:true,graphId:'fixture-graph',version:1,reviewToken:'a'.repeat(64),ownerPhoneLast4:'0001',templateName:'demo_menu',body:'Synthetic template',branches:[{label:'Details',reply:'Synthetic details'}]}};
 }
 if(payload.action==='send'){if(payload.confirmed!==true||payload.reviewToken!=='a'.repeat(64)||payload.graphId!=='fixture-graph'||payload.version!==1||Object.hasOwn(payload,'to'))throw Error('Unexpected request');w.__sends++;w.__pilotState='accepted';w.__sendId=payload.requestId;if(w.__lose){w.__lose=false;throw Error('Synthetic lost response');}}
 if(payload.action==='recover'){if(payload.requestId!==w.__sendId)throw Error('Wrong recovery request');return {data:{...base,state:'accepted',graphId:'fixture-graph',version:1,ownerPhoneLast4:'0001',replayed:true}};}
 if(payload.action==='pause'){w.__pilotState='paused';return {data:{...base,state:'paused'}};}
 return {data:{...base,state:w.__pilotState,ownerPhoneLast4:'0001',graphId:'fixture-graph',version:1}};
};
`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-private-graph-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'private-graph-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth'].includes(id))return '\0private-fixture';},load(id){if(id==='\0private-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Panel from './modules/whatsapp/GraphConfigurationPanel.svelte';import './styles/global.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<main style="padding:8px;max-width:960px;margin:auto"><div id="fixture"></div></main>';mount(Panel,{target:document.getElementById('fixture'),props:{actorUid:'fixture-owner',role:window.__role,graph:window.__graph,valid:true,onLoad:()=>{},onSaved:()=>{}}});window.__switch=()=>{auth.currentUser={uid:'other-owner'};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner'}},functions={};`;
}},svelte()]});await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 async function open(width,role='super_admin'){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
  await p.addInitScript(({graph,role})=>{Object.assign(window,{__role:role,__graph:graph,__calls:[],__testAvailable:false,__pilotState:'not_armed',__sends:0,__lose:true});},{graph,role});
  await p.goto('http://127.0.0.1:'+port,{timeout:90000});await p.getByText('Published configuration',{exact:true}).waitFor();return p;
 }
 for(const width of [320,390,768,1280]){
  const p=await open(width),region=p.getByRole('region',{name:'Private graph test'});
  assert.equal(await p.evaluate(()=>window.__calls.some(c=>c.name==='manageWhatsAppPrivateGraphPilot')),false);
  await region.getByRole('button',{name:'Test on my verified WhatsApp'}).click();await region.getByText('Private test release is OFF. No message can be sent.').waitFor();
  assert.equal(await region.getByRole('button',{name:'Review private test'}).count(),0);
  await p.evaluate(()=>window.__testAvailable=true);await region.getByRole('button',{name:'Refresh',exact:true}).click();
  await region.getByRole('button',{name:'Review private test'}).click();await region.getByText('Synthetic template').waitFor();await region.getByText('Details → Synthetic details').waitFor();
  const send=region.getByRole('button',{name:'Send one private test template'});assert.equal(await send.isDisabled(),true);assert.equal(await p.evaluate(()=>window.__sends),0);
  await region.getByRole('checkbox').check();assert.equal(await send.isDisabled(),false);await send.click();await region.getByText('Outcome not verified.',{exact:false}).waitFor();
  assert.equal(await p.evaluate(()=>window.__sends),1);await region.getByRole('button',{name:'Recover exact request'}).click();await region.getByText('Exact request recovered. No new send was attempted.').waitFor();
  assert.equal(await p.evaluate(()=>window.__sends),1);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.payload.action==='send').length),1);
  await region.getByRole('button',{name:'Pause future replies'}).click();await region.getByText('Paused',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  console.log('private graph owner review/recovery/pause '+width+'px passed');await p.close();
  const owner=await open(width,'owner');assert.equal(await owner.getByRole('region',{name:'Private graph test'}).count(),0);assert.equal(await owner.evaluate(()=>window.__calls.some(c=>c.name==='manageWhatsAppPrivateGraphPilot')),false);await owner.close();
 }
 const p=await open(390);const region=p.getByRole('region',{name:'Private graph test'});await p.evaluate(()=>window.__testAvailable=true);await region.getByRole('button',{name:'Test on my verified WhatsApp'}).click();await region.getByRole('button',{name:'Review private test'}).waitFor();await p.evaluate(()=>window.__holdReview=true);await region.getByRole('button',{name:'Review private test'}).click();await p.waitForFunction(()=>typeof window.__releaseReview==='function');await p.evaluate(()=>{window.__switch();window.__releaseReview();});await region.getByRole('button',{name:'Test on my verified WhatsApp'}).waitFor();assert.equal(await p.evaluate(()=>window.__sends),0);assert.equal(await region.getByRole('button',{name:'Send one private test template'}).count(),0);await p.close();
}finally{await browser?.close();await vite.close();}
