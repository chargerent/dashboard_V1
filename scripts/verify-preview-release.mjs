import http from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {createDefaultKioskUiProfile} from '../src/utils/kioskUiProfiles.js';
const output=path.resolve(process.argv[2]),release=path.join(output,'portal-release'),snapshot=path.join(output,'live-portal');
const manifest=JSON.parse(await readFile(path.join(release,'portal-manifest.json'),'utf8'));
const fixture=JSON.parse(await readFile(path.join(output,'fr8015-exact-fixture.json'),'utf8'));
const oldVendor=Object.keys(manifest.mapping).find(x=>x.startsWith('react-vendor-')),vendor=manifest.mapping[oldVendor];
const app=manifest.mapping[Object.keys(manifest.mapping).find(x=>x.startsWith('App-'))];
const profile={...createDefaultKioskUiProfile('SBM'),version:9,applicationProfiles:{chargerentMedia:fixture.profile}};
const base=JSON.parse(await readFile(path.join(snapshot,'manifest.json'),'utf8'));
const css=Object.keys(base.files).filter(x=>x.endsWith('.css'));
const html=`<!doctype html><html><head>${css.map(x=>`<link rel="stylesheet" href="/portal/${x}">`).join('')}</head><body><div id="root"></div><script type="module">
import {r as React,a as ReactDOM} from '/portal/assets/${vendor}';
import Page from '/portal/assets/${manifest.page}';
const fixture=${JSON.stringify(fixture)},profile=${JSON.stringify(profile)};
window.qaWrites=[];
const station={stationid:'FR8015',info:{client:'SBM',location:'FR8015 exact profile fixture'},hardware:{type:'CK24',screen:'23.8in',gateway:'STRIPE',gatewayoptions:'FULLPRICE'},stationBrand:'chargerent',pricing:fixture.pricing,ui:{mode:'UI'},profileCapabilities:{chargerentApp:true}};
const request=async(name,data)=>{if(name==='uiProfile_list')return {profiles:[profile],capabilities:{scopedProfiles:1,chargerentAppProfiles:1,chargerentAppKioskPublishing:1,receiptPages:1,integratedKioskStationIds:['FR8015']}};throw Error('Read-only fixture rejected '+name)};
const devices=async()=>({devices:[{stationId:'FR8015',deviceKind:'integrated_kiosk',enrollmentState:'active',inventory:{agentVersionCode:154,media:{screenTemplate:fixture.screen}}}]});
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Page,{profileApi:request,campaignDevices:devices,currentUser:{isAdmin:true},allStationsData:[station],initialClientId:'SBM',initialSection:'chargerentApp',initialStationId:'FR8015',onCommand:()=>{throw Error('Read-only fixture')},t:x=>x}));
</script></body></html>`;
const server=http.createServer(async(req,res)=>{try{
 const name=decodeURIComponent(new URL(req.url,'http://local').pathname);
 if(name==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
 if(name==='/portal/assets/'+app){res.setHeader('Content-Type','text/javascript');res.end('window.__FIREBASE__={app:{options:{projectId:"local-parity"}},auth:{authStateReady:async()=>{},currentUser:{getIdToken:async()=>"local-readonly-fixture"}},FUNCTIONS_REGION:"us-central1"};');return;}
 assert(name.startsWith('/portal/assets/')&&!name.includes('..'));
 const rel=name.slice('/portal/'.length);let bytes;try{bytes=await readFile(path.join(release,'portal',rel));}catch{bytes=await readFile(path.join(snapshot,rel));}
 res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.svg')?'image/svg+xml':name.endsWith('.ttf')?'font/ttf':'application/octet-stream');res.end(bytes);
}catch(error){res.statusCode=404;res.end(String(error));}});
await new Promise(resolve=>server.listen(4178,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,channel:'chrome'}),page=await browser.newPage({viewport:{width:1800,height:1300},reducedMotion:'reduce'}),errors=[];
page.on('pageerror',error=>errors.push(error.message));
await page.route('https://chargerentstations.com/**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({manifest:{orientation:'portrait',kioskModel:'CK24',stationBrand:'chargerent',checkout:fixture.profile.checkout,assets:[],zones:[]}})}));
try{
 await page.goto('http://127.0.0.1:4178/');
 await page.getByLabel('Preview kiosk',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Preview kiosk',{exact:true}).inputValue(),'FR8015');
 await page.getByTestId('preview-screen-source').filter({hasText:'Screen size reported by FR8015'}).waitFor();
 assert.match(await page.getByTestId('preview-screen-template').textContent(),/CK24/);
 await page.getByText('This station uses an older or different card renderer.',{exact:false}).waitFor();
 const sizes=[];
 for(const [label,stage] of [['Rent / Return','ready'],['How it works','information'],['Rental review','review'],['Rental complete','succeeded'],['Out of order','out_of_order']]){
  await page.getByRole('navigation',{name:'Stripe text sections'}).getByRole('button',{name:label,exact:true}).click();
  const card=page.locator('[data-testid="stripe-device-preview"] [data-checkout-phase="'+stage+'"]');await card.waitFor();await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(350);
  const data=await card.evaluate(el=>({stage:el.dataset.checkoutPhase,template:el.dataset.screenTemplate,height:parseFloat(getComputedStyle(el).height),viewport:el.closest('[data-kiosk-viewport]').style.height}));
  assert.equal(data.template,'ck24-v1');assert.equal(data.viewport,'1920px');assert.equal(data.height,stage==='review'?768:stage==='succeeded'?384:stage==='ready'||stage==='out_of_order'?384:346);
  sizes.push(data);
 }
 await page.screenshot({path:path.join(output,'compiled-dashboard-editor.png'),fullPage:true});
 assert.deepEqual(errors,[]);
 await writeFile(path.join(output,'compiled-dashboard-check.json'),JSON.stringify({passed:true,stationId:'FR8015',appVersionWarning:154,screen:'1080x1920',profile:'sbm-8',browserSourceFingerprint:manifest.browserSourceFingerprint,sizes,errors},null,2));
 console.log(JSON.stringify({passed:true,sizes,errors}));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
