<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {functions,auth} from '../../services/firebase/client';
 import {WORKSPACES,WORKSPACE_LINKS} from '../../app/workspaceNavigation';
 import {ROLE_LABELS,canAccessModule,type AppRole} from '../../permissions/rbac';
 import {FEATURE_INVENTORY} from '../../permissions/featureInventory';
 import {FEATURE_DEFINITIONS,featureCeiling,evaluateFeatures,type FeatureKey,type FeatureOverrides,type FeatureValues} from '../../../functions/src/administration/featureAccessModel';
 type User={uid:string;displayName:string;role:string;status:string};
 type Policy={kind:'role'|'user';target:string;role:AppRole;revision:number;values:FeatureOverrides;roleValues:FeatureOverrides;features:FeatureValues};
 let {users,actorUid}:{users:User[];actorUid:string}=$props();
 let kind=$state<'role'|'user'>('role'),role=$state<AppRole>('cashier'),uid=$state(''),search=$state(''),onlyConfigurable=$state(false);
 let policy=$state<Policy|null>(null),loading=$state(false),saving=$state(false),message=$state(''),error=$state(''),generation=0;
 const activeUsers=$derived(users.filter(u=>u.status==='active'&&u.uid));
 const target=$derived(kind==='role'?role:uid);
 const selectedRole=$derived(kind==='role'?role:activeUsers.find(u=>u.uid===uid)?.role||'');
 const groups=$derived(WORKSPACES.map(g=>({...g,items:WORKSPACE_LINKS.filter(l=>l.group===g.label).map(l=>({...l,features:FEATURE_INVENTORY[l.key].filter(f=>!onlyConfigurable||f.key)})).filter(l=>l.features.length&&(!search.trim()||(l.label+' '+l.features.map(f=>f.label).join(' ')).toLowerCase().includes(search.trim().toLowerCase())))})).filter(g=>g.items.length));
 function checked(key:FeatureKey){if(!policy)return false;return policy.values[key]??(kind==='user'?policy.roleValues[key]:undefined)??FEATURE_DEFINITIONS[key].defaultOn;}
 function callable(){if(!functions||auth?.currentUser?.uid!==actorUid)throw Error('Sign in again to manage access.');return httpsCallable(functions,'manageStaffFeaturePolicies');}
 async function refresh(){
  const token=++generation,requestedKind=kind,requestedTarget=target;policy=null;message='';error='';loading=true;
  if(!requestedTarget){loading=false;return;}
  try{const r=await callable()({operation:'read',kind:requestedKind,target:requestedTarget});if(token===generation&&auth?.currentUser?.uid===actorUid)policy=r.data as Policy;}
  catch(e){if(token===generation)error=e instanceof Error?e.message:'Could not load access.';}
  finally{if(token===generation)loading=false;}
 }
 async function toggle(key:FeatureKey,value:boolean|null){
  const current=policy;
  if(!current||saving||current.kind!==kind||current.target!==target||!featureCeiling(current.role,key))return;
  const token= generation;saving=true;message='';error='';
  try{
   const r=await callable()({operation:'save',kind,target,role:current.role,key,value,expectedRevision:current.revision,requestId:crypto.randomUUID()});
   if(token===generation&&auth?.currentUser?.uid===actorUid){policy=r.data as Policy;message='Access updated.';}
  }catch(e){if(token===generation){error=e instanceof Error?e.message:'Access was not saved.';policy=null;}}
  finally{saving=false;}
 }
 $effect(()=>{void [kind,target,actorUid];void refresh();return()=>{generation++;};});
