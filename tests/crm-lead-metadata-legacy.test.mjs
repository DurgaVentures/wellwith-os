import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {legacyLeadMetadataSnapshot,isLegacyLeadMetadataDigest} from '../functions/src/crm/legacyLeadMetadataSnapshot.ts';
class Stamp { constructor(seconds,nanoseconds){this.seconds=seconds;this.nanoseconds=nanoseconds;} toMillis(){return this.seconds*1000+this.nanoseconds/1e6;} }
const h=s=>'legacy-sha256:'+createHash('sha256').update(s).digest('hex');
test('canonical exact unversioned snapshot',async()=>{const a={name:'Synthetic',createdAt:new Stamp(1,2),notes:'one',nested:{b:1,a:[null,false,'x']}};const b={nested:{a:[null,false,'x'],b:1},notes:'one',createdAt:new Stamp(1,2),name:'Synthetic'};assert.equal(legacyLeadMetadataSnapshot(a),legacyLeadMetadataSnapshot(b));const x=h(legacyLeadMetadataSnapshot(a));assert.ok(isLegacyLeadMetadataDigest(x));const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(legacyLeadMetadataSnapshot(a)));assert.equal(x,'legacy-sha256:'+Array.from(new Uint8Array(d),v=>v.toString(16).padStart(2,'0')).join(''));for(const changed of [{notes:'two'},{createdAt:new Stamp(1,3)},{updatedAt:null},{nested:{a:[null,false,'x'],b:2}}])assert.notEqual(legacyLeadMetadataSnapshot({...a,...changed}),legacyLeadMetadataSnapshot(a));});
test('unsupported or versioned records rejected',()=>{const a={createdAt:new Stamp(1,2),notes:'one'};for(const p of [{updatedAt:new Stamp(3,0)},{createdAt:'bad'},{notes:undefined},{notes:Infinity},{notes:new Date()},{notes:'x'.repeat(70000)}])assert.equal(legacyLeadMetadataSnapshot({...a,...p}),null);});
