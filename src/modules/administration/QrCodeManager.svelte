<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {QR_INSTALL_LINK,QR_MAP_LINK,QR_ID,dynamicQrLink,validateQrDestination} from '../../../functions/src/qr/destination';
 import {qrPng,qrDownload,qrPrint} from './qrImage';
 let {actorUid}:{actorUid:string}=$props();
 type Row={id:string;name:string;destination:string;active:boolean;revision:number;direct:boolean};
 type Request={action:'create'|'update';requestId:string;name:string;destination:string;active:boolean;id?:string;expectedRevision?:number};
 const fixed=[{name:'Install WELLWITH app',link:QR_INSTALL_LINK},{name:'Store location',link:QR_MAP_LINK}];
 let staticImages=$state<string[]>([]),rows=$state<Row[]>([]),nextCursor=$state<string|null>(null),selected=$state<Row|null>(null),preview=$state('');
 let name=$state(''),destination=$state(''),active=$state(true),busy=$state(false),loading=$state(false),error=$state(''),notice=$state(''),pending=$state<Request|null>(null),recoveryBlocked=$state(false);
 let disposed=false,generation=0;
 const uid=actorUid,key='wellwith.qr.pending.v1:'+uid;
 const same=(g:number)=>!disposed&&generation===g&&auth?.currentUser?.uid===uid&&actorUid===uid;
 const rpc=(data:any)=>{if(!functions||!auth?.currentUser||auth.currentUser.uid!==uid)throw Error('Your Super Admin session changed.');return httpsCallable(functions,'manageQrCodes') (data);};
 const valid=$derived(validateQrDestination(destination.trim()));
 function validatePending(f:any):f is Request{return !!f&&['create','update'].includes(f.action)&&typeof f.requestId==='string'&&typeof f.name==='string'&&!!validateQrDestination(f.destination)&&typeof f.active==='boolean'&&(f.action==='create'||QR_ID.test(f.id)&&Number.isSafeInteger(f.expectedRevision));}
 function restore(){try{const raw=sessionStorage.getItem(key);if(!raw)return;const p=JSON.parse(raw);if(!validatePending(p))throw Error();pending=p;notice='A previous QR save was not confirmed. Retry the same request before making another change.';}catch{recoveryBlocked=true;notice='QR save recovery is unavailable. Review existing QR records before trying again.';}}
 async function load(more=false){if(loading||!same(generation))return;const g=generation;loading=true;error='';try{const r=(await rpc({action:'list',cursor:more?nextCursor:null})).data as {records:Row[];nextCursor:string|null};if(!same(g))return;if(!Array.isArray(r.records)||r.records.some(x=>!QR_ID.test(x.id)))throw Error('Unable to verify QR records.');rows=more?[...rows,...r.records]:r.records;nextCursor=r.nextCursor; }catch(e){if(same(g))error=e instanceof Error?e.message:'Unable to load QR records.';}finally{if(same(g))loading=false;}}
 function choose(row:Row){if(busy||pending||recoveryBlocked)return;selected=row;name=row.name;destination=row.destination;active=row.active;preview=qrPng(dynamicQrLink(row.id));error='';notice='';}
 function newQr(){if(busy||pending||recoveryBlocked)return;selected=null;name='';destination='';active=true;preview='';error='';notice='';}
 function doPrint(png:string,title:string,link:string){try{qrPrint(png,title,link);}catch(e){error=e instanceof Error?e.message:'Unable to print.';}}
 function clearPending(){sessionStorage.removeItem(key);pending=null;}
 function clearRecovery(){if(!recoveryBlocked||busy||!window.confirm('Have you checked the QR list for the previous save? Clear only the local recovery marker?'))return;try{clearPending();recoveryBlocked=false;notice='Local recovery marker cleared. No QR record was changed.';}catch{error='Unable to clear local recovery.';}}
 async function save(){
  if(busy||recoveryBlocked||!same(generation))return;const g=generation;error='';notice='';
  if(!pending){if(!name.trim()||!valid){error='Enter a name and a valid public HTTPS destination.';return;}const p:Request={action:selected?'update':'create',requestId:crypto.randomUUID(),name:name.trim(),destination:valid.url,active,...(selected?{id:selected.id,expectedRevision:selected.revision}:{})};try{sessionStorage.setItem(key,JSON.stringify(p));pending=p;}catch{recoveryBlocked=true;error='Local recovery storage is unavailable. Nothing was saved.';return;}}
  const request=pending;busy=true;
  try{const r=(await rpc(request)).data as {saved:boolean;id:string;revision:number};if(!same(g))return;if(!r.saved||!QR_ID.test(r.id)||!Number.isSafeInteger(r.revision))throw Error('QR save outcome was not confirmed.');
   clearPending();const row:Row={id:r.id,revision:r.revision,name:request.name,destination:request.destination,active:request.active,direct:validateQrDestination(request.destination)?.direct===true};rows=[row,...rows.filter(x=>x.id!==row.id)];selected=row;name=row.name;destination=row.destination;active=row.active;preview=qrPng(dynamicQrLink(row.id));notice='QR saved. Its printed link never changes.';void load();
  }catch(e){if(!same(g))return;const code=(e as {code?:string})?.code;if(['functions/invalid-argument','functions/aborted','functions/not-found','functions/already-exists','functions/permission-denied','functions/unauthenticated'].includes(code??'')){try{clearPending();selected=null;preview='';void load();}catch{recoveryBlocked=true;}}error=(e instanceof Error?e.message:'QR save failed.')+(pending?' Retry this same saved request.':'');}
  finally{if(same(g))busy=false;}
 }
 onMount(()=>{staticImages=fixed.map(x=>qrPng(x.link));restore();void load();return()=>{disposed=true;generation++;};});
