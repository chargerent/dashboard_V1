/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {database} = require('./testHelpers/kioskSetupDatabase');
const {createLibrarySierraSettings} = require('./librarySierraSettings');
const {createLibraryItemBarcodes, chargerKey} = require('./libraryItemBarcodes');
class HttpsError extends Error {constructor(code, message) {super(message); this.code = code;}}
const admin = {uid: 'operator', isAdmin: true};
const client = {uid: 'librarian', profile: {clientId: 'SMCL', features: {ui_editor: true}}};
const liveSettings = {enabled: false, endpoint: 'https://connector.example.org/', audience: '', mode: 'live', stationIds: ['US6001'],
  sip2: {host: 'sierra.library.org', port: '45550', tls: true, loginUserId: 'selfcheck', institutionId: 'LIBRARY', location: 'III',
    credentialsSecret: 'projects/node-red-alerts/secrets/sierra-login/versions/latest'}};
function fixture() {
  const {db, docs} = database();
  docs.set('kiosks/station1', {stationid: 'US6001', info: {client: 'SMCL'}});
  docs.set('kiosks/station2', {stationid: 'US6002', info: {clientId: 'SMCL'}});
  docs.set('kiosks/other', {stationid: 'US9999', info: {client: 'OTHER', clientId: 'SMCL'}});
  const service = createLibrarySierraSettings({db, HttpsError, now: () => 1000000,
    canManage: (auth, id) => auth?.isAdmin || auth?.profile?.features?.ui_editor && auth.profile.clientId === id});
  const execute = (data = {}, auth = admin) => service.execute({clientId: 'SMCL', ...data}, auth);
  const select = async () => execute({action: 'select', selected: true, expectedVersion: (await execute()).version});
  const save = async (settings, snapshot) => execute({action: 'save', settings, expectedVersion: (snapshot || await execute()).version});
  return {db, docs, execute, select, save};
}
test('read is scoped, read-only, exposes no credential payloads, and resolves only current client stations', async () => {
  const f = fixture(), before = JSON.stringify([...f.docs]);
  const result = await f.execute({}, client);
  assert.equal(result.selected, false); assert.equal(result.canConfigure, false);
  assert.deepEqual(result.stationIds, ['US6001', 'US6002']);
  assert.equal(JSON.stringify([...f.docs]), before);
  f.docs.set('clientBarcodeIntegrations/SMCL', {kind: 'library_sierra', password: 'private-top-level', sip2: {host: 'library.org', password: 'private-nested'}});
  assert.equal(JSON.stringify(await f.execute()).includes('private-'), false);
  await assert.rejects(f.execute({clientId: 'OTHER'}, client), {code: 'permission-denied'});
  await assert.rejects(f.execute({}, {}), {code: 'permission-denied'});
});
test('selection creates a disabled integration and never replaces an existing connector or its private fields', async () => {
  const f = fixture();
  const kiosks = [...f.docs].filter(([path]) => path.startsWith('kiosks/')).map(([path, value]) => [path, structuredClone(value)]);
  assert.equal((await f.select()).selected, true);
  assert.equal(f.docs.get('clientBarcodeIntegrations/SMCL').clientId, 'SMCL');
  assert.equal(f.docs.get('clientBarcodeIntegrations/SMCL').enabled, undefined);
  assert.deepEqual([...f.docs].filter(([path]) => path.startsWith('kiosks/')), kiosks);
  f.docs.set('clientBarcodeIntegrations/SMCL', {kind: 'webhook', endpoint: 'https://other.org/'});
  await assert.rejects(f.select(), {code: 'failed-precondition'});
  assert.equal(f.docs.get('clientBarcodeIntegrations/SMCL').kind, 'webhook');
});
test('unselecting preserves connector callbacks, pool stock and permanent assignments', async () => {
  const f = fixture();
  f.docs.set('clientBarcodeIntegrations/SMCL', {kind: 'library_sierra', enabled: true, endpoint: 'https://old.org/', mode: 'mock', privateField: 'preserve'});
  const before = structuredClone(f.docs.get('clientBarcodeIntegrations/SMCL'));
  const result = await f.execute({action: 'select', selected: false, expectedVersion: (await f.execute()).version});
  assert.equal(result.selected, false); assert.equal(result.settings.enabled, true);
  for (const [key, value] of Object.entries(before)) assert.deepEqual(f.docs.get('clientBarcodeIntegrations/SMCL')[key], value);
});
test('connection and station access are admin-only while client editors can import their own barcodes', async () => {
  const f = fixture(); await f.select();
  for (const action of ['select', 'save', 'pool']) await assert.rejects(f.execute({action}, client), {code: 'permission-denied'});
  const result = await f.execute({action: 'import', barcodes: ['00000001', '00000002'], catalogState: 'test'}, client);
  assert.equal(result.pool.availableCount, 2); assert.equal(result.pool.enabled, false);
});
test('connection saves normalize numeric ports, preserve private fields and reject stale edits', async () => {
  const f = fixture(); await f.select();
  f.docs.get('clientBarcodeIntegrations/SMCL').privateField = 'retained';
  const baseline = await f.execute(), saved = await f.save(liveSettings, baseline);
  assert.equal(saved.settings.sip2.port, 45550);
  assert.equal(f.docs.get('clientBarcodeIntegrations/SMCL').updatedBy, 'operator');
  assert.equal(f.docs.get('clientBarcodeIntegrations/SMCL').clientId, 'SMCL');
  assert.equal(f.docs.get('clientBarcodeIntegrations/SMCL').privateField, 'retained');
  await assert.rejects(f.save({...liveSettings, enabled: true}, baseline), {code: 'aborted'});
  const blank = {...liveSettings, endpoint: '', audience: 'https://connector.example.org', sip2: {}};
  const draft = await f.save(blank);
  assert.equal(draft.settings.audience, 'https://connector.example.org');
  assert.equal((await f.save(draft.settings)).settings.sip2.port, null);
});
test('unsafe endpoints, credentials, incomplete live setup and stations belonging to another client cannot enable checkout', async () => {
  const f = fixture(); await f.select();
  for (const endpoint of ['http://connector.org', 'https://metadata.google.internal/', 'https://user:password@connector.org/', 'https://connector.org/?password=secret'])
    await assert.rejects(f.save({...liveSettings, endpoint}), {code: 'invalid-argument'});
  for (const sip2 of [{...liveSettings.sip2, credentialsSecret: 'raw-password'}, {...liveSettings.sip2, port: 'not-a-port'}, {...liveSettings.sip2, port: null}, {host: 'library.org'}])
    await assert.rejects(f.save({...liveSettings, enabled: true, sip2}), {code: 'invalid-argument'});
  await assert.rejects(f.save({...liveSettings, enabled: true, stationIds: []}), {code: 'invalid-argument'});
  await assert.rejects(f.save({...liveSettings, stationIds: ['US9999']}), {code: 'invalid-argument'});
  assert.equal((await f.save({...liveSettings, enabled: true})).settings.enabled, true);
});
test('connection with checkout history cannot silently switch endpoint or mock/live environment', async () => {
  const f = fixture(); await f.select(); await f.save({...liveSettings, mode: 'mock'});
  f.docs.set('barcodeCheckoutRequests/request1', {binding: {clientId: 'SMCL'}, state: 'approved'});
  await assert.rejects(f.save({...liveSettings, endpoint: 'https://different.org/'}), /outstanding loans/);
  await assert.rejects(f.save(liveSettings), /outstanding loans/);
  await assert.rejects(f.save({...liveSettings, mode: 'mock', sip2: {...liveSettings.sip2, host: 'another-library.org'}}), /outstanding loans/);
  await f.save({...liveSettings, mode: 'mock', sip2: {...liveSettings.sip2, location: 'NEW'}});
  f.docs.set('barcodeCheckoutOutbox/return1', {clientId: 'SMCL', authorizationId: 'request1', state: 'completed', event: {operation: 'return'}});
  assert.equal((await f.save(liveSettings)).settings.mode, 'live');
});
test('allocation can be configured before import and concurrent inventory changes do not invalidate its settings version', async () => {
  const f = fixture(), selected = await f.select();
  const configured = await f.execute({action: 'pool', expectedPoolVersion: selected.pool.version, enabled: true, stationIds: ['US6001']});
  assert.equal(configured.pool.availableCount, 0);
  await f.execute({action: 'import', barcodes: ['00000001'], catalogState: 'test'});
  const disabled = await f.execute({action: 'pool', expectedPoolVersion: configured.pool.version, enabled: false, stationIds: ['US6001']});
  assert.equal(disabled.pool.availableCount, 1);
  await assert.rejects(f.execute({action: 'pool', expectedPoolVersion: configured.pool.version, enabled: true, stationIds: ['US6002']}), {code: 'aborted'});
});
test('barcode imports preserve leading zeroes and cannot recycle assigned items or overwrite another client', async () => {
  const f = fixture(); await f.select();
  const library = createLibraryItemBarcodes({db: f.db, now: () => 1000000});
  await f.execute({action: 'import', barcodes: ['00000001', '00000002'], catalogState: 'test'});
  let snapshot = await f.execute();
  await f.execute({action: 'pool', expectedPoolVersion: snapshot.pool.version, enabled: true, stationIds: ['US6001']});
  await f.db.runTransaction(async tx => {
    const allocation = await library.prepareInventory(tx, {id: 'install1', stationId: 'US6001'}, {pricing: {barcodeCheckout: true}, info: {client: 'SMCL'}},
      {online: true, occurredAt: new Date(1000000).toISOString(), modules: [{slots: [{present: true, chargerId: 'charger1'}]}]});
    allocation.apply();
  });
  snapshot = await f.execute({action: 'import', barcodes: ['00000001'], catalogState: 'ready'});
  assert.equal(snapshot.pool.assignedCount, 1); assert.equal(snapshot.pool.availableCount, 1); assert.equal(snapshot.pool.importedCount, 2);
  assert.equal(f.docs.get(`libraryChargerItems/${chargerKey('charger1')}`).itemBarcode, '00000001');
  const before = JSON.stringify([...f.docs]);
  for (const barcodes of [['001', '001'], [123], Array(201).fill('001'), []])
    await assert.rejects(f.execute({action: 'import', barcodes, catalogState: 'test'}), {code: 'invalid-argument'});
  assert.equal(JSON.stringify([...f.docs]), before);
});
