import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ORDER_ENROLLMENT_RUNTIME_ENABLED,ORDER_ONLY_PERMISSION_TEXT,challengeHash,rehearseVerifiedOrderEnrollment} from '../lib/whatsapp/orderEnrollmentChallengePlan.js';
const now=Date.UTC(2026,0,1),nonce='AbCdEfGhIjKlMnOpQrStUV',mobile='919000000001',hash=v=>createHash('sha256').update(v).digest('hex');
const c={customerId:'synthetic',mobileHash:hash('wa-order-number-v1\0'+mobile),nonceHash:challengeHash(nonce),issuedAt:now-1000,expiresAt:now+60000,epoch:1,consumed:false,purpose:'next_prepaid_order_only'};
const e={signed:true,wabaId:'demo-waba',phoneNumberId:'demo-line',sender:mobile,messageId:'demo-message',text:ORDER_ONLY_PERMISSION_TEXT+' Code: '+nonce,eventAt:now,now};
const i={customerId:'synthetic',profileMobile:mobile,normalizedMobile:'9000000001',credentialMobile:mobile,active:true,credentialEnabled:true,mustChangePin:false,epoch:1,uniqueClaim:true,serviceDeclined:false,stopped:false};
const line={wabaId:e.wabaId,phoneNumberId:e.phoneNumberId};
const apply=(a=c,b=e,d=i)=>rehearseVerifiedOrderEnrollment(a,b,d,line);
assert.equal(ORDER_ENROLLMENT_RUNTIME_ENABLED,true); // Signed intake still needs exact private owner activation; no default grants.
const g=apply();assert.ok(g);assert.equal(g.purpose,'next_prepaid_order_only');assert.equal(g.identityEpoch,1);assert.ok(!JSON.stringify(g).includes(nonce));assert.ok(!JSON.stringify(g).includes(mobile));assert.ok(!JSON.stringify(g).includes(e.messageId));
for(const patch of [{signed:false},{phoneNumberId:'wrong'},{wabaId:'wrong'},{sender:'919000000002'},{text:ORDER_ONLY_PERMISSION_TEXT},{text:ORDER_ONLY_PERMISSION_TEXT+' Code: '+nonce+'x'},{now:c.expiresAt},{eventAt:now+1}])assert.equal(apply(c,{...e,...patch}),null);
for(const patch of [{epoch:2},{credentialMobile:'919000000002'},{profileMobile:'919000000002'},{uniqueClaim:false},{serviceDeclined:true},{stopped:true},{mustChangePin:true},{active:false},{credentialEnabled:false}])assert.equal(apply(c,e,{...i,...patch}),null);
assert.equal(apply({...c,consumed:true}),null);assert.equal(apply({...c,customerId:'different'}),null);
console.log('PASS disconnected order-only challenge: signed line, exact nonce and wording, unique matching phone, current epoch, expiry, stop/decline and replay denial');
