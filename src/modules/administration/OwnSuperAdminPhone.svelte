<script lang="ts">
  import {httpsCallable} from 'firebase/functions';
  import {auth,functions} from '../../services/firebase/client';
  let {actorUid,disabled=false}:{actorUid:string;disabled?:boolean}=$props();
  type ReadResult={phone:string;revision:string;hasAlias:boolean};
  type SaveRequest={operation:'own_phone_save';phone:string;expectedRevision:string;requestId:string};
  let open=$state(false),busy=$state(false),old=$state<ReadResult|null>(null),value=$state(''),error=$state(''),notice=$state('');
  let pending=$state<SaveRequest|null>(null);
  const valid=$derived(/^\+?91[6-9]\d{9}$|^[6-9]\d{9}$/.test(value.replace(/[ ()-]/g,'')));
  const canonical=(s:string)=>{const p=s.replace(/\D/g,'');return p.length===12?p:p.length===10?'91'+p:'';};
  const dirty=$derived(Boolean(old&&valid&&canonical(value)!==canonical(old.phone)));
  const current=()=>!!functions&&auth?.currentUser?.uid===actorUid;
  const describe=(e:unknown)=>{const x=e as {message?:unknown};return typeof x?.message==='string'?x.message:'Unable to check your profile. Try again.';};
  const businessFailure=(e:unknown)=>['functions/invalid-argument','functions/permission-denied','functions/unauthenticated','functions/failed-precondition','functions/already-exists'].includes(String((e as {code?:unknown})?.code??''));
  async function readProfile(){
    if(!current()||busy||disabled||pending)return;
    open=true;busy=true;error='';notice='';old=null;value='';
    try{
      const r=await httpsCallable<{operation:'own_phone_read'},ReadResult>(functions!,'manageStaffProfiles')({operation:'own_phone_read'});
      if(!current())return;
      if(!r.data||typeof r.data.phone!=='string'||!/^[a-f0-9]{64}$/.test(r.data.revision))throw Error('Your profile could not be verified.');
      old=r.data;value=r.data.phone;
    }catch(e){if(current())error=describe(e);}
    finally{busy=false;}
  }
  async function save(){
    if(!current()||busy||disabled||!old||(!dirty&&!pending))return;
    busy=true;error='';notice='';
    pending??={operation:'own_phone_save',phone:value,expectedRevision:old.revision,requestId:crypto.randomUUID()};
    try{
      const r=await httpsCallable<SaveRequest,{saved:boolean}>(functions!,'manageStaffProfiles')({...pending});
      if(!current())return;
      if(r.data?.saved!==true)throw Error('Save response unavailable. Retry the same request.');
      pending=null;busy=false;await readProfile();if(current()&&old)notice='Your WhatsApp number is saved. You can now verify it from Broadcast Centre.';
    }catch(e){if(current()){error=describe(e);if(businessFailure(e))pending=null;}}
    finally{busy=false;}
  }
</script>
<section class="own-phone" aria-label="My WhatsApp number">
  <div class="own-head"><div><h2>My WhatsApp number</h2><p>Used only to verify your own-number tests. Your role and access stay unchanged.</p></div>
    {#if !open}<button class="secondary" onclick={readProfile} {disabled}>Edit my number</button>{/if}
  </div>
  {#if open}
    {#if old}<label for="own-whatsapp-number">My personal WhatsApp mobile number</label>
      <div class="own-form"><input id="own-whatsapp-number" type="tel" inputmode="tel" autocomplete="tel" placeholder="+91 98765 43210" maxlength="30" bind:value disabled={busy||disabled||!!pending}/><button class="primary" onclick={save} disabled={busy||disabled||(!dirty&&!pending)}>{pending?'Retry save':'Save my number'}</button></div>
      {#if old.hasAlias}<p>Your existing matching mobile fields will be kept in sync.</p>{/if}
      <p>Use your own WhatsApp number, not the business API number. If your login already has a linked phone, use that same number.</p>
    {/if}
    {#if busy}<p role="status">Checking your profile…</p>{/if}
    {#if error}<p role="alert" class="own-error">{error}</p>{/if}
    {#if notice}<p role="status" class="own-notice">{notice}</p>{/if}
    <button class="secondary" onclick={readProfile} disabled={busy||disabled||!!pending}>Refresh my number</button>
    <button class="secondary" onclick={()=>{open=false;old=null;value='';error='';notice='';}} disabled={busy||disabled||!!pending}>Close</button>
  {/if}
</section>
<style>
.own-phone{margin:0 0 14px;padding:14px;border:1px solid #e9dbc9;border-radius:12px;background:#fffaf5;max-width:100%;box-sizing:border-box}
.own-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h2{font-size:16px;margin:0 0 4px;color:#292524}p{font-size:12px;line-height:1.5;margin:5px 0 8px;color:#57534e}label{font-size:12px;font-weight:700;display:block;margin:12px 0 6px}
.own-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
input{min-width:0;max-width:100%;flex:1 1 220px;height:44px;box-sizing:border-box;border:1px solid #d6c4b3;border-radius:8px;padding:8px 10px;background:white;color:#292524;font:inherit}
button{min-height:44px;max-width:100%;white-space:normal}.own-error{color:#9a3412;font-weight:700}.own-notice{color:#166534;font-weight:700}
</style>