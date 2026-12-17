/* eslint-env node */
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const {FakeDb} = require('./testsupport/ctf7FakeDb');
const {createMobileCheckout, OWNER} = require('./mobileCheckout');
const {physicalVendProven} = require('./rentalReceipt');
function fixture(option = 'FULLPRICE', options = {}) {
  const db = new FakeDb(), calls = [], intents = new Map(), checkoutSessions = new Map(), refunds = new Map(), extraOperations = new Map();
  let clock = Date.parse('2026-11-22T10:00:00Z'), vendState = 'dispensed', inventoryState = 'available', failCreate = false;
  const removed = new Set();
  const kiosk = {stationid: 'CD0001', active: true, enabled: true, info: {country: 'US', client: 'CHARGEDROPS', location: 'Phoenix', place: 'Test venue'},
    hardware: {type: 'CK12', gateway: 'STRIPE', gatewayoptions: option, power: 80},
    pricing: {profile: 'TEST', webapp: true, text: 'PURCHASE - SIMPLE DAILY', currency: 'USD', authamount: 2, buyprice: 35,
      dailyprice: 5, initialperiod: 24, overdue: 1, rate: [{time: 60, price: 2}, {time: 1440, price: 5}], taxrate: 0},
    modules: [{id: '123456789012345', slots: [1, 2, 3, 4].map(position => ({position}))}],
    mobileCheckout: {enabled: true, protocolVerified: true, returnPathVerified: true, exclusiveControlVerified: true,
      mqttModules: [{productKey: 'CD0001', clientId: '123456789012345', moduleId: '123456789012345', topicVersion: 'user', slotCount: 4}]}};
  db.rows.set('kiosks/id-CD0001', kiosk);
  const config = {enabled: true, profiles: {TEST: {mode: 'test', country: 'US', accountId: 'acct_test', secretName: 'STRIPE_TEST_SECRET_KEY'}}};
  const gateway = {availability: async () => ({state: inventoryState, candidates: inventoryState === 'available' ?
    [1, 2].map(slot => ({moduleId: kiosk.modules[0].id, board: 1, slot, chargerId: String(10000 + slot), batteryLevel: 95})).filter(c => !removed.has(c.chargerId)) : []}),
  async vend(k, candidate, mark) {calls.push(['vend', candidate.chargerId]); if (vendState === 'failed') return {state: 'failed'};
    await mark(); calls.push(['motor']); if (vendState === 'throw') throw new Error('connection-lost-after-dispatch');
    if (vendState === 'dispensed') removed.add(candidate.chargerId);
    return {state: vendState, confirmedAt: new Date(clock).toISOString(), confirmationSource: 'mobile_popup_ack_and_absence'};},
  verifyReturn: async () => true,
  stock: async () => [{slots: [1, 2].map(slot => ({chargerId: String(10000 + slot), present: !removed.has(String(10000 + slot))}))}]};
  const stripe = {accounts: {retrieve: async () => ({id: 'acct_test', country: 'US'})},
    checkout: {sessions: {
      async create(params, opts) {calls.push(['create-session', params, opts]); const id = `cs_${params.client_reference_id}`;
        if (!checkoutSessions.has(id)) checkoutSessions.set(id, {id, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', livemode: false,
          client_reference_id: params.client_reference_id, metadata: params.metadata, ui_mode:params.ui_mode, client_secret:['embedded_page','elements'].includes(params.ui_mode)?`${id}_secret_private`:null, params});
        if (failCreate) {failCreate = false; throw new Error('response-lost');} return checkoutSessions.get(id);},
      async retrieve(id) {const s = checkoutSessions.get(id); return {...s, payment_intent: s.paymentIntentId ? structuredClone(intents.get(s.paymentIntentId)) : null};},
      async expire(id) {calls.push(['expire', id]); checkoutSessions.get(id).status = 'expired';},
    }}, paymentIntents: {
      async retrieve(id) {return structuredClone(intents.get(id));},
      async cancel(id) {calls.push(['cancel', id]); const p = intents.get(id); p.status = 'canceled'; p.amount_capturable = 0; return p;},
      async capture(id, params, key) {calls.push(['capture', id, params, key]); const p = intents.get(id);
        p.status = 'succeeded'; p.amount_received = params.amount_to_capture; p.amount_capturable = 0;
        p.latest_charge.amount_captured = p.amount_received; p.latest_charge.captured = true; p.latest_charge.paid = true; return structuredClone(p);},
      async create(params, key) {calls.push(['extra', params, key]);
        if (extraOperations.has(key.idempotencyKey)) return structuredClone(intents.get(extraOperations.get(key.idempotencyKey)));
        const id = `pi_extra${intents.size}`;
        const p = {...params, id, livemode: false, capture_method: 'automatic', amount_capturable: 0, status: 'succeeded', amount_received: params.amount,
          latest_charge: {id: `ch_extra${intents.size}`, payment_intent: id, amount: params.amount, currency: params.currency,
            paid: true, captured: true, amount_refunded: 0, amount_captured: params.amount, payment_method_details: {card: {last4: '4242'}}}};
        intents.set(id, p); extraOperations.set(key.idempotencyKey, id); return structuredClone(p);},
    }, refunds: {async list(params) {return {data: [...refunds.values()].filter(r => r.payment_intent === params.payment_intent), has_more: false};},
    async create(params, key) {calls.push(['refund', params, key]);
      if (refunds.has(key.idempotencyKey)) return refunds.get(key.idempotencyKey);
      const pi = intents.get(params.payment_intent), amount = params.amount ?? pi.amount_received;
      pi.latest_charge.amount_refunded += amount; const result = {id: `re_test${refunds.size}`, status: 'succeeded', amount,
        currency: pi.currency, payment_intent: pi.id, charge: pi.latest_charge.id};
      refunds.set(key.idempotencyKey, result); return result;}}};
  const service = createMobileCheckout({db, gateway, getStripeClient: async () => stripe, getConfig: async () => config,
    now: () => clock, sendSms: async message => {calls.push(['sms', message]); return {sid: 'SM_test'};},...options});
  return {db, service, calls, kiosk, config, intents, gateway, stripe, refunds, extraOperations,
    setVend(state) {vendState = state;}, setInventory(state) {inventoryState = state;}, advance(ms) {clock += ms;},
    loseCreate() {failCreate = true;},
    async start(extra = {}) {const offer = await service.station('CD0001');
      const input = {stationId: 'CD0001', offerVersion: offer.offerVersion,termsVersion:offer.termsVersion, accepted: true,
        requestId: crypto.randomUUID(), requestToken: crypto.randomBytes(32).toString('base64url'), ...extra};
      return {input, result: await service.start(input)};},
    paid(id, patch = {}) {const session = checkoutSessions.get(`cs_${id}`), p = session.params;
      const pi = {id: `pi_${id.replaceAll('-', '')}`, amount: p.line_items[0].price_data.unit_amount,
        currency: 'usd', livemode: false, capture_method: option === 'FULLPRICE' ? 'manual' : 'automatic',
        status: option === 'FULLPRICE' ? 'requires_capture' : 'succeeded',
        amount_received: option === 'FULLPRICE' ? 0 : 200, amount_capturable: option === 'FULLPRICE' ? p.line_items[0].price_data.unit_amount : 0, metadata: p.payment_intent_data.metadata,
        customer: 'cus_test', payment_method: 'pm_test', latest_charge: {id: `ch_${id.replaceAll('-', '')}`, payment_intent: `pi_${id.replaceAll('-', '')}`,
          amount: p.line_items[0].price_data.unit_amount, currency: 'usd', captured: option !== 'FULLPRICE', paid: true,
          amount_refunded: 0, amount_captured: option === 'FULLPRICE' ? 0 : 200,
          payment_method_details: {card: {brand: 'visa', last4: '4242'}}}, ...patch};
      intents.set(pi.id, pi); session.paymentIntentId = pi.id; session.status = 'complete'; return pi;},
    async returnCharger(id, receivedAt = new Date(clock).toISOString()) {const flow = db.rows.get(`mobileCheckouts/${id}`);
      await service.returned({stationId: 'CD0001', provisionId: 'id-CD0001', moduleId: flow.candidate.moduleId,
        chargerId: flow.candidate.chargerId, slot: flow.candidate.slot, receivedAt});},
  };
}
test('availability runs before any Stripe operation and rejects unavailable inventory', async () => {
  for (const state of ['offline', 'sold_out']) {
    const f = fixture(); f.setInventory(state); const offer = await f.service.station('CD0001');
    assert.equal(offer.availability, state); assert.equal(f.calls.length, 0);
    await assert.rejects(f.start(), /No charged power bank/); assert.equal(f.calls.length, 0);
  }
});
test('commissioning, station enablement and account configuration fail closed', async () => {
  const f = fixture(); f.kiosk.mobileCheckout.returnPathVerified = false;
  await assert.rejects(f.service.station('CD0001'), /being prepared/);
  f.kiosk.enabled = false; await assert.rejects(f.service.station('CD0001'), /unavailable/);
  assert.equal(f.calls.length, 0);
});
function approvePhysicalTest(f) {
  Object.assign(f.kiosk.mobileCheckout, {protocolVerified:false,returnPathVerified:false,exclusiveControlVerified:false});
  f.config.physicalTestApprovals={CD0001:{mode:'physical_test',stationId:'CD0001',provisionId:'id-CD0001',
    authorizedBy:'owner',authorizedAt:'2026-11-22T09:59:00Z'}};
}
test('explicit owner-approved physical test permits first rental and return without fabricating verification',async()=>{
 const f=fixture();approvePhysicalTest(f);const {result}=await f.start();
 f.paid(result.checkoutId);await f.service.reconcile(result.checkoutId);
 assert.equal(f.calls.filter(c=>c[0]==='motor').length,1);
 f.advance(60000);await f.returnCharger(result.checkoutId);await f.service.settle(result.checkoutId);
 assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).state,'returned');
 assert.equal(f.kiosk.mobileCheckout.returnPathVerified,false);
});
test('physical test approval is station-specific, provision-specific, explicit, current and revocable',async()=>{
 for(const patch of [{stationId:'CD0002'},{provisionId:'another-device'},{mode:'fixture'},{authorizedBy:''},
   {authorizedAt:'2026-11-23T00:00:00Z'},{revokedAt:'2026-11-22T10:00:00Z'}]){
  const f=fixture();approvePhysicalTest(f);Object.assign(f.config.physicalTestApprovals.CD0001,patch);
  await assert.rejects(f.start(),/being prepared/);assert.equal(f.calls.length,0);
 }
 const f=fixture();approvePhysicalTest(f);f.kiosk.enabled=false;
 await assert.rejects(f.start(),/unavailable/);assert.equal(f.calls.length,0);
});
test('revoked physical test approval prevents a paid checkout from dispatching',async()=>{
 const f=fixture();approvePhysicalTest(f);const {result}=await f.start();f.paid(result.checkoutId);
 f.config.physicalTestApprovals.CD0001.revokedAt='2026-11-22T10:00:00Z';
 await assert.rejects(f.service.reconcile(result.checkoutId),/being prepared/);
 assert.equal(f.calls.some(c=>c[0]==='motor'),false);
});
test('renamed three-digit CD001 resolves by its unchanged provision record', async () => {
  const f=fixture();f.kiosk.stationid='CD001';
  const station=await f.service.station('CD001');
  assert.equal(station.stationId,'CD001');assert.equal(station.availability,'available');
  assert.equal((await f.service.loadStation('CD001')).provisionid,'id-CD0001');
});
test('checkout uses immutable dashboard pricing and reserves before Stripe creation', async () => {
  const f = fixture(), {result, input} = await f.start({amount: 1, currency: 'eur'});
  const create = f.calls.find(c => c[0] === 'create-session');
  assert.equal(create[1].line_items[0].price_data.unit_amount, 3500);
  assert.equal(create[1].line_items[0].price_data.currency, 'usd');
  assert.equal(create[1].payment_intent_data.capture_method, 'manual');
  assert.equal(create[1].payment_intent_data.setup_future_usage, 'off_session');
  assert.equal(result.state, 'checkout_open'); assert.equal(result.token, input.requestToken);
  assert.equal([...f.db.rows.keys()].filter(k => k.startsWith('kioskTerminalReservations/')).length, 1);
  assert.equal(f.calls.some(c => c[0] === 'vend'), false);
});
test('a configured $1 manual hold preserves rental rates and settles a $3 return with the hold released',async()=>{
 const f=fixture();f.kiosk.mobileCheckout.authorizationSource='dashboard_authamount';f.kiosk.pricing.authamount=1;
 f.kiosk.pricing.text='PURCHASE - HOURLY';f.kiosk.pricing.hourlyprice=3;
 f.kiosk.pricing.rate=Array.from({length:12},(_,i)=>({time:(i+1)*60,price:Math.min((i+1)*3,35)}));
 const station=await f.service.station('CD0001');
 assert.equal(station.amountCents,100);assert.equal(station.authorizationOnly,true);
 assert.equal(station.pricing.authorizationCents,100);assert.equal(station.pricing.hourlyCents,300);assert.equal(station.pricing.capCents,3500);
 const {result}=await f.start(),pi=f.paid(result.checkoutId);await f.service.reconcile(result.checkoutId);
 const create=f.calls.find(c=>c[0]==='create-session');
 assert.equal(create[1].line_items[0].price_data.unit_amount,100);assert.equal(create[1].payment_intent_data.capture_method,'manual');
 f.advance(60000);await f.returnCharger(result.checkoutId);await f.service.settle(result.checkoutId);
 assert.equal(f.calls.filter(c=>c[0]==='extra').length,1);assert.equal(f.calls.find(c=>c[0]==='extra')[1].amount,300);
 assert.equal(f.intents.get(pi.id).status,'canceled');
 const rental=f.db.rows.get(`rentals/${pi.id}`);
 assert.equal(rental.paymentSettlement.finalChargeCents,300);assert.equal(rental.totalReleased,1);
});
test('configured authorization stays within Stripe minimum and the rental cap and changes the accepted offer',async()=>{
 const f=fixture(),original=await f.service.station('CD0001');
 f.kiosk.mobileCheckout.authorizationSource='dashboard_authamount';
 assert.notEqual((await f.service.station('CD0001')).offerVersion,original.offerVersion);
 for(const amount of [0,0.49,36]){f.kiosk.pricing.authamount=amount;await assert.rejects(f.service.station('CD0001'),/needs review|exceeds its rental cap/);}
 assert.equal(f.calls.length,0);
});
test('concurrent customers reserve distinct chargers; a third cannot create a payment', async () => {
  const f = fixture(); const first = await f.start(), second = await f.start();
  assert.notEqual(f.db.rows.get(`mobileCheckouts/${first.result.checkoutId}`).candidate.chargerId,
    f.db.rows.get(`mobileCheckouts/${second.result.checkoutId}`).candidate.chargerId);
  await assert.rejects(f.start(), /No charged power bank/);
  assert.equal(f.calls.filter(c => c[0] === 'create-session').length, 2);
});
test('request ID alone cannot recover a private checkout or its token', async () => {
  const f = fixture(), {input, result} = await f.start();
  await assert.rejects(f.service.start({...input, requestToken: 'x'.repeat(43)}), /not found/);
  await assert.rejects(f.service.status(result.checkoutId, 'x'.repeat(43)), /not found/);
  const repeated = await f.service.start(input); assert.equal(repeated.checkoutId, result.checkoutId);
  assert.equal(f.calls.filter(c => c[0] === 'create-session').length, 1);
});
test('wrong amount, metadata, currency or Stripe mode never triggers a motor or refund', async () => {
  for (const patch of [{amount: 1}, {currency: 'eur'}, {livemode: true}, {metadata: {}}]) {
    const f = fixture(), {result} = await f.start(); f.paid(result.checkoutId, patch);
    await assert.rejects(f.service.reconcile(result.checkoutId), /verification/);
    assert.equal(f.calls.some(c => ['vend', 'cancel', 'refund'].includes(c[0])), false);
  }
});
test('processor confirmation triggers one vend independently of the browser and creates current-system rental', async () => {
  const f = fixture(), {result} = await f.start(); const pi = f.paid(result.checkoutId);
  await Promise.all([f.service.reconcile(result.checkoutId), f.service.reconcile(result.checkoutId)]);
  await f.service.tick(); assert.equal(f.calls.filter(c => c[0] === 'vend').length, 1);
  const rental = f.db.rows.get(`rentals/${pi.id}`);
  assert.equal(rental.status, 'rented'); assert.equal(rental.billingOwner, OWNER);
  assert.equal(rental.checkoutMethod, 'qr'); assert.equal(rental.rentalStationid, 'CD0001');
  assert.equal(rental.card_last4, '4242'); assert.equal(physicalVendProven(rental), true);
  assert.equal('sn' in rental, false, 'legacy numeric-sn return/sweep processors must not own this rental');
});
test('ambiguous motor outcomes are never repeated or automatically refunded', async () => {
  for (const outcome of ['verification_pending', 'throw']) {
    const f = fixture(), {result} = await f.start(); f.paid(result.checkoutId); f.setVend(outcome);
    await f.service.reconcile(result.checkoutId).catch(() => {}); await f.service.tick(); await f.service.tick();
    assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).state, 'verification_pending');
    assert.equal(f.calls.filter(c => c[0] === 'vend').length, 1);
    assert.equal(f.calls.some(c => ['cancel', 'refund'].includes(c[0])), false);
  }
});
test('expired or canceled reservation cannot vend after authorization', async () => {
  const f = fixture(), {result} = await f.start(); f.paid(result.checkoutId); f.advance(600001);
  await f.service.tick(); assert.equal(f.calls.filter(c => c[0] === 'vend').length, 0);
  assert.equal(f.calls.some(c => c[0] === 'cancel'), true);
});
test('pricing change after customer acceptance cancels authorization without vending', async () => {
  const f = fixture(), {result} = await f.start(); f.paid(result.checkoutId); f.kiosk.pricing.buyprice = 40;
  await f.service.tick(); assert.equal(f.calls.some(c => c[0] === 'vend'), false);
  assert.equal(f.calls.some(c => c[0] === 'cancel'), true);
});
test('return uses the same rental and Stripe-confirmed total; optional SMS follows settlement once', async () => {
  const f = fixture(), {result} = await f.start({smsConsent: true, phone: '+1 (555) 123-4567'}); const pi = f.paid(result.checkoutId);
  await f.service.tick(); f.advance(30 * 60000); await f.returnCharger(result.checkoutId);
  await f.service.notify(result.checkoutId); assert.equal(f.calls.some(c => c[0] === 'sms'), false);
  await f.service.tick(); await f.service.tick();
  const rental = f.db.rows.get(`rentals/${pi.id}`);
  assert.equal(rental.status, 'returned'); assert.equal(rental.paymentSettlement.finalChargeCents, 200);
  assert.equal(f.calls.filter(c => c[0] === 'sms').length, 1);
  assert.match(f.calls.find(c => c[0] === 'sms')[1].body, /Total charged: \$2.00/);
});
test('a disabled station still accepts a physically verified return', async () => {
  const f = fixture(), {result} = await f.start(); const pi = f.paid(result.checkoutId); await f.service.tick();
  f.advance(60000); f.kiosk.enabled = false; await f.returnCharger(result.checkoutId); await f.service.tick();
  assert.equal(f.db.rows.get(`rentals/${pi.id}`).status, 'returned');
});
test('INITIALPRICE final payment is saved once and adjusted by refund after a late return', async () => {
  const f = fixture('INITIALPRICE'), {result} = await f.start(); const pi = f.paid(result.checkoutId); await f.service.tick();
  f.advance(86400001); await f.service.tick(); await f.service.tick();
  assert.equal(f.calls.filter(c => c[0] === 'extra').length, 1);
  // A delayed physical observation with its original arrival time lowers the amount.
  const rental = f.db.rows.get(`rentals/${pi.id}`);
  await f.returnCharger(result.checkoutId, new Date(Date.parse(rental.rentalTime) + 60_000).toISOString()); await f.service.tick();
  assert.equal(f.calls.filter(c => c[0] === 'extra').length, 1);
  assert.equal(f.db.rows.get(`rentals/${pi.id}`).paymentSettlement.finalChargeCents, 200);
});
test('no SMS consent means no phone storage or outbound message', async () => {
  const f = fixture(), {result} = await f.start({phone: '+15551234567'}); f.paid(result.checkoutId); await f.service.tick();
  f.advance(60000); await f.returnCharger(result.checkoutId); await f.service.tick();
  assert.equal(f.db.rows.has(`mobileCheckoutContacts/${result.checkoutId}`), false);
  assert.equal(f.calls.some(c => c[0] === 'sms'), false);
});
test('a delayed initial Stripe response cannot reopen a physically completed rental', async () => {
  const f = fixture(), offer = await f.service.station('CD0001');
  const input = {stationId: 'CD0001', requestId: crypto.randomUUID(), requestToken: crypto.randomBytes(32).toString('base64url'), accepted: true, offerVersion: offer.offerVersion,termsVersion:offer.termsVersion};
  const original = f.stripe.checkout.sessions.create; let release, entered;
  const gate = new Promise(resolve => {release = resolve;}); const ready = new Promise(resolve => {entered = resolve;});
  let first = true;
  f.stripe.checkout.sessions.create = async (...args) => {const result = await original(...args);
    if (first) {first = false; entered(); await gate;} return result;};
  const starting = f.service.start(input); await ready;
  f.paid(input.requestId); await f.service.reconcile(input.requestId);
  assert.equal(f.db.rows.get(`mobileCheckouts/${input.requestId}`).state, 'rented');
  release(); const result = await starting;
  assert.equal(result.state, 'rented'); assert.equal(f.calls.filter(c => c[0] === 'motor').length, 1);
});
test('an expired worker lease cannot cross the motor boundary after cancellation claims cleanup', async () => {
  const f = fixture(), {result} = await f.start(); f.paid(result.checkoutId);
  const original = f.gateway.vend; let release, entered;
  const gate = new Promise(resolve => {release = resolve;}); const ready = new Promise(resolve => {entered = resolve;});
  f.gateway.vend = async (...args) => {entered(); await gate; return original(...args);};
  const first = f.service.reconcile(result.checkoutId).catch(() => {}); await ready;
  f.advance(120001); await f.service.cancel(result.checkoutId, result.token);
  release(); await first;
  assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).state, 'canceled');
  assert.equal(f.calls.filter(c => c[0] === 'motor').length, 0);
});
test('a lost final-payment response is recovered before applying a changed return total', async () => {
  const f = fixture('INITIALPRICE'), {result} = await f.start(); const pi = f.paid(result.checkoutId); await f.service.tick();
  f.advance(86400001); const original = f.stripe.paymentIntents.create; let lose = true;
  f.stripe.paymentIntents.create = async (...args) => {const value = await original(...args); if (lose) {lose = false; throw new Error('response-lost');} return value;};
  await f.service.tick();
  const rental = f.db.rows.get(`rentals/${pi.id}`);
  await f.returnCharger(result.checkoutId, new Date(Date.parse(rental.rentalTime) + 60000).toISOString()); await f.service.tick();
  assert.equal(f.extraOperations.size, 1);
  assert.equal(f.db.rows.get(`rentals/${pi.id}`).paymentSettlement.finalChargeCents, 200);
});
test('a pending refund cannot produce a completed total or final SMS on retry', async () => {
  const f = fixture(), {result} = await f.start({smsConsent: true, phone: '+15551234567'}); const pi = f.paid(result.checkoutId);
  await f.service.tick(); f.advance(86400001); await f.service.tick();
  const rental = f.db.rows.get(`rentals/${pi.id}`);
  await f.returnCharger(result.checkoutId, new Date(Date.parse(rental.rentalTime) + 60000).toISOString());
  const original = f.stripe.refunds.create;
  f.stripe.refunds.create = async (...args) => {const value = await original(...args); value.status = 'pending'; return value;};
  await f.service.tick(); await f.service.tick();
  assert.notEqual(f.db.rows.get(`rentals/${pi.id}`).paymentSettlement.status, 'completed');
  assert.equal(f.calls.filter(c => c[0] === 'sms').length, 0);
});
test('unresolved return evidence blocks a non-return charge even when the bank is absent now', async () => {
  const f = fixture(), {result} = await f.start(); const pi = f.paid(result.checkoutId); await f.service.tick();
  f.advance(86400001);
  f.db.rows.set('mobileCheckoutReturns/unresolved', {state: 'pending', report: {chargerId: '10001', receivedAt: new Date().toISOString()}});
  await f.service.tick(); assert.equal(f.calls.some(c => c[0] === 'capture'), false);
  assert.equal(f.db.rows.get(`rentals/${pi.id}`).status, 'rented');
});
test('offline stock proof defers non-return charging', async () => {
  const f = fixture(), {result} = await f.start(); f.paid(result.checkoutId); await f.service.tick();
  f.advance(86400001); f.gateway.stock = async () => {throw new Error('offline');};
  await f.service.tick(); assert.equal(f.calls.some(c => ['capture', 'extra'].includes(c[0])), false);
});
test('a definitive failed vend cancels payment and closes its dashboard records', async () => {
  const f = fixture(), {result} = await f.start(); const pi = f.paid(result.checkoutId); f.setVend('failed'); await f.service.tick();
  assert.equal(f.db.rows.get(`rentals/${pi.id}`).status, 'vend_failed');
  assert.equal(f.db.rows.get(`kioskTerminalInteractions/${result.checkoutId}`).outcome, 'vend_failed');
});
test('failed-vend refund cleanup retries without another motor command', async () => {
  const f = fixture('INITIALPRICE'), {result} = await f.start(); const pi = f.paid(result.checkoutId); f.setVend('failed');
  const original = f.stripe.refunds.create;
  f.stripe.refunds.create = async (...args) => {const value = await original(...args); value.status = 'pending'; return value;};
  await f.service.tick();
  assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).state, 'cleanup_pending');
  for (const refund of f.refunds.values()) refund.status = 'succeeded';
  f.stripe.refunds.create = original; await f.service.tick();
  assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).state, 'failed');
  assert.equal(f.db.rows.get(`rentals/${pi.id}`).paymentResolution, 'refunded');
  assert.equal(f.calls.filter(c => c[0] === 'vend').length, 1);
});
test('settled purchases close polling and an exact late return reopens settlement and SMS', async () => {
  const f = fixture(), {result} = await f.start({smsConsent: true, phone: '+15551234567'}); const pi = f.paid(result.checkoutId);
  await f.service.tick(); f.advance(86400001); await f.service.tick();
  assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).state, 'purchased');
  f.gateway.stock = async () => {throw new Error('should-not-poll-closed-rental');};
  assert.equal((await f.service.tick()).checked, 0);
  const rental = f.db.rows.get(`rentals/${pi.id}`);
  await f.returnCharger(result.checkoutId, new Date(Date.parse(rental.rentalTime) + 60000).toISOString()); await f.service.tick();
  assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).state, 'returned');
  assert.equal(f.db.rows.get(`rentals/${pi.id}`).paymentSettlement.finalChargeCents, 200);
  assert.equal(f.calls.filter(c => c[0] === 'sms').length, 1);
});
test('inventory-recovered returns hold unknown-time settlement for review', async () => {
  const f = fixture(), {result} = await f.start(); const pi = f.paid(result.checkoutId); await f.service.tick();
  f.advance(60000);
  f.gateway.availability = async () => ({state: 'available', candidates: [{moduleId: f.kiosk.modules[0].id, board: 1, slot: 1, chargerId: '10001', batteryLevel: 95}]});
  await f.service.station('CD0001'); await f.service.tick();
  const rental = f.db.rows.get(`rentals/${pi.id}`);
  assert.equal(rental.status, 'returned'); assert.equal(rental.paymentSettlement.status, 'review_required');
  assert.equal(f.calls.some(c => ['capture', 'extra', 'refund'].includes(c[0])), false);
});
test('public terms information remains available while customer checkout is disabled',async()=>{
 const f=fixture();f.config.enabled=false;f.kiosk.mobileCheckout.enabled=false;f.kiosk.mobileCheckout.publicCitySlug='phoenix';
 const info=await f.service.stationInfo('CD0001');assert.equal(info.termsVersion,'chargedrops-mobile-2026-11-23-v2');assert.equal(info.returnMapUrl,'/map/phoenix');assert.equal(info.pricing.capCents,3500);assert.equal(f.calls.length,0);
 await assert.rejects(f.service.station('CD0001'),/being prepared/);
});
test('current terms consent and Spanish checkout locale are recorded before payment',async()=>{
 const f=fixture();await assert.rejects(f.start({termsVersion:'old'}),/review the current/);
 const {result}=await f.start({language:'es'});const params=f.calls.find(c=>c[0]==='create-session')[1];assert.equal(params.locale,'es');assert.match(params.custom_text.submit.message,/autorización temporal/);
 assert.match(params.success_url,/&lang=es#/);assert.equal(params.cancel_url,params.success_url);
 assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).termsVersion,'chargedrops-mobile-2026-11-23-v2');
});

