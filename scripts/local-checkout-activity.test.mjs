/* global window, document */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { mkdtemp, writeFile, readFile, rm, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { localActivityDetails, localActivityReference } from '../src/utils/localCheckoutActivity.js';
const require = createRequire(import.meta.url);
const {project} = require('../functions/localStationActivity.js');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const artifact = '/Users/georgegazelian/Projects/LitaPower integration/output/rental-activity-cleanup-20261019';

test('Activity Monitor renders exact failure, live recovery and physical-release stages on desktop and mobile', {timeout:45000}, async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'local-checkout-activity-'));
    const now = Date.now(), transactionId = 'c2931a8c-647d-498f-8dd1-db580827f060';
    const installation = {stationId: 'US8008', provisionId: 'id-test', id: 'installation'};
    const stages = ['reserved', 'creating', 'payment_requesting', 'failed', 'payment_checking', 'payment_absence_wait', 'payment_not_created', 'ui_reload_requested', 'ui_reloaded'];
    const failure = {stage:'payment_creation',code:'CONNECTION_TOKEN_PROVIDER_ERROR',category:'dns',message:'Reader connection token could not be obtained',
        causes:[{type:'UnknownHostException',code:'UnknownHostException',message:'Unable to resolve host'}]};
    const events = stages.map((state,i) => ({id:`state-${i}`, ...project({eventId:`activity-${i}`,state,sequence:i,transactionId,occurredAt:new Date(now-90000+i*1000).toISOString(),
        board:1,physicalSlot:1,slot:1,chargerId:'45707210',appVersion:'0.9.50-hosted',elapsedMs:1000,...(state==='failed'?{failure}:{})},installation,now)}));
    assert.ok(localActivityDetails(events[3]).some(label=>label.includes('UnknownHostException')));
    assert.equal(localActivityReference(events[3]), '580827F060');
    const fixture = `import React from 'react';import {createRoot} from 'react-dom/client';import ActivityPage from ${JSON.stringify(path.join(root,'src/pages/ActivityPage.jsx'))};import {normalizeKioskData} from ${JSON.stringify(path.join(root,'src/utils/helpers.js'))};
        window.__events=${JSON.stringify(events)};window.__listeners=[];
        window.__emit=(event)=>{window.__events.push(event);window.__setCurrent?.(event);for(const listener of window.__listeners)listener();};
        const kiosk={stationid:'US8008',provisionid:'id-test',active:true,lastUpdated:new Date().toISOString(),timestamp:new Date().toISOString(),mqtt:true,
        hardware:{type:'CK40',checkoutExecution:'local',screen:'1080x1920'},ui:{mode:'UI'},localCheckout:{summary:'UI restored to the start screen',currentValue:'ui_reloaded',enteredAt:new Date().toISOString(),transactionId:${JSON.stringify(transactionId)}}};
        function Harness(){const [current,setCurrent]=React.useState(kiosk);window.__setCurrent=event=>setCurrent({...kiosk,localCheckout:{...event,enteredAt:event.occurredAt}});return <ActivityPage allStationsData={normalizeKioskData([current])} initialStationId='US8008' onLogout={()=>{}} onNavigateToDashboard={()=>{}} onNavigateToAdmin={()=>{}} onStationChange={()=>{}}/>;}createRoot(document.getElementById('root')).render(<Harness/>);`;
    const firestore = `export const collection=(_db,name)=>({name});export const documentId=()=> '__name__';export const where=(field,op,value)=>({field,op,value});export const orderBy=(...args)=>({order:args});export const limit=n=>({limit:n});export const startAfter=x=>({after:x});export const query=(collection,...constraints)=>({...collection,constraints});
        const snapshot=q=>{let events=q.name==='kioskEvents'?window.__events:[];const docs=events.filter(e=>(q.constraints||[]).every(c=>!c.field||c.field==='occurredAt'&&new Date(e.occurredAt)>=c.value||c.op==='=='&&e[c.field]===c.value||c.op==='in'&&c.value.includes(e[c.field]))).slice().sort((a,b)=>new Date(b.occurredAt)-new Date(a.occurredAt)).map(e=>({id:e.id,data:()=>e}));return{docs,size:docs.length};};
        export const getDocs=async q=>snapshot(q);export const onSnapshot=(q,next)=>{const fn=()=>next(snapshot(q));window.__listeners.push(fn);queueMicrotask(fn);return()=>{window.__listeners=window.__listeners.filter(x=>x!==fn);};};`;
    let browser, server;
    try {
        await build({stdin:{contents:fixture,resolveDir:root,loader:'jsx'},bundle:true,format:'esm',outfile:path.join(dir,'app.js'),jsx:'automatic',
            plugins:[{name:'activity-fixture',setup(plugin){
                plugin.onResolve({filter:/firebase-config$/},()=>({path:'config',namespace:'mock'}));
                plugin.onResolve({filter:/^firebase\/firestore$/},()=>({path:'firestore',namespace:'mock'}));
                plugin.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path==='config'?'export const db={};':firestore,loader:'js'}));
            }}]});
        await writeFile(path.join(dir,'index.html'),'<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><p style="padding:12px;background:#fff7dd;font:14px sans-serif">Local test preview — simulated US8008 recovery</p><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
        const assets = path.join(root, 'dist/portal/assets');
        const cssFile = (await readdir(assets)).find(file => file.startsWith('index-') && file.endsWith('.css'));
        const css = await readFile(path.join(assets, cssFile), 'utf8');
        await writeFile(path.join(dir,'style.css'),css);
        server=http.createServer(async(req,res)=>{try{const file=req.url==='/'?'index.html':req.url.slice(1);res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(await readFile(path.join(dir,file)));}catch{res.statusCode=404;res.end();}});
        await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
        browser=await chromium.launch({channel:'chrome',headless:true});await mkdir(artifact,{recursive:true});
        for(const [name,viewport] of [['desktop',{width:1440,height:1000}],['mobile',{width:412,height:915}]]) {
            const page=await browser.newPage({viewport});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
            await page.goto(`http://127.0.0.1:${server.address().port}/`);await page.getByText('Current checkout state',{exact:true}).waitFor();
            await page.getByText('Recovered',{exact:true}).waitFor();
            await page.locator('details > summary').first().click();
            await page.getByText(/UnknownHostException/).first().waitFor();
            assert.ok((await page.locator('body').innerText()).includes('CONNECTION_TOKEN_PROVIDER_ERROR'));
            assert.ok((await page.locator('body').innerText()).includes('Confirmed: payment was never created'));
            const successId = '798ea2ba-ef05-4ab6-83bc-a17b2c3d4e5f';
            const next = ['reserved','creating','payment_created','awaiting_payment','processing','approved','dispense_requested','dispense_acknowledged','dispense_succeeded','succeeded'].map((state,i)=>({id:`live-${i}`,...project({eventId:`activity-live-${i}`,state,sequence:20+i,transactionId:successId,occurredAt:new Date(Date.now()+i).toISOString(),hardwareCode:1},installation,Date.now()+1000)}));
            await page.evaluate(events=>events.forEach(event=>window.__emit(event)),next);
            await page.locator('[data-rental-entry]').getByText('Rented — awaiting return',{exact:true}).waitFor();
            await page.locator('details').filter({has:page.getByText('Reference 7B2C3D4E5F',{exact:true})}).first().locator(':scope > summary').click();
            await page.getByText('Dispenser result received; checking physical removal',{exact:true}).waitFor();
            await page.getByText('Payment approved',{exact:true}).waitFor();
            await page.locator('[data-rental-entry]').getByText('Rented — awaiting return',{exact:true}).waitFor();
            assert.equal(errors.length,0,errors.join('\n'));
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
            await page.screenshot({path:path.join(artifact,`activity-${name}.png`),fullPage:true});await page.close();
        }
    } finally {await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});}
});
