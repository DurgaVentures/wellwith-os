/** Provider asset attestation for existing published native delivery forms.
 * GET-only; no Flow creation/publication or message send here. The caller supplies
 * the existing authorized WhatsApp service token and a server-selected form ID.
 * Meta's published Flow JSON may change, so reattest immediately before send.
 * Signed CDN URL stays in memory only; never send the Graph bearer to CDN. */
import {createHash} from 'node:crypto';
import {boundedJson} from './whatsappServiceTransport.js';
import {ADDRESS_FLOW_SCREEN,parseAddressFormConfig,addressFormConfigDigest,buildAddressFlowSchema,type AddressFlowAsset} from './visualAddressForm.js';
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const waba='1024692244044681';
const fail=()=>new Error('Native delivery form binding unverified.');
const base='https://graph.facebook.com/v27.0/';
/** Structural canonicalization avoids false change on JSON field order. Arrays
 * preserve order. Reject prototype names, unsupported scalar types, depth/size. */
export function canonicalAddressFlowDigest(value:unknown):string|null{
 let count=0;const norm=(v:unknown,depth:number):unknown=>{if(++count>4000||depth>24)throw fail();if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return v;if(Array.isArray(v))return v.map(x=>norm(x,depth+1));if(v&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)){const keys=Object.keys(v).sort();if(keys.some(x=>['__proto__','constructor','prototype'].includes(x)))throw fail();return Object.fromEntries(keys.map(k=>[k,norm((v as Record<string,unknown>)[k],depth+1)]));}throw fail();};
 try{const json=JSON.stringify(norm(value,0));return json.length<=65536?createHash('sha256').update(json).digest('hex'):null;}catch{return null;}
}
/** Meta's actual FLOW_JSON asset endpoint may use its dedicated mmg CDN.
 * Authorization still comes only from the authorized Graph asset response;
 * never accept another host/path or forward the Graph token to either CDN. */
function safeDownloadUrl(v:unknown){
 if(typeof v!=='string'||v.length>4096)return null;try{const u=new URL(v);const lookaside=u.hostname==='lookaside.fbsbx.com'&&(u.pathname==='/whatsapp_business/attachments'||u.pathname.startsWith('/whatsapp_business/attachments/'));const mmgFlowAsset=u.hostname==='mmg.whatsapp.net'&&/^\/m1\/v\/t24\/[A-Za-z0-9_-]{1,300}\.json$/.test(u.pathname);return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&u.search.length>1&&(lookaside||mmgFlowAsset)?u.href:null;}catch{return null;}
}
const get=async(url:string,fetcher:typeof fetch,token?:string)=>boundedJson(await fetcher(url,{method:'GET',headers:{Accept:'application/json',...(token?{Authorization:'Bearer '+token}:{})},redirect:'error',signal:AbortSignal.timeout(7000)}));
/** Requires an exact provider response from the authorized WABA. Metadata +
 * only FLOW_JSON asset + unchanged canonical schema. No caller-supplied URL,
 * no token in output, no provider error content forwarded. If provider uses a
 * different CDN response shape, fail closed until independently verified. */
export async function readExactAddressFlowAsset(input:{accountId:string;flowId:string;config:unknown;access:string;expected?:AddressFlowAsset;expectedName?:string},status:'DRAFT'|'PUBLISHED',fetcher:typeof fetch=fetch):Promise<AddressFlowAsset>{
 try{
 const config=parseAddressFormConfig(input.config),schema=buildAddressFlowSchema(config),configDigest=addressFormConfigDigest(config),schemaDigest=canonicalAddressFlowDigest(schema);
 if(!config||config.providerFlowId!==input.flowId||!schema||!configDigest||!schemaDigest||input.accountId!==waba||!numeric(input.flowId)||typeof input.access!=='string'||!input.access||input.access.length>4096)throw fail();
 const wanted:AddressFlowAsset={accountId:waba,flowId:input.flowId,schemaDigest,configDigest,screen:ADDRESS_FLOW_SCREEN};
 if(input.expected&&(!hex(input.expected.schemaDigest)||Object.keys(input.expected).length!==5||input.expected.accountId!==wanted.accountId||input.expected.flowId!==wanted.flowId||input.expected.schemaDigest!==wanted.schemaDigest||input.expected.configDigest!==wanted.configDigest||input.expected.screen!==wanted.screen))throw fail();
 const meta=await get(base+input.flowId+'?fields=id,name,status,validation_errors,json_version,whatsapp_business_account,endpoint_uri,data_api_version,health_status',fetcher,input.access);
 if(meta?.id!==input.flowId||input.expectedName!==undefined&&meta.name!==input.expectedName||meta?.status!==status||meta?.json_version!=='7.3'||meta?.whatsapp_business_account?.id!==waba||!Array.isArray(meta?.validation_errors)||meta.validation_errors.length||meta.endpoint_uri!==undefined&&meta.endpoint_uri!==null&&meta.endpoint_uri!==''||meta.data_api_version!==undefined&&meta.data_api_version!==null&&meta.data_api_version!==''||status==='PUBLISHED'&&meta?.health_status?.can_send_message!=='AVAILABLE')throw fail();
 const assets=await get(base+input.flowId+'/assets',fetcher,input.access);
 if(!Array.isArray(assets?.data)||assets.data.length!==1||assets.data[0]?.asset_type!=='FLOW_JSON'||assets?.paging?.next)throw fail();
 const url=safeDownloadUrl(assets.data[0].download_url);if(!url)throw fail();const downloaded=await get(url,fetcher);
 if(canonicalAddressFlowDigest(downloaded)!==schemaDigest)throw fail();
 return wanted;
 }catch{throw fail();}
}

