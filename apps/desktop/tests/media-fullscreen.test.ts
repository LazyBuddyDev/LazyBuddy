import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mediaFullscreen} from '../src/media-fullscreen.ts';

function fixture() {
  const doc = Object.assign(new EventTarget(), {fullscreenElement: null as unknown, exitFullscreen: async () => { doc.fullscreenElement=null; doc.dispatchEvent(new Event('fullscreenchange')); }});
  let requests=0;
  const stage={ownerDocument:doc, requestFullscreen:async()=>{requests++;doc.fullscreenElement=stage;doc.dispatchEvent(new Event('fullscreenchange'));}};
  const states:boolean[]=[], errors:string[]=[];
  const control=mediaFullscreen(stage as unknown as HTMLElement,v=>states.push(v),e=>errors.push(e));
  control.setEnabled(true);
  return {doc,stage,states,errors,control,requests:()=>requests};
}
test('actual fullscreen state follows entry, external exit and disabled lifecycle',async()=>{
  const f=fixture();await f.control.toggle();assert.equal(f.doc.fullscreenElement,f.stage);assert.equal(f.states.at(-1),true);
  const escape=Object.assign(new Event('keydown',{cancelable:true}),{key:'Escape'});f.doc.dispatchEvent(escape);assert.equal(escape.defaultPrevented,true);assert.equal(f.states.at(-1),false);
  await f.control.toggle();f.control.setEnabled(false);assert.equal(f.doc.fullscreenElement,null);
  await f.control.toggle();assert.equal(f.requests(),2);
  const count=f.states.length;f.doc.dispatchEvent(new Event('fullscreenchange'));assert.equal(f.states.length,count);
  f.control.setEnabled(true);await f.control.toggle();f.control.destroy();assert.equal(f.doc.fullscreenElement,null);
  const destroyed=f.states.length;f.doc.dispatchEvent(new Event('fullscreenchange'));assert.equal(f.states.length,destroyed);
});
test('rejection reports failure and permits retry',async()=>{
  const f=fixture(),request=f.stage.requestFullscreen;
  f.stage.requestFullscreen=async()=>{throw Error('denied');};await f.control.toggle();assert.equal(f.errors.length,1);assert.equal(f.states.at(-1),false);
  f.stage.requestFullscreen=request;await f.control.toggle();assert.equal(f.states.at(-1),true);f.control.destroy();
});
test('pending entry ignores repeated clicks and exits after suspension or destruction',async()=>{
  for(const destroy of [false,true]){
    const f=fixture();let finish!:()=>void;const request=f.stage.requestFullscreen;
    f.stage.requestFullscreen=()=>new Promise<void>(resolve=>{finish=()=>{void request().then(resolve);};});
    const pending=f.control.toggle();await f.control.toggle();assert.equal(f.requests(),0);
    if(destroy)f.control.destroy();else { f.control.setEnabled(false); f.control.setEnabled(true); }
    finish();await pending;assert.equal(f.requests(),1);assert.equal(f.doc.fullscreenElement,null);assert.deepEqual(f.errors,[]);
  }
});
test('does not exit another fullscreen owner',async()=>{
 const f=fixture();const other={};f.doc.fullscreenElement=other;f.control.destroy();assert.equal(f.doc.fullscreenElement,other);
});
