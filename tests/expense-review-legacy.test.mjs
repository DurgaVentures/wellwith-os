import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,webcrypto} from 'node:crypto';
import {legacyExpenseReviewSnapshot as snapshot,isLegacyExpenseReviewDigest as valid} from '../functions/src/expenses/legacyExpenseReviewSnapshot.ts';
const expense={expenseNo:'FIXTURE',reviewStatus:'legacy_unreviewed',totalAmount:100,paidAmount:20,attachmentUrl:'https://fixture.invalid/private',description:'Fixture'};
test('exact legacy snapshot is stable and any reviewed evidence or payment change alters it',async()=>{
 const raw=snapshot(expense);assert.ok(raw);
 const browser='legacy-sha256:'+Array.from(new Uint8Array(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,'0')).join('');
 const server='legacy-sha256:'+createHash('sha256').update(raw).digest('hex');
 assert.equal(browser,server);assert.ok(valid(browser));assert.equal(valid(raw),false);
 for(const patch of [{totalAmount:101},{paidAmount:21},{attachmentUrl:''},{description:'Other'},{reviewStatus:'approved'},{createdAt:null}])assert.notEqual(snapshot({...expense,...patch}),raw);
});
test('malformed and timestamped records cannot receive a legacy token',()=>{
 for(const patch of [{updatedAt:{seconds:1,nanoseconds:0}},{createdAt:'invalid legacy'},{totalAmount:'100'},{totalAmount:NaN},{attachmentUrl:{url:'no'}},{description:'x'.repeat(4097)}])assert.equal(snapshot({...expense,...patch}),null);
});
