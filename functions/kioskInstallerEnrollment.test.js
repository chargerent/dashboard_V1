/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {createInstallerEnrollment, stationDraft} = require('./kioskInstallerEnrollment');
const directory = require('./config/kioskSetupInstallers.json');
const setup = {connectionMode: 'direct', hardwareVendor: 'besiter', paymentTerminal: 'stripe_m2', stripeMode: 'test'};
const {database} = require('./testHelpers/kioskSetupDatabase');
function fixture() {
  const {db,docs}=database();
  for(const contact of directory.contacts) docs.set(`users/${contact.uid}`,{role:contact.requiredRole || 'admin',active:true,username:contact.id});
  const keys=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const publicKey=keys.publicKey.export({format:'der',type:'spki'}).toString('base64');
  let now=Date.now(), sends=0, checks=0;
  const sid='VE'+'a'.repeat(32);
  const dependencies={db,admin:{firestore:{FieldValue:{serverTimestamp:()=>new Date(now),delete:()=>undefined}}},now:()=>now,
    privateKeyPem:keys.privateKey.export({format:'pem',type:'pkcs8'}),
    verify:{send:async()=>{sends++;return {status:'pending',sid};},check:async(_sid,code)=>{checks++;return {status:code==='123456'?'approved':'pending',sid};}}};
  const handle=createInstallerEnrollment(dependencies);
  function request(data, pair=keys) {
    data={...data,publicKey:pair.publicKey.export({format:'der',type:'spki'}).toString('base64')};
    const nonce=crypto.randomBytes(18).toString('hex'), rawBody=Buffer.from(JSON.stringify({data}));
    const signature=crypto.sign('sha256',Buffer.concat([Buffer.from(`${now}\n${nonce}\n`),rawBody]),pair.privateKey).toString('base64');
    const headers={'X-Setup-Timestamp':String(now),'X-Setup-Nonce':nonce,'X-Setup-Signature':signature};
    return [data,{rawBody,ip:'test-network',get:name=>headers[name]}];
  }
  const call=(data,pair)=>handle(...request(data,pair));
  const challengeId=crypto.randomUUID();
  async function verify() {
    await call({action:'requestCode',installerId:'george',challengeId});
    return call({action:'verifyCode',challengeId,code:'123456'});
  }
  return {db,docs,call,request,handle,verify,challengeId,publicKey,dependencies,get sends(){return sends;},get checks(){return checks;},advance:ms=>{now+=ms;}};
}
function station() {return {stationId:'US8014',info:{country:'US',location:'Test site',address:'123 Test St',city:'Test City',state:'CA',zip:'90001',client:'TEST',account:'TEST',group:'TEST',rep:'TEST'},
  model:'CT8',boardCount:2,slotsPerBoard:4,pricing:{authamount:30,dailyprice:3,buyprice:30,initialperiod:24,overdue:30,taxrate:0}};}
