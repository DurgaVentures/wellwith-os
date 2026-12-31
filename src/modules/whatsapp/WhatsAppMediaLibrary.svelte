<script lang="ts">
  import { app, auth, functions } from '../../services/firebase/client';
  import { getAuth } from 'firebase/auth';
  import { getStorage, ref, uploadBytesResumable } from 'firebase/storage';
  import { httpsCallable } from 'firebase/functions';
  import { inspectWhatsAppImage } from './whatsappImageFile';

  type MediaItem = { id: string; name: string; mimeType: string; size: number; category: string; createdAt: string; uploadedByName: string };
  let { recipient, onSent, disabled = false }: { recipient: string; onSent?: () => void; disabled?: boolean } = $props();
  let open = $state(false);
  let items = $state<MediaItem[]>([]);
  let loading = $state(false);
  let uploading = $state(false);
  let sendingId = $state('');
  let progress = $state(0);
  let error = $state('');
  let notice = $state('');
  let search = $state('');
  let category = $state('Product Demo');
  let caption = $state('');
  let selectedId = $state('');
  let imageUploadStatus=$state('');
  let pendingImage:{uid:string;name:string;mimeType:string;base64:string;category:string;requestId:string}|null=null;
  let pendingVideo:{uid:string;name:string;base64:string;category:string;requestId:string}|null=null;
  async function readVideoBase64(file:File):Promise<string>{
    if(!/\.mp4$/i.test(file.name)||(file.type&&file.type!=='video/mp4')||file.size<=0||file.size>16*1024*1024)throw Error('Choose an actual MP4 video up to 16 MB.');
    const bytes=new Uint8Array(await file.slice(0,264).arrayBuffer()),view=new DataView(bytes.buffer);
    if(bytes.length<24||String.fromCharCode(...bytes.subarray(4,8))!=='ftyp')throw Error('Choose an actual MP4 video.');
    const n=view.getUint32(0);if(n<16||n>Math.min(256,bytes.length-8)||(n-16)%4!==0)throw Error('Choose an actual MP4 video.');
    return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(Error('Could not read the selected video.'));reader.onabort=reader.onerror;reader.onload=()=>{const result=String(reader.result??''),at=result.indexOf(';base64,');if(at<0)reject(Error('Could not read the selected video.'));else resolve(result.slice(at+8));};reader.readAsDataURL(file);});
  }
  const categories = ['Product Demo', 'Product Benefits', 'Usage Instructions', 'Catalogue', 'Offers', 'General'];
  const visibleItems = $derived(items.filter(item => {
    const term = search.trim().toLowerCase();
    return !term || item.name.toLowerCase().includes(term) || item.category.toLowerCase().includes(term);
  }));
  const formatSize = (bytes: number) => bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';

  async function load() {
    if (!functions) return;
    loading = true; error = '';
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppMedia')({ action: 'list' });
      items = ((result.data as any).media ?? []) as MediaItem[];
    } catch (e) { error = e instanceof Error ? e.message : 'Could not load saved media.'; }
    finally { loading = false; }
  }

  async function uploadFile(event: Event) {
    const input=event.currentTarget as HTMLInputElement,file=input.files?.[0];
    if(!file||!app||!functions||uploading)return;
    const uid=auth?.currentUser?.uid??getAuth(app).currentUser?.uid;
    if(!uid){error='Sign in again before uploading media.';input.value='';return;}
    uploading=true;progress=0;error='';notice='';imageUploadStatus='Checking selected file…';const chosenCategory=category;
    try{
      if(file.type==='video/mp4'||/\.mp4$/i.test(file.name)){
        const base64=await readVideoBase64(file);
        if((auth?.currentUser?.uid??getAuth(app).currentUser?.uid)!==uid)return;
        if(!pendingVideo||pendingVideo.uid!==uid||pendingVideo.name!==file.name||pendingVideo.base64!==base64||pendingVideo.category!==chosenCategory)pendingVideo={uid,name:file.name,base64,category:chosenCategory,requestId:crypto.randomUUID()};
        imageUploadStatus='Saving video securely to the media library…';
        const result=(await httpsCallable(functions,'manageWhatsAppMedia',{timeout:150000})({action:'uploadVideo',requestId:pendingVideo.requestId,name:file.name,mimeType:'video/mp4',base64,category:chosenCategory})).data as {id?:string;saved?:boolean};
        if((auth?.currentUser?.uid??getAuth(app).currentUser?.uid)!==uid)return;
        if(result.saved!==true||!result.id)throw Error('Video saving was not confirmed. Select the same file to retry.');
        pendingVideo=null;progress=100;notice='Saved to the shared WhatsApp media library.';await load();return;
      }
      const image=await inspectWhatsAppImage(file);
      if((auth?.currentUser?.uid??getAuth(app).currentUser?.uid)!==uid)return;
      if(image){
        if(!pendingImage||pendingImage.uid!==uid||pendingImage.name!==image.name||pendingImage.mimeType!==image.mimeType||pendingImage.base64!==image.base64||pendingImage.category!==chosenCategory)pendingImage={uid,name:image.name,mimeType:image.mimeType,base64:image.base64,category:chosenCategory,requestId:crypto.randomUUID()};
        imageUploadStatus='Saving image securely to the media library…';
        const result=(await httpsCallable(functions,'manageWhatsAppMedia',{timeout:120000})({action:'uploadImage',requestId:pendingImage.requestId,name:image.name,mimeType:image.mimeType,base64:image.base64,category:chosenCategory})).data as {id?:string;saved?:boolean};
        if((auth?.currentUser?.uid??getAuth(app).currentUser?.uid)!==uid)return;
        if(result.saved!==true||!result.id)throw Error('Image saving was not confirmed. Select the same file to retry.');
        pendingImage=null;progress=100;notice='Saved to the shared WhatsApp media library.';await load();return;
      }
      if(!file.type||file.type.startsWith('image/')||/\.(jpe?g|png|heic|heif)$/i.test(file.name)){error=file.size>5*1024*1024?'Image exceeds 5 MB. Choose a smaller JPG or PNG.':'Choose an actual JPG or PNG. Export iPhone HEIC as JPEG first.';return;}
      const allowed:Record<string,number>={'video/mp4':16*1024*1024,'video/3gpp':16*1024*1024,'application/pdf':100*1024*1024,'application/msword':100*1024*1024,'application/vnd.openxmlformats-officedocument.wordprocessingml.document':100*1024*1024,'application/vnd.ms-excel':100*1024*1024,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':100*1024*1024,'text/plain':100*1024*1024};
      const max=allowed[file.type];if(!max){error='Supported files: JPG, PNG, MP4, 3GPP, PDF, Word, Excel and TXT.';return;}
      if(file.size<=0||file.size>max){error='File is too large. Maximum for this type is '+formatSize(max)+'.';return;}
      const safeName=file.name.replace(/[^a-zA-Z0-9._ -]/g,'_').slice(0,180),path='whatsappMedia/'+uid+'/'+crypto.randomUUID()+'-'+safeName;
      imageUploadStatus='';const task=uploadBytesResumable(ref(getStorage(app),path),file,{contentType:file.type,customMetadata:{originalName:safeName}});
      await new Promise<void>((resolve,reject)=>task.on('state_changed',snapshot=>{progress=Math.round(snapshot.bytesTransferred/snapshot.totalBytes*100);},reject,resolve));
      if((auth?.currentUser?.uid??getAuth(app).currentUser?.uid)!==uid)return;
      await httpsCallable(functions,'manageWhatsAppMedia')({action:'register',storagePath:path,name:safeName,category:chosenCategory});
      notice='Saved to the shared WhatsApp media library.';await load();
    }catch(e){if((auth?.currentUser?.uid??getAuth(app).currentUser?.uid)===uid){const code=(e as {code?:unknown})?.code,message=e instanceof Error?e.message:'';error=code==='functions/permission-denied'?'Your current role is not authorized to upload WhatsApp media.':(message.includes('Private image storage access denied.')||message.includes('Private video storage access denied.'))?'Secure media server lacks private storage access.':(message.includes('Private image storage could not be verified.')||message.includes('Private video storage could not be verified.'))?'Secure media storage could not be verified. Select the same file to retry.':e instanceof Error?e.message:'Upload not confirmed; no message was sent.';}}
    finally{uploading=false;imageUploadStatus='';input.value='';}
  }

  async function send(item: MediaItem) {
    if (!functions || sendingId) return;
    sendingId = item.id; error = ''; notice = '';
    try {
      await httpsCallable(functions, 'manageWhatsAppMedia')({ action: 'send', mediaId: item.id, to: recipient, caption: caption.trim() });
      caption = ''; notice = 'Media sent to WhatsApp.'; onSent?.();
    } catch (e) { error = e instanceof Error ? e.message : 'Media could not be sent.'; }
    finally { sendingId = ''; }
  }

  async function remove(item: MediaItem) {
    if (!functions || !window.confirm(`Delete "${item.name}" from the shared media library?`)) return;
    try {
      await httpsCallable(functions, 'manageWhatsAppMedia')({ action: 'delete', mediaId: item.id });
      items = items.filter(entry => entry.id !== item.id);
      if (selectedId === item.id) selectedId = '';
    } catch (e) { error = e instanceof Error ? e.message : 'Could not delete media.'; }
  }
</script>

<div class="media-entry">
  <button type="button" class="media-open" disabled={disabled} onclick={() => { open = !open; if (open) void load(); }}>＋ Media library</button>
  {#if open}
    <section class="media-panel" aria-label="WhatsApp media library">
      <header><strong>Saved media library</strong><button type="button" class="close" onclick={() => open = false}>Close</button></header>
      <div class="upload-row">
        <select bind:value={category} aria-label="Media category">{#each categories as value}<option value={value}>{value}</option>{/each}</select>
        <label class="upload-button">＋ Upload & save<input type="file" accept="image/jpeg,image/png,video/mp4,video/3gpp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain" onchange={uploadFile} disabled={uploading}/></label>
      </div>
      {#if uploading}<div class="progress"><span style="width:{progress}%"></span></div><small role="status">{imageUploadStatus||'Uploading… '+progress+'%'}</small>{/if}
      <input class="search" bind:value={search} placeholder="Search saved videos, photos and documents…" />
      <input class="caption" bind:value={caption} maxlength="1024" placeholder="Optional caption for the selected media…" />
      {#if error}<p class="error">{error}</p>{/if}
      {#if notice}<p class="notice">{notice}</p>{/if}
      <div class="media-list">
        {#if loading}<p>Loading library…</p>
        {:else if !visibleItems.length}<p>No saved media yet. Upload a video, image or document.</p>
        {:else}
          {#each visibleItems as item (item.id)}
            <article class="media-item" class:selected={selectedId === item.id}>
              <button type="button" class="media-info" onclick={() => selectedId = item.id}>
                <span class="media-icon">{item.mimeType.startsWith('video/') ? '▶' : item.mimeType.startsWith('image/') ? '▧' : 'PDF'}</span>
                <span><strong>{item.name}</strong><small>{item.category} · {formatSize(item.size)} · {item.uploadedByName}</small></span>
              </button>
              <button type="button" class="send" onclick={() => void send(item)} disabled={!!sendingId}>{sendingId === item.id ? 'Sending…' : 'Send'}</button>
              <button type="button" class="delete" onclick={() => void remove(item)} aria-label="Delete saved media">×</button>
            </article>
          {/each}
        {/if}
      </div>
      <small class="limits">WhatsApp limits: images 5 MB · videos 16 MB · documents 100 MB. Actual delivery is subject to Meta's supported formats and messaging rules.</small>
    </section>
  {/if}
</div>

<style>
  .media-entry{position:relative;flex:0 0 auto}.media-open{border:1px solid #d9e1d6;background:#f7faf5;color:#344b35;border-radius:9px;padding:10px 12px;font-weight:650;white-space:nowrap;cursor:pointer}.media-panel{position:absolute;bottom:calc(100% + 10px);left:0;width:min(440px,calc(100vw - 36px));max-height:min(70dvh,620px);overflow:auto;z-index:1200;background:white;border:1px solid #dfe6dd;border-radius:14px;box-shadow:0 10px 35px #17211b30;padding:13px;display:grid;gap:10px;color:#243327}.media-panel header{display:flex;justify-content:space-between;align-items:center}.close,.delete{border:0;background:transparent;color:#667365;cursor:pointer}.upload-row{display:flex;gap:8px}.upload-row select,.search,.caption{min-width:0;width:100%;box-sizing:border-box;border:1px solid #dfe6dd;border-radius:8px;padding:9px;font:inherit;font-size:12px}.upload-row select{flex:1}.upload-button{position:relative;display:inline-flex;align-items:center;background:#344b35;color:white;border-radius:8px;padding:9px 11px;font-size:12px;font-weight:650;white-space:nowrap;cursor:pointer}.upload-button input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}.progress{height:5px;background:#edf1eb;border-radius:8px;overflow:hidden}.progress span{display:block;height:100%;background:#477a4d}.media-list{display:grid;gap:6px;max-height:290px;overflow:auto}.media-item{display:flex;align-items:center;gap:7px;border:1px solid #edf0eb;border-radius:9px;padding:8px}.media-item.selected{border-color:#8eaa87;background:#f4f8f2}.media-info{display:flex;align-items:center;gap:8px;min-width:0;flex:1;text-align:left;border:0;background:transparent;color:inherit}.media-info span:last-child{display:grid;gap:3px;min-width:0}.media-info strong{font-size:12px;overflow-wrap:anywhere}.media-info small,.limits{font-size:10px;color:#748071}.media-icon{width:32px;height:32px;display:grid;place-items:center;border-radius:8px;background:#edf3e9;color:#344b35;font-size:12px;font-weight:700;flex:none}.send{border:0;border-radius:7px;background:#344b35;color:white;padding:7px 10px;font-size:11px;font-weight:650}.send:disabled{opacity:.6}.delete{font-size:18px}.error,.notice{margin:0;font-size:11px;color:#a33}.notice{color:#34703b}.limits{line-height:1.4}.media-panel>small{color:#687667;font-size:10px}
  /* Compact icon-only launcher; scoped here because this button belongs to this component. */
  .media-open{width:40px;height:40px;min-width:40px;display:inline-grid;place-items:center;padding:0!important;border-radius:11px!important;font-size:0!important;line-height:1;background:#f0f5ed!important;color:#315238!important;border:1px solid #dce7d8!important}
  .media-open::before{content:"＋";font-size:24px;font-weight:400;line-height:1}
  .media-open:hover{background:#e7f0e3!important;border-color:#c8d8c2!important}
</style>