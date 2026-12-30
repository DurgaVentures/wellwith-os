<script lang="ts">
 import {Handle,Position} from '@xyflow/svelte';
 import {ports,palette,type WorkflowNode} from '../../../functions/src/whatsapp/automationWorkflowModel';
 let {id,data,type,selected=false}:{id:string;data:WorkflowNode['data'];type:WorkflowNode['type'];selected?:boolean}=$props();
 let output=$derived(ports({id,data,type,position:{x:0,y:0}}));
 let label=$derived(palette.find(p=>p[1]===data.kind)?.[2]??data.kind);
</script>
<div class="flow-node" class:selected>
 {#if type!=='trigger'}<Handle type="target" position={Position.Left} id="in"/>{/if}
 <small>{type}</small><strong>{label}</strong><span>Draft · preview only</span>
 {#each output as port,i}<div class="port">{port.startsWith('button:')?port.slice(7):port}<Handle type="source" position={Position.Right} id={port} style={'top:'+((i+1)*100/(output.length+1))+'%'}/></div>{/each}
</div>
<style>.flow-node{width:176px;min-height:78px;padding:10px;border:1px solid #fed7aa;border-radius:10px;background:#fff7ed;color:#292524;display:grid;gap:4px;box-shadow:0 3px 10px #29252412}.flow-node.selected{outline:2px solid #c2410c}.flow-node small{font-size:10px;text-transform:uppercase;color:#9a3412;font-weight:700}.flow-node strong{font-size:13px;overflow-wrap:anywhere}.flow-node span{font-size:10px;color:#78716c}.port{font-size:10px;text-align:right;color:#9a3412}.flow-node :global(.svelte-flow__handle){background:#c2410c;width:11px;height:11px;border:2px solid #fff7ed}</style>
