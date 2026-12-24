import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scanClientSource} from '../scripts/audit-client-firestore-writes.mjs';
test('tracks literal collection references without printing values and finds writes',()=>{
 const result=scanClientSource("const c=collection(db, 'expenseCategories');\nawait getDocs(c);\nawait setDoc(doc(c,'synthetic'),{value:'never-log-this'});\nawait runTransaction(db, async tx => {\n tx.update(ref, value);\n});");
 assert.deepEqual(result.collections.expenseCategories,[1]);
 assert.deepEqual(result.matches,[{line:3,kind:'setDoc'},{line:4,kind:'runTransaction'},{line:5,kind:'tx.update'}]);
 assert.ok(!JSON.stringify(result).includes('never-log-this'));
});
test('does not mislabel ordinary queries and handles multi-line call syntax',()=>{
 const result=scanClientSource("await getDocs(collection(db,'marketingCampaigns'));\nconst batch=writeBatch (db);\nbatch . set\n(ref,data)");
 assert.deepEqual(result.collections.marketingCampaigns,[1]);
 assert.deepEqual(result.matches,[{line:2,kind:'writeBatch'},{line:3,kind:'batch.set'}]);
});
