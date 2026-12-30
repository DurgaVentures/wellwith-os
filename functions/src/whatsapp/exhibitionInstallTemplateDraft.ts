/** Reusable app-install marketing template DRAFT. Not registered or submitted.
 * Exact selected event is the only dynamic body value. No phone, customer
 * history, dynamic URL, or automatic send. */
export const EXHIBITION_INSTALL_TEMPLATE_SUBMISSION_ENABLED=false;
export const EXHIBITION_INSTALL_TEMPLATE={
 name:'wellwith_exhibition_app_install_v1',
 category:'MARKETING',
 language:'en',
 body:'ನಮಸ್ಕಾರ! 🌿 Thank you for visiting WELLWITH Seabuckthorn at {{1}}.\n\nInstall the new WELLWITH app, register with your mobile number and reorder your favourite products anytime for doorstep delivery.',
 example:'Bengaluru Jatre',
 buttonText:'Install App',
 url:'https://store.wellwithkarnataka.in/?install=1'
} as const;
const exactLabel=(v:unknown):v is string=>typeof v==='string'&&v.trim()===v&&v.length>=1&&v.length<=120&&!/[\r\n\t{}]/.test(v);
/** Synthetic review payload only. Fixed static URL button, approved category
 * and positional example, no arbitrary user-selected destinations. */
export function rehearseExhibitionInstallTemplate(){const t=EXHIBITION_INSTALL_TEMPLATE;return {name:t.name,category:t.category,language:t.language,parameter_format:'POSITIONAL' as const,components:[{type:'BODY',text:t.body,example:{body_text:[[t.example]]}},{type:'BUTTONS',buttons:[{type:'URL',text:t.buttonText,url:t.url}]}]};}
export function planExhibitionInstallTemplateSubmission(){if(!EXHIBITION_INSTALL_TEMPLATE_SUBMISSION_ENABLED)return {ready:false as const,reason:'submission_disabled'};return {ready:false as const,reason:'provider_review_required'};}
/** Future server reader verifies unique approved live metadata. Reject any
 * unexpected body, footer/header, category/language, URL or extra buttons. */
export function exhibitionInstallTemplateCatalogReason(result:unknown){
 const v=result as {data?:unknown;paging?:{next?:unknown}};if(!Array.isArray(v?.data))return 'provider_catalog_invalid';
 if(v?.paging?.next)return 'provider_catalog_incomplete';
 const t=EXHIBITION_INSTALL_TEMPLATE;
 const matches=v.data.filter((x:any)=>x?.name===t.name&&x.language===t.language);if(matches.length!==1)return 'provider_exact_template_not_unique';
 const x=matches[0] as any;if(x?.status!=='APPROVED'||x.category!==t.category||typeof x.id!=='string'||!x.id)return 'provider_template_approval_mismatch';
 if(!Array.isArray(x.components)||x.components.length!==2||x.parameter_format&&x.parameter_format!=='POSITIONAL')return 'provider_template_structure_mismatch';
 const body=x.components.find((p:any)=>p?.type==='BODY'),buttons=x.components.find((p:any)=>p?.type==='BUTTONS')?.buttons;
 if(body?.text!==t.body)return 'provider_template_body_mismatch';
 if(!Array.isArray(buttons)||buttons.length!==1||buttons[0]?.type!=='URL'||buttons[0]?.text!==t.buttonText||buttons[0]?.url!==t.url)return 'provider_template_install_button_mismatch';
 return null;
}
export function verifiedExhibitionInstallTemplateCatalog(result:unknown){return exhibitionInstallTemplateCatalogReason(result)===null;}
/** Preview from the exact selected canonical event's label only, not typed
 * audience data. Never a provider request or marketing grant. */
export function rehearseExhibitionInstallMessage(eventLabel:unknown){if(!exactLabel(eventLabel))return {ready:false as const,reason:'event_label_review'};const t=EXHIBITION_INSTALL_TEMPLATE;return {ready:true as const,text:t.body.replace('{{1}}',eventLabel),bodyParameters:[{type:'text',text:eventLabel}],button:{text:t.buttonText,url:t.url}};}
