<script lang="ts">
  import { onMount } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { auth, functions } from '../../services/firebase/client';
  let { actorUid }: { actorUid: string } = $props();
  const actions=[{id:'ww_order_now',label:'Order Now',effect:'Start the existing protected ordering path'},{id:'ww_product_info',label:'Product Info',effect:'Send the existing product information response'},{id:'ww_talk_team',label:'Talk to Us',effect:'Hand off to your team'}] as const;
  type Action=typeof actions[number]['id'];
  type Definition={body:string;buttons:{id:Action;title:string}[]};
  type Status={revision:number;draft:Definition;publishedVersion:number;active:Definition;replayed?:boolean};
  let expanded=$state(false),status=$state<Status|null>(null),body=$state(''),buttons=$state<Definition['buttons']>([]),busy=$state(false),error=$state(''),notice=$state('');
  let alive=true,stamp=0;
  const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
  const definition=$derived({body:body.trim(),buttons:buttons.map(b=>({id:b.id,title:b.title.trim()}))});
  const dirty=$derived(status!==null&&JSON.stringify(definition)!==JSON.stringify(status.draft));
  const unpublished=$derived(status!==null&&JSON.stringify(status.draft)!==JSON.stringify(status.active));
  const valid=$derived(definition.body.length>0&&definition.body.length<=1024&&buttons.length>0&&buttons.length<=3&&definition.buttons.every(b=>b.title.length>0&&b.title.length<=20&&!/[\n\r\t]/.test(b.title))&&new Set(definition.buttons.map(b=>b.id)).size===buttons.length&&new Set(definition.buttons.map(b=>b.title.toLowerCase())).size===buttons.length);
  const actorCurrent=()=>alive&&!!actorUid&&auth?.currentUser?.uid===actorUid;
  const describe=(e:unknown)=>{const x=e as {code?:string;message?:string};return /permission-denied|unauthenticated/.test(x?.code??'')?'Owner access required.':/failed-precondition|invalid-argument/.test(x?.code??'')?(x.message??'Review the draft.'):'Could not verify the change. Refresh before continuing.';};
  async function request(data:Record<string,unknown>){
    if(!actorCurrent()||!functions)throw Error('Signed-in owner required.');
    return (await httpsCallable<Record<string,unknown>,Status>(functions,'manageWhatsAppGreeting',{timeout:20000})(data)).data;
  }
  function accept(s:Status){status=clone(s);body=s.draft.body;buttons=clone(s.draft.buttons);}
  async function load(){
    if(busy||!actorCurrent())return;
    const n=++stamp;busy=true;error='';notice='';
    try{const s=await request({action:'status'});if(actorCurrent()&&stamp===n)accept(s);}
    catch(e){if(actorCurrent()&&stamp===n){status=null;error=describe(e);}}
    finally{if(actorCurrent()&&stamp===n)busy=false;}
  }
  async function update(kind:'save'|'publish'){
    if(!actorCurrent()||busy||!status||kind==='save'&&(!valid||!dirty)||kind==='publish'&&(dirty||!unpublished))return;
    const n=++stamp,expectedRevision=status.revision,requestId=crypto.randomUUID();
    const payload=kind==='save'?{action:kind,requestId,expectedRevision,draft:clone(definition)}:{action:kind,requestId,expectedRevision,confirmed:true};
    busy=true;error='';notice='';
    try{const s=await request(payload);if(actorCurrent()&&stamp===n){accept(s);notice=kind==='save'?'Draft saved. Live greeting unchanged.':'Published for future eligible incoming messages.';}}
    catch(e){if(actorCurrent()&&stamp===n){status=null;error=describe(e);}}
    finally{if(actorCurrent()&&stamp===n)busy=false;}
  }
  function add(){const a=actions.find(a=>!buttons.some(b=>b.id===a.id));if(a)buttons=[...buttons,{id:a.id,title:a.label}];}
  function move(index:number,delta:number){const next=[...buttons],other=index+delta;if(other<0||other>=next.length)return;[next[index],next[other]]=[next[other],next[index]];buttons=next;}
  function open(){expanded=true;if(!status)void load();}
  onMount(()=>()=>{alive=false;stamp++;});
