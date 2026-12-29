import type {MediaTemplateBody} from './mediaTemplateProvider.js';
export function validateMediaTemplateBody(input:{name:string;category:string;language:string;body:string;examples?:unknown;confirmed?:unknown}):MediaTemplateBody{
 if(input.confirmed!==true)throw Error('Review and confirm the exact sample and template before requesting Meta approval.');
 if(!/^[a-z0-9_]{1,512}$/.test(input.name)||!['UTILITY','MARKETING'].includes(input.category)||!/^[a-zA-Z]{2,3}(?:_[A-Z]{2})?$/.test(input.language)||!input.body.trim()||input.body.length>1024)throw Error('Check the template name, category, language and body.');
 // Keep the approved five order updates and any future product-image variant separate until actual catalogue binding is reviewed.
 if(input.name.startsWith('wellwith_order_'))throw Error('Order-update media templates require a separately reviewed product-image sample.');
 const matches=[...input.body.matchAll(/\{\{([^{}]+)\}\}/g)],raw=matches.map(m=>m[1]);
 if(/[{}]/.test(input.body.replace(/\{\{[^{}]+\}\}/g,''))||raw.some(x=>!/^([1-9]\d?)$/.test(x)))throw Error('Use numbered variables like {{1}} only.');
 const slots=[...new Set(raw.map(Number))].sort((a,b)=>a-b);
 if(slots.length>20||slots.some((n,i)=>n!==i+1))throw Error('Use consecutive variables {{1}}, {{2}}, and so on.');
 const samples=input.examples;
 if(!Array.isArray(samples)||samples.length!==slots.length||samples.some(x=>typeof x!=='string'||!x.trim()||x.length>250||/[\r\n\t{}]/.test(x)))throw Error('Provide one non-customer sample value for every numbered variable.');
 return {name:input.name,language:input.language,category:input.category as 'UTILITY'|'MARKETING',body:input.body,examples:samples.map(s=>s.trim())};
}
