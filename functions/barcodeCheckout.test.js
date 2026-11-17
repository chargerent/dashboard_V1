/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {database} = require('./testHelpers/kioskSetupDatabase');
const {createBarcodeCheckout} = require('./barcodeCheckout');
const {chargerKey, itemKey} = require('./libraryItemBarcodes');
function fixture() {
  const {db, docs} = database(), calls = [];
  let at = 1000000;
  const installation = {id: 'install-test', stationId: 'US6001', provisionId: 'provision-test'};
  const kiosk = {stationid: 'US6001', info: {client: 'SMCL'}, pricing: {barcodeCheckout: true}, hardware: {boardCount: 1, slotsPerBoard: 18}};
  docs.set('clientBarcodeIntegrations/SMCL', {enabled: true, kind: 'library_sierra', endpoint: 'https://library.example.com/barcode'});
  docs.set('localStationPricing/pricing-test', {installationId: installation.id, pricing: {barcodeApprovalRequired: true}});
  const input = {transactionId: 'transaction-test', pricingVersion: 'pricing-test', barcode: '00001234567890', board: 1, slot: 18, chargerId: 'item18'};
  docs.set(`libraryChargerItems/${chargerKey(input.chargerId)}`, {clientId: 'SMCL', chargerId: input.chargerId, itemBarcode: '39041121576994'});
  docs.set(`libraryItemBarcodes/${itemKey('SMCL', '39041121576994')}`, {clientId: 'SMCL', chargerId: input.chargerId,
    itemBarcode: '39041121576994', state: 'assigned', catalogState: 'ready'});
  let invoke = async (_, body) => ({requestId: body.requestId, decision: 'approved', authorizationId: 'sierra-loan-1'});
  const service = createBarcodeCheckout({db, now: () => at, invoke: async (config, body) => { calls.push({config, body}); return invoke(config, body); }});
  return {db, docs, installation, kiosk, input, calls, service, advance: ms => { at += ms; }, setInvoke: fn => { invoke = fn; }};
}
test('removing Sierra selection stops new loans while an enabled connector still receives existing returns', async () => {
  const f = fixture();
  const approved = await f.service.authorize(f.installation, f.kiosk, f.input);
  f.docs.get('clientBarcodeIntegrations/SMCL').selected = false;
  assert.equal((await f.service.policy(f.kiosk)).ready, false);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, {...f.input, transactionId: 'next-transaction'}), /awaiting the client/);
  await f.db.runTransaction(async tx => f.service.returned(tx, {barcodeAuthorizationId: approved.command.authorizationId,
    barcodeClientId: 'SMCL', localTransactionId: f.input.transactionId}, {eventId: 'return-event', chargerId: f.input.chargerId, stationId: 'US6002', occurredAt: new Date(1000000).toISOString()}));
  f.setInvoke(async (_, body) => ({ack: body.requestId, resolved: true}));
  await f.service.drain();
  assert.equal(f.calls.at(-1).body.operation, 'return');
  assert.equal([...f.docs].find(([key]) => key.startsWith('barcodeCheckoutOutbox/'))[1].state, 'completed');
});
test('a configuration change during authorization cannot create a loan or station hold', async () => {
  const f = fixture();
  const original = f.db.runTransaction;
  f.db.runTransaction = fn => {
    f.docs.get('clientBarcodeIntegrations/SMCL').selected = false;
    return original.call(f.db, fn);
  };
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, f.input), /settings changed/);
  assert.equal(f.calls.length, 0);
  assert.equal([...f.docs.keys()].some(key => key.startsWith('barcodeCheckoutStationLocks/')), false);
});
test('library scans preserve leading zeroes and issue one item-bound vend grant without persisting the barcode', async () => {
  const f = fixture(), result = await f.service.authorize(f.installation, f.kiosk, f.input);
  assert.equal(f.calls[0].body.barcode, '00001234567890');
  assert.equal(f.calls[0].body.itemBarcode, '39041121576994');
  assert.equal(result.command.action, 'vend'); assert.equal(result.command.slot, 18);
  assert.equal(result.command.chargerId, 'item18'); assert.equal(result.command.clientId, 'SMCL');
  assert.equal(result.command.itemBarcode, '39041121576994');
  assert.equal(JSON.stringify([...f.docs.values()]).includes(f.input.barcode), false);
  assert.deepEqual(await f.service.authorize(f.installation, f.kiosk, f.input), result);
  assert.equal(f.calls.length, 1);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, {...f.input, slot: 17}), /different scan or charger/);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, {...f.input, transactionId: 'another-transaction'}), /previous barcode request/);
});
test('each client selects its own adapter; missing, disabled and unsafe endpoints cannot approve', async () => {
  const f = fixture();
  f.kiosk.info.client = 'EVENTCLIENT';
  assert.equal((await f.service.policy(f.kiosk)).ready, false);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, f.input), /awaiting the client/);
  f.docs.set('clientBarcodeIntegrations/EVENTCLIENT', {enabled: true, kind: 'webhook', endpoint: 'http://metadata.google.internal/'});
  assert.equal((await f.service.policy(f.kiosk)).ready, false);
  f.docs.set('clientBarcodeIntegrations/EVENTCLIENT', {enabled: true, kind: 'webhook', endpoint: 'https://event.example.com/approve'});
  await f.service.authorize(f.installation, f.kiosk, f.input);
  assert.equal(f.calls[0].body.clientId, 'EVENTCLIENT'); assert.equal(f.calls[0].config.kind, 'webhook');
});
test('declines cannot vend; ambiguous responses are never replayed and keep the station locked', async () => {
  const f = fixture(); f.setInvoke(async (_, body) => ({requestId: body.requestId, decision: 'declined'}));
  const declined = await f.service.authorize(f.installation, f.kiosk, f.input);
  assert.equal(declined.decision, 'declined'); assert.equal(declined.reason, 'library_ineligible');
  assert.equal(declined.message, 'Client is not eligible. Please speak to a librarian.');
  f.setInvoke(async () => { throw new Error('timeout containing private provider details'); });
  const input = {...f.input, transactionId: 'second-transaction'};
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, input), /No charger was released/);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, input), /server review/);
  assert.equal(f.calls.length, 2);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, {...input, transactionId: 'third-transaction'}), /previous barcode/);
});

