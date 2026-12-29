/** Typed mapping choices for the permanent Broadcast Centre. Unsupported
 * context is never falsely advertised as usable. Initial release accepts
 * exact approved one-variable exhibition install template only. */
import {EXHIBITION_INSTALL_TEMPLATE} from './exhibitionInstallTemplateDraft.js';
export type VariableSource='exhibition_name'|'verified_customer_name'|'campaign_product_name'|'owner_custom_text';
export type AudienceMode='exhibitions_all'|'exhibitions_selected'|'customers_all'|'store'|'online'|'custom_list';
export function inspectBroadcastTemplateVariables(template:{name:string;body:string;category:string;status:string;language:string},audience:AudienceMode){
 const matches=[...template.body.matchAll(/\{\{([1-9]\d*)\}\}/g)],indices=[...new Set(matches.map(m=>Number(m[1])))];const exact=template.name===EXHIBITION_INSTALL_TEMPLATE.name&&template.body===EXHIBITION_INSTALL_TEMPLATE.body&&template.language===EXHIBITION_INSTALL_TEMPLATE.language&&template.category==='MARKETING'&&template.status==='APPROVED';
 if(!exact||!['exhibitions_all','exhibitions_selected'].includes(audience)||indices.length!==1||indices[0]!==1)return {supported:false,variables:indices.map(index=>({index,sources:[] as VariableSource[]}))};
 return {supported:true,variables:[{index:1,sources:['exhibition_name'] as VariableSource[]}]};
}
export function mapVerifiedBroadcastVariables(template:Parameters<typeof inspectBroadcastTemplateVariables>[0],audience:AudienceMode,mapping:{index:number;source:VariableSource}[],eventLabel:string){
 const inspect=inspectBroadcastTemplateVariables(template,audience);if(!inspect.supported||mapping.length!==1||mapping[0].index!==1||mapping[0].source!=='exhibition_name'||!eventLabel||eventLabel.trim()!==eventLabel||eventLabel.length>120||/[\r\n\t{}]/.test(eventLabel))return {ready:false as const};
 return {ready:true as const,parameters:[{type:'text',text:eventLabel}],preview:template.body.replace('{{1}}',eventLabel)};
}