const inventory={deviceKind:'media_kiosk',packageName:'com.chargerent.media.lab'};
test('verified CA8007 setup can fetch only its own encrypted controller settings', async () => {
  const f = fixture();
  const session = await f.verify();
  const {deviceIdFromPublicKey, encryptCommandSecret} = require('./phoneControl');
  const deviceId = deviceIdFromPublicKey(f.publicKey), stationId = 'CA8007', provisionId = 'id-1773712543';
  const moduleId = '867652077228617', enrollmentId = 'already-enrolled';
  const rsa = crypto.generateKeyPairSync('rsa', {modulusLength: 3072});
  const commandEncryptionPublicKey = rsa.publicKey.export({format:'der',type:'spki'}).toString('base64');
  const expiresAt = Date.now() + 60_000;
  const encryptedCredentials = encryptCommandSecret({username:'fixture-user',password:'fixture-password'},
    commandEncryptionPublicKey);
  const savedSession = f.docs.get('kioskSetupSessions/'+f.challengeId);
  Object.assign(savedSession,{stationId,provisionId,enrollmentId,
    setup:{paymentTerminal:'none',hardwareVendor:'besiter',connectionMode:'remote'}});
  const device = {stationId,enrollmentId,publicKey:f.publicKey,enrollmentState:'enrolled',deviceKind:'integrated_kiosk',
    inventory:{agentStationId:stationId,commandEncryptionPublicKey,stripeTerminal:{configured:false}}};
  const assignment = {stationId,deviceId};
  const kiosk = {stationid:stationId,info:{country:'CA'},hardware:{type:'CK48'},
    modules:[{id:moduleId,slots:Array.from({length:48},(_,i)=>({position:i+1}))}]};
  f.docs.set('phoneDevices/'+deviceId,device);
  f.docs.set('phoneKioskAssignments/'+stationId,assignment);
  f.docs.set('kiosks/'+provisionId,kiosk);
  const grant = {stationId,deviceId,provisionId,moduleId,boardCount:12,brokerUri:'ssl://mqtt.chargerent.ca:8883',
    expiresAt,encryptedCredentials,commandKeyHash:crypto.createHash('sha256').update(commandEncryptionPublicKey).digest('hex')};
  f.docs.set('kioskSetupControllerGrants/'+stationId,grant);
  const request = {...session,action:'controllerConnection'};
  const result = await f.call(request);
  assert.deepEqual(result.encryptedCredentials,encryptedCredentials);
  assert.equal(result.moduleId,moduleId); assert.equal(result.boardCount,12);
  assert.ok(!JSON.stringify(result).includes('fixture-password'));
  await assert.rejects(()=>f.call({...request,sessionToken:'unverified'}),/expired/);
  assignment.pendingDeviceId='replacement';
  await assert.rejects(()=>f.call(request),/registration/);
  delete assignment.pendingDeviceId;
  device.inventory.stripeTerminal.configured=true;
  await assert.rejects(()=>f.call(request),/registration/);
  device.inventory.stripeTerminal.configured=false;
  grant.commandKeyHash='stale-key';
  await assert.rejects(()=>f.call(request),/unavailable/);
  grant.commandKeyHash=crypto.createHash('sha256').update(commandEncryptionPublicKey).digest('hex');
  f.advance(65_000);
  await assert.rejects(()=>f.call(request),/unavailable/);
});
test('George, Arthur and explicitly approved Wade are selectable without exposing phone numbers or account UIDs',async()=>{
  const f=fixture();const result=await f.call({action:'installers'});
  assert.deepEqual(result.installers.map(x=>x.name),['George','Arthur','Wade']);
  assert.ok(!JSON.stringify(result).includes('18189960996'));assert.ok(!JSON.stringify(result).includes(directory.contacts[0].uid));
  await assert.rejects(()=>f.call({action:'requestCode',installerId:'chargerent',challengeId:f.challengeId}),/approved installer/);
});
test('Wade verifies through his exact approved partner account without changing his dashboard role', async()=>{
  const f=fixture(), wade=directory.contacts.find(c=>c.id==='wade');
  assert.equal(wade.phoneE164,'+17277105529');
  await f.call({action:'requestCode',installerId:'wade',challengeId:f.challengeId});
  const verified=await f.call({action:'verifyCode',challengeId:f.challengeId,code:'123456'});
  assert.equal(verified.installer,'Wade');
  assert.equal(f.docs.get(`users/${wade.uid}`).role,'partner');
  assert.ok(!JSON.stringify(await f.call({action:'installers'})).includes(wade.phoneE164));
  f.docs.get(`users/${wade.uid}`).disabled=true;
  await assert.rejects(()=>f.call({...verified,action:'options'}),/not active/);
  assert.deepEqual((await f.call({action:'installers'})).installers.map(c=>c.name),['George','Arthur']);
});
test('signed requests reject altered payloads, replays, wrong key types and stale clocks',async()=>{
  const f=fixture();const req=f.request({action:'installers'});await f.handle(...req);
  await assert.rejects(()=>f.handle(...req),/already received/);
  const altered=f.request({action:'installers'});altered[1].rawBody=Buffer.from('{}');await assert.rejects(()=>f.handle(...altered),/signature/);
  const stale=f.request({action:'installers'});f.advance(180000);await assert.rejects(()=>f.handle(...stale),/clock/);
});
test('SMS has a cooldown, idempotent retries and a device-bound challenge',async()=>{
  const f=fixture();const args={action:'requestCode',installerId:'arthur',challengeId:f.challengeId};
  await f.call(args);await f.call(args);assert.equal(f.sends,1);
  await assert.rejects(()=>f.call({...args,challengeId:crypto.randomUUID()}),/wait/);
  const another=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  await assert.rejects(()=>f.call(args,another),/another device/);
});
test('failed SMS never claims delivery; unverified requests cannot read stations',async()=>{
  const f=fixture();f.dependencies.verify.send=async()=>{throw Error('provider detail must not leak');};
  await assert.rejects(()=>f.call({action:'requestCode',installerId:'george',challengeId:f.challengeId}),/could not be sent/);
  await assert.rejects(()=>f.call({action:'options',challengeId:f.challengeId,sessionToken:'forged'}),/session expired/);
});
test('wrong code consumes attempts; expired code and deactivated installer cannot issue sessions',async()=>{
  const f=fixture();await f.call({action:'requestCode',installerId:'george',challengeId:f.challengeId});
  for(let i=0;i<5;i++) await assert.rejects(()=>f.call({action:'verifyCode',challengeId:f.challengeId,code:'000000'}),/incorrect/);
  await assert.rejects(()=>f.call({action:'verifyCode',challengeId:f.challengeId,code:'123456'}),/attempt limit/);
  assert.equal(f.checks,5);
  const g=fixture();await g.call({action:'requestCode',installerId:'george',challengeId:g.challengeId});g.advance(600001);
  await assert.rejects(()=>g.call({action:'verifyCode',challengeId:g.challengeId,code:'123456'}),/expired/);
  const h=fixture();h.docs.get(`users/${directory.contacts[0].uid}`).active=false;
  await assert.rejects(()=>h.call({action:'requestCode',installerId:'george',challengeId:h.challengeId}),/not active/);
});
test('verified sessions cannot move to another key or survive revocation / expiry',async()=>{
  const f=fixture(), session=await f.verify();assert.ok(session.sessionToken);assert.ok(!JSON.stringify([...f.docs.values()]).includes(session.sessionToken));
  const another=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  await assert.rejects(()=>f.call({action:'options',...session},another),/session expired/);
  f.docs.get(`users/${directory.contacts[0].uid}`).role='user';
  await assert.rejects(()=>f.call({action:'options',...session}),/not active/);
  f.docs.get(`users/${directory.contacts[0].uid}`).role='admin';f.advance(3600001);
  await assert.rejects(()=>f.call({action:'options',...session}),/session expired/);
});
test('creates a direct station, enrolls its exact key without a dashboard code, and resumes safely',async()=>{
  const f=fixture(),session=await f.verify();
  const save={...session,action:'saveStation',createNew:true,setup,station:station()};
  const prepared=await f.call(save);assert.equal(prepared.stationId,'US8014');await f.call(save);
  const kiosks=[...f.docs.entries()].filter(([path])=>path.startsWith('kiosks/'));assert.equal(kiosks.length,1);
  const kiosk=kiosks[0][1];assert.equal(kiosk.hardware.billingOwner,'local_station_v1');assert.equal(kiosk.modules[0].slots.length,8);
  const enrollment=await f.call({...session,action:'enroll',inventory});assert.equal(enrollment.stationId,'US8014');assert.ok(enrollment.mediaToken);
  assert.equal([...f.docs.keys()].filter(x=>x.startsWith('phoneDeviceEnrollments/')).length,0);
  const repeated=await f.call({...session,action:'enroll',inventory});assert.equal(enrollment.deviceId,repeated.deviceId);assert.notEqual(enrollment.mediaToken,repeated.mediaToken);
  await f.call(save);assert.equal(f.docs.get('kioskSetupGrants/'+f.challengeId).state,'used');
  await assert.rejects(()=>f.call({...save,station:{...station(),stationId:'US8015'}}),/already prepared/);
});
test('registration retries compare saved setup values independently of Firestore map field order', async () => {
  const f = fixture(), session = await f.verify();
  const save = {...session, action: 'saveStation', createNew: true, setup, station: station()};
  await f.call(save);
  const saved = f.docs.get('kioskSetupSessions/' + f.challengeId);
  // Firestore maps do not promise the insertion order used by the request.
  saved.setup = {hardwareVendor: setup.hardwareVendor, connectionMode: setup.connectionMode,
    stripeMode: setup.stripeMode, paymentTerminal: setup.paymentTerminal};
  assert.notEqual(JSON.stringify(saved.setup), JSON.stringify(setup));
  await f.call(save);
  const enrolled = await f.call({...session, action: 'enroll', inventory});
  assert.equal(enrolled.stationId, 'US8014');
  assert.equal([...f.docs.keys()].filter(path => path.startsWith('kiosks/')).length, 1);
  for (const changed of [{hardwareVendor: 'lita'}, {connectionMode: 'remote'},
    {paymentTerminal: 'nayax'}, {stripeMode: 'live'}]) {
    await assert.rejects(() => f.call({...save, setup: {...setup, ...changed}, liveConfirmed: true,
      station: {...station(), moduleId: 'discovered-module'}}), /already prepared/);
  }
});
test('different app keys using the same installer never inherit the last enrolled station', async () => {
  const f = fixture(), first = await f.verify();
  await f.call({...first, action: 'saveStation', createNew: true, setup, station: station()});
  const original = await f.call({...first, action: 'enroll', inventory});
  const another = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
  f.advance(61000);
  const challengeId = crypto.randomUUID();
  await f.call({action: 'requestCode', installerId: 'george', challengeId}, another);
  const second = await f.call({action: 'verifyCode', challengeId, code: '123456'}, another);
  assert.equal(second.resume, null);
  assert.equal((await f.call({...second, action: 'options'}, another)).saved, null);
  await f.call({...second, action: 'saveStation', createNew: true, setup,
    station: {...station(), stationId: 'US8009'}}, another);
  const enrolled = await f.call({...second, action: 'enroll', inventory}, another);
  assert.equal(enrolled.stationId, 'US8009');
  assert.notEqual(enrolled.deviceId, original.deviceId);
  assert.equal(f.docs.get('phoneKioskAssignments/US8014').deviceId, original.deviceId);
  assert.equal(f.docs.get('phoneKioskAssignments/US8009').deviceId, enrolled.deviceId);
});
test('occupied station, reserved IDs, changed hardware and cloned identity cannot overwrite assignments',async()=>{
  const f=fixture(),session=await f.verify();
  f.docs.set('phoneKioskAssignments/US8014',{deviceId:'another-screen'});
  await assert.rejects(()=>f.call({...session,action:'saveStation',createNew:true,setup,station:station()}),/Another screen/);
  f.docs.delete('phoneKioskAssignments/US8014');f.docs.set('stationIdReservations/US8014',{active:true});
  await assert.rejects(()=>f.call({...session,action:'saveStation',createNew:true,setup,station:station()}),/reserved/);
  f.docs.delete('stationIdReservations/US8014');await f.call({...session,action:'saveStation',createNew:true,setup,station:station()});
  const kiosk=[...f.docs.entries()].find(([path])=>path.startsWith('kiosks/'))[1];kiosk.hardware.vendor='lita';
  await assert.rejects(()=>f.call({...session,action:'enroll',inventory}),/different machine/);
});
test('existing stations retain pricing and ownership; sessions are restricted to their reviewed station',async()=>{
  const f=fixture(),session=await f.verify();
  f.docs.set('kiosks/existing',{...stationDraft(station(),setup),marker:'preserved',active:true});
  await f.call({...session,action:'saveStation',stationId:'US8014',setup});assert.equal(f.docs.get('kiosks/existing').marker,'preserved');
  await assert.rejects(()=>f.call({...session,action:'sendCommand',operation:'REBOOT'}),/Unknown/);
});
async function existingSetupFixture(extra = {}) {
  const f = fixture(), session = await f.verify();
  const original = {...stationDraft({...station(), stationId: 'US8010', model: 'CK40', boardCount: 10}, setup),
    hardware: {type: 'CK40', power: 85, audio: 'off', extraFlag: 'keep'}, active: true, enabled: true, marker: 'keep',
    modules: [{id: 'existing-module', online: true, slots: Array.from({length: 40}, (_, i) => ({position: i + 1, sn: `battery-${i}`, present: true}))}], ...extra};
  f.docs.set('kiosks/existing', structuredClone(original));
  const details = await f.call({...session, action: 'stationDetails', stationId: 'US8010', hardwareVendor: 'besiter'});
  const save = {...session, action: 'saveStation', stationId: 'US8010', setup, configureExisting: true,
    configurationConfirmed: true, configurationVersion: details.configurationVersion, station: details.station};
  return {f, session, original, details, save};
}
test('existing app setup uses saved records without collecting or changing ownership, address, prices or inventory', async () => {
  const {f, session, original, save} = await existingSetupFixture();
  // Real existing records can lack legacy account/rep fields. App enrollment
  // must not invent these fields or require a business-record editing form.
  delete f.docs.get('kiosks/existing').info.account;
  delete f.docs.get('kiosks/existing').info.rep;
  const details = await f.call({...session, action: 'stationDetails', stationId: 'US8010', hardwareVendor: 'besiter'});
  const before = structuredClone(f.docs.get('kiosks/existing'));
  const request = {...save, configurationVersion: details.configurationVersion, useSavedStationData: true, station: {}};
  await f.call(request);
  const saved = f.docs.get('kiosks/existing');
  assert.deepEqual(saved.info, before.info); assert.deepEqual(saved.pricing, original.pricing);
  assert.deepEqual(saved.modules, original.modules); assert.equal(saved.hardware.type, 'CK40');
  assert.equal(saved.hardware.boardCount, 10); assert.equal(saved.hardware.slotsPerBoard, 4);
  assert.equal(saved.hardware.vendor, 'besiter'); assert.equal(saved.hardware.checkoutExecution, 'local');
  const enrolled = await f.call({...session, action: 'enroll', inventory}); assert.equal(enrolled.stationId, 'US8010');
  await f.call(request);
});
test('manual Checkout updates reader touch without changing a saved rental plan or business record', async () => {
  const {f, original, save} = await existingSetupFixture();
  await f.call({...save, useSavedStationData: true, checkoutSelection: {methods: ['card'], touch: false}});
  const saved = f.docs.get('kiosks/existing');
  assert.deepEqual(saved.info, original.info);
  assert.deepEqual(saved.modules, original.modules);
  for (const key of ['text', 'authamount', 'buyprice', 'dailyprice', 'rate']) {
    assert.deepEqual(saved.pricing[key], original.pricing[key]);
  }
  assert.equal(saved.pricing.touch, false);
  assert.deepEqual(saved.pricing.checkoutMethods, ['card']);
});
test('native setup returns active station reservations for the proposed 8000-series ID', async () => {
  const f = fixture(), session = await f.verify();
  f.docs.set('stationIdReservations/CA8001', {active: true});
  f.docs.set('stationIdReservations/CA8002', {active: false});
  const options = await f.call({...session, action: 'options'});
  assert.deepEqual(options.reservedStationIds, ['CA8001']);
});
test('saved-data app setup ignores client attempts to overwrite business fields or rental prices', async () => {
  const {f, original, save} = await existingSetupFixture();
  await f.call({...save, useSavedStationData: true, station: {stationId: 'US9999', info: {client: 'Changed', address: 'Changed'},
    pricing: {dailyprice: 0}, model: 'CT4', boardCount: 1, moduleId: 'replaced'}});
  const saved = f.docs.get('kiosks/existing');
  assert.deepEqual(saved.info, original.info); assert.deepEqual(saved.pricing, original.pricing);
  assert.deepEqual(saved.modules, original.modules); assert.equal(saved.hardware.type, 'CK40');
});
test('saved-data app setup keeps the existing remote module binding without asking for it again', async () => {
  const {f, original, save} = await existingSetupFixture();
  await f.call({...save, setup: {...setup, connectionMode: 'remote'}, useSavedStationData: true, station: {}});
  const saved = f.docs.get('kiosks/existing');
  assert.deepEqual(saved.modules, original.modules); assert.deepEqual(saved.info, original.info);
  assert.equal(saved.hardware.checkoutExecution, 'backend');
});
test('saved-data app setup rejects unusable saved layout or pricing without rewriting the station record', async () => {
  const {f, original, save, session} = await existingSetupFixture();
  f.docs.get('kiosks/existing').modules[0].slots[0].position = 2;
  let details = await f.call({...session, action: 'stationDetails', stationId: 'US8010'});
  await assert.rejects(() => f.call({...save, configurationVersion: details.configurationVersion, useSavedStationData: true, station: {}}), /saved module layout/);
  f.docs.set('kiosks/existing', structuredClone(original));
  f.docs.get('kiosks/existing').pricing.text = 'invalid plan';
  details = await f.call({...session, action: 'stationDetails', stationId: 'US8010'});
  await assert.rejects(() => f.call({...save, configurationVersion: details.configurationVersion, useSavedStationData: true, station: {}}), /saved pricing/);
  assert.equal(f.docs.has('kioskSetupGrants/' + f.challengeId), false);
});
test('existing US8010 loads saved fields, saves reviewed Direct settings and enrolls without dashboard preconfiguration', async () => {
  const {f, session, original, details, save} = await existingSetupFixture();
  assert.deepEqual(f.docs.get('kiosks/existing'), original, 'loading details must not modify the station');
  assert.equal(details.station.boardCount, 10); assert.equal(details.station.model, 'CK40');
  assert.equal(details.station.keepSavedPricing, true);
  await f.call(save);
  const saved = f.docs.get('kiosks/existing');
  assert.equal(saved.hardware.checkoutExecution, 'local'); assert.equal(saved.hardware.billingOwner, 'local_station_v1');
  assert.equal(saved.hardware.vendor, 'besiter'); assert.equal(saved.hardware.boardCount, 10);
  assert.equal(saved.hardware.extraFlag, 'keep'); assert.equal(saved.hardware.power, 85);
  assert.deepEqual(saved.pricing, original.pricing); assert.deepEqual(saved.info, original.info);
  assert.deepEqual(saved.modules, original.modules); assert.equal(saved.marker, 'keep');
  const enrollment = await f.call({...session, action: 'enroll', inventory});
  assert.equal(enrollment.stationId, 'US8010');
  await f.call(save); assert.equal(f.docs.get('kioskSetupGrants/' + f.challengeId).state, 'used');
  assert.equal([...f.docs.keys()].filter(path => path.startsWith('kiosks/')).length, 1);
});
test('existing wizard completes missing address, ownership, prices and empty module layout at final confirmation', async () => {
  const {f, save} = await existingSetupFixture({info: {}, pricing: {}, modules: []});
  save.station = {...station(), stationId: 'US8010', model: 'CK40', boardCount: 10, keepSavedPricing: false};
  await assert.rejects(() => f.call({...save, configurationConfirmed: false}), /review/);
  assert.deepEqual(f.docs.get('kiosks/existing').info, {});
  await f.call(save);
  const saved = f.docs.get('kiosks/existing');
  assert.equal(saved.info.address, station().info.address); assert.equal(saved.pricing.dailyprice, 3);
  assert.equal(saved.modules[0].slots.length, 40); assert.equal(saved.modules[0].id, 'local-existing');
});
test('changing existing machine choices and address applies only reviewed fields and preserves inventory', async () => {
  const {f, original, save} = await existingSetupFixture();
  save.setup = {...setup, hardwareVendor: 'lita'};
  save.station = {...save.station, boardCount: 1, slotsPerBoard: 40, serialPort: '/dev/ttyS1',
    info: {...save.station.info, location: 'New location'}, keepSavedPricing: false, pricing: {...station().pricing, dailyprice: 5}};
  await f.call(save);
  const saved = f.docs.get('kiosks/existing');
  assert.equal(saved.hardware.vendor, 'lita'); assert.equal(saved.hardware.serialPort, '/dev/ttyS1');
  assert.equal(saved.info.location, 'New location'); assert.equal(saved.pricing.dailyprice, 5);
  assert.deepEqual(saved.modules, original.modules);
});
test('existing remote setup preserves its module binding and removes local billing ownership', async () => {
  const {f, original, save} = await existingSetupFixture({hardware: {type: 'CK40', vendor: 'besiter', checkoutExecution: 'local', billingOwner: 'local_station_v1'}});
  save.setup = {...setup, connectionMode: 'remote'};
  await f.call(save);
  const saved = f.docs.get('kiosks/existing');
  assert.equal(saved.hardware.checkoutExecution, 'backend'); assert.equal(saved.hardware.billingOwner, undefined);
  assert.deepEqual(saved.modules, original.modules);
});
test('existing remote setup binds only a discovered unassigned module when the station has no binding', async () => {
  const {f, save} = await existingSetupFixture({modules: []});
  save.setup = {...setup, connectionMode: 'remote'}; save.station.moduleId = 'discovered-module';
  await assert.rejects(() => f.call(save), /discovered, unassigned/);
  f.docs.set('pending/discovered-module', {online: true});
  await f.call(save);
  assert.equal(f.docs.get('kiosks/existing').modules[0].id, 'discovered-module');
  assert.equal(f.docs.has('pending/discovered-module'), false);
});
test('stale reviews, changed retry payloads and topology mismatches cannot overwrite station settings', async () => {
  const {f, original, save} = await existingSetupFixture();
  f.docs.get('kiosks/existing').info.location = 'Changed in dashboard';
  await assert.rejects(() => f.call(save), /settings changed/);
  f.docs.set('kiosks/existing', structuredClone(original));
  await assert.rejects(() => f.call({...save, station: {...save.station, boardCount: 2}}), /saved module layout/);
  assert.equal(f.docs.get('kiosks/existing').hardware.checkoutExecution, undefined);
  await f.call(save);
  await assert.rejects(() => f.call({...save, station: {...save.station, info: {...save.station.info, location: 'Changed after save'}}}), /already saved/);
});
test('telemetry does not invalidate a review or get overwritten, but an active checkout blocks configuration', async () => {
  const {f, save} = await existingSetupFixture();
  f.docs.get('kiosks/existing').modules[0].slots[0].sn = 'fresh-inventory';
  f.docs.get('kiosks/existing').modules[0].online = false;
  f.docs.set('kioskTerminalReservations/checkout', {stationId: 'US8010', expiresAt: new Date(Date.now() + 60000)});
  await assert.rejects(() => f.call(save), /active payment installation or checkout/);
  f.docs.delete('kioskTerminalReservations/checkout');
  f.docs.set('kioskInstallations/active', {stationId: 'US8010', active: true});
  await assert.rejects(() => f.call(save), /active payment installation or checkout/);
  f.docs.delete('kioskInstallations/active'); await f.call(save);
  assert.equal(f.docs.get('kiosks/existing').modules[0].slots[0].sn, 'fresh-inventory');
});
test('an occupied station cannot load editable details or save a previously loaded review', async () => {
  const {f, session, save} = await existingSetupFixture();
  f.docs.set('phoneKioskAssignments/US8010', {deviceId: 'another-screen'});
  await assert.rejects(() => f.call({...session, action: 'stationDetails', stationId: 'US8010'}), /Another screen/);
  await assert.rejects(() => f.call(save), /Another screen/);
  assert.equal(f.docs.get('kiosks/existing').hardware.checkoutExecution, undefined);
});
test('existing setup cannot rename a station, change its country or replace a bound remote module', async () => {
  const {f, original, save} = await existingSetupFixture();
  await assert.rejects(() => f.call({...save, station: {...save.station, stationId: 'US8011'}}), /cannot be changed/);
  await assert.rejects(() => f.call({...save, station: {...save.station, stationId: 'CA8010', info: {...save.station.info, country: 'CA'}}}), /cannot be changed/);
  await assert.rejects(() => f.call({...save, setup: {...setup, connectionMode: 'remote'}, station: {...save.station, moduleId: 'different-module'}}), /saved backend module ID/);
  assert.deepEqual(f.docs.get('kiosks/existing'), original);
  assert.equal(f.docs.has('kioskSetupGrants/' + f.challengeId), false);
});
test('a prepared setup cannot be taken by another screen before its assignment completes, including legacy clients', async () => {
  const {f, session, save} = await existingSetupFixture();
  const another = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
  await f.call(save);
  const otherChallenge = crypto.randomUUID();
  // A separate, verified session for a second key; SMS remains a local fake.
  f.advance(60001);
  await f.call({action: 'requestCode', installerId: 'arthur', challengeId: otherChallenge}, another);
  const otherSession = await f.call({action: 'verifyCode', challengeId: otherChallenge, code: '123456'}, another);
  const options = await f.call({...otherSession, action: 'options'}, another);
  assert.match(options.stations.find(s => s.stationId === 'US8010').unavailableReason, /another screen/);
  await assert.rejects(() => f.call({...otherSession, action: 'stationDetails', stationId: 'US8010'}, another), /another screen/);
  await assert.rejects(() => f.call({...otherSession, action: 'saveStation', stationId: 'US8010', setup}, another), /another screen/);
  assert.equal((await f.call({...session, action: 'options'})).stations.find(s => s.stationId === 'US8010').available, true);
});
test('station options show every station with assignment and availability reasons without changing records',async()=>{
  const f=fixture(),session=await f.verify();
  const {deviceIdFromPublicKey}=require('./phoneControl');
  const add=(id,extra={})=>f.docs.set('kiosks/'+id,{stationid:id,info:{location:'Site'},...extra});
  add('US8012',{hardware:{vendor:'besiter',checkoutExecution:'local'}});
  add('US8013');
  add('FR8011',{hardware:{vendor:'lita',checkoutExecution:'local'}});
  add('CA8011',{active:false});
  add('US8014',{enabled:false});
  add('US8015');add('US8016');add('US8017');add('DE8010');
  add('US8018');f.docs.set('kiosks/duplicate',{stationid:'US8018'});
  f.docs.set('kiosks/unallocated',{});
  f.docs.set('phoneKioskAssignments/US8012',{deviceId:'another-screen'});
  f.docs.set('phoneKioskAssignments/US8015',{pendingDeviceId:'pending-screen'});
  f.docs.set('phoneKioskAssignments/US8016',{deviceId:deviceIdFromPublicKey(f.publicKey)});
  const before=structuredClone([...f.docs].filter(([path])=>/^(kiosks|phoneKioskAssignments)\//.test(path)));
  const result=await f.call({...session,action:'options'});
  assert.equal(result.stations.length,11);
  const byId=id=>result.stations.find(item=>item.stationId===id);
  assert.equal(byId('US8013').connectionMode,'remote');
  assert.equal(byId('US8013').connectionConfigured,false);
  assert.equal(byId('US8013').hardwareConfigured,false);
  assert.equal(byId('US8012').hardwareConfigured,true);
  assert.equal(byId('US8013').available,true);
  assert.equal(byId('FR8011').hardwareVendor,'lita');
  assert.match(byId('US8012').unavailableReason,/another screen/);
  assert.match(byId('US8015').unavailableReason,/pending/);
  assert.equal(byId('US8016').available,true);
  assert.equal(byId('US8017').available,true);
  for(const id of ['CA8011','US8014']) assert.match(byId(id).unavailableReason,/disabled/);
  assert.match(byId('DE8010').unavailableReason,/not supported/);
  assert.match(byId('US8018').unavailableReason,/Duplicate/);
  assert.ok(!JSON.stringify(result).includes('another-screen'));
  assert.deepEqual([...f.docs].filter(([path])=>/^(kiosks|phoneKioskAssignments)\//.test(path)),before);
  // Listing an incompatible or occupied station does not authorize assigning it.
  await assert.rejects(()=>f.call({...session,action:'saveStation',stationId:'US8012',setup}),/Another screen/);
  await assert.rejects(()=>f.call({...session,action:'saveStation',stationId:'US8013',setup}),/different machine/);
});
test('live payments require consent and regional policy; undiscovered remote modules fail closed',async()=>{
  const f=fixture(),session=await f.verify();
  await assert.rejects(()=>f.call({...session,action:'saveStation',createNew:true,setup:{...setup,stripeMode:'live'},station:station()}),/Confirm/);
  assert.throws(()=>stationDraft({...station(),stationId:'CA8014',info:{...station().info,country:'CA'}},{...setup,paymentTerminal:'bbpos_wisepad3',stripeMode:'live'}),/Live payments/);
  await assert.rejects(()=>f.call({...session,action:'saveStation',createNew:true,setup:{...setup,connectionMode:'remote'},station:{...station(),moduleId:'not-discovered'}}),/discovered/);
});
test('Nayax can register but stays pending rather than inventing terminal readiness',async()=>{
  const f=fixture(),session=await f.verify();const nayax={...setup,paymentTerminal:'nayax'};
  await f.call({...session,action:'saveStation',createNew:true,setup:nayax,station:station()});await f.call({...session,action:'enroll',inventory});
  const result=await f.call({...session,action:'configure'});assert.equal(result.paymentPending,true);
  const status=await f.call({...session,action:'status'});assert.equal(status.ready,false);assert.equal(status.paymentPending,true);
});
test('SMS setup activates the selected Test reader using encrypted signed commands, without admin tokens',async()=>{
  const f=fixture(), session=await f.verify();
  f.dependencies.getStripeClient=()=>({accounts:{retrieve:async()=>({id:'acct_test123',country:'US',details_submitted:true,charges_enabled:true})},
    terminal:{locations:{create:async()=>({id:'tml_test123456'})}}});
  const handle=createInstallerEnrollment(f.dependencies);
  const invoke=data=>handle(...f.request(data));
  await invoke({...session,action:'saveStation',createNew:true,setup,station:station()});
  const rsa=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  const report={...inventory,agentVersionCode:90,agentStationId:'US8014',stripeTerminal:{configured:false,supportsStationBrand:true},
    commandEncryptionPublicKey:rsa.publicKey.export({format:'der',type:'spki'}).toString('base64')};
  const enrolled=await invoke({...session,action:'enroll',inventory:report});
  const device=f.docs.get('phoneDevices/'+enrolled.deviceId);device.inventoryAt=new Date();
  const result=await invoke({...session,action:'configure'});assert.equal(result.pending,true);
  const command=f.docs.get('phoneDeviceCommands/'+device.pendingAssignment?.commandId) || [...f.docs.entries()].find(([path])=>path.startsWith('phoneDeviceCommands/'))?.[1];
  assert.ok(command.signature);assert.equal(command.arguments.restrictions.stripe_mode,'test');
  assert.equal(command.arguments.restrictions.stripe_reader_type,'stripe_m2');
  assert.equal(command.arguments.restrictions.checkout_execution,'local');
  assert.equal(JSON.stringify(command.arguments.restrictions).includes('installationToken'),false);
});
test('a second SMS session resumes only the already-enrolled device and preserves its station',async()=>{
  const f=fixture(),first=await f.verify();
  await f.call({...first,action:'saveStation',createNew:true,setup,station:station()});await f.call({...first,action:'enroll',inventory});
  f.advance(61000);const challengeId=crypto.randomUUID();await f.call({action:'requestCode',installerId:'arthur',challengeId});
  const second=await f.call({action:'verifyCode',challengeId,code:'123456'});
  assert.equal(second.resume.stationId,'US8014');assert.deepEqual(second.resume.setup,setup);
  const status=await f.call({...second,action:'status'});assert.equal(status.enrolled,true);
});
test('a resumed SMS session accepts the same station after the device setup map is reordered', async () => {
  const f = fixture(), first = await f.verify();
  await f.call({...first, action: 'saveStation', createNew: true, setup, station: station()});
  const enrolled = await f.call({...first, action: 'enroll', inventory});
  f.docs.get('phoneDevices/' + enrolled.deviceId).setup = {hardwareVendor: setup.hardwareVendor,
    connectionMode: setup.connectionMode, paymentTerminal: setup.paymentTerminal, stripeMode: setup.stripeMode};
  f.advance(61000);
  const challengeId = crypto.randomUUID();
  await f.call({action: 'requestCode', installerId: 'george', challengeId});
  const second = await f.call({action: 'verifyCode', challengeId, code: '123456'});
  await f.call({...second, action: 'saveStation', stationId: 'US8014', setup});
  assert.equal((await f.call({...second, action: 'enroll', inventory})).deviceId, enrolled.deviceId);
  await assert.rejects(() => f.call({...second, action: 'saveStation', stationId: 'US8009', setup}),
    /already prepared US8014\. You selected US8009/);
  assert.equal(f.docs.has('phoneKioskAssignments/US8009'), false);
  assert.equal(f.docs.get('phoneKioskAssignments/US8014').deviceId, enrolled.deviceId);
});
test('remote module binding is exclusive and retryable after discovery is consumed',async()=>{
  const f=fixture(),session=await f.verify();f.docs.set('pending/123456789012345',{online:true});
  const remote={...setup,connectionMode:'remote'};
  const request={...session,action:'saveStation',createNew:true,setup:remote,station:{...station(),moduleId:'123456789012345'}};
  await f.call(request);await f.call(request);assert.equal(f.docs.has('pending/123456789012345'),false);
  const kiosk=[...f.docs.entries()].find(([path])=>path.startsWith('kiosks/'))[1];assert.equal(kiosk.modules[0].id,'123456789012345');
});
test('readiness requires fresh, matching installation, reader, station and module reports',async()=>{
  const f=fixture(),session=await f.verify();await f.call({...session,action:'saveStation',createNew:true,setup,station:station()});
  const enrolled=await f.call({...session,action:'enroll',inventory});let device=f.docs.get('phoneDevices/'+enrolled.deviceId);
  device.terminal={enabled:true,state:'ready',stationId:'US8014',installationId:'a'.repeat(64),stripeMode:'test',stripeReaderType:'stripe_m2'};
  f.docs.set('kioskInstallations/'+'a'.repeat(64),{active:true,confirmationState:'confirmed',deviceId:enrolled.deviceId,stationId:'US8014',stripeMode:'test',stripeReaderType:'stripe_m2',provisionId:[...f.docs.keys()].find(path=>path.startsWith('kiosks/')).split('/')[1]});
  device.inventory={agentStationId:'US8014',stripeTerminal:{stationId:'US8014',installationId:'a'.repeat(64),stripeMode:'test',readerType:'stripe_m2',hardwareVendor:'besiter',checkoutExecution:'local',readerReady:true},
    media:{moduleControl:{state:'ready',inventoryFresh:true,hardwareVendor:'besiter'}}};device.inventoryAt=new Date();
  assert.equal((await f.call({...session,action:'status'})).ready,true);
  await assert.rejects(()=>f.call({...session,action:'finish'}),/physical rental/);
  assert.equal((await f.call({...session,action:'finish',physicallyTested:true})).complete,true);
  assert.equal(f.docs.get('phoneDevices/'+enrolled.deviceId).setupCompletion.rentalAndReturnTestAttested,true);
  device=f.docs.get('phoneDevices/'+enrolled.deviceId);
  f.docs.get('kioskInstallations/'+'a'.repeat(64)).active=false;assert.equal((await f.call({...session,action:'status'})).ready,false);
  f.docs.get('kioskInstallations/'+'a'.repeat(64)).active=true;
  device.inventory.stripeTerminal.readerReady=false;assert.equal((await f.call({...session,action:'status'})).ready,false);
  device.inventory.stripeTerminal.readerReady=true;device.inventory.stripeTerminal.stripeMode='live';assert.equal((await f.call({...session,action:'status'})).ready,false);
  device.inventory.stripeTerminal.stripeMode='test';device.inventoryAt=new Date(0);assert.equal((await f.call({...session,action:'status'})).ready,false);
});
test('expired setup records are pruned without touching enrolled kiosks or assignments',async()=>{
  const {pruneInstallerSetup}=require('./kioskInstallerEnrollment');const f=fixture();
  for(const name of ['kioskSetupNonces','kioskSetupSmsLimits','kioskSetupSessions','kioskSetupGrants']) f.docs.set(name+'/expired',{deleteAfter:new Date(0)});
  f.docs.set('phoneDevices/keep',{stationId:'US8014'});f.docs.set('kioskSetupSessions/current',{deleteAfter:new Date(Date.now()+100000)});
  assert.equal((await pruneInstallerSetup({db:f.db})).deleted,4);assert.ok(f.docs.has('phoneDevices/keep'));assert.ok(f.docs.has('kioskSetupSessions/current'));
});
test('an identity already assigned to US8012 cannot be reused to provision a different kiosk',async()=>{
  const f=fixture(),session=await f.verify();
  const deviceId=crypto.createHash('sha256').update(f.publicKey).digest('hex').slice(0,16);
  f.docs.set('phoneDevices/'+deviceId,{publicKey:f.publicKey,stationId:'US8012',enrollmentState:'enrolled'});
  await assert.rejects(()=>f.call({...session,action:'saveStation',createNew:true,setup,station:station()}),/already assigned to US8012/);
  assert.equal(f.docs.get('phoneDevices/'+deviceId).stationId,'US8012');
  assert.equal([...f.docs.keys()].filter(path=>path.startsWith('kiosks/')).length,0);
});
