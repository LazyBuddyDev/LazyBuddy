<script lang="ts">
  import FeatureFontSizes from "./FeatureFontSizes.svelte";
  import {featureFontStyle} from "./feature-typography";
  import {invoke} from '@tauri-apps/api/core';
  import {tick,untrack,onDestroy} from 'svelte';
  import Icon from './Icon.svelte';
  import {readerSourceName,onlineSources,hasChapterTitle,pageSize,pageStart,progressLabel,readerError,matchOffsets,wrapMatch,markedRuns,visibleAnchor,restoreAnchor,viewportStep,pageOffset,type Position,type Entry,type Book,type Block,type ReadingPreferences,type OnlinePage,type OnlineEntry,type OnlineBook} from './reader';
  let {fontSizes={},saveFontSizes=async()=>false,fontsReadOnly=false,active,showing,settings,generation,notice,settingsChange}:{fontSizes?:Record<string,number>;saveFontSizes?:(value:Record<string,number>)=>Promise<boolean>;fontsReadOnly?:boolean;active:boolean;showing:boolean;settings:boolean;generation:number;notice:(text:string,error?:boolean)=>void;settingsChange:(settings:boolean)=>void}=$props();
  const collectionLimit=40;
  type CollectionPage={entries:Entry[];total:number;last_book?:string|null};
  type Collection={page:CollectionPage;start:number;query:string;revision:number};
  let book=$state<Book>(),blocks=$state<Block[]>([]);
  let preferences=$state<ReadingPreferences>({font_size:20,line_height:1.9,width:680,page_mode:'horizontal'});
  let chapter=$state(0),start=$state(0),total=$state(0),filter=$state(''),query=$state(''),encoding=$state('auto');
  let loading=$state(false),importing=$state(false),saving=$state(false),directory=$state(false),removing=$state<string>();
  let failure=$state(''),images=$state<Record<string,string>>({});
  let history=$state(false),historyAvailable=$state(false),historyFilter=$state('');
  let collections=$state<{shelf?:Collection;history?:Collection}>({});
  const revision={shelf:0,history:0};
  const collectionKey=$derived(history?'history':'shelf');
  const collection=$derived(collections[collectionKey]);
  const collectionQuery=()=> (history?historyFilter:filter).trim();
  let listBusy=$state(false),listError=$state(''),filterTimer:ReturnType<typeof setTimeout>|undefined;
  let libraryPaging=false;let refreshQueued=false;
  let libraryScroll=$state<HTMLElement>();let shelfScrollTop=0,historyScrollTop=0;
  let searchSource=$state<OnlinePage['source']>('fanqie');
  let availableSources=$state<OnlinePage['source'][]>(['fanqie']);
  let online=$state(false),onlineAvailable=$state(false),onlineQuery=$state(''),onlineTerm=$state(''),onlineError=$state(''),onlineSearching=$state(false),changingView=$state(false);
  let onlinePage=$state<OnlinePage>(),onlineHistory=$state<number[]>([]),onlineScroll=$state<HTMLElement>();
  let onlineScrollTop=0;
  let detailsAvailable=$state(false),onlineSelection=$state<OnlineEntry>(),onlineDetail=$state<OnlineBook>(),onlineOpening=$state(false),directoryPage=$state(0);
  let detailScroll=$state<HTMLElement>();let detailScrollTop=0;
  let shelfAvailable=$state(false),bodyAvailable=$state(false),membershipAvailable=$state(false),adding=$state(false),detailFromShelf=$state(false);
  let importDialog=$state<HTMLDialogElement>(),importPaths=$state<string[]>([]),selectingFiles=$state(false);let pickRun=0;
  let readingFavorite=$state(false);
  let chapterVersion:string|undefined;
  let selectedMembership=$state<Entry|null>();
  const shelved=$derived(selectedMembership!=null);
  let onlineTicket:ReturnType<typeof lease>|undefined;
  let scroll=$state<HTMLElement>();let epoch=0;let capabilitiesLoaded=false;
  let currentPosition:Position|undefined;let restoring=false;let timer:ReturnType<typeof setTimeout>|undefined;
  let stagedPosition:Position|undefined;let checkpointWrites:Promise<unknown>=Promise.resolve();
  let suspended=true;let turning=$state(false),extending=$state(false),offset=$state(0),extent=$state(0);
  let finishTurn:(()=>void)|undefined;let swapping=false;
  const horizontal=$derived(preferences.page_mode==='horizontal');
  function needsMore(){return !!scroll&&start+blocks.length<total&&extent-offset<(horizontal?scroll.getBoundingClientRect().width:scroll.clientHeight)*2;}
  function metrics(){if(scroll){offset=horizontal?scroll.scrollLeft:scroll.scrollTop;extent=horizontal?scroll.scrollWidth-scroll.getBoundingClientRect().width:scroll.scrollHeight-scroll.clientHeight;}}
  let searchOpen=$state(false),searchQuery=$state(''),matchCurrent=$state(-1),matchTotal=$state(0);
  let searchBlocks:{id:string;index:number;count:number}[]=[];let searchRun=0;
  let selectedMatch=$state<{id:string;offset:number}>();
  function clearSearch(){searchRun++;searchQuery='';searchBlocks=[];matchCurrent=-1;matchTotal=0;selectedMatch=undefined;}
  async function toggleDirectory(){if(loading||turning||extending)return;await checkpoint();directory=!directory;await tick();if(scroll&&currentPosition)restoreAnchor(scroll,currentPosition);}

  let importRun=0;let waitTimer:ReturnType<typeof setTimeout>|undefined;let wake:(()=>void)|undefined;
  let observer:IntersectionObserver|undefined;let resourceQueue:string[]=[];let readingImages=false;
  const lease=()=>({epoch,generation,cancelled:false});
  const valid=(ticket:ReturnType<typeof lease>)=>!ticket.cancelled&&active&&ticket.epoch===epoch&&ticket.generation===generation;
  async function call<T>(method:string,args:Record<string,unknown>={},ticket=lease()):Promise<T>{
    if(!valid(ticket))throw Error('inactive_reader_page');
    const result=await invoke<T>('reader_call',{method,args,generation:ticket.generation});
    if(!valid(ticket))throw Error('stale_reader_reply');return result;
  }
  function report(error:unknown,ticket=lease(),context=''){if(valid(ticket)){failure=(context?`${context}：`:'')+readerError(error);notice(failure,true);}}
  function atCollection(){return active&&!settings&&!online&&!book;}
  async function collectionPage(method:string,start:number,limit:number,ticket:ReturnType<typeof lease>,query?:string){
    const page=await call<CollectionPage>(method,{start,limit,...(query===undefined?{}:{query})},ticket);
    if(!Number.isSafeInteger(page.total)||page.total<0||page.total>5000||!Array.isArray(page.entries)
      ||page.entries.length!==Math.min(limit,Math.max(0,page.total-start)))throw Error('invalid_reader_reply');
    return page;
  }
  async function readCollection(method:string,start:number,query:string,ticket:ReturnType<typeof lease>):Promise<CollectionPage>{
    if(libraryPaging)return collectionPage(method,start,collectionLimit,ticket,query);
    if(!query)return collectionPage(method,start,collectionLimit,ticket);
    // Older packages only support offset pagination. Scan on an explicit filter, never on entry.
    const matching:Entry[]=[];let response:CollectionPage,offset=0;const needle=query.toLocaleLowerCase();
    do{
      response=await collectionPage(method,offset,100,ticket);
      matching.push(...response.entries.filter(e=>e.title.toLocaleLowerCase().includes(needle)));
      offset+=response.entries.length;
    }while(offset<response.total&&query===collectionQuery());
    if(method==='library.list')matching.sort((a,b)=>b.updated_ms-a.updated_ms);
    return {entries:matching.slice(start,start+collectionLimit),total:matching.length,last_book:response.last_book};
  }
  function scheduleFilter(){
    clearTimeout(filterTimer);
    filterTimer=setTimeout(()=>{filterTimer=undefined;void list();},200);
  }
  async function list(ticket=lease(),target?:number){
    if(!atCollection()||!valid(ticket))return;
    if(listBusy){refreshQueued=true;return;}
    const key=collectionKey,query=collectionQuery(),previous=collections[key];
    const readRevision=revision[key];
    if(target===undefined&&previous?.revision===readRevision&&previous.query===query)return;
    let offset=target??(previous?.query===query?previous.start:0);
    const method=key==='history'?'history.list':'library.list';
    listBusy=true;listError='';
    try{
      let page=await readCollection(method,offset,query,ticket);
      if(offset>=page.total&&offset>0&&query===collectionQuery()){
        offset=Math.max(0,Math.floor((page.total-1)/collectionLimit)*collectionLimit);
        page=await readCollection(method,offset,query,ticket);
      }
      if(atCollection()&&key===collectionKey&&query===collectionQuery()){
        if(previous?.start!==offset||previous.query!==query){
          if(key==='history')historyScrollTop=0;else shelfScrollTop=0;
        }
        collections[key]={page,start:offset,query,revision:readRevision};
        await restoreCollectionScroll(ticket);
      }
    }catch(error){if(valid(ticket)&&key===collectionKey&&query===collectionQuery()){listError=readerError(error);notice(listError,true);}}
    finally{if(valid(ticket)){listBusy=false;const refresh=refreshQueued;refreshQueued=false;if(query!==collectionQuery())scheduleFilter();else if(refresh&&collections[key]?.revision!==revision[key]&&!listError)void list(ticket);}}
  }
  async function restoreCollectionScroll(ticket:ReturnType<typeof lease>){
    await tick();if(valid(ticket)&&atCollection()&&libraryScroll)libraryScroll.scrollTop=history?historyScrollTop:shelfScrollTop;
  }
  async function activate(){
    suspended=false;
    const ticket=lease();failure='';
    try{
      preferences=await call<ReadingPreferences>('preferences.get',{},ticket);
      if(!settings&&!capabilitiesLoaded){const health=await call<{capabilities:string[];sources?:OnlinePage['source'][];source_channels?:Record<string,string>}>('health',{},ticket);onlineAvailable=health.capabilities.includes('online_search');detailsAvailable=health.capabilities.includes('online_details');shelfAvailable=health.capabilities.includes('online_shelf');bodyAvailable=health.capabilities.includes('online_body');membershipAvailable=health.capabilities.includes('shelf_membership');historyAvailable=health.capabilities.includes('browsing_history');libraryPaging=health.capabilities.includes('library_paging');availableSources=(health.sources??['fanqie']).filter(s=>s in onlineSources&&(s==='fanqie'||health.source_channels?.[s]==='app'));capabilitiesLoaded=true;}
      if(atCollection()){await restoreCollectionScroll(ticket);await list(ticket);}
      if(!settings&&!online&&book){await tick();if(currentPosition&&scroll)restoreAnchor(scroll,currentPosition);metrics();if(needsMore())await extend(1,ticket);watchImages();}
      if(!settings&&online){await tick();if(valid(ticket)&&onlineScroll)onlineScroll.scrollTop=onlineScrollTop;}
      if(!settings&&online&&onlineSelection){await tick();if(valid(ticket)&&detailScroll)detailScroll.scrollTop=detailScrollTop;if(onlineDetail&&selectedMembership===undefined)await lookupMembership(onlineDetail.source,onlineDetail.id,ticket);}
    }catch(error){report(error,ticket);}
  }
  function stopLocal(){
    closeImport();
    suspended=true;finishTurn?.();if(scroll)scroll.scrollTo({left:scroll.scrollLeft,top:scroll.scrollTop,behavior:'instant'});turning=false;extending=false;restoring=false;swapping=false;
    epoch++;searchRun++;importRun++;clearTimeout(timer);timer=undefined;clearTimeout(waitTimer);wake?.();wake=undefined;
    clearTimeout(filterTimer);filterTimer=undefined;listBusy=false;refreshQueued=false;
    if(adding&&onlineDetail)selectedMembership=undefined;
    observer?.disconnect();observer=undefined;resourceQueue=[];images={};readingImages=false;importing=false;loading=false;saving=false;onlineSearching=false;onlineOpening=false;adding=false;
  }
  export async function suspend(capture=true){
    if(capture&&!suspended&&!settings)await checkpoint(true);
    stopLocal();
  }
  export function resume(){if(active&&suspended)void activate();}
  $effect(()=>{const enabled=active;const gen=generation;const prefs=settings;untrack(()=>{stopLocal();if(enabled)void activate();});});
  onDestroy(()=>stopLocal());
  async function checkpoint(final=false){
    if((!active&&!final)||settings||online||!book||!scroll||restoring||swapping||!blocks.length)return;
    const anchor=visibleAnchor(scroll);if(!anchor)return;
    const position:Position={book_id:book.id,content_version:book.content_version,chapter_id:book.chapters[chapter].id,...(chapterVersion?{chapter_version:chapterVersion}:{}),...anchor};
    currentPosition=position;
    if(JSON.stringify(position)===JSON.stringify(stagedPosition)){await checkpointWrites;return;}
    stagedPosition=position;const ownerGeneration=generation;
    revision.shelf++;revision.history++;
    for(const page of Object.values(collections)){
      const entry=page?.page.entries.find(e=>e.id===position.book_id);if(entry)entry.position=position;
    }
    const write=checkpointWrites.catch(()=>{}).then(()=>invoke('reader_checkpoint',{position,generation:ownerGeneration}));checkpointWrites=write;
    try{await write;}catch(error){if(stagedPosition===position)stagedPosition=undefined;throw error;}
  }
  function onScroll(){
    if(!active||settings||online||suspended||restoring||turning)return;metrics();
    if(!loading&&!extending&&needsMore())void extend(1).catch(error=>report(error));
    const ticket=lease();void checkpoint().catch(error=>report(error,ticket));
    clearTimeout(timer);timer=setTimeout(()=>{timer=undefined;void call('progress.flush',{},ticket).catch(error=>report(error,ticket));},600);
  }
  async function open(entry:Entry,selectedChapter?:string){
    if(loading||!active)return;const ticket=lease();loading=true;failure='';notice('');
    try{
      await checkpoint();await call('progress.flush',{},ticket);
      revision.history++;
      const result=await call<{book:Book;position:Position|null;in_shelf?:boolean}>('book.open',{book_id:entry.id},ticket);
      readingFavorite=result.in_shelf??entry.in_shelf??true;
      if(entry.source.format==='online'&&!bodyAvailable){
        onlineSelection={id:entry.source.id,title:result.book.title,author:result.book.author,description:result.book.description??''};
        onlineDetail={...onlineSelection,source:entry.source.kind as OnlinePage['source'],chapters:result.book.chapters};
        selectedMembership=readingFavorite?entry:null;
        detailFromShelf=true;online=true;directoryPage=0;detailScrollTop=0;onlineError='';return;
      }
      const target=result.book;const position=selectedChapter?undefined:result.position??undefined;
      const next=Math.max(0,target.chapters.findIndex(c=>c.id===(selectedChapter??position?.chapter_id)));
      await load(next,position?pageStart(position.block_id):0,position,ticket,target);
      if(!valid(ticket))return;query='';clearSearch();
      if(target.warnings.length)notice(target.warnings.join('；'));
    }catch(error){report(error,ticket,entry.title);if(valid(ticket)&&online)onlineError=readerError(error);}finally{if(valid(ticket))loading=false;}
  }
  async function load(nextChapter:number,nextStart=0,position?:Position,ticket=lease(),target=book){
    if(!target)return;
    if(target.source.format==='online'){
      const metadata=await onlineRequest<{total:number;chapter_version:string}>('online.chapter',{book_id:target.id,chapter_id:target.chapters[nextChapter].id},ticket);
      if(!metadata)return;
      if(position&&position.chapter_version!==metadata.chapter_version){position=undefined;nextStart=0;notice('章节内容已变化，已回到本章开头');}
      if(nextStart<0)nextStart=Math.max(0,Math.floor((metadata.total-1)/pageSize)*pageSize);
    }
    const result=await call<{blocks:Block[];start:number;total:number;chapter_version?:string|null}>('chapter.read',{book_id:target.id,chapter_id:target.chapters[nextChapter].id,start:nextStart},ticket);
    observer?.disconnect();resourceQueue=[];images={};
    restoring=true;book=target;online=false;blocks=result.blocks;chapter=nextChapter;start=result.start;total=result.total;chapterVersion=result.chapter_version??undefined;currentPosition=position;
    book.chapters[nextChapter].blocks=total;
    await tick();if(!valid(ticket))return;
    if(!scroll){restoring=false;return;}scroll.scrollTop=0;scroll.scrollLeft=0;if(position)restoreAnchor(scroll,position);restoring=false;
    metrics();if(needsMore())await extend(1,ticket);if(!valid(ticket))return;await checkpoint();watchImages();
  }
  async function move(nextChapter:number,nextStart=0,ticket=lease()){
    if(!book||loading||nextChapter<0||nextChapter>=book.chapters.length)return;
    if(nextChapter!==chapter)clearSearch();
    loading=true;failure='';notice('');
    try{await checkpoint();await call('progress.flush',{},ticket);await load(nextChapter,nextStart,undefined,ticket);}catch(error){report(error,ticket,`${book.title} · ${book.chapters[nextChapter].title}`);}finally{if(valid(ticket))loading=false;}
  }
  async function back(){
    if(loading||turning||extending)return;
    const ticket=lease();try{await checkpoint();await call('progress.flush',{},ticket);book=undefined;blocks=[];observer?.disconnect();images={};await restoreCollectionScroll(ticket);await list(ticket);}catch(error){report(error,ticket);}
  }
  async function extend(direction:number,ticket=lease()){
    if(!book||!scroll||extending)return;
    const next=direction>0?start+blocks.length:Math.max(0,start-pageSize);
    if(direction>0?next>=total:start===0)return;
    extending=true;
    try{
      const result=await call<{blocks:Block[];start:number}>('chapter.read',{book_id:book.id,chapter_id:book.chapters[chapter].id,start:next},ticket);
      if(!result.blocks.length)throw Error('invalid_reader_reply');
      const anchor=visibleAnchor(scroll);restoring=true;
      let combined=direction>0?[...blocks,...result.blocks]:[...result.blocks,...blocks];
      if(direction<0)start=result.start;
      if(combined.length>pageSize*3){
        if(direction>0){start+=pageSize;combined=combined.slice(pageSize);}else combined=combined.slice(0,pageSize*3);
      }
      blocks=combined;resourceQueue=[];
      const resources=new Set(blocks.map(b=>b.resource));images=Object.fromEntries(Object.entries(images).filter(([id])=>resources.has(id)));
      await tick();if(!valid(ticket))return;
      if(anchor)restoreAnchor(scroll,anchor);metrics();watchImages();
    }finally{if(valid(ticket)){restoring=false;extending=false;}}
  }
  async function exchangePage(direction:number,ticket:ReturnType<typeof lease>,change:()=>Promise<boolean|void>){
    if(!scroll)return false;
    const element=scroll,frame=element.parentElement!;
    const old={chapter,start,total,blocks,images,currentPosition,chapterVersion,x:element.scrollLeft,y:element.scrollTop};
    const ghost=element.cloneNode(true) as HTMLElement;
    ghost.classList.remove('reader-scroll');ghost.setAttribute('aria-hidden','true');ghost.inert=true;
    ghost.querySelectorAll('[data-block],[data-resource]').forEach(node=>{node.removeAttribute('data-block');node.removeAttribute('data-resource');});
    Object.assign(ghost.style,{position:'absolute',inset:'0',width:'100%',height:'100%',overflow:'hidden',pointerEvents:'none',containerType:'size',scrollbarGutter:getComputedStyle(element).scrollbarGutter,background:getComputedStyle(element).background});
    ghost.dataset.readerSnapshot='true';frame.append(ghost);ghost.scrollLeft=old.x;ghost.scrollTop=old.y;
    let done=false,cancelled=false;const animations:Animation[]=[];swapping=true;element.style.opacity='0';
    const finish=(rollback:boolean)=>{
      if(done)return;done=true;cancelled=rollback;animations.forEach(animation=>animation.cancel());ghost.remove();element.style.opacity='';
      if(finishTurn===cancel)finishTurn=undefined;
      if(rollback){ticket.cancelled=true;turning=false;loading=false;extending=false;restoring=false;resourceQueue=[];observer?.disconnect();chapter=old.chapter;start=old.start;total=old.total;blocks=old.blocks;images=old.images;currentPosition=old.currentPosition;chapterVersion=old.chapterVersion;
        const restored=lease();void tick().then(()=>{if(valid(restored)&&scroll===element&&!turning&&!loading){if(old.currentPosition)restoreAnchor(element,old.currentPosition);else{element.scrollLeft=old.x;element.scrollTop=old.y;}metrics();watchImages();}});
      }
      swapping=false;
    };
    const cancel=()=>finish(true);finishTurn=cancel;
    try{
      const changed=await change();if(changed===false||cancelled||!valid(ticket))return false;
      await tick();if(cancelled||!valid(ticket))return false;
      element.style.opacity='';
      if(preferences.page_mode!=='scroll'&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        const axis=horizontal?'X':'Y',distance=horizontal?element.getBoundingClientRect().width:element.clientHeight;
        const timing={duration:240,easing:'cubic-bezier(.2,.8,.2,1)',fill:'both' as FillMode};
        animations.push(ghost.animate([{transform:`translate${axis}(0)`},{transform:`translate${axis}(${-direction*distance}px)`}],timing));
        animations.push(element.animate([{transform:`translate${axis}(${direction*distance}px)`},{transform:`translate${axis}(0)`}],timing));
        await Promise.allSettled(animations.map(animation=>animation.finished));
      }
      if(cancelled||!valid(ticket))return false;finish(false);return true;
    }finally{if(!done)finish(true);}
  }
  async function turn(direction:number){
    if(!active||settings||suspended||!book||!scroll||loading||turning||extending)return;
    const ticket=lease();turning=true;
    try{
      await checkpoint();if(!valid(ticket)||!scroll)return;
      let step=horizontal?scroll.getBoundingClientRect().width:viewportStep(scroll.clientHeight,preferences.font_size*preferences.line_height);
      metrics();
      if(direction>0&&extent-offset<step*2&&start+blocks.length<total||direction<0&&offset<step&&start>0)await extend(direction,ticket);
      if(!valid(ticket))return;metrics();step=horizontal?scroll.getBoundingClientRect().width:viewportStep(scroll.clientHeight,preferences.font_size*preferences.line_height);
      if(direction>0&&offset>=extent-1||direction<0&&offset<=1){
        const next=chapter+direction;if(next<0||next>=book.chapters.length)return;
        const blockStart=direction>0?0:book.source.format==='online'?-1:Math.floor((book.chapters[next].blocks-1)/pageSize)*pageSize;
        const changed=await exchangePage(direction,ticket,async()=>{
          await move(next,blockStart,ticket);if(!valid(ticket)||chapter!==next||!scroll)return false;
          if(direction<0){metrics();scroll.scrollTo({left:horizontal?extent:0,top:horizontal?0:extent,behavior:'instant'});}
        });if(!changed)return;
      }else{
        restoring=true;const target=pageOffset(offset,step,extent,direction);
        const changed=await exchangePage(direction,ticket,async()=>{scroll!.scrollTo({left:horizontal?target:0,top:horizontal?0:target,behavior:'instant'});});
        if(!changed)return;restoring=false;
      }
      metrics();await checkpoint();if(needsMore())await extend(1,ticket);
    }catch(error){report(error,ticket);}finally{if(valid(ticket)){turning=false;restoring=false;}}
  }
  function readingKey(event:KeyboardEvent){
    if(!active||settings||!book||event.defaultPrevented)return;
    if(event.ctrlKey||event.altKey||event.metaKey||event.shiftKey)return;
    if(event.target instanceof Element){
      if(event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))return;
      if(event.target.closest('button')&&!event.target.closest('.reader-navigation'))return;
    }
    if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();void turn(event.key==='ArrowRight'?1:-1);}
  }
  function wheel(event:WheelEvent){
    if(preferences.page_mode==='scroll'||event.ctrlKey||!active||settings||suspended)return;
    event.preventDefault();if(Math.abs(event.deltaY||event.deltaX)>8)void turn((event.deltaY||event.deltaX)>0?1:-1);
  }
  function wheelInput(element:HTMLElement){element.addEventListener('wheel',wheel,{passive:false});return{destroy:()=>element.removeEventListener('wheel',wheel)};}
  $effect(()=>{
    const element=scroll;if(!element||!active||settings)return;
    let size=element.getBoundingClientRect();
    const resize=new ResizeObserver(()=>{
      const next=element.getBoundingClientRect();if(next.width===size.width&&next.height===size.height)return;size=next;
      if(!active||suspended)return;
      if(turning&&finishTurn){finishTurn();return;}
      if(restoring)return;restoring=true;if(currentPosition)restoreAnchor(element,currentPosition);metrics();restoring=false;
    });resize.observe(element);return()=>resize.disconnect();
  });
  function watchImages(){
    observer?.disconnect();if(!active||settings||!scroll)return;
    const ticket=lease();
    observer=new IntersectionObserver(rows=>{
      if(!valid(ticket))return;
      for(const row of rows)if(row.isIntersecting){const id=(row.target as HTMLElement).dataset.resource;if(id&&!images[id]&&!resourceQueue.includes(id))resourceQueue.push(id);observer?.unobserve(row.target);}
      void drainImages(ticket);
    },{root:scroll});
    scroll.querySelectorAll('[data-resource]').forEach(element=>observer!.observe(element));
  }
  async function drainImages(ticket:ReturnType<typeof lease>){
    if(readingImages)return;readingImages=true;const owner=book?.id;
    try{while(resourceQueue.length&&valid(ticket)&&owner===book?.id){const id=resourceQueue.shift()!;try{const result=await call<{url:string}>('resource.read',{book_id:owner,resource_id:id},ticket);if(owner===book?.id&&blocks.some(b=>b.resource===id))images[id]=result.url;}catch(error){report(error,ticket);}}}finally{if(valid(ticket))readingImages=false;}
  }
  async function find(direction=0){
    if(!book||!query.trim()||loading||turning||extending)return;
    const ticket=lease();const run=++searchRun;loading=true;failure='';notice('');
    const needle=query.trim();
    try{
      if(searchQuery!==needle){
        const found:{id:string;index:number;count:number}[]=[];let count=0;
        for(let offset=0;offset<book.chapters[chapter].blocks;offset+=pageSize){
          const page=await call<{blocks:Block[]}>('chapter.read',{book_id:book.id,chapter_id:book.chapters[chapter].id,start:offset},ticket);
          if(run!==searchRun)return;
          page.blocks.forEach((block,index)=>{if(block.kind==='image')return;const hits=matchOffsets(block.text,needle).length;if(hits){found.push({id:block.id,index:offset+index,count:hits});count+=hits;}});
        }
        searchBlocks=found;matchTotal=count;matchCurrent=-1;searchQuery=needle;
      }
      if(!matchTotal){notice('本章未找到匹配内容');return;}
      const next=wrapMatch(matchCurrent<0?(direction<0?-1:0):matchCurrent+direction,matchTotal);
      let ordinal=next;const block=searchBlocks.find(item=>{if(ordinal<item.count)return true;ordinal-=item.count;return false;})!;
      const page=await call<{blocks:Block[]}>('chapter.read',{book_id:book.id,chapter_id:book.chapters[chapter].id,start:pageStart(block.id)},ticket);
      if(run!==searchRun)return;
      const text=page.blocks.find(b=>b.id===block.id)!.text;
      const offset=matchOffsets(text,needle)[ordinal];
      matchCurrent=next;selectedMatch={id:block.id,offset};
      const target:Position={book_id:book.id,content_version:book.content_version,chapter_id:book.chapters[chapter].id,...(chapterVersion?{chapter_version:chapterVersion}:{}),block_id:block.id,offset:Array.from(text.slice(0,offset)).length};
      await load(chapter,pageStart(block.id),target,ticket);
    }catch(error){report(error,ticket);}finally{if(valid(ticket))loading=false;}
  }
  async function setPreference<K extends keyof ReadingPreferences>(key:K,value:ReadingPreferences[K]){
    if(saving||!active)return;const ticket=lease();saving=true;
    if(key==='history_limit')revision.history++;
    try{preferences=await call<ReadingPreferences>('preferences.set',{...preferences,[key]:value},ticket);}catch(error){report(error,ticket);}finally{if(valid(ticket))saving=false;}
  }
  const delay=()=>new Promise<void>(resolve=>{wake=resolve;waitTimer=setTimeout(()=>{wake=undefined;resolve();},150);});
  async function selectTab(next:boolean,nextHistory=false){
    if(changingView||!active)return;
    if(detailFromShelf){await backOnline();await selectTab(next,nextHistory);return;}
    if(settings){if(online!==next||history!==nextHistory){book=undefined;blocks=[];}online=next;history=nextHistory;settingsChange(false);return;}
    if(online===next&&history===nextHistory)return;
    const ticket=lease();changingView=true;
    try{
      if(book){await checkpoint();await call('progress.flush',{},ticket);}
      if(importing||onlineSearching||onlineOpening||loading)await call('lifecycle.suspend',{},ticket);
      if(!valid(ticket))return;
      stopLocal();online=next;history=nextHistory;book=undefined;blocks=[];failure='';listError='';notice('');resume();
    }
    catch(error){report(error,ticket);}finally{changingView=false;}
  }
  async function searchOnline(action:'search'|'next'|'previous'='search'){
    if(!online||settings||onlineSearching||onlineOpening||changingView||!active)return;
    const term=action==='search'?onlineQuery.trim():onlineTerm;
    const cursor=action==='search'?0:action==='next'?onlinePage?.next_cursor:onlineHistory.at(-1);
    if(!term||cursor==null)return;
    const ticket=lease();onlineSearching=true;onlineError='';
    try{
      const result=await onlineRequest<OnlinePage>('online.search',{source:searchSource,query:term,cursor},ticket);if(!result)return;
      onlineHistory=action==='search'?[]:action==='next'?[...onlineHistory,onlinePage!.cursor]:onlineHistory.slice(0,-1);
      onlineTerm=term;onlinePage=result;onlineScrollTop=0;await tick();if(valid(ticket)&&onlineScroll)onlineScroll.scrollTop=0;
    }catch(error){if(valid(ticket)){onlineError=readerError(error);notice(onlineError,true);}}finally{if(valid(ticket))onlineSearching=false;}
  }
  async function onlineRequest<T>(method:'online.search'|'online.detail'|'online.chapter',args:Record<string,unknown>,ticket:ReturnType<typeof lease>):Promise<T|undefined>{
    onlineTicket=ticket;
    const job=await call<{job:number;status:string;result?:T}>(method,args,ticket);
    if(job.status==='complete')return job.result;
    let status:{status:string;error?:string;result?:T};
    do{await delay();if(!valid(ticket))return;status=await call('online.status',{job:job.job},ticket);}while(status.status==='pending');
    if(status.status==='failed')throw status.error;
    return status.status==='complete'?status.result:undefined;
  }
  async function lookupMembership(source:string,id:string,ticket:ReturnType<typeof lease>){
    let entry:Entry|null=null;
    if(shelfAvailable&&libraryPaging){
      entry=(await call<{entry:Entry|null}>('library.lookup',{source,book_id:id},ticket)).entry;
    }else if(shelfAvailable){
      let offset=0;
      for(;;){
        const page=await collectionPage('library.list',offset,100,ticket);
        entry=page.entries.find(e=>e.source.kind===source&&e.source.id===id)??null;
        offset+=page.entries.length;
        if(entry||offset>=page.total||!online||onlineSelection?.id!==id)break;
      }
    }
    if(valid(ticket)&&online&&onlineDetail?.source===source&&onlineSelection?.id===id)selectedMembership=entry;
  }
  async function openOnline(entry:OnlineEntry){
    if(!online||!active||settings||onlineSearching||onlineOpening)return;
    const ticket=lease();detailFromShelf=false;onlineSelection=entry;onlineDetail=undefined;selectedMembership=undefined;directoryPage=0;detailScrollTop=0;onlineOpening=true;onlineError='';
    try{const detail=await onlineRequest<OnlineBook>('online.detail',{source:onlinePage?.source??searchSource,book_id:entry.id},ticket);if(detail&&valid(ticket)){onlineDetail=detail;await lookupMembership(detail.source,detail.id,ticket);}}
    catch(error){if(valid(ticket)){onlineError=readerError(error);notice(onlineError,true);}}finally{if(valid(ticket))onlineOpening=false;}
  }
  async function backOnline(){
    if(onlineTicket)onlineTicket.cancelled=true;
    const ticket=lease(),pending=onlineOpening;onlineOpening=false;onlineSelection=undefined;onlineDetail=undefined;selectedMembership=undefined;onlineError='';notice('');
    clearTimeout(waitTimer);wake?.();wake=undefined;
    if(pending){try{await call('lifecycle.suspend',{},ticket);}catch(error){report(error,ticket);}}
    if(!valid(ticket))return;
    if(detailFromShelf){detailFromShelf=false;online=false;await restoreCollectionScroll(ticket);await list(ticket);return;}
    await tick();if(onlineScroll)onlineScroll.scrollTop=onlineScrollTop;
  }
  async function readOnline(chapter?:string){
    if(!onlineDetail||loading||adding||shelfAvailable&&selectedMembership===undefined)return;
    const ticket=lease();let entry=selectedMembership;
    if(!entry){
      if(!membershipAvailable)return;
      loading=true;onlineError='';
      try{entry=(await call<{book:Entry}>('online.open',{source:onlineDetail.source,book_id:onlineDetail.id},ticket)).book;}
      catch(error){if(valid(ticket)){onlineError=readerError(error);notice(onlineError,true);}return;}
      finally{if(valid(ticket))loading=false;}
    }
    if(entry&&valid(ticket))await open(entry,chapter);
  }
  async function changeFavorite(bookId:string,inShelf:boolean,ticket=lease()){
    revision.shelf++;revision.history++;
    return (await call<{book:Entry}>('library.favorite',{book_id:bookId,in_shelf:inShelf},ticket)).book;
  }
  async function toggleOnlineFavorite(){
    if(adding||!onlineDetail||selectedMembership===undefined)return;
    const ticket=lease(),{id:sourceId,source}=onlineDetail,entry=selectedMembership;
    adding=true;revision.shelf++;revision.history++;onlineError='';
    try{
      const updated=entry?await changeFavorite(entry.id,false,ticket):(await call<{book:Entry}>('library.add',{source,book_id:sourceId},ticket)).book;
      if(valid(ticket)&&onlineDetail?.source===source&&onlineSelection?.id===sourceId){selectedMembership=entry?null:updated;notice(entry?'已移出书架':'已加入书架');}
    }catch(error){if(valid(ticket)&&onlineSelection?.id===sourceId){onlineError=readerError(error);notice(onlineError,true);}}finally{if(valid(ticket))adding=false;}
  }
  async function toggleReadingFavorite(){
    if(!book||adding)return;
    const ticket=lease(),id=book.id,next=!readingFavorite;adding=true;
    try{await changeFavorite(id,next,ticket);if(valid(ticket)&&book?.id===id){readingFavorite=next;notice(next?'已加入书架':'已移出书架');}}
    catch(error){if(book?.id===id)report(error,ticket);}finally{if(valid(ticket))adding=false;}
  }
  function clearImport(){pickRun++;importPaths=[];selectingFiles=false;}
  function closeImport(){importDialog?.close();clearImport();}
  function openImport(){if(!active||importing||settings)return;clearImport();importDialog?.showModal();}
  async function pickImportFiles(){
    if(selectingFiles||!active)return;
    const ticket=lease(),run=++pickRun;selectingFiles=true;
    try{const paths=await invoke<string[]>('reader_pick',{generation:ticket.generation});if(valid(ticket)&&run===pickRun&&importDialog?.open&&paths.length)importPaths=paths;}
    catch(error){if(run===pickRun&&importDialog?.open)report(error,ticket);}finally{if(valid(ticket)&&run===pickRun)selectingFiles=false;}
  }
  function directoryMove(direction:number){directoryPage+=direction;detailScrollTop=0;if(detailScroll)detailScroll.scrollTop=0;}
  async function importBooks(){
    if(importing||!importPaths.length||selectingFiles)return;const paths=[...importPaths];closeImport();const ticket=lease();const run=++importRun;importing=true;failure='';
    const results:string[]=[];let imported=0,duplicates=0,failed=0;
    try{
      if(!valid(ticket)||run!==importRun)return;
      for(const path of paths){
        if(!valid(ticket)||run!==importRun)break;
        const name=path.split(/[\\/]/).pop()??'文件';
        notice(`正在导入：${name}`);
        const job=await call<{job:number}>('library.import',{path,encoding},ticket);
        let status:{status:string;error?:string;result?:{duplicate:boolean;restored?:boolean;warnings?:string[]}};
        do{await delay();if(!valid(ticket)||run!==importRun)return;revision.shelf++;status=await call('import.status',{job:job.job},ticket);}while(status.status==='pending');
        if(status.status==='complete'){if(status.result?.duplicate)duplicates++;else imported++;}else failed++;
        const message=status.status==='complete'?(status.result?.restored?'已重新加入书架':status.result?.duplicate?'已在书架':'已导入'):(status.error?readerError(status.error):'已取消');
        results.push(`${name}：${message}`);
      }
      if(results.length)notice([`导入完成：成功 ${imported} 本，已存在 ${duplicates} 本，失败 ${failed} 本`,...results].join('\n'),failed>0);
    }catch(error){if(valid(ticket)){failure=readerError(error);notice([`导入未完成：${failure}`,...results].join('\n'),true);}}finally{if(valid(ticket)&&run===importRun){importing=false;revision.shelf++;await list(ticket);}}
  }
  async function remove(entry:Entry){
    const ticket=lease();revision.shelf++;revision.history++;
    try{if(membershipAvailable)await changeFavorite(entry.id,false,ticket);else await call('library.remove',{book_id:entry.id},ticket);removing=undefined;revision.shelf++;await list(ticket);}
    catch(error){report(error,ticket);if(!membershipAvailable&&String(error)==='removal_cleanup_pending'){removing=undefined;revision.shelf++;await list(ticket);}}
  }

