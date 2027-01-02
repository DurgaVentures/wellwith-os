import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {findWhatsAppChat,findWhatsAppLeadChat,takeChatSearch,takeCrmChatHandoff,inboxNumber} from '../src/modules/whatsapp/callingDesk.ts';
test('CRM handoff is one-use, exact recipient, ephemeral, UID scoped and never a legacy number-only fallback',()=>{
 const originalWindow=globalThis.window,oldTimeout=globalThis.setTimeout,events=[],timers=[];
 globalThis.window={dispatchEvent:e=>events.push(e)};globalThis.setTimeout=f=>{timers.push(f);return 0;};
 try{
  assert.equal(inboxNumber('+91 9876500001'),'919876500001');
  assert.equal(findWhatsAppLeadChat('owner','lead_1','9876500001','staff'),true);
  assert.deepEqual(events[0].detail,{key:'whatsappInbox'});
  assert.deepEqual(takeCrmChatHandoff('owner'),{leadId:'lead_1',expectedPrimaryMobile:'9876500001',expectedAssignedToUid:'staff',number:'919876500001'});
  assert.equal(takeCrmChatHandoff('owner'),null);assert.equal(takeChatSearch('owner'),'');
  findWhatsAppLeadChat('owner','lead_1','9876500001','staff');assert.equal(takeCrmChatHandoff('other'),null);assert.equal(takeCrmChatHandoff('owner'),null);
  findWhatsAppLeadChat('owner','lead_1','9876500001','staff');assert.equal(takeChatSearch('owner'),'');assert.equal(takeCrmChatHandoff('owner'),null);
  assert.equal(findWhatsAppChat('owner','9876500001'),true);assert.equal(takeCrmChatHandoff('owner'),null);assert.equal(takeChatSearch('owner'),'919876500001');
  findWhatsAppLeadChat('owner','lead_1','9876500001','staff');timers.at(-1)();assert.equal(takeCrmChatHandoff('owner'),null);
  assert.equal(findWhatsAppLeadChat('owner','invalid/id','9876500001','staff'),false);
  assert.equal(findWhatsAppLeadChat('owner','lead','12345','staff'),false);assert.equal(events.length,5);
 }finally{globalThis.window=originalWindow;globalThis.setTimeout=oldTimeout}
});
test('CRM actions verify lead identity before navigation and never call a sender directly',()=>{
 const s=readFileSync(new URL('../src/modules/crm/CrmLeads.svelte',import.meta.url),'utf8');
 const block=(a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)+a.length));
 for(const [a,b] of [['async function openQueueWhatsApp','async function openVerifiedLeadChat'],['async function openVerifiedLeadChat','async function saveDefaultLeadAssignment'],['async function openPostCallTemplate','async function openAlertLead']]){
  const f=block(a,b);
  assert.ok(f.indexOf('getDocFromServer')>=0&&f.indexOf('getDocFromServer')<f.indexOf('findWhatsAppLeadChat'));
  assert.match(f,/auth\?\.currentUser\?\.uid/);assert.match(f,/assignedToUid/);
  assert.doesNotMatch(f,/sendApprovedWhatsAppTemplate|sendWhatsAppMessage|fetch\(/);
 }
 assert.match(s,/findWhatsAppLeadChat\(actor,l\.id/);
});
