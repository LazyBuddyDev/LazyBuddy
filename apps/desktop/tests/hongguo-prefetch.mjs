// Local real-media EOS with bounded, simulated service preparation latency. No real account or network.
import assert from 'node:assert/strict';import {createServer} from 'vite';import {chromium} from 'playwright-core';import {readFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),profiles=fileURLToPath(new URL('../../../tmp/profiles/',import.meta.url)),output=fileURLToPath(new URL('../../../tmp/verification-hongguo-prefetch/',import.meta.url));await mkdir(profiles,{recursive:true});await mkdir(output,{recursive:true});const scratch=await mkdtemp(profiles+'hongguo-prefetch-');process.env.TEMP=scratch;process.env.TMP=scratch;
const media=await readFile(new URL('../../../tmp/fixtures/media/phases.mp4',import.meta.url));
const server=await createServer({root,server:{host:'127.0.0.1',port:0},plugins:[{name:'prefetch-media',configureServer(server){
 server.middlewares.use('/tests/prefetch-fixture.mp4',(req,res)=>{
  res.setHeader('Content-Type','video/mp4');res.setHeader('Accept-Ranges','bytes');
  const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??'');
  if(!range){res.setHeader('Content-Length',media.length);res.end(media);return;}
  const start=Number(range[1]),end=Math.min(media.length-1,range[2]?Number(range[2]):media.length-1);
  if(start>end){res.writeHead(416,{'Content-Range':`bytes */${media.length}`});res.end();return;}
  res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${media.length}`,'Content-Length':end-start+1});
  res.end(media.subarray(start,end+1));
 });
}}]});let browser;const results=[];
try{
 await server.listen();browser=await chromium.launch({channel:'msedge',headless:true});
 for(const baseline of [true,false]){
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/hongguo-prefetch-fixture.html${baseline?'?baseline':''}`);
  await page.getByRole('button',{name:'收藏',exact:true}).click();await page.getByRole('button',{name:'播放连播样例',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.05);
  await page.waitForFunction(()=>fixture.calls.some(c=>c.method==='playback.prefetch'));
  assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.method==='playback.open').length),1,'prefetch does not switch episodes');
  if(!baseline)await page.waitForFunction(()=>fixture.nextReady());
  await page.evaluate(()=>{
   const v=document.querySelector('video');window.eosAt=0;window.nextFrameAt=0;v.addEventListener('ended',()=>window.eosAt=performance.now(),{once:true});
   const frame=()=>v.requestVideoFrameCallback(()=>{if(v.getAttribute('src')?.includes('episode=2'))window.nextFrameAt=performance.now();else frame();});frame();v.currentTime=v.duration-.15;
  });
  await page.waitForFunction(()=>window.nextFrameAt>window.eosAt&&window.eosAt>0);
  const gap=await page.evaluate(()=>nextFrameAt-eosAt);results.push({baseline,simulated_prepare_ms:600,eos_to_next_frame_ms:Math.round(gap)});
  assert.equal(await page.getByLabel('选集',{exact:true}).inputValue(),'2');
  assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.method==='playback.checkpoint'&&c.args.final).length),1,'EOS submits the final checkpoint once');
  await page.waitForFunction(()=>fixture.calls.filter(c=>c.method==='playback.prefetch').length===2);
  await page.evaluate(()=>fixture.visible(false));const before=await page.evaluate(()=>fixture.calls.length);await page.waitForTimeout(800);assert.equal(await page.evaluate(()=>fixture.calls.length),before,'hidden page dispatches no work');
  await page.evaluate(()=>fixture.visible(true));await page.waitForTimeout(150);assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  const opens=await page.evaluate(()=>fixture.calls.filter(c=>c.method==='playback.open').length);assert.equal(opens,2,'resume does not open or autoplay another episode');assert.deepEqual(errors,[]);await page.close();
 }
 assert.ok(results[1].eos_to_next_frame_ms<results[0].eos_to_next_frame_ms/2,'prepared handoff removes the simulated preparation wait');
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/hongguo-prefetch-fixture.html`);
 await page.getByRole('button',{name:'收藏',exact:true}).click();
 await page.getByRole('button',{name:'播放连播样例',exact:true}).click();
 const toggle=page.getByRole('switch',{name:'弹幕',exact:true});
 const comments=page.locator('.danmaku-overlay');
 await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.05);
 assert.equal(await toggle.getAttribute('aria-checked'),'false');
 assert.equal(await toggle.textContent(),'弹');
 for(const width of [780,440]){
  await page.setViewportSize({width,height:650});
  const time=await page.locator('.video-controls .time').boundingBox(),bounds=await toggle.boundingBox();
  const next=await page.getByRole('button',{name:'下一集',exact:true}).boundingBox();
  const originalGap=width===780?12:9;
  assert.ok(Math.abs(time.x-next.x-next.width-originalGap)<1,'next and timestamp preserve their original gap');
  assert.ok(Math.abs(bounds.x-time.x-time.width-originalGap)<1,'switch matches the original gap to the right of the timestamp');
  assert.ok(Math.abs(bounds.y+bounds.height/2-time.y-time.height/2)<1,'switch and timestamp share a row');
  assert.ok(await page.locator('.video-controls').evaluate(row=>Array.from(row.children).every(el=>{
   const rect=el.getBoundingClientRect(),line=row.getBoundingClientRect();
   return Math.abs(rect.y+rect.height/2-line.y-line.height/2)<1;
  })),'all controls fit on the same row');
 }
 const offBounds=await toggle.locator('span').boundingBox();
 assert.equal(await page.evaluate(()=>fixture.calls.some(c=>c.method.startsWith('danmaku.'))),false);
 await toggle.click();
 assert.equal(await toggle.getAttribute('aria-checked'),'true');
 assert.ok((await toggle.locator('span').boundingBox()).x>offBounds.x,'labeled switch thumb slides on');
 const first=comments.getByText('第1集弹幕',{exact:true});await first.waitFor();
 const initial=await first.getAttribute('style');
 await page.waitForFunction(style=>document.querySelector('.danmaku-overlay span')?.getAttribute('style')!==style,initial);
 await toggle.click();await comments.waitFor({state:'detached'});
 assert.equal(await page.locator('video').evaluate(v=>v.paused),false);
 await toggle.click();await first.waitFor();
 await page.getByRole('button',{name:'暂停',exact:true}).click();
 await page.getByRole('button',{name:'播放',exact:true}).waitFor();
 const seek=page.getByRole('slider',{name:'播放进度',exact:true});
 async function seekTo(seconds){
  await seek.evaluate((el,value)=>{el.value=String(value);el.dispatchEvent(new Event('input',{bubbles:true}));},seconds);
  await seek.evaluate(el=>el.dispatchEvent(new Event('change',{bubbles:true})));
  await page.waitForFunction(value=>Math.abs(document.querySelector('video').currentTime-value)<.06,seconds,{timeout:3000});
 }
 await seekTo(.75);
 await comments.getByText('稍后出现',{exact:true}).waitFor();
 await seekTo(.1);
 await comments.getByText('稍后出现',{exact:true}).waitFor({state:'detached'});
 for(const width of [440,1200]){
  await page.setViewportSize({width,height:650});
  await seekTo(1.9);
  const following=comments.getByText('同轨后续',{exact:true});await following.waitFor();
  const head=await first.boundingBox(),tail=await following.boundingBox();
  assert.equal(head.y,tail.y,'multiple comments share a lane');
  assert.ok(tail.x-head.x-head.width>=15,'same-lane comments keep a readable gap');
  const before=await first.boundingBox();
  await seekTo(2.4);
  const after=await first.boundingBox();
  assert.ok(Math.abs(before.x-after.x-40)<1,'half a media second moves 40 pixels at both window widths');
  await page.waitForTimeout(100);
  assert.ok(Math.abs((await first.boundingBox()).x-after.x)<1,'paused comments stay still');
 }
 await page.getByLabel('选集',{exact:true}).selectOption('2');
 await first.waitFor({state:'detached'});await comments.getByText('第2集弹幕',{exact:true}).waitFor();
 await page.evaluate(()=>fixture.visible(false));await comments.waitFor({state:'detached'});
 const reads=await page.evaluate(()=>fixture.calls.filter(c=>c.method==='danmaku.read').length);
 await page.waitForTimeout(250);
 assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.method==='danmaku.read').length),reads);
 assert.deepEqual(errors,[]);await page.close();
 console.log('Passed: danmaku fixed pixel speed at narrow/wide sizes, multiple comments per lane with spacing, pause/seek, default off, toggle, episode changes and hidden silence.');
 async function recordPlaybackStart(page){
  await page.evaluate(()=>document.addEventListener('play',event=>{
   if(event.target instanceof HTMLVideoElement)window.fixture.playbackStart=event.target.currentTime;
  },{capture:true,once:true}));
 }
 async function assertRemotePosition(page){
  await page.waitForFunction(()=>fixture.playbackStart!==undefined);
  assert.equal(await page.getByLabel('选集',{exact:true}).inputValue(),'2');
  assert.ok(await page.evaluate(()=>Math.abs(fixture.playbackStart-2.125)<.15),'playback begins at the remote position');
 }
 const restored=await browser.newPage();
 await restored.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/hongguo-prefetch-fixture.html?handoff&restored`);
 await restored.getByRole('button',{name:'收藏',exact:true}).click();
 await restored.getByText('看到第 2 集',{exact:false}).waitFor();
 await recordPlaybackStart(restored);
 await restored.getByRole('button',{name:'播放连播样例',exact:true}).click();
 await assertRemotePosition(restored);
 await restored.close();
 // A stale sync must neither block nor unlock a newer page's request.
 const lifecycle=await browser.newPage();
 await lifecycle.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/hongguo-prefetch-fixture.html?handoff&hold-sync`);
 await lifecycle.waitForFunction(()=>fixture.syncHeld());
 await lifecycle.evaluate(()=>fixture.visible(false));
 await lifecycle.evaluate(()=>fixture.visible(true,30_000));
 await lifecycle.waitForFunction(()=>fixture.calls.filter(c=>c.method==='progress.sync').length===2,{},{timeout:3000});
 await lifecycle.evaluate(()=>fixture.releaseOneSync());
 await lifecycle.getByRole('button',{name:'收藏',exact:true}).click();
 await lifecycle.getByRole('button',{name:'取消收藏连播样例',exact:true}).click();
 await lifecycle.waitForTimeout(150);
 assert.equal(await lifecycle.evaluate(()=>fixture.calls.some(c=>c.method==='favorites.set')),false,'old completion cannot unlock the current sync');
 await lifecycle.evaluate(()=>fixture.releaseSync());
 await lifecycle.waitForFunction(()=>fixture.calls.some(c=>c.method==='favorites.set'));
 await lifecycle.close();
 const deferred=await browser.newPage();
 await deferred.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/hongguo-prefetch-fixture.html?handoff`);
 await deferred.getByRole('button',{name:'收藏',exact:true}).click();
 await deferred.getByRole('button',{name:'播放连播样例',exact:true}).click();
 await deferred.waitForFunction(()=>document.querySelector('video')?.currentTime>.05);
 await deferred.getByRole('button',{name:'取消收藏',exact:true}).click();
 await deferred.evaluate(()=>fixture.visible(false));
 await deferred.evaluate(()=>fixture.phoneProgress(2));
 await deferred.evaluate(()=>fixture.visible(true,30_000));
 await deferred.getByRole('group',{name:'选择续播断点'}).waitFor({timeout:5000});
 const deferredCalls=await deferred.evaluate(()=>fixture.calls.filter(c=>['progress.sync','playback.resume'].includes(c.method)));
 assert.deepEqual(deferredCalls.filter(c=>c.method==='progress.sync').at(-1).args,{automatic:true,handoff:true,session:1,series:'1'});
 assert.equal(deferredCalls.at(-1).method,'playback.resume','handoff must be submitted before resuming the suspended session');
 await deferred.close();
 for(const choice of ['remote','local','late','leave']){
  const late=choice==='late';
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/hongguo-prefetch-fixture.html?handoff`);
  await page.getByRole('button',{name:'收藏',exact:true}).click();
  await page.waitForFunction(()=>fixture.calls.filter(c=>c.method==='progress.sync').length===1);
  await page.getByRole('button',{name:'刷新收藏',exact:true}).click();
  await page.getByRole('button',{name:'播放连播样例',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.05);
  await page.evaluate(()=>fixture.visible(false));
  await page.evaluate(()=>fixture.visible(true,28_000));
  await page.getByRole('button',{name:'播放',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.method==='progress.sync').length),1);
  await page.evaluate(()=>fixture.visible(false));
  if(!late)await page.evaluate(()=>fixture.phoneProgress(2));
  await page.evaluate(()=>fixture.visible(true,30_000));
  await page.getByRole('button',{name:'播放',exact:true}).waitFor();
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  const banner=page.getByRole('group',{name:'选择续播断点'});
  if(!late){
   await page.setViewportSize({width:1488,height:780});
   await banner.waitFor();
   assert.ok(await banner.evaluate(element=>{
    const banner=element.getBoundingClientRect(),stage=element.parentElement.getBoundingClientRect();
    const text=element.querySelector('p').getBoundingClientRect(),actions=element.querySelector('.resume-actions').getBoundingClientRect();
    return banner.width<stage.width*.65&&actions.left-text.right>=0&&actions.left-text.right<=16
      &&Math.abs((banner.left+banner.right)-(stage.left+stage.right))<=2&&parseFloat(getComputedStyle(element).borderRadius)>0;
   }),'handoff banner hugs its text and actions in a wide player');
   await page.setViewportSize({width:440,height:620});
   assert.ok(await banner.evaluate(element=>{
    const banner=element.getBoundingClientRect(),stage=element.parentElement.getBoundingClientRect();
    return banner.left>=stage.left&&banner.right<=stage.right&&element.scrollWidth<=element.clientWidth;
   }),'handoff banner fits the narrow player');
   assert.match(await banner.innerText(),/手机已看到第 2 集 00:02，本机停在第 1 集 \d\d:\d\d/);
   await page.getByRole('button',{name:'播放',exact:true}).click();
   assert.equal(await page.locator(':focus').innerText(),'从本机续播');
   assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
   if(choice==='leave'){
    await page.evaluate(()=>fixture.visible(false));
    await banner.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>fixture.calls.some(c=>c.method==='progress.choose_local')),false);
    await page.close();continue;
   }
   if(choice==='local')await page.keyboard.press('Space');
   else{
    await recordPlaybackStart(page);
    await banner.getByRole('button',{name:'从手机断点续播'}).click();
   }
  }else await page.getByRole('button',{name:'播放',exact:true}).click();
  await page.waitForFunction(episode=>{
   const v=document.querySelector('video');return v&&!v.paused&&v.getAttribute('src')?.includes(`episode=${episode}`);
  },choice==='remote'?2:1);
  if(choice==='remote')await assertRemotePosition(page);
  if(late){
   await page.evaluate(()=>fixture.phoneProgress(2));
   await page.waitForFunction(()=>!fixture.syncPending());
   assert.equal(await page.getByLabel('选集',{exact:true}).inputValue(),'1');
   assert.equal(await banner.count(),0);
  }
  const writes=await page.evaluate(()=>fixture.calls.filter(c=>c.method==='progress.choose_local').map(c=>c.args));
  assert.deepEqual(writes,choice==='local'?[{token:'0123456789abcdef0123456789abcdef'}]:[]);
  if(choice==='local'){
   await page.waitForFunction(()=>fixture.notices.some(text=>text.includes('未能确认云端断点已更新')));
   assert.equal(await page.locator('video').evaluate(v=>v.paused),false);
  }
  const sync=await page.evaluate(()=>fixture.calls.filter(c=>c.method==='progress.sync').map(c=>c.args));
  assert.deepEqual(sync,[{automatic:true,handoff:false},{automatic:true,handoff:true,session:1,series:'1'}]);
  assert.deepEqual(errors,[]);await page.close();
 }
 console.log('Passed: handoff banner, both resume choices, an unsuccessful write, keyboard focus, leaving and late results.');
 await writeFile(output+'timings.json',JSON.stringify({scope:'local real-media fixture, simulated 600ms preparation; not upstream performance',results},null,2));console.log(JSON.stringify(results));
}finally{await browser?.close();await server.close();await rm(scratch,{recursive:true,force:true});}
