/* eslint-env node */
const test = require('node:test');
const assert = require('node:assert/strict');
const {FakeDb: BaseDb} = require('./testsupport/ctf7FakeDb');
const {normalizeGuestPhone, phoneCheckoutPolicy, createPhoneCheckout, createRentalSms} = require('./phoneCheckout');
const {readClientMessagingPolicy, saveClientMessagingPolicy} = require('./phoneCheckout');
class FakeDb extends BaseDb {
  collection(name) { const base = super.collection(name), where = base.where;
    base.where = (field, op, value) => op !== '<=' ? where(field, op, value) : {limit() { return this; }, get: async () => ({docs:
      [...this.rows.keys()].filter(k => k.startsWith(`${name}/`) && this.rows.get(k)[field] instanceof Date && this.rows.get(k)[field] <= value)
        .map(k => this.snapshot(base.doc(k.split('/')[1])))})}; return base; }
}
function fixture() {
  const db = new FakeDb(), sends = [], checks = [];
  let clock = Date.parse('2026-10-22T08:00:00Z'), approved = true;
  const installation = {id: 'installation-001', stationId: 'US6000'};
  const kiosk = {pricing: {phoneCheckout: true}};
  const input = {phone: '+1 (202) 555-0100', smsConsent: true, requestId: 'checkout-001', pricingVersion: 'pricing-001'};
  db.rows.set('localStationPricing/pricing-001', {installationId: installation.id, pricing: {phoneVerificationRequired: true}});
  const verify = {send: async to => { sends.push(to); return {sid: `VE${String(sends.length).padStart(32, '0')}`}; },
    check: async (sid, code) => { checks.push({sid, code}); return {status: approved ? 'approved' : 'pending'}; }};
  const service = createPhoneCheckout({db, verify, now: () => clock});
  return {db, service, installation, kiosk, input, sends, checks, verify, now: () => clock,
    advance: ms => { clock += ms; }, incorrect: () => { approved = false; }};
}
test('international phone normalization, consent and immutable offer are required before sending', async () => {
  const f = fixture(); assert.equal(normalizeGuestPhone(f.input.phone), '+12025550100');
  assert.throws(() => normalizeGuestPhone('2025550100'), /country code/);
  assert.throws(() => phoneCheckoutPolicy({phoneCheckout: true, phoneReminderMinutes: 0}), /reminder delay/);
  await assert.rejects(f.service.send(f.installation, f.kiosk, {...f.input, smsConsent: false}), /Accept rental/);
  await assert.rejects(f.service.send(f.installation, f.kiosk, {...f.input, pricingVersion: 'missing-offer'}), /Refresh/);
  assert.deepEqual(f.sends, []);
  const result = await f.service.send(f.installation, f.kiosk, f.input);
  assert.equal(result.maskedPhone, '•••• 0100'); assert.equal(JSON.stringify(result).includes('+12025550100'), false);
});
test('wrong codes never authorize a rental and five checks exhaust a session', async () => {
  const f = fixture(), session = await f.service.send(f.installation, f.kiosk, f.input); f.incorrect();
  for (let i = 0; i < 5; i++) await assert.rejects(f.service.check(f.installation, f.kiosk, {...session, code: '123456'}), /incorrect/);
  await assert.rejects(f.service.check(f.installation, f.kiosk, {...session, code: '123456'}), /Too many/);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, {...session, transactionId: 'transaction-001', pricingVersion: f.input.pricingVersion}), /Verify/);
  assert.equal(f.checks.length, 5);
});
test('approved verification is installation-bound, expires and authorizes only one transaction', async () => {
  const f = fixture(), session = await f.service.send(f.installation, f.kiosk, f.input);
  await assert.rejects(f.service.check({...f.installation, id: 'other-installation'}, f.kiosk, {...session, code: '123456'}), /unavailable/);
  await f.service.check(f.installation, f.kiosk, {...session, code: '123456'});
  await f.service.check(f.installation, f.kiosk, {...session, code: '123456'}); assert.equal(f.checks.length, 1);
  const input = {...session, transactionId: 'transaction-001', pricingVersion: f.input.pricingVersion};
  const authorized = await f.service.authorize(f.installation, f.kiosk, input);
  assert.deepEqual(await f.service.authorize(f.installation, f.kiosk, input), authorized);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, {...input, transactionId: 'transaction-002'}), /another rental/);
  f.advance(120000); await assert.rejects(f.service.authorize(f.installation, f.kiosk, input), /expired/);
});
test('expired codes and disabled stations cannot verify or authorize', async () => {
  const f = fixture(), session = await f.service.send(f.installation, f.kiosk, f.input);
  await assert.rejects(f.service.check(f.installation, {pricing: {}}, {...session, code: '123456'}), /not enabled/);
  f.advance(600000); await assert.rejects(f.service.check(f.installation, f.kiosk, {...session, code: '123456'}), /expired/);
});
test('concurrent code sends and fresh sessions cannot bypass per-phone throttles', async () => {
  const f = fixture();
  const results = await Promise.allSettled([f.service.send(f.installation, f.kiosk, f.input), f.service.send(f.installation, f.kiosk, f.input)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); assert.equal(f.sends.length, 1);
  for (let i = 1; i < 5; i++) await f.service.send(f.installation, f.kiosk, {...f.input, requestId: `checkout-00${i + 1}`});
  await assert.rejects(f.service.send(f.installation, f.kiosk, {...f.input, requestId: 'checkout-006'}), /Too many/);
});
test('rental evidence must carry authorization for the exact transaction and pricing', async () => {
  const f = fixture(), session = await f.service.send(f.installation, f.kiosk, f.input);
  await f.service.check(f.installation, f.kiosk, {...session, code: '123456'});
  await f.service.authorize(f.installation, f.kiosk, {...session, transactionId: 'transaction-001', pricingVersion: f.input.pricingVersion});
  const event = {type: 'rental', phoneVerificationId: session.sessionId, transactionId: 'transaction-001', pricingVersion: f.input.pricingVersion, occurredAt: new Date(f.now()).toISOString()};
  const contact = await f.service.rentalContact(f.installation, event, {phoneVerificationRequired: true});
  assert.equal(contact.phone, '+12025550100');
  await assert.rejects(f.service.rentalContact(f.installation, {...event, transactionId: 'transaction-002'}, {phoneVerificationRequired: true}), /authorization/);
  await assert.rejects(f.service.rentalContact(f.installation, {...event, phoneVerificationId: undefined}, {phoneVerificationRequired: true}), /session/);
  f.advance(86400000); assert.deepEqual(await f.service.rentalContact(f.installation, event, {phoneVerificationRequired: true}), contact);
});
async function approved(f, requestId = 'checkout-second', installation = f.installation, pricingVersion = f.input.pricingVersion) {
  f.db.rows.set(`localStationPricing/${pricingVersion}`, {installationId: installation.id, pricing: {phoneVerificationRequired: true}});
  const session = await f.service.send(installation, f.kiosk, {...f.input, requestId, pricingVersion});
  await f.service.check(installation, f.kiosk, {...session, code: '123456'});
  return {...session, pricingVersion, transactionId: `transaction-${requestId}`};
}
const claim = f => [...f.db.rows.entries()].find(([key]) => key.startsWith('phoneCheckoutBorrows/'))?.[1];
test('two installations racing for the same normalized phone authorize exactly one release globally', async () => {
  const f = fixture(), other = {id: 'installation-002', stationId: 'US8002'};
  const a = await approved(f, 'request-first'), b = await approved(f, 'request-second', other, 'pricing-002');
  const results = await Promise.allSettled([f.service.authorize(f.installation, f.kiosk, a), f.service.authorize(other, f.kiosk, b)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'phone-outstanding');
  assert.equal(claim(f).state, 'reserved');
  assert.equal(JSON.stringify(claim(f)).includes('+12025550100'), false);
});
test('new sessions, expired authorizations and a cold backend cannot clear an unreported release', async () => {
  const f = fixture(), a = await approved(f, 'request-first');
  await f.service.authorize(f.installation, f.kiosk, a);
  f.advance(86400000);
  const b = await approved(f, 'request-second');
  const restarted = createPhoneCheckout({db: f.db, verify: f.verify, now: f.now});
  await assert.rejects(restarted.authorize(f.installation, f.kiosk, b), {code: 'phone-outstanding'});
  const event = {type: 'rental', phoneVerificationId: a.sessionId, transactionId: a.transactionId, pricingVersion: a.pricingVersion, occurredAt: new Date(f.now() - 86400000).toISOString()};
  const contact = await restarted.rentalContact(f.installation, event, {phoneVerificationRequired: true});
  await f.db.runTransaction(async tx => (await restarted.prepareOutcome(tx, f.installation, event, contact, 'rental-first'))());
  assert.equal(claim(f).state, 'active');
});
test('ambiguous and unproven failed dispatches hold the phone until inspected; definite failure releases it', async () => {
  const f = fixture(), a = await approved(f, 'request-first');
  await f.service.authorize(f.installation, f.kiosk, a);
  const contact = {phoneVerificationId: a.sessionId}, event = {transactionId: a.transactionId, type: 'uncertain', attempts: []};
  await f.db.runTransaction(async tx => (await f.service.prepareOutcome(tx, f.installation, event, contact, null))());
  const b = await approved(f, 'request-second');
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, b), {code: 'phone-outstanding'});
  await f.db.runTransaction(async tx => (await f.service.prepareOutcome(tx, f.installation, {...event, type: 'failed'}, contact, null))());
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, b), {code: 'phone-outstanding'});
  await assert.rejects(f.service.cancel(f.installation, f.kiosk, a), {code: 'phone-release-pending'});
  await f.db.runTransaction(async tx => (await f.service.prepareOutcome(tx, f.installation,
    {...event, type: 'failed', resolvesEventId: 'uncertain-event', physicallyVerified: true}, contact, null))());
  assert.equal(claim(f).state, 'released');
  await f.service.authorize(f.installation, f.kiosk, b);
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, a), {code: 'phone-used'});
});
test('only the exact returned rental releases the lock and late duplicate returns cannot unlock the next rental', async () => {
  const f = fixture(), a = await approved(f, 'request-first');
  await f.service.authorize(f.installation, f.kiosk, a);
  const rental = {phoneVerificationId: a.sessionId, installationId: f.installation.id, localTransactionId: a.transactionId};
  await f.db.runTransaction(async tx => (await f.service.prepareOutcome(tx, f.installation,
    {type: 'rental', transactionId: a.transactionId}, {phoneVerificationId: a.sessionId}, 'rental-first'))());
  await f.db.runTransaction(async tx => (await f.service.prepareReturn(tx, 'wrong-rental', rental, new Date(f.now()).toISOString()))());
  assert.equal(claim(f).state, 'active');
  await f.db.runTransaction(async tx => (await f.service.prepareReturn(tx, 'rental-first', rental, new Date(f.now()).toISOString()))());
  const b = await approved(f, 'request-second'); await f.service.authorize(f.installation, f.kiosk, b);
  await f.db.runTransaction(async tx => (await f.service.prepareReturn(tx, 'rental-first', rental, new Date(f.now()).toISOString()))());
  assert.equal(claim(f).sessionId, b.sessionId); assert.equal(claim(f).state, 'reserved');
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, a), {code: 'phone-used'});
});
test('only a reservation with no reported outcome can be abandoned and its verification cannot be reused', async () => {
  const f = fixture(), a = await approved(f, 'request-first');
  await f.service.authorize(f.installation, f.kiosk, a);
  await assert.rejects(f.service.cancel({...f.installation, id: 'other-installation'}, f.kiosk, a), /unavailable/);
  await f.service.cancel(f.installation, f.kiosk, a); await f.service.cancel(f.installation, f.kiosk, a);
  assert.equal(claim(f).state, 'released');
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, a), {code: 'phone-used'});
  const b = await approved(f, 'request-second'); await f.service.authorize(f.installation, f.kiosk, b);
  const crypto = require('node:crypto'), id = crypto.createHash('sha256').update(JSON.stringify({installationId: f.installation.id, transactionId: b.transactionId})).digest('hex');
  f.db.rows.set(`localStationTransactions/${id}`, {state: 'uncertain'});
  await assert.rejects(f.service.cancel(f.installation, f.kiosk, b), {code: 'phone-release-pending'});
});
test('pre-policy outstanding phone sessions are checked when first claiming a number', async () => {
  const f = fixture();
  f.db.rows.set('phoneCheckoutSessions/legacy-session', {phone: '+12025550100', installationId: 'installation-legacy', authorizedTransactionId: 'transaction-legacy'});
  const a = await approved(f, 'request-first');
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, a), {code: 'phone-outstanding'});
  const crypto = require('node:crypto'), id = crypto.createHash('sha256').update(JSON.stringify({installationId: 'installation-legacy', transactionId: 'transaction-legacy'})).digest('hex');
  f.db.rows.set(`localStationTransactions/${id}`, {state: 'rental', rentalId: 'rental-legacy'});
  f.db.rows.set('rentals/rental-legacy', {status: 'returned', returnTime: new Date(f.now()).toISOString()});
  await f.service.authorize(f.installation, f.kiosk, a);
  assert.equal(claim(f).sessionId, a.sessionId);
  // Even an old session without lifecycle markers cannot replay a recorded outcome.
  const ownId = crypto.createHash('sha256').update(JSON.stringify({installationId: f.installation.id, transactionId: a.transactionId})).digest('hex');
  f.db.rows.set(`localStationTransactions/${ownId}`, {state: 'rental', rentalId: 'own-rental'});
  await assert.rejects(f.service.authorize(f.installation, f.kiosk, a), {code: 'phone-used'});
});
function messages() {
  const f = fixture(), sent = [], fetched = [];
  let failure = null;
  const receiptService = {link: ({rentalId}) => ({receiptUrl: `https://receipts.example/receipt/${rentalId}?key=signed`})};
  const service = createRentalSms({db: f.db, now: f.now, receiptService,
    sendMessage: async message => { sent.push(message); if (failure) throw failure; return {sid: `SM${sent.length}`, status: 'queued'}; },
    fetchMessage: async sid => { fetched.push(sid); return {sid, status: 'delivered'}; }});
  const rental = {rentalTime: new Date(f.now()).toISOString(), status: 'rented', localTransactionId: 'transaction-001'};
  f.db.rows.set('rentals/rental-001', rental);
  const schedule = () => f.db.runTransaction(async tx => service.schedule(tx, 'rental-001', rental, {phone: '+12025550100'}, {phoneReminderMinutes: 120}));
  return {...f, service, sent, fetched, rental, schedule, fail: error => { failure = error; }};
}
test('one due reminder is claimed once across workers, then delivery is checked without resending', async () => {
  const f = messages(); await f.schedule(); await f.service.tick(); assert.equal(f.sent.length, 0);
  f.advance(7200000); await Promise.all([f.service.tick(), f.service.tick()]); assert.equal(f.sent.length, 1);
  assert.match(f.sent[0].body, /return your charger/); assert.match(f.sent[0].body, /key=signed/);
  f.advance(60000); await f.service.tick(); await f.service.tick(); assert.equal(f.sent.length, 1); assert.equal(f.fetched.length, 1);
});
test('a recorded return cancels a due reminder and queues exactly one signed receipt confirmation', async () => {
  const f = messages(); await f.schedule(); f.advance(7200000);
  f.rental.status = 'returned'; f.rental.returnTime = new Date(f.now()).toISOString();
  await f.db.runTransaction(async tx => f.service.returned(tx, 'rental-001', f.rental, '+12025550100'));
  await f.service.tick(); await f.service.tick(); assert.equal(f.sent.length, 1);
  assert.match(f.sent[0].body, /was returned/); assert.match(f.sent[0].body, /receipt\/rental-001\?key=signed/);
});
test('ambiguous send failures and opt outs never automatically resend a text', async () => {
  for (const error of [new Error('timeout'), Object.assign(new Error('opt out'), {status: 400, code: 21610})]) {
    const f = messages(); await f.schedule(); f.advance(7200000); f.fail(error);
    await f.service.tick(); f.advance(86400000); await f.service.tick(); assert.equal(f.sent.length, 1);
    const job = [...f.db.rows.entries()].find(([key]) => key.startsWith('phoneCheckoutMessages/'))[1];
    assert.equal(job.state, error.code === 21610 ? 'opted_out' : 'needs_review');
  }
});
test('return confirmation is still scheduled when reminders are switched off', async () => {
  const f = messages(); await f.db.runTransaction(async tx => f.service.schedule(tx, 'rental-001', f.rental, {phone: '+12025550100'}, {phoneRemindersEnabled: false}));
  assert.equal([...f.db.rows.keys()].some(key => key.startsWith('phoneCheckoutMessages/')), false);
  f.rental.returnTime = new Date(f.now()).toISOString(); f.rental.status = 'returned';
  await f.db.runTransaction(async tx => f.service.returned(tx, 'rental-001', f.rental, '+12025550100'));
  await f.service.tick(); assert.equal(f.sent.length, 1);
});
test('client-specific reminder delay defaults to two hours and remains isolated between clients', async () => {
  const f = fixture(); assert.deepEqual(await readClientMessagingPolicy(f.db, 'CLIENT_A'), {phoneReminderMinutes: 120, phoneRemindersEnabled: true});
  await saveClientMessagingPolicy(f.db, {clientId: 'client_a', phoneReminderMinutes: 45, phoneRemindersEnabled: true}, f.now);
  assert.equal((await readClientMessagingPolicy(f.db, 'CLIENT_A')).phoneReminderMinutes, 45);
  assert.equal((await readClientMessagingPolicy(f.db, 'CLIENT_B')).phoneReminderMinutes, 120);
  await assert.rejects(saveClientMessagingPolicy(f.db, {clientId: 'CLIENT_A', phoneReminderMinutes: 3}), /reminder delay/);
});
test('manual reminder requests are idempotent, throttled and rejected after return', async () => {
  const f = messages(); f.rental.phoneVerificationId = 'verification-001'; f.rental.localTransactionId = 'transaction-001';
  f.db.rows.set('phoneCheckoutSessions/verification-001', {smsConsent: true, phone: '+12025550100', authorizedTransactionId: 'transaction-001'});
  await f.schedule();
  await f.service.requestReminder('rental-001', 'manual-request-001');
  await f.service.requestReminder('rental-001', 'manual-request-001');
  await assert.rejects(f.service.requestReminder('rental-001', 'manual-request-002'), /past hour/);
  await f.service.tick(); assert.equal(f.sent.length, 1);
  f.advance(7200000); await f.service.tick(); assert.equal(f.sent.length, 1);
  const rental = f.db.rows.get('rentals/rental-001'); rental.returnTime = new Date(f.now()).toISOString(); rental.status = 'returned';
  await assert.rejects(f.service.requestReminder('rental-001', 'manual-request-003'), /outstanding/);
});
test('a dispatch interrupted by worker death is visible for review and is never resent', async () => {
  const f = messages(); await f.schedule();
  const job = [...f.db.rows.entries()].find(([key]) => key.startsWith('phoneCheckoutMessages/'))[1];
  job.state = 'sending'; job.dueAt = new Date(f.now());
  await f.service.tick(); assert.equal(f.sent.length, 0);
  assert.equal(f.db.rows.get('rentals/rental-001').smsReminder.state, 'needs_review');
  await f.service.tick(); assert.equal(f.sent.length, 0);
});
