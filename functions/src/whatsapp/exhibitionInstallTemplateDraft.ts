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
export const NEW_YEAR_EXHIBITION_TEMPLATE={name:'new_year_2027_exhibition_offer',category:'MARKETING',language:'en',body:"🎉 *Happy New Year 2027!*\nಹೊಸ ವರ್ಷದ ಹಾರ್ದಿಕ ಶುಭಾಶಯಗಳು!\n\nThank you for purchasing from WELLWITH at the *{{1}} Exhibition*.\n\nAs a special New Year gift to our valued customers, we bring you an exclusive offer!\n\n🍊 *Sea Buckthorn Juice – 300 ml*\n\n🔥 *Just ₹700*\n🎁 *One FREE Product*\n🚚 *FREE Home Delivery*\n\nನಮ್ಮ ಪ್ರೀತಿಯ ಗ್ರಾಹಕರಿಗಾಗಿ ಹೊಸ ವರ್ಷದ ವಿಶೇಷ ಕೊಡುಗೆ!\n\nಕೇವಲ ₹700ಕ್ಕೆ ಸೀ ಬಕ್ಥಾರ್ನ್ ಜ್ಯೂಸ್, ಜೊತೆಗೆ ಒಂದು ಉಚಿತ ಉತ್ಪನ್ನ ಹಾಗೂ ಉಚಿತ ಮನೆ ವಿತರಣೆ.\n\n*Exclusive one-time New Year offer!*\n\nOrder now and begin 2027 with WELLWITH.",buttonText:'Order Now',url:'',websiteUrls:['https://store.wellwithkarnataka.in/','https://store.wellwithkarnataka.in/?install=1'] as const} as const;
export const exhibitionTemplateDefinition=(name:unknown)=>name===EXHIBITION_INSTALL_TEMPLATE.name?EXHIBITION_INSTALL_TEMPLATE:name===NEW_YEAR_EXHIBITION_TEMPLATE.name?NEW_YEAR_EXHIBITION_TEMPLATE:null;
const exactLabel=(v:unknown):v is string=>typeof v==='string'&&v.trim()===v&&v.length>=1&&v.length<=120&&!/[\r\n\t{}]/.test(v);
/** Synthetic review payload only. Fixed static URL button, approved category
 * and positional example, no arbitrary user-selected destinations. */
export function rehearseExhibitionInstallTemplate(){const t=EXHIBITION_INSTALL_TEMPLATE;return {name:t.name,category:t.category,language:t.language,parameter_format:'POSITIONAL' as const,components:[{type:'BODY',text:t.body,example:{body_text:[[t.example]]}},{type:'BUTTONS',buttons:[{type:'URL',text:t.buttonText,url:t.url}]}]};}
export function planExhibitionInstallTemplateSubmission(){if(!EXHIBITION_INSTALL_TEMPLATE_SUBMISSION_ENABLED)return {ready:false as const,reason:'submission_disabled'};return {ready:false as const,reason:'provider_review_required'};}
/** Exact approved app-install presentation. Optional static text-only header
 * and footer are shown to the owner and bound by the provider template digest.
 * No media, unknown components, duplicate parts or additional parameters. */
