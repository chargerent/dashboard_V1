import {normalizeKioskData} from '../src/utils/helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import workspace from '../functions/clientStationWorkspace.js';
import {RENTAL_STATION_QUERY_BATCH_SIZE, batchRentalStationIds, stationRentalScopes, isClientWorkspaceStation} from '../src/utils/clientStationWorkspace.js';
const {createClientStationWorkspace, sectionHash, stationAtRentalTime} = workspace;
const source = readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
const authSource = source.slice(source.indexOf('function hasStationEditFeature('), source.indexOf('const clientStationWorkspace ='));
const canEdit = new Function(`${authSource}; return canEditKiosk;`)();
const handlerSource = source.slice(source.indexOf('async function kioskUpdateSectionImpl('), source.indexOf('async function kioskUpdateSlotLockImpl('));
const admin = {isAdmin: true, uid: 'fixture-admin', profile: {username: 'fixture-admin'}};
const editor = {isAdmin: false, uid: 'fixture-editor', profile: {clientId: 'FIRST', commands: {edit: true}}};
const get = (value, path) => path.split('.').reduce((parent, key) => parent?.[key], value);
const clone = structuredClone;
const merge = (a, b) => {
  const next = clone(a);
  for (const [key, value] of Object.entries(b)) next[key] = value && typeof value === 'object' && !Array.isArray(value) && next[key] && typeof next[key] === 'object' ? merge(next[key], value) : clone(value);
  return next;
};
class HttpsError extends Error {constructor(code, message) {super(message); this.code = code;}}

function harness({prepareShared} = {}) {
  const rows = new Map([
    ['kiosks/provision-a', {stationid: 'US8012', provisionid: 'provision-a', info: {client: 'FIRST', clientId: 'FIRST', clientUid: 'old-auth', rep: 'PARTNER', place: 'LOBBY', location: 'HALL'}, wifi: {name: 'fixture-wifi'}, pricing: {dailyprice: 5, authamount: 50, taxrate: 7}, hardware: {type: 'CK48', gateway: 'STRIPE', checkoutExecution: 'local', billingOwner: 'local_station_v1'}, ui: {mode: 'media', colors: {bcolor1: '#123456'}, profileSections: {chargerentApp: {profileId: 'first', releaseId: 'first-2'}}}, uiProfileId: 'first', admin: {masked: 'keep'}, paymentTerminal: {accountId: 'fixture-account'}}],
    ['server/clientStationWorkspace', {mediaClientTransfers: 1, rentalOwnershipRules: 1}],
    ['users/destination', {clientId: 'SECOND'}], ['users/source', {clientId: 'FIRST'}],
    ['rentals/previous', {rentalStationid: 'US8012', rentalTime: '2026-10-01T00:00:00.000Z', totalCharged: 5, billingOwner: 'local_station_v1'}],
  ]);
  const writes = [];
  let clock = '2026-10-22T01:00:00.000Z';
  const ref = path => ({path, id: path.split('/').at(-1), get: async () => ({ref: ref(path), id: path.split('/').at(-1), exists: rows.has(path), data: () => clone(rows.get(path))})});
  const collection = (name, filters = [], count = Infinity) => ({
    doc: id => ref(`${name}/${id}`), where: (field, operator, value) => collection(name, [...filters, {field, operator, value}], count), limit: max => collection(name, filters, max),
    get: async () => {
      const docs = [];
      for (const [path, value] of rows) if (path.startsWith(`${name}/`) && filters.every(filter => get(value, filter.field) === filter.value) && docs.length < count) docs.push(await ref(path).get());
      return {docs, empty: docs.length === 0};
    },
  });
  const db = {collection, runTransaction: async callback => {
    const pending = []; let writing = false;
    const result = await callback({get: async target => {assert.equal(writing, false); return target.get();},
      set: (target, data, options) => {writing = true; pending.push({target, data, merge: options?.merge});},
      update: (target, data) => {writing = true; pending.push({target, data, update: true});}});
    for (const item of pending) {rows.set(item.target.path, item.merge ? merge(rows.get(item.target.path), item.data) : item.update ? {...rows.get(item.target.path), ...clone(item.data)} : clone(item.data)); writes.push(item.target.path);}
    return result;
  }};
  const isV2 = kiosk => kiosk.hardware?.type === 'CK48';
  const service = createClientStationWorkspace({db, HttpsError, isV2, canEdit, prepareShared, now: () => clock});
  const deps = {db, functions: {https: {HttpsError}}, clientStationWorkspace: service, canEditKiosk: canEdit,
    isNewSchemaKioskDocument: isV2, normalizeStationId: value => String(value || '').trim().toUpperCase(), clonePlain: clone,
    normalizeKioskInfoForSchema: value => value, normalizeMarketingOptions: value => value, normalizeMediaOptions: value => value,
    hasAddressChanged: () => false, geocodeKioskAddress: () => null,
    recalculateKioskTotals: kiosk => ({chargers: [], ...kiosk}), console: {info() {}, warn() {}, error() {}},
  };
  const save = new Function(...Object.keys(deps), `${handlerSource}; return kioskUpdateSectionImpl;`)(...Object.values(deps));
  const kiosk = () => rows.get('kiosks/provision-a');
  const move = (extra = {}, auth = admin) => service.assign({stationid: kiosk().stationid, clientId: 'SECOND', expectedClientId: kiosk().info.client, expectedAssignmentVersion: kiosk().clientAssignment?.version || 0, confirmed: true, ...extra}, auth);
  return {rows, writes, db, service, save, kiosk, move, setClock: time => {clock = time;}};
}

