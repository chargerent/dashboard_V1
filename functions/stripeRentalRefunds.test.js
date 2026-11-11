/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {createStripeRentalRefunds} = require('./stripeRentalRefunds');
const {database} = require('./testHelpers/kioskSetupDatabase');
const admin = {uid: 'admin-user', isAdmin: true};
const requestId = 'refund-request-000001';
const clone = value => structuredClone(value);
function stripe({account = 'acct_US', mode = 'live', ids = ['pi_MAIN']} = {}) {
  const payments = new Map(ids.map((id, index) => [id, {
    id, livemode: mode === 'live', currency: 'usd', amount: 1000, amount_received: 1000,
    amount_capturable: 0, status: 'succeeded', capture_method: 'manual', metadata: {stationid: 'US9001'},
    latest_charge: {id: `ch_PAYMENT${index}`, payment_intent: id, currency: 'usd', livemode: mode === 'live',
      paid: true, captured: true, amount_captured: 1000, amount_refunded: 0, disputed: false,
      payment_method_details: {type: 'card'}},
  }]));
  const refunds = new Map(), keys = new Map(), calls = [];
  let nextStatus = 'succeeded', failAfter = false, failBefore = false;
  const client = {
    accounts: {retrieve: async () => ({id: account})},
    paymentIntents: {retrieve: async id => {
      if (!payments.has(id)) throw Object.assign(new Error('not found'), {statusCode: 404, code: 'resource_missing'});
      return clone(payments.get(id));
    }},
    charges: {retrieve: async id => clone([...payments.values()].find(p => p.latest_charge?.id === id)?.latest_charge)},
    refunds: {
      list: async ({payment_intent}) => ({data: [...refunds.values()].filter(r => r.payment_intent === payment_intent).map(clone), has_more: false}),
      retrieve: async id => clone(refunds.get(id)),
      create: async (body, options) => {
        calls.push({body: clone(body), options: clone(options)});
        if (keys.has(options.idempotencyKey)) return clone(refunds.get(keys.get(options.idempotencyKey)));
        if (failBefore) throw new Error('network timeout');
        const pi = payments.get(body.payment_intent);
        const refund = {id: `re_REFUND${refunds.size + 1}`, payment_intent: pi.id, charge: pi.latest_charge.id,
          amount: body.amount, currency: pi.currency, status: nextStatus, metadata: body.metadata};
        keys.set(options.idempotencyKey, refund.id); refunds.set(refund.id, refund);
        if (nextStatus === 'succeeded') pi.latest_charge.amount_refunded += body.amount;
        if (failAfter) throw new Error('response lost after Stripe accepted refund');
        return clone(refund);
      },
    },
  };
  return {client, payments, refunds, calls,
    setStatus(value) {nextStatus = value;},
    loseResponse() {failAfter = true;},
    failNetwork() {failBefore = true;},
    confirm(id) {const r = refunds.get(id); payments.get(r.payment_intent).latest_charge.amount_refunded += r.amount; r.status = 'succeeded';},
    seedRefund(amount, status = 'succeeded') {
      const r = {id: `re_EXTERNAL${refunds.size}`, payment_intent: 'pi_MAIN', charge: 'ch_PAYMENT0',
        currency: 'usd', amount, status, metadata: {}};
      refunds.set(r.id, r); if (status === 'succeeded') payments.get('pi_MAIN').latest_charge.amount_refunded += amount;
    },
  };
}
function setup({rental = {}, providers = null} = {}) {
  const {db, docs} = database();
  // Serialize test transactions to model Firestore conflict retries/atomic locks.
  const transaction = db.runTransaction.bind(db); let sequence = Promise.resolve();
  db.runTransaction = fn => {const result = sequence.then(() => transaction(fn)); sequence = result.catch(() => {}); return result;};
  const main = stripe(), candidates = providers || [{mode: 'live', getClient: () => main.client}];
  let time = Date.parse('2026-10-27T12:00:00Z');
  docs.set('rentals/pi_MAIN', {gateway: 'STRIPE', orderid: 'pi_MAIN', rawid: 'pi_MAIN', transactionid: 'pi_MAIN',
    rentalStationid: 'US9001', status: 'returned', clientId: 'CLIENT_A', returnTime: '2026-10-26T12:00:00Z',
    pricing: {buyprice: 30}, ...rental});
  const service = createStripeRentalRefunds({db, sources: candidates, now: () => time});
  const quote = () => service.preview({rentalId: 'pi_MAIN'}, admin);
  const submit = async (amount = 'full', id = requestId, q = null) => service.start({rentalId: 'pi_MAIN', requestId: id,
    ...(amount === 'full' ? {amount} : {amountCents: amount}), quoteVersion: (q || await quote()).quoteVersion}, admin);
  return {service, main, db, docs, quote, submit, advance: ms => {time += ms;}};
}