</script>
<section class="welcome-editor" aria-label="Welcome message setup">
  <div class="heading"><div><h3>Welcome message</h3><small>New eligible incoming WhatsApp conversations</small></div><div class="row-actions">{#if status}<span class="badge">{status.publishedVersion>0?'Published v'+status.publishedVersion:'Default live greeting'}</span>{/if}{#if !expanded}<button class="primary" onclick={open}>Edit greeting</button>{:else}<button class="secondary" disabled={busy} onclick={()=>expanded=false}>Close editor</button>{/if}</div></div>
  {#if expanded}
  {#if error}<p class="error" role="alert">{error}</p><button class="secondary" disabled={busy} onclick={()=>void load()}>Refresh status</button>{/if}
  {#if !status&&!error}<p role="status">Loading welcome settings…</p>{/if}
  {#if status}
    <div class="editor-grid">
      <div class="fields">
        <label>Greeting <small>{definition.body.length}/1024</small><textarea rows="4" maxlength="1024" bind:value={body} disabled={busy}></textarea></label>
        <div class="heading"><strong>Reply buttons</strong><button class="secondary small" disabled={busy||buttons.length>=3} onclick={add}>＋ Add button</button></div>
        {#each buttons as b,i}
          <div class="button-editor">
            <label>Button text <small>{b.title.length}/20</small><input maxlength="20" bind:value={b.title} disabled={busy}/></label>
            <label>Action<select bind:value={b.id} disabled={busy}>{#each actions as a}<option value={a.id} disabled={buttons.some((other,j)=>j!==i&&other.id===a.id)}>{a.label}</option>{/each}</select></label>
            <small>{actions.find(a=>a.id===b.id)?.effect}</small>
            <div class="row-actions"><button aria-label={'Move button '+(i+1)+' up'} class="secondary small" disabled={busy||i===0} onclick={()=>move(i,-1)}>↑</button><button aria-label={'Move button '+(i+1)+' down'} class="secondary small" disabled={busy||i===buttons.length-1} onclick={()=>move(i,1)}>↓</button><button class="secondary small" disabled={busy||buttons.length===1} onclick={()=>buttons=buttons.filter((_,j)=>j!==i)}>Remove</button></div>
          </div>
        {/each}
        {#if !valid}<small role="status">Enter a greeting and up to three unique, non-empty buttons.</small>{/if}
      </div>
      <aside class="preview"><strong>Customer preview</strong><div class="bubble"><p>{body||'Greeting preview'}</p>{#each buttons as b}<div class="preview-button">{b.title||'Button text'}</div>{/each}</div><small>Preview only. No message is sent.</small></aside>
    </div>
    {#if notice}<p class="notice" role="status">{notice}</p>{/if}
    <div class="footer"><small>Publishing changes the first welcome only. Existing conversations, ordering rules, STOP and the 24-hour window stay unchanged.</small><div class="row-actions"><button class="secondary" disabled={busy||!dirty||!valid} onclick={()=>void update('save')}>{busy?'Working…':'Save draft'}</button><button class="primary" disabled={busy||dirty||!unpublished} onclick={()=>void update('publish')}>Publish greeting</button></div></div>
  {/if}
  {/if}
</section>
<style>
  .welcome-editor{background:#fff;border:1px solid #dce7d9;border-radius:14px;padding:12px;display:grid;gap:10px;color:#21382a;min-width:0}.heading,.row-actions,.footer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.heading h3{margin:0;font-size:16px;line-height:1.3}.heading strong{font-size:14px}.heading small,small{font-size:11px;color:#607266;line-height:1.45;display:block}.badge{font-size:11px;font-weight:700;color:#184f31;background:#def2e3;border-radius:20px;padding:5px 9px}.editor-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.7fr);gap:12px}.fields,.preview{display:grid;gap:8px;align-content:start;min-width:0}.fields label{display:grid;gap:4px;font-size:12px;font-weight:650;min-width:0}.fields label small{font-weight:400}.fields textarea,.fields input,.fields select{box-sizing:border-box;width:100%;min-width:0;padding:8px;border:1px solid #dce5d9;border-radius:8px;background:#fbfcfa;color:inherit;font:inherit;min-height:38px}.fields textarea{resize:vertical}.button-editor{display:grid;gap:6px;padding:8px;background:#f8faf7;border:1px solid #e5ebe3;border-radius:9px;min-width:0}.row-actions{justify-content:flex-end}.preview{background:#e9efe5;border-radius:10px;padding:10px}.preview strong{font-size:12px}.bubble{background:white;border-radius:10px;padding:10px;overflow-wrap:anywhere}.bubble p{white-space:pre-wrap;font-size:13px;line-height:1.5;margin:0 0 8px}.preview-button{padding:8px;margin-top:5px;color:#27614a;background:#edf4ea;border-radius:6px;text-align:center;font-size:12px;font-weight:700}.primary,.secondary{border-radius:8px;min-height:40px;padding:0 12px;font:inherit;font-size:12px;font-weight:650;cursor:pointer}.primary{background:#325a37;color:#fff;border:0}.secondary{background:#fff;color:#315a38;border:1px solid #dbe5d9}.small{min-height:32px;padding:0 9px}.primary:disabled,.secondary:disabled{opacity:.5;cursor:not-allowed}.footer{border-top:1px solid #e5ebe3;padding-top:9px}.footer small{max-width:400px}.notice,.error{padding:8px;margin:0;font-size:12px;border-radius:8px}.notice{background:#e5f4e8;color:#275c35}.error{background:#fce9e6;color:#8b271a}@media(max-width:650px){.editor-grid{grid-template-columns:1fr}.welcome-editor{padding:8px}.footer>.row-actions{width:100%}.footer>.row-actions>*{flex:1}}@media(max-width:340px){.heading{align-items:flex-start}.row-actions{justify-content:flex-start}.footer>.row-actions>*{min-width:100px}}
</style>