</script>
<section class="panel feature-matrix">
 <header><div><h2>Module Manager</h2><p>Role defaults and individual staff access. Four secured controls are editable; existing actions retain their verified role checks.</p></div><span class="badge">Access foundation</span></header>
 <div class="mode" aria-label="Choose access policy"><button type="button" class:chosen={kind==='role'} onclick={()=>kind='role'} disabled={saving}>By role</button><button type="button" class:chosen={kind==='user'} onclick={()=>{kind='user';if(!uid)uid=activeUsers[0]?.uid??'';}} disabled={saving}>By staff</button></div>
 <div class="filters">
  {#if kind==='role'}<label>Role<select aria-label="Feature role" bind:value={role} disabled={saving}>{#each Object.entries(ROLE_LABELS) as [value,label]}<option value={value}>{label}</option>{/each}</select></label>
  {:else}<label>Active staff member<select aria-label="Active staff member" bind:value={uid} disabled={saving}><option value="">Choose staff</option>{#each activeUsers as user(user.uid)}<option value={user.uid}>{user.displayName} · {ROLE_LABELS[user.role as AppRole]??user.role}</option>{/each}</select></label>{/if}
  <label>Find a module or action<input aria-label="Find a module or action" type="search" bind:value={search} placeholder="Search features…"/></label>
  <label class="filter-check"><input type="checkbox" bind:checked={onlyConfigurable}/> Editable controls only</label>
 </div>
 <div class="explain"><strong>How access works</strong><p>Individual access can inherit the role, explicitly allow or deny within its existing safe role ceiling. A dependent feature stays unavailable while a required feature is disabled. No other checkbox is automatically changed. Existing invoice, customer, stock, finance and administration authority is not expanded or revoked by the new controls.</p></div>
 {#if loading}<p role="status">Loading current access…</p>{/if}
 {#if error}<p class="err" role="alert">{error} <button type="button" onclick={refresh} disabled={saving}>Refresh</button></p>{/if}
 {#if message}<p role="status">{message}</p>{/if}
 {#each groups as group(group.label)}
 <details open={onlyConfigurable||!!search.trim()} class="group"><summary><strong>{group.icon} &nbsp;{group.label}</strong><small>{group.items.length} modules</small></summary>
 {#each group.items as item(item.key)}
  <div class="module"><div class="module-heading"><strong>{item.label}</strong><small>{canAccessModule(selectedRole,item.key)?'Existing module enabled':'Not in existing role navigation'}</small></div>
   {#each item.features as feature(feature.label)}
    {#if feature.key}
    {@const key=feature.key}
    {@const ceiling=featureCeiling(selectedRole,key)}
    <div class="feature"><label class="check"><input aria-label={feature.label} type="checkbox" checked={checked(key)&&ceiling} disabled={!policy||!ceiling||saving} onchange={(e)=>toggle(key,e.currentTarget.checked)}/><span><strong>{feature.label}</strong><small>Requires: {feature.required}</small></span></label><div class="result"><span class:off={!policy?.features[key]}>{!ceiling?'Role ceiling':policy?.features[key]?'Available':'Unavailable'}</span>{#if policy&&policy.values[key]!==undefined&&ceiling}<button type="button" disabled={saving} onclick={()=>toggle(key,null)}>Inherit</button>{:else if kind==='user'&&ceiling}<small>Inherits role</small>{/if}</div></div>
    {:else}
    <div class="feature fixed"><span><strong>{feature.label}</strong><small>Requires: {feature.required}</small></span><small>Fixed · existing checks</small></div>
    {/if}
   {/each}
  </div>
 {/each}
 </details>
 {:else}<p>No matching modules.</p>{/each}
</section>
<style>
 .feature-matrix{padding:clamp(12px,2vw,24px);color:#292524}header,.module-heading,.feature,.group summary,.filters,.mode{display:flex;gap:12px;align-items:center;justify-content:space-between}header h2{margin:0;font-size:1.2rem}header p,.explain p{margin:.4rem 0;color:#57534e;font-size:.87rem}.badge,.result span{padding:5px 8px;border-radius:999px;background:#ffedd5;color:#9a3412;font-size:.73rem;white-space:nowrap}.mode{justify-content:flex-start;margin:16px 0 12px}.mode button,.result button,.err button{border:1px solid #d6d3d1;border-radius:8px;padding:8px 12px;background:white;color:#44403c;cursor:pointer}.mode .chosen{background:#c2410c;color:white;border-color:#c2410c}.filters{flex-wrap:wrap;justify-content:flex-start}.filters label{font-weight:600;font-size:.8rem;display:grid;gap:5px;flex:1 1 180px}.filters input[type=search],.filters select{width:100%;min-width:0;padding:9px;border:1px solid #d6d3d1;border-radius:8px;background:white}.filters .filter-check{display:flex;align-items:center;flex:1 1 200px}.explain{background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;margin:12px 0;padding:10px}.group{border:1px solid #e7e5e4;border-radius:10px;margin:8px 0;overflow:hidden}.group summary{padding:13px;background:#fafaf9;cursor:pointer}.group summary small,.module-heading small,.feature small{color:#78716c}.module{padding:9px 12px 4px}.module+.module{border-top:1px solid #e7e5e4}.module-heading{padding:6px 0}.feature{padding:9px 0;border-top:1px solid #f5f5f4;font-size:.84rem}.feature strong,.feature small{display:block}.feature small{font-size:.73rem;margin-top:4px}.feature .check{display:flex;align-items:center;gap:10px;cursor:pointer}.feature input{accent-color:#c2410c;width:18px;height:18px;flex-shrink:0}.result{display:flex;align-items:flex-end;flex-direction:column;gap:4px;flex-shrink:0}.result .off{background:#f5f5f4;color:#57534e}.fixed{opacity:.82}.err{color:#b91c1c}.result button{font-size:.73rem;padding:4px 8px}button:disabled{opacity:.5;cursor:not-allowed}@media(max-width:520px){header{align-items:start}.badge{white-space:normal;text-align:center}.module-heading{align-items:start}.module-heading small{text-align:right;max-width:40%}.feature{align-items:start}.feature.fixed small{max-width:100px}.filters{gap:8px}}
</style>
