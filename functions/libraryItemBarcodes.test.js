/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {FakeDb} = require('./testsupport/ctf7FakeDb');
const {createLibraryItemBarcodes, chargerKey, itemKey} = require('./libraryItemBarcodes');
const installation = {id: 'installation-test', stationId: 'US6001', provisionId: 'provision-test'};
const codes = ['39041121576994', '39041121577000', '00000000000001'];
async function fixture(barcodes = codes) {
  const db = new FakeDb(); let at = Date.parse('2026-11-01T02:00:00Z');
  const service = createLibraryItemBarcodes({db, now: () => at});
  const kiosk = {stationid: 'US6001', info: {client: 'SMCL'}, pricing: {barcodeCheckout: true}};
  db.rows.set('clientBarcodeIntegrations/SMCL', {kind: 'library_sierra', enabled: false});
  const load = (barcodes, extra = {}) => service.importPool({clientId: 'SMCL', barcodes, actorId: 'operator', ...extra});
  if (barcodes.length) {
    await load(barcodes);
    await service.configurePool({clientId: 'SMCL', enabled: true, stationIds: ['US6001', 'US6002'], actorId: 'operator'});
  }
  const observe = (ids, options = {}) => db.runTransaction(async tx => {
    const event = {online: true, occurredAt: new Date(at).toISOString(), modules: [{online: true,
      slots: ids.map((chargerId, index) => ({position: index + 1, present: true, chargerId}))}], ...options.event};
    const result = await service.prepareInventory(tx, {...installation, ...options.installation}, {...kiosk, ...options.kiosk}, event);
    result.apply(); if (options.abort) throw new Error('simulated inventory commit failure');
    return result;
  });
  return {db, service, kiosk, load, observe, advance: ms => {at += ms;}, clock: () => at,
    pool: () => db.rows.get('libraryBarcodePools/SMCL'),
    assignment: id => db.rows.get(`libraryChargerItems/${chargerKey(id)}`)};
}

test('first detection consumes one barcode; repeats, disappearance and other stations retain the permanent pairing', async () => {
  const f = await fixture();
  assert.equal((await f.observe(['LC9609040162'])).byCharger.get('LC9609040162').itemBarcode, codes[0]);
  const original = f.assignment('LC9609040162');
  await f.observe([]); f.advance(30000);
  await f.observe(['LC9609040162', 'LC9609040162'], {installation: {stationId: 'US6002'}});
  assert.deepEqual(f.assignment('LC9609040162'), original);
  assert.deepEqual(f.pool().availableBarcodes, codes.slice(1));
  assert.equal(f.pool().assignedCount, 1);
  assert.equal(f.db.rows.get(`libraryItemBarcodes/${itemKey('SMCL', codes[0])}`).state, 'assigned');
});

test('simultaneous detections reuse a charger assignment and never share an item barcode', async () => {
  const f = await fixture();
  await Promise.all(Array.from({length: 20}, (_, index) => f.observe(['SHARED', `CHARGER-${index}`],
    {installation: {stationId: index % 2 ? 'US6001' : 'US6002'}})));
  const assignments = [...f.db.rows.entries()].filter(([path]) => path.startsWith('libraryChargerItems/')).map(([, value]) => value);
  assert.equal(assignments.length, 3); assert.equal(new Set(assignments.map(a => a.itemBarcode)).size, 3);
  assert.equal(assignments.filter(a => a.chargerId === 'SHARED').length, 1);
  assert.equal(f.pool().availableBarcodes.length, 0);
});

test('exhaustion leaves new chargers unassigned, existing chargers usable and refills picked up by the next observation', async () => {
  const f = await fixture([codes[0]]);
  const result = await f.observe(['FIRST', 'SECOND']);
  assert.equal(result.byCharger.get('FIRST').state, 'assigned');
  assert.equal(result.byCharger.get('SECOND').state, 'awaiting_barcode');
  assert.equal(result.status.awaitingBarcode, 1); assert.equal(result.status.poolEmpty, true);
  assert.equal(f.assignment('SECOND'), undefined);
  await f.load([codes[1]]); await f.observe(['SECOND', 'FIRST']);
  assert.equal(f.assignment('FIRST').itemBarcode, codes[0]); assert.equal(f.assignment('SECOND').itemBarcode, codes[1]);
});

