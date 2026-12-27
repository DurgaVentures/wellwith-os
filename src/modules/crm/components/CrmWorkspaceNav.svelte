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
  type Group = 'queue' | 'team' | 'reports';
  const workItems: {id: WorkspaceTab; label: string; personal?: boolean}[] = [
    {id: 'leads', label: 'Leads'},
    {id: 'followups', label: 'Follow-ups'},
    {id: 'post_sale', label: 'Post-Sale'},
    {id: 'telecaller', label: 'My Workbench', personal: true}
  ];
  const managerItems: {id: WorkspaceTab; label: string}[] = [
    {id: 'team', label: 'Team & Assignment'},
    {id: 'manager', label: 'Manager Centre'}
  ];
  const group = $derived<Group>(activeTab === 'reports' ? 'reports' : activeTab === 'team' || activeTab === 'manager' ? 'team' : 'queue');
  const visibleWork = $derived(workItems.filter(item => !item.personal || showTelecaller));
  function selectGroup(next: Group) {
    if (next === group) return;
    if (next === 'queue') onSelect(showTelecaller ? 'telecaller' : 'leads');
    else if (showManagement) onSelect(next === 'team' ? 'team' : 'reports');
  }
</script>

<nav class="crm-workspace-nav" aria-label="CRM workspace">
  <div class="primary-nav" role="group" aria-label="Workspace views">
    <button type="button" class={group === 'queue' ? 'active' : ''} aria-pressed={group === 'queue'} onclick={() => selectGroup('queue')}>
      <span aria-hidden="true" class="icon">▤</span><span>Work Queue</span>{#if dueCount > 0}<span class="count" aria-label={`${dueCount} follow-ups need attention`}>{dueCount}</span>{/if}
    </button>
    {#if showManagement}
      <button type="button" class={group === 'team' ? 'active' : ''} aria-pressed={group === 'team'} onclick={() => selectGroup('team')}>
        <span aria-hidden="true" class="icon">♧</span><span>Team</span>{#if unassignedCount > 0}<span class="count" aria-label={`${unassignedCount} unassigned leads`}>{unassignedCount}</span>{/if}
      </button>
      <button type="button" class={group === 'reports' ? 'active' : ''} aria-pressed={group === 'reports'} onclick={() => selectGroup('reports')}>
        <span aria-hidden="true" class="icon">▥</span><span>Reports &amp; Quality</span>
      </button>
    {/if}
  </div>
  {#if group === 'queue'}
    <div class="secondary-nav" role="group" aria-label="Work queue views">
      {#each visibleWork as item (item.id)}
        <button type="button" class={activeTab === item.id ? 'selected' : ''} aria-pressed={activeTab === item.id} onclick={() => onSelect(item.id)}>{item.label}{#if item.id === 'followups' && dueCount > 0}<span class="sub-count">{dueCount}</span>{/if}</button>
      {/each}
    </div>
  {:else if group === 'team' && showManagement}
    <div class="secondary-nav" role="group" aria-label="Team views">
      {#each managerItems as item (item.id)}
        <button type="button" class={activeTab === item.id ? 'selected' : ''} aria-pressed={activeTab === item.id} onclick={() => onSelect(item.id)}>{item.label}{#if item.id === 'team' && unassignedCount > 0}<span class="sub-count">{unassignedCount}</span>{/if}</button>
      {/each}
    </div>
  {/if}
</nav>

<style>
  .crm-workspace-nav{box-sizing:border-box;display:grid;gap:6px;min-width:0;max-width:100%;padding:6px;margin:8px 0 12px;background:#f3f7f3;border:1px solid #dde9df;border-radius:12px}
  .primary-nav,.secondary-nav{display:flex;flex-wrap:wrap;gap:5px;min-width:0}
  button{box-sizing:border-box;min-width:0;max-width:100%;min-height:38px;display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid transparent;background:transparent;border-radius:8px;color:#496152;padding:7px 10px;cursor:pointer;font:inherit;font-size:12px;font-weight:700;text-align:center;overflow-wrap:anywhere}
  button:hover{background:#fff;color:#285b45}button:focus-visible{outline:2px solid #2b7553;outline-offset:2px}
  .primary-nav button{flex:1 1 130px}.primary-nav button.active{background:#285b45;color:#fff;border-color:#285b45;box-shadow:0 2px 6px #184a2e20}
  .icon{display:grid;place-items:center;flex:0 0 18px;font-size:15px;line-height:1}.count,.sub-count{font-size:10px;font-weight:800;display:inline-grid;place-items:center;min-width:19px;height:19px;padding:0 4px;border-radius:10px;background:#e4efe5;color:#285b45;white-space:nowrap}
  .primary-nav .active .count{background:#fff;color:#285b45}.secondary-nav{border-top:1px solid #dfe9e0;padding-top:5px}.secondary-nav button{background:white;border-color:#e0e9e1;min-height:36px;font-size:11px}.secondary-nav button.selected{color:#285b45;background:#deede2;border-color:#94b49d}
  @media(max-width:520px){.crm-workspace-nav{gap:5px;padding:5px;margin:7px 0 9px}.primary-nav button{flex:1 1 76px;font-size:11px;min-height:40px;padding:5px 4px;gap:3px}.primary-nav .icon{display:none}.secondary-nav button{flex:1 1 auto;min-height:38px;padding:5px 7px;font-size:11px}.count,.sub-count{height:17px;min-width:17px;padding:0 3px;font-size:9px}}
</style>
