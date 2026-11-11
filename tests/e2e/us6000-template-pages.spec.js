import {test,expect} from '@playwright/test';
const stages=['start','ready','information','terms','map','review','page','loading','waiting_for_card','please_wait','preparing_payment','checking_charger','authorizing','cancelling_payment','dispensing','succeeded','returned','returning','declined','cancelled','failed','recovering','sold_out','out_of_order'];
for(const model of ['CTS12','CK40'])for(const touch of [true,false])for(const language of ['en','fr','es']){
  test(`${model} ${touch?'touch':'reader'} ${language} every customer page @desktop`,async({page})=>{
    await page.setViewportSize({width:model==='CK40'?1080:1280,height:model==='CK40'?1920:800});
    await page.emulateMedia({reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    for(const stage of stages){
      if(!touch && ['start','ready','information','terms','map','review','page'].includes(stage))continue;
      await page.goto(`/portal/tests/fixtures/model-template-preview.html?model=${model}&touch=${touch}&language=${language}&stage=${stage}${stage==='page'?'&page=venue':''}`);
      const card=page.getByRole('region',{name:'Floating payment card'});
      await expect(card).toHaveAttribute('data-screen-template',model==='CK40'?'ck40-v1':'cts12-v1');
      await expect(card).toHaveAttribute('data-checkout-phase',stage==='out_of_order'?'sold_out':(stage==='preparing_payment' || !touch && stage==='loading')?'please_wait':stage==='recovering'?'dispensing':!touch&&stage==='waiting_for_card'?'touch_ready':stage);
      if(stage==='preparing_payment' || !touch && stage==='loading')await expect(card.locator('h2')).toHaveText({en:'Please wait',fr:'Veuillez patienter',es:'Por favor, espera'}[language]);
      if(stage==='out_of_order'){
        await expect(card.locator('h2')).toHaveText({en:'Sold out',fr:'Rupture de stock',es:'Agotado'}[language]);
        await expect(card.locator('.ms-checkout-error')).toHaveCount(0);
      }
      await expect(card.locator('.ms-flag-picker')).toHaveCount(touch&&stage==='start'?1:0);
      if(['failed','declined','cancelled','sold_out','out_of_order'].includes(stage))await expect(card.locator('.ms-checkout-help')).toBeVisible();
      if(['preparing_payment','checking_charger','authorizing','cancelling_payment','dispensing','please_wait','returning'].includes(stage))await expect(card.locator('.ms-checkout-progress')).toBeVisible();
      if(['succeeded','returned'].includes(stage))await expect(card.locator('.ms-checkout-qr')).toBeVisible();
      if(!touch && ['sold_out','out_of_order'].includes(stage)){
        const help=await card.locator('.ms-checkout-help-zone').boundingBox();
        const guidance=await card.locator('.ms-checkout-return-guidance').boundingBox();
        expect(guidance.x,stage).toBeGreaterThanOrEqual(help.x+help.width);
      }
      const fontMismatch=await card.evaluate(el=>Array.from(el.querySelectorAll('h2,p,strong,small,button,label,.ms-checkout-step-number,.ms-checkout-help-scan,.ms-checkout-progress span')).filter(node=>node.getClientRects().length && getComputedStyle(node).visibility!=='hidden').filter(node=>Math.abs(parseFloat(getComputedStyle(node).fontSize)-(node.closest('h2')?32:18))>.1).map(node=>({text:node.textContent.trim(),size:getComputedStyle(node).fontSize})));
      expect(fontMismatch,stage).toEqual([]);
      const bounds=await card.boundingBox();expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.y).toBeGreaterThanOrEqual(0);expect(bounds.y+bounds.height).toBeLessThanOrEqual(model==='CK40'?1920:800);
      const collapsed=touch && ['start','loading'].includes(stage);
      expect(Math.round(bounds.width),stage).toBe(model==='CK40'?(collapsed?560:1016):(collapsed?415:1233));
      expect(Math.round(bounds.height),stage).toBe(model==='CK40'?(collapsed?128:307):(collapsed?95:267));
      const overflow=await card.evaluate(el=>Array.from(el.querySelectorAll('h2,p,strong,small,button,label,.ms-checkout-step-copy')).filter(node=>{
        if(!node.getClientRects().length||getComputedStyle(node).visibility==='hidden')return false;
        const box=node.getBoundingClientRect(),panel=el.getBoundingClientRect();
        return box.width>0&&(box.left<panel.left-2||box.right>panel.right+2||box.top<panel.top-2||box.bottom>panel.bottom+2||node.scrollWidth>node.clientWidth+2||node.scrollHeight>node.clientHeight+2);
      }).map(node=>node.textContent.trim()));
      expect(overflow,stage).toEqual([]);
      await page.screenshot({path:`output/us6000-template-pages/${model}-${touch?'touch':'reader'}-${language}-${stage}.png`});
    }
    expect(errors).toEqual([]);
  });
}
test('CTS12 language choice persists from Start and is absent throughout navigation @desktop',async({page})=>{
  await page.setViewportSize({width:1280,height:800});
  await page.goto('/portal/tests/fixtures/model-template-preview.html?model=CTS12&touch=true&stage=start');
  await page.getByRole('button',{name:'Language: English',exact:true}).click();
  await page.getByRole('button',{name:'Français',exact:true}).click();
  await expect(page.getByRole('button',{name:'Commencer',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Commencer',exact:true}).click();
  await expect(page.locator('.ms-checkout-panel')).toHaveAttribute('lang','fr');
  await expect(page.locator('.ms-flag-picker')).toHaveCount(0);
  await page.getByRole('button',{name:'Comment ça marche',exact:true}).click();
  await expect(page.locator('.ms-checkout-panel')).toHaveAttribute('data-checkout-phase','information');
  await expect(page.locator('.ms-flag-picker')).toHaveCount(0);
  await page.getByRole('button',{name:'Retour',exact:true}).click();
  await expect(page.locator('.ms-checkout-panel')).toHaveAttribute('lang','fr');
});
test('CTS12 Start reveals the rental page after the card finishes expanding @desktop',async({page})=>{
  await page.setViewportSize({width:1280,height:800});
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('/portal/tests/fixtures/model-template-preview.html?model=CTS12&touch=true&stage=start');
  await page.getByRole('button',{name:'Start',exact:true}).click();
  const frames=await page.evaluate(async()=>{
    const frames=[],start=performance.now();
    await new Promise(resolve=>{function sample(){
      const card=document.querySelector('.ms-checkout-panel'),content=card.querySelector('.ms-checkout-main');
      frames.push({time:performance.now()-start,width:card.getBoundingClientRect().width,held:card.dataset.contentTransition==='true',visible:getComputedStyle(content).visibility!=='hidden'});
      if(performance.now()-start<450)requestAnimationFrame(sample);else resolve();
    }requestAnimationFrame(sample);});
    return frames;
  });
  expect(frames.some(f=>f.held)).toBe(true);
  for(const frame of frames)if(frame.width<1230)expect(frame.visible,JSON.stringify(frame)).toBe(false);
  expect(frames.at(-1).held).toBe(false);expect(frames.at(-1).visible).toBe(true);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.getByRole('button',{name:'Start',exact:true})).toBeVisible();
  await expect(page.locator('.ms-checkout-panel')).toHaveAttribute('data-content-transition','false');
});
