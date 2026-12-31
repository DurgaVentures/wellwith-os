import assert from 'node:assert/strict';import {createServer} from 'vite';import {svelte} from '@sveltejs/vite-plugin-svelte';import {chromium} from 'playwright-core';
const fixture=`const httpsCallable=(_:unknown,name:string)=>async(data:any)=>{
 const w=window as any;w.__calls.push({name,data});if(name!=='manageWhatsAppBroadcastCentre')throw Error('Unexpected callable');
 if(data.action==='ownerMarketingPilotReview'){if(data.templateId==='1002')throw Error('This approved template requires an image header.');return {data:{template:{id:'1001',kind:'static',name:'fixture_mm_test',body:'Synthetic own-number test',header:'',footer:'',button:null,event:null},reviewDigest:'b'.repeat(64),sendEnabled:w.__enabled}};}
 if(data.action==='ownerMarketingPilotIssue'){if(!w.__enabled)throw Error('Disabled');return {data:{challengeId:'a'.repeat(64),challengeText:'WW OWNER VERIFY '+'c'.repeat(32),ownerPhoneLast4:'0001',expiresAtMs:1800000000000}};}
 if(data.action==='ownerMarketingPilotSend'){if(!w.__enabled||data.challengeId!=='a'.repeat(64)||data.reviewDigest!=='b'.repeat(64)||data.authorizeOneOwnNumber!==true||'recipient'in data)throw Error('Unsafe request');return {data:{state:'unknown'}};}
 if(data.action==='ownerMarketingPilotStatus')return {data:{state:'accepted',deliveryStatus:'delivered'}};
 throw Error('Unexpected action');};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-mm-pilot-vite',server:{host:'127.0.0.1',port:5189,strictPort:true},plugins:[{name:'mm-pilot-fixture',enforce:'pre',transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Pilot from './modules/whatsapp/MarketingMessagesOwnerPilot.svelte';import './styles/global.css';import './styles/mobile-foundation.css';mount(Pilot,{target:document.getElementById('app'),props:{actorUid:'fixture-owner',templates:[{id:'1001',name:'fixture_mm_test',language:'en'},{id:'1002',name:'wellwith_exhibition_app_install_v1',language:'en'}],events:[{id:'fixture-exhibition',eventName:'Fixture Jatre'}]}});`;
 if(id.endsWith('/services/firebase/client.ts'))return 'export const functions={},auth={currentUser:{uid:"fixture-owner"}};';
 if(id.endsWith('/MarketingMessagesOwnerPilot.svelte'))return source.replace("import {httpsCallable} from 'firebase/functions';",fixture);
}},svelte()]});await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [320,390,768,1280]){const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);await p.addInitScript(()=>{window.__calls=[];window.__enabled=false;});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:5189/',{waitUntil:'domcontentloaded'});
 const choose=p.getByLabel('Approved marketing template'),preview=p.getByRole('button',{name:'Preview own-number test'});
 await choose.selectOption('1002');await p.getByLabel('Visited exhibition').selectOption('fixture-exhibition');await preview.click();await p.getByText('This approved template requires an image. Use an approved text-only template for this test.').waitFor();
 await choose.selectOption('1001');await preview.click();await p.getByText('Own-number sending is OFF pending reviewed release.').waitFor();assert.equal(await p.getByRole('button',{name:'Get my verification code'}).count(),0);
 await p.evaluate(()=>{window.__enabled=true;});await preview.click();await p.getByRole('button',{name:'Get my verification code'}).click();await p.getByText('WW OWNER VERIFY '+'c'.repeat(32),{exact:true}).waitFor();
 await p.getByRole('button',{name:'Send one test to my verified number'}).click();await p.getByText('Own-number attempt: unknown.',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'Send one test to my verified number'}).count(),0);
 await p.getByRole('button',{name:'Check test status'}).click();await p.getByText('Own-number attempt: accepted · delivered.',{exact:true}).waitFor();
 const calls=await p.evaluate(()=>window.__calls);assert.equal(calls.filter(c=>c.data.action==='ownerMarketingPilotSend').length,1);assert.ok(calls.every(c=>!('recipient'in c.data)));assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow '+width);
 await p.close();console.log(width+'px: OFF state, required image blocker, exact owner verification, one send, unknown held and signed status UI');
}}finally{await browser.close();await vite.close();}
