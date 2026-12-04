<script lang="ts">
  import {tick} from 'svelte';import Hongguo from '../src/Hongguo.svelte';
  let active=$state(true),showing=$state(true),accountOnly=$state(false);let component:Hongguo;
  const delay=600;const enabled=!new URLSearchParams(location.search).has('baseline');
  const handoff=new URLSearchParams(location.search).has('handoff');
  const restored=new URLSearchParams(location.search).has('restored');
  let session=0,current=1,readyAt=0,next:number|undefined,warmAt=0;
  let offset=0;const clock=performance.now.bind(performance);
  if(handoff)Object.defineProperty(performance,'now',{value:()=>clock()+offset});
  let result:{episode:number;time:number;updated:number}|undefined;
  let local:{episode:number;time:number;updated:number}|undefined;
  let pending=false, favoritePending=false;
  let syncReleases:(()=>void)[]=[];let holdSync=new URLSearchParams(location.search).has('hold-sync');let suspended=false;
  const fixture={calls:[] as any[],notices:[] as string[],async visible(value:boolean,elapsed=0){offset+=elapsed;if(!value)suspended=true;active=value;await tick();},async settings(value:boolean){active=false;await tick();accountOnly=value;active=true;},nextReady:()=>next===current+1&&performance.now()>=warmAt,
    phoneProgress(episode:number){result={episode,time:2.125,updated:Date.now()/1000+1};},releaseOneSync(){syncReleases.shift()?.();},releaseSync(){holdSync=false;for(const release of syncReleases.splice(0))release();},syncHeld:()=>syncReleases.length>0,syncPending:()=>pending};
  (window as any).fixture=fixture;
  const snapshot=()=>({session,series:'1',episode:current,loading:performance.now()<readyAt,prepared:performance.now()>=readyAt,episodes:[1,2,3],available_qualities:[360],danmaku:true,resource:performance.now()>=readyAt?{url:`/tests/prefetch-fixture.mp4?episode=${current}`,mime:'video/mp4'}:null});
  (window as any).__TAURI_INTERNALS__={invoke:async(command:string,request:any)=>{
    const {method,args}=request;fixture.calls.push({method,args,at:performance.now()});
    if(method==='account.restore')return {state:'signed_in',name:'样例',progress_handoff:handoff,progress_choice:handoff};
    if(method==='progress.read')return {history:{}};
    if(method==='progress.sync'){
      if(holdSync)await new Promise<void>(resolve=>syncReleases.push(resolve));
      if(args.handoff&&(!suspended||args.session!==session))throw new Error('player_busy');
      pending=!!args.handoff;
      return {state:'signed_in',operation:pending?'pending':null,history:restored?{1:{episode:2,time:2.125,updated:Date.now()/1000}}:{}};
    }
    if(method==='favorites.set'){favoritePending=true;return {state:'signed_in',operation:'pending',operation_method:'favorites.set'};}
    if(method==='account.status'&&favoritePending){favoritePending=false;return {state:'signed_in',operation:null,operation_method:'favorites.set'};}
    if(method==='account.status'&&pending){
      if(!result)return {state:'signed_in',operation:'pending',operation_method:'progress.sync'};
      pending=false;return {state:'signed_in',operation:null,operation_method:'progress.sync',history:{1:result},
        progress_offer:local&&{series:'1',token:'0123456789abcdef0123456789abcdef',local,remote:result}};
    }
    if(method==='progress.choose_local'){
      await new Promise(resolve=>setTimeout(resolve,650));
      return {state:'signed_in',operation:null,progress_choice_result:'failed'};
    }
    if(method==='favorites.read')return {state:'signed_in',favorites:[{id:'1',title:'连播样例',episodes:3}],operation:null};
    if(method==='playback.open'){
      const reused=enabled&&next===args.episode;readyAt=reused?warmAt:performance.now()+delay;current=args.episode;session++;next=undefined;return snapshot();
    }
    if(method==='playback.prefetch'){if(enabled&&next===undefined){next=current+1;warmAt=performance.now()+delay;}return snapshot();}
    if(method==='playback.suspend')suspended=true;
    if(method==='playback.resume')suspended=false;
    if(method==='playback.prefetch_cancel'||method==='playback.suspend'||method==='playback.close'){next=undefined;return snapshot();}
    if(method==='playback.checkpoint'){local={episode:current,time:args.position,updated:Date.now()/1000};return snapshot();}
    if(method==='playback.status'||method==='playback.resume')return snapshot();
    if(method==='danmaku.read'){
      const text=`第${current}集弹幕`;await new Promise(resolve=>setTimeout(resolve,150));
      return {items:[{text,offset_ms:0},{text:'稍后出现',offset_ms:500},{text:'同轨后续',offset_ms:1800}]};
    }
    return {};
  }};
</script>
<div class="app-shell"><Hongguo bind:this={component} {active} {showing} {accountOnly} notice={value=>fixture.notices.push(value)} settingsChange={fixture.settings}/></div>