</script>
<svelte:window onkeydown={readingKey}/>
<div class="feature-typography feature-reader" style={featureFontStyle('reader',fontSizes)}>


<section hidden={!showing} class="reader-page feature-page" class:reader-content={!settings} data-testid="reader" data-active={active}>
<div class="tab-bar"><div class="tabs" aria-label="小说页签"><button class:active={!settings&&online&&!detailFromShelf} aria-pressed={!settings&&online&&!detailFromShelf} title={onlineAvailable?'搜索小说':'更新小说功能后可使用在线搜书'} disabled={!onlineAvailable||changingView} onclick={()=>selectTab(true)}>在线搜书</button><button class:active={!settings&&(!online||detailFromShelf)&&!history} aria-pressed={!settings&&(!online||detailFromShelf)&&!history} title="书架" disabled={changingView} onclick={()=>selectTab(false)}>书架</button><button class:active={!settings&&!online&&history} aria-pressed={!settings&&!online&&history} title={historyAvailable?'浏览记录':'更新小说功能后可使用浏览记录'} disabled={!historyAvailable||changingView} onclick={()=>selectTab(false,true)}>浏览记录</button><button class:active={settings} aria-pressed={settings} title="阅读设置" onclick={()=>settingsChange(true)}>设置</button></div></div>
{#if settings}
  <section><div class="settings-content"><h1>阅读设置</h1><FeatureFontSizes feature="reader" value={fontSizes} disabled={fontsReadOnly} save={saveFontSizes} {notice}>    <div class="setting-row"><label for="reader-font">正文字号</label><select id="reader-font" disabled={saving} value={preferences.font_size} onchange={e=>setPreference('font_size',Number(e.currentTarget.value))}>{#each [14,16,18,20,22,24,28,32,36] as size}<option value={size}>{size}</option>{/each}</select><button aria-label="恢复正文字号默认值" title="恢复默认20px" disabled={saving||preferences.font_size===20} onclick={()=>setPreference('font_size',20)}><Icon name="refresh" size={16}/></button></div></FeatureFontSizes>
    <div class="setting-row"><label for="reader-page-mode">翻页模式</label><select id="reader-page-mode" disabled={saving} value={preferences.page_mode} onchange={e=>setPreference('page_mode',e.currentTarget.value as ReadingPreferences['page_mode'])}><option value="horizontal">左右翻页</option><option value="vertical">上下翻页</option><option value="scroll">连续滚动</option></select></div>

    <div class="setting-row"><label for="reader-height">行距</label><select id="reader-height" disabled={saving} value={Math.round(preferences.line_height*10)/10} onchange={e=>setPreference('line_height',Number(e.currentTarget.value))}>{#each [1.3,1.5,1.7,1.9,2.1,2.3,2.5] as height}<option value={height}>{height}</option>{/each}</select></div>
    {#if historyAvailable}<div class="setting-row"><label for="reader-history-limit">最大保留记录数</label><select id="reader-history-limit" disabled={saving} value={preferences.history_limit??100} onchange={e=>setPreference('history_limit',Number(e.currentTarget.value))}>{#each [10,20,50,100,200,500] as count}<option value={count}>{count} 条</option>{/each}</select></div>{/if}
    <div class="setting-row"><label for="reader-width">正文宽度</label><select id="reader-width" disabled={saving} value={preferences.width} onchange={e=>setPreference('width',Number(e.currentTarget.value))}>{#each [320,440,560,680,800,1000] as width}<option value={width}>{width}</option>{/each}</select></div>
  </div></section>
{:else if online}
  {#if onlineSelection}
    <div class="collection-toolbar"><button class="icon-button" aria-label={detailFromShelf?'返回书架':'返回搜索结果'} title={detailFromShelf?'返回书架':'返回搜索结果'} onclick={backOnline}><Icon name="arrow" size={16}/></button><strong class="reader-title" title={onlineDetail?.title??onlineSelection.title}>{onlineDetail?.title??onlineSelection.title}</strong>{#if shelfAvailable}<button class="icon-button" aria-label={shelved?'移出书架':'加入书架'} title={shelved?'移出书架':'加入书架'} aria-pressed={shelved} disabled={!onlineDetail||selectedMembership===undefined||adding||shelved&&!membershipAvailable} onclick={toggleOnlineFavorite}><Icon name="star" size={16} filled={shelved}/></button>{/if}{#if bodyAvailable}<button title="阅读此书" disabled={loading||adding||shelfAvailable&&selectedMembership===undefined||!membershipAvailable&&!shelved} onclick={()=>readOnline()}>{loading?'载入中…':shelved?'继续阅读':'开始阅读'}</button>{/if}</div>
    <div class="reader-library" bind:this={detailScroll} aria-label="书籍详情与目录" aria-busy={onlineOpening} onscroll={e=>{if(active&&!settings&&online&&e.currentTarget===detailScroll)detailScrollTop=e.currentTarget.scrollTop;}}>
      <span class="item-description">{onlineDetail?.author??onlineSelection.author} · {onlineSources[onlineDetail?.source??onlinePage?.source??searchSource]}</span>
      <p class="item-description">{onlineDetail?.description??onlineSelection.description}</p>
      {#if onlineError}<p role="alert" class="reader-online-error">{onlineError}</p>{/if}
      {#if onlineDetail}<p class="item-description">目录 · 共 {onlineDetail.chapters.length} 章{bodyAvailable?'':' · 暂不能读取正文'}</p>
        {#each onlineDetail.chapters.slice(directoryPage*100,(directoryPage+1)*100) as item (item.id)}<div class="collection-row reader-chapter-row"><span class="item-title" title={item.title}>{item.title}</span>{#if bodyAvailable}<button aria-label={`阅读《${item.title}》`} title={`阅读《${item.title}》`} disabled={loading||adding||shelfAvailable&&selectedMembership===undefined||!membershipAvailable&&!shelved} onclick={()=>readOnline(item.id)}>阅读</button>{/if}</div>{/each}
        {#if !onlineDetail.chapters.length}<div class="list-empty">暂无章节</div>{/if}
      {:else if onlineOpening}<div class="list-empty" role="status">正在载入目录…</div>
      {:else}<button title="重新载入书籍详情与目录" onclick={()=>openOnline(onlineSelection!)}>载入目录</button>{/if}
    </div>
    {#if onlineDetail&&onlineDetail.chapters.length>100}<nav class="reader-navigation row-actions" aria-label="章节目录分页"><button title="上一页目录" disabled={directoryPage===0} onclick={()=>directoryMove(-1)}>上一页</button><span>{directoryPage*100+1}–{Math.min((directoryPage+1)*100,onlineDetail.chapters.length)} / {onlineDetail.chapters.length} 章</span><button title="下一页目录" disabled={(directoryPage+1)*100>=onlineDetail.chapters.length} onclick={()=>directoryMove(1)}>下一页</button></nav>{/if}
  {:else}
  <form class="collection-toolbar" onsubmit={e=>{e.preventDefault();void searchOnline();}}><label class="search-box"><Icon name="search" size={16}/><input aria-label="在线搜索书名或作者" placeholder="输入书名或作者" maxlength="100" bind:value={onlineQuery} disabled={onlineSearching}/></label><button title="搜索小说" disabled={onlineSearching||!onlineQuery.trim()}>{onlineSearching?'搜索中…':'搜索'}</button><select aria-label="搜索源" title="选择搜索源" bind:value={searchSource} onchange={()=>{onlinePage=undefined;onlineHistory=[];onlineTerm='';onlineError='';onlineScrollTop=0;notice('');}} disabled={onlineSearching}>{#each availableSources as source}<option value={source}>{onlineSources[source]}</option>{/each}</select></form>
  {#if onlineError}<div role="alert" class="reader-online-error">{onlineError}</div>{/if}
  <div class="reader-library" bind:this={onlineScroll} aria-busy={onlineSearching} aria-label="在线搜索结果" onscroll={e=>{if(active&&!settings&&online&&e.currentTarget===onlineScroll)onlineScrollTop=e.currentTarget.scrollTop;}}>
    {#if onlinePage}{#each onlinePage.entries as entry (entry.id)}<div class="collection-row"><div><div class="reader-search-heading"><strong class="item-title" title={entry.title}>{entry.title}</strong><span class="item-description"> - {entry.author||'作者未知'}</span></div>{#if entry.description}<p class="item-description">{entry.description}</p>{/if}</div>{#if detailsAvailable}<div class="row-actions"><button title={`查看《${entry.title}》详情与目录`} disabled={onlineSearching} onclick={()=>openOnline(entry)}>详情</button></div>{/if}</div>{/each}{#if !onlinePage.entries.length}<div class="list-empty">没有匹配的书籍</div>{/if}
    {:else if !onlineSearching&&!onlineError}<div class="list-empty">输入书名或作者，搜索小说</div>{/if}
  </div>
  {#if onlinePage}<nav class="reader-navigation row-actions" aria-label="搜索结果分页"><button title="上一页搜索结果" disabled={onlineSearching||!onlineHistory.length} onclick={()=>searchOnline('previous')}>上一页</button><span>第 {onlineHistory.length+1} 页</span><button title="下一页搜索结果" disabled={onlineSearching||onlinePage.next_cursor===null} onclick={()=>searchOnline('next')}>下一页</button></nav>{/if}
  {/if}
{:else if book}
  <div class="collection-toolbar"><button class="icon-button" aria-label={history?"返回浏览记录":"返回书架"} title={history?"返回浏览记录":"返回书架"} onclick={back} aria-disabled={loading||turning||extending}><Icon name="arrow" size={16}/></button><strong class="reader-title" title={book.title}>{book.title}</strong><button class="icon-button" title="展开或收起查找栏" aria-label="章内查找" aria-expanded={searchOpen} aria-disabled={loading||turning||extending} onclick={()=>{if(!loading&&!turning&&!extending)searchOpen=!searchOpen;}}><Icon name="search" size={16}/></button>{#if membershipAvailable}<button class="icon-button" aria-label={readingFavorite?'移出书架':'加入书架'} title={readingFavorite?'移出书架':'加入书架'} aria-pressed={readingFavorite} disabled={adding} onclick={toggleReadingFavorite}><Icon name="star" size={16} filled={readingFavorite}/></button>{/if}<button class="icon-button" aria-label="章节目录" title="展开或收起章节目录" aria-expanded={directory} aria-disabled={loading||turning||extending} onclick={toggleDirectory}><Icon name="list" size={16}/></button></div>
  {#if searchOpen}<form class="collection-toolbar" onsubmit={e=>{e.preventDefault();void find(1);}}><label class="search-box"><Icon name="search" size={16}/><input aria-label="查找本章内容" placeholder="查找本章内容" maxlength="200" bind:value={query} oninput={clearSearch}/></label><output class="reader-match-count" aria-label="查找匹配位置" aria-live="polite">{matchCurrent+1}/{matchTotal}</output><button type="button" title="查找上一处" disabled={!query.trim()} aria-disabled={loading||turning||extending||!query.trim()} onclick={()=>find(-1)}>上一处</button><button title="查找下一处" disabled={!query.trim()} aria-disabled={loading||turning||extending||!query.trim()}>下一处</button></form>{/if}
  <div class="reader-spread">
  {#if directory}<nav class="reader-directory" aria-label="章节目录">{#each book.chapters as item,index}<button class:chosen={chapter===index} aria-current={chapter===index?'page':undefined} title={item.title} aria-disabled={loading||turning||extending} onclick={()=>{if(!turning&&!extending)void move(index);}}>{item.title}</button>{/each}</nav>{/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (The scroll region needs focus for keyboard reading.) -->
  <div class="reader-viewport"><div class="reader-scroll focus-inset" bind:this={scroll} data-page-mode={preferences.page_mode} class:horizontal onscroll={onScroll} use:wheelInput role="region" aria-label="小说正文" aria-busy={loading||turning||extending} tabindex="0" style:--reader-font={`${preferences.font_size}px`} style:--reader-height={preferences.line_height} style:--reader-width={`${preferences.width}px`}>
    <article class="reader-body" class:horizontal>{#if !hasChapterTitle(blocks,book.chapters[chapter]?.title??'')}<h2>{book.chapters[chapter]?.title}</h2>{/if}
    {#each blocks as block (block.id)}
      {#if block.kind==='image'}<figure data-block={block.id} data-kind="image" data-resource={block.resource??undefined}>{#if block.resource&&images[block.resource]}<img src={images[block.resource]} alt={block.text} onload={()=>{if(currentPosition&&!restoring&&!turning&&!swapping&&scroll)restoreAnchor(scroll,currentPosition);}}/>{:else}<figcaption>{block.text||'插图'}</figcaption>{/if}</figure>
      {:else}<div class:reader-heading={block.kind==='heading'} class:reader-pre={block.kind==='pre'} class="reader-paragraph" data-block={block.id} data-kind={block.kind}>
        {#each markedRuns(block,searchOpen?searchQuery:'',selectedMatch?.id===block.id?selectedMatch.offset:-1) as part}<span class:reader-strong={part.strong} class:reader-emphasis={part.emphasis}>{#if part.match}<mark class:current-match={part.current} aria-current={part.current?'true':undefined}>{part.text}</mark>{:else}{part.text}{/if}</span>{/each}
      </div>{/if}
    {/each}

    </article>
  </div></div>
  </div>
  <div class="reader-navigation row-actions"><button title="上一页（←）" disabled={chapter===0&&start===0&&offset<=1} aria-disabled={loading||turning||extending||chapter===0&&start===0&&offset<=1} onclick={()=>turn(-1)}>上一页</button><span>{chapter+1} / {book.chapters.length} 章</span><button title="下一页（→）" disabled={chapter===book.chapters.length-1&&start+blocks.length>=total&&offset>=extent-1} aria-disabled={loading||turning||extending||chapter===book.chapters.length-1&&start+blocks.length>=total&&offset>=extent-1} onclick={()=>turn(1)}>下一页</button></div>
{:else}
  <div class="collection-toolbar"><label class="search-box"><Icon name="search" size={16}/>{#if history}<input aria-label="筛选浏览记录" placeholder="筛选书名" maxlength="200" bind:value={historyFilter} oninput={scheduleFilter}/>{:else}<input aria-label="筛选书名" placeholder="筛选书名" maxlength="200" bind:value={filter} oninput={scheduleFilter}/>{/if}</label>{#if !history}<button title="导入TXT或EPUB文件" onclick={openImport} disabled={importing}>导入小说</button>{/if}</div>

  {#if listError}<div role="alert" class="reader-online-error">{listError} <button onclick={()=>{revision[collectionKey]++;void list();}}>重试</button></div>{/if}
  {#if !collection?.page.entries.length}
    <div class="list-empty">{listBusy?'正在读取…':listError?'列表暂未载入':collection?.query?'没有匹配的书籍':history?'暂无浏览记录':'导入TXT或EPUB，开始阅读'}</div>
  {:else}{#key history}<div class="reader-library" aria-busy={listBusy} bind:this={libraryScroll} onscroll={e=>{if(active&&!settings&&!online&&!book&&e.currentTarget===libraryScroll){if(history)historyScrollTop=e.currentTarget.scrollTop;else shelfScrollTop=e.currentTarget.scrollTop;}}}>{#each collection.page.entries as entry (entry.id)}<div class="reader-book collection-row"><button class="reader-book-open" aria-label={`${entry.source.format==='online'&&!bodyAvailable?'查看目录':'继续阅读'}《${entry.title}》`} title={`${entry.source.format==='online'&&!bodyAvailable?'查看目录':'继续阅读'}《${entry.title}》`} disabled={loading} onclick={()=>open(entry)}><strong class="item-title">{entry.title}</strong><span class="item-description">{entry.author?`${entry.author} · `:''}{entry.source.format==='online'?readerSourceName(entry.source.kind):entry.source.format.toUpperCase()} · {progressLabel(entry)}{history&&entry.visited_ms?` · ${new Date(entry.visited_ms).toLocaleString()}`:collection.page.last_book===entry.id?' · 最近阅读':''}</span></button>
    {#if !history}{#if removing===entry.id}<div class="reader-remove row-actions"><span>{membershipAvailable?'从书架移除此书？阅读记录和本地副本保留。':'移除书库副本和阅读记录？原文件保留。'}</span><button title="确认移除书籍" onclick={()=>remove(entry)}>确认移除</button><button title="取消移除书籍" onclick={()=>removing=undefined}>取消</button></div>{:else}<div class="row-actions"><button aria-label={`移除《${entry.title}》`} title={`移除《${entry.title}》`} onclick={()=>removing=entry.id}>移除</button></div>{/if}{/if}</div>{/each}</div>{/key}{/if}
  {#if collection&&collection.page.total>collectionLimit}
    <nav class="reader-navigation row-actions" aria-label={history?'浏览记录分页':'书架分页'}>
      <button title="上一页" disabled={listBusy||collection.start===0||collection.query!==collectionQuery()} onclick={()=>list(lease(),collection!.start-collectionLimit)}>上一页</button>
      <span>{collection.start+1}–{collection.start+collection.page.entries.length} / {collection.page.total} 本</span>
      <button title="下一页" disabled={listBusy||collection.start+collectionLimit>=collection.page.total||collection.query!==collectionQuery()} onclick={()=>list(lease(),collection!.start+collectionLimit)}>下一页</button>
    </nav>
  {/if}
{/if}
<dialog class="dialog-surface import-dialog" bind:this={importDialog} aria-labelledby="reader-import-title" oncancel={closeImport} onclose={()=>{if(!importDialog?.open)clearImport();}}>
  <div class="dialog-header"><h2 id="reader-import-title">导入小说</h2><button class="icon-button" aria-label="关闭导入弹窗" title="关闭导入弹窗" onclick={closeImport}><Icon name="close" size={16}/></button></div>
  <button title="选择TXT或EPUB文件" disabled={selectingFiles} onclick={pickImportFiles}>{selectingFiles?'选择中…':'选择文件'}</button>
  {#if importPaths.length}<ul class="dialog-files" aria-label="待导入文件">{#each importPaths as path}<li>{path.split(/[\\/]/).pop()}</li>{/each}</ul>{/if}
  <label class="setting-row" for="reader-import-encoding">TXT编码<select id="reader-import-encoding" aria-label="TXT编码" bind:value={encoding} disabled={selectingFiles}>{#each [['auto','自动识别'],['utf-8','UTF-8'],['gb18030','GB18030 / GBK'],['big5','Big5'],['utf-16le','UTF-16 LE'],['utf-16be','UTF-16 BE']] as [value,label]}<option {value}>{label}</option>{/each}</select></label>
  <button title="导入所选小说" disabled={!importPaths.length||selectingFiles||importing} onclick={importBooks}>导入{importPaths.length?`（${importPaths.length}）`:''}</button>
</dialog>
</section>

</div>
<style>
  .reader-search-heading{display:flex;align-items:baseline;gap:4px;min-width:0}.reader-search-heading .item-description{flex-shrink:0;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .import-dialog{width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 116px);color:var(--text)}
  .reader-online-error{font-size:12px;margin-bottom:12px;overflow-wrap:anywhere}
  .reader-content{display:flex;flex-direction:column;min-height:0;height:100%}.reader-page[hidden]{display:none}.reader-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.reader-library{overflow:auto;scrollbar-gutter:stable;min-height:0}.reader-book-open{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;text-align:left;border:0;padding:0;min-height:0}.reader-remove{flex-wrap:wrap;justify-content:flex-end;font-size:11px}.reader-remove span{width:100%;text-align:right}.reader-scroll{min-width:0;overflow:auto;min-height:0;flex:1;scrollbar-gutter:stable;background:var(--surface);overflow-anchor:none}.reader-body{--reader-padding:24px;max-width:var(--reader-width);margin:auto;padding:20px 24px 28px;font-size:var(--reader-font);line-height:var(--reader-height);overflow-wrap:anywhere}.reader-body h2{font-size:1.15em;margin-bottom:1.5em}.reader-paragraph{margin:0 0 1em;white-space:pre-wrap}.reader-heading{font-weight:600;font-size:1.1em}.reader-pre{font-family:var(--app-code-font,monospace)}.reader-strong{font-weight:700}.reader-emphasis{font-style:italic}figure{margin:1em 0;min-height:80px}figure img{display:block;max-width:100%;height:auto;margin:auto}figcaption{color:var(--muted);font-size:13px}.reader-navigation{display:flex;align-items:center;justify-content:space-between;font-size:12px;flex-shrink:0;margin-top:12px}@media(max-width:520px){.reader-body{--reader-padding:16px;padding:16px}.reader-remove{max-width:160px}.reader-navigation{font-size:11px}}
  .reader-viewport{position:relative;display:flex;flex:1;min-width:0;min-height:0;overflow:hidden}
  .reader-spread{display:flex;flex:1;min-height:0;gap:12px}.reader-directory{position:relative;flex:0 0 clamp(110px,28%,210px);overflow-y:auto;scrollbar-gutter:stable;min-height:0}.reader-directory button{display:block;width:100%;text-align:left;border:0;padding:9px 10px;overflow-wrap:anywhere}.reader-directory .chosen{background:var(--selected);font-weight:600;box-shadow:inset 3px 0 var(--accent)}.reader-match-count{flex-shrink:0;min-width:3ch;text-align:center;font-variant-numeric:tabular-nums}.reader-body mark{background:#f8e599;color:#302400}.reader-body mark.current-match{background:#c84913;color:#fff;outline:2px solid #702400;outline-offset:1px}

  .reader-scroll.horizontal{overflow:hidden;scrollbar-gutter:auto}
  .reader-body.horizontal{width:100%;max-width:none;height:100%;margin:0;padding:16px 0;column-count:1;column-gap:0;column-fill:auto}
  .reader-body.horizontal > *{margin-left:max(var(--reader-padding),calc((100% - var(--reader-width))/2 + var(--reader-padding)));margin-right:max(var(--reader-padding),calc((100% - var(--reader-width))/2 + var(--reader-padding)))}
  .reader-body.horizontal figure{break-inside:avoid;min-height:0;margin-top:0;margin-bottom:1em}
  .reader-body.horizontal img{max-height:calc(100cqh - 80px);object-fit:contain}
  .reader-scroll{container-type:size}
</style>
