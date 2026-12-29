/** Read-only, bounded projection of Meta's approved template button shape.
 * Positional quick-reply index is not a provider callback payload ID. Never
 * expose URL targets, phone destinations, examples, tokens or arbitrary fields.
 */
export type WorkflowTemplateButton={index:number;kind:'reply'|'external_url'|'phone'|'unsupported';label:string};
type Projection={buttonMetadataState:'available'|'none'|'unavailable';workflowButtons:WorkflowTemplateButton[]};
const empty=(buttonMetadataState:Projection['buttonMetadataState']):Projection=>({buttonMetadataState,workflowButtons:[]});
export function projectWorkflowTemplateButtons(status:unknown,components:unknown):Projection{
 if(status!=='APPROVED'||!Array.isArray(components)||components.length>16||components.some(x=>!x||typeof x!=='object'||Array.isArray(x)||typeof x.type!=='string'))return empty('unavailable');
 const matches=components.filter(x=>x.type==='BUTTONS');
 if(!matches.length)return empty('none');
 if(matches.length!==1||!Array.isArray(matches[0].buttons)||!matches[0].buttons.length||matches[0].buttons.length>10)return empty('unavailable');
 const result:WorkflowTemplateButton[]=[];
 for(const [index,raw] of matches[0].buttons.entries()){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||typeof raw.type!=='string'||raw.type.length>40||typeof raw.text!=='string'||!raw.text.trim()||raw.text.length>120||/[\u0000-\u001f\u007f]/.test(raw.text))return empty('unavailable');
  const kind=raw.type==='QUICK_REPLY'?'reply':raw.type==='URL'?'external_url':raw.type==='PHONE_NUMBER'?'phone':'unsupported';
  result.push({index,kind,label:raw.text});
 }
 return {buttonMetadataState:'available',workflowButtons:result};
}
