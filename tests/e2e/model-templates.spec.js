import {test,expect} from '@playwright/test';
for(const [model,width,height,cardHeight,id] of [['CK40',1080,1920,307,'ck40-v1'],['CTS12',1280,800,267,'cts12-v1']]){
  test(`${model} model layout matches Android card bounds @desktop`,async({page})=>{
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.setViewportSize({width,height});
    await page.goto(`/portal/tests/fixtures/model-template-preview.html?model=${model}`);
    const card=page.getByRole('region',{name:'Floating payment card'});
    await expect(card).toHaveAttribute('data-screen-template',id);
    await expect(card).toHaveAttribute('data-checkout-phase','touch_ready');
    const bounds=await card.boundingBox();expect(Math.round(bounds.height)).toBe(cardHeight);
    expect(Math.round(bounds.width)).toBe(Math.round(width-64*Math.min(width,height)/1080));
    const help=card.locator('.ms-checkout-help'),pricing=card.locator('.ms-checkout-pricing');
    await expect(help).toBeVisible();
    const a=await help.boundingBox(),b=await pricing.boundingBox();
    expect(a.x).toBeGreaterThan(b.x+b.width);
    {
      const returning=await card.locator('.ms-checkout-actions .ms-checkout-return-guidance').boundingBox();
      expect(returning.x).toBeGreaterThanOrEqual(a.x+a.width);
      await expect(card.locator('.ms-checkout-settlement')).toHaveCount(0);
    }
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:`output/model-templates/${model}-waiting.png`});
    for(const stage of ['sold_out','authorizing']){
      await page.goto(`/portal/tests/fixtures/model-template-preview.html?model=${model}&stage=${stage}`);
      await expect(card).toHaveAttribute('data-screen-template',id);
      await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:`output/model-templates/${model}-${stage}.png`});
    }
    expect(errors).toEqual([]);
  });
}

test('CK24 uses the FR8015 portrait template instead of the adaptive fallback @desktop',async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:1080,height:1920});
  await page.goto('/portal/tests/fixtures/model-template-preview.html?model=CK24');
  const card=page.getByRole('region',{name:'Floating payment card'});
  await expect(card).toHaveAttribute('data-screen-template','ck24-v1');
  await expect(card).toHaveAttribute('data-checkout-phase','touch_ready');
  const bounds=await card.boundingBox();
  expect(Math.round(bounds.width)).toBe(1016);
  expect(Math.round(bounds.height)).toBe(392);
  expect(Math.round(bounds.x)).toBe(32);
  expect(Math.round(bounds.y+bounds.height)).toBe(1888);
  await expect(card.locator('.ms-checkout-help')).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:'output/model-templates/CK24-waiting.png'});
  expect(errors).toEqual([]);
});

test('CK24 Rent / Return and Rental review fit without scrolling @desktop',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:1080,height:1920});
  const card=page.getByRole('region',{name:'Floating payment card'});
  const overflow=()=>card.locator('.ms-checkout-main,.ms-checkout-actions').evaluateAll(nodes=>nodes.map(node=>({height:node.clientHeight,content:node.scrollHeight})));

  await page.goto('/portal/tests/fixtures/model-template-preview.html?model=CK24&stage=ready&plan=LEASE_SIMPLE_DAILY&fraction=.23');
  await expect(card).toHaveAttribute('data-checkout-phase','ready');
  expect(Math.round((await card.boundingBox()).height)).toBe(442);
  expect(await card.locator('.ms-checkout-help').evaluate(node=>node.parentElement===node.closest('.ms-checkout-panel'))).toBe(true);
  for(const part of await overflow())expect(part.content).toBeLessThanOrEqual(part.height+1);

  await page.goto('/portal/tests/fixtures/model-template-preview.html?model=CK24&stage=review&plan=LEASE_SIMPLE_DAILY&fraction=.23');
  await expect(card).toHaveAttribute('data-checkout-phase','review');
  expect(Math.round((await card.boundingBox()).height)).toBe(768);
  for(const part of await overflow())expect(part.content).toBeLessThanOrEqual(part.height+1);
});