const onlyKeys=(v:any,keys:string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const staticText=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=60&&!/[{}\x00-\x1F\x7F]/.test(v);
export function exhibitionInstallTemplateCatalogReason(result:unknown,name:string=EXHIBITION_INSTALL_TEMPLATE.name){
 const v=result as {data?:unknown;paging?:{next?:unknown}};if(!Array.isArray(v?.data))return 'provider_catalog_invalid';
 if(v?.paging?.next)return 'provider_catalog_incomplete';
 const t=exhibitionTemplateDefinition(name);if(!t)return 'provider_exact_template_not_unique';
 const matches=v.data.filter((x:any)=>x?.name===t.name&&x.language===t.language);if(matches.length!==1)return 'provider_exact_template_not_unique';
 const x=matches[0] as any;if(x?.status!=='APPROVED'||x.category!==t.category||typeof x.id!=='string'||!x.id)return 'provider_template_approval_mismatch';
 if(!Array.isArray(x.components)||x.parameter_format&&x.parameter_format!=='POSITIONAL')return 'provider_template_structure_mismatch';
 const order=x.components.map((p:any)=>p?.type).join(',');
 if(!['BODY,BUTTONS','HEADER,BODY,BUTTONS','BODY,FOOTER,BUTTONS','HEADER,BODY,FOOTER,BUTTONS'].includes(order))return 'provider_template_structure_mismatch';
 const header=x.components.find((p:any)=>p?.type==='HEADER'),footer=x.components.find((p:any)=>p?.type==='FOOTER');
 if(header){
  if(header.format==='TEXT'){if(!onlyKeys(header,['type','format','text'])||!staticText(header.text))return 'provider_static_text_header_required';}
  else if(header.format==='IMAGE'){if(!onlyKeys(header,['type','format','example'])||header.example!==undefined&&(!onlyKeys(header.example,['header_handle'])||!Array.isArray(header.example.header_handle)||header.example.header_handle.length!==1||typeof header.example.header_handle[0]!=='string'||!header.example.header_handle[0]||header.example.header_handle[0].length>8192))return 'provider_image_header_structure_mismatch';}
  else return 'provider_supported_header_required';
 }
 if(t.name===NEW_YEAR_EXHIBITION_TEMPLATE.name&&header?.format!=='IMAGE')return 'provider_image_header_required';
 if(footer&&(!onlyKeys(footer,['type','text'])||!staticText(footer.text)))return 'provider_static_text_footer_required';
 const body=x.components.find((p:any)=>p?.type==='BODY'),buttonPart=x.components.find((p:any)=>p?.type==='BUTTONS'),buttons=buttonPart?.buttons;
 if(!onlyKeys(body,['type','text','example'])||body?.text!==t.body)return 'provider_template_body_mismatch';
 if(t.name===NEW_YEAR_EXHIBITION_TEMPLATE.name){
  if(!onlyKeys(buttonPart,['type','buttons'])||!Array.isArray(buttons)||buttons.length!==1||buttons[0]?.text!==t.buttonText)return 'provider_template_order_button_mismatch';
  const b=buttons[0];
  // Preserve the prior exact quick-reply owner-test shape. A static Order Now
  // website button has no dynamic parameters and must use only an exact known URL.
  if(b.type==='QUICK_REPLY'&&onlyKeys(b,['type','text']))return null;
  if(b.type==='URL'&&onlyKeys(b,['type','text','url'])&&NEW_YEAR_EXHIBITION_TEMPLATE.websiteUrls.some(url=>b.url===url))return null;
  return 'provider_template_order_button_mismatch';
 }
 if(!onlyKeys(buttonPart,['type','buttons'])||!Array.isArray(buttons)||buttons.length!==1||!onlyKeys(buttons[0],['type','text','url'])||buttons[0]?.type!=='URL'||![t.buttonText,'Install Now'].includes(buttons[0]?.text)||buttons[0]?.url!==t.url)return 'provider_template_install_button_mismatch';
 return null;
}
function legacyExhibitionInstallTemplateCatalogReason(result:unknown){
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
export function verifiedExhibitionInstallTemplateCatalog(result:unknown){return legacyExhibitionInstallTemplateCatalogReason(result)===null;}

export function exhibitionInstallTemplatePresentation(result:unknown,name:string=EXHIBITION_INSTALL_TEMPLATE.name){
 if(exhibitionInstallTemplateCatalogReason(result,name)!==null)return null;
 const t=exhibitionTemplateDefinition(name)!,x=(result as {data:any[]}).data.find(p=>p?.name===t.name&&p.language===t.language),parts=x.components as any[];
 const headerPart=parts.find(p=>p.type==='HEADER'),header=headerPart?.text??'',footer=parts.find(p=>p.type==='FOOTER')?.text??'',button=parts.find(p=>p.type==='BUTTONS').buttons[0],buttonLabel=button.text as string;
 return {header:String(header),headerType:(headerPart?.format==='IMAGE'?'image':header?'text':'none') as 'image'|'text'|'none',body:t.body,footer:String(footer),buttonLabel,installationUrl:button.type==='URL'?String(button.url):'',expanded:!!headerPart||!!footer||buttonLabel!==t.buttonText};
}
/** Preview from the exact selected canonical event's label only, not typed
 * audience data. Never a provider request or marketing grant. */
export function rehearseExhibitionInstallMessage(eventLabel:unknown){if(!exactLabel(eventLabel))return {ready:false as const,reason:'event_label_review'};const t=EXHIBITION_INSTALL_TEMPLATE;return {ready:true as const,text:t.body.replace('{{1}}',eventLabel),bodyParameters:[{type:'text',text:eventLabel}],button:{text:t.buttonText,url:t.url}};}
