const {test}=require('node:test');
const assert=require('node:assert/strict');
const {FakeDb:BaseDb}=require('./testsupport/ctf7FakeDb');
const {createAutomaticLocalController}=require('./automaticLocalController');
const {createLocalStationBackend}=require('./localStationBackend');
const {validateInstallation,createFirestoreKioskTerminalStore}=require('./kioskTerminal');
class Db extends BaseDb {
  async runTransaction(fn) {
    const result=await super.runTransaction(fn);
    for(const row of this.rows.values())for(const key of Object.keys(row))if(key.includes('.')) {
      const keys=key.split('.');let target=row;for(const k of keys.slice(0,-1))target=target[k]||= {};
      target[keys.at(-1)]=row[key];delete row[key];
    }
    return result;
  }
}
function fixture({vendor='besiter',slots=40,native=false,stationId='US8007',canadaRequest}={}) {
  const db=new Db(),deviceId='0e96707e52793d8a',provisionId='id-9987807851',moduleId='868998088849407';
  const at=Date.parse('2026-12-23T15:00:00Z'),requestId='11111111-1111-4111-8111-111111111111';
  const kiosk={stationid:stationId,provisionid:provisionId,active:true,enabled:true,
    info:{client:'TEST',country:'US',place:'ORIGINAL GATE',location:'Original location'},
    hardware:{vendor,type:vendor==='lita'?'CTS12':'CK40',gateway:'STRIPE',gatewayoptions:'INITIALPRICE',checkoutExecution:'backend'},
    pricing:{checkoutMethods:native?['card']:['button'],cardCheckout:native,offline:!native,touch:true,
      currency:'US',text:'LEASE - MIXED DAILY',authamount:1,buyprice:55,dailyprice:6,initialperiod:4,overdue:2,taxrate:0,rate:[{time:1440,price:6}]},
    modules:[{id:moduleId,slots:Array.from({length:slots},(_,i)=>({position:i+1}))}]};
  const terminal=native?{enabled:true,installationId:'a'.repeat(64)}:{enabled:false};
  const device={deviceKind:'integrated_kiosk',packageName:'com.chargerent.media.lab',enrollmentState:'enrolled',
    stationId,publicKey:'registered-key',terminal,inventoryAt:new Date(at),
    inventory:{agentStationId:stationId,agentVersionCode:179,commandEncryptionPublicKey:'registered-encryption-key',
      stripeTerminal:{configured:native,installationId:terminal.installationId},
      media:{available:true,checkoutBusy:false,moduleControl:{state:'stopped',automaticRecovery:false,pending:false,uncertain:false}}}};
  db.rows.set('phoneDevices/'+deviceId,device);db.rows.set('kiosks/'+provisionId,kiosk);
  db.rows.set('phoneKioskAssignments/'+stationId,{deviceId,stationId});
  if(native)db.rows.set('kioskInstallations/'+terminal.installationId,{id:terminal.installationId,deviceId,stationId,provisionId,moduleId,
    active:true,stripeMode:'test',stripeAccountCountry:'US',stripeReaderType:'stripe_m2',stripeLocationId:'tml_original',
    checkoutExecution:'backend',packageName:'com.chargerent.media.lab'});
  let issued;
  const service=createAutomaticLocalController({db,now:()=>at,
    authenticate:async()=>({deviceId,deviceRef:db.collection('phoneDevices').doc(deviceId),device:db.rows.get('phoneDevices/'+deviceId)}),
    canadaRequest,encrypt:(value,key)=>{assert.equal(key,'registered-encryption-key');issued=value;return {algorithm:'test-only',ciphertext:'opaque'};}});
  const data={requestId,stationId,existingInstallationId:terminal.installationId};
  return {db,device,kiosk,service,data,deviceId,provisionId,moduleId,issued:()=>issued};
}
for(const [vendor,slots] of [['besiter',8],['besiter',12],['besiter',24],['besiter',40],['besiter',48],['lita',12],['lita',18]]) {
  test(`${vendor} ${slots}: automatic free local setup preserves station data and cannot call Stripe`,async()=>{
    const f=fixture({vendor,slots}),info=structuredClone(f.kiosk.info),pricing=structuredClone(f.kiosk.pricing);
    const prepared=await f.service({...f.data,phase:'prepare'},{});assert.equal(prepared.state,'prepared');
    const result=await f.service({...f.data,phase:'commit',legacyStopped:true},{});
    assert.equal(result.state,'local');assert.equal(result.kind,'standalone');
    const saved=f.db.rows.get('kiosks/'+f.provisionId),controller=f.db.rows.get('phoneDevices/'+f.deviceId).localController;
    assert.deepEqual(saved.info,info);assert.deepEqual(saved.pricing,pricing);assert.deepEqual(saved.modules,f.kiosk.modules);
    const installation=f.db.rows.get('kioskInstallations/'+controller.installationId);
    validateInstallation(installation);await createFirestoreKioskTerminalStore(f.db).assertInstallationAuthority(installation);
    assert.equal(installation.slotCount,slots);assert.equal(installation.hardwareVendor,vendor);
    assert.equal(JSON.stringify(result).includes(f.issued().installationToken),false);
    assert.equal(f.issued().deviceId,f.deviceId);
    const local=createLocalStationBackend({db:f.db,getStripeClient:()=>{throw Error('Stripe is forbidden for free controller setup');}});
    const config=await local.configuration(installation,saved);
    assert.equal(config.pricing.paymentAmountCents,0);
    assert.deepEqual(await f.service({...f.data,phase:'commit',legacyStopped:true},{}),result);
  });
}
test('native terminal promotion keeps its payment token, reader, country and prices',async()=>{
  const f=fixture({native:true}),old=structuredClone(f.db.rows.get('kioskInstallations/'+f.data.existingInstallationId));
  await f.service({...f.data,phase:'prepare'},{});
  const result=await f.service({...f.data,phase:'commit',legacyStopped:true},{});
  const next=f.db.rows.get('kioskInstallations/'+f.data.existingInstallationId);
  assert.equal(result.kind,'terminal');assert.equal(result.encryptedCredentials,undefined);
  assert.equal(next.id,old.id);assert.equal(next.stripeLocationId,old.stripeLocationId);
  assert.equal(next.stripeReaderType,old.stripeReaderType);assert.equal(next.stripeMode,old.stripeMode);
  assert.equal(next.slotCount,40);assert.equal(next.slotNumbers.length,40);
  assert.equal(next.billingOwner,'local_station_v1');assert.equal(next.checkoutExecution,'local');
});
for(const [name,change] of [
  ['payment underway',f=>{f.device.inventory.media.checkoutBusy=true;}],
  ['uncertain release',f=>{f.device.inventory.media.moduleControl.uncertain=true;}],
  ['assignment changing',f=>{f.device.pendingAssignment={stationId:'US8010'};}],
  ['stale inventory',f=>{f.device.inventoryAt=new Date(0);}],
  ['old APK',f=>{f.device.inventory.agentVersionCode=178;}],
  ['another assigned device',f=>{f.db.rows.set('phoneKioskAssignments/US8007',{stationId:'US8007',deviceId:'other'});}],
  ['unresolved server interaction',f=>{f.db.rows.set('kioskTerminalInteractions/pending',{stationId:'US8007',outcome:'pending'});}],
])test(name+' defers automatic migration without a station write',async()=>{
  const f=fixture();change(f);const before=structuredClone(f.kiosk);
  await assert.rejects(f.service({...f.data,phase:'prepare'},{}));
  assert.deepEqual(f.db.rows.get('kiosks/'+f.provisionId),before);
});
test('activation requires a prepared migration and stopped old controller',async()=>{
  const f=fixture();await assert.rejects(f.service({...f.data,phase:'commit',legacyStopped:true},{}));
  await f.service({...f.data,phase:'prepare'},{});
  f.device.inventory.media.moduleControl.automaticRecovery=true;
  await assert.rejects(f.service({...f.data,phase:'commit',legacyStopped:true},{}),/Stop the previous/);
});
test('a no-reader token loses authority when its enrolled device is removed or reassigned',async()=>{
  const installation={controllerOnly:true,id:'test',deviceId:'device',stationId:'US8007',provisionId:'id-test',moduleId:'123'};
  const db=new Db(),store=createFirestoreKioskTerminalStore(db);
  await assert.rejects(store.assertInstallationAuthority(installation));
  db.rows.set('phoneDevices/device',{enrollmentState:'enrolled',stationId:'US8008',localController:{installationId:'test'}});
  await assert.rejects(store.assertInstallationAuthority(installation));
});

