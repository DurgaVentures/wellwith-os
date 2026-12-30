/** Single-post Graph transport; hard OFF by default and never imported from
 * an untrusted callable. Fresh approved exact catalogue is required in worker. */
import {BROADCAST_RUNTIME_ENABLED,type Campaign,type RecipientRecord} from './exhibitionBroadcastModel.js';
import {EXHIBITION_INSTALL_TEMPLATE,verifiedExhibitionInstallTemplateCatalog} from './exhibitionInstallTemplateDraft.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {createHash} from 'node:crypto';
const graph='https://graph.facebook.com/v27.0/';
export async function readExactBroadcastTemplate(token:string,fetcher=fetch){
 if(!token)throw Error('Provider not configured');
 const u=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');u.searchParams.set('name',EXHIBITION_INSTALL_TEMPLATE.name);u.searchParams.set('fields','id,name,language,status,category,components,parameter_format');u.searchParams.set('limit','100');
 const r=await fetcher(u,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('Template unavailable');const catalog=await r.json() as any;
 if(!verifiedExhibitionInstallTemplateCatalog(catalog))throw Error('Exact approved template and install URL not verified');
 const t=catalog.data.find((x:any)=>x.name===EXHIBITION_INSTALL_TEMPLATE.name&&x.language===EXHIBITION_INSTALL_TEMPLATE.language);
 const templateDigest=createHash('sha256').update(JSON.stringify([t.id,t.name,t.language,t.category,t.status,t.parameter_format??'POSITIONAL',t.components])).digest('hex');
 return {catalog,templateId:String(t.id),templateDigest};
}
export async function sendExactBroadcastMessage(token:string,c:Campaign,r:RecipientRecord,fetcher=fetch,beforePost:()=>Promise<boolean>=async()=>false){
 if(!BROADCAST_RUNTIME_ENABLED)return {kind:'uncertain' as const};
 return sendExactBroadcastMessageCore(token,c,r,fetcher,beforePost);
}
async function sendExactBroadcastMessageCore(token:string,c:Campaign,r:RecipientRecord,fetcher=fetch,beforePost:()=>Promise<boolean>=async()=>false){
 if(!token||c.accountId!==WHATSAPP_BUSINESS_ACCOUNT_ID||c.templateName!==EXHIBITION_INSTALL_TEMPLATE.name||c.language!==EXHIBITION_INSTALL_TEMPLATE.language||!/^\d{1,64}$/.test(c.phoneNumberId)||r.state!=='sending'||!r.attemptId||!/^\d{10}$/.test(r.mobile))return {kind:'uncertain' as const};
 try{const fresh=await readExactBroadcastTemplate(token,fetcher);if(fresh.templateId!==c.templateId||fresh.templateDigest!==c.templateDigest)return {kind:'uncertain' as const};
  if(!await beforePost())return {kind:'suppressed' as const};
  const res=await fetcher(graph+c.phoneNumberId+'/messages',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:'91'+r.mobile,type:'template',template:{name:c.templateName,language:{code:c.language},components:[{type:'body',parameters:[{type:'text',text:r.eventLabel}]}]},biz_opaque_callback_data:'ww-broadcast:'+r.attemptId})});
  const result=await res.json() as any;if(!res.ok){const code=Number.isSafeInteger(result?.error?.code)?result.error.code:undefined;return res.status>=400&&res.status<500?{kind:'rejected' as const,code}:{kind:'uncertain' as const};}
  const id=result?.messages?.length===1?result.messages[0]?.id:null;return typeof id==='string'&&/^wamid\.[^\s/]{1,506}$/.test(id)?{kind:'accepted' as const,wamid:id}:{kind:'uncertain' as const};
 }catch{return {kind:'uncertain' as const};}
}
