<script lang="ts">
 import {Handle,Position,useUpdateNodeInternals} from '@xyflow/svelte';
 import {tick} from 'svelte';
 import {interactivePorts} from '../../../functions/src/whatsapp/automationInteractiveModel';
 import {CHECKOUT_QUOTE_KIND} from '../../../functions/src/whatsapp/automationCheckoutModel';
 import {ports,palette,type WorkflowNode} from '../../../functions/src/whatsapp/automationWorkflowModel';
 let {id,data,type,selected=false}:{id:string;data:WorkflowNode['data'];type:WorkflowNode['type'];selected?:boolean}=$props();
 let output=$derived(data.kind==='whatsapp.interactive'?interactivePorts(data.config):ports({id,data,type,position:{x:0,y:0}}).map(id=>({id,label:data.kind===CHECKOUT_QUOTE_KIND?(id==='button:confirm_order'?'Confirm Order':id==='button:edit_address'?'Edit Address':'Main Menu'):id})));
 const updateNodeInternals=useUpdateNodeInternals();$effect(()=>{const portIds=output.map(p=>p.id+':'+p.label).join('|');void portIds;void tick().then(()=>updateNodeInternals(id));});
 const label=$derived(palette.find(p=>p[1]===data.kind)?.[2]??data.kind);
</script>
<div class="published-node" class:selected>
 {#if type!=='trigger'}<Handle type="target" position={Position.Left} id="in" isConnectable={false}/>{/if}
 <small>{type}</small><strong>{label}</strong><span>Published · read only</span>
 {#each output as port (port.id)}<div class="port">{port.label}<Handle type="source" position={Position.Right} id={port.id} style="top:50%" isConnectable={false}/></div>{/each}
</div>
<style>.published-node{width:176px;min-height:78px;padding:10px;border:1px solid #fed7aa;border-radius:10px;background:#fff7ed;color:#292524;display:grid;gap:4px;box-shadow:0 3px 10px #29252412}.published-node.selected{outline:2px solid #c2410c}.published-node small{font-size:10px;text-transform:uppercase;color:#9a3412;font-weight:700}.published-node strong{font-size:13px;overflow-wrap:anywhere}.published-node span{font-size:10px;color:#78716c}.port{position:relative;font-size:10px;text-align:right;color:#9a3412;padding:3px 5px 3px 0;overflow-wrap:anywhere}.published-node :global(.svelte-flow__handle){background:#c2410c;width:11px;height:11px;border:2px solid #fff7ed}</style>
