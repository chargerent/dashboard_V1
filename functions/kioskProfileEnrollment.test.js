'use strict';

const assert = require('node:assert/strict');
const {createHmac} = require('node:crypto');
const {test} = require('node:test');
const {FakeDb} = require('./testsupport/ctf7FakeDb');
const {database} = require('./testHelpers/kioskSetupDatabase');
const {createProfileEnrollment} = require('./kioskProfileEnrollment');

const campaignId = '7b6d364e-d677-4367-8bc0-239ccb7bb736';
const pricing = {profile:'OCHARGELLC',text:'PURCHASE - MIXED DAY',kioskmode:'PURCHASE',currency:'CAN',symbol:'$',
  authamount:3,buyprice:26,dailyprice:8,initialperiod:2,overdue:1,taxrate:13,
  rate:[{time:120,price:3},{time:1440,price:8}]};

async function fixture(storage) {
  const {createDefaultKioskUiProfile} = await import('../src/utils/kioskUiProfiles.js');
  const db = storage?.db || new FakeDb();
  const rows = storage?.docs || db.rows;
  const profile = createDefaultKioskUiProfile('SDI');
  profile.enrollmentStationDefaults = {market:'CA',account:'SDI',group:'YYZ',rep:'SDI',authamount:35,dailyprice:35,
    address:'100 Virtual Terminal Way',address2:'Unit 2',city:'Mississauga',state:'ON',zip:'L5P 1A2'};
  rows.set('uiProfiles/'+profile.id,profile);
  const service = createProfileEnrollment({db,privateKeyPem:'test-signing-key',verifyCampaign:async id=>({
    id,clientId:'SDI',name:'YYZ',revision:84,publishedAt:'2026-12-17T18:42:15.763Z',
  })});
  return {db,rows,profile,service,manage:(action,data)=>service.manage({action,profileId:profile.id,...data},{isAdmin:true,uid:'admin'})};
}

test('code generation uses the saved client rate tiers and ignores duplicate enrollment prices and hardware',async()=>{
  const {db,profile,manage}=await fixture();
  db.rows.set('clientStationSettings/SDI',{sections:{hardware:{vendor:'besiter',serialPort:'/dev/custom'},
    pricing:{pricing:{...pricing,checkoutMethods:['card'],cardTerminal:'stripe_m2'}}}});
  const listed=await manage('list');
  assert.deepEqual(listed.pricing,pricing);
  assert.equal(listed.defaults.vendor,'besiter');
  assert.equal(listed.pricingIssue,null);
  const saved=await manage('saveDefaults',{defaults:{...profile.enrollmentStationDefaults,vendor:'lita',authamount:500,pricingProfile:'OTHER'}});
  assert.deepEqual(saved.pricing,pricing);
  assert.equal(saved.defaults.authamount,undefined);
  const {record}=await manage('create',{name:'YYZ virtual kiosk',campaignId,settings:{model:'CTS6'}});
  const plan=db.rows.get('kioskProfileEnrollmentCodes/'+record.id);
  assert.deepEqual(plan.pricing,{...pricing,checkoutMethods:['qr'],qrCheckout:true,cardCheckout:false,webapp:true,mobileapp:true});
  assert.equal(plan.hardware,undefined);
  assert.deepEqual(plan.hardwareDefaults,{vendor:'lita',checkoutExecution:'local'});
});

