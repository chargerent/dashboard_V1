import {test,expect} from '@playwright/test';
import fs from 'node:fs/promises';

async function expectCenteredHelp(panel){
  const qr=panel.locator('.ms-checkout-help-qr');
  await expect(qr).toBeVisible();
  await expect.poll(()=>panel.evaluate(card=>{
    const center=box=>(box.left+box.right)/2;
    const zone=card.querySelector('.ms-checkout-help-zone');
    const styles=getComputedStyle(zone);
    const bounds=zone.getBoundingClientRect();
    const image=zone.querySelector('.ms-checkout-help-qr').getBoundingClientRect();
    const cardCenter=center(card.getBoundingClientRect());
    return parseFloat(styles.borderLeftWidth)>0 && styles.borderLeftWidth===styles.borderRightWidth &&
      Math.abs(center(bounds)-cardCenter)<1 && Math.abs(center(image)-cardCenter)<1;
  })).toBe(true);
}

test('CK40 help and both dividers stay centered across profile cards and the enlarged preview @desktop',async({page})=>{
  await page.goto('/portal/tests/fixtures/ui-editor-variants.html');
  await page.getByRole('slider',{name:'Expanded panel height'}).fill('16');
  const cards=page.getByRole('navigation',{name:'Stripe text sections'});
  const panel=page.getByTestId('stripe-device-preview').locator('.ms-checkout-panel');
  for(const mode of ['noTouch','touch']){
    await page.getByLabel('Preview interaction mode').selectOption(mode);
    for(const name of ['Rent / Return','Sold out','Release failed','Card declined','Cancelled']){
      await cards.getByRole('button',{name,exact:true}).click();
      await expectCenteredHelp(panel);
    }
  }
  await page.getByLabel('Preview interaction mode').selectOption('noTouch');
  await cards.getByRole('button',{name:'Sold out',exact:true}).click();
  const popupPromise=page.waitForEvent('popup');
  await page.getByRole('button',{name:'Enlarge floating card',exact:true}).click();
  const popup=await popupPromise;
  await expectCenteredHelp(popup.getByTestId('stripe-payment-detail').locator('.ms-checkout-panel'));
});

test('Sold out edits the shared return message and previews help in both interaction modes @desktop',async({page})=>{
  await page.goto('/portal/tests/fixtures/ui-editor-variants.html');
  await page.getByRole('navigation',{name:'Stripe text sections'}).getByRole('button',{name:'Sold out',exact:true}).click();
  const panel=page.getByTestId('stripe-device-preview').locator('.ms-checkout-panel');
  await expect(panel).toHaveAttribute('data-checkout-phase','sold_out');
  const returnHeading=page.getByLabel('Stripe Return to any available slot',{exact:true});
  for(const mode of ['noTouch','touch']){
    await page.getByLabel('Preview interaction mode').selectOption(mode);
    await returnHeading.fill(`Returns remain available in ${mode} mode.`);
    for(const orientation of ['portrait','landscape']){
      await page.getByLabel('Preview screen orientation').selectOption(orientation);
      await expect(panel).toContainText(`Returns remain available in ${mode} mode.`);
      await expect(panel.locator('.ms-checkout-help-qr')).toBeVisible();
      await expect(panel.getByRole('button',{name:/Rent|Continue|Start/})).toHaveCount(0);
    }
  }
});