test('workspace opening is read-only and section hashes are order independent', async () => {
  const h = harness(); const result = await h.service.read({stationid: 'US8012'}, editor);
  assert.equal(result.assignmentVersion, 0); assert.equal(h.writes.length, 0);
  assert.equal(sectionHash({a: 1, b: {c: 2, d: 3}}), sectionHash({b: {d: 3, c: 2}, a: 1}));
});

test('V1 and managed phones stay excluded while an explicitly bound integrated app qualifies', async () => {
  const h = harness(); h.kiosk().hardware.type = 'CK50';
  await assert.rejects(h.service.read({stationid: 'US8012'}, admin), /Only V2/);
  h.rows.set('phoneKioskAssignments/US8012', {stationId: 'US8012', deviceId: 'app'});
  h.rows.set('phoneDevices/app', {stationId: 'US8012', deviceKind: 'managed_phone'});
  await assert.rejects(h.service.read({stationid: 'US8012'}, admin), /Only V2/);
  h.rows.get('phoneDevices/app').deviceKind = 'integrated_kiosk';
  assert.equal((await h.service.read({stationid: 'US8012'}, admin)).kiosk.hardware.type, 'CK50');
  h.rows.get('phoneDevices/app').deviceKind = 'managed_phone';
  h.rows.get('phoneDevices/app').inventory = {deviceKind: 'integrated_kiosk'};
  await assert.rejects(h.service.read({stationid: 'US8012'}, admin), /Only V2/);
  await assert.rejects(h.move(), /Only V2/);
  assert.equal(h.writes.length, 0);
  assert.equal(isClientWorkspaceStation({stationid: 'US0118', hardware: {type: 'CK50'}}), false);
  assert.equal(isClientWorkspaceStation({stationid: 'US0118'}, {deviceKind: 'integrated_kiosk'}), true);
});

test('transfer is admin-only, explicitly confirmed, and checks the current owner and revision', async () => {
  const h = harness(), before = clone(h.rows);
  for (const [data, auth, code] of [[{}, editor, 'permission-denied'], [{confirmed: false}, admin, 'failed-precondition'], [{expectedClientId: 'OTHER'}, admin, 'aborted'], [{expectedAssignmentVersion: 10}, admin, 'aborted']]) {
    await assert.rejects(h.move(data, auth), {code}); assert.deepEqual(h.rows, before);
  }
});

test('transfer preserves pricing, hardware, terminal ownership, device bindings and historical rentals', async () => {
  const h = harness(), before = clone(h.kiosk()), rental = clone(h.rows.get('rentals/previous'));
  h.rows.set('phoneKioskAssignments/US8012', {deviceId: 'app', stationId: 'US8012'});
  const result = await h.move();
  assert.equal(result.kiosk.info.client, 'SECOND'); assert.equal(result.kiosk.info.clientId, 'SECOND');
  assert.equal(result.kiosk.info.clientUid, undefined); assert.equal(result.kiosk.info.rep, 'PARTNER');
  for (const key of ['pricing', 'hardware', 'wifi', 'admin', 'paymentTerminal']) assert.deepEqual(result.kiosk[key], before[key]);
  assert.deepEqual(h.rows.get('rentals/previous'), rental);
  assert.deepEqual(h.rows.get('phoneKioskAssignments/US8012'), {deviceId: 'app', stationId: 'US8012'});
  assert.equal(result.kiosk.ui.profileSections, undefined); assert.equal(result.kiosk.uiProfileId, '');
  assert.deepEqual(result.kiosk.ui.colors, before.ui.colors);
  assert.equal(result.kiosk.clientAssignment.history, undefined, 'former client details are server-only');
  assert.equal(h.rows.get('kioskClientAssignments/provision-a').history[0].info.client, 'FIRST');
  assert.deepEqual(h.rows.get('kioskAccess/US8012'), {stationId: 'US8012', kioskDocId: 'provision-a', clientId: 'SECOND', repId: 'PARTNER', repIds: ['PARTNER'], rentalSince: '2026-10-22T01:00:00.000Z', assignmentVersion: 1});
  assert.deepEqual(h.writes.sort(), ['kioskAccess/US8012', 'kioskClientAssignments/provision-a', 'kiosks/provision-a']);
});

test('missing, duplicated, unknown-target and stale app assignments cannot move a station', async () => {
  const h = harness();
  await assert.rejects(h.move({clientId: 'MISSING'}), {code: 'not-found'});
  h.rows.set('kiosks/duplicate', clone(h.kiosk()));
  await assert.rejects(h.move(), /duplicated/); h.rows.delete('kiosks/duplicate');
  h.kiosk().hardware.type = 'CK50'; h.rows.set('phoneKioskAssignments/US8012', {stationId: 'US8012', deviceId: 'app'});
  h.rows.set('phoneDevices/app', {stationId: 'OTHER-STATION', deviceKind: 'integrated_kiosk'});
  await assert.rejects(h.move(), /Only V2/); assert.equal(h.writes.length, 0);
});

test('unassigned stations can be added and a repeated same-client assignment is a no-op', async () => {
  const h = harness(); h.kiosk().info = {place: 'WAREHOUSE'};
  const assigned = await h.move({expectedClientId: '', confirmed: false}); assert.equal(assigned.kiosk.info.client, 'SECOND');
  const writes = h.writes.length;
  assert.equal((await h.move()).unchanged, true); assert.equal(h.writes.length, writes);
});

