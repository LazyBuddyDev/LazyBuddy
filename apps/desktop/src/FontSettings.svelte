<script lang="ts">
  import {onMount} from 'svelte';import {invoke} from '@tauri-apps/api/core';
  import Icon from './Icon.svelte';import {prepareFont,type ImportedFont} from './fonts';
  let {selected=null,disabled=false,save,notice}:{selected?:string|null;disabled?:boolean;save:(patch:Record<string,unknown>)=>Promise<boolean>;notice:(text:string,error?:boolean)=>void}=$props();
  let fonts=$state<ImportedFont[]>([]);let choice=$state('');let busy=$state(false);let live=true;
  $effect(()=>{choice=selected??'';});
  async function list(){const value=await invoke<ImportedFont[]>('fonts_list');if(live)fonts=Array.isArray(value)?value:[];}
  onMount(()=>{live=true;void list().catch(()=>{if(live)notice('字体列表读取失败',true);});return()=>{live=false;};});
  async function choose(id:string|null){
    busy=true;
    try{await prepareFont(id);if(!live)return;if(!await save({font:id}))choice=selected??'';else notice('字体已更新');}
    catch{if(live){choice=selected??'';notice('字体加载失败，已保留原字体；请导入有效TTF文件',true);}}
    finally{if(live)busy=false;}
  }
  async function importFont(){
    busy=true;
    try{const font=await invoke<ImportedFont|null>('font_import');if(!live||!font)return;await list();if(live){choice=font.id;await choose(font.id);}}
    catch(error){if(live)notice(String(error),true);}
    finally{if(live)busy=false;}
  }
</script>
<div class="setting-row"><label for="app-font">字体</label><div class="font-actions"><select id="app-font" aria-label="全局字体" bind:value={choice} disabled={disabled||busy} onchange={()=>void choose(choice||null)}><option value="">系统默认</option>{#if selected&&!fonts.some(font=>font.id===selected)}<option value={selected}>已保存字体</option>{/if}{#each fonts as font}<option value={font.id}>{font.name}</option>{/each}</select><button aria-label="导入TTF字体" title="导入TTF字体" disabled={disabled||busy} onclick={()=>void importFont()}><Icon name="import" size={16}/></button></div></div>
<style>.font-actions{display:flex;align-items:center;gap:8px;min-width:0}.font-actions button{width:30px;min-height:30px;padding:0}.font-actions select{max-width:100%;min-width:0}</style>
