<script lang="ts">
  type WorkspaceTab = 'leads' | 'followups' | 'post_sale' | 'telecaller' | 'team' | 'manager' | 'reports';
  type Props = {
    activeTab: WorkspaceTab;
    dueCount: number;
    unassignedCount: number;
    showTelecaller: boolean;
    showManagement: boolean;
    onSelect: (tab: WorkspaceTab) => void;
  };
  let { activeTab, dueCount, unassignedCount, showTelecaller, showManagement, onSelect }: Props = $props();
  const items: { id: WorkspaceTab; icon: string; title: string; description: string; manager?: boolean; telecaller?: boolean }[] = [
    { id: 'leads', icon: '◫', title: 'Leads', description: 'Pipeline & enquiries' },
    { id: 'followups', icon: '▦', title: 'Follow-ups', description: 'Calendar & agenda' },
    { id: 'post_sale', icon: '✓', title: 'Post-Sale', description: 'Invoice-linked customer care' },
    { id: 'telecaller', icon: '☎', title: 'My Workbench', description: 'Calling queue', telecaller: true },
    { id: 'team', icon: '♧', title: 'Team & Assignment', description: 'Ownership & workload', manager: true },
    { id: 'manager', icon: '▤', title: 'Manager Centre', description: 'Live operations', manager: true },
    { id: 'reports', icon: '▥', title: 'Reports & Quality', description: 'Analytics & governance', manager: true }
  ];
</script>

<nav class="crm-workspace-tabs crm-workspace-tabs-full" aria-label="CRM workspace">
  {#each items as item (item.id)}
    {#if (!item.manager || showManagement) && (!item.telecaller || showTelecaller)}
      <button
        type="button"
        class:active={activeTab === item.id}
        aria-pressed={activeTab === item.id}
        onclick={() => onSelect(item.id)}
      >
        <span class="tab-icon" aria-hidden="true">{item.icon}</span>
        <span class="tab-copy"><strong>{item.title}</strong><small>{item.description}</small></span>
        {#if item.id === 'followups' && dueCount > 0}
          <span class="tab-count" aria-label={`${dueCount} follow-ups need attention`}>{dueCount}</span>
        {:else if item.id === 'team' && unassignedCount > 0}
          <span class="tab-count" aria-label={`${unassignedCount} unassigned leads`}>{unassignedCount}</span>
        {/if}
      </button>
    {/if}
  {/each}
</nav>

<style>
  .crm-workspace-tabs{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:7px;margin:14px 0 18px;padding:6px;background:#f4f7f3;border:1px solid #e4ebe3;border-radius:12px}
  .crm-workspace-tabs>button{min-width:0;min-height:58px;display:flex;align-items:center;gap:9px;padding:9px 10px;border:1px solid transparent;border-radius:9px;background:transparent;color:#526357;text-align:left;cursor:pointer;transition:background .15s,border-color .15s,box-shadow .15s}
  .crm-workspace-tabs>button:hover{background:#fff;border-color:#e5ece4}
  .crm-workspace-tabs>button.active{background:#fff;border-color:#d8e5d9;color:#285b45;box-shadow:0 2px 7px rgba(24,59,38,.06)}
  .tab-icon{width:30px;height:30px;display:grid;place-items:center;flex:0 0 30px;border-radius:8px;background:#e8f0e8;color:#315d45;font-size:16px}
  .tab-copy{display:grid;gap:3px;min-width:0}.tab-copy strong{font-size:11px;font-weight:750;white-space:normal;line-height:1.25}.tab-copy small{font-size:9px;color:#849087;line-height:1.25}
  .tab-count{margin-left:auto;display:grid;place-items:center;flex:0 0 auto;min-width:21px;height:21px;padding:0 5px;border-radius:20px;background:#edf3ed;color:#315d45;font-size:10px;font-weight:800}
  @media(max-width:1250px){.crm-workspace-tabs{grid-template-columns:repeat(3,minmax(0,1fr))}}
  @media(max-width:700px){.crm-workspace-tabs{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}.crm-workspace-tabs>button{padding:8px;min-height:54px}.tab-copy small{font-size:8px}}
  @media(prefers-reduced-motion:reduce){.crm-workspace-tabs>button{transition:none}}
</style>
