import {BUTTONS} from './ctwaPrepaidConversationPlan.js';
/** History-only projection of a provider-accepted service payload. Never used to
 * dispatch, replay, authorize a callback or reconstruct an older message. */
export function acceptedCtwaReplyButtons(payload:unknown):{id:string;title:string}[]|undefined {
 const p=payload as {type?:unknown;interactive?:{type?:unknown;action?:{buttons?:unknown}}}|undefined;
 if(p?.type!=='interactive'||p.interactive?.type!=='button'||!Array.isArray(p.interactive.action?.buttons))return;
 const buttons=p.interactive.action.buttons;
 if(buttons.length<1||buttons.length>3)return;
 const result:{id:string;title:string}[]=[];
 for(const value of buttons){
  if(!value||typeof value!=='object'||value.type!=='reply')return;
  const id=value.reply?.id,title=value.reply?.title;
  if(typeof id!=='string'||!Object.hasOwn(BUTTONS,id)||title!==BUTTONS[id as keyof typeof BUTTONS]||result.some(x=>x.id===id))return;
  result.push({id,title});
 }
 return result;
}