for(const version of [undefined,null,'179','not-a-build',NaN])test('missing or malformed app version cannot migrate: '+version,async()=>{
  const f=fixture();f.device.inventory.agentVersionCode=version;
  await assert.rejects(f.service({...f.data,phase:'prepare'},{}));
  assert.equal(f.kiosk.hardware.localControllerMigration,undefined);
});
for(const method of ['card','qr','rfid'])test(method+' without its integration cannot become a free-button controller',async()=>{
  const f=fixture();f.kiosk.pricing={...f.kiosk.pricing,checkoutMethods:[method],cardCheckout:method==='card',offline:false};
  const before=structuredClone(f.kiosk);
  await assert.rejects(f.service({...f.data,phase:'prepare'},{}));
  assert.deepEqual(f.db.rows.get('kiosks/'+f.provisionId),before);
});
test('an unreturned legacy loan defers global migration; returned and locally owned loans are retained',async()=>{
  const f=fixture(),old={rentalStationid:'US8007',status:'rented',chargerid:'old-bank'};
  f.db.rows.set('rentals/old',old);
  await assert.rejects(f.service({...f.data,phase:'prepare'},{}),/original return path/);
  old.returnTime='2026-12-23T14:00:00Z';
  f.db.rows.set('rentals/local',{rentalStationid:'US8007',status:'rented',billingOwner:'local_station_v1'});
  await f.service({...f.data,phase:'prepare'},{});
  await f.service({...f.data,phase:'commit',legacyStopped:true},{});
  assert.deepEqual(f.db.rows.get('rentals/old'),old);
});
for(const [name,change] of [
 ['pricing',f=>{f.db.rows.get('kiosks/'+f.provisionId).pricing.buyprice=60;}],
 ['hardware',f=>{f.db.rows.get('kiosks/'+f.provisionId).hardware.serialPort='/dev/ttyS7';}],
 ['device key',f=>{f.device.inventory.commandEncryptionPublicKey='changed-key';}],
])test('a changed '+name+' between prepare and commit cannot activate the wrong prepared controller',async()=>{
  const f=fixture();await f.service({...f.data,phase:'prepare'},{});change(f);
  await assert.rejects(f.service({...f.data,phase:'commit',legacyStopped:true},{}));
  assert.equal(f.db.rows.get('kiosks/'+f.provisionId).hardware.checkoutExecution,'backend');
});
test('lost commit replies resume the same saved migration and encrypted credential',async()=>{
  const f=fixture();await f.service({...f.data,phase:'prepare'},{});
  const committed=await f.service({...f.data,phase:'commit',legacyStopped:true},{});
  const preparedAgain=await f.service({...f.data,phase:'prepare'},{});
  assert.equal(preparedAgain.state,'local');
  assert.deepEqual(await f.service({...f.data,phase:'commit',legacyStopped:true},{}),committed);
  assert.equal([...f.db.rows.keys()].filter(k=>k.startsWith('kioskInstallations/')).length,1);
});
test('a controller-only credential cannot request a payment-reader connection token',async()=>{
  const f=fixture();await f.service({...f.data,phase:'prepare'},{});
  await f.service({...f.data,phase:'commit',legacyStopped:true},{});
  const secret=f.issued().installationToken;
  const local=createLocalStationBackend({db:f.db,getStripeClient:()=>{throw Error('must never reach Stripe');}});
  await assert.rejects(local.handle({method:'POST',path:'/v1/terminal/connection-token',headers:{authorization:'Bearer '+secret,
    'x-chargerent-station':'US8007'},body:{}}),/payment reader/);
});
test('YYZ routes through Canada with signed device binding and requires a stopped controller on commit',async()=>{
  const calls=[],f=fixture({stationId:'CA8004',canadaRequest:async data=>{
    calls.push(data);return {...data,requestId:data.migration.requestId,state:data.migration.phase==='prepare'?'prepared':'local'};
  }});
  f.kiosk.info.country='CA';f.kiosk.hardware.type='CK48';f.kiosk.regionalBackend='canada';
  const result=await f.service({...f.data,phase:'prepare'},{});
  assert.equal(result.kind,'canada-qr');assert.equal(calls[0].deviceId,f.deviceId);
  f.device.inventory.media.moduleControl.state='ready';
  await assert.rejects(f.service({...f.data,phase:'commit',legacyStopped:true},{}),/Stop the previous/);
  assert.equal(calls.length,1);
  f.device.inventory.media.moduleControl.state='stopped';
  await f.service({...f.data,phase:'commit',legacyStopped:true},{});
  assert.equal(calls[1].migration.legacyStopped,true);
  f.device.terminal.enabled=true;
  await assert.rejects(f.service({...f.data,phase:'prepare'},{}),/Canadian QR controller/);
});
test('a Canadian response for another kiosk is rejected',async()=>{
  const f=fixture({stationId:'CA8004',canadaRequest:async()=>({stationId:'CA8008'})});
  f.kiosk.info.country='CA';f.kiosk.hardware.type='CK48';f.kiosk.regionalBackend='canada';
  await assert.rejects(f.service({...f.data,phase:'prepare'},{}),/did not match/);
});

