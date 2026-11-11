const test = require('node:test');
const assert = require('node:assert/strict');
const {createCustomerHelpHandler, resolveStationDefaultLanguage} = require('./customerHelp');

async function request(rows, {station='US8011',method='GET'}={}) {
  let fields;
  const db={collection(name){assert.equal(name,'kiosks');return this;},where(field,operator,value){assert.deepEqual([field,operator,value],['stationid','==',station.toUpperCase()]);return this;},select(...selected){fields=selected;return this;},limit(count){assert.equal(count,2);return this;},async get(){return {empty:rows.length===0,docs:rows.map(row=>({data:()=>row}))};}};
  const result={headers:{},set(key,value){this.headers[key]=value;return this;},status(code){this.code=code;return this;},json(body){this.body=body;return this;},end(){return this;}};
  await createCustomerHelpHandler({db})({method,query:{station}},result);
  return {...result,fields};
}
test('public station context uses the saved owner and excludes internal data',async()=>{
  const result=await request([{stationBrand:'eventcharging',privateClient:'private',payment:{secret:'private'}}]);
  assert.equal(result.code,200);assert.deepEqual(result.body,{stationId:'US8011',brand:'eventcharging',defaultLanguage:'en'});assert.deepEqual(result.fields,['stationid','stationBrand','ui.defaultlanguage','ui.profileSections.chargerentApp','info.client','info.clientId','clientAssignment.assignedAt']);
});
test('legacy stations use the same Chargerent default as the dashboard',async()=>{assert.deepEqual((await request([{}])).body,{stationId:'US8011',brand:'chargerent',defaultLanguage:'en'});});
test('station default language accepts the saved full names and language codes',async()=>{
  for(const [saved,expected] of [['FRENCH','fr'],['FR','fr'],['SPANISH','es'],['es','es'],['ENGLISH','en'],[undefined,'en'],['unsupported','en']]) {
    assert.equal((await request([{ui:{defaultlanguage:saved}}])).body.defaultLanguage,expected);
  }
});
test('published station language wins and a mismatched release is rejected',async()=>{
  const kiosk={info:{client:'CLIENT A'},ui:{defaultlanguage:'ENGLISH',profileSections:{chargerentApp:{releaseId:'release-1',profileId:'profile-1',profileVersion:2}}}};
  let release={clientId:'CLIENT A',profileId:'profile-1',profileVersion:2,value:{stripeUi:{defaultLanguage:'fr',enabledLanguages:['en','fr']}}};
  const db={collection(name){assert.equal(name,'uiProfileAppReleases');return this;},doc(id){assert.equal(id,'release-1');return this;},async get(){return {exists:true,data:()=>release};}};
  assert.equal(await resolveStationDefaultLanguage(db,kiosk),'fr');
  release={...release,clientId:'OTHER CLIENT'};
  assert.equal(await resolveStationDefaultLanguage(db,kiosk),'en');
});
test('legacy publication uses only the published value and transfers require republishing',async()=>{
  const kiosk={info:{client:'CLIENT A'}};
  const db={collection(){return this;},where(){return this;},limit(){return this;},async get(){return {docs:[{data:()=>({applicationProfiles:{chargerentMedia:{stripeUi:{defaultLanguage:'es'}}},publishedSections:{chargerentApp:{value:{stripeUi:{defaultLanguage:'fr',enabledLanguages:['fr']}}}}})}]};}};
  assert.equal(await resolveStationDefaultLanguage(db,kiosk),'fr');
  assert.equal(await resolveStationDefaultLanguage(db,{...kiosk,clientAssignment:{assignedAt:'2026-10-31T00:00:00Z'}}),'en');
});
test('unknown, duplicate and unsupported owners do not guess a brand',async()=>{
  assert.equal((await request([])).code,404);assert.equal((await request([{},{}])).code,503);assert.equal((await request([{stationBrand:'unrecognized'}])).code,503);
});
test('invalid requests never query kiosk records',async()=>{
  assert.equal((await request([],{station:'bad/id'})).code,400);assert.equal((await request([],{method:'POST'})).code,405);assert.equal((await request([],{method:'OPTIONS'})).code,204);
});
