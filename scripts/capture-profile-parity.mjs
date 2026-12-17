import {chromium} from '@playwright/test';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {previewFingerprint} from './profile-parity-fingerprint.mjs';
const output=process.argv[2];
if(!output)throw new Error('Provide the local parity evidence directory.');
const file='exact-fixture.json';
let fixture;
try { fixture=JSON.parse(await readFile(path.join(output,file),'utf8')); }
catch(error){if(error.code!=='ENOENT')throw error;}
const native=JSON.parse(await readFile(path.join(output,'native.json'),'utf8'));
await mkdir(path.join(output,'browser'),{recursive:true});
const browser=await chromium.launch({headless:true,channel:"chrome"});
try{
  const page=await browser.newPage({viewport:{width:fixture?.screen.width ?? 1080,height:fixture?.screen.height ?? 1920},deviceScaleFactor:1,reducedMotion:'reduce'});
  if (fixture) await page.addInitScript(value=>{window.exactProfileParityFixture=value;},fixture);
  await page.route('**/*',route=>new URL(route.request().url()).origin==='http://127.0.0.1:4177'?route.continue():route.abort());
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const screens=[];
  for(const sample of native.screens){
    await page.goto(`http://127.0.0.1:4177/portal/tests/fixtures/fr8015-profile-parity.html?stage=${sample.requestedStage}&language=${sample.language}`);
    const card=page.getByRole('region',{name:'Floating payment card'});
    await card.waitFor();await page.evaluate(()=>document.fonts.ready);
    await page.waitForFunction(()=>!document.querySelector('.ms-checkout-help-pending'));
    await page.waitForTimeout(120);
    if(!process.argv.includes('--metrics-only'))await page.screenshot({path:path.join(output,'browser',`${sample.id}.png`)});
    const metrics=await card.evaluate(node=>{
      const box=node.getBoundingClientRect();
      const lineText=el=>{
        const lines=new Map(),walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
        while(walker.nextNode()){
          const text=walker.currentNode;
          for(let i=0;i<text.length;i++){
            const range=document.createRange();range.setStart(text,i);range.setEnd(text,i+1);
            const rect=[...range.getClientRects()].find(r=>r.width>0&&r.height>0);
            if(!rect)continue;
            const key=Math.round(rect.top*2)/2;
            lines.set(key,(lines.get(key)||'')+text.textContent[i]);
          }
        }
        return [...lines.entries()].sort((a,b)=>a[0]-b[0]).map(([,text])=>text);
      };
      return {renderingContract:node.dataset.renderingContract,stage:node.dataset.checkoutPhase,x:box.x,y:box.y,width:box.width,height:box.height,
        fields:[...node.querySelectorAll('[data-card-field]')].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden').map(el=>{
          const r=el.getBoundingClientRect(),s=getComputedStyle(el);
          return {key:el.dataset.cardField,lineText:lineText(el),text:el.textContent,x:r.x-box.x,y:r.y-box.y,width:r.width,height:r.height,fontSize:parseFloat(s.fontSize),bold:Number(s.fontWeight)>=600,italic:s.fontStyle==='italic'};
        })};
    });
    screens.push({id:sample.id,language:sample.language,requestedStage:sample.requestedStage,...metrics});
  }
  await writeFile(path.join(output,'browser.json'),JSON.stringify({fixtureRelease:fixture?.releaseId ?? native.fixtureRelease,stationId:fixture?.stationId ?? native.stationId,sourceFingerprint:await previewFingerprint(fileURLToPath(new URL('../',import.meta.url))),renderingContract:screens[0].renderingContract,screens,errors},null,2));
  console.log(JSON.stringify({screens:screens.length,errors}));
}finally{await browser.close();}
