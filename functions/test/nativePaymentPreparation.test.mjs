import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildNativeOrderDetails,requiresNativePaymentSender,parseNativePaymentConfiguration,parseNativePaymentTemplate,readNativePaymentTemplate,configuredLineIsMember,readNativePaymentConfiguration,NATIVE_WHATSAPP_PAYMENT_COLLECTION_ENABLED} from '../lib/whatsapp/nativePaymentPreparation.js';
const fixture=()=>({referenceId:'ww_'+'a'.repeat(32),recipient:{name:'Synthetic Recipient',addressLine1:'12 Synthetic Address',city:'Mangaluru',state:'Karnataka',pincode:'575001'},product:{name:'Synthetic Product 300 ml',quantity:1,grossPaise:75000,gstRate:5,mapping:{kind:'catalog',catalogId:'123456',retailerId:'fixture-one',verified:true}},expectedTotalPaise:75000,shippingPaise:0,nowSeconds:1798500000,expiresAtSeconds:1798501800});
const config=(overrides={})=>({data:[{configuration_name:'wellwith_razorpay',provider_name:'Razorpay',status:'Active',provider_mid:'private-fixture',...overrides}]});
const line=(id='999000111')=>({data:[{id}]});
const reply=(d,status=200)=>new Response(JSON.stringify(d),{status});
test('one-bottle exact native card: GST split, no link or second order, private recipient only in required beneficiary',()=>{
 assert.equal(NATIVE_WHATSAPP_PAYMENT_COLLECTION_ENABLED,false);
 const payload=buildNativeOrderDetails(fixture()),a=payload.action,p=a.parameters;
 assert.equal(payload.type,'order_details');assert.equal(a.name,'review_and_pay');assert.equal(p.type,'physical-goods');
 assert.deepEqual(p.payment_settings,[{type:'payment_gateway',payment_gateway:{type:'razorpay',configuration_name:'wellwith_razorpay',razorpay:{receipt:fixture().referenceId,notes:{wellwith_reference:fixture().referenceId}}}}]);
 assert.deepEqual(p.total_amount,{value:75000,offset:100});assert.deepEqual(p.order.items,[{retailer_id:'fixture-one',name:'Synthetic Product 300 ml',quantity:1,amount:{value:71429,offset:100}}]);
 assert.equal(p.order.subtotal.value+p.order.tax.value,p.total_amount.value);assert.equal(p.order.tax.value,3571);assert.equal(p.order.catalog_id,'123456');
 assert.deepEqual(p.beneficiaries,[{name:'Synthetic Recipient',address_line1:'12 Synthetic Address',city:'Mangaluru',state:'Karnataka',country:'India',postal_code:'575001'}]);
 assert.equal(p.order.status,'pending');assert.equal(p.order.expiration.timestamp,String(fixture().expiresAtSeconds));assert.doesNotMatch(JSON.stringify(payload),/https?:\/\/|payment_link|rzp_/);
});
test('verified origin alternative only; catalog and origin never mixed',()=>{
 const f=fixture();f.product.mapping={kind:'origin',countryOfOrigin:'Fixture Country',importerName:'Fixture Verified Business',importerAddress:'Fixture Verified Address',verified:true};
 const p=buildNativeOrderDetails(f).action.parameters;
 assert.equal(p.order.catalog_id,undefined);assert.equal(p.order.items[0].retailer_id,undefined);
 assert.equal(p.order.items[0].country_of_origin,'Fixture Country');assert.equal(p.order.items[0].importer_name,'Fixture Verified Business');assert.equal(p.order.items[0].importer_address,'Fixture Verified Address');
});
test('unverified mapping, malformed recipient, price, quantity, tax, expiry and identity denied',()=>{
 const mutations=[
  f=>{f.referenceId+='x'},f=>{f.referenceId=[f.referenceId]},f=>{f.product.mapping.verified=false},f=>{delete f.product.mapping.retailerId},f=>{f.product.mapping.catalogId='unverified'},
  f=>{f.product.mapping={kind:'origin',countryOfOrigin:'India',importerName:'',importerAddress:'',verified:true}},f=>{f.product.mapping.countryOfOrigin='India'},
  f=>{f.recipient.addressLine1='a'.repeat(101)},f=>{f.recipient.addressLine2='a'.repeat(101)},f=>{f.recipient.state='Unknown'},f=>{f.recipient.pincode='000001'},f=>{f.recipient.name=''},f=>{f.recipient.addressLine1='bad\naddress'},
  f=>{f.product.quantity=2},f=>{f.product.grossPaise=49900;f.expectedTotalPaise=49900},f=>{f.expectedTotalPaise=74999},f=>{f.shippingPaise=30},f=>{f.product.gstRate=0},f=>{f.product.gstRate=5.001},f=>{f.product.gstRate=NaN},f=>{f.expiresAtSeconds=f.nowSeconds+299},f=>{f.expiresAtSeconds=f.nowSeconds+3601},f=>{f.product.name='a'.repeat(61)},f=>{f.paymentConfiguration='arbitrary'}];
 for(const m of mutations){const f=fixture();m(f);assert.throws(()=>buildNativeOrderDetails(f),/verified single-item quote/);}
});
test('only explicit native configuration evidence; no guessing status or provider',()=>{
 assert.deepEqual(parseNativePaymentConfiguration(config()),{configurationName:'wellwith_razorpay',lineVerified:true,state:'active'});
 assert.equal(parseNativePaymentConfiguration(config({status:'NEEDS_TESTING'})).state,'not_active');
 for(const value of [{data:[]},{data:[{}]},config({status:'unknown'}),config({status:null}),config({provider_name:'Other'}),config({configuration_name:'wrong'}),{...config(),paging:{next:'https://foreign.example'}},{data:[...config().data,...config().data]}])assert.equal(parseNativePaymentConfiguration(value).state,'unverified');
 assert.ok(configuredLineIsMember(line(),'999000111'));assert.equal(configuredLineIsMember(line(),'111'),false);assert.equal(configuredLineIsMember({data:[...line().data,...line().data]},'999000111'),false);
});
test('fixed GETs, fresh authorization before each, no followup on foreign/partial line, no secret output',async()=>{
 let calls=[],auth=0;
 const fetcher=async(url,init)=>{calls.push([String(url),init.method]);assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer private-fixture');return reply(calls.length===1?line():config());};
 const result=await readNativePaymentConfiguration('12345','999000111','private-fixture',async()=>{auth++},fetcher);
 assert.deepEqual(calls,[['https://graph.facebook.com/v27.0/12345/phone_numbers?fields=id&limit=100','GET'],['https://graph.facebook.com/v27.0/12345/payment_configuration?configuration_name=wellwith_razorpay','GET']]);
 assert.equal(auth,2);assert.equal(result.state,'active');assert.doesNotMatch(JSON.stringify(result),/private-fixture|999000111|12345/);
 for(const bad of [line('123'),{...line(),paging:{next:'https://foreign.example'}},{error:{message:'private-fixture'}}]){let n=0;const out=await readNativePaymentConfiguration('12345','999000111','private-fixture',async()=>{},async()=>{n++;return reply(bad)});assert.equal(out.state,'line_unverified');assert.equal(n,1);}
 let n=0;assert.equal((await readNativePaymentConfiguration('123/evil','999000111','s',async()=>{},async()=>{n++})).state,'configuration_required');assert.equal(n,0);
 await assert.rejects(readNativePaymentConfiguration('12345','999000111','s',async()=>{if(++n>1)throw Error('role revoked')},async()=>reply(line())),/role revoked/);
});
test('provider errors, huge responses and malformed JSON never leak data',async()=>{
 for(const bad of [()=>reply({error:{message:'secret-fixture'}},403),()=>new Response('secret-fixture'),()=>new Response('x'.repeat(65537))]){
  const result=await readNativePaymentConfiguration('12345','999000111','secret-fixture',async()=>{},async()=>bad());assert.equal(result.state,'unavailable');assert.doesNotMatch(JSON.stringify(result),/secret-fixture/);
 }
});
test('generic templates blocked only for reserved payment name and native payment button',()=>{
 assert.equal(requiresNativePaymentSender('wellwith_order_payment_v1',null),true);
 for(const type of ['PAYMENT_REQUEST','ORDER_DETAILS','payment_request'])assert.equal(requiresNativePaymentSender('other',[{type:'BUTTONS',buttons:[{type,text:'Review and Pay'}]}]),true);
 for(const type of ['QUICK_REPLY','URL','PHONE_NUMBER','FLOW'])assert.equal(requiresNativePaymentSender('other',[{type:'BUTTONS',buttons:[{type,text:'Review and Pay'}]}]),false);
 assert.equal(requiresNativePaymentSender('wellwith_order_received_v1',[{type:'BODY',text:'Paid'}]),false);
});

const paymentTemplate=(overrides={})=>({data:[{name:'wellwith_order_payment_v1',language:'en',category:'UTILITY',sub_category:'ORDER_DETAILS',status:'APPROVED',components:[{type:'BODY',text:'Fixture review order.'},{type:'BUTTONS',buttons:[{type:'PAYMENT_REQUEST',text:'Review and Pay'}]}],id:'private-fixture',...overrides}]});
test('native template metadata requires exact documented subtype and button, static body and unique English',()=>{
 assert.equal(parseNativePaymentTemplate(paymentTemplate()),'approved');
 assert.equal(parseNativePaymentTemplate(paymentTemplate({language:'en_US'})),'approved');
 assert.equal(parseNativePaymentTemplate(paymentTemplate({status:'PENDING'})),'not_approved');
 for(const value of [paymentTemplate({category:'MARKETING'}),paymentTemplate({sub_category:undefined}),paymentTemplate({sub_category:'ORDER_STATUS'}),paymentTemplate({language:'kn'}),paymentTemplate({name:'other'}),paymentTemplate({components:[{type:'BODY',text:'Your {{1}}'},{type:'BUTTONS',buttons:[{type:'PAYMENT_REQUEST',text:'Review and Pay'}]}]}),paymentTemplate({components:[{type:'BODY',text:'Static body'},{type:'BUTTONS',buttons:[{type:'URL',text:'Review and Pay',url:'https://example.invalid'}]}]}),paymentTemplate({components:[{type:'BODY',text:'Static body'},{type:'BUTTONS',buttons:[{type:'PAYMENT_REQUEST',text:'Pay Now'}]}]}),{data:[...paymentTemplate().data,...paymentTemplate({language:'en_GB'}).data]},{...paymentTemplate(),paging:{next:'https://foreign.invalid'}}])assert.equal(parseNativePaymentTemplate(value),'unverified');
});
test('fixed template catalog GET only, exact fields and fresh authorize, output is sanitized status',async()=>{
 let auth=0,calls=0;
 const result=await readNativePaymentTemplate('12345','synthetic-meta-token',async()=>{auth++},async(url,opts)=>{
  calls++;assert.equal(url.origin,'https://graph.facebook.com');assert.equal(url.pathname,'/v27.0/12345/message_templates');assert.equal(url.searchParams.get('name'),'wellwith_order_payment_v1');assert.equal(url.searchParams.get('fields'),'name,status,category,sub_category,language,components');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');return reply(paymentTemplate());
 });
 assert.equal(result,'approved');assert.equal(calls,1);assert.equal(auth,1);
 await assert.rejects(readNativePaymentTemplate('12345','token',async()=>{throw Error('role lost')},async()=>{throw Error('must not fetch')}),/role lost/);
});
test('single bottle paise split exactly matches original inclusive invoice arithmetic',()=>{
 for(const rate of [1,5,12,18,28,33.33,100])for(const paise of [50000,75000,75001,84900,99999,50000000]){
  const f=fixture();f.product.gstRate=rate;f.product.grossPaise=paise;f.expectedTotalPaise=paise;
  const p=buildNativeOrderDetails(f).action.parameters,gross=paise/100,taxable=Math.round((gross/(1+rate/100))*100)/100,tax=Math.round((gross-taxable)*100)/100;
  assert.equal(p.order.subtotal.value,Math.round(taxable*100));assert.equal(p.order.tax.value,Math.round(tax*100));
 }
});
