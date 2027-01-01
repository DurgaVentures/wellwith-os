import {createHash} from 'node:crypto';
import {REVIEWED_ORDER_TEMPLATES} from './reviewedOrderTemplates.js';
const stages=['confirmation','packing','packed','dispatched','delivered'] as const;
/** Lifecycle mapping only. The approved dispatch v2 wording was independently
 * observed in the existing Meta catalogue. This is not a template-creation
 * preset or proof of a provider ID, component shape or current approval. */
export const ORDER_SERVICE_DISPATCH_V2_BODY="Your WELLWITH order {{1}} has been dispatched.\n\nCourier: {{2}}\nTracking number: {{3}}\n\nThank you for shopping with WELLWITH.";
export const ORDER_SERVICE_TEMPLATE_SPECS=REVIEWED_ORDER_TEMPLATES.map(spec=>spec.name==='wellwith_order_dispatched_v1'?{...spec,name:'wellwith_order_dispatched_v2' as const,body:ORDER_SERVICE_DISPATCH_V2_BODY}:spec);
export const getOrderServiceTemplateForStage=(stage:typeof stages[number])=>ORDER_SERVICE_TEMPLATE_SPECS[stages.indexOf(stage)];
export const orderLifecycleComponentDigest=(id:string,name:string,language:string,category:string,body:string)=>createHash('sha256').update(JSON.stringify(['wa-order-text-v1',id,name,language,category,'BODY',body])).digest('hex');
export type StageCatalogueReview={stage:typeof stages[number];label:string;name:string;state:'matched'|'not_found'|'review_required'|'catalogue_incomplete';templateId?:string;language?:'en';componentDigest?:string};
/** Projection from the EXISTING authenticated catalogue list. Not a send permission,
 * activation or saved mapping. An incomplete first page cannot prove uniqueness. */
export function projectOrderStageCatalogue(raw:unknown):StageCatalogueReview[]{
 const result=raw as {data?:unknown;paging?:{next?:unknown}}|undefined;
 const complete=Array.isArray(result?.data)&&result!.data.length<=100&&!result?.paging?.next&&result!.data.every((v:unknown)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&typeof (v as any).name==='string'&&typeof (v as any).language==='string');
 return ORDER_SERVICE_TEMPLATE_SPECS.map<StageCatalogueReview>((spec,index)=>{
  const base={stage:stages[index],label:spec.label,name:spec.name};
  if(!complete)return {...base,state:'catalogue_incomplete'};
  const rows=(result!.data as any[]).filter(row=>row.name===spec.name&&row.language==='en');
  if(rows.length===0){
   // Any other dispatch version (or wrong language) needs explicit review.
   // Never fall back from the exact reviewed v2 body to v1 or a future variant.
   if(base.stage==='dispatched'&&(result!.data as any[]).some(row=>/^wellwith_order_dispatched_v[0-9]+$/.test(row.name)))return {...base,state:'review_required'};
   return {...base,state:'not_found'};
  }
  const row=rows[0],components=row.components;
  if(rows.length!==1||(result!.data as any[]).filter(v=>String(v.id??'')===row.id).length!==1||row.status!=='APPROVED'||row.category!=='UTILITY'||typeof row.id!=='string'||! /^[1-9]\d{4,31}$/.test(row.id)||!Array.isArray(components)||components.length!==1||components[0]?.type!=='BODY'||components[0]?.text!==spec.body)return {...base,state:'review_required'};
  const digest=orderLifecycleComponentDigest(row.id,row.name,row.language,row.category,spec.body);
  return {...base,state:'matched',templateId:row.id,language:'en',componentDigest:digest};
 });
}

/** Compatible means exact approved utility BODY and positional semantics of one
 * canonical stage. No arbitrary wording, named parameters, media or other stage. */
