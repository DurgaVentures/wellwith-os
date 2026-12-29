/** Read-only readiness and disconnected payload preparation. No sender or Firestore writes. */
export const WHATSAPP_NATIVE_PAYMENT_CONFIG='wellwith_razorpay';
export const WHATSAPP_NATIVE_PAYMENT_TEMPLATE='wellwith_order_payment_v1';
export const NATIVE_WHATSAPP_PAYMENT_COLLECTION_ENABLED=false;

const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
const exactKeys=(v:Record<string,unknown>,keys:string)=>Object.keys(v).sort().join(',')===keys;
const paymentButtonTypes=new Set(['PAYMENT_REQUEST','ORDER_DETAILS']);

/** Native pay buttons require dynamic payment action data. Generic templates
 * never receive that data. Known template name is additionally fail-closed if
 * Meta's component response changes shape; ordinary text/media stay unchanged. */
export function requiresNativePaymentSender(name:string,components:unknown):boolean{
 if(name===WHATSAPP_NATIVE_PAYMENT_TEMPLATE)return true;
 if(!Array.isArray(components))return false;
 return components.some(c=>object(c)&&(paymentButtonTypes.has(String(c.type).toUpperCase())||
  (c.type==='BUTTONS'&&Array.isArray(c.buttons)&&c.buttons.some(b=>object(b)&&paymentButtonTypes.has(String(b.type).toUpperCase())))));
}

export type NativeConfigurationState='active'|'not_active'|'unverified'|'line_unverified'|'unavailable'|'configuration_required';
export type NativeConfigurationProof={configurationName:typeof WHATSAPP_NATIVE_PAYMENT_CONFIG;lineVerified:boolean;state:NativeConfigurationState};
const proof=(state:NativeConfigurationState,lineVerified=false):NativeConfigurationProof=>({configurationName:WHATSAPP_NATIVE_PAYMENT_CONFIG,lineVerified,state});
function completeData(value:unknown):unknown[]|null{
 if(!object(value)||!Array.isArray(value.data)||value.data.length>100||('error' in value))return null;
 if(value.paging!==undefined&&(!object(value.paging)||value.paging.next))return null;
 return value.data;
}
/** Conservative schema: the official Graph edge documents an array but does
 * not specify all node fields. Only explicit name, provider and Active state
 * are positive evidence, never a guessed or merely connected response. */
export function parseNativePaymentConfiguration(value:unknown):NativeConfigurationProof{
 const rows=completeData(value);
 if(!rows||rows.length!==1||!object(rows[0]))return proof('unverified',true);
 const row=rows[0];
 if(row.configuration_name!==WHATSAPP_NATIVE_PAYMENT_CONFIG||typeof row.provider_name!=='string'||row.provider_name.toLowerCase()!=='razorpay'||typeof row.status!=='string')return proof('unverified',true);
 const status=row.status.toUpperCase();
 if(status==='ACTIVE')return proof('active',true);
 if(['INACTIVE','NEEDS_CONNECTING','NEEDS_TESTING','DISABLED'].includes(status))return proof('not_active',true);
 return proof('unverified',true);
}
export function configuredLineIsMember(value:unknown,phoneId:string):boolean{
 const rows=completeData(value);
 return numeric(phoneId)&&!!rows&&rows.every(row=>object(row)&&numeric(row.id))&&rows.filter(row=>object(row)&&row.id===phoneId).length===1;
}
async function smallJson(response:Response):Promise<unknown>{
 if(!response.ok){await response.body?.cancel().catch(()=>undefined);throw Error('Provider unavailable');}
 const reader=response.body?.getReader();if(!reader)throw Error('Provider unavailable');
 const chunks:Uint8Array[]=[];let length=0;
 try{while(true){const part=await reader.read();if(part.done)break;length+=part.value.byteLength;if(length>65536)throw Error('Provider response too large');chunks.push(part.value);}}
 finally{await reader.cancel().catch(()=>undefined);}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
/** Read-only owner-initiated readiness check. URL path is server-controlled.
 * No pagination following, redirect, provider token/body returned or logged.
 * A positive configuration observation is not a payment/webhook readiness test. */
export async function readNativePaymentConfiguration(accountId:string,phoneId:string,token:string,authorize:()=>Promise<void>,fetcher:typeof fetch=fetch):Promise<NativeConfigurationProof>{
 if(!numeric(accountId)||!numeric(phoneId)||!token)return proof('configuration_required');
 const root='https://graph.facebook.com/v27.0/'+accountId;
 const line=new URL(root+'/phone_numbers');line.searchParams.set('fields','id');line.searchParams.set('limit','100');
 const configuration=new URL(root+'/payment_configuration');configuration.searchParams.set('configuration_name',WHATSAPP_NATIVE_PAYMENT_CONFIG);
 const get=async(url:URL)=>smallJson(await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(7000)}));
 await authorize();
 let member=false;
 try{member=configuredLineIsMember(await get(line),phoneId);}catch{return proof('unavailable');}
 if(!member)return proof('line_unverified');
 await authorize(); // Retain fresh role before each external read.
 try{return parseNativePaymentConfiguration(await get(configuration));}catch{return proof('unavailable',true);}
}