test('reimporting an assigned barcode never returns it to the pool and catalog promotion never changes its charger', async () => {
  const f = await fixture([codes[0]]); await f.observe(['FIRST']);
  const original = f.assignment('FIRST');
  const imported = await f.load([codes[0]], {catalogState: 'ready'});
  assert.equal(imported.addedCount, 0); assert.equal(imported.availableCount, 0);
  await f.load([codes[0]], {catalogState: 'test'});
  assert.deepEqual(f.assignment('FIRST'), original);
  assert.equal(f.db.rows.get(`libraryItemBarcodes/${itemKey('SMCL', codes[0])}`).catalogState, 'ready');
});

test('another library cannot replace ownership or consume its own pool for an already assigned charger', async () => {
  const f = await fixture(); await f.observe(['FIRST']);
  await f.service.importPool({clientId: 'OTHER', barcodes: ['OTHER0001'], actorId: 'operator'});
  await f.service.configurePool({clientId: 'OTHER', enabled: true, stationIds: ['US6002'], actorId: 'operator'});
  f.db.rows.set('clientBarcodeIntegrations/OTHER', {kind: 'library_sierra'});
  const result = await f.observe(['FIRST'], {installation: {stationId: 'US6002'}, kiosk: {info: {client: 'OTHER'}}});
  assert.equal(result.byCharger.get('FIRST').state, 'other_library'); assert.equal(result.status.ownershipConflicts, 1);
  assert.equal(f.assignment('FIRST').clientId, 'SMCL');
  assert.deepEqual(f.db.rows.get('libraryBarcodePools/OTHER').availableBarcodes, ['OTHER0001']);
  await assert.rejects(f.db.runTransaction(tx => f.service.requireAssignment(tx, 'OTHER', 'FIRST', {allowTest: true})), {code: 'library-item-unassigned'});
});

test('only fresh online inventory at an allowed library station can consume the pool', async () => {
  const f = await fixture();
  await f.observe(['OFFLINE'], {event: {online: false}});
  await f.observe(['STALE'], {event: {occurredAt: new Date(f.clock() - 120001).toISOString()}});
  await f.observe(['FUTURE'], {event: {occurredAt: new Date(f.clock() + 120001).toISOString()}});
  await f.observe(['OTHER-STATION'], {installation: {stationId: 'US9999'}});
  await f.observe(['DISABLED'], {kiosk: {enabled: false}});
  await f.observe(['NOT-BARCODE'], {kiosk: {pricing: {barcodeCheckout: false}}});
  f.db.rows.get('clientBarcodeIntegrations/SMCL').kind = 'webhook'; await f.observe(['NON-LIBRARY']);
  assert.equal(f.pool().assignedCount, 0);
  assert.deepEqual(f.pool().availableBarcodes, codes);
});
test('unselected Sierra integration leaves barcode stock and charger assignments untouched', async () => {
  const f = await fixture();
  f.db.rows.get('clientBarcodeIntegrations/SMCL').selected = false;
  assert.equal((await f.observe(['NEW'])).status, null);
  assert.equal(f.assignment('NEW'), undefined);
  assert.deepEqual(f.pool().availableBarcodes, codes);
});

test('import starts disabled and disabling allocation preserves all existing assignments', async () => {
  const f = await fixture([]); await f.load(codes);
  assert.equal(f.pool().enabled, false); await f.observe(['FIRST']); assert.equal(f.assignment('FIRST'), undefined);
  await f.service.configurePool({clientId: 'SMCL', enabled: true, stationIds: ['US6001'], actorId: 'operator'});
  await f.observe(['FIRST']);
  await f.service.configurePool({clientId: 'SMCL', enabled: false, stationIds: ['US6001'], actorId: 'operator'});
  const result = await f.observe(['FIRST', 'SECOND']);
  assert.equal(result.byCharger.get('FIRST').itemBarcode, codes[0]);
  assert.equal(result.byCharger.get('SECOND').state, 'allocation_disabled');
  assert.equal(f.pool().assignedCount, 1);
});

test('test-only entries require mock mode and live eligibility uses the matching catalog-ready inverse record', async () => {
  const f = await fixture(); await f.observe(['FIRST']);
  const requireItem = options => f.db.runTransaction(tx => f.service.requireAssignment(tx, 'SMCL', 'FIRST', options));
  await assert.rejects(requireItem(), {code: 'library-item-catalog'});
  assert.equal(await requireItem({allowTest: true}), codes[0]);
  await f.load([codes[0]], {catalogState: 'ready'}); assert.equal(await requireItem(), codes[0]);
  f.db.rows.get(`libraryItemBarcodes/${itemKey('SMCL', codes[0])}`).chargerId = 'DIFFERENT';
  await assert.rejects(requireItem({allowTest: true}), {code: 'library-item-unassigned'});
});