export const compatibleOrderStageName=(stage:typeof stages[number],name:unknown):name is string=>typeof name==='string'&&/^[a-z0-9_]{1,128}$/.test(name)&&!ORDER_SERVICE_TEMPLATE_SPECS.some((spec,index)=>index!==stages.indexOf(stage)&&spec.name===name);
export function compatibleOrderStageCatalogue(raw:unknown):StageCatalogueReview[]|null{
 const complete=projectOrderStageCatalogue(raw);if(complete.some(row=>row.state==='catalogue_incomplete'))return null;
 const data=(raw as {data:any[]}).data;
 const results:StageCatalogueReview[]=[];
 for(const stage of stages){
  const spec=getOrderServiceTemplateForStage(stage);
  for(const row of data){
   if(!compatibleOrderStageName(stage,row.name)||row.language!=='en'||row.status!=='APPROVED'||row.category!=='UTILITY'||row.parameter_format!==undefined&&row.parameter_format!=='POSITIONAL'||typeof row.id!=='string'||! /^[1-9]\d{4,31}$/.test(row.id)||data.filter(v=>v.id===row.id).length!==1||data.filter(v=>v.name===row.name&&v.language===row.language).length!==1||!Array.isArray(row.components)||row.components.length!==1||row.components[0]?.type!=='BODY'||row.components[0]?.text!==spec.body)continue;
   results.push({stage,label:spec.label,name:row.name,state:'matched',templateId:row.id,language:'en',componentDigest:orderLifecycleComponentDigest(row.id,row.name,'en','UTILITY',spec.body)});
  }
 }
 return results;
}

// Fixed owner-reviewed privacy-safe variants; provider APPROVED status is
// checked live, never inferred from the submission or template name alone.
export const DECLARED_ORDER_NOTICE_SPECS=[
 {stage:'confirmation',name:'wellwith_order_received_notice_v1',body:'WELLWITH: Payment received. Your order is confirmed. Thank you for shopping with us. Sign in to view your order: https://store.wellwithkarnataka.in/'},
 {stage:'packing',name:'wellwith_order_ready_to_pack_notice_v1',body:'WELLWITH: Your order is ready to pack. We will let you know when it is packed. Sign in to track your order: https://store.wellwithkarnataka.in/'},
 {stage:'packed',name:'wellwith_order_packed_notice_v1',body:'WELLWITH: Your order has been packed and is awaiting dispatch. Sign in to track your order: https://store.wellwithkarnataka.in/'},
 {stage:'dispatched',name:'wellwith_order_dispatched_notice_v1',body:'WELLWITH: Your order has been dispatched. Sign in to view your delivery and tracking details: https://store.wellwithkarnataka.in/'},
 {stage:'delivered',name:'wellwith_order_delivered_notice_v1',body:'WELLWITH: Your order has been delivered. Thank you for shopping with us. Sign in to view your order: https://store.wellwithkarnataka.in/'}
] as const;
export const getDeclaredOrderNoticeSpec=(stage:typeof stages[number])=>DECLARED_ORDER_NOTICE_SPECS.find(s=>s.stage===stage);
export type DeclaredOrderNoticeReview=StageCatalogueReview&{providerStatus?:'APPROVED'|'PENDING'|'REJECTED'|'PAUSED'|'DISABLED'|'OTHER'};
export function projectDeclaredOrderNoticeCatalogue(raw:unknown):DeclaredOrderNoticeReview[]{
 const complete=projectOrderStageCatalogue(raw).every(r=>r.state!=='catalogue_incomplete');
 return DECLARED_ORDER_NOTICE_SPECS.map((spec,index)=>{
  const base={stage:spec.stage,name:spec.name,label:ORDER_SERVICE_TEMPLATE_SPECS[index].label};
  if(!complete)return {...base,state:'catalogue_incomplete' as const};
  const rows=(raw as {data:any[]}).data,matched=rows.filter(r=>r.name===spec.name&&r.language==='en');
  if(!matched.length)return {...base,state:'not_found' as const};
  const r=matched[0],status=['APPROVED','PENDING','REJECTED','PAUSED','DISABLED'].includes(r.status)?r.status:'OTHER';
  if(matched.length!==1||rows.filter(x=>x.id===r.id).length!==1||r.status!=='APPROVED'||r.category!=='UTILITY'||typeof r.id!=='string'||!/^[1-9]\d{4,31}$/.test(r.id)||!Array.isArray(r.components)||r.components.length!==1||r.components[0]?.type!=='BODY'||r.components[0]?.text!==spec.body)return {...base,state:'review_required' as const,providerStatus:status};
  return {...base,state:'matched' as const,providerStatus:'APPROVED' as const,templateId:r.id,language:'en' as const,componentDigest:orderLifecycleComponentDigest(r.id,r.name,'en','UTILITY',spec.body)};
 });
}
