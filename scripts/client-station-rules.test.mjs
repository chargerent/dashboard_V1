import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp, deleteApp} from 'firebase/app';
import {getFirestore, connectFirestoreEmulator, getDoc, getDocs, doc, collection, query, where, setDoc, terminate} from 'firebase/firestore';

test('transferred station rules enforce the ownership boundary and protect private history', {skip: !process.env.FIRESTORE_EMULATOR_HOST}, async t => {
  const projectId = 'demo-client-station-workspace';
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  assert.match(host, /^(127\.0\.0\.1|localhost):\d+$/);
  const encode = value => typeof value === 'string' ? {stringValue: value} : typeof value === 'number' ? {integerValue: String(value)} : typeof value === 'boolean' ? {booleanValue: value} : {mapValue: {fields: Object.fromEntries(Object.entries(value).map(([key, child]) => [key, encode(child)]))}};
  const since = '2026-10-22T01:00:00.000Z';
  const seed = async (path, value) => {
    const response = await fetch(`http://${host}/v1/projects/${projectId}/databases/(default)/documents/${path}`, {method: 'PATCH', headers: {'Content-Type': 'application/json', Authorization: 'Bearer owner'}, body: JSON.stringify({fields: Object.fromEntries(Object.entries(value).map(([key, child]) => [key, encode(child)]))})});
    assert.equal(response.ok, true, await response.text());
  };
  await seed('kiosks/station-a', {stationid: 'US8012', info: {client: 'SECOND', rep: 'PARTNER'}, clientAssignment: {version: 1, assignedAt: since}});
  await seed('kioskAccess/US8012', {clientId: 'SECOND', repId: 'PARTNER', rentalSince: since, assignmentVersion: 1});
  await seed('rentals/old', {rentalStationid: 'US8012', rentalTime: '2026-10-01T00:00:00.000Z', status: 'returned', clientId: 'FIRST'});
  await seed('rentals/new', {rentalStationid: 'US8012', rentalTime: '2026-10-22T02:00:00.000Z', status: 'rented', clientId: 'SECOND'});
  await seed('rentalDashboardStats/US8012', {count: 99});
  await seed('kioskClientAssignments/station-a', {private: true});
  await seed('clientStationSettings/SECOND', {sections: {wifi: {name: 'fixture-only', password: 'fixture-only'}}});
  const apps = [];
  const client = claims => {
    const app = initializeApp({projectId}, `rules-${claims.sub}`); apps.push(app);
    const db = getFirestore(app), [hostname, port] = host.split(':');
    connectFirestoreEmulator(db, hostname, Number(port), {mockUserToken: claims});
    return db;
  };
  t.after(async () => {for (const app of apps) {await terminate(getFirestore(app)); await deleteApp(app);}});
  const newClient = client({sub: 'second', role: 'client', clientId: 'SECOND'});
  const formerClient = client({sub: 'first', role: 'client', clientId: 'FIRST'});
  const partner = client({sub: 'partner', role: 'partner', clientId: 'PARTNER'});
  const admin = client({sub: 'admin', role: 'admin'});
  assert.equal((await getDoc(doc(newClient, 'rentals/new'))).exists(), true);
  await assert.rejects(getDoc(doc(newClient, 'rentals/old')), {code: 'permission-denied'});
  await assert.rejects(getDocs(query(collection(newClient, 'rentals'), where('rentalStationid', '==', 'US8012'))), {code: 'permission-denied'});
  const bounded = await getDocs(query(collection(newClient, 'rentals'), where('rentalStationid', '==', 'US8012'), where('rentalTime', '>=', since)));
  assert.deepEqual(bounded.docs.map(item => item.id), ['new']);
  await assert.rejects(getDoc(doc(formerClient, 'kiosks/station-a')), {code: 'permission-denied'});
  await assert.rejects(getDoc(doc(formerClient, 'rentals/new')), {code: 'permission-denied'});
  await assert.rejects(getDoc(doc(newClient, 'rentalDashboardStats/US8012')), {code: 'permission-denied'});
  assert.equal((await getDoc(doc(partner, 'rentals/old'))).exists(), true);
  assert.equal((await getDoc(doc(admin, 'rentals/old'))).exists(), true);
  assert.equal((await getDoc(doc(admin, 'rentalDashboardStats/US8012'))).exists(), true);
  for (const db of [newClient, formerClient, partner, admin]) await assert.rejects(getDoc(doc(db, 'kioskClientAssignments/station-a')), {code: 'permission-denied'});
  for (const db of [newClient, formerClient, partner, admin]) {
    await assert.rejects(getDoc(doc(db, 'clientStationSettings/SECOND')), {code: 'permission-denied'});
    await assert.rejects(setDoc(doc(db, 'clientStationSettings/SECOND'), {sections: {}}), {code: 'permission-denied'});
  }
  await assert.rejects(setDoc(doc(newClient, 'kiosks/station-a'), {info: {client: 'HACK'}}), {code: 'permission-denied'});
});