test('a non-library barcode rejection retains its generic staff message', async () => {
  const f = fixture(); f.docs.get('clientBarcodeIntegrations/SMCL').kind = 'webhook';
  f.setInvoke(async (_, body) => ({requestId: body.requestId, decision: 'declined'}));
  assert.deepEqual(await f.service.authorize(f.installation, f.kiosk, f.input), {
    decision: 'declined', message: 'This barcode was not approved. Please ask staff for help.',
  });
});
test('expired approvals do not extend on retry and rental reports require matching proof', async () => {
  const f = fixture(), grant = (await f.service.authorize(f.installation, f.kiosk, f.input)).command;
  f.advance(30001);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, f.input), /expired/);
  assert.equal(f.calls.length, 1);
  const event = {...f.input, type: 'rental', eventId: 'event-test', stationId: 'US6001', occurredAt: new Date().toISOString(), barcodeAuthorizationId: grant.authorizationId};
  await assert.rejects(f.db.runTransaction(tx => f.service.prepareOutcome(tx, f.installation, {...event, chargerId: 'other'}, {barcodeApprovalRequired: true})), /another charger/);
  await assert.rejects(f.db.runTransaction(tx => f.service.prepareOutcome(tx, f.installation, {...event, barcodeAuthorizationId: 'fake'}, {barcodeApprovalRequired: true})), /matching server approval/);
  await f.db.runTransaction(async tx => { const prepared = await f.service.prepareOutcome(tx, f.installation, event, {barcodeApprovalRequired: true});
    assert.deepEqual(prepared.rentalFields, {barcodeProvider: 'library_sierra', libraryItemBarcode: '39041121576994', barcodeMode: 'live'});
    prepared.apply(); });
  assert.equal([...f.docs.keys()].some(x => x.startsWith('barcodeCheckoutOutbox/')), true);
});
test('confirmed dispense and cross-station returns use a durable client outbox with acknowledged resolution', async () => {
  const f = fixture(), grant = (await f.service.authorize(f.installation, f.kiosk, f.input)).command;
  const event = {...f.input, type: 'rental', eventId: 'event-test', stationId: 'US6001', occurredAt: new Date().toISOString(), barcodeAuthorizationId: grant.authorizationId};
  await f.db.runTransaction(async tx => { (await f.service.prepareOutcome(tx, f.installation, event, {barcodeApprovalRequired: true})).apply(); });
  f.setInvoke(async (_, body) => ({ack: body.requestId, resolved: true}));
  await f.service.drain();
  assert.equal(f.docs.has('barcodeCheckoutStationLocks/install-test'), false);
  assert.equal(f.calls.at(-1).body.itemBarcode, '39041121576994');
  await f.db.runTransaction(async tx => f.service.returned(tx, {barcodeAuthorizationId: grant.authorizationId, barcodeClientId: 'SMCL', localTransactionId: f.input.transactionId}, {eventId: 'return-test', stationId: 'US9999', chargerId: 'item18', occurredAt: new Date().toISOString()}));
  await f.service.drain();
  assert.equal(f.calls.at(-1).body.operation, 'return'); assert.equal(f.calls.at(-1).body.stationId, 'US9999');
  assert.equal(f.calls.at(-1).body.itemBarcode, '39041121576994');
  assert.equal([...f.docs.entries()].filter(([k, v]) => k.startsWith('barcodeCheckoutOutbox/') && v.state === 'completed').length, 2);
});

