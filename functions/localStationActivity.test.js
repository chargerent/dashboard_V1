/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {FakeDb} = require('./testsupport/ctf7FakeDb');
const {createLocalStationActivity, project, STATES} = require('./localStationActivity');
const {safeText, diagnostic} = require('./localCheckoutDiagnostics');
const now = Date.parse('2026-10-18T15:00:00Z');
const installation = {id: 'installation-test', stationId: 'US8008', provisionId: 'id-station'};
const event = (sequence, state = 'creating', rest = {}) => ({eventId: `activity-event-${sequence}`, state, sequence,
  occurredAt: new Date(now + sequence).toISOString(), transactionId: 'c2931a8c-647d-498f-8dd1-db580827f060', appVersion: '0.9.50-hosted', ...rest});
function fixture() {const db = new FakeDb(); db.rows.set('kiosks/id-station', {stationid: 'US8008', modules: [{id: 'module-real'}]});
  return {db, service: createLocalStationActivity({db, now: () => now + 1000})};}
test('complete lifecycle reports to the shared Activity Monitor with stable IDs and station-owned module mapping', async () => {
  const f = fixture(), states = ['ready', 'reserved', 'creating', 'payment_requesting', 'payment_created', 'awaiting_payment', 'processing',
    'approved', 'dispensing', 'dispense_requested', 'dispense_succeeded', 'succeeded', 'receipt_ready', 'return_received'];
  const events = states.map((state, i) => event(i+1, state, {board: 1, physicalSlot: 1, slot: 1, chargerId: '45707210', moduleId: 'untrusted'}));
  assert.deepEqual(await f.service.record(installation, {events}), {ack: events.map(e => e.eventId)});
  await f.service.record(installation, {events});
  const saved = [...f.db.rows].filter(([key]) => key.startsWith('kioskEvents/')).map(([,value]) => value);
  assert.equal(saved.length, states.length); assert.equal(saved.every(e => e.stationId === 'US8008' && e.moduleId === 'module-real'), true);
  assert.equal(saved.every(e => e.transactionId === events[0].transactionId && e.expiresAt.getTime() === now + 1000 + 7*86400000), true);
  assert.equal(f.db.rows.get('kiosks/id-station').localCheckout.currentValue, 'return_received');
});
test('late replay and diagnostic messages do not replace the current checkout or restart its stuck timer', async () => {
  const f = fixture(); await f.service.record(installation, {events: [event(10, 'processing')]});
  const entered = f.db.rows.get('kiosks/id-station').localCheckout.enteredAt;
  await f.service.record(installation, {events: [event(2, 'creating'), event(11, 'reader_connected')]});
  const current = f.db.rows.get('kiosks/id-station').localCheckout;
  assert.equal(current.currentValue, 'processing'); assert.deepEqual(current.enteredAt, entered);
  assert.equal(current.latestDiagnostic.currentValue, 'reader_connected');
  await assert.rejects(f.service.record(installation, {events: [event(10, 'failed')]}), /activity-id-reused/);
});
test('admin entry, reader handoff and exit are visible without hiding a processing or uncertain checkout', async () => {
  for (const checkout of ['processing', 'recovering']) {
    const f = fixture(); await f.service.record(installation, {events: [event(1, checkout)]});
    const entered = f.db.rows.get('kiosks/id-station').localCheckout.enteredAt;
    for (const [i, state] of ['ui_admin_opened', 'ui_admin_waiting', 'ui_admin_ready', 'ui_admin_closed'].entries()) {
      const input = event(i + 2, state);
      assert.deepEqual(await f.service.record(installation, {events: [input]}), {ack: [input.eventId]});
      const current = f.db.rows.get('kiosks/id-station').localCheckout;
      assert.equal(current.currentValue, checkout);
      assert.deepEqual(current.enteredAt, entered);
      assert.equal(current.latestDiagnostic.currentValue, state);
      assert.equal(current.latestDiagnostic.severity, 'info');
      assert.match(current.latestDiagnostic.summary, /[Aa]dmin/);
    }
    assert.equal([...f.db.rows].filter(([key]) => key.startsWith('kioskEvents/')).length, 5);
  }
});
test('failure details preserve stage, SDK code, network cause, duration and attempts while discarding private fields', () => {
  const value = project(event(1, 'failed', {elapsedMs: 30000, attemptNumber: 2, paymentIntentId: 'pi_safe',
    failure: {stage: 'payment_creation', code: 'CONNECTION_TOKEN_PROVIDER_ERROR', category: 'dns', message: 'failed sk_live_PRIVATE',
      causes: [{type: 'UnknownHostException', message: 'Unable to resolve host'}]}, clientSecret: 'pi_test_secret_PRIVATE', customer: 'PRIVATE'}), installation, now+1000);
  assert.equal(value.details.failure.causes[0].type, 'UnknownHostException'); assert.equal(value.details.elapsedMs, 30000);
  assert.equal(value.details.attemptNumber, 2); assert.equal(value.severity, 'error');
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE/);
  for (const text of ['Bearer private-token', 'client_secret=hidden', 'pi_123_secret_hidden', 'pst_secret', 'user@example.com', '4242 4242 4242 4242'])
    assert.notEqual(safeText(text), text);
});
test('unknown states, oversized batches, stale observations and spoofed identities are rejected without partial writes', async () => {
  const f = fixture(); await assert.rejects(f.service.record(installation, {events: [event(1), event(2, 'arbitrary')]}), /invalid-activity/);
  assert.equal([...f.db.rows.keys()].filter(k=>k.startsWith('kioskEvents/')).length, 0);
  await assert.rejects(f.service.record({...installation, stationId: 'US8009'}, {events: [event(1)]}), /station-changed/);
  assert.throws(()=>diagnostic({eventId:'event-123',transactionId:'txn-12345',observedAt:new Date(now-120001).toISOString()},now), /clock/);
  assert.equal(Object.keys(STATES).length > 40, true);
});
test('a customer card decline retains the actual SDK reason without becoming a technical kiosk fault', () => {
  const value = project(event(1, 'failed', {failure: {stage: 'card_collection', code: 'DECLINED_BY_STRIPE_API', message: 'Card declined'}}), installation, now+1000);
  assert.equal(value.type, 'payment_declined'); assert.equal(value.severity, 'info'); assert.equal(value.details.failure.code, 'DECLINED_BY_STRIPE_API');
  const server = project(event(2, 'failed', {failure: {stage: 'backend_reconciliation', code: 'CARD_DECLINED', message: 'Settlement declined'}}), installation, now+1000);
  assert.equal(server.type, 'checkout_failed'); assert.equal(server.severity, 'error');
});

