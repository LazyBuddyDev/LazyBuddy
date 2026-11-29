// Offline host preferences and feature views; no account or upstream calls.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),profiles=fileURLToPath(new URL('../../../tmp/profiles/',import.meta.url));
await mkdir(profiles,{recursive:true});const scratch=await mkdtemp(profiles+'feature-font-');process.env.TEMP=scratch;process.env.TMP=scratch;
const server=await createServer({root,server:{host:'127.0.0.1',port:0}});let browser;
try{
 await server.listen();browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:780,height:720}});page.setDefaultTimeout(10000);
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.addInitScript(()=>{window.fixtureReader=true;window.fixtureBilibili=true;window.fixturePersist=true;window.designSources=[{id:'fixture',name:'样例来源'}];window.fixtureItems=[{id:'12345',title:'字号样例短剧',episodes:10}];window.fixtureReaderEntries=[{id:'font-book',title:'字号样例小说',author:'样例',chapters:1,source:{kind:'local',id:'sample',format:'txt',encoding:'utf-8'},content_version:'1',position:null,revision:0,updated_ms:1}];});
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/notice-fixture.html`);await page.waitForSelector('[data-events-ready=true]');
 const tabs=()=>page.locator('main .tabs:visible');
 async function open(feature){await page.getByLabel('选择功能').selectOption(feature);await tabs().getByRole('button',{name:'设置',exact:true}).click();const list=page.locator(`.feature-${feature} details.font-sizes`);if(!await list.getAttribute('open'))await list.locator('summary').click();return list;}
 async function set(list,label,value){const input=list.getByRole('spinbutton',{name:label+'字号',exact:true});await input.fill(String(value));await input.press('Tab');await input.waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('details[open] input:disabled'));}
 for(const [feature,label] of [['news','新闻标题'],['hongguo','剧名'],['bilibili','视频标题'],['reader','书名']]){
   const list=await open(feature);await set(list,label,24);assert.equal(await list.getByRole('spinbutton',{name:label+'字号',exact:true}).inputValue(),'24');
   assert.equal(await page.locator('.settings-content:visible h1').evaluate(el=>getComputedStyle(el).fontSize),'20px','feature overrides leave settings titles unchanged');
   await page.evaluate(()=>window.fixtureFailSettings=true);await set(list,label,28);assert.equal(await list.getByRole('spinbutton',{name:label+'字号',exact:true}).inputValue(),'24');await page.evaluate(()=>window.fixtureFailSettings=false);
   if(feature==='reader'){await list.getByLabel('正文字号',{exact:true}).selectOption('24');assert.equal(await list.getByLabel('正文字号',{exact:true}).inputValue(),'24');await list.getByRole('button',{name:'恢复正文字号默认值'}).click();}
   await tabs().getByRole('button',{name:{news:'全部来源',hongguo:'搜索',bilibili:'推荐',reader:'书架'}[feature],exact:true}).click();
   if(feature==='hongguo'){await page.getByRole('textbox',{name:'搜索短剧',exact:true}).fill('字号');await page.locator('.media-search').getByRole('button',{name:'搜索',exact:true}).click();}
   const text=page.locator(`.feature-${feature} ${feature==='news'?'.story-title':'.item-title'}:visible`).first();await text.waitFor();assert.equal(await text.evaluate(el=>getComputedStyle(el).fontSize),'24px','configured size reaches rendered feature content');
   await open(feature);
   for(const width of [440,780])for(const dark of [false,true]){await page.setViewportSize({width,height:720});await page.evaluate(d=>document.querySelector('.app-shell').classList.toggle('dark',d),dark);assert.equal(await list.evaluate(el=>el.scrollWidth>el.clientWidth),false);}
 }
 await page.reload();await page.waitForSelector('[data-events-ready=true]');
 for(const [feature,label] of [['news','新闻标题'],['hongguo','剧名'],['bilibili','视频标题'],['reader','书名']]){
   const list=await open(feature);assert.equal(await list.getByRole('spinbutton',{name:label+'字号',exact:true}).inputValue(),'24','per-feature sizes survive reload');
   if(feature==='bilibili')assert.equal(await list.getByText('弹幕',{exact:true}).count(),0);
   await list.getByRole('button',{name:`恢复${label}默认字号`,exact:true}).click();assert.notEqual(await list.getByRole('spinbutton',{name:label+'字号',exact:true}).inputValue(),'24');
 }
 const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture.preferences')));assert.ok(!('body' in stored.feature_font_sizes.reader));
 assert.deepEqual(errors,[]);console.log('Passed: all four feature size lists, independent persistence, rollback, reset, reader body ownership, narrow/themes and shared settings isolation.');
}finally{await browser?.close();await server.close();await rm(scratch,{recursive:true,force:true});}
