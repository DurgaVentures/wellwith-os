import {test} from 'node:test';import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';import {resolve,dirname,relative} from 'node:path';import {fileURLToPath} from 'node:url';
test('CTA creation changes only existing Inbox module registered exports; no new message sender',()=>{
 const root=fileURLToPath(new URL('../functions/src/',import.meta.url)),files=[];const walk=d=>{for(const e of readdirSync(d,{withFileTypes:true})){const p=resolve(d,e.name);if(e.isDirectory())walk(p);else if(e.name.endsWith('.ts'))files.push(p);}};walk(root);
 const src=new Map(files.map(p=>[p,readFileSync(p,'utf8')])),changed=new Set(['whatsapp/inbox.ts','whatsapp/mediaTemplateBody.ts','whatsapp/mediaTemplateProvider.ts'].map(p=>resolve(root,p)));let grew=true;
 while(grew){grew=false;for(const [p,s] of src){if(changed.has(p)||relative(root,p)==='index.ts')continue;for(const m of s.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)){if(changed.has(resolve(dirname(p),m[1].replace(/\.js$/,'.ts')))){changed.add(p);grew=true;break;}}}}
 const registered=[...changed].flatMap(p=>[...(src.get(p)??'').matchAll(/export\s+const\s+(\w+)\s*=\s*on(?:Call|Request|DocumentCreated|DocumentUpdated|DocumentWritten|Schedule)\s*\(/g)].map(m=>m[1])).sort();
 assert.deepEqual(registered,['getWhatsAppInboundMedia','manageWhatsAppInbox','manageWhatsAppTemplates','sendApprovedWhatsAppTemplate','sendWhatsAppMessage']);
 const provider=src.get(resolve(root,'whatsapp/mediaTemplateProvider.ts'));assert.doesNotMatch(provider,/\/messages['"]/);assert.match(provider,/type:'BUTTONS',buttons:\[\{type:'URL'/);
});