test('standalone credentials use the production encryption envelope without an oversized configuration payload',async()=>{
  const crypto=require('node:crypto'),f=fixture();
  const {publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:3072});
  f.device.inventory.commandEncryptionPublicKey=publicKey.export({format:'der',type:'spki'}).toString('base64');
  const service=createAutomaticLocalController({db:f.db,now:()=>Date.parse('2026-12-23T15:00:00Z'),
    authenticate:async()=>({deviceId:f.deviceId,deviceRef:f.db.collection('phoneDevices').doc(f.deviceId),device:f.device})});
  await service({...f.data,phase:'prepare'},{});
  const response=await service({...f.data,phase:'commit',legacyStopped:true},{});
  assert.equal(response.encryptedCredentials.algorithm,'RSA-OAEP-256-MGF1-SHA1');
  assert.equal(response.configuration.installationToken,undefined);
  assert.equal(response.configuration.deviceId,f.deviceId);
});

test('an old offer cannot reserve a backend rental during or after local handover',async()=>{
  const f=fixture({native:true}),store=createFirestoreKioskTerminalStore(f.db);
  const interaction={id:'late-reservation',stationId:'US8007',provisionId:f.provisionId,installationId:f.data.existingInstallationId};
  const candidate={moduleId:f.moduleId,chargerSn:'12345678',slot:1};
  const reserve=()=>store.reserveInteraction(interaction,candidate,new Date('2026-12-23T15:01:00Z'),new Date('2026-12-23T15:00:00Z'),f.deviceId);
  await f.service({...f.data,phase:'prepare'},{});
  await assert.rejects(reserve(),/local controller/);
  await f.service({...f.data,phase:'commit',legacyStopped:true},{});
  await assert.rejects(reserve(),/local controller/);
  assert.equal(f.db.rows.has('kioskTerminalInteractions/late-reservation'),false);
});
