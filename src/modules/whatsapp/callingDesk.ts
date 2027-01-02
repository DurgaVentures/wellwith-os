// One-use, same-user handoff. Never persist a lead number in a URL or browser storage.
export type CrmChatHandoff={leadId:string;expectedPrimaryMobile:string;expectedAssignedToUid:string;number:string};
type Pending={uid:string;number:string;expires:number;crm?:CrmChatHandoff};
let pending:Pending|undefined;

export function inboxNumber(mobile:string) {
  const match = /^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(mobile.trim());
  return match ? '91' + match[1] : '';
}
function stage(entry:Pending){
  pending=entry;
  setTimeout(()=>{if(pending===entry)pending=undefined;},15000);
  window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'whatsappInbox'}}));
}
export function findWhatsAppChat(uid:string,mobile:string){
  const number=inboxNumber(mobile);
  if(!uid||!number)return false;
  stage({uid,number,expires:Date.now()+15000});return true;
}
// All actual CRM identity/assignment proof lives on the server. The ephemeral
// handoff carries only the precise version the staff just verified.
export function findWhatsAppLeadChat(uid:string,leadId:string,mobile:string,assignedToUid:string){
  const number=inboxNumber(mobile);
  if(!uid||!number||typeof leadId!=='string'||!/^[A-Za-z0-9_-]{1,150}$/.test(leadId)||/^__.*__$/.test(leadId)||typeof assignedToUid!=='string'||(assignedToUid!==''&&(!/^[A-Za-z0-9_-]{1,150}$/.test(assignedToUid)||/^__.*__$/.test(assignedToUid))))return false;
  stage({uid,number,expires:Date.now()+15000,crm:{leadId,expectedPrimaryMobile:number.slice(2),expectedAssignedToUid:assignedToUid,number}});return true;
}
function live(uid?:string){const entry=pending;if(!entry||entry.uid!==uid||entry.expires<=Date.now()){pending=undefined;return undefined;}return entry;}
export function takeCrmChatHandoff(uid?:string):CrmChatHandoff|null{
  const entry=live(uid);if(!entry?.crm)return null;pending=undefined;return {...entry.crm};
}
export function takeChatSearch(uid?:string){
  const entry=live(uid);pending=undefined;
  // An outdated Inbox must never silently regress a CRM handoff into an arbitrary number search.
  return entry&&!entry.crm?entry.number:'';
}
