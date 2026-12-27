// Same-user one-use target; do not put customer/lead identity in a URL or browser storage.
let pending:{uid:string;leadId:string;expires:number}|undefined;
export function requestLinkedCrmLead(uid:string,leadId:string){
 if(!uid||! /^[A-Za-z0-9_-]{1,150}$/.test(leadId))return;
 const target={uid,leadId,expires:Date.now()+30000};
 pending=target;
 setTimeout(()=>{if(pending===target)pending=undefined;},30000);
 window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'crm'}}));
}
export function takeLinkedCrmLead(uid:string){
 const target=pending;pending=undefined;
 return target&&target.uid===uid&&target.expires>Date.now()?target:null;
}
