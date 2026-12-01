// Native WebView2 fullscreen with local UI fixtures; no services or accounts.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createServer as netServer} from 'node:net';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,dirname,join} from 'node:path';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const host=resolve(process.argv[2]),cli=join(dirname(host),'lazybuddy-cli.exe');
await mkdir(join(root,'tmp/profiles'),{recursive:true});
const scratch=await mkdtemp(join(root,'tmp/profiles/fullscreen-host-'));
const output=join(root,'tmp/verification-fullscreen');await mkdir(output,{recursive:true});
const reserve=netServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const env={...process.env,LAZYBUDDY_INSTANCE:'qa-fullscreen-'+Date.now(),LAZYBUDDY_DATA_DIR:join(scratch,'data'),LAZYBUDDY_CREDENTIAL_SCOPE:'qa-fullscreen-'+Date.now(),WEBVIEW2_USER_DATA_FOLDER:join(scratch,'webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port}`};
const rpc=(command)=>JSON.parse(execFileSync(cli,['host',JSON.stringify({version:1,command,args:{}})],{env,encoding:'utf8',windowsHide:true,timeout:10000}));
const server=await createServer({root:join(root,'apps/desktop'),server:{host:'127.0.0.1',port:0},plugins:[{name:'native-fullscreen-fixture',enforce:'pre',resolveId(id){if(id==='@tauri-apps/api/core')return '\0fullscreen-fixture-core';},load(id){if(id==='\0fullscreen-fixture-core')return 'export const invoke=(...args)=>window.__FULLSCREEN_FIXTURE__.invoke(...args);';},transform(code,id){if(id.endsWith('/bilibili-fixture.svelte'))return code.replaceAll('__TAURI_INTERNALS__','__FULLSCREEN_FIXTURE__');}}]});
let child,browser;
const foreground=()=>execFileSync('python',['-c','import ctypes; print(ctypes.windll.user32.GetForegroundWindow())'],{encoding:'utf8',windowsHide:true}).trim();
const native=()=>JSON.parse(execFileSync('python',['-B',join(root,'apps/desktop/tests/native-dock.py'),'--pid',String(child.pid),'--action','snapshot'],{encoding:'utf8',windowsHide:true}));
try {
 await server.listen();child=spawn(host,['--background'],{env,windowsHide:true,stdio:'ignore'});
 const until=Date.now()+30000;
 while(true){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch(e){if(Date.now()>until)throw e;await new Promise(r=>setTimeout(r,200));}}
 const page=browser.contexts()[0].pages()[0];await page.waitForSelector('[data-events-ready=true]');const originalForeground=foreground();assert.equal(rpc('window.show').ok,true);await new Promise(r=>setTimeout(r,200));assert.equal(foreground(),originalForeground,'show must not steal focus');await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('window_action',{action:'activate'}));
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/bilibili-fixture.html`);
 await page.getByTitle('播放recommend 1',{exact:true}).click();await page.getByRole('button',{name:'暂停',exact:true}).waitFor();
 const before=await page.evaluate(()=>({width:outerWidth,height:outerHeight,x:screenX,y:screenY}));
 await page.getByRole('button',{name:'全屏',exact:true}).focus();await page.keyboard.press('Enter');
 await page.waitForFunction(()=>!!document.fullscreenElement,null,{timeout:5000}).catch(async e=>{console.log('fullscreen failure',await page.locator('.app-shell > output').textContent());throw e;});
 await page.waitForFunction(()=>outerWidth===screen.width&&outerHeight===screen.height,{},{timeout:5000});
 const nativeFull=native();assert.equal(nativeFull.visible,true,'native fullscreen window must remain visible');
 assert.equal(nativeFull.region.center_hits_prototype,true,'fullscreen must actually cover the desktop');
 const full=await page.evaluate(()=>({width:outerWidth,height:outerHeight,screenWidth:screen.width,screenHeight:screen.height}));
 await page.screenshot({path:join(output,'native-fullscreen.png')});
 await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.fullscreenElement);
 await page.waitForFunction(b=>outerWidth===b.width&&outerHeight===b.height&&screenX===b.x&&screenY===b.y,before);
 await page.getByRole('button',{name:'全屏',exact:true}).click();await page.getByRole('button',{name:'退出全屏',exact:true}).waitFor();
 assert.equal(rpc('window.hide').ok,true);
 await page.evaluate(()=>fixture.visibility(false));await page.waitForFunction(()=>!document.fullscreenElement);
 for(let n=0;n<30&&native().visible;n++)await new Promise(r=>setTimeout(r,100));
 assert.equal(native().visible,false,'exiting fullscreen after hide must stay hidden');
 assert.equal(rpc('window.show').ok,true);
 await page.evaluate(()=>fixture.visibility(true));assert.equal(await page.evaluate(()=>document.fullscreenElement),null);
 const report={passed:true,before,full,nativeEscape:true,windowRestored:true,hiddenExit:true,nativeFullscreenVisible:true,hiddenStaysHidden:true,fixtureMedia:true,realAccounts:false};
 await writeFile(join(output,'native.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
} finally {
 if(child&&child.exitCode===null){try{rpc('app.quit');}catch{}}
 await browser?.close().catch(()=>{});await server.close();
 if(child&&child.exitCode===null)await new Promise((r,j)=>{const t=setTimeout(()=>j(Error('Isolated fullscreen host did not exit')),15000);child.once('exit',()=>{clearTimeout(t);r();});});
 if(!resolve(scratch).startsWith(resolve(root,'tmp/profiles')+'/')&&!resolve(scratch).startsWith(resolve(root,'tmp/profiles')+'\\'))throw Error('Unexpected profile path');
 for(let n=0;n<40;n++){try{await rm(scratch,{recursive:true,force:true});break;}catch(e){if(n===39){console.warn('Exited test host; profile remains locked:',scratch);break;}await new Promise(r=>setTimeout(r,200));}}
}
