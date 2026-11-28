import {test} from 'node:test';import assert from 'node:assert/strict';
import {errorFrames,stackText} from '../src/error-stack.ts';
test('stack projection preserves calls and excludes messages, private paths and URLs',()=>{
  const frames=errorFrames('Error: SECRET\n    at setNotice (http://localhost:123/src/App.svelte:24:5)\n    at async report (https://example.invalid/assets/app.js:66:12)\n    at https://secret.invalid/script.js?token=https://secret.invalid/SECRET:1:2');
  assert.deepEqual(frames,[{file:'App.svelte',function:'setNotice',line:24},{file:'app.js',function:'async_report',line:66},{file:'script.js',function:'anonymous',line:1}]);
  assert.doesNotMatch(stackText(frames),/SECRET|localhost|https?:/);
});