export type NativeTemplateState='approved'|'not_approved'|'unverified'|'unavailable'|'not_checked';
const english=new Set(['en','en_US','en_GB']);
/** Official template Graph reference documents sub_category=ORDER_DETAILS and
 * button type PAYMENT_REQUEST. Enforce both, not a UI label or a template name
 * alone. This does not prove the dynamic template-send wire protocol. */
export function parseNativePaymentTemplate(value:unknown):NativeTemplateState{
 const rows=completeData(value);
 if(!rows||!rows.every(row=>object(row)&&row.name===WHATSAPP_NATIVE_PAYMENT_TEMPLATE&&typeof row.language==='string'))return 'unverified';
 const matches=rows.filter(row=>object(row)&&english.has(String(row.language)));
 if(matches.length!==1||!object(matches[0]))return 'unverified';
 const row=matches[0];
 if(row.category!=='UTILITY'||row.sub_category!=='ORDER_DETAILS'||!Array.isArray(row.components))return 'unverified';
 const parts=row.components;
 if(!parts.every(c=>object(c)&&['BODY','BUTTONS','FOOTER'].includes(String(c.type))))return 'unverified';
 const body=parts.filter(c=>c.type==='BODY'),buttons=parts.filter(c=>c.type==='BUTTONS'),footer=parts.filter(c=>c.type==='FOOTER');
 const staticText=(v:unknown)=>typeof v==='string'&&v.trim().length>0&&v.length<=1024&&!v.includes('{{')&&!v.includes('}}');
 if(body.length!==1||buttons.length!==1||footer.length>1||!staticText(body[0].text)||(footer.length===1&&!staticText(footer[0].text))||
 !Array.isArray(buttons[0].buttons)||buttons[0].buttons.length!==1)return 'unverified';
 const button=buttons[0].buttons[0];
 if(!object(button)||button.type!=='PAYMENT_REQUEST'||button.text!=='Review and Pay'||'url' in button||'phone_number' in button)return 'unverified';
 if(row.status==='APPROVED')return 'approved';
 return ['PENDING','REJECTED','PAUSED','DISABLED','IN_APPEAL','PENDING_DELETION'].includes(String(row.status))?'not_approved':'unverified';
}
/** Fixed named catalog metadata only. No sending, raw content or template IDs. */
export async function readNativePaymentTemplate(accountId:string,token:string,authorize:()=>Promise<void>,fetcher:typeof fetch=fetch):Promise<NativeTemplateState>{
 if(!numeric(accountId)||!token)return 'not_checked';
 const url=new URL('https://graph.facebook.com/v27.0/'+accountId+'/message_templates');
 url.searchParams.set('name',WHATSAPP_NATIVE_PAYMENT_TEMPLATE);url.searchParams.set('fields','name,status,category,sub_category,language,components');url.searchParams.set('limit','100');
 await authorize();
 try{return parseNativePaymentTemplate(await smallJson(await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(7000)})));}catch{return 'unavailable';}
}

type CatalogMapping={kind:'catalog';catalogId:string;retailerId:string;verified:true};
type OriginMapping={kind:'origin';countryOfOrigin:string;importerName:string;importerAddress:string;verified:true};
type NativeDraft={referenceId:string;recipient:{name:string;addressLine1:string;addressLine2?:string;city:string;state:string;pincode:string};product:{name:string;quantity:1;grossPaise:number;gstRate:number;mapping:CatalogMapping|OriginMapping};expectedTotalPaise:number;shippingPaise:0;expiresAtSeconds:number;nowSeconds:number};
const clean=(v:unknown,min:number,max:number):v is string=>typeof v==='string'&&v===v.trim()&&v.length>=min&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const deliveryStates=new Set(['jammu and kashmir','himachal pradesh','punjab','chandigarh','uttarakhand','haryana','delhi','rajasthan','uttar pradesh','bihar','sikkim','arunachal pradesh','nagaland','manipur','mizoram','tripura','meghalaya','assam','west bengal','jharkhand','odisha','chhattisgarh','madhya pradesh','gujarat','dadra and nagar haveli and daman and diu','maharashtra','andhra pradesh','karnataka','goa','lakshadweep','kerala','tamil nadu','puducherry','andaman and nicobar islands','telangana','ladakh']);
const money=(value:number)=>({value,offset:100 as const});
function fail():never{throw Error('Native order details require a verified single-item quote, shipping recipient and product mapping.');}

