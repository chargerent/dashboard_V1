const {test} = require('node:test');
const assert = require('node:assert/strict');
const {checkSource, ackSource} = require('./v1-kiosk-bootstrap.cjs');
const {profileSnapshot} = require('../functions/v1Provisioning');
const profile = {id:'test',version:4,clientId:'TEST',languages:{schemaVersion:2,defaultLocale:'fr',locales:{fr:{meta:{code:'fr'},screens:{start:{title:'Commencer'}}},en:{meta:{code:'en'},screens:{start:{title:'Start'}}}}}};
function runtime() {
 const kiosk={stationid:'FR1011',provisionid:'id-test',info:{client:'TEST'},hardware:{type:'CK30'},ui:{mode:'UI'}};
 kiosk.ui=profileSnapshot(profile,kiosk,'current-attempt');
 const values=new Map([['kiosk',kiosk]]), global={get:k=>values.get(k),set:(k,v)=>values.set(k,v)}, node={status:()=>{}};
 return {values,kiosk,run:(source,msg)=>new Function('global','node','msg',source)(global,node,msg)};
}
test('startup restores missing language cache and initializes the client default locale',()=>{
 const r=runtime(), result=r.run(checkSource,{v1Startup:true});
 assert.equal(r.values.get('language'),'fr');assert.deepEqual(r.values.get('languages'),r.kiosk.ui.languages);
 assert.equal(result[0].v1BootstrapAttempt,'current-attempt');assert.equal(result[0].pricingTarget,'start');
 assert.equal(r.values.get('v1BootstrapCompleted'),null);
});
test('invalid saved languages request the pinned backend snapshot without claiming Ready',()=>{
 const r=runtime();delete r.kiosk.ui.languages.locales.fr;
 const result=r.run(checkSource,{v1Startup:true});assert.equal(result[0],null);assert.equal(result[1].topic,'req/FR1011/v1-bootstrap');assert.equal(r.values.get('languages'),undefined);
});
test('acknowledgement follows successful language and pricing rendering and rejects stale attempts',()=>{
 const r=runtime();r.run(checkSource,{v1Startup:true});r.values.set('selectedlanguage',r.kiosk.ui.languages.locales.fr);
 const msg={v1BootstrapAttempt:'current-attempt',uiLanguageValid:true,pricingValid:true,view:{screen:'start'}};
 assert.equal(r.run(ackSource,{...msg,v1BootstrapAttempt:'old-attempt'}),null);
 assert.equal(r.run(ackSource,{...msg,pricingValid:false}).payload.status,'error');
 const ack=r.run(ackSource,msg);assert.equal(ack.payload.status,'ready');assert.equal(ack.payload.languagesLoaded,true);assert.equal(ack.payload.screenInitialized,true);
 assert.equal(r.run(checkSource,{}),null);
 // A lost cache after success still triggers recovery.
 r.values.delete('languages');assert(r.run(checkSource,{})[0]);
});
