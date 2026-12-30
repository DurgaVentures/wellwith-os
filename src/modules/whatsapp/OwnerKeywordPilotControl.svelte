<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Row=Record<string,any>;
 let {actorUid,version,publishedExact,keyword}:{actorUid:string;version:number;publishedExact:boolean;keyword:string}=$props();
 let mounted=false,allowed=$state(false),busy=$state(false),status=$state<Row|null>(null),review=$state<Row|null>(null),pending=$state<Row|null>(null),notice=$state('');
 let generation=0;
 async function rpc(input:Row){const service=functions;if(!service||!actorUid||auth?.currentUser?.uid!==actorUid||!mounted)throw Error('Authenticated workflow service unavailable.');return httpsCallable(service,'manageWhatsAppLinearOwnerPilot')(input);}
 const key=()=> 'ww-linear-owner-test-v1:'+actorUid;
 const live=()=>mounted&&!!actorUid&&auth?.currentUser?.uid===actorUid&&allowed;
 const current=(g:number)=>live()&&generation===g;
 const valid=(x:Row)=>x&&x.executionScope==='one_verified_owner'&&typeof x.runtimeReleaseEnabled==='boolean'&&Number.isSafeInteger(x.version)&&['not_armed','staged_off','armed','paused','expired_or_review','review'].includes(x.state);
 const same=(a:Row,b:Row)=>JSON.stringify(a)===JSON.stringify(b);
 const clone=(x:Row)=>JSON.parse(JSON.stringify(x));
 onMount(()=>{mounted=true;const u=auth?.currentUser;if(u?.uid===actorUid)void(async()=>{try{const a=await u.getIdTokenResult();if(!mounted||auth?.currentUser?.uid!==actorUid||a.claims.role!=='super_admin')return;allowed=true;const raw=sessionStorage.getItem(key());if(raw&&raw.length<12000){const p=JSON.parse(raw);if(p.uid===actorUid&&p.input?.requestId&&['review','commit','pause'].includes(p.input.action))pending=p;}await refresh();}catch{/* no verified role */}})();return()=>{mounted=false;generation++;};});
 async function read(g:number){const x=(await rpc({action:'status'})).data as Row;if(!current(g))return null;if(!valid(x))throw Error('Unverified status');return x;}
 async function refresh(){if(!live()||busy)return;const g=++generation;busy=true;notice='';review=null;try{status=await read(g);}catch{if(current(g))notice='Owner test status unavailable.';}finally{if(current(g))busy=false;}}
 function clear(p:Row){const raw=sessionStorage.getItem(key());if(!raw||!same(JSON.parse(raw),p))throw Error('Recovery marker changed');sessionStorage.removeItem(key());pending=null;}
 async function submit(input:Row,replay=false){if(!live()||busy)return;if(!functions){notice='Owner workflow service unavailable; nothing sent.';return;}const p={uid:actorUid,input:clone(input)};
  if(replay){if(!pending||!same(pending,p))return;}else{if(pending)return;try{sessionStorage.setItem(key(),JSON.stringify(p));pending=p;}catch{notice='Recovery unavailable; no request sent.';return;}}
  const g=++generation;busy=true;notice='';let applied=false;
  try{const data=(await rpc(input)).data as Row;if(!current(g))return;if(!valid(data))throw Error('Unverified response');applied=true;const latest=await read(g);if(!current(g)||!latest)return;status=latest;
   if(input.action==='review'&&data.state==='review'&&latest.version===data.version&&data.version===version&&data.runtimeReleaseEnabled===true&&typeof data.reviewToken==='string'&&/^[a-f0-9]{64}$/.test(data.reviewToken)&&/^[0-9]{4}$/.test(data.ownerPhoneLast4)&&data.expiresAtMs>Date.now()&&data.definition?.trigger?.match===keyword)review=data;else review=null;
   clear(p);notice=input.action==='commit'?(latest.state==='armed'&&latest.runtimeReleaseEnabled?'Owner test armed. Send the exact keyword yourself; no customer-wide automation.':'Activation no longer verified; refresh.') :input.action==='pause'?'Owner test paused.':review?'Review the exact owner-only response below.':'Review changed or expired.';
  }catch(e:any){if(current(g)){review=null;const code=String(e?.code??'');if(!replay&&!applied&&['functions/failed-precondition','functions/permission-denied','functions/unauthenticated','functions/invalid-argument'].includes(code)){try{clear(p);}catch{}status=null;notice='Owner proof not verified. Confirm the fresh owner message and refresh.';}else notice='Outcome not verified. Retry the exact request.';}}finally{if(current(g))busy=false;}
 }
 function start(action:string){if(!status||status.version!==version||busy||pending)return;const input:Row={action,requestId:crypto.randomUUID(),expectedVersion:version};
  if(action==='review'&&(!publishedExact||status.runtimeReleaseEnabled!==true||status.state!=='not_armed'))return;
  if(action==='commit'){if(!publishedExact||!review||review.version!==version||review.expiresAtMs<=Date.now()||!window.confirm('Arm this one owner-only keyword test to the verified phone ending '+review.ownerPhoneLast4+'? A real response can be sent only after you send the exact keyword. No payment or customer-wide automation.'))return;input.reviewToken=review.reviewToken;input.confirmed=true;}
  if(action==='pause'&&(!['armed','staged_off'].includes(status.state)||!window.confirm('Pause the owner keyword test?')))return;
  void submit(input);
 }
