<script lang="ts">
  import { onMount } from 'svelte';
  import { onAuthStateChanged } from 'firebase/auth';
  import { httpsCallable } from 'firebase/functions';
  import { auth, functions } from '../../services/firebase/client';

  type LibraryImage={id:string;name:string;mimeType:string;size:number;category:string};
  type Selection={mediaId:string;digest:string;name:string;mimeType:string};
  type Preview={id:string;name:string;mimeType:string;size:number;digest:string;base64:string};
  let {selection=null,disabled=false,resetToken=0,onChange}:{selection?:Selection|null;disabled?:boolean;resetToken?:number;onChange:(value:Selection|null)=>void}=$props();
  let open=$state(false),items=$state<LibraryImage[]>([]),chosen=$state(''),preview=$state<Preview|null>(null),loading=$state(false),checking=$state(false),error=$state('');
  let mounted=false,generation=0,seenReset:number|null=null;
  let actor=$state<string|null>(null);
  const imageType=(v:unknown)=>v==='image/jpeg'||v==='image/png';
  const imageIndex=(v:any):v is LibraryImage=>!!v&&typeof v.id==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v.id)&&!/^__.*__$/.test(v.id)&&typeof v.name==='string'&&v.name.length>0&&v.name.length<=180&&imageType(v.mimeType)&&Number.isSafeInteger(v.size)&&v.size>0&&v.size<=5*1024*1024;
  const live=(stamp:number,uid:string)=>mounted&&generation===stamp&&actor===uid&&auth?.currentUser?.uid===uid;
  function clear(){generation++;chosen='';preview=null;checking=false;error='';onChange(null);}
  onMount(()=>{
    mounted=true;actor=auth?.currentUser?.uid??null;
    const stop=auth?onAuthStateChanged(auth,user=>{const uid=user?.uid??null;if(uid===actor)return;actor=uid;open=false;items=[];loading=false;clear();}):()=>{};
    return()=>{mounted=false;generation++;stop();};
  });
  $effect(()=>{if(seenReset===null){seenReset=resetToken;return;}if(resetToken!==seenReset){seenReset=resetToken;generation++;chosen='';preview=null;checking=false;loading=false;error='';}});
  $effect(()=>{if(!selection&&preview){preview=null;chosen='';generation++;checking=false;}});
  async function load(){
    if(disabled||!actor||auth?.currentUser?.uid!==actor)return;
    if(!functions){open=true;error='Saved photo service unavailable.';return;}
    open=true;loading=true;checking=false;error='';const uid=actor,stamp=++generation;
    try{const r=await httpsCallable(functions,'manageWhatsAppMedia')({action:'list'});if(!live(stamp,uid))return;const data=r.data as {media?:unknown[]};items=Array.isArray(data.media)?data.media.filter(imageIndex):[];}
    catch{if(live(stamp,uid))error='Could not load saved photos. Try again.';}
    finally{if(live(stamp,uid))loading=false;}
  }
  async function choose(id:string){
    if(disabled||!functions||!actor||auth?.currentUser?.uid!==actor)return;
    clear();if(!id||!items.some(x=>x.id===id))return;chosen=id;checking=true;
    const uid=actor,stamp=++generation;
    try{const r=await httpsCallable(functions,'manageWhatsAppMedia',{timeout:60000})({action:'previewImage',mediaId:id});if(!live(stamp,uid)||chosen!==id)return;const p=r.data as Preview;
      if(!p||p.id!==id||!imageType(p.mimeType)||typeof p.name!=='string'||!p.name||p.name.length>180||!Number.isSafeInteger(p.size)||p.size<=0||p.size>5*1024*1024||typeof p.digest!=='string'||!/^[a-f0-9]{64}$/.test(p.digest)||typeof p.base64!=='string'||p.base64.length!==Math.ceil(p.size/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(p.base64))throw Error('Invalid saved photo');
      // Update the bound parent reference only after the current private preview.
      onChange({mediaId:p.id,digest:p.digest,name:p.name,mimeType:p.mimeType});preview=p;
    }catch{if(live(stamp,uid))error='Unable to verify this saved photo. Select it again or use a new file.';}
    finally{if(live(stamp,uid))checking=false;}
  }
</script>
<div class="saved-template-image">
  <button type="button" onclick={load} disabled={disabled||loading||checking||!actor}>{loading?'Loading saved photos…':'Choose from saved photos'}</button>
  {#if open}
    {#if items.length}
      <label>Saved photo<select aria-label="Saved photo" value={chosen} onchange={e=>void choose(e.currentTarget.value)} disabled={disabled||loading}><option value="">Select photo</option>{#each items as item (item.id)}<option value={item.id}>{item.name}</option>{/each}</select></label>
    {:else if !loading&&!error}<small>No registered JPG/PNG photos available.</small>{/if}
    {#if checking}<small>Checking exact saved image…</small>{/if}
    {#if preview&&selection?.mediaId===preview.id&&selection.digest===preview.digest}
      <img src={'data:'+preview.mimeType+';base64,'+preview.base64} alt="Reviewed saved template photo"/>
      <small>Selected saved photo: {preview.name}</small>
      <button type="button" onclick={clear} disabled={disabled}>Remove saved photo</button>
    {/if}
    {#if error}<small role="alert">{error}</small>{/if}
  {/if}
</div>
<style>
 .saved-template-image{display:grid;gap:6px;min-width:0;margin:4px 0}.saved-template-image button,.saved-template-image select{min-height:36px;border:1px solid #cbdcd0;border-radius:8px;background:#fff;color:#28553a;padding:6px 9px;max-width:100%;font:inherit}.saved-template-image label{display:grid;gap:4px;min-width:0}.saved-template-image img{object-fit:contain;max-height:150px;max-width:100%;width:100%;border-radius:7px;background:#f1f6f2}.saved-template-image small{overflow-wrap:anywhere;color:#52695a}.saved-template-image [role=alert]{color:#a5372b}
 @media(max-width:600px){.saved-template-image button,.saved-template-image select{min-height:44px}}
</style>
