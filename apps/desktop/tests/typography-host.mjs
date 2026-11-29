// Isolated real native picker, binary IPC, managed copy and restart; no account modules.
import assert from 'node:assert/strict';import {spawn,execFileSync,execFile} from 'node:child_process';import {promisify} from 'node:util';
import {chromium} from 'playwright-core';import {createServer} from 'node:net';import {fileURLToPath} from 'node:url';
import {resolve,dirname,join} from 'node:path';import {mkdtemp,mkdir,copyFile,readFile,writeFile,rm} from 'node:fs/promises';
const root=fileURLToPath(new URL('../../../',import.meta.url)),host=resolve(process.argv[2]??join(root,'target/debug/lazybuddy.exe')),cli=join(dirname(host),'lazybuddy-cli.exe');
const output=join(root,'tmp/verification-typography');await mkdir(output,{recursive:true});const scratch=await mkdtemp(join(root,'tmp/qa-typography-host-')),data=join(scratch,'data');await mkdir(data);
const localFont=join(scratch,'sample.ttf');await copyFile(join(process.env.WINDIR??'C:/Windows','Fonts','arial.ttf'),localFont);
const reserve=createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const instance='qa-font-'+Date.now();const env={...process.env,LAZYBUDDY_INSTANCE:instance,LAZYBUDDY_DATA_DIR:data,LAZYBUDDY_CREDENTIAL_SCOPE:'isolated-'+instance,WEBVIEW2_USER_DATA_FOLDER:join(scratch,'webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port}`};
await writeFile(join(scratch,'session.json'),JSON.stringify({instance,data,port}));
const python=join(root,'target/tools/release/Scripts/python.exe'),dialog=join(root,'apps/desktop/tests/native-reader-dialog.py');let child,browser;
const run=promisify(execFile);
function rpc(command,required=true){try{const reply=JSON.parse(execFileSync(cli,['host',JSON.stringify({version:1,command,args:{}})],{env,encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:10000}));if(!reply.ok)throw Error('Host rejected command');return reply.data;}catch(error){if(required)throw error;return null;}}
async function launch(){
 child=spawn(host,['--background'],{env,windowsHide:true,stdio:'ignore'});
 const ready=Date.now()+30000;while(Date.now()<ready){if(rpc('status',false)?.pid===child.pid)break;await new Promise(r=>setTimeout(r,150));}
 const until=Date.now()+30000;while(Date.now()<until){try{if((await fetch(`http://127.0.0.1:${port}/json/version`)).ok)break;}catch{}await new Promise(r=>setTimeout(r,150));}
 browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);const page=browser.contexts()[0].pages()[0];await page.waitForSelector('[data-events-ready=true]');rpc('window.show');await page.waitForSelector('[data-visible=true]');return page;
}
async function settings(page){await page.locator('.toolbar').getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'系统设置',exact:true}).click();}
async function pick(page,path){const completed=run(python,[dialog,String(child.pid),path],{env,windowsHide:true,timeout:20000});await page.getByRole('button',{name:'导入TTF字体',exact:true}).click();await completed;}
async function quit(){if(rpc('status',false))rpc('app.quit');if(browser)await browser.close().catch(()=>{});browser=undefined;if(child&&child.exitCode===null)await new Promise((r,j)=>{const t=setTimeout(()=>j(Error('Test host did not quit')),15000);child.once('exit',()=>{clearTimeout(t);r();});});const deadline=Date.now()+10000;while(Date.now()<deadline){try{await fetch(`http://127.0.0.1:${port}/json/version`);}catch{break;}await new Promise(r=>setTimeout(r,150));}}
try{
 let page=await launch();await settings(page);await pick(page,'--cancel');assert.equal(await page.getByRole('combobox',{name:'全局字体',exact:true}).inputValue(),'');
 await pick(page,localFont);await page.waitForFunction(()=>document.documentElement.style.fontFamily.includes('LazyBuddy_'));
 const preference=JSON.parse(await readFile(join(data,'web-preferences.json'),'utf8'));assert.match(preference.font,/^[a-f0-9]{64}$/);
 const managed=join(data,'fonts',preference.font+'.ttf');assert.deepEqual(await readFile(managed),await readFile(localFont));await rm(localFont);
 const bad=join(scratch,'broken.ttf');await writeFile(bad,'not a font');await pick(page,bad);await page.waitForFunction(()=>document.querySelector('.notice').textContent.includes('有效的TTF'));assert.equal(await page.getByRole('combobox',{name:'全局字体',exact:true}).inputValue(),preference.font);
 await page.getByRole('button',{name:'显示设置',exact:true}).click();await page.locator('details.font-sizes summary').click();const size=page.getByRole('spinbutton',{name:'底部信息栏字号',exact:true});await size.fill('16');await size.press('Tab');await page.waitForFunction(()=>getComputedStyle(document.querySelector('.info-bar')).fontSize==='16px');
 await quit();page=await launch();await page.waitForFunction(()=>document.documentElement.style.fontFamily.includes('LazyBuddy_'));assert.equal(await page.locator('.info-bar').evaluate(el=>getComputedStyle(el).fontSize),'16px');
 await settings(page);assert.equal(await page.getByRole('combobox',{name:'全局字体',exact:true}).inputValue(),preference.font);await page.screenshot({path:join(output,'native-font-settings.png')});
 await page.getByRole('combobox',{name:'全局字体',exact:true}).selectOption('');await page.waitForFunction(()=>document.documentElement.style.fontFamily==='');
 const report={passed:true,native_picker:true,cancel_preserves_selection:true,invalid_ttf_rejected:true,binary_ipc_fontface_loaded:true,managed_copy_survives_source_removal:true,font_and_sizes_survive_restart:true,restore_default:true,real_account_used:false};await writeFile(join(output,'native.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}catch(error){console.error('Native typography verification failed:',error);throw error;}finally{await quit();for(let n=0;n<40;n++){try{await rm(scratch,{recursive:true,force:true});break;}catch(error){if(n===39)throw error;await new Promise(r=>setTimeout(r,200));}}}
