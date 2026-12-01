import assert from 'node:assert/strict';
// Use actual Fullscreen API in the browser, retaining the original media element.
export async function checkFullscreen(page, calls) {
  const before=await calls();
  const video=await page.locator('video').elementHandle();
  const paused=await video.evaluate(v=>v.paused);
  await page.getByRole('button',{name:'全屏',exact:true}).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.fullscreenElement?.classList.contains('video-stage'));
  assert.equal(await video.evaluate(v=>v===document.querySelector('video')),true);
  assert.equal(await video.evaluate(v=>v.paused),paused);
  assert.equal(await calls(),before,'fullscreen must not fetch a resource');
  assert.equal(await page.getByRole('button',{name:'退出全屏',exact:true}).getAttribute('aria-pressed'),'true');
  const bounds=await page.locator('.video-stage').boundingBox();
  const size=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
  assert.equal(Math.round(bounds.width),size.width);assert.equal(Math.round(bounds.height),size.height);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.fullscreenElement);
  await page.getByRole('button',{name:'全屏',exact:true}).waitFor();
  await page.getByRole('button',{name:'全屏',exact:true}).click();
  await page.getByRole('button',{name:'退出全屏',exact:true}).click();
  await page.waitForFunction(()=>!document.fullscreenElement);
  assert.equal(await calls(),before);
}
