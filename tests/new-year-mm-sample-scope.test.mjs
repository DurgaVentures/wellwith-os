import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';import {resolve,dirname,relative} from 'node:path';
const exactReleaseManifest=JSON.parse(readFileSync('scripts/functions-deploy-reviewed-scope.json','utf8')),expectedBulkFlag=exactReleaseManifest.reviewKind==="reviewed_new_year_explicit_bulk_signed_gate"&&exactReleaseManifest.before==="a1d70f28d23f0563186d40e5baa4b27b47b1dfae"?'true':'false';
const root=resolve('functions/src'),files=[];function walk(dir){for(const ent of readdirSync(dir,{withFileTypes:true})){const p=resolve(dir,ent.name);if(ent.isDirectory())walk(p);else if(ent.name.endsWith('.ts'))files.push(p);}}walk(root);
const src=new Map(files.map(p=>[p,readFileSync(p,'utf8')]));
const changed=new Set(['exhibitionBroadcastModel','exhibitionBroadcastRepository','newYearExhibitionAudience','newYearExhibitionQueue','newYearMarketingProvider','exhibitionBroadcastCallable'].map(n=>resolve(root,'whatsapp',n+'.ts')));
let grew=true;while(grew){grew=false;for(const [p,s] of src){if(changed.has(p)||relative(root,p)==='index.ts')continue;for(const x of s.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)){if(changed.has(resolve(dirname(p),x[1].replace(/\.js$/,'.ts')))){changed.add(p);grew=true;break;}}}}
const registered=[...changed].flatMap(p=>[...(src.get(p)??'').matchAll(/export\s+const\s+(\w+)\s*=\s*on(?:Call|Request|DocumentCreated|DocumentUpdated|DocumentWritten|Schedule|TaskDispatched)\s*\(/g)].map(x=>x[1])).sort();
assert.deepEqual(registered,['manageCustomerLists','manageWhatsAppBroadcastCentre','whatsappWebhook']);console.log('Exact New Year strict sample source closure',registered);
const provider=src.get(resolve(root,'whatsapp/newYearMarketingProvider.ts')),queue=src.get(resolve(root,'whatsapp/newYearExhibitionQueue.ts')),legacy=src.get(resolve(root,'whatsapp/marketingMessagesTransport.ts'));
assert.match(provider,/NEW_YEAR_MM_SAMPLE_RELEASE_ENABLED=true/);assert.match(provider,new RegExp('NEW_YEAR_MM_BULK_RELEASE_ENABLED='+expectedBulkFlag));assert.match(legacy,/MM_MARKETING_RELEASE_ENABLED=false/);assert.match(provider,/\+\s*'\/marketing_messages'/);assert.doesNotMatch(provider,/\+\s*'\/messages'/);assert.match(queue,/promo\.offer\.schema!==2/);assert.match(queue,/newYearSampleInvitationId/);assert.match(queue,/readCurrentNewYearOfferForBroadcast/);

// The sole reviewed successor may turn on compile capability only behind
// the immutable signed delivery gate; every other release keeps dormant assertions.