test('a vendor default rejects incompatible new models and preserves an existing kiosk’s layout',async()=>{
  const {db,manage,service}=await fixture();
  db.rows.set('clientStationSettings/SDI',{sections:{hardware:{vendor:'lita'},pricing:{pricing}}});
  const {record}=await manage('create',{name:'YYZ',campaignId,settings:{model:'CTS6'}});
  const sessionId='94fc4f5c-6eaf-48ae-86a1-2921813e4856';
  const identity={deviceId:'device-1',publicKey:'test-key'};
  db.rows.set('kioskProfileEnrollmentSessions/'+sessionId,{id:record.id,deviceId:identity.deviceId,expiresAt:Date.now()+60000});
  await assert.rejects(service.kiosk({action:'profileSelect',sessionId,kind:'new',model:'CK48'},identity),/already specifies the kiosk type/);
  const station={stationid:'CA8999',info:{client:'SDI',location:'YYZ'},hardware:{type:'CK40',vendor:'besiter',
    billingOwner:'local_station_v1',checkoutExecution:'local',boardCount:10,slotsPerBoard:4},
    modules:[{id:'virtual-existing',slots:Array.from({length:40},(_,i)=>({position:i+1}))}]};
  db.rows.set('kiosks/virtual',station);
  const selected=await service.kiosk({action:'profileSelect',sessionId,kind:'existing',stationId:'CA8999'},identity);
  assert.equal(selected.model,'CK40');
  assert.equal(selected.vendor,'besiter');
  assert.equal(selected.boardCount,10);
  assert.deepEqual(db.rows.get('kiosks/virtual'),station);
});

test('code generation requires saved client pricing in the enrollment country’s currency',async()=>{
  const {db,manage}=await fixture();
  const create={name:'YYZ virtual kiosk',campaignId,settings:{model:'CK48'}};
  assert.match((await manage('list')).pricingIssue,/default pricing/);
  await assert.rejects(manage('create',create),/default pricing/);
  db.rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing:{...pricing,currency:'US'}}}});
  assert.match((await manage('list')).pricingIssue,/currency must match/);
  await assert.rejects(manage('create',create),/currency must match/);
});

test('a Remote default is saved, while existing kiosks keep their own controller',async()=>{
  const {db,profile,manage,service}=await fixture();
  db.rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing}}});
  const defaults={...profile.enrollmentStationDefaults,checkoutExecution:'backend'};
  await assert.rejects(manage('saveDefaults',{defaults:{...defaults,vendor:'lita'}}),/Lita requires/);
  const saved=await manage('saveDefaults',{defaults});
  assert.equal(saved.defaults.checkoutExecution,'backend');
  assert.equal((await manage('list')).defaults.checkoutExecution,'backend');
  await assert.rejects(manage('create',{name:'YYZ Remote',campaignId,settings:{model:'CTS6'}}),/vendor and controller/);
  const {record}=await manage('create',{name:'YYZ Remote',campaignId,settings:{model:'CK48'}});
  assert.equal(record.connectionMode,'remote');
  const sessionId='94fc4f5c-6eaf-48ae-86a1-2921813e4856';
  const identity={deviceId:'device-1',publicKey:'test-key'};
  db.rows.set('kioskProfileEnrollmentSessions/'+sessionId,{id:record.id,deviceId:identity.deviceId,expiresAt:Date.now()+60000});
  await assert.rejects(service.kiosk({action:'profileSelect',sessionId,kind:'new'},identity),/module ID/);
  await assert.rejects(service.kiosk({action:'profileSelect',sessionId,kind:'new',model:'CTS6',moduleId:'virtual-module'},identity),/already specifies the kiosk type/);
  const station={stationid:'CA8999',info:{client:'SDI',location:'YYZ'},hardware:{type:'CK40',vendor:'besiter',
    billingOwner:'local_station_v1',checkoutExecution:'local',boardCount:10,slotsPerBoard:4},
    modules:[{id:'virtual-existing',slots:Array.from({length:40},(_,i)=>({position:i+1}))}]};
  db.rows.set('kiosks/virtual',station);
  const selected=await service.kiosk({action:'profileSelect',sessionId,kind:'existing',stationId:'CA8999'},identity);
  assert.equal(selected.connectionMode,'direct');
  assert.deepEqual(db.rows.get('kiosks/virtual'),station);
});

