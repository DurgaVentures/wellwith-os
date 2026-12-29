/** Shared, intentionally disconnected WhatsApp workflow design model.
 * No Firebase, provider, network, payment, CRM, persistence or code execution.
 * Only explicit, bounded synthetic previews; never evidence of live readiness. */
export const GRAPH_FIELDS=['name','address','city','state','pincode','product','quantity'] as const;
export const GRAPH_TEAMS=['sales','support','dispatch','telecaller','manager'] as const;
export type GraphField=typeof GRAPH_FIELDS[number];
type Team=typeof GRAPH_TEAMS[number];
type ConditionField='windowOpen'|'consent'|'existingLead';
export type GraphTemplate={id:string;name:string;language:string;buttons:Array<{index:number;kind:'reply'|'external_url'|'phone'|'unsupported';label:string}>};
export type GraphNode=
 |{id:string;kind:'condition';config:{field:ConditionField}}
 |{id:string;kind:'reply_text';config:{text:string}}
 |{id:string;kind:'send_template';config:{templateId:string;templateName:string;language:string;bodyVariableCount:number;parameters:Array<{slot:number;variable:GraphField}>}}
 |{id:string;kind:'add_tag';config:{tag:string}}
 |{id:string;kind:'assign_team'|'handoff';config:{team:Team}}
 |{id:string;kind:'create_crm_lead'|'review_order'|'end';config:Record<string,never>}
 |{id:string;kind:'collect';config:{field:GraphField}}
 |{id:string;kind:'wait';config:{minutes:number}}
 |{id:string;kind:'simulate_payment';config:{method:'razorpay_link'}};
export type GraphNodeKind=GraphNode['kind'];
export type GraphEdge={id:string;from:string;port:string;to:string};
export type GraphDraft={schemaVersion:1;mode:'local-preview';id:string;name:string;template:GraphTemplate|null;nodes:GraphNode[];edges:GraphEdge[]};
export type GraphSample={replyIndex:number;templateId:string;language:string;windowOpen:boolean|null;consent:boolean|null;existingLead:boolean|null;variables:Partial<Record<GraphField,string|number>>;resumeWait:boolean;stop:boolean;orderConfirmed:boolean|null;quote:null|{source:'synthetic-reviewed';currency:'INR';sku:string;quantity:number;unitPricePaise:number;floorPaise:number;shippingPaise:number;totalPaise:number}};
export type GraphIssue={code:string;nodeId?:string;port?:string};
type GraphTrace={nodeId:string;kind:GraphNodeKind|'source'|'stop';detail:string};
export type GraphSimulation={ok:boolean;status:'completed'|'held'|'stopped'|'waiting'|'invalid';trace:GraphTrace[];issues:GraphIssue[]};
const MAX_NODES=32,MAX_EDGES=80,MAX_ISSUES=100;
const plain=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const exact=(x:Record<string,unknown>,keys:readonly string[])=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
const providerId=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{0,39}$/.test(x);
const templateName=(x:unknown):x is string=>typeof x==='string'&&/^[a-z0-9_]{1,128}$/.test(x);
const language=(x:unknown):x is string=>typeof x==='string'&&/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(x);
const text=(x:unknown,max:number):x is string=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(x);
const int=(x:unknown,min:number,max:number):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const field=(x:unknown):x is GraphField=>GRAPH_FIELDS.includes(x as GraphField);
const team=(x:unknown):x is Team=>GRAPH_TEAMS.includes(x as Team);
const role=(r:unknown)=>r==='owner'||r==='super_admin';
function placeholders(s:string){const matches=[...s.matchAll(/\{\{([a-z]+)\}\}/g)].map(x=>x[1]);return matches.every(field)&&!/[{}]/.test(s.replace(/\{\{[a-z]+\}\}/g,''))?matches as GraphField[]:null;}
function validTemplate(x:unknown):x is GraphTemplate{
 if(!plain(x)||!exact(x,['id','name','language','buttons'])||!providerId(x.id)||!templateName(x.name)||!language(x.language)||!Array.isArray(x.buttons)||x.buttons.length>10)return false;
 return x.buttons.every((b,i)=>plain(b)&&exact(b,['index','kind','label'])&&b.index===i&&typeof b.kind==='string'&&['reply','external_url','phone','unsupported'].includes(b.kind)&&text(b.label,120));
}
/** Rehearses the exact provider callback shape against a synthetic, accepted
 * outbound binding. Labels and external URL/phone buttons never route. This
 * does not verify HMAC or live message provenance; a future authenticated
 * server adapter must establish that separately before using any event. */
