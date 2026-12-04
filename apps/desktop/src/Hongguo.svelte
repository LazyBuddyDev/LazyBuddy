<script lang="ts">
  import FeatureFontSizes from "./FeatureFontSizes.svelte";
  import {featureFontStyle} from "./feature-typography";
  import {onDestroy, tick, untrack} from 'svelte';
  import {invoke} from '@tauri-apps/api/core';
  import Icon from './Icon.svelte';import Cover from './Cover.svelte';
  import Switch from './Switch.svelte';import MediaControls from './MediaControls.svelte';
  import {formatTime} from './lifecycle';
  import {danmakuTimeline,DANMAKU_SPEED,type Danmaku} from './hongguo';
  import {coverPixels,watchedLabel,filterFavorites,loginPending,adjacent,message,qualityLabels,pendingFavorites,type FavoriteChange,playbackDetails,playerPreferences,progressRefresh,newerProgress,type CoverData,type Account,type Item,type Playback,type ProgressRefresh,type WatchProgress} from './hongguo';
  let {fontSizes={},saveFontSizes=async()=>false,fontsReadOnly=false,active,showing,accountOnly,generation=0,fontVersion=0,notice,settingsChange}: {fontSizes?:Record<string,number>;saveFontSizes?:(value:Record<string,number>)=>Promise<boolean>;fontsReadOnly?:boolean;active:boolean;showing:boolean;accountOnly:boolean;generation?:number;fontVersion?:number;notice:(text:string,error?:boolean)=>void;settingsChange:(settings:boolean)=>void}=$props();
  function savedPlayer(){try{return playerPreferences(JSON.parse(localStorage.getItem('lazybuddy.hongguo.player')??'null'));}catch{return playerPreferences(null);}}
  const saved=savedPlayer();let defaultFavorites=$state(saved.favorites);
  let account=$state<Account>({state:'idle',name:''});let signedOut=false;
  let tab=$state<'search'|'favorites'>(saved.favorites?'favorites':'search');
  let mode=$state<'list'|'player'>('list');
  let favoritesView=$state(localStorage.getItem('lazybuddy.hongguo.favoritesView')==='grid'?'grid':'list');
  let searchView=$state(localStorage.getItem('lazybuddy.hongguo.searchView')==='grid'?'grid':'list');
  let listView=$derived(tab==='search'?searchView:favoritesView);
  function toggleView(){const value=listView==='list'?'grid':'list';if(tab==='search')searchView=value;else favoritesView=value;localStorage.setItem(`lazybuddy.hongguo.${tab==='search'?'searchView':'favoritesView'}`,value);}
  let favoritesQuery=$state('');let favoritesRevision=$state(0);
  let query=$state('');let searched=$state(false);let page=1;
  let items=$state<Item[]>([]);let favorites=$state<Item[]>([]);let hasMore=$state(false);let busy=$state(false);
  let favoriteChanges=$state<FavoriteChange[]>([]);
  let sendingFavorite:typeof favoriteChanges[number]|undefined;
  let optimisticFavorites=$derived(pendingFavorites(favorites,favoriteChanges));
  let visibleFavorites=$derived(filterFavorites(optimisticFavorites,favoritesQuery));
  let visibleItems=$derived(tab==='search'?items:visibleFavorites);
  let selected=$state<Item>();let episode=$state(1);let episodes=$state<number[]>([]);let quality=$state('720p');let qualities=$state<string[]>([]);
  let source=$state<string>();let lease:number|undefined;let video=$state<HTMLVideoElement>(undefined!);
  let danmakuEnabled=$state(false);let danmakuSession=$state<number>();
  let danmakuSource=$state<Danmaku[]>([]);
  let danmakuSize=$derived(fontSizes.danmaku??14);
  let danmakuLine=$derived(Math.ceil(danmakuSize*22/14));
  let stageHeight=$state(0);
  let danmakuLanes=$derived(Math.max(1,Math.min(4,Math.floor((stageHeight-52)/danmakuLine))));
  let danmakuItems=$derived.by(()=>{
    fontVersion;
    if(!video||!danmakuSource.length)return [];
    const context=document.createElement('canvas').getContext('2d')!;
    context.font=`600 ${danmakuSize}px ${getComputedStyle(video).fontFamily}`;
    return danmakuTimeline(danmakuSource,text=>context.measureText(text).width,danmakuLanes);
  });
  let stageWidth=$state(0);
  let playing=$state(false);let position=$state(0);let duration=$state(0);let muted=$state(saved.mute);let volume=$state(saved.volume);let speed=$state(saved.speed);
  let muteChosen=$state(saved.muteChosen);
  let playerLoading=$state(false);let seeking=$state<number|null>(null);
  let playbackError=$state(false);
  let buffering=$state(false);
  let watched=0;let lastCheckpoint=0;let epoch=0;let playRequest=0;let live=$state(false);let timer:ReturnType<typeof setTimeout>|undefined;let frame:number|undefined;
  const playerTitle=$derived(`${selected?.title??''} 第${episode}集`);
  const showLoader=$derived(active&&live&&!accountOnly&&mode==='player'&&!playbackError&&(playerLoading||(playing&&buffering)));
  export function loadingNotice(){return showLoader?`${playerTitle} 加载中…`:undefined;}
  let cancelMetadata:(()=>void)|undefined;let history=$state<Record<string,WatchProgress>>({});
  let awaySince:number|undefined;let contentLive=false;let syncStarted=false;let syncFailedAt:number|undefined;
  let handoffTarget:{series:string;session:number|undefined;local:WatchProgress}|undefined;
  let resumeUpdate=$state<{local:WatchProgress;remote:WatchProgress;token?:string}>();
  let localResumeButton=$state<HTMLButtonElement>();
  let lastLocalCheckpoint:{series:string;episode:number;time:number}|undefined;
  let opening:Promise<Playback>|undefined;
  let prefetchedLease:number|undefined;
  function prefetchNext(){
    if(!live||!active||!playing||playerLoading||lease===undefined||adjacent(episodes,episode,1)===undefined||prefetchedLease===lease)return;
    prefetchedLease=lease;void raw('playback.prefetch',{session:lease}).catch(()=>{});
  }
  function cancelPrefetch(){if(lease!==undefined)void raw('playback.prefetch_cancel',{session:lease}).catch(()=>{});}

  const coverCache=new Map<string,CoverData>();let coverEpoch=0;
  $effect(()=>{if(!(active&&live&&mode==='list'&&tab==='favorites'&&favoritesView==='grid'))coverEpoch++;});
  async function readCover(id:string){
    const cache=tab==='favorites';const cached=cache?coverCache.get(id):undefined;if(cached)return cached;
    const ticket=epoch;const generation=coverEpoch;
    const data=await raw<CoverData>('cover.read',{series:id});
    if(!coverPixels(data))throw new Error('invalid_cover');
    if(cache&&valid(ticket)&&generation===coverEpoch){coverCache.set(id,data);if(coverCache.size>64)coverCache.delete(coverCache.keys().next().value!);}
    return data;
  }
  let favoritesReady=$state(false);let favoritesPending=$state(false);
  let syncingProgress:number|undefined;
  let syncAfterFavorites:ProgressRefresh|undefined;
  function isFavorite(id:string|undefined){return !!id&&optimisticFavorites.some(item=>item.id===id);}
  function favoriteDisabled(id:string){return favoriteChanges.some(change=>change.item.id===id);}
  let requestedQuality=$state(saved.quality);
  $effect(()=>{localStorage.setItem('lazybuddy.hongguo.player',JSON.stringify({volume,mute:muted,muteChosen,speed,quality:requestedQuality,favorites:defaultFavorites}));});
  let direct=$state(localStorage.getItem('lazybuddy.hongguo.direct')!=='false');
  let frameTarget:number|null=null;
  let boostTimer:ReturnType<typeof setTimeout>|undefined;let boosted=false;
  function resetBoost(){clearTimeout(boostTimer);boostTimer=undefined;if(boosted&&video)video.playbackRate=speed;boosted=false;}
  function hold(event:PointerEvent){if(event.button!==2||!live||!playing)return;video.setPointerCapture(event.pointerId);const ticket=epoch;boostTimer=setTimeout(()=>{if(valid(ticket)&&!video.paused){boosted=true;video.playbackRate=2;}},400);}
  function release(event:PointerEvent){if(event.button!==2)return;const accelerated=boosted;resetBoost();if(!accelerated&&live&&playing)seekRelative(5);}
  const raw=<T,>(method:string,args:Record<string,unknown>={})=>invoke<T>('playback_call',{method,args,direct,generation});
  $effect(()=>{
    const session=danmakuSession;
    danmakuSource=[];
    if(!active||!live||!danmakuEnabled||session===undefined)return;
    let cancelled=false;
    let retry:ReturnType<typeof setTimeout>|undefined;
    async function pollDanmaku(){
      try{
        const data=await raw<{pending?:boolean;items?:Danmaku[];error?:string}>('danmaku.read',{session});
        if(cancelled||!active||!live||!danmakuEnabled||session!==danmakuSession)return;
        if(data.pending){retry=setTimeout(pollDanmaku,200);return;}
        if(data.error)throw new Error(data.error);
        danmakuSource=data.items??[];
        if(!danmakuSource.length)notice('本集暂无弹幕');
      }catch{
        if(!cancelled&&active&&live&&danmakuEnabled&&session===danmakuSession)notice('弹幕加载失败',true);
      }
    }
    untrack(()=>void pollDanmaku());
    return ()=>{cancelled=true;clearTimeout(retry);};
  });
  function toggleDanmaku(enabled:boolean){
    danmakuEnabled=enabled;
    if(!enabled&&danmakuSession!==undefined)void raw('danmaku.cancel',{session:danmakuSession}).catch(()=>{});
  }
  async function changeConnection(value:boolean){
    const previousGeneration=generation;await suspend(false);
    if(!active||generation!==previousGeneration)return;
    signedOut=false;direct=value;localStorage.setItem('lazybuddy.hongguo.direct',String(value));
    notice(value?'红果直连已开启':'红果已恢复跟随系统代理');await activate();
  }
  const valid=(ticket:number)=>live&&active&&ticket===epoch;
  function warn(error:unknown){const value=String(error);if(!/stale_|inactive_|页面已暂停/.test(value))notice(message(error),true);}
  function playerError(error:unknown,stage:string){notice(playbackDetails(error,{title:selected?.title??'当前短剧',episode,quality:requestedQuality,direct,stage}),true);}
  function stopFrames(){if(video&&frame!==undefined)video.cancelVideoFrameCallback(frame);frame=undefined;}
  function frames(){
    stopFrames();const ticket=epoch;
    const next=(_:number,metadata:VideoFrameCallbackMetadata)=>{
      frame=undefined;if(!valid(ticket)||!video)return;
      if(frameTarget!==null&&Math.abs(metadata.mediaTime-frameTarget)>.2){frame=video.requestVideoFrameCallback(next);return;}
      frameTarget=null;
      watched=metadata.mediaTime;prefetchNext();
      if(seeking===null&&video.currentTime>=0)position=video.currentTime;
      if(playing&&performance.now()-lastCheckpoint>15000){lastCheckpoint=performance.now();void checkpoint(false);}
      if(!video.paused)frame=video.requestVideoFrameCallback(next);
    };
    frame=video.requestVideoFrameCallback(next);
  }
  async function checkpoint(final:boolean){
    if(lease===undefined||!duration||watched<=0)return;
    if(selected&&(episode!==lastLocalCheckpoint?.episode||selected.id!==lastLocalCheckpoint.series||Math.abs(watched-lastLocalCheckpoint.time)>=.001)){
      lastLocalCheckpoint={series:selected.id,episode,time:watched};
      history={...history,[selected.id]:{episode,time:watched,updated:Date.now()/1000}};
    }
    const data=await raw<Playback>('playback.checkpoint',{session:lease,position:watched,duration,final});
    if(data.progress_error==='progress_sync_failed'){if(syncFailedAt===undefined)reportSyncFailure();}
    else if(data.progress_error)notice(message(data.progress_error),true);
  }
  function detach(){danmakuSession=undefined;seeking=null;resetBoost();cancelMetadata?.();stopFrames();frameTarget=null;playing=false;buffering=false;if(video){video.pause();video.removeAttribute('src');video.load();}source=undefined;}
  export async function suspend(retain=false){
    syncAfterFavorites=undefined;syncingProgress=undefined;clearResumeUpdate();
    if(contentLive){contentLive=false;awaySince=performance.now();}
    const wasLive=live;resetBoost();live=false;epoch++;playRequest++;clearTimeout(timer);timer=undefined;
    if(favoritesPending){favoritesReady=false;favoritesPending=false;}
    clearFavoriteChanges();
    if(video&&video.readyState>0)position=video.currentTime;
    if(video)video.pause();stopFrames();playing=false;
    if(wasLive&&source){try{await checkpoint(true);}catch(error){warn(error);}}
    detach();playerLoading=false;busy=false;seeking=null;
    if(!retain)lease=undefined;
    if(loginPending(account.state))account={state:'idle',name:''};
    else account={...account,qr_png:''};
  }
  async function attach(data:Playback,ticket:number,startAt:number){
    if(!valid(ticket)||!data.resource)return;
    lease=data.session;episodes=data.episodes??episodes;qualities=qualityLabels(data.available_qualities??[]);
    const element=video;
    const ready=new Promise<void>((resolve,reject)=>{
      const clear=()=>{element.removeEventListener('loadedmetadata',loaded);element.removeEventListener('error',failed);cancelMetadata=undefined;};
      const loaded=()=>{clear();resolve();};const failed=()=>{clear();reject(new Error('浏览器无法读取或解码该媒体资源'));};
      cancelMetadata=()=>{clear();reject(new Error('页面已暂停'));};
      element.addEventListener('loadedmetadata',loaded,{once:true});element.addEventListener('error',failed,{once:true});
    });
    source=data.resource.url;await tick();await ready;
    if(!valid(ticket))return;
    duration=element.duration;element.playbackRate=speed;seekTo(Math.min(startAt,Math.max(0,duration-.05)));
    const actual=qualities.find(value=>Number.parseInt(value)===Math.min(element.videoWidth,element.videoHeight));
    if(actual)quality=actual;
    danmakuSession=data.danmaku?data.session:undefined;
  }
  async function activate(){
    live=true;const ticket=++epoch;
    const refresh=accountOnly?undefined:progressRefresh(performance.now(),awaySince,syncStarted,syncFailedAt);
    if(!accountOnly){contentLive=true;awaySince=undefined;}
    if(signedOut&&account.state==='idle'){notice('红果账号未登录');return;}
    busy=true;
    try{
      if(mode==='player'&&lease!==undefined&&!accountOnly){
        playerLoading=true;playbackError=false;
        try{
          const session=lease,startAt=position;
          if(refresh==='handoff'&&account.progress_handoff&&selected){
            captureHandoff(selected.id);
            await syncProgress(refresh,session);
          }
          if(valid(ticket)&&lease===session&&mode==='player'){
            await attach(await raw<Playback>('playback.resume',{session}),ticket,startAt);
            if(valid(ticket)&&account.operation==='pending')poll(ticket);
          }
        }
        finally{if(valid(ticket)&&mode==='player')playerLoading=false;}
        return;
      }
      lease=undefined;
      const data=await raw<Account>('account.restore');if(!valid(ticket))return;
      signedOut=data.state==='idle'&&!data.error;account=data;
      if(data.state!=='signed_in'){resetProgressRefresh();favorites=[];favoritesReady=false;coverCache.clear();coverEpoch++;}
      if(data.state==='signed_in')await signedIn(ticket,refresh);else if(data.error)notice(message(data.error),true);else notice('红果账号未登录');
    }catch(error){if(valid(ticket)){lease=undefined;if(mode==='player')playbackError=true;warn(error);}}finally{if(valid(ticket))busy=false;}
  }
  $effect(()=>{const enabled=active;const retain=showing&&!accountOnly;untrack(()=>{if(enabled){void activate();}else{void suspend(retain);}});});
  onDestroy(()=>{void suspend(false);});
  function acceptAccount(data:Account){
    account={...account,...data};
    if(data.state!=='signed_in')clearFavoriteChanges();
    if(data.operation_method==='progress.sync'&&data.operation!=='pending'){
      if(data.history){
        const target=handoffTarget;handoffTarget=undefined;
        const value=target&&data.history[target.series];
        if(target&&target.session===lease&&target.series===selected?.id&&!playing&&seeking===null
          &&newerProgress(value,target.local)&&(value.episode!==target.local.episode||Math.abs(value.time-target.local.time)>=.001)){
          const offer=data.progress_offer;
          const matching=offer?.series===target.series&&offer.remote.updated===value.updated
            &&offer.remote.episode===value.episode&&offer.remote.time===value.time
            &&offer.local.episode===target.local.episode&&Math.abs(offer.local.time-target.local.time)<.05;
          resumeUpdate={local:matching?offer.local:target.local,remote:value,token:matching?offer.token:undefined};
        }
        history={...history,...Object.fromEntries(Object.entries(data.history).filter(([id,value])=>newerProgress(value,history[id])))};
      }
      if(data.sync_error)reportSyncFailure();
      else syncFailedAt=undefined;
    }
    if(data.operation_method==='progress.choose_local'&&data.operation!=='pending'){
      if(data.progress_choice_result==='synced'){
        history={...history,...Object.fromEntries(Object.entries(data.history??{}).filter(([id,value])=>newerProgress(value,history[id])))};
        notice('已从本机续播并同步断点');
      }else if(data.progress_choice_result==='changed'){
        notice('手机断点已更新，本次从本机续播，云端保留手机进度');
      }else if(data.progress_choice_result){
        notice('已从本机续播，未能确认云端断点已更新',true);
      }
    }
    if(data.favorites_error)notice(message(data.favorites_error),true);
    if(sendingFavorite&&data.operation_method==='favorites.set'&&data.operation!=='pending'){
      if(!data.favorites_error){
        const change=sendingFavorite;
        favorites=favorites.filter(item=>item.id!==change.item.id);
        if(change.value)favorites=[...favorites,change.item];
      }
      finishFavoriteChange();
    }
    if(favoritesPending&&data.operation!=='pending'){
      if(!data.favorites_error&&data.favorites){favorites=data.favorites;favoritesReady=true;favoritesRevision++;}
      favoritesPending=false;
    }
    void sendFavoriteChange();
  }
  function clearResumeUpdate(){handoffTarget=undefined;resumeUpdate=undefined;}
  $effect(()=>{if(seeking!==null)clearResumeUpdate();});
  function captureHandoff(series:string){
    handoffTarget={series,session:lease,local:{episode,time:watched,updated:history[series]?.updated??0}};
  }
  function resetProgressRefresh(){syncStarted=false;syncFailedAt=undefined;clearResumeUpdate();lastLocalCheckpoint=undefined;}
  function reportSyncFailure(){
    if(syncFailedAt===undefined||performance.now()-syncFailedAt>=300_000){
      syncFailedAt=performance.now();notice('观看记录同步失败，已保留本地记录',true);
    }
  }
  async function signedIn(ticket:number,refresh?:ProgressRefresh){
    notice(`已登录 ${account.name}`);
    if(accountOnly)return;
    if(refresh==='handoff'&&mode==='player'&&selected){
      captureHandoff(selected.id);
    }
    const data=await raw<{history:typeof history}>('progress.read');if(!valid(ticket))return;
    history=data.history??{};
    if(!favoritesReady)await readFavorites(refresh);else if(refresh)await syncProgress(refresh);
  }
  async function syncProgress(refresh:ProgressRefresh,session?:number){
    const ticket=epoch;
    if(account.operation==='pending')poll(ticket);
    // Keep the suspended player and its session until the sync can be submitted.
    while(valid(ticket)&&(favoriteChanges.length||favoritesPending||syncingProgress!==undefined||account.operation==='pending')){
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    if(!valid(ticket)||(session!==undefined&&(session!==lease||mode!=='player')))return;
    const series=refresh==='handoff'&&account.progress_choice?handoffTarget?.series:undefined;
    const args=account.progress_handoff?{automatic:true,handoff:refresh==='handoff',...(session===undefined?{}:{session}),...(series===undefined?{}:{series})}:{};
    syncingProgress=ticket;
    try{
      const data=await raw<Account>('progress.sync',args);if(!valid(ticket))return;
      syncStarted=true;acceptAccount({...data,operation_method:'progress.sync'});if(data.operation==='pending')poll(ticket);
    }catch(error){
      if(!valid(ticket))return;
      clearResumeUpdate();
      if(!/account_busy|player_busy|stale_|inactive_/.test(String(error)))reportSyncFailure();
    }finally{if(syncingProgress===ticket)syncingProgress=undefined;if(valid(ticket))void sendFavoriteChange();}
  }
  function poll(ticket:number){
    clearTimeout(timer);
    timer=setTimeout(async()=>{
      if(!valid(ticket))return;
      try{
        const previous=account.state;const data=await raw<Account>('account.status');if(!valid(ticket))return;acceptAccount(data);
        if(syncAfterFavorites&&!favoritesPending&&!favoriteChanges.length&&data.operation!=='pending'){const refresh=syncAfterFavorites;syncAfterFavorites=undefined;await syncProgress(refresh);return;}
        if(previous!=='signed_in'&&data.state==='signed_in'){await signedIn(ticket,'initial');return;}
        if(loginPending(data.state)||data.operation==='pending')poll(ticket);
        else if(data.error)notice(message(data.error),true);
      }catch(error){
        if(!valid(ticket))return;
        if(sendingFavorite){
          finishFavoriteChange();
          account={...account,operation:null};
          void sendFavoriteChange();
        }
        warn(error);
      }
    },1000);
  }
  async function login(){
    if(!active||!live||busy)return;signedOut=false;busy=true;const ticket=epoch;favorites=[];favoritesReady=false;favoritesPending=false;items=[];history={};coverCache.clear();coverEpoch++;
    clearFavoriteChanges();
    resetProgressRefresh();
    try{const data=await raw<Account>('account.login');if(!valid(ticket))return;account=data;notice('请使用红果短剧 App 扫码；登录信息安全保存在本机');poll(ticket);}
    catch(error){if(valid(ticket))warn(error);}finally{if(valid(ticket))busy=false;}
  }
  async function cancelLogin(){
    clearTimeout(timer);const ticket=epoch;
    try{const data=await raw<Account>('account.cancel');if(valid(ticket))account=data;}catch(error){if(valid(ticket))warn(error);}
  }
  async function logout(){
    clearTimeout(timer);detach();lease=undefined;mode='list';favorites=[];favoritesReady=false;favoritesPending=false;items=[];history={};coverCache.clear();coverEpoch++;
    clearFavoriteChanges();
    resetProgressRefresh();
    const ticket=epoch;
    try{const data=await raw<Account>('account.logout');if(valid(ticket)){signedOut=data.state==='idle'&&!data.error;account=data;notice('已退出账号并删除其保存凭据');}}catch(error){if(valid(ticket))warn(error);}
  }
  async function search(more=false){
    if(busy||!query.trim())return;busy=true;const ticket=epoch;const word=query.trim();const requested=more?page+1:1;
    try{const data=await raw<{items:Item[];has_more:boolean}>('search',{query:word,page:requested});if(!valid(ticket))return;
      items=more?[...items,...data.items]:data.items;page=requested;hasMore=data.has_more;searched=true;notice(`搜索完成：${word}`);
    }catch(error){if(valid(ticket))warn(error);}finally{if(valid(ticket))busy=false;}
  }
  async function readFavorites(refresh?:ProgressRefresh){
    if(favoritesPending||syncingProgress||favoriteChanges.length)return;favoritesPending=true;syncAfterFavorites=refresh;
    const ticket=epoch;
    try{const data=await raw<Account>('favorites.read');if(!valid(ticket))return;acceptAccount(data);if(data.operation==='pending'){poll(ticket);return;}}
    catch(error){if(!valid(ticket))return;favoritesPending=false;warn(error);}
    if(valid(ticket)&&syncAfterFavorites){const next=syncAfterFavorites;syncAfterFavorites=undefined;await syncProgress(next);}
    else void sendFavoriteChange();
  }
  async function chooseTab(value:'search'|'favorites'){tab=value;if(accountOnly){settingsChange(false);return;}if(value==='favorites'&&account.state==='signed_in'&&!favoritesReady)await readFavorites();}
  function clearFavoriteChanges(){if(sendingFavorite)favoritesReady=false;sendingFavorite=undefined;favoriteChanges=[];}
  function finishFavoriteChange(){
    favoriteChanges=favoriteChanges.filter(change=>change!==sendingFavorite);
    sendingFavorite=undefined;
  }
  async function sendFavoriteChange(){
    const ticket=epoch,change=favoriteChanges[0];
    if(sendingFavorite||!valid(ticket)||accountOnly||account.state!=='signed_in'
      ||favoritesPending||syncingProgress||account.operation==='pending')return;
    if(!change){
      if(syncAfterFavorites){const refresh=syncAfterFavorites;syncAfterFavorites=undefined;await syncProgress(refresh);}
      return;
    }
    sendingFavorite=change;
    try{
      const data=await raw<Account>('favorites.set',{series:change.item.id,favorite:change.value});
      if(!valid(ticket)||sendingFavorite!==change)return;
      acceptAccount({...data,operation_method:'favorites.set'});
      if(data.operation==='pending')poll(ticket);
    }catch(error){
      if(!valid(ticket)||sendingFavorite!==change)return;
      if((error instanceof Error?error.message:String(error))==='account_busy'){sendingFavorite=undefined;poll(ticket);return;}
      finishFavoriteChange();warn(error);
      void sendFavoriteChange();
    }
  }
  function favorite(item:Item){
    if(!valid(epoch)||account.state!=='signed_in'||favoriteDisabled(item.id))return;
    favoriteChanges=[...favoriteChanges,{item,value:!isFavorite(item.id)}];
    void sendFavoriteChange();
  }
  async function open(item:Item){clearResumeUpdate();if(selected?.id!==item.id)episodes=[];selected=item;episode=history[item.id]?.episode??1;position=history[item.id]?.time??0;watched=position;duration=0;mode='player';await tick();await load(true);}
  async function load(autoplay:boolean,startAt=position){
    if(!selected||!live)return;
    const request=++playRequest;playerLoading=true;playbackError=false;quality=requestedQuality;const ticket=epoch;const current=()=>valid(ticket)&&request===playRequest;detach();lease=undefined;qualities=[];
    let stage='取源与媒体准备';
    try{
      const pending=raw<Playback>('playback.open',{series:selected.id,episode,quality:requestedQuality,origin:location.origin});opening=pending;
      let data=await pending;if(opening===pending)opening=undefined;if(!current())return;lease=data.session;
      const deadline=performance.now()+60000;
      while(data.loading&&current()&&performance.now()<deadline){await new Promise(resolve=>setTimeout(resolve,200));if(!current())return;data=await raw<Playback>('playback.status');}
      if(!current())return;
      if(data.error)throw new Error(data.error);
      if(!data.prepared){await raw('playback.close',{session:lease});lease=undefined;throw new Error('媒体资源准备超时');}
      stage='浏览器加载媒体';await attach(data,ticket,startAt);if(!current())return;
      if(autoplay){await video.play();if(!current())return;}
      notice(`${selected.title} 第${episode}集`);
    }catch(error){if(current()){playbackError=true;playerError(error,stage);}}finally{if(current())playerLoading=false;}
  }
  export async function toggle(){
    if(!live||mode!=='player'||playerLoading)return;
    if(resumeUpdate){localResumeButton?.focus();return;}
    clearResumeUpdate();
    if(playbackError||!source||video.error){await load(true);return;}
    if(video.paused){try{await video.play();}catch(error){warn(error);}}
    else{video.pause();cancelPrefetch();void checkpoint(true).catch(warn);}
  }
  async function writeLocalChoice(token:string){
    const ticket=epoch;
    try{
      const data=await raw<Account>('progress.choose_local',{token});
      if(!valid(ticket))return;
      acceptAccount({...data,operation_method:'progress.choose_local'});
      if(data.operation==='pending')poll(ticket);
    }catch(error){
      if(valid(ticket))notice('已从本机续播，未能确认云端断点已更新',true);
    }
  }
  async function chooseResume(choice:'local'|'remote'){
    if(!resumeUpdate||!live||playerLoading)return;
    const next=resumeUpdate[choice],token=resumeUpdate.token;
    clearResumeUpdate();
    video?.focus({preventScroll:true});
    if(choice==='local'){
      if(token)void writeLocalChoice(token);
      else notice('已从本机续播，本机断点未写回云端');
    }
    if(next.episode!==episode||playbackError||!source||video.error){
      episode=next.episode;position=watched=next.time;duration=0;await load(true,next.time);return;
    }
    seekTo(Math.min(next.time,Math.max(0,duration-.05)));
    await toggle();
  }
  function setVolume(value:number){volume=Math.max(0,Math.min(1,Math.round(value*100)/100));}
  function volumeKey(event:KeyboardEvent){
    if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||!live||mode!=='player'||event.target instanceof HTMLInputElement||event.target instanceof HTMLSelectElement||(event.target instanceof HTMLElement&&event.target.isContentEditable))return;
    if(event.code==='ArrowUp'||event.code==='ArrowDown'){event.preventDefault();setVolume(volume+(event.code==='ArrowUp'?.05:-.05));}
  }
  export function pause(){cancelPrefetch();seeking=null;resetBoost();if(video)video.pause();stopFrames();playing=false;}
  function seekTo(target:number){
    position=target;frameTarget=target;seeking=null;frames();video.currentTime=target;
  }
  function commitSeek(){if(seeking!==null&&source){clearResumeUpdate();seekTo(seeking);}}
  export function seekRelative(delta:number){if(video&&source){clearResumeUpdate();seekTo(Math.max(0,Math.min(duration,video.currentTime+delta)));}}
  async function videoError(){
    if(!live||!source||!video?.error)return;
    playing=false;cancelPrefetch();playbackError=true;stopFrames();
    const ticket=epoch;const request=playRequest;const code=video.error.code;
    if(lease!==undefined)await raw('playback.report_error',{session:lease,code}).catch(()=>{});
    try{const data=await raw<Playback>('playback.status');if(!valid(ticket)||request!==playRequest)return;
      playerError(data.error??(code===4?'browser_format_unsupported':code===3?'browser_decode_failed':'media_network_error'),'浏览器播放');
    }catch(error){if(valid(ticket))warn(error);}
  }
  async function leavePlayer(){clearResumeUpdate();playRequest++;playerLoading=false;pause();const pending=opening;await checkpoint(true).catch(warn);detach();const old=lease;lease=undefined;mode='list';
    try{const session=old??(pending? (await pending).session:undefined);if(session!==undefined)await raw('playback.close',{session});}catch(error){if(String(error)!=='media_not_loaded')warn(error);}}
  async function changeEpisode(value:number){clearResumeUpdate();if(value===episode)return;await checkpoint(true).catch(warn);episode=value;position=watched=0;await load(true);}
  async function changeQuality(value:string){requestedQuality=quality=value;position=video?.currentTime??position;await load(!source||!!video?.error||playing);}
  function ended(){if(!live||!active||playerLoading||!video.ended)return;playing=false;stopFrames();const next=adjacent(episodes,episode,1);if(next!==undefined)void changeEpisode(next);}