test('each saved code keeps its own kiosk type, new kiosk location and station settings',async()=>{
  const {db,profile,manage,service}=await fixture();
  db.rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing}}});
  const first=await manage('create',{name:'YYZ departures',campaignId,settings:{model:'CK48',vendor:'besiter',group:'Departures',location:'Terminal 1'}});
  const second=await manage('create',{name:'YYZ arrivals',campaignId,settings:{model:'CTS6',vendor:'lita',group:'Arrivals',location:'Terminal 3'}});
  assert.notEqual(first.code,second.code);
  assert.deepEqual(db.rows.get('uiProfiles/'+profile.id).enrollmentStationDefaults,profile.enrollmentStationDefaults);
  const listed=await manage('list');
  assert.equal(listed.defaults.group,'YYZ');
  assert.deepEqual(listed.codes.map(code=>[code.name,code.model,code.settings.group,code.settings.location]),[
    ['YYZ departures','CK48','Departures','Terminal 1'],['YYZ arrivals','CTS6','Arrivals','Terminal 3'],
  ]);
  assert.deepEqual(listed.codes.map(record=>record.code),[first.code,second.code]);
  await assert.rejects(service.manage({action:'list',profileId:profile.id},{isAdmin:false,uid:'viewer'}),/administrator/);
  assert.equal((await manage('reveal',{id:first.record.id})).code,first.code);
  assert.equal((await manage('reveal',{id:second.record.id})).code,second.code);
});

test('editing a code retains its number, pins, and client defaults and rejects a stale editor',async()=>{
  const {db,profile,manage}=await fixture();
  db.rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing}}});
  const first=await manage('create',{name:'YYZ',campaignId,settings:{model:'CK48',location:'Terminal 1'}});
  const oldSettings=first.record.settings;
  db.rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing:{...pricing,taxrate:5}}}});
  const update={id:first.record.id,expectedRevision:first.record.settingsRevision,name:'YYZ arrivals',campaignId,campaignRevision:84,
    settings:{...oldSettings,market:'CA',model:'CK40',checkoutExecution:'backend',location:'Terminal 3',group:'Arrivals'}};
  const {record}=await manage('update',update);
  assert.equal(record.code,first.code);
  assert.equal(record.connectionMode,'remote');
  assert.equal(record.model,'CK40');
  assert.equal(record.settings.location,'Terminal 3');
  assert.equal(record.settings.group,'Arrivals');
  assert.equal(record.profileVersion,first.record.profileVersion);
  assert.deepEqual(record.campaign,first.record.campaign);
  assert.deepEqual(record.pricing,pricing);
  assert.deepEqual(db.rows.get('uiProfiles/'+profile.id).enrollmentStationDefaults,profile.enrollmentStationDefaults);
  await assert.rejects(manage('update',update),/code changed/);
  const refreshed=await manage('update',{...update,expectedRevision:record.settingsRevision,useClientPricing:true});
  assert.equal(refreshed.record.code,first.code);
  assert.equal(refreshed.record.pricing.taxrate,5);
});

test('an edit changes future enrollments while a checked code keeps its original station settings',async()=>{
  const {rows,manage,service}=await fixture(database());
  rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing}}});
  const initial=await manage('create',{name:'YYZ',campaignId,settings:{model:'CK48',location:'Terminal 1'}});
  const firstDevice={deviceId:'first-device',publicKey:'first-key'};
  const nextDevice={deviceId:'next-device',publicKey:'next-key'};
  const check={action:'profileCheckCode',code:initial.code};
  const first=await service.kiosk(check,firstDevice,{ip:'virtual-test'});
  await manage('update',{id:initial.record.id,expectedRevision:initial.record.settingsRevision,name:'YYZ arrivals',campaignId,campaignRevision:84,
    settings:{...initial.record.settings,market:'CA',model:'CK40',location:'Terminal 3'}});
  const next=await service.kiosk(check,nextDevice,{ip:'virtual-test'});
  const select=async (session,identity)=>service.kiosk({action:'profileSelect',sessionId:session.sessionId,kind:'new'},identity);
  const originalStation=await select(first,firstDevice);
  assert.equal(originalStation.model,'CK48');
  assert.equal(originalStation.location,'Terminal 1');
  const updatedStation=await select(next,nextDevice);
  assert.equal(updatedStation.model,'CK40');
  assert.equal(updatedStation.location,'Terminal 3');
  await manage('setActive',{id:initial.record.id,active:false});
  await assert.rejects(select(first,firstDevice),/disabled/);
});

