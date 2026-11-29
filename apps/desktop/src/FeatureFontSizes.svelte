<script lang="ts">
  import FontSizes from './FontSizes.svelte';
  import {registry,type Feature} from './feature-typography';
  import type {Snippet} from 'svelte';
  let {feature,value={},disabled=false,save,notice,children}:{feature:Feature;value?:Record<string,number>;disabled?:boolean;save:(value:Record<string,number>)=>Promise<boolean>;notice:(text:string,error?:boolean)=>void;children?:Snippet}=$props();
</script>
<FontSizes specs={registry[feature]} {value} {disabled} idPrefix={`font-size-${feature}`} save={patch=>save(patch.font_sizes as Record<string,number>)} {notice} {children}/>
