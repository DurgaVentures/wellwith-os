<script lang="ts">
  import {staffPortalLinksFor} from './staffPortalNavigation';
  import type {AppRole,ModuleKey} from '../../permissions/rbac';
  let {role,active,onNavigate}:{role:AppRole;active:ModuleKey;onNavigate:(key:ModuleKey)=>void}=$props();
  const links=$derived(staffPortalLinksFor(role));
</script>
<nav class="staff-workspace-nav" aria-label="Staff Portal navigation">
  {#each links as link (link.key)}
    <button type="button" aria-current={active===link.key?'page':undefined} onclick={()=>onNavigate(link.key)}>{link.key==='staffAttendance'?'← Staff Portal':link.label}</button>
  {/each}
</nav>
<style>
 .staff-workspace-nav{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;margin:0 0 12px;border:1px solid #dce4e1;border-radius:12px;background:#fff;min-width:0}
 button{border:1px solid #dce4e1;border-radius:8px;background:#fff;color:#24473a;padding:8px 10px;min-height:36px;font-size:12px;font-weight:600;white-space:normal;line-height:1.25;max-width:100%}
 button[aria-current=page]{background:#16553b;color:white;border-color:#16553b}
 @media(max-width:650px){.staff-workspace-nav{padding:6px;gap:4px;margin-bottom:8px}button{padding:7px 8px;min-height:36px}}
</style>
