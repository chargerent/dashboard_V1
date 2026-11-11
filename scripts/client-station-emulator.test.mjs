import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import workspace from '../functions/clientStationWorkspace.js';

test('real Firestore transactions admit one concurrent transfer and reject an old settings snapshot', {skip: !process.env.FIRESTORE_EMULATOR_HOST}, async t => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^(127\.0\.0\.1|localhost):\d+$/);
  const require = createRequire(new URL('../functions/package.json', import.meta.url));
  const adminSdk = require('firebase-admin');
  const app = adminSdk.initializeApp({projectId: 'demo-client-station-workspace'}, 'client-transfer-transactions');
  t.after(() => app.delete());
  const db = app.firestore();
  class HttpsError extends Error {constructor(code, message) {super(message); this.code = code;}}
  const admin = {isAdmin: true, uid: 'fixture-admin'};
  const kioskRef = db.collection('kiosks').doc('transaction-fixture');
  await db.collection('kioskClientAssignments').doc('transaction-fixture').delete();
  await db.collection('kioskAccess').doc('US8999').delete();
  await kioskRef.set({stationid: 'US8999', provisionid: 'transaction-fixture', info: {client: 'TX-FIRST', rep: 'TX-PARTNER'}, hardware: {type: 'CK48'}, pricing: {dailyprice: 5}, ui: {}});
  await db.collection('users').doc('tx-second').set({clientId: 'TX-SECOND'});
  await db.collection('users').doc('tx-third').set({clientId: 'TX-THIRD'});
  await db.collection('server').doc('clientStationWorkspace').set({mediaClientTransfers: 1, rentalOwnershipRules: 1});
  const service = workspace.createClientStationWorkspace({db, HttpsError, isV2: () => true, canEdit: auth => auth.isAdmin});
  const snapshot = await service.read({stationid: 'US8999'}, admin);
  const results = await Promise.allSettled(['TX-SECOND', 'TX-THIRD'].map(clientId => service.assign({stationid: 'US8999', clientId,
    expectedClientId: 'TX-FIRST', expectedAssignmentVersion: 0, confirmed: true}, admin)));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = results.find(result => result.status === 'rejected');
  assert.equal(rejected.reason.code, 'aborted');
  const current = (await kioskRef.get()).data();
  assert.equal(current.clientAssignment.version, 1);
  assert.equal((await db.collection('kioskAccess').doc('US8999').get()).data().clientId, current.info.client);
  assert.equal((await db.collection('kioskClientAssignments').doc('transaction-fixture').get()).data().history.length, 1);
  await assert.rejects(db.runTransaction(tx => service.validateSave(tx, current, {section: 'pricing', kiosk: {pricing: {dailyprice: 10}},
    expectedClientId: 'TX-FIRST', expectedAssignmentVersion: 0, expectedSectionHash: snapshot.sectionHashes.pricing}, admin)), {code: 'aborted'});
  const index = readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  assert.ok(index.includes('clientStationWorkspace.validateSave(transaction, liveKiosk, data, authState)'));
});

test('real Firestore shared saves are atomic, retain unique fields, and reject concurrent membership and settings changes', {skip: !process.env.FIRESTORE_EMULATOR_HOST}, async t => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^(127\.0\.0\.1|localhost):\d+$/);
  const require = createRequire(new URL('../functions/package.json', import.meta.url));
  const adminSdk = require('firebase-admin');
  const app = adminSdk.initializeApp({projectId: 'demo-client-station-workspace'}, 'client-shared-transactions');
  t.after(() => app.delete());
  const db = app.firestore();
  class HttpsError extends Error {constructor(code, message) {super(message); this.code = code;}}
  const admin = {isAdmin: true, uid: 'fixture-admin'};
  const service = workspace.createClientStationWorkspace({db, HttpsError, isV2: kiosk => kiosk.hardware?.type === 'CK48', canEdit: auth => auth.isAdmin});
  const refs = ['shared-a', 'shared-b'].map(id => db.collection('kiosks').doc(id));
  await db.collection('clientStationSettings').doc('SHARED-CLIENT').delete();
  for (let index = 0; index < refs.length; index++) await refs[index].set({stationid: `US89${index}1`, provisionid: refs[index].id,
    info: {client: 'SHARED-CLIENT', place: index ? 'SOUTH' : 'NORTH'}, hardware: {type: 'CK48', sn: `TERMINAL-${index}`, gateway: 'P68'}, pricing: {dailyprice: 5}});
  const initial = await service.readClient({clientId: 'SHARED-CLIENT'}, admin);
  const save = (snapshot, price) => service.saveClient({clientId: 'SHARED-CLIENT', section: 'pricing', expectedMembershipHash: snapshot.membershipHash,
    expectedSectionHash: snapshot.sectionHashes.pricing, kiosk: {pricing: {dailyprice: price}, hardware: {gateway: 'STRIPE', gatewayoptions: 'FULLPRICE', sn: 'DO NOT COPY'}}}, admin);
  const saves = await Promise.allSettled([save(initial, 12), save(initial, 13)]);
  assert.equal(saves.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(saves.find(result => result.status === 'rejected').reason.code, 'aborted');
  const current = await Promise.all(refs.map(async ref => (await ref.get()).data()));
  assert.equal(current[0].pricing.dailyprice, current[1].pricing.dailyprice);
  assert.deepEqual(current.map(kiosk => kiosk.info.place), ['NORTH', 'SOUTH']);
  assert.deepEqual(current.map(kiosk => kiosk.hardware.sn), ['TERMINAL-0', 'TERMINAL-1']);
  assert.equal(current[0].hardware.gateway, 'STRIPE'); assert.equal(current[0].pricing.gateway, undefined);
  const snapshot = await service.readClient({clientId: 'SHARED-CLIENT'}, admin);
  await refs[1].update({'info.client': 'SHARED-OTHER'});
  await assert.rejects(save(snapshot, 99), {code: 'aborted'});
  assert.equal((await refs[0].get()).data().pricing.dailyprice, current[0].pricing.dailyprice);
});
