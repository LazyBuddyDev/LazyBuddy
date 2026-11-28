// Complete local packages + hidden isolated host. No account restore or upstream requests.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';import net from 'node:net';import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const [exe,cli,packages,pythonRuntime]=process.argv.slice(2).map(p=>path.resolve(p));
const profiles=path.join(root,'tmp/profiles');await mkdir(profiles,{recursive:true});
const scratch=await mkdtemp(path.join(profiles,'project-diagnostics-'));const data=path.join(scratch,'data');await mkdir(data);
await mkdir(path.join(data,'services/news'),{recursive:true});
await writeFile(path.join(data,'web-preferences.json'),JSON.stringify({root:'news',auto_update:false}));
await writeFile(path.join(data,'services/news/state.json'),JSON.stringify({preferences:{auto_refresh:false,refresh_minutes:5,followed:[],hidden:[],order:[],default_followed:false},cache:{fixture:{stories:{title:'invalid'}}}}));
const env={...process.env,LAZYBUDDY_INSTANCE:`qa-project-${process.pid}`,LAZYBUDDY_DATA_DIR:data,LAZYBUDDY_CREDENTIAL_SCOPE:`qa-project-${process.pid}`,WEBVIEW2_USER_DATA_FOLDER:path.join(scratch,'webview')};
const run=(...args)=>JSON.parse(execFileSync(cli,args,{env,encoding:'utf8',windowsHide:true,timeout:60000}));
const host=command=>run('host',JSON.stringify({version:1,command,args:{}}));
let child,browser;const installed=new Map();
async function install(directory){const manifest=JSON.parse(await readFile(path.join(directory,'module.json'),'utf8'));if(installed.has(manifest.id))return;
 for(const dependency of manifest.dependencies??[]){await install(dependency.id==='python-runtime'?pythonRuntime:path.join(packages,dependency.id,dependency.version));}
 run('modules','install-local',directory);installed.set(manifest.id,manifest.version);
}
try{
 for(const id of ['reader','bilibili','news','hongguo']){const versions=(await readdir(path.join(packages,id))).filter(v=>/^\d+\.\d+\.\d+$/.test(v)).sort((a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);return y[0]-x[0]||y[1]-x[1]||y[2]-x[2];});assert.ok(versions.length);await install(path.join(packages,id,versions[0]));}
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=`--remote-debugging-port=${port}`;
 child=spawn(exe,['--background'],{env,windowsHide:true,stdio:'ignore'});
 const deadline=Date.now()+30000;while(Date.now()<deadline){try{if((await fetch(`http://127.0.0.1:${port}/json/version`)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);const page=browser.contexts()[0].pages()[0];await page.waitForSelector('[data-events-ready=true]');
 const invoke=(name,args)=>page.evaluate(async([name,args])=>{try{return {value:await window.__TAURI_INTERNALS__.invoke(name,args)};}catch(error){return {error:String(error)};}},[name,args]);
 const errors={};
 for(const [module,command,method,args] of [['reader','reader_call','book.open',{book_id:'book-000000000000000000000000'}],['bilibili','bilibili_call','playback.resume',{session:1}],['news','news_call','state',{}],['hongguo','playback_call','playback.resume',{session:1}]]){
  const transition=await invoke('transition',{root:module,section:'content',visible:true,accountPage:false});assert.ok(transition.value);
  const result=await invoke(command,{method,args,generation:transition.value.generation,direct:true});assert.ok(result.error,`${module} fixture must fail`);errors[module]=result.error;
 }
 const log=await readFile(path.join(data,'logs/LB.log'),'utf8');
 for(const code of Object.values(errors))assert.ok(log.includes(code),`Missing logged error ${code}`);
 for(const file of ['state.rs','lib.rs','resource.rs','media.py'])assert.ok(log.includes('服务位置：'+file+':'),`Missing service frame ${file}`);
 assert.match(log,/stack_origin/);assert.match(log,/宿主记录堆栈/);
 const output=path.join(root,'tmp/verification-project-audit');await mkdir(output,{recursive:true});
 const report={passed:true,versions:Object.fromEntries(installed),errors,all_service_frames_preserved:true,real_account_accessed:false,upstream_requests:false};
 await writeFile(path.join(output,'host-packages.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{
 if(child&&child.exitCode===null){host('app.quit');await new Promise((resolve,reject)=>{child.once('exit',resolve);setTimeout(()=>child.exitCode===null?reject(Error('isolated host did not quit')):resolve(),15000).unref();});}
 await browser?.close().catch(()=>{});
 for(let attempt=0;attempt<40;attempt++){try{await rm(scratch,{recursive:true,force:true});break;}catch(error){if(attempt===39)throw error;await new Promise(r=>setTimeout(r,200));}}
}
