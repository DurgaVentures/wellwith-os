import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';import {resolve,dirname,relative} from 'node:path';import {fileURLToPath} from 'node:url';
import {VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_DISPATCH_ENABLED,VISUAL_SIGNED_RECONCILIATION_ENABLED,VISUAL_OWNER_ACTIVATION_ENABLED} from '../lib/whatsapp/visualRuntimeRelease.js';
test('all real visual activation and runtime release gates remain OFF',()=>assert.deepEqual([VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_DISPATCH_ENABLED,VISUAL_SIGNED_RECONCILIATION_ENABLED,VISUAL_OWNER_ACTIVATION_ENABLED],[false,false,false,false]));
test('exact transitive registered closure for runtime controls, epoch preservation and projection',()=>{
 const root=fileURLToPath(new URL('../src/',import.meta.url)),all=[];const walk=dir=>{for(const e of readdirSync(dir,{withFileTypes:true})){const p=resolve(dir,e.name);if(e.isDirectory())walk(p);else if(e.name.endsWith('.ts'))all.push(p);}};walk(root);
 const map=new Map(all.map(p=>[p,readFileSync(p,'utf8')])),changed=new Set(['whatsapp/automationWorkflowDrafts.ts','whatsapp/automationWorkflowPublication.ts','whatsapp/visualRuntimeControl.ts','whatsapp/visualRuntimeRelease.ts','whatsapp/visualSignedWorkflowRuntime.ts'].map(p=>resolve(root,p)));
 let grew=true;while(grew){grew=false;for(const [p,s] of map){if(changed.has(p)||relative(root,p)==='index.ts')continue;for(const m of s.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)){if(changed.has(resolve(dirname(p),m[1].replace(/\.js$/,'.ts')))){changed.add(p);grew=true;break;}}}}
 const functions=[...changed].flatMap(p=>[...(map.get(p)??'').matchAll(/export\s+const\s+(\w+)\s*=\s*on(?:Call|Request|DocumentCreated|DocumentUpdated|DocumentWritten)\s*\(/g)].map(m=>m[1])).sort();
 assert.deepEqual(functions,['dispatchQueuedLinearKeywordReply','manageAutomationWorkflowDrafts','whatsappWebhook'].sort());
});
