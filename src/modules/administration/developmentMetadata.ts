// Public repository metadata only. Never supply Firebase/GitHub credentials.
const ROOT='https://api.github.com/repos/DurgaVentures/wellwith-os';
export const REPOSITORY_URL='https://github.com/DurgaVentures/wellwith-os';
export const REFRESH_INTERVAL_MS=5*60*1000;
const MAX_BYTES=2_000_000;
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const id=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0;
const label=(v:unknown)=>typeof v==='string'?v.trim().slice(0,180):'';
const date=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:'';
export type Status='Success'|'Failed'|'Running'|'Queued'|'Skipped'|'Cancelled'|'Unknown';
export function runStatus(status:unknown,conclusion:unknown):Status {
 if(status==='in_progress')return 'Running'; if(status==='queued'||status==='requested'||status==='waiting'||status==='pending')return 'Queued';
 if(status!=='completed')return 'Unknown';
 return conclusion==='success'?'Success':conclusion==='failure'||conclusion==='timed_out'||conclusion==='action_required'?'Failed':conclusion==='cancelled'?'Cancelled':conclusion==='skipped'?'Skipped':'Unknown';
}
type Run={id:number;sha:string;name:string;status:Status;updatedAt:string;event:string;path:string;prHeads:string[]};
type Pull={number:number;title:string;sha:string;draft:boolean;updatedAt:string;checks:Status[]};
type Release={id:number;tag:string;name:string;publishedAt:string;prerelease:boolean};
export type DevelopmentSnapshot={checkedAt:number;mainSha:string;mainAt:string;pulls:Pull[];releases:Release[];deployments:{label:string;run:Run|null}[]};
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Unexpected public API response.');return v as Record<string,unknown>;}
function list(v:unknown,max:number):unknown[]{if(!Array.isArray(v)||v.length>max)throw Error('Unexpected public API response.');return v;}
function parseRuns(v:unknown):Run[]{return list(record(v).workflow_runs,50).map(x=>{const r=record(x);if(!id(r.id)||!hash(r.head_sha))throw Error('Unexpected workflow metadata.');const heads=Array.isArray(r.pull_requests)?r.pull_requests.slice(0,20).map(p=>{const h=record(p).head;return h&&typeof h==='object'?record(h).sha:null;}).filter(hash):[];return{id:r.id,sha:r.head_sha,name:label(r.name),status:runStatus(r.status,r.conclusion),updatedAt:date(r.updated_at),event:label(r.event),path:label(r.path).split('@')[0],prHeads:heads};});}
export async function readDevelopmentMetadata(fetcher:typeof fetch,signal:AbortSignal):Promise<DevelopmentSnapshot>{
 async function get(path:string):Promise<unknown>{const response=await fetcher(ROOT+path,{method:'GET',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal,headers:{Accept:'application/vnd.github+json'}});if(!response.ok){if(response.status===429||response.status===403)throw Error('GitHub public API is rate-limited or unavailable. Try again later.');throw Error('Public GitHub metadata is unavailable.');}if(!response.body)throw Error('Public GitHub metadata is unavailable.');const reader=response.body.getReader();let bytes=0;const decoder=new TextDecoder();let raw='';try{for(;;){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;if(bytes>MAX_BYTES){await reader.cancel();throw Error('Public API response exceeded its size limit.');}raw+=decoder.decode(next.value,{stream:true});}raw+=decoder.decode();return JSON.parse(raw);}finally{reader.releaseLock();}}
 const [mainBody,pullBody,releaseBody,mainRunsBody,checkBody]=await Promise.all([get('/branches/main'),get('/pulls?state=open&base=main&sort=updated&direction=desc&per_page=10'),get('/releases?per_page=5'),get('/actions/runs?branch=main&event=push&per_page=50'),get('/actions/runs?event=pull_request&per_page=50')]);
 const main=record(record(mainBody).commit);if(!hash(main.sha))throw Error('Unexpected main revision.');const mainAt=date(record(record(main.commit).committer).date);
 const mainRuns=parseRuns(mainRunsBody),checks=parseRuns(checkBody);
 const pulls=list(pullBody,10).map(x=>{const p=record(x),head=record(p.head);if(!id(p.number)||!hash(head.sha)||typeof p.draft!=='boolean')throw Error('Unexpected pull request metadata.');const sha=head.sha;const observed=new Map<string,Run>();for(const run of checks.filter(r=>r.event==='pull_request'&&(r.sha===sha||r.prHeads.includes(sha))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)))if(!observed.has(run.path||run.name))observed.set(run.path||run.name,run);return{number:p.number,title:label(p.title),sha,draft:p.draft,updatedAt:date(p.updated_at),checks:Array.from(observed.values(),r=>r.status)};});
 const releases=list(releaseBody,5).map(x=>{const r=record(x);if(!id(r.id)||typeof r.prerelease!=='boolean'||typeof r.draft!=='boolean')throw Error('Unexpected release metadata.');return{id:r.id,tag:label(r.tag_name),name:label(r.name),publishedAt:r.draft?'':date(r.published_at),prerelease:r.prerelease};}).filter(r=>r.publishedAt);
 const targets=[['GitHub Pages','.github/workflows/deploy.yml'],['Firebase Hosting','.github/workflows/deploy-firebase-hosting.yml'],['Cloud Functions','.github/workflows/deploy-role-claim-functions.yml']];
 const deployments=targets.map(([label,path])=>({label,run:mainRuns.filter(r=>r.event==='push'&&r.sha===main.sha&&r.path===path).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0]??null}));
 return{checkedAt:Date.now(),mainSha:main.sha,mainAt,pulls,releases,deployments};
}
