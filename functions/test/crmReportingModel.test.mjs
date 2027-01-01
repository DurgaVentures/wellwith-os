import assert from 'node:assert/strict';
import test from 'node:test';
import {leadStatus,hourlyLeaderboard,sourceReport,dedupeCalls,CRM_STATUS_BUCKETS,callWorkAt} from '../lib/crm/crmReportingModel.js';
const lead={id:'L',stage:'new',callCount:0,source:'WhatsApp'};
const call=(key,outcome,offset=0,more={})=>({key:'leads/L/activities/'+key,leadId:'L',staffId:'S',staffName:'Staff',recordedAtMs:Date.parse('2026-12-30T00:00:00Z')+offset,outcome,provider:'manual',connectedReported:outcome==='answered',talkSeconds:outcome==='answered'?65:0,...more});
test('status buckets are mutually exclusive, terminal first, explicit cold only',()=>{
 assert.equal(CRM_STATUS_BUCKETS.length,10);assert.equal(leadStatus(lead,[],true),'fresh');assert.equal(leadStatus(lead,[],false),'unknown');
 assert.equal(leadStatus({...lead,stage:'converted',disposition:'cold'},[],false),'unknown');assert.equal(leadStatus({...lead,stage:'converted',confirmedOrder:true},[],false),'won');assert.equal(leadStatus({...lead,stage:'lost',lostReason:'declined'},[],false),'lost');assert.equal(leadStatus({...lead,disposition:'cold',dispositionAtMs:1},[],false),'cold');
 assert.equal(leadStatus({...lead,confirmedOrder:null},[],true),'unknown');assert.equal(leadStatus(lead,[call('1','not_interested')],true),'lost');
 assert.equal(leadStatus(lead,[call('1','busy')],true),'busy');assert.equal(leadStatus(lead,[call('1','answered')],true),'unknown');assert.equal(leadStatus(lead,[call('1','interested')],true),'interested');assert.equal(leadStatus(lead,[call('1','callback')],true),'unknown');
});
test('consecutive no answers require complete tail or observed reset',()=>{
 assert.equal(leadStatus(lead,[call('1','no_answer')],true),'no_answer_1');
 assert.equal(leadStatus(lead,[call('1','no_answer')],false),'unknown');
 assert.equal(leadStatus(lead,[call('1','busy'),call('2','no_answer',1),call('3','no_answer',2)],false),'no_answer_2');
 assert.equal(leadStatus(lead,[call('1','no_answer'),call('2','no_answer',1),call('3','no_answer',2)],false),'no_answer_3_plus');
 assert.equal(leadStatus(lead,[call('1','busy'),call('2','no_answer')],true),'unknown');
});
test('hourly unique full-path attempts, reported connected separate, old duration unknown',()=>{
 const a=call('1','answered'),b=call('2','no_answer'),c=call('3','callback',1,{provider:null,connectedReported:null,talkSeconds:null});
 assert.equal(dedupeCalls([a,a]).length,1);
 assert.throws(()=>dedupeCalls([a,{...a,outcome:'busy'}]),/Conflicting/);
 const [row]=hourlyLeaderboard([a,a,b,c]);assert.equal(row.hour,5);assert.equal(row.attempts,3);assert.equal(row.manualReportedConnected,1);assert.equal(row.manualTalkSeconds,65);assert.equal(row.knownTalkAttempts,2);assert.equal(row.unknownTalkAttempts,1);assert.equal(row.providerVerifiedConnected,0);
});
test('source report credits completed linked online invoice once, unknown spend stays unknown',()=>{
 const sale={id:'invoice1',leadId:'L',staffId:'S',completed:true,grossPaise:74900,channel:'online',issuedAtMs:1};
 const order={id:'wa_1',leadId:'L',confirmed:true};
 const [row]=sourceReport([lead],[sale,sale,{...sale,id:'cancelled',completed:false},{...sale,id:'store',channel:'store'}],[],[order,order]);
 assert.equal(row.completedInvoices,2);assert.equal(row.confirmedRequests,1);assert.equal(row.grossPaise,149800);assert.equal(row.won,1);assert.equal(row.spendPaise,null);assert.equal(row.grossRoas,null);assert.equal(row.verifiedAcquisition,false);
 assert.equal(sourceReport([lead],[{...sale,grossPaise:null}],[])[0].grossPaise,null);
 assert.throws(()=>sourceReport([lead],[sale,{...sale,completed:false}],[]),/Conflicting/);
});


test('manual start-hour is validated and legacy retains server record hour',()=>{
 const rec=call('x','interested',3600000,{manualStartedAtMs:Date.parse('2026-12-30T00:00:00Z')});
 assert.equal(hourlyLeaderboard([rec])[0].hour,5);
 assert.equal(callWorkAt({...rec,manualStartedAtMs:rec.recordedAtMs+1}),rec.recordedAtMs);
 assert.equal(callWorkAt({...rec,provider:'future-provider'}),rec.recordedAtMs);
});

test('complete reverse import closure is exactly the three historical CRM exports and reviewed read-only BI publisher',async()=>{
 const {readFileSync,readdirSync}=await import('node:fs'),{resolve,dirname,relative}=await import('node:path'),{fileURLToPath}=await import('node:url');
 const root=fileURLToPath(new URL('../src/',import.meta.url)),all=[];
 const walk=dir=>{for(const entry of readdirSync(dir,{withFileTypes:true})){const p=resolve(dir,entry.name);if(entry.isDirectory())walk(p);else if(entry.name.endsWith('.ts'))all.push(p);}};walk(root);
 const map=new Map(all.map(p=>[p,readFileSync(p,'utf8')]));
 const changed=new Set(['crm/crmStatusEvidence.ts','crm/crmReportingCallable.ts','whatsapp/crmLeadContextCallable.ts'].map(p=>resolve(root,p)));
 let grew=true;while(grew){grew=false;for(const [p,s] of map){if(changed.has(p)||relative(root,p)==='index.ts')continue;for(const m of s.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)){const dest=resolve(dirname(p),m[1].replace(/\.js$/,'.ts'));if(changed.has(dest)){changed.add(p);grew=true;break;}}}}
 const registered=[...changed].flatMap(p=>[...(map.get(p)??'').matchAll(/export\s+const\s+(\w+)\s*=\s*on(?:Call|Request|DocumentCreated|DocumentUpdated|DocumentWritten)\s*\(/g)].map(m=>m[1])).sort();
 // The isolated BI publisher intentionally reuses existing CRM reporting calculations.
 assert.deepEqual(registered,['getWhatsAppCrmLeadContext','publishBusinessIntelligenceProjection','readCrmReporting','setCrmLeadDisposition'].sort());
});