test('the worker and checkout can race on the same return without a late failure undoing confirmation', async () => {
  const f = fixture(), grant = (await f.service.authorize(f.installation, f.kiosk, f.input)).command;
  const rental = {barcodeAuthorizationId: grant.authorizationId, barcodeClientId: 'SMCL',
    barcodeMode: 'live', chargerid: grant.chargerId, localTransactionId: grant.transactionId};
  await f.db.runTransaction(async tx => f.service.returned(tx, rental, {eventId: 'return-race',
    stationId: 'US6001', chargerId: grant.chargerId, occurredAt: new Date().toISOString()}));
  let entered, failSlow;
  const started = new Promise(resolve => { entered = resolve; });
  const slow = new Promise((_resolve, reject) => { failSlow = reject; });
  let delivery = 0;
  f.setInvoke(async (_, body) => {
    if (++delivery === 1) { entered(); return slow; }
    return {ack: body.requestId, resolved: true};
  });
  const worker = f.service.drain();
  await started;
  assert.equal(await f.service.confirmLibraryReturn(rental), true);
  failSlow(new Error('first delivery lost its reply'));
  await worker;
  assert.equal(f.calls[1].body.requestId, f.calls[2].body.requestId);
  assert.equal(await f.service.confirmLibraryReturn(rental), true);
  assert.equal(f.calls.length, 3);
});

test('unassigned and test-only library items cannot invoke a live connector or leave a station hold', async () => {
  const f = fixture(), assignment = f.docs.get(`libraryChargerItems/${chargerKey(f.input.chargerId)}`);
  f.docs.delete(`libraryChargerItems/${chargerKey(f.input.chargerId)}`);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, f.input), {code: 'library-item-unassigned'});
  assert.equal(f.calls.length, 0); assert.equal(f.docs.has('barcodeCheckoutStationLocks/install-test'), false);
  f.docs.set(`libraryChargerItems/${chargerKey(f.input.chargerId)}`, assignment);
  f.docs.get(`libraryItemBarcodes/${itemKey('SMCL', assignment.itemBarcode)}`).catalogState = 'test';
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, f.input), {code: 'library-item-catalog'});
  assert.equal(f.calls.length, 0); assert.equal(f.docs.has('barcodeCheckoutStationLocks/install-test'), false);
  f.docs.get('clientBarcodeIntegrations/SMCL').mode = 'mock';
  assert.equal((await f.service.authorize(f.installation, f.kiosk, f.input)).decision, 'approved');
});