</script>
{#if allowed}<section class="owner-test" aria-label="Controlled owner keyword test">
 <div class="head"><strong>Controlled owner test</strong><button type="button" onclick={refresh} disabled={busy}>Check status</button></div>
 {#if !status||status.runtimeReleaseEnabled===false}<p>Runtime release unavailable. No automated reply will be sent.</p>{:else}<p>Only your previously verified owner phone. One reply for this version, up to 15 minutes. No payment or customer-wide messaging.</p>{/if}
 {#if pending}<p role="status">Prior request needs exact recovery. <button type="button" disabled={busy} onclick={()=>submit(pending!.input,true)}>Retry exact owner test request</button></p>{/if}
 {#if status&&!pending&&status.version===version}
  {#if status.state==='armed'&&status.runtimeReleaseEnabled===true}<p><b>Armed</b> · phone ending {status.ownerPhoneLast4}. {#if publishedExact}Send this exact keyword yourself: <b>{keyword}</b>.{/if}</p><button type="button" onclick={()=>start('pause')} disabled={busy}>Pause owner test</button>
  {:else if status.state==='staged_off'}<button type="button" onclick={()=>start('pause')} disabled={busy}>Pause owner test</button>
  {:else if status.runtimeReleaseEnabled===true&&status.state==='not_armed'}<p>Send a fresh ordinary WhatsApp message from your verified owner phone, then review.</p><button type="button" onclick={()=>start('review')} disabled={busy||!publishedExact}>Review owner-only test</button>
  {:else if status.state==='paused'||status.state==='expired_or_review'}<p>Test paused or expired. Another test requires a newly reviewed published version.</p>{/if}
  {#if review&&publishedExact&&review.version===version}<div class="proof"><b>Verified owner phone ending {review.ownerPhoneLast4}</b><span>Keyword: {review.definition.trigger.match}</span>{#each review.definition.steps as s}<span>{s.kind==='reply_text'?'Reply':'Tag'}: {s.value}</span>{/each}<button type="button" class="primary" onclick={()=>start('commit')} disabled={busy}>Arm owner keyword test</button></div>{/if}
 {/if}
 {#if notice}<p role="status">{notice}</p>{/if}
</section>{/if}
<style>.owner-test{display:grid;gap:8px;padding:10px;border:1px solid #cbded0;border-radius:10px;background:white;min-width:0}.head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.owner-test p,.proof span{font-size:12px;line-height:1.4;color:#405c47;margin:0;overflow-wrap:anywhere}.owner-test button{min-height:44px;border:1px solid #bfd3c3;background:#fff;color:#254b31;border-radius:8px;padding:7px 10px;font-size:12px;font-weight:750;white-space:normal}.owner-test button.primary{background:#285e3d;color:white}.owner-test button:disabled{opacity:.5}.proof{display:grid;gap:6px;padding:8px;background:#f5f9f5;border-radius:8px}
 .owner-test{padding:8px;border-color:#c3d6c8;background:#f9fbf8;gap:6px}.head{padding:6px 7px;border-radius:7px;background:#eaf3eb}.head strong{font-size:13px;color:#234c35}.owner-test p,.proof span{font-size:11px;line-height:1.4}.proof{border:1px solid #d3e4d8;background:#fff;padding:8px}.owner-test button{min-height:44px}.owner-test button.primary{background:#214d34}
</style>
