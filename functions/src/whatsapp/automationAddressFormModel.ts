/** Browser-safe visual address authoring contract, no provider/identity access. */
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const keys=(v:unknown,k:string[]):v is Record<string,unknown>=>obj(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v:unknown,min:number,max:number):v is string=>typeof v==='string'&&v.trim()===v&&v.length>=min&&v.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v);
const literal=(v:unknown,max:number):v is string=>text(v,1,max)&&!v.includes('${')&&!v.includes('{{')&&!v.includes('}}');
export const ADDRESS_FLOW_KIND='whatsapp.address_form';
export const ADDRESS_FORM_PORT='submitted';
export const ADDRESS_FLOW_SCREEN='DELIVERY_ADDRESS';
export const ADDRESS_FORM_VERSION=1;
export const addressFormLabelKeys=['name','street','landmark','pincode','city','state','quantity'] as const;
type Label=typeof addressFormLabelKeys[number];
export type AddressFormConfig={schemaVersion:1;title:string;body:string;phoneLabel:string;submitLabel:string;flowCta:string;providerFlowId:string;labels:Record<Label,string>;maxQuantity:number};
export const defaultAddressForm=():AddressFormConfig=>({schemaVersion:1,title:'Delivery Address / ವಿಳಾಸ',body:'Enter your delivery details / ವಿತರಣೆಯ ವಿವರಗಳನ್ನು ನಮೂದಿಸಿ',phoneLabel:'WhatsApp Number / ವಾಟ್ಸಾಪ್ ಸಂಖ್ಯೆ',submitLabel:'Confirm Address / ದೃಢೀಕರಿಸಿ',flowCta:'Address / ವಿಳಾಸ',providerFlowId:'',labels:{name:'Name / ಹೆಸರು',street:'House & Street / ಮನೆ, ರಸ್ತೆ',landmark:'Landmark / ಗುರುತು',pincode:'PIN Code / ಪಿನ್ ಕೋಡ್',city:'City / ನಗರ',state:'State / ರಾಜ್ಯ',quantity:'Quantity / ಪ್ರಮಾಣ'},maxQuantity:1});
export function parseAddressFormConfig(v:unknown):AddressFormConfig|null{
 if(!keys(v,['schemaVersion','title','body','phoneLabel','submitLabel','flowCta','providerFlowId','labels','maxQuantity'])||v.schemaVersion!==1||!literal(v.title,40)||!literal(v.body,256)||!literal(v.phoneLabel,80)||!literal(v.submitLabel,35)||!literal(v.flowCta,20)||typeof v.providerFlowId!=='string'||!(v.providerFlowId===''||/^[1-9]\d{0,31}$/.test(v.providerFlowId))||!keys(v.labels,[...addressFormLabelKeys])||typeof v.maxQuantity!=='number'||!Number.isInteger(v.maxQuantity)||v.maxQuantity<1||v.maxQuantity>20)return null;
 const rawLabels=v.labels;if(addressFormLabelKeys.some(k=>!literal(rawLabels[k],35)))return null;
 const l=Object.fromEntries(addressFormLabelKeys.map(k=>[k,rawLabels[k]])) as Record<Label,string>;
 return {schemaVersion:1,title:v.title,body:v.body,phoneLabel:v.phoneLabel,submitLabel:v.submitLabel,flowCta:v.flowCta,providerFlowId:v.providerFlowId,labels:l,maxQuantity:v.maxQuantity};
}