test('multiple transfers retain the original client and publication for legacy receipt times', async () => {
  const h = harness(); await h.move(); h.setClock('2026-10-23T00:00:00.000Z'); await h.move({clientId: 'FIRST'});
  const kiosk = {...h.kiosk(), clientAssignment: {...h.kiosk().clientAssignment, history: h.rows.get('kioskClientAssignments/provision-a').history}};
  const first = stationAtRentalTime(kiosk, {rentalTime: '2026-10-01T00:00:00.000Z'});
  assert.equal(first.info.client, 'FIRST'); assert.equal(first.ui.profileSections.chargerentApp.releaseId, 'first-2');
  assert.equal(stationAtRentalTime(kiosk, {rentalTime: '2026-10-22T05:00:00.000Z'}).info.client, 'SECOND');
  assert.equal(stationAtRentalTime(kiosk, {rentalTime: '2026-10-24T00:00:00.000Z'}).info.client, 'FIRST');
  assert.equal(stationAtRentalTime(kiosk, {}), null, 'unknown dates never guess the new owner');
  await assert.rejects(h.move({expectedClientId: 'FIRST', expectedAssignmentVersion: 0}), {code: 'aborted'});
});

test('actual section handler saves only the reviewed section and preserves Location on a Place edit', async () => {
  const h = harness(), read = await h.service.read({stationid: 'US8012'}, editor);
  const before = clone(h.kiosk());
  const result = await h.save({stationid: 'US8012', section: 'info', expectedClientId: 'FIRST', expectedAssignmentVersion: 0, expectedSectionHash: read.sectionHashes.info,
    kiosk: {info: {...read.kiosk.info, place: 'NEW PLACE'}, pricing: {dailyprice: 999}}}, editor);
  assert.equal(result.kiosk.info.place, 'NEW PLACE'); assert.equal(result.kiosk.info.location, 'HALL');
  assert.deepEqual(result.kiosk.pricing, before.pricing); assert.deepEqual(result.kiosk.ui, before.ui);
  assert.equal(result.sectionHashes.info, sectionHash(result.kiosk.info));
});

test('actual save handler rejects concurrent changes without writing, including old-client drafts after a move', async () => {
  const h = harness(), read = await h.service.read({stationid: 'US8012'}, editor);
  const data = {stationid: 'US8012', section: 'info', expectedClientId: 'FIRST', expectedAssignmentVersion: 0, expectedSectionHash: read.sectionHashes.info, kiosk: {info: {...read.kiosk.info, place: 'MY DRAFT'}}};
  h.kiosk().info.place = 'OTHER EDITOR';
  await assert.rejects(h.save(data, editor), {code: 'aborted'}); assert.equal(h.writes.length, 0);
  await h.move(); const writes = h.writes.length;
  await assert.rejects(h.save(data, admin), {code: 'failed-precondition'}); assert.equal(h.writes.length, writes);
});

test('client changes cannot bypass the popup through the old info endpoint and editors cannot change partner scope', async () => {
  const h = harness();
  await assert.rejects(h.save({stationid: 'US8012', section: 'info', kiosk: {info: {...h.kiosk().info, client: 'SECOND'}}}, admin), /Use Change client/);
  await assert.rejects(h.save({stationid: 'US8012', section: 'info', kiosk: {info: {...h.kiosk().info, rep: 'EVIL'}}}, editor), {code: 'permission-denied'});
  assert.equal(h.writes.length, 0);
});

test('partner editing follows managing partner scope and does not borrow ordinary client ownership', () => {
  const kiosk = {info: {client: 'FIRST', rep: 'PARTNER'}};
  assert.equal(canEdit(editor, kiosk), true);
  assert.equal(canEdit({...editor, profile: {...editor.profile, role: 'partner'}}, kiosk), false);
  assert.equal(canEdit({...editor, profile: {...editor.profile, role: 'partner', clientId: 'PARTNER'}}, kiosk), true);
  assert.equal(canEdit({...editor, profile: {...editor.profile, commands: {}}}, kiosk), false);
});

test('rental scopes separate ownership boundaries, preserve admin and partner history, and apply period bounds', () => {
  const stations = [{stationid: 'US8012', clientAssignment: {assignedAt: '2026-10-22T01:00:00.000Z'}}, {stationid: 'US8013'}];
  assert.deepEqual(stationRentalScopes(['US8012', 'US8013'], stations, {}, '2026-10-01T00:00:00.000Z'), [
    {stationIds: ['US8012'], since: '2026-10-22T01:00:00.000Z'}, {stationIds: ['US8013'], since: '2026-10-01T00:00:00.000Z'},
  ]);
  for (const user of [{isAdmin: true}, {role: 'partner'}]) assert.deepEqual(stationRentalScopes(['US8012', 'US8013'], stations, user), [{stationIds: ['US8012', 'US8013'], since: ''}]);
});

test('rental scopes stay below the Firestore rules lookup budget without losing stations', () => {
  const stationIds = Array.from({length: 21}, (_, index) => `CA${String(index + 1).padStart(4, '0')}`);
  const scopes = stationRentalScopes(stationIds, stationIds.map(stationid => ({stationid})), {role: 'partner'});
  const expandedStationIds = Array.from({length: 50}, (_, index) => `US${String(index + 1).padStart(4, '0')}`);
  const expandedBatches = batchRentalStationIds(expandedStationIds);

  assert.equal(RENTAL_STATION_QUERY_BATCH_SIZE, 8);
  assert.deepEqual(batchRentalStationIds(stationIds).map(batch => batch.length), [8, 8, 5]);
  assert.deepEqual(scopes.map(scope => scope.stationIds.length), [8, 8, 5]);
  assert.deepEqual(scopes.flatMap(scope => scope.stationIds), stationIds);
  assert.ok(scopes.every(scope => scope.since === ''));
  assert.deepEqual(expandedBatches.map(batch => batch.length), [8, 8, 8, 8, 8, 8, 2]);
  assert.deepEqual(expandedBatches.flat(), expandedStationIds);
});

