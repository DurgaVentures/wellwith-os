'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createIndiaPostUatClient} = require('./index');
const login = (ttl=3600) => ({success:true,data:{access_token:'synthetic-token',expires_in:ttl}});
const reply = (value,status=200) => new Response(JSON.stringify(value), {status});
const creds = async () => ({username:'synthetic-user',password:'synthetic-password'});
const make = (fn,now) => createIndiaPostUatClient({credentialProvider:creds,fetchImpl:fn,now});
const office = {pincode:575002,office_id:'12345678',office_name:'Test office',office_type_code:'HPO',delivery_office_flag:true};
const tariff = {service:'SP_INLAND_DOC',weightGrams:250,sourcePincode:'575002',destinationPincode:'560001',lengthCm:30,widthCm:21,heightCm:1,pod:true};
test('office lookup validates and filters eligible offices and caches concurrent token', async () => {
  let logins=0, reads=0;
  const c=make(async (url,opts)=>{
    assert.equal(url.origin,'https://test.cept.gov.in');assert.equal(opts.redirect,'error');
    if(url.pathname.endsWith('/access/login')) {logins++; assert.equal(opts.method,'POST');assert.deepEqual(JSON.parse(opts.body),await creds());return reply(login());}
    reads++;assert.equal(opts.headers.authorization,'Bearer synthetic-token');assert.equal(url.searchParams.get('office-type'),'post');
    return reply([office,{...office,office_type_code:'BPO'},{...office,delivery_office_flag:false},{...office,pincode:560001}]);
  });
  const results=await Promise.all([c.lookupOffices('575002'),c.lookupOffices('575002')]);
  assert.equal(logins,1);assert.equal(reads,2);assert.deepEqual(results[0],[{officeId:'12345678',name:'Test office',officeType:'HPO',pincode:'575002'}]);
});
test('invalid pincode does not make network calls', async () => {
 const c=make(()=>{throw Error('unexpected');});
 await assert.rejects(c.lookupOffices('abc'),{code:'invalid_pincode'});
});
test('token expires early, unknown TTL is not cached', async()=>{
 let n=0,t=0;
 const c=make(async url=>url.pathname.endsWith('/access/login')?(n++,reply(login(120))):reply([office]),()=>t);
 await c.lookupOffices('575002');t=59000;await c.lookupOffices('575002');assert.equal(n,1);
 t=61000;await c.lookupOffices('575002');assert.equal(n,2);
 const d=make(async url=>url.pathname.endsWith('/access/login')?(n++,reply(login(0))):reply([office]));
 await d.lookupOffices('575002');await d.lookupOffices('575002');assert.equal(n,4);
});
test('read-only 401 reauth once, errors do not expose provider body',async()=>{
 let logins=0,reads=0;
 const c=make(async url=>url.pathname.endsWith('/access/login')?(logins++,reply(login())):(reads++,reply({secret:'do-not-surface'},401)));
 await assert.rejects(c.lookupOffices('575002'),e=>e.code==='provider_http_error'&&e.status===401&&!e.message.includes('secret'));
 assert.equal(logins,2);assert.equal(reads,2);
});
test('speed and business parcel tariff paths and case-sensitive options', async()=>{
 const c=make(async url=>{
  if(url.pathname.endsWith('/access/login'))return reply(login());
  const bp=url.pathname.endsWith('/business-parcel-tariff/calculate');
  assert.equal(url.searchParams.get('product-code'),bp?'BP':'SP');
  assert.equal(url.searchParams.get(bp?'ins':'INS'),'500');
  if(!bp)assert.equal(url.searchParams.get('POD'),'YES');
  return reply({success:true,product_code:bp?'BUSINESS_PARCEL':'SP_INLAND_DOC',currency:'INR',final_amount:123.45});
 });
 assert.equal((await c.previewTariff({...tariff,insuranceValue:500})).amount,123.45);
 assert.equal((await c.previewTariff({...tariff,service:'BUSINESS_PARCEL',weightGrams:550,lengthCm:14,widthCm:9,heightCm:2,pod:undefined,insuranceValue:500})).currency,'INR');
});
test('ambiguous 500g and invalid dimensions fail before network', async()=>{
 const c=make(()=>{throw Error('unexpected');});
 await assert.rejects(c.previewTariff({...tariff,weightGrams:500}),{code:'ambiguous_speed_post_subtype'});
 await assert.rejects(c.previewTariff({...tariff,heightCm:0}),{code:'invalid_dimensions'});
});
test('bulk tracking rejects bad batches and excludes unrequested rows', async()=>{
 const c=make(async(url,opts)=>{
  if(url.pathname.endsWith('/access/login'))return reply(login());
  assert.ok(url.pathname.endsWith('/tracking/bulk'));assert.equal(opts.method,'POST');
  assert.deepEqual(JSON.parse(opts.body),{bulk:['AA123456789IN']});
  return reply({success:true,data:[{booking_details:{article_number:'AA123456789IN'}},{booking_details:{article_number:'BB123456789IN'}}]});
 });
 await assert.rejects(c.trackArticles(['AA123456789IN','AA123456789IN']),{code:'invalid_tracking_batch'});
 assert.equal((await c.trackArticles(['AA123456789IN'])).length,1);
});
test('wrong tariff subtype and malformed auth fail closed', async()=>{
 const c=make(async url=>url.pathname.endsWith('/access/login')?reply(login()):reply({success:true,product_code:'SP_INLAND_PARCEL',currency:'INR',final_amount:50}));
 await assert.rejects(c.previewTariff(tariff),{code:'invalid_tariff_response'});
 const d=make(async()=>reply({success:true,data:{access_token:'bad token'}}));
 await assert.rejects(d.lookupOffices('575002'),{code:'authentication_failed'});
});
