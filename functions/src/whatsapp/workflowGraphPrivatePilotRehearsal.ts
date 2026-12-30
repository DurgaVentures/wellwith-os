/** Private graph pilot protocol rehearsal only. No Firebase, provider calls,
 * public endpoint, worker, persistence or activation. All evidence arguments
 * are synthetic: a future transaction adapter MUST independently establish
 * authenticated owner identity, live catalogue, HMAC and current fences. */
import {createHash} from 'node:crypto';
import {validateGraphDraft,matchPreviewTemplateReply,type GraphDraft} from './workflowGraphModel.js';
import {reviewGraphStaticReplyBranch} from './workflowGraphReplyPlan.js';
export const GRAPH_PRIVATE_REPLY_PILOT_ENABLED=false;
type Row=Record<string,any>;
type Scope={accountId:string;phoneNumberId:string};
type Choice={index:number;payload:string};
type OwnerProof={mode:'synthetic-owner-proof';uid:string;role:'super_admin';recipient:string;ownerRevision:string;identityDigest:string;sourceAtMs:number;sourceMessageId:string;scope:Scope};
const canonical=(x:any):string=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const hash=(x:unknown)=>createHash('sha256').update(canonical(x)).digest('hex');
const sha=(x:string)=>createHash('sha256').update(x).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,39}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const same=(a:unknown,b:unknown)=>canonical(a)===canonical(b);
const exact=(x:unknown,keys:string[])=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function fail(s:string):never{throw new Error(s);}
const TTL=15*60000,FRESH=5*60000;
function ownerOkay(p:OwnerProof,now:number){
 return p?.mode==='synthetic-owner-proof'&&p.role==='super_admin'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.uid)&&/^91[6-9]\d{9}$/.test(p.recipient)&&hex(p.ownerRevision)&&hex(p.identityDigest)&&hex(p.sourceMessageId)&&positive(p.sourceAtMs)&&p.sourceAtMs<=now&&now-p.sourceAtMs<=FRESH&&id(p.scope?.accountId)&&id(p.scope?.phoneNumberId);
}
/** Only a static body plus all quick-reply buttons. No native payment,
 * dynamic parameters, media, URLs, or other component formats. */
function staticTemplate(graph:GraphDraft,row:Row){
 const t=graph.template!;
 if(String(row?.id)!==t.id||row.name!==t.name||row.language!==t.language||row.status!=='APPROVED'||!['UTILITY','MARKETING'].includes(row.category)||row.sub_category!==undefined&&row.sub_category!=='STANDARD'||!Array.isArray(row.components)||row.components.length!==2)return false;
 const [body,buttons]=row.components;
 if(!exact(body,['type','text'])||body.type!=='BODY'||typeof body.text!=='string'||!body.text.trim()||body.text.length>1024||/[{}]/.test(body.text)||!exact(buttons,['type','buttons'])||buttons.type!=='BUTTONS'||!Array.isArray(buttons.buttons)||!buttons.buttons.length||buttons.buttons.length>3||buttons.buttons.length!==t.buttons.length)return false;
 return buttons.buttons.every((b:Row,i:number)=>exact(b,['type','text'])&&b.type==='QUICK_REPLY'&&t.buttons[i]?.index===i&&t.buttons[i]?.kind==='reply'&&b.text===t.buttons[i].label);
}
type Prepared={schema:1;mode:'synthetic-private-graph';state:'reserved';graphId:string;publicationVersion:number;epoch:number;draftDigest:string;proofDigest:string;componentDigest:string;ownerDigest:string;ownerUid:string;recipient:string;scope:Scope;conversationId:string;choices:Choice[];reservedAtMs:number;expiresAtMs:number;reservationId:string};
type Accepted=Omit<Prepared,'state'>&{state:'accepted';outboundWamid:string;acceptedAtMs:number;bindingId:string};
type Claim=Omit<Accepted,'state'>&{state:'claimed';messageId:string;replyIndex:number;replyDigest:string;claimedAtMs:number};
type State=Prepared|Accepted|Claim|{state:'uncertain';reservationId:string};
export function validatePrivateGraphPublication(head:Row,version:Row,row:Row,scope:Scope,actorUid:string){
 const graph=version?.draft as GraphDraft;
 if(!validateGraphDraft(graph,'super_admin').ok||!graph.template||head?.schema!==1||head.state!=='published_configuration'||head.executionEnabled!==false||version.schema!==1||version.executionEnabled!==false||head.graphId!==graph.id||version.graphId!==graph.id||!positive(version.publicationVersion)||!positive(version.epoch)||head.publicationVersion!==version.publicationVersion||head.epoch!==version.epoch||head.draftDigest!==version.draftDigest||head.publishedDraftDigest!==version.draftDigest||hash(graph)!==version.draftDigest||hash(head.draft)!==version.draftDigest||version.publishedBy!==actorUid||!staticTemplate(graph,row))fail('publication_or_source');
 const proof=version.proof,componentDigest=hash(row.components);
 if(!proof||!same(proof.scope,scope)||!Array.isArray(proof.templates)||proof.templates.length!==1||!same(proof.templates[0],{id:graph.template.id,name:graph.template.name,language:graph.template.language,componentDigest})||proof.digest!==hash({scope:proof.scope,templates:proof.templates}))fail('catalogue_drift');
 for(const b of graph.template.buttons){const plan=reviewGraphStaticReplyBranch(graph,b.index,'super_admin');if(plan.status!=='candidate'||plan.plan.tagNodeId!==null||plan.plan.tag!==null)fail('non_static_branch');}
 return {graph,componentDigest,proofDigest:proof.digest as string};
}
/** reservation ID and unique choice payloads must be generated server-side
 * by a future adapter. No provider operation is performed here. */