export function matchPreviewTemplateReply(template:unknown,binding:unknown,event:unknown):number|null{
 if(!validTemplate(template)||!plain(binding)||!exact(binding,['mode','templateId','language','accountId','phoneNumberId','waId','outboundWamid','choices'])||binding.mode!=='local-preview'||binding.templateId!==template.id||binding.language!==template.language||!providerId(binding.accountId)||!providerId(binding.phoneNumberId)||typeof binding.waId!=='string'||!/^91[6-9]\d{9}$/.test(binding.waId)||typeof binding.outboundWamid!=='string'||!/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(binding.outboundWamid)||!Array.isArray(binding.choices)||binding.choices.length>10)return null;
 const payloads=new Set<string>(),indexes=new Set<number>();
 for(const c of binding.choices){if(!plain(c)||!exact(c,['index','payload'])||!int(c.index,0,9)||template.buttons[c.index]?.kind!=='reply'||typeof c.payload!=='string'||!/^wg1_[A-Za-z0-9_-]{16,64}$/.test(c.payload)||payloads.has(c.payload)||indexes.has(c.index))return null;payloads.add(c.payload);indexes.add(c.index);}
 if(indexes.size!==template.buttons.filter(b=>b.kind==='reply').length||!plain(event)||!exact(event,['accountId','phoneNumberId','message'])||event.accountId!==binding.accountId||event.phoneNumberId!==binding.phoneNumberId||!plain(event.message))return null;
 const m=event.message;if(m.type!=='button'||m.from!==binding.waId||!plain(m.context)||m.context.id!==binding.outboundWamid||!plain(m.button)||typeof m.button.payload!=='string')return null;
 const match=binding.choices.find(c=>c.payload===(m.button as Record<string,unknown>).payload);return match?.index??null;
}
function validNode(x:unknown):x is GraphNode{
 if(!plain(x)||!exact(x,['id','kind','config'])||!id(x.id)||x.id==='source'||!plain(x.config))return false;
 const c=x.config;
 switch(x.kind){
  case 'condition':return exact(c,['field'])&&typeof c.field==='string'&&['windowOpen','consent','existingLead'].includes(c.field);
  case 'reply_text':return exact(c,['text'])&&text(c.text,1024)&&placeholders(c.text)!==null;
  case 'send_template':return exact(c,['templateId','templateName','language','bodyVariableCount','parameters'])&&providerId(c.templateId)&&templateName(c.templateName)&&language(c.language)&&int(c.bodyVariableCount,0,10)&&Array.isArray(c.parameters)&&c.parameters.length===c.bodyVariableCount&&c.parameters.every((p,i)=>plain(p)&&exact(p,['slot','variable'])&&p.slot===i+1&&field(p.variable));
  case 'add_tag':return exact(c,['tag'])&&typeof c.tag==='string'&&/^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/.test(c.tag)&&c.tag===c.tag.trim();
  case 'assign_team':case 'handoff':return exact(c,['team'])&&team(c.team);
  case 'create_crm_lead':case 'review_order':case 'end':return exact(c,[]);
  case 'collect':return exact(c,['field'])&&field(c.field);
  case 'wait':return exact(c,['minutes'])&&int(c.minutes,1,1440);
  case 'simulate_payment':return exact(c,['method'])&&c.method==='razorpay_link';
  default:return false;
 }
}
export function graphNodePorts(n:GraphNode):string[]{return n.kind==='condition'?['true','false','else']:n.kind==='handoff'||n.kind==='end'?[]:['next'];}
function validEdge(e:unknown):e is GraphEdge{return plain(e)&&exact(e,['id','from','port','to'])&&id(e.id)&&e.id!=='source'&&id(e.from)&&id(e.to)&&e.to!=='source'&&typeof e.port==='string'&&e.port.length<=16;}
/** actorRole must come from an independently verified active profile in any future server adapter; this pure preview does not authenticate callers. */
export function validateGraphDraft(draft:unknown,actorRole:unknown):{ok:boolean;issues:GraphIssue[]}{
 const issues:GraphIssue[]=[],push=(code:string,nodeId?:string,port?:string)=>{if(issues.length<MAX_ISSUES)issues.push({code,...(nodeId?{nodeId}:{}),...(port?{port}:{})});};
 if(!role(actorRole)){push('role_denied');return {ok:false,issues};}
 if(!plain(draft)||!exact(draft,['schemaVersion','mode','id','name','template','nodes','edges'])||draft.schemaVersion!==1||draft.mode!=='local-preview'||!id(draft.id)||!text(draft.name,80)||!Array.isArray(draft.nodes)||!Array.isArray(draft.edges)||draft.nodes.length>MAX_NODES||draft.edges.length>MAX_EDGES){push('invalid_graph');return {ok:false,issues};}
 if(!validTemplate(draft.template)){push('template_metadata_required','source');return {ok:false,issues};}
 const replies=draft.template.buttons.filter(b=>b.kind==='reply'),sourcePorts=replies.map(b=>'reply:'+b.index);
 if(!sourcePorts.length)push('template_reply_required','source');
 const nodes=new Map<string,GraphNode>(),edgeIds=new Set<string>(),routes=new Map<string,Map<string,string>>();
 for(const candidate of draft.nodes){if(!validNode(candidate)){push('invalid_node',plain(candidate)&&id(candidate.id)?candidate.id:undefined);continue;}if(nodes.has(candidate.id)){push('duplicate_node',candidate.id);continue;}nodes.set(candidate.id,candidate);}
 for(const candidate of draft.edges){if(!validEdge(candidate)){push('invalid_edge');continue;}const e=candidate;
  if(edgeIds.has(e.id)){push('duplicate_edge');continue;}edgeIds.add(e.id);
  if(e.from!=='source'&&!nodes.has(e.from)||!nodes.has(e.to)){push('unknown_endpoint',e.from);continue;}
  const ports=e.from==='source'?sourcePorts:graphNodePorts(nodes.get(e.from)!);
  if(!ports.includes(e.port)){push('unknown_port',e.from,e.port);continue;}const m=routes.get(e.from)??new Map<string,string>();if(m.has(e.port)){push('duplicate_port',e.from,e.port);continue;}m.set(e.port,e.to);routes.set(e.from,m);
 }
 for(const [n,ports] of [['source',sourcePorts] as const,...[...nodes].map(([k,v])=>[k,graphNodePorts(v)] as const)])for(const p of ports)if(!routes.get(n)?.has(p))push('missing_port',n,p);
 const visited=new Set<string>(),active=new Set<string>();
 function visit(n:string){if(active.has(n)){push('cycle',n);return;}if(visited.has(n))return;visited.add(n);active.add(n);for(const target of routes.get(n)?.values()??[])visit(target);active.delete(n);}
 visit('source');for(const n of nodes.keys())if(!visited.has(n))push('orphan_node',n);
 // An orphan can contain a cycle; report both without unbounded recursion.
 for(const n of nodes.keys())if(!visited.has(n))visit(n);
 if(!issues.length){
  // Static dominance: every route to a payment preview must pass an explicit
  // order review. Checking a finite (node, reviewed) pair cannot loop.
  const seen=new Set<string>();function reviewPaths(n:string,reviewed:boolean){const k=n+':'+reviewed;if(seen.has(k))return;seen.add(k);const node=nodes.get(n);if(node?.kind==='simulate_payment'&&!reviewed)push('payment_review_required',n);const next=node?.kind==='collect'?false:reviewed||node?.kind==='review_order';for(const target of routes.get(n)?.values()??[])reviewPaths(target,next);}
  reviewPaths('source',false);
 }
 return {ok:issues.length===0,issues};
}
const tri=(x:unknown)=>x===null||typeof x==='boolean';
function validSample(x:unknown):x is GraphSample{
 if(!plain(x)||!exact(x,['replyIndex','templateId','language','windowOpen','consent','existingLead','variables','resumeWait','stop','orderConfirmed','quote'])||!int(x.replyIndex,0,9)||!providerId(x.templateId)||!language(x.language)||!tri(x.windowOpen)||!tri(x.consent)||!tri(x.existingLead)||!tri(x.orderConfirmed)||typeof x.resumeWait!=='boolean'||typeof x.stop!=='boolean'||!plain(x.variables))return false;
 if(Object.keys(x.variables).some(k=>!field(k)||!(text((x.variables as Record<string,unknown>)[k],240)||k==='quantity'&&int((x.variables as Record<string,unknown>)[k],1,10))))return false;
 const q=x.quote;if(q===null)return true;
 return plain(q)&&exact(q,['source','currency','sku','quantity','unitPricePaise','floorPaise','shippingPaise','totalPaise'])&&q.source==='synthetic-reviewed'&&q.currency==='INR'&&typeof q.sku==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(q.sku)&&int(q.quantity,1,10)&&int(q.unitPricePaise,1,100000000)&&int(q.floorPaise,1,100000000)&&int(q.shippingPaise,0,100000000)&&int(q.totalPaise,1,1000000000);
}
function sampleValue(s:GraphSample,f:GraphField):string|null{const v=s.variables[f];if(f==='quantity'){const n=typeof v==='string'&&/^(?:[1-9]|10)$/.test(v)?Number(v):v;return int(n,1,10)?String(n):null;}if(!text(v,f==='address'?200:f==='product'?64:100)||v!==v.trim())return null;if(f==='pincode'&&!/^[1-9]\d{5}$/.test(v))return null;if(f==='product'&&!/^[a-zA-Z0-9_-]{1,64}$/.test(v))return null;return v;}
function reviewedQuote(s:GraphSample){
 const q=s.quote;if(!q||s.orderConfirmed!==true||s.windowOpen!==true||!GRAPH_FIELDS.every(f=>!!sampleValue(s,f))||q.sku!==sampleValue(s,'product')||q.quantity!==Number(sampleValue(s,'quantity'))||q.unitPricePaise<q.floorPaise||q.unitPricePaise*q.quantity+q.shippingPaise!==q.totalPaise)return null;
 return q;
}
export function simulateGraphDraft(draft:unknown,sample:unknown,actorRole:unknown):GraphSimulation{
 const validated=validateGraphDraft(draft,actorRole),trace:GraphTrace[]=[];
 if(!validated.ok)return {ok:false,status:'invalid',trace,issues:validated.issues};
 if(!validSample(sample))return {ok:false,status:'invalid',trace,issues:[{code:'invalid_sample'}]};
 const d=draft as GraphDraft,s=sample,finish=(status:GraphSimulation['status'],ok=true,code?:string,nodeId?:string):GraphSimulation=>({ok,status,trace,issues:code?[{code,...(nodeId?{nodeId}:{})}]:[]});
 if(s.stop){trace.push({nodeId:'source',kind:'stop',detail:'STOP: no messages, assignment, CRM or payment actions.'});return finish('stopped');}
 const t=d.template!;if(s.templateId!==t.id||s.language!==t.language||t.buttons[s.replyIndex]?.kind!=='reply')return finish('held',false,'unmatched_template_reply','source');
 const routes=new Map(d.edges.map(e=>[e.from+':'+e.port,e.to])),nodes=new Map(d.nodes.map(n=>[n.id,n]));let cursor=routes.get('source:reply:'+s.replyIndex),reviewed=false;
 trace.push({nodeId:'source',kind:'source',detail:'Synthetic template quick reply index '+s.replyIndex+' (not a real inbound event).'});
 for(let i=0;cursor&&i<MAX_NODES;i++){
  const n=nodes.get(cursor)!;let port='next',detail='';
  switch(n.kind){
   case 'condition':{const value=s[n.config.field];port=value===null?'else':value?'true':'false';detail='Condition: '+n.config.field+' → '+port;break;}
   case 'reply_text':{if(s.windowOpen!==true)return finish('held',false,'service_window_required',n.id);const fields=placeholders(n.config.text)!;if(fields.some(f=>sampleValue(s,f)===null))return finish('waiting',true,'sample_value_required',n.id);detail='Reply preview: '+n.config.text.replace(/\{\{([a-z]+)\}\}/g,(_,f)=>sampleValue(s,f as GraphField)!);if(detail.length>1040)return finish('held',false,'reply_length_review',n.id);break;}
   case 'send_template':if(s.consent!==true)return finish('held',false,'template_consent_required',n.id);if(n.config.parameters.some(p=>sampleValue(s,p.variable)===null))return finish('waiting',true,'sample_value_required',n.id);detail='Template preview: '+n.config.templateName+' ('+n.config.language+'); actual approval, category, media and parameters not verified.';break;
   case 'add_tag':detail='Tag preview: '+n.config.tag;break;
   case 'assign_team':detail='Assignment preview: '+n.config.team;break;
   case 'create_crm_lead':if(s.existingLead===null)return finish('held',false,'identity_review_required',n.id);detail=s.existingLead?'Existing CRM lead: reuse preview, no new lead.':'New CRM lead preview only; live identity not verified.';break;
   case 'collect':reviewed=false;if(s.windowOpen!==true)return finish('held',false,'service_window_required',n.id);if(sampleValue(s,n.config.field)===null)return finish('waiting',true,'sample_value_required',n.id);detail='Synthetic '+n.config.field+' captured for preview only.';break;
   case 'wait':detail='Wait preview: '+n.config.minutes+' minutes; no scheduled task.';if(!s.resumeWait){trace.push({nodeId:n.id,kind:n.kind,detail});return finish('waiting');}break;
   case 'review_order':if(!reviewedQuote(s))return finish('held',false,'synthetic_order_review_required',n.id);reviewed=true;detail='Synthetic order reviewed: address complete, quote bound and confirmed; no order created.';break;
   case 'simulate_payment':if(!reviewed||!reviewedQuote(s))return finish('held',false,'payment_review_required',n.id);detail='Payment preview: INR '+(s.quote!.totalPaise/100).toFixed(2)+'; no Razorpay link, charge, receipt or order.';break;
   case 'handoff':trace.push({nodeId:n.id,kind:n.kind,detail:'Handoff preview: '+n.config.team+'; no assignment or message.'});return finish('completed');
   case 'end':trace.push({nodeId:n.id,kind:n.kind,detail:'End of synthetic path.'});return finish('completed');
  }
  trace.push({nodeId:n.id,kind:n.kind,detail});cursor=routes.get(n.id+':'+port);
 }
 return finish('invalid',false,'path_limit_or_missing_edge');
}