test('dashboard normalization retains the transfer boundary and app eligibility', () => {
  const kiosk = normalizeKioskData([{stationid: 'US8012', info: {client: 'SECOND'}, clientAssignment: {version: 2, assignedAt: '2026-10-22T01:00:00.000Z'}, profileCapabilities: {chargerentApp: true}}])[0];
  assert.equal(kiosk.clientAssignment.version, 2);
  assert.equal(kiosk.clientAssignment.assignedAt, '2026-10-22T01:00:00.000Z');
  assert.equal(kiosk.profileCapabilities.chargerentApp, true);
});

test('transfers fail closed until media and rental ownership rules have both been verified', async () => {
  const h = harness(); h.rows.delete('server/clientStationWorkspace');
  await assert.rejects(h.move(), /matching media service/); assert.equal(h.writes.length, 0);
  h.rows.set('server/clientStationWorkspace', {mediaClientTransfers: 1});
  await assert.rejects(h.move(), /matching media service/); assert.equal(h.writes.length, 0);
});

function addClientFleet(h) {
  h.rows.set('kiosks/provision-b', {stationid: 'US8013', provisionid: 'provision-b', info: {client: 'FIRST', rep: 'PARTNER', place: 'SOUTH', location: 'OTHER OLD LOCATION'}, hardware: {type: 'CK48', sn: 'TERMINAL-B', cpu: 'CPU-B', modules: 3, gateway: 'P68'}, pricing: {dailyprice: 6, phoneCheckout: false}, wifi: {name: 'old-south'}, paymentTerminal: {accountId: 'B'}});
  h.kiosk().hardware.sn = 'TERMINAL-A'; h.kiosk().hardware.cpu = 'CPU-A';
  h.rows.set('kiosks/legacy-v1', {stationid: 'US0118', info: {client: 'FIRST', place: 'V1'}, hardware: {type: 'CK50'}, pricing: {dailyprice: 1}});
  h.rows.set('kiosks/other-client', {stationid: 'US8015', info: {client: 'SECOND'}, hardware: {type: 'CK48'}, pricing: {dailyprice: 9}});
}
const saveClient = (h, snapshot, section, patch = {}, auth = admin) => h.service.saveClient({clientId: snapshot.clientId, section,
  expectedMembershipHash: snapshot.membershipHash, expectedSectionHash: snapshot.sectionHashes[section], kiosk: {...snapshot.kiosk, ...patch}}, auth);
const saveAddress = (h, snapshot, info = {}, useClientDefaults = false, auth = editor) => h.save({stationid: snapshot.kiosk.stationid,
  section: 'info', locationOnly: true, useClientDefaults, expectedSectionHash: snapshot.sectionHashes.info,
  expectedClientId: snapshot.kiosk.info.client, expectedAssignmentVersion: snapshot.assignmentVersion,
  expectedLocationHash: snapshot.clientLocation.overrideHash, expectedDefaultsHash: snapshot.clientLocation.defaultsHash, kiosk: {info}}, auth);

test('client Info supplies address defaults while distinct station addresses and Wi-Fi remain independent', async () => {
  const h = harness(); addClientFleet(h);
  h.kiosk().info.address = '1 North Street'; h.kiosk().info.city = 'NORTH';
  h.rows.get('kiosks/provision-b').info.address = '2 South Street'; h.rows.get('kiosks/provision-b').info.city = 'SOUTH';
  const snapshot = await h.service.readClient({clientId: 'FIRST'}, editor);
  await saveClient(h, snapshot, 'info', {info: {...snapshot.kiosk.info, address: '4 Client Street', city: 'CLIENT CITY', account: 'Shared account'}}, editor);
  assert.equal(h.kiosk().info.address, '4 Client Street'); assert.equal(h.rows.get('kiosks/provision-b').info.address, '2 South Street');
  assert.equal(h.kiosk().clientSettingsOverrides.location, null);
  assert.equal(h.rows.get('kiosks/provision-b').clientSettingsOverrides.location.address, '2 South Street');
  const station = await h.service.read({stationid: 'US8012'}, editor);
  await h.save({stationid: 'US8012', section: 'info', locationOnly: true, expectedClientId: 'FIRST', expectedAssignmentVersion: 0,
    expectedSectionHash: station.sectionHashes.info, kiosk: {info: {address: '3 Updated Street', city: 'NEW CITY', autoGeocode: false, lat: 30, lon: -80}}}, editor);
  assert.equal(h.kiosk().info.address, '3 Updated Street'); assert.equal(h.kiosk().info.client, 'FIRST'); assert.equal(h.kiosk().info.rep, 'PARTNER');
  assert.equal(h.rows.get('kiosks/provision-b').info.city, 'SOUTH');
  const current = await h.service.read({stationid: 'US8012'}, editor);
  await assert.rejects(h.save({stationid: 'US8012', section: 'info', locationOnly: true, expectedClientId: 'FIRST', expectedAssignmentVersion: 0,
    expectedSectionHash: current.sectionHashes.info, kiosk: {info: {client: 'SECOND'}}}, editor), {code: 'invalid-argument'});
  h.rows.set('clientStationSettings/SECOND', {sections: {info: {address: 'OLD CLIENT ADDRESS', location: 'OLD LOCATION'}, wifi: {name: 'OLD CLIENT WIFI'}}});
  await h.move();
  assert.equal(h.kiosk().info.address, '3 Updated Street'); assert.equal(h.kiosk().wifi.name, 'fixture-wifi');
});