export function reservePrivateGraphRehearsal(input:{head:Row;version:Row;catalogue:Row;owner:OwnerProof;now:number;nonce:string;choices:Choice[];stopped:boolean;claimedByOther:boolean;prior:State|null}):Prepared{
 const {head,version,catalogue,owner,now,nonce,choices}=input;
 if(input.prior!==null||input.stopped!==false||input.claimedByOther!==false||!positive(now)||!ownerOkay(owner,now)||!hex(nonce))fail('owner_scope_or_prior');
 const {graph,componentDigest,proofDigest}=validatePrivateGraphPublication(head,version,catalogue,owner.scope,owner.uid);
 if(!Array.isArray(choices)||choices.length!==graph.template!.buttons.length||choices.some((c,i)=>!exact(c,['index','payload'])||c.index!==i||typeof c.payload!=='string'||!/^wg1_[a-f0-9]{32}$/.test(c.payload))||new Set(choices.map(c=>c.payload)).size!==choices.length)fail('opaque_choices');
 return {schema:1,mode:'synthetic-private-graph',state:'reserved',graphId:graph.id,publicationVersion:version.publicationVersion,epoch:version.epoch,draftDigest:version.draftDigest,proofDigest,componentDigest,ownerDigest:hash(owner),ownerUid:owner.uid,recipient:owner.recipient,scope:{...owner.scope},conversationId:sha(owner.scope.phoneNumberId+':'+owner.recipient),choices:choices.map(c=>({...c})),reservedAtMs:now,expiresAtMs:now+TTL,reservationId:hash([owner.uid,graph.id,version.publicationVersion,version.epoch,nonce])};
}
/** A network/acceptance ambiguity never yields a fresh reservation or retry. */
export function acceptPrivateGraphRehearsal(reservation:Prepared,response:unknown,now:number):Accepted|{state:'uncertain';reservationId:string}{
 const r=response as Row;
 if(reservation.state!=='reserved'||!positive(now)||now<reservation.reservedAtMs||now>=reservation.expiresAtMs||!r||r.messaging_product!=='whatsapp'||!Array.isArray(r.contacts)||r.contacts.length!==1||r.contacts[0]?.wa_id!==reservation.recipient||!Array.isArray(r.messages)||r.messages.length!==1||!wamid(r.messages[0]?.id))return {state:'uncertain',reservationId:reservation.reservationId};
 const outboundWamid=r.messages[0].id as string;
 return {...reservation,state:'accepted',outboundWamid,acceptedAtMs:now,bindingId:sha(reservation.scope.phoneNumberId+':'+outboundWamid)};
}
/** Model a single atomic claim. No action execution or text transport.
 * The current owner, catalogue and publication must be independently read
 * again. A caller-supplied 'signed' flag is never a future security proof. */
export function claimPrivateGraphRehearsal(input:{state:State;head:Row;version:Row;catalogue:Row;owner:OwnerProof;now:number;event:Row;stopped:boolean;claimedByOther:boolean;currentInboundId:string;outboundStored:boolean;scopeFresh:boolean}):Claim{
 const {state:s,head,version,catalogue,owner,now,event}=input;
 if(s.state!=='accepted'||input.stopped!==false||input.claimedByOther!==false||input.outboundStored!==true||input.scopeFresh!==true||!positive(now)||now>=s.expiresAtMs||now<s.acceptedAtMs||!ownerOkay(owner,now)||s.ownerDigest!==hash(owner)||!same(s.scope,owner.scope))fail('claim_fence');
 const a=s as Accepted,{graph,componentDigest,proofDigest}=validatePrivateGraphPublication(head,version,catalogue,owner.scope,owner.uid);
 if(graph.id!==a.graphId||version.publicationVersion!==a.publicationVersion||version.epoch!==a.epoch||version.draftDigest!==a.draftDigest||componentDigest!==a.componentDigest||proofDigest!==a.proofDigest)fail('publication_changed');
 const m=event?.message,at=typeof m?.timestamp==='string'&&/^\d{10}$/.test(m.timestamp)?Number(m.timestamp)*1000:0;
 if(!wamid(m?.id)||!positive(at)||at<Math.floor(a.acceptedAtMs/1000)*1000||at>now||now-at>FRESH||input.currentInboundId!==sha(a.scope.phoneNumberId+':'+m.id))fail('signed_current_context');
 const index=matchPreviewTemplateReply(graph.template,{mode:'local-preview',templateId:graph.template!.id,language:graph.template!.language,accountId:a.scope.accountId,phoneNumberId:a.scope.phoneNumberId,waId:a.recipient,outboundWamid:a.outboundWamid,choices:a.choices},{accountId:event.accountId,phoneNumberId:event.phoneNumberId,message:{type:m.type,from:m.from,context:m.context,button:m.button}});
 if(index===null)fail('opaque_context');
 const plan=reviewGraphStaticReplyBranch(graph,index,'super_admin');
 if(plan.status!=='candidate'||plan.plan.tag!==null||plan.plan.tagNodeId!==null)return fail('non_static_branch');
 return {...a,state:'claimed',messageId:input.currentInboundId,replyIndex:index,replyDigest:hash(plan.plan),claimedAtMs:now};
}
