import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const PROJECT='wellwithosnew',DATABASE='(default)';
const ORIGINAL=[
  ['exhibitionCaptures','COLLECTION',[["createdBy","ASCENDING"],["createdAt","DESCENDING"]]],
  ['hrRecords','COLLECTION',[["recordType","ASCENDING"],["staffUid","ASCENDING"]]],
  ['hrRecords','COLLECTION',[["recordType","ASCENDING"],["employeeId","ASCENDING"],["testMode","ASCENDING"]]],
  ['hrRecords','COLLECTION',[["recordType","ASCENDING"],["status","ASCENDING"],["date","ASCENDING"]]],
  ['customerStoreCredentials','COLLECTION',[["enabled","ASCENDING"],["createdAt","DESCENDING"],["__name__","DESCENDING"]]],
  ['sales','COLLECTION',[["invoiceSequenceId","ASCENDING"],["invoiceSequenceNumber","ASCENDING"]]],
  ['customerReorderOrders','COLLECTION',[["channel","ASCENDING"],["createdAt","DESCENDING"]]]
];
export const APPROVED=[
  ['leads','COLLECTION',[["assignedToUid","ASCENDING"],["stage","ASCENDING"],["nextFollowUpAt","ASCENDING"]]],
  ['leads','COLLECTION',[["stage","ASCENDING"],["nextFollowUpAt","ASCENDING"]]],
  ['leads','COLLECTION',[["assignedToUid","ASCENDING"],["stage","ASCENDING"],["createdAt","ASCENDING"]]],
  ['leads','COLLECTION',[["stage","ASCENDING"],["createdAt","ASCENDING"]]],
  ['crmReorderFollowUps','COLLECTION',[["assignedToUid","ASCENDING"],["state","ASCENDING"],["dueAt","ASCENDING"]]],
  ['crmReorderFollowUps','COLLECTION',[["state","ASCENDING"],["dueAt","ASCENDING"]]],
  ['activities','COLLECTION_GROUP',[["type","ASCENDING"],["createdAt","ASCENDING"]]],
  ['activities','COLLECTION_GROUP',[["createdBy","ASCENDING"],["type","ASCENDING"],["createdAt","ASCENDING"]]],
  ['leads','COLLECTION',[["assignedToUid","ASCENDING"],["stage","ASCENDING"],["followUpDate","ASCENDING"]]],
  ['leads','COLLECTION',[["stage","ASCENDING"],["followUpDate","ASCENDING"]]]
];
// Exact additional authoring index; CRM writer remains restricted to APPROVED.
const AUTOMATION=['automationWorkflows','COLLECTION',[["scopeKey","ASCENDING"],["updatedAt","DESCENDING"]]];
const key=v=>JSON.stringify(v);
const fields=v=>v.map(f=>[f.fieldPath,f.order]);
const label=([group,scope,fs])=>group+' '+scope+' '+fs.map(([name,order])=>name+':'+order).join(',');
export function verifyDeclaration(data){
 if(!data||!Array.isArray(data.indexes)||!Array.isArray(data.fieldOverrides)||data.fieldOverrides.length!==0)throw Error('Unexpected Firestore index declaration');
 const actual=data.indexes.map(i=>[i.collectionGroup,i.queryScope,fields(i.fields)]);
 if(actual.length!==ORIGINAL.length+APPROVED.length+1||new Set(actual.map(key)).size!==actual.length||![...ORIGINAL,...APPROVED,AUTOMATION].every(def=>actual.some(i=>key(i)===key(def))))throw Error('Expected the exact seven existing and ten reviewed CRM composite definitions plus one approved workflow authoring definition');
 return APPROVED;
}
export function currentIndexState(rows,definition){
 if(!Array.isArray(rows))throw Error('Unable to verify current Firestore index catalogue');
 const [group,scope,required]=definition;
 const matches=rows.filter(row=>{
  if(typeof row.name!=='string'||!row.name.includes('/collectionGroups/'+group+'/indexes/')||row.queryScope!==scope||!Array.isArray(row.fields))return false;
  const actual=fields(row.fields);
  // Firestore may show the automatically appended ascending document-ID tie break.
  if(actual.at(-1)?.[0]==='__name__'){if(actual.at(-1)?.[1]!=='ASCENDING')return false;actual.pop();}
  return key(actual)===key(required);
 });
 if(matches.length>1)throw Error('Duplicate exact index: '+label(definition));
 if(!matches.length)return 'MISSING';
 if(!['READY','CREATING'].includes(matches[0].state))throw Error('Index requires operator review: '+label(definition));
 return matches[0].state;
}
const base=['--project='+PROJECT,'--database='+DATABASE];
export function createArgs([group,scope,fs]){
 return ['firestore','indexes','composite','create',...base,'--collection-group='+group,'--query-scope='+scope.toLowerCase().replace('_','-'),...fs.map(([name,order])=>'--field-config=field-path='+name+',order='+order.toLowerCase()),'--async'];
}
export async function ensureReviewedCrmIndexes({list,create,sleep,log=console.log,maxPolls=30}){
 // Validate the complete first state before any writes; never delete, modify or re-create an existing definition.
 let rows=await list(),states=APPROVED.map(def=>currentIndexState(rows,def));
 for(const [i,def] of APPROVED.entries())if(states[i]==='MISSING'){log('Creating reviewed missing index: '+label(def));await create(createArgs(def));}
 for(let i=0;i<maxPolls;i++){
  rows=await list();states=APPROVED.map(def=>currentIndexState(rows,def));
  log('Reviewed CRM indexes READY '+states.filter(s=>s==='READY').length+'/'+APPROVED.length);
  if(states.every(s=>s==='READY'))return;
  if(i+1<maxPolls)await sleep(20000);
 }
 throw Error('CRM composite indexes are not all READY; protected runtime deployment is blocked');
}
function gcloud(args){const p=spawnSync('gcloud',args,{encoding:'utf8',maxBuffer:4*1024*1024});if(p.status!==0)throw Error('Firestore index command failed; no further deployment attempted');return p.stdout;}
async function main(){
 verifyDeclaration(JSON.parse(readFileSync(new URL('../firestore.indexes.json',import.meta.url),'utf8')));
 const action=process.argv[2];
 if(action==='verify'){console.log('Verified exactly 7 existing, 10 reviewed CRM and one workflow authoring index. No production writes.');return;}
 if(action!=='ensure'||process.env.GITHUB_EVENT_NAME!=='push'||process.env.GITHUB_REF!=='refs/heads/main'||process.env.DEPLOY_MODE!=='scoped'||process.env.REVIEWED_DEPLOY_KIND!=='reviewed_crm_telecalling_stage2')throw Error('Production index creation is allowed only for the reviewed scoped main push');
 await ensureReviewedCrmIndexes({list:()=>JSON.parse(gcloud(['firestore','indexes','composite','list',...base,'--format=json'])),create:args=>{gcloud(args);},sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms))});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