test('client address followers update, kiosk overrides persist, and reset follows the latest defaults without changing Place or pricing', async () => {
  const h = harness(); addClientFleet(h);
  h.rows.get('kiosks/provision-b').info.location = 'HALL';
  h.kiosk().clientSettingsOverrides = {pricing: {dailyprice: 25}};
  const defaults = async address => {
    const snapshot = await h.service.readClient({clientId: 'FIRST'}, editor);
    return saveClient(h, snapshot, 'info', {info: {...snapshot.kiosk.info, address, city: 'CLIENT CITY', autoGeocode: false}}, editor);
  };
  await defaults('1 Client Street');
  assert.equal(h.rows.get('clientStationSettings/FIRST').locationDefaultsVersion, 1);
  assert.equal(h.rows.get('kiosks/provision-b').info.address, '1 Client Street', 'missing address fields inherit the client default');
  assert.equal(h.rows.get('kiosks/provision-b').clientSettingsOverrides.location, null);
  let station = await h.service.read({stationid: 'US8012'}, editor);
  await saveAddress(h, station, {address: '2 Kiosk Street', city: 'KIOSK CITY', autoGeocode: false, lat: 30, lon: -80});
  await defaults('3 Client Street');
  assert.equal(h.kiosk().info.address, '2 Kiosk Street'); assert.equal(h.kiosk().info.lat, 30);
  assert.equal(h.rows.get('kiosks/provision-b').info.address, '3 Client Street');
  assert.equal((await h.service.readClient({clientId: 'FIRST'}, editor)).kiosk.info.address, '3 Client Street', 'the first kiosk override cannot become the default editor value');
  station = await h.service.read({stationid: 'US8012'}, editor);
  await saveAddress(h, station, {}, true);
  assert.equal(h.kiosk().info.address, '3 Client Street'); assert.equal(h.kiosk().clientSettingsOverrides.location, null);
  await defaults('4 Client Street');
  assert.equal(h.kiosk().info.address, '4 Client Street');
  assert.equal(h.kiosk().info.place, 'LOBBY'); assert.equal(h.kiosk().wifi.name, 'fixture-wifi');
  assert.deepEqual(h.kiosk().clientSettingsOverrides.pricing, {dailyprice: 25});
});

test('address overrides reject stale defaults, metadata-only edits, ownership changes and non-location fields', async () => {
  const h = harness();
  let client = await h.service.readClient({clientId: 'FIRST'}, editor);
  await saveClient(h, client, 'info', {info: {...client.kiosk.info, address: '1 Client Street'}}, editor);
  let station = await h.service.read({stationid: 'US8012'}, editor);
  await saveAddress(h, station, {address: '2 Kiosk Street'});
  const staleDefaults = await h.service.read({stationid: 'US8012'}, editor);
  client = await h.service.readClient({clientId: 'FIRST'}, editor);
  await saveClient(h, client, 'info', {info: {...client.kiosk.info, address: '3 Client Street'}}, editor);
  let writes = h.writes.length;
  await assert.rejects(saveAddress(h, staleDefaults, {}, true), /Client address defaults changed/);
  assert.equal(h.writes.length, writes);
  station = await h.service.read({stationid: 'US8012'}, editor);
  await saveAddress(h, station, {}, true);
  const beforeOverride = await h.service.read({stationid: 'US8012'}, editor);
  await saveAddress(h, beforeOverride, {address: '3 Client Street'});
  writes = h.writes.length;
  await assert.rejects(saveAddress(h, beforeOverride, {}, true), /address override changed/);
  station = await h.service.read({stationid: 'US8012'}, editor);
  for (const info of [{account: 'NOT LOCATION'}, {lat: 91}, {lon: -181}]) await assert.rejects(saveAddress(h, station, info), {code: 'invalid-argument'});
  await assert.rejects(saveAddress(h, station, {address: 'Forbidden'}, false, {...editor, profile: {...editor.profile, clientId: 'OTHER'}}), {code: 'permission-denied'});
  assert.equal(h.writes.length, writes);
  await h.move();
  await assert.rejects(saveAddress(h, station, {address: 'Old owner draft'}, false, admin), /client assignment changed/);
});

test('new assignments inherit an enabled client address only when their physical location is unset', async () => {
  for (const physical of [false, true]) {
    const h = harness();
    h.kiosk().info = {client: 'FIRST', rep: 'PARTNER', place: 'KEEP PLACE', ...(physical ? {address: 'Physical Street', location: 'EXISTING VENUE'} : {})};
    h.rows.set('clientStationSettings/SECOND', {locationDefaultsVersion: 1, sections: {info: {address: 'Client Street', city: 'CLIENT CITY', location: 'CLIENT VENUE'}}});
    const result = await h.move();
    assert.equal(result.kiosk.info.address, physical ? 'Physical Street' : 'Client Street');
    assert.equal(result.kiosk.info.place, 'KEEP PLACE');
    assert.equal(Boolean(result.kiosk.clientSettingsOverrides.location), physical);
    assert.deepEqual(h.kiosk().clientSettingsOverrides, result.kiosk.clientSettingsOverrides);
  }
});