</script>

<section class="qr-workspace" aria-label="QR Code manager">
 <header><div><h2>QR Code</h2><p>Download or print your existing QR codes, or create an editable link.</p></div></header>
 <div class="static-cards">{#each fixed as item,i}<article class="qr-card"><div class="qr-head"><strong>{item.name}</strong><span class="badge">Fixed link</span></div>{#if staticImages[i]}<img class="qr-thumb" src={staticImages[i]} alt={item.name+' QR code'}/>{/if}<p class="qr-link">{item.link}</p><div class="qr-actions"><button type="button" disabled={!staticImages[i]} onclick={()=>qrDownload(staticImages[i],item.name)}>↓ PNG</button><button type="button" disabled={!staticImages[i]} onclick={()=>doPrint(staticImages[i],item.name,item.link)}>Print</button></div></article>{/each}</div>
 <div class="dynamic-heading"><div><h3>Dynamic QR codes</h3><p>Print once. Edit the destination whenever needed.</p></div><button class="primary" type="button" onclick={newQr} disabled={busy||!!pending||recoveryBlocked}>+ New QR</button></div>
 {#if notice}<p role="status" class="qr-message">{notice}</p>{/if}
 {#if error}<p role="alert" class="qr-message error">{error}</p>{/if}
 {#if recoveryBlocked}<button type="button" onclick={clearRecovery}>Clear local recovery after checking QR list</button>{/if}
 <div class="dynamic-grid"><section class="qr-card list"><div class="qr-head"><strong>Your QR codes</strong><button type="button" onclick={()=>load()} disabled={loading||busy}>Refresh</button></div>
 {#each rows as row (row.id)}<button type="button" class="dynamic-row" class:selected={selected?.id===row.id} onclick={()=>choose(row)} disabled={busy||!!pending||recoveryBlocked}><span><strong>{row.name}</strong><small>Revision {row.revision}</small></span><span class:inactive={!row.active} class="badge">{row.active?'Active':'Disabled'}</span></button>{:else}<p>{loading?'Loading QR codes…':'No dynamic QR codes yet.'}</p>{/each}
 {#if nextCursor}<button type="button" onclick={()=>load(true)} disabled={loading||busy}>Load more</button>{/if}</section>
 <section class="qr-card editor"><h3>{selected?'Edit QR code':'Create dynamic QR'}</h3><p>Use public HTTPS links only. Never include passwords, private information or access tokens.</p>
 <label>QR name<input bind:value={name} maxlength={80} disabled={busy||!!pending||recoveryBlocked}/></label><label>Destination link<input type="url" bind:value={destination} maxlength={2048} placeholder="https://…" disabled={busy||!!pending||recoveryBlocked}/></label>
 {#if valid}<small>{valid.direct?'Opens directly in the browser.':'Scanners will see an external-site confirmation for '+valid.hostname+'.'}</small>{/if}
 <label class="toggle"><input type="checkbox" bind:checked={active} disabled={busy||!!pending||recoveryBlocked}/> QR active</label>
 <button type="button" class="primary" onclick={save} disabled={busy||recoveryBlocked||(!pending&&(!name.trim()||!valid))}>{busy?'Saving…':pending?'Retry saved request':selected?'Save changes':'Create QR code'}</button>
 {#if selected&&preview}<div class="preview"><img class="qr-thumb" src={preview} alt={selected.name+' QR code'}/><strong>Permanent scan link</strong><p class="qr-link">{dynamicQrLink(selected.id)}</p><small>{selected.active?'Active':'Disabled'} · Revision {selected.revision}</small><div class="qr-actions"><button type="button" onclick={()=>qrDownload(preview,selected!.name)}>↓ PNG</button><button type="button" onclick={()=>doPrint(preview,selected!.name,dynamicQrLink(selected!.id))}>Print</button></div></div>{/if}
 </section></div>
</section>
<style>
 .qr-workspace{display:grid;gap:12px;color:#23372a;min-width:0}.qr-workspace h2,.qr-workspace h3{font-size:16px;margin:0}.qr-workspace p{font-size:12px;color:#5f7364;margin:4px 0;line-height:1.45;overflow-wrap:anywhere}.static-cards,.dynamic-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.qr-card{border:1px solid #dce8df;border-radius:13px;background:#fff;padding:12px;min-width:0;display:grid;align-content:start;gap:8px}.qr-head,.dynamic-heading,.dynamic-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}.qr-head strong{font-size:13px;overflow-wrap:anywhere}.badge{font-size:10px;color:#315d45;background:#e8f3e9;border-radius:20px;padding:5px 7px;white-space:nowrap}.inactive{color:#8d561b;background:#fff3dc}.qr-thumb{width:142px;height:142px;max-width:100%;image-rendering:pixelated;justify-self:center;object-fit:contain}.qr-link{overflow-wrap:anywhere;font-size:10px!important;color:#496953!important}.qr-actions{display:flex;gap:6px;flex-wrap:wrap}.qr-workspace button{min-height:44px;border:1px solid #dce8df;border-radius:10px;background:#f4f8f4;color:#315d45;padding:6px 10px;font-weight:700;font-size:12px;touch-action:manipulation}.qr-workspace button.primary{background:#315d45;color:#fff;border-color:#315d45}.qr-workspace button:disabled{opacity:.55;cursor:not-allowed}.qr-workspace button:focus-visible,.qr-workspace input:focus-visible{outline:2px solid #538466;outline-offset:2px}.dynamic-row{text-align:left;width:100%;background:#f8faf7!important}.dynamic-row.selected{border-color:#52815d;background:#eaf4ea!important}.dynamic-row>span:first-child{min-width:0;display:grid;gap:2px;overflow-wrap:anywhere}.dynamic-row small,.editor small{font-size:11px;color:#627469}.editor label{display:grid;gap:4px;font-size:12px;font-weight:650;min-width:0}.editor input:not([type=checkbox]){width:100%;min-height:44px;border:1px solid #dce8df;border-radius:9px;padding:8px;font:inherit;min-width:0}.editor .toggle{display:flex;align-items:center;min-height:44px;gap:8px}.editor input[type=checkbox]{width:20px;height:20px}.preview{display:grid;gap:6px;border-top:1px solid #dce8df;padding-top:10px;min-width:0}.qr-message{padding:8px 10px;background:#edf6ed;border-radius:9px}.qr-message.error{background:#fff1dc;color:#86551c}.dynamic-heading{flex-wrap:wrap}
 @media(max-width:660px){.static-cards,.dynamic-grid{grid-template-columns:minmax(0,1fr)}.qr-card{padding:10px}.qr-thumb{width:130px;height:130px}}
</style>
