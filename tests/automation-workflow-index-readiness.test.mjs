import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {declarationReady,indexState,createArgs,ensureIndex} from '../scripts/ensure-automation-workflow-index.mjs';
const declaration=JSON.parse(readFileSync(new URL('../firestore.indexes.json',import.meta.url),'utf8'));
const ready={name:'projects/wellwithosnew/databases/(default)/collectionGroups/automationWorkflows/indexes/x',queryScope:'COLLECTION',fields:[{fieldPath:'scopeKey',order:'ASCENDING'},{fieldPath:'updatedAt',order:'DESCENDING'},{fieldPath:'__name__',order:'DESCENDING'}],state:'READY'};
test('exact addition and exact tie-break, no extra workflow index',()=>{assert.equal(declarationReady(declaration),true);assert.throws(()=>declarationReady({...declaration,indexes:[...declaration.indexes,declaration.indexes.at(-1)]}));assert.equal(indexState([ready]),'READY');assert.equal(indexState([{...ready,fields:ready.fields.slice().reverse()}]),'MISSING');assert.throws(()=>indexState([ready,ready]));assert.throws(()=>indexState([{...ready,state:'ERROR'}]));});
test('create only missing exact reviewed index, no unsafe full fallback writes',async()=>{let reads=0;const writes=[];await ensureIndex({allowCreate:true,list:async()=>++reads===1?[]:[ready],create:async x=>writes.push(x),sleep:async()=>{},log:()=>{}});assert.deepEqual(writes,[createArgs()]);await assert.rejects(ensureIndex({allowCreate:false,list:async()=>[],create:async x=>writes.push(x),sleep:async()=>{},log:()=>{}}),/missing/);assert.equal(writes.length,1);});