/** Pure request preparation for ONE prepaid physical bottle, free shipping,
 * no discounts, and tax-inclusive authoritative quote. verified:true is a
 * placeholder for a FUTURE trusted server mapping proof, not client consent
 * or product evidence. This helper is not imported by any sender or callable. */
export function buildNativeOrderDetails(d:NativeDraft){
 if(!object(d)||!exactKeys(d,'expectedTotalPaise,expiresAtSeconds,nowSeconds,product,recipient,referenceId,shippingPaise')||
   (typeof d.referenceId!=='string'||!/^ww_[a-f0-9]{32}$/.test(d.referenceId))||d.shippingPaise!==0||!Number.isSafeInteger(d.nowSeconds)||!Number.isSafeInteger(d.expiresAtSeconds)||d.nowSeconds<=0||
   d.expiresAtSeconds-d.nowSeconds<300||d.expiresAtSeconds-d.nowSeconds>3600)fail();
 const r=d.recipient,p=d.product;
 if(!object(r)||!['addressLine1,city,name,pincode,state','addressLine1,addressLine2,city,name,pincode,state'].includes(Object.keys(r).sort().join(','))||
   !clean(r.name,2,100)||!clean(r.addressLine1,8,100)||(r.addressLine2!==undefined&&!clean(r.addressLine2,1,100))||
   !clean(r.city,2,70)||!clean(r.state,2,70)||!deliveryStates.has(r.state.toLowerCase().replace(/\s+/g,' '))||typeof r.pincode!=='string'||!/^[1-9]\d{5}$/.test(r.pincode))fail();
 if(!object(p)||!exactKeys(p,'grossPaise,gstRate,mapping,name,quantity')||!clean(p.name,1,60)||p.quantity!==1||
   !Number.isSafeInteger(p.grossPaise)||p.grossPaise<=49900||p.grossPaise>50000000||d.expectedTotalPaise!==p.grossPaise||
   typeof p.gstRate!=='number'||!Number.isFinite(p.gstRate)||p.gstRate<=0||p.gstRate>100||Math.abs(p.gstRate*100-Math.round(p.gstRate*100))>1e-7)fail();
 // Match existing acceptPaidOnlineOrder inclusive arithmetic, one unit only.
 const gross=p.grossPaise/100,taxable=Math.round((gross/(1+p.gstRate/100))*100),tax=Math.round((gross-taxable/100)*100);
 if(!Number.isSafeInteger(taxable)||taxable<=0||tax<=0||taxable+tax!==d.expectedTotalPaise)fail();
 const m=p.mapping;if(!object(m)||m.verified!==true)fail();
 let catalog:Record<string,string>={},productIdentity:Record<string,string>={};
 if(m.kind==='catalog'&&exactKeys(m,'catalogId,kind,retailerId,verified')&&numeric(m.catalogId)&&clean(m.retailerId,1,100)){
  catalog={catalog_id:m.catalogId};productIdentity={retailer_id:m.retailerId};
 }else if(m.kind==='origin'&&exactKeys(m,'countryOfOrigin,importerAddress,importerName,kind,verified')&&clean(m.countryOfOrigin,2,70)&&clean(m.importerName,2,100)&&clean(m.importerAddress,8,200)){
  productIdentity={country_of_origin:m.countryOfOrigin,importer_name:m.importerName,importer_address:m.importerAddress};
 }else fail();
 return {type:'order_details',body:{text:'Review your confirmed WELLWITH order and pay.'},action:{name:'review_and_pay',parameters:{
  reference_id:d.referenceId,type:'physical-goods',payment_settings:[{type:'payment_gateway',payment_gateway:{type:'razorpay',configuration_name:WHATSAPP_NATIVE_PAYMENT_CONFIG,razorpay:{receipt:d.referenceId,notes:{wellwith_reference:d.referenceId}}}}],
  currency:'INR',total_amount:money(d.expectedTotalPaise),beneficiaries:[{name:r.name,address_line1:r.addressLine1,...(r.addressLine2?{address_line2:r.addressLine2}:{}),city:r.city,state:r.state,country:'India',postal_code:r.pincode}],
  order:{status:'pending',...catalog,items:[{...productIdentity,name:p.name,quantity:1,amount:money(taxable)}],subtotal:money(taxable),tax:money(tax),
   expiration:{timestamp:String(d.expiresAtSeconds),description:'This reviewed payment request expires.'}}
 }}};
}