function embedded(f){f.config.browserKeys={acct_test:{test:'pk_test_fixture'}};}
test('embedded payment keeps reservation, manual hold and dashboard rental lifecycle',async()=>{
 const f=fixture();embedded(f);const {result,input}=await f.start({presentation:'embedded'});
 assert.equal(result.checkoutUiMode,'embedded');assert.equal(result.checkoutUrl,null);
 const params=f.calls.find(c=>c[0]==='create-session')[1];
 assert.equal(params.ui_mode,'embedded_page');assert.equal(params.redirect_on_completion,'if_required');
 assert.match(params.custom_text.submit.message,/save this payment method/);
 assert.equal(params.custom_text.submit.message.includes('placed on your card'),false);
 assert.equal(params.custom_text.submit.message.includes('Unused authorization is released'),false);
 assert.equal(params.success_url,undefined);assert.match(params.return_url,/lang=en#/);
 assert.equal(params.payment_intent_data.capture_method,'manual');
 const credentials=await f.service.payment(result.checkoutId,input.requestToken);
 assert.equal(credentials.publishableKey,'pk_test_fixture');assert.match(credentials.clientSecret,/_secret_private$/);
 assert.equal(JSON.stringify(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`)).includes('_secret_private'),false);
 assert.equal(JSON.stringify(await f.service.status(result.checkoutId,input.requestToken)).includes('_secret_private'),false);
 f.paid(result.checkoutId);await f.service.reconcile(result.checkoutId);
 assert.equal(f.calls.filter(c=>c[0]==='motor').length,1);
 assert.equal((await f.service.status(result.checkoutId,input.requestToken)).state,'rented');
 f.advance(60000);await f.returnCharger(result.checkoutId);await f.service.settle(result.checkoutId);
 assert.equal((await f.service.status(result.checkoutId,input.requestToken)).state,'returned');
});
test('embedded card fields fail closed without capability, stock, matching account configuration or active reservation',async()=>{
 for(const condition of ['token','offline','sold_out','expired','canceled','dispatched','settings','session']){
  const f=fixture();embedded(f);const {result,input}=await f.start({presentation:'embedded'});
  let token=input.requestToken;
  if(condition==='token')token='x'.repeat(43);
  if(['offline','sold_out'].includes(condition))f.setInventory(condition);
  if(condition==='expired')f.advance(600001);
  if(condition==='canceled')await f.service.cancel(result.checkoutId,token);
  if(condition==='dispatched')f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).dispatchedAt='now';
  if(condition==='settings')f.kiosk.pricing.buyprice=36;
  if(condition==='session')f.stripe.checkout.sessions.retrieve=async()=>({id:'wrong'});
  await assert.rejects(f.service.payment(result.checkoutId,token));
  assert.equal(f.calls.some(c=>c[0]==='motor'),false);
 }
 const f=fixture();await assert.rejects(f.start({presentation:'embedded'}),/Secure payment/);
 assert.equal(f.calls.length,0);
 const g=fixture();embedded(g);const {result,input}=await g.start();
 await assert.rejects(g.service.payment(result.checkoutId,input.requestToken),/no longer open/);
});

function emailFixture({failMail=false,unsettledReceipt=false}={}){
 let f;const messages=[];let reads=0;
 const receiptService={link:({rentalId,rental})=>{const transactionId=/^R\d{7}$/.test(rental.customerReference||'')?rental.customerReference:rentalId;return{transactionId,receiptUrl:`https://chargedrops.com/receipt/${transactionId}#signed-key`};},
  async read(id,key){assert.equal(key,'signed-key');reads++;const entry=[...f.db.rows.entries()].find(([path,r])=>path.startsWith('rentals/')&&(r.customerReference===id||path===`rentals/${id}`));assert.ok(entry,'signed receipt reference must match the reader ID');const [path,r]=entry,expected=/^R\d{7}$/.test(r.customerReference||'')?r.customerReference:path.split('/').at(-1);assert.equal(id,expected,'the reader must use the ID signed into the receipt link');return {transactionId:id,customerReference:r.customerReference,status:'returned',currency:'usd',rentedAt:r.rentalTime,returnedAt:r.returnTime,station:{id:'CD0001',name:'Test venue'},payment:{state:unsettledReceipt?'pending':'settled',finalChargeCents:r.paymentSettlement.finalChargeCents}};}};
 f=fixture('FULLPRICE',{receiptService,sendReturnEmail:async message=>{messages.push(message);if(failMail)throw Error('delivery-uncertain');return{messageId:'mail-test',accepted:[message.to]};}});embedded(f);
 return Object.assign(f,{messages,reads:()=>reads});
}
test('Elements checkout uses email and the same account, pricing, reservation and payment capability',async()=>{
 const f=emailFixture(),{result,input}=await f.start({presentation:'elements',email:' Rent-Test@Example.com '});
 assert.equal(result.checkoutUiMode,'elements');assert.equal(result.emailEnabled,true);assert.equal(result.smsEnabled,false);
 const params=f.calls.find(c=>c[0]==='create-session')[1];assert.equal(params.ui_mode,'elements');assert.equal(params.customer_email,'rent-test@example.com');assert.equal(params.custom_text,undefined);assert.equal(params.success_url,undefined);
 assert.equal(f.db.rows.get(`mobileCheckoutContacts/${result.checkoutId}`).phone,undefined);
 const credentials=await f.service.payment(result.checkoutId,input.requestToken);assert.equal(credentials.checkoutUiMode,'elements');assert.match(credentials.returnUrl,/#/);
 await assert.rejects(f.service.payment(result.checkoutId,'x'.repeat(43)),/Rental not found/);
});
test('Elements checkout rejects invalid email, SMS requests and missing consent before any payment or motor operation',async()=>{
 for(const fields of [{email:''},{email:'invalid'},{email:'a@example.com\n'},{email:'a@example.com',smsConsent:true,phone:'+15551234567'},{email:'a@example.com',accepted:false}]){
  const f=emailFixture();await assert.rejects(f.start({presentation:'elements',...fields}));assert.equal(f.calls.some(c=>['create-session','motor'].includes(c[0])),false);
 }
});
test('return email waits for verified return and final payment, then sends confirmation and receipt exactly once',async()=>{
 const f=emailFixture(),{result}=await f.start({presentation:'elements',email:'rent-test@example.com'});f.paid(result.checkoutId);await f.service.tick();
 await f.service.notifyEmail(result.checkoutId);assert.equal(f.messages.length,0);
 f.advance(60000);await f.returnCharger(result.checkoutId);await f.service.notifyEmail(result.checkoutId);assert.equal(f.messages.length,0);
 await f.service.tick();await f.service.tick();await f.service.notifyEmail(result.checkoutId);
 assert.equal(f.messages.length,1);assert.equal(f.messages[0].to,'rent-test@example.com');assert.equal(f.messages[0].subject,'chargedrops receipt');assert.match(f.messages[0].text,/Total charged: \$2.00/);assert.match(f.messages[0].text,/#signed-key/);assert.equal(f.reads(),1);
 assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).emailState,'sent');assert.equal(f.calls.some(c=>c[0]==='sms'),false);
});
test('return email reads the signed customer reference used in the receipt link',async()=>{
 const f=emailFixture(),{result}=await f.start({presentation:'elements',email:'rent-test@example.com'});
 f.paid(result.checkoutId);await f.service.tick();f.advance(60000);await f.returnCharger(result.checkoutId);
 const flow=f.db.rows.get(`mobileCheckouts/${result.checkoutId}`),rental=f.db.rows.get(`rentals/${flow.paymentIntentId}`);
 rental.customerReference='R1234567';
 await f.service.tick();await f.service.tick();
 assert.equal(f.messages.length,1);assert.match(f.messages[0].text,/\/receipt\/R1234567#signed-key/);
 assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).emailState,'sent');assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).emailPending,false);
});
test('unverified receipts and uncertain email acceptance cannot send duplicate confirmations',async()=>{
 for(const options of [{unsettledReceipt:true},{failMail:true}]){
  const f=emailFixture(options),{result}=await f.start({presentation:'elements',email:'rent-test@example.com'});f.paid(result.checkoutId);await f.service.tick();f.advance(60000);await f.returnCharger(result.checkoutId);await f.service.tick();await f.service.tick();
  assert.equal(f.messages.length,options.failMail?1:0);
  if(options.failMail)assert.equal(f.db.rows.get(`mobileCheckouts/${result.checkoutId}`).emailState,'needs_review');
 }
});

