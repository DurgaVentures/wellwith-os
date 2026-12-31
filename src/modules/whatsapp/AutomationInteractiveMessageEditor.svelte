<script lang="ts">
 import AutomationProductPicker from './AutomationProductPicker.svelte';
 import {tick,onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {toRichInteractive,emptyInteractive,dynamicVariables,previewDynamic,interactiveIssues,type InteractiveConfig,type Header} from '../../../functions/src/whatsapp/automationInteractiveModel';
 let {config,actorUid,accessReady=true,onChange}:{config:Record<string,unknown>;actorUid:string;accessReady?:boolean;onChange:(config:Record<string,unknown>)=>void}=$props();
 let value=$derived(toRichInteractive(config));
 let media=$state<Array<{id:string;name:string;mimeType:string}>>([]),loading=$state(false),error=$state(''),search=$state(''),target=$state<'body'|'footer'|'header'>('body'),bodyInput=$state<HTMLTextAreaElement>(),mounted=true;
 let rows=$derived(value.sections.reduce((n,s)=>n+s.rows.length,0));
 let issues=$derived(interactiveIssues(config));
 let variableOptions=$derived(dynamicVariables.filter(v=>[v[0],v[1]].join(' ').toLowerCase().includes(search.toLowerCase())));
 const uid=()=>('o'+crypto.randomUUID().replaceAll('-','').slice(0,20));
 const change=(patch:Partial<InteractiveConfig>)=>onChange({...value,...patch});
 function header(kind:Header['kind']){change({header:{kind,text:'',mediaId:''}});}
 function setFormat(format:InteractiveConfig['format']){
  if(format===value.format)return;
  if(!window.confirm('Changing message format removes the current option connections from this draft. Continue?'))return;
  if(format==='buttons')change({format,buttons:[{id:uid(),title:''}],listButton:'',sections:[]});
  else change({format,buttons:[],listButton:'View options',sections:[{id:uid(),title:'',rows:[{id:uid(),title:'',description:''}]}],header:['none','text'].includes(value.header.kind)?value.header:{kind:'none',text:'',mediaId:''}});
 }
 function addSection(){if(rows>=10||value.sections.length>=10)return;change({sections:[...value.sections,{id:uid(),title:'',rows:[{id:uid(),title:'',description:''}]}]});}
 function removeSection(id:string){if(value.sections.length<=1||!window.confirm('Remove this section and its draft connections?'))return;change({sections:value.sections.filter(s=>s.id!==id)});}
 function removeRow(section:string,id:string){const s=value.sections.find(x=>x.id===section);if(!s||s.rows.length<=1||!window.confirm('Remove this option and its draft connection?'))return;change({sections:value.sections.map(x=>x.id===section?{...x,rows:x.rows.filter(r=>r.id!==id)}:x)});}
 async function loadMedia(){
  if(loading||!accessReady||!functions||auth?.currentUser?.uid!==actorUid)return;loading=true;error='';
  try{const r=await httpsCallable(functions,'manageWhatsAppMedia')({action:'list'});if(!mounted||!accessReady||auth?.currentUser?.uid!==actorUid)return;const d=r.data as {media?:Array<{id:string;name:string;mimeType:string}>};media=(d.media??[]).filter(x=>typeof x.id==='string'&&typeof x.mimeType==='string');}catch{if(mounted)error='Could not load saved media.';}finally{if(mounted)loading=false;}
 }
 function matchesMedia(m:{mimeType:string}){return value.header.kind==='document'?/^(application\/pdf|application\/msword|application\/vnd\.|text\/plain)/.test(m.mimeType):m.mimeType.startsWith(value.header.kind+'/');}
 async function insertVariable(key:string){
  const token='{{'+key+'}}',old=target==='header'?value.header.text:target==='footer'?value.footer:value.body,limit=target==='body'?1024:60;
  if(target==='header'&&value.header.kind!=='text')return;
  const start=target==='body'&&bodyInput?bodyInput.selectionStart:old.length,end=target==='body'&&bodyInput?bodyInput.selectionEnd:old.length,next=old.slice(0,start)+token+old.slice(end);
  if(next.length>limit){error='Variable does not fit the selected message field.';return;}
  error='';if(target==='header')change({header:{...value.header,text:next}});else if(target==='footer')change({footer:next});else{change({body:next});await tick();bodyInput?.focus();bodyInput?.setSelectionRange(start+token.length,start+token.length);}
 }
 onDestroy(()=>{mounted=false;});
</script>
<section class="interactive-editor" aria-label="Interactive WhatsApp message editor">
 <h4>Message format</h4>
 <div class="segments"><button class:chosen={value.format==='buttons'} onclick={()=>setFormat('buttons')}>Reply buttons</button><button class:chosen={value.format==='list'} onclick={()=>setFormat('list')}>List message</button></div>
 <label>Header<select aria-label="Header" value={value.header.kind} onchange={e=>header(e.currentTarget.value as Header['kind'])}><option value="none">None</option><option value="text">Text</option>{#if value.format==='buttons'}<option value="image">Image</option><option value="video">Video</option><option value="document">Document</option>{/if}</select></label>
 {#if value.header.kind==='text'}<label>Header text · {value.header.text.length}/60<input maxlength="60" value={value.header.text} oninput={e=>change({header:{...value.header,text:e.currentTarget.value}})}/></label>
 {:else if value.header.kind!=='none'}<button disabled={loading||!accessReady} onclick={()=>void loadMedia()}>{loading?'Loading…':'Choose saved media'}</button><label>Saved file<select aria-label="Saved file" value={value.header.mediaId} onchange={e=>change({header:{...value.header,mediaId:e.currentTarget.value}})}><option value="">Select saved media</option>{#if value.header.mediaId&&!media.some(m=>m.id===value.header.mediaId)}<option value={value.header.mediaId}>Saved reference</option>{/if}{#each media.filter(matchesMedia) as m}<option value={m.id}>{m.name}</option>{/each}</select></label>{/if}
 <label>Message body · {value.body.length}/1024<textarea bind:this={bodyInput} rows="4" maxlength="1024" value={value.body} oninput={e=>change({body:e.currentTarget.value})}></textarea></label>
 <label>Footer · {value.footer.length}/60<input maxlength="60" value={value.footer} oninput={e=>change({footer:e.currentTarget.value})}/></label>
 <details><summary>Choose Product Master item for price variables</summary><AutomationProductPicker productId={value.productId} {actorUid} {accessReady} onChange={id=>change({productId:id})}/><small>Current standard online price and MRP must be reviewed before using these variables. Final customer quote is verified separately.</small></details>
 <label>Product master reference (draft only)<input maxlength="150" value={value.productId} oninput={e=>change({productId:e.currentTarget.value})}/></label>
 <details class="variables"><summary>＋ Insert dynamic variable</summary><label>Insert into<select bind:value={target}><option value="body">Body</option><option value="footer">Footer</option>{#if value.header.kind==='text'}<option value="header">Header</option>{/if}</select></label><label>Search variables<input placeholder="Search name, order, tracking…" bind:value={search}/></label><div class="variable-list">{#each variableOptions as v}<button onclick={()=>void insertVariable(v[0])}>{v[1]} <small>{v[0]}</small></button>{/each}</div><small>All displayed values are synthetic. Production variable resolution is not enabled.</small></details>
 {#if value.format==='buttons'}
 <h4>Reply buttons · {value.buttons.length}/3</h4>
 {#each value.buttons as b,i (b.id)}<div class="option"><label>Button {i+1} · {b.title.length}/20<input maxlength="20" value={b.title} oninput={e=>change({buttons:value.buttons.map(x=>x.id===b.id?{...x,title:e.currentTarget.value}:x)})}/></label><small>Named output: {b.title||'Unnamed button'}</small>{#if value.buttons.length>1}<button onclick={()=>{if(window.confirm('Remove this button and its draft connection?'))change({buttons:value.buttons.filter(x=>x.id!==b.id)})}}>Remove button {i+1}</button>{/if}</div>{/each}
 <button disabled={value.buttons.length>=3} onclick={()=>change({buttons:[...value.buttons,{id:uid(),title:''}]})}>＋ Add button</button>
 {:else}
 <label>List opening button · {value.listButton.length}/20<input maxlength="20" value={value.listButton} oninput={e=>change({listButton:e.currentTarget.value})}/></label>
 <h4>List options · {rows}/10</h4>
 {#each value.sections as s,i (s.id)}<div class="option"><label>Section {i+1} title · {s.title.length}/24<input maxlength="24" value={s.title} oninput={e=>change({sections:value.sections.map(x=>x.id===s.id?{...x,title:e.currentTarget.value}:x)})}/></label>
  {#each s.rows as r,j (r.id)}<div class="row"><label>Option {j+1} · {r.title.length}/24<input maxlength="24" value={r.title} oninput={e=>change({sections:value.sections.map(x=>x.id===s.id?{...x,rows:x.rows.map(y=>y.id===r.id?{...y,title:e.currentTarget.value}:y)}:x)})}/></label><label>Description · {r.description.length}/72<input maxlength="72" value={r.description} oninput={e=>change({sections:value.sections.map(x=>x.id===s.id?{...x,rows:x.rows.map(y=>y.id===r.id?{...y,description:e.currentTarget.value}:y)}:x)})}/></label><small>Named output: {r.title||'Unnamed option'}</small>{#if s.rows.length>1}<button onclick={()=>removeRow(s.id,r.id)}>Remove option {j+1}</button>{/if}</div>{/each}
  <button disabled={rows>=10} onclick={()=>change({sections:value.sections.map(x=>x.id===s.id?{...x,rows:[...x.rows,{id:uid(),title:'',description:''}]}:x)})}>＋ Add list option</button>{#if value.sections.length>1}<button onclick={()=>removeSection(s.id)}>Remove section {i+1}</button>{/if}
 </div>{/each}
 <button disabled={rows>=10} onclick={addSection}>＋ Add section</button>
 {/if}
 {#if error}<p role="alert">{error}</p>{/if}
 <section class="preview" aria-label="WhatsApp-style synthetic message preview"><div class="preview-title">WhatsApp preview · sample only</div><div class="bubble">
 {#if value.header.kind==='text'}<strong>{previewDynamic(value.header.text)}</strong>{:else if value.header.kind!=='none'}<div class="media-placeholder">{value.header.kind} · {media.find(m=>m.id===value.header.mediaId)?.name??(value.header.mediaId?'Saved media reference':'Choose media')}</div>{/if}
 <p>{previewDynamic(value.body)||'Your message appears here'}</p>{#if value.footer}<small>{previewDynamic(value.footer)}</small>{/if}
 {#if value.format==='buttons'}{#each value.buttons as b}<div class="preview-button">{previewDynamic(b.title)||'Button text'}</div>{/each}{:else}<div class="preview-button">☰ {previewDynamic(value.listButton)||'Options'}</div>{#each value.sections as s}<strong>{previewDynamic(s.title)}</strong>{#each s.rows as r}<div class="preview-row">{previewDynamic(r.title)||'Option'}<small>{previewDynamic(r.description)}</small></div>{/each}{/each}{/if}
 </div></section>
 {#if issues.length}<div class="issues"><strong>Draft validation</strong>{#each issues as issue}<small>{issue}</small>{/each}</div>{/if}
 <small>Service messages require an open 24-hour customer-service window; approved templates are required outside it. Publication and actual media/variable eligibility are not enabled.</small>
</section>
<style>.interactive-editor{display:grid;gap:9px;min-width:0;color:#292524}.interactive-editor h4{margin:0;font-size:13px}.interactive-editor label{display:grid;gap:4px;min-width:0;font-size:12px;font-weight:650}.interactive-editor small{font-size:11px;color:#78716c;line-height:1.4}.interactive-editor input,.interactive-editor select,.interactive-editor textarea,.interactive-editor button{box-sizing:border-box;width:100%;min-width:0;min-height:40px;border:1px solid #fed7aa;border-radius:8px;padding:8px;font:inherit;font-size:12px;background:white;color:#292524}.interactive-editor button{background:#fff7ed;cursor:pointer}.interactive-editor button:disabled{opacity:.5;cursor:not-allowed}.segments{display:grid;grid-template-columns:1fr 1fr;gap:5px}.segments .chosen{background:#c2410c;color:white}.option,.row,.issues{display:grid;gap:6px;border:1px solid #fed7aa;border-radius:8px;padding:8px;background:#fafaf9;min-width:0}.row{background:white}.variables{padding:7px;border:1px solid #fed7aa;border-radius:8px}.variables summary{font-size:12px;font-weight:700;color:#9a3412;cursor:pointer}.variables[open]>*{margin-top:6px}.variable-list{max-height:190px;overflow:auto;display:grid;gap:4px}.variable-list button{display:grid;text-align:left}.preview{border-radius:10px;background:#e5eee3;padding:9px;display:grid;gap:7px}.preview-title{font-size:11px;font-weight:700;color:#315a38}.bubble{background:#fff;border-radius:9px;padding:9px;display:grid;gap:6px;color:#292524;font-size:12px;overflow-wrap:anywhere}.bubble p{white-space:pre-wrap;margin:0;line-height:1.45}.preview-button{border-top:1px solid #e8eee5;text-align:center;color:#237557;padding:8px;font-weight:700}.media-placeholder{display:grid;place-items:center;text-align:center;background:#eef4ea;min-height:70px;border-radius:6px}.preview-row{border-bottom:1px solid #e8eee5;padding:6px;display:grid}.interactive-editor p[role=alert]{color:#9a3412;margin:0}</style>
