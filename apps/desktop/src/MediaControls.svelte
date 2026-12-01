<script lang="ts">
  import {onMount, type Snippet} from 'svelte';
  import {mediaFullscreen} from './media-fullscreen';
  import Icon from './Icon.svelte';
  import MediaVolume from './MediaVolume.svelte';
  import {formatTime} from './lifecycle';
  let {fullscreenEnabled,onfullscreenerror,title,playing,loading,showLoader,failed,position,duration,seeking=$bindable(null),seekable,previousDisabled,nextDisabled,onback,ontoggle,onprevious,onnext,onseek,volume,muted,onvolume,onmute,menus,headerActions,timeActions}: {
    fullscreenEnabled:boolean;onfullscreenerror:(message:string)=>void;
    title:string;playing:boolean;loading:boolean;showLoader:boolean;failed:boolean;position:number;duration:number;seeking?:number|null;seekable:boolean;
    previousDisabled:boolean;nextDisabled:boolean;onback:()=>void;ontoggle:()=>void;onprevious:()=>void;onnext:()=>void;onseek:()=>void;
    volume:number;muted:boolean;onvolume:(value:number)=>void;onmute:()=>void;menus?:Snippet;headerActions?:Snippet;timeActions?:Snippet;
  }=$props();
  let top:HTMLDivElement;
  let fullscreen=$state(false);
  let controller=$state<ReturnType<typeof mediaFullscreen>>();
  onMount(()=>{
    controller=mediaFullscreen(top.closest<HTMLElement>('.video-stage')!,value=>fullscreen=value,message=>onfullscreenerror(message));
    return ()=>controller?.destroy();
  });
  $effect(()=>controller?.setEnabled(fullscreenEnabled));
</script>
<div class="video-top" bind:this={top}>
  <button class="video-back" aria-label="返回列表" title="返回列表" onclick={onback}><Icon name="arrow" size={17}/></button>
  <span class="video-title" title={title}>{title}</span>
  {#if headerActions}{@render headerActions()}{/if}
</div>
{#if showLoader}
  <span class="media-spinner" aria-hidden="true"></span>
{:else if !playing||failed}
  <button class="center-play" aria-label={failed?'重试播放':'播放视频'} title={failed?'重试播放':'播放视频'} disabled={loading} onclick={ontoggle}><Icon name={failed?'refresh':'play'} size={28}/></button>
{/if}
<div class="video-bottom">
  <input class="seek" aria-label="播放进度" title="播放进度" type="range" min="0" max={duration||1} step=".05" value={seeking??position} disabled={!seekable} oninput={event=>seeking=Number(event.currentTarget.value)} onchange={onseek} onpointercancel={()=>seeking=null} onblur={()=>seeking=null}/>
  <div class="video-controls">
    <button aria-label="上一集" title="上一集" disabled={previousDisabled||loading} onclick={onprevious}><Icon name="previous"/></button>
    <button aria-label={playing?'暂停':'播放'} title={failed?'重试播放':playing?'暂停':'播放'} disabled={loading} onclick={ontoggle}><Icon name={failed?'refresh':playing?'pause':'play'}/></button>
    <button aria-label="下一集" title="下一集" disabled={nextDisabled||loading} onclick={onnext}><Icon name="next"/></button>
    <span class="time">{formatTime(seeking??position)} / {formatTime(duration)}</span>
    {#if timeActions}{@render timeActions()}{/if}
    <span class="control-spacer"></span>
    {#if menus}{@render menus()}{/if}
    <MediaVolume {volume} {muted} {onmute} {onvolume}/>
    <button aria-label={fullscreen?'退出全屏':'全屏'} title={fullscreen?'退出全屏 (Esc)':'全屏'} aria-pressed={fullscreen} disabled={!fullscreenEnabled} onclick={()=>controller?.toggle()}><Icon name={fullscreen?'fullscreenExit':'fullscreen'}/></button>
  </div>
</div>

<style>
  .media-spinner {
    position: absolute;
    inset: 0;
    margin: auto;
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: #000b;
    pointer-events: none;
  }
  .media-spinner::before {
    content: '';
    width: 26px;
    height: 26px;
    border: 3px solid #fff5;
    border-top-color: #fff;
    border-radius: 50%;
    animation: spin .8s linear infinite;
  }
  @keyframes spin { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) {
    .media-spinner::before { animation: none; }
  }
</style>
