/** Provider-schema-driven WhatsApp marketing template review contract.
 * Pure only: no network, Firestore, media fetch or send. The caller must bind
 * the exact approved provider catalogue, current actor, recipient evidence and
 * media proof before any future worker uses a compiled wire. Legacy campaign
 * template digests are intentionally not changed by this descriptor.
 */
import {createHash} from 'node:crypto';
type Obj=Record<string,unknown>;
const obj=(x:unknown):x is Obj=>!!x&&typeof x==='object'&&!Array.isArray(x);
const keys=(x:Obj,allowed:string[])=>Object.keys(x).every(k=>allowed.includes(k));
const id=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
const token=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9_]{1,512}$/.test(v);
const lang=(v:unknown):v is string=>typeof v==='string'&&/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(v);
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export type ParameterFormat='POSITIONAL'|'NAMED';
export type Slot={id:string;component:'header'|'body';key:string;position:number};
export type Header={kind:'none'}|{kind:'text';text:string;slots:Slot[]}|{kind:'image'|'video'|'document'};
export type Button={index:number;label:string;kind:'website_static';url:string}|{index:number;label:string;kind:'website_dynamic';urlTemplate:string;prefix:string;slotId:string}|{index:number;label:string;kind:'phone';phoneNumber:string}|{index:number;label:string;kind:'quick_reply';bindingId:string};
export type HoldReason='named_parameter_adapter_pending'|'video_media_adapter_pending'|'document_media_adapter_pending'|'quick_reply_action_required'|'dynamic_url_binding_required'|'website_destination_review_required';
export type ApprovedTemplateDescriptor={schemaVersion:2;id:string;name:string;language:string;category:'MARKETING';status:'APPROVED';parameterFormat:ParameterFormat;header:Header;body:{text:string;slots:Slot[]};footer:string|null;buttons:Button[];slots:Slot[];holdReasons:HoldReason[];sendShapeSupported:boolean;digest:string};
const approvedOrigins=new Set(['https://store.wellwithkarnataka.in']);
const review=(reason:string,component?:string)=>({state:'review_required' as const,reason,...(component?{component}:{}),sendEnabled:false as const});
function content(v:unknown,max:number,allowNewline:boolean):v is string{
 return typeof v==='string'&&v.trim().length>0&&v.length<=max&&!(allowNewline?/[\x00-\x09\x0b-\x1f\x7f]/:/[\x00-\x1f\x7f]/).test(v);
}
function slots(text:string,format:ParameterFormat,component:'header'|'body'):Slot[]|null{
 const found=[...text.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g)],rest=text.replace(/\{\{[a-zA-Z0-9_]+\}\}/g,'');
 if(/[{}]/.test(rest)||found.length>40)return null;
 const ids=[...new Set(found.map(x=>x[1]))];
 if(ids.length>(component==='header'?1:20))return null;
 if(format==='POSITIONAL'){if(ids.some(x=>!/^[1-9]\d{0,2}$/.test(x))||ids.map(Number).sort((a,b)=>a-b).some((x,i)=>x!==i+1))return null;ids.sort((a,b)=>Number(a)-Number(b));}
 else if(ids.some(x=>!/^([a-z][a-z0-9_]{0,63})$/.test(x)))return null;
 return ids.map((key,i)=>({id:component+':'+key,component,key,position:i+1}));
}
function exactUrl(v:unknown):URL|null{
 if(typeof v!=='string'||v.length<9||v.length>2048||/[\s\x00-\x1f\x7f]/.test(v)||/[{}]/.test(v)||!v.startsWith('https://'))return null;
 try{const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password||!u.hostname||u.port||u.hostname==='localhost'||/^\d|^\[/.test(u.hostname))return null;return u;}catch{return null;}
}
function label(v:unknown):v is string{return content(v,40,false)&&!/[{}]/.test(v);}
function semantic(d:Omit<ApprovedTemplateDescriptor,'digest'|'slots'|'holdReasons'|'sendShapeSupported'>){
 return ['approved-marketing-template-v2',d.schemaVersion,d.id,d.name,d.language,d.category,d.status,d.parameterFormat,
 d.header.kind==='text'?[d.header.kind,d.header.text,d.header.slots.map(s=>[s.id,s.key,s.position])]:[d.header.kind],
 [d.body.text,d.body.slots.map(s=>[s.id,s.key,s.position])],d.footer,
 d.buttons.map(b=>b.kind==='website_static'?[b.index,b.label,b.kind,b.url]:b.kind==='website_dynamic'?[b.index,b.label,b.kind,b.urlTemplate,b.prefix,b.slotId]:b.kind==='phone'?[b.index,b.label,b.kind,b.phoneNumber]:[b.index,b.label,b.kind,b.bindingId])];
}
/** Catalogue result is trusted only if the exact provider ID and language/name
 * are unique and pagination did not omit a competing record. No per-template
 * names or invented buttons; unknown capability is a visible hold. */
