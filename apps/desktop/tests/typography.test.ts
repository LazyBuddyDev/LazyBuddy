import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fontSizeStyle} from '../src/typography.ts';
test('typography accepts known bounded overrides without exposing arbitrary CSS',()=>{
  assert.equal(fontSizeStyle({footer:16,settings_title:28,unknown:999}), '--font-settings_title:28px;--font-footer:16px');
  assert.equal(fontSizeStyle({footer:99,label:NaN,brand:'url(secret)'}),'');
});