test('a return retains its original library barcode even if the current mapping is damaged', async () => {
  const f = fixture(), approved = await f.service.authorize(f.installation, f.kiosk, f.input);
  f.docs.get(`libraryChargerItems/${chargerKey(f.input.chargerId)}`).itemBarcode = 'DIFFERENT';
  assert.deepEqual(await f.service.authorize(f.installation, f.kiosk, f.input), approved);
  await f.db.runTransaction(tx => f.service.returned(tx, {barcodeAuthorizationId: approved.command.authorizationId,
    barcodeClientId: 'SMCL', localTransactionId: f.input.transactionId}, {eventId: 'return-frozen', stationId: 'US9999',
    chargerId: f.input.chargerId, occurredAt: new Date().toISOString()}));
  f.setInvoke(async (_, body) => ({ack: body.requestId, resolved: true}));
  await f.service.drain();
  assert.equal(f.calls.at(-1).body.itemBarcode, '39041121576994');
});

test('a confirmed inventory sweep queues the missing library return once', async () => {
  const f = fixture();
  const grant = (await f.service.authorize(f.installation, f.kiosk, f.input)).command;
  const event = {...f.input, type: 'rental', eventId: 'rental-sweep-test', stationId: grant.stationId,
    occurredAt: new Date(1000000).toISOString(), barcodeAuthorizationId: grant.authorizationId};
  await f.db.runTransaction(async tx => {
    const outcome = await f.service.prepareOutcome(tx, f.installation, event, {barcodeApprovalRequired: true});
    outcome.apply();
  });
  const returnTime = new Date(2000000).toISOString();
  const evidence = {reason: 'heartbeat_return_detected_no_act', status: 'success', chargerid: grant.chargerId,
    stationid: 'US6002', moduleid: 'module-test', slotid: 4, timestamp: returnTime};
  const rental = {billingOwner: 'local_station_v1', barcodeProvider: 'library_sierra', barcodeMode: 'live',
    barcodeAuthorizationId: grant.authorizationId, barcodeClientId: grant.clientId, libraryItemBarcode: grant.itemBarcode,
    rentalStationid: grant.stationId, installationId: grant.installationId, localTransactionId: grant.transactionId,
    chargerid: grant.chargerId, rentalTime: event.occurredAt, status: 'returned', returnType: 'sweep-return',
    autoClose: true, returnTimeEstimated: true, returnTime, returnStationid: evidence.stationid,
    returnModuleid: evidence.moduleid, returnSlotid: evidence.slotid, processLog: [evidence]};

  f.docs.set('rentals/recovered', {...rental, processLog: [{...evidence, slotid: 5}]});
  assert.equal(await f.service.queueLibrarySweepReturn('recovered'), false);
  f.docs.set('rentals/recovered', {...rental, localTransactionId: 'unrelated-rental'});
  assert.equal(await f.service.queueLibrarySweepReturn('recovered'), false);
  f.docs.set('rentals/recovered', rental);
  assert.equal(await f.service.queueLibrarySweepReturn('recovered'), true);
  assert.equal(await f.service.queueLibrarySweepReturn('recovered'), false);
  f.setInvoke(async (_, body) => ({ack: body.requestId, resolved: true}));
  await f.service.drain();
  const returns = f.calls.filter(call => call.body.operation === 'return');
  assert.equal(returns.length, 1);
  assert.equal(returns[0].body.itemBarcode, grant.itemBarcode);
  assert.equal(returns[0].body.stationId, evidence.stationid);
  assert.equal(returns[0].body.occurredAt, returnTime);
  assert.equal(await f.service.queueLibrarySweepReturn('recovered'), false);
});

test('mock library callbacks cannot be delivered to a connector switched to live mode', async () => {
  const f = fixture(); f.docs.get('clientBarcodeIntegrations/SMCL').mode = 'mock';
  const grant = (await f.service.authorize(f.installation, f.kiosk, f.input)).command;
  await f.db.runTransaction(tx => f.service.returned(tx, {barcodeAuthorizationId: grant.authorizationId, barcodeClientId: 'SMCL',
    localTransactionId: f.input.transactionId}, {eventId: 'return-mock', stationId: 'US6001', chargerId: f.input.chargerId,
    occurredAt: new Date().toISOString()}));
  f.docs.get('clientBarcodeIntegrations/SMCL').mode = 'live';
  await f.service.drain();
  assert.equal(f.calls.length, 1);
  assert.equal([...f.docs.values()].find(v => v.event?.eventId === 'return-mock').state, 'pending');
});
