import {test} from 'node:test';
import assert from 'node:assert/strict';
import {featureFontStyle,registry} from '../src/feature-typography.ts';
import {danmakuTimeline,DANMAKU_SPEED} from '../src/hongguo.ts';
test('feature typography projects only known bounded numeric overrides',()=>{
 assert.equal(featureFontStyle('news',{story:24,unknown:20}),'--feature-story:24px');
 assert.equal(featureFontStyle('reader',{title:37,chapter:NaN,body:20}),'');
 assert.equal(featureFontStyle('bilibili',{danmaku:24}),'');
 for(const specs of Object.values(registry))for(const spec of specs)assert.ok(spec.default>=spec.min&&spec.default<=spec.max);
});
test('larger danmaku measurement preserves speed and prevents same-lane overlap',()=>{
 const items=Array.from({length:12},(_,i)=>({offset_ms:i*100,text:'放大字号的弹幕'}));
 const rows=danmakuTimeline(items,text=>text.length*36,2);
 assert.ok(rows.every(row=>row.lane<2),'large text can use fewer lanes in a short player');
 for(const row of rows){
   const previous=rows.filter(other=>other.lane===row.lane&&other.offset_ms<row.offset_ms).at(-1);
   if(previous)assert.ok((row.offset_ms-previous.offset_ms)/1000*DANMAKU_SPEED>=previous.width+16);
 }
 assert.ok(rows.length<items.length);assert.equal(DANMAKU_SPEED,80);
});
