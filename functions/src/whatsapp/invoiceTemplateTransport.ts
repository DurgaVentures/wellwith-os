/** Exact production template contract. No network in this module; only verified
 * utility DOCUMENT header + one invoice-number body slot. */
type Template={accountId:string;templateId:string;name:string;language:string;body:string};
type Entry={id?:unknown;name?:unknown;language?:unknown;status?:unknown;category?:unknown;parameter_format?:unknown;components?:unknown};
export function validateInvoiceTemplate(reviewed:Template,catalog:{accountId:string;complete:boolean;templates:Entry[]}){
 if(!/^\d+$/.test(reviewed.accountId)||!/^\d+$/.test(reviewed.templateId)||!/^[a-z0-9_]{1,150}$/.test(reviewed.name)||
   !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(reviewed.language)||typeof reviewed.body!=='string'||!/^([^{}]+)\{\{1\}\}([^{}]+)$/.test(reviewed.body))throw Error('Invoice template review required.');
 if(catalog.accountId!==reviewed.accountId||catalog.complete!==true||!Array.isArray(catalog.templates))throw Error('Invoice catalog incomplete.');
 const matches=catalog.templates.filter(x=>x.name===reviewed.name&&x.language===reviewed.language),entry=matches[0];
 if(matches.length!==1||entry.id!==reviewed.templateId||entry.status!=='APPROVED'||entry.category!=='UTILITY'||
   (entry.parameter_format!==undefined&&entry.parameter_format!=='POSITIONAL'))throw Error('Approved utility invoice template unavailable.');
 if(!Array.isArray(entry.components)||entry.components.length!==2||
   !entry.components.some(c=>c?.type==='HEADER'&&c.format==='DOCUMENT'&&!c.text)||
   !entry.components.some(c=>c?.type==='BODY'&&c.text===reviewed.body))throw Error('Invoice template components changed.');
 return reviewed;
}
export function invoiceDocumentPayload(template:Template,waId:string,mediaId:string,invoiceNo:string,attemptId:string){
 if(!/^91[6-9]\d{9}$/.test(waId)||!/^\d{1,40}$/.test(mediaId)||typeof invoiceNo!=='string'||!invoiceNo.trim()||invoiceNo.length>100||
   !/^[a-f0-9]{64}$/.test(attemptId))throw Error('Invalid invoice delivery parameters.');
 const filename='WELLWITH-'+invoiceNo.replace(/[^A-Za-z0-9_.-]/g,'-')+'.pdf';
 return {messaging_product:'whatsapp',to:waId,type:'template',biz_opaque_callback_data:'ww-invoice:'+attemptId,
   template:{name:template.name,language:{code:template.language},components:[
   {type:'header',parameters:[{type:'document',document:{id:mediaId,filename}}]},
   {type:'body',parameters:[{type:'text',text:invoiceNo}]}
 ]}};
}