test('invalid imports are atomic and preserve leading zeroes as strings', async () => {
  const f = await fixture([]);
  for (const input of [[1234], ['A', 'A'], [' A'], ['A/B'], ['A', null], []])
    await assert.rejects(f.load(input), {code: 'library-pool-import'});
  assert.equal(f.pool(), undefined);
  await f.load(['00000000000001']);
  assert.deepEqual(f.pool().availableBarcodes, ['00000000000001']);
});

test('inventory commit failure rolls back both sides of an allocation and the queue', async () => {
  const f = await fixture();
  await assert.rejects(f.observe(['FIRST'], {abort: true}), /commit failure/);
  assert.equal(f.assignment('FIRST'), undefined); assert.deepEqual(f.pool().availableBarcodes, codes);
  assert.equal(f.db.rows.get(`libraryItemBarcodes/${itemKey('SMCL', codes[0])}`).state, 'available');
  await f.observe(['FIRST']); assert.equal(f.assignment('FIRST').itemBarcode, codes[0]);
});

test('a corrupted queue or an already claimed available entry cannot allocate any barcode', async () => {
  const f = await fixture();
  f.pool().availableBarcodes[1] = codes[0];
  await assert.rejects(f.observe(['FIRST']), {code: 'library-pool-invalid'});
  f.pool().availableBarcodes = [...codes];
  f.db.rows.get(`libraryItemBarcodes/${itemKey('SMCL', codes[0])}`).state = 'assigned';
  await assert.rejects(f.observe(['FIRST']), {code: 'library-pool-invalid'});
  assert.equal(f.assignment('FIRST'), undefined); assert.equal(f.pool().assignedCount, 0);
});

test('real Firestore concurrent stations cannot claim the same pool entry or assign a charger twice',
  {skip: !process.env.FIRESTORE_EMULATOR_HOST}, async t => {
    assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^(127\.0\.0\.1|localhost):\d+$/);
    const admin = require('firebase-admin');
    const app = admin.initializeApp({projectId: 'demo-library-barcodes'}, 'library-barcode-concurrency');
    t.after(() => app.delete());
    const db = app.firestore();
    for (const name of ['libraryBarcodePools', 'libraryItemBarcodes', 'libraryChargerItems', 'clientBarcodeIntegrations']) {
      const docs = await db.collection(name).get();
      await Promise.all(docs.docs.map(doc => doc.ref.delete()));
    }
    const service = createLibraryItemBarcodes({db});
    const barcodes = Array.from({length: 5}, (_, i) => `00000000000${String(i).padStart(3, '0')}`);
    await service.importPool({clientId: 'SMCL', barcodes, actorId: 'emulator-test'});
    await service.configurePool({clientId: 'SMCL', enabled: true, stationIds: ['US6001', 'US6002'], actorId: 'emulator-test'});
    await db.collection('clientBarcodeIntegrations').doc('SMCL').set({kind: 'library_sierra', enabled: false});
    const results = await Promise.all(Array.from({length: 8}, (_, i) => db.runTransaction(async tx => {
      const result = await service.prepareInventory(tx, {...installation, stationId: i % 2 ? 'US6001' : 'US6002'},
        {info: {client: 'SMCL'}, pricing: {barcodeCheckout: true}}, {online: true, occurredAt: new Date().toISOString(),
          modules: [{slots: [{present: true, chargerId: 'SHARED'}, {present: true, chargerId: `NEW-${i}`}]}]});
      result.apply(); return [...result.byCharger.values()];
    }, {maxAttempts: 20})));
    assert.equal(results.length, 8);
    const assigned = (await db.collection('libraryChargerItems').get()).docs.map(doc => doc.data());
    const entries = (await db.collection('libraryItemBarcodes').get()).docs.map(doc => doc.data());
    assert.equal(assigned.length, 5); assert.equal(new Set(assigned.map(a => a.itemBarcode)).size, 5);
    assert.equal(assigned.filter(a => a.chargerId === 'SHARED').length, 1);
    assert.equal(entries.every(entry => entry.state === 'assigned' && assigned.some(a => a.chargerId === entry.chargerId && a.itemBarcode === entry.itemBarcode)), true);
    assert.deepEqual((await db.collection('libraryBarcodePools').doc('SMCL').get()).data().availableBarcodes, []);
  });