</script>
<svelte:window onkeydown={volumeKey} onblur={resetBoost}/>
<div class="feature-typography feature-hongguo" style={featureFontStyle('hongguo',fontSizes)}>

{#snippet tabs()}<div class="tab-bar"><div class="tabs" aria-label="短剧页签"><button class:active={!accountOnly&&tab==='search'} aria-pressed={!accountOnly&&tab==='search'} title="搜索" onclick={()=>chooseTab('search')}>搜索</button><button class:active={!accountOnly&&tab==='favorites'} aria-pressed={!accountOnly&&tab==='favorites'} title="收藏" onclick={()=>chooseTab('favorites')}>收藏</button><button class:active={accountOnly} aria-pressed={accountOnly} title="短剧设置" onclick={()=>settingsChange(true)}>设置</button></div></div>{/snippet}



{#if showing}
  {#if accountOnly}
    <section class="content-width feature-page feature-settings">{@render tabs()}<div class="settings-content"><h1>红果账号</h1><FeatureFontSizes feature="hongguo" value={fontSizes} disabled={fontsReadOnly} save={saveFontSizes} {notice}/><div class="setting-row"><strong>直连</strong><Switch label="直连" checked={direct} disabled={busy||loginPending(account.state)||account.operation==='pending'} onchange={changeConnection}/></div><div class="setting-row"><strong>默认显示收藏</strong><Switch label="默认显示收藏" checked={defaultFavorites} onchange={value=>defaultFavorites=value}/></div><div class="settings-actions">{#if account.state==='signed_in'}<p>{account.name}</p><button class="subtle-danger" title="退出登录" onclick={logout}>退出登录</button>{:else}<button title="登录" onclick={login} disabled={!active||!live||busy||loginPending(account.state)}>登录</button>{/if}</div></div></section>
  {:else if account.state!=='signed_in'}
    <section class="content-width feature-page feature-settings">{@render tabs()}<div class="settings-actions"><button onclick={login} disabled={!active||!live||busy||loginPending(account.state)}>登录</button></div></section>
  {:else if mode==='player'}
    <section class="player-page"><div class="video-stage" class:paused={!playing} bind:clientWidth={stageWidth} bind:clientHeight={stageHeight}>
      {#if resumeUpdate}
        <div class="resume-banner" role="group" aria-label="选择续播断点">
          <p aria-live="polite">手机已看到第 {resumeUpdate.remote.episode} 集 {formatTime(resumeUpdate.remote.time)}，本机停在第 {resumeUpdate.local.episode} 集 {formatTime(resumeUpdate.local.time)}。</p>
          <div class="resume-actions">
            <button onclick={()=>chooseResume('remote')} disabled={playerLoading}>从手机断点续播</button>
            <button bind:this={localResumeButton} onclick={()=>chooseResume('local')} disabled={playerLoading}>从本机续播</button>
          </div>
        </div>
      {/if}
      <video class="focus-inset" role="button" tabindex="0" onclick={toggle} onkeydown={event=>{if(event.code==='Enter'&&!event.repeat){event.preventDefault();void toggle();}}} onpointerdown={hold} onpointerup={release} onpointercancel={resetBoost} onlostpointercapture={resetBoost} oncontextmenu={event=>event.preventDefault()} bind:this={video} src={source} preload="metadata" crossorigin="anonymous" playsinline bind:muted bind:volume ontimeupdate={()=>{if(video.readyState>0&&seeking===null&&frameTarget===null)position=video.currentTime;}} onplay={()=>{if(!live){video.pause();return;}playing=true;frames();}}
        onwaiting={()=>buffering=true} onplaying={()=>buffering=false}
        onpause={()=>{buffering=false;seeking=null;resetBoost();playing=false;stopFrames();}} onended={ended} onerror={videoError} aria-label="红果短剧视频"><track kind="captions"/></video>
      {#if active&&live&&danmakuEnabled&&danmakuSession!==undefined&&danmakuItems.length}
        <div class="danmaku-overlay" style:height={`${danmakuLine*danmakuLanes}px`} style:--danmaku-line={`${danmakuLine}px`} aria-hidden="true">
          {#each danmakuItems.filter(item=>position*1000>=item.offset_ms&&(position-item.offset_ms/1000)*DANMAKU_SPEED<stageWidth+item.width) as item (item)}
            {@const distance=(position-item.offset_ms/1000)*DANMAKU_SPEED}
            <span style:top={`${item.lane*danmakuLine}px`} style:left={`${stageWidth-distance}px`}>{item.text}</span>
          {/each}
        </div>
      {/if}
      <MediaControls fullscreenEnabled={active&&showing&&!accountOnly} onfullscreenerror={message=>notice(message,true)} title={playerTitle} {playing} loading={playerLoading} {showLoader} failed={playbackError} {position} {duration} bind:seeking seekable={!!source} previousDisabled={adjacent(episodes,episode,-1)===undefined} nextDisabled={adjacent(episodes,episode,1)===undefined} onback={leavePlayer} ontoggle={toggle} onprevious={()=>{const value=adjacent(episodes,episode,-1);if(value!==undefined)void changeEpisode(value);}} onnext={()=>{const value=adjacent(episodes,episode,1);if(value!==undefined)void changeEpisode(value);}} onseek={commitSeek} {volume} {muted} onmute={()=>{muteChosen=true;muted=!muted;}} onvolume={setVolume}>
        {#snippet headerActions()}
          <button class="video-favorite" aria-label={isFavorite(selected?.id)?'取消收藏':'收藏'} title={isFavorite(selected?.id)?'取消收藏':'收藏'} onclick={()=>selected&&favorite(selected)} disabled={!selected||favoriteDisabled(selected.id)}><Icon name="star" filled={isFavorite(selected?.id)}/></button>
        {/snippet}
        {#snippet timeActions()}<Switch label="弹幕" thumbText="弹" checked={danmakuEnabled} disabled={danmakuSession===undefined} onchange={toggleDanmaku}/>{/snippet}
        {#snippet menus()}
          {#if episodes.length}<select aria-label="选集" title="选集" value={episode} onchange={event=>changeEpisode(Number(event.currentTarget.value))}>{#each episodes as value}<option value={value}>第{value}集</option>{/each}</select>{/if}
          <select aria-label="清晰度" title="清晰度" value={quality} onchange={event=>changeQuality(event.currentTarget.value)}>{#each qualities.length?qualities:['360p','480p','720p','1080p'] as value}<option value={value}>{value}</option>{/each}</select>
          <select aria-label="倍速" title="倍速" value={speed} onchange={event=>{speed=Number(event.currentTarget.value);video.playbackRate=speed;}}>{#each [.5,.75,1,1.25,1.5,1.75,2] as value}<option value={value}>{value}×</option>{/each}</select>
        {/snippet}
      </MediaControls>
    </div></section>
  {:else}
    <section class="media-library feature-page">{@render tabs()}
      <form onsubmit={event=>{event.preventDefault();if(tab==='search')void search();else void readFavorites();}}><div class="media-search collection-toolbar" role="toolbar" aria-label={tab==='search'?'搜索工具栏':'收藏工具栏'}><label class="search-box"><Icon name="search" size={16}/>{#if tab==='search'}<input aria-label="搜索短剧" placeholder="搜索短剧" bind:value={query}/>{:else}<input aria-label="筛选收藏" placeholder="筛选收藏" bind:value={favoritesQuery}/>{/if}</label><button type="button" class="icon-button" aria-label={listView==='list'?'切换图标视图':'切换列表视图'} title={listView==='list'?'图标视图':'列表视图'} onclick={toggleView}><Icon name={listView==='list'?'grid':'list'} size={15}/></button><button type="submit" class="icon-button" aria-label={tab==='search'?'搜索':'刷新收藏'} title={tab==='search'?'搜索':'刷新收藏'} disabled={tab==='search'?busy||!query.trim():account.operation==='pending'||favoriteChanges.length>0}><Icon name={tab==='search'?'search':'refresh'} size={15}/></button></div></form>
      {#key tab==='favorites'?`favorites:${favoritesRevision}`:tab}
      {#if listView==='grid'}
      <div class="favorites-grid">{#each visibleItems as item (item.id)}<article class="favorite-tile"><button class="cover-open" aria-label={`播放${item.title}`} onclick={()=>open(item)}><Cover active={active&&live&&item.has_cover!==false} title={item.title} cached={tab==='favorites'?coverCache.get(item.id):undefined} load={()=>readCover(item.id)}/><strong title={item.title}>{item.title}</strong><span class="item-description">{watchedLabel(history[item.id])}{item.episodes?` · 共 ${item.episodes} 集`:''}</span></button><button class="grid-favorite" aria-label={isFavorite(item.id)?`取消收藏${item.title}`:`收藏${item.title}`} disabled={favoriteDisabled(item.id)} onclick={()=>favorite(item)}><Icon name="star" size={15} filled={isFavorite(item.id)}/></button></article>{/each}</div>
      {:else}
      {#each visibleItems as item (item.id)}<div class="media-result collection-row"><div><h2 class="item-title" title={item.title}>{item.title}</h2><span class="item-description">{watchedLabel(history[item.id])}{item.episodes?` · 共 ${item.episodes} 集`:''}</span></div><div class="row-actions"><button aria-label={isFavorite(item.id)?`取消收藏${item.title}`:`收藏${item.title}`} disabled={favoriteDisabled(item.id)} onclick={()=>favorite(item)}><Icon name="star" size={15} filled={isFavorite(item.id)}/></button><button aria-label={`播放${item.title}`} onclick={()=>open(item)}><Icon name="play" size={15}/>播放</button></div></div>{/each}
      {/if}
      {/key}
      {#if tab==='search'&&hasMore}<button disabled={busy} onclick={()=>search(true)}>更多</button>{/if}
      {#if tab==='favorites'}
        {#if favoritesPending||(busy&&!favoritesReady)}<div class="list-empty" role="status">正在获取收藏…</div>
        {:else if account.state!=='signed_in'}<div class="list-empty">请先登录红果账号</div>
        {:else if account.favorites_error&&account.operation_method!=='favorites.set'}<div class="list-empty">{message(account.favorites_error)}</div>
        {:else if !favoritesReady}<div class="list-empty">收藏尚未获取，请刷新</div>
        {:else if visibleFavorites.length===0&&!favoritesQuery.trim()}<div class="list-empty">暂无收藏</div>
        {:else if visibleFavorites.length===0}<div class="list-empty">没有匹配的收藏</div>{/if}
      {:else if searched&&items.length===0}<div class="list-empty">没有搜索结果</div>{/if}
    </section>
  {/if}
  {#if loginPending(account.state)}<div class="dialog-backdrop"><div class="dialog-surface qr-dialog" role="dialog" aria-modal="true" aria-label="扫码登录" tabindex="-1"><h2>使用红果短剧 App 扫码</h2>{#if account.qr_png}<img src={`data:image/png;base64,${account.qr_png}`} alt="红果登录二维码"/>{/if}<button onclick={cancelLogin}>取消</button></div></div>{/if}
{/if}

</div>
<style>
  .resume-banner{position:absolute;z-index:3;inset:56px 0 auto;margin-inline:auto;width:max-content;max-width:calc(100% - 24px);box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:8px 12px;background:var(--surface-base);color:var(--text);border:1px solid var(--line);border-radius:12px}
  .resume-banner p{min-width:0;margin:0}
  .resume-actions{display:flex;flex-wrap:wrap;gap:8px}
  .danmaku-overlay{position:absolute;inset:52px 0 auto;height:88px;overflow:hidden;pointer-events:none}
  .danmaku-overlay span{position:absolute;white-space:nowrap;color:#fff;font-size:var(--feature-danmaku,14px);font-weight:600;line-height:var(--danmaku-line,22px);text-shadow:0 1px 3px #000,0 0 2px #000}
  .qr-dialog{align-items:center}.qr-dialog img{width:220px;height:220px;object-fit:contain;background:white}.qr-dialog button{align-self:stretch}
</style>