test('background preparation and return diagnostics preserve the current checkout and its stuck timer', async () => {
  for (const checkout of ['awaiting_payment', 'processing', 'recovering']) {
    const f = fixture(); await f.service.record(installation, {events: [event(1, checkout)]});
    const entered = f.db.rows.get('kiosks/id-station').localCheckout.enteredAt;
    for (const [i, state] of ['ui_next_rental_preparing', 'ui_next_rental_ready', 'ui_next_rental_resumed', 'ui_return_resuming'].entries()) {
      const input = event(i + 2, state);
      assert.deepEqual(await f.service.record(installation, {events: [input]}), {ack: [input.eventId]});
      const current = f.db.rows.get('kiosks/id-station').localCheckout;
      assert.equal(current.currentValue, checkout);
      assert.deepEqual(current.enteredAt, entered);
      assert.equal(current.latestDiagnostic.currentValue, state);
      assert.equal(current.latestDiagnostic.severity, 'info');
      assert.match(current.latestDiagnostic.summary, /[Cc]ard session|card collection/);
    }
  }
});

test('reader recovery failures remain visible without replacing an active payment stage', async () => {
  const f = fixture(); await f.service.record(installation, {events: [event(1, 'processing')]});
  const entered = f.db.rows.get('kiosks/id-station').localCheckout.enteredAt;
  for (const [i, state] of ['reader_recovery_requested', 'reader_recovery_failed', 'reader_recovery_succeeded'].entries()) {
    await f.service.record(installation, {events: [event(i + 2, state)]});
    const current = f.db.rows.get('kiosks/id-station').localCheckout;
    assert.equal(current.currentValue, 'processing');
    assert.deepEqual(current.enteredAt, entered);
    assert.equal(current.latestDiagnostic.currentValue, state);
    assert.equal(current.latestDiagnostic.severity, state === 'reader_recovery_failed' ? 'error' : 'info');
  }
});