test('client address geocoding runs once and preserves coordinates on custom kiosk addresses', async () => {
  const calls = [];
  const h = harness({prepareShared: async (kiosk, sections, autoGeocode) => {
    calls.push({sections, autoGeocode});
    return autoGeocode ? {...kiosk, info: {...kiosk.info, lat: 40, lon: -70}} : kiosk;
  }});
  addClientFleet(h);
  h.rows.get('kiosks/provision-b').info = {client: 'FIRST', rep: 'PARTNER', location: 'OTHER VENUE', address: 'Custom Street', autoGeocode: false, lat: 20, lon: -90};
  const snapshot = await h.service.readClient({clientId: 'FIRST'}, editor);
  await saveClient(h, snapshot, 'info', {info: {...snapshot.kiosk.info, address: 'Client Street', autoGeocode: true}}, editor);
  assert.equal(calls.filter(call => call.autoGeocode).length, 1);
  assert.equal(h.kiosk().info.lat, 40); assert.equal(h.kiosk().info.lon, -70);
  assert.equal(h.rows.get('kiosks/provision-b').info.lat, 20); assert.equal(h.rows.get('kiosks/provision-b').info.lon, -90);
});

const overrideStation = async (h, snapshot, pricing, useClientDefaults = false, auth = editor) => h.service.saveStationPricing({stationid: snapshot.kiosk.stationid,
  expectedClientId: snapshot.kiosk.info.client || snapshot.kiosk.info.clientId, expectedAssignmentVersion: snapshot.assignmentVersion,
  expectedOverrideHash: snapshot.clientPricing.overrideHash, expectedDefaultsHash: snapshot.clientPricing.defaultsHash, pricing, useClientDefaults}, auth);

test('station pricing overrides survive later client saves and restoring defaults uses the latest client pricing', async () => {
  const h = harness(); addClientFleet(h);
  let defaults = await h.service.readClient({clientId: 'FIRST'}, editor);
  await saveClient(h, defaults, 'pricing', {pricing: {...defaults.kiosk.pricing, dailyprice: 10}}, editor);
  let station = await h.service.read({stationid: 'US8012'}, editor);
  await overrideStation(h, station, {...station.kiosk.pricing, dailyprice: 22});
  assert.equal(h.kiosk().pricing.dailyprice, 22);
  defaults = await h.service.readClient({clientId: 'FIRST'}, editor);
  assert.equal(defaults.kiosk.pricing.dailyprice, 10);
  await saveClient(h, defaults, 'pricing', {pricing: {...defaults.kiosk.pricing, dailyprice: 15}}, editor);
  assert.equal(h.kiosk().pricing.dailyprice, 22); assert.equal(h.rows.get('kiosks/provision-b').pricing.dailyprice, 15);
  assert.equal(h.rows.get('clientStationSettings/FIRST').sections.pricing.pricing.dailyprice, 15);
  station = await h.service.read({stationid: 'US8012'}, editor);
  await overrideStation(h, station, null, true);
  assert.equal(h.kiosk().pricing.dailyprice, 15); assert.equal(h.kiosk().clientSettingsOverrides.pricing, null);
});

test('a kiosk terminal override beats later client terminal defaults and reset restores the latest default', async () => {
  const h = harness(); addClientFleet(h);
  const identity = clone(h.kiosk().paymentTerminal);
  let defaults = await h.service.readClient({clientId: 'FIRST'}, editor);
  await saveClient(h, defaults, 'pricing', {pricing: {...defaults.kiosk.pricing, cardTerminal: 'stripe_m2'}}, editor);
  let station = await h.service.read({stationid: 'US8012'}, editor);
  await overrideStation(h, station, {...station.kiosk.pricing, cardTerminal: 'apollo'});
  defaults = await h.service.readClient({clientId: 'FIRST'}, editor);
  await saveClient(h, defaults, 'pricing', {pricing: {...defaults.kiosk.pricing, cardTerminal: 'bbpos_wisepad3'}}, editor);
  assert.equal(h.kiosk().pricing.cardTerminal, 'apollo'); assert.equal(h.kiosk().hardware.gateway, 'APOLLO');
  assert.equal(h.rows.get('kiosks/provision-b').pricing.cardTerminal, 'bbpos_wisepad3'); assert.equal(h.rows.get('kiosks/provision-b').hardware.gateway, 'STRIPE');
  assert.deepEqual(h.kiosk().paymentTerminal, identity);
  station = await h.service.read({stationid: 'US8012'}, editor);
  await overrideStation(h, station, null, true);
  assert.equal(h.kiosk().pricing.cardTerminal, 'bbpos_wisepad3'); assert.equal(h.kiosk().hardware.cardTerminal, 'bbpos_wisepad3');
  assert.deepEqual(h.kiosk().paymentTerminal, identity);
});

test('stale client defaults, station edits and a different client cannot overwrite station pricing', async () => {
  const h = harness(); addClientFleet(h);
  const defaults = await h.service.readClient({clientId: 'FIRST'}, editor);
  await saveClient(h, defaults, 'pricing', {pricing: {...defaults.kiosk.pricing, dailyprice: 10}}, editor);
  const station = await h.service.read({stationid: 'US8012'}, editor);
  await assert.rejects(overrideStation(h, station, {dailyprice: 20}, false, {...editor, profile: {clientId: 'SECOND', commands: {edit: true}}}), {code: 'permission-denied'});
  h.rows.get('clientStationSettings/FIRST').sections.pricing.pricing.dailyprice = 11;
  await assert.rejects(overrideStation(h, station, {...station.kiosk.pricing, dailyprice: 20}), /defaults changed/);
  const current = await h.service.read({stationid: 'US8012'}, editor);
  h.kiosk().pricing.dailyprice = 12;
  await assert.rejects(overrideStation(h, current, {...current.kiosk.pricing, dailyprice: 20}), /station’s pricing changed/);
});