export function describeApprovedMarketingTemplate(catalog:unknown,selectedId:unknown){
 if(!id(selectedId)||!obj(catalog)||!Array.isArray(catalog.data)||catalog.data.length>100||obj(catalog.paging)&&catalog.paging.next)return review('complete_provider_catalogue_required');
 const found=catalog.data.filter(x=>obj(x)&&x.id===selectedId);if(found.length!==1||!obj(found[0]))return review('exact_approved_template_not_unique');
 const t=found[0];if(!token(t.name)||!lang(t.language)||t.status!=='APPROVED'||t.category!=='MARKETING'||catalog.data.filter(x=>obj(x)&&x.name===t.name&&x.language===t.language).length!==1)return review('exact_approved_marketing_template_required');
 const format=t.parameter_format??'POSITIONAL';if(format!=='POSITIONAL'&&format!=='NAMED')return review('unsupported_parameter_format');
 if(!Array.isArray(t.components)||t.components.length<1||t.components.length>4||t.components.some(x=>!obj(x)))return review('unsupported_component_structure');
 const parts=t.components as Obj[],types=parts.map(x=>x.type);
 const unexpected=types.find(x=>!['HEADER','BODY','FOOTER','BUTTONS'].includes(String(x)));if(unexpected!==undefined)return review('unsupported_component_type',typeof unexpected==='string'&&/^[A-Z_]{1,40}$/.test(unexpected)?unexpected:'UNKNOWN');
 if(!/^(HEADER,)?BODY(,FOOTER)?(,BUTTONS)?$/.test(types.join(',')))return review('unsupported_component_order');
 const bodyPart=parts.find(x=>x.type==='BODY')!;
 if(!keys(bodyPart,['type','text','example'])||!content(bodyPart.text,4096,true))return review('unsupported_body_metadata');
 const bodySlots=slots(bodyPart.text,format,'body');if(!bodySlots)return review('invalid_body_variables');
 const body={text:bodyPart.text,slots:bodySlots};
 let header:Header={kind:'none'};const hp=parts.find(x=>x.type==='HEADER');
 if(hp){
  if(hp.format==='TEXT'){if(!keys(hp,['type','format','text','example'])||!content(hp.text,60,false))return review('unsupported_header_metadata');const v=slots(hp.text,format,'header');if(!v)return review('invalid_header_variables');header={kind:'text',text:hp.text,slots:v};}
  else if(['IMAGE','VIDEO','DOCUMENT'].includes(String(hp.format))){if(!keys(hp,['type','format','example']))return review('unsupported_media_header_metadata');header={kind:({IMAGE:'image',VIDEO:'video',DOCUMENT:'document'} as const)[hp.format as 'IMAGE'|'VIDEO'|'DOCUMENT']};}
  else return review('unsupported_header_type',typeof hp.format==='string'&&/^[A-Z_]{1,40}$/.test(hp.format)?hp.format:'UNKNOWN');
 }
 const fp=parts.find(x=>x.type==='FOOTER');let footer:string|null=null;if(fp){if(!keys(fp,['type','text'])||!content(fp.text,60,false)||/[{}]/.test(fp.text))return review('unsupported_footer');footer=fp.text;}
 const buttons:Button[]=[],bp=parts.find(x=>x.type==='BUTTONS');
 if(bp){if(!keys(bp,['type','buttons'])||!Array.isArray(bp.buttons)||bp.buttons.length<1||bp.buttons.length>10)return review('unsupported_button_metadata');
  for(const [index,b] of bp.buttons.entries()){
   if(!obj(b)||!label(b.text))return review('unsupported_button_metadata');
   if(b.type==='QUICK_REPLY'){if(!keys(b,['type','text']))return review('unsupported_quick_reply_metadata');buttons.push({index,label:b.text,kind:'quick_reply',bindingId:'button:'+index+':quick_reply'});}
   else if(b.type==='PHONE_NUMBER'){if(!keys(b,['type','text','phone_number'])||typeof b.phone_number!=='string'||!/^\+[1-9]\d{7,14}$/.test(b.phone_number))return review('unsupported_phone_button');buttons.push({index,label:b.text,kind:'phone',phoneNumber:b.phone_number});}
   else if(b.type==='URL'){
    if(typeof b.url!=='string')return review('unsupported_website_button');
    if(b.url.endsWith('{{1}}')&&b.url.indexOf('{{1}}')===b.url.length-5){const prefix=b.url.slice(0,-5);if(!keys(b,['type','text','url','example'])||!exactUrl(prefix+'ww_verified_suffix'))return review('unsupported_dynamic_website_button');buttons.push({index,label:b.text,kind:'website_dynamic',urlTemplate:b.url,prefix,slotId:'button:'+index+':url'});}
    else {if(!keys(b,['type','text','url'])||!exactUrl(b.url))return review('unsupported_static_website_button');buttons.push({index,label:b.text,kind:'website_static',url:b.url});}
   }else return review('unsupported_button_type',typeof b.type==='string'&&/^[A-Z_]{1,40}$/.test(b.type)?b.type:'UNKNOWN');
  }
  if(new Set(buttons.map(b=>b.label)).size!==buttons.length)return review('duplicate_button_label');
 }
 const allSlots=[...(header.kind==='text'?header.slots:[]),...bodySlots];
 const holdReasons=new Set<HoldReason>();
 if(format==='NAMED'&&allSlots.length)holdReasons.add('named_parameter_adapter_pending');
 if(header.kind==='video')holdReasons.add('video_media_adapter_pending');if(header.kind==='document')holdReasons.add('document_media_adapter_pending');
 for(const b of buttons){if(b.kind==='quick_reply')holdReasons.add('quick_reply_action_required');if(b.kind==='website_dynamic')holdReasons.add('dynamic_url_binding_required');if(b.kind==='website_static'&&!approvedOrigins.has(exactUrl(b.url)!.origin)||b.kind==='website_dynamic'&&!approvedOrigins.has(exactUrl(b.prefix+'ww_verified_suffix')!.origin))holdReasons.add('website_destination_review_required');}
 const base:Omit<ApprovedTemplateDescriptor,'digest'|'slots'|'holdReasons'|'sendShapeSupported'>={schemaVersion:2 as const,id:selectedId,name:t.name,language:t.language,category:'MARKETING' as const,status:'APPROVED' as const,parameterFormat:format,header,body,footer,buttons};
 const descriptor:ApprovedTemplateDescriptor={...base,slots:allSlots,holdReasons:[...holdReasons].sort(),sendShapeSupported:holdReasons.size===0,digest:hash(semantic(base))};
 return {state:'approved_descriptor' as const,descriptor,sendEnabled:false as const};
}
type TextParam={type:'text';text:string};
type MediaParam={type:'image';image:{id:string}};
type WirePart={type:'header'|'body';parameters:(TextParam|MediaParam)[]};
export type VerifiedImageWire={kind:'image';providerMediaId:string;bindingDigest:string};
/** Only current supported wire shape. Future adapters need their own signed
 * named/dynamic/button/media proof; never pass through raw component JSON.
 * Values are resolved by a trusted audience mapper, not client JSON. */