async function prepare(f){return f.start({presentation:'elements',prepareOnly:true,accepted:false});}
test('loading disabled payment fields does not reserve stock, collect email, or record consent',async()=>{
 const f=emailFixture(),a=await prepare(f),b=await prepare(f);
 assert.equal(a.result.pendingConsent,true);assert.equal(b.result.pendingConsent,true);
 assert.equal(f.db.rows.get(`mobileCheckouts/${a.result.checkoutId}`).termsAcceptedAt,null);
 assert.equal(f.db.rows.get(`mobileCheckouts/${a.result.checkoutId}`).candidate,null);
 assert.equal([...f.db.rows.keys()].some(k=>k.startsWith('kioskTerminalReservations/')),false);
 assert.equal([...f.db.rows.keys()].some(k=>k.startsWith('mobileCheckoutContacts/')),false);
 assert.equal((await f.service.station('CD0001')).availableCount,2);
 assert.equal((await f.service.payment(a.result.checkoutId,a.input.requestToken)).checkoutUiMode,'elements');
});
test('payment preparation still requires fresh availability and is safely cancellable',async()=>{
 for(const state of ['offline','sold_out']){const f=emailFixture();f.setInventory(state);await assert.rejects(prepare(f));assert.equal(f.calls.some(c=>c[0]==='create-session'),false);}
 const f=emailFixture(),a=await prepare(f);await f.service.cancel(a.result.checkoutId,a.input.requestToken);assert.equal((await f.service.status(a.result.checkoutId,a.input.requestToken)).state,'canceled');assert.equal((await f.service.station('CD0001')).availableCount,2);
});
test('consent and validated email reserve a charger only when payment begins; retry is idempotent',async()=>{
 const f=emailFixture(),a=await prepare(f),body={accepted:true,termsVersion:a.input.termsVersion,email:'rent-test@example.com'};
 const first=await f.service.reserve(a.result.checkoutId,a.input.requestToken,body),second=await f.service.reserve(a.result.checkoutId,a.input.requestToken,body);
 assert.equal(first.pendingConsent,false);assert.equal(second.pendingConsent,false);assert.equal(first.notificationEmail,'rent-test@example.com');
 assert.equal([...f.db.rows.keys()].filter(k=>k.startsWith('kioskTerminalReservations/')).length,1);
 await assert.rejects(f.service.reserve(a.result.checkoutId,'x'.repeat(43),body),/Rental not found/);
 await assert.rejects(f.service.reserve(a.result.checkoutId,a.input.requestToken,{...body,email:'another@example.com'}),/already saved/);
 f.paid(a.result.checkoutId);await f.service.tick();assert.equal(f.calls.filter(c=>c[0]==='motor').length,1);
 f.advance(60000);await f.returnCharger(a.result.checkoutId);await f.service.tick();assert.equal(f.messages.length,1);
});
test('missing agreement, invalid email and inventory loss prevent payment reservation',async()=>{
 for(const change of [{accepted:false},{termsVersion:'old'},{email:'invalid'}]){
  const f=emailFixture(),a=await prepare(f);await assert.rejects(f.service.reserve(a.result.checkoutId,a.input.requestToken,{accepted:true,termsVersion:a.input.termsVersion,email:'rent-test@example.com',...change}));assert.equal(f.db.rows.get(`mobileCheckouts/${a.result.checkoutId}`).pendingConsent,true);
 }
 const f=emailFixture(),a=await prepare(f);f.setInventory('sold_out');await assert.rejects(f.service.reserve(a.result.checkoutId,a.input.requestToken,{accepted:true,termsVersion:a.input.termsVersion,email:'rent-test@example.com'}),/No charger/);
});
test('a payment confirmed outside the agreement flow cannot dispense and its authorization is canceled',async()=>{
 const f=emailFixture(),a=await prepare(f);f.paid(a.result.checkoutId);await f.service.tick();
 assert.equal(f.calls.some(c=>c[0]==='motor'),false);assert.equal(f.calls.some(c=>c[0]==='cancel'),true);assert.equal((await f.service.status(a.result.checkoutId,a.input.requestToken)).state,'canceled');
});
test('two prepared pages competing for one charger cannot reserve it twice',async()=>{
 const f=emailFixture(),original=f.gateway.availability;f.gateway.availability=async()=>{const value=await original();return{...value,candidates:value.candidates.slice(0,1)};};
 const a=await prepare(f),b=await prepare(f),body={accepted:true,termsVersion:a.input.termsVersion,email:'rent-test@example.com'};
 const results=await Promise.allSettled([f.service.reserve(a.result.checkoutId,a.input.requestToken,body),f.service.reserve(b.result.checkoutId,b.input.requestToken,body)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.calls.some(c=>c[0]==='motor'),false);
});
test('expired preparation can close without a reservation, customer contact or motor command',async()=>{
 const f=emailFixture(),a=await prepare(f);f.advance(600001);await f.service.tick();
 assert.equal((await f.service.status(a.result.checkoutId,a.input.requestToken)).state,'canceled');
 assert.equal(f.db.rows.has(`mobileCheckoutContacts/${a.result.checkoutId}`),false);assert.equal(f.calls.some(c=>c[0]==='motor'),false);
});

test('mobile references use the shared M2 registry and remain stable through payment, dashboard rental and receipt email',async()=>{
 const {createCustomerReferenceRegistry}=require('./customerReferenceRegistry');
 const f=emailFixture(),registry=createCustomerReferenceRegistry({db:f.db});
 const terminal=await registry.allocateOne({id:'m2-installation-test',stationId:'US0001'},'m2-transaction-test');
 const a=await prepare(f),id=a.result.checkoutId,flow=()=>f.db.rows.get(`mobileCheckouts/${id}`);
 const reference=flow().customerReference;assert.match(reference,/^R\d{7}$/);assert.notEqual(reference,terminal);
 await f.service.start(a.input);assert.equal(flow().customerReference,reference);
 const params=f.calls.find(c=>c[0]==='create-session')[1];assert.equal(params.payment_intent_data.statement_descriptor_suffix,reference);assert.equal(params.payment_intent_data.metadata.chargerent_customer_reference,reference);
 await f.service.reserve(id,a.input.requestToken,{accepted:true,termsVersion:a.input.termsVersion,email:'renter@example.com'});
 assert.equal(f.db.rows.get(`kioskTerminalInteractions/${id}`).customerReference,reference);
 f.paid(id);await f.service.tick();const rental=f.db.rows.get(`rentals/${flow().paymentIntentId}`);assert.equal(rental.customerReference,reference);
 f.advance(60000);await f.returnCharger(id);await f.service.tick();
 assert.equal(f.messages.length,1);assert.equal(f.messages[0].subject,'chargedrops receipt');assert.match(f.messages[0].text,new RegExp(`Reference: ${reference}`));
});

test('public availability exposes fresh return slots without private charger or customer data',async()=>{
 const f=fixture(),original=f.gateway.availability;f.gateway.availability=async()=>({...await original(),emptySlotCount:2});
 const offer=await f.service.station('CD0001');assert.equal(offer.freeSlots,2);assert.equal(offer.availableCount,2);
 assert.equal(offer.candidates,undefined);assert.equal(offer.chargerId,undefined);assert.equal(offer.token,undefined);
});

test('checkout Help carries its allocated reference and validated context before payment', async () => {
  const links = require('./supportHelpLinks').createSupportHelpLinks({signingKey:'checkout-help-fixture-key-at-least-32-bytes'});
  const f = fixture('FULLPRICE', {receiptService:{link:()=>null,supportUrl:links.link}});
  const {result} = await f.start({language:'es'});
  assert.match(result.customerReference,/^R\d{7}$/);
  const url = new URL(result.supportUrl), proof = links.verify(new URLSearchParams(url.hash.slice(1)).get('support'));
  assert.equal(url.searchParams.get('ref'),result.customerReference);
  assert.equal(url.searchParams.get('lang'),'es');
  assert.equal(proof.stationId,'CD0001');assert.equal(proof.brand,'chargedrops');
  assert.equal(proof.customerReference,result.customerReference);
  assert.equal(f.calls.some(call=>['vend','capture','refund','extra'].includes(call[0])),false);
});

test('support close uses the creating checkout settlement and ignores subsequent physical returns',async()=>{
 const f=fixture();const {result,input}=await f.start();f.paid(result.checkoutId);await f.service.reconcile(result.checkoutId);
 const flow=f.db.rows.get('mobileCheckouts/'+result.checkoutId),rentalId=flow.paymentIntentId,rental=f.db.rows.get('rentals/'+rentalId);
 f.db.rows.set('supportTickets/CASE-CLOSE',{linkedRental:{documentId:rentalId}});
 flow.smsEnabled=true;f.db.rows.set('mobileCheckoutContacts/'+result.checkoutId,{consent:true,phone:'+12025550100'});
 f.advance(30*60000);const now=Date.parse(rental.rentalTime)+30*60000;
 const closes=require('./supportRentalClose').createSupportRentalClose({db:f.db,admin:{firestore:{FieldValue:{serverTimestamp:()=>new Date(now)}}},now:()=>now});
 const request={ticketId:'CASE-CLOSE',rentalId,requestId:'close-mobile-original-001'},auth={uid:'admin',isAdmin:true};
 const quote=await closes.preview(request,auth);assert.equal(quote.amountCents,200);
 await closes.start({...request,quoteVersion:quote.quoteVersion},auth);await f.service.settle(result.checkoutId);await f.service.notify(result.checkoutId);
 assert.equal(f.calls.filter(c=>c[0]==='capture').length,1);assert.equal(f.calls.filter(c=>c[0]==='sms').length,0);
 assert.equal((await closes.status(request,auth)).state,'completed');
 let status=await f.service.status(result.checkoutId,input.requestToken);assert.equal(status.state,'closed');assert.equal(status.returnedAt,null);
 const closed=structuredClone(f.db.rows.get('rentals/'+rentalId));
 f.advance(60*60000);await f.returnCharger(result.checkoutId);await f.service.settle(result.checkoutId);
 status=await f.service.status(result.checkoutId,input.requestToken);assert.equal(status.returnedAt,null);assert.equal(status.state,'closed');
 assert.deepEqual(f.db.rows.get('rentals/'+rentalId),closed);
 assert.equal(f.db.rows.get('rentals/'+rentalId).totalCharged,2);assert.equal(f.calls.filter(c=>c[0]==='capture').length,1);
});

test('a return dated before a manual close is also ignored when it arrives after closure',async()=>{
 const f=fixture();const {result}=await f.start();f.paid(result.checkoutId);await f.service.reconcile(result.checkoutId);
 const flow=f.db.rows.get('mobileCheckouts/'+result.checkoutId),rentalId=flow.paymentIntentId,rentedAt=f.db.rows.get('rentals/'+rentalId).rentalTime;
 f.db.rows.set('supportTickets/CASE-EARLY',{linkedRental:{documentId:rentalId}});f.advance(90*60000);
 const closes=require('./supportRentalClose').createSupportRentalClose({db:f.db,admin:{firestore:{FieldValue:{serverTimestamp:()=>new Date()}}},now:()=>Date.parse(rentedAt)+90*60000});
 const request={ticketId:'CASE-EARLY',rentalId,requestId:'close-before-late-proof-001'},auth={uid:'admin',isAdmin:true};
 const quote=await closes.preview(request,auth);assert.equal(quote.amountCents,500);
 await closes.start({...request,quoteVersion:quote.quoteVersion},auth);await f.service.settle(result.checkoutId);await closes.status(request,auth);
 await f.returnCharger(result.checkoutId,new Date(Date.parse(rentedAt)+30*60000).toISOString());await f.service.settle(result.checkoutId);
 const outcome=await closes.status(request,auth);assert.equal(outcome.state,'completed');assert.equal(outcome.amountCents,500);
 assert.equal(f.db.rows.get('rentals/'+rentalId).totalCharged,5);assert.equal(f.calls.filter(c=>c[0]==='capture').length,1);
 assert.equal(f.calls.filter(c=>c[0]==='refund').length,0);
});

test('a charger with a dashboard-closed checkout can be rented again and only the new open rental returns',async()=>{
 const f=fixture(),a=await f.start();f.paid(a.result.checkoutId);await f.service.reconcile(a.result.checkoutId);
 const oldId=f.db.rows.get('mobileCheckouts/'+a.result.checkoutId).paymentIntentId;f.advance(60000);
 const old=f.db.rows.get('rentals/'+oldId);Object.assign(old,{status:'returned',forceClosed:true,returnTime:new Date(Date.parse(old.rentalTime)+60000).toISOString()});
 await f.service.settle(a.result.checkoutId);const frozen=structuredClone(f.db.rows.get('rentals/'+oldId));
 f.advance(60000);await f.returnCharger(a.result.checkoutId);assert.deepEqual(f.db.rows.get('rentals/'+oldId),frozen);
 const b=await f.start();f.paid(b.result.checkoutId);await f.service.reconcile(b.result.checkoutId);f.advance(60000);
 await f.returnCharger(b.result.checkoutId);await f.service.settle(b.result.checkoutId);
 const nextId=f.db.rows.get('mobileCheckouts/'+b.result.checkoutId).paymentIntentId;
 assert.ok(f.db.rows.get('rentals/'+nextId).returnTime);assert.deepEqual(f.db.rows.get('rentals/'+oldId),frozen);
});

test('a return arriving while a CS close is still settling cannot replace its agreed fee',async()=>{
 const f=fixture(),a=await f.start();f.paid(a.result.checkoutId);await f.service.reconcile(a.result.checkoutId);
 const rentalId=f.db.rows.get('mobileCheckouts/'+a.result.checkoutId).paymentIntentId,start=f.db.rows.get('rentals/'+rentalId).rentalTime;
 f.db.rows.set('supportTickets/CASE-SETTLING',{linkedRental:{documentId:rentalId}});f.advance(90*60000);
 const closes=require('./supportRentalClose').createSupportRentalClose({db:f.db,admin:{firestore:{FieldValue:{serverTimestamp:()=>new Date()}}},now:()=>Date.parse(start)+90*60000});
 const request={ticketId:'CASE-SETTLING',rentalId,requestId:'close-settling-original-001'},auth={uid:'admin',isAdmin:true};
 const quote=await closes.preview(request,auth);assert.equal(quote.amountCents,500);
 await closes.start({...request,quoteVersion:quote.quoteVersion},auth);
 const frozen=structuredClone(f.db.rows.get('rentals/'+rentalId));
 await f.returnCharger(a.result.checkoutId,new Date(Date.parse(start)+30*60000).toISOString());
 assert.deepEqual(f.db.rows.get('rentals/'+rentalId),frozen);
 await f.service.settle(a.result.checkoutId);assert.equal((await closes.status(request,auth)).amountCents,500);
 assert.equal(f.calls.filter(c=>c[0]==='refund').length,0);
});
