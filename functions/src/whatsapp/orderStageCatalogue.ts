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
