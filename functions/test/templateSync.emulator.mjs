import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {WHATSAPP_BUSINESS_ACCOUNT_ID,TEMPLATE_SYNC_DOCUMENT,templateStatusSignalId,publishTemplateStatusSignal} from '../lib/whatsapp/templateSync.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
initializeApp({projectId:'demo-template-sync-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const event={event:'APPROVED',message_template_id:'123456789012345',message_template_name:'synthetic',message_template_language:'en',reason:'NONE',extra:'do not persist'};
test('invalid or other WABA events never produce an invalidation signal',async()=>{
  for(const [id,value] of [['another-waba',event],[WHATSAPP_BUSINESS_ACCOUNT_ID,{}],[WHATSAPP_BUSINESS_ACCOUNT_ID,{...event,message_template_id:'invalid/id'}],[WHATSAPP_BUSINESS_ACCOUNT_ID,{...event,event:' invalid endpoint'}]]) {
    assert.equal(templateStatusSignalId(id,123,value),null);
    assert.equal(await publishTemplateStatusSignal(id,123,value),false);
  }
  assert.equal((await db.doc(TEMPLATE_SYNC_DOCUMENT).get()).exists,false);
});
test('signature-routed template webhook invalidation is deduplicated; no raw content is persisted',async()=>{
  const id=WHATSAPP_BUSINESS_ACCOUNT_ID;
  const results=await Promise.all([publishTemplateStatusSignal(id,123,event),publishTemplateStatusSignal(id,123,event)]);
  assert.deepEqual(results.sort(),[false,true]);
  const ref=db.doc(TEMPLATE_SYNC_DOCUMENT);
  let data=(await ref.get()).data();
  assert.equal(data.revision,1);assert.deepEqual(Object.keys(data).sort(),['lastEventHash','lastWebhookAt','revision']);
  assert.match(data.lastEventHash,/^[0-9a-f]{64}$/);assert.ok(data.lastWebhookAt.toMillis()>0);
  assert.equal(await publishTemplateStatusSignal(id,124,{...event,event:'PAUSED'}),true);
  data=(await ref.get()).data();assert.equal(data.revision,2);
  assert.equal(await publishTemplateStatusSignal(id,124,{...event,event:'PAUSED'}),false);
  assert.equal((await ref.get()).data().revision,2);
});