test('shared settings fan out while station location, Wi-Fi, device identities and other clients stay intact', async () => {
  const h = harness(); addClientFleet(h);
  const excluded = clone([...h.rows].filter(([key]) => ['kiosks/legacy-v1', 'kiosks/other-client', 'rentals/previous'].includes(key)));
  let snapshot = await h.service.readClient({clientId: 'FIRST'}, editor);
  assert.deepEqual(snapshot.stationIds, ['US8012', 'US8013']); assert.equal(h.writes.length, 0);
  const edits = {
    info: {info: {...snapshot.kiosk.info, location: 'SHARED VENUE', place: 'MUST NOT COPY', clientUid: 'MUST NOT COPY'}},
    hardware: {hardware: {...snapshot.kiosk.hardware, power: 93, sn: 'MUST NOT COPY', cpu: 'MUST NOT COPY', gateway: 'MUST NOT SAVE'}},
    pricing: {pricing: {dailyprice: 12, authamount: 50, taxrate: 7, rate: [12]}, hardware: {gateway: 'SWIPE', gatewayoptions: 'INITIALPRICE', scannerOnly: false, sn: 'MUST NOT COPY'}},
    formoptions: {formoptions: {active: true}}, marketingoptions: {marketingoptions: {active: true, buttonUrl: 'https://example.test'}}, analyticsoptions: {analyticsoptions: {active: true}},
  };
  for (const [section, patch] of Object.entries(edits)) snapshot = await saveClient(h, snapshot, section, patch);
  const a = h.kiosk(), b = h.rows.get('kiosks/provision-b');
  for (const key of ['account', 'rep']) assert.equal(a.info[key], b.info[key]);
  assert.equal(a.info.location, 'SHARED VENUE'); assert.equal(b.info.location, 'OTHER OLD LOCATION');
  assert.equal(a.wifi.name, 'fixture-wifi'); assert.equal(b.wifi.name, 'old-south');
  assert.equal(a.info.place, 'LOBBY'); assert.equal(b.info.place, 'SOUTH');
  assert.equal(a.info.clientUid, 'old-auth'); assert.equal(b.info.clientUid, undefined);
  assert.equal(a.hardware.sn, 'TERMINAL-A'); assert.equal(b.hardware.sn, 'TERMINAL-B');
  assert.equal(a.hardware.cpu, 'CPU-A'); assert.equal(b.hardware.cpu, 'CPU-B'); assert.equal(b.hardware.modules, 3);
  assert.equal(a.hardware.power, 93); assert.equal(b.hardware.power, 93);
  assert.equal(a.hardware.gateway, 'SWIPE'); assert.equal(b.hardware.gateway, 'SWIPE');
  assert.equal(a.hardware.gatewayoptions, 'INITIALPRICE'); assert.equal(a.pricing.gateway, undefined);
  for (const section of ['pricing', 'formoptions', 'marketingoptions', 'analyticsoptions']) assert.deepEqual(a[section], b[section]);
  assert.deepEqual([...h.rows].filter(([key]) => excluded.some(([name]) => name === key)), excluded);
  assert.equal(h.rows.get('clientStationSettings/FIRST').sections.pricing.hardware.gateway, 'SWIPE');
  assert.equal(h.rows.get('kioskAccess/US8013').clientId, 'FIRST');
});

test('shared settings reject stale section edits, changed membership and moved-away-and-back stations without a partial write', async () => {
  for (const mutate of [h => {h.rows.get('kiosks/provision-b').pricing.dailyprice = 99;}, h => {h.rows.get('kiosks/provision-b').info.client = 'SECOND';}, h => {h.rows.get('kiosks/provision-b').clientAssignment = {version: 2};}]) {
    const h = harness(); addClientFleet(h);
    const snapshot = await h.service.readClient({clientId: 'FIRST'}, admin);
    mutate(h); const before = clone(h.rows);
    await assert.rejects(saveClient(h, snapshot, 'pricing', {pricing: {dailyprice: 10}}), {code: 'aborted'});
    assert.deepEqual(h.rows, before); assert.equal(h.writes.length, 0);
  }
});

test('Place changes do not invalidate shared Info and cannot be overwritten by its save', async () => {
  const h = harness(); addClientFleet(h);
  const snapshot = await h.service.readClient({clientId: 'FIRST'}, editor);
  h.rows.get('kiosks/provision-b').info.place = 'FRESH SOUTH';
  await saveClient(h, snapshot, 'info', {info: {...snapshot.kiosk.info, city: 'ORLANDO'}}, editor);
  assert.equal(h.rows.get('kiosks/provision-b').info.place, 'FRESH SOUTH');
  assert.equal(h.kiosk().info.city, 'ORLANDO');
  const station = await h.service.read({stationid: 'US8012'}, editor);
  await h.save({stationid: 'US8012', section: 'info', placeOnly: true, expectedClientId: 'FIRST', expectedAssignmentVersion: 0, expectedSectionHash: station.sectionHashes.info,
    kiosk: {info: {...station.kiosk.info, place: 'UPSTAIRS', location: 'IGNORED', city: 'IGNORED'}}}, editor);
  assert.equal(h.kiosk().info.place, 'UPSTAIRS'); assert.equal(h.kiosk().info.location, 'HALL'); assert.equal(h.kiosk().info.city, 'ORLANDO');
});

