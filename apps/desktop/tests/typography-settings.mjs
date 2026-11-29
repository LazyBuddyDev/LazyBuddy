// Real local TTF decoding, mocked native picker/settings; no accounts or upstream requests.
import assert from 'node:assert/strict';import {createServer} from 'vite';import {chromium} from 'playwright-core';
import {readFile,mkdir,mkdtemp,rm} from 'node:fs/promises';import {fileURLToPath} from 'node:url';import {join} from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url)),profiles=fileURLToPath(new URL('../../../tmp/profiles/',import.meta.url)),output=fileURLToPath(new URL('../../../tmp/verification-typography/',import.meta.url));
await mkdir(profiles,{recursive:true});await mkdir(output,{recursive:true});const scratch=await mkdtemp(profiles+'typography-');process.env.TEMP=scratch;process.env.TMP=scratch;
const font=await readFile(join(process.env.WINDIR??'C:/Windows','Fonts','arial.ttf'));
const server=await createServer({root,server:{host:'127.0.0.1',port:0},plugins:[{name:'font-fixture',configureServer(server){server.middlewares.use('/tests/font-fixture.ttf',(_,res)=>{res.setHeader('Content-Type','font/ttf');res.end(font);});}}]});let browser;
try{
 await server.listen();browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:780,height:720}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(String(error)));
 await page.addInitScript(()=>{window.fixtureTypography=true;window.fixturePersist=true;window.fixtureReader=true;window.fixturePreformatted=true;window.fixtureChapterBlocks=2;window.fixtureReaderEntries=[{id:'font-book',title:'字体样例',author:'样例',chapters:1,source:{kind:'local',id:'sample',format:'txt',encoding:'utf-8'},content_version:'1',position:null,revision:0,updated_ms:1}];});
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/notice-fixture.html`);await page.waitForSelector('[data-events-ready=true]');
 async function settings(){await page.locator('.toolbar').getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'显示设置',exact:true}).click();}
 await settings();const list=page.locator('.settings-layout details.font-sizes');assert.equal(await list.getAttribute('open'),null);await list.locator('summary').click();
 assert.equal(await list.locator('input[type=number]').count(),15);assert.equal(await list.getByText(/弹幕|阅读正文|新闻正文/).count(),0);
 async function size(label,value){const input=page.getByRole('spinbutton',{name:label+'字号',exact:true});await input.fill(String(value));await input.press('Tab');await page.waitForFunction(()=>!document.querySelector('.font-sizes input')?.disabled);}
 await size('底部信息栏',16);await page.waitForFunction(()=>getComputedStyle(document.querySelector('.info-bar')).fontSize==='16px');
 const logIcon=page.getByRole('button',{name:'打开日志',exact:true}).locator('svg');
 assert.ok(Math.abs(await logIcon.evaluate(el=>el.getBoundingClientRect().width)-19.2)<0.1,'footer icons scale with footer text');
 await size('公共默认文字',26);
 assert.equal(await page.locator('.toolbar').getByRole('button',{name:'设置',exact:true}).locator('svg').evaluate(el=>el.getBoundingClientRect().width),42,'toolbar icons scale with interface text');
 await size('公共默认文字',13);
 await size('设置页面标题',28);assert.equal(await page.getByRole('heading',{name:'显示设置',exact:true}).evaluate(el=>getComputedStyle(el).fontSize),'28px');
 await size('设置项名称',18);
 await size('设置控件文字',18);
 assert.equal(await page.getByRole('button',{name:'恢复底部信息栏默认字号',exact:true}).locator('svg').evaluate(el=>el.getBoundingClientRect().width),24,'setting icons scale with control text');
 await page.evaluate(()=>window.fixtureFailSettings=true);await size('底部信息栏',18);assert.equal(await page.getByRole('spinbutton',{name:'底部信息栏字号',exact:true}).inputValue(),'16');await page.evaluate(()=>window.fixtureFailSettings=false);
 assert.ok(Math.abs(await page.getByRole('button',{name:'复制错误信息',exact:true}).locator('svg').evaluate(el=>el.getBoundingClientRect().width)-19.2)<0.1,'error copy icon shares the footer scale');
 await list.locator('summary').click();assert.equal(await page.getByRole('spinbutton',{name:'底部信息栏字号',exact:true}).isVisible(),false);
 await page.reload();await page.waitForSelector('[data-events-ready=true]');await settings();await page.locator('.settings-layout details.font-sizes summary').click();assert.equal(await page.getByRole('spinbutton',{name:'底部信息栏字号',exact:true}).inputValue(),'16');
 for(const width of [440,780])for(const dark of [false,true]){
  await page.setViewportSize({width,height:720});await page.evaluate(dark=>document.querySelector('.app-shell').classList.toggle('dark',dark),dark);
  assert.equal(await page.locator('.settings-layout').evaluate(el=>el.scrollWidth>el.clientWidth),false);await page.locator('.settings-layout').screenshot({path:output+`sizes-${width}-${dark?'dark':'light'}.png`});
 }
 await page.getByRole('button',{name:'系统设置',exact:true}).click();
 assert.equal(await page.locator('.settings-layout details.font-sizes').count(),0,'system settings has no separate size list');
 await page.getByRole('button',{name:'显示设置',exact:true}).click();await page.locator('.settings-layout details.font-sizes summary').click();
 await size('页签文字',24);await size('页签计数',20);
 await page.locator('.toolbar').getByRole('button',{name:'设置',exact:true}).click();
 assert.equal(await page.locator('.tabs[aria-label="短剧页签"] button').first().evaluate(el=>getComputedStyle(el).fontSize),'24px');
 await page.getByLabel('选择功能').selectOption('reader');const readerTabs=page.locator('.tabs[aria-label="小说页签"]');
 await readerTabs.locator('button').first().waitFor();assert.equal(await readerTabs.locator('button').first().evaluate(el=>getComputedStyle(el).fontSize),'24px');
 await readerTabs.locator('button').first().evaluate(el=>{const counter=document.createElement('span');counter.textContent='12345';counter.dataset.counterFixture='true';el.append(counter);});
 assert.equal(await readerTabs.locator('[data-counter-fixture]').evaluate(el=>getComputedStyle(el).fontSize),'20px');
 await page.setViewportSize({width:440,height:720});assert.equal(await readerTabs.evaluate(el=>el.scrollWidth>el.clientWidth),false,'large tabs and counters wrap without horizontal clipping');
 assert.ok((await readerTabs.locator('button').first().boundingBox()).height>=48,'tab height grows with the font');
 await page.screenshot({path:output+'tabs-440-large.png'});
 await page.reload();await page.waitForSelector('[data-events-ready=true]');await settings();await page.locator('.settings-layout details.font-sizes summary').click();
 assert.equal(await page.getByRole('spinbutton',{name:'页签文字字号',exact:true}).inputValue(),'24');
 assert.equal(await page.getByRole('spinbutton',{name:'页签计数字号',exact:true}).inputValue(),'20');
 await page.getByRole('button',{name:'恢复页签文字默认字号',exact:true}).click();await page.getByRole('button',{name:'恢复页签计数默认字号',exact:true}).click();
 assert.equal(await page.getByRole('spinbutton',{name:'页签文字字号',exact:true}).inputValue(),'11');
 assert.equal(await page.getByRole('spinbutton',{name:'页签计数字号',exact:true}).inputValue(),'10');
 await page.getByRole('button',{name:'系统设置',exact:true}).click();await page.getByRole('button',{name:'导入TTF字体',exact:true}).click();
 await page.waitForFunction(()=>document.documentElement.style.fontFamily.includes('LazyBuddy_'));assert.equal(await page.getByRole('combobox',{name:'全局字体',exact:true}).inputValue(),'a'.repeat(64));
 assert.equal(await page.evaluate(()=>document.fonts.check(`16px "LazyBuddy_${'a'.repeat(64)}"`)),true);
 assert.ok((await page.locator('.info-bar').evaluate(el=>getComputedStyle(el).fontFamily)).includes('LazyBuddy_'));
 assert.ok((await page.locator('[data-testid=reader]').evaluate(el=>getComputedStyle(el).fontFamily)).includes('LazyBuddy_'),'global font includes feature text');
 const saved=await page.evaluate(()=>document.documentElement.style.fontFamily);
 await page.locator('.toolbar').getByRole('button',{name:'设置',exact:true}).click();await page.getByLabel('选择功能').selectOption('reader');await page.getByRole('button',{name:'继续阅读《字体样例》',exact:true}).click();
 await page.locator('.reader-pre').waitFor();assert.ok((await page.locator('.reader-pre').evaluate(el=>getComputedStyle(el).fontFamily)).includes('LazyBuddy_'),'preformatted feature text uses the imported font');
 assert.equal(await page.locator('.reader-body').evaluate(el=>getComputedStyle(el).fontSize),'20px','reader body keeps its own size');
 await settings();await page.getByRole('button',{name:'系统设置',exact:true}).click();
 await page.getByRole('combobox',{name:'全局字体',exact:true}).selectOption('b'.repeat(64));await page.waitForFunction(()=>document.querySelector('#app-font')?.value==='a'.repeat(64));assert.equal(await page.evaluate(()=>document.documentElement.style.fontFamily),saved);
 await page.evaluate(()=>window.fixtureFailSettings=true);await page.getByRole('combobox',{name:'全局字体',exact:true}).selectOption('');await page.waitForFunction(()=>document.querySelector('#app-font')?.value==='a'.repeat(64));assert.equal(await page.evaluate(()=>document.documentElement.style.fontFamily),saved);await page.evaluate(()=>window.fixtureFailSettings=false);
 await page.reload();await page.waitForSelector('[data-events-ready=true]');await page.waitForFunction(()=>document.documentElement.style.fontFamily.includes('LazyBuddy_'));await settings();await page.getByRole('button',{name:'系统设置',exact:true}).click();
 await page.getByRole('combobox',{name:'全局字体',exact:true}).selectOption('');await page.waitForFunction(()=>document.documentElement.style.fontFamily==='');
 await page.locator('.toolbar').getByRole('button',{name:'设置',exact:true}).click();
 await page.getByLabel('选择功能').selectOption('hongguo');await page.locator('.tabs[aria-label="短剧页签"]').getByRole('button',{name:'设置',exact:true}).click();
 assert.equal(await page.getByRole('heading',{name:'红果账号',exact:true}).evaluate(el=>getComputedStyle(el).fontSize),'28px','shared settings title size also applies to feature settings');
 assert.equal(await page.locator('.feature-settings:visible .setting-row > strong').first().evaluate(el=>getComputedStyle(el).fontSize),'18px','shared setting label size also applies to feature settings');
 for(const [root,title] of [['news','新闻设置'],['reader','阅读设置']]){
  await page.getByLabel('选择功能').selectOption(root);assert.equal(await page.getByRole('heading',{name:title,exact:true}).evaluate(el=>getComputedStyle(el).fontSize),'28px');
  const select=page.locator('.feature-page:visible .setting-row select:visible').first();await select.waitFor();assert.equal(await select.evaluate(el=>getComputedStyle(el).fontSize),'18px','feature setting controls share the configured size');
 }
 assert.equal(await page.locator('[data-testid=reader]').evaluate(el=>getComputedStyle(el).fontFamily.includes('LazyBuddy_')),false);
 await page.evaluate(()=>{const preferences=JSON.parse(localStorage.getItem('fixture.preferences'));preferences.font='b'.repeat(64);localStorage.setItem('fixture.preferences',JSON.stringify(preferences));});
 await page.reload();await page.waitForSelector('[data-events-ready=true]');await page.waitForFunction(()=>document.querySelector('.notice').textContent.includes('已保存的字体无法加载'));
 assert.equal(await page.evaluate(()=>document.documentElement.style.fontFamily),'','missing startup font falls back without erasing its saved setting');
 assert.deepEqual(errors,[]);console.log('Passed: host-only per-role sizes, collapse, persistence, save rollback, narrow/themes, real TTF decoding/global switch, corrupt font rejection and restore default.');
}finally{await browser?.close();await server.close();await rm(scratch,{recursive:true,force:true});}
