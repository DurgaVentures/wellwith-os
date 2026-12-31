<script lang="ts">
 import {BaseEdge,EdgeLabel,getSmoothStepPath,type EdgeProps} from '@xyflow/svelte';
 let {id,sourceX,sourceY,targetX,targetY,sourcePosition,targetPosition,markerEnd,data,selected=false}:EdgeProps=$props();
 let path=$derived(getSmoothStepPath({sourceX,sourceY,targetX,targetY,sourcePosition,targetPosition}));
 let insert=$derived(data?.onInsert as ((id:string)=>void)|undefined);
</script>
<BaseEdge {id} path={path[0]} {markerEnd} style={'stroke:'+(selected?'#9a3412':'#c2410c')+';stroke-width:'+(selected?'3':'2.4')+'px;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke'} interactionWidth={18}/>
<EdgeLabel x={path[1]} y={path[2]}><button class="nodrag nopan" aria-label="Insert node on connection" title="Insert node on connection" onclick={()=>insert?.(id)}>＋</button></EdgeLabel>
<style>button{display:grid;place-items:center;pointer-events:auto;width:26px;height:26px;border-radius:50%;border:1px solid #fed7aa;background:#fff7ed;color:#c2410c;font-weight:750;cursor:pointer;padding:0;box-shadow:0 1px 4px #29252418}</style>