export function compileApprovedMarketingWire(d:ApprovedTemplateDescriptor,values:Record<string,string>,media?:VerifiedImageWire){
 if(!d||d.schemaVersion!==2||d.category!=='MARKETING'||d.status!=='APPROVED'||d.parameterFormat!=='POSITIONAL'||!d.sendShapeSupported||d.holdReasons.length||!hex(d.digest)||hash(semantic(d))!==d.digest||!obj(values))return null;
 const all=[...(d.header.kind==='text'?d.header.slots:[]),...d.body.slots];if(JSON.stringify(all)!==JSON.stringify(d.slots)||Object.keys(values).length!==all.length||all.some(s=>!Object.hasOwn(values,s.id)))return null;
 if(all.some(s=>!content(values[s.id],120,false)||/[{}]/.test(values[s.id])||/(?:https?:\/\/|www\.)/i.test(values[s.id])))return null;
 if(d.buttons.some(b=>b.kind!=='website_static'&&b.kind!=='phone'||b.kind==='website_static'&&(!exactUrl(b.url)||!approvedOrigins.has(exactUrl(b.url)!.origin))))return null;
 const components:WirePart[]=[];
 if(d.header.kind==='image'){if(!media||media.kind!=='image'||!id(media.providerMediaId)||!hex(media.bindingDigest))return null;components.push({type:'header',parameters:[{type:'image',image:{id:media.providerMediaId}}]});}
 else if(media||d.header.kind==='video'||d.header.kind==='document')return null;
 else if(d.header.kind==='text'&&d.header.slots.length)components.push({type:'header',parameters:d.header.slots.map(s=>({type:'text',text:values[s.id]}))});
 if(d.body.slots.length)components.push({type:'body',parameters:d.body.slots.map(s=>({type:'text',text:values[s.id]}))});
 // Provider supplies its fixed static URL/phone buttons; do not create button
 // arguments for them. The sealed wire digest binds exact resolved values and
 // server-verified image proof independently of rotating catalogue examples.
 return {template:{name:d.name,language:{code:d.language},...(components.length?{components}:{})},wireDigest:hash(['approved-marketing-wire-v2',d.digest,all.map(s=>[s.id,values[s.id]]),media?[media.kind,media.providerMediaId,media.bindingDigest]:null])};
}
