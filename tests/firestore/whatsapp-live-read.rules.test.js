import { after, before, describe, it } from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, getDoc, limit, orderBy, query, setDoc, updateDoc, Timestamp } from 'firebase/firestore';

let env;
const permitted=['super_admin','owner','manager','marketing','telecaller'];
const rejected=['cashier','dispatch','accounts','inventory_manager','hr','inactive','missing'];
before(async()=>{
  env=await initializeTestEnvironment({projectId:'demo-whatsapp-live-read',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    for(const role of [...permitted,...rejected].filter(x=>x!=='missing')) {
      await setDoc(doc(db,'users',role),{role:role==='inactive'?'super_admin':role,status:role==='inactive'?'inactive':'active'});
    }
    await setDoc(doc(db,'whatsappTemplateSync','catalog'),{revision:1});
    await setDoc(doc(db,'whatsappTemplateSync','not_catalog'),{revision:1});
    await setDoc(doc(db,'whatsappConversations','demo'),{updatedAt:Timestamp.now(),customerName:'Synthetic'});
    await setDoc(doc(db,'whatsappConversations','demo','messages','m1'),{messageAt:Timestamp.now(),direction:'inbound',content:{text:'Synthetic message'}});
  });
});
after(async()=>await env?.cleanup());
function list(db){return getDocs(query(collection(db,'whatsappConversations'),orderBy('updatedAt','desc'),limit(75)))}
function messages(db){return getDocs(query(collection(db,'whatsappConversations','demo','messages'),orderBy('messageAt','desc'),limit(100)))}
describe('WhatsApp authenticated live inbox query authorization',()=>{
  for(const role of permitted) it(`${role}: can read list and message query but cannot write directly`,async()=>{
    const db=env.authenticatedContext(role).firestore();
    await assertSucceeds(list(db)); await assertSucceeds(messages(db));
    await assertSucceeds(getDoc(doc(db,'whatsappTemplateSync','catalog')));
    await assertFails(getDoc(doc(db,'whatsappTemplateSync','not_catalog')));
    await assertFails(getDocs(collection(db,'whatsappTemplateSync')));
    await assertFails(updateDoc(doc(db,'whatsappTemplateSync','catalog'),{revision:99}));
    await assertFails(setDoc(doc(db,'whatsappTemplateSync','other'),{revision:99}));
    await assertFails(updateDoc(doc(db,'whatsappConversations','demo'),{customerName:'Tampered'}));
    await assertFails(setDoc(doc(db,'whatsappConversations','demo','messages','new'),{content:{text:'Tampered'}}));
  });
  for(const role of rejected) it(`${role}: cannot read inbox or nested messages`,async()=>{
    const db=env.authenticatedContext(role).firestore();
    await assertFails(list(db)); await assertFails(messages(db));
    await assertFails(getDoc(doc(db,'whatsappTemplateSync','catalog')));
    await assertFails(getDoc(doc(db,'whatsappConversations','demo','messages','m1')));
  });
  it('anonymous users cannot read either query',async()=>{
    const db=env.unauthenticatedContext().firestore();
    await assertFails(list(db)); await assertFails(messages(db));
    await assertFails(getDoc(doc(db,'whatsappTemplateSync','catalog')));
  });
});