for(const touch of [false,true])for(const orientation of ['portrait','landscape'])test(`${orientation} ${touch?'touch':'no-touch'} outage keeps return and help clear at low panel heights @desktop`,async({page})=>{
  await page.setViewportSize({width:orientation==='portrait'?1080:1280,height:orientation==='portrait'?1920:800});
  for(const lang of ['en','fr','es'])for(const height of [.15,.32]){
    await page.goto(`/portal/tests/fixtures/touch-checkout.html?orientation=${orientation}&touch=${touch}&terms=true&lang=${lang}&height=${height}`);
    await page.evaluate(()=>window.touchPreview.unknown());
    const panel=page.locator('.ms-checkout-panel');
    await expect(panel).toHaveAttribute('data-checkout-phase','out_of_order');
    await expect(panel.locator('.ms-checkout-return-instruction')).toBeVisible();
    await expect(panel.locator('.ms-checkout-return-guidance svg')).toHaveCount(0);
    await expectCenteredHelp(panel);
    await expect(panel.locator('.ms-checkout-tap-footer')).toHaveCount(0);
    const measure=()=>panel.evaluate(card=>{
      const bounds=card.getBoundingClientRect(),qr=card.querySelector('.ms-checkout-help').getBoundingClientRect();
      const message=card.querySelector('.ms-checkout-return-instruction').getBoundingClientRect();
      return {bounds:{left:bounds.left,right:bounds.right,top:bounds.top,bottom:bounds.bottom},qr:{left:qr.left,right:qr.right,top:qr.top,bottom:qr.bottom},inside:qr.left>=bounds.left-1 && qr.right<=bounds.right+1 && qr.top>=bounds.top-1 && qr.bottom<=bounds.bottom+1,
        overlap:qr.left<message.right && qr.right>message.left && qr.top<message.bottom && qr.bottom>message.top};
    });
    await expect.poll(async()=>{const fit=await measure();return fit.inside && !fit.overlap;}).toBe(true);
    const fit=await measure();
    expect(fit.overlap,JSON.stringify({fit,lang,height})).toBe(false);
    if(!touch && lang==='en' && height===.15){
      await fs.mkdir('output/out-of-order-return-help',{recursive:true});
      await panel.screenshot({path:`output/out-of-order-return-help/${orientation}.png`});
    }
    await page.evaluate(()=>window.touchPreview.returned());
    await expect(panel).toHaveAttribute('data-checkout-phase','returned');
    await expect(panel.locator('.ms-return-slot')).toContainText('9');
  }
});

for(const orientation of ['portrait','landscape'])test(`${orientation} return instructions are left-aligned without icons and QR backgrounds have rounded corners @desktop`,async({page})=>{
  await page.goto(`/portal/tests/fixtures/touch-checkout.html?orientation=${orientation}&terms=true&height=.15`);
  const panel=page.locator('.ms-checkout-panel');
  for(const stage of ['touch_ready','sold_out','out_of_order','succeeded']){
    if(stage==='sold_out')await page.evaluate(()=>window.touchPreview.soldOut());
    if(stage==='out_of_order')await page.evaluate(()=>window.touchPreview.unknown());
    if(stage==='succeeded')await page.evaluate(()=>window.touchPreview.phase('succeeded'));
    await expect(panel).toHaveAttribute('data-checkout-phase',stage);
    const row=panel.locator('.ms-checkout-return-guidance');
    await expect(row.locator('svg')).toHaveCount(0);
    await expect(row.locator('.ms-checkout-return-copy')).toHaveCSS('text-align','left');
    if(stage!=='succeeded' && await panel.locator('.ms-checkout-help-qr').count())await expectCenteredHelp(panel);
    const qr=panel.locator(stage==='succeeded'?'.ms-return-qr-preview':'.ms-checkout-help-qr');
    if(await qr.count()){
      const style=await qr.evaluate(node=>{const s=getComputedStyle(node);return {radius:parseFloat(s.borderTopLeftRadius),padding:parseFloat(s.paddingTop),background:s.backgroundColor};});
      expect(style.radius).toBeGreaterThan(0);expect(style.padding).toBeGreaterThan(0);expect(style.background).toBe('rgb(255, 255, 255)');
    }
  }
});

test('Rent Return help aligns with the content row and clears the consent footer @desktop',async({page})=>{
  await page.setViewportSize({width:1080,height:1920});
  for(const lang of ['en','fr','es']){
    await page.goto(`/portal/tests/fixtures/touch-checkout.html?orientation=portrait&terms=true&lang=${lang}&height=.15`);
    const panel=page.locator('.ms-checkout-panel');
    await expectCenteredHelp(panel);
    const fit=await panel.evaluate(card=>{
      const help=card.querySelector('.ms-checkout-help').getBoundingClientRect();
      const main=card.querySelector('.ms-checkout-main').getBoundingClientRect();
      const footer=card.querySelector('.ms-checkout-tap-footer').getBoundingClientRect();
      return {offset:help.top-main.top,gap:footer.top-help.bottom};
    });
    expect(Math.abs(fit.offset)).toBeLessThan(1);expect(fit.gap).toBeGreaterThan(5);
  }
});