export function attestAddressFlowAsset(input:{accountId:string;flowId:string;config:unknown;access:string;expected?:AddressFlowAsset},fetcher:typeof fetch=fetch){return readExactAddressFlowAsset(input,'PUBLISHED',fetcher);}
/** Explicit owner picker only. A listed name/ID is not a binding; the exact form
 * is independently attested when reviewing/publishing the graph. */
export async function listPublishedAddressFlowCandidates(accountId:string,access:string,fetcher:typeof fetch=fetch){try{if(accountId!==waba||typeof access!=='string'||!access||access.length>4096)throw fail();const result=await get(base+accountId+'/flows?fields=id,name,status&limit=25',fetcher,access);if(!Array.isArray(result?.data)||result.data.length>25||result.data.some((v:any)=>!numeric(v?.id)||typeof v.name!=='string'||v.name.length<1||v.name.length>100||typeof v.status!=='string')||new Set(result.data.map((v:any)=>v.id)).size!==result.data.length)throw fail();return {forms:result.data.filter((v:any)=>v.status==='PUBLISHED').map((v:any)=>({id:v.id,name:v.name})),hasMore:typeof result.paging?.next==='string'};}catch{throw fail();}}

/** Provider draft operations called only after durable owner reservation. No retry. */
const post=async(url:string,access:string,body:FormData|undefined,fetcher:typeof fetch)=>boundedJson(await fetcher(url,{method:'POST',headers:{Accept:'application/json',Authorization:'Bearer '+access},...(body?{body}:{}),redirect:'error',signal:AbortSignal.timeout(7000)}));
export function generatedAddressFormName(config:unknown){const schema=buildAddressFlowSchema(config),digest=canonicalAddressFlowDigest(schema);return schema&&digest?'WELLWITH_Address_'+digest.slice(0,32):null;}
export async function listExactGeneratedAddressForms(accountId:string,name:string,access:string,fetcher:typeof fetch=fetch){try{if(accountId!==waba||!/^WELLWITH_Address_[a-f0-9]{32}$/.test(name)||!access||access.length>4096)throw fail();const result=await get(base+accountId+'/flows?fields=id,name,status&limit=100',fetcher,access);if(!Array.isArray(result?.data)||result.data.length>100||result.paging?.next||result.data.some((v:any)=>!numeric(v?.id)||typeof v.name!=='string'||v.name.length<1||v.name.length>100||typeof v.status!=='string'))throw fail();const rows=result.data.filter((v:any)=>v.name===name);if(rows.length>1||rows.some((x:any)=>!['DRAFT','PUBLISHED'].includes(x.status)))throw fail();return rows.map((x:any)=>({id:x.id as string,status:x.status as 'DRAFT'|'PUBLISHED'}));}catch{throw fail();}}
export async function createAddressProviderDraft(accountId:string,config:unknown,access:string,fetcher:typeof fetch=fetch){try{const schema=buildAddressFlowSchema(config),name=generatedAddressFormName(config);if(accountId!==waba||!schema||!name||!access||access.length>4096)throw fail();const body=new FormData();body.set('name',name);body.set('categories','["OTHER"]');body.set('flow_json',JSON.stringify(schema));body.set('publish','false');const result=await post(base+accountId+'/flows',access,body,fetcher);if(!numeric(result?.id)||result?.success===false)throw fail();return result.id as string;}catch{throw fail();}}
export async function publishAddressProviderDraft(accountId:string,flowId:string,access:string,fetcher:typeof fetch=fetch){try{if(accountId!==waba||!numeric(flowId)||!access||access.length>4096)throw fail();const result=await post(base+flowId+'/publish',access,undefined,fetcher);if(result?.success!==true)throw fail();return true as const;}catch{throw fail();}}
