// One-use, same-user handoff. Never persist a lead number in a URL or browser storage.
let pending: {uid:string; number:string; expires:number} | undefined;

export function inboxNumber(mobile:string) {
  const match = /^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(mobile.trim());
  return match ? '91' + match[1] : '';
}

export function findWhatsAppChat(uid:string, mobile:string) {
  const number = inboxNumber(mobile);
  if (!uid || !number) return;
  const entry = {uid,number,expires:Date.now()+15000};
  pending = entry;
  setTimeout(() => { if (pending === entry) pending = undefined; },15000);
  window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'whatsappInbox'}}));
}

export function takeChatSearch(uid?:string) {
  const entry = pending;
  pending = undefined;
  return entry && entry.uid === uid && entry.expires > Date.now() ? entry.number : '';
}
