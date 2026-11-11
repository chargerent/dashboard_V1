/* eslint-env node */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {ACCOUNT, zeroReturn, inScope, proofFor, bridgeSignature, validSignature, shouldEnqueue, createYyzSettlement} = require('./yyzStripeSettlement');
const clone = structuredClone;
const id = 'pi_YYZTEST';
const time = Date.parse('2026-10-28T01:00:00Z');
function rental(patch = {}) {
  return {gateway: 'STRIPE', rentalLocation: 'YYZ', rentalStationid: 'CA8004', status: 'returned',
    rawid: id, orderid: id, transactionid: id, paymentIntentId: id, clientId: 'SDI',
    rentalTime: '2026-10-28T00:00:00Z', returnTime: '2026-10-28T00:30:00Z', overdueTime: '2026-10-29T00:00:00Z',
    returnType: 'kiosk', chargerid: 40851699, rentalModuleid: '867652077241503', rentalSlotid: 7, exitStatus: 1,
    pricingAtStart: {kioskmode: 'LEASE', currency: 'CAN', buyprice: 35, authamount: 35, taxrate: 0, rate: [{time: 1440, price: 0}]}, ...patch};
}
function memoryDb() {
  const docs = new Map(); let sequence = Promise.resolve();
  const snap = ref => ({id: ref.id, exists: docs.has(ref.path), data: () => clone(docs.get(ref.path))});
  function ref(path) { return {path, id: path.split('/').at(-1), get: async () => snap(ref(path)),
    set: async (d, o = {}) => docs.set(path, {...(o.merge ? docs.get(path) : {}), ...clone(d)}),
    update: async d => docs.set(path, {...docs.get(path), ...clone(d)}), delete: async () => docs.delete(path)}; }
  function query(name, filters = [], max = Infinity, sort = null) {
    return {where: (k, op, v) => query(name, [...filters, [k, op, v]], max, sort),
      limit: n => query(name, filters, n, sort), orderBy: (k, order) => query(name, filters, max, [k, order]),
      doc: key => ref(name + '/' + key), get: async () => {
        let entries = [...docs].filter(([p]) => p.startsWith(name + '/') && !p.slice(name.length + 1).includes('/'))
            .filter(([, d]) => filters.every(([k, op, v]) => op === '==' ? d[k] === v : d[k] <= v));
        if (sort) entries.sort((a, b) => String(a[1][sort[0]]).localeCompare(String(b[1][sort[0]])) * (sort[1] === 'desc' ? -1 : 1));
        const rows = entries.slice(0, max).map(([p]) => snap(ref(p))); return {docs: rows, size: rows.length, empty: !rows.length};
      }};
  }
  const db = {doc: ref, collection: query, getAll: async (...refs) => refs.map(snap), runTransaction(fn) {
    const run = sequence.then(async () => {
      const writes = []; let writing = false;
      const tx = {get: async r => {assert.equal(writing, false); return r.path ? snap(r) : r.get();}};
      for (const key of ['set', 'update', 'delete', 'create']) tx[key] = (r, ...args) => {
        writing = true; writes.push(() => key === 'create' ? r.set(...args) : r[key](...args));
      };
      const value = await fn(tx); for (const write of writes) await write(); return value;
    }); sequence = run.catch(() => {}); return run;
  }};
  return {docs, db};
}
function setup({patch = {}, status = 'requires_capture', approved = [], enabledAt = '2026-10-27T23:00:00Z'} = {}) {
  const {db, docs} = memoryDb(); docs.set('rentals/' + id, rental(patch));
  const pi = {id, status, amount: 3500, amount_received: status === 'succeeded' ? 3500 : 0,
    amount_capturable: status === 'requires_capture' ? 3500 : 0, livemode: true,
    currency: 'cad', capture_method: 'manual', metadata: {stationid: 'CA8004'}, latest_charge: {
      id: 'ch_YYZTEST', payment_intent: id, amount_captured: status === 'succeeded' ? 3500 : 0,
      amount_refunded: 0, currency: 'cad', livemode: true, paid: true, captured: status === 'succeeded', disputed: false}};
  const records = [], calls = []; let pending = false, failCancel = false;
  const stripe = {accounts: {retrieve: async () => ({id: ACCOUNT})}, paymentIntents: {
    retrieve: async () => clone(pi), cancel: async (...args) => {
      calls.push(['cancel', ...args]); if (failCancel) throw Error('network');
      pi.status = 'canceled'; pi.amount_capturable = 0; pi.latest_charge.amount_refunded = 3500; return clone(pi);
    }}, refunds: {list: async () => ({data: clone(records), has_more: false}),
    retrieve: async rid => clone(records.find(r => r.id === rid)),
    create: async (body, options) => {
      calls.push(['refund', clone(body), clone(options)]);
      const r = {id: 're_YYZTEST', payment_intent: id, charge: 'ch_YYZTEST', currency: 'cad',
        amount: body.amount, status: pending ? 'pending' : 'succeeded', metadata: body.metadata};
      records.push(r); if (!pending) pi.latest_charge.amount_refunded += r.amount; return clone(r);
    }}};
  const engine = createYyzSettlement({db, getStripe: async () => stripe, now: () => time,
    getConfig: async () => ({enabled: true, enabledAt, approvedRefundIds: approved})});
  return {engine, docs, pi, stripe, calls, records, pending: () => {pending = true;}, failCancel: () => {failCancel = true;}};
}
test('only the original YYZ free-day offer and on-time returns qualify for release', () => {
  assert.equal(zeroReturn(rental()), true);
  assert.equal(zeroReturn(rental({returnType: 'sweep-return'})), true);
  for (const p of [{status: 'purchased'}, {returnTime: '2026-10-29T00:00:01Z'},
    {returnTime: '2026-10-27T23:00:00Z'}, {pricingAtStart: null}, {returnType: 'heartbeat-after-purchase'}]) assert.equal(zeroReturn(rental(p)), false);
  assert.equal(inScope(rental({rentalStationid: 'FR8012'}), id), false);
  assert.equal(inScope(rental({paymentIntentId: 'pi_OTHER'}), id), false);
  assert.equal(inScope(rental({billingOwner: 'local_station_v1'}), id), false);
});
test('proof uses the confirmed dispense identity and signed requests reject tampering/replay', () => {
  assert.equal(proofFor(rental(), id).chargerId, '40851699');
  assert.equal(proofFor(rental({exitStatus: 0}), id).chargerId, null);
  const secret = 'x'.repeat(48), ts = String(time), raw = '{"requests":[]}';
  const signature = bridgeSignature(secret, ts, raw);
  assert.equal(validSignature(secret, ts, raw, signature, time), true);
  assert.equal(validSignature(secret, ts, raw + ' ', signature, time), false);
  assert.equal(validSignature(secret, ts, raw, signature, time + 300001), false);
});
test('on-time authorization is canceled once; release is never counted as a cash refund', async () => {
  const x = setup(); await x.engine.reconcile(id); await x.engine.reconcile(id);
  assert.equal(x.calls.filter(c => c[0] === 'cancel').length, 1);
  const r = x.docs.get('rentals/' + id);
  assert.equal(r.totalReleased, 35); assert.equal(r.totalCaptured, 0); assert.equal(r.totalRefunded, 0);
  assert.equal(r.totalCharged, 0); assert.equal(r.paymentResolution, 'released'); assert.equal(r.refundStatus, undefined);
});
test('new erroneous captured return is fully refunded with durable idempotency', async () => {
  const x = setup({status: 'succeeded'}); await x.engine.reconcile(id); await x.engine.reconcile(id);
  assert.equal(x.calls.filter(c => c[0] === 'refund').length, 1);
  const r = x.docs.get('rentals/' + id);
  assert.equal(r.totalCharged, 0); assert.equal(r.totalCaptured, 35); assert.equal(r.totalRefunded, 35);
  assert.equal(r.status, 'returned'); assert.equal(r.returnTime, rental().returnTime);
});
test('historical captured payment outside the 13 approved IDs is review-only', async () => {
  const x = setup({status: 'succeeded', enabledAt: '2026-10-28T00:01:00Z'});
  const r = await x.engine.reconcile(id);
  assert.equal(r.issue, 'historical-capture-needs-approval'); assert.equal(x.calls.length, 0);
  assert.equal(x.docs.get('rentals/' + id).totalCharged, 35);
});
test('approved historical return can be refunded; existing full refund is not duplicated', async () => {
  const x = setup({status: 'succeeded', approved: [id], enabledAt: '2026-10-28T00:01:00Z'});
  await x.engine.reconcile(id); await x.engine.reconcile(id); assert.equal(x.records.length, 1);
});
test('late purchased return keeps Purchased and its Stripe-confirmed charge', async () => {
  const x = setup({status: 'succeeded', patch: {status: 'purchased', returnTime: '2026-10-29T00:05:00Z'}});
  await x.engine.reconcile(id); const r = x.docs.get('rentals/' + id);
  assert.equal(x.calls.length, 0); assert.equal(r.status, 'purchased'); assert.equal(r.totalCharged, 35);
  assert.equal(r.purchaseCharge.state, 'captured'); assert.equal(r.returnedAfterPurchaseCutoff, true);
});
test('an active authorization is not reported as completed settlement or collected revenue', async () => {
  const x = setup({patch: {status: 'rented', returnTime: undefined, returnType: undefined}});
  await x.engine.reconcile(id); const r = x.docs.get('rentals/' + id);
  assert.equal(x.calls.length, 0); assert.equal(r.paymentResolution, 'authorized');
  assert.equal(r.totalCharged, 0); assert.equal(r.paymentSettlement.status, 'authorized');
  assert.equal(r.paymentSettlement.settledAt, null);
});
test('pending refund retains captured net until Stripe confirms; retries do not duplicate it', async () => {
  const x = setup({status: 'succeeded'}); x.pending(); await x.engine.reconcile(id); await x.engine.reconcile(id);
  assert.equal(x.records.length, 1); assert.equal(x.docs.get('rentals/' + id).totalRefunded, 0);
  assert.equal(x.docs.get('rentals/' + id).refundStatus, 'pending'); assert.ok(x.docs.has('yyzStripeQueue/' + id));
});
test('processor error queues retry without claiming release or successful settlement', async () => {
  const x = setup(); x.failCancel(); await assert.rejects(x.engine.reconcile(id), /network/);
  assert.equal(x.docs.get('rentals/' + id).paymentResolution, undefined);
  assert.ok(x.docs.has('yyzStripeQueue/' + id)); assert.equal(x.docs.has('yyzStripeLeases/' + id), false);
});
test('own observations do not loop, while a stale external financial overwrite is reconciled', () => {
  const a = rental({totalCharged: 0, stripeFinancials: {observedAt: 'one'}});
  assert.equal(shouldEnqueue(a, {...a, stripeFinancials: {observedAt: 'two'}}), false);
  assert.equal(shouldEnqueue(a, {...a, totalCharged: 35}), true);
});
test('verified Stripe events enqueue exact YYZ payments and deduplicate deliveries', async () => {
  const x = setup({status: 'succeeded'});
  const event = {id: 'evt_YYZTEST', type: 'charge.refunded', livemode: true, data: {object: {payment_intent: id}}};
  assert.equal((await x.engine.receiveStripeEvent(event)).accepted, true);
  assert.equal((await x.engine.receiveStripeEvent(event)).duplicate, true);
  assert.equal(x.docs.get('yyzStripeQueue/' + id).generation, event.id);
});
test('events from test mode or an unrelated station cannot change the YYZ queue', async () => {
  const x = setup({patch: {rentalStationid: 'US8004'}});
  const event = {id: 'evt_YYZTEST', type: 'payment_intent.canceled', livemode: true, data: {object: {id}}};
  assert.equal((await x.engine.receiveStripeEvent(event)).accepted, false);
  assert.equal((await x.engine.receiveStripeEvent({...event, livemode: false})).accepted, false);
  assert.equal(x.docs.has('yyzStripeQueue/' + id), false);
});
test('a Stripe event arriving during observation is retained for another read', async () => {
  const x = setup({status: 'canceled', patch: {status: 'rented'}});
  await x.engine.enqueue(id); const retrieve = x.stripe.paymentIntents.retrieve; let first = true;
  x.stripe.paymentIntents.retrieve = async (...args) => {
    if (first) {first = false; await x.engine.enqueue(id);} return retrieve(...args);
  };
  await x.engine.reconcile(id); assert.equal(x.docs.has('yyzStripeQueue/' + id), true);
  await x.engine.reconcile(id); assert.equal(x.docs.has('yyzStripeQueue/' + id), false);
});