test('a six-digit profile provisions the saved full address, hardware and recalculated pricing',async()=>{
  const {rows,manage,service}=await fixture(database());
  rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing}}});
  const full={market:'CA',account:'SDI',group:'YYZ',rep:'SDI',model:'CK48',location:'Virtual arrivals',
    address:'100 Virtual Terminal Way',address2:'Unit 2',city:'Mississauga',state:'ON',zip:'L5P 1A2',
    lat:43.677812377,lon:-79.631632641,
    hardware:{boardCount:10,slotsPerBoard:4,serialPort:'/dev/ttyS7',screen:'24',power:85,quarantineTime:30,quarantineUnit:'min'}};
  await assert.rejects(manage('create',{name:'Incomplete',campaignId,settings:{...full,zip:''}}),/full address/);
  const {code,record}=await manage('create',{name:'YYZ',campaignId,settings:full,pricing:{...pricing,dailyprice:11,rate:[{time:1,price:1}]}});
  assert.match(code,/^\d{6}$/);
  assert.deepEqual(record.pricing.rate,[{time:120,price:3},{time:1440,price:11}]);
  assert.equal(record.settings.address2,'Unit 2');
  const device={deviceId:'virtual-config-device',publicKey:'virtual-config-key'};
  const session=await service.kiosk({action:'profileCheckCode',code},device,{ip:'virtual-test'});
  assert.equal(session.kioskTypes[0].boardCount,10);
  const station=await service.kiosk({action:'profileSelect',sessionId:session.sessionId,kind:'new'},device);
  const kiosk=rows.get('kiosks/'+station.provisionId);
  assert.equal(kiosk.info.address,'100 Virtual Terminal Way, Unit 2');
  assert.equal(kiosk.info.zip,'L5P 1A2');
  assert.equal(kiosk.info.lat,full.lat);
  assert.equal(kiosk.info.lon,full.lon);
  assert.equal(kiosk.hardware.serialPort,'/dev/ttyS7');
  assert.equal(kiosk.hardware.screen,'24IN');
  assert.equal(kiosk.hardware.power,85);
  assert.deepEqual(kiosk.hardware.quarantine,{time:30,unit:'min'});
  assert.deepEqual(kiosk.pricing.rate,record.pricing.rate);
  const changed=await manage('update',{id:record.id,expectedRevision:record.settingsRevision,name:'YYZ',campaignId,campaignRevision:84,
    settings:full,pricing:{...pricing,authamount:6,dailyprice:14}});
  assert.equal(changed.record.code,code);
  assert.deepEqual(changed.record.pricing.rate,[{time:120,price:6},{time:1440,price:14}]);
});

test('a legacy profile gets one six-digit code and retains its old lookup for older clients',async()=>{
  const {rows,manage,service}=await fixture(database());
  rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing}}});
  const {record}=await manage('create',{name:'YYZ',campaignId,settings:{model:'CK48'}});
  const mac=(...parts)=>createHmac('sha256','test-signing-key').update(JSON.stringify(parts)).digest('hex');
  const index=code=>'kioskProfileEnrollmentLookup/'+mac('profile-code-index',code);
  const legacy=(BigInt('0x'+mac('profile-code',record.id))%10_000_000_000n).toString().padStart(10,'0');
  delete rows.get('kioskProfileEnrollmentCodes/'+record.id).codeNonce;
  rows.delete(index(record.code));
  rows.set(index(legacy),{id:record.id});
  const listed=(await manage('list')).codes[0];
  assert.match(listed.code,/^\d{6}$/);
  assert.equal((await manage('list')).codes[0].code,listed.code);
  const identity={deviceId:'legacy-client'};
  assert.equal((await service.kiosk({action:'profileCheckCode',code:legacy},identity,{ip:'lab'})).profile.model,'CK48');
  assert.equal((await service.kiosk({action:'profileCheckCode',code:listed.code},identity,{ip:'lab'})).profile.model,'CK48');
});