test('QR full refund discovers the creating account and uses Stripe totals, preserving physical history', async () => {
  const x = setup({rental: {totalCharged: 999, currency: 'EUR'}});
  const q = await x.quote(); assert.equal(q.remainingCents, 1000); assert.equal(q.currency, 'usd'); assert.equal(q.channel, 'online');
  const result = await x.submit(); assert.equal(result.state, 'succeeded'); assert.equal(result.refundedCents, 1000);
  assert.equal(x.main.calls[0].body.amount, 1000);
  const r = x.docs.get('rentals/pi_MAIN');
  assert.equal(r.status, 'returned'); assert.equal(r.returnTime, '2026-10-26T12:00:00Z');
  assert.deepEqual(r.pricing, {buyprice: 30}); assert.equal(r.stripeAccountId, 'acct_US');
  assert.equal(r.refundStatus, 'refunded'); assert.equal(r.totalCharged, 0); assert.equal(r.manualRefundCents, 1000);
});
test('M2 full refund covers a separate final charge and the original captured payment', async () => {
  const s = stripe({ids: ['pi_MAIN', 'pi_FINAL']});
  s.payments.get('pi_MAIN').latest_charge.payment_method_details.type = 'card_present';
  s.payments.get('pi_FINAL').metadata = {chargerent_rental: 'pi_MAIN', billing_owner: 'local_station_v1'};
  const x = setup({providers: [{mode: 'live', getClient: () => s.client}], rental: {paymentIntentId: 'pi_MAIN',
    finalPaymentIntentId: 'pi_FINAL', stripeAccountId: 'acct_US', stripeMode: 'live',
    billingOwner: 'local_station_v1', localSettlement: {state: 'completed'}, status: 'purchased'}});
  const q = await x.quote(); assert.equal(q.remainingCents, 2000); assert.equal(q.channel, 'reader');
  await x.submit(); assert.deepEqual(s.calls.map(c => c.body.payment_intent), ['pi_FINAL', 'pi_MAIN']);
  assert.equal(x.docs.get('rentals/pi_MAIN').billingOwner, 'local_station_v1');
  assert.equal(x.docs.get('rentals/pi_MAIN').status, 'purchased');
});
test('an initial automatic QR charge requires verified final billing before a manual refund', async () => {
  const x = setup(); x.main.payments.get('pi_MAIN').capture_method = 'automatic';
  await assert.rejects(x.quote(), /final rental billing has not been verified/);
  x.docs.get('rentals/pi_MAIN').paymentSettlement = {status: 'completed', finalChargeCents: 1000, refundCents: 0};
  assert.equal((await x.submit(400)).state, 'succeeded'); assert.equal(x.main.calls.length, 1);
  assert.equal((await x.submit('full', 'refund-request-000002')).state, 'succeeded');
  assert.equal(x.docs.get('rentals/pi_MAIN').totalRefunded, 10);
});
test('a failed payment in a split full refund reports partial success and preserves its remaining balance', async () => {
  const s = stripe({ids: ['pi_MAIN', 'pi_FINAL']}), create = s.client.refunds.create;
  s.payments.get('pi_FINAL').metadata = {chargerent_rental: 'pi_MAIN', billing_owner: 'local_station_v1'};
  s.client.refunds.create = async (body, options) => {
    s.setStatus(body.payment_intent === 'pi_FINAL' ? 'failed' : 'succeeded'); return create(body, options);
  };
  const x = setup({providers: [{mode: 'live', getClient: () => s.client}], rental: {finalPaymentIntentId: 'pi_FINAL',
    billingOwner: 'local_station_v1', localSettlement: {state: 'completed'}}});
  const result = await x.submit(); assert.equal(result.state, 'partially_succeeded');
  assert.equal(result.refundedCents, 1000); assert.equal(result.remainingCents, 1000);
  assert.equal(x.docs.get('rentals/pi_MAIN').status, 'returned');
});
test('a released M2 authorization can coexist with a refundable final saved-card charge', async () => {
  const s = stripe({ids: ['pi_MAIN', 'pi_FINAL']});
  Object.assign(s.payments.get('pi_MAIN'), {status: 'canceled', amount_received: 0});
  Object.assign(s.payments.get('pi_MAIN').latest_charge, {captured: false, amount_captured: 0});
  s.payments.get('pi_FINAL').metadata = {chargerent_rental: 'pi_MAIN', billing_owner: 'local_station_v1'};
  const x = setup({providers: [{mode: 'live', getClient: () => s.client}], rental: {finalPaymentIntentId: 'pi_FINAL',
    billingOwner: 'local_station_v1', localSettlement: {state: 'completed'}}});
  await x.submit(500); assert.equal(s.calls.length, 1); assert.equal(s.calls[0].body.payment_intent, 'pi_FINAL');
});
test('partial refunds retain the remaining balance and permit further partial refunds', async () => {
  const x = setup(); x.main.seedRefund(300);
  await x.submit(200);
  assert.equal(x.docs.get('rentals/pi_MAIN').refundStatus, 'partially-refunded');
  assert.equal((await x.quote()).remainingCents, 500);
  await x.submit(200, 'refund-request-000002');
  assert.equal((await x.quote()).remainingCents, 300);
  assert.equal(x.docs.get('rentals/pi_MAIN').manualRefundCents, 400);
});
test('same request, including concurrent delivery, creates only one Stripe refund', async () => {
  const x = setup(), q = await x.quote();
  await Promise.all([x.submit(400, requestId, q), x.submit(400, requestId, q)]);
  await x.submit(400, requestId, q); assert.equal(x.main.calls.length, 1);
  await assert.rejects(x.submit(300, requestId, q), {code: 'already-exists'});
});
test('simultaneous different requests cannot both reserve the same payment', async () => {
  const x = setup(), q = await x.quote();
  const result = await Promise.allSettled([x.submit(400, requestId, q), x.submit(400, 'refund-request-000002', q)]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1); assert.equal(x.main.calls.length, 1);
});
test('pending refunds retain locks and only become completed after Stripe confirmation', async () => {
  const x = setup(); x.main.setStatus('pending');
  assert.equal((await x.submit(400)).state, 'pending');
  const r = x.docs.get('rentals/pi_MAIN'); assert.equal(r.refundStatus, 'pending'); assert.equal(r.manualRefundCents, 0);
  assert.equal(r.totalRefunded, 0); assert.ok(r.stripeRefund.activeRequestId);
  await assert.rejects(x.submit(200, 'refund-request-000002'), {code: 'failed-precondition'});
  x.main.confirm('re_REFUND1'); x.advance(61000); await x.service.tick();
  assert.equal((await x.service.status({rentalId: 'pi_MAIN', requestId}, admin)).state, 'succeeded');
  assert.equal(x.docs.get('rentals/pi_MAIN').manualRefundCents, 400);
  assert.equal(x.docs.get('rentals/pi_MAIN').stripeRefund.activeRequestId, null);
});
test('a lost successful response is reconciled from Stripe metadata without another refund', async () => {
  const x = setup(); x.main.loseResponse();
  assert.equal((await x.submit(400)).state, 'reconciling');
  assert.ok(x.docs.get('rentals/pi_MAIN').stripeRefund.activeRequestId);
  x.advance(61000); await x.service.tick();
  assert.equal(x.main.calls.length, 1);
  assert.equal((await x.service.status({rentalId: 'pi_MAIN', requestId}, admin)).state, 'succeeded');
});
test('an unresolved request beyond the idempotency window never creates another refund', async () => {
  const x = setup(); x.main.failNetwork(); await x.submit(400);
  x.advance(24 * 3600000); await x.service.tick();
  assert.equal(x.main.calls.length, 1);
  assert.equal((await x.service.status({rentalId: 'pi_MAIN', requestId}, admin)).state, 'needs_review');
});
test('a Stripe idempotency-in-use response retains locks instead of allowing another request', async () => {
  const x = setup();
  x.main.client.refunds.create = async () => {throw Object.assign(new Error('in progress'), {
    type: 'StripeInvalidRequestError', code: 'idempotency_key_in_use', statusCode: 400});};
  assert.equal((await x.submit(400)).state, 'reconciling');
  assert.ok(x.docs.get('rentals/pi_MAIN').stripeRefund.activeRequestId);
  await assert.rejects(x.submit(400, 'refund-request-000002'), {code: 'already-exists'});
});
test('shared payment aliases cannot bypass the per-payment reservation', async () => {
  const x = setup(); x.main.setStatus('pending'); await x.submit(400);
  x.docs.set('rentals/alias-rental', {...x.docs.get('rentals/pi_MAIN'), stripeRefund: null});
  const q = await x.service.preview({rentalId: 'alias-rental'}, admin);
  assert.equal(q.blocked, true); assert.equal(x.main.calls.length, 1);
  await assert.rejects(x.service.start({rentalId: 'alias-rental', requestId: 'refund-request-000002', amountCents: 100, quoteVersion: q.quoteVersion}, admin), {code: 'failed-precondition'});
});
test('a database write failure after Stripe success is recovered by the same persisted request', async () => {
  const x = setup(), create = x.main.client.refunds.create;
  const transaction = x.db.runTransaction.bind(x.db); let failCommit = false;
  x.db.runTransaction = fn => {
    if (failCommit) {failCommit = false; return Promise.reject(new Error('Firestore write unavailable'));}
    return transaction(fn);
  };
  x.main.client.refunds.create = async (...args) => {const refund = await create(...args); failCommit = true; return refund;};
  await x.submit(400); x.advance(61000); await x.service.tick();
  assert.equal(x.main.calls.length, 1);
  assert.equal(x.docs.get('rentals/pi_MAIN').totalRefunded, 4);
});
test('failed processor refunds are audited without reducing the charged amount', async () => {
  const x = setup(); x.main.setStatus('failed');
  assert.equal((await x.submit(400)).state, 'failed');
  assert.equal(x.docs.get('rentals/pi_MAIN').totalRefunded, 0);
  assert.equal(x.docs.get('rentals/pi_MAIN').totalCharged, 10);
  assert.equal(x.docs.get('rentals/pi_MAIN').stripeRefund.activeRequestId, null);
});
test('changed balances, invalid amounts, and excess refunds fail before a Stripe write', async () => {
  const x = setup(), q = await x.quote(); x.main.seedRefund(200);
  await assert.rejects(x.submit(300, requestId, q), {code: 'aborted'});
  for (const amount of [0, -1, 1.1, 801, '10']) await assert.rejects(x.submit(amount), {code: 'invalid-argument'});
  assert.equal(x.main.calls.length, 0);
});
test('uncaptured holds and unfinished local billing are blocked', async () => {
  const x = setup(); Object.assign(x.main.payments.get('pi_MAIN'), {status: 'requires_capture', amount_capturable: 1000, amount_received: 0});
  await assert.rejects(x.quote(), {code: 'failed-precondition'});
  const y = setup({rental: {billingOwner: 'local_station_v1', localSettlement: {state: 'processing'}}});
  await assert.rejects(y.quote(), {code: 'failed-precondition'});
  assert.equal(x.main.calls.length + y.main.calls.length, 0);
});
test('admin or explicit refund permission and the original client scope are required', async () => {
  const x = setup(), input = {rentalId: 'pi_MAIN'};
  const user = {uid: 'client-user', profile: {clientId: 'CLIENT_A', features: {rentals: true}, commands: {eject: true}}};
  await assert.rejects(x.service.preview(input, user), {code: 'permission-denied'});
  user.profile.commands.refund = true; await x.service.preview(input, user);
  user.profile.clientId = 'CLIENT_B'; await assert.rejects(x.service.preview(input, user), {code: 'permission-denied'});
  await assert.rejects(x.service.preview(input, {}), {code: 'unauthenticated'});
});
test('ambiguous account discovery and unavailable candidates cannot select a random account', async () => {
  const a = stripe(), b = stripe({account: 'acct_FR'});
  const x = setup({providers: [{mode: 'live', getClient: () => a.client}, {mode: 'live', getClient: () => b.client}]});
  await assert.rejects(x.quote(), {code: 'failed-precondition'});
  const y = setup({providers: [{mode: 'live', getClient: () => a.client}, {mode: 'test', getClient: () => {throw new Error('unavailable');}}]});
  await assert.rejects(y.quote(), {code: 'failed-precondition'});
  assert.equal(a.calls.length + b.calls.length, 0);
});
test('original account/mode evidence excludes another account containing the same ID', async () => {
  const a = stripe(), b = stripe({account: 'acct_FR'});
  const x = setup({rental: {stripeAccountId: 'acct_US', stripeMode: 'live'},
    providers: [{mode: 'live', getClient: () => a.client}, {mode: 'live', getClient: () => b.client}]});
  await x.submit(400); assert.equal(a.calls.length, 1); assert.equal(b.calls.length, 0);
});
test('conflicting payment IDs, a different station, and an unrelated final payment are rejected', async () => {
  const x = setup({rental: {paymentIntentId: 'pi_OTHER'}});
  await assert.rejects(x.quote(), {code: 'failed-precondition'});
  const y = setup(); y.main.payments.get('pi_MAIN').metadata.stationid = 'US9002';
  await assert.rejects(y.quote(), {code: 'failed-precondition'});
  const s = stripe({ids: ['pi_MAIN', 'pi_FINAL']});
  const z = setup({providers: [{mode: 'live', getClient: () => s.client}], rental: {finalPaymentIntentId: 'pi_FINAL'}});
  await assert.rejects(z.quote(), {code: 'failed-precondition'});
});