test('shared settings require edit access to the complete client fleet, preserve partner scope and reject owner edits', async () => {
  const h = harness(); addClientFleet(h);
  await assert.rejects(h.service.readClient({clientId: 'SECOND'}, editor), {code: 'permission-denied'});
  const snapshot = await h.service.readClient({clientId: 'FIRST'}, editor);
  await assert.rejects(saveClient(h, snapshot, 'info', {info: {...snapshot.kiosk.info, client: 'SECOND'}}), /Change client/);
  await assert.rejects(saveClient(h, snapshot, 'info', {info: {...snapshot.kiosk.info, rep: 'EVIL'}}, editor), {code: 'permission-denied'});
  h.rows.get('kiosks/provision-b').info.rep = 'ANOTHER-PARTNER';
  await assert.rejects(h.service.readClient({clientId: 'FIRST'}, {profile: {clientId: 'PARTNER', role: 'partner', commands: {edit: true}}}), {code: 'permission-denied'});
  assert.equal(h.writes.length, 0);
});

test('assigned stations adopt saved destination settings and retain Place, terminal identity and historical billing', async () => {
  const h = harness(); addClientFleet(h);
  const target = await h.service.readClient({clientId: 'SECOND'}, admin);
  await saveClient(h, target, 'pricing', {pricing: {dailyprice: 22, taxrate: 8}, hardware: {gateway: 'STRIPE', gatewayoptions: 'FULLPRICE'}});
  const oldRental = clone(h.rows.get('rentals/previous'));
  const result = await h.move();
  assert.equal(result.kiosk.pricing.dailyprice, 22); assert.equal(result.kiosk.hardware.gatewayoptions, 'FULLPRICE');
  assert.equal(result.kiosk.info.place, 'LOBBY'); assert.equal(result.kiosk.hardware.sn, 'TERMINAL-A');
  assert.deepEqual(h.rows.get('rentals/previous'), oldRental); assert.equal(result.kiosk.paymentTerminal.accountId, 'fixture-account');
});

test('a failure on the last station aborts the complete shared save', async () => {
  const h = harness({prepareShared: async kiosk => {
    if (kiosk.stationid === 'US8013') throw new HttpsError('failed-precondition', 'Incompatible station');
    return kiosk;
  }}); addClientFleet(h);
  const snapshot = await h.service.readClient({clientId: 'FIRST'}, admin), before = clone(h.rows);
  await assert.rejects(saveClient(h, snapshot, 'pricing', {pricing: {dailyprice: 12}}), /Incompatible station/);
  assert.deepEqual(h.rows, before); assert.equal(h.writes.length, 0);
});

test('the production normalizer retains the local checkout guard after moving gateway controls into Pricing', async () => {
  const start = source.indexOf('  prepareShared: async (');
  const end = source.indexOf('\n  },\n});', start) + 4;
  const callback = source.slice(start + '  prepareShared: '.length, end);
  const deps = {functions: {https: {HttpsError}}, normalizeKioskInfoForSchema: value => value, normalizeMarketingOptions: value => value,
    hasAddressChanged: () => false, geocodeKioskAddress: () => null, recalculateKioskTotals: value => value};
  const prepareShared = new Function(...Object.keys(deps), `return (${callback});`)(...Object.values(deps));
  const h = harness({prepareShared}); addClientFleet(h);
  const snapshot = await h.service.readClient({clientId: 'FIRST'}, admin), before = clone(h.rows);
  await assert.rejects(saveClient(h, snapshot, 'pricing', {pricing: {phoneCheckout: true}, hardware: {gateway: 'STRIPE'}}), /US8013: Phone checkout requires/);
  await assert.rejects(saveClient(h, snapshot, 'pricing', {pricing: {barcodeCheckout: true}, hardware: {gateway: 'STRIPE'}}), /US8013: Barcode checkout requires/);
  assert.deepEqual(h.rows, before); assert.equal(h.writes.length, 0);
});

test('shared settings include a verified app kiosk, exclude managed phones, and guard the legacy address alias', async () => {
  const h = harness(); addClientFleet(h);
  h.rows.set('kiosks/app', {stationid: 'FR0002', provisionid: 'app', info: {client: 'FIRST', rep: 'PARTNER', place: 'APP PLACE', stationaddress: '1 Legacy Street'}, hardware: {type: 'CK50', sn: 'APP-SERIAL'}, wifi: {name: 'old-app'}});
  h.rows.set('phoneKioskAssignments/FR0002', {stationId: 'FR0002', deviceId: 'app-device'});
  h.rows.set('phoneDevices/app-device', {stationId: 'FR0002', deviceKind: 'integrated_kiosk'});
  const snapshot = await h.service.readClient({clientId: 'FIRST'}, editor);
  assert.deepEqual(snapshot.stationIds, ['FR0002', 'US8012', 'US8013']);
  assert.equal(snapshot.kiosk.info.stationaddress, '1 Legacy Street');
  h.rows.get('kiosks/app').info.stationaddress = 'Concurrent address';
  await assert.rejects(saveClient(h, snapshot, 'info', {info: {...snapshot.kiosk.info, city: 'ORLANDO'}}, editor), {code: 'aborted'});
  assert.equal(h.rows.get('kiosks/app').info.stationaddress, 'Concurrent address');
  const current = await h.service.readClient({clientId: 'FIRST'}, editor);
  await assert.rejects(saveClient(h, current, 'wifi', {wifi: {name: 'Shared WiFi', password: 'fixture-only'}}, editor), {code: 'invalid-argument'});
  assert.equal(h.rows.get('kiosks/app').wifi.name, 'old-app');
  assert.equal(h.rows.get('kiosks/app').info.place, 'APP PLACE');
  h.rows.get('phoneDevices/app-device').deviceKind = 'managed_phone';
  await assert.rejects(saveClient(h, current, 'hardware'), {code: 'aborted'});
});
