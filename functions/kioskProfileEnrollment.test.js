'use strict';

const assert = require('node:assert/strict');
const {createHash,createHmac,generateKeyPairSync} = require('node:crypto');
const {test} = require('node:test');
const {FakeDb} = require('./testsupport/ctf7FakeDb');
const {database} = require('./testHelpers/kioskSetupDatabase');
const {createProfileEnrollment} = require('./kioskProfileEnrollment');
const {deviceIdFromPublicKey,encryptCommandSecret} = require('./phoneControl');

const campaignId = '7b6d364e-d677-4367-8bc0-239ccb7bb736';
const pricing = {profile:'OCHARGELLC',text:'PURCHASE - MIXED DAY',kioskmode:'PURCHASE',currency:'CAN',symbol:'$',
  authamount:3,buyprice:26,dailyprice:8,initialperiod:2,overdue:1,taxrate:13,
  rate:[{time:120,price:3},{time:1440,price:8}]};

async function fixture(storage,privateKeyPem='test-signing-key',admin,issueControllerSettings) {
  const {createDefaultKioskUiProfile} = await import('../src/utils/kioskUiProfiles.js');
  const db = storage?.db || new FakeDb();
  const rows = storage?.docs || db.rows;
  const profile = createDefaultKioskUiProfile('SDI');
  profile.enrollmentStationDefaults = {market:'CA',account:'SDI',group:'YYZ',rep:'SDI',authamount:35,dailyprice:35,
    address:'100 Virtual Terminal Way',address2:'Unit 2',city:'Mississauga',state:'ON',zip:'L5P 1A2'};
  rows.set('uiProfiles/'+profile.id,profile);
  const service = createProfileEnrollment({db,admin,privateKeyPem,issueControllerSettings,verifyCampaign:async id=>({
    id,clientId:'SDI',name:'YYZ',revision:84,publishedAt:'2026-12-17T18:42:15.763Z',
  })});
  return {db,rows,profile,service,manage:(action,data)=>service.manage({action,profileId:profile.id,...data},{isAdmin:true,uid:'admin'})};
}

test('selecting a YYZ kiosk loads its controller settings without a manually staged grant',async()=>{
  const keyPair=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const signer=keyPair().privateKey.export({type:'pkcs8',format:'pem'});
  const publicKey=keyPair().publicKey.export({type:'spki',format:'der'}).toString('base64');
  const identity={deviceId:deviceIdFromPublicKey(publicKey),publicKey};
  const admin={firestore:{FieldValue:{serverTimestamp:()=>Date.now()}}};
  const moduleId='123456789012345',provisionId='id-1000000006',stationId='CA8006';
  let grantsIssued=0;
  const {rows,manage,service}=await fixture(database(),signer,admin,async request=>{
    grantsIssued++;
    const {encryptionKey, ...binding}=request;
    assert.deepEqual(binding,{stationId,provisionId,moduleId,deviceId:identity.deviceId});
    const expiresAt=Date.now()+60_000;
    return {...binding,expiresAt,boardCount:12,brokerUri:'ssl://mqtt.chargerent.ca:8883',
      commandKeyHash:createHash('sha256').update(encryptionKey).digest('hex'),
      encryptedCredentials:encryptCommandSecret({...binding,expiresAt,username:'virtual-controller',password:'fixture'},encryptionKey)};
  });
  rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing}}});
  const {code}=await manage('create',{name:'YYZ',campaignId,settings:{model:'CK48'}});
  const station={stationid:stationId,provisionid:provisionId,info:{client:'SDI',country:'CA',location:'YYZ'},
    hardware:{type:'CK48',vendor:'besiter'},modules:[{id:moduleId,slots:Array.from({length:48},(_,i)=>({position:i+1}))}],
    active:true,enabled:true};
  rows.set('kiosks/'+provisionId,station);
  const {sessionId}=await service.kiosk({action:'profileCheckCode',code},identity,{ip:'virtual'});
  const rsa=generateKeyPairSync('rsa',{modulusLength:3072});
  const commandEncryptionPublicKey=rsa.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const connection={action:'profileControllerConnection',sessionId};
  const selection={action:'profileSelect',sessionId,kind:'existing',stationId,directQrSetup:true,commandEncryptionPublicKey};
  assert.equal((await service.kiosk(selection,identity)).encryptedCredentials,undefined);
  await service.kiosk(selection,identity);
  assert.equal(grantsIssued,1);
  assert.equal(rows.has('kioskSetupControllerGrants/'+stationId),false);
  await assert.rejects(service.kiosk(connection,identity),/Apply the Direct/);
  const inventory={deviceKind:'media_kiosk',packageName:'com.chargerent.media.lab',commandEncryptionPublicKey};
  await service.kiosk({action:'profileFinish',sessionId,inventory},identity);
  const device=rows.get('phoneDevices/'+identity.deviceId);
  device.inventory={...inventory,agentStationId:stationId,stripeTerminal:{configured:false}};
  device.inventoryAt=Date.now();
  const session=rows.get('kioskProfileEnrollmentSessions/'+sessionId);
  const delivered=await service.kiosk(connection,identity);
  assert.equal(delivered.encryptedCredentials.ciphertext,session.automaticControllerGrant.encryptedCredentials.ciphertext);
  session.automaticControllerGrant.expiresAt=Date.now()-1;
  const refreshed=await service.kiosk(connection,identity);
  assert.equal(grantsIssued,2);
  assert.notEqual(refreshed.encryptedCredentials.ciphertext,delivered.encryptedCredentials.ciphertext);
});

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

