<script lang="ts">
  import Icon from './Icon.svelte';
  import {sizes} from './typography';
  import type {Snippet} from 'svelte';
  let {value={},disabled=false,save,notice,specs=sizes,idPrefix="font-size",children}:{specs?:typeof sizes;idPrefix?:string;children?:Snippet;value?:Record<string,number>;disabled?:boolean;save:(patch:Record<string,unknown>)=>Promise<boolean>;notice:(text:string,error?:boolean)=>void}=$props();
  let busy=$state(false);
  async function change(spec:typeof sizes[number],input:HTMLInputElement){
    if(!input.checkValidity()||!input.value){input.value=String(value[spec.id]??spec.default);notice(`字号需为${spec.min}至${spec.max}之间的整数`,true);return;}
    const next={...value,[spec.id]:Number(input.value)};
    busy=true;
    try{if(!await save({font_sizes:next}))input.value=String(value[spec.id]??spec.default);}finally{busy=false;}
  }
  async function reset(id:string){const next={...value};delete next[id];busy=true;try{await save({font_sizes:next});}finally{busy=false;}}
</script>
<details class="font-sizes"><summary>字体大小 <span>px</span></summary>
  {#each specs as spec}
    <div class="setting-row"><label for={`${idPrefix}-${spec.id}`}>{spec.label}</label><div class="font-size-actions"><input id={`${idPrefix}-${spec.id}`} aria-label={`${spec.label}字号`} type="number" min={spec.min} max={spec.max} step="1" value={value[spec.id]??spec.default} disabled={disabled||busy} onchange={event=>void change(spec,event.currentTarget)}/><button aria-label={`恢复${spec.label}默认字号`} title={`恢复默认 ${spec.default}px`} disabled={disabled||busy||value[spec.id]===undefined} onclick={()=>void reset(spec.id)}><Icon name="refresh" size={16}/></button></div></div>
  {/each}
  {#if children}{@render children()}{/if}
</details>
<style>
  .font-sizes summary{cursor:pointer;padding:18px 0;font-size:var(--font-label,12px);font-weight:600}.font-sizes summary span{color:var(--muted);font-weight:400;margin-left:8px}.font-size-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}.font-size-actions input{width:76px;min-width:0;height:30px;padding:4px 8px;border:1px solid var(--line);background:var(--surface);font:inherit}.font-size-actions button{width:30px;min-height:30px;padding:0}
</style>
