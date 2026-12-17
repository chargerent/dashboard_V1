/* global document, window, requestAnimationFrame */
import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
const output=new URL('../output/synchronized-media-20261217/',import.meta.url);await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome'}),page=await browser.newPage({viewport:{width:1280,height:1000}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/src/integrated-media/dashboardAuth.js*',r=>r.fulfill({contentType:'application/javascript',body:"export async function getDashboardIdToken(){return 'local-fixture';}"}));
await page.route('https://chargerentstations.com/media-kiosk/**',async route=>{
 const u=new URL(route.request().url()),id=u.pathname.split('/').at(-2);
 if(route.request().method()==='OPTIONS')return route.fulfill({headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}});
 if(u.pathname.endsWith('/access'))return route.fulfill({json:{url:`/api/assets/${id}/content`,expiresAt:new Date(Date.now()+600000).toISOString()},headers:{'Access-Control-Allow-Origin':'*'}});
 if(u.pathname.endsWith('/content')){
  if(id==='fr-bottom')await new Promise(resolve=>setTimeout(resolve,2600));
  const language=id.startsWith('fr')?'FR':id.startsWith('en')?'EN':'STATIC',color=language==='FR'?'#095b9a':language==='EN'?'#c60018':'#333';
  return route.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="600"><rect width="1080" height="600" fill="${color}"/><text x="540" y="320" font-size="100" text-anchor="middle" fill="white">${id}</text></svg>`,headers:{'Access-Control-Allow-Origin':'*'}});
 }
 throw Error('Unexpected fixture media request '+u.pathname);
});
try{
 await page.goto('http://127.0.0.1:4319/portal/tests/fixtures/synchronized-media.html');
 await expect(page.locator('[data-media-active="true"] img')).toHaveCount(2);
 await expect(page.locator('[data-media-active="true"] [data-scene-zone="top"] img')).toHaveAttribute('alt','en-top');
 await page.evaluate(()=>{window.pairSamples=[];window.samplePairs=true;function sample(){if(!window.samplePairs)return;const root=document.querySelector('[data-media-active="true"]');if(root){window.pairSamples.push([...root.querySelectorAll('img')].map(i=>i.alt));}requestAnimationFrame(sample);}requestAnimationFrame(sample);});
 await page.waitForTimeout(1400);await expect(page.locator('[data-media-active="true"] [data-scene-zone="bottom"] img')).toHaveAttribute('alt','en-bottom');
 await expect(page.locator('[data-media-active="true"] [data-scene-zone="bottom"] img')).toHaveAttribute('alt','fr-bottom',{timeout:7000});
 await page.waitForTimeout(2200);
 const samples=await page.evaluate(()=>{window.samplePairs=false;return window.pairSamples;});
 if(samples.some(pair=>pair.length!==2||pair[0].split('-')[0]!==pair[1].split('-')[0]))throw Error('A mixed language frame was displayed.');
 if(!samples.some(p=>p[0]==='en-top')||!samples.some(p=>p[0]==='fr-top'))throw Error('The sequence did not rotate.');
 await page.screenshot({path:new URL('paired.png',output).pathname});
 await page.getByRole('checkbox',{name:'Static bottom'}).check();await expect(page.locator('[data-media-active="true"] [data-scene-zone="bottom"] img')).toHaveAttribute('alt','static-bottom');
 await page.waitForTimeout(2200);await expect(page.locator('[data-media-active="true"] [data-scene-zone="bottom"] img')).toHaveAttribute('alt','static-bottom');
 await page.screenshot({path:new URL('static-bottom.png',output).pathname});
 await page.goto('http://127.0.0.1:4319/portal/tests/fixtures/synchronized-media.html?wizard=1');
 await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByRole('button',{name:'Next',exact:true}).click();
 await expect(page.getByLabel('Bottom artwork behavior')).toHaveValue('synchronized');await expect(page.getByLabel('Synchronized slide order')).toContainText('fr-bottom');
 await page.getByLabel('Bottom artwork behavior').selectOption('static');await page.getByRole('button',{name:'Save draft',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>window.sequenceWrites.length)).toBe(1);
 const draft=await page.evaluate(()=>window.sequenceWrites[0]);if(draft.zones.find(z=>z.id==='bottom').items.length!==1||draft.playback.mode!=='synchronized')throw Error('Static selection did not persist.');
 if(errors.length)throw Error(JSON.stringify(errors));
 const result={passed:true,sampledFrames:samples.length,mixedLanguageFrames:0,slowSecondAssetHeldTheCompletePair:true,staticBottom:true,dashboardStaticSave:true,errors};await writeFile(new URL('browser-verification.json',output),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}finally{await browser.close();}
