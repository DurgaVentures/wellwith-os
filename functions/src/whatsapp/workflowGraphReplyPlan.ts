/** Deterministic branch planning only. No provider, persistence, clock,
 * customer data or action execution. The actual signed runtime must verify
 * owner/scope, accepted outbound binding and current publication separately. */
import {validateGraphDraft,type GraphDraft} from './workflowGraphModel.js';
export type GraphStaticReplyPlan={schemaVersion:1;mode:'no-send-rehearsal';graphId:string;templateId:string;language:string;replyIndex:number;replyNodeId:string;text:string;tagNodeId:string|null;tag:string|null;endNodeId:string;executionEnabled:false};
export type GraphReplyPlanReview={status:'candidate';plan:GraphStaticReplyPlan}|{status:'preview_only';reason:'invalid_graph'|'unmatched_reply'|'unsupported_branch'|'dynamic_reply'};
/** The first executor candidate accepts exactly Reply text → optional Tag → End.
 * No conditions/sample values, external templates, handoff/CRM, collection,
 * waits or payment. This is intentionally narrower than the visual simulator. */
export function reviewGraphStaticReplyBranch(draft:unknown,replyIndex:unknown,actorRole:unknown):GraphReplyPlanReview{
 const held=(reason:Extract<GraphReplyPlanReview,{status:'preview_only'}>['reason']):GraphReplyPlanReview=>({status:'preview_only',reason});
 if(!validateGraphDraft(draft,actorRole).ok)return held('invalid_graph');
 const d=draft as GraphDraft,t=d.template!;
 if(typeof replyIndex!=='number'||!Number.isSafeInteger(replyIndex)||replyIndex<0||t.buttons[replyIndex]?.kind!=='reply')return held('unmatched_reply');
 const nodes=new Map(d.nodes.map(n=>[n.id,n])),edges=new Map(d.edges.map(e=>[e.from+':'+e.port,e.to]));
 const reply=nodes.get(edges.get('source:reply:'+replyIndex)??'');
 if(reply?.kind!=='reply_text')return held('unsupported_branch');
 // Do not interpolate any customer variables or accept partially filled text.
 if(/[{}]/.test(reply.config.text))return held('dynamic_reply');
 let next=nodes.get(edges.get(reply.id+':next')??''),tagNodeId:string|null=null,tag:string|null=null;
 if(next?.kind==='add_tag'){tagNodeId=next.id;tag=next.config.tag;next=nodes.get(edges.get(next.id+':next')??'');}
 if(next?.kind!=='end')return held('unsupported_branch');
 return {status:'candidate',plan:{schemaVersion:1,mode:'no-send-rehearsal',graphId:d.id,templateId:t.id,language:t.language,replyIndex,replyNodeId:reply.id,text:reply.config.text,tagNodeId,tag,endNodeId:next.id,executionEnabled:false}};
}
