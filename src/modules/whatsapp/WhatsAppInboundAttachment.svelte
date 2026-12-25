<script lang="ts">
 import {onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {receivedAttachment,sentTemplateDocument} from './messageDisplay';
 import WhatsAppMessageLinks from './WhatsAppMessageLinks.svelte';
 let {conversationId,message}:{conversationId:string;message:{id:string;direction:string;type:string;content:Record<string,unknown>}}=$props();
 const attachment=$derived(receivedAttachment(message)??sentTemplateDocument(message));
 let url=$state(''),filename=$state(''),mediaType=$state(''),busy=$state(false),error=$state('');
 let source=$state('');
 let disposed=false;
 let generation=0;
 onDestroy(()=>{disposed=true;generation++;if(url)URL.revokeObjectURL(url);});
 async function load(){
  if(!attachment?.available||busy||!functions||!auth?.currentUser)return;
  const uid=auth.currentUser.uid;const turn=++generation;
  busy=true;error='';
  try{
   const result=await httpsCallable(functions,'getWhatsAppInboundMedia',{timeout:90000})({conversationId,messageId:message.id,...(message.direction==='outbound'?{direction:'outbound'}:{})});
   if(disposed||turn!==generation||auth?.currentUser?.uid!==uid)return;
   const data=result.data as {base64?:string;mimeType?:string;fileName?:string;source?:string};
   if(typeof data.base64!=='string'||data.base64.length>28*1024*1024||typeof data.mimeType!=='string'||typeof data.fileName!=='string')throw new Error('Invalid attachment response.');
   const binary=atob(data.base64), bytes=new Uint8Array(binary.length);
   for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
   if(url)URL.revokeObjectURL(url);
   mediaType=data.mimeType;filename=data.fileName;source=data.source??'';
   url=URL.createObjectURL(new Blob([bytes],{type:mediaType}));
  }catch(e){if(!disposed&&turn===generation&&auth?.currentUser?.uid===uid)error=e instanceof Error?e.message.replace(/^FirebaseError:\s*/,''):'Unable to retrieve attachment.';}
  finally{if(!disposed&&turn===generation)busy=false;}
 }
</script>
{#if attachment}
  <div class="incoming-attachment">
    {#if url&&mediaType.startsWith('image/')}<img src={url} alt={attachment.caption||attachment.label} loading="lazy"/>
    {:else if url&&mediaType.startsWith('video/')}<!-- svelte-ignore a11y_media_has_caption --><video src={url} controls playsinline preload="metadata"></video>
    {:else if url&&mediaType.startsWith('audio/')}<audio src={url} controls preload="metadata"></audio>{/if}
    <div class="attachment-card">
      <span class="attachment-icon" aria-hidden="true">{message.type==='document'?'▤':message.type==='video'?'▶':message.type==='audio'?'♫':'▧'}</span>
      <span class="attachment-meta"><strong>{attachment.fileName||attachment.label}</strong><small>{attachment.label}{#if !attachment.available} · unavailable{/if}</small></span>
      {#if url}<a class="attachment-action" href={url} download={filename} aria-label={'Download '+(attachment.fileName||attachment.label)} title="Download">↓</a>
      {:else if attachment.available}<button class="attachment-action" onclick={()=>void load()} disabled={busy} aria-label={'View '+(attachment.fileName||attachment.label)}>{busy?'…':'View'}</button>{/if}
    </div>
    {#if url&&mediaType==='application/pdf'}<a href={url} target="_blank" rel="noopener noreferrer" class="pdf-view">Open PDF</a>{/if}
    {#if source==='verified-copy'}<small class="attachment-meta">Verified invoice copy · original file reference unavailable</small>{/if}
    {#if attachment.caption}<p><WhatsAppMessageLinks text={attachment.caption}/></p>{/if}
    {#if error}<small class="attachment-error" role="alert">{error}</small>
    {:else if !attachment.available}<small class="attachment-error">{message.direction==='outbound'?'The original sent attachment was not retained.':'The original attachment reference is missing. Ask the sender to resend it.'}</small>{/if}
  </div>
{/if}
<style>
 .incoming-attachment{min-width:0;max-width:100%;display:grid;gap:5px}
 .incoming-attachment img,.incoming-attachment video{max-width:100%;max-height:250px;border-radius:9px;object-fit:contain;background:#f2f6f1}
 .incoming-attachment audio{max-width:100%;width:min(260px,100%);height:42px}
 .attachment-card{display:flex;gap:7px;align-items:center;border:1px solid #d8e5d8;border-radius:9px;padding:7px;background:#f6faf6;min-width:0}
 .attachment-icon{display:grid;place-items:center;flex:0 0 32px;height:32px;border-radius:8px;background:#e4eee3;color:#315d45;font-size:17px}
 .attachment-meta{flex:1;min-width:0;display:grid;gap:3px}.attachment-meta strong{font-size:12px;color:#2b4933;overflow-wrap:anywhere}.attachment-meta small{font-size:10px;color:#62806a}
 .attachment-action,.pdf-view{display:inline-flex;align-items:center;justify-content:center;color:#315d45;background:white;border:1px solid #d5e4d7;border-radius:8px;min-height:36px;padding:5px 8px;font-size:12px;text-decoration:none;font-weight:650;cursor:pointer;flex:none}
 .attachment-action:disabled{opacity:.55}.pdf-view{justify-self:start}
 .incoming-attachment p{white-space:pre-wrap;margin:0;font-size:14px;line-height:1.4;overflow-wrap:anywhere}
 .attachment-error{display:block;color:#9b422e;font-size:11px;line-height:1.4;overflow-wrap:anywhere}
</style>
