import http from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {createDefaultKioskUiProfile} from '../src/utils/kioskUiProfiles.js';
const output=path.resolve(process.argv[2]),release=path.join(output,'portal-release'),snapshot=path.join(output,'live-portal');
const manifest=JSON.parse(await readFile(path.join(release,'portal-manifest.json'),'utf8'));
const samples=await Promise.all([['FR8015','SBM'],['US8010','IAAPA'],['US8007','WYNN'],['US6000','LITA']].map(async ([stationId,clientId])=>{
 const folder=path.join(output,stationId);
 return {
  fixture:JSON.parse(await readFile(path.join(folder,'exact-fixture.json'),'utf8')),
  native:JSON.parse(await readFile(path.join(folder,'native.json'),'utf8')),
  clientId,
 };
}));
const oldVendor=Object.keys(manifest.mapping).find(x=>x.startsWith('react-vendor-')),vendor=manifest.mapping[oldVendor];
const app=manifest.mapping[Object.keys(manifest.mapping).find(x=>x.startsWith('App-'))];

const base=JSON.parse(await readFile(path.join(snapshot,'manifest.json'),'utf8'));
const css=Object.keys(base.files).filter(x=>x.endsWith('.css'));
const html=({fixture,clientId})=>{
const profile={...createDefaultKioskUiProfile(clientId),version:fixture.profileVersion || 1,
  applicationProfiles:clientId==='WYNN'?{}:{chargerentMedia:fixture.profile}};
return `<!doctype html><html><head>${css.map(x=>`<link rel="stylesheet" href="/portal/${x}">`).join('')}</head><body><div id="root"></div><script type="module">
import {r as React,a as ReactDOM} from '/portal/assets/${vendor}';
import Page from '/portal/assets/${manifest.page}';
const fixture=${JSON.stringify(fixture)},profile=${JSON.stringify(profile)};
window.qaWrites=[];
const station={stationid:fixture.stationId,info:{client:profile.clientId,location:'Exact profile fixture'},hardware:{type:fixture.screen.kioskModel,screen:'display',gateway:fixture.offer.gateway,gatewayoptions:fixture.offer.gatewayOption},stationBrand:fixture.stationBrand,pricing:fixture.pricing,ui:{mode:'UI'},profileCapabilities:{chargerentApp:true}};
const request=async(name,data)=>{if(name==='uiProfile_list')return {profiles:[profile],capabilities:{scopedProfiles:1,chargerentAppProfiles:1,chargerentAppKioskPublishing:1,receiptPages:1,integratedKioskStationIds:[fixture.stationId]}};throw Error('Read-only fixture rejected '+name)};
const devices=async()=>({devices:[{stationId:fixture.stationId,deviceKind:'integrated_kiosk',enrollmentState:'active',inventory:{agentVersionCode:fixture.appVersionCode,media:{screenTemplate:fixture.screen}}}]});
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Page,{profileApi:request,campaignDevices:devices,currentUser:{isAdmin:true},allStationsData:[station],initialClientId:profile.clientId,initialSection:'chargerentApp',initialStationId:fixture.stationId,onCommand:()=>{throw Error('Read-only fixture')},t:x=>x}));
</script></body></html>`;
};
const server=http.createServer(async(req,res)=>{try{
 const {pathname,searchParams}=new URL(req.url,'http://local');
 const name=decodeURIComponent(pathname);
 if(name==='/'){
  const sample=samples.find(({fixture})=>fixture.stationId===searchParams.get('station'));
  assert(sample,'Unknown local station sample.');
  res.setHeader('Content-Type','text/html');
  res.end(html(sample));return;
 }
 if(name==='/portal/assets/'+app){res.setHeader('Content-Type','text/javascript');res.end('window.__FIREBASE__={app:{options:{projectId:"local-parity"}},auth:{authStateReady:async()=>{},currentUser:{getIdToken:async()=>"local-readonly-fixture"}},FUNCTIONS_REGION:"us-central1"};');return;}
 assert(name.startsWith('/portal/assets/')&&!name.includes('..'));
 const rel=name.slice('/portal/'.length);let bytes;try{bytes=await readFile(path.join(release,'portal',rel));}catch{bytes=await readFile(path.join(snapshot,rel));}
 res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.svg')?'image/svg+xml':name.endsWith('.ttf')?'font/ttf':'application/octet-stream');res.end(bytes);
}catch(error){res.statusCode=404;res.end(String(error));}});
await new Promise(resolve=>server.listen(4178,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,channel:'chrome'}),page=await browser.newPage({viewport:{width:1800,height:1300},reducedMotion:'reduce'}),errors=[];
page.on('pageerror',error=>errors.push(error.message));
let activeFixture;
await page.route('https://chargerentstations.com/**',route=>{
 const fixture=activeFixture;
 return route.fulfill({contentType:'application/json',body:JSON.stringify({manifest:{
  orientation:fixture.screen.width>fixture.screen.height?'landscape':'portrait',
  kioskModel:fixture.screen.kioskModel,stationBrand:fixture.stationBrand,
  checkout:fixture.profile.checkout,stripeUi:fixture.profile.stripeUi,stationId:fixture.stationId,assets:[],zones:[],
 }})});
});
try{
 const checks=[];
 for(const {fixture,native} of samples){
  activeFixture=fixture;
  await page.goto('http://127.0.0.1:4178/?station='+fixture.stationId);
  const picker=page.getByLabel('Preview kiosk',{exact:true});
  await picker.waitFor();
  assert.equal(await picker.inputValue(),fixture.stationId);
  await page.getByTestId('preview-screen-source').filter({hasText:'Screen size reported by '+fixture.stationId}).waitFor();
  await page.getByText('This station uses an older or different card renderer.',{exact:false}).waitFor();
  if(fixture.stationId==='US8007')await page.getByText('Showing this kiosk’s published campaign settings.',{exact:false}).waitFor();
  const direct=fixture.offer.touch===false && fixture.offer.paymentRequired!==false;
  const nav=page.getByRole('navigation',{name:'Stripe text sections'});
  if(direct){
   for(const label of ['How it works','Terms','Map'])assert.equal(await nav.getByRole('button',{name:label,exact:true}).count(),0);
  }
  const targets=[['Rent / Return',direct?'waiting_for_card':'ready'],['Rental complete','succeeded'],['Return complete','returned']];
  if(!direct)targets.push(['How it works','information'],['Rental review','review']);
  const sizes=[];
  for(const [label,scenario] of targets){
   const target=native.screens.find(card=>card.id==='en-'+scenario);
   assert(target,label);
   await nav.getByRole('button',{name:label,exact:true}).click();
   const card=page.locator('[data-testid="stripe-device-preview"] [data-checkout-phase="'+target.stage+'"]');
   await card.waitFor();
   await page.evaluate(()=>document.fonts.ready);
   const data=await card.evaluate(el=>({
    stage:el.dataset.checkoutPhase,template:el.dataset.screenTemplate,
    height:parseFloat(getComputedStyle(el).height),
    width:parseFloat(getComputedStyle(el).width),
    viewport:el.closest('[data-kiosk-viewport]').style.height,
   }));
   assert.equal(data.template,fixture.screen.templateId);
   assert.equal(data.viewport,fixture.screen.height+'px');
   assert(Math.abs(data.height-target.height)<=1,label+' height');
   assert(Math.abs(data.width-target.width)<=1,label+' width');
   sizes.push(data);
  }
  await page.screenshot({path:path.join(output,fixture.stationId,'compiled-dashboard-editor.png'),fullPage:true});
  checks.push({stationId:fixture.stationId,releaseId:fixture.releaseId,sizes,unavailableReaderControlsHidden:direct});
 }
 assert.deepEqual(errors,[]);
 await writeFile(path.join(output,'compiled-dashboard-check.json'),JSON.stringify({
  passed:true,browserSourceFingerprint:manifest.browserSourceFingerprint,checks,errors,
 },null,2));
 console.log(JSON.stringify({passed:true,stations:checks.map(check=>check.stationId),cards:checks.reduce((total,check)=>total+check.sizes.length,0),errors}));
}finally{
 await page.close();
 await browser.close();
 await new Promise(resolve=>server.close(resolve));
}
