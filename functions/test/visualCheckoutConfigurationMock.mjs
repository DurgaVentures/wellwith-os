/** Isolated provider GET-only configuration review. No provider sends or
 * creates; blocked hosts resolve only to loopback in dedicated CI. */
import assert from 'node:assert/strict';import {appendFileSync} from 'node:fs';import {generatedAddressFormName} from '../lib/whatsapp/visualAddressFlowAsset.js';
import {defaultAddressForm,buildAddressFlowSchema} from '../lib/whatsapp/visualAddressForm.js';
if(process.env.VISUAL_CHECKOUT_CONFIG_MOCK!=='1'||process.env.GCLOUD_PROJECT!=='demo-visual-checkout-config-review'||!process.env.VISUAL_OWNER_TRACE)throw Error('Synthetic configuration review only');
const real=globalThis.fetch,flow='123456789',account='1024692244044681',schema=buildAddressFlowSchema({...defaultAddressForm(),maxQuantity:20,providerFlowId:flow}),cdn='https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid='+flow+'&hash=fixture',name=generatedAddressFormName({...defaultAddressForm(),maxQuantity:20,providerFlowId:flow});
globalThis.fetch=async(input,init)=>{
 const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);
 if(u.hostname!=='graph.facebook.com'&&u.hostname!=='lookaside.fbsbx.com'&&u.hostname!=='api.razorpay.com')return real(input,init);
 assert.equal(u.protocol,'https:');assert.equal(init?.method,'GET');appendFileSync(process.env.VISUAL_OWNER_TRACE,JSON.stringify({kind:'readOnlyForm'})+'\n');
 if(u.hostname==='lookaside.fbsbx.com'){assert.equal(u.href,cdn);assert.equal(new Headers(init?.headers).get('Authorization'),null);return Response.json(schema);}
 assert.equal(u.hostname,'graph.facebook.com');assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic-fixture');
 if(u.pathname==='/v27.0/'+account+'/flows')return Response.json({data:[{id:flow,name,status:'PUBLISHED'}]});
 if(u.pathname==='/v27.0/'+flow+'/assets')return Response.json({data:[{asset_type:'FLOW_JSON',download_url:cdn}]});
 if(u.pathname==='/v27.0/'+flow)return Response.json({id:flow,name,status:'PUBLISHED',json_version:'7.3',whatsapp_business_account:{id:account},validation_errors:[],health_status:{can_send_message:'AVAILABLE'}});
 throw Error('Unexpected blocked provider path '+u.pathname);
};
