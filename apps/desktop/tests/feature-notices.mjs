// Headless feature notice fixtures; no accounts or upstream requests.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const profiles=fileURLToPath(new URL('../../../tmp/profiles/',import.meta.url));
await mkdir(profiles,{recursive:true});const scratch=await mkdtemp(profiles+'feature-notices-');
process.env.TEMP=scratch;process.env.TMP=scratch;
const server=await createServer({root,server:{host:'127.0.0.1',port:0}});let browser;
try{
  await server.listen();browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:400,height:600}});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/notice-fixture.html`);
  await page.waitForSelector('[data-events-ready=true]');
  await page.getByLabel('选择功能').selectOption('news');
  await page.waitForSelector('.source-card');
  await page.getByLabel('选择功能').selectOption('hongguo');
  await page.waitForFunction(()=>document.querySelector('.notice').textContent.includes('已登录'));
  assert.equal(await page.locator('.info-bar details').count(),0,'Footer must not expand');
  assert.equal(await page.getByRole('button',{name:'Copy',exact:true}).count(),0,'Normal messages have no Copy');
  const error='测试错误：资源不可用\n阶段：准备媒体\n错误码：fixture_failed';
  await page.evaluate(text=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.fixtureCopied=value;}}});
    window.fixtureEvents['shell-error']({payload:text});
  },error);
  const copy=page.getByRole('button',{name:'Copy',exact:true});
  await copy.waitFor();assert.equal(await copy.getAttribute('title'),'拷贝错误信息发给开发者');
  const height=await page.locator('.info-bar').evaluate(e=>e.getBoundingClientRect().height);
  await copy.click();const copied=await page.evaluate(()=>window.fixtureCopied);assert.ok(copied.startsWith(error));assert.match(copied,/前端通知堆栈/);assert.match(copied,/App.svelte:\d+/);
  assert.equal(await page.locator('.info-bar').evaluate(e=>e.getBoundingClientRect().height),height);
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
  await page.getByRole('button',{name:'已复制',exact:true}).click();
  await page.getByRole('button',{name:'复制失败',exact:true}).waitFor();
  assert.match(await page.locator('.notice').textContent(),/测试错误/,'Clipboard failure preserves original error');
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.evaluate(text=>{delete navigator.clipboard;window.fixtureEvents['shell-error']({payload:text});},error);
  await page.getByRole('button',{name:'Copy',exact:true}).click();
  const clipboard=(await page.evaluate(()=>navigator.clipboard.readText())).replaceAll('\r\n','\n');assert.ok(clipboard.startsWith(error));assert.match(clipboard,/前端通知堆栈/);
  const output=fileURLToPath(new URL('../../../tmp/verification-error-copy/',import.meta.url));await mkdir(output,{recursive:true});
  for(const [width,dark] of [[400,false],[780,true]]){
    await page.setViewportSize({width,height:600});await page.evaluate(dark=>document.querySelector('.app-shell').classList.toggle('dark',dark),dark);
    const bounds=await page.locator('.info-bar').evaluate(e=>({height:e.getBoundingClientRect().height,overflow:e.scrollWidth>e.clientWidth}));
    assert.equal(bounds.height,32);assert.equal(bounds.overflow,false);
    await page.locator('.info-bar').screenshot({path:output+`${width}-${dark?'dark':'light'}.png`});
  }
  await page.getByLabel('选择功能').selectOption('news');
  await page.waitForSelector('.source-card');
  assert.equal(await page.getByRole('button',{name:/已复制|复制失败/}).count(),0,'Switching feature clears old copy feedback');
  assert.doesNotMatch(await page.locator('.notice').textContent(),/测试错误/);
  assert.doesNotMatch(await page.locator('.notice').textContent(),/已登录|用户样例/);
  await page.getByRole('button',{name:'刷新样例来源'}).click();
  await page.waitForFunction(()=>document.querySelector('.notice').textContent.includes('新闻请求失败'));
  await page.getByRole('button',{name:'Copy',exact:true}).waitFor();
  await page.getByLabel('选择功能').selectOption('hongguo');
  await page.waitForFunction(()=>document.querySelector('.notice').textContent.includes('已登录'));
  assert.doesNotMatch(await page.locator('.notice').textContent(),/新闻请求失败/);
  assert.equal(await page.getByRole('button',{name:'Copy',exact:true}).count(),0,'Normal login notice clears error');
  console.log('Root switch clears the other feature notice and keeps current feature errors visible.');
}finally{await browser?.close();await server.close();await rm(scratch,{recursive:true,force:true});}