test('a vendor default rejects incompatible new models and existing cabinets',async()=>{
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
  await assert.rejects(service.kiosk({action:'profileSelect',sessionId,kind:'existing',stationId:'CA8999'},identity),
    /does not match the installed vendor/);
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

test('a Remote default is saved and incompatible checkout changes are rejected',async()=>{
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
  await assert.rejects(service.kiosk({action:'profileSelect',sessionId,kind:'existing',stationId:'CA8999'},identity),
    /different controller mode/);
  assert.deepEqual(db.rows.get('kiosks/virtual'),station);
});

test('the YYZ profile switches an existing backend QR cabinet to Android serial without rerouting checkout',async()=>{
  const keyPair=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const serverKeys=keyPair();
  const publicKey=keyPair().publicKey.export({type:'spki',format:'der'}).toString('base64');
  const deviceId=deviceIdFromPublicKey(publicKey);
  const identity={deviceId,publicKey};
  const admin={firestore:{FieldValue:{serverTimestamp:()=>Date.now()}}};
  const {rows,manage,service}=await fixture(database(),serverKeys.privateKey.export({type:'pkcs8',format:'pem'}),admin);
  rows.set('clientStationSettings/SDI',{sections:{pricing:{pricing}}});
  const {code}=await manage('create',{name:'YYZ',campaignId,settings:{
    model:'CK48',location:'YYZ virtual enrollment',group:'YYZ profile',hardware:{power:85},
  }});
  const moduleId='123456789012345', provisionId='id-1000000000',kioskPath='kiosks/'+provisionId;
  const modules=[{id:moduleId,slots:Array.from({length:48},(_,i)=>({position:i+1,present:i===0}))}];
  const existing={stationid:'CA8000',provisionid:provisionId,info:{client:'SDI',country:'CA',location:'Previous',account:'EXISTING'},
    hardware:{type:'CK48',vendor:'besiter',power:50},modules,active:true,enabled:true,pricing:{authamount:99}};
  rows.set(kioskPath,existing);
  const {sessionId}=await service.kiosk({action:'profileCheckCode',code},identity,{ip:'virtual'});
  const select={action:'profileSelect',sessionId,kind:'existing',stationId:'CA8000'};
  const options=await service.kiosk({action:'profileOptions',sessionId},identity);
  assert.equal(options.stations[0].connectionMode,'direct');
  await assert.rejects(service.kiosk(select,identity),/updated kiosk app/);
  const rsa=generateKeyPairSync('rsa',{modulusLength:3072});
  const commandEncryptionPublicKey=rsa.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const prepared=await service.kiosk({...select,directQrSetup:true,commandEncryptionPublicKey},identity);
  assert.equal(prepared.connectionMode,'direct');
  assert.equal(prepared.directQr,true);
  assert.deepEqual(prepared.moduleIds,[moduleId]);
  assert.equal(rows.get('kioskSetupGrants/'+sessionId).setup.connectionMode,'remote');
  assert.deepEqual(rows.get(kioskPath),existing);
  const grantPath='kioskSetupControllerGrants/CA8000';
  const inventory={deviceKind:'media_kiosk',packageName:'com.chargerent.media.lab',commandEncryptionPublicKey};
  const finish={action:'profileFinish',sessionId,inventory};
  const connection={action:'profileControllerConnection',sessionId};
  await assert.rejects(service.kiosk(connection,identity),/Apply the Direct/);
  await assert.rejects(service.kiosk(finish,identity),/Waiting for the automatic controller settings/);
  assert.deepEqual(rows.get(kioskPath),existing);
  const grant={stationId:'CA8000',deviceId,provisionId,moduleId,boardCount:12,expiresAt:Date.now()+600_000,
    brokerUri:'ssl://mqtt.chargerent.ca:8883',
    commandKeyHash:createHash('sha256').update(commandEncryptionPublicKey).digest('hex'),
    encryptedCredentials:encryptCommandSecret({stationId:'CA8000',deviceId,moduleId,username:'fixture',password:'fixture'},
      commandEncryptionPublicKey)};
  rows.set(grantPath,{...grant,moduleId:'123456789999999'});
  await assert.rejects(service.kiosk(finish,identity),/Waiting for the automatic controller settings/);
  rows.set(grantPath,grant);
  await service.kiosk(finish,identity);
  const updated=rows.get(kioskPath);
  assert.deepEqual(updated.modules,modules);
  assert.equal(updated.hardware.checkoutExecution,undefined);
  assert.equal(updated.hardware.billingOwner,undefined);
  assert.equal(updated.hardware.power,85);
  assert.equal(updated.info.location,'YYZ virtual enrollment');
  assert.equal(updated.info.account,'SDI');
  assert.equal(updated.info.address,'100 Virtual Terminal Way');
  assert.deepEqual(updated.pricing.checkoutMethods,['qr']);
  assert.equal(updated.enrollmentCampaign.id,campaignId);
  const device=rows.get('phoneDevices/'+deviceId);
  await assert.rejects(service.kiosk(connection,identity),/no-terminal status/);
  device.inventory={...inventory,agentStationId:'CA8000',stripeTerminal:{configured:false}};
  device.inventoryAt=Date.now()-200_000;
  await assert.rejects(service.kiosk(connection,identity),/no-terminal status/);
  device.inventoryAt=Date.now();
  await assert.rejects(service.kiosk(connection,{...identity,deviceId:'other-device'}),/Check the enrollment code again/);
  const settings=await service.kiosk(connection,identity);
  assert.deepEqual(settings.encryptedCredentials,grant.encryptedCredentials);
  assert.equal(settings.moduleId,moduleId);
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
